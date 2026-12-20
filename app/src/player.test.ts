import { playerIdSchema, playerSecretSchema } from '@gameseater/core'
import { afterEach, describe, expect, it } from 'vitest'
import { clearPlayer, loadPlayer, newCredentials, PLAYER_STORAGE_KEY, savePlayer, type StoredPlayer } from './player.ts'

afterEach(() => localStorage.clear())

const sam: StoredPlayer = {
  id: '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
  secret: '0123456789abcdef0123456789abcdef',
  displayName: 'Sam K',
  registered: true,
}

describe('newCredentials', () => {
  it('makes a UUIDv4 and a 128-bit hex secret the server accepts', () => {
    const { id, secret } = newCredentials()
    expect(playerIdSchema.safeParse(id).success).toBe(true)
    expect(playerSecretSchema.safeParse(secret).success).toBe(true)
  })

  it('never makes the same secret twice', () => {
    const secrets = new Set(Array.from({ length: 200 }, () => newCredentials().secret))
    expect(secrets.size).toBe(200)
  })
})

describe('the stored player', () => {
  it('is read back as saved', () => {
    savePlayer(sam)
    expect(loadPlayer()).toEqual(sam)
  })

  it('is gone once cleared', () => {
    savePlayer(sam)
    clearPlayer()
    expect(loadPlayer()).toBeNull()
  })

  it.each([
    ['nothing stored', null],
    ['text that is not JSON', 'not json'],
    ['a secret of the wrong shape', JSON.stringify({ ...sam, secret: 'short' })],
    ['an ID that is not a UUID', JSON.stringify({ ...sam, id: 'player-1' })],
    ['a name outside the caps', JSON.stringify({ ...sam, displayName: 'S' })],
    ['an unknown field', JSON.stringify({ ...sam, extra: 1 })],
  ])('is null when there is %s', (_label, stored) => {
    if (stored !== null) localStorage.setItem(PLAYER_STORAGE_KEY, stored)
    expect(loadPlayer()).toBeNull()
  })
})
