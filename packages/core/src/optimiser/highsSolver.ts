/**
 * Stages 1 and 2 as integer linear programmes solved exactly by HiGHS (WebAssembly, the `highs`
 * package). docs/optimiser.md describes the models and the tie-break passes.
 *
 * HiGHS is about 4 MB of WebAssembly, so it is loaded with a dynamic import on the first solve and
 * kept for later ones. Importing this module loads nothing; the core entry does not re-export it, and
 * the app reaches it through `@gameseater/core/highs`.
 */
import type { Highs, Model, ModelData } from 'highs'
import { scoreSeating, sortedGames, sortedMaybePlayers, sortedYesPlayers, tablesOf } from './score.ts'
import {
  DEFAULT_WEIGHTS,
  type MaybePlan,
  type OptimiserInput,
  type Plan,
  type Stage1Result,
  type Stage1Solver,
  type Stage2Solver,
} from './types.ts'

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

/**
 * A model whose first P·W columns are a choice block: row p of the block (a player) picks exactly one
 * of W positions, x_pw at column p·W + w, positions in tie-break order. Other columns may follow.
 */
interface ChoiceModel {
  P: number
  W: number
  data: ModelData
}

type Entry = [column: number, value: number]

/** Builds constraint rows in the compressed-row form HiGHS takes. */
function rowBuilder() {
  const rowLower: number[] = []
  const rowUpper: number[] = []
  const starts: number[] = [0]
  const indices: number[] = []
  const values: number[] = []
  return {
    row(lower: number, upper: number, entries: Entry[]) {
      entries.sort((a, b) => a[0] - b[0])
      for (const [col, value] of entries) {
        indices.push(col)
        values.push(value)
      }
      starts.push(indices.length)
      rowLower.push(lower)
      rowUpper.push(upper)
    },
    finish(columns: Pick<ModelData, 'numCols' | 'colCost' | 'colLower' | 'colUpper' | 'integrality'>): ModelData {
      const numRows = rowLower.length
      return {
        ...columns,
        numRows,
        rowLower,
        rowUpper,
        matrix: { format: 'csr', numRows, numCols: columns.numCols, starts, indices, values },
      }
    },
  }
}

/**
 * Stage 1. Columns: x_pg (binary) at p·G + g, then y_g (binary) at P·G + g, then d_g (continuous,
 * ≥ 0) at P·G + G + g. Rows follow the spec's constraints 1 to 5; constraint 6 is folded into x's
 * cost: a seat costs its rank, or M at a game the player did not rank.
 */
function buildStage1Model(input: OptimiserInput, highs: Highs): ChoiceModel {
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

  const { row, finish } = rowBuilder()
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

  return { P, W: G, data: finish({ numCols, colCost, colLower, colUpper, integrality }) }
}

interface Solved {
  /** Each player's choice, as a position 0 to W - 1 in tie-break order. */
  positions: number[]
  /** Every column's value, to start the next pass from. */
  colValue: Float64Array
}

/**
 * Runs the model; undefined when it is infeasible, 'stale' when the solution read back is not the
 * one HiGHS found. `colCost` is the model's current cost vector.
 *
 * The solution read back must have the objective HiGHS reports: a run given a MIP start has been seen
 * to report the better objective it found but hand back the start. On HiGHS's own solution the two
 * agree to rounding; a different solution differs by at least 1, as tie-break objectives are
 * integers.
 */
function run(model: Model, P: number, W: number, colCost: ArrayLike<number>): Solved | 'stale' | undefined {
  const { modelStatus } = model.run()
  if (modelStatus === INFEASIBLE) return undefined
  if (modelStatus !== OPTIMAL) throw new Error(`HiGHS ended with model status ${modelStatus}`)
  const colValue = model.getSolution().colValue
  const reported = Number(model.info.get('objective_function_value'))
  let read = 0
  for (let col = 0; col < colCost.length; col++) read += (colCost[col] ?? 0) * (colValue[col] ?? 0)
  if (Math.abs(read - reported) > 1e-3) return 'stale'
  const positions = Array.from({ length: P }, (_, p) => {
    for (let w = 0; w < W; w++) if ((colValue[p * W + w] ?? 0) > 0.5) return w
    throw new Error(`HiGHS gave player ${p} no position`)
  })
  return { positions, colValue }
}

/**
 * Largest tie-break cost a pass may use. A pass weighs k players' positions in base W, so its costs
 * reach W^k; keeping them at or under a million keeps every objective value an integer HiGHS holds
 * exactly, far from its tolerances.
 */
const MAX_TIE_BREAK_COST = 1e6

/** How many players one tie-break pass fixes: the largest k with W^k ≤ MAX_TIE_BREAK_COST. */
function playersPerPass(W: number, P: number, cap: number): number {
  let k = 1
  while (k < Math.min(P, cap) && W ** (k + 1) <= MAX_TIE_BREAK_COST) k++
  return k
}

