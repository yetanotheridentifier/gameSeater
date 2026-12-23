import { API_LIMITS, nameKey, type NightDetail, type Suggestion } from '@gameseater/core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createGroup,
  createNight,
  createSuggestion,
  join,
  register,
  send,
  type GroupFixture,
  type Player,
} from './groupFixtures.ts'
import { startWorker, type TestWorker } from './testWorker.ts'

/**
 * The suggestion endpoints (FR-GS-1 to 4) against the Worker in the local Workers runtime with a local
 * D1 database. Who may call each endpoint is in the authorisation matrix; these tests pin what each
 * one does, and who the suggester is.
 */
let worker: TestWorker
/** A group of its own for each test, with `sam` and `dan` plain members, and a night the admin made. */
let group: GroupFixture
let sam: Player
let dan: Player
let nightId: string

beforeAll(async () => {
  worker = await startWorker()
})

afterAll(async () => {
  await worker.close()
})

beforeEach(async () => {
  group = await createGroup(worker)
  sam = await memberOf(group)
  dan = await memberOf(group)
  nightId = await createNight(worker.fetch, group.admin, group.groupId)
  // Only a Yes suggests (FR-GS-1), so these two have said so; a test changes that where it needs to.
  for (const player of [sam, dan]) await say(player, 'yes')
})

const say = (player: Player, attendance: string, night = nightId) =>
  send(worker.fetch, 'PUT', `/nights/${night}/my-response`, player, { attendance, ranking: [] })

async function memberOf({ groupId, joinCode }: GroupFixture) {
  const player = await register(worker.fetch)
  await join(worker.fetch, player, groupId, joinCode)
  return player
}

async function db() {
  return (await worker.harness.getWorker<Env>().getEnv()).DB
}

const game = (name: string, overrides: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  name,
  preferredPlayers: 4,
  ...overrides,
})
const suggest = (player: Player, body: unknown, night = nightId) =>
  send(worker.fetch, 'POST', `/nights/${night}/suggestions`, player, body)
const change = (player: Player, id: string, body: unknown) =>
  send(worker.fetch, 'PATCH', `/suggestions/${id}`, player, body)
const edited = (name: string, overrides: Record<string, unknown> = {}) => ({ name, preferredPlayers: 4, ...overrides })
const see = async (player: Player, night = nightId) =>
  (await (await send(worker.fetch, 'GET', `/nights/${night}`, player)).json()) as NightDetail
const names = async () => (await see(sam)).suggestions.map(({ name }) => name)
const errorOf = async (response: { json: () => Promise<unknown> }) => ((await response.json()) as { error: string }).error
const setNight = async (changes: string, ...values: string[]) =>
  (await db()).prepare(`UPDATE nights SET ${changes} WHERE id = ?`).bind(...values, nightId).run()

/** Puts `count` games on the night straight into D1, past the per-player write limit. */
async function fill(count: number) {
  const database = await db()
  const insert = database.prepare(
    `INSERT INTO suggestions (id, night_id, name, name_key, preferred_players, suggested_by, created_at)
     VALUES (?, ?, ?, ?, 4, ?, '2026-12-01T00:00:00.000Z')`,
  )
  await database.batch(
    Array.from({ length: count }, (_, i) =>
      insert.bind(crypto.randomUUID(), nightId, `Game ${i}`, `game${i}`, group.admin.id),
    ),
  )
}

/** Each way a night stops taking games. */
const closings: [string, () => Promise<unknown>][] = [
  ['cancelled', () => send(worker.fetch, 'PATCH', `/nights/${nightId}`, group.admin, { cancel: true })],
  ['locked', () => setNight("status = 'locked'")],
  ['past', () => setNight('starts_at_utc = ?', new Date(Date.now() - 72 * 3_600_000).toISOString())],
]

