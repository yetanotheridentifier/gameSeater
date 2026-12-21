/**
 * What the database knows of a night's replies and its live plans, as SQL the night, response and plan
 * endpoints share, and the published plan as a member sees it.
 */
import { arrangeSeats, type Attendance, type PublishedPlan } from '@gameseater/core'

/**
 * Replies (`r`) from players who are still members (`m`) of the night's group. Whatever shows or counts
 * players' replies reads them through this, so someone who has left never appears.
 */
export const CURRENT_REPLIES = `responses r JOIN nights n ON n.id = r.night_id
  JOIN memberships m ON m.group_id = n.group_id AND m.player_id = r.player_id AND m.removed_at IS NULL`

/**
 * The plans that count for the night ?1, before any filter on `published`: none unless it is locked, and
 * none from before it was last unlocked. Responses cannot have changed since any of these was saved.
 */
export const LIVE_PLANS = `plans p JOIN nights n ON n.id = p.night_id
  WHERE p.night_id = ?1 AND p.retired_at IS NULL AND n.status = 'locked'`

type SeatRow = {
  table_index: number
  name: string
  preferred_players: number
  player_id: string
  display_name: string | null
  attendance: Attendance | null
  can_teach: number | null
}

/**
 * The last published plan of a locked night as `viewerId` sees it (FR-TP-7), or null if there is none. Who
 * is teaching and who is a Maybe is read now rather than kept with the plan: while the night is locked it
 * changes only when a player goes, who then shows as nobody. The game's row is there however it stands.
 *
 * Rankings are read for one thing, who can teach, and nothing else of them is in the answer.
 */
export async function publishedPlan(db: D1Database, nightId: string, viewerId: string): Promise<PublishedPlan> {
  const { results } = await db
    .prepare(
      `WITH latest AS (SELECT p.plan_json FROM ${LIVE_PLANS} AND p.published = 1 ORDER BY p.seq DESC LIMIT 1),
         seats AS (
           SELECT t.key AS table_index, json_extract(t.value, '$.gameId') AS game_id, s.value AS player_id
           FROM latest, json_each(latest.plan_json) t, json_each(t.value, '$.playerIds') s
         ),
         coming AS (
           SELECT r.player_id, r.attendance, m.joined_at FROM ${CURRENT_REPLIES}
           WHERE r.night_id = ?1 AND r.attendance <> 'no'
         )
       SELECT seats.table_index, g.name, g.preferred_players, seats.player_id, q.display_name, c.attendance, f.can_teach
       FROM seats
       JOIN suggestions g ON g.id = seats.game_id
       LEFT JOIN coming c ON c.player_id = seats.player_id
       LEFT JOIN players q ON q.id = c.player_id
       LEFT JOIN preferences f ON f.night_id = ?1 AND f.player_id = c.player_id AND f.suggestion_id = seats.game_id
       ORDER BY seats.table_index, c.joined_at, seats.player_id`,
    )
    .bind(nightId)
    .all<SeatRow>()
  if (results.length === 0) return null
  const tables = [...new Set(results.map(row => row.table_index))]
  return tables.map((index, i) => {
    const seats = results.filter(row => row.table_index === index)
    const { name, preferred_players } = seats[0]!
    return {
      number: i + 1,
      gameName: name,
      preferredPlayers: preferred_players,
      yours: seats.some(seat => seat.player_id === viewerId),
      players: arrangeSeats(seats.map(seat => ({ ...seat, canTeach: seat.can_teach === 1 }))).map(seat => ({
        displayName: seat.display_name,
        you: seat.player_id === viewerId,
        maybe: seat.attendance === 'maybe',
        teaching: seat.teaching,
      })),
    }
  })
}