export interface HighsSolverOptions {
  /** Fewest passes is fastest; a smaller cap lets tests cross many block boundaries. */
  maxPlayersPerPass?: number
}

/**
 * Solves a choice model, then picks the tie-break solution among the optimal ones; undefined when
 * the model is infeasible. `totalOf` recomputes the objective exactly from the positions.
 *
 * The first solve gives the optimal total z*. A row then holds the objective at z*, and the costs are
 * replaced by tie-break costs. Players are taken in order, k at a time: a pass gives player q of the
 * block the cost w · W^(last - q) for taking position w, so the cheapest solution is the
 * lexicographically smallest list of the block's positions (base-W digits compare as the list does).
 * The block is then fixed where the pass put it, and the next block goes. A block already all at
 * position 0 needs no pass.
 */
function solveLexicographic(
  highs: Highs,
  { P, W, data }: ChoiceModel,
  totalOf: (positions: number[]) => number,
  options: HighsSolverOptions,
): number[] | undefined {
  return highs.withModel(data, (model) => {
    model.options.set(OPTIONS)
    const initial = run(model, P, W, data.colCost)
    if (initial === 'stale') throw new Error('HiGHS handed back a solution it did not find')
    if (!initial) return undefined
    let solved = initial

    const best = totalOf(solved.positions)
    const objective: number[] = []
    data.colCost.forEach((cost, col) => {
      if (cost !== 0) objective.push(col)
    })
    model.addRow(-highs.infinity, best + objectiveSlack(best), {
      indices: objective,
      values: objective.map((col) => data.colCost[col] ?? 0),
    })
    model.changeColsCost({ kind: 'range', from: 0, to: data.numCols - 1 }, new Float64Array(data.numCols))
    // With presolve, HiGHS has been seen to call a tie-break pass optimal at a worse objective than a
    // feasible plan reaches, so the passes run without it.
    model.options.set({ presolve: 'off' })

    const k = playersPerPass(W, P, options.maxPlayersPerPass ?? Infinity)
    for (let first = 0; first < P; first += k) {
      const last = Math.min(P, first + k) - 1
      if (solved.positions.slice(first, last + 1).some((w) => w > 0)) {
        const block = { kind: 'range', from: first * W, to: last * W + W - 1 } as const
        const costs = new Float64Array((last - first + 1) * W)
        for (let q = first; q <= last; q++) {
          const weight = W ** (last - q)
          for (let w = 0; w < W; w++) costs[(q - first) * W + w] = w * weight
        }
        const passCost = new Float64Array(data.numCols)
        passCost.set(costs, first * W)
        // Started from the previous plan, which still meets every row. If HiGHS hands that start
        // back instead of the solution it found, the pass runs again with no start.
        model.changeColsCost(block, costs)
        model.setSolution({ colValue: solved.colValue })
        let next = run(model, P, W, passCost)
        if (next === 'stale') {
          model.changeColsCost(block, costs)
          next = run(model, P, W, passCost)
        }
        if (next === 'stale') throw new Error('HiGHS handed back a solution it did not find')
        if (!next) throw new Error('HiGHS lost the optimal solution in a tie-break pass')
        solved = next
        model.changeColsCost(block, new Float64Array(costs.length))
      }
      for (let q = first; q <= last; q++) model.changeColBounds(q * W + (solved.positions[q] ?? 0), 1, 1)
    }
    return solved.positions
  })
}

function solveStage1(input: OptimiserInput, highs: Highs, options: HighsSolverOptions): Stage1Result {
  const playerIds = sortedYesPlayers(input).map((p) => p.id)
  const gameIds = sortedGames(input).map((g) => g.id)
  const seatingOf = (positions: number[]) =>
    new Map(positions.map((g, p) => [playerIds[p] ?? '', gameIds[g] ?? '']))
  const totalOf = (positions: number[]) => scoreSeating(input, seatingOf(positions)).total
  const positions = solveLexicographic(highs, buildStage1Model(input, highs), totalOf, options)
  if (!positions) return { status: 'infeasible' }
  const seating = seatingOf(positions)
  return { status: 'optimal', plan: { tables: tablesOf(input, seating), score: scoreSeating(input, seating) } }
}

export function createHighsSolver(options: HighsSolverOptions = {}): Stage1Solver {
  return {
    async solve(input) {
      // Decided without loading HiGHS: no Yes players is the empty plan, no games seats nobody.
      if (sortedYesPlayers(input).length === 0) {
        return { status: 'optimal', plan: { tables: [], score: scoreSeating(input, new Map()) } }
      }
      if (input.games.length === 0) return { status: 'infeasible' }
      return solveStage1(input, await loadHighs(), options)
    },
  }
}

export const highsSolver: Stage1Solver = createHighsSolver()

