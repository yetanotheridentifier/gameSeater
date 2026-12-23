import type { NightDetail as Night } from '@gameseater/core'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dateCalls, locked, me, night, NIGHT, planCalls, published } from '../tables/fixtures.ts'
import NightDetail from './NightDetail.tsx'
import type { NightsApi } from './Nights.tsx'

/** What a night (S6) says about its tables, and the two screens it opens: planning, and the published plan. */

afterEach(cleanup)

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const heading = (name: string) => screen.findByRole('heading', { level: 1, name })

async function open(shown: Night) {
  const api = {
    ...planCalls(),
    ...dateCalls(),
    getNight: vi.fn<NightsApi['getNight']>(async () => shown),
  } as Partial<NightsApi> as NightsApi
  render(<NightDetail player={me} nightId={NIGHT} api={api} onBack={() => {}} />)
  await heading('Thursday Games')
  return api as NightsApi & { getNight: ReturnType<typeof vi.fn<NightsApi['getNight']>> }
}

describe('Plan tables', () => {
  it.each([
    ['open', night({ declined: 1 }), '9 responses · not locked'],
    ['open with one reply', night({ attendees: [], declined: 1 }), '1 response · not locked'],
    ['locked', locked(), '8 responses · locked'],
    ['published', locked({ tablesPublished: true }), 'Published'],
  ])('is offered to whoever manages the night, and says where it stands: %s', async (_, shown, status) => {
    await open(shown)
    expect(button(/^Plan tables/).textContent).toBe(`Plan tables${status}`)
  })

  it('is not offered to other members, nor once the night is over', async () => {
    await open(night({ canPlan: false, canEdit: false }))
    expect(screen.queryByRole('button', { name: /Plan tables/ })).toBeNull()
  })

  it('opens the planning screen, and shows the night as it now is on the way back', async () => {
    const api = await open(night())
    fireEvent.click(button(/^Plan tables/))
    await heading('Plan tables')
    await waitFor(() => expect(button('Lock and plan')).toBeTruthy())
    api.getNight.mockResolvedValue(locked({ tablesPublished: true, yourTable: published[1]! }))
    fireEvent.click(button('Back'))
    await heading('Thursday Games')
    expect(await screen.findByText('Your table')).toBeTruthy()
    expect(button(/^Plan tables/).textContent).toBe('Plan tablesPublished')
  })
})

describe('the published plan', () => {
  it('shows the member their own table, and opens every table from it or from the foot of the screen', async () => {
    const api = await open(
      locked({ canPlan: false, canEdit: false, tablesPublished: true, yourTable: { ...published[0]!, yours: true } }),
    )
    expect(button(/^Your table/).textContent).toBe('Your tableBrass: BirminghamJim B teaching · 4 players')
    expect(screen.queryByRole('button', { name: 'My response' })).toBeNull()
    fireEvent.click(button(/^Your table/))
    await heading('Tables')
    expect(api.getPlan).toHaveBeenCalledWith({ id: me.id, secret: me.secret }, NIGHT)
    fireEvent.click(button('Back'))
    fireEvent.click(button('See all tables'))
    await heading('Tables')
  })

  it('says when the table has no teacher, in the warning’s words', async () => {
    await open(locked({ tablesPublished: true, yourTable: published[1]! }))
    expect(button(/^Your table/).textContent).toBe('Your tableCascadiaNo teacher · 3 players')
  })

  const NO_SEAT = "You don't have a seat yet"

  it.each(['yes', 'maybe'] as const)('tells a member who said %s that they have no seat, and still offers every table', async reply => {
    await open(locked({ tablesPublished: true, canPlan: false, myAttendance: reply }))
    expect(screen.getByText(NO_SEAT)).toBeTruthy()
    expect(screen.queryByText('Your table')).toBeNull()
    fireEvent.click(button('See all tables'))
    await heading('Tables')
  })

  it.each([
    ['said No', locked({ tablesPublished: true, myAttendance: 'no' })],
    ['never replied', locked({ tablesPublished: true, myAttendance: null })],
    ['has a seat', locked({ tablesPublished: true, yourTable: published[1]! })],
    ['is waiting for tables to be published', locked()],
    ['can still reply', night()],
  ])('says nothing about a seat to a member who %s', async (_, shown) => {
    await open(shown)
    expect(screen.queryByText(NO_SEAT)).toBeNull()
  })

  it('keeps My response until a plan is published, and says nothing of a draft', async () => {
    await open(locked({ canPlan: false, canEdit: false }))
    expect(button('My response')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /tables/ })).toBeNull()
  })
})
