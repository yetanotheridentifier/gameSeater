/**
 * Stage 1 as an integer linear programme solved exactly by HiGHS (WebAssembly, the `highs` package).
 * docs/optimiser.md describes the model and the tie-break passes.
 *
 * HiGHS is about 4 MB of WebAssembly, so it is loaded with a dynamic import on the first solve and
 * kept for later ones. Importing this module loads nothing; the core entry does not re-export it, and
 * the app reaches it through `@gameseater/core/highs`.
 */
import type { Highs, Model, ModelData } from 'highs'
import { scoreSeating, sortedGames, sortedYesPlayers, tablesOf } from './score.ts'
import { DEFAULT_WEIGHTS, type OptimiserInput, type Stage1Result, type Stage1Solver } from './types.ts'

let runtime: Promise<Highs> | undefined

function loadHighs(): Promise<Highs> {
  runtime ??= import('highs')
    .then(({ default: load }) => load())
    .catch((error: unknown) => {
      // A failed load is not cached, so a later solve can try again.
      runtime = undefined
      throw error
    })
  return runtime
}

const OPTIMAL = 7
const INFEASIBLE = 8

/** Exact optimum: no relative gap, so HiGHS proves the best total rather than one within 0.01%. */
const OPTIONS = { output_flag: false, mip_rel_gap: 0 }

/**
 * The objective-row slack in the tie-break passes. Totals are sums of ranks and λ and M multiples,
 * so two different totals differ by far more than this; it absorbs only floating-point noise.
 */
function objectiveSlack(total: number): number {
  return 1e-7 * Math.max(1, Math.abs(total))
}

interface Layout {
  /** Yes players (rows of x) and games (columns of x), both in tie-break order. */
  playerIds: string[]
  gameIds: string[]
  /** Seat cost of x_pg: the rank, or M for an unranked game (the spec's u_pg, folded into x). */
  data: ModelData
}

/**
 * Columns: x_pg (binary) at p·G + g, then y_g (binary) at P·G + g, then d_g (continuous, ≥ 0) at
 * P·G + G + g. Rows follow the spec's constraints 1 to 5; constraint 6 is folded into x's cost.
 */
function buildModel(input: OptimiserInput, highs: Highs): Layout {
  const weights = input.weights ?? DEFAULT_WEIGHTS
  const players = sortedYesPlayers(input)
  const games = sortedGames(input)
  const P = players.length
  const G = games.length
  const x = (p: number, g: number) => p * G + g
  const y = (g: number) => P * G + g
  const d = (g: number) => P * G + G + g
  const numCols = P * G + 2 * G

  const colCost = new Float64Array(numCols)
  const colLower = new Float64Array(numCols)
  const colUpper = new Float64Array(numCols)
  const integrality = new Int32Array(numCols)
  const { integer, continuous } = highs.constants.variableType

  const rank = players.map((p) => new Map(p.ranking.map((r) => [r.gameId, r])))
  players.forEach((_, p) => {
    games.forEach((game, g) => {
      colCost[x(p, g)] = rank[p]?.get(game.id)?.rank ?? weights.unranked
      colUpper[x(p, g)] = 1
      integrality[x(p, g)] = integer
    })
  })
  games.forEach((game, g) => {
    const hasTeacher = players.some((_, p) => rank[p]?.get(game.id)?.canTeach === true)
    // A game nobody can teach, or whose minimum the Yes players cannot reach, never runs.
    const canRun = hasTeacher && game.minPlayers <= Math.min(P, game.maxPlayers)
    colUpper[y(g)] = canRun ? 1 : 0
    integrality[y(g)] = integer
    colCost[d(g)] = weights.deviation
    colUpper[d(g)] = highs.infinity
    integrality[d(g)] = continuous
  })

  const rowLower: number[] = []
  const rowUpper: number[] = []
  const starts: number[] = [0]
  const indices: number[] = []
  const values: number[] = []
  const row = (lower: number, upper: number, entries: [number, number][]) => {
    entries.sort((a, b) => a[0] - b[0])
    for (const [col, value] of entries) {
      indices.push(col)
      values.push(value)
    }
    starts.push(indices.length)
    rowLower.push(lower)
    rowUpper.push(upper)
  }
  const inf = highs.infinity
  const seats = (g: number, coefficient: number) =>
    players.map((_, p): [number, number] => [x(p, g), coefficient])

  // 1. Every Yes player sits once.
  players.forEach((_, p) => row(1, 1, games.map((_, g): [number, number] => [x(p, g), 1])))
  // 2. Only running games have players: x_pg - y_g ≤ 0.
  players.forEach((_, p) => games.forEach((_, g) => row(-inf, 0, [[x(p, g), 1], [y(g), -1]])))
  games.forEach((game, g) => {
    // 3. A Yes teacher at every running table: Σ_{p ∈ T_g} x_pg - y_g ≥ 0.
    const teachers = players.flatMap((_, p): [number, number][] =>
      rank[p]?.get(game.id)?.canTeach === true ? [[x(p, g), 1]] : [],
    )
    row(0, inf, [...teachers, [y(g), -1]])
    // 4. Minimum and maximum: Σ_p x_pg - min_g y_g ≥ 0 and Σ_p x_pg - max_g y_g ≤ 0.
    row(0, inf, [...seats(g, 1), [y(g), -game.minPlayers]])
    row(-inf, 0, [...seats(g, 1), [y(g), -game.maxPlayers]])
    // 5. Deviation: d_g - Σ_p x_pg + n_g y_g ≥ 0 and d_g + Σ_p x_pg - n_g y_g ≥ 0.
    row(0, inf, [[d(g), 1], ...seats(g, -1), [y(g), game.preferredPlayers]])
    row(0, inf, [[d(g), 1], ...seats(g, 1), [y(g), -game.preferredPlayers]])
  })

  return {
    playerIds: players.map((p) => p.id),
    gameIds: games.map((g) => g.id),
    data: {
      numCols,
      numRows: rowLower.length,
      colCost,
      colLower,
      colUpper,
      rowLower,
      rowUpper,
      integrality,
      matrix: { format: 'csr', numRows: rowLower.length, numCols, starts, indices, values },
    },
  }
}

