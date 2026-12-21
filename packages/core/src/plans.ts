/**
 * Table plans (FR-TP-1 to 5, FR-TP-7): who sits at which game, the request and answer bodies of the plan
 * endpoints, and how any plan, the solver's or one edited by hand, is scored and checked. The client and
 * the Worker use these same functions, so both work out the same warnings from the same responses.
 *
 * A plan is only IDs: names, picks and teachers are looked up when it is shown.
 */
import { z } from 'zod'
import { displayNameSchema, playerIdSchema } from './identity.ts'
import { API_LIMITS } from './limits.ts'
import { OPTIMISER_LIMITS } from './optimiser/schema.ts'
import { compareGames, scoreSeating } from './optimiser/score.ts'
import type { Attendance, OptimiserInput, Score, Table, TwoStageResult, Warning } from './optimiser/types.ts'
import { planWarnings } from './optimiser/warnings.ts'
import type { NightResponses } from './responses.ts'
import { gameNameSchema, playerRange, suggestionIdSchema, type Suggestion } from './suggestions.ts'

export const PLAN_LIMITS = Object.freeze({
  /** Saved versions of a night's plan kept, latest first; the one members see is always kept as well. */
  versionsPerNight: 20,
})

/** One table: a game and everyone at it, Yes and Maybe players alike. */
export type PlanTable = Table

const table = {
  gameId: suggestionIdSchema,
  playerIds: z.array(playerIdSchema).min(1).max(OPTIMISER_LIMITS.players),
}

const distinct = (values: string[]) => new Set(values).size === values.length

/** A plan's tables: at most one for each game, and nobody seated twice. */
const tablesOf = <T extends z.ZodType<PlanTable>>(planTable: T) =>
  z
    .array(planTable)
    .max(API_LIMITS.suggestionsPerNight)
    .refine(tables => distinct(tables.map(({ gameId }) => gameId)), 'has a game at more than one table')
    .refine(tables => distinct(tables.flatMap(({ playerIds }) => playerIds)), 'seats a player more than once')

/**
 * `POST /nights/:nightId/plans`, for whoever manages the night: the client's new plan ID, the whole plan,
 * and whether to publish it to the group or keep it as a draft.
 */
export const savePlanBodySchema = z.strictObject({
  id: playerIdSchema,
  tables: tablesOf(z.strictObject(table)),
  publish: z.boolean(),
})
export type SavePlanBody = z.infer<typeof savePlanBodySchema>

const planTablesSchema = tablesOf(z.object(table))

/** `GET /nights/:nightId/plans`, for whoever manages the night: what the plan screen needs beyond the responses. */
export const planningSchema = z.object({
  /** Members who have not said Yes, Maybe or No. */
  notReplied: z.array(displayNameSchema),
  /** The plan as last saved, and the version members see; null until one is saved since the last lock. */
  plan: z.object({ tables: planTablesSchema, published: planTablesSchema.nullable() }).nullable(),
  /**
   * Whether the published plan replaced a different one that members had seen since the night was last
   * locked: the shared text then starts "Updated plan". About what members have seen, so nothing of a
   * draft. Absent from an older Worker.
   */
  updatedPlan: z.boolean().optional(),
})
export type Planning = z.infer<typeof planningSchema>

/**
 * A table of the published plan as one member sees it (FR-TP-7). It carries nothing that comes from a
 * ranking but who is teaching: no pick, score or warning, and no player's ID.
 */
export const publishedTableSchema = z.object({
  /** Tables are numbered from 1 in the order their games were suggested, the same for every member. */
  number: z.number().int().positive(),
  gameName: gameNameSchema,
  preferredPlayers: z.number().int().positive(),
  /** The caller sits here. */
  yours: z.boolean(),
  /** In the order `arrangeSeats` puts them. Nobody is teaching at a table with no teacher. */
  players: z.array(
    z.object({
      /** Null for someone who has left the group or deleted themself. */
      displayName: displayNameSchema.nullable(),
      you: z.boolean(),
      maybe: z.boolean(),
      teaching: z.boolean(),
    }),
  ),
})
export type PublishedTable = z.infer<typeof publishedTableSchema>

/** `GET /nights/:nightId/plan`: every table of the published plan, or null when none is published. */
export const publishedPlanSchema = z.array(publishedTableSchema).nullable()
export type PublishedPlan = z.infer<typeof publishedPlanSchema>

/** The night's responses and live games, oldest first, as the optimiser takes them. */
export function planInput(
  responses: readonly Pick<NightResponses[number], 'playerId' | 'attendance' | 'ranking'>[],
  games: readonly Pick<Suggestion, 'id' | 'preferredPlayers' | 'minPlayers' | 'maxPlayers'>[],
): OptimiserInput {
  return {
    players: responses.map(({ playerId, attendance, ranking }) => ({ id: playerId, attendance, ranking })),
    // The tie-break needs only the order the games were suggested in, not the times.
    games: games.map((game, createdAt) => {
      const { min, max } = playerRange(game)
      return { id: game.id, createdAt, preferredPlayers: game.preferredPlayers, minPlayers: min, maxPlayers: max }
    }),
  }
}

