import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Prisma } from '@prisma/client'
import {
  M2_DASHBOARD_SOURCES, M2DashboardSummaryError,
  getM2DashboardGeneration, invalidateM2DashboardSummary, publishM2DashboardSummary,
  readM2DashboardSummary, m2DashboardMadridCalendar, m2DashboardPersonScope, withM2SummaryLock,
  type Entry, type M2DashboardSummaryDatabase, type M2DashboardSummaryPublisher,
} from '../lib/m2/dashboard-summary-store'

// Compile-time only: the real Prisma 5 client/tx satisfy the fake-friendly contracts.
type AssertCompatible<T extends true> = T
type RootPrismaCompatible = AssertCompatible<import('@prisma/client').PrismaClient extends M2DashboardSummaryPublisher ? true : false>
type TransactionPrismaCompatible = AssertCompatible<Prisma.TransactionClient extends M2DashboardSummaryDatabase ? true : false>

// Only in-memory technical metadata and strings/null payloads. No source tables, network or real DB.
const PERIOD = '2026-12'
const DAY = '2026-12-28'
const AT = '2026-12-28T08:00:00.000Z'
const USER_A = 'technical-user-a'
const USER_B = 'technical-user-b'
const ZERO = BigInt(0)
const ONE = BigInt(1)
const options = { period: PERIOD, businessDay: DAY, userId: USER_A }
function entry(source: Entry['source'], patch: Partial<Entry> = {}): Entry {
  return { source, scopeKey: source === 'crm' ? m2DashboardPersonScope(USER_A) : 'global',
    period: PERIOD, businessDay: DAY, state: 'ready', payload: `technical-${source}`,
    calculatedAt: AT, errorCode: null, ...patch }
}
function bundle(): Entry[] { return M2_DASHBOARD_SOURCES.map(source => entry(source)) }
interface Stored {
  source: string; scope_key: string; period: string; business_day: string;
  state: string; payload: unknown; calculated_at: Date | string; generation: bigint; error_code: string | null
}
interface State { control: bigint | null; rows: Map<string, Stored> }
function rowKey(row: Pick<Stored, 'source' | 'scope_key' | 'period' | 'business_day'>) {
  return JSON.stringify([row.source, row.scope_key, row.period, row.business_day])
}
function stored(value: Entry, generation = ZERO): Stored {
  return { source: value.source, scope_key: value.scopeKey, period: value.period,
    business_day: value.businessDay, state: value.state, payload: value.payload,
    calculated_at: value.calculatedAt, generation, error_code: value.errorCode }
}
type Kind = 'read' | 'generation' | 'lock' | 'invalidate' | 'publish'
interface Call { kind: Kind; sql: string; values: unknown[]; tx: boolean }
class FakeDb implements M2DashboardSummaryPublisher {
  state: State = { control: ZERO, rows: new Map() }
  calls: Call[] = []
  transactionCount = 0
  commits = 0
  rollbacks = 0
  failPublish = false
  incompleteReturning = false
  foreignReturning = false
  extraReadRows: Stored[] = []
  afterLock?: () => Promise<void>
  beforeTransaction?: () => void
  private tail: Promise<void> = Promise.resolve()
  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.tail
    let release!: () => void
    this.tail = new Promise<void>(resolve => { release = resolve })
    await previous
    try { return await fn() } finally { release() }
  }
  seed(entries: Entry[], generation = ZERO) {
    for (const value of entries) {
      const row = stored(value, generation)
      this.state.rows.set(rowKey(row), row)
    }
  }
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T> {
    if (/^\s*UPDATE\b/.test(query.text)) return this.exclusive(() => this.execute<T>(this.state, query, false))
    return this.execute<T>(this.state, query, false)
  }
  async $transaction<T>(fn: (tx: M2DashboardSummaryDatabase) => Promise<T>): Promise<T> {
    this.beforeTransaction?.()
    return this.exclusive(async () => {
      this.transactionCount++
      const pending: State = { control: this.state.control, rows: new Map(this.state.rows) }
      const tx: M2DashboardSummaryDatabase = {
        $queryRaw: <R = unknown>(query: Prisma.Sql) => this.execute<R>(pending, query, true),
      }
      try {
        const result = await fn(tx)
        this.state = pending
        this.commits++
        return result
      } catch (error) { this.rollbacks++; throw error }
    })
  }
  private async execute<T>(state: State, query: Prisma.Sql, tx: boolean): Promise<T> {
    const sql = query.text.replace(/\s+/g, ' ').trim()
    assert.doesNotMatch(sql, /;|\$queryRawUnsafe|SELECT\s+\*/i)
    const tables = [...sql.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+(public\.[a-z0-9_]+)/gi)].map(match => match[1])
    assert.ok(tables.length)
    assert.ok(tables.every(table => table === 'public.m2_dashboard_resumen'), 'only the new table')
    if (sql.startsWith('SELECT')) assert.match(sql, / LIMIT (?:1|6)(?: FOR UPDATE)?$/)
    const kind: Kind = sql.startsWith('SELECT c.generation') ? 'read'
      : sql.startsWith('SELECT generation') ? sql.endsWith('FOR UPDATE') ? 'lock' : 'generation'
      : sql.startsWith('UPDATE') ? 'invalidate' : 'publish'
    this.calls.push({ kind, sql, values: [...query.values], tx })
    let result: unknown
    if (kind === 'generation' || kind === 'lock') {
      assert.deepEqual(query.values, [])
      if (kind === 'lock') { assert.equal(tx, true); await this.afterLock?.() }
      result = state.control === null ? [] : [{ generation: state.control }]
    } else if (kind === 'invalidate') {
      assert.deepEqual(query.values, [])
      if (state.control === null) result = []
      else { state.control += ONE; result = [{ generation: state.control }] }
    } else if (kind === 'read') {
      assert.deepEqual(query.values, [PERIOD, DAY, m2DashboardPersonScope(USER_A)])
      if (state.control === null) result = []
      else {
        const rows = [...state.rows.values()].filter(row => row.period === query.values[0]
          && row.business_day === query.values[1] && row.generation === state.control
          && ((row.source === 'crm' && row.scope_key === query.values[2])
            || (row.source !== 'crm' && (M2_DASHBOARD_SOURCES as readonly string[]).includes(row.source) && row.scope_key === 'global')))
        result = [...rows, ...this.extraReadRows].map(row => ({ ...row, control_generation: state.control }))
        if (!(result as unknown[]).length) result = [{ control_generation: state.control, source: null }]
      }
    } else {
      assert.equal(tx, true, 'writes only inside transaction')
      assert.match(sql, /^INSERT INTO public\.m2_dashboard_resumen /)
      assert.match(sql, /ON CONFLICT \(source, scope_key, period, business_day\) DO UPDATE SET/)
      assert.equal(query.values.length % 9, 0)
      const written: Stored[] = []
      for (let index = 0; index < query.values.length; index += 9) {
        const [source, scope, period, day, status, payloadJson, calculatedAt, generation, errorCode] = query.values.slice(index, index + 9)
        const row: Stored = { source: source as string, scope_key: scope as string,
          period: period as string, business_day: day as string, state: status as string,
          payload: payloadJson === null ? null : JSON.parse(payloadJson as string),
          calculated_at: new Date(calculatedAt as string), generation: generation as bigint, error_code: errorCode as string | null }
        state.rows.set(rowKey(row), row)
        written.push(row)
        if (this.failPublish) throw new Error('TECHNICAL_WRITE_FAILURE')
      }
      result = written.map(row => ({ source: row.source, scope_key: row.scope_key, period: row.period, business_day: row.business_day }))
      if (this.incompleteReturning) (result as unknown[]).pop()
      if (this.foreignReturning) (result as Record<string, unknown>[])[0].scope_key = 'person:technical-other'
    }
    return result as T
  }
}
function errorCode(code: string) {
  return (error: unknown) => error instanceof M2DashboardSummaryError && error.code === code && error.message === code
}

