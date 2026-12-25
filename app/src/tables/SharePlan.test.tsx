import { nightLink, type NightResponses, type Planning } from '@gameseater/core'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NightsApi } from '../nights/Nights.tsx'
import { BRASS, CASCADIA, drafted, locked, me, NIGHT, published, responses, seat } from './fixtures.ts'
import SharePlan from './SharePlan.tsx'

/** S11, Share plan (FR-TP-6): the published plan as text, to copy or hand to the share sheet. */

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const LINK = nightLink(window.location.origin, NIGHT)
/** What the designs show for these tables, the second having no teacher, and Priya R having left. */
const TEXT = [
  'Thursday Games · Thu 8 Jan, 19:00',
  'The Dice Box',
  '',
  'Table 1: Brass: Birmingham',
  'Jim B (teaching), Sam K, Alex P, Former player',
  '',
  'Table 2: Cascadia',
  'No teacher: someone will need to learn the rules first',
  'Chris T, Dan W, Ellie M (if coming)',
  '',
  'Not seated: Fran O (if coming)',
  '',
  `Full plan: ${LINK}`,
].join('\n')

function phone({ share, copy }: { share?: ReturnType<typeof vi.fn>; copy?: ReturnType<typeof vi.fn> } = {}) {
  const writeText = copy ?? vi.fn(async () => {})
  vi.stubGlobal('navigator', { share, clipboard: { writeText } })
  return { writeText }
}

/** Everyone the server still counts as coming: Priya R has left, though the plan was made with her. */
const current = responses.filter(({ displayName }) => displayName !== 'Priya R')
const live: Planning = { notReplied: [], plan: { tables: drafted, published: drafted } }

type Opened = { getPlan?: NightsApi['getPlan']; planning?: Planning; replies?: NightResponses }
function open({ getPlan, planning = { ...live, updatedPlan: false }, replies = current }: Opened = {}) {
  const api = {
    getPlan: vi.fn<NightsApi['getPlan']>(getPlan ?? (async () => published)),
    getPlanning: vi.fn<NightsApi['getPlanning']>(async () => planning),
    getResponses: vi.fn<NightsApi['getResponses']>(async () => replies),
  }
  const onBack = vi.fn()
  render(<SharePlan player={me} night={locked({ tablesPublished: true })} api={api} onBack={onBack} />)
  return { api, onBack }
}
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const shownText = () => screen.getByTestId('plan-text').textContent

beforeEach(() => phone())

describe('SharePlan in the night’s time zone', () => {
  it('writes the time in the night’s zone, whatever the sharer’s', async () => {
    const api = {
      getPlan: vi.fn<NightsApi['getPlan']>(async () => published),
      getPlanning: vi.fn<NightsApi['getPlanning']>(async () => ({ ...live, updatedPlan: false })),
      getResponses: vi.fn<NightsApi['getResponses']>(async () => current),
    }
    // 19:00 UTC is 04:00 the next day in Tokyo.
    const tokyo = locked({ tablesPublished: true, startsAt: '2099-01-08T19:00:00.000Z', timeZone: 'Asia/Tokyo' })
    render(<SharePlan player={me} night={tokyo} api={api} onBack={vi.fn()} />)
    await screen.findByTestId('plan-text')
    expect(shownText()!.split('\n')[0]).toBe('Thursday Games · Fri 9 Jan, 04:00')
  })
})

