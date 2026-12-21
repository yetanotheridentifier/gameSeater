import { describe, expect, it } from 'vitest'
import { API_LIMITS } from './limits.ts'
import { OPTIMISER_LIMITS } from './optimiser/schema.ts'
import type { OptimiserInput, TwoStageResult } from './optimiser/types.ts'
import { blocksPublishing } from './optimiser/warnings.ts'
import {
  arrangeSeats,
  assessPlan,
  movePlayer,
  planInput,
  planTablesOf,
  publishedPlanSchema,
  samePlan,
  savePlanBodySchema,
  unseatedPlayers,
  type PlanTable,
} from './plans.ts'
import type { NightResponses } from './responses.ts'

/** Table plans (FR-TP-2 to 5): what is saved, and how any plan, solved or edited by hand, is scored and checked. */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [jim, sam, dan, ellie, fran] = [1, 2, 3, 4, 5].map(uuid) as [string, string, string, string, string]
const [brass, cascadia, heat] = [301, 302, 303].map(uuid) as [string, string, string]

/** Best 3, taking 2 to 4, unless it says otherwise. */
const game = (id: string, counts = {}) => ({ id, preferredPlayers: 3, minPlayers: null, maxPlayers: null, ...counts })
const games = [game(brass), game(cascadia, { preferredPlayers: 2, minPlayers: 2, maxPlayers: 2 }), game(heat)]
/** The games in order of choice; one ending `*` can be taught. */
const reply = (playerId: string, attendance: 'yes' | 'maybe', ...choices: string[]): NightResponses[number] => ({
  playerId,
  displayName: 'Any Name',
  attendance,
  ranking: choices.map((choice, i) => ({ gameId: choice.replace(/\*$/, ''), rank: i + 1, canTeach: choice.endsWith('*') })),
})
const responses = [
  reply(jim, 'yes', `${brass}*`, `${cascadia}*`),
  reply(sam, 'yes', cascadia, brass),
  reply(dan, 'yes', brass),
  reply(ellie, 'maybe', `${cascadia}*`, brass),
  reply(fran, 'maybe', heat),
]
const input: OptimiserInput = planInput(responses, games)
const table = (gameId: string, ...playerIds: string[]): PlanTable => ({ gameId, playerIds })
const kinds = (tables: PlanTable[]) => assessPlan(input, tables).warnings.map(({ type }) => type)

describe('the body that saves a plan', () => {
  const body = { id: uuid(900), tables: [table(brass, jim, sam)], publish: false }
  const accepts = (change: object) => savePlanBodySchema.safeParse({ ...body, ...change }).success

  it('is an ID, who sits where, and whether to publish', () => {
    expect(accepts({})).toBe(true)
    expect(accepts({ tables: [] })).toBe(true)
    expect(accepts({ publish: undefined })).toBe(false)
    expect(accepts({ id: 'plan-1' })).toBe(false)
  })

  it('seats nobody twice, at one table or two, and has one table for each game, with somebody at it', () => {
    expect(accepts({ tables: [table(brass, jim, jim)] })).toBe(false)
    expect(accepts({ tables: [table(brass, jim, sam), table(cascadia, sam, dan)] })).toBe(false)
    expect(accepts({ tables: [table(brass, jim), table(brass, sam)] })).toBe(false)
    expect(accepts({ tables: [table(brass)] })).toBe(false)
  })

  it('takes no score, warnings or counts from the client: the server works those out', () => {
    for (const extra of [{ score: 1 }, { warnings: [] }, { published: true }]) expect(accepts(extra)).toBe(false)
    expect(accepts({ tables: [{ ...table(brass, jim), teacher: jim }] })).toBe(false)
  })

  it('caps the tables and the players at each', () => {
    const many = (count: number, from: number) => Array.from({ length: count }, (_, i) => uuid(from + i))
    const tables = (count: number) => many(count, 1000).map((gameId, i) => table(gameId, uuid(5000 + i)))
    expect(accepts({ tables: tables(API_LIMITS.suggestionsPerNight) })).toBe(true)
    expect(accepts({ tables: tables(API_LIMITS.suggestionsPerNight + 1) })).toBe(false)
    expect(accepts({ tables: [table(brass, ...many(OPTIMISER_LIMITS.players, 1))] })).toBe(true)
    expect(accepts({ tables: [table(brass, ...many(OPTIMISER_LIMITS.players + 1, 1))] })).toBe(false)
  })

  it('is well inside the body cap at 30 players and 30 games', () => {
    const tables = Array.from({ length: 30 }, (_, i) => table(uuid(300 + i), uuid(i)))
    expect(JSON.stringify({ ...body, tables }).length).toBeLessThan(API_LIMITS.bodyBytes / 4)
  })
})

describe('planInput', () => {
  it('gives the optimiser the resolved player counts, with the games in the order they were suggested', () => {
    expect(input.games).toEqual([
      { id: brass, createdAt: 0, preferredPlayers: 3, minPlayers: 2, maxPlayers: 4 },
      { id: cascadia, createdAt: 1, preferredPlayers: 2, minPlayers: 2, maxPlayers: 2 },
      { id: heat, createdAt: 2, preferredPlayers: 3, minPlayers: 2, maxPlayers: 4 },
    ])
    expect(input.players[0]).toEqual({ id: jim, attendance: 'yes', ranking: responses[0]!.ranking })
  })
})

