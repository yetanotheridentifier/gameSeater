import type { NightDetail, NightSummary } from '@gameseater/core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createGroup, createNight, join, register, send, type GroupFixture, type Player } from './groupFixtures.ts'
import { startWorker, type TestWorker } from './testWorker.ts'

/**
 * The night endpoints (FR-GN-1 to 6) and the scheduled purge, against the Worker in the local Workers
 * runtime with a local D1 database. Who may call each endpoint is in the authorisation matrix; these
 * tests pin what each one does.
 */
let worker: TestWorker
/** A group of its own for each test, with `sam` a plain member. */
let group: GroupFixture
let sam: Player

beforeAll(async () => {
  worker = await startWorker()
})

afterAll(async () => {
  await worker.close()
})

beforeEach(async () => {
  group = await createGroup(worker)
  sam = await memberOf(group, 'Sam K')
})

async function memberOf({ groupId, joinCode }: GroupFixture, name = 'Test Player') {
  const player = await register(worker.fetch, name)
  await join(worker.fetch, player, groupId, joinCode)
  return player
}

async function db() {
  return (await worker.harness.getWorker<Env>().getEnv()).DB
}

const HOUR = 3_600_000
const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString()

const get = (player: Player, path: string) => send(worker.fetch, 'GET', path, player)
const patch = (player: Player, nightId: string, body: unknown) =>
  send(worker.fetch, 'PATCH', `/nights/${nightId}`, player, body)
const remove = (player: Player, nightId: string) => send(worker.fetch, 'DELETE', `/nights/${nightId}`, player)
const night = (overrides: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  startsAt: fromNow(48),
  timeZone: 'Europe/London',
  location: 'The Dice Box',
  ...overrides,
})
const create = (player: Player, body: unknown, groupId = group.groupId) =>
  send(worker.fetch, 'POST', `/groups/${groupId}/nights`, player, body)
const list = async (player: Player, query = '') =>
  (await (await get(player, `/nights${query}`)).json()) as NightSummary[]