test('read: one SELECT, self-join, explicit LIMIT and bound period/day/person', async () => {
  const db = new FakeDb(); db.seed(bundle())
  const result = await readM2DashboardSummary(db, options)
  assert.equal(result.state, 'ready')
  assert.equal(result.generation, ZERO)
  assert.equal(result.updatedAt, AT)
  assert.deepEqual(result.entries.map(row => row.payload), bundle().map(row => row.payload))
  assert.equal(db.calls.length, 1)
  const call = db.calls[0]
  assert.equal(call.kind, 'read')
  assert.equal(call.tx, false)
  assert.match(call.sql, /FROM public\.m2_dashboard_resumen AS c LEFT JOIN public\.m2_dashboard_resumen AS e/)
  assert.match(call.sql, /e\.generation = c\.generation/)
  assert.match(call.sql, /e\.source = 'crm' AND e\.scope_key = \$3/)
  assert.match(call.sql, /LIMIT 6$/)
  for (const value of [PERIOD, DAY, USER_A]) assert.ok(!call.sql.includes(value), 'parameter is never interpolated into SQL text')
})
test('read: CRM never global or another person; global sources never personal', async () => {
  const db = new FakeDb(); db.seed(bundle().filter(row => row.source !== 'crm'))
  const foreign = stored(entry('crm', { scopeKey: m2DashboardPersonScope(USER_B), payload: 'technical-private-b' }))
  db.state.rows.set(rowKey(foreign), foreign)
  const illegalGlobal = { ...foreign, scope_key: 'global', payload: 'technical-illegal-global' }
  db.state.rows.set(rowKey(illegalGlobal), illegalGlobal)
  const personalFinance = { ...stored(entry('finance')), scope_key: m2DashboardPersonScope(USER_A), payload: 'technical-personal-finance' }
  db.state.rows.set(rowKey(personalFinance), personalFinance)
  const result = await readM2DashboardSummary(db, options)
  assert.equal(result.state, 'missing')
  assert.equal(result.entries.find(row => row.source === 'crm')!.state, 'missing')
  assert.equal(result.updatedAt, null)
  assert.doesNotMatch(JSON.stringify(result.entries, (_, value) => typeof value === 'bigint' ? String(value) : value), /private-b|illegal-global|personal-finance/)
})
test('read: payload remains unknown and original; technical objects, arrays, strings and null errors', async () => {
  const db = new FakeDb()
  const entries = bundle()
  entries[0].payload = { marker: 'technical-original', nested: ['technical-child', null] }
  entries[1].payload = ['technical-array']
  entries[2] = entry('contracts', { state: 'error', payload: null, errorCode: 'M2_SOURCE_UNAVAILABLE' })
  db.seed(entries)
  const result = await readM2DashboardSummary(db, options)
  assert.equal(result.state, 'error')
  assert.deepEqual(result.entries.map(row => row.payload), entries.map(row => row.payload))
  assert.equal(result.entries[2].errorCode, 'M2_SOURCE_UNAVAILABLE')
  assert.equal(result.updatedAt, AT)
})
test('read: oldest updatedAt, never control timestamp or newest entry', async () => {
  const db = new FakeDb()
  db.seed(bundle().map((row, index) => ({ ...row, calculatedAt: index === 2 ? '2026-12-28T07:00:00.000Z' : AT })))
  assert.equal((await readM2DashboardSummary(db, options)).updatedAt, '2026-12-28T07:00:00.000Z')
})
test('read: invalidated, other day and other period remain missing, no fallback', async () => {
  const db = new FakeDb(); db.seed(bundle())
  db.seed([entry('crm', { period: '2026-11' }), entry('finance', { businessDay: '2026-12-27' })], ONE)
  await invalidateM2DashboardSummary(db)
  const result = await readM2DashboardSummary(db, options)
  assert.equal(result.state, 'missing')
  assert.equal(result.generation, ONE)
  assert.ok(result.entries.every(row => row.state === 'missing' && row.payload === null))
  assert.equal(result.updatedAt, null)
  assert.equal(db.state.rows.size, 8, 'original rows were not deleted/rewritten')
})
test('read: missing control produces explicit missing, never fabricated generation zero', async () => {
  const db = new FakeDb(); db.state.control = null; db.seed(bundle())
  const result = await readM2DashboardSummary(db, options)
  assert.equal(result.generation, null)
  assert.equal(result.state, 'missing')
  assert.ok(result.entries.every(row => row.state === 'missing'))
  assert.equal(db.calls.length, 1)
})
test('read: defense against unexpected unknown, stale or foreign rows from adapter', async () => {
  const db = new FakeDb()
  db.extraReadRows = [
    { ...stored(entry('finance')), source: 'unknown', payload: 'technical-unknown' },
    stored(entry('crm', { scopeKey: m2DashboardPersonScope(USER_B), payload: 'technical-foreign' })),
    stored(entry('clients', { payload: 'technical-stale' }), ONE),
  ]
  const result = await readM2DashboardSummary(db, options)
  assert.ok(result.entries.every(row => row.state === 'missing' && row.payload === null))
})
test('read: malformed or duplicate selected rows fail closed with code only', async () => {
  for (const patch of [{ state: 'unknown' }, { payload: null }, { calculated_at: 'bad-date' }, { error_code: 'raw exception text' }]) {
    const db = new FakeDb(); db.extraReadRows = [{ ...stored(entry('finance')), ...patch }]
    await assert.rejects(readM2DashboardSummary(db, options), errorCode('M2_INVALID_RESULT'))
  }
  const db = new FakeDb(); db.seed([entry('finance')]); db.extraReadRows = [stored(entry('finance'))]
  await assert.rejects(readM2DashboardSummary(db, options), errorCode('M2_INVALID_RESULT'))
})
test('metadata: initialized generation read and invalidation return bigint', async () => {
  const db = new FakeDb()
  assert.equal(await getM2DashboardGeneration(db), ZERO)
  assert.equal(await invalidateM2DashboardSummary(db), ONE)
  assert.equal(await getM2DashboardGeneration(db), ONE)
  assert.deepEqual(db.calls.map(call => call.kind), ['generation', 'invalidate', 'generation'])
})
test('metadata: missing control never lazily invents metadata or entries', async () => {
  const db = new FakeDb(); db.state.control = null
  await assert.rejects(getM2DashboardGeneration(db), errorCode('M2_NOT_INITIALIZED'))
  await assert.rejects(invalidateM2DashboardSummary(db), errorCode('M2_NOT_INITIALIZED'))
  assert.equal(db.state.control, null)
  assert.equal(db.state.rows.size, 0)
})
test('invalidation uses caller transaction and rolls back with caller source changes', async () => {
  const db = new FakeDb()
  await assert.rejects(db.$transaction(async tx => {
    assert.equal(await invalidateM2DashboardSummary(tx), ONE)
    throw new Error('TECHNICAL_IMPORT_ABORT')
  }), /TECHNICAL_IMPORT_ABORT/)
  assert.equal(db.state.control, ZERO)
  assert.equal(db.calls[0].tx, true)
  await db.$transaction(async tx => { await invalidateM2DashboardSummary(tx) })
  assert.equal(db.state.control, ONE)
})
test('publish: one atomic package, exact original payload and ready/error states', async () => {
  const db = new FakeDb()
  const entries = bundle()
  entries[0].payload = { marker: 'technical-original', nested: ['technical-child', null] }
  entries[2] = entry('contracts', { state: 'error', payload: null, errorCode: 'M2_SOURCE_TIMEOUT' })
  const result = await publishM2DashboardSummary(db, entries, ZERO)
  assert.deepEqual(result, { generation: ZERO, publishedCount: 6 })
  assert.equal(db.commits, 1)
  assert.deepEqual(db.calls.map(call => call.kind), ['lock', 'publish'])
  assert.ok(db.calls.every(call => call.tx))
  const values = db.calls[1].values
  assert.deepEqual(values.slice(0, 9), ['finance', 'global', PERIOD, DAY, 'ready', JSON.stringify(entries[0].payload), AT, ZERO, null])
  assert.equal(values[2 * 9 + 5], null, 'error payload is SQL NULL, not zero or empty JSON')
  const read = await readM2DashboardSummary(db, options)
  assert.equal(read.state, 'error')
  assert.deepEqual(read.entries.map(row => row.payload), entries.map(row => row.payload))
})
test('publish: upsert replaces all fields without affecting other scopes or days', async () => {
  const db = new FakeDb(); db.seed(bundle())
  db.seed([entry('crm', { scopeKey: m2DashboardPersonScope(USER_B), payload: 'technical-private-b' }), entry('finance', { businessDay: '2026-12-27' })])
  await invalidateM2DashboardSummary(db)
  await publishM2DashboardSummary(db, [entry('finance', { state: 'error', payload: null, errorCode: 'M2_CALCULATION_FAILED' })], ONE)
  assert.equal(db.state.rows.size, 8)
  const result = await readM2DashboardSummary(db, options)
  assert.equal(result.state, 'missing', 'supplied package is atomic; unsupplied sources are never fabricated')
  assert.equal(result.entries[0].state, 'error')
  assert.equal(result.entries[0].payload, null)
  assert.equal(result.entries[1].state, 'missing')
})
test('publish: generation changed during calculations rejects before any upsert', async () => {
  const db = new FakeDb()
  const expected = await getM2DashboardGeneration(db)
  await invalidateM2DashboardSummary(db)
  await assert.rejects(publishM2DashboardSummary(db, bundle(), expected), errorCode('M2_SOURCE_CHANGED'))
  assert.equal(db.state.rows.size, 0)
  assert.equal(db.rollbacks, 1)
  assert.ok(!db.calls.some(call => call.kind === 'publish'))
})
test('publish: race before lock compares current locked metadata, not an earlier SELECT', async () => {
  const db = new FakeDb(); db.beforeTransaction = () => { db.state.control = ONE }
  await assert.rejects(publishM2DashboardSummary(db, bundle(), ZERO), errorCode('M2_SOURCE_CHANGED'))
  assert.equal(db.state.rows.size, 0)
})
test('publish: missing metadata fails closed and no payload is written', async () => {
  const db = new FakeDb(); db.state.control = null
  await assert.rejects(publishM2DashboardSummary(db, bundle(), ZERO), errorCode('M2_NOT_INITIALIZED'))
  assert.equal(db.state.rows.size, 0)
})
test('publish: SQL failure or incomplete/wrong RETURNING rolls back the entire package', async () => {
  for (const mode of ['failure', 'incomplete', 'foreign']) {
    const db = new FakeDb(); db.seed([entry('finance', { payload: 'technical-existing' })])
    db.failPublish = mode === 'failure'; db.incompleteReturning = mode === 'incomplete'; db.foreignReturning = mode === 'foreign'
    await assert.rejects(publishM2DashboardSummary(db, bundle(), ZERO), mode === 'failure' ? /TECHNICAL_WRITE_FAILURE/ : errorCode('M2_PUBLICATION_FAILED'))
    assert.equal(db.state.rows.size, 1)
    assert.equal([...db.state.rows.values()][0].payload, 'technical-existing')
    assert.equal(db.commits, 0)
    assert.equal(db.rollbacks, 1)
  }
})
test('publish lock: concurrent invalidation waits, then makes committed package unreadable', async () => {
  const db = new FakeDb()
  let entered!: () => void, unlock!: () => void
  const lockEntered = new Promise<void>(resolve => { entered = resolve })
  const lockRelease = new Promise<void>(resolve => { unlock = resolve })
  db.afterLock = async () => { entered(); await lockRelease }
  const publication = publishM2DashboardSummary(db, bundle(), ZERO)
  await lockEntered
  let invalidated = false
  const invalidation = invalidateM2DashboardSummary(db).then(value => { invalidated = true; return value })
  await Promise.resolve()
  assert.equal(invalidated, false)
  unlock()
  await publication
  assert.equal(await invalidation, ONE)
  assert.deepEqual(db.calls.map(call => call.kind), ['lock', 'publish', 'invalidate'])
  assert.ok((await readM2DashboardSummary(db, options)).entries.every(row => row.state === 'missing'))
})
test('publish snapshots package before awaiting lock; caller mutation cannot change parameters', async () => {
  const db = new FakeDb()
  let entered!: () => void, unlock!: () => void
  const lockEntered = new Promise<void>(resolve => { entered = resolve })
  const lockRelease = new Promise<void>(resolve => { unlock = resolve })
  db.afterLock = async () => { entered(); await lockRelease }
  const value = entry('finance', { payload: { marker: 'technical-before' } })
  const publication = publishM2DashboardSummary(db, [value], ZERO)
  await lockEntered
  value.source = 'crm'; value.scopeKey = m2DashboardPersonScope(USER_B)
  ;(value.payload as { marker: string }).marker = 'technical-after'
  unlock(); await publication
  const row = [...db.state.rows.values()][0]
  assert.equal(row.source, 'finance'); assert.equal(row.scope_key, 'global')
  assert.deepEqual(row.payload, { marker: 'technical-before' })
})
test('strict read keys: injection, invalid calendar and ambiguous identity reject before SQL', async () => {
  const patches = [
    { period: "2026-12' OR true--" }, { period: '2026-13' }, { period: '0000-12' },
    { businessDay: '2026-02-30' }, { businessDay: '2026-12-28T00:00:00Z' },
    { userId: "technical' OR true--" }, { userId: 'person:technical' }, { userId: 'technical@example.invalid' },
    { userId: '' }, { userId: '0' }, { userId: '01' }, { userId: -1 }, { userId: Number.NaN },
  ]
  for (const patch of patches) {
    const db = new FakeDb()
    await assert.rejects(readM2DashboardSummary(db, { ...options, ...patch }), errorCode('M2_INVALID_KEY'))
    assert.equal(db.calls.length, 0)
  }
})
test('strict publish keys: unknown source, control reserved, scope, period/day reject before transaction', async () => {
  const patches = [
    { source: 'unknown' }, { source: 'control', scopeKey: 'control', period: 'control', businessDay: '1970-01-01' },
    { source: "finance'; DROP TABLE anything--" }, { scopeKey: 'person:technical-other' },
    { source: 'crm', scopeKey: 'global' }, { source: 'crm', scopeKey: 'person:technical:other' },
    { period: '2026-00' }, { businessDay: '2026-02-29' },
  ]
  for (const patch of patches) {
    const db = new FakeDb()
    await assert.rejects(publishM2DashboardSummary(db, [entry('finance', patch as Partial<Entry>)], ZERO), errorCode('M2_INVALID_KEY'))
    assert.equal(db.calls.length, 0); assert.equal(db.transactionCount, 0)
  }
})
test('strict entry states: no null-ready, fake zero-error, uncoded raw errors or invalid timestamp', async () => {
  const patches = [
    { payload: null }, { state: 'missing' }, { calculatedAt: '2026-02-30T08:00:00.000Z' },
    { calculatedAt: '2026-12-28T08:00:00Z' }, { errorCode: 'M2_SOURCE_ERROR' },
    { state: 'error', payload: 'technical-not-null', errorCode: 'M2_SOURCE_ERROR' },
    { state: 'error', payload: null, errorCode: null },
    { state: 'error', payload: null, errorCode: 'technical raw error with private data' },
    { state: 'error', payload: null, errorCode: 'M2_ARBITRARY_PRIVATE_TOKEN' },
  ]
  for (const patch of patches) {
    const db = new FakeDb()
    await assert.rejects(publishM2DashboardSummary(db, [entry('finance', patch as Partial<Entry>)], ZERO), errorCode('M2_INVALID_ENTRY'))
    assert.equal(db.transactionCount, 0)
  }
})
test('strict JSON: reject loss/coercion, undefined, functions, bigint, cycles and getters', async () => {
  const cyclic: { marker: unknown } = { marker: null }; cyclic.marker = cyclic
  const getter = Object.defineProperty({}, 'marker', { enumerable: true, get() { throw new Error('TECHNICAL_GETTER') } })
  const sparse = new Array(1)
  const payloads = [undefined, () => 'technical', BigInt(0), Number.NaN, Number.POSITIVE_INFINITY,
    { marker: undefined }, [undefined], new Date(AT), cyclic, getter, sparse, { marker: Symbol('technical') }]
  for (const payload of payloads) {
    const db = new FakeDb()
    await assert.rejects(publishM2DashboardSummary(db, [entry('finance', { payload })], ZERO), errorCode('M2_PAYLOAD_INVALID'))
    assert.equal(db.transactionCount, 0)
  }
})
test('strict generation: bigint only, nonnegative and bounded; no lossy coercion', async () => {
  for (const value of [0, '0', BigInt(-1), BigInt('9223372036854775808')]) {
    const db = new FakeDb()
    await assert.rejects(publishM2DashboardSummary(db, bundle(), value as bigint), errorCode('M2_INVALID_GENERATION'))
    assert.equal(db.calls.length, 0)
  }
  const db = new FakeDb(); db.state.control = BigInt('9007199254740993')
  assert.equal(await getM2DashboardGeneration(db), BigInt('9007199254740993'))
  assert.equal(await invalidateM2DashboardSummary(db), BigInt('9007199254740994'))
})
test('strict package: empty, duplicate and invalid later entry reject before any write', async () => {
  for (const entries of [[], [entry('finance'), entry('finance')]]) {
    const db = new FakeDb()
    await assert.rejects(publishM2DashboardSummary(db, entries, ZERO), errorCode('M2_INVALID_PACKAGE'))
    assert.equal(db.transactionCount, 0)
  }
  const db = new FakeDb()
  await assert.rejects(publishM2DashboardSummary(db, [entry('finance'), entry('clients', { payload: undefined })], ZERO), errorCode('M2_PAYLOAD_INVALID'))
  assert.equal(db.calls.length, 0)
})
test('Madrid calendar: winter/summer midnight, DST transitions and leap days', () => {
  for (const [instant, expected] of [
    ['2026-12-27T23:30:00.000Z', '2026-12-28'], ['2026-06-27T22:30:00.000Z', '2026-06-28'],
    ['2026-03-29T00:30:00.000Z', '2026-03-29'], ['2026-03-29T01:30:00.000Z', '2026-03-29'],
    ['2026-10-25T00:30:00.000Z', '2026-10-25'], ['2026-10-25T01:30:00.000Z', '2026-10-25'],
    ['2024-02-28T23:30:00.000Z', '2024-02-29'],
  ]) assert.deepEqual(m2DashboardMadridCalendar(new Date(instant)), { period: expected.slice(0, 7), businessDay: expected })
  assert.throws(() => m2DashboardMadridCalendar(new Date('invalid')), errorCode('M2_INVALID_KEY'))
})
test('migration: one additive public table, one technical INSERT and no existing-table/ACL changes', () => {
  const sql = readFileSync(resolve(__dirname, '../prisma/migrations/20261228_142500_area4_m2_dashboard_resumen/migration.sql'), 'utf8')
  const executable = sql.replace(/--[^\n]*/g, '')
  assert.equal((executable.match(/\bCREATE TABLE\b/gi) || []).length, 1)
  assert.match(executable, /CREATE TABLE public\.m2_dashboard_resumen/)
  assert.equal((executable.match(/\bINSERT INTO\b/gi) || []).length, 1)
  assert.match(executable, /'control', 'control', 'control', DATE '1970-01-01', 'ready', '\{\}'::jsonb, CURRENT_TIMESTAMP, 0, NULL/)
  assert.match(executable, /PRIMARY KEY \(source, scope_key, period, business_day\)/)
  assert.match(executable, /CREATE INDEX m2_dashboard_resumen_read_idx/)
  assert.doesNotMatch(executable, /\b(?:ALTER|DROP|TRUNCATE|DELETE|UPDATE|GRANT|REVOKE|REFERENCES|CREATE ROLE|CREATE USER)\b/i)
  assert.match(executable, /generation BIGINT NOT NULL/)
  assert.match(executable, /payload JSONB/)
  assert.match(executable, /calculated_at TIMESTAMPTZ NOT NULL/)
})

