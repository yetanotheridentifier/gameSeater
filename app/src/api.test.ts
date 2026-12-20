import { describe, expect, it } from 'vitest'
import { ApiError, apiBaseUrl, createApi, LOCAL_API_URL, PRODUCTION_API_URL } from './api.ts'

const me = { id: '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b', secret: '0123456789abcdef0123456789abcdef' }
const BASE = 'https://api.example.test'

type Call = { url: string; init: RequestInit }

/** A fetch that records each call and answers with `status` and `body`. */
function recorder(status: number, body?: unknown) {
  const calls: Call[] = []
  const fetcher = async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(body === undefined ? null : JSON.stringify(body), { status })
  }
  return { calls, api: createApi(BASE, fetcher) }
}

const headerOf = (call: Call, name: string) => new Headers(call.init.headers).get(name)

/** The secret may travel in the X-Player-Secret header and nowhere else in the request. */
function expectSecretOnlyInItsHeader(call: Call) {
  expect(call.url).not.toContain(me.secret)
  expect(String(call.init.body ?? '')).not.toContain(me.secret)
  const headers = new Headers(call.init.headers)
  for (const [name, value] of headers) {
    if (name === 'x-player-secret') expect(value).toBe(me.secret)
    else expect(value, name).not.toContain(me.secret)
  }
  // No cookies, and no Referer carrying the page's URL.
  expect(call.init.credentials).toBe('omit')
  expect(call.init.referrerPolicy).toBe('no-referrer')
}

describe('the API client', () => {
  it('registers with the identity in headers and only the name in the body', async () => {
    const { calls, api } = recorder(201, { id: me.id, displayName: 'Sam K' })
    expect(await api.registerPlayer(me, 'Sam K')).toEqual({ id: me.id, displayName: 'Sam K' })
    const [call] = calls
    expect(call?.url).toBe(`${BASE}/players`)
    expect(call?.init.method).toBe('POST')
    expect(headerOf(call!, 'X-Player-Id')).toBe(me.id)
    expect(headerOf(call!, 'Content-Type')).toBe('application/json')
    expect(JSON.parse(String(call?.init.body))).toEqual({ displayName: 'Sam K' })
    expectSecretOnlyInItsHeader(call!)
  })

  it('takes a retried registration (200) as success', async () => {
    const { api } = recorder(200, { id: me.id, displayName: 'Sam K' })
    expect(await api.registerPlayer(me, 'Sam K')).toEqual({ id: me.id, displayName: 'Sam K' })
  })

  it('renames with PATCH on the player, the secret in its header only', async () => {
    const { calls, api } = recorder(200, { id: me.id, displayName: 'Sam Kay' })
    expect(await api.renamePlayer(me, 'Sam Kay')).toEqual({ id: me.id, displayName: 'Sam Kay' })
    const [call] = calls
    expect(call?.url).toBe(`${BASE}/players/${me.id}`)
    expect(call?.init.method).toBe('PATCH')
    expect(JSON.parse(String(call?.init.body))).toEqual({ displayName: 'Sam Kay' })
    expectSecretOnlyInItsHeader(call!)
  })

  it('deletes with PATCH and delete: true', async () => {
    const { calls, api } = recorder(204)
    await api.deletePlayer(me)
    const [call] = calls
    expect(call?.url).toBe(`${BASE}/players/${me.id}`)
    expect(call?.init.method).toBe('PATCH')
    expect(JSON.parse(String(call?.init.body))).toEqual({ delete: true })
    expectSecretOnlyInItsHeader(call!)
  })

  it.each([400, 401, 404, 409, 500])('throws an ApiError carrying the status for %i', async status => {
    const { api } = recorder(status, { error: 'x' })
    await expect(api.renamePlayer(me, 'Sam K')).rejects.toEqual(new ApiError(status))
  })

  it('throws an ApiError for an answer that is not a player', async () => {
    const { api } = recorder(201, { id: me.id, secret: me.secret })
    await expect(api.registerPlayer(me, 'Sam K')).rejects.toBeInstanceOf(ApiError)
  })
})

describe('apiBaseUrl', () => {
  it('uses VITE_API_URL when the build sets it, without a trailing slash', () => {
    expect(apiBaseUrl({ PROD: true, VITE_API_URL: 'https://preview.example.test/' })).toBe('https://preview.example.test')
  })

  it("falls back to the production Worker in a production build, and the local Worker otherwise", () => {
    expect(apiBaseUrl({ PROD: true })).toBe(PRODUCTION_API_URL)
    expect(apiBaseUrl({ PROD: false })).toBe(LOCAL_API_URL)
  })
})
