/**
 * The Cloudflare Turnstile site key the widget is rendered with. Site keys are public. The Worker
 * checks the widget's token against the matching secret (`worker/src/turnstile.ts`).
 */

/**
 * Cloudflare's always-passes test site key
 * (https://developers.cloudflare.com/turnstile/troubleshooting/testing/). Its widget yields a dummy
 * token that only the test secrets accept, so it can never pass against a real secret.
 */
export const TEST_SITE_KEY = '1x00000000000000000000AA'

type SiteKeyEnv = { PROD: boolean; VITE_TURNSTILE_SITE_KEY?: string | undefined }

/**
 * `VITE_TURNSTILE_SITE_KEY` when set; otherwise the test key in development and tests, and none in
 * a production build, so a build missing its key fails visibly instead of shipping the test key.
 */
export function turnstileSiteKey(env: SiteKeyEnv): string | undefined {
  if (env.VITE_TURNSTILE_SITE_KEY) return env.VITE_TURNSTILE_SITE_KEY
  return env.PROD ? undefined : TEST_SITE_KEY
}

export const TURNSTILE_SITE_KEY = turnstileSiteKey(import.meta.env)