function advisoryDouble(initiallyBusy = false, response?: unknown) {
  let held = initiallyBusy
  const calls: string[] = []
  const transactionOptions: unknown[] = []
  let releases = 0
  const db: M2DashboardSummaryPublisher = {
    async $queryRaw<T>(): Promise<T> { throw new Error('TECHNICAL_ROOT_QUERY_FORBIDDEN') },
    async $transaction<T>(fn: (tx: M2DashboardSummaryDatabase) => Promise<T>, options?: unknown): Promise<T> {
      transactionOptions.push(options)
      let owns = false
      const tx: M2DashboardSummaryDatabase = {
        async $queryRaw<R>(query: Prisma.Sql): Promise<R> {
          const sql = query.text.replace(/\s+/g, ' ').trim()
          calls.push(sql)
          assert.equal(sql, "SELECT pg_try_advisory_xact_lock(hashtextextended('m2:dashboard-summary:refresh:v1', 0)) AS acquired LIMIT 1")
          assert.deepEqual(query.values, [])
          assert.doesNotMatch(sql, /FROM|FOR UPDATE|m2_dashboard_resumen/)
          const acquired = !held
          if (acquired) { held = true; owns = true }
          return (response === undefined ? [{ acquired }] : response) as R
        },
      }
      try { return await fn(tx) } finally { if (owns) { held = false; releases++ } }
    },
  }
  return { db, calls, transactionOptions, released: () => releases }
}
test('advisory: occupied returns busy without invoking producer or retrying', async () => {
  const fake = advisoryDouble(true)
  let invoked = false
  const result = await withM2SummaryLock(fake.db, async () => { invoked = true; return 'technical' })
  assert.deepEqual(result, { status: 'busy' })
  assert.equal(invoked, false)
  assert.equal(fake.calls.length, 1)
  assert.deepEqual(fake.transactionOptions, [{ maxWait: 10_000, timeout: 300_000 }])
})
test('advisory: coordinator only locks, producer uses external Prisma and independent publication', async () => {
  const fake = advisoryDouble(), external = new FakeDb()
  const result = await withM2SummaryLock(fake.db, async (...args: unknown[]) => {
    assert.deepEqual(args, [], 'no coordinator transaction handed to producer')
    const expected = await getM2DashboardGeneration(external)
    await publishM2DashboardSummary(external, [entry('finance')], expected)
    return 'technical-complete'
  })
  assert.deepEqual(result, { status: 'completed', result: 'technical-complete' })
  assert.equal(fake.calls.length, 1)
  assert.equal(fake.released(), 1)
  assert.equal(external.commits, 1)
  assert.deepEqual(fake.transactionOptions, [{ maxWait: 10_000, timeout: 300_000 }])
})
test('advisory: concurrent second producer is busy, later producer can acquire', async () => {
  const fake = advisoryDouble()
  let entered!: () => void, unlock!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const release = new Promise<void>(resolve => { unlock = resolve })
  const first = withM2SummaryLock(fake.db, async () => { entered(); await release; return 'technical-first' })
  await started
  assert.deepEqual(await withM2SummaryLock(fake.db, async () => 'technical-second'), { status: 'busy' })
  unlock()
  assert.deepEqual(await first, { status: 'completed', result: 'technical-first' })
  assert.deepEqual(await withM2SummaryLock(fake.db, async () => 'technical-later'), { status: 'completed', result: 'technical-later' })
  assert.equal(fake.calls.length, 3)
})
test('advisory: failure releases lock; malformed lock metadata fails closed', async () => {
  const fake = advisoryDouble()
  await assert.rejects(withM2SummaryLock(fake.db, async () => { throw new Error('TECHNICAL_RUN_FAILURE') }), /TECHNICAL_RUN_FAILURE/)
  assert.equal(fake.released(), 1)
  assert.deepEqual(await withM2SummaryLock(fake.db, async () => 'technical-later'), { status: 'completed', result: 'technical-later' })
  for (const response of [[], [{ acquired: 'true' }], [{ acquired: true }, { acquired: true }]]) {
    const malformed = advisoryDouble(false, response)
    let invoked = false
    await assert.rejects(withM2SummaryLock(malformed.db, async () => { invoked = true }), errorCode('M2_INVALID_METADATA'))
    assert.equal(invoked, false)
  }
})
