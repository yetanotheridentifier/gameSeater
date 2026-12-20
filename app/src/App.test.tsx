import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ApiError } from './api.ts'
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
const continueButton = () => screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement

/** A Turnstile widget that hands over a token as soon as it renders. */
const turnstile = {
  siteKey: 'site-key',
  load: async () => ({
    render: (_container: HTMLElement, options: { callback: (token: string) => void }) => {
      options.callback('token')
      return 'widget'
    },
    reset: () => {},
    remove: () => {},
  }),
}

describe('App', () => {
  it('starts with onboarding when the device has no player', () => {
    render(<App api={fakeApi()} turnstile={turnstile} />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('gameSeater')
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('shows the tabs once registered, starting on Nights', async () => {
    render(<App api={fakeApi()} turnstile={turnstile} />)
    fireEvent.change(screen.getByLabelText('Your name in the group'), { target: { value: 'Sam K' } })
    await waitFor(() => expect(continueButton().disabled).toBe(false))
    fireEvent.click(continueButton())
    await waitFor(() => expect(tabs()).toBeTruthy())
    expect(within(tabs()).getAllByRole('button').map(tab => tab.textContent)).toEqual(['Nights', 'Groups', 'Me'])
    expect(within(tabs()).getByRole('button', { name: 'Nights' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nights')
  })

  it('opens Me from the tab bar with the stored name, and keeps a rename', async () => {
    savePlayer(jim)
    render(<App api={fakeApi()} turnstile={turnstile} />)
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
    render(<App api={fakeApi()} turnstile={turnstile} />)
    fireEvent.click(within(tabs()).getByRole('button', { name: 'Me' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete me' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete me' }))
    await waitFor(() => expect(screen.getByLabelText('Your name in the group')).toBeTruthy())
    expect(loadPlayer()).toBeNull()
  })

  describe("when the Worker says the free tier's daily limit is reached", () => {
    const dailyLimit = () => Promise.reject(new ApiError(503, 'daily-limit'))

    it('shows that gameSeater is resting in place of the screen, keeping the tabs, until Try again', async () => {
      savePlayer(jim)
      const api = fakeApi()
      api.renamePlayer.mockImplementationOnce(dailyLimit)
      render(<App api={api} turnstile={turnstile} />)
      fireEvent.click(within(tabs()).getByRole('button', { name: 'Me' }))
      fireEvent.click(screen.getByRole('button', { name: /Name/ }))
      fireEvent.change(screen.getByLabelText('Your name in the group'), { target: { value: 'Jim Bee' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByRole('heading', { level: 2, name: 'gameSeater is resting' })).toBeTruthy()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Me')
      expect(tabs()).toBeTruthy()
      expect(screen.getByText(/We hit today's free usage limit\. Everything is saved, and it will work again from/)).toBeTruthy()

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(screen.queryByText('gameSeater is resting')).toBeNull()
      expect(screen.getByRole('button', { name: /Name/ }).textContent).toContain('Jim B')
    })

    it('shows it during onboarding too, and Try again returns to the name, kept', async () => {
      const api = fakeApi()
      api.registerPlayer.mockImplementationOnce(dailyLimit)
      render(<App api={api} turnstile={turnstile} />)
      fireEvent.change(screen.getByLabelText('Your name in the group'), { target: { value: 'Sam K' } })
      await waitFor(() => expect(continueButton().disabled).toBe(false))
      fireEvent.click(continueButton())

      expect((await screen.findByRole('heading', { level: 2 })).textContent).toBe('gameSeater is resting')
      expect(screen.queryByRole('navigation')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect((screen.getByLabelText('Your name in the group') as HTMLInputElement).value).toBe('Sam K')
    })
  })
})
