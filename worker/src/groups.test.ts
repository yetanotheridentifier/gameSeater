import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createGroup, issueCreationCode, join, randomCode, register, send, type Player } from './groupFixtures.ts'
import { hashSecret } from './identity.ts'
import {
  inOneLimitWindow,
  LIMIT_TEST_TIMEOUT_MS,
  PASSING_TOKEN,
  randomIp,
  startWorker,
  type TestWorker,
} from './testWorker.ts'

/**
 * The group endpoints (FR-GR-1 to 5) against the Worker in the local Workers runtime, with a local D1
 * database. Who may call each one is in the authorisation matrix; these tests pin what each one does.
 */
let worker: TestWorker

beforeAll(async () => {
  worker = await startWorker()
})

afterAll(async () => {
  await worker.close()
})

const turnstile = { 'X-Turnstile-Token': PASSING_TOKEN }

async function db() {
  return (await worker.harness.getWorker<Env>().getEnv()).DB
}

function create(player: Player, body: unknown, headers: Record<string, string> = turnstile) {
  return send(worker.fetch, 'POST', '/groups', player, body, headers)
}

const patch = (player: Player, groupId: string, body: unknown) =>
  send(worker.fetch, 'PATCH', `/groups/${groupId}`, player, body)
const detail = (player: Player, groupId: string) => send(worker.fetch, 'GET', `/groups/${groupId}`, player)
const joinWith = (player: Player, groupId: string, code: string) =>
  send(worker.fetch, 'POST', '/groups/join', player, { groupId, code })

describe('POST /groups', () => {
  it('creates the group with the caller as its admin, and answers the join code once', async () => {
    const jim = await register(worker.fetch, 'Jim B')
    const id = crypto.randomUUID()
    const response = await create(jim, { id, name: 'Thursday Games', creationCode: await issueCreationCode(worker.harness) })
    expect(response.status).toBe(201)
    const body = (await response.json()) as { group: Record<string, unknown>; joinCode: string }
    expect(body.joinCode).toMatch(/^[a-z2-7]{16}$/)
    expect(body.group).toMatchObject({
      id,
      name: 'Thursday Games',
      role: 'admin',
      members: [{ id: jim.id, displayName: 'Jim B', role: 'admin' }],
    })

    const row = await (await db()).prepare('SELECT * FROM groups WHERE id = ?').bind(id).first<Record<string, unknown>>()
    expect(row?.join_code_hash).toBe(await hashSecret(body.joinCode))
    expect(JSON.stringify(row)).not.toContain(body.joinCode)
  })

  it('stores creation codes hashed and marks one used on redemption', async () => {
    const code = await issueCreationCode(worker.harness)
    const jim = await register(worker.fetch)
    const id = crypto.randomUUID()
    expect((await create(jim, { id, name: 'Sunday Games', creationCode: code })).status).toBe(201)
    const row = await (await db())
      .prepare('SELECT * FROM creation_codes WHERE code_hash = ?')
      .bind(await hashSecret(code))
      .first<Record<string, unknown>>()
    expect(row).toMatchObject({ used_by: jim.id, group_id: id })
    expect(row?.used_at).toEqual(expect.any(String))
  })

  it('refuses a creation code that has been used, by anyone', async () => {
    const code = await issueCreationCode(worker.harness)
    const first = await register(worker.fetch)
    expect((await create(first, { id: crypto.randomUUID(), name: 'First', creationCode: code })).status).toBe(201)

    const second = await register(worker.fetch)
    const reused = await create(second, { id: crypto.randomUUID(), name: 'Second', creationCode: code })
    expect(reused.status).toBe(403)
    expect(await reused.json()).toEqual({ error: 'creation-code' })
    const again = await create(first, { id: crypto.randomUUID(), name: 'Third', creationCode: code })
    expect(again.status).toBe(403)
  })

  it('refuses a code that was never issued, and creates nothing', async () => {
    const jim = await register(worker.fetch)
    const id = crypto.randomUUID()
    const response = await create(jim, { id, name: 'Nope', creationCode: randomCode() })
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'creation-code' })
    expect(await (await db()).prepare('SELECT id FROM groups WHERE id = ?').bind(id).first()).toBeNull()
  })

  it('answers a retry of the same creation with the group and a fresh join code', async () => {
    const code = await issueCreationCode(worker.harness)
    const jim = await register(worker.fetch)
    const body = { id: crypto.randomUUID(), name: 'Retry Games', creationCode: code }
    const first = (await (await create(jim, body)).json()) as { joinCode: string }
    const retry = await create(jim, body)
    expect(retry.status).toBe(200)
    const second = (await retry.json()) as { joinCode: string }
    expect(second.joinCode).not.toBe(first.joinCode)
    const stranger = await register(worker.fetch)
    expect((await joinWith(stranger, body.id, first.joinCode)).status).toBe(404)
    expect((await joinWith(stranger, body.id, second.joinCode)).status).toBe(200)
  })

  it('needs a Turnstile token that passes, and spends no code without one', async () => {
    const code = await issueCreationCode(worker.harness)
    const jim = await register(worker.fetch)
    const body = { id: crypto.randomUUID(), name: 'Bot Games', creationCode: code }
    expect((await create(jim, body, {})).status).toBe(403)
    expect((await create(jim, body, { 'X-Turnstile-Token': 'wrong' })).status).toBe(403)
    expect((await create(jim, body)).status).toBe(201)
  })

  it('refuses a malformed body with 400', async () => {
    const jim = await register(worker.fetch)
    const response = await create(jim, { id: 'not-a-uuid', name: '<b>', creationCode: 'x' })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'invalid-body', fields: ['id', 'name', 'creationCode'] })
  })
})

