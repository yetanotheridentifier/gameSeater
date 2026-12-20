import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PASSING_TOKEN, startWorker, type TestWorker } from './testWorker.ts'

/**
 * The player endpoints (FR-ID-1 to 4) against the Worker in the local Workers runtime, with a local
 * D1 database. Every response body is checked for the caller's secret, and the runtime's logs are
 * checked for it once all the requests have run.
 */

type Identity = { id: string; secret: string }

const newIdentity = (): Identity => ({ id: randomUUID(), secret: randomBytes(16).toString('hex') })
const headersOf = ({ id, secret }: Identity) => ({ 'X-Player-Id': id, 'X-Player-Secret': secret })
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

let worker: TestWorker
/** Every secret any test sent, for the log check at the end. */
const secretsSent: string[] = []

beforeAll(async () => {
  worker = await startWorker()
})

afterAll(async () => {
  await worker.close()
})

/** Sends a JSON request and checks the answer does not carry the secret it was sent with. */
async function send(
  method: string,
  path: string,
  { identity, headers = {}, body }: { identity?: Identity; headers?: Record<string, string>; body?: unknown } = {},
) {
  if (identity) secretsSent.push(identity.secret)
  const response = await worker.fetch(path, {
    method,
    headers: { ...(identity ? headersOf(identity) : {}), 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
  const text = await response.text()
  if (identity) {
    expect(text, 'response body').not.toContain(identity.secret)
    for (const [name, value] of response.headers) expect(value, `response header ${name}`).not.toContain(identity.secret)
  }
  return { status: response.status, text, json: () => JSON.parse(text) as unknown }
}

/** Registers `identity`; `token` null sends no Turnstile token at all. */
const register = (identity: Identity, displayName = 'Sam K', token: string | null = PASSING_TOKEN) =>
  send('POST', '/players', {
    identity,
    headers: token === null ? {} : { 'X-Turnstile-Token': token },
    body: { displayName },
  })

async function row(id: string) {
  const { DB } = await worker.harness.getWorker<Env>().getEnv()
  return DB.prepare('SELECT * FROM players WHERE id = ?').bind(id).first<Record<string, unknown>>()
}

describe('POST /players', () => {
  it('registers the identity in the headers with the name in the body, and answers 201 without the secret', async () => {
    const me = newIdentity()
    const response = await register(me, '  Sam   K ')
    expect(response.status).toBe(201)
    expect(response.json()).toEqual({ id: me.id, displayName: 'Sam K' })
  })

  it('stores the SHA-256 of the secret and never the secret itself', async () => {
    const me = newIdentity()
    await register(me)
    const stored = await row(me.id)
    expect(stored).toMatchObject({ id: me.id, display_name: 'Sam K', secret_hash: sha256(me.secret), deleted_at: null })
    expect(Object.values(stored ?? {})).not.toContain(me.secret)
    expect(JSON.stringify(stored)).not.toContain(me.secret)
  })

  it('answers a retry with the same ID and secret with 200 and keeps the first name', async () => {
    const me = newIdentity()
    await register(me, 'Sam K')
    const retry = await register(me, 'Sam J')
    expect(retry.status).toBe(200)
    expect(retry.json()).toEqual({ id: me.id, displayName: 'Sam K' })
  })

  it('refuses an ID that is already registered with another secret, and changes nothing', async () => {
    const me = newIdentity()
    await register(me)
    const thief = { id: me.id, secret: newIdentity().secret }
    expect((await register(thief, 'Not Sam')).status).toBe(409)
    expect(await row(me.id)).toMatchObject({ display_name: 'Sam K', secret_hash: sha256(me.secret) })
  })

  it.each([
    ['no identity headers', {}],
    ['no secret', { 'X-Player-Id': randomUUID() }],
    ['no ID', { 'X-Player-Secret': randomBytes(16).toString('hex') }],
    ['a short secret', { 'X-Player-Id': randomUUID(), 'X-Player-Secret': randomBytes(8).toString('hex') }],
    ['an upper-case secret', { 'X-Player-Id': randomUUID(), 'X-Player-Secret': randomBytes(16).toString('hex').toUpperCase() }],
    ['an ID that is not a UUID', { 'X-Player-Id': 'player-1', 'X-Player-Secret': randomBytes(16).toString('hex') }],
  ])('refuses %s with 400', async (_label, headers) => {
    const response = await send('POST', '/players', { headers, body: { displayName: 'Sam K' } })
    expect(response.status).toBe(400)
  })

  it.each([
    ['a one-character name', { displayName: 'S' }],
    ['a 25-character name', { displayName: 'x'.repeat(25) }],
    ['markup', { displayName: '<b>Sam</b>' }],
    ['an unknown field', { displayName: 'Sam K', secret: 'x' }],
    ['no name', {}],
    ['a body that is not JSON', 'Sam K'],
  ])('refuses %s with 400 and stores nothing', async (_label, body) => {
    const me = newIdentity()
    const response = await send('POST', '/players', { identity: me, body })
    expect(response.status).toBe(400)
    expect(await row(me.id)).toBeNull()
  })

  describe('Turnstile', () => {
    it.each([
      ['no Turnstile token', null],
      ['an empty token', ''],
      ['a token Siteverify refuses', 'not-a-real-token'],
      ['a token longer than Turnstile issues', 'x'.repeat(2049)],
    ])('refuses %s with 403 and stores nothing', async (_label, token) => {
      const me = newIdentity()
      const response = await register(me, 'Sam K', token)
      expect(response.status).toBe(403)
      expect(response.json()).toEqual({ error: 'turnstile' })
      expect(await row(me.id)).toBeNull()
    })

    it('checks the token only once the identity and body are valid, so a bad request spends no token', async () => {
      const response = await send('POST', '/players', { headers: { 'X-Turnstile-Token': 'not-a-real-token' }, body: {} })
      expect(response.status).toBe(400)
    })

    it('asks for a token on a retry too', async () => {
      const me = newIdentity()
      await register(me)
      expect((await register(me, 'Sam K', null)).status).toBe(403)
    })
  })
})

describe('PATCH /players/:playerId', () => {
  let me: Identity
  beforeEach(async () => {
    me = newIdentity()
    expect((await register(me)).status).toBe(201)
  })

  it('renames the caller', async () => {
    const response = await send('PATCH', `/players/${me.id}`, { identity: me, body: { displayName: 'Sam Kay' } })
    expect(response.status).toBe(200)
    expect(response.json()).toEqual({ id: me.id, displayName: 'Sam Kay' })
    expect(await row(me.id)).toMatchObject({ display_name: 'Sam Kay' })
  })

  it('refuses a name outside the caps with 400', async () => {
    const response = await send('PATCH', `/players/${me.id}`, { identity: me, body: { displayName: 'S' } })
    expect(response.status).toBe(400)
    expect(await row(me.id)).toMatchObject({ display_name: 'Sam K' })
  })

  it('refuses the wrong secret with 401 and changes nothing', async () => {
    const wrong = { id: me.id, secret: newIdentity().secret }
    const response = await send('PATCH', `/players/${me.id}`, { identity: wrong, body: { displayName: 'Hacked' } })
    expect(response.status).toBe(401)
    expect(await row(me.id)).toMatchObject({ display_name: 'Sam K' })
  })

  it('refuses a request with no identity with 401', async () => {
    expect((await send('PATCH', `/players/${me.id}`, { body: { displayName: 'Hacked' } })).status).toBe(401)
  })

  it('refuses an identity the server never issued with 401', async () => {
    const stranger = newIdentity()
    const response = await send('PATCH', `/players/${stranger.id}`, { identity: stranger, body: { displayName: 'Who' } })
    expect(response.status).toBe(401)
  })

  it("answers 404 when a player names another player's ID, and changes nothing", async () => {
    const other = newIdentity()
    await register(other, 'Jim B')
    const response = await send('PATCH', `/players/${other.id}`, { identity: me, body: { displayName: 'Hacked' } })
    expect(response.status).toBe(404)
    expect(await row(other.id)).toMatchObject({ display_name: 'Jim B' })
  })

  it('deletes the caller: the name and the hash are erased and the ID stops working', async () => {
    const response = await send('PATCH', `/players/${me.id}`, { identity: me, body: { delete: true } })
    expect(response.status).toBe(204)
    expect(response.text).toBe('')
    const stored = await row(me.id)
    expect(stored).toMatchObject({ display_name: null, secret_hash: null })
    expect(typeof stored?.deleted_at).toBe('string')

    const afterwards = await send('PATCH', `/players/${me.id}`, { identity: me, body: { displayName: 'Back' } })
    expect(afterwards.status).toBe(401)
    expect((await register(me)).status).toBe(409)
  })
})

describe('logging', () => {
  it('writes no secret to the Worker logs, even when a request fails', async () => {
    // Runs last in this file: every secret the tests above sent, good and bad, is in `secretsSent`.
    // Then the players table is dropped, so the next request fails inside the Worker and goes through
    // its error handler, the one place it logs. That log line proves the check can see the Worker's
    // logs at all; without it, empty logs would pass for the wrong reason.
    const me = newIdentity()
    await register(me)
    const { DB } = await worker.harness.getWorker<Env>().getEnv()
    await DB.prepare('DROP TABLE players').run()
    const failed = await send('PATCH', `/players/${me.id}`, { identity: me, body: { displayName: 'Sam J' } })
    expect(failed.status).toBe(500)
    expect(failed.json()).toEqual({ error: 'internal' })

    const logs = worker.harness.getLogs()
    expect(logs.map(log => log.message).join('\n')).toContain('request failed PATCH /players/:playerId')
    expect(secretsSent.length).toBeGreaterThan(10)
    const text = JSON.stringify(logs)
    for (const secret of secretsSent) expect(text).not.toContain(secret)
  })
})
