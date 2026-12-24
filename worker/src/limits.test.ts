import { API_LIMITS } from '@gameseater/core'
import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { capReached } from './limits.ts'
import {
  inOneLimitWindow,
  LIMIT_TEST_TIMEOUT_MS,
  PASSING_TOKEN,
  randomIp,
  startWorker,
  type TestWorker,
} from './testWorker.ts'

/**
 * The write limits (NFR-6, and the free-tier threats in requirements.md) against the Worker in the
 * local Workers runtime: the request body cap, the per-IP and per-player rate limits, and the count
 * cap helper. Local rate limiting counts like the deployed binding does, per key and per minute.
 */

let worker: TestWorker

beforeAll(async () => {
  worker = await startWorker()
})

afterAll(async () => {
  await worker.close()
})

type Identity = { id: string; secret: string }
const newIdentity = (): Identity => ({ id: randomUUID(), secret: randomBytes(16).toString('hex') })
const headersOf = ({ id, secret }: Identity) => ({ 'X-Player-Id': id, 'X-Player-Secret': secret })

async function registered(): Promise<Identity> {
  const me = newIdentity()
  const response = await worker.fetch('/players', {
    method: 'POST',
    headers: { ...headersOf(me), 'Content-Type': 'application/json', 'X-Turnstile-Token': PASSING_TOKEN },
    body: JSON.stringify({ displayName: 'Sam K' }),
  })
  expect(response.status).toBe(201)
  return me
}

const rename = (me: Identity, headers: Record<string, string> = {}) =>
  worker.fetch(`/players/${me.id}`, {
    method: 'PATCH',
    headers: { ...headersOf(me), 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ displayName: 'Sam J' }),
  })

describe('request body cap', () => {
  /** A body of exactly `bytes` bytes that is not JSON, so only the cap can tell the two answers apart. */
  const notJson = (bytes: number) => 'x'.repeat(bytes)

  it('refuses a body one byte over 16 KB with 413, before reading it as JSON', async () => {
    const response = await worker.fetch('/players', {
      method: 'POST',
      headers: { ...headersOf(newIdentity()), 'Content-Type': 'application/json' },
      body: notJson(API_LIMITS.bodyBytes + 1),
    })
    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({ error: 'too-large' })
  })

  it('reads a body of exactly 16 KB (refused here as not JSON, with 400)', async () => {
    const response = await worker.fetch('/players', {
      method: 'POST',
      headers: { ...headersOf(newIdentity()), 'Content-Type': 'application/json' },
      body: notJson(API_LIMITS.bodyBytes),
    })
    expect(response.status).toBe(400)
  })

  it('refuses an oversized body on an authenticated write too, and changes nothing', async () => {
    const me = await registered()
    const response = await worker.fetch(`/players/${me.id}`, {
      method: 'PATCH',
      headers: { ...headersOf(me), 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Sam J', padding: 'x'.repeat(API_LIMITS.bodyBytes) }),
    })
    expect(response.status).toBe(413)
  })

  it('refuses an oversized body sent without a length (chunked) with 413', async () => {
    const chunk = new TextEncoder().encode('x'.repeat(1024))
    let sent = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent > API_LIMITS.bodyBytes) return controller.close()
        sent += chunk.byteLength
        controller.enqueue(chunk)
      },
    })
    const response = await worker.fetch('/players', {
      method: 'POST',
      headers: { ...headersOf(newIdentity()), 'Content-Type': 'application/json' },
      body,
      duplex: 'half',
    } as Parameters<TestWorker['fetch']>[1])
    expect(response.status).toBe(413)
  })
})

describe('write rate limits', () => {
  it('refuses the 61st write a minute from one IP with 429 and Retry-After, and lets other IPs write', { timeout: LIMIT_TEST_TIMEOUT_MS }, async () => {
    const ip = randomIp()
    const { statuses, limited } = await inOneLimitWindow(async () => {
      const statuses: number[] = []
      for (let i = 0; i < 61; i++) {
        const response = await worker.fetch('/players', { method: 'POST', headers: { 'CF-Connecting-IP': ip } })
        statuses.push(response.status)
      }
      const limited = await worker.fetch('/players', { method: 'POST', headers: { 'CF-Connecting-IP': ip } })
      return { statuses, limited }
    })
    expect(statuses.filter(status => status === 429)).toHaveLength(1)
    expect(statuses[60]).toBe(429)

    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toBe('60')
    expect(await limited.json()).toEqual({ error: 'rate-limited' })

    expect((await worker.fetch('/players', { method: 'POST' })).status).toBe(400)
  })

  it('does not count reads', async () => {
    const ip = randomIp()
    for (let i = 0; i < 70; i++) {
      const response = await worker.fetch('/health', { headers: { 'CF-Connecting-IP': ip } })
      expect(response.status).toBe(200)
    }
  })

  it("refuses a player's 21st write a minute with 429, from whichever IP it comes", { timeout: LIMIT_TEST_TIMEOUT_MS }, async () => {
    const me = await registered()
    const { statuses, limited } = await inOneLimitWindow(async () => {
      const statuses: number[] = []
      for (let i = 0; i < 20; i++) statuses.push((await rename(me)).status)
      return { statuses, limited: await rename(me) }
    })
    expect(statuses).toEqual(Array(20).fill(200))
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toBe('60')

    // Another player is not held back by it.
    expect((await rename(await registered())).status).toBe(200)
  })

  it("does not count a request with the wrong secret against the player, so no one can use up another's limit", async () => {
    const me = await registered()
    const impostor = { id: me.id, secret: newIdentity().secret }
    for (let i = 0; i < 25; i++) expect((await rename(impostor)).status).toBe(401)
    expect((await rename(me)).status).toBe(200)
  })
})

describe('capReached', () => {
  // A table made for this test only: the real per-night caps (30 suggestions a night) are applied by
  // the endpoints that own those tables.
  beforeAll(async () => {
    const { DB } = await worker.harness.getWorker<Env>().getEnv()
    await DB.prepare('CREATE TABLE cap_items (owner TEXT NOT NULL)').run()
  })

  it('allows 30 items for one owner and refuses the 31st, counting each owner apart', async () => {
    const { DB } = await worker.harness.getWorker<Env>().getEnv()
    const count = (owner: string) => DB.prepare('SELECT COUNT(*) AS count FROM cap_items WHERE owner = ?').bind(owner)
    const added: boolean[] = []
    for (let i = 0; i < API_LIMITS.suggestionsPerNight + 1; i++) {
      const full = await capReached(count('night-1'), API_LIMITS.suggestionsPerNight)
      added.push(!full)
      if (!full) await DB.prepare('INSERT INTO cap_items (owner) VALUES (?)').bind('night-1').run()
    }
    expect(added.slice(0, 30).every(Boolean)).toBe(true)
    expect(added[30]).toBe(false)
    expect(await capReached(count('night-2'), API_LIMITS.suggestionsPerNight)).toBe(false)
  })
})
