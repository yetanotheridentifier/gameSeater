import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import App from './App.tsx'

afterEach(cleanup)

describe('App', () => {
  it('mounts the shell with the app name as its heading', () => {
    render(<App />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('gameSeater')
  })
})
