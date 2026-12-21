import type { Locator, Page } from '@playwright/test'
import { fakeWorker, NIGHT_ID } from './fakeWorker.ts'
import { expect, test } from './fixtures.ts'

/**
 * My response (S9) and what it changes on the night (S6) and the list (S5), in the production build under
 * the production headers. The Worker's answers come from fakeWorker.ts.
 */

test.use({ timezoneId: 'Europe/London' })

const GAMES = ['Brass', 'Cascadia', 'Ark Nova', 'Heat']

async function openResponse(page: Page, games = GAMES) {
  const worker = await fakeWorker(page, { games })
  await page.goto(`/n/${NIGHT_ID}`)
  await page.getByRole('button', { name: 'My response' }).click()
  await expect(page.getByRole('heading', { name: 'My response' })).toBeVisible()
  return worker
}

/** The names in the ranking, in order. */
const ranked = (page: Page) =>
  page
    .getByRole('list', { name: 'Your ranking' })
    .getByRole('button')
    .evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')!.split(',')[0]))

const middle = async (locator: Locator) => {
  const { x, y, width, height } = (await locator.boundingBox())!
  return { x: x + width / 2, y: y + height / 2 }
}
const rankAll = async (page: Page, games: string[]) => {
  for (const game of games) await page.getByRole('button', { name: `Rank ${game}`, exact: true }).click()
}

/**
 * Drags with a finger, as the browser itself sees it: a list that scrolls instead would fail this. The
 * finger rests before it lifts: lifted at full speed it is a fling, and Chromium drops the click of a tap
 * that follows at once.
 */
async function touchDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, hold = 300) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
  for (let step = 1; step <= 10; step++) {
    const y = from.y + ((to.y - from.y) * step) / 10
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x, y }] })
  }
  await page.waitForTimeout(hold)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

