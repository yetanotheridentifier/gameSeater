import type { Page, Request } from '@playwright/test'
import { APP_URL } from '../playwright.config.ts'
import { expect, test } from './fixtures.ts'

/**
 * Onboarding (S1) and Me (S15) in the production build under the production headers, so the CSP
 * guard covers the API calls too. The production build calls the production Worker, whose origin
 * the CSP allows; every request to a workers.dev origin is answered here and none leaves the
 * machine. What the Worker does with them is tested in worker/src/players.test.ts.
 */

const PRODUCTION_API = 'https://gameseater-api.dmgctrl.workers.dev'

const cors = {
  'Access-Control-Allow-Origin': APP_URL,
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH',
  'Access-Control-Allow-Headers': 'Content-Type,X-Player-Id,X-Player-Secret,X-Turnstile-Token',
  Vary: 'Origin',
}

const emptyList = { status: 200, headers: { ...cors, 'Content-Type': 'application/json' }, body: '[]' }

/** Answers the API as the Worker would, and records each request the page made. */
async function fakeWorker(page: Page): Promise<Request[]> {
  const requests: Request[] = []
  await page.route('https://*.workers.dev/**', async route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    requests.push(request)
    // The Nights tab, where a new player lands, loads their groups and nights: none yet.
    if (request.method() === 'GET') return route.fulfill(emptyList)
    const id = request.headers()['x-player-id']
    const body = request.postDataJSON() as { displayName?: string; delete?: true }
    if (body.delete) return route.fulfill({ status: 204, headers: cors })
    return route.fulfill({
      status: request.method() === 'POST' ? 201 : 200,
      headers: { ...cors, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, displayName: body.displayName }),
    })
  })
  return requests
}

test('a new player names themself, renames, and deletes themself', async ({ page }) => {
  const requests = await fakeWorker(page)
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'gameSeater' })).toBeVisible()
  await page.getByLabel('Your name in the group').fill('Sam K')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: 'Nights' })).toBeVisible()

  const tabs = page.getByRole('navigation', { name: 'Tabs' })
  await tabs.getByRole('button', { name: 'Me' }).click()
  await expect(page.getByRole('button', { name: /Name/ })).toContainText('Sam K')

  await page.getByRole('button', { name: /Name/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Change your name' })
  await sheet.getByLabel('Your name in the group').fill('Sam Kay')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByRole('button', { name: /Name/ })).toContainText('Sam Kay')

  await page.getByRole('button', { name: 'Delete me' }).click()
  await page.getByRole('alertdialog', { name: 'Delete me?' }).getByRole('button', { name: 'Delete me' }).click()
  await expect(page.getByLabel('Your name in the group')).toBeVisible()

  // Register, rename, delete: each to the production Worker, and every request carries the same identity.
  const writes = requests.filter(r => r.method() !== 'GET')
  expect(writes.map(r => `${r.method()} ${r.url().replace(/[0-9a-f-]{36}/, ':id')}`)).toEqual([
    `POST ${PRODUCTION_API}/players`,
    `PATCH ${PRODUCTION_API}/players/:id`,
    `PATCH ${PRODUCTION_API}/players/:id`,
  ])
  // Registration carries the token Cloudflare's real widget made with the test site key.
  expect(requests[0]!.headers()['x-turnstile-token']).toBe('XXXX.DUMMY.TOKEN.XXXX')
  const secret = requests[0]!.headers()['x-player-secret']
  expect(secret).toMatch(/^[0-9a-f]{32}$/)
  for (const request of requests) {
    expect(request.headers()['x-player-secret']).toBe(secret)
    expect(request.url()).not.toContain(secret)
    expect(request.postData() ?? '').not.toContain(secret!)
    expect(request.headers()['cookie']).toBeUndefined()
  }
  // Delete me forgets the identity on the device too.
  expect(await page.evaluate(() => localStorage.length)).toBe(0)
})

test("says gameSeater is resting when the Worker reports D1's daily limit, and keeps the name", async ({ page }) => {
  let limited = true
  await page.route('https://*.workers.dev/**', async route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    if (limited) {
      return route.fulfill({
        status: 503,
        headers: { ...cors, 'Content-Type': 'application/json', 'Retry-After': '3600' },
        body: JSON.stringify({ error: 'daily-limit' }),
      })
    }
    if (request.method() === 'GET') return route.fulfill(emptyList)
    const body = request.postDataJSON() as { displayName: string }
    return route.fulfill({
      status: 201,
      headers: { ...cors, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: request.headers()['x-player-id'], displayName: body.displayName }),
    })
  })
  await page.goto('/')
  await page.getByLabel('Your name in the group').fill('Sam K')
  await page.getByRole('button', { name: 'Continue' }).click()

  await expect(page.getByRole('heading', { name: 'gameSeater is resting' })).toBeVisible()
  await expect(page.getByText(/We hit today's free usage limit\. Everything is saved, and it will work again from \d\d:\d\d/)).toBeVisible()

  // Once the limit has reset, Try again returns to the name as it was, and registering works.
  limited = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByLabel('Your name in the group')).toHaveValue('Sam K')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: 'Nights' })).toBeVisible()
})
