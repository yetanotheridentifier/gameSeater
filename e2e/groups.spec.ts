import type { Request } from '@playwright/test'
import { APP_URL } from '../playwright.config.ts'
import { expect, test } from './fixtures.ts'

/**
 * The invite link (S1, S4, S16) in the production build under the production headers, so the CSP
 * guard covers it. Requests to the Worker are answered here; what the Worker does with them is
 * tested in worker/src/groups.test.ts.
 */

const cors = {
  'Access-Control-Allow-Origin': APP_URL,
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH',
  'Access-Control-Allow-Headers': 'Content-Type,X-Player-Id,X-Player-Secret,X-Turnstile-Token',
  Vary: 'Origin',
}
const json = (status: number, body: unknown) => ({
  status,
  headers: { ...cors, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const GROUP_ID = '00000000-0000-4000-8000-000000000101'
const CODE = 'seedthursdaygame'

test('a new player opens an invite link, names themself, and joins the group', async ({ page }) => {
  const requests: Request[] = []
  let playerId = ''
  await page.route('https://*.workers.dev/**', async route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    requests.push(request)
    const path = new URL(request.url()).pathname
    const detail = {
      id: GROUP_ID,
      name: 'Thursday Games',
      role: 'member',
      codeIssuedAt: '2026-12-01T00:00:00.000Z',
      members: [{ id: playerId || GROUP_ID, displayName: 'Sam K', role: 'member' }],
    }
    if (path === '/groups/invite') return route.fulfill(json(200, { id: GROUP_ID, name: 'Thursday Games', memberNames: ['Jim B'] }))
    if (path === '/players') {
      playerId = request.headers()['x-player-id']!
      return route.fulfill(json(201, { id: playerId, displayName: 'Sam K' }))
    }
    if (path === '/groups') return route.fulfill(json(200, []))
    if (path === '/groups/join') return route.fulfill(json(200, detail))
    if (path === `/groups/${GROUP_ID}`) return route.fulfill(json(200, detail))
    return route.fulfill(json(404, { error: 'not-found' }))
  })

  await page.goto(`/join#g=${GROUP_ID}&c=${CODE}`)
  await expect(page.getByRole('heading', { name: 'Join Thursday Games' })).toBeVisible()
  await expect(page).toHaveURL(`${APP_URL}/`)
  await page.getByLabel('Your name in the group').fill('Sam K')
  await page.getByRole('button', { name: 'Continue' }).click()

  await expect(page.getByText('1 member')).toBeVisible()
  await page.getByRole('button', { name: 'Join' }).click()
  await expect(page.getByRole('heading', { name: 'Thursday Games' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Share invite link/ })).toBeVisible()

  // The code travels only in request bodies, never in a URL.
  for (const request of requests) expect(request.url()).not.toContain(CODE)
  const join = requests.find(request => request.url().endsWith('/groups/join'))
  expect(join?.postDataJSON()).toEqual({ groupId: GROUP_ID, code: CODE })
})

test('an invite link whose code the server refuses says so, and names no group', async ({ page }) => {
  await page.route('https://*.workers.dev/**', route =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: cors })
      : route.fulfill(json(404, { error: 'not-found' })),
  )
  await page.goto(`/join#g=${GROUP_ID}&c=${CODE}`)
  await expect(page.getByRole('heading', { name: 'This invite link no longer works' })).toBeVisible()
  await expect(page.getByText('Ask the group admin for a new one.')).toBeVisible()
})
