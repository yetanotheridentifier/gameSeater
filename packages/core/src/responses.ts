/**
 * Responses to a night (FR-RP-1 to 6): whether a player is coming, the games they would play in order,
 * and which they can teach. The request and answer bodies of the response endpoints, which the client
 * and the Worker validate with these same schemas.
 */
import { z } from 'zod'
import { displayNameSchema, playerIdSchema } from './identity.ts'
import { OPTIMISER_LIMITS, rankingOf } from './optimiser/schema.ts'
import { suggestionIdSchema } from './suggestions.ts'

/** Yes, Maybe or No (FR-RP-1). The optimiser's `Attendance` is the first two: it never sees a No. */
export const replySchema = z.enum(['yes', 'maybe', 'no'])
export type Reply = z.infer<typeof replySchema>
/** A reply that means the player may be there, so their ranking and teaching count. */
export const comingSchema = replySchema.exclude(['no'])

const rankedGame = {
  gameId: suggestionIdSchema,
  rank: z.number().int().min(1).max(OPTIMISER_LIMITS.games),
  canTeach: z.boolean(),
}

/**
 * `PUT /nights/:nightId/my-response`: the whole response, which replaces the one before it. Ranks run
 * from 1 with no gaps or ties (FR-RP-2). A No may carry a ranking: it is kept, in case the player
 * changes back, and counts for nothing until they do. While the night is finding a date there is no
 * attendance to give, only the ranking (FR-DP-3); once it has a date, attendance is needed.
 */
export const saveResponseBodySchema = z.strictObject({
  attendance: replySchema.optional(),
  ranking: rankingOf(z.strictObject(rankedGame)),
})
export type SaveResponseBody = z.infer<typeof saveResponseBodySchema>

/** `GET /nights/:nightId/my-response`: the caller's own, first choice first. No attendance before they reply. */
export const myResponseSchema = z.object({
  attendance: replySchema.nullable(),
  ranking: rankingOf(z.object(rankedGame)),
})
export type MyResponse = z.infer<typeof myResponseSchema>

/**
 * `GET /nights/:nightId/responses`, for the night's organiser and group admins (FR-RP-6): everyone who said Yes or
 * Maybe, with their ranking, as the optimiser takes it.
 */
export const nightResponsesSchema = z.array(
  z.object({
    playerId: playerIdSchema,
    displayName: displayNameSchema,
    attendance: comingSchema,
    ranking: rankingOf(z.object(rankedGame)),
  }),
)
export type NightResponses = z.infer<typeof nightResponsesSchema>
