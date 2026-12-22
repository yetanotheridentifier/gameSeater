import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestHarness, type TestHarness } from 'wrangler'

/**
 * Migration 0008 rebuilds the night tables to give nights a status for finding a date. SQLite cannot
 * change a CHECK in place, and dropping `nights` while other tables refer to it would delete their rows
 * by ON DELETE CASCADE. This applies 0001 to 0007 the way `wrangler d1 migrations apply` does, writes a
 * night with a game, a response, a ranking and a plan, then applies 0008 and checks every row came
 * through and every reference still holds.
 */
const MIGRATIONS = new URL('../migrations/', import.meta.url).pathname

let dir: string
let harness: TestHarness
let db: D1Database

const at = '2026-12-01T19:00:00.000Z'
const ids = {
  player: '00000000-0000-4000-8000-000000000001',
  group: '00000000-0000-4000-8000-000000000002',
  night: '00000000-0000-4000-8000-000000000003',
  game: '00000000-0000-4000-8000-000000000004',
  plan: '00000000-0000-4000-8000-000000000005',
}

/** Every row of the night tables, so before and after can be compared whole. */
async function nightRows() {
  const all = async (table: string) => (await db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all()).results
  return {
    nights: await all('nights'),
    suggestions: await all('suggestions'),
    responses: await all('responses'),
    preferences: await all('preferences'),
    plans: await all('plans'),
  }
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gameseater-0008-'))
  const migrations = join(dir, 'migrations')
  await mkdir(migrations)
  const files = (await readdir(MIGRATIONS)).filter(file => file.endsWith('.sql')).sort()
  for (const file of files.filter(name => name < '0008')) await copyFile(join(MIGRATIONS, file), join(migrations, file))
  const config = join(dir, 'wrangler.json')
  await writeFile(
    config,
    JSON.stringify({
      name: 'gameseater-migration-test',
      main: new URL('./index.ts', import.meta.url).pathname,
      compatibility_date: '2026-12-08',
      d1_databases: [{ binding: 'DB', database_name: 'migration-test', database_id: 'local', migrations_dir: migrations }],
    }),
  )
  harness = createTestHarness({ workers: [{ configPath: config, secrets: { TURNSTILE_SECRET_KEY: 'unused' } }] })
  await harness.listen()
  const worker = harness.getWorker<Env>()
  await worker.applyD1Migrations('DB')
  db = (await worker.getEnv()).DB

  await db.batch([
    db
      .prepare('INSERT INTO players (id, display_name, secret_hash, created_at) VALUES (?, ?, ?, ?)')
      .bind(ids.player, 'Sam K', 'a'.repeat(64), at),
    db
      .prepare(
        'INSERT INTO groups (id, name, join_code_hash, join_code_set_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(ids.group, 'Thursday Games', 'b'.repeat(64), at, ids.player, at),
    db
      .prepare("INSERT INTO memberships (group_id, player_id, role, joined_at) VALUES (?, ?, 'admin', ?)")
      .bind(ids.group, ids.player, at),
    db
      .prepare(
        `INSERT INTO nights (id, group_id, organiser_id, starts_at_utc, tz, location, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Europe/London', 'The Dice Box', 'locked', ?, ?)`,
      )
      .bind(ids.night, ids.group, ids.player, at, at, at),
    db
      .prepare(
        `INSERT INTO suggestions (id, night_id, name, name_key, preferred_players, min_players, suggested_by, created_at)
         VALUES (?, ?, 'Wingspan', 'wingspan', 4, 3, ?, ?)`,
      )
      .bind(ids.game, ids.night, ids.player, at),
    db
      .prepare("INSERT INTO responses (night_id, player_id, attendance, updated_at) VALUES (?, ?, 'yes', ?)")
      .bind(ids.night, ids.player, at),
    db
      .prepare('INSERT INTO preferences (night_id, player_id, suggestion_id, rank, can_teach) VALUES (?, ?, ?, 1, 1)')
      .bind(ids.night, ids.player, ids.game),
    db
      .prepare(
        `INSERT INTO plans (id, night_id, created_by, plan_json, score_json, published, created_at)
         VALUES (?, ?, ?, '[]', '{}', 1, ?)`,
      )
      .bind(ids.plan, ids.night, ids.player, at),
  ])
})

afterAll(async () => {
  await harness?.close()
  await rm(dir, { recursive: true, force: true })
})

describe('migration 0008', () => {
  it('keeps every night, game, response, ranking and plan as it was', async () => {
    const before = await nightRows()
    expect(before.nights).toHaveLength(1)
    await copyFile(join(MIGRATIONS, '0008_date_polls.sql'), join(dir, 'migrations', '0008_date_polls.sql'))
    await harness.getWorker<Env>().applyD1Migrations('DB')

    expect(await nightRows()).toEqual(before)
    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
  })

  it('leaves no table referring to a table that is gone', async () => {
    const { results } = await db
      .prepare("SELECT name, sql FROM sqlite_master WHERE instr(sql, '_new') > 0 OR instr(name, '_new') > 0")
      .all()
    expect(results).toEqual([])
  })

  it('still deletes everything of a night with it', async () => {
    await db.prepare('DELETE FROM nights WHERE id = ?').bind(ids.night).run()
    const after = await nightRows()
    expect(after).toEqual({ nights: [], suggestions: [], responses: [], preferences: [], plans: [] })
  })
})
