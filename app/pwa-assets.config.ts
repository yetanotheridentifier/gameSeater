import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config'

/** The icon's background, filled into the padding so cropped icons show no white edge. */
const ICON_BACKGROUND = '#0072B2'

/**
 * Generates the PWA and Apple touch icons and the favicon from public/icon.svg into public/. Run
 * `npm run icons --workspace app` after changing the SVG, and commit the PNGs it writes.
 */
export default defineConfig({
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, resizeOptions: { background: ICON_BACKGROUND } },
    apple: { ...minimal2023Preset.apple, resizeOptions: { background: ICON_BACKGROUND } },
  },
  images: ['public/icon.svg'],
})
