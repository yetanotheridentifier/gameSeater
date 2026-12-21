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

/**
 * "optimal": the best plan under the hard rules, or, when no plan meets them, the best plan with the
 * teacher and size rules softened (see docs/optimiser.md). "no-games": there are Yes players but no
 * game to seat them at, the one input that has no plan at all.
 */
export type Stage1Result = { status: 'optimal'; plan: Plan } | { status: 'no-games' }

/**
 * Stage 1 of the two-stage solve: Yes players only, Maybes left out. Returns the optimal plan under
 * the hard constraints, choosing among equally good plans by the tie-break rule. When no plan meets
 * them it re-solves with the teacher rule (a Yes teacher at every running table) and the size rule
 * (min and max) softened under penalties large enough that the plan breaks them as little as possible:
 * first the fewest seats outside a table's range, then the fewest tables without a teacher, then the
 * spec objective. A Yes player is always seated unless there is no game at all.
 */
export interface Stage1Solver {
  solve(input: OptimiserInput): Promise<Stage1Result>
}

/**
 * Stage 2's result: where the Maybes sit, given stage 1's plan. Yes players are not in it, and
 * nothing in it changes stage 1's plan or score.
 */
export interface MaybePlan {
  /** Running games that seat at least one Maybe, in tie-break game order, Maybe ids sorted. */
  tables: Table[]
  /** Maybes with no seat: "unseated, if coming". Sorted by id. */
  unseated: string[]
  /** Σ r_pg over the seated Maybes. A Maybe only ever sits at a game they ranked. */
  rankSum: number
}

/**
 * Stage 2 of the two-stage solve: with stage 1's plan fixed, seats as many Maybes as possible at
 * running games they ranked without breaking any table's maximum, then the least rank sum, choosing
 * among equally good seatings by the tie-break rule. It always succeeds: seating nobody is valid.
 */
export interface Stage2Solver {
  solve(input: OptimiserInput, stage1: Plan): Promise<MaybePlan>
}

/**
 * Something the plan's organiser should see (FR-TP-3). Each names the rule a plan breaks and carries
 * what the plan screen needs to show it; docs/optimiser.md maps each to the designs.
 *
 * - `off-count`: a running table outside its player range. Below the minimum counts Yes players only
 *   (a table reaches its minimum with Yes players alone, FR-TP-5); above the maximum counts everyone
 *   seated there. The only warning that blocks publishing (FR-TP-4).
 * - `no-teacher`: a running table with no Yes player who ranked its game and can teach it.
 * - `unranked-seat`: a player seated at a game they did not rank.
 * - `yes-unseated`: a Yes player with no seat. The solver always seats them, so only a plan edited by hand
 *   has this.
 * - `maybe-unseated`: a Maybe with no seat ("unseated, if coming").
 */
export type Warning =
  | { type: 'off-count'; gameId: string; side: 'below-min'; confirmed: number; min: number }
  | { type: 'off-count'; gameId: string; side: 'above-max'; seated: number; max: number }
  | { type: 'no-teacher'; gameId: string }
  | { type: 'unranked-seat'; gameId: string; playerId: string }
  | { type: 'yes-unseated'; playerId: string }
  | { type: 'maybe-unseated'; playerId: string }

export type WarningType = Warning['type']

/**
 * Both stages: stage 1's plan, stage 2's Maybe seating over it, and the warnings for the two
 * together. "no-games" when there are Yes players and no game.
 */
export type TwoStageResult =
  | { status: 'optimal'; plan: Plan; maybes: MaybePlan; warnings: Warning[] }
  | { status: 'no-games' }
