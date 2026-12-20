import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from './App.tsx'
import { loadPlayer, savePlayer } from './player.ts'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const jim = {
  id: '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
  secret: '0123456789abcdef0123456789abcdef',
  displayName: 'Jim B',
  registered: true,
}

function fakeApi() {
  return {
    registerPlayer: vi.fn(async (c: { id: string }, displayName: string) => ({ id: c.id, displayName })),
    renamePlayer: vi.fn(async (c: { id: string }, displayName: string) => ({ id: c.id, displayName })),
    deletePlayer: vi.fn(async () => undefined),
  }
}

const tabs = () => screen.getByRole('navigation', { name: 'Tabs' })

describe('App', () => {
  it('starts with onboarding when the device has no player', () => {
    render(<App api={fakeApi()} />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('gameSeater')
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('shows the tabs once registered, starting on Nights', async () => {
    render(<App api={fakeApi()} />)
    fireEvent.change(screen.getByLabelText('Your name in the group'), { target: { value: 'Sam K' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(tabs()).toBeTruthy())
    expect(within(tabs()).getAllByRole('button').map(tab => tab.textContent)).toEqual(['Nights', 'Groups', 'Me'])
    expect(within(tabs()).getByRole('button', { name: 'Nights' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nights')
  })

  it('opens Me from the tab bar with the stored name, and keeps a rename', async () => {
    savePlayer(jim)
    render(<App api={fakeApi()} />)
    fireEvent.click(within(tabs()).getByRole('button', { name: 'Me' }))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Me')
    expect(screen.getByRole('button', { name: /Name/ }).textContent).toContain('Jim B')

    fireEvent.click(screen.getByRole('button', { name: /Name/ }))
    fireEvent.change(screen.getByLabelText('Your name in the group'), { target: { value: 'Jim Bee' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Name/ }).textContent).toContain('Jim Bee'))
    expect(loadPlayer()?.displayName).toBe('Jim Bee')
  })

  it('forgets the player on this device after Delete me, and returns to onboarding', async () => {
    savePlayer(jim)
    render(<App api={fakeApi()} />)
    fireEvent.click(within(tabs()).getByRole('button', { name: 'Me' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete me' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete me' }))
    await waitFor(() => expect(screen.getByLabelText('Your name in the group')).toBeTruthy())
    expect(loadPlayer()).toBeNull()
  })
})
