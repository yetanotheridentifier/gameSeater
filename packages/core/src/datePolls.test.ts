import { describe, expect, it } from 'vitest'
import {
  dateOptionTallies,
  everyOptionPassed,
  pickDateBodySchema,
  replaceDateOptionsBodySchema,
  saveDateAnswersBodySchema,
  type TallyAnswer,
  type TallyGame,
} from './datePolls.ts'
import { createNightBodySchema, DATE_POLL_LIMITS, dateOptionsSchema, updateNightBodySchema } from './nights.ts'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const day = (n: number) => `2027-01-${String(n).padStart(2, '0')}T19:00:00.000Z`
const options = (count: number) => Array.from({ length: count }, (_, i) => ({ id: id(i + 1), startsAt: day(i + 1) }))

describe('dateOptionsSchema', () => {
  it(`takes ${DATE_POLL_LIMITS.optionsMin} to ${DATE_POLL_LIMITS.optionsMax} options`, () => {
    for (let count = DATE_POLL_LIMITS.optionsMin; count <= DATE_POLL_LIMITS.optionsMax; count++) {
      expect(dateOptionsSchema.safeParse(options(count)).success).toBe(true)
    }
  })

  it.each([
    ['no options', options(0)],
    ['one option', options(1)],
    ['more than 8', options(9)],
    ['two options at the same start', [...options(2), { id: id(9), startsAt: day(1) }]],
    ['the same option twice', [...options(2), options(2)[0]]],
    ['a start that is not UTC with milliseconds', [{ id: id(1), startsAt: '2027-01-01T19:00:00Z' }, options(2)[1]]],
    ['an option ID that is not one', [{ id: 'friday', startsAt: day(1) }, options(2)[1]]],
    ['an unknown field', [{ ...options(1)[0], location: 'Home' }, options(2)[1]]],
  ])('refuses %s', (_label, list) => {
    expect(dateOptionsSchema.safeParse(list).success).toBe(false)
  })
})

describe('createNightBodySchema, Find a date', () => {
  const body = { id: id(100), timeZone: 'Europe/London', dateOptions: options(3) }

  it('takes options with no start time, with or without a location', () => {
    expect(createNightBodySchema.parse(body)).toEqual(body)
    expect(createNightBodySchema.parse({ ...body, location: ' The Dice Box ' })).toEqual({ ...body, location: 'The Dice Box' })
  })

  it.each([
    ['a start time as well', { ...body, startsAt: day(9) }],
    ['too few options', { ...body, dateOptions: options(1) }],
    ['no options and no start time', { id: id(100), timeZone: 'Europe/London', location: 'Home' }],
  ])('refuses %s', (_label, sent) => {
    expect(createNightBodySchema.safeParse(sent).success).toBe(false)
  })

  it('still takes a night with a date, which needs a location', () => {
    const dated = { id: id(100), startsAt: day(9), timeZone: 'Europe/London', location: 'Home' }
    expect(createNightBodySchema.parse(dated)).toEqual(dated)
    expect(createNightBodySchema.safeParse({ ...dated, location: undefined }).success).toBe(false)
  })
})

describe('updateNightBodySchema', () => {
  it('takes a location alone, for a night still finding a date', () => {
    expect(updateNightBodySchema.parse({ location: 'Home' })).toEqual({ location: 'Home' })
  })
})

describe('replaceDateOptionsBodySchema', () => {
  it('takes the whole list of options', () => {
    expect(replaceDateOptionsBodySchema.parse({ options: options(2) })).toEqual({ options: options(2) })
  })

  it('refuses a list the night could not hold', () => {
    expect(replaceDateOptionsBodySchema.safeParse({ options: options(1) }).success).toBe(false)
    expect(replaceDateOptionsBodySchema.safeParse({ options: options(9) }).success).toBe(false)
  })
})

describe('saveDateAnswersBodySchema', () => {
  const answers = [
    { optionId: id(1), answer: 'yes' },
    { optionId: id(2), answer: 'maybe' },
    { optionId: id(3), answer: 'no' },
  ]

  it.each([
    ['no answers at all', [], null],
    ['an answer to some options only', answers.slice(0, 1), null],
    ['Best for me on a Yes', answers, id(1)],
    ['Best for me on a Maybe', answers, id(2)],
  ])('takes %s', (_label, list, best) => {
    expect(saveDateAnswersBodySchema.safeParse({ answers: list, best }).success).toBe(true)
  })

  it.each([
    ['two answers to one option', [...answers, { optionId: id(1), answer: 'no' }], null],
    ['Best for me on a No', answers, id(3)],
    ['Best for me on an option not answered', answers, id(4)],
    ['an answer that is not Yes, Maybe or No', [{ optionId: id(1), answer: 'late' }], null],
    ['more answers than a night has options', options(9).map(option => ({ optionId: option.id, answer: 'yes' })), null],
    ['no word on Best for me', answers, undefined],
  ])('refuses %s', (_label, list, best) => {
    expect(saveDateAnswersBodySchema.safeParse({ answers: list, best }).success).toBe(false)
  })

  it('has room for one Best for me only', () => {
    expect(saveDateAnswersBodySchema.safeParse({ answers, best: [id(1), id(2)] }).success).toBe(false)
  })
})

