import { describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  apiBaseUrl,
  createApi,
  isDailyLimit,
  LOCAL_API_URL,
  PRODUCTION_API_URL,
  watchDailyLimit,
} from './api.ts'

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
    expect(await api.registerPlayer(me, 'Sam K', 'turnstile-token')).toEqual({ id: me.id, displayName: 'Sam K' })
    const [call] = calls
    expect(call?.url).toBe(`${BASE}/players`)
    expect(call?.init.method).toBe('POST')
    expect(headerOf(call!, 'X-Player-Id')).toBe(me.id)
    expect(headerOf(call!, 'X-Turnstile-Token')).toBe('turnstile-token')
    expect(headerOf(call!, 'Content-Type')).toBe('application/json')
    expect(JSON.parse(String(call?.init.body))).toEqual({ displayName: 'Sam K' })
    expectSecretOnlyInItsHeader(call!)
  })

  it('takes a retried registration (200) as success', async () => {
    const { api } = recorder(200, { id: me.id, displayName: 'Sam K' })
    expect(await api.registerPlayer(me, 'Sam K', 'token')).toEqual({ id: me.id, displayName: 'Sam K' })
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
    await expect(api.renamePlayer(me, 'Sam K')).rejects.toEqual(new ApiError(status, 'x'))
  })

  it('throws an ApiError for an answer that is not a player', async () => {
    const { api } = recorder(201, { id: me.id, secret: me.secret })
    await expect(api.registerPlayer(me, 'Sam K', 'token')).rejects.toBeInstanceOf(ApiError)
  })

  it("carries the Worker's error code", async () => {
    const { api } = recorder(503, { error: 'daily-limit' })
    const error = await api.renamePlayer(me, 'Sam K').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 503, code: 'daily-limit' })
    expect(isDailyLimit(error)).toBe(true)
  })

  it.each([
    ['another 503', new ApiError(503)],
    ['a rate limit', new ApiError(429, 'rate-limited')],
    ['a network failure', new TypeError('Failed to fetch')],
  ])('does not take %s for the daily limit', (_label, error) => {
    expect(isDailyLimit(error)).toBe(false)
  })
})

describe('the group calls', () => {
  const groupId = '00000000-0000-4000-8000-000000000101'
  const code = 'seedthursdaygame'

  it('preview an invite with the code in the body only, and no identity', async () => {
    const { calls, api } = recorder(200, { id: groupId, name: 'Thursday Games', memberNames: ['Jim B'] })
    expect(await api.previewInvite({ groupId, code })).toEqual({
      id: groupId,
      name: 'Thursday Games',
      memberNames: ['Jim B'],
    })
    const [call] = calls
    expect(call?.url).toBe(`${BASE}/groups/invite`)
    expect(call?.init.method).toBe('POST')
    expect(headerOf(call!, 'X-Player-Id')).toBeNull()
    expect(headerOf(call!, 'X-Player-Secret')).toBeNull()
    expect(JSON.parse(String(call?.init.body))).toEqual({ groupId, code })
  })

  it('join with the code in the body, never the URL', async () => {
    const detail = { id: groupId, name: 'Thursday Games', role: 'member', codeIssuedAt: '2026-12-01T00:00:00.000Z', members: [] }
    const { calls, api } = recorder(200, detail)
    expect(await api.joinGroup(me, { groupId, code })).toEqual(detail)
    const [call] = calls
    expect(call?.url).toBe(`${BASE}/groups/join`)
    expect(call?.url).not.toContain(code)
    expect(JSON.parse(String(call?.init.body))).toEqual({ groupId, code })
    expectSecretOnlyInItsHeader(call!)
  })

  it('create a group with the Turnstile token in its header', async () => {
    const group = { id: groupId, name: 'Thursday Games', role: 'admin', codeIssuedAt: 'now', members: [] }
    const { calls, api } = recorder(201, { group, joinCode: code })
    const body = { id: groupId, name: 'Thursday Games', creationCode: 'abcdefgh234567ab' }
    expect(await api.createGroup(me, body, 'token')).toEqual({ group, joinCode: code })
    const [call] = calls
    expect(headerOf(call!, 'X-Turnstile-Token')).toBe('token')
    expect(JSON.parse(String(call?.init.body))).toEqual(body)
  })

  it('read and leave with no body', async () => {
    const { calls, api } = recorder(204)
    await api.leaveGroup(me, groupId)
    const [call] = calls
    expect(call?.url).toBe(`${BASE}/groups/${groupId}/leave`)
    expect(call?.init.method).toBe('POST')
    expect(call?.init.body).toBeUndefined()
    expectSecretOnlyInItsHeader(call!)
  })
})

