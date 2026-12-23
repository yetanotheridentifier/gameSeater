import {
  nightResponsesSchema,
  type MyResponse,
  type NightDetail,
  type NightResponses,
  type NightSummary,
  type Reply,
} from '@gameseater/core'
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
 * The response endpoints (FR-RP-1 to 6) against the Worker in the local Workers runtime with a local
 * D1 database: saving a whole response at once, who sees what of it, and what happens to rankings when
 * a game, a player or a night goes. Who may call each endpoint is in the authorisation matrix.
 */
let worker: TestWorker
/**
 * A group of its own for each test. `sam` organises the night and is a plain member; `dan` is a plain
 * member; the group's admin is neither the organiser nor, unless a test says so, a respondent.
 */
let group: GroupFixture
let sam: Player
let dan: Player
let nightId: string
/** Three games on the night, all suggested by `dan`. */
let brass: string
let heat: string
let wingspan: string

beforeAll(async () => {
  worker = await startWorker()
})

afterAll(async () => {
  await worker.close()
})

beforeEach(async () => {
  group = await createGroup(worker)
  sam = await memberOf(group, 'Sam K')
  dan = await memberOf(group, 'Dan W')
  nightId = await createNight(worker.fetch, sam, group.groupId)
  brass = await createSuggestion(worker.fetch, dan, nightId, 'Brass: Birmingham')
  heat = await createSuggestion(worker.fetch, dan, nightId, 'Heat')
  wingspan = await createSuggestion(worker.fetch, dan, nightId, 'Wingspan')
})

async function memberOf({ groupId, joinCode }: GroupFixture, name: string) {
  const player = await register(worker.fetch, name)
  await join(worker.fetch, player, groupId, joinCode)
  return player
}

async function db() {
  return (await worker.harness.getWorker<Env>().getEnv()).DB
}

/** The games in order of choice; one ending `*` can be taught. */
const ranking = (...games: string[]) =>
  games.map((game, i) => ({ gameId: game.replace(/\*$/, ''), rank: i + 1, canTeach: game.endsWith('*') }))
const put = (player: Player, body: unknown, night = nightId) =>
  send(worker.fetch, 'PUT', `/nights/${night}/my-response`, player, body)
const respond = async (player: Player, attendance: Reply, ...games: string[]) => {
  const response = await put(player, { attendance, ranking: ranking(...games) })
  if (response.status !== 200) throw new Error(`responding gave ${response.status}`)
  return (await response.json()) as NightDetail
}
const get = (player: Player, path: string) => send(worker.fetch, 'GET', path, player)
const mine = async (player: Player) =>
  (await (await get(player, `/nights/${nightId}/my-response`)).json()) as MyResponse
const see = async (player: Player) => (await (await get(player, `/nights/${nightId}`)).json()) as NightDetail
const everyones = async () =>
  (await (await get(sam, `/nights/${nightId}/responses`)).json()) as NightResponses
const withdraw = (player: Player, game: string) =>
  send(worker.fetch, 'PATCH', `/suggestions/${game}`, player, { withdraw: true })
const errorOf = async (response: { json: () => Promise<unknown> }) => ((await response.json()) as { error: string }).error
const setNight = async (changes: string, ...values: string[]) =>
  (await db()).prepare(`UPDATE nights SET ${changes} WHERE id = ?`).bind(...values, nightId).run()
/** What a night's list says of each game: how many ranked it and how many can teach it. */
const counts = ({ suggestions }: NightDetail) =>
  suggestions.map(({ name, rankedBy, teachers }) => [name, rankedBy, teachers])

/** Each way a night stops taking responses. */
const closings: [string, () => Promise<unknown>][] = [
  ['cancelled', () => setNight("status = 'cancelled'")],
  ['locked', () => setNight("status = 'locked'")],
  ['past', () => setNight('starts_at_utc = ?', new Date(Date.now() - 72 * 3_600_000).toISOString())],
]

