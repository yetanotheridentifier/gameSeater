/**
 * The response endpoints (FR-RP-1 to 6): a player's own response to a night, read and saved whole, and
 * everyone's for whoever manages the night. Mounted at the root, so the paths here are the full paths the
 * authorisation matrix names.
 *
 * Rankings are private: a player's own go to them, and everyone's to the night's organiser and the
 * group's admins, not to other members. What the rest see is in `seenNight` (nights.ts).
 */
import { saveResponseBodySchema, type MyResponse, type NightResponses, type Reply } from '@gameseater/core'
import { Hono, type Context } from 'hono'
import { parseBody } from './body.ts'
import { notFound, now } from './groups.ts'
import { requirePlayer } from './identity.ts'
import { answerNight, nightClosed, requireNight, seenNight, type NightsEnv } from './nights.ts'
import { CURRENT_REPLIES } from './publishedPlan.ts'

export const responses = new Hono<NightsEnv>()

type PreferenceRow = { player_id: string; suggestion_id: string; rank: number; can_teach: number }

const ranked = (row: PreferenceRow) => ({
  gameId: row.suggestion_id,
  rank: row.rank,
  canTeach: row.can_teach === 1,
})

responses.get('/nights/:nightId/my-response', requirePlayer, requireNight, async c => {
  const { results } = await c.env.DB.prepare(
    'SELECT player_id, suggestion_id, rank, can_teach FROM preferences WHERE night_id = ? AND player_id = ? ORDER BY rank',
  )
    .bind(c.var.night.id, c.var.player.id)
    .all<PreferenceRow>()
  return c.json({ attendance: c.var.night.myAttendance, ranking: results.map(ranked) } satisfies MyResponse)
})

/**
 * What every statement of a save asks: the night has the status the response was made for, every ranked
 * game is a live one of it, and while it is finding a date the player has a Yes or Maybe on some option
 * (FR-DP-3). Numbered parameters, shared by the statements: ?1 the night, ?2 the ranking as JSON, ?3 the
 * player, ?4 the status.
 */
const SAVEABLE = `EXISTS (SELECT 1 FROM nights n WHERE n.id = ?1 AND n.status = ?4)
  AND (?4 = 'open' OR EXISTS (
    SELECT 1 FROM date_answers a WHERE a.night_id = ?1 AND a.player_id = ?3 AND a.answer <> 'no'))
  AND (SELECT COUNT(*) FROM json_each(?2) j JOIN suggestions s ON s.id = json_extract(j.value, '$.gameId')
       WHERE s.night_id = ?1 AND s.withdrawn_at IS NULL) = json_array_length(?2)`

/** The night is finding a date and the caller has said Yes or Maybe to none of its options (FR-DP-3). */
const needsYesOrMaybe = (c: Context) => c.json({ error: 'needs-yes-or-maybe' }, 409)

/**
 * Saves the caller's whole response in place of the one before (FR-RP-1 to 5), and answers with the
 * night. One transaction, and each statement carries the same condition, so a response is saved
 * entirely or not at all, even as the night locks, its date is picked or a game is withdrawn.
 *
 * Attendance comes with the response once the night has a date, and never before (FR-DP-3). Only a Yes or
 * Maybe ranks, so a player with no attendance cannot save a ranking, and a No is saved with an empty one.
 */
responses.put('/nights/:nightId/my-response', requirePlayer, requireNight, async c => {
  const body = await parseBody(c, saveResponseBodySchema)
  if (!body.ok) return body.response
  const night = c.var.night
  const { attendance = null } = body.data
  const findingDate = night.status === 'finding_date'
  if (c.var.takesGames && findingDate !== (attendance === null)) {
    return c.json({ error: 'invalid-body', fields: ['attendance'] }, 400)
  }
  if (!night.canRespond) return c.var.takesGames ? needsYesOrMaybe(c) : nightClosed(c)
  const db = c.env.DB
  const player = c.var.player.id
  // A No holds no ranking (FR-RP-2): saving one clears what was there, whatever the body carries.
  const ranking = JSON.stringify(attendance === 'no' ? [] : body.data.ranking)
  const status = findingDate ? 'finding_date' : 'open'

  const [saved] = await db.batch([
    db
      .prepare(
        `INSERT INTO responses (night_id, player_id, attendance, updated_at)
         SELECT ?1, ?3, ?5, ?6 WHERE ${SAVEABLE}
         ON CONFLICT (night_id, player_id) DO UPDATE SET
           attendance = excluded.attendance, updated_at = excluded.updated_at`,
      )
      .bind(night.id, ranking, player, status, attendance, now()),
    db
      .prepare(`DELETE FROM preferences WHERE night_id = ?1 AND player_id = ?3 AND ${SAVEABLE}`)
      .bind(night.id, ranking, player, status),
    db
      .prepare(
        `INSERT INTO preferences (night_id, player_id, suggestion_id, rank, can_teach)
         SELECT ?1, ?3, json_extract(value, '$.gameId'), json_extract(value, '$.rank'), json_extract(value, '$.canTeach')
         FROM json_each(?2) WHERE ${SAVEABLE}`,
      )
      .bind(night.id, ranking, player, status),
  ])
  if (saved?.meta.changes) return answerNight(c, night.id)

  const seen = await seenNight(db, night.id, player)
  if (!seen) return notFound(c)
  if (seen.night.status !== night.status) return c.json({ error: 'night-changed' }, 409)
  if (!seen.night.canRespond) return seen.takesGames ? needsYesOrMaybe(c) : nightClosed(c)
  return c.json({ error: 'game-gone' }, 409)
})

/** Everyone who said Yes or Maybe, with their ranking, in the order they joined the group. */
export async function nightResponses(db: D1Database, nightId: string): Promise<NightResponses> {
  const [players, preferences] = await db.batch([
    db
      .prepare(
        `SELECT r.player_id, p.display_name, r.attendance FROM ${CURRENT_REPLIES}
         JOIN players p ON p.id = r.player_id
         WHERE r.night_id = ? AND r.attendance <> 'no' ORDER BY m.joined_at, r.player_id`,
      )
      .bind(nightId),
    db
      .prepare('SELECT player_id, suggestion_id, rank, can_teach FROM preferences WHERE night_id = ? ORDER BY rank')
      .bind(nightId),
  ])
  const rankings = (preferences?.results ?? []) as PreferenceRow[]
  const replied = (players?.results ?? []) as {
    player_id: string
    display_name: string
    attendance: Exclude<Reply, 'no'>
  }[]
  return replied.map(row => ({
    playerId: row.player_id,
    displayName: row.display_name,
    attendance: row.attendance,
    ranking: rankings.filter(preference => preference.player_id === row.player_id).map(ranked),
  }))
}

/** Everyone's responses, for the night's organiser and group admins; another member gets 403. */
responses.get('/nights/:nightId/responses', requirePlayer, requireNight, async c => {
  if (!c.var.manages) return c.json({ error: 'forbidden' }, 403)
  return c.json((await nightResponses(c.env.DB, c.var.night.id)) satisfies NightResponses)
})