describe('planTablesOf', () => {
  it('puts the Maybes at the tables the solver seated them at', () => {
    const score = { rankSum: 0, deviation: 0, unrankedSeats: 0, total: 0 }
    const result: TwoStageResult = {
      status: 'optimal',
      plan: { tables: [table(brass, jim, dan), table(cascadia, sam)], score },
      maybes: { tables: [table(brass, ellie)], unseated: [fran], rankSum: 2 },
      warnings: [],
    }
    expect(planTablesOf(result)).toEqual([table(brass, jim, dan, ellie), table(cascadia, sam)])
  })

  it('is an empty plan, not an error, when there are no games', () => {
    expect(planTablesOf({ status: 'no-games' })).toEqual([])
  })
})

describe('assessPlan', () => {
  it('scores the Yes players as the optimiser does, and has nothing to say of a plan that breaks no rule', () => {
    const { score, warnings } = assessPlan(planInput(responses.slice(0, 3), games), [table(brass, jim, sam, dan)])
    expect(score).toEqual({ rankSum: 4, deviation: 0, unrankedSeats: 0, total: 4 })
    expect(warnings).toEqual([])
  })

  it('counts Yes players only towards the minimum, and everyone towards the maximum (FR-TP-5)', () => {
    expect(assessPlan(input, [table(cascadia, sam, ellie), table(brass, jim, dan)]).warnings).toContainEqual({
      type: 'off-count',
      gameId: cascadia,
      side: 'below-min',
      confirmed: 1,
      min: 2,
    })
    expect(assessPlan(input, [table(cascadia, jim, sam, ellie)]).warnings).toContainEqual({
      type: 'off-count',
      gameId: cascadia,
      side: 'above-max',
      seated: 3,
      max: 2,
    })
  })

  it('does not count a Maybe as the teacher, nor a player who did not rank the game', () => {
    expect(kinds([table(cascadia, sam, ellie)])).toContain('no-teacher')
    expect(assessPlan(input, [table(heat, jim, fran)]).warnings).toContainEqual({ type: 'unranked-seat', gameId: heat, playerId: jim })
  })

  it('names everyone without a seat, a Yes player first; only a table outside its range stops publishing', () => {
    const { warnings } = assessPlan(input, [table(brass, jim, sam)])
    expect(warnings).toEqual([
      { type: 'yes-unseated', playerId: dan },
      { type: 'maybe-unseated', playerId: ellie },
      { type: 'maybe-unseated', playerId: fran },
    ])
    expect(warnings.some(blocksPublishing)).toBe(false)
    expect(unseatedPlayers(input, [table(brass, jim, sam)])).toEqual([dan, ellie, fran])
  })

  it('lists those without a seat in the order they joined, as tables do, whatever their IDs or picks', () => {
    const joined = planInput([fran, dan, ellie, jim, sam].map(id => responses.find(({ playerId }) => playerId === id)!), games)
    expect(unseatedPlayers(joined, [table(brass, jim)])).toEqual([dan, sam, fran, ellie])
  })
})

describe('movePlayer', () => {
  const plan = [table(brass, jim, sam, dan)]

  it('moves a player to a running table, or starts one, in the order the games were suggested', () => {
    const started = movePlayer(input, [table(heat, fran), ...plan], sam, cascadia)
    expect(started).toEqual([table(brass, jim, dan), table(cascadia, sam), table(heat, fran)])
    expect(movePlayer(input, started, dan, cascadia)).toEqual([
      table(brass, jim),
      table(cascadia, sam, dan),
      table(heat, fran),
    ])
  })

  it('takes a player off every table, seats one who had no seat, and closes a table nobody is left at', () => {
    expect(movePlayer(input, plan, dan, null)).toEqual([table(brass, jim, sam)])
    expect(movePlayer(input, plan, ellie, brass)).toEqual([table(brass, jim, sam, dan, ellie)])
    expect(movePlayer(input, [table(cascadia, sam), ...plan.map(t => table(t.gameId, jim, dan))], sam, brass)).toEqual([
      table(brass, jim, sam, dan),
    ])
  })

  it('there and back leaves the same plan', () => {
    const back = movePlayer(input, movePlayer(input, plan, jim, heat), jim, brass)
    expect(samePlan(back, plan)).toBe(true)
    expect(samePlan(movePlayer(input, plan, jim, heat), plan)).toBe(false)
  })
})

describe('arrangeSeats', () => {
  const seat = (name: string, attendance: 'yes' | 'maybe' | null, canTeach = false) => ({ name, attendance, canTeach })
  const names = (seats: ReturnType<typeof seat>[]) =>
    arrangeSeats(seats).map(({ name, teaching }) => (teaching ? `${name} teaching` : name))

  it('puts one teacher first, then the other Yes players, then the Maybes, then anyone who has gone', () => {
    expect(
      names([seat('gone', null), seat('maybe', 'maybe', true), seat('a', 'yes'), seat('b', 'yes', true), seat('c', 'yes', true)]),
    ).toEqual(['b teaching', 'a', 'c', 'maybe', 'gone'])
  })

  it('has no teacher when only a Maybe could teach (FR-TP-5)', () => {
    expect(names([seat('maybe', 'maybe', true), seat('a', 'yes')])).toEqual(['a', 'maybe'])
  })
})

describe('the published plan members see', () => {
  it('drops any field it does not know, so nothing about ranks could pass through it unnoticed', () => {
    const player = { displayName: null, you: false, maybe: false, teaching: false }
    const shown = [{ number: 1, gameName: 'Brass', preferredPlayers: 4, yours: true, players: [player] }]
    const parsed = publishedPlanSchema.parse([{ ...shown[0], score: 3, players: [{ ...player, rank: 1 }] }])
    expect(parsed).toEqual(shown)
    expect(publishedPlanSchema.parse(null)).toBeNull()
  })
})
