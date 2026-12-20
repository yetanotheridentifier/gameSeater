import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  displayNameSchema,
  findDuplicateName,
  IDENTITY_LIMITS,
  nameKey,
  playerIdSchema,
  playerSecretSchema,
  registerPlayerBodySchema,
  updatePlayerBodySchema,
} from './identity.ts'

describe('playerIdSchema', () => {
  it('accepts a lower-case UUIDv4, as crypto.randomUUID makes', () => {
    expect(playerIdSchema.safeParse('3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b').success).toBe(true)
  })

  it.each([
    ['upper case', '3F2A91C4-5B6D-4E7F-8A9B-0C1D2E3F4A5B'],
    ['not version 4', '3f2a91c4-5b6d-1e7f-8a9b-0c1d2e3f4a5b'],
    ['wrong variant', '3f2a91c4-5b6d-4e7f-ca9b-0c1d2e3f4a5b'],
    ['no dashes', '3f2a91c45b6d4e7f8a9b0c1d2e3f4a5b'],
    ['empty', ''],
    ['markup', '<script>alert(1)</script>'],
  ])('refuses %s', (_label, value) => {
    expect(playerIdSchema.safeParse(value).success).toBe(false)
  })
})

describe('playerSecretSchema', () => {
  it('accepts 32 lower-case hex digits: 128 bits', () => {
    expect(IDENTITY_LIMITS.secretHexLength).toBe(32)
    expect(playerSecretSchema.safeParse('0123456789abcdef0123456789abcdef').success).toBe(true)
  })

  it.each([
    ['31 digits', '0123456789abcdef0123456789abcde'],
    ['33 digits', '0123456789abcdef0123456789abcdef0'],
    ['upper case', '0123456789ABCDEF0123456789ABCDEF'],
    ['not hex', '0123456789abcdef0123456789abcdeg'],
  ])('refuses %s', (_label, value) => {
    expect(playerSecretSchema.safeParse(value).success).toBe(false)
  })
})

describe('displayNameSchema', () => {
  it.each([
    ['Sam K', 'Sam K'],
    ['  Sam   K  ', 'Sam K'],
    ['Jo', 'Jo'],
    ["Ciarán O'Neill", "Ciarán O'Neill"],
    ['Anne-Marie', 'Anne-Marie'],
    ['Dr. Who', 'Dr. Who'],
    ['Zoë 2', 'Zoë 2'],
    ['Кира', 'Кира'],
    ['陈 L', '陈 L'],
    ['x'.repeat(24), 'x'.repeat(24)],
  ])('accepts %j as %j', (input, output) => {
    expect(displayNameSchema.parse(input)).toBe(output)
  })

  it('stores the composed form, so the same name typed two ways is one name', () => {
    expect(displayNameSchema.parse('Zoë')).toBe('Zoë')
  })

  it('counts characters, not UTF-16 code units', () => {
    expect(displayNameSchema.safeParse('陈'.repeat(24)).success).toBe(true)
    expect(displayNameSchema.safeParse('é'.repeat(24)).success).toBe(true)
  })

  it.each([
    ['one character', 'S'],
    ['only spaces', '   '],
    ['25 characters', 'x'.repeat(25)],
    ['markup', '<b>Sam</b>'],
    ['a control character', 'Sam\u0000K'],
    ['a new line', 'Sam\nK'],
    ['an emoji', 'Sam 🎲'],
    ['a zero-width space', 'Sam​K'],
    ['a right-to-left override', 'Sam‮K'],
    ['not a string', 42],
  ])('refuses %s', (_label, value) => {
    expect(displayNameSchema.safeParse(value).success).toBe(false)
  })

  it('never yields a name outside the caps, whatever it is given', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme', maxLength: 40 }), input => {
        const result = displayNameSchema.safeParse(input)
        if (!result.success) return
        const length = [...result.data].length
        expect(length).toBeGreaterThanOrEqual(IDENTITY_LIMITS.displayNameMin)
        expect(length).toBeLessThanOrEqual(IDENTITY_LIMITS.displayNameMax)
        expect(result.data).toBe(result.data.trim())
        expect(result.data).not.toMatch(/[<>&"\p{C}]/u)
      }),
    )
  })
})

describe('request bodies', () => {
  it('registers with a display name and nothing else', () => {
    expect(registerPlayerBodySchema.parse({ displayName: ' Sam K ' })).toEqual({ displayName: 'Sam K' })
    expect(registerPlayerBodySchema.safeParse({ displayName: 'Sam K', secret: 'x' }).success).toBe(false)
    expect(registerPlayerBodySchema.safeParse({}).success).toBe(false)
  })

  it('updates with a new display name, or a request to delete', () => {
    expect(updatePlayerBodySchema.parse({ displayName: 'Sam K' })).toEqual({ displayName: 'Sam K' })
    expect(updatePlayerBodySchema.parse({ delete: true })).toEqual({ delete: true })
  })

  it.each([
    ['nothing', {}],
    ['both at once', { displayName: 'Sam K', delete: true }],
    ['delete false', { delete: false }],
    ['an unknown field', { displayName: 'Sam K', id: 'x' }],
    ['not an object', 'Sam K'],
  ])('refuses an update with %s', (_label, body) => {
    expect(updatePlayerBodySchema.safeParse(body).success).toBe(false)
  })
})

describe('nameKey', () => {
  it.each([
    ['Sam K', 'samk'],
    ['sam k', 'samk'],
    ['Sam K.', 'samk'],
    ['  SAM   k ', 'samk'],
    ["O'Neill", 'oneill'],
    ['Ticket to Ride', 'tickettoride'],
    ['Ticket-to-Ride!', 'tickettoride'],
  ])('keys %j as %j', (name, key) => {
    expect(nameKey(name)).toBe(key)
  })

  it('treats composed and decomposed letters as the same', () => {
    expect(nameKey('Zoë')).toBe(nameKey('Zoë'))
  })

  it('keeps letters that differ apart', () => {
    expect(nameKey('Sam K')).not.toBe(nameKey('Sam J'))
  })
})

describe('findDuplicateName', () => {
  it('finds the name that matches by name key, as it is written', () => {
    expect(findDuplicateName('sam k', ['Jim B', 'Sam K.'])).toBe('Sam K.')
  })

  it('finds no match among different names', () => {
    expect(findDuplicateName('Sam K', ['Sam J', 'Samuel K'])).toBeUndefined()
    expect(findDuplicateName('Sam K', [])).toBeUndefined()
  })
})
