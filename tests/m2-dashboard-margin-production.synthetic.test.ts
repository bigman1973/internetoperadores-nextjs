import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import ts from 'typescript'
import { Prisma } from '@prisma/client'
import * as policy from '../lib/area4/policy'
import * as registry from '../lib/area4/section-registry'
import * as projection from '../lib/area4/dashboard-native-projection'
import * as io from '../app/admin/rentabilidad/io-model'
import { loadDashboardModel, type DashboardReaders } from '../lib/area4/dashboard-model'
import * as types from '../lib/m2/dashboard-summary-types'
import { m2DashboardSummaryEnvironment } from '../lib/m2/dashboard-summary-access'
import * as detail from '../lib/rentabilidad/detail-cache'
import * as rentTypes from '../lib/rentabilidad/types'
import { BUSINESS_BLOCKS_ENGINE } from '../lib/rentabilidad/bloques'
import * as fast from '../lib/rentabilidad/fast-summary'
import * as stage from '../lib/rentabilidad/detail-cache-stage'

/** Synthetic functional/wiring evidence only: no session is fabricated, no Prisma singleton,
 * network, SQL connection, source writer, baseline mutation or real financial data is used.
 * REAL: helper + producer authorization, native read identity, SSR auth/report, cache reader,
 * sealed cache validation, native UI projectors/core and execution receipts. Doubled: IO,
 * lock/CAS persistence boundary, installation/head adapter and Red-componentes IO boundary.
 * This does not certify PostgreSQL isolation, source-projector parity or deployed data.
 * Publication has its OWN transaction: later readback/audit failures are NOT rollbacks,
 * and an uncertain audit failure is not evidence that a manual rerun would be idempotent.
 */