test('a player ranks games by touch, says what they can teach and saves it all at once', async ({ page }) => {
  const { requests, response } = await openResponse(page)
  await expect(page.getByRole('navigation', { name: 'Tabs' }), 'the screen has the whole phone').toBeHidden()
  await page.getByRole('button', { name: 'Yes' }).tap()
  await rankAll(page, ['Brass', 'Cascadia', 'Ark Nova'])
  expect(await ranked(page)).toEqual(['Brass', 'Cascadia', 'Ark Nova'])

  await touchDrag(page, await middle(page.getByTestId('drag Ark Nova')), await middle(page.getByTestId('drag Brass')))
  await expect.poll(() => ranked(page)).toEqual(['Ark Nova', 'Brass', 'Cascadia'])
  await page.getByRole('checkbox', { name: 'Can teach Brass' }).tap()
  await expect(page.getByRole('checkbox', { name: 'Can teach Brass' })).toBeChecked()

  expect(requests.filter(request => request.method() === 'PUT')).toEqual([])
  await page.getByRole('button', { name: 'Save' }).tap()
  await expect(page.getByRole('button', { name: '1 coming' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Tabs' })).toBeVisible()
  expect(requests.filter(request => request.method() === 'PUT')).toHaveLength(1)
  expect(response().attendance).toBe('yes')
  expect(response().ranking.map(({ rank, canTeach }) => [rank, canTeach])).toEqual([[1, false], [2, true], [3, false]])
  await expect(page.getByRole('listitem').filter({ hasText: 'Brass' })).toContainText('Ranked by 1 · 2–4 players1 can teach')
  await expect(page.getByRole('listitem').filter({ hasText: 'Heat' })).toContainText('No teacher')

  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('button', { name: /Thursday Games.*Yes/ })).toBeVisible()
})

test('a player ranks games with the keyboard alone (NFR-9)', async ({ page }) => {
  const { response } = await openResponse(page)
  const press = async (key: string, times = 1) => {
    for (let i = 0; i < times; i++) await page.keyboard.press(key)
  }
  await page.getByRole('button', { name: 'Yes' }).focus()
  await press('Space')
  // Past Maybe and No to the first game; ranking it moves the focus to the next.
  await press('Tab', 3)
  await expect(page.getByRole('button', { name: 'Rank Brass' })).toBeFocused()
  await press('Enter', 3)
  await expect(page.getByRole('button', { name: 'Rank Heat' })).toBeFocused()
  expect(await ranked(page)).toEqual(['Brass', 'Cascadia', 'Ark Nova'])

  // Back to the last ranked game: its Can teach, then its name, which opens its actions.
  await press('Shift+Tab')
  await expect(page.getByRole('checkbox', { name: 'Can teach Ark Nova' })).toBeFocused()
  await press('Space')
  await press('Shift+Tab')
  await press('Enter')
  const sheet = page.getByRole('dialog', { name: 'Ark Nova · ranked 3' })
  await expect(sheet.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await press('Shift+Tab', 2) // Remove, then Move up: Move down is off for the last game.
  await expect(sheet.getByRole('button', { name: 'Move up' })).toBeFocused()
  await press('Enter')
  await expect(sheet).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Ark Nova, ranked 2, 2–4 players' })).toBeFocused()
  await expect(page.getByTestId('announcement')).toHaveText('Ark Nova is now 2 of 3.')
  expect(await ranked(page)).toEqual(['Brass', 'Ark Nova', 'Cascadia'])

  await page.getByRole('button', { name: 'Save' }).focus()
  await press('Enter')
  await expect(page.getByRole('button', { name: '1 coming' })).toBeVisible()
  expect(response().ranking.map(({ rank, canTeach }) => [rank, canTeach])).toEqual([[1, false], [2, true], [3, false]])
})

test('a game withdrawn while My response is open is dropped, said, and the rest saved', async ({ page }) => {
  const { games, response } = await openResponse(page)
  await page.getByRole('button', { name: 'Maybe' }).click()
  await expect(page.getByText("As a Maybe, you're seated after everyone who said Yes.")).toBeVisible()
  await rankAll(page, ['Brass', 'Cascadia', 'Heat'])
  const cascadia = [...games.values()].find(({ name }) => name === 'Cascadia')!
  games.delete(cascadia.id as string)
  const save = page.getByRole('button', { name: 'Save' })
  await save.click()
  await expect(
    page.getByText("Cascadia was withdrawn, so it's no longer in your ranking. Check it and save again."),
  ).toBeInViewport({ ratio: 1 })
  expect(await ranked(page)).toEqual(['Brass', 'Heat'])
  expect(response().attendance, 'nothing was saved').toBeNull()
  await save.click()
  await expect(page.getByRole('button', { name: '0 coming · 1 maybe' })).toBeVisible()
  expect(response().ranking.map(({ rank }) => rank)).toEqual([1, 2])
})

test('leaving with unsaved changes asks first', async ({ page }) => {
  const { response } = await openResponse(page)
  await page.getByRole('button', { name: 'No', exact: true }).click()
  await page.getByRole('button', { name: 'Back' }).click()
  const ask = page.getByRole('dialog', { name: 'Save your changes?' })
  await ask.getByRole('button', { name: 'Discard' }).click()
  await expect(page.getByRole('heading', { name: 'Thursday Games' })).toBeVisible()
  expect(response().attendance).toBeNull()

  await page.getByRole('button', { name: 'My response' }).click()
  await page.getByRole('button', { name: 'No', exact: true }).click()
  await page.getByRole('button', { name: 'Back' }).click()
  await ask.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'No', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(response().attendance).toBe('no')
})

test.describe('on a small phone', () => {
  const viewport = { width: 375, height: 667 }
  test.use({ viewport })

  test('a long ranking scrolls while a game is dragged past its edge, and every control is a full target', async ({ page }) => {
    const games = Array.from({ length: 14 }, (_, i) => `Game ${i + 1}`)
    await openResponse(page, games)
    await page.getByRole('button', { name: 'Yes' }).click()
    await rankAll(page, games)
    const first = page.getByTestId('drag Game 1')
    await first.scrollIntoViewIfNeeded()
    const save = page.getByRole('button', { name: 'Save' })
    await expect(save).toBeInViewport({ ratio: 1 })

    const handle = await middle(first)
    await touchDrag(page, handle, { x: handle.x, y: (await middle(save)).y }, 2500)
    await expect.poll(() => ranked(page)).toEqual([...games.slice(1), 'Game 1'])

    const row = page.getByRole('listitem').filter({ hasText: 'Game 2' })
    for (const target of [row.getByRole('button'), row.locator('label')]) {
      const { width, height } = (await target.boundingBox())!
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(48)
    }
  })

  test('the night still shows its games and My response with everything above them', async ({ page }) => {
    await fakeWorker(page, { games: GAMES })
    await page.goto(`/n/${NIGHT_ID}`)
    await expect(page.getByRole('button', { name: 'My response' })).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('listitem').filter({ hasText: 'Brass' })).toBeInViewport({ ratio: 1 })
  })
})