describe('PUT /nights/:nightId/my-response', () => {
  it('saves the attendance, the order and Can teach together, and answers with the night', async () => {
    // Suggesting made dan a Yes, with no ranking.
    expect(await mine(dan)).toEqual({ attendance: 'yes', ranking: [] })

    const night = await respond(dan, 'yes', heat, `${brass}*`)
    expect(night).toMatchObject({
      id: nightId,
      myAttendance: 'yes',
      attendees: [{ displayName: 'Dan W', attendance: 'yes' }],
      declined: 0,
    })
    expect(counts(night)).toEqual([
      ['Brass: Birmingham', 1, 1],
      ['Heat', 1, 0],
      ['Wingspan', 0, 0],
    ])
    expect(await mine(dan)).toEqual({ attendance: 'yes', ranking: ranking(heat, `${brass}*`) })
  })

  it('reads the order from the ranks, not from where each game is in the list', async () => {
    const jumbled = [ranking(brass, heat, wingspan)[2], ranking(brass, heat, wingspan)[0], ranking(brass, heat)[1]]
    expect((await put(dan, { attendance: 'yes', ranking: jumbled })).status).toBe(200)
    expect((await mine(dan)).ranking).toEqual(ranking(brass, heat, wingspan))
  })

  it('replaces the whole response before it, with a server timestamp', async () => {
    await respond(dan, 'yes', brass, heat, `${wingspan}*`)
    const database = await db()
    await database.prepare("UPDATE responses SET updated_at = '2026-01-01T00:00:00.000Z' WHERE night_id = ?").bind(nightId).run()
    const before = new Date().toISOString()
    await respond(dan, 'maybe', wingspan)
    expect(await mine(dan)).toEqual({ attendance: 'maybe', ranking: ranking(wingspan) })
    const { results } = await database
      .prepare('SELECT updated_at FROM responses WHERE night_id = ?')
      .bind(nightId)
      .all<{ updated_at: string }>()
    expect(results).toHaveLength(1)
    expect(results[0]!.updated_at >= before).toBe(true)
  })

  it('clears the ranking of a player who saves No, so a No never holds one', async () => {
    await respond(dan, 'yes', `${brass}*`)
    const night = await respond(dan, 'no', `${brass}*`)
    expect(night).toMatchObject({ myAttendance: 'no', attendees: [], declined: 1 })
    expect(counts(night)[0]).toEqual(['Brass: Birmingham', 0, 0])
    expect(await everyones()).toEqual([])
    expect(await mine(dan)).toEqual({ attendance: 'no', ranking: [] })
    const rows = await (await db()).prepare('SELECT COUNT(*) AS n FROM preferences WHERE player_id = ?').bind(dan.id).first<{ n: number }>()
    expect(rows!.n).toBe(0)
  })

  it('lets a Maybe rank and tick Can teach, and an unanswered player rank nothing without saying Yes or Maybe', async () => {
    expect(await respond(sam, 'maybe', `${heat}*`, brass)).toMatchObject({ myAttendance: 'maybe' })
    expect((await mine(sam)).ranking).toEqual(ranking(`${heat}*`, brass))
    const priya = await memberOf(group, 'Priya')
    const refused = await put(priya, { ranking: ranking(brass) })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toEqual({ error: 'invalid-body', fields: ['attendance'] })
    expect(await mine(priya)).toEqual({ attendance: null, ranking: [] })
  })

  it.each([
    ['a gap', (a: string, b: string) => [{ gameId: a, rank: 1, canTeach: false }, { gameId: b, rank: 3, canTeach: false }]],
    ['a tie', (a: string, b: string) => [{ gameId: a, rank: 1, canTeach: false }, { gameId: b, rank: 1, canTeach: false }]],
    ['one game twice', (a: string) => [{ gameId: a, rank: 1, canTeach: false }, { gameId: a, rank: 2, canTeach: false }]],
  ])('refuses %s, and leaves the response as it was', async (_label, bad) => {
    await respond(dan, 'yes', wingspan)
    const response = await put(dan, { attendance: 'maybe', ranking: bad(brass, heat) })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'invalid-body', fields: ['ranking'] })
    expect(await mine(dan)).toEqual({ attendance: 'yes', ranking: ranking(wingspan) })
  })

  it('refuses a body with no attendance, or naming another player', async () => {
    expect((await put(dan, { ranking: [] })).status).toBe(400)
    expect((await put(dan, { attendance: 'yes', ranking: [], playerId: sam.id })).status).toBe(400)
  })

  it('ranks only live games of this night, saving nothing of a response that has any other', async () => {
    await respond(dan, 'yes', wingspan)
    const other = await createNight(worker.fetch, sam, group.groupId)
    const elsewhere = await createSuggestion(worker.fetch, dan, other, 'Azul')
    await withdraw(dan, heat)
    for (const game of [heat, elsewhere, crypto.randomUUID()]) {
      const response = await put(dan, { attendance: 'maybe', ranking: ranking(brass, game) })
      expect([response.status, await errorOf(response)]).toEqual([409, 'game-gone'])
    }
    expect(await mine(dan)).toEqual({ attendance: 'yes', ranking: ranking(wingspan) })
  })

  it.each(closings)('refuses a response to a %s night, and still shows what was saved', async (_label, close) => {
    await respond(dan, 'yes', brass)
    await close()
    const response = await put(dan, { attendance: 'no', ranking: [] })
    expect([response.status, await errorOf(response)]).toEqual([409, 'night-closed'])
    expect(await mine(dan)).toEqual({ attendance: 'yes', ranking: ranking(brass) })
  })

  it('leaves one whole response when two arrive at once', async () => {
    const bodies = [ranking(brass, heat, wingspan), ranking(`${wingspan}*`, brass)]
    const responses = await Promise.all(
      [...bodies, ...bodies].map(games => put(dan, { attendance: 'yes', ranking: games })),
    )
    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200, 200])
    expect(bodies).toContainEqual((await mine(dan)).ranking)
  })
})

