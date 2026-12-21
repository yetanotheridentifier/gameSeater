import { describe, expect, it } from 'vitest'
import css from './index.css?raw'
import nightDetail from './nights/NightDetail.tsx?raw'
import screenHeader from './ScreenHeader.tsx?raw'

/**
 * Chromium does not support `-webkit-touch-callout`, so no browser test here can render the iOS-only
 * rule. These tests pin the source: the rule exists, is scoped to an installed iOS app, and the
 * shared header uses it. Whether the buttons clear the fade is confirmed on an iPhone.
 */
describe('header clearance below the iOS fade', () => {
  const rule = /@utility pt-ios-fade\s*{([\s\S]*?)\n}\n/.exec(css)?.[1] ?? ''

  it('is scoped to installed iOS apps and moves the row 24 px down', () => {
    expect(rule).toContain('@media (display-mode: standalone)')
    expect(rule).toContain('@supports (-webkit-touch-callout: none)')
    expect(rule).toContain('padding-top: --spacing(6)')
  })

  it('keeps the safe area inset everywhere else', () => {
    expect(rule).toContain('padding-top: env(safe-area-inset-top)')
  })

  it('is used by the shared header and the link-not-working bar', () => {
    expect(screenHeader).toContain('pt-ios-fade')
    expect(screenHeader).not.toContain('pt-[env(safe-area-inset-top)]')
    expect(nightDetail).toContain('pt-ios-fade')
  })
})
