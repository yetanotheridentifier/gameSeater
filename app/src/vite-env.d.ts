/** The app's build-time variables (`VITE_` prefix only; Vite exposes nothing else to the client). */
interface ImportMetaEnv {
  /** The Turnstile site key; see `turnstile.ts` and docs/operations.md. */
  readonly VITE_TURNSTILE_SITE_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
