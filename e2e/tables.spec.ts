import type { NightResponses } from '@gameseater/core'
import type { Page } from '@playwright/test'
import { fakeWorker, NIGHT_ID, personId, player } from './fakeWorker.ts'
import { expect, test } from './fixtures.ts'

/**
 * Table plans (S10) in the production build under the production headers: the real optimiser runs in its
 * Web Worker, so the automatic CSP guard covers HiGHS as members' phones get it. The Worker's answers come
 * from fakeWorker.ts; what the real one gives members, and refuses them, is tested in worker/src.
 */

test.use({ timezoneId: 'Europe/London' })

const GAMES = ['Brass', 'Cascadia', 'Ark Nova']
const gameId = (name: string) => `00000000-0000-4000-8000-${String(301 + GAMES.indexOf(name)).padStart(12, '0')}`
const reply = (n: number, displayName: string, attendance: 'yes' | 'maybe', games: string[], teaches = false) => ({
  playerId: personId(n),
  displayName,
  attendance,
  ranking: games.map((name, i) => ({ gameId: gameId(name), rank: i + 1, canTeach: teaches && i === 0 })),
})
/** Every game takes 2 to 4, best with 3. The one best plan seats Jim, Sam and Priya at Brass. */
const REPLIES: NightResponses = [
  reply(1, player.displayName, 'yes', ['Brass'], true),
  reply(2, 'Sam K', 'yes', ['Brass']),
  reply(3, 'Priya R', 'yes', ['Brass']),
  reply(4, 'Chris T', 'yes', ['Cascadia'], true),
  reply(5, 'Dan W', 'yes', ['Cascadia', 'Brass']),
  reply(6, 'Ellie M', 'maybe', ['Cascadia']),
  reply(7, 'Fran O', 'maybe', ['Ark Nova']),
]

const table = (page: Page, name: string) => page.getByRole('region', { name })
const rows = (page: Page, name: string) => table(page, name).getByRole('listitem').allTextContents()

async function openPlanning(page: Page, replies = REPLIES, games = GAMES) {
  const worker = await fakeWorker(page, { games, replies })
  await page.goto(`/n/${NIGHT_ID}`)
  await page.getByRole('button', { name: /^Plan tables/ }).click()
  await expect(page.getByRole('heading', { name: 'Plan tables' })).toBeVisible()
  return worker
}
async function lockAndPlan(page: Page) {
  await page.getByRole('button', { name: 'Lock and plan' }).click()
  await expect(page.getByRole('heading', { name: 'Tables', exact: true })).toBeVisible({ timeout: 30_000 })
}