describe('POST /nights/:nightId/suggestions', () => {
  it('lets any member suggest a game, and answers with the night and its games, oldest first', async () => {
    const first = game('  Brass:  Birmingham ', { minPlayers: 3, maxPlayers: 4 })
    const response = await suggest(sam, first)
    expect(response.status).toBe(201)
    expect(((await response.json()) as NightDetail).suggestions).toEqual([
      {
        id: first.id,
        name: 'Brass: Birmingham',
        preferredPlayers: 4,
        minPlayers: 3,
        maxPlayers: 4,
        canEdit: true,
        rankedBy: 0,
        teachers: 0,
      },
    ] satisfies Suggestion[])

    const second = game('Cascadia', { preferredPlayers: 3 })
    expect((await suggest(dan, second)).status).toBe(201)
    const seen = await see(sam)
    expect(seen.canSuggest).toBe(true)
    expect(seen.suggestions.map(({ name, minPlayers, canEdit }) => [name, minPlayers, canEdit])).toEqual([
      ['Brass: Birmingham', 3, true],
      ['Cascadia', null, false],
    ])
  })

  it.each(['maybe', 'no', null])('refuses a player whose attendance is %s, with needs-yes, and adds nothing', async attendance => {
    const player = await memberOf(group)
    if (attendance) expect((await say(player, attendance)).status).toBe(200)
    expect((await see(player)).canSuggest).toBe(false)
    const response = await suggest(player, game('Heat'))
    expect([response.status, await errorOf(response)]).toEqual([409, 'needs-yes'])
    expect(await names()).toEqual([])
  })

  it('lets a Yes suggest, and keeps the game, editable and withdrawable, when they change to Maybe or No', async () => {
    const heat = game('Heat')
    expect((await suggest(sam, heat)).status).toBe(201)
    for (const attendance of ['maybe', 'no']) {
      await say(sam, attendance)
      const seen = await see(sam)
      expect(seen.suggestions.map(({ name, canEdit }) => [name, canEdit])).toEqual([['Heat', true]])
      expect(seen.canSuggest).toBe(false)
      expect((await suggest(sam, game('Azul'))).status).toBe(409)
      expect((await change(sam, heat.id, edited('Heat 2'))).status).toBe(200)
      await change(sam, heat.id, edited('Heat'))
    }
    expect((await change(sam, heat.id, { withdraw: true })).status).toBe(200)
    expect(await names()).toEqual([])
  })

  it('answers a retry of the same suggestion with 200 and adds nothing, even when the night is full', async () => {
    await fill(API_LIMITS.suggestionsPerNight - 1)
    const body = game('Heat')
    expect((await suggest(sam, body)).status).toBe(201)
    expect((await suggest(sam, body)).status).toBe(200)
    expect(await names()).toHaveLength(API_LIMITS.suggestionsPerNight)
  })

  it("refuses an ID another player's game has, or the caller's game on another night", async () => {
    const body = game('Heat')
    await suggest(sam, body)
    const byDan = await suggest(dan, { ...body, name: 'Wingspan' })
    expect([byDan.status, await errorOf(byDan)]).toEqual([409, 'id-taken'])
    const other = await createNight(worker.fetch, group.admin, group.groupId)
    expect((await suggest(sam, body, other)).status).toBe(409)
  })

  it.each([
    ['case and punctuation', 'Brass: Birmingham', 'BRASS birmingham!'],
    ['spacing', '7 Wonders', '7Wonders'],
    ['how an accent is typed', 'Caf\u00e9', 'cafe\u0301'],
    ['case in another alphabet', 'Катан', 'КАТАН'],
  ])('refuses a name already on the night, ignoring %s (FR-GS-3)', async (_label, first, again) => {
    expect((await suggest(sam, game(first))).status).toBe(201)
    const response = await suggest(dan, game(again))
    expect([response.status, await errorOf(response)]).toEqual([409, 'duplicate'])
    expect(await names()).toEqual([first])
  })

  it('takes names that differ in accents, script or punctuation alone as different games', async () => {
    const different = ['Cafe', 'Café', 'カタン', '卡坦岛', '???', '!!!']
    for (const name of different) expect((await suggest(sam, game(name))).status).toBe(201)
    expect(await names()).toEqual(different)
  })

  it('allows the same name on another night', async () => {
    await suggest(sam, game('Heat'))
    const other = await createNight(worker.fetch, group.admin, group.groupId)
    await say(sam, 'yes', other)
    expect((await suggest(sam, game('Heat'), other)).status).toBe(201)
  })

  it('adds one game when the same name is suggested several times at once', async () => {
    const responses = await Promise.all([sam, dan, group.admin, sam, dan].map(player => suggest(player, game('Heat'))))
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409, 409])
    expect(await names()).toEqual(['Heat'])
  })

  it('refuses the 31st suggestion on one night, and takes one again after a withdrawal', async () => {
    await fill(API_LIMITS.suggestionsPerNight - 1)
    const last = game('The 30th')
    expect((await suggest(sam, last)).status).toBe(201)
    const over = await suggest(dan, game('The 31st'))
    expect([over.status, await errorOf(over)]).toEqual([409, 'cap-reached'])
    expect(await names()).toHaveLength(30)

    await change(sam, last.id, { withdraw: true })
    expect((await suggest(dan, game('The 31st'))).status).toBe(201)
  })

  it('never passes the cap, however many suggestions race for the last place', async () => {
    await fill(API_LIMITS.suggestionsPerNight - 1)
    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, i) => suggest(i % 2 ? sam : dan, game(`Racer ${i}`))),
    )
    expect(responses.filter(({ status }) => status === 201)).toHaveLength(1)
    expect(await names()).toHaveLength(API_LIMITS.suggestionsPerNight)
  })

  it.each(closings)('refuses a suggestion for a %s night', async (_label, close) => {
    await close()
    const response = await suggest(sam, game('Heat'))
    expect([response.status, await errorOf(response)]).toEqual([409, 'night-closed'])
    expect(await see(sam)).toMatchObject({ canSuggest: false, suggestions: [] })
  })

  it.each([
    [{ name: '' }, 'name'],
    [{ name: 'x'.repeat(201) }, 'name'],
    [{ name: '<b>Heat</b>' }, 'name'],
    [{ preferredPlayers: 1 }, 'preferredPlayers'],
    [{ preferredPlayers: undefined }, 'preferredPlayers'],
    [{ minPlayers: 5 }, 'minPlayers'],
    [{ maxPlayers: 3 }, 'maxPlayers'],
    [{ id: 'one' }, 'id'],
  ])('refuses %j, naming the field', async (overrides, field) => {
    const response = await suggest(sam, game('Heat', overrides))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'invalid-body', fields: [field] })
  })
})

