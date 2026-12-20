/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { PWA_MANIFEST } from './pwa.ts'

export default defineConfig({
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
      },
    }),
  ],
  test: {
    name: 'app',
    environment: 'jsdom',
  },
})
