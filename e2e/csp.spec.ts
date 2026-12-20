import { test } from './fixtures.ts'

test('a test that causes a CSP violation fails', async ({ page }) => {
  // `fail` inverts the result: this passes only because the automatic CSP guard turned it red.
  // Drop the line to see the failure: "CSP violations on the page" listing the blocked inline script.
  test.fail()
  await page.goto('/')
  // The production CSP (`script-src 'self'`) blocks an inline script.
  await page.evaluate(() => {
    const script = document.createElement('script')
    script.textContent = 'window.ran = true'
    document.head.append(script)
  })
})
