import type { Locator } from '@playwright/test'
import { APP_URL } from '../playwright.config.ts'
import { fakeWorker, GROUP_ID, NIGHT_ID } from './fakeWorker.ts'
import { expect, test } from './fixtures.ts'

/**
 * Nights (S5, S6, S7, S16) in the production build under the production headers, so the CSP guard
 * covers them. The Worker's answers come from fakeWorker.ts.
 */

test.use({ timezoneId: 'Europe/London' })

test('a member plans a night with a suggested location, then cancels it', async ({ page }) => {
  const { requests } = await fakeWorker(page)
  await page.goto('/')
  await expect(page.getByText('No nights planned yet.')).toBeVisible()
  await page.getByRole('button', { name: 'New night' }).click()
  await page.getByLabel('Date').fill('2099-07-09')
  await page.getByLabel('Start hour').selectOption('19')
  await page.getByLabel('Start minute').selectOption('00')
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

test.describe('on a small phone', () => {
  // The smallest phone the design system asks for, and about what its keyboard covers.
  const viewport = { width: 375, height: 667 }
  const KEYBOARD = 260
  test.use({ viewport })

  const box = async (locator: Locator) => (await locator.boundingBox())!

  test('a member suggests a game, is led to rank it when it is typed again, edits it and withdraws it',async ({ page }) => {
    await fakeWorker(page)
    await page.goto('/')
    await page.getByRole('button', { name: 'New night' }).click()
    await page.getByLabel('Location').fill("Jim's")
    await page.getByRole('button', { name: 'Create' }).click()
    await page.getByRole('button', { name: 'Yes' }).click() // only a Yes suggests

    await page.getByRole('button', { name: 'Suggest a game' }).click()
    await page.getByLabel('Game', { exact: true }).fill('Brass: Birmingham')
    await page.getByRole('button', { name: 'More best' }).click()
    // Enter puts the keyboard away; it does not add the game.
    await page.getByLabel('Game', { exact: true }).press('Enter')
    const add = page.getByRole('button', { name: 'Add' })
    await expect(add).toBeVisible()
    await add.click()
    await expect(page.getByText('Games · 1')).toBeVisible()
    await expect(page.getByText('Ranked by 0 · 4–6 players')).toBeVisible()

    // Enough games that the list scrolls and the first is out of sight.
    for (let i = 1; i <= 8; i++) {
      await page.getByRole('button', { name: 'Suggest', exact: true }).click()
      await page.getByLabel('Game', { exact: true }).fill(`Filler ${i}`)
      await add.click()
    }
    const list = page.getByRole('list', { name: 'Games' })
    await list.evaluate(element => element.scrollTo(0, element.scrollHeight))
    const first = page.getByRole('listitem').filter({ hasText: 'Brass: Birmingham' })
    await expect(first).not.toBeInViewport()

    await page.getByRole('button', { name: 'Suggest', exact: true }).click()
    await page.getByLabel('Game', { exact: true }).fill('brass birmingham')
    await expect(add).toBeDisabled()
    const rank = page.getByRole('button', { name: 'Rank it instead' })
    const { y, height } = await box(rank)
    expect(y + height, 'the prompt is above the keyboard').toBeLessThanOrEqual(viewport.height - KEYBOARD)
    await rank.click()
    await expect(page.getByRole('heading', { name: 'My response' })).toBeVisible()
    const toRank = page.getByRole('button', { name: 'Rank Brass: Birmingham' })
    await expect(toRank).toBeInViewport({ ratio: 1 })
    await expect(toRank).toBeFocused()
    await page.getByRole('button', { name: 'Back' }).click()

    await page.getByRole('button', { name: /^Edit Brass: Birmingham/ }).click()
    const withdraw = page.getByRole('button', { name: 'Withdraw suggestion' })
    await expect(withdraw).toBeInViewport({ ratio: 1 })
    await withdraw.click()
    const ask = page.getByRole('dialog', { name: 'Withdraw Brass: Birmingham?' })
    await ask.getByRole('button', { name: 'Withdraw' }).click()
    await expect(page.getByText('Games · 8')).toBeVisible()
    await expect(first).toHaveCount(0)
  })

  test("a group admin picks an earlier game's name, and withdraws a game someone else suggested", async ({ page }) => {
    await fakeWorker(page)
    await page.goto('/')
    await page.getByRole('button', { name: 'New night' }).click()
    await page.getByLabel('Location').fill("Jim's")
    await page.getByRole('button', { name: 'Create' }).click()
    await page.getByRole('button', { name: 'Yes' }).click() // only a Yes suggests

    await page.getByRole('button', { name: 'Suggest a game' }).click()
    const name = page.getByLabel('Game', { exact: true })
    await name.fill('cafe')
    const offers = page.getByRole('list', { name: 'Previous games' })
    await expect(offers.getByRole('button')).toHaveCount(10)
    const first = offers.getByRole('button', { name: 'Café International' })
    const { y, height } = await box(first)
    expect(y + height, 'the first offer is above the keyboard').toBeLessThanOrEqual(viewport.height - KEYBOARD)
    await expect(page.getByRole('button', { name: 'More best' }), 'the player counts stay in reach').toBeInViewport()
    await first.click()
    await expect(name).toHaveValue('Café International')
    await expect(offers).toHaveCount(0)
    await page.getByRole('button', { name: 'Add' }).click()
    await expect(page.getByRole('button', { name: /^Edit Café International, .*3–5 players/ })).toBeVisible()

    await page.getByRole('button', { name: 'Suggest', exact: true }).click()
    await name.fill('Theirs')
    await page.getByRole('button', { name: 'Add' }).click()
    const withdraw = page.getByRole('button', { name: 'Withdraw Theirs' })
    const target = await box(withdraw)
    expect(Math.min(target.width, target.height), 'a full touch target').toBeGreaterThanOrEqual(48)
    await withdraw.click()
    await page.getByRole('dialog', { name: 'Withdraw Theirs?' }).getByRole('button', { name: 'Withdraw' }).click()
    await expect(page.getByText('Games · 1')).toBeVisible()
    await expect(page.getByText('Theirs')).toHaveCount(0)
  })

  test('each player count button has a 48 px hit area of its own', async ({ page }) => {
    await fakeWorker(page)
    await page.goto('/')
    await page.getByRole('button', { name: 'New night' }).click()
    await page.getByLabel('Location').fill("Jim's")
    await page.getByRole('button', { name: 'Create' }).click()
    await page.getByRole('button', { name: 'Yes' }).click() // only a Yes suggests
    await page.getByRole('button', { name: 'Suggest a game' }).click()
    for (const name of ['Fewer min', 'More min', 'Fewer best', 'More best', 'Fewer max', 'More max']) {
      const { x, y, width, height } = await box(page.getByRole('button', { name }))
      const [middleX, middleY] = [x + width / 2, y + height / 2]
      for (const [dx, dy] of [[-23.5, 0], [23.5, 0], [0, -23.5], [0, 23.5]] as const) {
        const hit = await page.evaluate(
          ([atX, atY]) => document.elementFromPoint(atX, atY)?.closest('button')?.getAttribute('aria-label'),
          [middleX + dx, middleY + dy] as const,
        )
        expect(hit, `${name} at ${dx}, ${dy}`).toBe(name)
      }
    }
  })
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

// An iPhone with a Dynamic Island reports about 59 to 62 px of top inset, and the app draws under it
// (viewport-fit=cover). Headless Chromium reports none, so the inset is emulated over CDP.
for (const inset of [0, 62]) {
  test(`a form sheet sits clear below a ${inset} px top inset`, async ({ page }) => {
    await fakeWorker(page)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: inset } })
    await page.goto('/')
    await page.getByRole('button', { name: 'New night' }).click()
    const sheet = page.getByRole('dialog', { name: 'New night' })
    await expect(sheet).toBeVisible()
    for (const name of ['Cancel', 'Create']) {
      const box = await sheet.getByRole('button', { name }).boundingBox()
      expect(box?.y, `${name} top`).toBeGreaterThanOrEqual(inset + 8)
    }
    // With no inset the sheet stays where the design puts it, 64 px down.
    const top = (await sheet.boundingBox())?.y ?? 0
    expect(top).toBeGreaterThanOrEqual(Math.max(64, inset + 12))
    if (inset === 0) expect(top).toBeLessThanOrEqual(64)
  })
}

test('the tab bar runs to the bottom edge, with its labels clear of the home indicator', async ({ page }) => {
  await fakeWorker(page)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 62, bottom: 34 } })
  await page.goto('/')
  const nav = page.getByRole('navigation', { name: 'Tabs' })
  await expect(nav).toBeVisible()
  const viewport = page.viewportSize()!.height
  const bar = (await nav.boundingBox())!
  expect(bar.y + bar.height, 'the bar ends at the bottom of the viewport').toBeCloseTo(viewport, 0)
  const label = (await nav.getByRole('button', { name: 'Nights' }).boundingBox())!
  expect(label.y + label.height, 'the labels end above the inset').toBeLessThanOrEqual(viewport - 34)
  expect(label.y + label.height, 'with no extra gap').toBeGreaterThanOrEqual(viewport - 34 - 1)
})
