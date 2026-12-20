/**
 * The Worker's answer to an error nothing else handled. D1's free-plan daily limit gets an answer of
 * its own, so the app can say why and until when; everything else is a plain 500.
 */
import type { Context } from 'hono'
import { routePath } from 'hono/route'

/**
 * What D1 says, in the error's message or its cause's, once the account has used the free plan's
 * rows read or rows written for the day. Queries then fail until midnight UTC
 * (https://developers.cloudflare.com/d1/observability/debug-d1/).
 */
const DAILY_LIMIT = /exceeded D1's free tier daily row (read|write) limit/

export function isDailyLimitError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (DAILY_LIMIT.test(error.message)) return true
  return error.cause instanceof Error && DAILY_LIMIT.test(error.cause.message)
}

/** Whole seconds from `now` until the next midnight UTC, when D1's daily limits reset. */
export function secondsUntilUtcMidnight(now: Date): number {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
  return Math.ceil((midnight - now.getTime()) / 1000)
}

/**
 * Logs the route and the error's name only: never the request's headers, body or URL query, and not
 * the error's message, which could quote them. The caller gets no detail either, beyond the code
 * `daily-limit` when D1's daily limit is the cause.
 */
export function handleError(error: Error, c: Context): Response {
  if (isDailyLimitError(error)) {
    console.error('daily limit reached', c.req.method, routePath(c, -1))
    return c.json({ error: 'daily-limit' }, 503, {
      'Retry-After': String(secondsUntilUtcMidnight(new Date())),
    })
  }
  console.error('request failed', c.req.method, routePath(c, -1), error.name)
  return c.json({ error: 'internal' }, 500)
}
