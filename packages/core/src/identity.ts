/**
 * Player identity (FR-ID-1 to 4): the player ID and device secret the client makes, the display name
 * players choose, and the request bodies of the player endpoints. The client and the Worker validate
 * with these same schemas.
 */
import { z } from 'zod'
import { API_LIMITS } from './limits.ts'

// See optimiser/schema.ts: Zod must not probe for `new Function` under the app's CSP.
z.config({ jitless: true })

export const IDENTITY_LIMITS = Object.freeze({
  /** Shortest display name, in characters (FR-ID-1). */
  displayNameMin: 2,
  /** Longest display name, in characters (FR-ID-1). */
  displayNameMax: 24,
  /** Longest text read as a display name before it is trimmed: anything longer is refused unread. */
  displayNameInput: 100,
  /** The device secret: 16 random bytes (128 bits), as lower-case hex. */
  secretHexLength: 32,
})

/** A UUIDv4 in the lower-case form `crypto.randomUUID()` makes. */
export const playerIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'must be a lower-case UUIDv4')

/** The device secret: exactly 128 bits as lower-case hex. */
export const playerSecretSchema = z
  .string()
  .regex(new RegExp(`^[0-9a-f]{${IDENTITY_LIMITS.secretHexLength}}$`), 'must be 32 lower-case hex digits')

/**
 * Letters and digits of any script with their accents, spaces, and `.`, `'`, `’` and `-`. Nothing that
 * is markup, a control or formatting character, or an emoji.
 */
const DISPLAY_NAME_CHARACTERS = /^[\p{L}\p{M}\p{N} .'’-]+$/u

/** Composed (NFC), trimmed, and with each run of spaces made one space. */
export function tidyText(text: string): string {
  return text.normalize('NFC').trim().replace(/ +/g, ' ')
}

/**
 * One line of free text that other members read, such as a location or a game's name: tidied, then 1
 * to `API_LIMITS.textFieldMax` characters, all matched by `allowed`.
 */
export const freeTextSchema = (allowed: RegExp, message: string) =>
  z
    .string()
    .max(API_LIMITS.textFieldMax)
    .transform(tidyText)
    .refine(text => allowed.test(text), message)
    // Again after tidying: composing can lengthen a few rare characters.
    .refine(text => text.length <= API_LIMITS.textFieldMax, `use up to ${API_LIMITS.textFieldMax} characters`)

/** The query of a type-ahead endpoint: what has been typed so far. */
export const typeAheadQuerySchema = z.strictObject({
  q: z.string().max(API_LIMITS.textFieldMax).default('').transform(tidyText),
})

/** A display name: tidied, then 2 to 24 characters from the allowed set. */
export const displayNameSchema = z
  .string()
  .max(IDENTITY_LIMITS.displayNameInput)
  .transform(tidyText)
  .refine(name => DISPLAY_NAME_CHARACTERS.test(name), 'use letters, digits, spaces and . \' -')
  .refine(name => {
    const length = [...name].length
    return length >= IDENTITY_LIMITS.displayNameMin && length <= IDENTITY_LIMITS.displayNameMax
  }, `use ${IDENTITY_LIMITS.displayNameMin} to ${IDENTITY_LIMITS.displayNameMax} characters`)

/**
 * `POST /players`. The player ID and secret are not in the body: like every request, registration
 * carries them in the `X-Player-Id` and `X-Player-Secret` headers.
 */
export const registerPlayerBodySchema = z.strictObject({ displayName: displayNameSchema })
export type RegisterPlayerBody = z.infer<typeof registerPlayerBodySchema>

/** `PATCH /players/:playerId`: rename, or delete (FR-ID-4, NFR-5). One or the other. */
export const updatePlayerBodySchema = z.union([
  z.strictObject({ displayName: displayNameSchema }),
  z.strictObject({ delete: z.literal(true) }),
])
export type UpdatePlayerBody = z.infer<typeof updatePlayerBodySchema>

/**
 * What the player endpoints answer with. Never the secret or its hash.
 *
 * Every answer schema in this package is a `z.object`, which leaves out fields it does not know, so an
 * installed app still opens answers from a newer server (answers.test.ts). Request bodies are
 * `z.strictObject`: the server refuses what it does not know.
 */
export const playerViewSchema = z.object({ id: playerIdSchema, displayName: displayNameSchema })
export type PlayerView = z.infer<typeof playerViewSchema>

/**
 * The key two names are compared by: composed (NFC), lower-cased, and with everything but letters and
 * digits removed, so "Sam K." and "sam k" are one name. Accents are kept ("Zoë" is not "Zoe"). A name
 * with no letter or digit keeps its punctuation, so "!!!" and "???" are two names, not one empty key.
 */
export function nameKey(name: string): string {
  const lower = name.normalize('NFC').toLowerCase()
  return lower.replace(/[^\p{L}\p{M}\p{N}]/gu, '') || lower.replace(/\s/g, '')
}

/** The first of `others` that matches `name` by name key, if any (FR-ID-3: warn, but allow). */
export function findDuplicateName(name: string, others: readonly string[]): string | undefined {
  const key = nameKey(name)
  return others.find(other => nameKey(other) === key)
}