describe('what others see', () => {
  /** Dan and Sam said Yes, the admin Maybe, and a fourth member No. */
  beforeEach(async () => {
    const priya = await memberOf(group, 'Priya R')
    await respond(group.admin, 'maybe', `${heat}*`)
    await respond(dan, 'yes', `${brass}*`, heat)
    await respond(priya, 'no', brass)
    await respond(sam, 'yes', heat, brass)
  })

  it('is who is coming, Yes before Maybe, and counts for each game: no ranking, ID or name of a No (FR-RP-6)', async () => {
    for (const player of [dan, group.admin, sam]) {
      const response = await get(player, `/nights/${nightId}`)
      const text = await response.text()
      const night = JSON.parse(text) as NightDetail
      expect(night.attendees).toEqual([
        { displayName: 'Sam K', attendance: 'yes' },
        { displayName: 'Dan W', attendance: 'yes' },
        { displayName: 'Group Admin', attendance: 'maybe' },
      ])
      expect(night.declined).toBe(1)
      expect(counts(night)).toEqual([
        ['Brass: Birmingham', 2, 1],
        // The admin ranked it and can teach it, but is only a Maybe.
        ['Heat', 3, 0],
        ['Wingspan', 0, 0],
      ])
      expect(Object.keys(night.suggestions[0]!).sort()).toEqual(
        ['canEdit', 'id', 'maxPlayers', 'minPlayers', 'name', 'preferredPlayers', 'rankedBy', 'teachers'],
      )
      expect(text).not.toMatch(/"rank"|canTeach|Priya/)
      for (const { id } of [sam, dan, group.admin]) expect(text).not.toContain(id)
    }
  })

  it('is their own reply in the list of nights', async () => {
    const replies = async (player: Player) =>
      ((await (await get(player, '/nights')).json()) as NightSummary[]).map(night => night.myAttendance)
    expect(await replies(dan)).toEqual(['yes'])
    expect(await replies(group.admin)).toEqual(['maybe'])
    expect(await replies(await memberOf(group, 'Ellie M'))).toEqual([null])
  })

  it('is everyone’s ranking for the organiser and a group admin, and no other member (FR-RP-6, NFR-5)', async () => {
    for (const player of [sam, group.admin]) {
      const response = await get(player, `/nights/${nightId}/responses`)
      expect(response.status).toBe(200)
      const responses = await response.json()
      expect(responses).toEqual([
        { playerId: group.admin.id, displayName: 'Group Admin', attendance: 'maybe', ranking: ranking(`${heat}*`) },
        { playerId: sam.id, displayName: 'Sam K', attendance: 'yes', ranking: ranking(heat, brass) },
        { playerId: dan.id, displayName: 'Dan W', attendance: 'yes', ranking: ranking(`${brass}*`, heat) },
      ])
      expect(nightResponsesSchema.parse(responses)).toEqual(responses)
    }
    const refused = await get(dan, `/nights/${nightId}/responses`)
    expect([refused.status, await refused.json()]).toEqual([403, { error: 'forbidden' }])
  })

  it('is no one else’s ranking for an admin of another group, or someone who was an admin here', async () => {
    const statusFor = async (player: Player) => (await get(player, `/nights/${nightId}/responses`)).status
    const other = await createGroup(worker, 'Strangers')
    expect(await statusFor(other.admin)).toBe(404)
    await join(worker.fetch, other.admin, group.groupId, group.joinCode)
    expect(await statusFor(other.admin)).toBe(403)

    await send(worker.fetch, 'PATCH', `/groups/${group.groupId}`, group.admin, { makeAdmin: dan.id })
    expect(await statusFor(dan)).toBe(200)
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/leave`, dan)
    expect(await statusFor(dan)).toBe(404)
    await join(worker.fetch, dan, group.groupId, group.joinCode)
    expect(await statusFor(dan)).toBe(403)
  })

  it('counts who can teach from those who said Yes, as they change their minds', async () => {
    const heatCounts = async () => counts(await see(dan))[1]
    expect(await heatCounts()).toEqual(['Heat', 3, 0])
    await respond(group.admin, 'yes', `${heat}*`)
    expect(await heatCounts()).toEqual(['Heat', 3, 1])
    await respond(group.admin, 'no', `${heat}*`)
    expect(await heatCounts()).toEqual(['Heat', 2, 0])
  })

  it('is nothing at all for another group’s members, or an organiser who has left', async () => {
    const other = await createGroup(worker, 'Strangers')
    for (const path of ['responses', 'my-response']) {
      expect((await get(other.admin, `/nights/${nightId}/${path}`)).status).toBe(404)
    }
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/leave`, sam)
    expect((await get(sam, `/nights/${nightId}/responses`)).status).toBe(404)
  })

  it('stays readable to the organiser once the night is locked', async () => {
    await setNight("status = 'locked'")
    expect(await everyones()).toHaveLength(3)
  })
})

