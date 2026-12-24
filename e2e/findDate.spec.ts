import { fakeWorker, GROUP_ID } from './fakeWorker.ts'
import { expect, test } from './fixtures.ts'

/**
 * Finding a date (S5, S6, S7, S18, S19) in the production build under the production headers, so the CSP
 * guard covers the new screens. What the real Worker does with these requests is tested in worker/src.
 */

test.use({ timezoneId: 'Europe/London' })

test('an organiser makes a poll, answers it on Your dates before anyone else, then picks, and the answer is the attendance', async ({
  page,
}) => {
  const { requests } = await fakeWorker(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'New night' }).click()
  await page.getByRole('radio', { name: 'Find a date' }).click()
  for (const [date, time] of [
    ['2099-07-09', '19:30'],
    ['2099-07-08', '19:00'],
  ] as const) {
    await page.getByRole('button', { name: 'Add date' }).click()
    await page.getByLabel('Date', { exact: true }).fill(date)
    const [hour = '', minute = ''] = time.split(':')
    await page.getByLabel('Start hour').selectOption(hour)
    await page.getByLabel('Start minute').selectOption(minute)
    await page.getByRole('button', { name: 'Add', exact: true }).click()
  }
  await page.getByRole('button', { name: 'Create' }).click()

  // The night has no date yet, only the dates, soonest first, and the organiser's Pick on each.
  await expect(page.getByRole('heading', { name: 'Find a date' })).toBeVisible()
  await expect(page.getByText('Dates · 2')).toBeVisible()
  const dates = page.getByRole('list', { name: 'Dates' }).getByRole('listitem')
  await expect(dates).toHaveText([/Wed 8 Jul · 19:00/, /Thu 9 Jul · 19:30/])
  await expect(page.getByRole('button', { name: 'Plan tables' })).toHaveCount(0)
  // 19:00 in London in summer is 18:00 UTC, which is what the server stores (NFR-8).
  const created = requests.find(request => request.url().endsWith(`/groups/${GROUP_ID}/nights`))
  expect(created?.postDataJSON()).toMatchObject({
    timeZone: 'Europe/London',
    dateOptions: [{ startsAt: '2099-07-08T18:00:00.000Z' }, { startsAt: '2099-07-09T18:30:00.000Z' }],
  })

  // The organiser has answered nothing yet, and still gets Your dates (the Worker gives no canRespond until a Yes or Maybe).
  // They answer: Yes to the first, Maybe to the second, and the first is Best for me.
  await page.getByRole('button', { name: 'Your dates' }).click()
  await page.getByRole('group', { name: 'Wed 8 Jul, 19:00' }).getByRole('button', { name: 'Yes' }).click()
  await page.getByRole('group', { name: 'Wed 8 Jul, 19:00' }).getByRole('button', { name: 'Best for me' }).click()
  await page.getByRole('group', { name: 'Thu 9 Jul, 19:30' }).getByRole('button', { name: 'Maybe' }).click()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(dates.first().getByRole('img', { name: 'You: Yes' })).toBeVisible()
  await expect(dates.first().getByRole('img', { name: 'Best for me' })).toBeVisible()
  await expect(dates.last().getByRole('img', { name: 'You: Maybe' })).toBeVisible()

  // The organiser picks the first date, and gives the place the night did not have.
  await page.getByRole('button', { name: 'Pick Wed 8 Jul, 19:00' }).click()
  await expect(page.getByRole('button', { name: 'Pick', exact: true })).toBeDisabled()
  await page.getByLabel('Location').fill('The Dice Box')
  await page.getByRole('button', { name: 'Pick', exact: true }).click()
  await expect(page.getByText('Wed 8 Jul · 19:00')).toBeVisible()
  await expect(page.getByText('Dates · 2')).toHaveCount(0)
  const picked = requests.find(request => request.url().endsWith('/pick-date'))
  expect(picked?.postDataJSON()).toMatchObject({ location: 'The Dice Box' })
  // Their answer for that date is now their attendance: Yes is chosen, with no reply given again.
  await expect(page.getByRole('button', { name: 'Yes', exact: true })).toHaveAttribute('aria-pressed', 'true')
  // The night is an ordinary one now, so it can be planned.
  await expect(page.getByRole('button', { name: 'Plan tables' })).toBeVisible()
})

test('a night finding a date shows in the list by its number of dates, and a member who cannot pick has no Pick', async ({
  page,
}) => {
  const worker = await fakeWorker(page)
  worker.stopManaging()
  await page.goto('/')
  await page.getByRole('button', { name: 'New night' }).click()
  await page.getByRole('radio', { name: 'Find a date' }).click()
  for (const date of ['2099-07-08', '2099-07-09']) {
    await page.getByRole('button', { name: 'Add date' }).click()
    await page.getByLabel('Date', { exact: true }).fill(date)
    await page.getByRole('button', { name: 'Add', exact: true }).click()
  }
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByText('Dates · 2')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Pick / })).toHaveCount(0)
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('button', { name: /Thursday Games/ })).toContainText('2 dates')
  await expect(page.getByRole('button', { name: /Thursday Games/ })).toContainText('Find a date')
})

test('an organiser turns on I can host, offers to host a date, and picking them fills the location', async ({ page }) => {
  const { requests } = await fakeWorker(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'New night' }).click()
  await page.getByRole('radio', { name: 'Find a date' }).click()
  for (const date of ['2099-07-08', '2099-07-09']) {
    await page.getByRole('button', { name: 'Add date' }).click()
    await page.getByLabel('Date', { exact: true }).fill(date)
    await page.getByRole('button', { name: 'Add', exact: true }).click()
  }
  await page.getByRole('checkbox', { name: 'I can host' }).check()
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByText('Dates · 2')).toBeVisible()
  const created = requests.find(request => request.url().endsWith(`/groups/${GROUP_ID}/nights`))
  expect(created?.postDataJSON()).toMatchObject({ hosting: true })

  // The tick is there only beside a Yes or Maybe.
  await page.getByRole('button', { name: 'Your dates' }).click()
  const first = page.getByRole('group', { name: /^Wed 8 Jul/ })
  await expect(first.getByRole('checkbox', { name: 'I can host' })).toHaveCount(0)
  await first.getByRole('button', { name: 'Yes' }).click()
  await first.getByRole('checkbox', { name: 'I can host' }).check()
  await page.getByRole('button', { name: 'Save' }).click()
  const dates = page.getByRole('list', { name: 'Dates' }).getByRole('listitem')
  await expect(dates.first()).toContainText('1 can host')
  await expect(dates.first()).toContainText('Can host: Jim B')

  await page.getByRole('button', { name: /^Pick Wed 8 Jul/ }).click()
  await page.getByRole('radio', { name: 'Jim B' }).click()
  await expect(page.getByLabel('Location')).toHaveValue("Jim B's")
  await page.getByRole('button', { name: 'Pick', exact: true }).click()
  await expect(page.getByText('Dates · 2')).toHaveCount(0)
  const picked = requests.find(request => request.url().endsWith('/pick-date'))
  expect(picked?.postDataJSON()).toMatchObject({ location: "Jim B's" })
})
