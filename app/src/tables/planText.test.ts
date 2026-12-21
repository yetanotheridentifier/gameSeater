import { planInput } from '@gameseater/core'
import { describe, expect, it } from 'vitest'
import { ARK_NOVA, BRASS, CASCADIA, drafted, playerNamed, responses, seat, suggestions } from './fixtures.ts'
import { firstName, moveOptions, ordinal, scoreLine } from './planText.ts'

const input = planInput(responses, suggestions)

describe('ordinal', () => {
  it('names every rank a player can give', () => {
    expect([1, 2, 3, 4, 10, 11, 12, 13, 21, 22, 23, 30].map(ordinal)).toEqual([
      '1st', '2nd', '3rd', '4th', '10th', '11th', '12th', '13th', '21st', '22nd', '23rd', '30th',
    ])
  })
})

describe('firstName', () => {
  it('drops an initial, and nothing else', () => {
    expect(['Dan W', 'Dan', 'Dan W.', 'Mary Ann', 'Big Dan W'].map(firstName)).toEqual([
      'Dan', 'Dan', 'Dan', 'Mary Ann', 'Big Dan',
    ])
  })
})

describe('scoreLine', () => {
  it('counts the picks of those who said Yes, as PlanDraft words it', () => {
    expect(scoreLine(input, drafted)).toBe('4 got their 1st choice, 2 their 2nd.')
  })

  it('counts anyone at a game they did not rank, on their own or after the rest', () => {
    const away = [seat(BRASS, 'Jim B', 'Chris T')]
    expect(scoreLine(input, away)).toBe("1 got their 1st choice, 1 a game they didn't rank.")
    expect(scoreLine(input, [seat(BRASS, 'Chris T')])).toBe("1 got a game they didn't rank.")
  })

  it('says so when nobody who said Yes has a seat', () => {
    expect(scoreLine(input, [])).toBe('Nobody who said Yes has a seat.')
    expect(scoreLine(input, [seat(CASCADIA, 'Ellie M')])).toBe('Nobody who said Yes has a seat.')
  })
})

describe('moveOptions', () => {
  const options = (name: Parameters<typeof playerNamed>[0], tables = drafted) =>
    moveOptions(responses, suggestions, tables, playerNamed(name)).map(({ gameId, text, problem, current }) => ({
      gameId,
      text,
      ...(problem ? { problem } : {}),
      ...(current ? { current } : {}),
    }))

  it('words each move as MovePlayer does: where they are, the other tables, games not running, then no seat', () => {
    expect(options('Dan W')).toEqual([
      { gameId: CASCADIA, text: "Dan's 2nd choice", current: true },
      { gameId: BRASS, text: "Dan's 1st choice · table goes to 5 (max 4)", problem: true },
      { gameId: ARK_NOVA, text: "Dan's 3rd choice · not running, needs a teacher", problem: true },
      { gameId: null, text: 'Leaves Cascadia with 2 players' },
    ])
  })

  it('says what a game that could run still needs, and which was not ranked', () => {
    expect(options('Chris T', [seat(BRASS, 'Jim B')])).toEqual([
      { gameId: null, text: 'Has no seat now', current: true },
      { gameId: BRASS, text: "Chris didn't rank this · table goes to 2 (min 3)", problem: true },
      { gameId: CASCADIA, text: "Chris's 1st choice · not running, needs 1 more player", problem: true },
      { gameId: ARK_NOVA, text: "Chris didn't rank this · not running, needs a teacher", problem: true },
    ])
  })

  it('has nothing against a good move, and says when a table would stop running', () => {
    const tables = [seat(CASCADIA, 'Chris T', 'Dan W'), seat(ARK_NOVA, 'Ellie M')]
    expect(options('Ellie M', tables).slice(1, 2)).toEqual([
      { gameId: CASCADIA, text: "Ellie's 1st choice · table goes to 3" },
    ])
    expect(options('Ellie M', tables).at(-1)).toEqual({ gameId: null, text: 'Ark Nova no longer runs' })
  })
})