/** Tables in the order their games were suggested, players by ID: the one way each plan is written. */
function inOrder(input: OptimiserInput, tables: readonly PlanTable[]): PlanTable[] {
  const order = [...input.games].sort(compareGames).map(({ id }) => id)
  return tables
    .map(({ gameId, playerIds }) => ({ gameId, playerIds: [...playerIds].sort() }))
    .sort((a, b) => order.indexOf(a.gameId) - order.indexOf(b.gameId))
}

/** The optimiser's answer as one plan, Maybes at their tables. With no games to play, a plan with no tables. */
export function planTablesOf(result: TwoStageResult): PlanTable[] {
  if (result.status === 'no-games') return []
  return result.plan.tables.map(({ gameId, playerIds }) => ({
    gameId,
    playerIds: [...playerIds, ...(result.maybes.tables.find(maybes => maybes.gameId === gameId)?.playerIds ?? [])].sort(),
  }))
}

/** Whether two plans seat the same players at the same games, however each is written. */
export function samePlan(a: readonly PlanTable[], b: readonly PlanTable[]): boolean {
  const written = (tables: readonly PlanTable[]) =>
    JSON.stringify(tables.map(({ gameId, playerIds }) => [gameId, ...[...playerIds].sort()].join()).sort())
  return written(a) === written(b)
}

/**
 * Everyone coming who has no seat in the plan: those who said Yes, then those who said Maybe, each in the
 * order `input` has them. That is the order they joined the group, as at a table (`arrangeSeats`), so it
 * says nothing of their rankings.
 */
export function unseatedPlayers(input: OptimiserInput, tables: readonly PlanTable[]): string[] {
  const seated = new Set(tables.flatMap(({ playerIds }) => playerIds))
  const left = input.players.filter(({ id }) => !seated.has(id))
  return (['yes', 'maybe'] as const).flatMap(reply => left.filter(({ attendance }) => attendance === reply).map(({ id }) => id))
}

/**
 * The score of a plan, over the Yes players as the optimiser counts it, and every rule it breaks
 * (FR-TP-3, FR-TP-4). `blocksPublishing` says which of those stop it being published.
 */
export function assessPlan(input: OptimiserInput, tables: readonly PlanTable[]): { score: Score; warnings: Warning[] } {
  const attendance = new Map(input.players.map(player => [player.id, player.attendance]))
  const seating = (reply: Attendance) =>
    tables
      .map(({ gameId, playerIds }) => ({ gameId, playerIds: playerIds.filter(id => attendance.get(id) === reply) }))
      .filter(({ playerIds }) => playerIds.length > 0)
  const yes = seating('yes')
  const score = scoreSeating(input, new Map(yes.flatMap(({ gameId, playerIds }) => playerIds.map(id => [id, gameId]))))
  const unseated = unseatedPlayers(input, tables).filter(id => attendance.get(id) === 'maybe')
  return {
    score,
    warnings: planWarnings(input, { tables: yes, score }, { tables: seating('maybe'), unseated, rankSum: 0 }),
  }
}

/** The plan with a player at `gameId`, whose table opens if it was not running, or with no seat for null. */
export function movePlayer(
  input: OptimiserInput,
  tables: readonly PlanTable[],
  playerId: string,
  gameId: string | null,
): PlanTable[] {
  const left = tables.map(at => ({ ...at, playerIds: at.playerIds.filter(id => id !== playerId) }))
  if (gameId !== null) {
    const target = left.find(at => at.gameId === gameId)
    if (target) target.playerIds.push(playerId)
    else left.push({ gameId, playerIds: [playerId] })
  }
  return inOrder(input, left.filter(({ playerIds }) => playerIds.length > 0))
}

/**
 * A table's players in the order it shows them, given in the order they joined the group: its teacher,
 * the other Yes players, the Maybes, then anyone who has gone (null). When several could teach, the first
 * of them does. Neither choice looks at rankings, since every member sees them.
 */
export function arrangeSeats<T extends { attendance: Attendance | null; canTeach: boolean }>(
  seats: readonly T[],
): (T & { teaching: boolean })[] {
  const teacher = seats.find(({ attendance, canTeach }) => attendance === 'yes' && canTeach)
  const place = (seat: T) =>
    seat === teacher ? 0 : seat.attendance === 'yes' ? 1 : seat.attendance === 'maybe' ? 2 : 3
  return [...seats].sort((a, b) => place(a) - place(b)).map(seat => ({ ...seat, teaching: seat === teacher }))
}
