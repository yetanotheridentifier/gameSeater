import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { nameKey } from './identity.ts'
import { API_LIMITS } from './limits.ts'
import { OPTIMISER_LIMITS } from './optimiser/schema.ts'
import {
  createSuggestionBodySchema,
  findSuggestion,
  gameNameSchema,
  matchingGameNames,
  PLAYER_COUNT,
  playerRange,
  updateSuggestionBodySchema,
} from './suggestions.ts'

const ID = '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b'

describe('gameNameSchema', () => {
  it.each([
    ['  Brass:   Birmingham ', 'Brass: Birmingham'],
    ['7 Wonders', '7 Wonders'],
    ["Tzolk'in", "Tzolk'in"],
    ['Dungeons & Dragons', 'Dungeons & Dragons'],
    ['Wingspan™', 'Wingspan™'],
    ['Café', 'Café'],
    ['カタン', 'カタン'],
    ['!!!', '!!!'],
  ])('accepts %j as %j', (typed, kept) => {
    expect(gameNameSchema.parse(typed)).toBe(kept)
  })

  it.each([
    ['nothing', ''],
    ['only spaces', '   '],
    ['markup', '<b>Catan</b>'],
    ['a new line', 'Cat\nan'],
    ['an emoji', 'Catan 🎲'],
    ['a zero-width space', 'Cat\u200ban'],
    ['a right-to-left override', 'Cat\u202ean'],
    ['not a string', 42],
  ])('refuses %s', (_label, value) => {
    expect(gameNameSchema.safeParse(value).success).toBe(false)
  })

  it('takes its cap from the text field limit', () => {
    expect(gameNameSchema.safeParse('x'.repeat(API_LIMITS.textFieldMax)).success).toBe(true)
    expect(gameNameSchema.safeParse('x'.repeat(API_LIMITS.textFieldMax + 1)).success).toBe(false)
  })
})

describe('nameKey, for game names', () => {
  it.each([
    ['case', 'Brass: Birmingham', 'brass BIRMINGHAM'],
    ['punctuation', 'Ticket to Ride', 'Ticket-to-Ride!'],
    ['spacing', '7 Wonders', '7Wonders'],
    ['kinds of apostrophe', "Tzolk'in", 'Tzolk’in'],
    ['a trade mark sign', 'Wingspan™', 'Wingspan'],
    ['accents typed as one character or two', 'Caf\u00e9', 'Cafe\u0301'],
    ['case in another alphabet', 'КОЛОНИЗАТОРЫ', 'Колонизаторы'],
    ['spacing in names of punctuation only', '? ?', '??'],
  ])('ignores %s', (_label, one, other) => {
    expect(nameKey(one)).toBe(nameKey(other))
  })

  it('keeps every pair of different names apart, whatever they are written in', () => {
    const names = ['Catan', 'Cafe', 'Café', 'カタン', '卡坦岛', '카탄', 'כתאן', 'कैटन', 'Катан', '!!!', '???', '...', '7', '7 Wonders']
    expect(new Set(names.map(nameKey)).size).toBe(names.length)
  })

  it('is never empty for a name the schema accepts', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme', minLength: 1, maxLength: 20 }), text => {
        const name = gameNameSchema.safeParse(text)
        if (name.success) expect(nameKey(name.data)).not.toBe('')
      }),
    )
  })
})

describe('findSuggestion', () => {
  const games = [
    { id: 'a', name: 'Brass: Birmingham' },
    { id: 'b', name: '???' },
  ]

  it('finds the game whose name matches by key', () => {
    expect(findSuggestion('brass birmingham', games)).toBe(games[0])
    expect(findSuggestion(' ??? ', games)).toBe(games[1])
  })

  it('finds nothing for a new name, an empty one, or the game being edited', () => {
    expect(findSuggestion('!!!', games)).toBeUndefined()
    expect(findSuggestion('  ', games)).toBeUndefined()
    expect(findSuggestion('BRASS Birmingham', games, 'a')).toBeUndefined()
  })
})