describe('the night calls', () => {
  const groupId = '00000000-0000-4000-8000-000000000101'
  const night = {
    id: '00000000-0000-4000-8000-000000000201',
    groupId,
    groupName: 'Thursday Games',
    startsAt: '2027-01-07T19:00:00.000Z',
    location: 'The Dice Box',
    status: 'open' as const,
    dateOptionCount: 0,
    myAttendance: 'maybe' as const,
  }
  const game = { name: 'Heat', preferredPlayers: 5, minPlayers: null, maxPlayers: 6 }
  const gameId = '00000000-0000-4000-8000-000000000301'
  const detail = {
    ...night,
    attendees: [{ displayName: 'Jim B', attendance: 'maybe' as const }],
    declined: 1,
    suggestions: [{ id: gameId, ...game, canEdit: true, rankedBy: 1, teachers: 0 }],
    canRespond: true,
    canSuggest: true,
    dateOptions: [],
    canEdit: true,
    canDelete: false,
    canPlan: false,
    tablesPublished: false,
    yourTable: null,
  }

  it.each([
    ['upcoming', '?from=now'],
    ['past', '?to=now'],
  ] as const)('list %s nights', async (which, query) => {
    const { calls, api } = recorder(200, [night])
    expect(await api.listNights(me, which)).toEqual([night])
    expect(calls[0]?.url).toBe(`${BASE}/nights${query}`)
    expect(calls[0]?.init.method).toBe('GET')
    expectSecretOnlyInItsHeader(calls[0]!)
  })

  it('create, edit, cancel and delete a night', async () => {
    const { calls, api } = recorder(200, detail)
    const body = { id: night.id, startsAt: night.startsAt, timeZone: 'Europe/London', location: night.location }
    expect(await api.createNight(me, groupId, body)).toEqual(detail)
    expect(await api.editNight(me, night.id, { startsAt: night.startsAt, location: "Jim's" })).toEqual(detail)
    expect(await api.cancelNight(me, night.id)).toEqual(detail)
    await api.deleteNight(me, night.id)
    expect(calls.map(({ url, init }) => [init.method, url.slice(BASE.length), init.body])).toEqual([
      ['POST', `/groups/${groupId}/nights`, JSON.stringify(body)],
      ['PATCH', `/nights/${night.id}`, JSON.stringify({ startsAt: night.startsAt, location: "Jim's" })],
      ['PATCH', `/nights/${night.id}`, JSON.stringify({ cancel: true })],
      ['DELETE', `/nights/${night.id}`, undefined],
    ])
    calls.forEach(expectSecretOnlyInItsHeader)
  })

  it('suggest, edit and withdraw a game, each answering with the night', async () => {
    const { calls, api } = recorder(200, detail)
    expect(await api.suggestGame(me, night.id, { id: gameId, ...game })).toEqual(detail)
    expect(await api.editGame(me, gameId, game)).toEqual(detail)
    expect(await api.withdrawGame(me, gameId)).toEqual(detail)
    expect(calls.map(({ url, init }) => [init.method, url.slice(BASE.length), init.body])).toEqual([
      ['POST', `/nights/${night.id}/suggestions`, JSON.stringify({ id: gameId, ...game })],
      ['PATCH', `/suggestions/${gameId}`, JSON.stringify(game)],
      ['PATCH', `/suggestions/${gameId}`, JSON.stringify({ withdraw: true })],
    ])
    calls.forEach(expectSecretOnlyInItsHeader)
  })

  it('read the player’s own response, and save the whole of it at once', async () => {
    const response = { attendance: 'yes' as const, ranking: [{ gameId, rank: 1, canTeach: true }] }
    const reading = recorder(200, response)
    expect(await reading.api.getMyResponse(me, night.id)).toEqual(response)
    const saving = recorder(200, detail)
    expect(await saving.api.saveMyResponse(me, night.id, response)).toEqual(detail)
    const calls = [...reading.calls, ...saving.calls]
    expect(calls.map(({ url, init }) => [init.method, url.slice(BASE.length), init.body])).toEqual([
      ['GET', `/nights/${night.id}/my-response`, undefined],
      ['PUT', `/nights/${night.id}/my-response`, JSON.stringify(response)],
    ])
    calls.forEach(expectSecretOnlyInItsHeader)
  })

  it('lock and unlock, read what planning needs, save a plan and read the published one', async () => {
    const tables = [{ gameId, playerIds: [me.id] }]
    const planning = { notReplied: ['Gus L'], plan: { tables, published: null } }
    const replies = [{ playerId: me.id, displayName: 'Sam K', attendance: 'yes' as const, ranking: [] }]
    const seen = [
      {
        number: 1,
        gameName: 'Heat',
        preferredPlayers: 5,
        yours: true,
        players: [{ displayName: null, you: false, maybe: false, teaching: false }],
      },
    ]
    const calls: Call[] = []
    /** Answers one call, with fields a later version might add. */
    const answering = (body: unknown) => {
      const answered = recorder(200, body)
      return { ...answered, done: () => calls.push(...answered.calls) }
    }

    const nights = answering(detail)
    expect(await nights.api.lockNight(me, night.id, true)).toEqual(detail)
    expect(await nights.api.lockNight(me, night.id, false)).toEqual(detail)
    nights.done()
    const responses = answering(replies.map(reply => ({ ...reply, late: true })))
    expect(await responses.api.getResponses(me, night.id)).toEqual(replies)
    responses.done()
    const plans = answering({ ...planning, savedBy: 'Sam K', plan: { ...planning.plan, version: 3 } })
    const body = { id: '00000000-0000-4000-8000-000000000401', tables, publish: true }
    expect(await plans.api.getPlanning(me, night.id)).toEqual(planning)
    expect(await plans.api.savePlan(me, night.id, body)).toEqual(planning)
    plans.done()
    const plan = answering(seen.map(table => ({ ...table, room: 'back' })))
    expect(await plan.api.getPlan(me, night.id)).toEqual(seen)
    plan.done()
    expect(await recorder(200, null).api.getPlan(me, night.id)).toBeNull()

    expect(calls.map(({ url, init }) => [init.method, url.slice(BASE.length), init.body])).toEqual([
      ['PATCH', `/nights/${night.id}`, JSON.stringify({ locked: true })],
      ['PATCH', `/nights/${night.id}`, JSON.stringify({ locked: false })],
      ['GET', `/nights/${night.id}/responses`, undefined],
      ['GET', `/nights/${night.id}/plans`, undefined],
      ['POST', `/nights/${night.id}/plans`, JSON.stringify(body)],
      ['GET', `/nights/${night.id}/plan`, undefined],
    ])
    calls.forEach(expectSecretOnlyInItsHeader)
  })

  it('open a night whose answer has fields this version does not know, and still refuse a wrong one', async () => {
    const later = {
      ...detail,
      theme: 'co-op',
      attendees: [{ ...detail.attendees[0], late: true }],
      suggestions: [{ ...detail.suggestions[0], expansions: ['Heavy Rain'] }],
    }
    expect(await recorder(200, later).api.getNight(me, night.id)).toEqual(detail)
    expect(await recorder(200, [{ ...night, theme: 'co-op' }]).api.listNights(me, 'upcoming')).toEqual([night])
    await expect(recorder(200, { ...later, declined: 'one' }).api.getNight(me, night.id)).rejects.toBeInstanceOf(ApiError)
  })

  it('ask for locations and game names with what was typed encoded in the query', async () => {
    const { calls, api } = recorder(200, ['Dice & Co'])
    expect(await api.listLocations(me, groupId, 'Dice &')).toEqual(['Dice & Co'])
    expect(await api.listGameNames(me, groupId, 'Dice &')).toEqual(['Dice & Co'])
    expect(calls.map(({ url }) => url.slice(BASE.length))).toEqual([
      `/groups/${groupId}/locations?q=Dice%20%26`,
      `/groups/${groupId}/games?q=Dice%20%26`,
    ])
    calls.forEach(expectSecretOnlyInItsHeader)
  })
})

describe('watchDailyLimit', () => {
  it('tells the app when any call meets the daily limit, and still fails the call', async () => {
    const { api } = recorder(503, { error: 'daily-limit' })
    const onDailyLimit = vi.fn()
    const watched = watchDailyLimit(api, onDailyLimit)
    await expect(watched.renamePlayer(me, 'Sam K')).rejects.toBeInstanceOf(ApiError)
    expect(onDailyLimit).toHaveBeenCalledOnce()
  })

  it('stays out of the way of other answers', async () => {
    const onDailyLimit = vi.fn()
    const ok = watchDailyLimit(recorder(200, { id: me.id, displayName: 'Sam K' }).api, onDailyLimit)
    expect(await ok.renamePlayer(me, 'Sam K')).toEqual({ id: me.id, displayName: 'Sam K' })
    const failing = watchDailyLimit(recorder(500, { error: 'internal' }).api, onDailyLimit)
    await expect(failing.deletePlayer(me)).rejects.toBeInstanceOf(ApiError)
    expect(onDailyLimit).not.toHaveBeenCalled()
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
