import type { Page, Request } from '@playwright/test'
import { APP_URL } from '../playwright.config.ts'
import { expect, test } from './fixtures.ts'

/**
 * Nights (S5, S6, S7, S16) in the production build under the production headers, so the CSP guard
 * covers them. Requests to the Worker are answered here; what the Worker does with them is tested in
 * worker/src/nights.test.ts.
 */

test.use({ timezoneId: 'Europe/London' })

const cors = {
  'Access-Control-Allow-Origin': APP_URL,
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE',
  'Access-Control-Allow-Headers': 'Content-Type,X-Player-Id,X-Player-Secret,X-Turnstile-Token',
  Vary: 'Origin',
}
const json = (status: number, body: unknown) => ({
  status,
  headers: { ...cors, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const player = {
  id: '00000000-0000-4000-8000-000000000001',
  secret: '5eed0000000000000000000000000001',
  displayName: 'Jim B',
  registered: true,
}
const GROUP_ID = '00000000-0000-4000-8000-000000000101'
const NIGHT_ID = '00000000-0000-4000-8000-000000000201'

/** Answers the API with one group and whatever nights the page has created, and records requests. */
async function fakeWorker(page: Page): Promise<Request[]> {
  const requests: Request[] = []
  const nights = new Map<string, Record<string, unknown>>()
  await page.addInitScript(stored => localStorage.setItem('gameseater.player', stored), JSON.stringify(player))
  await page.route('https://*.workers.dev/**', async route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    requests.push(request)
    const { pathname } = new URL(request.url())
    if (pathname === '/groups') {
      return route.fulfill(json(200, [{ id: GROUP_ID, name: 'Thursday Games', memberCount: 9, role: 'admin' }]))
    }
    if (pathname === `/groups/${GROUP_ID}/locations`) return route.fulfill(json(200, ['The Dice Box', 'The Cardboard Café']))
    if (pathname === `/groups/${GROUP_ID}/nights`) {
      const { id, startsAt, location } = request.postDataJSON() as Record<string, string>
      const night = { id, startsAt, location, groupId: GROUP_ID, groupName: 'Thursday Games', status: 'open' }
      nights.set(id!, night)
      return route.fulfill(json(201, { ...night, canEdit: true, canDelete: true }))
    }
    if (pathname === '/nights') return route.fulfill(json(200, [...nights.values()]))
    const id = pathname.replace('/nights/', '')
    const night = nights.get(id)
    if (!night) return route.fulfill(json(404, { error: 'not-found' }))
    if (request.method() === 'PATCH') nights.set(id, { ...night, status: 'cancelled' })
    const cancelled = nights.get(id)!.status === 'cancelled'
    return route.fulfill(json(200, { ...nights.get(id), canEdit: !cancelled, canDelete: true }))
  })
  return requests
}

test('a member plans a night with a suggested location, then cancels it', async ({ page }) => {
  const requests = await fakeWorker(page)
  await page.goto('/')
  await expect(page.getByText('No nights planned yet.')).toBeVisible()
  await page.getByRole('button', { name: 'New night' }).click()
  await page.getByLabel('Date').fill('2099-07-09')
  await page.getByLabel('Start').fill('19:00')
  await page.getByLabel('Location').fill('The')
  await page.getByRole('button', { name: 'The Dice Box' }).click()
  await expect(page.getByLabel('Location')).toHaveValue('The Dice Box')
  await page.getByRole('button', { name: 'Create' }).click()

  await expect(page.getByText('Thu 9 Jul · 19:00')).toBeVisible()
  // 19:00 in London in summer is 18:00 UTC, which is what the server stores (NFR-8).
  const created = requests.find(request => request.url().endsWith(`/groups/${GROUP_ID}/nights`))
  expect(created?.postDataJSON()).toMatchObject({ startsAt: '2099-07-09T18:00:00.000Z', timeZone: 'Europe/London' })

  await page.getByRole('button', { name: 'Edit night' }).click()
  await page.getByRole('button', { name: 'Cancel night' }).click()
  await page.getByRole('dialog', { name: 'Cancel this night?' }).getByRole('button', { name: 'Cancel night' }).click()
  await expect(page.getByRole('heading', { name: 'This night is cancelled' })).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('button', { name: /Thursday Games.*Cancelled/ })).toBeVisible()
})

test('a share link that is not for this player says so, and shows no ID', async ({ page }) => {
  await fakeWorker(page)
  await page.goto(`/n/${NIGHT_ID}`)
  await expect(page.getByRole('heading', { name: "This link doesn't work" })).toBeVisible()
  await expect(page).toHaveURL(`${APP_URL}/`)
  await expect(page.getByText(NIGHT_ID)).toHaveCount(0)
  await page.getByRole('button', { name: 'Go to my nights' }).click()
  await expect(page.getByRole('heading', { name: 'Nights' })).toBeVisible()
})
