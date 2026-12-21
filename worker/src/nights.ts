/**
 * The night endpoints (FR-GN-1 to 6): create, list, read, edit, cancel and delete a night, and the
 * location type-ahead; and the purge that deletes nights 3 months after they start. Mounted at the
 * root, so the paths here are the full paths the authorisation matrix names.
 *
 * A night is guarded by its group: anyone who is not a current member gets 404 for its path, whether
 * or not the night exists.
 */
import {
  API_LIMITS,
  certainlyPastBefore,
  createNightBodySchema,
  nightIdSchema,
  nightIsPast,
  nightListQuerySchema,
  purgeCutoff,
  typeAheadQuerySchema,
  updateNightBodySchema,
  type NightDetail,
  type NightSummary,
  type Role,
} from '@gameseater/core'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { parseBody } from './body.ts'
import { notFound, now, requireMember, type MemberVariables } from './groups.ts'
import { requirePlayer } from './identity.ts'

/** A night as one member sees it, and whether they manage it: its organiser, or an admin of its group. */
type SeenNight = { night: NightDetail; manages: boolean }
export type NightsEnv = { Bindings: Env; Variables: MemberVariables & SeenNight }

export const nights = new Hono<NightsEnv>()

type SummaryRow = {
  id: string
  group_id: string
  group_name: string
  starts_at_utc: string
  location: string
  status: NightSummary['status']
}

const SUMMARY_COLUMNS = 'n.id, n.group_id, g.name AS group_name, n.starts_at_utc, n.location, n.status'

const summary = (row: SummaryRow): NightSummary => ({
  id: row.id,
  groupId: row.group_id,
  groupName: row.group_name,
  startsAt: row.starts_at_utc,
  location: row.location,
  status: row.status,
})

type SuggestionRow = {
  id: string
  name: string
  preferred_players: number
  min_players: number | null
  max_players: number | null
  suggested_by: string
}

/**
 * The night as `playerId`, a current member of its group, sees it, with its games in the order they
 * were suggested; undefined if they are not a member.
 */
export async function seenNight(db: D1Database, nightId: string, playerId: string): Promise<SeenNight | undefined> {
  const row = await db
    .prepare(
      `SELECT ${SUMMARY_COLUMNS}, n.tz, n.organiser_id, m.role FROM nights n
       JOIN groups g ON g.id = n.group_id
       JOIN memberships m ON m.group_id = n.group_id AND m.player_id = ? AND m.removed_at IS NULL
       WHERE n.id = ?`,
    )
    .bind(playerId, nightId)
    .first<SummaryRow & { tz: string; organiser_id: string; role: Role }>()
  if (!row) return undefined
  const { results: games } = await db
    .prepare(
      `SELECT id, name, preferred_players, min_players, max_players, suggested_by FROM suggestions
       WHERE night_id = ? AND withdrawn_at IS NULL ORDER BY created_at, id`,
    )
    .bind(nightId)
    .all<SuggestionRow>()
  const isAdmin = row.role === 'admin'
  const manages = isAdmin || row.organiser_id === playerId
  const canSuggest =
    row.status === 'open' && !nightIsPast({ startsAt: row.starts_at_utc, timeZone: row.tz }, new Date())
  const night: NightDetail = {
    ...summary(row),
    suggestions: games.map(game => ({
      id: game.id,
      name: game.name,
      preferredPlayers: game.preferred_players,
      minPlayers: game.min_players,
      maxPlayers: game.max_players,
      canEdit: canSuggest && game.suggested_by === playerId,
    })),
    canSuggest,
    canEdit: manages && row.status !== 'cancelled',
    canDelete: isAdmin,
  }
  return { night, manages }
}

/** Answers with the night as it now stands, or 404 if it has just gone. */
export async function answerNight(c: Context<NightsEnv>, nightId: string, status: 200 | 201 = 200) {
  const seen = await seenNight(c.env.DB, nightId, c.var.player.id)
  return seen ? c.json(seen.night satisfies NightDetail, status) : notFound(c)
}

export const invalidQuery = (c: Context) => c.json({ error: 'invalid-query' }, 400)

/**
 * The caller's nights across their groups (S5): upcoming, soonest first, or past, latest first. When a
 * night becomes past depends on midnight in its own zone, which SQLite cannot work out, so the query
 * narrows by start time and `nightIsPast` settles the nights that started in the last two days.
 */
nights.get('/nights', requirePlayer, async c => {
  const which = nightListQuerySchema.safeParse(c.req.query())
  if (!which.success) return invalidQuery(c)
  const at = new Date()
  const past = which.data === 'past'
  const when = past
    ? 'n.starts_at_utc < ? ORDER BY n.starts_at_utc DESC'
    : 'n.starts_at_utc >= ? ORDER BY n.starts_at_utc'
  const { results } = await c.env.DB.prepare(
    `SELECT ${SUMMARY_COLUMNS}, n.tz FROM memberships m
     JOIN groups g ON g.id = m.group_id JOIN nights n ON n.group_id = m.group_id
     WHERE m.player_id = ? AND m.removed_at IS NULL AND ${when}, n.id`,
  )
    .bind(c.var.player.id, past ? at.toISOString() : certainlyPastBefore(at))
    .all<SummaryRow & { tz: string }>()
  const listed = results.filter(row => nightIsPast({ startsAt: row.starts_at_utc, timeZone: row.tz }, at) === past)
  return c.json(listed.map(summary) satisfies NightSummary[])
})

