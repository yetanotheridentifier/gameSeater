import type { MyResponse, NightDetail, NightSummary, Planning } from '@gameseater/core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createGroup, join, register, send, type GroupFixture, type Player } from './groupFixtures.ts'
import { startWorker, type TestWorker } from './testWorker.ts'

/**
 * Date polls (FR-DP-1 to 9): a night made with date options instead of a date, answered by members and
 * then picked, against the Worker in the local Workers runtime with a local D1 database. Who may call each
 * endpoint is in the authorisation matrix; these tests pin what each one does.
 */
let worker: TestWorker
/** A group of its own for each test, with `sam` organising and `ann` and `ben` plain members. */
let group: GroupFixture
let sam: Player
let ann: Player
let ben: Player

beforeAll(async () => {
  worker = await startWorker()
})

afterAll(async () => {
  await worker.close()
})

beforeEach(async () => {
  group = await createGroup(worker)
  sam = await memberOf('Sam K')
  ann = await memberOf('Ann L')
  ben = await memberOf('Ben M')
})

async function memberOf(name: string) {
  const player = await register(worker.fetch, name)
  await join(worker.fetch, player, group.groupId, group.joinCode)
  return player
}

async function db() {
  return (await worker.harness.getWorker<Env>().getEnv()).DB
}

const HOUR = 3_600_000
const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString()
const option = (hours: number) => ({ id: crypto.randomUUID(), startsAt: fromNow(hours) })

const get = (player: Player, path: string) => send(worker.fetch, 'GET', path, player)
const read = async (player: Player, nightId: string) => (await (await get(player, `/nights/${nightId}`)).json()) as NightDetail
const list = async (player: Player, query = '') =>
  (await (await get(player, `/nights${query}`)).json()) as NightSummary[]
const putOptions = (player: Player, nightId: string, options: unknown) =>
  send(worker.fetch, 'PUT', `/nights/${nightId}/date-options`, player, { options })
const answer = (player: Player, nightId: string, answers: [string, string][], best: string | null = null) =>
  send(worker.fetch, 'PUT', `/nights/${nightId}/my-date-answers`, player, {
    answers: answers.map(([optionId, reply]) => ({ optionId, answer: reply })),
    best,
  })
const pick = (player: Player, nightId: string, body: unknown) =>
  send(worker.fetch, 'POST', `/nights/${nightId}/pick-date`, player, body)
const suggest = (player: Player, nightId: string, name = 'Wingspan', extra: Record<string, unknown> = {}) =>
  send(worker.fetch, 'POST', `/nights/${nightId}/suggestions`, player, {
    id: crypto.randomUUID(),
    name,
    preferredPlayers: 4,
    ...extra,
  })
const respond = (player: Player, nightId: string, body: unknown) =>
  send(worker.fetch, 'PUT', `/nights/${nightId}/my-response`, player, body)
const patch = (player: Player, nightId: string, body: unknown) =>
  send(worker.fetch, 'PATCH', `/nights/${nightId}`, player, body)

type Poll = { nightId: string; options: { id: string; startsAt: string }[] }

/** A night finding a date, made by `sam`, with options 2, 3 and 4 days from now unless told otherwise. */
async function createPoll(options = [option(48), option(72), option(96)], extra: Record<string, unknown> = {}): Promise<Poll> {
  const nightId = crypto.randomUUID()
  const response = await send(worker.fetch, 'POST', `/groups/${group.groupId}/nights`, sam, {
    id: nightId,
    timeZone: 'Europe/London',
    dateOptions: options,
    ...extra,
  })
  expect(response.status).toBe(201)
  return { nightId, options: options.toSorted((a, b) => a.startsAt.localeCompare(b.startsAt)) }
}

/** Sets an option's start straight in D1, for times the API refuses. */
async function moveOption(optionId: string, startsAt: string) {
  await (await db()).prepare('UPDATE date_options SET starts_at_utc = ? WHERE id = ?').bind(startsAt, optionId).run()
}

describe('POST /groups/:groupId/nights with date options', () => {
  it('makes a night finding a date, with no start, its options soonest first and nothing the caller can do yet', async () => {
    const options = [option(96), option(48)]
    const nightId = crypto.randomUUID()
    const response = await send(worker.fetch, 'POST', `/groups/${group.groupId}/nights`, sam, {
      id: nightId,
      timeZone: 'Europe/London',
      dateOptions: options,
    })
    expect(response.status).toBe(201)
    const night = (await response.json()) as NightDetail
    expect(night).toMatchObject({
      id: nightId,
      status: 'finding_date',
      startsAt: null,
      location: null,
      dateOptionCount: 2,
      myAttendance: null,
      canRespond: false,
      canSuggest: false,
      canEdit: true,
      canPlan: false,
    })
    expect(night.dateOptions).toEqual(
      [options[1]!, options[0]!].map(({ id, startsAt }) => ({
        id,
        startsAt,
        yes: 0,
        maybe: 0,
        best: 0,
        enough: false,
        myAnswer: null,
        myBest: false,
      })),
    )
  })

  it('keeps a location given with the options', async () => {
    const { nightId } = await createPoll(undefined, { location: 'The Dice Box' })
    expect((await read(sam, nightId)).location).toBe('The Dice Box')
  })

  it('refuses an option that has already started', async () => {
    const response = await send(worker.fetch, 'POST', `/groups/${group.groupId}/nights`, sam, {
      id: crypto.randomUUID(),
      timeZone: 'Europe/London',
      dateOptions: [option(48), option(-1)],
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'starts-in-past' })
  })

  it('refuses an option ID another night has', async () => {
    const { options } = await createPoll()
    const response = await send(worker.fetch, 'POST', `/groups/${group.groupId}/nights`, sam, {
      id: crypto.randomUUID(),
      timeZone: 'Europe/London',
      dateOptions: [options[0]!, option(200)],
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'id-taken' })
  })
})

