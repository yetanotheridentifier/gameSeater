import { playerIdSchema, playerSecretSchema } from '@gameseater/core'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadPlayer, savePlayer } from '../player.ts'
import Welcome from './Welcome.tsx'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const nameField = () => screen.getByLabelText('Your name in the group') as HTMLInputElement
const continueButton = () => screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement
const type = (value: string) => fireEvent.change(nameField(), { target: { value } })

function setup(props: Partial<Parameters<typeof Welcome>[0]> = {}) {
  const registerPlayer = vi.fn(async (credentials: { id: string; secret: string }, displayName: string) => ({
    id: credentials.id,
    displayName,
  }))
  const onRegistered = vi.fn()
  render(<Welcome api={{ registerPlayer }} onRegistered={onRegistered} {...props} />)
  return { registerPlayer, onRegistered }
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
    fireEvent.click(continueButton())

    await waitFor(() => expect(onRegistered).toHaveBeenCalledOnce())
    const [credentials, displayName] = registerPlayer.mock.calls[0]!
    expect(displayName).toBe('Sam K')
    expect(playerIdSchema.safeParse(credentials.id).success).toBe(true)
    expect(playerSecretSchema.safeParse(credentials.secret).success).toBe(true)
    const stored = loadPlayer()
    expect(stored).toEqual({ ...credentials, displayName: 'Sam K', registered: true })
    expect(onRegistered).toHaveBeenCalledWith(stored)
  })

  it('keeps the name and identity when saving fails, and retries with the same identity', async () => {
    const { registerPlayer, onRegistered } = setup()
    registerPlayer.mockRejectedValueOnce(new Error('offline'))
    type('Sam K')
    fireEvent.click(continueButton())

    expect((await screen.findByRole('status')).textContent).toBe("Couldn't save. Your changes are still here.")
    expect(nameField().value).toBe('Sam K')
    expect(loadPlayer()?.registered).toBe(false)

    fireEvent.click(continueButton())
    await waitFor(() => expect(onRegistered).toHaveBeenCalledOnce())
    const [first, second] = registerPlayer.mock.calls
    expect(second![0]).toEqual(first![0])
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
    fireEvent.click(continueButton())
    await waitFor(() => expect(onRegistered).toHaveBeenCalledOnce())
    expect(registerPlayer).toHaveBeenCalledWith({ id: pending.id, secret: pending.secret }, 'Sam K')
  })

  describe('joining a group that already has the name (FR-ID-3)', () => {
    const group = { name: 'Thursday Games', memberNames: ['Jim B', 'Sam K'] }

    it('names the group, warns once, and still lets the player continue', async () => {
      const { registerPlayer, onRegistered } = setup({ group })
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Join Thursday Games')
      type('sam k.')
      fireEvent.click(continueButton())

      expect(screen.getByRole('status').textContent).toBe('Thursday Games already has a Sam K. You can still continue.')
      expect(registerPlayer).not.toHaveBeenCalled()

      fireEvent.click(continueButton())
      await waitFor(() => expect(onRegistered).toHaveBeenCalledOnce())
      expect(registerPlayer.mock.calls[0]![1]).toBe('sam k.')
    })

    it('clears the name for a different one', () => {
      setup({ group })
      type('Sam K')
      fireEvent.click(continueButton())
      fireEvent.click(screen.getByRole('button', { name: 'Use a different name' }))
      expect(nameField().value).toBe('')
      expect(screen.queryByRole('status')).toBeNull()
    })

    it('does not warn about a name the group does not have', async () => {
      const { onRegistered } = setup({ group })
      type('Sam J')
      fireEvent.click(continueButton())
      await waitFor(() => expect(onRegistered).toHaveBeenCalledOnce())
    })
  })
})
