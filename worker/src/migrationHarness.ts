import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTestHarness } from 'wrangler'

/**
 * Test support for a migration survival test: a local D1 with the migrations before `version` applied the
 * way `wrangler d1 migrations apply` does, so rows can be written as they stood, then `apply` copies the
 * migration under test in and applies it. Not imported by the Worker.
 */
const MIGRATIONS = new URL('../migrations/', import.meta.url).pathname

export type MigrationHarness = {
  db: D1Database
  /** Applies the migration whose file name starts with `version`, and any before it not yet applied. */
  apply: () => Promise<void>
  close: () => Promise<void>
}

export async function migrationHarness(version: string): Promise<MigrationHarness> {
  const dir = await mkdtemp(join(tmpdir(), `gameseater-${version}-`))
  const migrations = join(dir, 'migrations')
  await mkdir(migrations)
  const files = (await readdir(MIGRATIONS)).filter(file => file.endsWith('.sql')).sort()
  for (const file of files.filter(name => name < version)) await copyFile(join(MIGRATIONS, file), join(migrations, file))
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
  const harness = createTestHarness({ workers: [{ configPath: config, secrets: { TURNSTILE_SECRET_KEY: 'unused' } }] })
  await harness.listen()
  const worker = harness.getWorker<Env>()
  await worker.applyD1Migrations('DB')
  const db = (await worker.getEnv()).DB
  return {
    db,
    apply: async () => {
      const file = files.find(name => name.startsWith(version))
      if (!file) throw new Error(`no migration ${version}`)
      await copyFile(join(MIGRATIONS, file), join(migrations, file))
      await harness.getWorker<Env>().applyD1Migrations('DB')
    },
    close: async () => {
      await harness.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}
