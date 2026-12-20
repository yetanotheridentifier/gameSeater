import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleError, isDailyLimitError, secondsUntilUtcMidnight } from './errors.ts'

/**
 * Errors the Worker does not handle where they happen. D1's free-plan daily limit cannot be reached
 * in the local runtime, so its error is made here with the message D1 gives
 * (https://developers.cloudflare.com/d1/observability/debug-d1/).
 */
const READ_LIMIT =
  "Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue. See https://developers.cloudflare.com/d1/platform/limits/ for more details."
const WRITE_LIMIT =
  "Your account has exceeded D1's free tier daily row write limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue."

function appThrowing(error: unknown) {
  const app = new Hono()
  app.get('/boom', () => {
    throw error
  })
  app.onError(handleError)
  return app
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('isDailyLimitError', () => {
  it.each([
    ['the read limit', new Error(READ_LIMIT)],
    ['the write limit', new Error(WRITE_LIMIT)],
    ['the limit with a D1 prefix', new Error(`D1_ERROR: ${WRITE_LIMIT}`)],
    ['the limit as the cause', new Error('D1_ERROR', { cause: new Error(READ_LIMIT) })],
  ])('recognises %s', (_label, error) => {
    expect(isDailyLimitError(error)).toBe(true)
  })

  it.each([
    ['another D1 error', new Error('D1_ERROR: no such table: players')],
    ['a value that is not an error', READ_LIMIT],
    ['nothing', undefined],
  ])('does not mistake %s for it', (_label, error) => {
    expect(isDailyLimitError(error)).toBe(false)
  })
})

describe('secondsUntilUtcMidnight', () => {
  it('counts to the next midnight UTC', () => {
    expect(secondsUntilUtcMidnight(new Date('2026-12-20T23:00:00Z'))).toBe(3600)
    expect(secondsUntilUtcMidnight(new Date('2026-12-20T23:59:59.500Z'))).toBe(1)
    expect(secondsUntilUtcMidnight(new Date('2026-12-21T00:00:00Z'))).toBe(86_400)
  })
})

describe('handleError', () => {
  it("answers D1's daily limit with 503, the code daily-limit and Retry-After until midnight UTC", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.useFakeTimers({ now: new Date('2026-12-20T22:30:00Z'), toFake: ['Date'] })
    const response = await appThrowing(new Error(`D1_ERROR: ${WRITE_LIMIT}`)).request('/boom')
    vi.useRealTimers()
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'daily-limit' })
    expect(response.headers.get('Retry-After')).toBe('5400')
  })

  it('answers any other error with 500 and no detail, logging only the route and the error name', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await appThrowing(new TypeError('secret detail')).request('/boom')
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'internal' })
    expect(log).toHaveBeenCalledWith('request failed', 'GET', '/boom', 'TypeError')
  })
})
