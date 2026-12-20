/**
 * The table optimiser's input and output, as docs/requirements.md "Table optimiser" defines them.
 * docs/optimiser.md describes the model as implemented and the readings taken where the spec is open.
 */

/** Attendance of a player the optimiser seats. "No" players are left out of the input. */
export type Attendance = 'yes' | 'maybe'

/** One game in a player's ranked list: 1 is most wanted, then 2, 3 and so on, with no gaps. */
export interface RankedGame {
  gameId: string
  rank: number
  /** "Can teach" (FR-RP-4). Only counts for a Yes player: a teacher must be a Yes player (FR-TP-5). */
  canTeach: boolean
}

export interface OptimiserPlayer {
  id: string
  attendance: Attendance
  /** Games this player ranked. A game missing from the list is unranked: "would rather not". */
  ranking: RankedGame[]
}

/**
 * A suggested game. The bounds are resolved before the optimiser sees them (the suggestion's
 * defaults of preferred - 1 and + 1, never below 2, belong to the suggestion, FR-GS-2).
 */
export interface OptimiserGame {
  id: string
  /** Suggestion creation time, in milliseconds since the epoch: the first tie-break key. */
  createdAt: number
  /** n_g */
  preferredPlayers: number
  /** min_g */
  minPlayers: number
  /** max_g */
  maxPlayers: number
}

export interface Weights {
  /** λ: the cost of one seat off a table's preferred count, against one place in a ranking. */
  deviation: number
  /** M: the cost of seating a player at a game they did not rank. */
  unranked: number
}

/** The spec's defaults: λ = 1.5 and M = 100. */
export const DEFAULT_WEIGHTS: Readonly<Weights> = Object.freeze({ deviation: 1.5, unranked: 100 })

export interface OptimiserInput {
  players: OptimiserPlayer[]
  games: OptimiserGame[]
  /** Defaults to DEFAULT_WEIGHTS. */
  weights?: Weights
}

/** The objective's three terms and their weighted total. */
export interface Score {
  /** Σ r_pg x_pg over seats at ranked games. */
  rankSum: number
  /** Σ d_g: seats off the preferred count, summed over running tables. */
  deviation: number
  /** Σ u_pg: seats at a game the player did not rank. */
  unrankedSeats: number
  /** rankSum + λ · deviation + M · unrankedSeats */
  total: number
}

export interface Table {
  gameId: string
  /** Sorted by player id. */
  playerIds: string[]
}

/** A stage 1 plan: every Yes player seated at one running table. */
export interface Plan {
  /** Running tables only, in tie-break game order (creation time, then game id). */
  tables: Table[]
  score: Score
}

export type Stage1Result = { status: 'optimal'; plan: Plan } | { status: 'infeasible' }

/**
 * Stage 1 of the two-stage solve: Yes players only, Maybes left out. Returns the optimal plan under
 * the hard constraints, choosing among equally good plans by the tie-break rule, or "infeasible" when
 * no plan meets them.
 */
export interface Stage1Solver {
  solve(input: OptimiserInput): Promise<Stage1Result>
}
