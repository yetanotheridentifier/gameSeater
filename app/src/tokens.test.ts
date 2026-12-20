import { describe, expect, it } from 'vitest'
import tokens from '../../docs/design/tokens.json'
import css from './tokens.css?raw'

/**
 * app/src/tokens.css states the design tokens as Tailwind theme variables. These tests hold it to
 * docs/design/tokens.json, the design system's source, so the two cannot drift: change a token in
 * the JSON and this fails until the CSS matches.
 */

/** The `--name: value` declarations inside the first block that follows `opener`. */
function declarations(opener: string): Map<string, string> {
  const start = css.indexOf(opener)
  if (start < 0) throw new Error(`tokens.css has no ${opener}`)
  const open = css.indexOf('{', start)
  let depth = 0
  let end = open
  for (; end < css.length; end++) {
    if (css[end] === '{') depth++
    if (css[end] === '}' && --depth === 0) break
  }
  const block = css.slice(open + 1, end).replace(/\/\*[\s\S]*?\*\//g, '')
  return new Map([...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name!, value!.trim()]))
}

const theme = declarations('@theme')
const dark = declarations('@media (prefers-color-scheme: dark)')

type Colour = { name: string; value: string | { light: string; dark: string } }
const colours = tokens.color.tokens as Colour[]

/** A colour token's value in a theme, following `{other}` references. */
function colour(name: string, mode: 'light' | 'dark'): string {
  const token = colours.find(t => t.name === name)
  if (!token) throw new Error(`no colour token ${name}`)
  if (typeof token.value === 'string') return colour(token.value.replace(/[{}]/g, ''), mode)
  return token.value[mode]
}

describe('tokens.css', () => {
  it.each(colours.map(t => t.name))('gives colour %s its light and dark values', name => {
    expect(theme.get(`--color-${name}`)).toBe(colour(name, 'light'))
    expect(dark.get(`--color-${name}`)).toBe(colour(name, 'dark'))
  })

  it('uses the system font family', () => {
    expect(theme.get('--font-system')).toBe(tokens.type.families.system)
  })

  it.each(tokens.type.groups[0]!.styles.map(style => [style.name, style] as const))(
    'sets the %s text style',
    (name, style) => {
      expect(theme.get(`--text-${name}`)).toBe(style.fontSize)
      expect(theme.get(`--text-${name}--line-height`)).toBe(style.lineHeight)
      expect(theme.get(`--text-${name}--font-weight`)).toBe(String(style.fontWeight))
    },
  )

  it('spaces on the 4px grid, so space-n is n * 4px', () => {
    expect(theme.get('--spacing')).toBe('4px')
    for (const token of tokens.spacing.tokens) {
      const n = Number(token.name.replace('space-', ''))
      expect(`${n * 4}px`, token.name).toBe(token.value)
    }
  })

  it.each(tokens.size.tokens.map(t => [t.name, t.value]))('sets size %s', (name, value) => {
    expect(theme.get(`--spacing-${name}`)).toBe(value)
  })

  it.each(tokens.radius.tokens.map(t => [t.name, t.value]))('sets radius %s', (name, value) => {
    expect(theme.get(`--${name}`)).toBe(value)
  })
})
