import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText, shareLink, shareText } from './shareLink.ts'

/** The share sheet and the clipboard, which a phone has and a test runner does not. */

afterEach(() => vi.unstubAllGlobals())

function phone({ share, write }: { share?: ReturnType<typeof vi.fn> | undefined; write?: ReturnType<typeof vi.fn> } = {}) {
  const writeText = write ?? vi.fn(async () => {})
  vi.stubGlobal('navigator', { share, clipboard: { writeText } })
  return { writeText }
}
const cancelled = () => new DOMException('The user aborted a request.', 'AbortError')

describe('shareLink', () => {
  it('hands the title and link to the share sheet, and copies nothing', async () => {
    const share = vi.fn(async () => {})
    const { writeText } = phone({ share })
    expect(await shareLink('Thursday Games', 'https://x.test/n/1')).toBe(false)
    expect(share).toHaveBeenCalledWith({ title: 'Thursday Games', url: 'https://x.test/n/1' })
    expect(writeText).not.toHaveBeenCalled()
  })

  it('copies the link where there is no share sheet, and says so', async () => {
    const { writeText } = phone()
    expect(await shareLink('Thursday Games', 'https://x.test/n/1')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('https://x.test/n/1')
  })
})

describe('shareText', () => {
  it('hands the text alone to the share sheet, so no app adds or drops a second link', async () => {
    const share = vi.fn(async () => {})
    const { writeText } = phone({ share })
    expect(await shareText('Thursday Games\nFull plan: https://x.test/n/1')).toBe(false)
    expect(share).toHaveBeenCalledWith({ text: 'Thursday Games\nFull plan: https://x.test/n/1' })
    expect(writeText).not.toHaveBeenCalled()
  })

  it('copies it where there is no share sheet, and says so', async () => {
    const { writeText } = phone()
    expect(await shareText('the text')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('the text')
  })

  it('treats closing the share sheet as nothing to report: no error, no copy', async () => {
    const { writeText } = phone({ share: vi.fn(async () => Promise.reject(cancelled())) })
    expect(await shareText('the text')).toBe(false)
    expect(writeText).not.toHaveBeenCalled()
  })

  it('copies instead when the share sheet refuses for another reason', async () => {
    const { writeText } = phone({ share: vi.fn(async () => Promise.reject(new DOMException('no', 'NotAllowedError'))) })
    expect(await shareText('the text')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('the text')
  })

  it('says it was not copied when the clipboard refuses too', async () => {
    phone({ write: vi.fn(async () => Promise.reject(new Error('refused'))) })
    expect(await shareText('the text')).toBe(false)
  })
})

describe('copyText', () => {
  it('copies, and says so', async () => {
    const { writeText } = phone({ share: vi.fn() })
    expect(await copyText('the text')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('the text')
  })

  it('says so when the clipboard refuses', async () => {
    phone({ write: vi.fn(async () => Promise.reject(new Error('refused'))) })
    expect(await copyText('the text')).toBe(false)
  })
})
