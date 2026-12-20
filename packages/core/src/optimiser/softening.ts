/**
 * The softened re-solve: when no plan meets the hard rules, stage 1 solves again with the teacher
 * rule and the size rule softened under penalties. docs/optimiser.md, "When no plan exists", has
 * the model and why the penalties are what they are.
 */
import { sortedYesPlayers } from './score.ts'
import { DEFAULT_WEIGHTS, type OptimiserInput } from './types.ts'

/** How far a stage 1 seating breaks the two softened rules. */
export interface Violations {
  /** Seats outside a running table's range: Yes players short of min_g plus those over max_g. */
  offCountSeats: number
  /** Running tables with no Yes player who ranked the game and can teach it. */
  untaughtTables: number
}

/** Counts the softened rules a seating of the Yes players (id to game id) breaks. */
export function seatingViolations(input: OptimiserInput, seating: ReadonlyMap<string, string>): Violations {
  const players = new Map(input.players.map((p) => [p.id, p]))
  let offCountSeats = 0
  let untaughtTables = 0
  for (const game of input.games) {
    const seated = [...seating].filter(([, g]) => g === game.id).map(([id]) => players.get(id))
    if (seated.length === 0) continue
    offCountSeats += Math.max(0, game.minPlayers - seated.length) + Math.max(0, seated.length - game.maxPlayers)
    const taught = seated.some((p) => p?.ranking.some((r) => r.gameId === game.id && r.canTeach))
    if (!taught) untaughtTables += 1
  }
  return { offCountSeats, untaughtTables }
}

export interface Penalties {
  /** The cost of one running table without a teacher. */
  teacher: number
  /** The cost of one seat outside a table's range. */
  offCountSeat: number
}

/**
 * Penalties that make the softened objective lexicographic: fewest seats outside a range first, then
 * fewest tables without a teacher, then the spec objective.
 *
 * B bounds the spec objective of any seating: each player's seat costs at most the larger of M and
 * the largest rank they gave, and the total deviation is at most P + Σ n_g (a running table is at
 * most its count plus n_g off). The teacher penalty is above B, so one table fewer without a teacher
 * is worth more than any change in the objective, M seats included. At most G tables lack a
 * teacher, so the seat penalty, above G times the teacher penalty plus B, outweighs both.
 * Both are integers, so the objective stays exact.
 */
export function softPenalties(input: OptimiserInput): Penalties {
  const weights = input.weights ?? DEFAULT_WEIGHTS
  const players = sortedYesPlayers(input)
  const seatBound = players.reduce((sum, p) => sum + Math.max(weights.unranked, ...p.ranking.map((r) => r.rank)), 0)
  const preferred = input.games.reduce((sum, g) => sum + g.preferredPlayers, 0)
  const bound = seatBound + weights.deviation * (players.length + preferred)
  const teacher = Math.floor(bound) + 1
  return { teacher, offCountSeat: input.games.length * teacher + teacher }
}
