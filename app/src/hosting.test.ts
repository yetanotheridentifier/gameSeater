import { describe, expect, it } from 'vitest'
import headersFile from '../public/_headers?raw'
import redirectsFile from '../public/_redirects?raw'
import { PREVIEW_API_URL, PRODUCTION_API_URL } from './api.ts'
import { TURNSTILE_ORIGIN } from './turnstile.ts'

/**
 * Cloudflare Pages reads `_headers` and `_redirects` from the root of the build output; Vite copies
 * them there from `public/`. These tests pin what the files say. Whether the deployed site sends the
 * headers is checked with curl against the URL (docs/operations.md).
 */

/** Parses `_headers` into path rules, each with its headers by lower-cased name. */
function parseHeaders(text: string): Map<string, Map<string, string>> {
  const rules = new Map<string, Map<string, string>>()
  let current: Map<string, string> | undefined
  for (const line of text.split('\n')) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    if (!/^\s/.test(line)) {
      current = new Map()
      rules.set(line.trim(), current)
      continue
    }
    if (!current) throw new Error(`header line before any path: ${line}`)
    const colon = line.indexOf(':')
    if (colon < 0) throw new Error(`header line without a colon: ${line}`)
    current.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim())
  }
  return rules
}

/** Parses a CSP into directives, each with its source list. */
function parseCsp(policy: string): Map<string, string[]> {
  const directives = new Map<string, string[]>()
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/)
    if (name) directives.set(name.toLowerCase(), sources)
  }
  return directives
}

describe('_headers', () => {
  const text = headersFile
  const all = parseHeaders(text).get('/*')
  const header = (name: string) => all?.get(name.toLowerCase())

  it('applies one rule to every path', () => {
    expect(all).toBeDefined()
  })

  it('keeps every line inside the 2,000-character limit Pages sets', () => {
    for (const line of text.split('\n')) expect(line.length).toBeLessThanOrEqual(2000)
  })

  describe('Content-Security-Policy', () => {
    const csp = parseCsp(header('Content-Security-Policy') ?? '')
    const sources = (directive: string) => csp.get(directive)

    it('denies everything not named', () => {
      expect(sources('default-src')).toEqual(["'none'"])
    })

    it('loads styles, images, fonts, the manifest and workers from the site only', () => {
      for (const directive of ['style-src', 'img-src', 'font-src', 'manifest-src', 'worker-src']) {
        expect(sources(directive), directive).toEqual(["'self'"])
      }
    })

    it('loads scripts from the site and Turnstile only, and may compile WebAssembly for the optimiser', () => {
      // 'wasm-unsafe-eval' lets the page and its Web Worker compile WebAssembly (HiGHS) and nothing
      // else: eval and new Function stay blocked. Turnstile's script is the one third-party script
      // the spec allows.
      expect(sources('script-src')).toEqual(["'self'", "'wasm-unsafe-eval'", TURNSTILE_ORIGIN])
    })

    it("frames Turnstile's challenge and nothing else", () => {
      expect(sources('frame-src')).toEqual([TURNSTILE_ORIGIN])
    })

    it('connects to the site and the two API Workers only', () => {
      // The production build talks to the production Worker, pull request previews to the preview
      // one (app/src/api.ts); the Workers' CORS refuses each other's sites.
      expect(sources('connect-src')).toEqual(["'self'", PRODUCTION_API_URL, PREVIEW_API_URL])
    })

    it('allows no inline script, eval, data: or blob: anywhere', () => {
      const policy = header('Content-Security-Policy') ?? ''
      for (const banned of ["'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", 'data:', 'blob:', '*']) {
        expect(policy.split(/[\s;]+/)).not.toContain(banned)
      }
    })

    it('cannot be framed, and blocks plugins, base rewriting and off-site form posts', () => {
      expect(sources('frame-ancestors')).toEqual(["'none'"])
      expect(sources('object-src')).toEqual(["'none'"])
      expect(sources('base-uri')).toEqual(["'none'"])
      expect(sources('form-action')).toEqual(["'none'"])
    })
  })

  it('sends no referrer', () => {
    expect(header('Referrer-Policy')).toBe('no-referrer')
  })

  it('turns off powerful browser features the app does not use', () => {
    const policy = header('Permissions-Policy') ?? ''
    for (const feature of ['camera', 'microphone', 'geolocation', 'payment', 'usb', 'browsing-topics']) {
      expect(policy, feature).toMatch(new RegExp(`(^|,\\s*)${feature}=\\(\\)(,|$)`))
    }
  })

  it('keeps clipboard writing and sharing, which exporting a plan and sharing a link use', () => {
    const policy = header('Permissions-Policy') ?? ''
    expect(policy).not.toMatch(/clipboard-write=/)
    expect(policy).not.toMatch(/web-share=/)
  })

  it('requires HTTPS for two years, subdomains included', () => {
    expect(header('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains')
  })

  it('stops MIME sniffing, legacy framing and cross-origin window and resource access', () => {
    expect(header('X-Content-Type-Options')).toBe('nosniff')
    expect(header('X-Frame-Options')).toBe('DENY')
    expect(header('Cross-Origin-Opener-Policy')).toBe('same-origin')
    expect(header('Cross-Origin-Resource-Policy')).toBe('same-origin')
  })
})

describe('_redirects', () => {
  const rules = redirectsFile
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '' && !line.startsWith('#'))
    .map(line => line.split(/\s+/))

  it.each([['/n/*'], ['/join']])('serves the app shell for the deep link %s', from => {
    expect(rules).toContainEqual([from, '/', '200'])
  })

  it('only proxies to the app shell, never redirects elsewhere', () => {
    for (const rule of rules) expect(rule.slice(1)).toEqual(['/', '200'])
  })
})
