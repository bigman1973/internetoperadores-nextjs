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
import * as crmView from '../lib/area1-crm-resumen-vista'
import { calculateBankInvoicing } from '../lib/finanzas/bank-invoicing-core'
import * as types from '../lib/m2/dashboard-summary-types'
import { m2DashboardSummaryEnvironment } from '../lib/m2/dashboard-summary-access'
import { withPanelStatusSummary, withPanelStatusUnavailable } from '../lib/estado-panel/dashboard'
import { m2DashboardNightPartialSources, m2DashboardNightTechnicalResult } from '../lib/m2/dashboard-summary-night-http'

/** No network, real SQL, auth sessions, baseline or new financial fixtures. Native policy,
 * registry, calendar, finance/Native Main margin projectors and decisions code are current real modules.
 * Only database/reader IO, the store boundary and Next after are doubled. Tests prove wiring
 * and technical equivalence, NOT PostgreSQL isolation, real-data equivalence or deployment.
 */
const root = resolve(__dirname, '..')
const projectRequire = createRequire(resolve(root, 'package.json'))
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const source = (path: string) => readFileSync(resolve(root, path), 'utf8')
const now = new Date('2026-11-25T11:00:00.000Z') // Existing closed dashboard fixture clock.
const environment = {
  VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', AREA4_OWNER_USER_ID: '3',
  RENTABILIDAD_SYSTEM_ACTOR_ID: '3', RENTABILIDAD_ENABLED: '1',
}