describe('PATCH /suggestions/:suggestionId', () => {
  let id: string
  beforeEach(async () => {
    id = await createSuggestion(worker.fetch, sam, nightId, 'Heat')
  })

  it('lets the suggester edit the name and counts, keeping its place in the list', async () => {
    await createSuggestion(worker.fetch, dan, nightId, 'Wingspan')
    const response = await change(sam, id, edited('HEAT', { preferredPlayers: 6, minPlayers: 4 }))
    expect(response.status).toBe(200)
    expect(((await response.json()) as NightDetail).suggestions).toMatchObject([
      { id, name: 'HEAT', preferredPlayers: 6, minPlayers: 4, maxPlayers: null, canEdit: true },
      { name: 'Wingspan', canEdit: false },
    ])
  })

  it("refuses another game's name, and leaves the suggestion as it was", async () => {
    await createSuggestion(worker.fetch, dan, nightId, 'Wingspan')
    const response = await change(sam, id, edited('wing-span'))
    expect([response.status, await errorOf(response)]).toEqual([409, 'duplicate'])
    expect(await names()).toEqual(['Heat', 'Wingspan'])
  })

  it('withdraws the game, freeing its name, and withdrawing again changes nothing', async () => {
    for (let i = 0; i < 2; i++) {
      const response = await change(sam, id, { withdraw: true })
      expect(response.status).toBe(200)
      expect(((await response.json()) as NightDetail).suggestions).toEqual([])
    }
    expect((await suggest(dan, game('Heat'))).status).toBe(201)
    // The withdrawn row stays, so a plan that seated the game can still name it.
    const { results } = await (await db())
      .prepare('SELECT name, withdrawn_at IS NULL AS live FROM suggestions WHERE night_id = ? ORDER BY live')
      .bind(nightId)
      .all()
    expect(results).toEqual([
      { name: 'Heat', live: 0 },
      { name: 'Heat', live: 1 },
    ])
  })

  it('cannot edit a withdrawn game or suggest it again under its old ID, and hides it from others', async () => {
    await change(sam, id, { withdraw: true })
    expect((await change(sam, id, edited('Heat'))).status).toBe(404)
    expect((await change(dan, id, { withdraw: true })).status).toBe(404)
    expect((await suggest(sam, { ...game('Heat'), id })).status).toBe(409)
  })

  it('refuses to let anyone else edit, or the organiser withdraw, and changes nothing (FR-GS-4)', async () => {
    const organised = await createNight(worker.fetch, dan, group.groupId)
    const theirs = await createSuggestion(worker.fetch, sam, organised, 'Cascadia')
    // `dan` organises the night; `group.admin` is an admin; neither suggested the game.
    expect((await change(dan, theirs, edited('Mine now'))).status).toBe(403)
    expect((await change(dan, theirs, { withdraw: true })).status).toBe(403)
    expect((await change(group.admin, theirs, edited('Mine now'))).status).toBe(403)
    expect((await see(sam, organised)).suggestions).toMatchObject([{ name: 'Cascadia', preferredPlayers: 4 }])
  })

  it("lets a group admin withdraw anyone's game, again without effect, but still not edit it", async () => {
    for (let i = 0; i < 2; i++) {
      const response = await change(group.admin, id, { withdraw: true })
      expect(response.status).toBe(200)
      expect(((await response.json()) as NightDetail).suggestions).toEqual([])
    }
    expect((await change(group.admin, id, edited('Heat'))).status).toBe(404)
    // The same soft delete: the row stays and its name is free.
    const row = await (await db()).prepare('SELECT withdrawn_at FROM suggestions WHERE id = ?').bind(id).first()
    expect(row?.withdrawn_at).toEqual(expect.any(String))
    expect((await suggest(sam, game('Heat'))).status).toBe(201)
  })

  it('lets a group admin withdraw the game of a suggester who has left', async () => {
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/leave`, sam)
    expect((await change(group.admin, id, { withdraw: true })).status).toBe(200)
    expect((await see(dan)).suggestions).toEqual([])
  })

  it('gives nothing to an admin of another group, or to someone who is no longer an admin', async () => {
    const other = await createGroup(worker, 'Strangers')
    expect((await change(other.admin, id, { withdraw: true })).status).toBe(404)
    await join(worker.fetch, other.admin, group.groupId, group.joinCode)
    expect((await change(other.admin, id, { withdraw: true })).status).toBe(403)

    // Made admin, `dan` leaves and comes back as a member: the role is read afresh for every request.
    await send(worker.fetch, 'PATCH', `/groups/${group.groupId}`, group.admin, { makeAdmin: dan.id })
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/leave`, dan)
    await join(worker.fetch, dan, group.groupId, group.joinCode)
    expect((await change(dan, id, { withdraw: true })).status).toBe(403)
    expect(await names()).toEqual(['Heat'])
  })

  it('answers the same 404 for an unknown suggestion, a malformed ID, another group’s and a suggester who left', async () => {
    const other = await createGroup(worker, 'Strangers')
    const theirNight = await createNight(worker.fetch, other.admin, other.groupId)
    const theirs = await createSuggestion(worker.fetch, other.admin, theirNight, 'Secret Hitler')
    for (const unknown of [crypto.randomUUID(), 'nonsense', theirs]) {
      const response = await change(sam, unknown, { withdraw: true })
      expect([response.status, await errorOf(response)]).toEqual([404, 'not-found'])
    }
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/leave`, sam)
    expect((await change(sam, id, { withdraw: true })).status).toBe(404)
  })

  it.each(closings)('refuses to edit or withdraw on a %s night', async (_label, close) => {
    await close()
    for (const body of [edited('Heat 2'), { withdraw: true }]) {
      const response = await change(sam, id, body)
      expect([response.status, await errorOf(response)]).toEqual([409, 'night-closed'])
    }
    expect((await change(group.admin, id, { withdraw: true })).status).toBe(409)
    expect((await change(group.admin, id, edited('Heat 2'))).status).toBe(403)
    expect((await see(sam)).suggestions).toMatchObject([{ name: 'Heat', canEdit: false }])
  })

  it('refuses a body that is neither an edit nor a withdrawal', async () => {
    for (const body of [{}, { withdraw: false }, { ...edited('Heat'), withdraw: true }]) {
      expect((await change(sam, id, body)).status).toBe(400)
    }
  })
})

describe('GET /groups/:groupId/games', () => {
  const ask = (query: string, player = sam) =>
    send(worker.fetch, 'GET', `/groups/${group.groupId}/games${query}`, player)
  const offered = async (query = '') => (await (await ask(query)).json()) as string[]

  /** A game on a night, suggested on a day of December 2026, straight into D1. */
  async function insertGame(name: string, day: number, night = nightId) {
    await (await db())
      .prepare(
        `INSERT INTO suggestions (id, night_id, name, name_key, preferred_players, suggested_by, created_at)
         VALUES (?, ?, ?, ?, 4, ?, ?)`,
      )
      .bind(crypto.randomUUID(), night, name, nameKey(name), group.admin.id, new Date(Date.UTC(2026, 11, day)).toISOString())
      .run()
  }

  it("offers names from all the group's nights that start with what is typed, most recently suggested first", async () => {
    const cancelled = await createNight(worker.fetch, group.admin, group.groupId)
    await insertGame('Brass: Birmingham', 1)
    await insertGame('Heat', 2)
    await insertGame('Brass: Lancashire', 3, cancelled)
    await send(worker.fetch, 'PATCH', `/nights/${cancelled}`, group.admin, { cancel: true })
    expect(await offered('?q=bra')).toEqual(['Brass: Lancashire', 'Brass: Birmingham'])
    expect(await offered('?q=BRASS%20b')).toEqual(['Brass: Birmingham'])
    expect(await offered('?q=Birmingham')).toEqual([])
    expect(await offered()).toEqual(['Brass: Lancashire', 'Heat', 'Brass: Birmingham'])
  })

  it('ignores accents, and offers each name once, as it was last spelled', async () => {
    const other = await createNight(worker.fetch, group.admin, group.groupId)
    await insertGame('7 WONDERS', 1)
    await insertGame('7 Wonders', 2, other)
    await insertGame('Caf\u00e9', 3)
    expect(await offered('?q=cafe')).toEqual(['Café'])
    expect(await offered('?q=CAF%C3%89')).toEqual(['Café'])
    expect(await offered('?q=7w')).toEqual(['7 Wonders'])
  })

  it("never offers another group's names, even to someone in both groups", async () => {
    const other = await createGroup(worker, 'Strangers')
    const theirNight = await createNight(worker.fetch, other.admin, other.groupId)
    await createSuggestion(worker.fetch, other.admin, theirNight, 'Secret Hitler')
    await createSuggestion(worker.fetch, dan, nightId, 'Secrets')
    await join(worker.fetch, sam, other.groupId, other.joinCode)
    expect(await offered('?q=secret')).toEqual(['Secrets'])
  })

  it('leaves out withdrawn games, but not a live one of the same name', async () => {
    const id = await createSuggestion(worker.fetch, sam, nightId, 'Haet')
    const heat = await createSuggestion(worker.fetch, sam, nightId, 'Heat')
    await change(sam, id, { withdraw: true })
    await change(sam, heat, { withdraw: true })
    expect(await offered('?q=h')).toEqual([])
    await createSuggestion(worker.fetch, dan, nightId, 'HEAT')
    expect(await offered('?q=h')).toEqual(['HEAT'])
  })

  it('reads wildcards as themselves and offers at most 10', async () => {
    await fill(11)
    expect(await offered('?q=%25')).toEqual([])
    expect(await offered('?q=G_me')).toEqual([])
    expect(await offered('?q=game')).toHaveLength(10)
  })

  it('refuses a query over 200 characters, or any other parameter', async () => {
    expect((await ask(`?q=${'x'.repeat(201)}`)).status).toBe(400)
    expect((await ask('?limit=500')).status).toBe(400)
  })
})

describe('the suggestions table', () => {
  const insert = async (values: Record<string, string | number | null>) => {
    const row = {
      id: crypto.randomUUID(),
      night_id: nightId,
      name: 'Heat',
      name_key: 'heat',
      preferred_players: 4,
      min_players: null,
      max_players: null,
      suggested_by: sam.id,
      created_at: '2026-12-01T00:00:00.000Z',
      withdrawn_at: null,
      ...values,
    }
    const columns = Object.keys(row)
    return (await db())
      .prepare(`INSERT INTO suggestions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .bind(...Object.values(row))
      .run()
  }

  it('itself refuses a second live game of one name on one night, but not beside a withdrawn one', async () => {
    await insert({ withdrawn_at: '2026-12-02T00:00:00.000Z' })
    await insert({})
    await expect(insert({ name: 'HEAT' })).rejects.toThrow(/UNIQUE/)
  })

  it.each([
    ['an empty name key', { name_key: '' }],
    ['Best below 2', { preferred_players: 1 }],
    ['min above Best', { min_players: 5 }],
    ['max below Best', { max_players: 3 }],
    ['a night that does not exist', { night_id: '00000000-0000-4000-8000-000000000000' }],
  ])('refuses %s', async (_label, values) => {
    await expect(insert(values)).rejects.toThrow(/constraint/i)
  })

  it('goes with its night', async () => {
    await insert({})
    await insert({ name_key: 'gone', withdrawn_at: '2026-12-02T00:00:00.000Z' })
    expect((await send(worker.fetch, 'DELETE', `/nights/${nightId}`, group.admin)).status).toBe(204)
    const left = await (await db())
      .prepare('SELECT COUNT(*) AS n FROM suggestions WHERE night_id = ?')
      .bind(nightId)
      .first()
    expect(left).toEqual({ n: 0 })
  })
})
