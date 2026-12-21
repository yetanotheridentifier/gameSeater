import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CALLERS, callerSetups, fillPath, matrix } from './authMatrix.ts'
import { issueCreationCode } from './groupFixtures.ts'
import { startWorker, type TestWorker } from './testWorker.ts'

/**
 * Runs every matrix row as every caller against the Worker in the local Workers runtime, with a local
 * D1 database and the migrations applied. Each case sets its caller up afresh, so no case depends on
 * another's data.
 */
describe('authorisation matrix', () => {
  let server: TestWorker

  beforeAll(async () => {
    server = await startWorker()
  })

  afterAll(async () => {
    await server.close()
  })

  const cases = matrix.flatMap(row =>
    CALLERS.map(caller => ({
      row,
      caller,
      status: row.expect[caller],
      name: `${row.method} ${row.path}${row.variant ? ` (${row.variant})` : ''}`,
    })),
  )

  it.each(cases)('$name as $caller gives $status', async ({ row, caller, status }) => {
    const context = {
      fetch: server.fetch,
      harness: server.harness,
      issueCreationCode: () => issueCreationCode(server.harness),
    }
    const identity = await callerSetups[caller](context)
    await row.before?.(context, identity)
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