describe('invite links', () => {
  it('show the group name and members to anyone holding a valid code, and nothing otherwise', async () => {
    const { groupId, joinCode } = await createGroup(worker, 'Thursday Games')
    const preview = await send(worker.fetch, 'POST', '/groups/invite', undefined, { groupId, code: joinCode })
    expect(preview.status).toBe(200)
    expect(await preview.json()).toEqual({ id: groupId, name: 'Thursday Games', memberNames: ['Group Admin'] })

    const wrong = await send(worker.fetch, 'POST', '/groups/invite', undefined, { groupId, code: randomCode() })
    expect(wrong.status).toBe(404)
    expect(await wrong.json()).toEqual({ error: 'not-found' })
    const elsewhere = await createGroup(worker)
    const crossed = await send(worker.fetch, 'POST', '/groups/invite', undefined, { groupId, code: elsewhere.joinCode })
    expect(crossed.status).toBe(404)
  })

  it('join the caller as a member; joining again changes nothing', async () => {
    const { groupId, joinCode, admin } = await createGroup(worker)
    const sam = await register(worker.fetch, 'Sam K')
    const joined = await joinWith(sam, groupId, joinCode)
    expect(joined.status).toBe(200)
    expect(await joined.json()).toMatchObject({ id: groupId, role: 'member' })
    expect((await joinWith(sam, groupId, joinCode)).status).toBe(200)
    expect((await joinWith(admin, groupId, joinCode)).status).toBe(200)

    const members = ((await (await detail(admin, groupId)).json()) as { members: { displayName: string; role: string }[] })
      .members
    expect(members).toEqual([
      expect.objectContaining({ displayName: 'Group Admin', role: 'admin' }),
      expect.objectContaining({ displayName: 'Sam K', role: 'member' }),
    ])
  })

  it('refuse a wrong code with 404, as if the group did not exist', async () => {
    const { groupId } = await createGroup(worker)
    const sam = await register(worker.fetch)
    const response = await joinWith(sam, groupId, randomCode())
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not-found' })
    expect((await joinWith(sam, crypto.randomUUID(), randomCode())).status).toBe(404)
  })

  it('stop working once the admin rotates the code, and the new one works', async () => {
    const { groupId, joinCode, admin } = await createGroup(worker)
    const rotated = await patch(admin, groupId, { rotateCode: true })
    expect(rotated.status).toBe(200)
    const { joinCode: newCode } = (await rotated.json()) as { joinCode: string }
    expect(newCode).not.toBe(joinCode)

    const sam = await register(worker.fetch)
    expect((await joinWith(sam, groupId, joinCode)).status).toBe(404)
    expect((await send(worker.fetch, 'POST', '/groups/invite', undefined, { groupId, code: joinCode })).status).toBe(404)
    expect((await joinWith(sam, groupId, newCode)).status).toBe(200)
  })

  it('refuse the 11th join attempt a minute from one IP with 429', { timeout: LIMIT_TEST_TIMEOUT_MS }, async () => {
    const { groupId } = await createGroup(worker)
    const sam = await register(worker.fetch)
    const ip = randomIp()
    const { statuses, preview } = await inOneLimitWindow(async () => {
      const statuses: number[] = []
      for (let attempt = 0; attempt < 11; attempt++) {
        const response = await send(worker.fetch, 'POST', '/groups/join', sam, { groupId, code: randomCode() }, {
          'CF-Connecting-IP': ip,
        })
        statuses.push(response.status)
      }
      const preview = await send(worker.fetch, 'POST', '/groups/invite', undefined, { groupId, code: randomCode() }, {
        'CF-Connecting-IP': ip,
      })
      return { statuses, preview }
    })
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(404))
    expect(statuses[10]).toBe(429)
    expect(preview.status).toBe(429)
  })
})