describe('withdrawing a game', () => {
  beforeEach(async () => {
    await respond(group.admin, 'yes', brass, heat, `${wingspan}*`)
    await respond(sam, 'maybe', wingspan, brass)
    await respond(dan, 'maybe', heat, `${brass}*`, wingspan)
  })

  it.each([
    ['its suggester', () => dan],
    ['a group admin', () => group.admin],
  ])('by %s removes it from every ranking and closes up the rest, 1 to n (agreed in #14)', async (_label, who) => {
    const response = await withdraw(who(), brass)
    expect(response.status).toBe(200)
    expect(counts((await response.json()) as NightDetail)).toEqual([
      ['Heat', 2, 0],
      ['Wingspan', 3, 1],
    ])
    expect((await mine(group.admin)).ranking).toEqual(ranking(heat, `${wingspan}*`))
    expect((await mine(sam)).ranking).toEqual(ranking(wingspan))
    expect((await mine(dan)).ranking).toEqual(ranking(heat, wingspan))
  })

  it('again changes nothing more', async () => {
    await withdraw(dan, brass)
    expect((await withdraw(dan, brass)).status).toBe(200)
    expect((await mine(group.admin)).ranking).toEqual(ranking(heat, `${wingspan}*`))
  })

  it('one after another leaves whoever ranked them with nothing ranked, and their reply', async () => {
    for (const game of [wingspan, brass, heat]) await withdraw(dan, game)
    expect(await mine(group.admin)).toEqual({ attendance: 'yes', ranking: [] })
  })

  it('does not touch rankings on another night', async () => {
    const other = await createNight(worker.fetch, sam, group.groupId)
    const azul = await createSuggestion(worker.fetch, dan, other, 'Azul')
    const catan = await createSuggestion(worker.fetch, dan, other, 'Catan')
    await put(sam, { attendance: 'yes', ranking: ranking(azul, catan) }, other)
    await withdraw(dan, brass)
    const elsewhere = await get(sam, `/nights/${other}/my-response`)
    expect(await elsewhere.json()).toEqual({ attendance: 'yes', ranking: ranking(azul, catan) })
  })

  it('refused because the night is locked leaves every ranking as it was', async () => {
    await setNight("status = 'locked'")
    expect((await withdraw(dan, brass)).status).toBe(409)
    expect((await mine(sam)).ranking).toEqual(ranking(wingspan, brass))
  })

  it('while responses that rank it arrive leaves every ranking whole, and without it', async () => {
    const saves = [sam, group.admin, dan].map(player =>
      put(player, { attendance: 'yes', ranking: ranking(brass, heat, wingspan) }),
    )
    const [withdrawn, ...saved] = await Promise.all([withdraw(dan, brass), ...saves])
    expect(withdrawn?.status).toBe(200)
    for (const { status } of saved) expect([200, 409]).toContain(status)
    for (const player of [sam, group.admin, dan]) {
      const { ranking: left } = await mine(player)
      expect(left.map(({ rank }) => rank)).toEqual(left.map((_, i) => i + 1))
      expect(left.map(({ gameId }) => gameId)).not.toContain(brass)
    }
  })
})