describe('SharePlan', () => {
  it('shows the text members’ tables make, with who has gone, who may not come and who teaches', async () => {
    const { api } = open()
    expect(screen.getByRole('heading', { level: 1, name: 'Share plan' })).toBeTruthy()
    await waitFor(() => expect(shownText()).toBe(TEXT))
    expect(api.getPlan.mock.calls).toEqual([[{ id: me.id, secret: me.secret }, NIGHT]])
    expect(screen.getByText('Only group members can open the link.')).toBeTruthy()
  })

  it('starts "Updated plan" when the server says a changed plan was published over an earlier one', async () => {
    open({ planning: { ...live, updatedPlan: true } })
    await waitFor(() => expect(shownText()).toBe(`Updated plan\n${TEXT}`))
  })

  it('does not, for an older Worker that does not say', async () => {
    open({ planning: live })
    await waitFor(() => expect(shownText()).toBe(TEXT))
  })

  it('names who has no seat in the plan members see, not in a draft saved since', async () => {
    const draft = [seat(BRASS, 'Jim B', 'Sam K', 'Alex P'), seat(CASCADIA, 'Chris T', 'Ellie M', 'Fran O')]
    open({ planning: { ...live, plan: { tables: draft, published: drafted } } })
    await waitFor(() => expect(shownText()).toBe(TEXT))
  })

  it('names Yes players first, and nobody who has left or deleted themself', async () => {
    const plan = [seat(BRASS, 'Jim B', 'Sam K'), seat(CASCADIA, 'Chris T', 'Ellie M')]
    const replies = [responses[7]!, ...current.slice(0, 6), responses[6]!]
    open({ planning: { ...live, plan: { tables: plan, published: plan } }, replies })
    await waitFor(() => expect(shownText()).toContain('\n\nNot seated: Alex P, Dan W, Fran O (if coming)\n\n'))
    expect(shownText()).not.toContain('Priya')
  })

  it('has no such line when everyone has a seat, and shows no rank, pick or score', async () => {
    open({ replies: current.filter(({ displayName }) => displayName !== 'Fran O') })
    await waitFor(() => expect(shownText()).toBe(TEXT.replace('Not seated: Fran O (if coming)\n\n', '')))
    expect(shownText()).not.toMatch(/1st|2nd|choice|score/)
  })

  it('has nothing to share if the plan was taken back while it loaded', async () => {
    open({ planning: { notReplied: [], plan: null } })
    expect(await screen.findByText('No tables are published now.')).toBeTruthy()
    expect(button('Copy').disabled).toBe(true)
  })

  it('has nothing to copy or share until the text is there', () => {
    open({ getPlan: () => new Promise(() => {}) })
    expect(button('Copy').disabled).toBe(true)
    expect(button('Share').disabled).toBe(true)
  })

  it('copies exactly the text shown, and says where to paste it', async () => {
    const { writeText } = phone({ share: vi.fn() })
    open()
    await waitFor(() => expect(button('Copy').disabled).toBe(false))
    fireEvent.click(button('Copy'))
    expect(await screen.findByText('Copied. Paste it into your group chat.')).toBeTruthy()
    expect(writeText.mock.calls).toEqual([[TEXT]])
    expect(shownText()).toBe(TEXT)
  })

  it('says when the clipboard refused', async () => {
    phone({ copy: vi.fn(async () => Promise.reject(new Error('refused'))) })
    open()
    await waitFor(() => expect(button('Copy').disabled).toBe(false))
    fireEvent.click(button('Copy'))
    expect(await screen.findByText("Couldn't copy. Press and hold the text to copy it.")).toBeTruthy()
    expect(screen.queryByText('Copied. Paste it into your group chat.')).toBeNull()
  })

  it('opens the share sheet with the text alone, the moment it is tapped (iOS refuses it after a wait)', async () => {
    const share = vi.fn(async () => {})
    const { writeText } = phone({ share })
    open()
    await waitFor(() => expect(button('Share').disabled).toBe(false))
    fireEvent.click(button('Share'))
    // Not after an await: still inside the tap.
    expect(share.mock.calls).toEqual([[{ text: TEXT }]])
    expect(writeText).not.toHaveBeenCalled()
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('Copied. Paste it into your group chat.')).toBeNull()
  })

  it('copies instead where there is no share sheet, and says so', async () => {
    const { writeText } = phone()
    open()
    await waitFor(() => expect(button('Share').disabled).toBe(false))
    fireEvent.click(button('Share'))
    expect(await screen.findByText('Copied. Paste it into your group chat.')).toBeTruthy()
    expect(writeText.mock.calls).toEqual([[TEXT]])
  })

  it('says nothing when the share sheet is closed', async () => {
    const share = vi.fn(async () => Promise.reject(new DOMException('closed', 'AbortError')))
    const { writeText } = phone({ share })
    open()
    await waitFor(() => expect(button('Share').disabled).toBe(false))
    fireEvent.click(button('Share'))
    await waitFor(() => expect(share).toHaveBeenCalled())
    await Promise.resolve()
    expect(screen.queryByRole('status')).toBeNull()
    expect(writeText).not.toHaveBeenCalled()
  })

  it('says so when no tables are published now', async () => {
    open({ getPlan: async () => null })
    expect(await screen.findByText('No tables are published now.')).toBeTruthy()
    expect(button('Copy').disabled).toBe(true)
  })

  it('says when it could not load, with nothing to share', async () => {
    open({ getPlan: async () => Promise.reject(new Error('offline')) })
    expect(await screen.findByText("Couldn't load the plan. Check your connection.")).toBeTruthy()
    expect(button('Share').disabled).toBe(true)
  })

  it('goes back', () => {
    const { onBack } = open()
    fireEvent.click(button('Back'))
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})
