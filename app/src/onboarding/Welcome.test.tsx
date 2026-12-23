import { playerIdSchema, playerSecretSchema } from '@gameseater/core'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadPlayer, savePlayer } from '../player.ts'
import type { TurnstileApi, TurnstileOptions } from '../turnstile.ts'
import Welcome from './Welcome.tsx'

/**
 * A stand-in for Cloudflare's widget. With `solves` it hands over a token as soon as it renders and
 * a fresh one on every reset, as the real widget does when no interaction is needed.
 */
function fakeTurnstile({ solves = true }: { solves?: boolean } = {}) {
  let options: TurnstileOptions | undefined
  let issued = 0
  const issue = () => options?.callback(`token-${++issued}`)
  const api: TurnstileApi = {
    render: vi.fn((_container: HTMLElement, given: TurnstileOptions) => {
      options = given
      if (solves) issue()
      return 'widget-1'
    }),
    reset: vi.fn(() => {
      if (solves) issue()
    }),
    remove: vi.fn(),
  }
  return {
    api,
    setup: { siteKey: 'site-key', load: async () => api },
    options: () => options,
    solve: () => act(() => issue()),
    fail: () => act(() => options?.['error-callback']?.()),
    expire: () => act(() => options?.['expired-callback']?.()),
  }
}

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const nameField = () => screen.getByLabelText('Your name in the group') as HTMLInputElement
const continueButton = () => screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement
const type = (value: string) => fireEvent.change(nameField(), { target: { value } })
/** Waits until Continue can be pressed: a valid name and a Turnstile token. */
const ready = () => waitFor(() => expect(continueButton().disabled).toBe(false))

function setup(props: Partial<Parameters<typeof Welcome>[0]> = {}) {
  const registerPlayer = vi.fn(
    async (credentials: { id: string; secret: string }, displayName: string, _token: string) => ({
      id: credentials.id,
      displayName,
    }),
  )
  const onRegistered = vi.fn()
  const turnstile = fakeTurnstile()
  render(<Welcome api={{ registerPlayer }} onRegistered={onRegistered} turnstile={turnstile.setup} {...props} />)
  return { registerPlayer, onRegistered, turnstile }
}

