import {
  nightDetailSchema,
  PLAN_LIMITS,
  planningSchema,
  publishedPlanSchema,
  type NightDetail,
  type NightResponses,
  type Planning,
  type PlanTable,
  type PublishedPlan,
  type Reply,
} from '@gameseater/core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createGroup,
  createNight,
  join,
  register,
  send,
  type GroupFixture,
  type Player,
} from './groupFixtures.ts'
import { startWorker, type TestWorker } from './testWorker.ts'

/**
 * Locking a night and planning its tables (FR-TP-1 to 5, FR-TP-7), against the Worker in the local
 * Workers runtime with a local D1 database: what a lock stops, what the server checks of a plan, and what
 * members see of one. Who may call each endpoint is in the authorisation matrix.
 */
let worker: TestWorker
/**
 * A group of its own for each test. `sam` organises the night and is a plain member; the group's admin
 * is not its organiser. Ellie is a Maybe, Gus said No and Hana has not replied.
 */
let group: GroupFixture
let sam: Player
let dan: Player
let priya: Player
let alex: Player
let ellie: Player
let gus: Player
let hana: Player
let nightId: string
/** Both take 2 to 4. */
let brass: string
let heat: string

beforeAll(async () => {
  worker = await startWorker()
})

afterAll(async () => {
  await worker.close()
})

beforeEach(async () => {
  group = await createGroup(worker)
  const members: Player[] = []
  for (const name of ['Sam K', 'Dan W', 'Priya R', 'Alex P', 'Ellie M', 'Gus L', 'Hana J']) {
    const player = await register(worker.fetch, name)
    await join(worker.fetch, player, group.groupId, group.joinCode)
    members.push(player)
  }
  ;[sam, dan, priya, alex, ellie, gus, hana] = members as [Player, Player, Player, Player, Player, Player, Player]
  nightId = await createNight(worker.fetch, sam, group.groupId)
  await respond(dan, 'yes') // only a Yes suggests
  brass = await suggest('Brass: Birmingham')
  heat = await suggest('Heat')
  await respond(sam, 'yes', `${brass}*`, heat)
  await respond(dan, 'yes', heat, brass)
  await respond(priya, 'yes', `${heat}*`, `${brass}*`)
  await respond(alex, 'yes', heat)
  await respond(ellie, 'maybe', `${heat}*`)
  await respond(gus, 'no', heat)
})

async function db() {
  return (await worker.harness.getWorker<Env>().getEnv()).DB
}
const get = (player: Player, path = '') => send(worker.fetch, 'GET', `/nights/${nightId}${path}`, player)
const errorOf = async (response: { status: number; json: () => Promise<unknown> }) => [
  response.status,
  ((await response.json()) as { error: string }).error,
]

async function suggest(name: string, counts: object = { preferredPlayers: 3 }) {
  const id = crypto.randomUUID()
  const response = await send(worker.fetch, 'POST', `/nights/${nightId}/suggestions`, dan, { id, name, ...counts })
  if (response.status !== 201) throw new Error(`suggesting gave ${response.status}`)
  return id
}
/** The games in order of choice; one ending `*` can be taught. */
const answer = (player: Player, attendance: Reply, ...games: string[]) =>
  send(worker.fetch, 'PUT', `/nights/${nightId}/my-response`, player, {
    attendance,
    ranking: games.map((game, i) => ({ gameId: game.replace(/\*$/, ''), rank: i + 1, canTeach: game.endsWith('*') })),
  })
async function respond(...args: Parameters<typeof answer>) {
  const { status } = await answer(...args)
  if (status !== 200) throw new Error(`responding gave ${status}`)
}

const patch = (player: Player, body: unknown) => send(worker.fetch, 'PATCH', `/nights/${nightId}`, player, body)
const setLocked = (locked: boolean, player = sam) => patch(player, { locked })
const table = (gameId: string, ...players: Player[]): PlanTable => ({ gameId, playerIds: players.map(({ id }) => id).sort() })
const save = (player: Player, tables: PlanTable[], publish = false, id: string = crypto.randomUUID()) =>
  send(worker.fetch, 'POST', `/nights/${nightId}/plans`, player, { id, tables, publish })
