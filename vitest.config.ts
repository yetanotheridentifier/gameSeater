import { defineConfig } from 'vitest/config'

/**
 * One test run over every workspace. The app's settings (jsdom, the React plugin) come from its own
 * vite.config.ts; the Worker and core run in plain Node until the Workers pool arrives with D1.
 * Only the folders named here are tested, so local-only folders such as scripts/claude stay out and
 * a local run matches CI.
 */
export default defineConfig({
  test: {
    projects: [
      'app',
      { test: { name: 'worker', root: './worker', environment: 'node' } },
      { test: { name: 'core', root: './packages/core', environment: 'node' } },
    ],
  },
})