test('the organiser locks, plans, moves a player by keyboard and publishes; a member then sees the tables', async ({ page }) => {
  const worker = await openPlanning(page)
  await expect(page.getByRole('navigation', { name: 'Tabs' }), 'the screen has the whole phone').toBeHidden()
  await expect(page.getByRole('listitem').filter({ hasText: 'Not replied' })).toHaveText('Not replied2Gus L, Hana J')
  await lockAndPlan(page)
  await expect(page.getByText('5 got their 1st choice.')).toBeVisible()
  expect(await rows(page, 'Table 1: Brass')).toEqual(['Jim BYouTeaching1st', 'Sam K1st', 'Priya R1st'])
  expect(await rows(page, 'Table 2: Cascadia')).toEqual(['Chris TTeaching1st', 'Dan W1st', 'Ellie MMaybe · if coming1st'])
  expect(await rows(page, 'Not seated')).toEqual(['Fran OMaybe'])

  // Chris moves away: Cascadia is short of a player, so the plan cannot be published until it is put right.
  const chris = page.getByRole('button', { name: /^Move Chris T/ })
  await chris.focus()
  await page.keyboard.press('Enter')
  const sheet = page.getByRole('dialog', { name: 'Move Chris T' })
  await expect(sheet.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Shift+Tab') // Not seated, the last choice.
  await expect(sheet.getByRole('button', { name: 'Not seated' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(sheet).toHaveCount(0)
  await expect(chris, 'the focus follows the player').toBeFocused()
  await expect(page.getByTestId('announcement')).toHaveText('Chris T has no seat now.')
  await expect(page.getByRole('alert')).toHaveText('1 table is outside its player range. Fix it to publish.')
  await expect(page.getByRole('button', { name: 'Publish to the group' })).toBeDisabled()

  await page.getByRole('button', { name: /^Move Sam K/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: /^Cascadia/ }).click()
  await expect(page.getByRole('alert')).toHaveText('Cascadia has no teacher. You can publish; players will see this.')
  await page.getByRole('button', { name: 'Publish to the group' }).click()
  await expect(page.getByText('Members can see this plan')).toBeVisible()
  expect(worker.published()?.map(({ playerIds }) => playerIds)).toEqual([
    [1, 3].map(personId),
    [2, 5, 6].map(personId),
  ])

  // Edited after publishing: members keep the plan they have.
  await page.getByRole('button', { name: /^Move Ellie M/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Not seated' }).click()
  await expect(page.getByRole('button', { name: 'Publish changes' })).toBeEnabled()
  worker.stopManaging()
  await page.reload()
  await page.goto(`/n/${NIGHT_ID}`)
  await expect(page.getByRole('button', { name: /^Plan tables/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Your table/ })).toHaveText('Your tableBrassJim B teaching · 2 players')
  await page.getByRole('button', { name: 'See all tables' }).click()
  await expect(table(page, 'Table 2: Cascadia')).toContainText('No teacher: someone will need to learn the rules first')
  expect(await rows(page, 'Table 1: Brass')).toEqual(['Jim BYouTeaching', 'Priya R'])
  expect(await rows(page, 'Table 2: Cascadia')).toEqual(['Sam K', 'Dan W', 'Ellie MMaybe · if coming'])
  await expect(page.locator('main')).not.toContainText(/1st|2nd|choice|ranked|Not seated/)
})

const SHARED = (origin: string) =>
  [
    'Thursday Games · Thu 8 Jan, 19:00',
    'The Dice Box',
    '',
    'Table 1: Brass',
    'Jim B (teaching), Sam K, Priya R',
    '',
    'Table 2: Cascadia',
    'Chris T (teaching), Dan W, Ellie M (if coming)',
    '',
    'Not seated: Fran O (if coming)',
    '',
    `Full plan: ${origin}/n/${NIGHT_ID}`,
  ].join('\n')

test('the organiser shares the published plan as text, and copies exactly that; a member has no share button', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const worker = await openPlanning(page)
  await lockAndPlan(page)
  await expect(page.getByRole('button', { name: /^Share/ }), 'nothing to share before publishing').toHaveCount(0)
  await page.getByRole('button', { name: 'Publish to the group' }).click()
  await expect(page.getByText('Members can see this plan')).toBeVisible()

  await page.getByRole('button', { name: 'Share as text' }).click()
  await expect(page.getByRole('heading', { name: 'Share plan' })).toBeVisible()
  const expected = SHARED(new URL(page.url()).origin)
  await expect(page.getByTestId('plan-text')).toHaveText(expected)
  await page.getByRole('button', { name: 'Copy' }).click()
  await expect(page.getByText('Copied. Paste it into your group chat.')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected)

  // Back to the tables, and a member sees the plan but nothing to share.
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByText('Members can see this plan')).toBeVisible()
  worker.stopManaging()
  await page.goto(`/n/${NIGHT_ID}`)
  await page.getByRole('button', { name: 'See all tables' }).click()
  await expect(table(page, 'Table 1: Brass')).toBeVisible()
  await expect(page.getByRole('button', { name: /share/i })).toHaveCount(0)
})

test('Share hands the text alone to the share sheet, from the tap, and closing the sheet is no error', async ({ page }) => {
  await page.addInitScript(() => {
    const shared: unknown[] = []
    Object.assign(window, { __shared: shared })
    navigator.share = async data => {
      shared.push(data)
      throw new DOMException('closed', 'AbortError')
    }
  })
  await openPlanning(page)
  await lockAndPlan(page)
  await page.getByRole('button', { name: 'Publish to the group' }).click()
  await page.getByRole('button', { name: 'Share as text' }).click()
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  expect(await page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared)).toEqual([
    { text: SHARED(new URL(page.url()).origin) },
  ])
  await expect(page.getByRole('status')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Share plan' })).toBeVisible()
})

test('a player left out of the published plan is told so on the night, and a draft that seats them changes nothing', async ({
  page,
}) => {
  const worker = await openPlanning(page)
  await lockAndPlan(page)
  const moveJim = async (to: RegExp) => {
    await page.getByRole('button', { name: /^Move Jim B/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: to }).click()
  }
  await moveJim(/^Not seated/)
  await page.getByRole('button', { name: 'Publish to the group' }).click()
  await expect(page.getByText('Members can see this plan')).toBeVisible()
  await moveJim(/^Brass/)
  await expect(page.getByRole('button', { name: 'Publish changes' })).toBeEnabled()
  await page.getByRole('button', { name: 'Share the plan members see' }).click()
  await expect(page.getByTestId('plan-text')).toContainText('Not seated: Jim B, Fran O (if coming)')

  worker.stopManaging()
  await page.goto(`/n/${NIGHT_ID}`)
  await expect(page.getByText("You don't have a seat yet")).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('button', { name: /^Your table/ })).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText('Fran O')
  await page.getByRole('button', { name: 'See all tables' }).click()
  expect(await rows(page, 'Table 1: Brass')).toEqual(['Sam K', 'Priya R'])
  await expect(page.locator('main')).not.toContainText(/Fran O|Not seated/)
})

test('unlocking asks first, then takes the plan back', async ({ page }) => {
  await openPlanning(page)
  await lockAndPlan(page)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await page.getByRole('dialog', { name: 'Unlock responses?' }).getByRole('button', { name: 'Unlock responses' }).click()
  await expect(page.getByRole('button', { name: 'Lock and plan' })).toBeVisible()
})

test('nothing of the optimiser is fetched until a night is planned', async ({ page }) => {
  const fetched: string[] = []
  page.on('request', request => fetched.push(request.url()))
  await openPlanning(page)
  const solver = () => fetched.filter(url => /highs|solver/.test(url))
  expect(solver()).toEqual([])
  await lockAndPlan(page)
  expect(solver().length).toBeGreaterThan(0)
})

test.describe('on a small phone', () => {
  test.use({ viewport: { width: 375, height: 667 } })

  test('a sheet with every game on a full night scrolls, and keeps Cancel in reach', async ({ page }) => {
    const more = Array.from({ length: 27 }, (_, i) => `Game ${i + 1}`)
    await openPlanning(page, REPLIES, [...GAMES, ...more])
    await lockAndPlan(page)
    const dan = page.getByRole('button', { name: /^Move Dan W/ })
    expect((await dan.boundingBox())!.height).toBeGreaterThanOrEqual(48)
    await dan.click()
    const sheet = page.getByRole('dialog', { name: 'Move Dan W' })
    await expect(sheet.getByRole('heading')).toBeInViewport({ ratio: 1 })
    await expect(sheet.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 })
    await sheet.getByRole('button', { name: /^Game 27/ }).click()
    await expect(table(page, 'Table 3: Game 27')).toContainText('Dan WNot ranked')
  })

  test('the organiser’s night still shows a game under everything above it', async ({ page }) => {
    await fakeWorker(page, { games: GAMES, replies: REPLIES })
    await page.goto(`/n/${NIGHT_ID}`)
    await expect(page.getByRole('button', { name: /^Plan tables/ })).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('listitem').filter({ hasText: 'Brass' })).toBeInViewport({ ratio: 1 })
  })
})
