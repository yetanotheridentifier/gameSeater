/**
 * The night endpoints (FR-GN-1 to 6): create, list, read, edit, cancel and delete a night, and the
 * location type-ahead; and the purge that deletes nights 3 months after they start. A night can be made
 * with date options instead of a date (FR-DP-1); answering and picking them is in datePolls.ts. Mounted
 * at the root, so the paths here are the full paths the authorisation matrix names.
 *
 * A night is guarded by its group: anyone who is not a current member gets 404 for its path, whether
 * or not the night exists.
 */
import {
  API_LIMITS,
  certainlyPastBefore,
  createNightBodySchema,
  dateOptionTallies,
  everyOptionPassed,
  nightIdSchema,
  nightIsPast,
  nightListQuerySchema,
  purgeCutoff,
  typeAheadQuerySchema,
  updateNightBodySchema,
  zonedInputs,
  zonedStart,
  type CreateNightBody,
  type NightDetail,
  type NightSummary,
  type Reply,
  type Role,
} from '@gameseater/core'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { parseBody } from './body.ts'
import { notFound, now, requireMember, type MemberVariables } from './groups.ts'
import { requirePlayer } from './identity.ts'
import { CURRENT_REPLIES, publishedPlan } from './publishedPlan.ts'

/**
 * A night as one member sees it, whether they manage it, as its organiser or an admin of its group, and
 * when it last changed. Its games and plan were read after that. `takesGames`: the night is open, or
 * finding a date with an option to come, so a suggester may still edit or withdraw their game.
 */
type SeenNight = { night: NightDetail; manages: boolean; updatedAt: string; takesGames: boolean }
export type NightsEnv = { Bindings: Env; Variables: MemberVariables & SeenNight }

export const nights = new Hono<NightsEnv>()

type SummaryRow = {
  id: string
  group_id: string
  group_name: string
  starts_at_utc: string | null
  tz: string
  location: string | null
  status: NightSummary['status']
  option_count: number
  my_attendance: Reply | null
}

/** Goes with `OWN_REPLY`, which gives the viewer's own reply. */
const SUMMARY_COLUMNS = `n.id, n.group_id, g.name AS group_name, n.starts_at_utc, n.tz, n.location, n.status,
  (SELECT COUNT(*) FROM date_options o WHERE o.night_id = n.id) AS option_count, own.attendance AS my_attendance`
const OWN_REPLY = 'LEFT JOIN responses own ON own.night_id = n.id AND own.player_id = m.player_id'

const summary = (row: SummaryRow): NightSummary => ({
  id: row.id,
  groupId: row.group_id,
  groupName: row.group_name,
  startsAt: row.starts_at_utc,
  location: row.location,
  status: row.status,
  dateOptionCount: row.option_count,
  myAttendance: row.my_attendance,
  // Every time of the night is written in its zone (NFR-12).
  timeZone: row.tz,
})

/**
 * Replies (`r`, through `CURRENT_REPLIES`) whose ranking counts: a Yes or Maybe, or, while the night is
 * finding a date, a ranking from a member with a Yes or Maybe on some option (FR-DP-3).
 */
export const RANKING_COUNTS = `(r.attendance IN ('yes', 'maybe') OR (r.attendance IS NULL AND n.status = 'finding_date'
  AND EXISTS (SELECT 1 FROM date_answers a WHERE a.night_id = r.night_id AND a.player_id = r.player_id AND a.answer <> 'no')))`

type OptionRow = { id: string; starts_at_utc: string }
type AnswerRow = { option_id: string; player_id: string; answer: Reply; best: number; can_host: number; display_name: string }

type SuggestionRow = {
  id: string
  name: string
  preferred_players: number
  min_players: number | null
  max_players: number | null
  suggested_by: string
  ranked_by: number
  teachers: number
}

type ReplyRow = { display_name: string; attendance: Reply }

/**
 * The night as `playerId`, a current member of its group, sees it, with its games in the order they
 * were suggested; undefined if they are not a member. Of other players' responses it holds the names of
 * those coming, and counts: never a ranking. A teacher must have said Yes (FR-RP-6, FR-TP-5).
 */
