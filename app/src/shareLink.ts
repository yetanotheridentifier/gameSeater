/**
 * Hands a link to the phone's share sheet, or copies it where there is none. True when it was copied,
 * so the caller can say so; the share sheet speaks for itself.
 */
export async function shareLink(title: string, url: string): Promise<boolean> {
  try {
    if (typeof navigator.share === 'function') {
      await navigator.share({ title, url })
      return false
    }
    await navigator.clipboard.writeText(url)
    return true
  } catch {
    // The player closed the share sheet, or the clipboard was refused: nothing to undo.
    return false
  }
}