describe('Welcome (S1)', () => {
  it('asks for the name in the group, as the design has it', () => {
    setup()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('gameSeater')
    expect(nameField().placeholder).toBe('e.g. Sam K')
    expect(nameField().maxLength).toBe(24)
  })

  it.each([[''], ['S'], ['<b>']])('cannot continue with %j', value => {
    setup()
    type(value)
    expect(continueButton().disabled).toBe(true)
  })

  it('registers a new identity under the tidied name and hands the player on', async () => {
    const { registerPlayer, onRegistered } = setup()
    type('  Sam   K ')
    await ready()
    fireEvent.click(continueButton())

    await waitFor(() => expect(onRegistered).toHaveBeenCalledOnce())
    const [credentials, displayName, token] = registerPlayer.mock.calls[0]!
    expect(displayName).toBe('Sam K')
    expect(token).toBe('token-1')
    expect(playerIdSchema.safeParse(credentials.id).success).toBe(true)
    expect(playerSecretSchema.safeParse(credentials.secret).success).toBe(true)
    const stored = loadPlayer()
    expect(stored).toEqual({ ...credentials, displayName: 'Sam K', registered: true })
    expect(onRegistered).toHaveBeenCalledWith(stored)
  })

  it('keeps the name and identity when saving fails, and retries with the same identity and a fresh token', async () => {
    const { registerPlayer, onRegistered, turnstile } = setup()
    registerPlayer.mockRejectedValueOnce(new Error('offline'))
    type('Sam K')
    await ready()
    fireEvent.click(continueButton())

    expect((await screen.findByRole('status')).textContent).toBe("Couldn't save. Your changes are still here.")
    expect(nameField().value).toBe('Sam K')
    expect(loadPlayer()?.registered).toBe(false)
    // A token is spent once checked, so the widget is asked for another.
    // The reset is an effect that runs after the toast renders, so it is awaited, not assumed.
    await waitFor(() => expect(turnstile.api.reset).toHaveBeenCalledWith('widget-1'))

    await ready()
    fireEvent.click(continueButton())
    await waitFor(() => expect(onRegistered).toHaveBeenCalledOnce())
    const [first, second] = registerPlayer.mock.calls
    expect(second![0]).toEqual(first![0])
    expect([first![2], second![2]]).toEqual(['token-1', 'token-2'])
  })

  describe('Turnstile', () => {
    it("renders Cloudflare's widget with the site key, shown only if it needs the player", async () => {
      const { turnstile } = setup()
      await waitFor(() => expect(turnstile.api.render).toHaveBeenCalledOnce())
      expect(turnstile.options()).toMatchObject({ sitekey: 'site-key', appearance: 'interaction-only' })
    })

    it('cannot continue until the widget hands over a token', async () => {
      const turnstile = fakeTurnstile({ solves: false })
      setup({ turnstile: turnstile.setup })
      type('Sam K')
      await waitFor(() => expect(turnstile.api.render).toHaveBeenCalledOnce())
      expect(continueButton().disabled).toBe(true)
      await turnstile.solve()
      expect(continueButton().disabled).toBe(false)
    })

    it('waits for a new token when the old one expires', async () => {
      const turnstile = fakeTurnstile({ solves: false })
      setup({ turnstile: turnstile.setup })
      type('Sam K')
      await waitFor(() => expect(turnstile.api.render).toHaveBeenCalledOnce())
      await turnstile.solve()
      await turnstile.expire()
      expect(continueButton().disabled).toBe(true)
    })

    it('says so when the check cannot run', async () => {
      const turnstile = fakeTurnstile({ solves: false })
      setup({ turnstile: turnstile.setup })
      await waitFor(() => expect(turnstile.api.render).toHaveBeenCalledOnce())
      await turnstile.fail()
      expect(screen.getByRole('status').textContent).toBe(
        "Couldn't check this device. Check your connection and reload the page.",
      )
    })

    it('says so when the widget script cannot load, or the build has no site key', async () => {
      setup({ turnstile: { siteKey: 'site-key', load: () => Promise.reject(new Error('blocked')) } })
      expect((await screen.findByRole('status')).textContent).toBe(
        "Couldn't check this device. Check your connection and reload the page.",
      )
      cleanup()
      setup({ turnstile: { siteKey: undefined, load: () => Promise.reject(new Error('unused')) } })
      expect((await screen.findByRole('status')).textContent).toContain("Couldn't check this device.")
    })
  })

  it('resumes a registration this device started, with its name filled in', async () => {
    const pending = {
      id: '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
      secret: '0123456789abcdef0123456789abcdef',
      displayName: 'Sam K',
      registered: false,
    }
    savePlayer(pending)
    const { registerPlayer, onRegistered } = setup()
    expect(nameField().value).toBe('Sam K')
    await ready()
    fireEvent.click(continueButton())
    await waitFor(() => expect(onRegistered).toHaveBeenCalledOnce())
    expect(registerPlayer).toHaveBeenCalledWith({ id: pending.id, secret: pending.secret }, 'Sam K', 'token-1')
  })

  describe('joining a group that already has the name (FR-ID-3)', () => {
    const group = { name: 'Thursday Games', memberNames: ['Jim B', 'Sam K'] }

    it('names the group, warns once, and still lets the player continue', async () => {
      const { registerPlayer, onRegistered } = setup({ group })
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Join Thursday Games')
      type('sam k.')
      await ready()
      fireEvent.click(continueButton())

      expect(screen.getByRole('status').textContent).toBe('Thursday Games already has a Sam K. You can still continue.')
      expect(registerPlayer).not.toHaveBeenCalled()

      fireEvent.click(continueButton())
      await waitFor(() => expect(onRegistered).toHaveBeenCalledOnce())
      expect(registerPlayer.mock.calls[0]![1]).toBe('sam k.')
    })

    it('clears the name for a different one', async () => {
      setup({ group })
      type('Sam K')
      await ready()
      fireEvent.click(continueButton())
      fireEvent.click(screen.getByRole('button', { name: 'Use a different name' }))
      expect(nameField().value).toBe('')
      expect(screen.queryByRole('status')).toBeNull()
    })

    it('does not warn about a name the group does not have', async () => {
      const { onRegistered } = setup({ group })
      type('Sam J')
      await ready()
      fireEvent.click(continueButton())
      await waitFor(() => expect(onRegistered).toHaveBeenCalledOnce())
    })
  })
})