const root = resolve(__dirname, '..'), native = createRequire(resolve(root, 'package.json'))
const source = (file: string) => readFileSync(resolve(root, file), 'utf8')
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const now = new Date('2026-11-25T11:00:00.000Z')
const environment: Record<string, string | undefined> = {
  VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', AREA4_OWNER_USER_ID: '3',
  RENTABILIDAD_ENABLED: '1', RENTABILIDAD_PRODUCTION_READ_ONLY: '1',
  DATABASE_URL: 'postgresql://postgres@yamanote.proxy.rlwy.net:34880/railway',
}
const head = { revision: '12', id: '00000000-0000-4000-8000-000000000001', version: 2, hash: 'a'.repeat(64) }
const privateFailure = 'SYNTHETIC_PRIVATE_DETAIL_FAILURE_DO_NOT_EXPOSE'
function evaluate(code: string, file: string, imports: Record<string, any>, env = environment, logs: string[] = []) {
  const module = { exports: {} as any }, unexpected: string[] = []
  const js = ts.transpileModule(code, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  vm.runInNewContext(js, {
    module, exports: module.exports, Date, Intl, performance, Buffer, URL, structuredClone,
    process: { env }, console: { info: (...args: unknown[]) => logs.push(args.map(String).join(' ')) },
    require: (name: string) => {
      if (Object.hasOwn(imports, name)) return imports[name]
      unexpected.push(name); throw Error(`UNEXPECTED_SYNTHETIC_IMPORT:${file}:${name}`)
    },
  }, { filename: file })
  return { module: module.exports, unexpected }
}

// Capture ONLY the existing closed native-margin cases by running their original assertions.
// No amounts, financial formulas or quality percentages are introduced by this test file.
const captured: Array<{ title: string; rows: any[]; month: string; period: string }> = []
let fixtureTitle = ''
const fixtures = evaluate(source('scripts/test-area4-dashboard-margin.ts'), 'original-margin-fixtures', {
  'node:test': (_title: string, run: () => void) => { fixtureTitle = _title; run() },
  'node:assert/strict': { ...assert, deepEqual: (actual: unknown, expected: unknown) =>
    assert.deepEqual(structuredClone(actual), structuredClone(expected)) },
  '../app/admin/rentabilidad/io-model': io,
  '../lib/area4/dashboard-native-projection': { ...projection,
    projectDashboardMargin: (rows: any[], month: string, period: string) => {
      captured.push({ title: fixtureTitle, rows: structuredClone(rows), month, period })
      return projection.projectDashboardMargin(rows, month, period)
    },
  },
}, {})
assert.deepEqual(fixtures.unexpected, [])
// Detail transport accepts finite JSON; deliberately invalid baseline scalar cases stay in
// their original tests, while every finite JSON closed case is reused without alteration.
function finiteJson(value: any): boolean {
  if (typeof value === 'number') return Number.isFinite(value)
  if (value === undefined) return false
  if (Array.isArray(value)) return value.every(finiteJson)
  return value === null || typeof value !== 'object' || Object.values(value).every(finiteJson)
}
const cases = captured.filter(f => f.month === f.period && finiteJson(f.rows))
assert(cases.length >= 20)
const documented = cases[0].rows.slice(0, 1)
function reportFor(rows: any[] = documented) {
  return { period: '2026-10', mode: 'real', monthly: Array.from({ length: 10 }, (_, i) => ({
    month: `2026-${String(i + 1).padStart(2, '0')}`, products: structuredClone(rows),
  })) }
}
function expected(report: any) {
  return Array.from({ length: Number(report.period.slice(5)) }, (_, i) => {
    const month = `${report.period.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`
    return projection.projectDashboardMargin(io.monthProducts(report, month), month, report.period)
  })
}
interface Options {
  env?: Record<string, string | undefined>; report?: any; actor?: Partial<{ id: number; activo: boolean; rol: string }>
  identity?: { db: string; usr: string }; nativeIdentity?: { db: string; usuario: string }
  capabilityDenied?: boolean; registryDenied?: 'missing' | 'key' | 'action'; noSnapshot?: boolean
  cache?: 'miss' | 'hash' | 'seal' | 'revision' | 'head-missing' | 'installation' | 'identity' | 'error' | 'red-error'
  busy?: boolean; changedAtCheck?: number; mutateOnRead?: boolean; publishChanged?: boolean
  publishedCount?: number; publishedGeneration?: bigint; corruptField?: string; reverseKeys?: boolean
  revokeAtActorCheck?: number; auditFailure?: boolean
}
function harness(options: Options = {}) {
  const env = { ...environment, ...options.env }, logs: string[] = [], calls: string[] = [], sql: string[] = []
  const evaluated: Array<ReturnType<typeof evaluate>> = []
  const load = (file: string, imports: Record<string, any>) => {
    const result = evaluate(source(file), file, imports, env, logs); evaluated.push(result); return result.module
  }
  const report = options.report ?? reportFor()
  const sealed = detail.sealDetailReport(report, { environment: 'PRODUCTION', period: report.period,
    mode: 'real', head, sourcePin: 'b'.repeat(64), preparedAt: now.toISOString() })
  let locked = false, generation = BigInt(7), checks = 0, actorChecks = 0, publications = 0
  const retained = types.M2_DASHBOARD_SOURCES.filter(s => s !== 'rentabilidad').map(source => ({
    source, scopeKey: source === 'crm' ? 'person:904' : 'global', period: '2026-11', businessDay: '2026-11-25',
    calculatedAt: now.toISOString(), state: 'error', payload: null, errorCode: 'M2_SOURCE_ERROR', generation,
  }))
  const oldMargin = { ...retained[0], source: 'rentabilidad', state: 'error', payload: null }
  let stored: any[] = [...copy(retained.map(({ generation: _g, ...r }) => r)), { ...oldMargin }]
  stored = stored.map(row => ({ ...row, generation }))
  const initial = structuredClone(stored), auditRows = new Map<string, any>(), publicationsData: any[] = []
  const fixedPolicy = { ...policy,
    isArea4Owner: (principal: policy.Area4Principal) => policy.isArea4Owner(principal, env),
    evaluateArea4Capability: (input: Parameters<typeof policy.evaluateArea4Capability>[0]) => {
      calls.push('capability')
      return !options.capabilityDenied && policy.evaluateArea4Capability({ ...input, ownerId: policy.configuredArea4OwnerId(env) })
    },
  }
  const fixedRegistry = { ...registry, area4RegisteredSurface: (path: string, kind: any) => {
    calls.push('registry'); const actual = registry.area4RegisteredSurface(path, kind)
    if (!actual || !options.registryDenied) return actual
    if (options.registryDenied === 'missing') return undefined
    if (options.registryDenied === 'key') return { ...actual, section: { ...actual.section, key: 'not-rentabilidad' } }
    return { ...actual, surface: { ...actual.surface, actions: [] } }
  } }
  const db: any = {
    $queryRaw: async (query: Prisma.Sql) => {
      const text = query.text.replace(/\s+/g, ' ').trim(); sql.push(text)
      assert.match(text, /LIMIT 1$/)
      if (text.includes('current_user AS usuario')) {
        calls.push('native-identity'); return [options.nativeIdentity ?? { db: 'railway', usuario: 'postgres' }]
      }
      if (text.includes('current_database()')) { calls.push('identity'); return [options.identity ?? { db: 'railway', usr: 'postgres' }] }
      if (text.includes('FROM usuarios_admin')) {
        calls.push('actor'); actorChecks++
        return [{ id: 3, activo: options.revokeAtActorCheck === actorChecks ? false : true, rol: 'SUPER_ADMIN', ...options.actor }]
      }
      throw Error('UNEXPECTED_SYNTHETIC_SQL')
    },
    $transaction: async (run: (tx: any) => Promise<any>, config: unknown) => {
      calls.push('detail-cache'); assert.deepEqual(copy(config), { isolationLevel: 'RepeatableRead', timeout: 15000, maxWait: 10000 })
      return run(tx)
    },
    usuarioAdmin: new Proxy({}, { get: () => { calls.push('FORBIDDEN_USERS'); throw Error('NO_USER_ENUMERATION') } }),
    syncLog: {
      findUnique: async (input: any) => { assert(locked); calls.push('audit-read'); return auditRows.get(input.where.id) ?? null },
      create: async (input: any) => {
        calls.push('audit'); assert(!JSON.stringify(input).includes(privateFailure))
        if (options.auditFailure) throw Error(privateFailure)
        assert.equal(input.data.fuente, 'm2-dashboard-resumen')
        if (auditRows.has(input.data.id)) throw Error('SYNTHETIC_DUPLICATE_RECEIPT')
        auditRows.set(input.data.id, copy(input.data)); return { id: input.data.id }
      },
    },
  }
  const tx = {
    $executeRawUnsafe: async (text: string) => { calls.push('read-only'); sql.push(text); assert.equal(text, 'SET TRANSACTION READ ONLY'); return 0 },
    $queryRawUnsafe: async (text: string, ...args: any[]) => {
      sql.push(text)
      if (text.includes('current_database()')) {
        calls.push('cache-identity')
        return [{ db: 'railway', usr: 'postgres', ro: 'on', isolation: options.cache === 'identity' ? 'read committed' : 'repeatable read', replication: 'origin' }]
      }
      if (text.includes('count(t.oid)')) return [{ count: 1 }]
      if (text.includes('to_regclass')) return [{ installed: options.cache !== 'installation' }]
      if (text.includes('SYNTHETIC_NATIVE_PRODUCTION_HEAD')) {
        calls.push('cache-head')
        if (options.cache === 'error') throw Error(privateFailure)
        return options.cache === 'head-missing' ? [] : [{ ...head, revision: options.cache === 'revision' ? '13' : head.revision }]
      }
      if (text.includes('SELECT payload,report_hash')) {
        calls.push('cache-json'); assert.equal(args[0], 'PRODUCTION'); assert.equal(args[3], report.period); assert.equal(args[4], 'real')
        if (options.cache === 'miss') return []
        const payload = copy(sealed)
        if (options.cache === 'seal') payload.report.monthly = []
        return [{ payload, hash: options.cache === 'hash' ? 'c'.repeat(64) : payload.reportHash, pin: payload.sourcePin }]
      }
      throw Error('UNEXPECTED_SYNTHETIC_DETAIL_SQL')
    },
  }
  const nativeStore = load('lib/rentabilidad/store.ts', {
    '@prisma/client': { Prisma }, 'node:crypto': native('node:crypto'), zod: native('zod'), './types': rentTypes,
  })
  const storeIO = { ...nativeStore, listSnapshots: async () => {
    calls.push('snapshots'); return options.noSnapshot ? [] : [{ month: report.period, kind: 'PROYECCION', version: 1 }]
  } }
  const cache = load('lib/rentabilidad/detail-cache-store.ts', {
    './bloques': { BUSINESS_BLOCKS_ENGINE }, './bloques-reader': { businessBlocksStageConfigured: () => false },
    './detail-cache-stage': stage, './fast-summary': fast, './types': rentTypes, './detail-cache': detail, '../prisma': { prisma: db },
    './detail-cache-production': {
      FAST_PRODUCTION_HEAD_SQL: 'SELECT SYNTHETIC_NATIVE_PRODUCTION_HEAD LIMIT 1',
      productionFastSummaryInstalled: async () => { calls.push('cache-installation'); return true },
    },
    './red-componentes-production-projection': { projectProductionRedComponentesFromTransaction: async (_tx: any, value: any, context: any) => {
      assert.equal(_tx, tx); assert.equal(context.head.revision, head.revision); calls.push('native-red-io')
      if (options.cache === 'red-error') throw Error('RED_COMPONENTES_PRODUCTION_PENDING')
      return { report: value, reportHash: sealed.reportHash, parityHash: sealed.parityHash }
    } },
  })
  const summaryStore = {
    withM2SummaryLock: async (_db: any, run: () => Promise<any>) => {
      assert.equal(_db, db); calls.push('lock')
      if (options.busy || locked) return { status: 'busy' }
      locked = true
      try { return { status: 'completed', result: await run() } } finally { locked = false; calls.push('unlock') }
    },
    getM2DashboardGeneration: async () => {
      assert(locked); calls.push('generation'); checks++
      if (options.changedAtCheck === checks) generation++
      return generation
    },
    publishM2DashboardSummary: async (_db: any, entries: any[], expectedGeneration: bigint) => {
      assert(locked); assert.equal(_db, db); calls.push('publish'); assert.equal(expectedGeneration, generation)
      if (options.publishChanged) throw Object.assign(Error(privateFailure), { code: 'M2_SOURCE_CHANGED' })
      assert.equal(entries.length, 1); assert.equal(entries[0].source, 'rentabilidad'); assert.equal(entries[0].scopeKey, 'global')
      publications++; publicationsData.push(copy(entries))
      stored = [...stored.filter(row => row.source !== 'rentabilidad'), ...copy(entries).map((row: any) => ({ ...row, generation }))]
      return { generation: options.publishedGeneration ?? generation, publishedCount: options.publishedCount ?? entries.length }
    },
    readM2DashboardSummary: async (_db: any, key: any) => {
      assert(locked); calls.push('readback')
      assert.deepEqual(copy(key), { period: '2026-11', businessDay: '2026-11-25', userId: 3, sources: ['rentabilidad'] })
      if (options.mutateOnRead) generation++
      let row = structuredClone(stored.find(row => row.source === 'rentabilidad'))
      if (options.reverseKeys) row.payload = row.payload.map((p: any) => Object.fromEntries(Object.entries(p).reverse()))
      if (options.corruptField) {
        const values: Record<string, any> = { state: 'error', scopeKey: 'person:3', period: '2026-10', businessDay: '2026-11-24',
          calculatedAt: '2026-11-24T11:00:00.000Z', generation: generation + BigInt(1), errorCode: 'M2_SOURCE_ERROR',
          payload: null, source: 'finance', arrayOrder: row.payload.slice().reverse() }
        row = { ...row, [options.corruptField === 'arrayOrder' ? 'payload' : options.corruptField]: values[options.corruptField] }
      }
      return { generation, entries: [row] }
    },
    invalidateM2DashboardSummary: () => { calls.push('FORBIDDEN_INVALIDATE'); throw Error('NO_INVALIDATION') },
  }
  const audit = load('lib/m2/dashboard-summary-audit.ts', {
    'node:crypto': native('node:crypto'), zod: native('zod'), './dashboard-summary-types': types,
  })
  const imports: Record<string, any> = {
    '@prisma/client': { Prisma }, '../area4/policy': fixedPolicy, '../area4/section-registry': fixedRegistry,
    './dashboard-summary-access': { m2DashboardSummaryEnvironment: () => m2DashboardSummaryEnvironment(env) },
    './dashboard-summary-store': summaryStore, './dashboard-summary-types': types, './dashboard-summary-audit': audit,
    '../prisma': { prisma: db }, '../rentabilidad/store': storeIO, '../rentabilidad/detail-cache-store': cache,
    '../area4/dashboard-native-projection': projection, '../../app/admin/rentabilidad/io-model': io,
    '../rentabilidad/report': { getRentabilidadReport: () => { calls.push('FORBIDDEN_REPORT_FALLBACK'); throw Error('NO_LEGACY_FALLBACK') } },
  }
  const producer = load('lib/m2/dashboard-summary-producer.ts', imports)
  const margin = load('lib/m2/dashboard-summary-margin.ts', { ...imports, './dashboard-summary-producer': producer })
  const auth = load('lib/rentabilidad/auth.ts', {
    'next-auth': { getServerSession: async () => { calls.push('ssr-session'); return null } },
    'next/server': { NextResponse: { json: (body: unknown, config: any) => ({ body, ...config }) } },
    'next/navigation': { redirect: () => { throw Error('UNEXPECTED_REDIRECT') } },
    '@/lib/auth': { authOptions: {} }, '@/lib/prisma': { prisma: db }, './store': storeIO,
  })
  const reportImports: Record<string, any> = {
    '@prisma/client': { Prisma }, '@/lib/prisma': { prisma: db }, './store': storeIO,
    './detail-cache-store': cache, './auth': auth,
    './detail-cache-live': { readDetailLivePresentation: () => { calls.push('FORBIDDEN_LIVE'); throw Error('NO_LIVE_PRESENTATION_WITHOUT_SESSION') } },
  }
  // These report imports are existing pure arithmetic/schema modules, not readers or writers.
  for (const name of [
    '@/lib/finanzas/invoice-economic-filter', './engine', './defaults', './presentation', './status', './imputaciones',
    './types', './consolidado-personal', './draxton-facturacion-suplemento', './line-income-read',
  ]) reportImports[name] = native(resolve(root, name.startsWith('@/') ? name.slice(2) : `lib/rentabilidad/${name.slice(2)}`) + '.ts')
  const nativeReport = load('lib/rentabilidad/report.ts', reportImports)
  return {
    read: (actorId = 3) => margin.readM2DashboardMargin(actorId, now),
    run: (...args: [] | [actorId: number, runId?: any]) => margin.recalculateM2DashboardMarginSummary(
      args[0] ?? 3, now, args.length ? args[1] : 'synthetic_closed_margin'),
    nativeReport: () => nativeReport.getRentabilidadReport(report.period, 'real'), cache, audit, db,
    calls, logs, sql, auditRows, report, initial, publicationsData,
    get stored() { return stored }, get publications() { return publications }, get generation() { return generation },
    assertImports: () => assert.deepEqual(evaluated.flatMap(item => item.unexpected), []),
  }
}
function technicalOnly(h: ReturnType<typeof harness>, result: any) {
  assert.deepEqual(Object.keys(result).sort(), ['counts', 'elapsedMs', 'equivalence', 'state', 'updatedAt'])
  assert.equal(result.counts.rentabilidad.ready + result.counts.rentabilidad.error <= 1, true)
  for (const name of types.M2_DASHBOARD_SOURCES.filter(s => s !== 'rentabilidad')) assert.deepEqual(copy(result.counts[name]), { ready: 0, error: 0 })
  const text = JSON.stringify(result) + h.logs.join('\n')
  for (const value of [privateFailure, 'Producto ficticio', 'DATABASE_URL', 'sourcePin', 'reportHash', 'payload', 'postgresql://']) assert(!text.includes(value))
  assert(!h.calls.some(call => call.startsWith('FORBIDDEN_')))
  assert(!h.sql.some(sql => /\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/i.test(sql)))
  assert.deepEqual(h.stored.filter(row => row.source !== 'rentabilidad'), h.initial.filter(row => row.source !== 'rentabilidad'))
  h.assertImports()
}

test('causal reproduction: REAL Production report + REAL SSR auth deny absent session BEFORE prepared cache; service helper does not invent one', async () => {
  const h = harness()
  await assert.rejects(() => h.nativeReport(), (error: any) => error.code === 'RENTABILIDAD_ACCESS_REQUIRED' && error.status === 401)
  assert.deepEqual(h.calls, ['ssr-session'])
  assert.equal(h.sql.length, 0)
  assert.deepEqual(copy(await h.read()), expected(h.report))
  assert.equal(h.calls.filter(call => call === 'ssr-session').length, 1)
  assert(h.calls.indexOf('native-identity') < h.calls.indexOf('detail-cache'))
  assert(h.calls.includes('read-only') && h.calls.includes('cache-identity') && h.calls.includes('native-red-io'))
  h.assertImports()
})

for (const [index, fixture] of cases.entries()) test(`same native cached-report projection ${index + 1}: ${fixture.title}`, async () => {
  const h = harness({ report: reportFor(fixture.rows) }), before = copy(h.report)
  const actual = copy(await h.read())
  assert.deepEqual(actual, expected(h.report))
  assert.deepEqual(h.report, before)
  for (const point of actual) {
    const nativePoint = projection.projectDashboardMargin(fixture.rows, point.month, h.report.period)
    assert.equal(point.value, nativePoint.value); assert.equal(point.reliability, nativePoint.reliability)
    assert.equal(point.provisional, nativePoint.provisional)
  }
  assert.equal(h.calls.filter(call => call === 'cache-json').length, 1)
  assert(!h.calls.includes('ssr-session')); h.assertImports()
})

for (const [label, options, actorId] of [
  ['preview environment', { env: { VERCEL_ENV: 'preview' } }],
  ['development', { env: { VERCEL_ENV: 'development' } }],
  ['wrong branch', { env: { VERCEL_GIT_COMMIT_REF: 'staging' } }],
  ['wrong target', { env: { VERCEL_TARGET_ENV: 'preview' } }],
  ['sandbox', { env: { FINANCE_STAGING_SANDBOX: '1' } }],
  ['noncanonical actor', {}, 904],
  ['disabled', { env: { RENTABILIDAD_ENABLED: '0' } }],
  ['absent enable', { env: { RENTABILIDAD_ENABLED: undefined } }],
  ['owner mismatch', { env: { AREA4_OWNER_USER_ID: '904' } }],
  ['inactive actor', { actor: { activo: false } }],
  ['wrong actor id from IO', { actor: { id: 904 } }],
  ['wrong role', { actor: { rol: 'GERENTE' } }],
  ['service database', { identity: { db: 'io_staging_finanzas', usr: 'postgres' } }],
  ['service database user', { identity: { db: 'railway', usr: 'io_staging_finanzas' } }],
  ['capability denied', { capabilityDenied: true }],
  ['registry missing', { registryDenied: 'missing' }],
  ['registry wrong key', { registryDenied: 'key' }],
  ['registry missing V', { registryDenied: 'action' }],
  ['native read database', { nativeIdentity: { db: 'io_staging_finanzas', usuario: 'postgres' } }],
  ['native read user', { nativeIdentity: { db: 'railway', usuario: 'io_staging_finanzas' } }],
  ['native readonly disabled', { env: { RENTABILIDAD_PRODUCTION_READ_ONLY: '0' } }],
  ['native URL identity', { env: { DATABASE_URL: 'postgresql://postgres@yamanote.proxy.rlwy.net:34880/other' } }],
  ['cache host identity', { env: { DATABASE_URL: 'postgresql://postgres@localhost:34880/railway' } }],
] as Array<[string, Options, number?]>) test(`live authorization before detail-cache IO: ${label}`, async () => {
  const h = harness(options)
  await assert.rejects(() => h.read(actorId ?? 3))
  assert(!h.calls.includes('detail-cache')); assert(!h.calls.includes('cache-json'))
  assert.equal(h.publications, 0); assert(!h.calls.includes('ssr-session')); h.assertImports()
})

for (const cache of ['miss', 'hash', 'seal', 'revision', 'head-missing', 'installation', 'identity', 'error', 'red-error'] as const) {
  test(`REAL cache ${cache} propagates closed: no legacy fallback, zero substitution or publication`, async () => {
    const h = harness({ cache })
    await assert.rejects(() => h.read())
    assert(!h.calls.some(call => call.startsWith('FORBIDDEN_')))
    const result = await h.run()
    assert.equal(result.state, 'error'); assert.equal(result.updatedAt, null); assert.equal(h.publications, 0)
    assert.equal(result.equivalence.matched, 0); assert.deepEqual(copy(result.equivalence.differences), ['rentabilidad'])
    assert.deepEqual(h.stored, h.initial)
    const before = h.calls.filter(call => call === 'detail-cache').length
    const receipt = JSON.parse([...h.auditRows.values()][0].mensaje).result
    const repeated = await h.run()
    assert.deepEqual(copy(repeated), receipt)
    const { elapsedMs: _firstElapsed, ...firstTechnical } = copy(result)
    const { elapsedMs: _receiptElapsed, ...receiptTechnical } = receipt
    assert.deepEqual(receiptTechnical, firstTechnical)
    assert.deepEqual(copy(await h.run()), receipt)
    assert.equal(h.calls.filter(call => call === 'detail-cache').length, before)
    technicalOnly(h, result)
  })
}

test('no prepared snapshot is not a cache MISS or a zero margin; original error retained', async () => {
  const h = harness({ noSnapshot: true })
  await assert.rejects(() => h.read(), /DASHBOARD_NO_PREPARED_REPORT/)
  const result = await h.run()
  assert.equal(result.state, 'error'); assert.equal(h.publications, 0); assert(!h.calls.includes('detail-cache'))
  assert.deepEqual(h.stored, h.initial); technicalOnly(h, result)
})

async function marginCore(read: () => Promise<any>) {
  const denied = async () => { throw Error('UNEXPECTED_OTHER_SOURCE') }
  const model = await loadDashboardModel({ principal: { id: 3, rol: 'SUPER_ADMIN', activo: true, roles: [] },
    name: 'Owner sintético', owner: true, acting: false, now,
    canRead: (key, path) => key === 'rentabilidad' && path === '/admin/rentabilidad',
  }, { finance: denied, clients: denied, contracts: denied, crm: denied, rentabilidad: read } as DashboardReaders)
  return { block: model.columns.flat().find(block => block.id === 'margen')!, kpi: model.kpis.find(kpi => kpi.id === 'margen-ultimo')! }
}

test('core reads the SAME native cache: ready/null/reliability/provisional equal native projection without synthetic sessions', async () => {
  const low = cases.find(f => f.rows.some(row => row.cost === 30 && row.estimatedCost === 30))!
  const empty = cases.find(f => f.rows.length === 0)!
  assert(low && empty)
  for (const fixture of [cases[0], low, empty]) {
    const h = harness({ report: reportFor(fixture.rows) })
    const nativeModel = await marginCore(async () => expected(h.report))
    const fixedModel = await marginCore(() => h.read())
    assert.deepEqual(copy(fixedModel), copy(nativeModel))
    assert.equal(fixedModel.block.state, fixture === empty ? 'unavailable' : 'ready')
    if (fixture === low) { assert.match(fixedModel.kpi.sub, /provisional/); assert.match(fixedModel.kpi.sub, /fiabilidad/) }
    if (fixture === empty) assert.equal(fixedModel.kpi.value, 'sin dato')
    assert.equal(h.calls.filter(call => call === 'detail-cache').length, 1); h.assertImports()
  }
  const failed = harness({ cache: 'miss' }), missing = await marginCore(() => failed.read())
  assert.equal(missing.block.state, 'unavailable'); assert.equal(missing.kpi.value, 'sin dato'); failed.assertImports()
})

test('mixed closed native months keep null as null, high reliability normal and low reliability provisional in the SAME cache/core', async () => {
  const high = cases.find(f => f.rows.length === 1 && f.rows[0].cost === 80 && f.rows[0].estimatedCost === 20)!
  const low = cases.find(f => f.rows.length === 1 && f.rows[0].cost === 30 && f.rows[0].estimatedCost === 30)!
  assert(high && low)
  const report = reportFor(high.rows)
  report.monthly[0].products = []
  report.monthly[9].products = structuredClone(low.rows)
  const h = harness({ report }), points = copy(await h.read())
  assert.deepEqual(points, expected(report)); assert.equal(points[0].value, null)
  assert.equal(points[0].reliability, null); assert.equal(points[0].provisional, false)
  assert.deepEqual(points.filter((p: any) => p.provisional).map((p: any) => p.month), ['2026-10'])
  assert.deepEqual(copy(await marginCore(() => h.read())), copy(await marginCore(async () => expected(report))))
  const result = await h.run(); assert.equal(result.state, 'ready')
  assert.deepEqual(h.publicationsData[0][0].payload, points); technicalOnly(h, result)
})

test('margin correction publishes ONE rentabilidad global entry at SAME generation under lock, exact readback + awaited audit; other 5 sources and users untouched', async () => {
  const h = harness({ reverseKeys: true }), result = await h.run()
  assert.equal(result.state, 'ready'); assert.equal(result.updatedAt, now.toISOString())
  assert.equal(h.publications, 1); assert.equal(h.generation, BigInt(7))
  assert.deepEqual(copy(result.equivalence), { checked: 1, matched: 1, differences: [] })
  assert.deepEqual(copy(result.counts.rentabilidad), { ready: 1, error: 0 })
  assert.deepEqual(h.publicationsData, [[{ source: 'rentabilidad', scopeKey: 'global', period: '2026-11', businessDay: '2026-11-25',
    calculatedAt: now.toISOString(), state: 'ready', payload: expected(h.report), errorCode: null }]])
  assert(h.calls.indexOf('lock') < h.calls.indexOf('audit-read'))
  assert(h.calls.indexOf('audit-read') < h.calls.indexOf('generation'))
  assert(h.calls.indexOf('generation') < h.calls.indexOf('detail-cache'))
  assert(h.calls.indexOf('publish') < h.calls.indexOf('readback'))
  assert(h.calls.indexOf('readback') < h.calls.indexOf('audit'))
  assert(h.calls.indexOf('audit') < h.calls.indexOf('unlock'))
  assert.equal(h.calls.filter(c => c === 'generation').length, 3)
  assert.equal(h.calls.filter(c => c === 'actor').length, 5)
  technicalOnly(h, result)
})

test('durable namespace margin_ isolates the full producer receipt; same runId is idempotent without another cache read/publication/audit', async () => {
  const h = harness()
  const fullResult = { state: 'error', counts: Object.fromEntries(types.M2_DASHBOARD_SOURCES.map(s => [s, { ready: 0, error: 0 }])),
    updatedAt: null, equivalence: { checked: 0, matched: 0, differences: [] }, elapsedMs: 0 }
  await h.audit.appendM2DashboardExecutionReceipt(h.db, 3, 'manual', fullResult, 'same_run')
  const first = await h.run(3, 'same_run'), before = h.calls.length
  assert.equal(first.state, 'ready'); assert.equal(h.auditRows.size, 2)
  const receipts = [...h.auditRows.values()].map(row => JSON.parse(row.mensaje))
  assert.deepEqual(receipts.map(row => row.runId).sort(), ['margin_same_run', 'same_run'])
  assert(receipts.every(row => row.actorId === 3 && row.reason === 'manual'))
  const second = await h.run(3, 'same_run')
  assert.deepEqual(copy(second), copy(first)); assert.equal(h.publications, 1)
  assert(!h.calls.slice(before).includes('detail-cache')); assert(!h.calls.slice(before).includes('publish')); assert(!h.calls.slice(before).includes('audit'))
  assert.equal((await h.run(3, 'another_run')).state, 'ready'); assert.equal(h.publications, 2)
  assert.equal(h.auditRows.size, 3); technicalOnly(h, first)
})

for (const corruptField of ['state', 'scopeKey', 'period', 'businessDay', 'calculatedAt', 'generation', 'errorCode', 'payload', 'source', 'arrayOrder']) {
  test(`exact readback rejects corruption of ${corruptField} without changing other sources`, async () => {
    const h = harness({ corruptField }), result = await h.run()
    assert.equal(result.state, 'error'); assert.equal(result.updatedAt, null); assert.equal(result.equivalence.matched, 0)
    assert.equal(h.publications, 1); assert.deepEqual(copy(result.equivalence.differences), ['rentabilidad'])
    assert.deepEqual(h.stored.find(row => row.source === 'rentabilidad').payload, expected(h.report), 'publication is not rolled back by readback failure')
    assert.equal(h.calls.filter(call => call === 'publish').length, 1, 'no automatic retry after uncertain publication')
    assert.equal(h.auditRows.size, 1); technicalOnly(h, result)
  })
}
for (const options of [{ changedAtCheck: 2 }, { changedAtCheck: 3 }, { mutateOnRead: true }, { publishChanged: true }]) {
  test(`generation CAS/stale never passes: ${JSON.stringify(options)}`, async () => {
    const h = harness(options), result = await h.run()
    assert.notEqual(result.state, 'ready'); assert.equal(result.updatedAt, null); assert.equal(result.equivalence.matched, 0)
    assert.equal(result.state, options.mutateOnRead ? 'error' : 'pending')
    assert.equal(h.publications, options.changedAtCheck === 2 || options.publishChanged ? 0 : 1)
    if (h.publications) assert.deepEqual(h.stored.find(row => row.source === 'rentabilidad').payload, expected(h.report), 'post-publication generation failure does not imply rollback')
    assert.equal(h.auditRows.size, 1); technicalOnly(h, result)
  })
}
for (const options of [{ publishedCount: 0 }, { publishedCount: 2 }, { publishedGeneration: BigInt(8) }]) {
  test(`publication receipt mismatch never ready: count=${options.publishedCount ?? 1}; generation=${options.publishedGeneration ?? BigInt(7)}`, async () => {
    const h = harness(options), result = await h.run()
    assert.equal(result.state, 'error'); assert.equal(result.updatedAt, null); assert.equal(result.equivalence.checked, 0)
    assert(!h.calls.includes('readback')); technicalOnly(h, result)
  })
}

test('all-null native evidence preserves pre-existing error without publishing or claiming equivalence', async () => {
  const empty = cases.find(f => f.rows.length === 0)!, h = harness({ report: reportFor(empty.rows) })
  assert((await h.read()).every((point: any) => point.value === null))
  const result = await h.run()
  assert.equal(result.state, 'error'); assert.equal(h.publications, 0); assert.deepEqual(h.stored, h.initial)
  assert.deepEqual(copy(result.counts.rentabilidad), { ready: 0, error: 1 }); technicalOnly(h, result)
})

test('busy does not compute, publish, audit or queue/retry; every prior entry survives', async () => {
  const h = harness({ busy: true }), result = await h.run()
  assert.equal(result.state, 'busy'); assert.deepEqual(h.calls, ['identity', 'actor', 'lock'])
  assert.equal(h.publications, 0); assert.equal(h.auditRows.size, 0); assert.deepEqual(h.stored, h.initial); technicalOnly(h, result)
})

test('invalid actor/runId/environment deny before runtime IO and preserve prior entries', async () => {
  for (const [actor, runId] of [[904, 'valid'], [3, undefined], [3, ''], [3, 'private whitespace'], [3, 'x'.repeat(122)], [3, '../private']]) {
    const h = harness()
    const result = await h.run(actor as number, runId)
    assert.equal(result.state, 'forbidden'); assert.deepEqual(h.calls, []); assert.deepEqual(h.stored, h.initial); technicalOnly(h, result)
  }
  const wrong = harness({ env: { VERCEL_ENV: 'development' } }), result = await wrong.run()
  assert.notEqual(result.state, 'ready'); assert.deepEqual(wrong.calls, []); technicalOnly(wrong, result)
})

test('denied/revoked live actor preserves old error and never publishes; no success receipt', async () => {
  for (const options of [{ actor: { activo: false } }, { env: { AREA4_OWNER_USER_ID: '904' } },
    { capabilityDenied: true }, { revokeAtActorCheck: 4 }, { revokeAtActorCheck: 2 }]) {
    const h = harness(options), result = await h.run()
    assert.notEqual(result.state, 'ready'); assert.equal(result.updatedAt, null); assert.equal(h.publications, 0)
    assert.deepEqual(h.stored, h.initial)
    assert([...h.auditRows.values()].every(row => JSON.parse(row.mensaje).result.state !== 'ready'))
    technicalOnly(h, result)
  }
})

test('corrupt durable receipt blocks recalculation; audit failure is technical error, never PASS or private leakage', async () => {
  const h = harness(); assert.equal((await h.run()).state, 'ready')
  const receipt = [...h.auditRows.values()][0]; receipt.mensaje = '{invalid private receipt'
  const before = h.calls.filter(c => c === 'detail-cache').length
  const result = await h.run()
  assert.equal(result.state, 'error'); assert.equal(h.publications, 1)
  assert.equal(h.calls.filter(c => c === 'detail-cache').length, before); technicalOnly(h, result)
  const failed = harness({ auditFailure: true }), error = await failed.run()
  assert.equal(error.state, 'error'); assert.equal(error.updatedAt, null); assert.equal(failed.publications, 1)
  assert.deepEqual(failed.stored.find(row => row.source === 'rentabilidad').payload, expected(failed.report), 'audit failure leaves the independently committed publication')
  assert.equal(failed.auditRows.size, 0, 'uncertain audit has no durable receipt; do not infer safe retry')
  assert.equal(failed.calls.filter(c => c === 'publish').length, 1, 'no automatic publication retry')
  assert.equal(failed.calls.filter(c => c === 'audit').length, 1); technicalOnly(failed, error)
})