describe('matchingGameNames', () => {
  const names = ['Café International', 'Brass: Birmingham', 'Cafe', 'Caf\u00e9', 'Pok\u00e9mon', '???', 'Кафе']

  it.each([
    ['accents, when none are typed', 'cafe', ['Café International', 'Cafe', 'Café']],
    ['accents, when they are typed', 'CAFÉ', ['Café International', 'Cafe', 'Café']],
    ['an accent typed as two characters', 'poke\u0301', ['Pokémon']],
    ['case and punctuation', 'BRASS birm', ['Brass: Birmingham']],
    ['spacing', 'cafeint', ['Café International']],
    ['case in another alphabet', 'КАФ', ['Кафе']],
  ])('ignores %s', (_label, typed, found) => {
    expect(matchingGameNames(typed, names)).toEqual(found)
  })

  it('matches the start of a name only, and a name of punctuation only by its punctuation', () => {
    expect(matchingGameNames('birmingham', names)).toEqual([])
    expect(matchingGameNames('?', names)).toEqual(['???'])
    expect(matchingGameNames('%', names)).toEqual([])
  })

  it('keeps the order it is given, and offers no more than the cap', () => {
    const many = Array.from({ length: API_LIMITS.typeAheadOffers + 5 }, (_, i) => `Game ${i}`)
    expect(matchingGameNames('game', many)).toEqual(many.slice(0, API_LIMITS.typeAheadOffers))
    expect(matchingGameNames('', names)).toEqual(names)
  })
})

describe('playerRange', () => {
  const range = (preferredPlayers: number, minPlayers: number | null = null, maxPlayers: number | null = null) =>
    playerRange({ preferredPlayers, minPlayers, maxPlayers })

  it('follows Best by one either side when neither is set (FR-GS-2)', () => {
    expect(range(4)).toEqual({ min: 3, max: 5 })
  })

  it('never goes below 2, or above the most the optimiser takes', () => {
    expect(range(2)).toEqual({ min: 2, max: 3 })
    expect(range(PLAYER_COUNT.max)).toEqual({ min: PLAYER_COUNT.max - 1, max: PLAYER_COUNT.max })
    expect(PLAYER_COUNT).toEqual({ min: 2, max: OPTIMISER_LIMITS.playersPerGame })
  })

  it('keeps what the suggester set, each on its own', () => {
    expect(range(4, 2)).toEqual({ min: 2, max: 5 })
    expect(range(4, null, 8)).toEqual({ min: 3, max: 8 })
    expect(range(4, 4, 4)).toEqual({ min: 4, max: 4 })
  })
})

describe('request bodies', () => {
  const game = { name: 'Heat', preferredPlayers: 5 }

  it('needs a name and Best, and reads a missing min or max as automatic', () => {
    expect(createSuggestionBodySchema.parse({ id: ID, ...game })).toEqual({
      id: ID,
      ...game,
      minPlayers: null,
      maxPlayers: null,
    })
    expect(createSuggestionBodySchema.safeParse({ id: ID, name: 'Heat' }).success).toBe(false)
    expect(createSuggestionBodySchema.safeParse({ id: ID, preferredPlayers: 5 }).success).toBe(false)
  })

  it('edits with the same fields, or withdraws', () => {
    expect(updateSuggestionBodySchema.parse({ ...game, minPlayers: 4, maxPlayers: null })).toEqual({
      ...game,
      minPlayers: 4,
      maxPlayers: null,
    })
    expect(updateSuggestionBodySchema.parse({ withdraw: true })).toEqual({ withdraw: true })
    expect(updateSuggestionBodySchema.safeParse({ withdraw: false }).success).toBe(false)
    expect(updateSuggestionBodySchema.safeParse({ ...game, withdraw: true }).success).toBe(false)
  })

  it.each([
    ['Best below 2', { preferredPlayers: 1 }],
    ['Best above the cap', { preferredPlayers: PLAYER_COUNT.max + 1 }],
    ['Best that is not a whole number', { preferredPlayers: 3.5 }],
    ['min above Best', { minPlayers: 6 }],
    ['min below 2', { minPlayers: 1 }],
    ['max below Best', { maxPlayers: 4 }],
    ['max above the cap', { maxPlayers: PLAYER_COUNT.max + 1 }],
    ['an unknown field', { suggestedBy: ID }],
  ])('refuses %s', (_label, overrides) => {
    expect(createSuggestionBodySchema.safeParse({ id: ID, ...game, ...overrides }).success).toBe(false)
    expect(updateSuggestionBodySchema.safeParse({ ...game, ...overrides }).success).toBe(false)
  })
})