async function saved(...args: Parameters<typeof save>) {
  const response = await save(...args)
  if (response.status !== 201) throw new Error(`saving a plan gave ${response.status}`)
  return planningSchema.parse(await response.json())
}
const planning = async (player = sam) => (await (await get(player, '/plans')).json()) as Planning
const published = async (player: Player) => (await (await get(player, '/plan')).json()) as PublishedPlan
const see = async (player: Player) => (await (await get(player)).json()) as NightDetail
const setNight = async (changes: string, ...values: string[]) =>
  (await db()).prepare(`UPDATE nights SET ${changes} WHERE id = ?`).bind(...values, nightId).run()
const longPast = () => new Date(Date.now() - 72 * 3_600_000).toISOString()

/** Everyone coming, in range, with a teacher at each table; Ellie, a Maybe, at Heat. */
const fullPlan = () => [table(brass, sam, dan), table(heat, priya, alex, ellie)]

describe('locking a night', () => {
  it('stops every response and game changing, and unlocking lets them change again', async () => {
    const locked = await setLocked(true)
    expect(locked.status).toBe(200)
    expect(nightDetailSchema.parse(await locked.json())).toMatchObject({ status: 'locked', canSuggest: false, canPlan: true })
    const attempts = () => [
      answer(dan, 'no'),
      send(worker.fetch, 'POST', `/nights/${nightId}/suggestions`, dan, { id: crypto.randomUUID(), name: 'Azul', preferredPlayers: 3 }),
      send(worker.fetch, 'PATCH', `/suggestions/${brass}`, dan, { name: 'Brass: Lancashire', preferredPlayers: 3 }),
      send(worker.fetch, 'PATCH', `/suggestions/${brass}`, dan, { withdraw: true }),
      send(worker.fetch, 'PATCH', `/suggestions/${brass}`, group.admin, { withdraw: true }),
    ]
    for (const attempt of attempts()) expect(await errorOf(await attempt)).toEqual([409, 'night-closed'])

    expect(await (await setLocked(false)).json()).toMatchObject({ status: 'open', canSuggest: true })
    expect((await attempts()[0]!).status).toBe(200)
  })

  it('holds against responses that arrive with it: each is in what the organiser reads, or was refused', async () => {
    const [byDan, byPriya, lock, byAlex, byEllie] = await Promise.all([
      answer(dan, 'no', heat),
      answer(priya, 'no', heat),
      setLocked(true),
      answer(alex, 'no', heat),
      answer(ellie, 'no', heat),
    ])
    const answers = [byDan, byPriya, byAlex, byEllie]
    expect(lock.status).toBe(200)
    const coming = async () =>
      ((await (await get(sam, '/responses')).json()) as { playerId: string }[]).map(({ playerId }) => playerId).sort()
    const asLocked = await coming()
    const stillComing = [dan, priya, alex, ellie].filter((_, i) => answers[i]!.status === 409)
    for (const { status } of answers) expect([200, 409]).toContain(status)
    expect(asLocked).toEqual([sam, ...stillComing].map(({ id }) => id).sort())
    expect((await answer(gus, 'yes')).status).toBe(409)
    expect(await coming()).toEqual(asLocked)
  })

  it('is for the organiser and group admins; twice is the same as once', async () => {
    for (const locked of [true, false]) {
      expect((await setLocked(locked, dan)).status).toBe(403)
      for (const player of [group.admin, sam]) expect((await setLocked(locked, player)).status).toBe(200)
      expect((await see(dan)).status).toBe(locked ? 'locked' : 'open')
    }
    expect((await see(dan)).canPlan).toBe(false)
    expect((await see(group.admin)).canPlan).toBe(true)
  })

  it.each([
    ['cancelled', () => setNight("status = 'cancelled'")],
    ['past', () => setNight('starts_at_utc = ?', longPast())],
  ])('is not for a %s night, nor is unlocking or planning', async (_label, close) => {
    await setLocked(true)
    await saved(sam, fullPlan(), true)
    await close()
    expect((await see(sam)).canPlan).toBe(false)
    for (const locked of [true, false]) expect(await errorOf(await setLocked(locked))).toEqual([409, 'night-closed'])
    expect(await errorOf(await save(sam, fullPlan()))).toEqual([409, 'night-closed'])
  })

  it('leaves the night’s own details open to edits', async () => {
    await setLocked(true)
    const { startsAt } = await see(sam)
    expect(await (await patch(sam, { startsAt, location: "Jim's" })).json()).toMatchObject({ location: "Jim's", status: 'locked' })
  })
})

