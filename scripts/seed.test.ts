import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const seedScript = new URL('./seed.mjs', import.meta.url).pathname
const workerDir = new URL('../worker/', import.meta.url).pathname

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
    expect(query(persist, 'SELECT name FROM d1_migrations')).toEqual([{ name: '0001_baseline.sql' }])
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

  it('runs the seeds in worker/seeds against a fresh database', () => {
    const result = seed('--persist-to', join(dir, 'state'))
    expect(result.status, result.stderr).toBe(0)
  })

  it('fails when a seed file is bad', () => {
    const seeds = join(dir, 'seeds')
    execFileSync('mkdir', [seeds])
    writeFileSync(join(seeds, '0001.sql'), 'INSERT INTO no_such_table VALUES (1);')
    expect(seed('--persist-to', join(dir, 'state'), '--seeds', seeds).status).not.toBe(0)
  })
})