interface MaybeChoices {
  /** Maybes in id order. */
  maybeIds: string[]
  G: number
  /** Seats left at each game, in tie-break order: max_g less stage 1's players, 0 if it does not run. */
  room: number[]
  /** Each Maybe's choices: [game position, rank] for every running game they ranked with room. */
  choices: [number, number][][]
}

function maybeChoices(input: OptimiserInput, stage1: Plan): MaybeChoices {
  const games = sortedGames(input)
  const room = games.map((game) => {
    const table = stage1.tables.find((t) => t.gameId === game.id)
    return table ? game.maxPlayers - table.playerIds.length : 0
  })
  const maybes = sortedMaybePlayers(input)
  const choices = maybes.map((m) =>
    games.flatMap((game, g): [number, number][] => {
      const rank = m.ranking.find((r) => r.gameId === game.id)?.rank
      return rank !== undefined && (room[g] ?? 0) > 0 ? [[g, rank]] : []
    }),
  )
  return { maybeIds: maybes.map((m) => m.id), G: games.length, room, choices }
}

/**
 * Stage 2. Columns: x_mw (binary) at m·W + w with W = G + 1: position w < G is the game in tie-break
 * position w, and position G is "unseated". x_mg is fixed at 0 unless game g runs, has room and
 * Maybe m ranked it. Rows: every Maybe takes one position; Σ_m x_mg ≤ room_g at every game.
 *
 * A seat costs its rank and "unseated" costs U = n · R + 1, with n Maybes and R the largest rank
 * among their choices. A seating with one Maybe more saves at least U and its seats add at most n · R,
 * so the optimum seats as many Maybes as possible, then has the least rank sum.
 */
function buildStage2Model(
  highs: Highs,
  { maybeIds, G, room, choices }: MaybeChoices,
): { model: ChoiceModel; unseatedCost: number } {
  const P = maybeIds.length
  const W = G + 1
  const numCols = P * W
  const largestRank = Math.max(1, ...choices.flat().map(([, rank]) => rank))
  const unseatedCost = P * largestRank + 1

  const colCost = new Float64Array(numCols)
  const colLower = new Float64Array(numCols)
  const colUpper = new Float64Array(numCols)
  const integrality = new Int32Array(numCols).fill(highs.constants.variableType.integer)
  choices.forEach((mine, m) => {
    for (const [g, rank] of mine) {
      colCost[m * W + g] = rank
      colUpper[m * W + g] = 1
    }
    colCost[m * W + G] = unseatedCost
    colUpper[m * W + G] = 1
  })

  const { row, finish } = rowBuilder()
  const positions = Array.from({ length: W }, (_, w) => w)
  maybeIds.forEach((_, m) => row(1, 1, positions.map((w): Entry => [m * W + w, 1])))
  room.forEach((seats, g) => row(-highs.infinity, seats, maybeIds.map((_, m): Entry => [m * W + g, 1])))

  return { model: { P, W, data: finish({ numCols, colCost, colLower, colUpper, integrality }) }, unseatedCost }
}

function maybePlanOf(input: OptimiserInput, maybeIds: string[], gameOf: (m: number) => string | undefined): MaybePlan {
  const seating = new Map<string, string>()
  maybeIds.forEach((id, m) => {
    const gameId = gameOf(m)
    if (gameId !== undefined) seating.set(id, gameId)
  })
  const players = new Map(input.players.map((p) => [p.id, p]))
  let rankSum = 0
  for (const [id, gameId] of seating) rankSum += players.get(id)?.ranking.find((r) => r.gameId === gameId)?.rank ?? 0
  return { tables: tablesOf(input, seating), unseated: maybeIds.filter((id) => !seating.has(id)), rankSum }
}

export function createHighsStage2Solver(options: HighsSolverOptions = {}): Stage2Solver {
  return {
    async solve(input, stage1) {
      const layout = maybeChoices(input, stage1)
      const { maybeIds, G, choices } = layout
      // Decided without loading HiGHS: no Maybe has a running game they ranked with room.
      if (choices.every((mine) => mine.length === 0)) return maybePlanOf(input, maybeIds, () => undefined)
      const highs = await loadHighs()
      const { model, unseatedCost } = buildStage2Model(highs, layout)
      const costOf = (m: number, w: number) =>
        w === G ? unseatedCost : (choices[m]?.find(([g]) => g === w)?.[1] ?? Infinity)
      const totalOf = (positions: number[]) => positions.reduce((sum, w, m) => sum + costOf(m, w), 0)
      const positions = solveLexicographic(highs, model, totalOf, options)
      // Every Maybe unseated meets every row, so the model is never infeasible.
      if (!positions) throw new Error('HiGHS found no Maybe seating')
      const gameIds = sortedGames(input).map((g) => g.id)
      return maybePlanOf(input, maybeIds, (m) => gameIds[positions[m] ?? G])
    },
  }
}

export const highsStage2Solver: Stage2Solver = createHighsStage2Solver()
