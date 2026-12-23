/**
 * The suggestion endpoints (FR-GS-1 to 4): suggest a game for a night, and edit or withdraw one. Each
 * answers with the whole night, games included, as `GET /nights/:nightId` does (nights.ts). Also the
 * type-ahead for game names. Mounted at the root, so the paths here are the full paths the
 * authorisation matrix names.
 *
 * A suggestion is guarded by its night's group: anyone who is not a current member gets 404. Of the
 * members, only the suggester may edit it, and only the suggester or a group admin may withdraw it;
 * anyone else, the night's organiser included, gets 403.
 */
import {
  API_LIMITS,
  createSuggestionBodySchema,
  matchingGameNames,
  nameKey,
  suggestionIdSchema,
  typeAheadQuerySchema,
  updateSuggestionBodySchema,
} from '@gameseater/core'
import { Hono, type Context } from 'hono'
import { parseBody } from './body.ts'
import { notFound, now, requireMember } from './groups.ts'
import { requirePlayer } from './identity.ts'
import { capReached, capReachedResponse } from './limits.ts'
import { answerNight, invalidQuery, nightClosed, requireNight, seenNight, type NightsEnv } from './nights.ts'

export const suggestions = new Hono<NightsEnv>()

const duplicate = (c: Context) => c.json({ error: 'duplicate' }, 409)
/** The night is finding a date and the caller has said Yes to none of its options (FR-DP-3). */
const needsYes = (c: Context) => c.json({ error: 'needs-yes' }, 409)

/** Whose a suggestion is and on which night, withdrawn or not. */
const findRow = (db: D1Database, id: string) =>
  db
    .prepare('SELECT night_id, suggested_by, withdrawn_at FROM suggestions WHERE id = ?')
    .bind(id)
    .first<{ night_id: string; suggested_by: string; withdrawn_at: string | null }>()

/** Whether a live game of the night, other than `exceptId`, already has this name key. */
async function nameTaken(db: D1Database, nightId: string, key: string, exceptId: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 FROM suggestions WHERE night_id = ? AND name_key = ? AND withdrawn_at IS NULL AND id <> ?')
    .bind(nightId, key, exceptId)
    .first()
  return row !== null
}

/**
 * Suggests a game. The insert is one statement that carries every rule with it: the unique index holds
 * names, and its WHERE holds the cap and the night's status, so requests arriving together cannot get
 * past them. When it adds nothing, the checks after it say why. A retry by the same player answers 200
 * with the night as it stands.
 */
suggestions.post('/nights/:nightId/suggestions', requirePlayer, requireNight, async c => {
  const body = await parseBody(c, createSuggestionBodySchema)
  if (!body.ok) return body.response
  const night = c.var.night
  if (!night.canSuggest) return c.var.takesGames ? needsYes(c) : nightClosed(c)
  const { id, name, preferredPlayers, minPlayers, maxPlayers } = body.data
  const db = c.env.DB
  const key = nameKey(name)

  const inserted = await db
    .prepare(
      `INSERT INTO suggestions
         (id, night_id, name, name_key, preferred_players, min_players, max_players, suggested_by, created_at)
       SELECT ?, n.id, ?, ?, ?, ?, ?, ?, ? FROM nights n
       WHERE n.id = ? AND ((n.status = 'open' AND EXISTS (
           SELECT 1 FROM responses r WHERE r.night_id = n.id AND r.player_id = ? AND r.attendance = 'yes'))
         OR (n.status = 'finding_date' AND EXISTS (
           SELECT 1 FROM date_answers a WHERE a.night_id = n.id AND a.player_id = ? AND a.answer = 'yes')))
         AND (SELECT COUNT(*) FROM suggestions s WHERE s.night_id = n.id AND s.withdrawn_at IS NULL) < ?
       ON CONFLICT DO NOTHING`,
    )
    .bind(
      id,
      name,
      key,
      preferredPlayers,
      minPlayers,
      maxPlayers,
      c.var.player.id,
      now(),
      night.id,
      c.var.player.id,
      c.var.player.id,
      API_LIMITS.suggestionsPerNight,
    )
    .run()
  if (inserted.meta.changes === 1) return answerNight(c, night.id, 201)

  const sameId = await findRow(db, id)
  if (sameId) {
    const own = sameId.night_id === night.id && sameId.suggested_by === c.var.player.id && sameId.withdrawn_at === null
    return own ? answerNight(c, night.id) : c.json({ error: 'id-taken' }, 409)
  }
  if (await nameTaken(db, night.id, key, id)) return duplicate(c)
  const live = db
    .prepare('SELECT COUNT(*) AS count FROM suggestions WHERE night_id = ? AND withdrawn_at IS NULL')
    .bind(night.id)
  if (await capReached(live, API_LIMITS.suggestionsPerNight)) return capReachedResponse(c)
  // Locked or cancelled since the request began, or the caller's Yes has gone.
  const seen = await seenNight(db, night.id, c.var.player.id)
  return seen?.takesGames ? needsYes(c) : nightClosed(c)
})

