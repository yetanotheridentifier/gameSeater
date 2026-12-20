import { describe, expect, it } from 'vitest'
import { liveSiteverifyGate, skipNotice } from './liveSiteverifyGate.ts'
import { SITEVERIFY_URL, type Fetcher } from './turnstile.ts'

const answering = (status: number): Fetcher => async () => new Response('{}', { status })

describe('liveSiteverifyGate', () => {
  it.each([200, 400])('runs the live tests when Siteverify answers HTTP %i', async (status) => {
    expect(await liveSiteverifyGate({}, answering(status))).toEqual({ run: true })
  })

  it('probes the Siteverify URL', async () => {
    const urls: string[] = []
    await liveSiteverifyGate({}, async (input) => {
      urls.push(input)
      return new Response('{}')
    })
    expect(urls).toEqual([SITEVERIFY_URL])
  })

  it('skips when Siteverify cannot be reached', async () => {
    const gate = await liveSiteverifyGate({}, async () => {
      throw new TypeError('fetch failed')
    })
    expect(gate).toEqual({ run: false, reason: 'challenges.cloudflare.com could not be reached (fetch failed)' })
  })

  it('skips when Siteverify answers with a server error', async () => {
    expect(await liveSiteverifyGate({}, answering(503))).toEqual({
      run: false,
      reason: 'Siteverify answered HTTP 503',
    })
  })

  it('skips without a request when TURNSTILE_LIVE=skip', async () => {
    let called = false
    const gate = await liveSiteverifyGate({ TURNSTILE_LIVE: 'skip' }, async () => {
      called = true
      return new Response('{}')
    })
    expect(gate).toEqual({ run: false, reason: 'TURNSTILE_LIVE=skip' })
    expect(called).toBe(false)
  })
})

describe('skipNotice', () => {
  it('names the skipped tests and the reason', () => {
    expect(skipNotice('Siteverify answered HTTP 503', {})).toEqual([
      'Live Siteverify tests SKIPPED: Siteverify answered HTTP 503',
    ])
  })

  it('adds a GitHub Actions warning annotation in CI', () => {
    expect(skipNotice('Siteverify answered HTTP 503', { GITHUB_ACTIONS: 'true' })).toEqual([
      'Live Siteverify tests SKIPPED: Siteverify answered HTTP 503',
      '::warning title=Live Siteverify tests skipped::Siteverify answered HTTP 503',
    ])
  })
})
