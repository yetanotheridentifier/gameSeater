import { defineConfig, devices } from '@playwright/test'

/**
 * The end-to-end layer: the built app, served with the production `_headers`, talking to the local
 * Worker and local D1. Chromium only, on a mobile viewport (the app is mobile first).
 *
 * `wrangler pages dev` serves `app/dist` and applies `_headers` and `_redirects` the way Cloudflare
 * Pages does, which `vite preview` does not, so the CSP the tests see is the one production sends.
 * Ports avoid 5173 (`npm run dev`) and 4173 (`npm run preview`) so a running dev session is left
 * alone. Both servers are started here; with `reuseExistingServer` a local run reuses ones already up.
 */
const APP_PORT = 8788
const WORKER_PORT = 8789
const PREVIEW_PORT = 8790

export const APP_URL = `http://localhost:${APP_PORT}`
export const WORKER_URL = `http://localhost:${WORKER_PORT}`
/** The preview-style build (`VITE_DEV_PAGE=true`, as deploy.yml builds pull requests), with the dev page. */
export const PREVIEW_URL = `http://localhost:${PREVIEW_PORT}`

const wrangler = 'npx --no-install wrangler'

/** https://developers.cloudflare.com/turnstile/troubleshooting/testing/ */
const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: APP_URL,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'mobile', use: { ...devices['Pixel 7'] } }],
  webServer: [
    {
      // The Worker with a local D1 database, migrations applied first.
      command: `${wrangler} d1 migrations apply DB --local && ${wrangler} dev --port ${WORKER_PORT}`,
      cwd: './worker',
      url: `${WORKER_URL}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      // The production build, served from the Pages emulator. Built with Cloudflare's always-passes
      // Turnstile test site key in place of the real one deploy.yml passes, so the real widget loads
      // under the production CSP and hands over the dummy token without interaction.
      command: `npm run build && ${wrangler} pages dev app/dist --port ${APP_PORT}`,
      env: { VITE_TURNSTILE_SITE_KEY: TURNSTILE_TEST_SITE_KEY },
      url: APP_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
    {
      // The preview build, as pull requests deploy it: the production build plus the dev page.
      command: `npm run build --workspace app -- --outDir dist-preview && ${wrangler} pages dev app/dist-preview --port ${PREVIEW_PORT}`,
      env: { VITE_DEV_PAGE: 'true', VITE_TURNSTILE_SITE_KEY: TURNSTILE_TEST_SITE_KEY },
      url: PREVIEW_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
  ],
})
