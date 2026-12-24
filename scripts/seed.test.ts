import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nameKey, playerRange, saveResponseBodySchema } from '@gameseater/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const seedScript = new URL('./seed.mjs', import.meta.url).pathname
const workerDir = new URL('../worker/', import.meta.url).pathname

/** The local dev players, in ID order: the names the screen designs use, plus two. */
const DEV_PLAYERS = [
  'Jim B',
  'Sam K',
  'Dan W',
  'Priya R',
  'Ellie M',
  'Chris T',
  'Alex P',
  'Fran O',
  'Gus L',
  'Hana J',
  'Ivy N',
  'Kit D',
]

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gameseater-seed-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function seed(...args: string[]) {
  return spawnSync('node', [seedScript, ...args], { encoding: 'utf8', timeout: 120_000 })
}

/** Reads the local D1 database the seed runner wrote to, through Wrangler itself. */
function query(persist: string, sql: string): unknown[] {
  const out = execFileSync(
    'npx',
    ['--no-install', 'wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', persist, '--command', sql, '--json'],
    { cwd: workerDir, encoding: 'utf8' },
  )
  return (JSON.parse(out) as { results: unknown[] }[])[0]!.results
}

describe('seed runner', () => {
  it.each([['--remote'], ['--preview'], ['--env', 'production'], ['--local=false'], ['somewhere']])(
    'refuses %s and touches nothing',
    (...args) => {
      const result = seed('--persist-to', join(dir, 'state'), ...args)
      expect(result.status).not.toBe(0)
      expect(result.stderr).toMatch(/local/i)
    },
  )

  it('loads every seed file in name order into the local database, after the migrations', () => {
    const seeds = join(dir, 'seeds')
    execFileSync('mkdir', [seeds])
    writeFileSync(join(seeds, '0001_table.sql'), 'CREATE TABLE IF NOT EXISTS seeded (id INTEGER PRIMARY KEY, name TEXT);')
    writeFileSync(join(seeds, '0002_rows.sql'), "INSERT OR REPLACE INTO seeded (id, name) VALUES (1, 'ada'), (2, 'grace');")
    const persist = join(dir, 'state')

    const result = seed('--persist-to', persist, '--seeds', seeds)
    expect(result.status, result.stderr).toBe(0)

    expect(query(persist, 'SELECT id, name FROM seeded ORDER BY id')).toEqual([
      { id: 1, name: 'ada' },
      { id: 2, name: 'grace' },
    ])
    expect(query(persist, 'SELECT name FROM d1_migrations ORDER BY id')).toEqual([
      { name: '0001_baseline.sql' },
      { name: '0002_players.sql' },
      { name: '0003_groups.sql' },
      { name: '0004_nights.sql' },
      { name: '0005_suggestions.sql' },
      { name: '0006_responses.sql' },
      { name: '0007_plans.sql' },
      { name: '0008_date_polls.sql' },
      { name: '0009_i_can_host.sql' },
    ])
  })

  it('is idempotent: running twice leaves the same rows', () => {
    const seeds = join(dir, 'seeds')
    execFileSync('mkdir', [seeds])
    writeFileSync(
      join(seeds, '0001.sql'),
      "CREATE TABLE IF NOT EXISTS seeded (id INTEGER PRIMARY KEY, name TEXT); INSERT OR REPLACE INTO seeded VALUES (1, 'ada');",
    )
    const persist = join(dir, 'state')
    expect(seed('--persist-to', persist, '--seeds', seeds).status).toBe(0)
    expect(seed('--persist-to', persist, '--seeds', seeds).status).toBe(0)
    expect(query(persist, 'SELECT count(*) AS n FROM seeded')).toEqual([{ n: 1 }])
  })

  it('runs the seeds in worker/seeds against a fresh database, twice', () => {
    const persist = join(dir, 'state')
    const first = seed('--persist-to', persist)
    expect(first.status, first.stderr).toBe(0)
    const second = seed('--persist-to', persist)
    expect(second.status, second.stderr).toBe(0)
  })

  it('loads the twelve local dev players, each signing in with its test secret', () => {
    const persist = join(dir, 'state')
    expect(seed('--persist-to', persist).status).toBe(0)

    const players = query(persist, 'SELECT id, display_name, secret_hash FROM players ORDER BY id') as {
      id: string
      display_name: string
      secret_hash: string
    }[]
    expect(players.map(player => player.display_name)).toEqual(DEV_PLAYERS)
    players.forEach((player, index) => {
      const n = String(index + 1).padStart(2, '0')
      // The test secrets worker/seeds/0001_players.sql documents: 5eed, then zeros, then the number.
      expect(player.id).toBe(`00000000-0000-4000-8000-0000000000${n}`)
      expect(player.secret_hash).toBe(createHash('sha256').update(`5eed${'0'.repeat(26)}${n}`).digest('hex'))
    })
  })

  it('loads two groups of seed players, each with an admin and a join code that is a public test value', () => {
    const persist = join(dir, 'state')
    expect(seed('--persist-to', persist).status).toBe(0)

    const groups = query(
      persist,
      `SELECT g.name, g.join_code_hash,
         (SELECT group_concat(p.display_name, ', ') FROM memberships m JOIN players p ON p.id = m.player_id
          WHERE m.group_id = g.id AND m.removed_at IS NULL AND m.role = 'admin') AS admins,
         (SELECT COUNT(*) FROM memberships m WHERE m.group_id = g.id AND m.removed_at IS NULL) AS members
       FROM groups g ORDER BY g.name`,
    )
    const sha = (value: string) => createHash('sha256').update(value).digest('hex')
    expect(groups).toEqual([
      { name: 'Sunday Boardgamers', join_code_hash: sha('seedsundaygames2'), admins: 'Hana J', members: 6 },
      { name: 'Thursday Games', join_code_hash: sha('seedthursdaygame'), admins: 'Jim B, Priya R', members: 9 },
    ])
    expect(query(persist, 'SELECT code_hash, used_at FROM creation_codes')).toEqual([
      { code_hash: sha('seedcreationcode'), used_at: null },
    ])
  })

  it('loads one night of Thursday Games, always the next Thursday from tomorrow, and seeding again renews it', () => {
    const persist = join(dir, 'state')
    expect(seed('--persist-to', persist).status).toBe(0)
    const nights = () =>
      query(
        persist,
        `SELECT n.id, g.name AS group_name, p.display_name AS organiser, n.starts_at_utc, n.location, n.status
         FROM nights n JOIN groups g ON g.id = n.group_id JOIN players p ON p.id = n.organiser_id`,
      ) as { starts_at_utc: string }[]
    const expectUpcoming = () => {
      const [night, ...others] = nights()
      expect(others).toEqual([])
      expect(night).toEqual({
        id: '00000000-0000-4000-8000-000000000201',
        group_name: 'Thursday Games',
        organiser: 'Jim B',
        starts_at_utc: expect.stringMatching(/T19:00:00\.000Z$/),
        location: 'The Dice Box',
        status: 'open',
      })
      const startsAt = new Date(night!.starts_at_utc)
      expect(startsAt.getUTCDay()).toBe(4)
      const hoursAway = (startsAt.getTime() - Date.now()) / 3_600_000
      expect(hoursAway).toBeGreaterThan(0)
      expect(hoursAway).toBeLessThan(8 * 24)
    }
    expectUpcoming()

    query(persist, "UPDATE nights SET starts_at_utc = '2026-01-01T19:00:00.000Z', status = 'cancelled'")
    expect(seed('--persist-to', persist).status).toBe(0)
    expectUpcoming()
  })

  it('loads six suggestions for the seed night, and seeding again restores them', () => {
    const persist = join(dir, 'state')
    expect(seed('--persist-to', persist).status).toBe(0)
    const games = () =>
      query(
        persist,
        `SELECT s.name, s.name_key, s.preferred_players AS preferredPlayers, s.min_players AS minPlayers,
           s.max_players AS maxPlayers, m.role IS NOT NULL AS by_member
         FROM suggestions s JOIN nights n ON n.id = s.night_id
         LEFT JOIN memberships m ON m.group_id = n.group_id AND m.player_id = s.suggested_by AND m.removed_at IS NULL
         WHERE n.id = '00000000-0000-4000-8000-000000000201' AND s.withdrawn_at IS NULL ORDER BY s.created_at, s.id`,
      ) as { name: string; name_key: string; preferredPlayers: number; minPlayers: number | null; maxPlayers: number | null; by_member: number }[]
    const expectSeeded = () => {
      // The games and player ranges the night design shows (docs/design/screens/nights/NightDetail.png).
      expect(games().map(game => [game.name, playerRange(game)])).toEqual([
        ['Brass: Birmingham', { min: 3, max: 4 }],
        ['Cascadia', { min: 2, max: 4 }],
        ['Ark Nova', { min: 3, max: 4 }],
        ['Heat', { min: 4, max: 6 }],
        ['Wingspan', { min: 3, max: 5 }],
        ['Codenames', { min: 4, max: 8 }],
      ])
      for (const game of games()) {
        expect(game.name_key).toBe(nameKey(game.name))
        expect(game.by_member).toBe(1)
      }
    }
    expectSeeded()

    // A developer withdrew one and suggested it again under another ID.
    query(persist, "UPDATE suggestions SET withdrawn_at = '2026-12-02T00:00:00.000Z' WHERE name = 'Heat'")
    query(
      persist,
      `INSERT INTO suggestions (id, night_id, name, name_key, preferred_players, suggested_by, created_at)
       SELECT '00000000-0000-4000-8000-0000000003ff', night_id, 'HEAT', name_key, 2, suggested_by, created_at
       FROM suggestions WHERE name = 'Heat'`,
    )
    expect(seed('--persist-to', persist).status).toBe(0)
    expectSeeded()
  })

  it('loads a response from every member for the seed night, and seeding again restores them', () => {
    const persist = join(dir, 'state')
    expect(seed('--persist-to', persist).status).toBe(0)
    const expectSeeded = () => {
      // Everyone in Thursday Games has replied, as in docs/design/screens/nights/NightDetail.png.
      expect(
        query(
          persist,
          `SELECT r.attendance, group_concat(p.display_name, ', ' ORDER BY m.joined_at) AS names
           FROM responses r JOIN nights n ON n.id = r.night_id JOIN players p ON p.id = r.player_id
           JOIN memberships m ON m.group_id = n.group_id AND m.player_id = r.player_id AND m.removed_at IS NULL
           WHERE n.id = '00000000-0000-4000-8000-000000000201' GROUP BY r.attendance ORDER BY r.attendance DESC`,
        ),
      ).toEqual([
        { attendance: 'yes', names: 'Jim B, Sam K, Alex P, Priya R, Chris T, Dan W' },
        { attendance: 'no', names: 'Gus L' },
        { attendance: 'maybe', names: 'Ellie M, Fran O' },
      ])

      const rows = query(
        persist,
        `SELECT p.player_id, p.suggestion_id, p.rank, p.can_teach FROM preferences p
         JOIN suggestions s ON s.id = p.suggestion_id AND s.night_id = p.night_id AND s.withdrawn_at IS NULL
         ORDER BY p.player_id, p.rank`,
      ) as { player_id: string; suggestion_id: string; rank: number; can_teach: number }[]
      const players = [...new Set(rows.map(row => row.player_id))]
      expect(players).toHaveLength(8)
      for (const player of players) {
        const ranking = rows
          .filter(row => row.player_id === player)
          .map(row => ({ gameId: row.suggestion_id, rank: row.rank, canTeach: row.can_teach === 1 }))
        expect(saveResponseBodySchema.safeParse({ attendance: 'yes', ranking }).success).toBe(true)
      }

      expect(
        query(
          persist,
          `SELECT s.name, COUNT(*) AS ranked, SUM(p.can_teach AND r.attendance = 'yes') AS teachers
           FROM preferences p JOIN responses r ON r.night_id = p.night_id AND r.player_id = p.player_id
           JOIN suggestions s ON s.id = p.suggestion_id GROUP BY s.id ORDER BY s.created_at`,
        ),
      ).toEqual([
        { name: 'Brass: Birmingham', ranked: 5, teachers: 2 },
        { name: 'Cascadia', ranked: 4, teachers: 2 },
        { name: 'Ark Nova', ranked: 3, teachers: 1 },
        { name: 'Heat', ranked: 3, teachers: 0 },
        { name: 'Wingspan', ranked: 2, teachers: 1 },
        { name: 'Codenames', ranked: 2, teachers: 1 },
      ])
    }
    expectSeeded()

    query(persist, "UPDATE responses SET attendance = 'no'")
    query(persist, 'DELETE FROM preferences WHERE rank = 1')
    expect(seed('--persist-to', persist).status).toBe(0)
    expectSeeded()
  })

  it('fails when a seed file is bad', () => {
    const seeds = join(dir, 'seeds')
    execFileSync('mkdir', [seeds])
    writeFileSync(join(seeds, '0001.sql'), 'INSERT INTO no_such_table VALUES (1);')
    expect(seed('--persist-to', join(dir, 'state'), '--seeds', seeds).status).not.toBe(0)
  })
})
