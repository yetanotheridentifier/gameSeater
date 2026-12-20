import { readFileSync } from 'node:fs'
import { WORKER_URL } from '../playwright.config.ts'
import { expect, test } from './fixtures.ts'

/** The Content-Security-Policy line of the headers file Cloudflare Pages serves. */
function csp(): string {
  const headers = readFileSync(new URL('../app/public/_headers', import.meta.url), 'utf8')
  const line = headers.split('\n').find(l => l.trim().startsWith('Content-Security-Policy:'))
  if (!line) throw new Error('app/public/_headers has no Content-Security-Policy line')
  return line.slice(line.indexOf(':') + 1).trim()
}

test('the app loads on a mobile viewport with the production CSP', async ({ page }) => {
  const response = await page.goto('/')

  expect(page.viewportSize()?.width).toBeLessThan(500)
  await expect(page.getByRole('heading', { name: 'gameSeater' })).toBeVisible()
  // Without this the CSP check proves nothing: the server must be sending the production policy.
  expect(response?.headers()['content-security-policy']).toBe(csp())
})

test('the local Worker answers /health', async ({ request }) => {
  // The production build calls the deployed Worker's origin, which is all the CSP lets the page
  // reach, so this reaches the local Worker from the test runner instead.
  const response = await request.get(`${WORKER_URL}/health`)
  expect(response.status()).toBe(200)
  expect(await response.json()).toEqual({ ok: true })
})
