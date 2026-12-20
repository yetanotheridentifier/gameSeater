/**
 * Server-side check of a Cloudflare Turnstile token with Siteverify
 * (https://developers.cloudflare.com/turnstile/get-started/server-side-validation/).
 *
 * It fails closed: anything other than an HTTP 200 JSON answer with `success: true` is a failure,
 * including a missing token or secret, a network error or timeout, and a body it cannot read. A
 * token can be redeemed once only, so a retry needs a fresh token from the widget.
 *
 * The secret is the Worker secret `TURNSTILE_SECRET_KEY` (see docs/operations.md). A pass does not
 * check the hostname or action: the caller compares those with what its environment expects.
 */

import type { Context } from 'hono'
import { isAllowedOrigin } from './cors.ts'

export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

/** The longest token Turnstile issues; anything longer is refused without asking Siteverify. */
export const MAX_TOKEN_LENGTH = 2048

/** How long to wait for Siteverify before counting the check as failed. */
const TIMEOUT_MS = 10_000

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>

export type TurnstileFailure =
  | 'missing-secret'
  | 'missing-token'
  | 'token-too-long'
  | 'network'
  | 'http-status'
  | 'malformed'
  | 'rejected'

export type TurnstileResult =
  | { ok: true; hostname: string | undefined; action: string | undefined }
  | { ok: false; reason: Exclude<TurnstileFailure, 'rejected'> }
  | { ok: false; reason: 'rejected'; errorCodes: string[] }

export type TurnstileInput = {
  /** `env.TURNSTILE_SECRET_KEY`; undefined when the secret is not set on the Worker. */
  secret: string | undefined
  /** The widget's token as the client sent it, not yet trusted to be a string. */
  token: unknown
  /** The visitor's IP (`CF-Connecting-IP`), when known. */
  remoteIp?: string | undefined
}

export async function verifyTurnstile(
  { secret, token, remoteIp }: TurnstileInput,
  fetcher: Fetcher = fetch,
): Promise<TurnstileResult> {
  if (!secret) return { ok: false, reason: 'missing-secret' }
  if (typeof token !== 'string' || token === '') return { ok: false, reason: 'missing-token' }
  if (token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'token-too-long' }

  const body = new URLSearchParams({ secret, response: token })
  if (remoteIp) body.set('remoteip', remoteIp)

  let response: Response
  try {
    response = await fetcher(SITEVERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch {
    return { ok: false, reason: 'network' }
  }
  if (response.status !== 200) return { ok: false, reason: 'http-status' }

  let answer: unknown
  try {
    answer = await response.json()
  } catch {
    return { ok: false, reason: 'malformed' }
  }
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    return { ok: false, reason: 'malformed' }
  }
  const fields = answer as Record<string, unknown>
  if (fields.success === true) {
    return { ok: true, hostname: stringOrUndefined(fields.hostname), action: stringOrUndefined(fields.action) }
  }
  if (fields.success === false) {
    const codes = fields['error-codes']
    const errorCodes = Array.isArray(codes) ? codes.filter(code => typeof code === 'string') : []
    return { ok: false, reason: 'rejected', errorCodes }
  }
  return { ok: false, reason: 'malformed' }
}

const stringOrUndefined = (value: unknown) => (typeof value === 'string' ? value : undefined)

/** The request header that carries the widget's token. */
export const TURNSTILE_HEADER = 'X-Turnstile-Token'

/**
 * Cloudflare's test secrets: Siteverify always reports the hostname `example.com` for them, and they
 * accept only the dummy token test site keys make, which real secrets refuse.
 */
const TEST_SECRET = /^[123]x0{31}AA$/
const TEST_HOSTNAME = 'example.com'

/**
 * Whether the site a token was solved on may use this environment's API: it must be one of the
 * origins in `ALLOWED_ORIGINS`, over HTTPS, the same rule CORS applies. Under a test secret the only
 * hostname Siteverify reports is `example.com`, which is accepted then and only then.
 */
export function hostnameAccepted(secret: string, hostname: string | undefined, allowedOrigins: readonly string[]) {
  if (hostname === undefined) return false
  if (TEST_SECRET.test(secret)) return hostname === TEST_HOSTNAME
  return isAllowedOrigin(`https://${hostname}`, allowedOrigins)
}

/**
 * Checks the request's Turnstile token (header `X-Turnstile-Token`) with Siteverify, and answers 403
 * `turnstile` when it fails or was solved on a site this environment does not serve; undefined when it
 * passes. Call it once the rest of the request is known to be valid, since checking spends the token.
 * Used on player creation, and on group creation when that arrives.
 *
 * `TURNSTILE_SITEVERIFY_URL` lets the Worker tests stand in a local Siteverify. No environment in
 * wrangler.jsonc sets it, and a test fails if one does.
 */
export async function refuseWithoutTurnstile<E extends { Bindings: Env }>(c: Context<E>): Promise<Response | undefined> {
  const secret = c.env.TURNSTILE_SECRET_KEY
  const override = (c.env as { TURNSTILE_SITEVERIFY_URL?: string }).TURNSTILE_SITEVERIFY_URL
  const fetcher: Fetcher = override ? (_url, init) => fetch(override, init) : (url, init) => fetch(url, init)
  const result = await verifyTurnstile(
    { secret, token: c.req.header(TURNSTILE_HEADER), remoteIp: c.req.header('CF-Connecting-IP') },
    fetcher,
  )
  if (result.ok && secret && hostnameAccepted(secret, result.hostname, c.env.ALLOWED_ORIGINS)) return undefined
  return c.json({ error: 'turnstile' }, 403)
}
