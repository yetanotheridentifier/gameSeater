/**
 * The date poll endpoints (FR-DP-2, FR-DP-5, FR-DP-6, FR-DP-10): change a night's date options, answer
 * them, with I can host where the poll takes it, and pick one. A night is made with its options in
 * nights.ts, and shown with their tally there. Mounted at the root, so the paths here are the full paths
 * the authorisation matrix names.
 *
 * Each is guarded by the night's group, as every night endpoint is: a non-member gets 404. Changing the
 * options and picking are for the night's organiser and group admins; another member gets 403.
 */
import { pickDateBodySchema, replaceDateOptionsBodySchema, saveDateAnswersBodySchema } from '@gameseater/core'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { parseBody } from './body.ts'
import { now } from './groups.ts'
import { requirePlayer } from './identity.ts'
import { answerNight, nightClosed, requireNight, type NightsEnv } from './nights.ts'

export const datePolls = new Hono<NightsEnv>()

const notFindingDate = (c: Context) => c.json({ error: 'not-finding-date' }, 409)
const optionGone = (c: Context) => c.json({ error: 'option-gone' }, 409)
const nightChanged = (c: Context) => c.json({ error: 'night-changed' }, 409)

/** Lets the request through only while the night is finding a date. */
const requireFindingDate: MiddlewareHandler<NightsEnv> = async (c, next) => {
  if (c.var.night.status !== 'finding_date') return notFindingDate(c)
  await next()
}

/** For the night's organiser and its group's admins; another member can see the night, so is told 403. */
const requireManager: MiddlewareHandler<NightsEnv> = async (c, next) => {
  if (!c.var.manages) return c.json({ error: 'forbidden' }, 403)
  await next()
}

/** The night ?1 is still finding a date. */
const FINDING_DATE = "EXISTS (SELECT 1 FROM nights n WHERE n.id = ?1 AND n.status = 'finding_date')"

/**
 * Replaces the night's options (FR-DP-5). An option kept keeps its start and its answers; one left out
 * goes, with its answers and any Best for me on it; a new one must be in the future. In one transaction,
 * which does nothing once the night has stopped finding a date.
 */
datePolls.put(
  '/nights/:nightId/date-options',
  requirePlayer,
  requireNight,
  requireManager,
  requireFindingDate,
  async c => {
    const body = await parseBody(c, replaceDateOptionsBodySchema)
    if (!body.ok) return body.response
    const { night } = c.var
    const db = c.env.DB
    const at = now()
    const kept = new Map(night.dateOptions.map(option => [option.id, option.startsAt]))
    for (const option of body.data.options) {
      const before = kept.get(option.id)
      if (before !== undefined && before !== option.startsAt) return c.json({ error: 'option-changed' }, 400)
      if (before === undefined && option.startsAt <= at) return c.json({ error: 'starts-in-past' }, 400)
    }
    const options = JSON.stringify(body.data.options)
    const elsewhere = await db
      .prepare(
        `SELECT 1 FROM date_options WHERE night_id <> ?1
           AND id IN (SELECT json_extract(value, '$.id') FROM json_each(?2))`,
      )
      .bind(night.id, options)
      .first()
    if (elsewhere) return c.json({ error: 'id-taken' }, 409)

    const [check] = await db.batch([
      db.prepare(`SELECT ${FINDING_DATE} AS ok`).bind(night.id),
      db
        .prepare(
          `DELETE FROM date_options WHERE night_id = ?1 AND ${FINDING_DATE}
             AND id NOT IN (SELECT json_extract(value, '$.id') FROM json_each(?2))`,
        )
        .bind(night.id, options),
      db
        .prepare(
          `INSERT INTO date_options (id, night_id, starts_at_utc, created_at)
           SELECT json_extract(value, '$.id'), ?1, json_extract(value, '$.startsAt'), ?3 FROM json_each(?2)
           WHERE ${FINDING_DATE}
           ON CONFLICT DO NOTHING`,
        )
        .bind(night.id, options, at),
    ])
    const ok = (check?.results[0] as { ok: number } | undefined)?.ok === 1
    return ok ? answerNight(c, night.id) : notFindingDate(c)
  },
)

/**
 * Saves all of the caller's answers in place of the ones before (FR-DP-2), and answers with the night.
 * One transaction, which does nothing if the night has stopped finding a date or an option answered has
 * gone, so the answers are saved entirely or not at all.
 */
