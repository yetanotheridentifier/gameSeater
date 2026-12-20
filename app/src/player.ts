/**
 * This device's player (FR-ID-2): the ID and secret made here on first launch, the display name, and
 * whether the server has confirmed the registration. Kept in localStorage, the one place the secret
 * is stored on the device.
 */
import { displayNameSchema, IDENTITY_LIMITS, playerIdSchema, playerSecretSchema } from '@gameseater/core'
import type { Credentials } from './api.ts'

export const PLAYER_STORAGE_KEY = 'gameseater.player'

export type StoredPlayer = Credentials & {
  displayName: string
  /** False until the server has answered the registration: a retry reuses the same ID and secret. */
  registered: boolean
}

/** A new random player ID (UUIDv4) and 128-bit device secret. */
export function newCredentials(): Credentials {
  const bytes = crypto.getRandomValues(new Uint8Array(IDENTITY_LIMITS.secretHexLength / 2))
  return { id: crypto.randomUUID(), secret: Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('') }
}

const KEYS = ['displayName', 'id', 'registered', 'secret']

/** The stored player, or null if there is none or what is stored is not a valid player. */
export function loadPlayer(): StoredPlayer | null {
  let value: unknown
  try {
    value = JSON.parse(localStorage.getItem(PLAYER_STORAGE_KEY) ?? 'null')
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const fields = value as Record<string, unknown>
  if (Object.keys(fields).sort().join() !== KEYS.join()) return null
  const id = playerIdSchema.safeParse(fields.id)
  const secret = playerSecretSchema.safeParse(fields.secret)
  const displayName = displayNameSchema.safeParse(fields.displayName)
  if (!id.success || !secret.success || !displayName.success || typeof fields.registered !== 'boolean') return null
  return { id: id.data, secret: secret.data, displayName: displayName.data, registered: fields.registered }
}

export function savePlayer(player: StoredPlayer): void {
  localStorage.setItem(PLAYER_STORAGE_KEY, JSON.stringify(player))
}

export function clearPlayer(): void {
  localStorage.removeItem(PLAYER_STORAGE_KEY)
}
