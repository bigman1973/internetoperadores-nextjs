import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { M2_DASHBOARD_SOURCES, readM2DashboardSummary, type M2DashboardSummaryDatabase } from '../lib/m2/dashboard-summary-store'

const options = { period: '2026-12', businessDay: '2026-12-28', userId: 'technical-source-user' }
function harness() {
  const calls: Prisma.Sql[] = []
  const rows = M2_DASHBOARD_SOURCES.map(source => ({ control_generation: BigInt(0), source,
    scope_key: source === 'crm' ? 'person:technical-source-user' : 'global', period: options.period,
    business_day: options.businessDay, state: 'ready', payload: `technical-${source}`,
    calculated_at: new Date('2026-12-28T08:00:00.000Z'), generation: BigInt(0), error_code: null }))
  // Deliberately returns all rows: store must also enforce the authorized filter independently.
  const db: M2DashboardSummaryDatabase = { $queryRaw: async <T>(query: Prisma.Sql): Promise<T> => { calls.push(query); return rows as T } }
  return { db, calls }
}

test('live-authorized source filter deduplicates binds and excludes extra global rows returned by an adapter', async () => {
  const h = harness(), result = await readM2DashboardSummary(h.db, { ...options, sources: ['crm', 'crm'] })
  assert.equal(h.calls.length, 1); assert.match(h.calls[0].text, /e.source IN/)
  assert.deepEqual(h.calls[0].values, [options.period, options.businessDay, 'person:technical-source-user', 'crm'])
  assert.equal(result.entries.find(entry => entry.source === 'crm')!.state, 'ready')
  assert(result.entries.filter(entry => entry.source !== 'crm').every(entry => entry.state === 'missing' && entry.payload === null))
})

test('empty live-authorized source set performs zero queries and invents no timestamp/generation', async () => {
  const h = harness(), result = await readM2DashboardSummary(h.db, { ...options, sources: [] })
  assert.equal(h.calls.length, 0); assert.equal(result.generation, null); assert.equal(result.updatedAt, null)
  assert(result.entries.every(entry => entry.state === 'missing' && entry.payload === null))
})

test('invalid source never reaches SQL interpolation', async () => {
  for (const source of ['finance OR TRUE', 'control', '', null]) {
    const h = harness()
    await assert.rejects(readM2DashboardSummary(h.db, { ...options, sources: [source] as any }))
    assert.equal(h.calls.length, 0)
  }
})
