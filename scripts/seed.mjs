// Loads the seed files in worker/seeds into the LOCAL D1 database, after applying the migrations.
//
//   npm run seed
//
// Local only, by construction: the Wrangler commands below always carry `--local`, and the only
// options this script accepts are `--persist-to <dir>` and `--seeds <dir>` (used by the tests). Any
// other argument, `--remote` and `--env` included, is refused. Seed files run in name order and must
// be idempotent (CREATE ... IF NOT EXISTS, INSERT OR REPLACE), so running this twice is safe.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const workerDir = fileURLToPath(new URL('../worker/', import.meta.url))

function refuse(message) {
  console.error(`seed: ${message}\nThis script only ever seeds the local database.`)
  process.exit(1)
}

let persistTo
let seedsDir = join(workerDir, 'seeds')
const args = process.argv.slice(2)
while (args.length > 0) {
  const flag = args.shift()
  if (flag === '--persist-to' || flag === '--seeds') {
    const value = args.shift()
    if (!value || value.startsWith('-')) refuse(`${flag} needs a directory`)
    if (flag === '--persist-to') persistTo = resolve(value)
    else seedsDir = resolve(value)
  } else {
    refuse(`unexpected argument "${flag}"`)
  }
}

const persist = persistTo ? ['--persist-to', persistTo] : []
const wrangler = (...wranglerArgs) =>
  execFileSync('npx', ['--no-install', 'wrangler', ...wranglerArgs], { cwd: workerDir, stdio: 'inherit' })

wrangler('d1', 'migrations', 'apply', 'DB', '--local', ...persist)

const files = readdirSync(seedsDir)
  .filter(name => name.endsWith('.sql'))
  .sort()
for (const file of files) {
  console.log(`seed: ${file}`)
  wrangler('d1', 'execute', 'DB', '--local', ...persist, '--file', join(seedsDir, file))
}
console.log(`seed: ${files.length} file(s) loaded into the local database`)