export async function seenNight(db: D1Database, nightId: string, playerId: string): Promise<SeenNight | undefined> {
  const row = await db
    .prepare(
      `SELECT ${SUMMARY_COLUMNS}, n.organiser_id, n.updated_at, n.hosting, m.role FROM nights n
       JOIN groups g ON g.id = n.group_id
       JOIN memberships m ON m.group_id = n.group_id AND m.player_id = ? AND m.removed_at IS NULL
       ${OWN_REPLY}
       WHERE n.id = ?`,
    )
    .bind(playerId, nightId)
    .first<SummaryRow & { organiser_id: string; updated_at: string; hosting: number; role: Role }>()
  if (!row) return undefined
  const [gameRows, replyRows, optionRows, answerRows] = await db.batch([
    db
      .prepare(
        `SELECT s.id, s.name, s.preferred_players, s.min_players, s.max_players, s.suggested_by,
           COALESCE(c.ranked_by, 0) AS ranked_by, COALESCE(c.teachers, 0) AS teachers
         FROM suggestions s
         LEFT JOIN (
           SELECT f.suggestion_id, COUNT(*) AS ranked_by, SUM(f.can_teach AND r.attendance = 'yes') AS teachers
           FROM ${CURRENT_REPLIES}
           JOIN preferences f ON f.night_id = r.night_id AND f.player_id = r.player_id
           WHERE r.night_id = ?1 AND ${RANKING_COUNTS} GROUP BY f.suggestion_id
         ) c ON c.suggestion_id = s.id
         WHERE s.night_id = ?1 AND s.withdrawn_at IS NULL ORDER BY s.created_at, s.id`,
      )
      .bind(nightId),
    db
      .prepare(
        `SELECT p.display_name, r.attendance FROM ${CURRENT_REPLIES} JOIN players p ON p.id = r.player_id
         WHERE r.night_id = ? ORDER BY m.joined_at, r.player_id`,
      )
      .bind(nightId),
    db.prepare('SELECT id, starts_at_utc FROM date_options WHERE night_id = ? ORDER BY starts_at_utc').bind(nightId),
    db
      .prepare(
        `SELECT a.option_id, a.player_id, a.answer, a.best, a.can_host, p.display_name FROM date_answers a
         JOIN nights n ON n.id = a.night_id
         JOIN memberships m ON m.group_id = n.group_id AND m.player_id = a.player_id AND m.removed_at IS NULL
         JOIN players p ON p.id = a.player_id
         WHERE a.night_id = ? ORDER BY m.joined_at, a.player_id`,
      )
      .bind(nightId),
  ])
  const games = (gameRows?.results ?? []) as SuggestionRow[]
  const replies = (replyRows?.results ?? []) as ReplyRow[]
  const options = (optionRows?.results ?? []) as OptionRow[]
  const answers = ((answerRows?.results ?? []) as AnswerRow[]).map(answer => ({
    optionId: answer.option_id,
    playerId: answer.player_id,
    answer: answer.answer,
    best: answer.best === 1,
    canHost: answer.can_host === 1,
    displayName: answer.display_name,
  }))
  const coming = (attendance: 'yes' | 'maybe') =>
    replies
      .filter(reply => reply.attendance === attendance)
      .map(reply => ({ displayName: reply.display_name, attendance }))
  const isAdmin = row.role === 'admin'
  const manages = isAdmin || row.organiser_id === playerId
  const at = new Date()
  const past =
    row.starts_at_utc === null
      ? everyOptionPassed(options.map(option => option.starts_at_utc), at)
      : nightIsPast({ startsAt: row.starts_at_utc, timeZone: row.tz }, at)
  const findingDate = row.status === 'finding_date'
  const takesGames = (row.status === 'open' || findingDate) && !past
  // Only a Yes suggests a game (FR-GS-1). While the date is open, "Yes" means a Yes to some option, and
  // ranking needs a Yes or Maybe on some option (FR-DP-3). On a dated night anyone may respond, since a
  // response carries its attendance, and a No holds no ranking (FR-RP-2).
  const mine = answers.filter(answer => answer.playerId === playerId)
  const canRespond = takesGames && (!findingDate || mine.some(answer => answer.answer !== 'no'))
  const canSuggest =
    takesGames && (findingDate ? mine.some(answer => answer.answer === 'yes') : row.my_attendance === 'yes')
  const tables = row.status === 'locked' ? await publishedPlan(db, nightId, playerId) : null
  const tallyGames = games.map(game => ({
    suggestedBy: game.suggested_by,
    preferredPlayers: game.preferred_players,
    minPlayers: game.min_players,
    maxPlayers: game.max_players,
  }))
  const night: NightDetail = {
    ...summary(row),
    attendees: [...coming('yes'), ...coming('maybe')],
    declined: replies.filter(reply => reply.attendance === 'no').length,
    suggestions: games.map(game => ({
      id: game.id,
      name: game.name,
      preferredPlayers: game.preferred_players,
      minPlayers: game.min_players,
      maxPlayers: game.max_players,
      canEdit: takesGames && game.suggested_by === playerId,
      rankedBy: game.ranked_by,
      teachers: game.teachers,
    })),
    canRespond,
    canSuggest,
    dateOptions: findingDate
      ? dateOptionTallies(
          options.map(option => ({ id: option.id, startsAt: option.starts_at_utc })),
          answers,
          tallyGames,
          playerId,
          // Who can host is for whoever picks the date; every other member gets counts (FR-DP-10).
          { hosting: row.hosting === 1, showHosts: manages },
        )
      : [],
    hosting: row.hosting === 1,
    canEdit: manages && row.status !== 'cancelled',
    canDelete: isAdmin,
    canPlan: manages && (row.status === 'open' || row.status === 'locked') && !past,
    tablesPublished: tables !== null,
    yourTable: tables?.find(({ yours }) => yours) ?? null,
  }
  return { night, manages, updatedAt: row.updated_at, takesGames }
}