/**
 * Names of live games on the group's own nights that start with `q`, most recently suggested first, at
 * most 10. One entry for each name key, spelled as it last was: SQLite takes a bare column from the row
 * that gives MAX. SQLite cannot ignore accents, so `matchingGameNames` picks from the group's names,
 * latest first, as many as `API_LIMITS.gameNamesSearched`.
 */
suggestions.get('/groups/:groupId/games', requirePlayer, requireMember, async c => {
  const query = typeAheadQuerySchema.safeParse(c.req.query())
  if (!query.success) return invalidQuery(c)
  const { results } = await c.env.DB.prepare(
    `SELECT s.name, MAX(s.created_at) AS last_suggested FROM nights n
     JOIN suggestions s ON s.night_id = n.id AND s.withdrawn_at IS NULL
     WHERE n.group_id = ? GROUP BY s.name_key ORDER BY last_suggested DESC, s.name LIMIT ?`,
  )
    .bind(c.var.groupId, API_LIMITS.gameNamesSearched)
    .all<{ name: string }>()
  return c.json(matchingGameNames(query.data.q, results.map(row => row.name)) satisfies string[])
})

/**
 * Edits a game, for its suggester, or withdraws it, for its suggester or a group admin (FR-GS-4), while
 * the night takes games. Withdrawing keeps the row (0005_suggestions.sql), takes the game out of every
 * ranking and moves up the games ranked below it, in one transaction; withdrawing again changes nothing.
 */
suggestions.patch('/suggestions/:suggestionId', requirePlayer, async c => {
  const id = suggestionIdSchema.safeParse(c.req.param('suggestionId'))
  if (!id.success) return notFound(c)
  const db = c.env.DB
  const player = c.var.player
  const suggestion = await findRow(db, id.data)
  const seen = suggestion ? await seenNight(db, suggestion.night_id, player.id) : undefined
  if (!suggestion || !seen) return notFound(c)
  const withdrawn = suggestion.withdrawn_at !== null
  const refuse = () => (withdrawn ? notFound(c) : c.json({ error: 'forbidden' }, 403))
  const own = suggestion.suggested_by === player.id
  // Whoever can delete the whole night is an admin of its group.
  const mayWithdraw = own || seen.night.canDelete
  if (!mayWithdraw) return refuse()

  const body = await parseBody(c, updateSuggestionBodySchema)
  if (!body.ok) return body.response
  const change = body.data
  if (!own && !('withdraw' in change)) return refuse()
  if (withdrawn) return 'withdraw' in change ? answerNight(c, suggestion.night_id) : notFound(c)
  if (!seen.takesGames) return nightClosed(c)

  const live =
    "id = ?1 AND withdrawn_at IS NULL AND EXISTS (SELECT 1 FROM nights n WHERE n.id = night_id AND n.status IN ('open', 'finding_date'))"
  if ('withdraw' in change) {
    const [, , done] = await db.batch([
      db
        .prepare(
          `UPDATE preferences SET rank = preferences.rank - 1 FROM preferences gone
           WHERE gone.suggestion_id = ?1 AND gone.night_id = preferences.night_id
             AND gone.player_id = preferences.player_id AND gone.rank < preferences.rank
             AND EXISTS (SELECT 1 FROM suggestions WHERE ${live})`,
        )
        .bind(id.data),
      db
        .prepare(`DELETE FROM preferences WHERE suggestion_id = ?1 AND EXISTS (SELECT 1 FROM suggestions WHERE ${live})`)
        .bind(id.data),
      db.prepare(`UPDATE suggestions SET withdrawn_at = ?2 WHERE ${live}`).bind(id.data, now()),
    ])
    return done?.meta.changes === 1 ? answerNight(c, suggestion.night_id) : nightClosed(c)
  }
  const { name, preferredPlayers, minPlayers, maxPlayers } = change
  const key = nameKey(name)
  // OR IGNORE: a name another live game has leaves the row as it was, rather than failing.
  const updated = await db
    .prepare(
      `UPDATE OR IGNORE suggestions
       SET name = ?2, name_key = ?3, preferred_players = ?4, min_players = ?5, max_players = ?6 WHERE ${live}`,
    )
    .bind(id.data, name, key, preferredPlayers, minPlayers, maxPlayers)
    .run()
  if (updated.meta.changes === 1) return answerNight(c, suggestion.night_id)
  return (await nameTaken(db, suggestion.night_id, key, id.data)) ? duplicate(c) : nightClosed(c)
})