describe('PUT /nights/:nightId/my-date-answers', () => {
  it('saves answers and Best for me, which every member sees as counts and the caller as their own', async () => {
    const { nightId, options } = await createPoll()
    const [first, second, third] = options.map(({ id }) => id) as [string, string, string]
    expect((await answer(ann, nightId, [[first, 'yes'], [second, 'maybe'], [third, 'no']], second)).status).toBe(200)
    const saved = await answer(ben, nightId, [[first, 'yes']], first)
    expect(saved.status).toBe(200)
    const ownView = (await saved.json()) as NightDetail
    expect(ownView.dateOptions.map(({ yes, maybe, best, myAnswer, myBest }) => ({ yes, maybe, best, myAnswer, myBest }))).toEqual([
      { yes: 2, maybe: 0, best: 1, myAnswer: 'yes', myBest: true },
      { yes: 0, maybe: 1, best: 1, myAnswer: null, myBest: false },
      { yes: 0, maybe: 0, best: 0, myAnswer: null, myBest: false },
    ])
    const samView = await read(sam, nightId)
    expect(samView.dateOptions.map(({ yes, myAnswer }) => ({ yes, myAnswer }))).toEqual([
      { yes: 2, myAnswer: null },
      { yes: 0, myAnswer: null },
      { yes: 0, myAnswer: null },
    ])
    expect(JSON.stringify(samView)).not.toContain('Ann L')
  })

  it('replaces all of the caller’s answers, so an option left out is unanswered again', async () => {
    const { nightId, options } = await createPoll()
    await answer(ann, nightId, [[options[0]!.id, 'yes'], [options[1]!.id, 'yes']], options[0]!.id)
    await answer(ann, nightId, [[options[1]!.id, 'no']])
    const night = await read(ann, nightId)
    expect(night.dateOptions.map(({ myAnswer, myBest, best }) => ({ myAnswer, myBest, best }))).toEqual([
      { myAnswer: null, myBest: false, best: 0 },
      { myAnswer: 'no', myBest: false, best: 0 },
      { myAnswer: null, myBest: false, best: 0 },
    ])
  })

  it('refuses Best for me on a No', async () => {
    const { nightId, options } = await createPoll()
    expect((await answer(ann, nightId, [[options[0]!.id, 'no']], options[0]!.id)).status).toBe(400)
  })

  it('refuses an option of another night, and saves none of the answers', async () => {
    const { nightId, options } = await createPoll()
    const other = await createPoll()
    const response = await answer(ann, nightId, [[options[0]!.id, 'yes'], [other.options[0]!.id, 'yes']])
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'option-gone' })
    expect((await read(ann, nightId)).dateOptions[0]!.myAnswer).toBeNull()
  })

  it('refuses a night with a date', async () => {
    const { nightId, options } = await createPoll()
    await pick(sam, nightId, { optionId: options[0]!.id, location: 'Home' })
    const response = await answer(ann, nightId, [[options[1]!.id, 'yes']])
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'not-finding-date' })
  })
})

describe('Enough, per option', () => {
  it('counts the Yes answers against the games of the members who said Yes to that option', async () => {
    const { nightId, options } = await createPoll()
    const [first, second] = options.map(({ id }) => id) as [string, string]
    // Ann's game takes 2 at least; Ben's takes 3.
    await answer(ann, nightId, [[first, 'yes'], [second, 'maybe']])
    await answer(ben, nightId, [[first, 'yes'], [second, 'yes']])
    expect((await suggest(ann, nightId, 'Patchwork', { preferredPlayers: 2, minPlayers: 2 })).status).toBe(201)
    expect((await suggest(ben, nightId, 'Wingspan', { preferredPlayers: 4, minPlayers: 3 })).status).toBe(201)
    await answer(sam, nightId, [[second, 'yes']])
    const [one, two] = (await read(sam, nightId)).dateOptions
    // Option 1: Ann and Ben said Yes, and Ann's game takes 2. Option 2: Ben and Sam, and only Ben's game counts.
    expect(one).toMatchObject({ yes: 2, enough: true })
    expect(two).toMatchObject({ yes: 2, enough: false })
  })
})