describe('saving a plan', () => {
  beforeEach(async () => {
    await setLocked(true)
  })

  it('keeps it as a draft that whoever manages the night gets back', async () => {
    expect(await planning()).toEqual({ notReplied: ['Group Admin', 'Hana J'], plan: null, updatedPlan: false })
    const response = await save(sam, fullPlan())
    expect(response.status).toBe(201)
    const expected = {
      notReplied: ['Group Admin', 'Hana J'],
      plan: { tables: fullPlan(), published: null },
      updatedPlan: false,
    }
    expect(await response.json()).toEqual(expected)
    expect(await planning(group.admin)).toEqual(expected)
  })

  it('needs the night locked', async () => {
    await setLocked(false)
    expect(await errorOf(await save(sam, fullPlan()))).toEqual([409, 'night-closed'])
  })

  it('takes any seating of those coming at the night’s games as a draft, even one that cannot be published', async () => {
    for (const tables of [[], [table(brass, sam)], [table(heat, sam, dan, priya, alex, ellie)]]) {
      expect((await saved(sam, tables)).plan?.tables).toEqual(tables)
      expect(await errorOf(await save(sam, tables, true))).toEqual([409, 'not-publishable'])
    }
    expect(await published(dan)).toBeNull()
  })

  it('refuses a player who is not coming, or not in the group, and a game that is not a live one here', async () => {
    const stranger = (await createGroup(worker, 'Strangers')).admin
    const night = nightId
    nightId = await createNight(worker.fetch, sam, group.groupId)
    await respond(dan, 'yes')
    const elsewhere = await suggest('Azul')
    nightId = night
    await setLocked(false)
    await send(worker.fetch, 'PATCH', `/suggestions/${brass}`, dan, { withdraw: true })
    await setLocked(true)
    for (const tables of [
      [table(heat, sam, dan, gus)],
      [table(heat, sam, dan, hana)],
      [table(heat, sam, dan, stranger)],
      [table(elsewhere, sam, dan)],
      [table(brass, sam, dan)],
      [table(crypto.randomUUID(), sam, dan)],
    ]) {
      for (const publish of [true, false]) {
        expect(await errorOf(await save(sam, tables, publish))).toEqual([409, 'plan-outdated'])
      }
    }
    expect((await planning()).plan).toBeNull()
  })

  it('refuses a player seated twice, and any count, warning or score sent with the plan', async () => {
    const id = crypto.randomUUID()
    for (const body of [
      { id, tables: [table(brass, sam, dan), table(heat, dan, priya)], publish: false },
      { id, tables: [table(brass, sam, sam)], publish: false },
      { id, tables: fullPlan(), publish: true, warnings: [] },
      { id, tables: [{ ...table(brass, sam), players: 4 }], publish: true },
    ]) {
      const response = await send(worker.fetch, 'POST', `/nights/${nightId}/plans`, sam, body)
      expect((await errorOf(response))).toEqual([400, 'invalid-body'])
    }
  })

  it('is safe to retry: the same ID saves once, and nobody else’s', async () => {
    const id = crypto.randomUUID()
    expect((await save(sam, fullPlan(), false, id)).status).toBe(201)
    expect((await save(sam, fullPlan(), false, id)).status).toBe(200)
    expect(await errorOf(await save(group.admin, fullPlan(), false, id))).toEqual([409, 'id-taken'])
    const rows = await (await db()).prepare('SELECT COUNT(*) AS n FROM plans WHERE night_id = ?').bind(nightId).first()
    expect(rows).toEqual({ n: 1 })
  })

  it('keeps the last of two managers’ plans, leaving the published one whole (NFR-7)', async () => {
    await saved(sam, fullPlan(), true)
    const theirs = [table(heat, sam, dan, priya, alex)]
    await saved(sam, [table(brass, sam, dan, priya, alex)])
    expect((await saved(group.admin, theirs)).plan).toEqual({ tables: theirs, published: fullPlan() })
    const drafts = [table(brass, sam, dan), table(heat, dan, priya)].map(only => [only])
    await Promise.all(drafts.flatMap(tables => [sam, group.admin].map(player => save(player, tables))))
    const { plan } = await planning()
    expect(drafts).toContainEqual(plan?.tables)
    expect(plan?.published).toEqual(fullPlan())
  })

  it(`keeps the last ${PLAN_LIMITS.versionsPerNight} versions, and always the one members see`, async () => {
    await saved(sam, fullPlan(), true)
    const first = [table(brass, sam)]
    const database = await db()
    // Straight into D1: this many saves in a row would pass the write limit.
    for (let i = 0; i < PLAN_LIMITS.versionsPerNight + 5; i++) {
      await database
        .prepare("INSERT INTO plans (id, night_id, created_by, plan_json, score_json, published, created_at) VALUES (?, ?, ?, ?, '{}', 0, ?)")
        .bind(crypto.randomUUID(), nightId, sam.id, JSON.stringify(first), new Date().toISOString())
        .run()
    }
    const latest = [table(heat, dan)]
    const { plan } = await saved(sam, latest)
    expect(plan).toEqual({ tables: latest, published: fullPlan() })
    const count = await database.prepare('SELECT COUNT(*) AS n FROM plans WHERE night_id = ?').bind(nightId).first()
    expect(count).toEqual({ n: PLAN_LIMITS.versionsPerNight + 1 })
  })
})