describe('a player who goes', () => {
  beforeEach(async () => {
    await respond(dan, 'yes', `${brass}*`)
  })

  it('by leaving, or being removed, no longer counts or shows; coming back brings their response back', async () => {
    const gone = async () => {
      const night = await see(sam)
      expect(night.attendees).toEqual([])
      expect(counts(night)[0]).toEqual(['Brass: Birmingham', 0, 0])
      expect(await everyones()).toEqual([])
    }
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/leave`, dan)
    await gone()
    await join(worker.fetch, dan, group.groupId, group.joinCode)
    expect((await see(sam)).attendees).toEqual([{ displayName: 'Dan W', attendance: 'yes' }])
    await send(worker.fetch, 'PATCH', `/groups/${group.groupId}`, group.admin, { removeMember: dan.id })
    await gone()
  })

  it('by deleting themself takes their responses with them, and no one else’s ("from every group and night")', async () => {
    await respond(sam, 'maybe', heat)
    expect((await send(worker.fetch, 'PATCH', `/players/${dan.id}`, dan, { delete: true })).status).toBe(204)
    const rows = async (table: 'responses' | 'preferences') =>
      (await (await db()).prepare(`SELECT player_id FROM ${table} WHERE night_id = ?`).bind(nightId).all()).results
    expect(await rows('responses')).toEqual([{ player_id: sam.id }])
    expect(await rows('preferences')).toEqual([{ player_id: sam.id }])
    expect((await see(sam)).attendees).toEqual([{ displayName: 'Sam K', attendance: 'maybe' }])
  })
})

describe('the responses and preferences tables', () => {
  const run = async (sql: string, ...values: (string | number)[]) => (await db()).prepare(sql).bind(...values).run()
  const prefer = (game: string, rank: number, canTeach = 0, player = dan.id) =>
    run('INSERT INTO preferences VALUES (?, ?, ?, ?, ?)', nightId, player, game, rank, canTeach)

  it('go with their night', async () => {
    await respond(dan, 'yes', brass, heat)
    expect((await send(worker.fetch, 'DELETE', `/nights/${nightId}`, group.admin)).status).toBe(204)
    for (const table of ['responses', 'preferences']) {
      const left = await (await db()).prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE night_id = ?`).bind(nightId).first()
      expect(left).toEqual({ n: 0 })
    }
  })

  it('themselves refuse what the API never writes', async () => {
    const refused = (write: Promise<unknown>) => expect(write).rejects.toThrow(/constraint/i)
    await refused(run('INSERT INTO responses VALUES (?, ?, ?, ?)', nightId, dan.id, 'late', '2026-12-01T00:00:00.000Z'))
    // No response to hang the ranking on.
    await refused(prefer(brass, 1, 0, sam.id))
    await respond(dan, 'yes', brass)
    await refused(prefer(heat, 0))
    await refused(prefer(heat, 2, 2))
    await refused(prefer(brass, 2))
    await refused(prefer(crypto.randomUUID(), 2))
    await prefer(heat, 2)
  })
})