describe('suggesting and ranking while the date is open', () => {
  it('lets only a member with a Yes on some option suggest a game', async () => {
    const { nightId, options } = await createPoll()
    const refused = await suggest(ann, nightId)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({ error: 'needs-yes' })
    await answer(ann, nightId, [[options[0]!.id, 'maybe']])
    expect((await read(ann, nightId)).canSuggest).toBe(false)
    expect((await suggest(ann, nightId)).status).toBe(409)
    await answer(ann, nightId, [[options[0]!.id, 'yes']])
    expect((await read(ann, nightId)).canSuggest).toBe(true)
    expect((await suggest(ann, nightId)).status).toBe(201)
  })

  it('keeps a game whose suggester changes away from Yes, and lets them withdraw it', async () => {
    const { nightId, options } = await createPoll()
    await answer(ann, nightId, [[options[0]!.id, 'yes']])
    const gameId = crypto.randomUUID()
    await send(worker.fetch, 'POST', `/nights/${nightId}/suggestions`, ann, { id: gameId, name: 'Heat', preferredPlayers: 4 })
    await answer(ann, nightId, [[options[0]!.id, 'no']])
    const night = await read(ann, nightId)
    expect(night.suggestions.map(({ name, canEdit }) => ({ name, canEdit }))).toEqual([{ name: 'Heat', canEdit: true }])
    const withdrawn = await send(worker.fetch, 'PATCH', `/suggestions/${gameId}`, ann, { withdraw: true })
    expect(withdrawn.status).toBe(200)
  })

  it('lets a member rank only with a Yes or Maybe on some option, and with no attendance', async () => {
    const { nightId, options } = await createPoll()
    await answer(sam, nightId, [[options[0]!.id, 'yes']])
    const gameId = crypto.randomUUID()
    await send(worker.fetch, 'POST', `/nights/${nightId}/suggestions`, sam, { id: gameId, name: 'Heat', preferredPlayers: 4 })
    const ranking = [{ gameId, rank: 1, canTeach: true }]

    const unanswered = await respond(ann, nightId, { ranking })
    expect(unanswered.status).toBe(409)
    expect(await unanswered.json()).toEqual({ error: 'needs-yes-or-maybe' })
    await answer(ann, nightId, [[options[0]!.id, 'no'], [options[1]!.id, 'no']])
    expect((await read(ann, nightId)).canRespond).toBe(false)
    expect((await respond(ann, nightId, { ranking })).status).toBe(409)

    await answer(ann, nightId, [[options[0]!.id, 'maybe']])
    expect((await read(ann, nightId)).canRespond).toBe(true)
    const saved = await respond(ann, nightId, { ranking })
    expect(saved.status).toBe(200)
    expect(((await saved.json()) as NightDetail).suggestions[0]).toMatchObject({ rankedBy: 1, teachers: 0 })
    const mine = (await (await get(ann, `/nights/${nightId}/my-response`)).json()) as MyResponse
    expect(mine).toEqual({ attendance: null, ranking })

    // Back to No everywhere: the ranking is kept but counts for nothing.
    await answer(ann, nightId, [[options[0]!.id, 'no']])
    expect((await read(sam, nightId)).suggestions[0]).toMatchObject({ rankedBy: 0 })
  })

  it('refuses attendance while the date is open, and a ranking without attendance once it has a date', async () => {
    const { nightId, options } = await createPoll()
    await answer(ann, nightId, [[options[0]!.id, 'yes']])
    const early = await respond(ann, nightId, { attendance: 'yes', ranking: [] })
    expect(early.status).toBe(400)
    expect(await early.json()).toEqual({ error: 'invalid-body', fields: ['attendance'] })
    await pick(sam, nightId, { optionId: options[0]!.id, location: 'Home' })
    const late = await respond(ann, nightId, { ranking: [] })
    expect(late.status).toBe(400)
    expect(await late.json()).toEqual({ error: 'invalid-body', fields: ['attendance'] })
  })
})