describe('publishing a plan', () => {
  beforeEach(async () => {
    await setLocked(true)
  })

  it('is refused while the server counts a table outside its range, whatever the app said (FR-TP-4)', async () => {
    const refused = [
      // One Yes player, and a Maybe who does not count towards the minimum (FR-TP-5).
      [table(brass, sam, dan, priya), table(heat, alex, ellie)],
      // Five at a table for four, one of them a Maybe.
      [table(heat, sam, dan, priya, alex, ellie)],
    ]
    for (const tables of refused) expect(await errorOf(await save(sam, tables, true))).toEqual([409, 'not-publishable'])
    expect(await planning()).toMatchObject({ plan: null })
    expect(await see(dan)).toMatchObject({ tablesPublished: false, yourTable: null })
  })

  it('is allowed with no teacher, an unranked seat and players with no seat', async () => {
    // Alex never ranked Brass, and only Alex and Dan are there; Priya and Ellie have no seat.
    expect((await save(group.admin, [table(brass, dan, alex)], true)).status).toBe(201)
    expect(await published(dan)).toEqual([
      {
        number: 1,
        gameName: 'Brass: Birmingham',
        preferredPlayers: 3,
        yours: true,
        players: [
          { displayName: 'Dan W', you: true, maybe: false, teaching: false },
          { displayName: 'Alex P', you: false, maybe: false, teaching: false },
        ],
      },
    ])
  })

  it('shows every member every table, with their own marked, and it on the night (FR-TP-7)', async () => {
    await saved(sam, fullPlan(), true)
    const plan = await published(alex)
    expect(plan).toEqual([
      {
        number: 1,
        gameName: 'Brass: Birmingham',
        preferredPlayers: 3,
        yours: false,
        players: [
          { displayName: 'Sam K', you: false, maybe: false, teaching: true },
          { displayName: 'Dan W', you: false, maybe: false, teaching: false },
        ],
      },
      {
        number: 2,
        gameName: 'Heat',
        preferredPlayers: 3,
        yours: true,
        players: [
          { displayName: 'Priya R', you: false, maybe: false, teaching: true },
          { displayName: 'Alex P', you: true, maybe: false, teaching: false },
          // Ellie could teach it too, but a teacher is a Yes player (FR-TP-5).
          { displayName: 'Ellie M', you: false, maybe: true, teaching: false },
        ],
      },
    ])
    expect(publishedPlanSchema.parse(plan)).toEqual(plan)
    expect(await see(alex)).toMatchObject({ tablesPublished: true, yourTable: plan![1] })
    // Someone with no seat sees the tables, and none marked.
    expect(await see(hana)).toMatchObject({ tablesPublished: true, yourTable: null })
    expect((await published(hana))?.map(({ yours }) => yours)).toEqual([false, false])
  })

  it('leaves members on the last published version until the changes are published', async () => {
    await saved(sam, fullPlan(), true)
    const before = await published(dan)
    const beforeForAdmin = await published(group.admin)
    const changed = [table(heat, sam, dan, priya, alex)]
    await saved(sam, changed)
    expect(await published(dan)).toEqual(before)
    expect(await published(group.admin)).toEqual(beforeForAdmin)
    await saved(sam, changed, true)
    expect(await published(dan)).toMatchObject([{ gameName: 'Heat', yours: true }])
    expect((await planning()).plan).toEqual({ tables: changed, published: changed })
  })

  describe('says whether members have been shown a different plan before (FR-TP-6, "Updated plan")', () => {
    const updated = async () => (await planning()).updatedPlan
    const changed = () => [table(heat, sam, dan, priya, alex)]

    it('is no for a draft, and for the first plan published', async () => {
      expect(await updated()).toBe(false)
      await saved(sam, fullPlan())
      expect(await updated()).toBe(false)
      await saved(sam, fullPlan(), true)
      expect(await updated()).toBe(false)
    })

    it('is yes once a changed plan is published over the earlier one, and stays yes while drafts follow', async () => {
      await saved(sam, fullPlan(), true)
      await saved(sam, changed())
      expect(await updated(), 'a draft is not published').toBe(false)
      await saved(sam, changed(), true)
      expect(await updated()).toBe(true)
      await saved(sam, fullPlan())
      expect(await updated()).toBe(true)
    })

    it('is no when the plan published again is the same as the one before', async () => {
      await saved(sam, fullPlan(), true)
      await saved(sam, [...fullPlan()].reverse(), true)
      expect(await updated()).toBe(false)
    })

    it('starts again from no when the night is unlocked and planned afresh', async () => {
      await saved(sam, fullPlan(), true)
      await saved(sam, changed(), true)
      await setLocked(false)
      expect(await updated()).toBe(false)
      await setLocked(true)
      await saved(sam, fullPlan(), true)
      expect(await updated(), 'the first publish of a new plan').toBe(false)
      await saved(sam, changed(), true)
      expect(await updated()).toBe(true)
    })

    it('still knows after many drafts have been saved since the earlier plan was published', async () => {
      await saved(sam, fullPlan(), true)
      const database = await db()
      for (let i = 0; i < PLAN_LIMITS.versionsPerNight + 5; i++) {
        await database
          .prepare("INSERT INTO plans (id, night_id, created_by, plan_json, score_json, published, created_at) VALUES (?, ?, ?, ?, '{}', 0, ?)")
          .bind(crypto.randomUUID(), nightId, sam.id, JSON.stringify([table(brass, sam)]), new Date().toISOString())
          .run()
      }
      await saved(sam, changed(), true)
      expect(await updated()).toBe(true)
    })

    it('is for whoever manages the night only, and the members’ plan answer is the same array as before', async () => {
      await saved(sam, fullPlan(), true)
      await saved(sam, changed(), true)
      expect((await get(dan, '/plans')).status).toBe(403)
      expect(Array.isArray(await published(dan))).toBe(true)
    })
  })
})

