import { expect, test as base } from '@playwright/test'

/** What the page reported as a CSP violation, from either of the two places the browser says so. */
type CspReport = { source: 'event' | 'console'; detail: string }

declare global {
  interface Window {
    __cspEvents?: string[]
  }
}

/**
 * Every e2e test imports `test` from here, never from Playwright, and so gets `csp` switched on
 * automatically: the test fails at teardown if the page raised a `securitypolicyviolation` event or
 * the console logged a Content Security Policy error. A new page test needs no setup to be covered.
 */
export const test = base.extend<{ csp: void }>({
  csp: [
    async ({ page }, use) => {
      const consoleReports: CspReport[] = []
      page.on('console', message => {
        if (message.type() === 'error' && /content security policy/i.test(message.text())) {
          consoleReports.push({ source: 'console', detail: message.text() })
        }
      })
      // Runs in every document before its own scripts, so no violation can fire unseen.
      await page.addInitScript(() => {
        window.__cspEvents = []
        document.addEventListener('securitypolicyviolation', event => {
          window.__cspEvents?.push(`${event.violatedDirective} blocked ${event.blockedURI || 'inline'}`)
        })
      })
      const reports = async (): Promise<CspReport[]> => {
        const events = page.isClosed() ? [] : await page.evaluate(() => window.__cspEvents ?? [])
        return [...events.map(detail => ({ source: 'event' as const, detail })), ...consoleReports]
      }
      await use()
      expect(await reports(), 'CSP violations on the page').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }
