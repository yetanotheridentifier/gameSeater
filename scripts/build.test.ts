import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * The optimiser dev page is in preview builds only (`VITE_DEV_PAGE=true`, set by deploy.yml for pull
 * requests). This builds the app both ways, as deploy.yml does, and checks what each output holds. Both
 * have HiGHS, kept out of what the app loads and stores until a night is planned.
 */
const appDir = new URL('../app/', import.meta.url).pathname
const vite = new URL('../node_modules/.bin/vite', import.meta.url).pathname

const PRODUCTION_API = 'https://gameseater-api.dmgctrl.workers.dev'
const PREVIEW_API = 'https://gameseater-api-preview.dmgctrl.workers.dev'

/** Text the dev page's code carries and nothing else in the app does. */
const DEV_PAGE_MARKER = 'gameSeater optimiser dev page'

const HIGHS = /assets\/highs-[\w-]+\.wasm$/

function build(outDir: string, devPage: boolean): void {
  const env = { ...process.env }
  delete env.VITE_DEV_PAGE
  delete env.VITE_API_URL
  // As deploy.yml builds a pull request's preview: the dev page, and the preview Worker.
  if (devPage) {
    env.VITE_DEV_PAGE = 'true'
    env.VITE_API_URL = PREVIEW_API
  }
  const run = spawnSync(vite, ['build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: appDir,
    env,
    encoding: 'utf8',
  })
  if (run.status !== 0) throw new Error(`vite build failed:\n${run.stdout}\n${run.stderr}`)
}

function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

const containing = (dir: string, text: string) =>
  files(dir).filter((file) => /\.(js|html)$/.test(file) && readFileSync(file, 'utf8').includes(text))

let root: string
let production: string
let preview: string

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'gameseater-build-'))
  production = join(root, 'production')
  preview = join(root, 'preview')
  build(production, false)
  build(preview, true)
}, 120_000)

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('the production build', () => {
  it('has the app shell', () => {
    expect(existsSync(join(production, 'index.html'))).toBe(true)
  })

  it('sets no iOS status bar style, so an installed app is laid out to the bottom edge', () => {
    const html = readFileSync(join(production, 'index.html'), 'utf8')
    expect(html).not.toContain('apple-mobile-web-app-status-bar-style')
    expect(html).toContain('apple-mobile-web-app-capable')
  })

  it('has no dev page and no chunk of it', () => {
    expect(existsSync(join(production, 'dev.html'))).toBe(false)
    expect(containing(production, DEV_PAGE_MARKER)).toEqual([])
  })

  it('calls the production API Worker', () => {
    expect(containing(production, PRODUCTION_API).length).toBeGreaterThan(0)
    expect(containing(production, PREVIEW_API)).toEqual([])
  })

  it('has HiGHS as a same-origin asset, in neither the page nor what the service worker stores ahead', () => {
    expect(files(production).filter((f) => f.endsWith('.wasm'))).toEqual([expect.stringMatching(HIGHS)])
    const loading = containing(production, 'highs.wasm').map((file) => basename(file))
    expect(loading.length).toBeGreaterThan(0)
    const page = readFileSync(join(production, 'index.html'), 'utf8')
    const stored = readFileSync(join(production, 'sw.js'), 'utf8')
    expect(stored).toContain('index.html')
    expect(stored).not.toMatch(/highs|solver/)
    for (const file of loading) {
      expect(page).not.toContain(file)
      expect(stored).not.toContain(file)
    }
  })
})

describe('the preview build', () => {
  it('has the dev page and its code', () => {
    expect(existsSync(join(preview, 'dev.html'))).toBe(true)
    expect(containing(preview, DEV_PAGE_MARKER).length).toBeGreaterThan(0)
  })

  it('calls the preview API Worker', () => {
    expect(containing(preview, PREVIEW_API).length).toBeGreaterThan(0)
  })

  it('emits HiGHS as a same-origin asset', () => {
    const wasm = files(preview).filter((f) => f.endsWith('.wasm'))
    expect(wasm).toEqual([expect.stringMatching(HIGHS)])
  })
})
