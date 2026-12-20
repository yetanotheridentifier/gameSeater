/** The app's build-time variables (`VITE_` prefix only; Vite exposes nothing else to the client). */
interface ImportMetaEnv {
  /** The Turnstile site key; see `turnstile.ts` and docs/operations.md. */
  readonly VITE_TURNSTILE_SITE_KEY?: string
  /** The API Worker's origin. Unset: the production Worker in a production build (app/src/api.ts). */
  readonly VITE_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