/** Answers with the night as it now stands, or 404 if it has just gone. */
export async function answerNight(c: Context<NightsEnv>, nightId: string, status: 200 | 201 = 200) {
  const seen = await seenNight(c.env.DB, nightId, c.var.player.id)
  return seen ? c.json(seen.night satisfies NightDetail, status) : notFound(c)
}

/** The night is locked, cancelled or past (`canSuggest`), so its games and responses stay as they are. */
export const nightClosed = (c: Context) => c.json({ error: 'night-closed' }, 409)
export const invalidQuery = (c: Context) => c.json({ error: 'invalid-query' }, 400)

/**
 * The caller's nights across their groups (S5): upcoming, soonest first, or past, latest first. When a
 * night becomes past depends on midnight in its own zone, which SQLite cannot work out, so the query
 * narrows by start time and `nightIsPast` settles the nights that started in the last two days.
 *
 * A night with no date (FR-DP-8) is upcoming while an option is still to come, placed by the soonest of
 * those, and past once every option has started, placed by its latest.
 */
nights.get('/nights', requirePlayer, async c => {
  const which = nightListQuerySchema.safeParse(c.req.query())
  if (!which.success) return invalidQuery(c)
  const at = new Date()
  const past = which.data === 'past'
  const { results } = await c.env.DB.prepare(
    `SELECT ${SUMMARY_COLUMNS},
       (SELECT MIN(o.starts_at_utc) FROM date_options o WHERE o.night_id = n.id AND o.starts_at_utc > ?3) AS next_option,
       (SELECT MAX(o.starts_at_utc) FROM date_options o WHERE o.night_id = n.id) AS last_option,
       EXISTS (SELECT 1 FROM date_answers a WHERE a.night_id = n.id AND a.player_id = m.player_id) AS answered_any
     FROM memberships m
     JOIN groups g ON g.id = m.group_id JOIN nights n ON n.group_id = m.group_id
     ${OWN_REPLY}
     WHERE m.player_id = ?1 AND m.removed_at IS NULL
       AND (n.starts_at_utc IS NULL OR ${past ? 'n.starts_at_utc < ?3' : 'n.starts_at_utc >= ?2'})`,
  )
    .bind(c.var.player.id, certainlyPastBefore(at), at.toISOString())
    .all<SummaryRow & { next_option: string | null; last_option: string | null; answered_any: number }>()
  const placed = results.flatMap(row => {
    const isPast =
      row.starts_at_utc === null
        ? row.next_option === null
        : nightIsPast({ startsAt: row.starts_at_utc, timeZone: row.tz }, at)
    const when = row.starts_at_utc ?? (isPast ? row.last_option : row.next_option) ?? ''
    return isPast === past ? [{ row, when }] : []
  })
  placed.sort((a, b) => (past ? b.when.localeCompare(a.when) : a.when.localeCompare(b.when)) || a.row.id.localeCompare(b.row.id))
  return c.json(
    placed.map(({ row }) =>
      row.starts_at_utc === null
        ? { ...summary(row), earliestOptionAt: row.next_option, answeredAnyDate: row.answered_any === 1 }
        : summary(row),
    ) satisfies NightSummary[],
  )
})

