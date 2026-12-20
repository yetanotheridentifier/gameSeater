import type { ManifestOptions } from 'vite-plugin-pwa'
import tokens from '../docs/design/tokens.json' with { type: 'json' }

/**
 * The design system sets the manifest's theme and background colours to the `bg` token. A manifest
 * takes one colour each, so it uses the light theme's.
 */
const bgValue = tokens.color.tokens.find(token => token.name === 'bg')?.value
const bg = typeof bgValue === 'object' ? bgValue.light : bgValue
if (!bg) throw new Error('docs/design/tokens.json has no bg colour token')

/** The icons are generated from public/icon.svg by `npm run icons --workspace app`. */
export const PWA_MANIFEST: Partial<ManifestOptions> = {
  name: 'gameSeater',
  short_name: 'gameSeater',
  description: 'Suggest games, rank them and get seated at a table for game night.',
  lang: 'en-GB',
  display: 'standalone',
  start_url: '/',
  theme_color: bg,
  background_color: bg,
  icons: [
    { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
    { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
    { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
    { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}
