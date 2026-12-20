import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestHarness, type TestHarness } from 'wrangler'
import { CALLERS, callerSetups, fillPath, matrix } from './authMatrix.ts'

/**
 * Runs every matrix row as every caller against the Worker in the local Workers runtime, with a local
 * D1 database and the migrations applied. Each case sets its caller up afresh, so no case depends on
 * another's data.
 */
describe('authorisation matrix', () => {
  let server: TestHarness

  beforeAll(async () => {
    server = createTestHarness({ workers: [{ configPath: new URL('../wrangler.jsonc', import.meta.url) }] })
    await server.listen()
    await server.getWorker<Env>().applyD1Migrations('DB')
  })

  afterAll(async () => {
    await server.close()
  })

  const cases = matrix.flatMap(row => CALLERS.map(caller => ({ row, caller, status: row.expect[caller] })))

  it.each(cases)('$row.method $row.path as $caller gives $status', async ({ row, caller, status }) => {
    const identity = await callerSetups[caller]({ fetch: server.fetch.bind(server) })
    const extra = row.request?.(identity) ?? {}
    const response = await server.fetch(fillPath(row.path, identity.params), {
      method: row.method,
      headers: {
        ...identity.headers,
        ...extra.headers,
        ...(extra.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: extra.body === undefined ? undefined : JSON.stringify(extra.body),
    })
    expect(response.status).toBe(status)
  })
})
