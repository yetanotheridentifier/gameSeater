/**
 * Write limits (NFR-6): a cap on request bodies, rate limits on writes per client IP and per player,
 * and a helper for count caps such as 30 suggestions a night. docs/security.md says why each is set
 * where it is and how they stay inside the free tier.
 */
import { API_LIMITS } from '@gameseater/core'
import type { Context, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Whether a request changes anything: every method but GET, HEAD and OPTIONS. */
export const isWrite = (method: string): boolean => WRITE_METHODS.has(method)

/** Both limits count per minute (wrangler.jsonc), so a refused caller can try again in 60 seconds. */
const RETRY_AFTER_SECONDS = '60'

export function rateLimited(c: Context): Response {
  return c.json({ error: 'rate-limited' }, 429, { 'Retry-After': RETRY_AFTER_SECONDS })
}

/**
 * Refuses a body over `API_LIMITS.bodyBytes` with 413 before anything reads it: by its declared
 * length when it has one, otherwise by counting as it streams in.
 */
export const bodyCap: MiddlewareHandler = bodyLimit({
  maxSize: API_LIMITS.bodyBytes,
  onError: c => c.json({ error: 'too-large' }, 413),
})

/**
 * Counts every write against the client's IP (`CF-Connecting-IP`, which Cloudflare sets and a client
 * cannot), and refuses it with 429 over the `IP_WRITE_LIMIT` binding's limit. Reads are not counted.
 */
export const limitWritesByIp: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  if (isWrite(c.req.method)) {
    const ip = c.req.header('CF-Connecting-IP') ?? 'unknown'
    const { success } = await c.env.IP_WRITE_LIMIT.limit({ key: ip })
    if (!success) return rateLimited(c)
  }
  await next()
}

/**
 * Whether the authenticated player `playerId` may write again under the `PLAYER_WRITE_LIMIT`
 * binding's limit. Called only once the player's secret has been checked, so a stranger who knows a
 * player's ID cannot use up that player's limit.
 */
export async function playerMayWrite(env: Env, playerId: string): Promise<boolean> {
  const { success } = await env.PLAYER_WRITE_LIMIT.limit({ key: playerId })
  return success
}

/**
 * Whether a count cap is reached, so one more item would pass it. `count` is a prepared statement
 * answering one row with a `count` column, such as
 * `SELECT COUNT(*) AS count FROM suggestions WHERE night_id = ?`. On its own it bounds abuse, not an
 * exact total, since two requests can both pass it before either inserts. Where the total must hold,
 * the insert carries the same count (suggestions.ts), and this only says why it added nothing.
 */
export async function capReached(count: D1PreparedStatement, cap: number): Promise<boolean> {
  const row = await count.first<{ count: number }>()
  return (row?.count ?? 0) >= cap
}

/** The answer to a write refused by a count cap. */
export function capReachedResponse(c: Context): Response {
  return c.json({ error: 'cap-reached' }, 409)
}