/**
 * Creates a night in the group (FR-GN-1), or one finding a date with its options (FR-DP-1); the caller
 * becomes its organiser. A retry by the same player for the same night answers 200 with the night as it
 * stands.
 */
nights.post('/groups/:groupId/nights', requirePlayer, requireMember, async c => {
  const body = await parseBody(c, createNightBodySchema)
  if (!body.ok) return body.response
  const at = now()
  if ('dateOptions' in body.data) return createFindingDate(c, body.data, at)
  const { id, startsAt, timeZone, location } = body.data
  if (startsAt <= at) return c.json({ error: 'starts-in-past' }, 400)

  const inserted = await c.env.DB.prepare(
    `INSERT INTO nights (id, group_id, organiser_id, starts_at_utc, tz, location, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
  )
    .bind(id, c.var.groupId, c.var.player.id, startsAt, timeZone, location, at, at)
    .run()
  if (inserted.meta.changes === 1) return answerNight(c, id, 201)
  return answerRetry(c, id)
})

/** A night that was not inserted: the caller's own retry, or another night's ID. */
async function answerRetry(c: Context<NightsEnv>, id: string) {
  const own = await c.env.DB.prepare('SELECT 1 FROM nights WHERE id = ? AND group_id = ? AND organiser_id = ?')
    .bind(id, c.var.groupId, c.var.player.id)
    .first()
  return own ? answerNight(c, id) : c.json({ error: 'id-taken' }, 409)
}

/**
 * Creates a night finding a date and its options, in one transaction: the options go in only with the
 * night this request inserted, so a retry adds nothing.
 */
async function createFindingDate(
  c: Context<NightsEnv>,
  { id, timeZone, location, dateOptions, hosting = false }: Extract<CreateNightBody, { dateOptions: unknown }>,
  at: string,
) {
  if (dateOptions.some(option => option.startsAt <= at)) return c.json({ error: 'starts-in-past' }, 400)
  const db = c.env.DB
  const options = JSON.stringify(dateOptions)
  const elsewhere = await db
    .prepare(
      `SELECT 1 FROM date_options WHERE night_id <> ?1
         AND id IN (SELECT json_extract(value, '$.id') FROM json_each(?2))`,
    )
    .bind(id, options)
    .first()
  if (elsewhere) return c.json({ error: 'id-taken' }, 409)

  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO nights (id, group_id, organiser_id, starts_at_utc, tz, location, status, hosting, created_at, updated_at)
         VALUES (?1, ?2, ?3, NULL, ?4, ?5, 'finding_date', ?7, ?6, ?6) ON CONFLICT (id) DO NOTHING`,
      )
      .bind(id, c.var.groupId, c.var.player.id, timeZone, location ?? null, at, hosting ? 1 : 0),
    db
      .prepare(
        `INSERT INTO date_options (id, night_id, starts_at_utc, created_at)
         SELECT json_extract(value, '$.id'), ?1, json_extract(value, '$.startsAt'), ?2 FROM json_each(?3)
         WHERE EXISTS (SELECT 1 FROM nights WHERE id = ?1 AND organiser_id = ?4 AND created_at = ?2)
         ON CONFLICT DO NOTHING`,
      )
      .bind(id, at, options, c.var.player.id),
  ])
  if (inserted?.meta.changes === 1) return answerNight(c, id, 201)
  return answerRetry(c, id)
}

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
  c.set('updatedAt', seen.updatedAt)
  c.set('takesGames', seen.takesGames)
  await next()
}

nights.get('/nights/:nightId', requirePlayer, requireNight, c => c.json(c.var.night satisfies NightDetail))

