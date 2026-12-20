// Issues one single-use group creation code (FR-GR-1) and prints it once. The database keeps only the
// code's SHA-256; the code itself is shown here and nowhere else, so pass it on and do not save it.
//
//   npm run creation-code -- --env production    the live database (needs `wrangler login`)
//   npm run creation-code -- --env preview       the preview database
//   npm run creation-code -- --local             the local database (`--persist-to <dir>` for tests)
//
// See docs/operations.md, "Group creation codes".
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const workerDir = fileURLToPath(new URL('../worker/', import.meta.url))
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'
const LENGTH = 16

function refuse(message) {
  console.error(`creation-code: ${message}\nUse --env production, --env preview or --local.`)
  process.exit(1)
}

let target
let persistTo
const args = process.argv.slice(2)
while (args.length > 0) {
  const flag = args.shift()
  if (flag === '--env') {
    const env = args.shift()
    if (env !== 'production' && env !== 'preview') refuse('--env must be production or preview')
    if (target) refuse('name one database')
    target = env
  } else if (flag === '--local') {
    if (target) refuse('name one database')
    target = 'local'
  } else if (flag === '--persist-to') {
    const value = args.shift()
    if (!value || value.startsWith('-')) refuse('--persist-to needs a directory')
    persistTo = resolve(value)
  } else {
    refuse(`unexpected argument "${flag}"`)
  }
}
if (!target) refuse('no database named')
if (persistTo && target !== 'local') refuse('--persist-to is for --local only')

// 16 characters of 5 random bits each (80 bits). 256 is a multiple of 32, so `% 32` has no bias.
const code = Array.from(randomBytes(LENGTH), byte => ALPHABET[byte % ALPHABET.length]).join('')
const hash = createHash('sha256').update(code).digest('hex')
const createdAt = new Date().toISOString()

// `wrangler d1 execute` takes no bound parameters, so the statement carries the two values inline.
// Both are made above, never typed in, and checked against their exact shapes first.
if (!/^[0-9a-f]{64}$/.test(hash) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(createdAt)) {
  refuse('internal error making the code')
}
const sql = `INSERT INTO creation_codes (code_hash, created_at) VALUES ('${hash}', '${createdAt}')`

const where = target === 'local' ? ['--local', ...(persistTo ? ['--persist-to', persistTo] : [])] : ['--remote', '--env', target]
// Wrangler's own output goes to stderr, so stdout holds the code and nothing else.
execFileSync('npx', ['--no-install', 'wrangler', 'd1', 'execute', 'DB', ...where, '--command', sql], {
  cwd: workerDir,
  stdio: ['ignore', process.stderr, process.stderr],
})

console.error(`creation-code: stored a new code for the ${target} database. It works once.`)
console.log(code.match(/.{4}/g).join('-'))