function evaluate(code: string, file: string, imports: Record<string, unknown>, env: Record<string, string | undefined>, logs: string[] = []) {
  const module = { exports: {} as any }
  const unexpected: string[] = []
  const js = ts.transpileModule(code, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  vm.runInNewContext(js, {
    module, exports: module.exports, Date: class extends Date {
      constructor(value?: string | number | Date) { super(value === undefined ? now.getTime() : value instanceof Date ? value.getTime() : value) }
    }, Intl, performance, Number, Object, JSON, Set, Map,
    process: { env }, console: { info: (...args: unknown[]) => logs.push(args.map(String).join(' ')) },
    require: (name: string) => {
      if (Object.hasOwn(imports, name)) return imports[name]
      unexpected.push(name)
      throw new Error(`UNEXPECTED_SYNTHETIC_IMPORT:${name}`)
    },
  }, { filename: file })
  return { module: module.exports, unexpected }
}

// Extract ONLY existing closed fixture definitions, never run their tests or mutate files/env.
const dashboardFixtureSource = source('scripts/test-area4-dashboard.ts')
const dashboardFixtures = evaluate(
  dashboardFixtureSource.slice(dashboardFixtureSource.indexOf('const now ='), dashboardFixtureSource.indexOf('function context('))
    + '\nmodule.exports = { fixtureFinance, crm, readers };', 'original-dashboard-fixtures', {}, {},
).module
const originalReaders = dashboardFixtures.readers().value
const marginFixtureSource = source('scripts/test-area4-dashboard-margin.ts')
const nativeMarginRows = evaluate(
  marginFixtureSource.slice(marginFixtureSource.indexOf('const month ='), marginFixtureSource.indexOf('\ntest('))
    + '\nmodule.exports = { documented };', 'original-native-margin-fixture', {}, {},
).module
const marginFixture = () => [nativeMarginRows.documented]
const nativeMarginExpected = () => Array.from({ length: 10 }, (_, i) => {
  const month = `2026-${String(i + 1).padStart(2, '0')}`
  return projection.projectDashboardMargin(marginFixture(), month, '2026-10')
})
const bankFixtureSource = source('scripts/test-finance-b7-core.ts')
const bankFixture = evaluate(
  bankFixtureSource.slice(bankFixtureSource.indexOf('const invoice ='), bankFixtureSource.indexOf('\ntest('))
    + '\nmodule.exports = { invoice };', 'original-bank-fixture', {}, {},
).module
const population = calculateBankInvoicing({ invoices: [bankFixture.invoice('a')] })
const panelFixtureSource = source('tests/estado-panel-access-ui.test.tsx')
const panelFixtures = evaluate(
  panelFixtureSource.slice(panelFixtureSource.indexOf('const status:'), panelFixtureSource.indexOf('\ntest('))
    + '\nmodule.exports = { status, model };', 'original-panel-fixture', {}, {},
).module
const users = [
  { id: 3, nombre: 'Owner sintético', rol: 'SUPER_ADMIN', roles: [] as string[] },
  { id: 904, nombre: 'Persona ficticia', rol: 'VENTAS', roles: [] as string[] },
]
const failureMessage = 'SYNTHETIC_PRIVATE_READER_FAILURE_DO_NOT_EXPOSE'
interface Options {
  env?: Record<string, string | undefined>
  dbIdentity?: string; dbUser?: string; actorActive?: boolean; actorRole?: string; busy?: boolean
  financeFailure?: boolean; crmFailure?: boolean; unavailableMargin?: boolean; nonStageMargin?: boolean
  changedAtCheck?: number; mutateOnRead?: boolean; corruption?: types.Source; reverseObjectKeys?: boolean
  wrongCrmScope?: boolean; afterUnavailable?: boolean; publicationFailure?: boolean
  panelFailure?: boolean
}
function harness(options: Options = {}) {
  const env = { ...environment, ...options.env }
  const logs: string[] = [], calls: string[] = [], sql: string[] = [], financeTransactions: any[] = []
  const vistas: any[] = [], afterCallbacks: Array<() => Promise<void>> = []
  let generation = BigInt(0), checks = 0, locked = false, entries: types.Entry[] = [], publications = 0
  const fixedPolicy = {
    ...policy,
    // Real policy, with the harness environment instead of the test runner's process env.
    isArea4Owner: (actor: policy.Area4Principal) => policy.isArea4Owner(actor, env),
    evaluateArea4Capability: (input: Parameters<typeof policy.evaluateArea4Capability>[0]) =>
      policy.evaluateArea4Capability({ ...input, ownerId: policy.configuredArea4OwnerId(env) }),
  }
  const db: any = {
    $queryRaw: async (query: Prisma.Sql | TemplateStringsArray) => {
      const text = Array.isArray(query) ? query.join('?') : (query as Prisma.Sql).text
      sql.push(text.replace(/\s+/g, ' ').trim())
      if (text.includes('current_database()')) {
        calls.push('identity')
        const production = m2DashboardSummaryEnvironment(env) === 'PRODUCTION'
        return [{ db: options.dbIdentity ?? (production ? 'railway' : 'io_staging_finanzas'), usr: options.dbUser ?? (production ? 'postgres' : 'io_staging_finanzas') }]
      }
      if (text.includes('FROM usuarios_admin')) {
        calls.push('actor')
        return [{ id: 3, activo: options.actorActive ?? true, rol: options.actorRole ?? 'SUPER_ADMIN' }]
      }
      if (text.includes('COUNT(DISTINCT c.id)')) { calls.push('clients'); return [await originalReaders.clients()] }
      if (text.includes('FROM contratos_servicio')) { calls.push('contracts'); return [{ total: (await originalReaders.contracts()).total }] }
      if (text.includes('FROM area5_gastos')) { calls.push('pending-expenses'); return [{ total: 0 }] }
      throw new Error('UNEXPECTED_SYNTHETIC_SQL')
    },
    $transaction: async (fn: (tx: any) => Promise<any>, config: unknown) => {
      assert(locked, 'finance native tx runs while coordinator lock is held')
      financeTransactions.push(config)
      calls.push('finance-tx')
      return fn(db)
    },
    tarifa: { count: async (input: unknown) => {
      assert.deepEqual(copy(input), { where: { activa: true } }); calls.push('tarifas')
      return (await originalReaders.contracts()).tarifas
    } },
    usuarioAdmin: { findMany: async (input: any) => {
      calls.push('users')
      assert.deepEqual(copy(input.select), { id: true, nombre: true, rol: true, roles: true })
      assert.equal(input.where.activo, true); assert.equal(input.take, 100)
      assert.deepEqual(copy(input.orderBy), { id: 'asc' })
      return users.filter(user => user.id > (input.where.id?.gt ?? 0))
    } },
  }
  const store = {
    withM2SummaryLock: async (_db: unknown, run: () => Promise<any>) => {
      calls.push('lock')
      if (options.busy || locked) return { status: 'busy' }
      locked = true
      try { return { status: 'completed', result: await run() } } finally { locked = false; calls.push('unlock') }
    },
    getM2DashboardGeneration: async () => {
      calls.push('generation'); checks++
      if (options.changedAtCheck === checks) generation++
      return generation
    },
    publishM2DashboardSummary: async (_db: unknown, supplied: types.Entry[], expected: bigint) => {
      assert(locked); calls.push('publish')
      assert.equal(expected, generation)
      if (options.publicationFailure) throw { code: 'M2_SOURCE_CHANGED', message: failureMessage }
      entries = copy(supplied); publications++
      return { generation, publishedCount: entries.length }
    },
    readM2DashboardSummary: async (_db: unknown, key: any) => {
      assert(locked); calls.push(`read:${key.userId}`)
      assert.equal(key.period, '2026-11'); assert.equal(key.businessDay, '2026-11-25')
      if (options.mutateOnRead) generation++
      const selected = types.M2_DASHBOARD_SOURCES.map(source => {
        const expected = entries.find(entry => entry.source === source
          && entry.scopeKey === (source === 'crm' ? types.m2DashboardPersonScope(key.userId) : 'global'))!
        const row: any = { ...copy(expected), generation }
        if (options.reverseObjectKeys && row.payload && !Array.isArray(row.payload)) {
          row.payload = Object.fromEntries(Object.entries(row.payload).reverse())
        }
        if (source === options.corruption) row.payload = null
        if (source === 'crm' && options.wrongCrmScope) row.scopeKey = 'person:3'
        return row
      })
      return { generation, entries: selected }
    },
    invalidateM2DashboardSummary: async () => { calls.push('invalidate'); generation++; return generation },
  }
  const nativeDecisions = evaluate(source('lib/area4/dashboard-decisions.ts'), 'native-dashboard-decisions', {
    '@/lib/prisma': { __esModule: true, default: db },
    '@/lib/area5/server': { actorRevisor: async () => { calls.push('native-area5-auth'); throw new Error('NO_SYNTHETIC_SESSION') } },
  }, env, logs)
  const nativeAudit = evaluate(source('lib/m2/dashboard-summary-audit.ts'), 'native-m2-audit', {
    'node:crypto': projectRequire('node:crypto'), zod: projectRequire('zod'), './dashboard-summary-types': types,
  }, env, logs)
  const auditRows = new Map<string, any>()
  db.syncLog = {
    findUnique: async (input: any) => { calls.push('audit-read'); return auditRows.get(input.where.id) ?? null },
    create: async (input: any) => {
      calls.push('audit'); assert.equal(input.data.fuente, 'm2-dashboard-resumen')
      assert(!JSON.stringify(input.data).includes(failureMessage))
      const id = input.data.id ?? `synthetic-receipt-${auditRows.size}`
      if (auditRows.has(id)) throw new Error('SYNTHETIC_DUPLICATE_RECEIPT')
      auditRows.set(id, input.data)
      return { id }
    },
  }
  const imports = {
    '@prisma/client': projectRequire('@prisma/client'), '../area4/policy': fixedPolicy,
    '../area4/section-registry': registry, './dashboard-summary-store': store,
    './dashboard-summary-types': types, '../prisma': { prisma: db },
    './dashboard-summary-audit': nativeAudit.module,
    './dashboard-summary-access': { m2DashboardSummaryEnvironment: () => m2DashboardSummaryEnvironment(env) },
    '../finanzas/finance-runtime-safety': { assertFinanceRuntimeReady: async (tx: unknown) => {
      assert.equal(tx, db); calls.push('native-finance-guard')
    } },
    '../finanzas/bank-invoicing-db': { readBankInvoicingPopulation: async (tx: unknown, input: any) => {
      assert.equal(tx, db); assert.equal(input.enabled, true)
      await input.assertIsolatedStaging(); calls.push('population')
      if (options.financeFailure) throw Object.assign(new Error(failureMessage), { code: 'P2028' })
      return population
    } },
    '../area4/dashboard-native-projection': projection,
    '../area4/dashboard-decisions': nativeDecisions.module,
    '../rentabilidad/store': {
      assertRentabilidadReadIdentity: async (supplied: unknown) => {
        assert.equal(supplied, db); calls.push('native-margin-guard')
        if (options.nonStageMargin) throw Error(failureMessage)
      },
      listSnapshots: async () => { calls.push('native-snapshots'); return options.unavailableMargin ? [] : [{ month: '2026-10', kind: 'PROYECCION', version: 1 }] },
    },
    '../rentabilidad/report': { getRentabilidadReport: async (month: string, mode: string) => {
      assert.equal(month, '2026-10'); assert.equal(mode, 'real'); calls.push('native-report'); return { period: month }
    } },
    '../rentabilidad/detail-cache-store': {
      detailCacheEnvironment: () => m2DashboardSummaryEnvironment(env),
      readDetailCache: async (month: string, mode: string) => {
        assert.equal(month, '2026-10'); assert.equal(mode, 'real'); calls.push('native-detail-cache')
        return { report: { period: month } }
      },
    },
    '../../app/admin/rentabilidad/io-model': { monthProducts: (_report: unknown, month: string) => {
      calls.push(`native-products:${month}`); return marginFixture()
    } },
    '../area1-crm-resumen-vista': crmView,
    '../area1-crm-resumen': { cargarResumenCrm: async (vista: any, clock: Date) => {
      calls.push(`crm:${vista.usuarioId}`); vistas.push(copy(vista))
      assert.equal(clock.toISOString(), now.toISOString())
      if (options.crmFailure && vista.usuarioId === 904) throw new Error(failureMessage)
      return copy(dashboardFixtures.crm)
    } },
    '../estado-panel/server': { readPanelStatus: async (clock: Date) => {
      calls.push('panel-status'); assert.equal(clock.toISOString(), now.toISOString())
      if (options.panelFailure) throw new Error(failureMessage)
      return copy(panelFixtures.status)
    } },
  }
  const producer = evaluate(source('lib/m2/dashboard-summary-producer.ts'), 'candidate-producer', imports, env, logs)
  const margin = evaluate(source('lib/m2/dashboard-summary-margin.ts'), 'candidate-margin', {
    ...imports, './dashboard-summary-producer': producer.module,
  }, env, logs)
  Object.assign(imports, { './dashboard-summary-margin': margin.module })
  const notifier = evaluate(source('lib/m2/dashboard-summary-import.ts'), 'candidate-import', {
    './dashboard-summary-store': store, './dashboard-summary-producer': producer.module, '../prisma': { prisma: db },
    'next/server': { after: (callback: () => Promise<void>) => {
      calls.push('after')
      if (options.afterUnavailable) throw new Error('NO_SYNTHETIC_REQUEST_SCOPE')
      afterCallbacks.push(callback)
    } },
  }, env, logs)
  return {
    run: (actorId = 3, reason = 'manual', clock = now, runId?: string) => producer.module.recalculateM2DashboardSummary(actorId, reason, clock, runId),
    notify: (reason: string) => notifier.module.notifyM2DashboardImport(reason),
    logs, calls, sql, financeTransactions, vistas, afterCallbacks,
    get entries() { return entries }, get publications() { return publications },
    assertImports: () => assert.deepEqual([...producer.unexpected, ...margin.unexpected, ...notifier.unexpected, ...nativeDecisions.unexpected, ...nativeAudit.unexpected], []),
  }
}

function technicalOnly(result: any, logs: string[]) {
  assert.deepEqual(Object.keys(result).sort(), ['counts', 'elapsedMs', 'equivalence', 'state', 'updatedAt'])
  assert.deepEqual(Object.keys(result.equivalence).sort(), ['checked', 'differences', 'matched'])
  assert(result.equivalence.differences.every((source: unknown) => types.M2_DASHBOARD_SOURCES.includes(source as types.Source)))
  const publicText = JSON.stringify(result)
  for (const forbidden of [failureMessage, 'Owner sintético', 'Persona ficticia', 'Cliente ficticio', 'fake-contact', 'sourceHash', 'payload', 'person:']) {
    assert(!publicText.includes(forbidden), `public result leaks ${forbidden}`)
    assert(!logs.join('\n').includes(forbidden), `diagnostic leaks ${forbidden}`)
  }
}

test('full original source results publish once; per-user canonical JSON readback, no public payload', async () => {
  const h = harness({ reverseObjectKeys: true }), result = await h.run()
  h.assertImports(); technicalOnly(result, h.logs)
  assert.equal(result.state, 'ready'); assert.equal(h.publications, 1)
  assert.deepEqual(copy(result.equivalence), { checked: 12, matched: 12, differences: [] })
  assert.equal(result.updatedAt, now.toISOString())
  assert.deepEqual(h.entries.find(entry => entry.source === 'finance')!.payload,
    projection.projectDashboardFinance(population, 2026, 11, '2026-11-25', true))
  assert.deepEqual(h.entries.find(entry => entry.source === 'rentabilidad')!.payload,
    nativeMarginExpected())
  const decisions = h.entries.find(entry => entry.source === 'decisions')!.payload as any
  assert.equal(decisions.panelStatusUnavailable, false)
  assert.deepEqual(decisions.panelStatus, copy(panelFixtures.status))
  assert.deepEqual(withPanelStatusSummary(panelFixtures.model, decisions.panelStatus),
    withPanelStatusSummary(panelFixtures.model, panelFixtures.status))
  assert.deepEqual(copy(h.financeTransactions), [{ isolationLevel: 'RepeatableRead', timeout: 60000, maxWait: 10000 }])
  assert(h.calls.indexOf('native-finance-guard') < h.calls.indexOf('population'))
  assert(h.calls.indexOf('generation') < h.calls.indexOf('population'))
  assert(h.calls.includes('read:3') && h.calls.includes('read:904'))
  assert(!h.calls.includes('pending-expenses'), 'Main excludes the Stage-only Area 5 COUNT')
  assert(h.calls.indexOf('native-margin-guard') < h.calls.indexOf('native-snapshots'))
  assert.equal(h.calls.filter(call => call.startsWith('native-products:')).length, 10)
  assert(!h.calls.includes('native-area5-auth'), 'private job never fabricates an SSR reviewer session')
  assert(h.calls.indexOf('audit') > h.calls.indexOf('publish') && h.calls.indexOf('audit') < h.calls.indexOf('unlock'))
  assert(h.entries.filter(entry => entry.source !== 'crm').every(entry => entry.scopeKey === 'global'))
  assert.deepEqual(h.entries.filter(entry => entry.source === 'crm').map(entry => entry.scopeKey).sort(), ['person:3', 'person:904'])
  for (const vista of h.vistas) {
    assert.equal(vista.alcance, 'MIO'); assert.equal(vista.verComoActivo, false)
    for (const key of ['avisosMargen', 'importesMargen', 'consentimiento', 'limpieza', 'importarIsp', 'vinculosIsp', 'pipelinesPorComercial', 'verComo']) assert.equal(vista.puede[key], false)
  }
  for (const sql of h.sql) assert.match(sql, /LIMIT 1$/)
})

for (const options of [
  { env: { VERCEL_ENV: 'preview' } }, { env: { VERCEL_ENV: 'development' } },
  { env: { VERCEL_GIT_COMMIT_REF: 'staging' } }, { dbIdentity: 'io_staging_finanzas' },
  { dbUser: 'io_staging_finanzas' }, { env: { VERCEL_TARGET_ENV: 'preview' } }, { env: { FINANCE_STAGING_SANDBOX: '1' } },
  { actorActive: false }, { actorRole: 'GERENTE' }, { env: { AREA4_OWNER_USER_ID: '904' } },
]) test(`authorization fails closed: ${JSON.stringify(options)}`, async () => {
  const h = harness(options), result = await h.run()
  assert.equal(result.state, 'forbidden'); assert.equal(h.publications, 0)
  assert(!h.calls.includes('population') && !h.calls.includes('users'))
  h.assertImports(); technicalOnly(result, h.logs)
})

test('canonical actor, reason and correlation token rejected before runtime IO', async () => {
  // night is now the released operation; malformed/unknown reasons remain denied.
  for (const args of [[904, 'manual'], [3, 'invalid'], [3, 'night '], [3, 'Night'], [904, 'night'], [3, 'manual', now, 'contains private whitespace']] as any[]) {
    const h = harness(), result = await h.run(...args as [number, string, Date, string])
    assert.equal(result.state, 'forbidden'); assert.deepEqual(h.calls, []); h.assertImports()
  }
})

test('own preview branch is accepted without changing any native guard/environment', async () => {
  const h = harness({ env: { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/m2-dashboard-summary-staging-20261228' } })
  assert.equal((await h.run()).state, 'ready'); h.assertImports()
})

test('busy is coalesced: no source calculation, publication or retry', async () => {
  const h = harness({ busy: true }), result = await h.run()
  assert.equal(result.state, 'busy'); assert.equal(h.publications, 0)
  assert.deepEqual(h.calls, ['identity', 'actor', 'lock'])
  assert.equal(result.equivalence.checked, 0); h.assertImports(); technicalOnly(result, h.logs)
})

for (const options of [{ changedAtCheck: 2 }, { mutateOnRead: true }, { changedAtCheck: 3 }, { publicationFailure: true }]) {
  test(`concurrent source generation never returns PASS: ${JSON.stringify(options)}`, async () => {
    const h = harness(options), result = await h.run()
    assert.equal(result.state, 'pending'); assert.equal(result.updatedAt, null); assert.equal(result.equivalence.matched, 0)
    assert.deepEqual(copy(result.equivalence.differences), [...types.M2_DASHBOARD_SOURCES])
    assert.equal(h.publications, options.changedAtCheck === 2 || options.publicationFailure ? 0 : 1)
    h.assertImports(); technicalOnly(result, h.logs)
  })
}

test('finance timeout and individual CRM failure are fixed error entries, never zero or PII', async () => {
  const h = harness({ financeFailure: true, crmFailure: true }), result = await h.run()
  assert.equal(result.state, 'error'); assert.equal(h.publications, 1)
  const finance = h.entries.find(entry => entry.source === 'finance')!
  assert.equal(finance.state, 'error'); assert.equal(finance.payload, null); assert.equal(finance.errorCode, 'M2_SOURCE_TIMEOUT')
  const failedCrm = h.entries.find(entry => entry.scopeKey === 'person:904')!
  assert.equal(failedCrm.payload, null); assert.equal(failedCrm.errorCode, 'M2_SOURCE_ERROR')
  assert.deepEqual(copy(result.counts.finance), { ready: 0, error: 1 })
  assert.deepEqual(copy(result.counts.crm), { ready: 1, error: 1 })
  assert.deepEqual(copy(result.equivalence.differences), ['finance', 'crm'])
  h.assertImports(); technicalOnly(result, h.logs)
})

for (const options of [{ unavailableMargin: true }, { nonStageMargin: true }]) {
  test(`native missing snapshot or read guard failure is not data equivalence PASS: ${JSON.stringify(options)}`, async () => {
    const h = harness(options), result = await h.run()
    assert.equal(result.state, 'error')
    const entry = h.entries.find(entry => entry.source === 'rentabilidad')!
    assert.equal(entry.state, 'error'); assert.equal(entry.payload, null); assert.equal(entry.errorCode, 'M2_SOURCE_ERROR')
    assert.deepEqual(copy(result.counts.rentabilidad), { ready: 0, error: 1 })
    assert.deepEqual(copy(result.equivalence.differences), ['rentabilidad'])
    assert.equal(result.equivalence.matched, 10)
    if (options.nonStageMargin) assert(!h.calls.includes('native-snapshots'))
    h.assertImports(); technicalOnly(result, h.logs)
  })
}

test('readback corruption reports source labels only, preserving null/date/month/array comparisons', async () => {
  const h = harness({ corruption: 'finance' }), result = await h.run()
  assert.equal(result.state, 'error'); assert.deepEqual(copy(result.equivalence.differences), ['finance'])
  assert.equal(result.equivalence.checked, 12); assert.equal(result.equivalence.matched, 10)
  h.assertImports(); technicalOnly(result, h.logs)
})

test('CRM readback cannot pass another person scope', async () => {
  const h = harness({ wrongCrmScope: true }), result = await h.run()
  assert.equal(result.state, 'error'); assert.deepEqual(copy(result.equivalence.differences), ['crm'])
  assert.equal(result.equivalence.matched, 11); h.assertImports(); technicalOnly(result, h.logs)
})

test('M3 failure retains original decision rows and explicit unavailable notice, never a green PASS', async () => {
  const h = harness({ panelFailure: true }), result = await h.run()
  assert.equal(result.state, 'error'); assert.deepEqual(copy(result.equivalence.differences), ['decisions'])
  assert.equal(result.equivalence.matched, 10)
  const entry = h.entries.find(entry => entry.source === 'decisions')!
  const payload = entry.payload as any
  assert.equal(entry.state, 'ready'); assert.equal(payload.panelStatus, null); assert.equal(payload.panelStatusUnavailable, true)
  assert(payload.rows.length > 0, 'original calendar decision is retained despite M3 failure')
  assert.deepEqual(copy(result.counts.decisions), { ready: 0, error: 1 })
  const projected = withPanelStatusUnavailable(panelFixtures.model)
  assert(projected.columns.flat().some(block => block.rows?.some(row => row.badge === 'Sin dato')))
  h.assertImports(); technicalOnly(result, h.logs)
})

test('import invalidates immediately before Next after; callback awaits producer and logs technical counts', async () => {
  const h = harness(), result = await h.notify('synthetic-import-label')
  assert.deepEqual(copy(result), { state: 'scheduled', code: 'M2_IMPORT_SCHEDULED' })
  assert.deepEqual(h.calls, ['identity', 'actor', 'invalidate', 'after'])
  assert.equal(h.publications, 0); assert.equal(h.afterCallbacks.length, 1)
  await h.afterCallbacks[0]()
  assert.equal(h.publications, 1); assert(h.logs.some(log => log.includes('M2_IMPORT_SUMMARY_READY')))
  assert(!h.logs.join('\n').includes('synthetic-import-label')); h.assertImports()
})

test('outside supported request after is explicitly blocked, not detached work', async () => {
  const h = harness({ afterUnavailable: true }), result = await h.notify('synthetic-import')
  assert.deepEqual(copy(result), { state: 'blocked', code: 'M2_AFTER_UNAVAILABLE' })
  assert.equal(h.publications, 0); assert.equal(h.afterCallbacks.length, 0)
  assert(h.calls.includes('invalidate') && !h.calls.includes('population')); h.assertImports()
})

test('import summary failure never throws or alters original import; owner must be live and configured', async () => {
  const wrong = harness({ env: { AREA4_OWNER_USER_ID: '904' } })
  assert.deepEqual(copy(await wrong.notify('synthetic')), { state: 'error', code: 'M2_IMPORT_FAILED' })
  assert(!wrong.calls.includes('invalidate') && !wrong.calls.includes('after')); wrong.assertImports()
  const denied = harness({ actorActive: false })
  assert.deepEqual(copy(await denied.notify('synthetic')), { state: 'error', code: 'M2_IMPORT_FAILED' })
  assert(!denied.calls.includes('invalidate') && !denied.calls.includes('after')); denied.assertImports()
  const failing = harness({ financeFailure: true })
  await failing.notify('synthetic'); await failing.afterCallbacks[0]()
  assert(failing.logs.some(log => log.includes('M2_IMPORT_SUMMARY_FAILED'))); failing.assertImports()
})

test('same manual executionId reads its durable receipt under lock and never calculates sources twice', async () => {
  const h = harness()
  const first = await h.run(3, 'manual', now, 'm2_original_execution')
  assert.equal(first.state, 'ready'); assert.equal(h.publications, 1)
  const before = h.calls.filter(call => call === 'population' || call.startsWith('crm:')).length
  const second = await h.run(3, 'manual', now, 'm2_original_execution')
  assert.deepEqual(copy(second), copy(first)); assert.equal(h.publications, 1)
  assert.equal(h.calls.filter(call => call === 'population' || call.startsWith('crm:')).length, before)
  assert.equal(h.calls.filter(call => call === 'audit').length, 1)
  assert.equal(h.calls.filter(call => call === 'audit-read').length, 2)
  h.assertImports()
})

test('different manual executionId is not mistaken for the prior run on the same day', async () => {
  const h = harness()
  assert.equal((await h.run(3, 'manual', now, 'm2_first')).state, 'ready')
  assert.equal((await h.run(3, 'manual', now, 'm2_second')).state, 'ready')
  assert.equal(h.publications, 2); assert.equal(h.calls.filter(call => call === 'audit').length, 2)
  h.assertImports()
})

test('night uses all original Main sources and its own durable reason without a session or fixed user count', async () => {
  const h = harness(), id = 'railway_m2_production_night_2026-11-25'
  const first = await h.run(3, 'night', now, id)
  assert.equal(first.state, 'ready'); assert.equal(first.updatedAt, now.toISOString())
  assert.deepEqual(copy(first.equivalence), { checked: 12, matched: 12, differences: [] })
  assert.equal(h.publications, 1); assert.equal(h.calls.filter(call => call === 'audit').length, 1)
  assert(h.calls.includes('native-detail-cache')); assert(!h.calls.includes('native-report'))
  assert(!h.calls.includes('pending-expenses')); assert(!h.calls.includes('native-area5-auth'))
  const before = [...h.calls]
  assert.deepEqual(copy(await h.run(3, 'night', now, id)), copy(first))
  assert.equal(h.publications, 1); assert.equal(h.calls.filter(call => call === 'audit').length, 1)
  assert.equal(h.calls.filter(call => call === 'population').length, before.filter(call => call === 'population').length)
  h.assertImports(); technicalOnly(first, h.logs)
})

for (const options of [{ unavailableMargin: true }, { financeFailure: true }, { crmFailure: true }, { panelFailure: true }]) {
  test(`night publishes valid sources and only source failures qualify as explicit partial: ${JSON.stringify(options)}`, async () => {
    const h = harness(options), result = await h.run(3, 'night', now, 'synthetic_partial_night')
    assert.equal(result.state, 'error'); assert.equal(result.updatedAt, now.toISOString())
    assert.equal(h.publications, 1); assert.equal(result.equivalence.checked, 12)
    const dto = m2DashboardNightTechnicalResult(result)
    assert.deepEqual(m2DashboardNightPartialSources(dto), copy(result.equivalence.differences))
    assert.equal(result.state, 'error'); assert(result.equivalence.matched < result.equivalence.checked)
    assert(h.entries.some(entry => entry.source === 'clients' && entry.state === 'ready'))
    h.assertImports(); technicalOnly(result, h.logs)
  })
}

for (const options of [{ corruption: 'finance' as const }, { wrongCrmScope: true }, { changedAtCheck: 2 }, { mutateOnRead: true }]) {
  test(`night corruption or generation change never becomes completed partial: ${JSON.stringify(options)}`, async () => {
    const h = harness(options), result = await h.run(3, 'night', now, 'synthetic_invalid_night')
    assert.notEqual(result.state, 'ready')
    assert.equal(m2DashboardNightPartialSources(m2DashboardNightTechnicalResult(result)), null)
    h.assertImports(); technicalOnly(result, h.logs)
  })
}

test('night cannot reuse a manual receipt with the same correlation token', async () => {
  const h = harness(), id = 'synthetic_reason_isolation'
  assert.equal((await h.run(3, 'manual', now, id)).state, 'ready')
  const result = await h.run(3, 'night', now, id)
  assert.equal(result.state, 'error'); assert.equal(result.updatedAt, null)
  assert.equal(result.equivalence.matched, 0); assert.equal(h.publications, 1)
  assert.equal(m2DashboardNightPartialSources(m2DashboardNightTechnicalResult(result)), null)
  h.assertImports(); technicalOnly(result, h.logs)
})
