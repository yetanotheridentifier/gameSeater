import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { API_LIMITS } from './limits.ts'
import { myResponseSchema, saveResponseBodySchema } from './responses.ts'

const gameId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ranked = (...ranks: number[]) => ranks.map((rank, i) => ({ gameId: gameId(i), rank, canTeach: i % 2 === 0 }))

describe('saveResponseBodySchema', () => {
  it.each(['yes', 'maybe', 'no'])('takes %s with a ranked list, or with nothing ranked', attendance => {
    for (const ranking of [ranked(), ranked(1), ranked(1, 2, 3), ranked(3, 1, 2)]) {
      expect(saveResponseBodySchema.parse({ attendance, ranking })).toEqual({ attendance, ranking })
    }
  })

  it.each([
    ['a list that does not start at 1', ranked(2, 3)],
    ['a gap', ranked(1, 3)],
    ['a tie', ranked(1, 1, 2)],
    ['rank 0', ranked(0, 1)],
    ['a rank that is not whole', ranked(1, 1.5)],
    ['the same game twice', [...ranked(1), { gameId: gameId(0), rank: 2, canTeach: false }]],
    ['a game ID that is not one', [{ gameId: 'heat', rank: 1, canTeach: false }]],
    ['no word on teaching', [{ gameId: gameId(0), rank: 1 }]],
    ['an unknown field on a game', [{ ...ranked(1)[0], playerId: gameId(9) }]],
    ['more games than a night holds', ranked(...Array.from({ length: API_LIMITS.suggestionsPerNight + 1 }, (_, i) => i + 1))],
  ])('refuses %s', (_label, ranking) => {
    expect(saveResponseBodySchema.safeParse({ attendance: 'yes', ranking }).success).toBe(false)
  })

  it('takes every game a full night holds', () => {
    const ranking = ranked(...Array.from({ length: API_LIMITS.suggestionsPerNight }, (_, i) => i + 1))
    expect(saveResponseBodySchema.safeParse({ attendance: 'yes', ranking }).success).toBe(true)
  })

  it('takes a ranking with no attendance, for a night still finding a date (FR-DP-3)', () => {
    expect(saveResponseBodySchema.parse({ ranking: ranked(1) })).toEqual({ ranking: ranked(1) })
  })

  it.each([
    ['null attendance', { attendance: null, ranking: [] }],
    ['another attendance', { attendance: 'late', ranking: [] }],
    ['no ranking', { attendance: 'yes' }],
    ['someone else named', { attendance: 'yes', ranking: [], playerId: gameId(1) }],
  ])('refuses %s', (_label, body) => {
    expect(saveResponseBodySchema.safeParse(body).success).toBe(false)
  })

  it('accepts ranks only when, sorted, they are exactly 1 to n', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -1, max: 8 }), { maxLength: 8 }), ranks => {
        const valid = ranks.toSorted((a, b) => a - b).every((rank, i) => rank === i + 1)
        expect(saveResponseBodySchema.safeParse({ attendance: 'yes', ranking: ranked(...ranks) }).success).toBe(valid)
      }),
    )
  })
})

describe('myResponseSchema', () => {
  it('has no attendance for a player who has not replied', () => {
    expect(myResponseSchema.parse({ attendance: null, ranking: [] })).toEqual({ attendance: null, ranking: [] })
  })
})