describe('PUT /nights/:nightId/date-options', () => {
  it('keeps the answers of options kept, drops those of options removed, and adds new ones', async () => {
    const { nightId, options } = await createPoll()
    const [first, second, third] = options as [Poll['options'][0], Poll['options'][0], Poll['options'][0]]
    await answer(ann, nightId, [[first.id, 'yes'], [second.id, 'maybe']], second.id)
    const added = option(120)
    const response = await putOptions(sam, nightId, [first, third, added])
    expect(response.status).toBe(200)
    const night = (await response.json()) as NightDetail
    expect(night.dateOptions.map(({ id }) => id)).toEqual([first.id, third.id, added.id])
    const own = await read(ann, nightId)
    expect(own.dateOptions.map(({ myAnswer, myBest }) => ({ myAnswer, myBest }))).toEqual([
      { myAnswer: 'yes', myBest: false },
      { myAnswer: null, myBest: false },
      { myAnswer: null, myBest: false },
    ])
    const { results } = await (await db())
      .prepare('SELECT option_id FROM date_answers WHERE night_id = ?')
      .bind(nightId)
      .all<{ option_id: string }>()
    expect(results.map(row => row.option_id)).toEqual([first.id])
  })

  it('refuses to change the start of an option already there', async () => {
    const { nightId, options } = await createPoll()
    const response = await putOptions(sam, nightId, [{ ...options[0]!, startsAt: fromNow(300) }, options[1]!])
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'option-changed' })
  })

  it('refuses a new option that has started, but keeps an old one that has', async () => {
    const { nightId, options } = await createPoll()
    expect((await putOptions(sam, nightId, [options[0]!, option(-1)])).status).toBe(400)
    const started = new Date(Date.now() - HOUR).toISOString()
    await moveOption(options[0]!.id, started)
    expect((await putOptions(sam, nightId, [{ ...options[0]!, startsAt: started }, options[1]!])).status).toBe(200)
  })

  it('is for the organiser and admins only', async () => {
    const { nightId, options } = await createPoll()
    expect((await putOptions(ann, nightId, options.slice(0, 2))).status).toBe(403)
    expect((await putOptions(group.admin, nightId, options.slice(0, 2))).status).toBe(200)
  })

  it('refuses a night with a date', async () => {
    const { nightId, options } = await createPoll()
    await pick(sam, nightId, { optionId: options[0]!.id, location: 'Home' })
    const response = await putOptions(sam, nightId, [option(48), option(72)])
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'not-finding-date' })
  })
})

