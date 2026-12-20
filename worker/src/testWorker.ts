/**
 * Starts the Worker for a test file: Wrangler's test harness running wrangler.jsonc in the local
 * Workers runtime, with a local D1 database and the migrations applied, and a fake Siteverify on
 * localhost so registration does not depend on the network.
 *
 * Test support only: the Worker does not import this module, so none of it is deployed.
 */
import { randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createTestHarness, type TestHarness } from 'wrangler'

/** Cloudflare's always-passes test secret: Siteverify answers it with the hostname `example.com`. */
export const TEST_SECRET = '1x0000000000000000000000000000000AA'
/** The dummy token Cloudflare's test site keys produce: the only token the test secrets accept. */
export const PASSING_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX'

/**
 * Answers like Siteverify does for the test secret: the dummy token passes with the hostname
 * `example.com`; any other token or secret fails with `invalid-input-response`.
 */
async function startFakeSiteverify(): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      const form = new URLSearchParams(body)
      const passes = form.get('secret') === TEST_SECRET && form.get('response') === PASSING_TOKEN
      response.setHeader('Content-Type', 'application/json')
      response.end(
        JSON.stringify(
          passes
            ? { success: true, hostname: 'example.com', 'error-codes': [] }
            : { success: false, 'error-codes': ['invalid-input-response'] },
        ),
      )
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/siteverify`,
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}

/**
 * A client IP from the IPv6 documentation range, different on every call. Each request in the
 * tests comes from its own IP unless it names one, so the per-IP write limit only bites where a test
 * means it to.
 */
export function randomIp(): string {
  return `2001:db8::${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}`
}

export type TestWorker = {
  harness: TestHarness
  /** `harness.fetch`, from a fresh client IP unless the request sets `CF-Connecting-IP`. */
  fetch: TestHarness['fetch']
  close: () => Promise<void>
}

export async function startWorker({ env }: { env?: string } = {}): Promise<TestWorker> {
  const siteverify = await startFakeSiteverify()
  const harness = createTestHarness({
    workers: [
      {
        configPath: new URL('../wrangler.jsonc', import.meta.url),
        env,
        secrets: { TURNSTILE_SECRET_KEY: TEST_SECRET },
        vars: { TURNSTILE_SITEVERIFY_URL: siteverify.url },
      },
    ],
  })
  await harness.listen()
  await harness.getWorker<Env>().applyD1Migrations('DB')
  return {
    harness,
    fetch: (input, init = {}) => {
      const headers: Record<string, string> = {}
      new Headers(init.headers as HeadersInit | undefined).forEach((value, name) => {
        headers[name] = value
      })
      headers['cf-connecting-ip'] ??= randomIp()
      return harness.fetch(input, { ...init, headers })
    },
    close: async () => {
      await harness.close()
      await siteverify.close()
    },
  }
}