interface Solved {
  /** Each player's game, as a position in tie-break game order. */
  positions: number[]
  /** Every column's value, kept to start the next pass from. */
  colValue: Float64Array
}

/** Runs the model; undefined when it is infeasible. */
function run(model: Model, P: number, G: number): Solved | undefined {
  const { modelStatus } = model.run()
  if (modelStatus === INFEASIBLE) return undefined
  if (modelStatus !== OPTIMAL) throw new Error(`HiGHS ended with model status ${modelStatus}`)
  const colValue = model.getSolution().colValue
  const positions = Array.from({ length: P }, (_, p) => {
    for (let g = 0; g < G; g++) if ((colValue[p * G + g] ?? 0) > 0.5) return g
    throw new Error(`HiGHS seated player ${p} nowhere`)
  })
  return { positions, colValue }
}

/**
 * Largest tie-break cost a pass may use. A pass weighs k players' positions in base G, so its costs
 * reach G^k; keeping them at or under a million keeps every objective value an integer HiGHS holds
 * exactly, far from its tolerances.
 */
const MAX_TIE_BREAK_COST = 1e6

/** How many players one tie-break pass fixes: the largest k with G^k ≤ MAX_TIE_BREAK_COST. */
function playersPerPass(G: number, P: number, cap: number): number {
  let k = 1
  while (k < Math.min(P, cap) && G ** (k + 1) <= MAX_TIE_BREAK_COST) k++
  return k
}

export interface HighsSolverOptions {
  /** Fewest passes is fastest; a smaller cap lets tests cross many block boundaries. */
  maxPlayersPerPass?: number
}

/**
 * Solves the model, then picks the tie-break plan among the optimal ones.
 *
 * The first solve gives the optimal total z*. A row then holds the objective at z*, and the costs are
 * replaced by tie-break costs. Players are taken in id order, k at a time: a pass gives player q of
 * the block the cost g · G^(last - q) for sitting at the game in position g, so the cheapest plan is
 * the lexicographically smallest list of the block's positions (base-G digits compare as the list
 * does). The block is then fixed where the pass put it, and the next block goes. A block already all
 * at the earliest game needs no pass, and each pass starts from the previous plan, which still meets
 * every constraint.
 */
function solveWithHighs(input: OptimiserInput, highs: Highs, options: HighsSolverOptions): Stage1Result {
  const { playerIds, gameIds, data } = buildModel(input, highs)
  const P = playerIds.length
  const G = gameIds.length
  const seatingOf = (positions: number[]) =>
    new Map(positions.map((g, p) => [playerIds[p] ?? '', gameIds[g] ?? '']))

  return highs.withModel(data, (model): Stage1Result => {
    model.options.set(OPTIONS)
    let solved = run(model, P, G)
    if (!solved) return { status: 'infeasible' }

    const best = scoreSeating(input, seatingOf(solved.positions)).total
    const objective: number[] = []
    data.colCost.forEach((cost, col) => {
      if (cost !== 0) objective.push(col)
    })
    model.addRow(-highs.infinity, best + objectiveSlack(best), {
      indices: objective,
      values: objective.map((col) => data.colCost[col] ?? 0),
    })
    model.changeColsCost({ kind: 'range', from: 0, to: data.numCols - 1 }, new Float64Array(data.numCols))

    const k = playersPerPass(G, P, options.maxPlayersPerPass ?? Infinity)
    for (let first = 0; first < P; first += k) {
      const last = Math.min(P, first + k) - 1
      if (solved.positions.slice(first, last + 1).some((g) => g > 0)) {
        const block = { kind: 'range', from: first * G, to: last * G + G - 1 } as const
        const costs = new Float64Array((last - first + 1) * G)
        for (let q = first; q <= last; q++) {
          const weight = G ** (last - q)
          for (let g = 0; g < G; g++) costs[(q - first) * G + g] = g * weight
        }
        model.changeColsCost(block, costs)
        model.setSolution({ colValue: solved.colValue })
        const next = run(model, P, G)
        if (!next) throw new Error('HiGHS lost the optimal plan in a tie-break pass')
        solved = next
        model.changeColsCost(block, new Float64Array(costs.length))
      }
      for (let q = first; q <= last; q++) model.changeColBounds(q * G + (solved.positions[q] ?? 0), 1, 1)
    }

    const seating = seatingOf(solved.positions)
    return { status: 'optimal', plan: { tables: tablesOf(input, seating), score: scoreSeating(input, seating) } }
  })
}

export function createHighsSolver(options: HighsSolverOptions = {}): Stage1Solver {
  return {
    async solve(input) {
      // Decided without loading HiGHS: no Yes players is the empty plan, no games seats nobody.
      if (sortedYesPlayers(input).length === 0) {
        return { status: 'optimal', plan: { tables: [], score: scoreSeating(input, new Map()) } }
      }
      if (input.games.length === 0) return { status: 'infeasible' }
      return solveWithHighs(input, await loadHighs(), options)
    },
  }
}

export const highsSolver: Stage1Solver = createHighsSolver()
