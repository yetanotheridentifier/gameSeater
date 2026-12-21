import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const script = new URL('./creation-code.mjs', import.meta.url).pathname
const seedScript = new URL('./seed.mjs', import.meta.url).pathname
const workerDir = new URL('../worker/', import.meta.url).pathname

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gameseater-code-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const run = (...args: string[]) => spawnSync('node', [script, ...args], { encoding: 'utf8', timeout: 120_000 })

function query(persist: string, sql: string): unknown[] {
  const out = execFileSync(
    'npx',
    ['--no-install', 'wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', persist, '--command', sql, '--json'],
    { cwd: workerDir, encoding: 'utf8' },
  )
  return (JSON.parse(out) as { results: unknown[] }[])[0]!.results
}

describe('creation code script', () => {
  it.each([[[]], [['--env']], [['--env', 'staging']], [['--remote']], [['--local', '--env', 'production']]])(
    'refuses %j without touching a database',
    args => {
      const result = run(...args)
      expect(result.status).not.toBe(0)
      expect(result.stdout).toBe('')
    },
  )

  it('stores only the hash of a new code, and prints the code once', () => {
    const persist = join(dir, 'state')
    expect(spawnSync('node', [seedScript, '--persist-to', persist, '--seeds', dir]).status).toBe(0)

    const result = run('--local', '--persist-to', persist)
    expect(result.status, result.stderr).toBe(0)
    const printed = /^([a-z2-7]{4})-([a-z2-7]{4})-([a-z2-7]{4})-([a-z2-7]{4})$/m.exec(result.stdout)
    expect(printed).not.toBeNull()
    const code = printed!.slice(1).join('')

    const rows = query(persist, 'SELECT code_hash, used_at FROM creation_codes') as { code_hash: string }[]
    expect(rows).toEqual([{ code_hash: createHash('sha256').update(code).digest('hex'), used_at: null }])
    expect(result.stderr).not.toContain(code)
  })
})