describe('what a member who does not manage the night can learn (FR-RP-6, FR-TP-7, NFR-5)', () => {
  beforeEach(async () => {
    await setLocked(true)
  })

  const everythingFor = async (player: Player) => {
    const answers = [await get(player), await get(player, '/plan'), await send(worker.fetch, 'GET', '/nights', player)]
    return (await Promise.all(answers.map(response => response.text()))).join('\n')
  }

  it('of a draft: nothing, not even that there is one, before or after publishing', async () => {
    const without = await everythingFor(dan)
    await saved(sam, fullPlan())
    expect(await everythingFor(dan)).toBe(without)
    await saved(sam, fullPlan(), true)
    const withPublished = await everythingFor(dan)
    await saved(sam, [table(heat, sam, dan, priya, alex)])
    expect(await everythingFor(dan)).toBe(withPublished)
    // Nor from the endpoints for whoever manages the night, by asking or by trying to save.
    for (const response of [await get(dan, '/plans'), await get(dan, '/responses'), await save(dan, fullPlan())]) {
      expect([response.status, await response.json()]).toEqual([403, { error: 'forbidden' }])
    }
  })

  it('of the published plan: no rank, pick, score, warning or ID of any player', async () => {
    // Alex has a seat they did not rank, Dan their 2nd choice, and Ellie no seat.
    await saved(sam, [table(brass, sam, dan, alex)], true)
    const shown = await published(dan)
    expect(shown?.map(({ players }) => players.map(player => Object.keys(player).sort()))).toEqual([
      Array(3).fill(['displayName', 'maybe', 'teaching', 'you']),
    ])
    expect(Object.keys(shown![0]!).sort()).toEqual(['gameName', 'number', 'players', 'preferredPlayers', 'yours'])
    const text = await everythingFor(dan)
    // `rankedBy` is the count every member sees on the night (FR-RP-6).
    expect(text.replaceAll('"rankedBy"', '')).not.toMatch(/rank|pick|choice|score|warning|seated|draft|canTeach|retired/i)
    for (const { id } of [sam, dan, priya, alex, ellie, gus, hana, group.admin]) expect(text).not.toContain(id)
    // Members see the players in the order they joined, so not even the order hints at a pick.
    expect(shown![0]!.players.map(({ displayName }) => displayName)).toEqual(['Sam K', 'Dan W', 'Alex P'])
    // Nor are they told who has no seat: Priya and Ellie are named only as coming, as before any plan.
    expect(JSON.stringify(shown)).not.toMatch(/Priya|Ellie/)
    const { attendees, yourTable, ...rest } = await see(dan)
    expect(attendees.map(attendee => Object.keys(attendee).sort())).toEqual(Array(5).fill(['attendance', 'displayName']))
    expect(yourTable).toEqual(shown![0])
    expect(JSON.stringify(rest)).not.toMatch(/Priya|Ellie/)
  })

  it('of having no seat: only their own, from the published plan, whatever a draft says', async () => {
    const own = async (player: Player) => {
      const { myAttendance, tablesPublished, yourTable } = await see(player)
      return [myAttendance, tablesPublished, yourTable?.gameName ?? null]
    }
    const everyone = async () => Promise.all([priya, ellie, dan, gus, hana].map(own))
    await saved(sam, [table(brass, sam, dan, alex)], true)
    const seen = await everyone()
    expect(seen).toEqual([
      ['yes', true, null],
      ['maybe', true, null],
      ['yes', true, 'Brass: Birmingham'],
      ['no', true, null],
      [null, true, null],
    ])
    const forPriya = await everythingFor(priya)
    // The draft seats Priya and Ellie and leaves Dan out.
    await saved(sam, [table(heat, priya, alex, ellie)])
    expect(await everyone()).toEqual(seen)
    expect(await everythingFor(priya)).toBe(forPriya)
  })

  it('after being removed, or from another group: only that there is nothing there', async () => {
    await saved(sam, fullPlan(), true)
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/leave`, dan)
    const other = (await createGroup(worker, 'Strangers')).admin
    for (const player of [dan, other]) {
      for (const path of ['', '/plan', '/plans']) expect((await get(player, path)).status).toBe(404)
      expect((await save(player, fullPlan())).status).toBe(404)
    }
  })
})

describe('unlocking a night with a plan', () => {
  it('takes the plan away from members, and a new lock starts with none, so an old one never looks current', async () => {
    await setLocked(true)
    await saved(sam, fullPlan(), true)
    expect((await setLocked(false)).status).toBe(200)
    expect(await see(dan)).toMatchObject({ tablesPublished: false, yourTable: null })
    expect(await published(dan)).toBeNull()
    expect((await planning()).plan).toBeNull()

    await respond(alex, 'no')
    await setLocked(true)
    expect(await see(dan)).toMatchObject({ tablesPublished: false, yourTable: null })
    expect((await planning()).plan).toBeNull()
    const { results } = await (await db()).prepare('SELECT published, retired_at IS NOT NULL AS retired FROM plans WHERE night_id = ?').bind(nightId).all()
    expect(results, 'kept as history').toEqual([{ published: 1, retired: 1 }])
  })

  it('leaves no live plan behind when a save arrives with it', async () => {
    await setLocked(true)
    const [, ...saves] = await Promise.all([setLocked(false), ...[1, 2, 3].map(() => save(sam, fullPlan(), true))])
    for (const { status } of saves) expect([201, 409]).toContain(status)
    expect((await planning()).plan).toBeNull()
    await setLocked(true)
    expect((await planning()).plan).toBeNull()
  })
})

describe('a player in the plan who goes', () => {
  beforeEach(async () => {
    await setLocked(true)
    await saved(sam, fullPlan(), true)
  })

  const heatTable = async () => (await published(alex))![1]!.players

  it('by leaving, stays as a former player at a table everyone can still read', async () => {
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/leave`, priya)
    expect(await heatTable()).toEqual([
      { displayName: 'Alex P', you: true, maybe: false, teaching: false },
      { displayName: 'Ellie M', you: false, maybe: true, teaching: false },
      { displayName: null, you: false, maybe: false, teaching: false },
    ])
    expect((await see(alex)).yourTable?.players).toEqual(await heatTable())
    // Whoever manages the night cannot publish them again.
    expect((await planning()).plan?.tables).toEqual(fullPlan())
    expect(await errorOf(await save(sam, fullPlan(), true))).toEqual([409, 'plan-outdated'])
  })

  it('by deleting themself, leaves no name anywhere in the stored plans', async () => {
    expect((await send(worker.fetch, 'PATCH', `/players/${priya.id}`, priya, { delete: true })).status).toBe(204)
    expect((await heatTable()).at(-1)).toEqual({ displayName: null, you: false, maybe: false, teaching: false })
    const { results } = await (await db()).prepare('SELECT * FROM plans WHERE night_id = ?').bind(nightId).all()
    expect(results).toHaveLength(1)
    expect(JSON.stringify(results)).not.toMatch(/Priya|Sam K|Dan W/)
  })
})

