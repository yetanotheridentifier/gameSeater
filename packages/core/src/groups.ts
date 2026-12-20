/**
 * Groups (FR-GR-1 to 5): group names, the owner-issued creation codes and the invite join codes, and
 * the request and answer bodies of the group endpoints. The client and the Worker validate with
 * these same schemas.
 */
import { z } from 'zod'
import { displayNameSchema, playerIdSchema } from './identity.ts'

export const GROUP_LIMITS = Object.freeze({
  /** Shortest group name, in characters. */
  nameMin: 2,
  /** Longest group name, in characters. */
  nameMax: 40,
  /** Longest text read as a group name before it is trimmed. */
  nameInput: 100,
  /**
   * Characters in a creation code and in a join code: base32, 5 bits each, so 16 characters hold 80
   * random bits (the spec asks for at least 60).
   */
  codeLength: 16,
  /** Longest text read as a code before spaces and hyphens are taken out. */
  codeInput: 40,
})

/** The base32 alphabet codes are written in (RFC 4648, lower case): no 0, 1, 8 or 9. */
export const CODE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

const CODE_PATTERN = new RegExp(`^[a-z2-7]{${GROUP_LIMITS.codeLength}}$`)

/**
 * A creation or join code as a person might type or paste it: case does not matter, and spaces and
 * hyphens (the script prints codes in groups of four) are ignored. Parses to the 16 lower-case
 * characters the server hashes.
 */
export const codeSchema = z
  .string()
  .max(GROUP_LIMITS.codeInput)
  .transform(code => code.toLowerCase().replace(/[\s-]/g, ''))
  .refine(code => CODE_PATTERN.test(code), `must be ${GROUP_LIMITS.codeLength} letters and digits 2 to 7`)

/** Letters and digits of any script with their accents, spaces, and `.`, `'`, `’`, `-` and `&`. */
const GROUP_NAME_CHARACTERS = /^[\p{L}\p{M}\p{N} .'’&-]+$/u

/** A group name: tidied like a display name, then 2 to 40 characters from the allowed set. */
export const groupNameSchema = z
  .string()
  .max(GROUP_LIMITS.nameInput)
  .transform(name => name.normalize('NFC').trim().replace(/ +/g, ' '))
  .refine(name => GROUP_NAME_CHARACTERS.test(name), "use letters, digits, spaces and . ' - &")
  .refine(name => {
    const length = [...name].length
    return length >= GROUP_LIMITS.nameMin && length <= GROUP_LIMITS.nameMax
  }, `use ${GROUP_LIMITS.nameMin} to ${GROUP_LIMITS.nameMax} characters`)

/** A group ID: a UUIDv4 the client makes, like a player ID. */
export const groupIdSchema = playerIdSchema

/** `POST /groups`: the client's new group ID, the name, and the owner-issued creation code. */
export const createGroupBodySchema = z.strictObject({
  id: groupIdSchema,
  name: groupNameSchema,
  creationCode: codeSchema,
})
export type CreateGroupBody = z.infer<typeof createGroupBodySchema>

/** `POST /groups/invite` and `POST /groups/join`: the two halves of an invite link's fragment. */
export const inviteBodySchema = z.strictObject({ groupId: groupIdSchema, code: codeSchema })
export type InviteBody = z.infer<typeof inviteBodySchema>

/** `PATCH /groups/:groupId`, admins only: one change at a time (FR-GR-4). */
export const updateGroupBodySchema = z.union([
  z.strictObject({ name: groupNameSchema }),
  z.strictObject({ rotateCode: z.literal(true) }),
  z.strictObject({ removeMember: playerIdSchema }),
  z.strictObject({ makeAdmin: playerIdSchema }),
])
export type UpdateGroupBody = z.infer<typeof updateGroupBodySchema>

export const roleSchema = z.enum(['admin', 'member'])
export type Role = z.infer<typeof roleSchema>

/** One of the caller's groups, as `GET /groups` lists them (S12). */
export const groupSummarySchema = z.strictObject({
  id: groupIdSchema,
  name: groupNameSchema,
  memberCount: z.number().int().nonnegative(),
  role: roleSchema,
})
export type GroupSummary = z.infer<typeof groupSummarySchema>
export const groupListSchema = z.array(groupSummarySchema)

/** What an invite link shows before joining (S4, and the duplicate-name check on S1). */
export const invitePreviewSchema = z.strictObject({
  id: groupIdSchema,
  name: groupNameSchema,
  memberNames: z.array(displayNameSchema),
})
export type InvitePreview = z.infer<typeof invitePreviewSchema>

/** A group as its members see it (S13). Never a code or its hash. */
export const groupDetailSchema = z.strictObject({
  id: groupIdSchema,
  name: groupNameSchema,
  role: roleSchema,
  /** When the current join code was made: a link made before then no longer works. */
  codeIssuedAt: z.string(),
  members: z.array(z.strictObject({ id: playerIdSchema, displayName: displayNameSchema, role: roleSchema })),
})
export type GroupDetail = z.infer<typeof groupDetailSchema>

/**
 * The answer to creating a group or rotating its code: the group, plus the new join code. The only
 * time the server sends a code, since it keeps only the hash.
 */
export const groupWithCodeSchema = z.strictObject({ group: groupDetailSchema, joinCode: codeSchema })
export type GroupWithCode = z.infer<typeof groupWithCodeSchema>

/** The invite link for a group: the code sits after `#`, so it never reaches a server or a Referer. */
export function inviteLink(origin: string, groupId: string, code: string): string {
  return `${origin}/join#g=${encodeURIComponent(groupId)}&c=${encodeURIComponent(code)}`
}

/** The group ID and code an invite link's fragment (`#g=...&c=...`) carries, if both are well formed. */
export function parseInviteFragment(hash: string): InviteBody | undefined {
  const params = new Map<string, string>()
  for (const pair of hash.replace(/^#/, '').split('&')) {
    const [name, value] = pair.split('=', 2)
    if (name && value !== undefined && !params.has(name)) params.set(name, safeDecode(value))
  }
  const parsed = inviteBodySchema.safeParse({ groupId: params.get('g'), code: params.get('c') })
  return parsed.success ? parsed.data : undefined
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return ''
  }
}
