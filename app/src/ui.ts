/** Class lists for the controls every screen shares (docs/design/design-system.md, Controls). */

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'

const wideButton = `flex h-touch-min w-full items-center justify-center rounded-md text-headline ${focusRing}`

/** The one primary action: full width, accent fill, headline text. */
export const primaryButton = `${wideButton} bg-accent text-on-accent disabled:opacity-50`

/** The quieter action beside a primary one, as Copy is beside Share. */
export const secondaryButton = `${wideButton} bg-separator/45 text-ink disabled:opacity-50`

/** The primary action while something on the screen has to be fixed first, as on PlanWarning. */
export const blockedButton = `${wideButton} bg-separator/45 text-ink-muted`

/** The same shape for a destructive confirmation. */
export const destructiveButton = `${wideButton} bg-warning text-on-accent disabled:opacity-50`

/** A text-only action in the accent colour. */
export const textButton = `flex min-h-touch-min items-center justify-center px-2 text-body text-accent disabled:opacity-50 ${focusRing}`

/** An icon-only button, with the 48 by 48 hit area; the caller adds the colour and an accessible label. */
export const iconButton =
  'flex size-touch-min items-center justify-center focus-visible:outline-2 focus-visible:outline-focus'

/** A full-width list row inside an inset group. */
export const listRow = `flex min-h-row-height w-full items-center gap-3 px-4 py-2 text-left ${focusRing}`

/** A one-line text field; the caller adds the border colour. */
export const textField = `h-13 rounded-md border bg-surface px-4 text-body text-ink ${focusRing}`

/** The dimmed backdrop behind a sheet or dialog. */
export const scrim = 'fixed inset-0 bg-black/40'

/** One action in an action sheet, in the accent colour or, for a destructive one, the warning colour. */
export const sheetAction = (tone: 'accent' | 'warning') =>
  `flex min-h-row-height w-full items-center justify-center gap-2 border-t border-separator text-body focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus disabled:opacity-50 ${tone === 'accent' ? 'text-accent' : 'text-warning'}`

/** A destructive action that stands alone at the foot of a sheet or screen, such as Cancel night. */
export const footerAction = `flex min-h-touch-min w-full items-center justify-center gap-2 rounded-md bg-surface text-body text-warning ${focusRing}`

/** The message a failed save leaves: dark on light, light on dark. */
export const toast = 'flex min-h-touch-min items-center rounded-md bg-ink px-4 py-1 text-callout text-bg'