describe('a player with no seat who goes', () => {
  it.each([
    ['leaving', () => send(worker.fetch, 'POST', `/groups/${group.groupId}/leave`, priya)],
    ['deleting themself', () => send(worker.fetch, 'PATCH', `/players/${priya.id}`, priya, { delete: true })],
  ])('by %s, is no longer among those the shared text counts as coming', async (_label, go) => {
    await setLocked(true)
    await saved(sam, [table(brass, sam, dan, alex)], true)
    const coming = async () =>
      ((await (await get(sam, '/responses')).json()) as NightResponses).map(({ displayName }) => displayName)
    expect(await coming(), 'in the order they joined').toEqual(['Sam K', 'Dan W', 'Priya R', 'Alex P', 'Ellie M'])
    expect((await go()).status).toBeLessThan(300)
    expect(await coming()).toEqual(['Sam K', 'Dan W', 'Alex P', 'Ellie M'])
  })
})

describe('the plans table', () => {
  beforeEach(async () => {
    await setLocked(true)
    await saved(sam, fullPlan(), true)
  })

  it('still names a game whose row was withdrawn', async () => {
    await (await db()).prepare("UPDATE suggestions SET withdrawn_at = '2026-12-01T00:00:00.000Z' WHERE id = ?").bind(heat).run()
    expect((await published(dan))!.map(({ gameName }) => gameName)).toEqual(['Brass: Birmingham', 'Heat'])
  })

  it('goes with its night', async () => {
    expect((await send(worker.fetch, 'DELETE', `/nights/${nightId}`, group.admin)).status).toBe(204)
    expect(await (await db()).prepare('SELECT COUNT(*) AS n FROM plans WHERE night_id = ?').bind(nightId).first()).toEqual({ n: 0 })
  })

  it('keeps a published plan readable on a past night, for as long as the night is kept', async () => {
    await setNight('starts_at_utc = ?', longPast())
    expect(await published(dan)).toHaveLength(2)
    expect(await see(dan)).toMatchObject({ tablesPublished: true, canPlan: false })
  })

  it('shows no plan for a cancelled night', async () => {
    await patch(sam, { cancel: true })
    expect(await published(dan)).toBeNull()
    expect(await see(dan)).toMatchObject({ status: 'cancelled', tablesPublished: false, yourTable: null })
  })
})
