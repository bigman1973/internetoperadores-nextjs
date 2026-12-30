import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { createRequire } from 'node:module'
import { buildBusinessBlocks, BUSINESS_BLOCKS_ENGINE } from '../lib/rentabilidad/bloques'
import { assertBusinessBlocksSelect, businessBlocksStageConfigured } from '../lib/rentabilidad/bloques-reader'
import * as Fast from '../lib/rentabilidad/fast-summary'
import * as Detail from '../lib/rentabilidad/detail-cache'
import * as Types from '../lib/rentabilidad/types'
import { GET_DEPENDENCIES } from '../lib/rentabilidad/detail-cache-stage'
import { configuredArea4OwnerId } from '../lib/area4/policy'

/** Synthetic only: source-transpiled ORIGINAL projector and native durable reader.
 * Database/reader IO is doubled inside closed VMs. No network, real SQL, sessions,
 * financial writes, other test execution, deployment or real-freshness accreditation. */
const root = path.resolve(__dirname, '..')
const source = (file: string) => fs.readFileSync(path.resolve(root, file), 'utf8')
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const periods = Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, '0')}`)

function evaluate(code: string, file: string, imports: Record<string, unknown> = {}, globals: Record<string, unknown> = {}) {
  const module = { exports: {} as any }, loaded: string[] = []
  const js = ts.transpileModule(code, { fileName: file, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  vm.runInNewContext(js, {
    module, exports: module.exports, Date, Intl, Number, Object, JSON, Set, Map, Buffer, URL,
    process: { env: {} }, fetch: () => assert.fail('NETWORK_FORBIDDEN'),
    require: (name: string) => {
      loaded.push(name)
      if (!Object.hasOwn(imports, name)) throw new Error(`UNEXPECTED_SYNTHETIC_IMPORT:${name}`)
      return imports[name]
    }, ...globals,
  }, { filename: file })
  return { value: module.exports, loaded }
}

const original = evaluate(source('lib/area4/dashboard-readers.ts'), 'original-dashboard-readers', {
  './dashboard-model': { dashboardMarginOwnerAllowed: () => assert.fail('NO_SYNTHETIC_AUTHORITY') },
  './policy': { isArea4Owner: () => assert.fail('NO_SYNTHETIC_AUTHORITY') },
}).value
const fixtureCode = source('scripts/test-area4-dashboard-margin.ts')
const fixture = evaluate(
  fixtureCode.slice(fixtureCode.indexOf("const month ="), fixtureCode.indexOf('function project('))
    + '\nmodule.exports = { fixture };', 'original-margin-fixture',
).value.fixture

function presentations() {
  const publicationStatus = { servedRevision: '7', currentRevision: '7', sourceHash: 'a'.repeat(64), pending: false }
  return periods.map((period, index) => {
    const presentation = fixture()
    presentation.publicationStatus = publicationStatus
    Object.assign(presentation.payload, {
      period, schema: Fast.FAST_SUMMARY_SCHEMA, scope: Fast.FAST_SCOPE, graph: Fast.GET_GRAPH, engine: BUSINESS_BLOCKS_ENGINE,
    })
    presentation.payload.selected.month = period
    presentation.payload.selected.total.marginPct = index + 0.123456
    presentation.payload.ytd.total.marginPct = -(index + 0.654321)
    return presentation
  })
}

function adapter(options: { environment?: unknown; result?: any; failure?: Error; nativeReader?: any } = {}) {
  const calls: string[] = []
  const result = options.result === undefined ? (() => {
    const summaries = presentations()
    return { summaries, publicationStatus: summaries[0].publicationStatus }
  })() : options.result
  const loaded = evaluate(source('lib/m2/dashboard-summary-margin.ts'), 'candidate-m2-margin-series', {
    '../area4/dashboard-readers': {
      projectDashboardDurableMargin: (presentation: any, period: string) => {
        calls.push(`project:${period}`)
        return original.projectDashboardDurableMargin(presentation, period)
      },
    },
    '../rentabilidad/detail-cache-store': { detailCacheEnvironment: () => {
      calls.push('initial-environment')
      return options.environment === undefined ? 'STAGING' : options.environment
    } },
    '../rentabilidad/durable-runtime-read': { readDurableRuntimeSummaries: async (year: string) => {
      calls.push(`summaries:${year}`)
      if (options.failure) throw options.failure
      return options.nativeReader ? options.nativeReader.readDurableRuntimeSummaries(year) : result
    } },
  })
  return { ...loaded.value, calls, imports: loaded.loaded }
}

function expected(presented: any[] | null, period: string) {
  return periods.filter(month => month <= period).map((month, index) =>
    original.projectDashboardDurableMargin(presented === null ? null : presented[index], month))
}

function failClosed(change: (presented: any[]) => void) {
  const presented = presentations()
  change(presented)
  assert.throws(() => adapter().projectM2DashboardMarginSeries(presented, '2026-12'), /M2_SOURCE_ERROR/)
}

test('current open/null month with eleven closed ready months keeps all points and the last ready total/ytd', () => {
  const presented = presentations()
  presented[11].payload.selected.periodState = { state: 'ABIERTO' }
  presented[11].payload.selected.total.marginPct = null
  const before = copy(presented), h = adapter(), result = h.projectM2DashboardMarginSeries(presented, '2026-12')
  const monthly = expected(presented, '2026-12')
  assert.equal(result.state, 'ready')
  assert.deepEqual(copy(result.points), copy(monthly.flatMap(item => item.points)))
  assert.equal(result.points.length, 12)
  assert.equal(result.points[11].value, null)
  assert.deepEqual(copy(result.total), copy(monthly[10].total))
  assert.deepEqual(copy(result.ytd), copy(monthly[10].ytd))
  assert.deepEqual(copy(presented), before)
  assert.deepEqual(h.calls, periods.map(period => `project:${period}`))
})

test('last valid closed point wins, not the last month or the latest YTD percentage', () => {
  const presented = presentations()
  presented[9].payload.selected.total.status = 'PENDIENTE'
  presented[10].payload.selected.total.marginPct = null
  presented[11].payload.selected.periodState = { state: 'ABIERTO' }
  const result = adapter().projectM2DashboardMarginSeries(presented, '2026-12')
  const last = original.projectDashboardDurableMargin(presented[8], '2026-09')
  assert.equal(result.state, 'ready')
  assert.deepEqual(copy(result.points.slice(9)), periods.slice(9).map(month => ({ month, value: null })))
  assert.deepEqual(copy(result.total), copy(last.total))
  assert.deepEqual(copy(result.ytd), copy(last.ytd))
})

test('ready zeros and negatives stay exact, including a zero last-ready point', () => {
  const presented = presentations()
  presented[0].payload.selected.total.marginPct = -12.3456789
  presented[1].payload.selected.total.marginPct = 0
  const result = adapter().projectM2DashboardMarginSeries(presented, '2026-02')
  assert.equal(result.state, 'ready')
  assert.deepEqual(copy(result.points), [
    { month: '2026-01', value: -12.3456789, provisional: true },
    { month: '2026-02', value: 0, provisional: true },
  ])
  assert.equal(result.total.marginPct, 0)
  assert.equal(result.ytd.marginPct, presented[1].payload.ytd.total.marginPct)
})

for (const state of ['ABIERTO', 'PENDIENTE', 'OBSERVADO_NO_CONSOLIDABLE', 'NULL']) {
  test(`no valid ready point stays unavailable with every null: ${state}`, () => {
    const presented = presentations()
    for (const presentation of presented) {
      if (state === 'ABIERTO') presentation.payload.selected.periodState = { state }
      else if (state === 'NULL') presentation.payload.selected.total.marginPct = null
      else presentation.payload.selected.total.status = state
    }
    const result = adapter().projectM2DashboardMarginSeries(presented, '2026-12')
    assert.equal(result.state, 'unavailable')
    assert.deepEqual(copy(result.points), periods.map(month => ({ month, value: null })))
    assert.equal(result.total, null); assert.equal(result.ytd, null)
  })
}

test('absent package is a complete null series without fake zero', () => {
  const result = adapter().projectM2DashboardMarginSeries(null, '2026-03')
  assert.equal(result.state, 'unavailable')
  assert.deepEqual(copy(result.points), periods.slice(0, 3).map(month => ({ month, value: null })))
  assert.equal(result.total, null); assert.equal(result.ytd, null)
})

for (const publication of [
  { pending: true, phase: 'CURRENT_NATIVE_BASE_PENDING' },
  { pending: true, currentRevision: '9', phase: 'DERIVED_PUBLICATION_PENDING' },
  { pending: false, currentRevision: '9' },
]) test(`native pending/revision mismatch never becomes green: ${JSON.stringify(publication)}`, () => {
  const presented = presentations()
  Object.assign(presented[0].publicationStatus, publication)
  const result = adapter().projectM2DashboardMarginSeries(presented, '2026-12')
  assert.equal(result.state, 'unavailable')
  assert(result.points.every((point: any) => point.value === null))
  assert.equal(result.total, null); assert.equal(result.ytd, null)
  assert.match(result.message, /Pendiente de actualizar/)
})

for (const field of ['income', 'cost', 'margin', 'marginPct']) {
  test(`no ready future point can mask a missing current ${field}`, () => {
    const presented = presentations()
    presented[0].payload.selected.total[field] = null
    const h = adapter(), result = h.projectM2DashboardMarginSeries(presented, '2026-01')
    assert.equal(result.state, 'unavailable')
    assert.deepEqual(copy(result.points), [{ month: '2026-01', value: null }])
    assert.deepEqual(h.calls, ['project:2026-01'])
  })
}

for (const [label, change] of [
  ['wrong selected period', (p: any[]) => { p[3].payload.selected.month = '2026-05' }],
  ['wrong payload revision', (p: any[]) => { p[3].payload.revision = '6' }],
  ['duplicate month', (p: any[]) => { p[3] = p[2] }],
  ['out-of-year month', (p: any[]) => { p[11].payload.period = '2027-12' }],
  ['unordered months', (p: any[]) => { [p[2], p[3]] = [p[3], p[2]] }],
  ['missing twelfth', (p: any[]) => { p.pop() }],
  ['extra thirteenth', (p: any[]) => { p.push(p[11]) }],
  ['null entry', (p: any[]) => { p[5] = null }],
  ['schema mismatch', (p: any[]) => { p[8].payload.schema = Fast.FAST_PRODUCTION_SCHEMA }],
  ['scope mismatch', (p: any[]) => { p[8].payload.scope = 'b'.repeat(64) }],
  ['graph mismatch', (p: any[]) => { p[8].payload.graph = Fast.PRODUCTION_GET_GRAPH }],
  ['engine mismatch', (p: any[]) => { p[8].payload.engine = 'OTHER' }],
  ['mixed package pin', (p: any[]) => { p[8].publicationStatus = { ...p[8].publicationStatus, sourceHash: 'b'.repeat(64) } }],
  ['mixed publication revision', (p: any[]) => { p[8].publicationStatus = { ...p[8].publicationStatus, currentRevision: '8' } }],
] as Array<[string, (presented: any[]) => void]>) test(`malformed package fails closed: ${label}`, () => failClosed(change))

test('malformed coverage outside requested cutoff still fails closed; no sorting or partial salvage', () => {
  const presented = presentations()
  presented[11].payload.period = '2025-12'
  assert.throws(() => adapter().projectM2DashboardMarginSeries(presented, '2026-01'), /M2_SOURCE_ERROR/)
  assert.throws(() => adapter().projectM2DashboardMarginSeries({ length: 12 } as any, '2026-12'), /M2_SOURCE_ERROR/)
})

test('products/consolidated are never read and YTD is never relabeled as a monthly value', () => {
  const presented = presentations()
  for (const presentation of presented) {
    Object.defineProperty(presentation.payload, 'products', { get: () => assert.fail('PRODUCTS_FORBIDDEN') })
    Object.defineProperty(presentation.payload.selected, 'blocks', { get: () => assert.fail('BLOCKS_FORBIDDEN') })
    Object.defineProperty(presentation.payload.selected, 'consolidated', { get: () => assert.fail('FAKE_CONSOLIDATED_FORBIDDEN') })
  }
  const result = adapter().projectM2DashboardMarginSeries(presented, '2026-11')
  assert.equal(result.points.length, 11)
  for (let index = 0; index < 11; index++) {
    assert.equal(result.points[index].month, periods[index])
    assert.equal(result.points[index].value, presented[index].payload.selected.total.marginPct)
    assert.notEqual(result.points[index].value, presented[index].payload.ytd.total.marginPct)
  }
  assert.deepEqual(Object.keys(result).sort(), ['message', 'points', 'state', 'total', 'ytd'])
  assert(!JSON.stringify(result).includes('SYNTHETIC_PRODUCT'))
})

test('missing/invalid YTD remains null while the original monthly point stays ready', () => {
  const presented = presentations()
  delete presented[1].payload.ytd
  const result = adapter().projectM2DashboardMarginSeries(presented, '2026-02')
  assert.equal(result.state, 'ready'); assert.equal(result.ytd, null)
  assert.equal(result.total.marginPct, presented[1].payload.selected.total.marginPct)
})

for (const environment of ['PRODUCTION', null, 'staging', 'STAGING ', '']) {
  test(`initial environment must be exact STAGING before importing the durable reader: ${String(environment)}`, async () => {
    const h = adapter({ environment }), result = await h.readM2DashboardMarginSeries('2026-12')
    assert.equal(result.state, 'unavailable')
    assert.equal(result.points.length, 12)
    assert(!h.imports.includes('../rentabilidad/durable-runtime-read'))
    assert(!h.calls.some(call => call.startsWith('summaries:')))
    assert.equal(h.calls[0], 'initial-environment')
  })
}

for (const period of ['2025-12', '2027-01', '2026-00', '2026-13', '2026-1', '2026-12 ']) {
  test(`wrong requested period never reaches another source: ${period}`, async () => {
    const h = adapter(), result = await h.readM2DashboardMarginSeries(period)
    assert.equal(result.state, 'unavailable')
    assert.deepEqual(copy(result.points), [{ month: period, value: null }])
    assert(!h.imports.includes('../rentabilidad/durable-runtime-read'))
  })
}

test('reader dynamically requests one summary package and projects exactly through the supplied current period', async () => {
  const h = adapter(), result = await h.readM2DashboardMarginSeries('2026-11')
  assert.equal(result.state, 'ready'); assert.equal(result.points.length, 11)
  assert.equal(result.points[10].month, '2026-11')
  assert.deepEqual(h.calls, ['initial-environment', 'summaries:2026', ...periods.slice(0, 11).map(period => `project:${period}`)])
  assert.deepEqual(h.imports, ['../area4/dashboard-readers', '../rentabilidad/detail-cache-store', '../rentabilidad/durable-runtime-read'])
})

test('reader null package remains unavailable and a durable error propagates with no fallback', async () => {
  const absent = adapter({ result: null })
  const result = await absent.readM2DashboardMarginSeries('2026-12')
  assert.equal(result.state, 'unavailable'); assert(result.points.every((point: any) => point.value === null))
  assert.equal(absent.calls.filter(call => call === 'summaries:2026').length, 1)
  const failure = new Error('NATIVE_DURABLE_FAILURE'), failed = adapter({ failure })
  await assert.rejects(() => failed.readM2DashboardMarginSeries('2026-12'), error => error === failure)
  assert.deepEqual(failed.calls, ['initial-environment', 'summaries:2026'])
})

test('reader cannot mix the package-level publication status with different per-month statuses', async () => {
  const summaries = presentations(), result = { summaries, publicationStatus: summaries[0].publicationStatus }
  summaries[8].publicationStatus = { ...summaries[8].publicationStatus, pending: true }
  const h = adapter({ result })
  await assert.rejects(() => h.readM2DashboardMarginSeries('2026-12'), /M2_SOURCE_ERROR/)
  assert.deepEqual(h.calls, ['initial-environment', 'summaries:2026'])
})

// Reuse ONLY the existing native synthetic harness declarations, not its tests.
// Its database is a closed in-memory q double; real hash/schema/source/installation
// modules and the CURRENT source reader execute without any external SQL connection.
const nativeHarnessSource = source('scripts/test-rentabilidad-durable-runtime-read.ts')
const nativeFixtures = evaluate(
  nativeHarnessSource.slice(nativeHarnessSource.indexOf('type Row ='), nativeHarnessSource.indexOf('\ntest('))
    + '\nmodule.exports = { harness, readOnly };', 'existing-native-durable-harness', {}, {
    __dirname: path.resolve(root, 'tests'), assert, fs, path, vm, ts, createRequire, Array,
    buildBusinessBlocks, BUSINESS_BLOCKS_ENGINE, assertBusinessBlocksSelect, businessBlocksStageConfigured,
    // A VM object has a different Object.prototype. Normalize only at native
    // function boundaries, exactly like the existing harness's hash/validator bridge.
    Fast: { ...Fast, prepareFastSummary: (blocks: any, snapshot: any, revision: string, at: string) =>
      Fast.prepareFastSummary(copy(blocks), copy(snapshot), revision, at) },
    Detail, Types: { ...Types, sourceHash: (value: unknown) => Types.sourceHash(copy(value)) },
    GET_DEPENDENCIES, configuredArea4OwnerId,
  },
).value

test('native readDurableRuntimeSummaries: one package, one RR/RO, twelve exact summary DTOs and the same status object', async () => {
  const h = nativeFixtures.harness(), p = await h.seed()
  const result = await h.reader.readDurableRuntimeSummaries('2026')
  assert.equal(result.summaries.length, 12)
  assert.deepEqual(copy(result.summaries.map((item: any) => item.payload.period)), periods)
  for (let index = 0; index < 12; index++) {
    assert.deepEqual(copy(result.summaries[index].payload), p.payloads.get(periods[index]).summary)
    assert.equal(result.summaries[index].publicationStatus, result.publicationStatus)
  }
  assert.equal(result.publicationStatus.pending, false)
  assert.equal(h.calls.filter((call: string) => call === 'transaction').length, 1)
  assert.equal(h.calls.filter((call: string) => call === 'ro').length, 1)
  assert.equal(h.calls.filter((call: string) => call === 'packages').length, 1)
  assert.equal(h.calls.filter((call: string) => call === 'metadata').length, 1)
  const dto = h.statements.filter(({ sql }: any) => sql.startsWith('SELECT summary::text'))
  assert.equal(dto.length, 12)
  assert.deepEqual(copy(dto.map(({ args }: any) => args[2])), periods)
  assert(dto.every(({ args }: any) => args[3] === p.revision && args[4] === p.sourceHash))
  assert(!h.statements.some(({ sql }: any) => sql.startsWith('SELECT report::text')))
  nativeFixtures.readOnly(h)
})

test('native reader cannot assemble a mixed twelve-month pack from an incomplete newer candidate', async () => {
  const h = nativeFixtures.harness(), full = await h.seed('37')
  await h.seed('37', 'b'.repeat(64), 11, '2026-12-15T09:00:00.000Z')
  const result = await h.reader.readDurableRuntimeSummaries('2026')
  assert.equal(result.publicationStatus.sourceHash, full.sourceHash)
  for (const item of result.summaries) {
    assert.equal(item.publicationStatus, result.publicationStatus)
    assert.deepEqual(copy(item.payload), full.payloads.get(item.payload.period).summary)
  }
  nativeFixtures.readOnly(h)
})

test('native GET revision 9 versus package revision 49 does not fabricate a current green package', async () => {
  const h = nativeFixtures.harness()
  h.state.revision = '49'
  await h.seed('49')
  h.state.revision = '9'; h.clear()
  await assert.rejects(() => h.reader.readDurableRuntimeSummaries('2026'), (error: any) => error.code === 'RUNTIME_PRESENTATION_MISSING')
  assert.equal(h.calls.filter((call: string) => call === 'dto').length, 0)
  nativeFixtures.readOnly(h)
})

test('native base gap keeps CURRENT_NATIVE_BASE_PENDING on all months and the series unavailable', async () => {
  const native = nativeFixtures.harness()
  await native.seed()
  native.state.heads = native.state.heads.slice(0, 11)
  native.clear()
  const result = await native.reader.readDurableRuntimeSummaries('2026')
  assert.equal(result.publicationStatus.pending, true)
  assert.equal(result.publicationStatus.phase, 'CURRENT_NATIVE_BASE_PENDING')
  assert(result.summaries.every((item: any) => item.publicationStatus === result.publicationStatus))
  const projected = await adapter({ result }).readM2DashboardMarginSeries('2026-12')
  assert.equal(projected.state, 'unavailable')
  assert(projected.points.every((point: any) => point.value === null))
  nativeFixtures.readOnly(native)
})

test('native adapter projects exact current-period summaries without report/product source reads', async () => {
  const native = nativeFixtures.harness(), p = await native.seed(), h = adapter({ nativeReader: native.reader })
  const result = await h.readM2DashboardMarginSeries('2026-11')
  const presented = periods.map(period => ({ payload: p.payloads.get(period).summary,
    publicationStatus: { servedRevision: '37', currentRevision: '37', sourceHash: p.sourceHash, pending: false } }))
  assert.deepEqual(copy(result.points), copy(expected(presented, '2026-11').flatMap(item => item.points)))
  assert.equal(result.points.length, 11)
  assert.equal(native.calls.filter((call: string) => call === 'transaction').length, 1)
  assert.equal(native.statements.filter(({ sql }: any) => sql.startsWith('SELECT summary::text')).length, 12)
  assert(!native.statements.some(({ sql }: any) => sql.startsWith('SELECT report::text')))
  nativeFixtures.readOnly(native)
})

test('native invalid year is rejected before transaction; missing environment returns null', async () => {
  const h = nativeFixtures.harness()
  await assert.rejects(() => h.reader.readDurableRuntimeSummaries('2027'), (error: any) => error.code === 'INVALID_MODE' && error.status === 400)
  assert(!h.calls.includes('transaction'))
  h.env.RENTABILIDAD_ENABLED = '0'; h.clear()
  assert.equal(await h.reader.readDurableRuntimeSummaries('2026'), null)
  assert(!h.calls.includes('transaction'))
})

test('native summary hash failure remains an error instead of returning eleven months or trying reports', async () => {
  const h = nativeFixtures.harness()
  await h.seed(); h.state.corruptPayload = true
  await assert.rejects(() => h.reader.readDurableRuntimeSummaries('2026'), (error: any) => error.code === 'RUNTIME_PRESENTATION_HASH_MISMATCH')
  assert.equal(h.calls.filter((call: string) => call === 'dto').length, 1)
  assert(!h.statements.some(({ sql }: any) => sql.startsWith('SELECT report::text')))
  nativeFixtures.readOnly(h)
})
