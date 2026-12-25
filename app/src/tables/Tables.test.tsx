import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NightsApi } from '../nights/Nights.tsx'
import { locked, me, NIGHT, published } from './fixtures.ts'
import Tables from './Tables.tsx'

/** The published plan as every member sees it (FR-TP-7, MemberView and MemberNoTeacher). */

afterEach(cleanup)

const open = (getPlan: NightsApi['getPlan'], onBack = vi.fn()) => {
  render(<Tables player={me} night={locked({ tablesPublished: true })} api={{ getPlan }} onBack={onBack} />)
  return onBack
}

describe('Tables in the night’s time zone', () => {
  it('names the day in the night’s zone', async () => {
    // 19:00 UTC is 04:00 the next day in Tokyo.
    const tokyo = locked({ tablesPublished: true, startsAt: '2099-01-08T19:00:00.000Z', timeZone: 'Asia/Tokyo' })
    render(<Tables player={me} night={tokyo} api={{ getPlan: async () => published }} onBack={vi.fn()} />)
    expect(await screen.findByText('Thursday Games · Fri 9 Jan · The Dice Box')).toBeTruthy()
  })
})

describe('Tables', () => {
  it('shows every table, the member’s own first and highlighted, with who teaches and who may come', async () => {
    const getPlan = vi.fn<NightsApi['getPlan']>(async () => published)
    const onBack = open(getPlan)
    const cards = await screen.findAllByRole('region')
    expect(getPlan.mock.calls).toEqual([[{ id: me.id, secret: me.secret }, NIGHT]])
    expect(screen.getByText('Thursday Games · Thu 8 Jan · The Dice Box')).toBeTruthy()
    expect(cards.map(({ ariaLabel }) => ariaLabel)).toEqual(['Table 2: Cascadia', 'Table 1: Brass: Birmingham'])

    const [own, other] = cards.map(card => within(card))
    expect(own!.getByText('Your table')).toBeTruthy()
    expect(own!.getByText('3 players · best 3')).toBeTruthy()
    expect(own!.getByText('No teacher: someone will need to learn the rules first')).toBeTruthy()
    expect(own!.getAllByRole('listitem').map(item => item.textContent)).toEqual([
      'Chris T',
      'Dan WYou',
      'Ellie MMaybe · if coming',
    ])
    expect(other!.queryByText('Your table')).toBeNull()
    expect(other!.getAllByRole('listitem').map(item => item.textContent)).toEqual([
      'Jim BTeaching',
      'Sam K',
      'Alex P',
      'Former player',
    ])

    // Nothing to tap but Back, and nothing about picks (FR-TP-7).
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(document.body.textContent).not.toMatch(/1st|2nd|choice|ranked/)
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('says when the plan has been taken back since', async () => {
    open(async () => null)
    expect(await screen.findByText('No tables are published now. Check back later.')).toBeTruthy()
  })

  it('says when it cannot load', async () => {
    open(async () => Promise.reject(new Error('offline')))
    expect(await screen.findByText("Couldn't load the tables. Check your connection.")).toBeTruthy()
  })
})
