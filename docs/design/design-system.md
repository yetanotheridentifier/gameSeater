# gameSeater

Fair tables for game night. gameSeater should feel like an app installed on the phone, not a website: one screen at a time, nothing to read that you don't need, and the right action under your thumb.

## Principles

1. **The screen never scrolls.** Each screen fits the viewport. Only lists scroll, inside their own area, so the header, primary action and tab bar always stay put.
2. **One primary action per screen.** It sits in the action bar above the tab bar, or as a text button in a sheet's header (Save, Done). Everything else is a list row or a standard icon.
3. **No explanations.** Labels are one or two words. Helper text appears only where getting it wrong matters (the location field hint, the Maybe notice). Empty states are one line.
4. **Never colour alone.** Every status pairs a colour with an icon and a word. The palette works for red–green and blue–yellow colour blindness, and states that must be told apart also differ in lightness and fill.
5. **Edge to edge.** The app runs to the bottom edge, under the home indicator, and keeps content inside the safe areas. An installed iPhone app starts below the status bar.

## Colour

One brand colour, `accent` (Okabe-Ito blue), on quiet system neutrals. Light and dark themes follow the phone's setting.

| State | Look | Tokens |
| --- | --- | --- |
| Yes | Solid fill, check icon, "Yes" | `accent` fill, `on-accent` text |
| Maybe | Pale tint, question-mark icon, "Maybe" | `maybe-tint` fill, `maybe` text |
| No | No fill, cross icon, "No" | `ink-muted` |
| Your table | Tinted row or card | `highlight` fill, `ink` text |
| Warning | Triangle icon and short label | `warning` |

Rules:

- Text on `highlight` and `maybe-tint` is always `ink` (or `maybe` on `maybe-tint`), never `accent`.
- Never put red next to green. The palette has neither; warnings use `warning` (vermillion), which stays distinct from `accent` for every colour-vision type.
- `separator` is decoration. Inputs and unselected segments use `control-border` (3:1).
- All text meets WCAG 2.1 AA (4.5:1) on its surface in both themes; checked values are in each token's note.

## Type

The phone's own system font: San Francisco on iOS, Roboto on Android. Nothing to download, and it reads as native. Sizes follow iOS text styles and scale with the user's text-size setting (use `rem`, base 17px).

- `large-title` for the screen title on top-level tabs only.
- `headline` for row titles; `callout` and `footnote` (`ink-muted`) for details.
- `caption` only for tab labels. Nothing smaller.

## Layout: the app shell

Every screen is the same three-row grid, filling the screen exactly:

```
┌ safe-area-inset-top (status bar, notch) ┐  painted with surface (iOS draws the status bar on an installed iPhone app)
│ header        header-height             │
├─────────────────────────────────────────┤
│ content       1fr, min-height 0         │  only .list scrolls
├─────────────────────────────────────────┤
│ action bar    (when the screen has one) │
│ tab bar       tabbar-height             │
└ safe-area-inset-bottom (home indicator) ┘  painted with surface
```

Implementation notes for build tickets:

- `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`, manifest `display: standalone`, `background_color` and `theme_color` = `bg`. Do not set `apple-mobile-web-app-status-bar-style`: `black-translucent` leaves an installed iPhone app short of the bottom edge by the status bar's height (WebKit bug 313800).
- `html, body { height: 100%; overflow: hidden; overscroll-behavior: none; }` and the shell at `height: 100dvh`.
- Pad header and tab bar with `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)`; pad the shell sides with the left and right insets for landscape.
- Lists: `overflow-y: auto; overscroll-behavior: contain;`.
- iOS PWAs always show the status bar (clock, battery) above the app, so an installed iPhone app starts below it. Android standalone shows a status bar tinted with `theme_color`. Don't use `fullscreen`, which hides the clock and feels like a game.
- Forms in sheets hold at most three fields above the keyboard; keep the focused field visible with `visualViewport`. This is the main risk to the no-scroll rule and needs testing on a small phone (375 × 667).

Spacing is a 4px grid: 16px screen margins, 12px row padding, 24px between list groups. Lists use the inset grouped style: rounded `radius-md` groups on `bg`.

## Controls

- Everything tappable has a 48 × 48 hit area (`touch-min`), even a 24px icon.
- Primary button: full width in the action bar, `accent` fill, `headline` text, `radius-md`.
- Attendance: a three-part segmented control (Yes, Maybe, No), each segment with icon and word.
- Icons: [Lucide](https://lucide.dev) outline icons at 24px, 2px stroke, in `ink`. Use only well-known glyphs (back, share, plus, check, help-circle, x, alert-triangle, graduation-cap for "can teach"). Icon-only buttons get an accessible label.
- Focus: 2px `focus` ring, offset 2px.

## Motion

Sheets slide up and screens push from the right, 250 ms ease-out. Under Reduce Motion, they appear without moving.

## Components

- **NightDetail**: a sample screen (S6) showing the shell, safe areas, attendance control, "Your table" highlight, a scrolling list and the action bar.
