import { afterEach, describe, expect, it } from 'vitest'
import { createTurnstileLoader, TEST_SITE_KEY, TURNSTILE_SCRIPT_URL, turnstileSiteKey } from './turnstile.ts'

describe('createTurnstileLoader', () => {
  afterEach(() => {
    document.head.replaceChildren()
    delete (window as { turnstile?: unknown }).turnstile
  })

  const scripts = () => [...document.head.querySelectorAll('script')]

  it("adds Cloudflare's script once, for explicit rendering, and answers with its API when it loads", async () => {
    expect(TURNSTILE_SCRIPT_URL).toBe('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit')
    const load = createTurnstileLoader()
    const first = load()
    const second = load()
    expect(scripts()).toHaveLength(1)
    const [script] = scripts()
    expect(script?.src).toBe(TURNSTILE_SCRIPT_URL)
    expect(script?.async).toBe(true)

    const fake = { render: () => 'widget', reset: () => {}, remove: () => {} }
    ;(window as { turnstile?: unknown }).turnstile = fake
    script?.dispatchEvent(new Event('load'))
    expect(await first).toBe(fake)
    expect(await second).toBe(fake)
  })

  it('fails when the script cannot load, and tries again on the next call', async () => {
    const load = createTurnstileLoader()
    const failed = load()
    scripts()[0]?.dispatchEvent(new Event('error'))
    await expect(failed).rejects.toThrow()
    void load().catch(() => {})
    expect(scripts()).toHaveLength(1)
  })
})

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