/**
 * Edits or cancels the night (FR-GN-4), or locks or unlocks it (FR-TP-1), for its organiser and group
 * admins; another member gets 403. A cancelled night stays, shown as cancelled, and cannot be edited or
 * brought back.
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
  if ('locked' in change) return setLocked(c, change.locked, at)
  if ('hosting' in change) return setHosting(c, change.hosting, at)
  if ('timeZone' in change && !('startsAt' in change)) return moveZone(c, change.timeZone, at)
  if (!('startsAt' in change)) {
    const placed = await c.env.DB.prepare(
      "UPDATE nights SET location = ?, updated_at = ? WHERE id = ? AND status <> 'cancelled'",
    )
      .bind(change.location, at, night.id)
      .run()
    return placed.meta.changes === 1 ? answerNight(c, night.id) : c.json({ error: 'cancelled' }, 409)
  }
  // A night finding a date gets its start only by a pick (FR-DP-6).
  if (night.status === 'finding_date') return c.json({ error: 'finding-date' }, 409)
  // An unchanged start may have passed: the place can still be corrected during the night.
  if (change.startsAt !== night.startsAt && change.startsAt <= at) return c.json({ error: 'starts-in-past' }, 400)
  // The zone stays as it was unless the edit names one.
  const updated = await c.env.DB.prepare(
    `UPDATE nights SET starts_at_utc = ?, tz = COALESCE(?, tz), location = ?, updated_at = ?
     WHERE id = ? AND status IN ('open', 'locked')`,
  )
    .bind(change.startsAt, change.timeZone ?? null, change.location, at, night.id)
    .run()
  if (updated.meta.changes !== 1) return c.json({ error: 'cancelled' }, 409)
  return answerNight(c, night.id)
})

/**
 * Moves a night finding a date to another time zone (FR-DP-5). Each option keeps the date and start time
 * it was entered at, read now on the clock of the new zone, so its moment changes; its ID, answers, Best
 * for me and I can host ticks stay with it. Refused if an option would then be in the past or two would
 * share a start. One transaction guarded on the zone and the options being as they were read, so a
 * concurrent move, edit or pick makes it do nothing. The options pass through a placeholder start first,
 * because the table holds each start once and a shifted option may land on another's old one.
 */
async function moveZone(c: Context<NightsEnv>, timeZone: string, at: string) {
  const { night } = c.var
  if (night.status !== 'finding_date') return c.json({ error: 'not-finding-date' }, 409)
  const from = night.timeZone ?? 'UTC'
  if (timeZone === from) return answerNight(c, night.id)
  const moved = night.dateOptions.map(({ id, startsAt }) => {
    const { date, time } = zonedInputs(startsAt, from)
    return { id, from: startsAt, to: zonedStart(date, time, timeZone) ?? startsAt }
  })
  if (moved.some(({ to }) => to <= at)) return c.json({ error: 'options-in-past' }, 409)
  if (new Set(moved.map(({ to }) => to)).size !== moved.length) return c.json({ error: 'options-collide' }, 409)

  const db = c.env.DB
  const options = JSON.stringify(moved)
  // ?1 the night, ?2 the moves as JSON, ?3 the zone it is in, ?4 the zone it goes to, ?5 now. True while
  // the night is finding a date in zone ?3 with exactly the options read, at the starts read.
  const asRead = `EXISTS (SELECT 1 FROM nights WHERE id = ?1 AND status = 'finding_date' AND tz = ?3)
    AND (SELECT COUNT(*) FROM date_options WHERE night_id = ?1) = json_array_length(?2)
    AND (SELECT COUNT(*) FROM json_each(?2) j JOIN date_options o ON o.id = json_extract(j.value, '$.id')
      WHERE o.night_id = ?1 AND o.starts_at_utc = json_extract(j.value, '$.from')) = json_array_length(?2)`
  const [check] = await db.batch([
    db.prepare(`SELECT ${asRead} AS ok`).bind(night.id, options, from),
    db
      .prepare(
        `UPDATE date_options SET starts_at_utc = (
           SELECT '0000-01-01T00:00:00.' || printf('%03d', CAST(j.key AS INTEGER)) || 'Z' FROM json_each(?2) j
           WHERE json_extract(j.value, '$.id') = date_options.id)
         WHERE night_id = ?1 AND ${asRead}`,
      )
      .bind(night.id, options, from),
    db
      .prepare(
        `UPDATE date_options SET starts_at_utc = (
           SELECT json_extract(j.value, '$.to') FROM json_each(?2) j
           WHERE json_extract(j.value, '$.id') = date_options.id)
         WHERE night_id = ?1 AND starts_at_utc LIKE '0000-%'
           AND EXISTS (SELECT 1 FROM nights WHERE id = ?1 AND status = 'finding_date' AND tz = ?3)`,
      )
      .bind(night.id, options, from),
    db
      .prepare(
        `UPDATE nights SET tz = ?4, updated_at = ?5 WHERE id = ?1 AND status = 'finding_date' AND tz = ?3
           AND NOT EXISTS (SELECT 1 FROM date_options WHERE night_id = ?1 AND starts_at_utc LIKE '0000-%')
           AND (SELECT COUNT(*) FROM json_each(?2) j JOIN date_options o ON o.id = json_extract(j.value, '$.id')
             WHERE o.night_id = ?1 AND o.starts_at_utc = json_extract(j.value, '$.to')) = json_array_length(?2)`,
      )
      .bind(night.id, options, from, timeZone, at),
  ])
  const ok = (check?.results[0] as { ok: number } | undefined)?.ok === 1
  return ok ? answerNight(c, night.id) : c.json({ error: 'night-changed' }, 409)
}

