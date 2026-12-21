/**
 * The join codes this device knows, by group. The server keeps only each code's hash, so a member can
 * share the invite link only with a code their device has seen: the one it joined with, or one the
 * server sent when this player created the group or rotated its code. Each is kept in localStorage
 * with the time the server says it was issued, so a code the admin has since replaced is not offered.
 */
import { codeSchema } from '@gameseater/core'

export const INVITE_CODES_KEY = 'gameseater.inviteCodes'

type Known = { code: string; issuedAt: string }

function load(): Record<string, Known> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(INVITE_CODES_KEY) ?? '{}')
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, Known>) : {}
  } catch {
    return {}
  }
}

/** Remembers `code` as the group's code issued at `issuedAt` (the group's `codeIssuedAt`). */
export function rememberCode(groupId: string, code: string, issuedAt: string): void {
  localStorage.setItem(INVITE_CODES_KEY, JSON.stringify({ ...load(), [groupId]: { code, issuedAt } }))
}

/** The code to share for the group, if this device holds the one issued at `codeIssuedAt`. */
export function currentCode(groupId: string, codeIssuedAt: string): string | undefined {
  const known = load()[groupId]
  if (!known || known.issuedAt !== codeIssuedAt) return undefined
  return codeSchema.safeParse(known.code).success ? known.code : undefined
}
