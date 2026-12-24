import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { unstable_readConfig } from 'wrangler'
import { inOneLimitWindow, LIMIT_TEST_TIMEOUT_MS, randomIp, startWorker, type TestWorker } from './testWorker.ts'

describe('wrangler.jsonc', () => {
  it('sends the Worker logs nowhere: no Workers Logs, Logpush or Tail Workers in any environment', () => {
    // Requests carry the device secret in a header, so nothing that records requests is switched on.
    // `players.test.ts` checks the Worker's own console output carries no secret.
    const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url).pathname, 'utf8')
    for (const key of ['observability', 'logpush', 'tail_consumers', 'streaming_tail_consumers']) {
      expect(config).not.toContain(`"${key}"`)
    }
  })

  it('never points Turnstile checks anywhere but Siteverify: the URL override is for tests only', () => {
    const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url).pathname, 'utf8')
    expect(config).not.toContain('TURNSTILE_SITEVERIFY_URL')
  })

  it.each(['preview', 'production'])('runs the purge once a day in %s', env => {
    const config = unstable_readConfig({ config: new URL('../wrangler.jsonc', import.meta.url).pathname, env })
    expect(config.triggers.crons).toEqual(['17 3 * * *'])
  })
})

/**
 * The Worker as built by Wrangler from wrangler.jsonc, running in the local Workers runtime with a
 * local D1 database per environment, migrations applied. Each environment is tested with its own
 * vars, so a change to one environment's allowed origins is caught here.
 */
const environments = [
  {
    env: undefined,
    label: 'local',
    allowed: ['http://localhost:5173', 'http://localhost:4173'],
    refused: ['https://gameseater.pages.dev', 'https://abc.gameseater.pages.dev', 'http://localhost:8787'],
  },
  {
    env: 'preview',
    label: 'preview',
    allowed: ['https://3f2a91c4.gameseater.pages.dev', 'https://feat-groups.gameseater.pages.dev'],
    refused: ['https://gameseater.pages.dev', 'http://localhost:5173', 'https://example.com'],
  },
  {
    env: 'production',
    label: 'production',
    allowed: ['https://gameseater.pages.dev'],
    refused: ['https://abc.gameseater.pages.dev', 'http://localhost:5173', 'https://example.com'],
  },
]

describe.each(environments)('worker ($label)', ({ env, allowed, refused }) => {
  let server: TestWorker

  beforeAll(async () => {
    server = await startWorker({ env })
  })

  afterAll(async () => {
    await server.close()
  })

  it('has both write rate limits and the Turnstile secret bound', async () => {
    const bindings = await server.harness.getWorker<Env>().getEnv()
    expect(typeof bindings.IP_WRITE_LIMIT.limit).toBe('function')
    expect(typeof bindings.PLAYER_WRITE_LIMIT.limit).toBe('function')
    expect(bindings.TURNSTILE_SECRET_KEY).toBeTruthy()
  })

  it('refuses the 61st write a minute from one IP with 429, in this environment too', { timeout: LIMIT_TEST_TIMEOUT_MS }, async () => {
    const ip = randomIp()
    const statuses = await inOneLimitWindow(async () => {
      const statuses: number[] = []
      for (let i = 0; i < 61; i++) {
        const response = await server.fetch('/players', { method: 'POST', headers: { 'CF-Connecting-IP': ip } })
        statuses.push(response.status)
      }
      return statuses
    })
    expect(statuses.slice(0, 60).every(status => status === 400)).toBe(true)
    expect(statuses[60]).toBe(429)
  })

  it('answers /health with 200 and ok', async () => {
    const response = await server.fetch('/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
  })

  it('answers an unknown path with 404', async () => {
    const response = await server.fetch('/no-such-route')
    expect(response.status).toBe(404)
  })

  it('has the migrations applied to its D1 database', async () => {
    const { DB } = await server.harness.getWorker<Env>().getEnv()
    const { results } = await DB.prepare('SELECT name FROM d1_migrations ORDER BY id').all<{ name: string }>()
    expect(results.map(row => row.name)).toEqual([
      '0001_baseline.sql',
      '0002_players.sql',
      '0003_groups.sql',
      '0004_nights.sql',
      '0005_suggestions.sql',
      '0006_responses.sql',
      '0007_plans.sql',
      '0008_date_polls.sql',
      '0009_i_can_host.sql',
    ])
  })

  it.each(allowed)('allows the origin %s', async origin => {
    const response = await server.fetch('/health', { headers: { Origin: origin } })
    expect(response.status).toBe(200)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin)
    expect(response.headers.get('Vary')).toContain('Origin')
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull()
  })

  it.each(refused)('gives no CORS grant to the origin %s', async origin => {
    const response = await server.fetch('/health', { headers: { Origin: origin } })
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it.each(allowed)('answers a preflight from %s with the API methods and headers', async origin => {
    const response = await server.fetch('/health', {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'content-type, x-player-id, x-player-secret, x-turnstile-token',
      },
    })
    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin)
    expect(response.headers.get('Access-Control-Allow-Methods')?.split(',')).toEqual([
      'GET',
      'POST',
      'PUT',
      'PATCH',
      'DELETE',
    ])
    expect(response.headers.get('Access-Control-Allow-Headers')?.split(',')).toEqual([
      'Content-Type',
      'X-Player-Id',
      'X-Player-Secret',
      'X-Turnstile-Token',
    ])
  })

  it.each(refused)('gives no CORS grant to a preflight from %s', async origin => {
    const response = await server.fetch('/health', {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT' },
    })
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('does not echo unlisted request headers in a preflight', async () => {
    const response = await server.fetch('/health', {
      method: 'OPTIONS',
      headers: {
        Origin: allowed[0] ?? '',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'x-something-else',
      },
    })
    expect(response.headers.get('Access-Control-Allow-Headers')).not.toContain('x-something-else')
  })
})
