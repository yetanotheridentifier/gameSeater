/**
 * Game suggestions (FR-GS-1 to 4): a game's name and player counts, how two names are told to be the
 * same game, and the request and answer bodies of the suggestion endpoints. The client and the Worker
 * validate with these same schemas.
 */
import { z } from 'zod'
import { freeTextSchema, nameKey, playerIdSchema } from './identity.ts'
import { API_LIMITS } from './limits.ts'
import { OPTIMISER_LIMITS } from './optimiser/schema.ts'

/** The fewest and most players any of a game's three counts can say: what the optimiser accepts. */
export const PLAYER_COUNT = Object.freeze({ min: 2, max: OPTIMISER_LIMITS.playersPerGame })

/** A suggestion ID: a UUIDv4 the client makes, like a player ID. */
export const suggestionIdSchema = playerIdSchema

/**
 * A game's name. Letters and digits of any script with their accents, punctuation, spaces, currency
 * signs and the few symbols that turn up in titles: no markup, control character or emoji.
 */
export const gameNameSchema = freeTextSchema(
  /^[\p{L}\p{M}\p{N}\p{P}\p{Sc}+=°™®© ]+$/u,
  'use letters, digits, spaces and punctuation',
)

const playerCount = z.number().int().min(PLAYER_COUNT.min).max(PLAYER_COUNT.max)

/** What a suggester sets. A min or max of null is automatic: it follows Best (`playerRange`). */
const game = {
  name: gameNameSchema,
  /** "Best" on screen. */
  preferredPlayers: playerCount,
  minPlayers: playerCount.nullable().default(null),
  maxPlayers: playerCount.nullable().default(null),
}

type PlayerCounts = { preferredPlayers: number; minPlayers: number | null; maxPlayers: number | null }

const minFits = ({ minPlayers, preferredPlayers }: PlayerCounts) => minPlayers === null || minPlayers <= preferredPlayers
const maxFits = ({ maxPlayers, preferredPlayers }: PlayerCounts) => maxPlayers === null || maxPlayers >= preferredPlayers
const minMessage = { path: ['minPlayers'], message: 'must not be above preferredPlayers' }
const maxMessage = { path: ['maxPlayers'], message: 'must not be below preferredPlayers' }

/** `POST /nights/:nightId/suggestions`: the client's new suggestion ID, and the game. */
export const createSuggestionBodySchema = z
  .strictObject({ id: suggestionIdSchema, ...game })
  .refine(minFits, minMessage)
  .refine(maxFits, maxMessage)
export type CreateSuggestionBody = z.infer<typeof createSuggestionBodySchema>

/** `PATCH /suggestions/:suggestionId`: edit, for the suggester only, or withdraw, for a group admin too (FR-GS-4). */
export const updateSuggestionBodySchema = z.union([
  z.strictObject(game).refine(minFits, minMessage).refine(maxFits, maxMessage),
  z.strictObject({ withdraw: z.literal(true) }),
])
export type UpdateSuggestionBody = z.infer<typeof updateSuggestionBodySchema>
export type GameDetails = Omit<CreateSuggestionBody, 'id'>

/** A suggested game as one member sees it on a night (S6). */
export const suggestionSchema = z.object({
  id: suggestionIdSchema,
  ...game,
  /** The caller suggested it and the night still takes changes: they may edit and withdraw it. */
  canEdit: z.boolean(),
  /** How many of the members who said Yes or Maybe ranked it, and how many of those can teach it (FR-RP-6). */
  rankedBy: z.number().int().nonnegative(),
  teachers: z.number().int().nonnegative(),
})
export type Suggestion = z.infer<typeof suggestionSchema>

/**
 * The fewest and most players a game takes: what its suggester set, or else one either side of Best
 * (FR-GS-2), held to `PLAYER_COUNT`. The only statement of the defaults.
 */
export function playerRange({ preferredPlayers, minPlayers, maxPlayers }: PlayerCounts): { min: number; max: number } {
  return {
    min: minPlayers ?? Math.max(preferredPlayers - 1, PLAYER_COUNT.min),
    max: maxPlayers ?? Math.min(preferredPlayers + 1, PLAYER_COUNT.max),
  }
}

/**
 * The game already on the night that `name` names again (FR-GS-3), compared by `nameKey` as the server
 * does. `exceptId` is the suggestion being edited, which may keep its own name.
 */
export function findSuggestion<T extends { id: string; name: string }>(
  name: string,
  suggestions: readonly T[],
  exceptId?: string,
): T | undefined {
  const key = nameKey(name)
  return suggestions.find(suggestion => suggestion.id !== exceptId && nameKey(suggestion.name) === key)
}

/** `GET /groups/:groupId/games`: names suggested on the group's nights that start with what was typed. */
export const gameNameListSchema = z.array(gameNameSchema)

/**
 * The first `API_LIMITS.typeAheadOffers` of `names` that start with `typed`, in the order given. As in
 * `nameKey`, case, spaces and punctuation do not count; nor do accents, so "cafe" finds "Café" and
 * nobody adds a second spelling. Accents still tell two games apart on a night (`findSuggestion`).
 */
export function matchingGameNames(typed: string, names: readonly string[]): string[] {
  const start = withoutAccents(nameKey(typed))
  return names
    .filter(name => withoutAccents(nameKey(name)).startsWith(start))
    .slice(0, API_LIMITS.typeAheadOffers)
}

const withoutAccents = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '')
