import { describe, expect, it } from 'vitest'
import { API_LIMITS } from './limits.ts'

describe('API_LIMITS', () => {
  it('holds the caps the spec sets: 16 KB bodies, 30 suggestions a night, 200-character fields, 10 offers', () => {
    expect(API_LIMITS).toEqual({
      bodyBytes: 16_384,
      suggestionsPerNight: 30,
      textFieldMax: 200,
      typeAheadOffers: 10,
      gameNamesSearched: 1000,
    })
  })

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(API_LIMITS)).toBe(true)
  })
})
