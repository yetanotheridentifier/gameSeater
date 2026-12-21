/**
 * The group endpoints (FR-GR-1 to 5): create with an owner-issued creation code, preview and join
 * with an invite code, list, read, the admin's changes, and leave. Mounted at the root, so the paths
 * here are the full paths the authorisation matrix names.
 *
 * Codes are 16 random base32 characters (80 bits) and the database keeps only their SHA-256, so a code
 * is found by its hash. A non-member gets 404 for every group path, whether or not the group exists.
 */
import {
  CODE_ALPHABET,
  createGroupBodySchema,
  GROUP_LIMITS,
  groupIdSchema,
  inviteBodySchema,
  updateGroupBodySchema,
  type GroupDetail,
  type GroupSummary,
  type GroupWithCode,
  type InvitePreview,
  type Role,
} from '@gameseater/core'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { parseBody } from './body.ts'
import { hashSecret, requirePlayer, type PlayerVariables } from './identity.ts'
import { rateLimited } from './limits.ts'
import { refuseWithoutTurnstile } from './turnstile.ts'

export type MemberVariables = PlayerVariables & { groupId: string; role: Role }
type GroupsEnv = { Bindings: Env; Variables: MemberVariables }

export const groups = new Hono<GroupsEnv>()

export const now = () => new Date().toISOString()
export const notFound = (c: Context) => c.json({ error: 'not-found' }, 404)

/** A new join code: 16 characters from the 32-letter alphabet. 256 is a multiple of 32, so no bias. */
function newJoinCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(GROUP_LIMITS.codeLength))
  return Array.from(bytes, byte => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('')
}

/**
 * Counts an invite-code check against the client's IP under the `JOIN_LIMIT` binding, so nobody can
 * try codes faster than 10 a minute from one address. True when the check may go ahead.
 */
async function mayTryCode<E extends { Bindings: Env }>(c: Context<E>): Promise<boolean> {
  const { success } = await c.env.JOIN_LIMIT.limit({ key: c.req.header('CF-Connecting-IP') ?? 'unknown' })
  return success
}

/**
 * The group `groupId`, if `code` is its current join code. Found by the code's hash: the code holds
 * 80 random bits, so timing that leaks how much of a hash matched tells a guesser nothing useful.
 */
async function groupByCode(db: D1Database, groupId: string, code: string) {
  return db
    .prepare('SELECT id, name FROM groups WHERE id = ? AND join_code_hash = ?')
    .bind(groupId, await hashSecret(code))
    .first<{ id: string; name: string }>()
}

