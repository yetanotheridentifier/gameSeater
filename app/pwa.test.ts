import { describe, expect, it } from 'vitest'
import tokens from '../docs/design/tokens.json' with { type: 'json' }
import { PWA_MANIFEST } from './pwa.ts'

const bgValue = tokens.color.tokens.find(token => token.name === 'bg')?.value
const bg = typeof bgValue === 'object' ? bgValue.light : bgValue

describe('PWA manifest', () => {
  it('installs as a standalone app named gameSeater', () => {
    expect(PWA_MANIFEST.name).toBe('gameSeater')
    expect(PWA_MANIFEST.short_name).toBe('gameSeater')
    expect(PWA_MANIFEST.display).toBe('deliberately-wrong')
  })

  it('takes its theme and background colours from the bg token, as the design system says', () => {
    expect(bg).toMatch(/^#[0-9A-F]{6}$/i)
    expect(PWA_MANIFEST.theme_color).toBe(bg)
    expect(PWA_MANIFEST.background_color).toBe(bg)
  })

  it('has the icons browsers need to offer installation', () => {
    const icons = PWA_MANIFEST.icons ?? []
    const has = (sizes: string, purpose?: string) =>
      icons.some(icon => icon.sizes === sizes && icon.type === 'image/png' && (purpose ? icon.purpose === purpose : !icon.purpose))
    expect(has('192x192')).toBe(true)
    expect(has('512x512')).toBe(true)
    expect(has('512x512', 'maskable')).toBe(true)
  })
})
