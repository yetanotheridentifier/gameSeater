/**
 * The player endpoints (FR-ID-1 to 4): register, rename, delete. Mounted at the root, so the paths
 * here are the full paths the authorisation matrix names.
 */
import { registerPlayerBodySchema, updatePlayerBodySchema, type PlayerView } from '@gameseater/core'
import { Hono } from 'hono'
import { parseBody } from './body.ts'
import { hashSecret, presentedIdentity, requirePlayer, secretMatches, type PlayerVariables } from './identity.ts'
import { refuseWithoutTurnstile } from './turnstile.ts'

export const players = new Hono<{ Bindings: Env; Variables: PlayerVariables }>()

/**
 * Registers the identity in the request's headers under the display name in its body. A retry with
 * the same ID and secret answers 200 with the player as first registered, so the client can repeat a
 * registration whose answer it never saw; the same ID with another secret is refused.
 */
players.post('/players', async c => {
  const identity = presentedIdentity(c)
  if (!identity) return c.json({ error: 'identity' }, 400)
  const body = await parseBody(c, registerPlayerBodySchema)
  if (!body.ok) return body.response
  // Turnstile last, once the request is otherwise valid: checking spends the token.
  const refused = await refuseWithoutTurnstile(c)
  if (refused) return refused

  const { displayName } = body.data
  const inserted = await c.env.DB.prepare(
    'INSERT INTO players (id, display_name, secret_hash, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING',
  )
    .bind(identity.id, displayName, await hashSecret(identity.secret), new Date().toISOString())
    .run()
  if (inserted.meta.changes === 1) return c.json({ id: identity.id, displayName } satisfies PlayerView, 201)

  const existing = await c.env.DB.prepare(
    'SELECT display_name, secret_hash FROM players WHERE id = ? AND deleted_at IS NULL',
  )
    .bind(identity.id)
    .first<{ display_name: string; secret_hash: string }>()
  if (existing && (await secretMatches(identity.secret, existing.secret_hash))) {
    return c.json({ id: identity.id, displayName: existing.display_name } satisfies PlayerView, 200)
  }
  return c.json({ error: 'id-taken' }, 409)
})

/**
 * Renames or deletes the caller, who must be the player in the path: any other ID gets 404, as if
 * it did not exist. Deleting erases the name and the secret's hash and keeps the row, so plans that
 * seated the player stay readable and the ID cannot be registered again.
 */
players.patch('/players/:playerId', requirePlayer, async c => {
  const player = c.var.player
  if (c.req.param('playerId') !== player.id) return c.json({ error: 'not-found' }, 404)
  const body = await parseBody(c, updatePlayerBodySchema)
  if (!body.ok) return body.response

  if ('delete' in body.data) {
    // One transaction: the player, and every group and night they were in (S15).
    const at = new Date().toISOString()
    const db = c.env.DB
    const [deleted] = await db.batch([
      db
        .prepare(
          'UPDATE players SET display_name = NULL, secret_hash = NULL, deleted_at = ? WHERE id = ? AND deleted_at IS NULL',
        )
        .bind(at, player.id),
      db.prepare('UPDATE memberships SET removed_at = ? WHERE player_id = ? AND removed_at IS NULL').bind(at, player.id),
      db.prepare('DELETE FROM responses WHERE player_id = ?').bind(player.id),
      db.prepare('DELETE FROM date_answers WHERE player_id = ?').bind(player.id),
    ])
    if (deleted?.meta.changes !== 1) return c.json({ error: 'unauthorised' }, 401)
    return c.body(null, 204)
  }

  const { displayName } = body.data
  const renamed = await c.env.DB.prepare('UPDATE players SET display_name = ? WHERE id = ? AND deleted_at IS NULL')
    .bind(displayName, player.id)
    .run()
  if (renamed.meta.changes !== 1) return c.json({ error: 'unauthorised' }, 401)
  return c.json({ id: player.id, displayName } satisfies PlayerView, 200)
})
