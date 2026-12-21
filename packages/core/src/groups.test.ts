import { describe, expect, it } from 'vitest'
import {
  CODE_ALPHABET,
  codeSchema,
  GROUP_LIMITS,
  groupNameSchema,
  inviteLink,
  parseInviteFragment,
  updateGroupBodySchema,
} from './groups.ts'

const GROUP_ID = '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b'

describe('codeSchema', () => {
  it('holds at least 60 random bits', () => {
    expect(CODE_ALPHABET).toHaveLength(32)
    expect(GROUP_LIMITS.codeLength * Math.log2(CODE_ALPHABET.length)).toBeGreaterThanOrEqual(60)
  })

  it('accepts a code typed in capitals, in groups of four, with spaces', () => {
    expect(codeSchema.parse('ABCD-EFGH-2345 67ab')).toBe('abcdefgh234567ab')
  })

  it.each([['abcdefgh234567a'], ['abcdefgh234567abc'], ['abcdefgh2345670b'], ['abcdefgh234567a!'], ['']])(
    'refuses %j',
    code => {
      expect(codeSchema.safeParse(code).success).toBe(false)
    },
  )
})

describe('groupNameSchema', () => {
  it('tidies spaces and keeps the name', () => {
    expect(groupNameSchema.parse('  Thursday   Games ')).toBe('Thursday Games')
    expect(groupNameSchema.parse('Dice & Dragons')).toBe('Dice & Dragons')
  })

  it.each([['T'], ['x'.repeat(41)], ['<b>Games</b>'], ['Games 🎲']])('refuses %j', name => {
    expect(groupNameSchema.safeParse(name).success).toBe(false)
  })
})

describe('updateGroupBodySchema', () => {
  it('takes one change at a time', () => {
    expect(updateGroupBodySchema.safeParse({ rotateCode: true }).success).toBe(true)
    expect(updateGroupBodySchema.safeParse({ makeAdmin: GROUP_ID }).success).toBe(true)
    expect(updateGroupBodySchema.safeParse({ rotateCode: true, makeAdmin: GROUP_ID }).success).toBe(false)
    expect(updateGroupBodySchema.safeParse({}).success).toBe(false)
  })
})

describe('invite links', () => {
  it('carry the group and code in the fragment, and read back', () => {
    const link = inviteLink('https://gameseater.pages.dev', GROUP_ID, 'abcdefgh234567ab')
    expect(link).toBe(`https://gameseater.pages.dev/join#g=${GROUP_ID}&c=abcdefgh234567ab`)
    expect(parseInviteFragment(link.slice(link.indexOf('#')))).toEqual({ groupId: GROUP_ID, code: 'abcdefgh234567ab' })
  })

  it('read nothing from a fragment missing a part or holding a bad code', () => {
    expect(parseInviteFragment(`#g=${GROUP_ID}`)).toBeUndefined()
    expect(parseInviteFragment(`#g=${GROUP_ID}&c=short`)).toBeUndefined()
    expect(parseInviteFragment('')).toBeUndefined()
  })
})