describe('pickDateBodySchema', () => {
  it('takes an option, with or without a location', () => {
    expect(pickDateBodySchema.parse({ optionId: id(1) })).toEqual({ optionId: id(1) })
    expect(pickDateBodySchema.parse({ optionId: id(1), location: 'Home' })).toEqual({ optionId: id(1), location: 'Home' })
  })

  it('refuses a location that is not one', () => {
    expect(pickDateBodySchema.safeParse({ optionId: id(1), location: '<b>' }).success).toBe(false)
  })
})

describe('dateOptionTallies', () => {
  const [ann, ben, cat, dan] = [id(11), id(12), id(13), id(14)]
  const two = options(2)
  const answer = (player: string, option: number, reply: TallyAnswer['answer'], best = false): TallyAnswer => ({
    optionId: id(option),
    playerId: player,
    answer: reply,
    best,
  })
  const game = (suggestedBy: string, preferredPlayers: number, minPlayers: number | null = null): TallyGame => ({
    suggestedBy,
    preferredPlayers,
    minPlayers,
    maxPlayers: null,
  })

  it('counts Yes, Maybe and Best for me per option, with the viewer’s own answers', () => {
    const answers = [answer(ann, 1, 'yes', true), answer(ben, 1, 'maybe', true), answer(cat, 1, 'no'), answer(ann, 2, 'maybe')]
    expect(dateOptionTallies(two, answers, [], ann)).toEqual([
      { id: id(1), startsAt: day(1), yes: 1, maybe: 1, best: 2, enough: false, myAnswer: 'yes', myBest: true },
      { id: id(2), startsAt: day(2), yes: 0, maybe: 1, best: 0, enough: false, myAnswer: 'maybe', myBest: false },
    ])
    expect(dateOptionTallies(two, answers, [], dan).map(({ myAnswer, myBest }) => ({ myAnswer, myBest }))).toEqual([
      { myAnswer: null, myBest: false },
      { myAnswer: null, myBest: false },
    ])
  })

  it('marks no option Enough while no game is suggested', () => {
    const answers = [ann, ben, cat, dan].map(player => answer(player, 1, 'yes'))
    expect(dateOptionTallies(two, answers, [], ann)[0]!.enough).toBe(false)
  })

  it('marks an option Enough when its Yes count reaches the smallest min players of its Yes members’ games', () => {
    // Ann's game takes 3 at least, Ben's 2 at least (one below Best 3, by default).
    const games = [game(ann, 4, 3), game(ben, 3)]
    const oneYes = [answer(ben, 1, 'yes')]
    expect(dateOptionTallies(two, oneYes, games, ann)[0]!.enough).toBe(false)
    const twoYes = [...oneYes, answer(cat, 1, 'yes')]
    expect(dateOptionTallies(two, twoYes, games, ann)[0]!.enough).toBe(true)
  })

  it('counts only the games of members who said Yes to that option', () => {
    // Ben's 2-player game counts only where Ben said Yes; on option 2 only Ann's 3-player game does.
    const games = [game(ann, 4, 3), game(ben, 3)]
    const answers = [
      answer(ann, 1, 'yes'),
      answer(ben, 1, 'yes'),
      answer(ann, 2, 'yes'),
      answer(cat, 2, 'yes'),
      answer(ben, 2, 'maybe'),
    ]
    const [first, second] = dateOptionTallies(two, answers, games, ann)
    expect(first!.enough).toBe(true)
    expect(second!.enough).toBe(false)
  })

  it('marks no option Enough when no one who said Yes to it suggested a game', () => {
    const answers = [answer(cat, 1, 'yes'), answer(dan, 1, 'yes'), answer(ann, 1, 'maybe')]
    expect(dateOptionTallies(two, answers, [game(ann, 2, 2)], ann)[0]!.enough).toBe(false)
  })
})

describe('everyOptionPassed', () => {
  const now = new Date(day(2))

  it('is false while an option is still to come', () => {
    expect(everyOptionPassed([day(1), day(3)], now)).toBe(false)
  })

  it('is true once every option has started', () => {
    expect(everyOptionPassed([day(1), day(2)], now)).toBe(true)
  })
})