describe('POST /nights/:nightId/pick-date', () => {
  it('gives the night the option’s date, makes each answer to it attendance and deletes the poll', async () => {
    const { nightId, options } = await createPoll()
    const [first, second] = options as [Poll['options'][0], Poll['options'][0]]
    await answer(ann, nightId, [[first.id, 'maybe'], [second.id, 'yes']], second.id)
    await answer(ben, nightId, [[first.id, 'no'], [second.id, 'yes']])
    await answer(sam, nightId, [[second.id, 'yes']])
    const gameId = crypto.randomUUID()
    await send(worker.fetch, 'POST', `/nights/${nightId}/suggestions`, sam, { id: gameId, name: 'Heat', preferredPlayers: 4 })
    // Sam ranks the game, but has not answered the option picked: they start unanswered.
    expect((await respond(sam, nightId, { ranking: [{ gameId, rank: 1, canTeach: false }] })).status).toBe(200)

    const response = await pick(sam, nightId, { optionId: first.id, location: 'The Dice Box' })
    expect(response.status).toBe(200)
    const night = (await response.json()) as NightDetail
    expect(night).toMatchObject({
      status: 'open',
      startsAt: first.startsAt,
      location: 'The Dice Box',
      dateOptionCount: 0,
      dateOptions: [],
      myAttendance: null,
      attendees: [{ displayName: 'Ann L', attendance: 'maybe' }],
      declined: 1,
      canPlan: true,
    })
    expect((await read(ann, nightId)).myAttendance).toBe('maybe')
    expect((await read(ben, nightId)).myAttendance).toBe('no')
    const mine = (await (await get(sam, `/nights/${nightId}/my-response`)).json()) as MyResponse
    expect(mine).toEqual({ attendance: null, ranking: [] })
    const planning = (await (await get(sam, `/nights/${nightId}/plans`)).json()) as Planning
    expect(planning.notReplied).toEqual(['Group Admin', 'Sam K'])

    const database = await db()
    for (const table of ['date_options', 'date_answers']) {
      const left = await database.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE night_id = ?`).bind(nightId).first<{ n: number }>()
      expect(left?.n).toBe(0)
    }
    // Not undoable: the night has no poll left to pick from.
    const again = await pick(sam, nightId, { optionId: second.id })
    expect(again.status).toBe(409)
    expect(await again.json()).toEqual({ error: 'not-finding-date' })
  })

  it('clears the rankings and Can teach ticks of members who did not answer Yes or Maybe, and keeps the rest', async () => {
    const { nightId, options } = await createPoll()
    const [first, second] = options as [Poll['options'][0], Poll['options'][0]]
    const gameId = crypto.randomUUID()
    // Yes and Maybe on the option to be picked; No and unanswered on it, each with a Yes elsewhere to be let rank.
    await answer(ann, nightId, [[first.id, 'yes']])
    await answer(ben, nightId, [[first.id, 'maybe']])
    await answer(group.admin, nightId, [[first.id, 'no'], [second.id, 'yes']])
    await answer(sam, nightId, [[second.id, 'yes']])
    expect((await suggest(sam, nightId, 'Heat', { id: gameId })).status).toBe(201)
    const ranking = { ranking: [{ gameId, rank: 1, canTeach: true }] }
    for (const player of [ann, ben, group.admin, sam]) expect((await respond(player, nightId, ranking)).status).toBe(200)

    expect((await pick(sam, nightId, { optionId: first.id, location: 'Home' })).status).toBe(200)

    const mine = async (player: Player) => ((await (await get(player, `/nights/${nightId}/my-response`)).json()) as MyResponse)
    expect(await mine(ann)).toEqual({ attendance: 'yes', ranking: ranking.ranking })
    expect(await mine(ben)).toEqual({ attendance: 'maybe', ranking: ranking.ranking })
    expect(await mine(group.admin)).toEqual({ attendance: 'no', ranking: [] })
    expect(await mine(sam)).toEqual({ attendance: null, ranking: [] })
    const rows = await (await db()).prepare('SELECT player_id FROM preferences WHERE night_id = ?').bind(nightId).all<{ player_id: string }>()
    expect(rows.results.map(row => row.player_id).sort()).toEqual([ann.id, ben.id].sort())
  })

  it('keeps the night’s location when none is given, and needs one when it has none', async () => {
    const withPlace = await createPoll(undefined, { location: 'The Dice Box' })
    expect(await (await pick(sam, withPlace.nightId, { optionId: withPlace.options[0]!.id })).json()).toMatchObject({
      location: 'The Dice Box',
    })
    const without = await createPoll()
    const response = await pick(sam, without.nightId, { optionId: without.options[0]!.id })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'location-needed' })
  })

  it('refuses an option that has started, or one of another night', async () => {
    const { nightId, options } = await createPoll()
    await moveOption(options[0]!.id, new Date(Date.now() - HOUR).toISOString())
    const started = await pick(sam, nightId, { optionId: options[0]!.id, location: 'Home' })
    expect(started.status).toBe(400)
    expect(await started.json()).toEqual({ error: 'starts-in-past' })
    const other = await createPoll()
    const elsewhere = await pick(sam, nightId, { optionId: other.options[0]!.id, location: 'Home' })
    expect(elsewhere.status).toBe(409)
    expect(await elsewhere.json()).toEqual({ error: 'option-gone' })
  })

  it('is for the organiser and admins only', async () => {
    const { nightId, options } = await createPoll()
    expect((await pick(ann, nightId, { optionId: options[0]!.id, location: 'Home' })).status).toBe(403)
    expect((await pick(group.admin, nightId, { optionId: options[0]!.id, location: 'Home' })).status).toBe(200)
  })
})

describe('PATCH /nights/:nightId while the date is open', () => {
  it('refuses to lock the night, so its tables cannot be planned', async () => {
    const { nightId } = await createPoll()
    const response = await patch(sam, nightId, { locked: true })
    expect(response.status).toBe(409)
    expect((await read(sam, nightId)).status).toBe('finding_date')
    const plan = await send(worker.fetch, 'POST', `/nights/${nightId}/plans`, sam, {
      id: crypto.randomUUID(),
      tables: [],
      publish: false,
    })
    expect(plan.status).toBe(409)
  })

  it('refuses a start time, which only a pick gives, but takes a location', async () => {
    const { nightId } = await createPoll()
    const dated = await patch(sam, nightId, { startsAt: fromNow(48), location: 'Home' })
    expect(dated.status).toBe(409)
    expect(await dated.json()).toEqual({ error: 'finding-date' })
    const placed = await patch(sam, nightId, { location: 'Home' })
    expect(placed.status).toBe(200)
    expect(await placed.json()).toMatchObject({ status: 'finding_date', location: 'Home', startsAt: null })
  })

  it('cancels it as any night, keeping its options', async () => {
    const { nightId } = await createPoll()
    const response = await patch(sam, nightId, { cancel: true })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ status: 'cancelled', startsAt: null, dateOptionCount: 3, canEdit: false })
  })
})

describe('GET /nights with nights finding a date: earliest date and whether I have answered', () => {
  it('sends the earliest option still to come and whether the caller has answered any, and nothing for a dated night', async () => {
    const dated = crypto.randomUUID()
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/nights`, sam, {
      id: dated,
      startsAt: fromNow(60),
      timeZone: 'Europe/London',
      location: 'Home',
    })
    const poll = await createPoll([option(10), option(50), option(200)])
    await moveOption(poll.options[0]!.id, new Date(Date.now() - 30 * HOUR).toISOString())
    const entry = async (player: Player, id: string) => (await list(player)).find(night => night.id === id)!

    expect(await entry(ann, poll.nightId)).toMatchObject({
      earliestOptionAt: poll.options[1]!.startsAt,
      answeredAnyDate: false,
    })
    const datedEntry = await entry(ann, dated)
    expect(datedEntry.earliestOptionAt).toBeUndefined()
    expect(datedEntry.answeredAnyDate).toBeUndefined()

    expect((await answer(ann, poll.nightId, [[poll.options[2]!.id, 'no']])).status).toBe(200)
    expect(await entry(ann, poll.nightId)).toMatchObject({ answeredAnyDate: true })
    expect(await entry(ben, poll.nightId)).toMatchObject({ answeredAnyDate: false })
  })

  it('has no earliest date once every option has passed', async () => {
    const poll = await createPoll([option(10), option(50)])
    for (const { id } of poll.options) await moveOption(id, new Date(Date.now() - 2 * HOUR).toISOString())
    const [entry] = await list(ann, '?to=now')
    expect(entry).toMatchObject({ id: poll.nightId, earliestOptionAt: null })
  })

  it('sends a member of another group nothing of it', async () => {
    const poll = await createPoll()
    const outsider = (await createGroup(worker, 'Other Group')).admin
    expect((await list(outsider)).some(night => night.id === poll.nightId)).toBe(false)
    expect((await list(outsider, '?to=now')).some(night => night.id === poll.nightId)).toBe(false)
  })
})