/**
 * Turns I can host on or off (FR-DP-10), only while the night is finding a date. Turning it off clears
 * every member's host tick in the same transaction, so a poll turned on again starts with no hosts.
 */
async function setHosting(c: Context<NightsEnv>, hosting: boolean, at: string) {
  const { night } = c.var
  const db = c.env.DB
  const [updated] = await db.batch([
    db
      .prepare("UPDATE nights SET hosting = ?, updated_at = ? WHERE id = ? AND status = 'finding_date'")
      .bind(hosting ? 1 : 0, at, night.id),
    db
      .prepare(
        `UPDATE date_answers SET can_host = 0 WHERE night_id = ?1 AND can_host = 1
           AND EXISTS (SELECT 1 FROM nights WHERE id = ?1 AND status = 'finding_date' AND hosting = 0)`,
      )
      .bind(night.id),
  ])
  if (updated?.meta.changes !== 1) return c.json({ error: 'not-finding-date' }, 409)
  return answerNight(c, night.id)
}

/**
 * Locks or unlocks the night (FR-TP-1), unless it is cancelled or past. Locking stops responses and games
 * changing: each of those writes asks for an open night in its own statement, so none can land after the
 * lock. Unlocking lets them change again, so in the same transaction it retires the night's plans, the
 * published one included: a plan is never shown beside responses it was not made from.
 */
async function setLocked(c: Context<NightsEnv>, locked: boolean, at: string) {
  const { night } = c.var
  if (!night.canPlan) return nightClosed(c)
  const db = c.env.DB
  if (locked) {
    await db
      .prepare("UPDATE nights SET status = 'locked', updated_at = ? WHERE id = ? AND status = 'open'")
      .bind(at, night.id)
      .run()
  } else {
    await db.batch([
      db.prepare("UPDATE nights SET status = 'open', updated_at = ? WHERE id = ? AND status = 'locked'").bind(at, night.id),
      db
        .prepare(
          `UPDATE plans SET retired_at = ?1 WHERE night_id = ?2 AND retired_at IS NULL
             AND EXISTS (SELECT 1 FROM nights n WHERE n.id = ?2 AND n.status = 'open')`,
        )
        .bind(at, night.id),
    ])
  }
  return answerNight(c, night.id)
}

/** Deletes the night for good before its purge, for group admins; the organiser alone gets 403. */
nights.delete('/nights/:nightId', requirePlayer, requireNight, async c => {
  if (!c.var.night.canDelete) return c.json({ error: 'forbidden' }, 403)
  await c.env.DB.prepare('DELETE FROM nights WHERE id = ?').bind(c.var.night.id).run()
  return c.body(null, 204)
})

/**
 * Deletes every night that started 3 calendar months or more before `at` (`purgeCutoff`), whatever
 * its status. A night with no date goes 3 months after its latest date option, or after it was made
 * should it have none. Rows in other tables that refer to a night go with it (ON DELETE CASCADE).
 */
export async function purgeNights(db: D1Database, at: Date): Promise<void> {
  await db
    .prepare(
      `DELETE FROM nights WHERE starts_at_utc <= ?1 OR (starts_at_utc IS NULL
         AND COALESCE((SELECT MAX(o.starts_at_utc) FROM date_options o WHERE o.night_id = nights.id), created_at) <= ?1)`,
    )
    .bind(purgeCutoff(at))
    .run()
}