async function members(db: D1Database, groupId: string) {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.display_name, m.role FROM memberships m JOIN players p ON p.id = m.player_id
       WHERE m.group_id = ? AND m.removed_at IS NULL AND p.deleted_at IS NULL ORDER BY m.joined_at, p.id`,
    )
    .bind(groupId)
    .all<{ id: string; display_name: string; role: Role }>()
  return results.map(row => ({ id: row.id, displayName: row.display_name, role: row.role }))
}

/** The group as `playerId`, a current member, sees it; undefined if they are not one. */
async function groupDetail(db: D1Database, groupId: string, playerId: string): Promise<GroupDetail | undefined> {
  const group = await db
    .prepare(
      `SELECT g.name, g.join_code_set_at, m.role FROM groups g JOIN memberships m ON m.group_id = g.id
       WHERE g.id = ? AND m.player_id = ? AND m.removed_at IS NULL`,
    )
    .bind(groupId, playerId)
    .first<{ name: string; join_code_set_at: string; role: Role }>()
  if (!group) return undefined
  return {
    id: groupId,
    name: group.name,
    role: group.role,
    codeIssuedAt: group.join_code_set_at,
    members: await members(db, groupId),
  }
}

/** Replaces the group's join code, so every link made before stops working, and returns the new one. */
async function rotateJoinCode(db: D1Database, groupId: string): Promise<string> {
  const code = newJoinCode()
  await db
    .prepare('UPDATE groups SET join_code_hash = ?, join_code_set_at = ? WHERE id = ?')
    .bind(await hashSecret(code), now(), groupId)
    .run()
  return code
}

async function withCode(c: Context<GroupsEnv>, groupId: string, status: 200 | 201) {
  const joinCode = await rotateJoinCode(c.env.DB, groupId)
  const group = await groupDetail(c.env.DB, groupId, c.var.player.id)
  if (!group) return notFound(c)
  return c.json({ group, joinCode } satisfies GroupWithCode, status)
}

/** The caller's groups, with member counts and their role in each (S12). */
groups.get('/groups', requirePlayer, async c => {
  const { results } = await c.env.DB.prepare(
    `SELECT g.id, g.name, m.role,
       (SELECT COUNT(*) FROM memberships o WHERE o.group_id = g.id AND o.removed_at IS NULL) AS member_count
     FROM memberships m JOIN groups g ON g.id = m.group_id
     WHERE m.player_id = ? AND m.removed_at IS NULL ORDER BY g.name, g.id`,
  )
    .bind(c.var.player.id)
    .all<{ id: string; name: string; role: Role; member_count: number }>()
  return c.json(
    results.map(row => ({ id: row.id, name: row.name, memberCount: row.member_count, role: row.role })) satisfies
      GroupSummary[],
  )
})

/**
 * Creates a group with a creation code no one has used (FR-GR-1); the caller becomes its admin. The
 * code is marked used in the same transaction that makes the group. A retry by the same player for
 * the same group answers 200 with a fresh join code, since the first one cannot be sent again.
 */
groups.post('/groups', requirePlayer, async c => {
  const body = await parseBody(c, createGroupBodySchema)
  if (!body.ok) return body.response
  const refused = await refuseWithoutTurnstile(c)
  if (refused) return refused

  const { id, name, creationCode } = body.data
  const player = c.var.player.id
  const codeHash = await hashSecret(creationCode)
  const db = c.env.DB
  const code = await db
    .prepare('SELECT used_by, group_id FROM creation_codes WHERE code_hash = ?')
    .bind(codeHash)
    .first<{ used_by: string | null; group_id: string | null }>()
  if (!code) return c.json({ error: 'creation-code' }, 403)
  if (code.used_by !== null) {
    const retry = code.used_by === player && code.group_id === id
    return retry ? withCode(c, id, 200) : c.json({ error: 'creation-code' }, 403)
  }

  const joinCode = newJoinCode()
  const at = now()
  let created: D1Result[]
  try {
    created = await db.batch([
      db
        .prepare('UPDATE creation_codes SET used_at = ?, used_by = ?, group_id = ? WHERE code_hash = ? AND used_at IS NULL')
        .bind(at, player, id, codeHash),
      // Only if the update above took the code for this group, so two requests racing for one code
      // cannot both make a group.
      db
        .prepare(
          `INSERT INTO groups (id, name, join_code_hash, join_code_set_at, created_by, created_at)
           SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS
             (SELECT 1 FROM creation_codes WHERE code_hash = ? AND used_by = ? AND group_id = ?)`,
        )
        .bind(id, name, await hashSecret(joinCode), at, player, at, codeHash, player, id),
      db
        .prepare(
          `INSERT INTO memberships (group_id, player_id, role, joined_at)
           SELECT ?, ?, 'admin', ? WHERE EXISTS (SELECT 1 FROM groups WHERE id = ? AND created_by = ?)`,
        )
        .bind(id, player, at, id, player),
    ])
  } catch {
    // The group ID is already taken, and the whole batch has been rolled back: the code is unspent.
    return c.json({ error: 'id-taken' }, 409)
  }
  if (created[1]?.meta.changes !== 1) return c.json({ error: 'creation-code' }, 403)
  const group = await groupDetail(db, id, player)
  if (!group) return notFound(c)
  return c.json({ group, joinCode } satisfies GroupWithCode, 201)
})

/**
 * What an invite link shows before joining: the group's name and members' names, to anyone holding
 * its current code, identity or not (S4, and the duplicate-name check on S1). A wrong code, an old
 * one or an unknown group all get 404.
 */
groups.post('/groups/invite', async c => {
  if (!(await mayTryCode(c))) return rateLimited(c)
  const body = await parseBody(c, inviteBodySchema)
  if (!body.ok) return body.response
  const { groupId, code } = body.data
  const group = await groupByCode(c.env.DB, groupId, code)
  if (!group) return notFound(c)
  const memberNames = (await members(c.env.DB, groupId)).map(member => member.displayName)
  return c.json({ id: group.id, name: group.name, memberNames } satisfies InvitePreview)
})

/**
 * Joins the caller to the group with its current code (FR-GR-2). A member stays as they are; a
 * removed member, or one who left, comes back as a member.
 */
groups.post('/groups/join', requirePlayer, async c => {
  if (!(await mayTryCode(c))) return rateLimited(c)
  const body = await parseBody(c, inviteBodySchema)
  if (!body.ok) return body.response
  const { groupId, code } = body.data
  const group = await groupByCode(c.env.DB, groupId, code)
  if (!group) return notFound(c)
  await c.env.DB.prepare(
    `INSERT INTO memberships (group_id, player_id, role, joined_at) VALUES (?, ?, 'member', ?)
     ON CONFLICT (group_id, player_id) DO UPDATE SET role = 'member', joined_at = excluded.joined_at, removed_at = NULL
     WHERE removed_at IS NOT NULL`,
  )
    .bind(groupId, c.var.player.id, now())
    .run()
  const detail = await groupDetail(c.env.DB, groupId, c.var.player.id)
  if (!detail) return notFound(c)
  return c.json(detail satisfies GroupDetail)
})

/** Lets the request through only for a current member of the group in the path; anyone else gets 404. */
export const requireMember: MiddlewareHandler<GroupsEnv> = async (c, next) => {
  const groupId = groupIdSchema.safeParse(c.req.param('groupId'))
  if (!groupId.success) return notFound(c)
  const membership = await c.env.DB.prepare(
    'SELECT role FROM memberships WHERE group_id = ? AND player_id = ? AND removed_at IS NULL',
  )
    .bind(groupId.data, c.var.player.id)
    .first<{ role: Role }>()
  if (!membership) return notFound(c)
  c.set('groupId', groupId.data)
  c.set('role', membership.role)
  await next()
}

groups.get('/groups/:groupId', requirePlayer, requireMember, async c => {
  const detail = await groupDetail(c.env.DB, c.var.groupId, c.var.player.id)
  return detail ? c.json(detail satisfies GroupDetail) : notFound(c)
})

/**
 * Takes `playerId` out of the group, unless they are its last admin and others remain, so a group
 * always has an admin. One statement, so two admins leaving at once cannot both get through.
 */
async function removeMembership(db: D1Database, groupId: string, playerId: string): Promise<boolean> {
  const removed = await db
    .prepare(
      `UPDATE memberships SET removed_at = ? WHERE group_id = ? AND player_id = ? AND removed_at IS NULL
       AND NOT (
         role = 'admin'
         AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.group_id = memberships.group_id
           AND o.player_id <> memberships.player_id AND o.removed_at IS NULL AND o.role = 'admin')
         AND EXISTS (SELECT 1 FROM memberships o WHERE o.group_id = memberships.group_id
           AND o.player_id <> memberships.player_id AND o.removed_at IS NULL)
       )`,
    )
    .bind(now(), groupId, playerId)
    .run()
  return removed.meta.changes === 1
}

async function isMember(db: D1Database, groupId: string, playerId: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 FROM memberships WHERE group_id = ? AND player_id = ? AND removed_at IS NULL')
    .bind(groupId, playerId)
    .first()
  return row !== null
}

/**
 * The admin's changes, one at a time (FR-GR-4): rename, rotate the join code, remove a member, make a
 * member admin. A member who is not an admin gets 403; a target who is not a member gets 404.
 */
groups.patch('/groups/:groupId', requirePlayer, requireMember, async c => {
  if (c.var.role !== 'admin') return c.json({ error: 'forbidden' }, 403)
  const body = await parseBody(c, updateGroupBodySchema)
  if (!body.ok) return body.response
  const db = c.env.DB
  const groupId = c.var.groupId
  const change = body.data

  if ('rotateCode' in change) return withCode(c, groupId, 200)
  if ('name' in change) {
    await db.prepare('UPDATE groups SET name = ? WHERE id = ?').bind(change.name, groupId).run()
  } else if ('removeMember' in change) {
    if (!(await isMember(db, groupId, change.removeMember))) return notFound(c)
    if (!(await removeMembership(db, groupId, change.removeMember))) return c.json({ error: 'last-admin' }, 409)
  } else {
    if (!(await isMember(db, groupId, change.makeAdmin))) return notFound(c)
    await db
      .prepare("UPDATE memberships SET role = 'admin' WHERE group_id = ? AND player_id = ? AND removed_at IS NULL")
      .bind(groupId, change.makeAdmin)
      .run()
  }
  const detail = await groupDetail(db, groupId, c.var.player.id)
  return detail ? c.json(detail satisfies GroupDetail) : notFound(c)
})

/** The caller leaves the group (FR-GR-5); the last admin cannot while others remain. */
groups.post('/groups/:groupId/leave', requirePlayer, requireMember, async c => {
  if (!(await removeMembership(c.env.DB, c.var.groupId, c.var.player.id))) return c.json({ error: 'last-admin' }, 409)
  return c.body(null, 204)
})