describe('GET /nights with nights finding a date', () => {
  it('lists one under Upcoming by its earliest option still to come, and under Past once every option has passed', async () => {
    const dated = crypto.randomUUID()
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/nights`, sam, {
      id: dated,
      startsAt: fromNow(60),
      timeZone: 'Europe/London',
      location: 'Home',
    })
    const soon = await createPoll([option(10), option(50), option(200)])
    await moveOption(soon.options[0]!.id, new Date(Date.now() - 30 * HOUR).toISOString())
    const later = await createPoll([option(70), option(80)])
    const upcoming = await list(ann)
    expect(upcoming.map(({ id }) => id)).toEqual([soon.nightId, dated, later.nightId])
    expect(upcoming[0]).toMatchObject({ status: 'finding_date', startsAt: null, dateOptionCount: 3 })

    for (const { id } of later.options) await moveOption(id, new Date(Date.now() - 2 * HOUR).toISOString())
    expect((await list(ann)).map(({ id }) => id)).toEqual([soon.nightId, dated])
    expect((await list(ann, '?to=now')).map(({ id }) => id)).toEqual([later.nightId])
  })
})

describe('the scheduled purge, for nights with no date', () => {
  async function runCronAt(scheduledTime: string) {
    const result = await worker.harness.getWorker<Env>().scheduled({ cron: '17 3 * * *', scheduledTime: new Date(scheduledTime) })
    expect(result.outcome).toBe('ok')
  }

  it('deletes one 3 months after its latest option, and keeps it until then', async () => {
    const { nightId, options } = await createPoll([option(48), option(72)])
    await moveOption(options[0]!.id, '2026-01-01T19:00:00.000Z')
    await moveOption(options[1]!.id, '2026-01-15T03:17:00.000Z')
    const exists = async () =>
      (await (await db()).prepare('SELECT 1 FROM nights WHERE id = ?').bind(nightId).first()) !== null
    await runCronAt('2026-04-15T03:16:59.999Z')
    expect(await exists()).toBe(true)
    await runCronAt('2026-04-15T03:17:00.000Z')
    expect(await exists()).toBe(false)
  })
})

describe('deleting a player', () => {
  it('deletes their date answers', async () => {
    const { nightId, options } = await createPoll()
    await answer(ann, nightId, [[options[0]!.id, 'yes']], options[0]!.id)
    expect((await send(worker.fetch, 'PATCH', `/players/${ann.id}`, ann, { delete: true })).status).toBe(204)
    const left = await (await db())
      .prepare('SELECT COUNT(*) AS n FROM date_answers WHERE player_id = ?')
      .bind(ann.id)
      .first<{ n: number }>()
    expect(left?.n).toBe(0)
  })
})

describe('I can host (FR-DP-10)', () => {
  /** Saves answers with I can host ticked on the options in `hosts`. */
  const offer = (player: Player, nightId: string, answers: [string, string][], hosts: string[]) =>
    send(worker.fetch, 'PUT', `/nights/${nightId}/my-date-answers`, player, {
      answers: answers.map(([optionId, reply]) => ({ optionId, answer: reply, canHost: hosts.includes(optionId) })),
      best: null,
    })
  const hostPoll = () => createPoll(undefined, { hosting: true })

  it('is off on a new poll unless turned on, and says nothing of hosts while off', async () => {
    const { nightId } = await createPoll()
    const night = await read(ann, nightId)
    expect(night.hosting).toBe(false)
    for (const date of night.dateOptions) {
      expect(date).not.toHaveProperty('hosts')
      expect(date).not.toHaveProperty('hostNames')
    }
    expect((await read(ann, (await hostPoll()).nightId)).hosting).toBe(true)
  })

  it('refuses a host tick while the poll has I can host off, and saves none of the answers', async () => {
    const { nightId, options } = await createPoll()
    const response = await offer(ann, nightId, [[options[0]!.id, 'yes']], [options[0]!.id])
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'hosting-off' })
    expect((await read(ann, nightId)).dateOptions[0]!.myAnswer).toBeNull()
  })

  it('refuses a host tick beside a No', async () => {
    const { nightId, options } = await hostPoll()
    expect((await offer(ann, nightId, [[options[0]!.id, 'no']], [options[0]!.id])).status).toBe(400)
  })

  it('gives members counts and their own tick, never names', async () => {
    const { nightId, options } = await hostPoll()
    const [first, second] = options as [Poll['options'][0], Poll['options'][0]]
    expect((await offer(ann, nightId, [[first.id, 'yes'], [second.id, 'maybe']], [first.id, second.id])).status).toBe(200)
    expect((await offer(ben, nightId, [[first.id, 'maybe']], [first.id])).status).toBe(200)

    const response = await get(ann, `/nights/${nightId}`)
    const text = await response.text()
    const night = JSON.parse(text) as NightDetail
    expect(night.dateOptions.slice(0, 2).map(({ hosts, myHost }) => ({ hosts, myHost }))).toEqual([
      { hosts: 2, myHost: true },
      { hosts: 1, myHost: true },
    ])
    for (const date of night.dateOptions) expect(date).not.toHaveProperty('hostNames')
    // The other host's name is nowhere in what a plain member gets, nor their own.
    expect(text).not.toContain('Ben M')
    expect(text).not.toContain('Ann L')
    // Nor in what the answer itself sends back, or the night list.
    const saved = await (await offer(ben, nightId, [[first.id, 'maybe']], [first.id])).text()
    expect(saved).not.toContain('Ann L')
    expect(JSON.stringify(await list(ben))).not.toContain('Ann L')
  })

  it('names the hosts of each date to the organiser and to group admins', async () => {
    const { nightId, options } = await hostPoll()
    const [first] = options as [Poll['options'][0]]
    await offer(ann, nightId, [[first.id, 'yes']], [first.id])
    await offer(ben, nightId, [[first.id, 'maybe']], [first.id])
    for (const manager of [sam, group.admin]) {
      const [date] = (await read(manager, nightId)).dateOptions
      expect(date).toMatchObject({ hosts: 2, myHost: false, hostNames: ['Ann L', 'Ben M'] })
    }
  })

  it('clears a host tick when that date changes to No', async () => {
    const { nightId, options } = await hostPoll()
    const [first] = options as [Poll['options'][0]]
    await offer(ann, nightId, [[first.id, 'yes']], [first.id])
    // The answers are saved whole: a No goes without a tick, so the tick goes.
    expect((await offer(ann, nightId, [[first.id, 'no']], [])).status).toBe(200)
    expect((await read(sam, nightId)).dateOptions[0]).toMatchObject({ hosts: 0, hostNames: [] })
  })

  it('lets the organiser turn it on and off on Edit poll, and turning it off clears every tick', async () => {
    const { nightId, options } = await createPoll()
    const [first] = options as [Poll['options'][0]]
    const on = await patch(sam, nightId, { hosting: true })
    expect(on.status).toBe(200)
    expect(((await on.json()) as NightDetail).hosting).toBe(true)
    await offer(ann, nightId, [[first.id, 'yes']], [first.id])
    expect((await read(sam, nightId)).dateOptions[0]!.hosts).toBe(1)

    const off = await patch(group.admin, nightId, { hosting: false })
    expect(off.status).toBe(200)
    expect(((await off.json()) as NightDetail).hosting).toBe(false)
    const ticks = await (await db())
      .prepare('SELECT COUNT(*) AS n FROM date_answers WHERE night_id = ? AND can_host = 1')
      .bind(nightId)
      .first<{ n: number }>()
    expect(ticks?.n).toBe(0)
    // The answer itself stays.
    expect((await read(ann, nightId)).dateOptions[0]!.myAnswer).toBe('yes')
    // Turned on again, no one is a host until they tick again.
    await patch(sam, nightId, { hosting: true })
    expect((await read(sam, nightId)).dateOptions[0]).toMatchObject({ hosts: 0, hostNames: [] })
  })

  it('is changed only by the organiser and admins, and only while the date is open', async () => {
    const { nightId, options } = await createPoll()
    expect((await patch(ann, nightId, { hosting: true })).status).toBe(403)
    await pick(sam, nightId, { optionId: options[0]!.id, location: 'Home' })
    const late = await patch(sam, nightId, { hosting: true })
    expect(late.status).toBe(409)
    expect(await late.json()).toEqual({ error: 'not-finding-date' })
  })

  it('deletes the host ticks with the other answers when the date is picked', async () => {
    const { nightId, options } = await hostPoll()
    const [first] = options as [Poll['options'][0]]
    await offer(ann, nightId, [[first.id, 'yes']], [first.id])
    expect((await pick(sam, nightId, { optionId: first.id, location: "Ann L's" })).status).toBe(200)
    const left = await (await db())
      .prepare('SELECT COUNT(*) AS n FROM date_answers WHERE night_id = ?')
      .bind(nightId)
      .first<{ n: number }>()
    expect(left?.n).toBe(0)
    const night = await read(sam, nightId)
    expect(night.location).toBe("Ann L's")
    expect(night.dateOptions).toEqual([])
  })
})

describe("moving a night finding a date to another time zone (PATCH { timeZone })", () => {
  /** A poll in London at these UTC times, which are the same on the London clock in winter. */
  const winter = (...starts: string[]) => starts.map(startsAt => ({ id: crypto.randomUUID(), startsAt }))
  const move = (player: Player, nightId: string, timeZone: string) => patch(player, nightId, { timeZone })

  it('keeps each date and time as entered, read in the new zone, and keeps every answer and tick', async () => {
    const options = winter('2099-01-08T19:00:00.000Z', '2099-01-09T19:30:00.000Z', '2099-01-10T14:00:00.000Z')
    const { nightId } = await createPoll(options, { hosting: true })
    const [first, second] = options as [Poll['options'][0], Poll['options'][0]]
    const saved = await send(worker.fetch, 'PUT', `/nights/${nightId}/my-date-answers`, ann, {
      answers: [
        { optionId: first.id, answer: 'yes', canHost: true },
        { optionId: second.id, answer: 'maybe' },
      ],
      best: second.id,
    })
    expect(saved.status).toBe(200)

    const response = await move(group.admin, nightId, 'America/New_York')
    expect(response.status).toBe(200)
    const night = (await response.json()) as NightDetail
    expect(night.timeZone).toBe('America/New_York')
    // 19:00 in New York in January is 00:00 UTC the next day.
    expect(night.dateOptions.map(({ id, startsAt }) => ({ id, startsAt }))).toEqual([
      { id: first.id, startsAt: '2099-01-09T00:00:00.000Z' },
      { id: second.id, startsAt: '2099-01-10T00:30:00.000Z' },
      { id: options[2]!.id, startsAt: '2099-01-10T19:00:00.000Z' },
    ])
    const mine = await read(ann, nightId)
    expect(mine.timeZone).toBe('America/New_York')
    expect(mine.dateOptions.map(({ myAnswer, myBest, myHost }) => ({ myAnswer, myBest, myHost }))).toEqual([
      { myAnswer: 'yes', myBest: false, myHost: true },
      { myAnswer: 'maybe', myBest: true, myHost: false },
      { myAnswer: null, myBest: false, myHost: false },
    ])
  })

  it('moves dates that would pass through each other, such as one hour apart across a one hour change', async () => {
    const options = winter('2099-01-08T18:00:00.000Z', '2099-01-08T19:00:00.000Z')
    const { nightId } = await createPoll(options)
    const response = await move(sam, nightId, 'Europe/Paris')
    expect(response.status).toBe(200)
    const night = (await response.json()) as NightDetail
    expect(night.dateOptions.map(({ startsAt }) => startsAt)).toEqual([
      '2099-01-08T17:00:00.000Z',
      '2099-01-08T18:00:00.000Z',
    ])
  })

  it('refuses, changing nothing, when a date would then be in the past', async () => {
    const options = [option(3), option(72)]
    const { nightId } = await createPoll(options)
    const response = await move(sam, nightId, 'Asia/Tokyo')
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'options-in-past' })
    const night = await read(sam, nightId)
    expect(night.timeZone).toBe('Europe/London')
    expect(night.dateOptions.map(({ startsAt }) => startsAt)).toEqual(options.map(({ startsAt }) => startsAt))
  })

  it('refuses, changing nothing, when two dates would then share a start', async () => {
    // 02:30 does not exist in New York on 8 March 2099, so it reads as 03:30, the other date.
    const options = winter('2099-03-08T02:30:00.000Z', '2099-03-08T03:30:00.000Z')
    const { nightId } = await createPoll(options)
    const response = await move(sam, nightId, 'America/New_York')
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'options-collide' })
    expect((await read(sam, nightId)).timeZone).toBe('Europe/London')
  })

  it('leaves the poll as it is when the zone is the one it has', async () => {
    const { nightId, options } = await createPoll()
    const response = await move(sam, nightId, 'Europe/London')
    expect(response.status).toBe(200)
    expect(((await response.json()) as NightDetail).dateOptions.map(({ startsAt }) => startsAt)).toEqual(
      options.map(({ startsAt }) => startsAt),
    )
  })

  it('is for the organiser and admins, a poll only, and a zone the platform knows', async () => {
    const { nightId, options } = await createPoll()
    expect((await move(ann, nightId, 'Europe/Paris')).status).toBe(403)
    expect((await move(sam, nightId, 'Not/AZone')).status).toBe(400)
    await pick(sam, nightId, { optionId: options[0]!.id, location: 'Home' })
    const late = await move(sam, nightId, 'Europe/Paris')
    expect(late.status).toBe(409)
    expect(await late.json()).toEqual({ error: 'not-finding-date' })
  })
})

describe("the night's time zone on a night finding a date", () => {
  it('is sent in the list and on the night, for a night with a date too', async () => {
    const poll = await createPoll()
    expect((await list(ann)).find(night => night.id === poll.nightId)).toMatchObject({ timeZone: 'Europe/London' })
    expect(await read(ann, poll.nightId)).toMatchObject({ timeZone: 'Europe/London' })

    const dated = crypto.randomUUID()
    await send(worker.fetch, 'POST', `/groups/${group.groupId}/nights`, sam, {
      id: dated,
      startsAt: fromNow(60),
      timeZone: 'Europe/London',
      location: 'Home',
    })
    expect((await list(ann)).find(night => night.id === dated)!.timeZone).toBe('Europe/London')
    expect((await read(ann, dated)).timeZone).toBe('Europe/London')
  })
})
