/**
 * The table plan endpoints (FR-TP-1 to 5, FR-TP-7): the published plan, for every member, and saving and
 * reading back the plan being made, for whoever manages the night. Mounted at the root, so the paths here
 * are the full paths the authorisation matrix names. Locking and unlocking are in nights.ts.
 *
 * The app solves the plan (the optimiser never runs here). This recomputes everything it checks from the
 * night's own responses and games, and takes only who sits where from the app.
 */
import {
  assessPlan,
  blocksPublishing,
  PLAN_LIMITS,
  planInput,
  samePlan,
  savePlanBodySchema,
  type Planning,
  type PlanTable,
  type PublishedPlan,
} from '@gameseater/core'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { parseBody } from './body.ts'
import { now } from './groups.ts'
import { requirePlayer } from './identity.ts'
import { nightClosed, requireNight, type NightsEnv } from './nights.ts'
import { LIVE_PLANS, publishedPlan } from './publishedPlan.ts'
import { nightResponses } from './responses.ts'

export const plans = new Hono<NightsEnv>()

plans.get('/nights/:nightId/plan', requirePlayer, requireNight, async c =>
  c.json((await publishedPlan(c.env.DB, c.var.night.id, c.var.player.id)) satisfies PublishedPlan),
)

/** For the night's organiser and its group's admins; another member can see the night, so is told 403. */
const requireManager: MiddlewareHandler<NightsEnv> = async (c, next) => {
  if (!c.var.manages) return c.json({ error: 'forbidden' }, 403)
  await next()
}

/** Answers with the plan as it now stands, and who has not replied. */
async function answerPlanning(c: Context<NightsEnv>, status: 200 | 201 = 200) {
  const db = c.env.DB
  const [silent, latest, shown] = await db.batch<{ display_name: string; plan_json: string }>([
    db
      .prepare(
        `SELECT p.display_name FROM nights n
         JOIN memberships m ON m.group_id = n.group_id AND m.removed_at IS NULL
         JOIN players p ON p.id = m.player_id
         LEFT JOIN responses r ON r.night_id = n.id AND r.player_id = m.player_id
         WHERE n.id = ? AND r.attendance IS NULL ORDER BY m.joined_at, m.player_id`,
      )
      .bind(c.var.night.id),
    db.prepare(`SELECT p.plan_json FROM ${LIVE_PLANS} ORDER BY p.seq DESC LIMIT 1`).bind(c.var.night.id),
    db
      // The two latest published: the one members see, and the one it replaced.
      .prepare(`SELECT p.plan_json FROM ${LIVE_PLANS} AND p.published = 1 ORDER BY p.seq DESC LIMIT 2`)
      .bind(c.var.night.id),
  ])
  const tablesIn = (result: typeof latest, i = 0) => {
    const row = result?.results[i]
    return row ? (JSON.parse(row.plan_json) as PlanTable[]) : null
  }
  const tables = tablesIn(latest)
  const [seen, before] = [tablesIn(shown), tablesIn(shown, 1)]
  return c.json(
    {
      notReplied: (silent?.results ?? []).map(row => row.display_name),
      plan: tables && { tables, published: seen },
      updatedPlan: seen !== null && before !== null && !samePlan(seen, before),
    } satisfies Planning,
    status,
  )
}

plans.get('/nights/:nightId/plans', requirePlayer, requireNight, requireManager, c => answerPlanning(c))

/**
 * Saves the whole plan as a new version: a draft, or published to the group. The last one saved wins
 * (NFR-7), and a published version is never changed, so a draft saved after it, by anyone, leaves members
 * where they were. A retry by the same player answers 200.
 *
 * The night must be locked, so the responses the checks read cannot change before the plan is stored:
 * the insert asks that nothing about the night has changed since it was read, before them.
 */
plans.post('/nights/:nightId/plans', requirePlayer, requireNight, requireManager, async c => {
  const body = await parseBody(c, savePlanBodySchema)
  if (!body.ok) return body.response
  const { night, player, updatedAt } = c.var
  const { id, tables, publish } = body.data
  const db = c.env.DB
  if (!night.canPlan || night.status !== 'locked') return nightClosed(c)

  const input = planInput(await nightResponses(db, night.id), night.suggestions)
  const coming = new Set(input.players.map(({ id: playerId }) => playerId))
  const games = new Set(input.games.map(({ id: gameId }) => gameId))
  const known = tables.every(({ gameId, playerIds }) => games.has(gameId) && playerIds.every(seated => coming.has(seated)))
  if (!known) return c.json({ error: 'plan-outdated' }, 409)
  const { score, warnings } = assessPlan(input, tables)
  if (publish && (tables.length === 0 || warnings.some(blocksPublishing))) {
    return c.json({ error: 'not-publishable' }, 409)
  }

  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO plans (id, night_id, created_by, plan_json, score_json, published, created_at)
         SELECT ?, n.id, ?, ?, ?, ?, ? FROM nights n WHERE n.id = ? AND n.status = 'locked' AND n.updated_at = ?
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(id, player.id, JSON.stringify(tables), JSON.stringify(score), publish ? 1 : 0, now(), night.id, updatedAt),
    // Keeps the latest versions, and the two published ones however old, so "Updated plan" is still known.
    db
      .prepare(
        `DELETE FROM plans WHERE night_id = ?1
           AND seq NOT IN (SELECT seq FROM plans WHERE night_id = ?1 ORDER BY seq DESC LIMIT ?2)
           AND seq NOT IN (SELECT p.seq FROM ${LIVE_PLANS} AND p.published = 1 ORDER BY p.seq DESC LIMIT 2)`,
      )
      .bind(night.id, PLAN_LIMITS.versionsPerNight),
  ])
  if (inserted?.meta.changes === 1) return answerPlanning(c, 201)
  const own = await db
    .prepare('SELECT night_id = ? AND created_by = ? AS own FROM plans WHERE id = ?')
    .bind(night.id, player.id, id)
    .first<{ own: number }>()
  if (!own) return nightClosed(c)
  return own.own ? answerPlanning(c) : c.json({ error: 'id-taken' }, 409)
})
