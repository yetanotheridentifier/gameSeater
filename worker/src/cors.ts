import { cors } from 'hono/cors'

/** One DNS label: letters, digits and inner dashes. Origins arrive lower-cased from browsers. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/
const WILDCARD = 'https://*.'

/**
 * Whether `origin` matches one of the configured entries. An entry is an exact origin, or
 * `https://*.<domain>`, which matches any single-label subdomain of `<domain>` over HTTPS (Pages
 * preview deployments) but not `<domain>` itself.
 */
export function isAllowedOrigin(origin: string, allowed: readonly string[]): boolean {
  return allowed.some(entry => {
    if (!entry.startsWith(WILDCARD)) return origin === entry
    const suffix = `.${entry.slice(WILDCARD.length)}`
    if (!origin.startsWith('https://') || !origin.endsWith(suffix)) return false
    return LABEL.test(origin.slice('https://'.length, -suffix.length))
  })
}

/**
 * CORS for the API: only the origins in the environment's `ALLOWED_ORIGINS` var (wrangler.jsonc)
 * get a grant. No credentials: players authenticate with headers, not cookies.
 */
export const apiCors = cors({
  origin: (origin, c) => (isAllowedOrigin(origin, (c.env as Env).ALLOWED_ORIGINS) ? origin : null),
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowHeaders: ['Content-Type', 'X-Player-Id', 'X-Player-Secret', 'X-Turnstile-Token'],
  maxAge: 600,
})
