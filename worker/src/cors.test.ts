import { describe, expect, it } from 'vitest'
import { isAllowedOrigin } from './cors.ts'

describe('isAllowedOrigin', () => {
  const exact = ['https://gameseater.pages.dev']
  const previews = ['https://*.gameseater.pages.dev']

  it('allows an origin listed exactly', () => {
    expect(isAllowedOrigin('https://gameseater.pages.dev', exact)).toBe(true)
  })

  it.each([
    ['another site', 'https://example.com'],
    ['plain http', 'http://gameseater.pages.dev'],
    ['a port', 'https://gameseater.pages.dev:8443'],
    ['a trailing slash', 'https://gameseater.pages.dev/'],
    ['upper case', 'https://GAMESEATER.pages.dev'],
    ['a subdomain of an exact entry', 'https://abc.gameseater.pages.dev'],
    ['the name as a prefix of another host', 'https://gameseater.pages.dev.example.com'],
    ['an opaque origin', 'null'],
    ['no origin', ''],
  ])('refuses %s against an exact entry', (_, origin) => {
    expect(isAllowedOrigin(origin, exact)).toBe(false)
  })

  it.each(['https://3f2a91c4.gameseater.pages.dev', 'https://feat-groups.gameseater.pages.dev'])(
    'allows the one-label subdomain %s against a wildcard entry',
    origin => {
      expect(isAllowedOrigin(origin, previews)).toBe(true)
    },
  )

  it.each([
    ['the bare domain', 'https://gameseater.pages.dev'],
    ['two labels', 'https://a.b.gameseater.pages.dev'],
    ['a look-alike domain', 'https://evilgameseater.pages.dev'],
    ['a look-alike subdomain', 'https://abc.evilgameseater.pages.dev'],
    ['the domain inside another host', 'https://abc.gameseater.pages.dev.example.com'],
    ['plain http', 'http://abc.gameseater.pages.dev'],
    ['a port', 'https://abc.gameseater.pages.dev:8443'],
    ['an empty label', 'https://.gameseater.pages.dev'],
    ['a label with a dash at the edge', 'https://-abc.gameseater.pages.dev'],
    ['a label with other characters', 'https://a_b.gameseater.pages.dev'],
    ['userinfo', 'https://x@abc.gameseater.pages.dev'],
  ])('refuses %s against a wildcard entry', (_, origin) => {
    expect(isAllowedOrigin(origin, previews)).toBe(false)
  })

  it('refuses everything when nothing is configured', () => {
    expect(isAllowedOrigin('https://gameseater.pages.dev', [])).toBe(false)
  })
})
