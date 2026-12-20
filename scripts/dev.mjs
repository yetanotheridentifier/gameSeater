// `npm run dev`: applies the local migrations, then runs the app (Vite) and the API Worker
// (`wrangler dev`, local environment, local D1) side by side until interrupted.
//
// The app reaches the Worker directly (http://localhost:8787): the Worker's local ALLOWED_ORIGINS
// already lists the Vite dev server, so there is no proxy to keep in step with the Worker's routes.
// Ports can be moved with APP_PORT and WORKER_PORT, but the app origin must stay in ALLOWED_ORIGINS.
// `--persist-to <dir>` moves the local database (used by the tests).
import { execFileSync, spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const workerDir = fileURLToPath(new URL('../worker/', import.meta.url))
const appPort = process.env.APP_PORT ?? '5173'
const workerPort = process.env.WORKER_PORT ?? '8787'

const args = process.argv.slice(2)
const persistAt = args.indexOf('--persist-to')
const persist = persistAt >= 0 && args[persistAt + 1] ? ['--persist-to', resolve(args[persistAt + 1])] : []

const npx = (cwd, ...npxArgs) => ['npx', ['--no-install', ...npxArgs], { cwd, stdio: 'inherit' }]

execFileSync(...npx(workerDir, 'wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', ...persist))

const children = [
  spawn(...npx(workerDir, 'wrangler', 'dev', '--port', workerPort, ...persist)),
  spawn(...npx(`${root}app`, 'vite', '--port', appPort, '--strictPort')),
]

let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill('SIGTERM')
  process.exitCode = code
}
for (const child of children) {
  child.on('exit', code => {
    if (!stopping) console.error('dev: one process exited, stopping the other')
    stop(code ?? 1)
  })
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0))