/** Writes a night straight into D1, for start times the API refuses. */
async function insertNight(
  startsAt: string,
  { location = 'The Dice Box', status = 'open', timeZone = 'Europe/London' } = {},
): Promise<string> {
  const id = crypto.randomUUID()
  await (await db())
    .prepare(
      `INSERT INTO nights (id, group_id, organiser_id, starts_at_utc, tz, location, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, group.groupId, sam.id, startsAt, timeZone, location, status, startsAt, startsAt)
    .run()
  return id
}

/** A zone where the clock now says `hour` and some minutes, so a test can choose which side of midnight it is on. */
function zoneAtHour(hour: number): string {
  let ahead = hour - new Date().getUTCHours()
  if (ahead < -11) ahead += 24
  if (ahead > 12) ahead -= 24
  // The sign in these names is the POSIX one: Etc/GMT-3 is 3 hours ahead of UTC.
  return ahead > 0 ? `Etc/GMT-${ahead}` : `Etc/GMT+${-ahead}`
}

describe('POST /groups/:groupId/nights', () => {
  it('lets any member create a night, with them as its organiser', async () => {
    const body = night({ location: '  The  Dice Box ' })
    const response = await create(sam, body)
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({
      id: body.id,
      groupId: group.groupId,
      groupName: 'Thursday Games',
      startsAt: body.startsAt,
      location: 'The Dice Box',
      status: 'open',
      dateOptionCount: 0,
      myAttendance: null,
      timeZone: 'Europe/London',
      attendees: [],
      declined: 0,
      suggestions: [],
      canRespond: true,
      canSuggest: false,
      dateOptions: [],
      hosting: false,
      canEdit: true,
      canDelete: false,
      canPlan: true,
      tablesPublished: false,
      yourTable: null,
    } satisfies NightDetail)
    const row = await (await db()).prepare('SELECT * FROM nights WHERE id = ?').bind(body.id).first()
    expect(row).toMatchObject({ organiser_id: sam.id, tz: 'Europe/London', group_id: group.groupId })
  })

  it('refuses a time zone that is not a known IANA zone, and stores one that is', async () => {
    for (const timeZone of ['Mars/Olympus_Mons', 'Europe London', '']) {
      const body = night({ timeZone })
      expect((await create(sam, body)).status).toBe(400)
      expect(await (await db()).prepare('SELECT 1 FROM nights WHERE id = ?').bind(body.id).first()).toBeNull()
    }
    const lisbon = night({ timeZone: 'Europe/Lisbon' })
    expect((await create(sam, lisbon)).status).toBe(201)
    const row = await (await db()).prepare('SELECT tz FROM nights WHERE id = ?').bind(lisbon.id).first()
    expect(row?.tz).toBe('Europe/Lisbon')
  })

  it('sends the night’s time zone in the list and on the night, for a night with a date', async () => {
    const body = night({ timeZone: 'Asia/Tokyo' })
    await create(sam, body)
    expect((await list(sam)).find(({ id }) => id === body.id)).toMatchObject({ timeZone: 'Asia/Tokyo' })
    expect(await (await get(sam, `/nights/${body.id}`)).json()).toMatchObject({ timeZone: 'Asia/Tokyo' })
  })

  it('answers a retry of the same night with 200 and makes no second one', async () => {
    const body = night()
    expect((await create(sam, body)).status).toBe(201)
    expect((await create(sam, body)).status).toBe(200)
    expect(await list(sam)).toHaveLength(1)
  })

  it("refuses an ID another player's night has, or the caller's night in another group", async () => {
    const body = night()
    expect((await create(sam, body)).status).toBe(201)
    const byAdmin = await create(group.admin, body)
    expect(byAdmin.status).toBe(409)
    expect(await byAdmin.json()).toEqual({ error: 'id-taken' })
    const other = await createGroup(worker, 'Sunday Boardgamers')
    await join(worker.fetch, sam, other.groupId, other.joinCode)
    expect((await create(sam, body, other.groupId)).status).toBe(409)
  })

  it('refuses a start that has passed', async () => {
    const response = await create(sam, night({ startsAt: fromNow(-0.01) }))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'starts-in-past' })
  })

  it.each([
    [{ location: '' }, 'location'],
    [{ location: 'x'.repeat(201) }, 'location'],
    [{ location: '<b>Here</b>' }, 'location'],
    [{ startsAt: '2030-01-01' }, 'startsAt'],
    [{ timeZone: 'not a zone' }, 'timeZone'],
    [{ id: 'one' }, 'id'],
  ])('refuses %j, naming the field', async (overrides, field) => {
    const response = await create(sam, night(overrides))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'invalid-body', fields: [field] })
  })
})

describe('GET /nights', () => {
  it("lists the caller's groups' upcoming nights, soonest first, cancelled ones included", async () => {
    const other = await createGroup(worker, 'Sunday Boardgamers')
    await join(worker.fetch, sam, other.groupId, other.joinCode)
    const strangers = await createGroup(worker, 'Strangers')
    const later = await createNight(worker.fetch, sam, group.groupId, { startsAt: fromNow(72) })
    const sooner = await createNight(worker.fetch, other.admin, other.groupId, { startsAt: fromNow(24) })
    await createNight(worker.fetch, strangers.admin, strangers.groupId)
    await insertNight(fromNow(-72))
    await patch(sam, later, { cancel: true })

    const nights = await list(sam)
    expect(nights.map(({ id, groupName, status }) => [id, groupName, status])).toEqual([
      [sooner, 'Sunday Boardgamers', 'open'],
      [later, 'Thursday Games', 'cancelled'],
    ])
    expect(await list(sam, '?from=now')).toEqual(nights)
  })

  it('lists past nights with to=now, latest first', async () => {
    const older = await insertNight(fromNow(-96))
    const newer = await insertNight(fromNow(-72))
    await createNight(worker.fetch, sam, group.groupId)
    expect((await list(sam, '?to=now')).map(({ id }) => id)).toEqual([newer, older])
  })

  it('keeps a night that has started in upcoming until midnight in its own zone, then lists it as past', async () => {
    const startsAt = fromNow(-1)
    // An hour ago is earlier today where it is now noon, and yesterday where it is now just past midnight.
    const today = await insertNight(startsAt, { timeZone: zoneAtHour(12) })
    const yesterday = await insertNight(startsAt, { timeZone: zoneAtHour(0) })
    const tomorrow = await createNight(worker.fetch, sam, group.groupId, { startsAt: fromNow(24) })
    const lastWeek = await insertNight(fromNow(-168))
    expect((await list(sam)).map(({ id }) => id)).toEqual([today, tomorrow])
    expect((await list(sam, '?to=now')).map(({ id }) => id)).toEqual([yesterday, lastWeek])
  })

  it('still lists every night when one was made in a zone the server does not know', async () => {
    // A zone this server does not know cannot be made any more, but one saved earlier may be there.
    const id = await insertNight(fromNow(48), { timeZone: 'Mars/Olympus_Mons' })
    // Started just now, so only its zone can say which list it is in.
    const started = await insertNight(fromNow(-0.001), { timeZone: 'Mars/Olympus_Mons' })
    const both = [...(await list(sam)), ...(await list(sam, '?to=now'))].map(night => night.id)
    expect(both.sort()).toEqual([id, started].sort())
  })

  it('refuses any other query', async () => {
    expect((await get(sam, '/nights?from=2020-01-01')).status).toBe(400)
    expect((await get(sam, '/nights?from=now&to=now')).status).toBe(400)
  })

  it('stops listing a group once the player has left it', async () => {
    await createNight(worker.fetch, sam, group.groupId)
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/leave`, sam)
    expect(await list(sam)).toEqual([])
  })
})