datePolls.put('/nights/:nightId/my-date-answers', requirePlayer, requireNight, requireFindingDate, async c => {
  const body = await parseBody(c, saveDateAnswersBodySchema)
  if (!body.ok) return body.response
  const { night, player } = c.var
  if (!c.var.takesGames) return nightClosed(c)
  const known = new Set(night.dateOptions.map(option => option.id))
  if (!body.data.answers.every(entry => known.has(entry.optionId))) return optionGone(c)
  if (!night.hosting && body.data.answers.some(entry => entry.canHost)) return c.json({ error: 'hosting-off' }, 409)
  const db = c.env.DB
  const answers = JSON.stringify(body.data.answers)
  // ?1 the night, ?2 the answers as JSON, ?3 the player. A host tick is stored only while the poll takes
  // I can host, so one cannot land after the organiser has turned it off (FR-DP-10).
  const saveable = `${FINDING_DATE} AND (SELECT COUNT(*) FROM json_each(?2) j
    JOIN date_options o ON o.id = json_extract(j.value, '$.optionId') WHERE o.night_id = ?1) = json_array_length(?2)`

  const [check] = await db.batch([
    db.prepare(`SELECT ${saveable} AS ok`).bind(night.id, answers),
    db
      .prepare(`DELETE FROM date_answers WHERE night_id = ?1 AND player_id = ?3 AND ${saveable}`)
      .bind(night.id, answers, player.id),
    db
      .prepare(
        `INSERT INTO date_answers (option_id, night_id, player_id, answer, best, can_host, updated_at)
         SELECT json_extract(value, '$.optionId'), ?1, ?3, json_extract(value, '$.answer'),
           json_extract(value, '$.optionId') IS ?4,
           COALESCE(json_extract(value, '$.canHost'), 0) AND (SELECT hosting FROM nights WHERE id = ?1), ?5
         FROM json_each(?2) WHERE ${saveable}`,
      )
      .bind(night.id, answers, player.id, body.data.best, now()),
  ])
  const ok = (check?.results[0] as { ok: number } | undefined)?.ok === 1
  return ok ? answerNight(c, night.id) : nightChanged(c)
})

/**
 * Picks the night's date (FR-DP-6), and answers with the night as it now is: open, at the option's start,
 * with each member's answer to it as their attendance and everyone else unanswered, and with no options
 * or answers left. One transaction, so a pick happens whole or not at all, and only once.
 */
datePolls.post('/nights/:nightId/pick-date', requirePlayer, requireNight, requireManager, requireFindingDate, async c => {
  const body = await parseBody(c, pickDateBodySchema)
  if (!body.ok) return body.response
  const { night } = c.var
  const { optionId, location = null } = body.data
  const picked = night.dateOptions.find(option => option.id === optionId)
  if (!picked) return optionGone(c)
  const at = now()
  if (picked.startsAt <= at) return c.json({ error: 'starts-in-past' }, 400)
  if (night.location === null && location === null) return c.json({ error: 'location-needed' }, 400)
  const db = c.env.DB
  // ?1 the night, ?2 the option, ?3 now, ?4 the location given or null.
  const pickable = `EXISTS (SELECT 1 FROM nights n JOIN date_options o ON o.night_id = n.id
    WHERE n.id = ?1 AND n.status = 'finding_date' AND o.id = ?2 AND o.starts_at_utc > ?3
      AND (n.location IS NOT NULL OR ?4 IS NOT NULL))`
  // True once the pick has happened: the night is open at the picked option's start (?1 night, ?2 option).
  const hasPicked = `EXISTS (
    SELECT 1 FROM nights n JOIN date_options o ON o.id = ?2
    WHERE n.id = ?1 AND n.status = 'open' AND n.starts_at_utc = o.starts_at_utc)`

  const [check] = await db.batch([
    db.prepare(`SELECT ${pickable} AS ok`).bind(night.id, optionId, at, location),
    db
      .prepare(
        `INSERT INTO responses (night_id, player_id, attendance, updated_at)
         SELECT ?1, a.player_id, a.answer, ?3 FROM date_answers a WHERE a.option_id = ?2 AND ${pickable}
         ON CONFLICT (night_id, player_id) DO UPDATE SET
           attendance = excluded.attendance, updated_at = excluded.updated_at`,
      )
      .bind(night.id, optionId, at, location),
    db
      .prepare(
        `UPDATE nights SET status = 'open', location = COALESCE(?4, location), updated_at = ?3,
           starts_at_utc = (SELECT starts_at_utc FROM date_options WHERE id = ?2)
         WHERE id = ?1 AND ${pickable}`,
      )
      .bind(night.id, optionId, at, location),
    // Only once the pick above has happened (the night is open at this option's start), and before the
    // options go: only a member who answered Yes or Maybe keeps a ranking and Can teach ticks (FR-DP-6).
    db
      .prepare(
        `DELETE FROM preferences WHERE night_id = ?1
           AND player_id NOT IN (SELECT player_id FROM responses WHERE night_id = ?1 AND attendance IN ('yes', 'maybe'))
           AND ${hasPicked}`,
      )
      .bind(night.id, optionId),
    // A member left unanswered has no response at all, not one holding only a ranking.
    db
      .prepare(`DELETE FROM responses WHERE night_id = ?1 AND attendance IS NULL AND ${hasPicked}`)
      .bind(night.id, optionId),
    db.prepare(`DELETE FROM date_options WHERE night_id = ?1 AND ${hasPicked}`).bind(night.id, optionId),
  ])
  const ok = (check?.results[0] as { ok: number } | undefined)?.ok === 1
  return ok ? answerNight(c, night.id) : nightChanged(c)
})
