/**
 * Who is calling. Every request names its player in two headers, `X-Player-Id` and `X-Player-Secret`
 * (never a URL, cookie or body). The server keeps only the SHA-256 of each secret and compares
 * digests in constant time. docs/security.md says why a fast hash is enough here.
 */
import { playerIdSchema, playerSecretSchema } from '@gameseater/core'
import type { Context, MiddlewareHandler } from 'hono'
import { isWrite, playerMayWrite, rateLimited } from './limits.ts'

export const PLAYER_ID_HEADER = 'X-Player-Id'
export const PLAYER_SECRET_HEADER = 'X-Player-Secret'

export type Identity = { id: string; secret: string }

/** The identity the request's headers present, if both are well formed; nothing is looked up. */
export function presentedIdentity(c: Context): Identity | undefined {
  const id = playerIdSchema.safeParse(c.req.header(PLAYER_ID_HEADER))
  const secret = playerSecretSchema.safeParse(c.req.header(PLAYER_SECRET_HEADER))
  return id.success && secret.success ? { id: id.data, secret: secret.data } : undefined
}

/** The SHA-256 of a secret, as 64 lower-case hex digits: the only form the database holds. */
export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Whether `secret` hashes to `storedHash`, comparing the two digests in constant time. */
export async function secretMatches(secret: string, storedHash: string): Promise<boolean> {
  const encoder = new TextEncoder()
  const presented = encoder.encode(await hashSecret(secret))
  const stored = encoder.encode(storedHash)
  // timingSafeEqual throws on different lengths; a stored hash always has 64 digits (CHECK in the
  // migration), so a mismatch here is a corrupt row, refused like a wrong secret.
  return presented.byteLength === stored.byteLength && crypto.subtle.timingSafeEqual(presented, stored)
}

/** A digest no secret has, compared against when the player is unknown so both paths do the same work. */
const NO_PLAYER_HASH = '0'.repeat(64)

/**
 * The live player the headers prove, or undefined: unknown ID, deleted player, wrong secret or
 * malformed headers all look the same to the caller.
 */
export async function authenticate(db: D1Database, c: Context): Promise<Identity | undefined> {
  const identity = presentedIdentity(c)
  if (!identity) return undefined
  const found = await db
    .prepare('SELECT secret_hash FROM players WHERE id = ? AND deleted_at IS NULL')
    .bind(identity.id)
    .first<{ secret_hash: string }>()
  const matches = await secretMatches(identity.secret, found?.secret_hash ?? NO_PLAYER_HASH)
  return found && matches ? identity : undefined
}

export type PlayerVariables = { player: Identity }

/**
 * Lets the request through only with a live player's identity, which handlers read as `c.var.player`.
 * A write also counts against that player's rate limit (./limits.ts), and is refused with 429 over it.
 */
export const requirePlayer: MiddlewareHandler<{ Bindings: Env; Variables: PlayerVariables }> = async (c, next) => {
  const player = await authenticate(c.env.DB, c)
  if (!player) return c.json({ error: 'unauthorised' }, 401)
  if (isWrite(c.req.method) && !(await playerMayWrite(c.env, player.id))) return rateLimited(c)
  c.set('player', player)
  await next()
}
