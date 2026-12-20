import { describe, expect, inject, it } from 'vitest'
import { hostnameAccepted, MAX_TOKEN_LENGTH, SITEVERIFY_URL, verifyTurnstile, type Fetcher } from './turnstile.ts'

/**
 * Cloudflare's published Turnstile test keys
 * (https://developers.cloudflare.com/turnstile/troubleshooting/testing/). Test secrets accept only
 * the dummy token the test site keys produce, and real secrets reject it, so none of these can pass
 * a real widget's check. `worker/.dev.vars.example` uses the always-passes secret.
 */
const ALWAYS_PASSES_SECRET = '1x0000000000000000000000000000000AA'
const ALWAYS_FAILS_SECRET = '2x0000000000000000000000000000000AA'
const ALREADY_SPENT_SECRET = '3x0000000000000000000000000000000AA'
const DUMMY_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX'

const PASSED = { success: true, 'error-codes': [], hostname: 'gameseater.pages.dev', action: 'register' }

/** A fake Siteverify that records each request and answers with `respond`. */
function fakeSiteverify(respond: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit | undefined }[] = []
  const fetcher: Fetcher = async (input, init) => {
    calls.push({ url: String(input), init })
    return respond()
  }
  return { fetcher, calls }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('verifyTurnstile', () => {
  it('passes when Siteverify answers success: true, and returns its hostname and action', async () => {
    const { fetcher } = fakeSiteverify(() => json(PASSED))
    const result = await verifyTurnstile({ secret: 'a-secret', token: 'a-token' }, fetcher)
    expect(result).toEqual({ ok: true, hostname: 'gameseater.pages.dev', action: 'register' })
  })

  it('posts the secret, token and remote IP as a form to Siteverify', async () => {
    const { fetcher, calls } = fakeSiteverify(() => json(PASSED))
    await verifyTurnstile({ secret: 'a-secret', token: 'a-token', remoteIp: '203.0.113.7' }, fetcher)
    expect(calls).toHaveLength(1)
    const [call] = calls
    expect(call?.url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify')
    expect(call?.url).toBe(SITEVERIFY_URL)
    expect(call?.init?.method).toBe('POST')
    const body = call?.init?.body
    expect(body).toBeInstanceOf(URLSearchParams)
    expect(Object.fromEntries(body as URLSearchParams)).toEqual({
      secret: 'a-secret',
      response: 'a-token',
      remoteip: '203.0.113.7',
    })
    expect(call?.init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('leaves out remoteip when no remote IP is given', async () => {
    const { fetcher, calls } = fakeSiteverify(() => json(PASSED))
    await verifyTurnstile({ secret: 'a-secret', token: 'a-token' }, fetcher)
    const body = calls[0]?.init?.body
    expect(body).toBeInstanceOf(URLSearchParams)
    expect([...(body as URLSearchParams).keys()]).toEqual(['secret', 'response'])
  })

  it.each([
    ['missing', undefined],
    ['null', null],
    ['empty', ''],
    ['not a string', 42],
  ])('fails without calling Siteverify when the token is %s', async (_label, token) => {
    const { fetcher, calls } = fakeSiteverify(() => json(PASSED))
    const result = await verifyTurnstile({ secret: 'a-secret', token }, fetcher)
    expect(result).toEqual({ ok: false, reason: 'missing-token' })
    expect(calls).toHaveLength(0)
  })

  it('fails without calling Siteverify when the token is longer than Turnstile issues', async () => {
    const { fetcher, calls } = fakeSiteverify(() => json(PASSED))
    expect(MAX_TOKEN_LENGTH).toBe(2048)
    const ok = await verifyTurnstile({ secret: 's', token: 'x'.repeat(MAX_TOKEN_LENGTH) }, fetcher)
    expect(ok.ok).toBe(true)
    const result = await verifyTurnstile({ secret: 's', token: 'x'.repeat(MAX_TOKEN_LENGTH + 1) }, fetcher)
    expect(result).toEqual({ ok: false, reason: 'token-too-long' })
    expect(calls).toHaveLength(1)
  })

  it.each([
    ['missing', undefined],
    ['empty', ''],
  ])('fails without calling Siteverify when the secret is %s', async (_label, secret) => {
    const { fetcher, calls } = fakeSiteverify(() => json(PASSED))
    const result = await verifyTurnstile({ secret, token: 'a-token' }, fetcher)
    expect(result).toEqual({ ok: false, reason: 'missing-secret' })
    expect(calls).toHaveLength(0)
  })

  it.each([400, 403, 429, 500, 503])('fails when Siteverify answers HTTP %i, even with success: true', async status => {
    const { fetcher } = fakeSiteverify(() => json(PASSED, status))
    const result = await verifyTurnstile({ secret: 'a-secret', token: 'a-token' }, fetcher)
    expect(result).toEqual({ ok: false, reason: 'http-status' })
  })

  it('fails when the request to Siteverify throws (network error or timeout)', async () => {
    const network = await verifyTurnstile({ secret: 's', token: 't' }, async () => {
      throw new TypeError('fetch failed')
    })
    expect(network).toEqual({ ok: false, reason: 'network' })
    const timeout = await verifyTurnstile({ secret: 's', token: 't' }, async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError')
    })
    expect(timeout).toEqual({ ok: false, reason: 'network' })
  })

  it.each([
    ['not JSON', () => new Response('<html>busy</html>', { status: 200 })],
    ['JSON null', () => json(null)],
    ['a JSON array', () => json([true])],
    ['no success field', () => json({ hostname: 'gameseater.pages.dev' })],
    ['success as a string', () => json({ ...PASSED, success: 'true' })],
    ['success as 1', () => json({ ...PASSED, success: 1 })],
  ])('fails when the Siteverify body is %s', async (_label, respond) => {
    const { fetcher } = fakeSiteverify(respond)
    const result = await verifyTurnstile({ secret: 'a-secret', token: 'a-token' }, fetcher)
    expect(result).toEqual({ ok: false, reason: 'malformed' })
  })

  it('fails with the error codes when Siteverify answers success: false', async () => {
    const { fetcher } = fakeSiteverify(() => json({ success: false, 'error-codes': ['timeout-or-duplicate'] }))
    const result = await verifyTurnstile({ secret: 'a-secret', token: 'a-token' }, fetcher)
    expect(result).toEqual({ ok: false, reason: 'rejected', errorCodes: ['timeout-or-duplicate'] })
  })

  it('keeps only string error codes from a success: false answer', async () => {
    const { fetcher } = fakeSiteverify(() => json({ success: false, 'error-codes': 'bad' }))
    const result = await verifyTurnstile({ secret: 'a-secret', token: 'a-token' }, fetcher)
    expect(result).toEqual({ ok: false, reason: 'rejected', errorCodes: [] })
  })

  it('returns no hostname or action when Siteverify gives none or gives non-strings', async () => {
    const { fetcher } = fakeSiteverify(() => json({ success: true, hostname: 7 }))
    const result = await verifyTurnstile({ secret: 'a-secret', token: 'a-token' }, fetcher)
    expect(result).toEqual({ ok: true, hostname: undefined, action: undefined })
  })
})

/**
 * The real Siteverify with Cloudflare's test secrets: proves the request is one Siteverify accepts
 * and its answers are read correctly. Needs network access to challenges.cloudflare.com, no secret.
 * Optional: skipped, with a flag in the output and a CI annotation, when Cloudflare cannot be
 * reached or answers with a server error, or when TURNSTILE_LIVE=skip. The probe runs once, in
 * liveSiteverify.globalSetup.ts, which also prints the flag.
 */
describe.skipIf(!inject('liveSiteverify').run)('verifyTurnstile against Siteverify with the test secrets', () => {
  const live = { timeout: 15_000 }

  it('passes with the always-passes secret', live, async () => {
    const result = await verifyTurnstile({ secret: ALWAYS_PASSES_SECRET, token: DUMMY_TOKEN, remoteIp: '203.0.113.7' })
    expect(result.ok).toBe(true)
  })

  it('fails with the always-fails secret', live, async () => {
    const result = await verifyTurnstile({ secret: ALWAYS_FAILS_SECRET, token: DUMMY_TOKEN })
    expect(result).toEqual({ ok: false, reason: 'rejected', errorCodes: ['invalid-input-response'] })
  })

  it('fails with the token-already-spent secret', live, async () => {
    const result = await verifyTurnstile({ secret: ALREADY_SPENT_SECRET, token: DUMMY_TOKEN })
    expect(result).toEqual({ ok: false, reason: 'rejected', errorCodes: ['timeout-or-duplicate'] })
  })

  it('fails with a secret Cloudflare does not know (Siteverify answers HTTP 400)', live, async () => {
    const result = await verifyTurnstile({ secret: 'not-a-real-secret', token: DUMMY_TOKEN })
    expect(result).toEqual({ ok: false, reason: 'http-status' })
  })
})

describe('hostnameAccepted', () => {
  const production = ['https://gameseater.pages.dev']
  const preview = ['https://*.gameseater.pages.dev']
  const REAL_SECRET = '0x4AAAAAAAexampleRealSecret'

  it("accepts a token solved on a site the environment's CORS allows", () => {
    expect(hostnameAccepted(REAL_SECRET, 'gameseater.pages.dev', production)).toBe(true)
    expect(hostnameAccepted(REAL_SECRET, '3f2a91c4.gameseater.pages.dev', preview)).toBe(true)
  })

  it.each([
    ['another site', 'example.com', production],
    ['a preview, in production', 'abc.gameseater.pages.dev', production],
    ['production, in previews', 'gameseater.pages.dev', preview],
    ['a look-alike domain', 'gameseater.pages.dev.example.com', production],
    ['no hostname', undefined, production],
  ])('refuses a token solved on %s', (_label, hostname, allowed) => {
    expect(hostnameAccepted(REAL_SECRET, hostname, allowed)).toBe(false)
  })

  it("accepts the test secrets' fixed hostname, example.com, only with a test secret", () => {
    expect(hostnameAccepted(ALWAYS_PASSES_SECRET, 'example.com', production)).toBe(true)
    expect(hostnameAccepted(ALWAYS_PASSES_SECRET, 'gameseater.pages.dev', production)).toBe(false)
    expect(hostnameAccepted(REAL_SECRET, 'example.com', ['https://example.com'])).toBe(true)
    expect(hostnameAccepted(REAL_SECRET, 'example.com', production)).toBe(false)
  })
})