/**
 * Creates a night in the group (FR-GN-1); the caller becomes its organiser. A retry by the same
 * player for the same night answers 200 with the night as it stands.
 */
nights.post('/groups/:groupId/nights', requirePlayer, requireMember, async c => {
  const body = await parseBody(c, createNightBodySchema)
  if (!body.ok) return body.response
  const { id, startsAt, timeZone, location } = body.data
  const at = now()
  if (startsAt <= at) return c.json({ error: 'starts-in-past' }, 400)

  const inserted = await c.env.DB.prepare(
    `INSERT INTO nights (id, group_id, organiser_id, starts_at_utc, tz, location, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
  )
    .bind(id, c.var.groupId, c.var.player.id, startsAt, timeZone, location, at, at)
    .run()
  if (inserted.meta.changes === 1) return answerNight(c, id, 201)

  const own = await c.env.DB.prepare('SELECT 1 FROM nights WHERE id = ? AND group_id = ? AND organiser_id = ?')
    .bind(id, c.var.groupId, c.var.player.id)
    .first()
  return own ? answerNight(c, id) : c.json({ error: 'id-taken' }, 409)
})

/**
 * Locations of the group's own nights that start with `q`, most recent night first, at most 10
 * (FR-GN-2). Case is ignored for ASCII letters, which is how SQLite's `lower` works. Compared with
 * `substr` rather than LIKE, so `%` and `_` in a name mean themselves.
 */
nights.get('/groups/:groupId/locations', requirePlayer, requireMember, async c => {
  const query = typeAheadQuerySchema.safeParse(c.req.query())
  if (!query.success) return invalidQuery(c)
  const { q } = query.data
  const { results } = await c.env.DB.prepare(
    `SELECT location, MAX(starts_at_utc) AS last_used FROM nights
     WHERE group_id = ? AND lower(substr(location, 1, length(?))) = lower(?)
     GROUP BY lower(location) ORDER BY last_used DESC, location LIMIT ?`,
  )
    .bind(c.var.groupId, q, q, API_LIMITS.typeAheadOffers)
    .all<{ location: string }>()
  return c.json(results.map(row => row.location) satisfies string[])
})

/** Lets the request through only for a current member of the night's group; anyone else gets 404. */
export const requireNight: MiddlewareHandler<NightsEnv> = async (c, next) => {
  const nightId = nightIdSchema.safeParse(c.req.param('nightId'))
  const seen = nightId.success ? await seenNight(c.env.DB, nightId.data, c.var.player.id) : undefined
  if (!seen) return notFound(c)
  c.set('night', seen.night)
  c.set('manages', seen.manages)
  await next()
}

nights.get('/nights/:nightId', requirePlayer, requireNight, c => c.json(c.var.night satisfies NightDetail))

/**
 * Edits or cancels the night (FR-GN-4), for its organiser and group admins; another member gets 403.
 * A cancelled night stays, shown as cancelled, and cannot be edited or brought back.
 */
nights.patch('/nights/:nightId', requirePlayer, requireNight, async c => {
  const night = c.var.night
  if (!c.var.manages) return c.json({ error: 'forbidden' }, 403)
  const body = await parseBody(c, updateNightBodySchema)
  if (!body.ok) return body.response
  const change = body.data
  const at = now()

  if ('cancel' in change) {
    await c.env.DB.prepare("UPDATE nights SET status = 'cancelled', updated_at = ? WHERE id = ? AND status <> 'cancelled'")
      .bind(at, night.id)
      .run()
    return answerNight(c, night.id)
  }
  // An unchanged start may have passed: the place can still be corrected during the night.
  if (change.startsAt !== night.startsAt && change.startsAt <= at) return c.json({ error: 'starts-in-past' }, 400)
  const updated = await c.env.DB.prepare(
    "UPDATE nights SET starts_at_utc = ?, location = ?, updated_at = ? WHERE id = ? AND status <> 'cancelled'",
  )
    .bind(change.startsAt, change.location, at, night.id)
    .run()
  if (updated.meta.changes !== 1) return c.json({ error: 'cancelled' }, 409)
  return answerNight(c, night.id)
})

/** Deletes the night for good before its purge, for group admins; the organiser alone gets 403. */
nights.delete('/nights/:nightId', requirePlayer, requireNight, async c => {
  if (!c.var.night.canDelete) return c.json({ error: 'forbidden' }, 403)
  await c.env.DB.prepare('DELETE FROM nights WHERE id = ?').bind(c.var.night.id).run()
  return c.body(null, 204)
})

/**
 * Deletes every night that started 3 calendar months or more before `at` (`purgeCutoff`), whatever
 * its status. Rows in other tables that refer to a night go with it (ON DELETE CASCADE).
 */
export async function purgeNights(db: D1Database, at: Date): Promise<void> {
  await db.prepare('DELETE FROM nights WHERE starts_at_utc <= ?').bind(purgeCutoff(at)).run()
}
