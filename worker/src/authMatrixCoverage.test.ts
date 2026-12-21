import { Hono, type MiddlewareHandler } from 'hono'
import { inspectRoutes } from 'hono/dev'
import { describe, expect, it } from 'vitest'
import { CALLERS, everyone, fillPath, matrix, matrixProblems, routeCoverage, type MatrixRow } from './authMatrix.ts'
import { app } from './index.ts'

const passThrough: MiddlewareHandler = async (_c, next) => {
  await next()
}

const healthRow: MatrixRow = { method: 'GET', path: '/health', access: 'public', expect: everyone(200) }

describe('the Worker and the authorisation matrix', () => {
  it('has a matrix row for every route, and no row for a route that does not exist', () => {
    expect(routeCoverage(inspectRoutes(app), matrix)).toEqual({ missing: [], unknown: [] })
  })

  it('declares a consistent matrix', () => {
    expect(matrixProblems(matrix)).toEqual([])
  })
})

describe('routeCoverage', () => {
  it('names a route that has no row, and a row whose route does not exist', () => {
    const fixture = new Hono()
    fixture.use('*', passThrough)
    fixture.get('/health', c => c.text('ok'))
    fixture.post('/groups/:groupId/nights', passThrough, c => c.text('made'))
    const rows: MatrixRow[] = [healthRow, { ...healthRow, path: '/gone' }]

    expect(routeCoverage(inspectRoutes(fixture), rows)).toEqual({
      missing: ['POST /groups/:groupId/nights'],
      unknown: ['GET /gone'],
    })
  })

  it('tells methods on the same path apart', () => {
    const fixture = new Hono()
    fixture.get('/health', c => c.text('ok'))
    fixture.put('/health', c => c.text('ok'))

    expect(routeCoverage(inspectRoutes(fixture), [healthRow]).missing).toEqual(['PUT /health'])
  })

  it('ignores middleware registered with use, on any path', () => {
    const fixture = new Hono()
    fixture.use('*', passThrough)
    fixture.use('/groups/*', passThrough)

    expect(routeCoverage(inspectRoutes(fixture), [])).toEqual({ missing: [], unknown: [] })
  })

  it('counts a route whose only handler takes next, so it cannot slip past as middleware', () => {
    const fixture = new Hono()
    fixture.get('/sneaky', passThrough)

    expect(routeCoverage(inspectRoutes(fixture), []).missing).toEqual(['GET /sneaky'])
  })

  it('counts an all-methods route, which no row can cover', () => {
    const fixture = new Hono()
    fixture.all('/anything', c => c.text('ok'))

    expect(routeCoverage(inspectRoutes(fixture), []).missing).toEqual(['ALL /anything'])
  })

  it('counts routes mounted from a sub-app under their full path', () => {
    const groups = new Hono()
    groups.get('/:groupId', c => c.text('group'))
    const fixture = new Hono()
    fixture.route('/groups', groups)

    expect(routeCoverage(inspectRoutes(fixture), []).missing).toEqual(['GET /groups/:groupId'])
  })
})

describe('matrixProblems', () => {
  it('accepts a public row that expects the same status from every caller', () => {
    expect(matrixProblems([healthRow])).toEqual([])
  })

  it('flags a public row whose callers expect different statuses', () => {
    const row: MatrixRow = { ...healthRow, expect: { ...everyone(200), anonymous: 401 } }
    expect(matrixProblems([row])).toEqual(['GET /health is public but expects different statuses by caller'])
  })

  it('flags a members-only row that does not give a non-member 404', () => {
    const row: MatrixRow = {
      method: 'GET',
      path: '/groups/:groupId',
      access: 'members',
      expect: { ...everyone(200), anonymous: 401, nonMember: 403, removedMember: 404 },
    }
    expect(matrixProblems([row])).toEqual(['GET /groups/:groupId is members-only but gives a non-member 403, not 404'])
  })

  it('accepts a self row that refuses an anonymous caller with 401', () => {
    const row: MatrixRow = {
      method: 'PATCH',
      path: '/players/:playerId',
      access: 'self',
      expect: { ...everyone(200), anonymous: 401 },
    }
    expect(matrixProblems([row])).toEqual([])
  })

  it('flags a self row that lets an anonymous caller through', () => {
    const row: MatrixRow = { method: 'PATCH', path: '/players/:playerId', access: 'self', expect: everyone(200) }
    expect(matrixProblems([row])).toEqual(['PATCH /players/:playerId is for the player themself but gives anonymous 200, not 401'])
  })

  it('flags a players-only row that lets an anonymous caller through', () => {
    const row: MatrixRow = { method: 'POST', path: '/groups', access: 'player', expect: everyone(201) }
    expect(matrixProblems([row])).toEqual(['POST /groups is for players but gives anonymous 201, not 401'])
  })

  it('flags two rows for the same route', () => {
    expect(matrixProblems([healthRow, healthRow])).toEqual(['GET /health has more than one row'])
  })

  it('accepts rows for one route that say what differs, and flags two that say the same', () => {
    const edit: MatrixRow = { ...healthRow, variant: 'edit' }
    expect(matrixProblems([edit, { ...healthRow, variant: 'withdraw' }])).toEqual([])
    expect(matrixProblems([edit, edit])).toEqual(['GET /health (edit) has more than one row'])
    expect(matrixProblems([healthRow, edit])).toEqual(['GET /health has rows with and without a variant'])
  })

  it('lists every caller kind the spec names', () => {
    expect(CALLERS).toEqual(['anonymous', 'nonMember', 'member', 'organiser', 'admin', 'removedMember'])
  })
})

describe('fillPath', () => {
  it('fills each parameter from the caller', () => {
    expect(fillPath('/groups/:groupId/nights/:nightId', { groupId: 'g1', nightId: 'n1' })).toBe('/groups/g1/nights/n1')
  })

  it('fills a parameter that carries a pattern', () => {
    expect(fillPath('/nights/:nightId{[0-9a-f-]+}', { nightId: 'abc' })).toBe('/nights/abc')
  })

  it('refuses a path whose parameter the caller does not supply', () => {
    expect(() => fillPath('/groups/:groupId', {})).toThrow('no value for :groupId')
  })

  it('leaves a path with no parameters alone', () => {
    expect(fillPath('/health', {})).toBe('/health')
  })
})
