import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrationHarness, type MigrationHarness } from './migrationHarness.ts'

/**
 * Migration 0009 adds I can host (FR-DP-10): a setting on the night and a tick on each date answer. This
 * applies 0001 to 0008, writes a night with a date and a night finding a date, with games, responses,
 * rankings, a plan, date options and answers, then applies 0009 and checks every row came through with
 * its values, the new columns off, and every reference still holding.
 */
let migration: MigrationHarness
let db: D1Database

const at = '2026-12-01T19:00:00.000Z'
const later = '2027-01-08T19:00:00.000Z'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ids = {
  sam: id(1),
  jim: id(2),
  group: id(3),
  dated: id(4),
  poll: id(5),
  game: id(6),
  plan: id(7),
  option1: id(8),
  option2: id(9),
}

const TABLES = ['nights', 'suggestions', 'responses', 'preferences', 'plans', 'date_options', 'date_answers'] as const

/** Every row of the night tables, without the columns 0009 adds, so before and after compare whole. */
async function nightRows() {
  const rows: Record<string, unknown[]> = {}
  for (const table of TABLES) {
    const { results } = await db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all<Record<string, unknown>>()
    rows[table] = results.map(({ hosting: _hosting, can_host: _canHost, ...row }) => row)
  }
  return rows
}

beforeAll(async () => {
  migration = await migrationHarness('0009')
  db = migration.db
  await db.batch([
    db
      .prepare('INSERT INTO players (id, display_name, secret_hash, created_at) VALUES (?, ?, ?, ?), (?, ?, ?, ?)')
      .bind(ids.sam, 'Sam K', 'a'.repeat(64), at, ids.jim, 'Jim B', 'c'.repeat(64), at),
    db
      .prepare(
        'INSERT INTO groups (id, name, join_code_hash, join_code_set_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(ids.group, 'Thursday Games', 'b'.repeat(64), at, ids.sam, at),
    db
      .prepare("INSERT INTO memberships (group_id, player_id, role, joined_at) VALUES (?, ?, 'admin', ?), (?, ?, 'member', ?)")
      .bind(ids.group, ids.sam, at, ids.group, ids.jim, at),
    db
      .prepare(
        `INSERT INTO nights (id, group_id, organiser_id, starts_at_utc, tz, location, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Europe/London', 'The Dice Box', 'locked', ?, ?),
                (?, ?, ?, NULL, 'Europe/London', NULL, 'finding_date', ?, ?)`,
      )
      .bind(ids.dated, ids.group, ids.sam, at, at, at, ids.poll, ids.group, ids.sam, at, at),
    db
      .prepare(
        `INSERT INTO suggestions (id, night_id, name, name_key, preferred_players, min_players, suggested_by, created_at)
         VALUES (?, ?, 'Wingspan', 'wingspan', 4, 3, ?, ?)`,
      )
      .bind(ids.game, ids.dated, ids.sam, at),
    db
      .prepare("INSERT INTO responses (night_id, player_id, attendance, updated_at) VALUES (?, ?, 'yes', ?), (?, ?, NULL, ?)")
      .bind(ids.dated, ids.sam, at, ids.poll, ids.jim, at),
    db
      .prepare('INSERT INTO preferences (night_id, player_id, suggestion_id, rank, can_teach) VALUES (?, ?, ?, 1, 1)')
      .bind(ids.dated, ids.sam, ids.game),
    db
      .prepare(
        `INSERT INTO plans (id, night_id, created_by, plan_json, score_json, published, created_at)
         VALUES (?, ?, ?, '[]', '{}', 1, ?)`,
      )
      .bind(ids.plan, ids.dated, ids.sam, at),
    db
      .prepare('INSERT INTO date_options (id, night_id, starts_at_utc, created_at) VALUES (?, ?, ?, ?), (?, ?, ?, ?)')
      .bind(ids.option1, ids.poll, later, at, ids.option2, ids.poll, '2027-01-09T19:00:00.000Z', at),
    db
      .prepare(
        `INSERT INTO date_answers (option_id, night_id, player_id, answer, best, updated_at)
         VALUES (?, ?, ?, 'yes', 1, ?), (?, ?, ?, 'no', 0, ?), (?, ?, ?, 'maybe', 0, ?)`,
      )
      .bind(ids.option1, ids.poll, ids.jim, at, ids.option2, ids.poll, ids.jim, at, ids.option1, ids.poll, ids.sam, at),
  ])
})

afterAll(async () => {
  await migration?.close()
})

describe('migration 0009', () => {
  it('keeps every night, game, response, ranking, plan, date and answer as it was, with I can host off', async () => {
    const before = await nightRows()
    expect(before.nights).toHaveLength(2)
    expect(before.date_answers).toHaveLength(3)
    await migration.apply()

    expect(await nightRows()).toEqual(before)
    const hosting = await db.prepare('SELECT hosting FROM nights').all<{ hosting: number }>()
    expect(hosting.results.map(row => row.hosting)).toEqual([0, 0])
    const ticks = await db.prepare('SELECT can_host FROM date_answers').all<{ can_host: number }>()
    expect(ticks.results.map(row => row.can_host)).toEqual([0, 0, 0])
    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
  })

  it('takes I can host beside a Yes or Maybe, and refuses it beside a No', async () => {
    await db.prepare("UPDATE date_answers SET can_host = 1 WHERE answer <> 'no'").run()
    await expect(db.prepare("UPDATE date_answers SET can_host = 1 WHERE answer = 'no'").run()).rejects.toThrow(/CHECK/)
    await expect(db.prepare('UPDATE nights SET hosting = 2').run()).rejects.toThrow(/CHECK/)
  })

  it('still deletes every date answer with its option, and everything of a night with it', async () => {
    await db.prepare('DELETE FROM nights WHERE id IN (?, ?)').bind(ids.dated, ids.poll).run()
    const after = await nightRows()
    expect(after).toEqual(Object.fromEntries(TABLES.map(table => [table, []])))
  })
})
