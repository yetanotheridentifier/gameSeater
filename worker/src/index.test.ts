import { describe, expect, it } from 'vitest'
import app from './index.ts'

describe('worker', () => {
  it('answers /health with 200 and ok', async () => {
    const response = await app.request('/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
  })

  it('answers an unknown path with 404', async () => {
    const response = await app.request('/no-such-route')
    expect(response.status).toBe(404)
  })
})
