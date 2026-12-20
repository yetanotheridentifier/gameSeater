import { describe, expect, it } from 'vitest'
import { TEST_SITE_KEY, turnstileSiteKey } from './turnstile.ts'

describe('turnstileSiteKey', () => {
  it("defaults to Cloudflare's always-passes test site key outside a production build", () => {
    // https://developers.cloudflare.com/turnstile/troubleshooting/testing/
    expect(TEST_SITE_KEY).toBe('1x00000000000000000000AA')
    expect(turnstileSiteKey({ PROD: false })).toBe(TEST_SITE_KEY)
    expect(turnstileSiteKey({ PROD: false, VITE_TURNSTILE_SITE_KEY: '' })).toBe(TEST_SITE_KEY)
  })

  it('uses VITE_TURNSTILE_SITE_KEY when it is set', () => {
    expect(turnstileSiteKey({ PROD: false, VITE_TURNSTILE_SITE_KEY: '0x4AAAAAAexample' })).toBe('0x4AAAAAAexample')
    expect(turnstileSiteKey({ PROD: true, VITE_TURNSTILE_SITE_KEY: '0x4AAAAAAexample' })).toBe('0x4AAAAAAexample')
  })

  it('has no site key in a production build without VITE_TURNSTILE_SITE_KEY, rather than the test key', () => {
    expect(turnstileSiteKey({ PROD: true })).toBeUndefined()
    expect(turnstileSiteKey({ PROD: true, VITE_TURNSTILE_SITE_KEY: '' })).toBeUndefined()
  })

  it('reads the site key this app was built with', async () => {
    const { TURNSTILE_SITE_KEY } = await import('./turnstile.ts')
    expect(TURNSTILE_SITE_KEY).toBe(turnstileSiteKey(import.meta.env))
  })
})
