import { APP_URL, PREVIEW_URL } from '../playwright.config.ts'
import { expect, test } from './fixtures.ts'

/**
 * The optimiser dev page, in a preview-style build (`VITE_DEV_PAGE=true`) served with the production
 * `_headers`. Solving loads HiGHS, which is WebAssembly, in a Web Worker: under the CSP that needs
 * `'wasm-unsafe-eval'`, and the automatic CSP guard fails the test on any violation.
 */
test.use({ baseURL: PREVIEW_URL })

test('solves the benchmark twice in a Web Worker with no CSP violation', async ({ page }) => {
  await page.goto('/dev')
  await expect(page.getByRole('heading', { name: 'Optimiser dev page' })).toBeVisible()

  await page.getByRole('button', { name: 'Load benchmark' }).click()
  await page.getByRole('button', { name: 'Solve' }).click()
  await expect(page.getByText(/^Solve 1: \d+ ms$/)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
  // The benchmark seats 30 Yes players at 8 tables or so, and has no warnings to show.
  await expect(page.getByRole('list', { name: 'Tables' }).getByRole('listitem')).not.toHaveCount(0)
  await expect(page.getByText(/^Total \d+(\.\d+)?: rank sum/)).toBeVisible()

  await page.getByRole('button', { name: 'Solve' }).click()
  await expect(page.getByText(/^Solve 2: \d+ ms$/)).toBeVisible({ timeout: 30_000 })
})

test('the production build has no dev page', async ({ page }) => {
  // The production server, not the preview one: /dev falls back to the app shell.
  await page.goto(`${APP_URL}/dev`)
  await expect(page.getByRole('heading', { name: 'gameSeater' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Optimiser dev page' })).toHaveCount(0)
})
