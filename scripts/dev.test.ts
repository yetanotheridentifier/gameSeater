import { type ChildProcess, spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const devScript = new URL('./dev.mjs', import.meta.url).pathname

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
    server.on('error', reject)
  })
}

async function waitFor(url: string, init?: RequestInit): Promise<Response> {
  const deadline = Date.now() + 90_000
  for (;;) {
    try {
      return await fetch(url, init)
    } catch (error) {
      if (Date.now() > deadline) throw error
      await new Promise(r => setTimeout(r, 500))
    }
  }
}

describe('npm run dev', () => {
  let child: ChildProcess
  let appPort: number
  let workerPort: number

  beforeAll(async () => {
    appPort = await freePort()
    workerPort = await freePort()
    child = spawn('node', [devScript, '--persist-to', '.wrangler/dev-test-state'], {
      env: { ...process.env, APP_PORT: String(appPort), WORKER_PORT: String(workerPort) },
      stdio: 'ignore',
      detached: true,
    })
  }, 30_000)

  afterAll(() => {
    if (child.pid) process.kill(-child.pid, 'SIGTERM')
  })

  it('serves the app and the Worker together', async () => {
    const health = await waitFor(`http://localhost:${workerPort}/health`)
    expect(await health.json()).toEqual({ ok: true })
    const app = await waitFor(`http://localhost:${appPort}/`)
    expect(app.status).toBe(200)
    expect(await app.text()).toContain('<div id="root">')
  }, 120_000)

  it('lets the app origin call the Worker (CORS)', async () => {
    const response = await waitFor(`http://localhost:${workerPort}/health`, {
      headers: { Origin: 'http://localhost:5173' },
    })
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173')
  }, 120_000)
})
