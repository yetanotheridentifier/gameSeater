/**
 * The brute-force reference solver for stage 1: the oracle the HiGHS solver is tested against.
 *
 * It enumerates every seating of the Yes players, one game each, keeps those that meet the hard
 * constraints, and returns the one with the lowest objective. It is written to be obviously right
 * rather than fast, so it refuses more than 8 Yes players. The only shortcuts skip branches that
 * cannot matter: one that overfills a table, and one whose seat costs so far already reach the best
 * total found (every term of the objective is non-negative).
 *
 * Tie-break: players are taken in id order and games in tie-break order (creation time, then id), and
 * seatings are enumerated depth first, so they come out in lexicographic order of "game index per
 * player". Only a strictly better score replaces the best so far, so among equally good seatings the
 * lexicographically first wins: the player with the smallest id gets the earliest-created game that
 * any optimal plan allows them, then the next player, and so on.
 */
import { scoreSeating, sortedGames, sortedYesPlayers, tablesOf } from './score.ts'
import { DEFAULT_WEIGHTS, type OptimiserInput, type Score, type Stage1Result, type Stage1Solver } from './types.ts'

export const MAX_BRUTE_FORCE_PLAYERS = 8

/** Two totals closer than this are equal: scores are sums of small integers and λ multiples. */
const EPSILON = 1e-9

/** Whether a seating of the Yes players (id to game id) meets every stage 1 hard constraint. */
export function isFeasibleSeating(input: OptimiserInput, seating: ReadonlyMap<string, string>): boolean {
  const players = new Map(input.players.map((p) => [p.id, p]))
  for (const p of sortedYesPlayers(input)) if (!seating.has(p.id)) return false
  for (const game of input.games) {
    const seated = [...seating].filter(([, g]) => g === game.id).map(([id]) => players.get(id))
    if (seated.length === 0) continue
    if (seated.some((p) => p?.attendance !== 'yes')) return false
    if (seated.length < game.minPlayers || seated.length > game.maxPlayers) return false
    const hasTeacher = seated.some((p) => p?.ranking.some((r) => r.gameId === game.id && r.canTeach))
    if (!hasTeacher) return false
  }
  return true
}

export function bruteForceStage1(input: OptimiserInput): Stage1Result {
  const players = sortedYesPlayers(input)
  if (players.length > MAX_BRUTE_FORCE_PLAYERS) {
    throw new Error(`brute force handles at most ${MAX_BRUTE_FORCE_PLAYERS} Yes players`)
  }
  const games = sortedGames(input)
  const weights = input.weights ?? DEFAULT_WEIGHTS
  // seatCost[i][g]: player i's rank for game g, or M if they did not rank it.
  const seatCost = players.map((p) =>
    games.map((game) => p.ranking.find((r) => r.gameId === game.id)?.rank ?? weights.unranked),
  )
  const counts = games.map(() => 0)
  const seating = new Map<string, string>()
  let best: { seating: Map<string, string>; score: Score } | undefined

  const visit = (i: number, partialCost: number) => {
    // Every term of the objective is non-negative, so the seat costs so far are a lower bound on
    // the total: a branch that cannot be strictly better than the best so far is skipped.
    if (best && partialCost >= best.score.total - EPSILON) return
    const player = players[i]
    if (!player) {
      if (!isFeasibleSeating(input, seating)) return
      const score = scoreSeating(input, seating)
      if (!best || score.total < best.score.total - EPSILON) best = { seating: new Map(seating), score }
      return
    }
    games.forEach((game, g) => {
      // A table already at its maximum can take nobody else.
      if ((counts[g] ?? 0) >= game.maxPlayers) return
      counts[g] = (counts[g] ?? 0) + 1
      seating.set(player.id, game.id)
      visit(i + 1, partialCost + (seatCost[i]?.[g] ?? 0))
      seating.delete(player.id)
      counts[g] = (counts[g] ?? 0) - 1
    })
  }
  visit(0, 0)

  if (!best) return { status: 'infeasible' }
  return { status: 'optimal', plan: { tables: tablesOf(input, best.seating), score: best.score } }
}

export const bruteForceSolver: Stage1Solver = {
  solve: (input) => Promise.resolve(bruteForceStage1(input)),
}