describe('GET /nights/:nightId', () => {
  it('says what each member may do', async () => {
    const id = await createNight(worker.fetch, sam, group.groupId)
    const dan = await memberOf(group, 'Dan W')
    const may = async (player: Player) => {
      const { canEdit, canDelete } = (await (await get(player, `/nights/${id}`)).json()) as NightDetail
      return { canEdit, canDelete }
    }
    expect(await may(sam)).toEqual({ canEdit: true, canDelete: false })
    expect(await may(dan)).toEqual({ canEdit: false, canDelete: false })
    expect(await may(group.admin)).toEqual({ canEdit: true, canDelete: true })
  })

  it('answers the same 404 for an unknown night, a malformed ID and a night of another group', async () => {
    const other = await createGroup(worker, 'Strangers')
    const theirs = await createNight(worker.fetch, other.admin, other.groupId)
    for (const id of [crypto.randomUUID(), 'nonsense', theirs]) {
      const response = await get(sam, `/nights/${id}`)
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'not-found' })
    }
  })

  it('refuses an organiser who has left the group', async () => {
    const id = await createNight(worker.fetch, sam, group.groupId)
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/leave`, sam)
    expect((await get(sam, `/nights/${id}`)).status).toBe(404)
    expect((await patch(sam, id, { cancel: true })).status).toBe(404)
  })
})

describe('PATCH /nights/:nightId', () => {
  it('lets the organiser or an admin move the night, keeping the creator’s time zone', async () => {
    const id = await createNight(worker.fetch, sam, group.groupId)
    for (const player of [sam, group.admin]) {
      const startsAt = fromNow(player === sam ? 100 : 200)
      const response = await patch(player, id, { startsAt, location: "Jim's" })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ id, startsAt, location: "Jim's", status: 'open' })
    }
    const row = await (await db()).prepare('SELECT tz, created_at, updated_at FROM nights WHERE id = ?').bind(id).first()
    expect(row?.tz).toBe('Europe/London')
    expect(String(row?.updated_at) > String(row?.created_at)).toBe(true)
  })

  it('moves the night to another time zone with the start it means there, and refuses an unknown zone', async () => {
    const id = await createNight(worker.fetch, sam, group.groupId)
    const startsAt = fromNow(100)
    const bad = await patch(sam, id, { startsAt, timeZone: 'Mars/Olympus_Mons', location: 'Home' })
    expect(bad.status).toBe(400)
    const response = await patch(sam, id, { startsAt, timeZone: 'Pacific/Auckland', location: 'Home' })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ id, startsAt, timeZone: 'Pacific/Auckland' })
    const row = await (await db()).prepare('SELECT tz FROM nights WHERE id = ?').bind(id).first()
    expect(row?.tz).toBe('Pacific/Auckland')
  })

  it('cancels the night for everyone without deleting it, and cancelling again changes nothing', async () => {
    const id = await createNight(worker.fetch, sam, group.groupId)
    for (let i = 0; i < 2; i++) {
      const response = await patch(sam, id, { cancel: true })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ status: 'cancelled', canEdit: false })
    }
    const dan = await memberOf(group, 'Dan W')
    expect(await (await get(dan, `/nights/${id}`)).json()).toMatchObject({ status: 'cancelled' })
  })

  it('refuses to edit a cancelled night', async () => {
    const id = await createNight(worker.fetch, sam, group.groupId)
    await patch(sam, id, { cancel: true })
    const response = await patch(sam, id, { startsAt: fromNow(24), location: 'Elsewhere' })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'cancelled' })
  })

  it('refuses to move a night into the past, but lets the place be corrected once it has started', async () => {
    const startsAt = fromNow(-1)
    const id = await insertNight(startsAt, { timeZone: zoneAtHour(12) })
    expect((await patch(sam, id, { startsAt: fromNow(-2), location: 'The Dice Box' })).status).toBe(400)
    const corrected = await patch(sam, id, { startsAt, location: 'The Cardboard Café' })
    expect(corrected.status).toBe(200)
    expect(await corrected.json()).toMatchObject({ startsAt, location: 'The Cardboard Café' })
    expect(await list(sam)).toMatchObject([{ id, startsAt, location: 'The Cardboard Café' }])
  })

  it('gives another member 403 for cancelling as well as editing, and changes nothing', async () => {
    const id = await createNight(worker.fetch, group.admin, group.groupId)
    expect((await patch(sam, id, { cancel: true })).status).toBe(403)
    expect((await patch(sam, id, { startsAt: fromNow(24), location: 'Mine' })).status).toBe(403)
    expect(await (await get(sam, `/nights/${id}`)).json()).toMatchObject({ status: 'open', location: 'The Dice Box' })
  })
})

describe('DELETE /nights/:nightId', () => {
  it('lets a group admin delete a night, cancelled or not, and leaves the others', async () => {
    const kept = await createNight(worker.fetch, sam, group.groupId)
    const cancelled = await createNight(worker.fetch, sam, group.groupId)
    await patch(sam, cancelled, { cancel: true })
    expect((await remove(group.admin, cancelled)).status).toBe(204)
    expect((await get(sam, `/nights/${cancelled}`)).status).toBe(404)
    expect((await list(sam)).map(({ id }) => id)).toEqual([kept])
  })
})

describe('GET /groups/:groupId/locations', () => {
  const locations = async (query = '', player = sam) =>
    (await (await get(player, `/groups/${group.groupId}/locations${query}`)).json()) as string[]

  it("offers the group's own locations that start with what is typed, most recently used first", async () => {
    await insertNight('2026-10-01T19:00:00.000Z', { location: 'The Dice Box' })
    await insertNight('2026-11-01T19:00:00.000Z', { location: 'The Cardboard Café' })
    await insertNight('2026-12-01T19:00:00.000Z', { location: "Jim's" })
    await insertNight('2026-12-02T19:00:00.000Z', { location: 'the dice box' })
    const other = await createGroup(worker, 'Strangers')
    await createNight(worker.fetch, other.admin, other.groupId, { location: 'The Secret Cellar' })

    expect(await locations('?q=The')).toEqual(['the dice box', 'The Cardboard Café'])
    expect(await locations('?q=the%20c')).toEqual(['The Cardboard Café'])
    expect(await locations('?q=Box')).toEqual([])
    expect(await locations()).toEqual(['the dice box', "Jim's", 'The Cardboard Café'])
  })

  it('reads wildcards as themselves and offers at most 10', async () => {
    for (let i = 0; i < 11; i++) await insertNight('2026-10-01T19:00:00.000Z', { location: `Venue ${i}` })
    expect(await locations('?q=%25')).toEqual([])
    expect(await locations('?q=V____')).toEqual([])
    expect(await locations('?q=v')).toHaveLength(10)
  })

  it('refuses a query over 200 characters, or any other parameter', async () => {
    expect((await get(sam, `/groups/${group.groupId}/locations?q=${'x'.repeat(201)}`)).status).toBe(400)
    expect((await get(sam, `/groups/${group.groupId}/locations?limit=500`)).status).toBe(400)
  })
})

describe('the scheduled purge', () => {
  /** Runs the Worker's own scheduled handler as Cloudflare's Cron Trigger does, at a fixed time. */
  async function runCronAt(scheduledTime: string) {
    const result = await worker.harness
      .getWorker<Env>()
      .scheduled({ cron: '17 3 * * *', scheduledTime: new Date(scheduledTime) })
    expect(result.outcome).toBe('ok')
  }

  /** Which of `ids` still exist, in the order given. */
  async function surviving(ids: string[]) {
    const { results } = await (await db())
      .prepare('SELECT id FROM nights WHERE id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(ids))
      .all<{ id: string }>()
    return ids.filter(id => results.some(row => row.id === id))
  }

  it('deletes a night exactly 3 months after it started, and keeps one a millisecond younger', async () => {
    const past = await insertNight('2026-01-15T03:17:00.000Z')
    const inside = await insertNight('2026-01-15T03:17:00.001Z')
    await runCronAt('2026-04-15T03:16:59.999Z')
    expect(await surviving([past, inside])).toEqual([past, inside])
    await runCronAt('2026-04-15T03:17:00.000Z')
    expect(await surviving([past, inside])).toEqual([inside])
  })

  it('keeps a 30 November night through a short February, and deletes it on 1 March', async () => {
    const id = await insertNight('2025-11-30T19:00:00.000Z')
    await runCronAt('2026-02-28T23:59:59.999Z')
    expect(await surviving([id])).toEqual([id])
    await runCronAt('2026-03-01T03:17:00.000Z')
    expect(await surviving([id])).toEqual([])
  })

  it('deletes due nights whatever their status, and no upcoming or recent one', async () => {
    const ids = [
      await insertNight('2025-01-01T19:00:00.000Z'),
      await insertNight('2025-01-02T19:00:00.000Z', { status: 'locked' }),
      await insertNight('2025-01-03T19:00:00.000Z', { status: 'cancelled' }),
      await insertNight('2026-02-01T19:00:00.000Z'),
      await insertNight('2026-02-01T19:00:00.000Z', { status: 'cancelled' }),
      await insertNight('2026-09-01T19:00:00.000Z'),
    ]
    await runCronAt('2026-04-15T03:17:00.000Z')
    expect(await surviving(ids)).toEqual(ids.slice(3))
  })

  it('takes the rows that hang off a due night with it, and leaves groups, members and other rows', async () => {
    const database = await db()
    await database
      .prepare('CREATE TABLE test_night_rows (night_id TEXT NOT NULL REFERENCES nights (id) ON DELETE CASCADE)')
      .run()
    const count = async (table: 'groups' | 'memberships' | 'players') =>
      (await database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n
    try {
      const due = await insertNight('2026-01-01T19:00:00.000Z')
      const kept = await insertNight('2026-03-01T19:00:00.000Z')
      for (const id of [due, due, kept]) {
        await database.prepare('INSERT INTO test_night_rows (night_id) VALUES (?)').bind(id).run()
      }
      const before = [await count('groups'), await count('memberships'), await count('players')]
      await runCronAt('2026-04-15T03:17:00.000Z')
      const { results } = await database.prepare('SELECT night_id FROM test_night_rows').all()
      expect(results).toEqual([{ night_id: kept }])
      expect([await count('groups'), await count('memberships'), await count('players')]).toEqual(before)
    } finally {
      await database.prepare('DROP TABLE test_night_rows').run()
    }
  })

  it('finds every table that refers to nights set to cascade, so a purge can never leave or trip on rows', async () => {
    const database = await db()
    const { results: tables } = await database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'")
      .all<{ name: string }>()
    expect(tables.map(({ name }) => name)).toContain('nights')
    for (const { name } of tables) {
      const { results: keys } = await database
        .prepare('SELECT "table" AS target, on_delete FROM pragma_foreign_key_list(?)')
        .bind(name)
        .all<{ target: string; on_delete: string }>()
      for (const key of keys) if (key.target === 'nights') expect([name, key.on_delete]).toEqual([name, 'CASCADE'])
    }
  })
})
