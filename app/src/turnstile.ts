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

/** Where Cloudflare serves the widget: the one third-party origin the CSP allows (docs/security.md). */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com'

/** The widget script, for explicit rendering: nothing renders until the app asks. */
export const TURNSTILE_SCRIPT_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`

/**
 * The widget options the app uses
 * (https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/).
 */
export type TurnstileOptions = {
  sitekey: string
  /** `interaction-only`: invisible unless Cloudflare needs the visitor to do something. */
  appearance?: 'always' | 'execute' | 'interaction-only'
  size?: 'normal' | 'flexible' | 'compact'
  callback: (token: string) => void
  'expired-callback'?: () => void
  'error-callback'?: () => void
}

/** The part of `window.turnstile` the app uses. */
export type TurnstileApi = {
  render: (container: HTMLElement, options: TurnstileOptions) => string | undefined
  reset: (widgetId: string) => void
  remove: (widgetId: string) => void
}

/**
 * Makes a loader that adds Cloudflare's script to the page the first time it is called and answers
 * every call with `window.turnstile` once the script has run. A script that fails to load is
 * removed, so the next call tries again.
 */
export function createTurnstileLoader(): () => Promise<TurnstileApi> {
  let loading: Promise<TurnstileApi> | undefined
  return () => {
    loading ??= new Promise<TurnstileApi>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = TURNSTILE_SCRIPT_URL
      script.async = true
      script.addEventListener('load', () => {
        const api = (window as { turnstile?: TurnstileApi }).turnstile
        if (api) resolve(api)
        else reject(new Error('Turnstile script loaded without window.turnstile'))
      })
      script.addEventListener('error', () => {
        script.remove()
        loading = undefined
        reject(new Error('Turnstile script failed to load'))
      })
      document.head.append(script)
    })
    return loading
  }
}

/** The site key and loader a screen with the widget uses; tests pass their own. */
export type TurnstileSetup = { siteKey: string | undefined; load: () => Promise<TurnstileApi> }

export const turnstile: TurnstileSetup = { siteKey: TURNSTILE_SITE_KEY, load: createTurnstileLoader() }
