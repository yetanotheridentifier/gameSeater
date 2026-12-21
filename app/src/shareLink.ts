/**
 * Hands something to the phone's share sheet, or copies it where there is none. True when it was
 * copied, so the caller can say so; the share sheet speaks for itself. Call these straight from a tap:
 * iOS refuses the share sheet after any wait, so whatever is shared has to be ready beforehand.
 */

/** Copies text; true when the clipboard took it. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

async function deliver(data: ShareData, copy: string): Promise<boolean> {
  if (typeof navigator.share !== 'function') return copyText(copy)
  try {
    await navigator.share(data)
    return false
  } catch (error) {
    // The player closed the share sheet: nothing to undo, and nothing to copy behind their back.
    if (error instanceof DOMException && error.name === 'AbortError') return false
    return copyText(copy)
  }
}

export const shareLink = (title: string, url: string) => deliver({ title, url }, url)

/** Text alone, with any link inside it: sent as a title or URL too, an app might drop one or repeat it. */
export const shareText = (text: string) => deliver({ text }, text)
