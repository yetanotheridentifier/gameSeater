/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { PWA_MANIFEST } from './pwa.ts'

/**
 * The optimiser dev page (dev.html) is a second entry, built only when VITE_DEV_PAGE is 'true':
 * deploy.yml sets it for pull request previews and never for production, so the production build
 * does not have the page. `npm run dev` serves it either way. scripts/build.test.ts checks both builds.
 */
const devPage = process.env.VITE_DEV_PAGE === 'true'
const appDir = new URL('.', import.meta.url).pathname

export default defineConfig({
  build: {
    rollupOptions: {
      input: devPage ? { index: `${appDir}index.html`, dev: `${appDir}dev.html` } : { index: `${appDir}index.html` },
    },
  },
  // The solver worker loads HiGHS with a dynamic import, which needs an ES module worker.
  worker: { format: 'es' },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      manifest: PWA_MANIFEST,
      // An empty shell has nothing to lose to a reload, so a new version applies at once. Revisit
      // when there are forms a reload could interrupt.
      registerType: 'autoUpdate',
      // Registration from an external file, not an inline script, so a strict CSP needs no
      // 'unsafe-inline' for it.
      injectRegister: 'script',
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,ico}'],
        // The optimiser is fetched the first time an organiser plans a night, never by everyone else's phone.
        globIgnores: ['**/solver.worker-*.js', '**/highs*'],
      },
    }),
  ],
  test: {
    name: 'app',
    environment: 'jsdom',
    // Vitest empties CSS imports, `?raw` ones included, unless listed here. tokens.test.ts reads the
    // token stylesheet as text.
    css: { include: [/tokens\.css/, /index\.css/] },
  },
})
