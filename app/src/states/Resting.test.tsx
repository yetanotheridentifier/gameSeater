import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Resting from './Resting.tsx'
import { resumesAt } from './resumesAt.ts'

afterEach(() => {
  cleanup()
})

describe('resumesAt', () => {
  // D1's daily limit resets at midnight UTC; the app says when that is in the viewer's time (NFR-12).
  it.each([
    ['London in winter', '2026-12-20T15:00:00Z', 'Europe/London', '00:00 tonight'],
    ['London in summer', '2026-07-20T15:00:00Z', 'Europe/London', '01:00 tonight'],
    ['New York, before the reset', '2026-12-20T15:00:00Z', 'America/New_York', '19:00 tonight'],
    ['New York, after midnight UTC', '2026-12-21T01:00:00Z', 'America/New_York', '19:00 tomorrow'],
    ['Tokyo, at noon', '2026-12-20T03:00:00Z', 'Asia/Tokyo', '09:00 tomorrow'],
    ['Tokyo, just after midnight', '2026-12-20T15:30:00Z', 'Asia/Tokyo', '09:00 today'],
    ['Honolulu, in the evening', '2026-12-20T05:00:00Z', 'Pacific/Honolulu', '14:00 tomorrow'],
    ['Pago Pago, in the morning', '2026-12-20T20:00:00Z', 'Pacific/Pago_Pago', '13:00 today'],
  ])('%s', (_label, now, timeZone, expected) => {
    expect(resumesAt(new Date(now), timeZone)).toBe(expected)
  })
})

describe('Resting (daily limit reached)', () => {
  it('says the app is resting, when it works again, and offers to try again', () => {
    const onRetry = vi.fn()
    render(<Resting title="Nights" onRetry={onRetry} now={new Date('2026-12-20T15:00:00Z')} timeZone="Europe/London" />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nights')
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('gameSeater is resting')
    expect(
      screen.getByText("We hit today's free usage limit. Everything is saved, and it will work again from 00:00 tonight."),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })
})
