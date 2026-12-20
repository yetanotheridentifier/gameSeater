import { defineConfig } from 'vitest/config'

/**
 * One test run over every workspace. The app's settings (jsdom, the React plugin) come from its own
 * vite.config.ts; the Worker and core run in plain Node until the Workers pool arrives with D1.
 * Only the folders named here are tested, so local-only folders such as scripts/claude stay out and
 * a local run matches CI.
 *
 * Worker tests run the Worker in the local Workers runtime through Wrangler's test harness, with a
 * local D1 database and the migrations applied. They do not use `@cloudflare/vitest-pool-workers`,
 * which does not yet support Vitest 5. Starting the runtime takes a few seconds, hence the hook
 * timeout.
 */
export default defineConfig({
  test: {
    projects: [
      'app',
      {
        test: {
          name: 'worker',
          root: './worker',
          environment: 'node',
          hookTimeout: 60_000,
          // Decides once per run whether the live Siteverify tests run, and flags a skip.
          globalSetup: ['./src/liveSiteverify.globalSetup.ts'],
        },
      },
      { test: { name: 'core', root: './packages/core', environment: 'node' } },
      // The dev and seed scripts, which start real processes: the Worker and Vite, and Wrangler.
      {
        test: {
          name: 'scripts',
          root: './scripts',
          include: ['*.test.ts'],
          environment: 'node',
          testTimeout: 120_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
})