describe('admin actions', () => {
  async function groupWithMember() {
    const fixture = await createGroup(worker)
    const sam = await register(worker.fetch, 'Sam K')
    await join(worker.fetch, sam, fixture.groupId, fixture.joinCode)
    return { ...fixture, sam }
  }

  it('remove a member, who then gets 404 for the group; removal is not a ban', async () => {
    const { groupId, joinCode, admin, sam } = await groupWithMember()
    expect((await patch(admin, groupId, { removeMember: sam.id })).status).toBe(200)
    expect((await detail(sam, groupId)).status).toBe(404)
    expect((await joinWith(sam, groupId, joinCode)).status).toBe(200)
    expect((await detail(sam, groupId)).status).toBe(200)
  })

  it("refuse a removed member's old code once the admin has rotated", async () => {
    const { groupId, joinCode, admin, sam } = await groupWithMember()
    await patch(admin, groupId, { removeMember: sam.id })
    await patch(admin, groupId, { rotateCode: true })
    expect((await joinWith(sam, groupId, joinCode)).status).toBe(404)
    expect((await detail(sam, groupId)).status).toBe(404)
  })

  it('make another member admin, who can then act as one', async () => {
    const { groupId, admin, sam } = await groupWithMember()
    expect((await patch(sam, groupId, { rotateCode: true })).status).toBe(403)
    expect((await patch(admin, groupId, { makeAdmin: sam.id })).status).toBe(200)
    expect((await patch(sam, groupId, { rotateCode: true })).status).toBe(200)
  })

  it('rename the group', async () => {
    const { groupId, admin } = await createGroup(worker)
    const renamed = await patch(admin, groupId, { name: 'Friday Games' })
    expect(renamed.status).toBe(200)
    expect(await renamed.json()).toMatchObject({ name: 'Friday Games' })
  })

  it('refuse to act on someone who is not a member, with 404', async () => {
    const { groupId, admin } = await createGroup(worker)
    const stranger = await register(worker.fetch)
    expect((await patch(admin, groupId, { removeMember: stranger.id })).status).toBe(404)
    expect((await patch(admin, groupId, { makeAdmin: stranger.id })).status).toBe(404)
  })

  it('refuse all of it to a member who is not an admin, with 403', async () => {
    const { groupId, admin, sam } = await groupWithMember()
    expect((await patch(sam, groupId, { removeMember: admin.id })).status).toBe(403)
    expect((await patch(sam, groupId, { makeAdmin: sam.id })).status).toBe(403)
  })
})

describe('leaving', () => {
  it('takes the member out of the group and its list', async () => {
    const { groupId, joinCode, admin } = await createGroup(worker)
    const sam = await register(worker.fetch)
    await join(worker.fetch, sam, groupId, joinCode)
    expect((await send(worker.fetch, 'POST', `/groups/${groupId}/leave`, sam)).status).toBe(204)
    expect((await detail(sam, groupId)).status).toBe(404)
    const mine = (await (await send(worker.fetch, 'GET', '/groups', sam)).json()) as unknown[]
    expect(mine).toEqual([])
    const members = ((await (await detail(admin, groupId)).json()) as { members: unknown[] }).members
    expect(members).toHaveLength(1)
  })

  it('is refused to the last admin while others remain, so a group always has an admin', async () => {
    const { groupId, joinCode, admin } = await createGroup(worker)
    const sam = await register(worker.fetch)
    await join(worker.fetch, sam, groupId, joinCode)
    const refused = await send(worker.fetch, 'POST', `/groups/${groupId}/leave`, admin)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({ error: 'last-admin' })
    expect((await patch(admin, groupId, { removeMember: admin.id })).status).toBe(409)
  })

  it('is allowed to an admin who is the last member', async () => {
    const { groupId, admin } = await createGroup(worker)
    expect((await send(worker.fetch, 'POST', `/groups/${groupId}/leave`, admin)).status).toBe(204)
  })
})

describe('GET /groups', () => {
  it("lists the caller's groups with member counts and their role", async () => {
    const one = await createGroup(worker, 'Alpha Games')
    const two = await createGroup(worker, 'Beta Games')
    const sam = await register(worker.fetch)
    await join(worker.fetch, sam, one.groupId, one.joinCode)
    await join(worker.fetch, sam, two.groupId, two.joinCode)
    await send(worker.fetch, 'PATCH', `/groups/${two.groupId}`, two.admin, { makeAdmin: sam.id })

    const response = await send(worker.fetch, 'GET', '/groups', sam)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([
      { id: one.groupId, name: 'Alpha Games', memberCount: 2, role: 'member' },
      { id: two.groupId, name: 'Beta Games', memberCount: 2, role: 'admin' },
    ])
  })
})

describe('deleting a player', () => {
  it('takes them out of every group', async () => {
    const { groupId, joinCode, admin } = await createGroup(worker)
    const sam = await register(worker.fetch)
    await join(worker.fetch, sam, groupId, joinCode)
    expect((await send(worker.fetch, 'PATCH', `/players/${sam.id}`, sam, { delete: true })).status).toBe(204)
    const members = ((await (await detail(admin, groupId)).json()) as { members: unknown[] }).members
    expect(members).toHaveLength(1)
  })
})
