import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { Prisma } from '@prisma/client'
import * as modelModule from '../lib/area4/dashboard-model'
import * as registry from '../lib/area4/section-registry'
import * as policy from '../lib/area4/policy'
import * as access from '../lib/m2/dashboard-summary-access'
import * as store from '../lib/m2/dashboard-summary-store'
import * as readerModule from '../lib/m2/dashboard-summary-reader'
import * as panelProjection from '../lib/estado-panel/dashboard'

// Existing original synthetic fixtures only. No network, SQL engine, auth session or financial writes.
const root = resolve(__dirname, '..')
const now = new Date('2026-11-25T11:00:00.000Z')
const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', AREA4_OWNER_USER_ID: '3' }
const previousOwner = process.env.AREA4_OWNER_USER_ID
process.env.AREA4_OWNER_USER_ID = '3'
test.after(() => { if (previousOwner === undefined) delete process.env.AREA4_OWNER_USER_ID; else process.env.AREA4_OWNER_USER_ID = previousOwner })
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value))
function evaluate(code: string, imports: Record<string, unknown> = {}) {
  const module = { exports: {} as any }
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  vm.runInNewContext(js, { module, exports: module.exports, Date, Intl, performance, Number, Object, Set, Map, JSON,
    process: { env }, console: { info() {} }, require: (name: string) => {
      if (!Object.hasOwn(imports, name)) throw new Error(`UNEXPECTED_IMPORT:${name}`)
      return imports[name]
    } })
  return module.exports
}
const original = readFileSync(resolve(root, 'scripts/test-area4-dashboard.ts'), 'utf8')
const fixtures = evaluate(original.slice(original.indexOf('const now ='), original.indexOf('function context(')) + '\nmodule.exports={readers,crm,fixtureFinance};')
const owner = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] as string[] }
const context = (canRead = (_key: string, _path: string) => true): modelModule.DashboardContext => ({ principal: owner, name: 'Owner sintético', owner: true, acting: false, now, canRead })
const margin = { state: 'unavailable' as const, points: [], total: null, ytd: null, message: 'Pendiente de actualizar. El dashboard aún no tiene conectado el resumen durable mensual.' }
const emptyPanel = { generatedAt: now.toISOString(), day: '2026-11-25', processes: [], alerts: [] }
async function payloads() {
  const originals = fixtures.readers().value
  return { finance: await originals.finance(), clients: await originals.clients(), contracts: await originals.contracts(), crm: await originals.crm(), rentabilidad: margin,
    decisions: { rows: [], panelStatus: emptyPanel, panelStatusUnavailable: false } }
}
const guards = { finance: async () => {}, rentabilidad: async () => {}, decisions: async () => {}, canReadExpenses: () => true }

test('complete original dashboard JSON equals the summary adapter for the same month, values, rows and nulls', async () => {
  const data = await payloads()
  const before = await modelModule.loadDashboardModel(context(), { ...fixtures.readers().value, durableRentabilidad: async () => margin, decisions: async () => [] })
  const after = await modelModule.loadDashboardModel(context(), readerModule.createM2DashboardSummaryReaders(context(), async source => ({ state: 'ready', payload: data[source] }), guards))
  assert.deepEqual(json(after), json(before))
})

test('bank and tariff fields follow current permissions, never those of the producer', async () => {
  const data = await payloads(), ctx = context(key => !['conciliacion', 'tarifas'].includes(key))
  const readers = readerModule.createM2DashboardSummaryReaders(ctx, async source => ({ state: 'ready', payload: data[source] }), guards)
  const finance = await readers.finance()
  for (const key of ['confirmed', 'pendingReal', 'withoutStatement', 'revisionCount', 'cutoff']) assert.equal(finance[key], null)
  assert.deepEqual(json(finance.points), json(data.finance.points)); assert.equal(finance.yearTotal, data.finance.yearTotal)
  assert.equal((await readers.contracts()).tarifas, null)
})

for (const source of store.M2_DASHBOARD_SOURCES) test(`missing/error ${source} never becomes zero or a native fallback`, async () => {
  const data = await payloads()
  for (const state of ['missing', 'error']) {
    const readers = readerModule.createM2DashboardSummaryReaders(context(), async key => key === source ? { state, payload: null } : { state: 'ready', payload: data[key] }, guards)
    const callback = source === 'rentabilidad' ? readers.durableRentabilidad! : readers[source]!
    await assert.rejects(callback, /M2_SUMMARY_UNAVAILABLE/)
  }
})

test('native guard refusal happens before fetching any cached protected source', async () => {
  for (const source of ['finance', 'rentabilidad', 'decisions'] as const) {
    let reads = 0
    const readers = readerModule.createM2DashboardSummaryReaders(context(), async () => { reads++; return { state: 'ready', payload: {} } }, { ...guards, [source]: async () => { throw Error('NATIVE_DENIED') } })
    await assert.rejects(source === 'rentabilidad' ? readers.durableRentabilidad! : readers[source]!, /NATIVE_DENIED/)
    assert.equal(reads, 0)
  }
})

test('native reviewer row is filtered after live refusal; calendar/M3 remain intact', async () => {
  const rows = [{ badge: '1', title: 'Gastos de trabajadores por aprobar', detail: 'Recuento global', href: '/admin/gastos-nominas' }, { badge: '1 dic', title: 'Revisar la subida de precios 2027', detail: 'Aviso de fecha' }]
  for (const allowed of [true, false]) {
    const readers = readerModule.createM2DashboardSummaryReaders(context(), async () => ({ state: 'ready', payload: { rows, panelStatus: emptyPanel, panelStatusUnavailable: false } }), { ...guards, canReadExpenses: () => allowed })
    assert.deepEqual((await readers.decisions!()).map(row => row.title), allowed ? rows.map(row => row.title) : [rows[1].title])
  }
})

test('invalid month, nonfinite finance and malformed M3 metadata remain failures', async () => {
  const data = await payloads()
  for (const payload of [{ ...data.finance, points: [{ month: '2025-11', value: null }] }, { ...data.finance, yearTotal: NaN }]) {
    const readers = readerModule.createM2DashboardSummaryReaders(context(), async () => ({ state: 'ready', payload }), guards)
    await assert.rejects(readers.finance)
  }
  assert.throws(() => readerModule.parseM2DecisionEnvelope({ rows: [], panelStatus: { processes: [], alerts: [{}] }, panelStatusUnavailable: false }))
})

interface ServerOptions { financeDenied?: boolean; reviewerDenied?: boolean; missing?: boolean; person?: boolean }
async function serverHarness(options: ServerOptions = {}) {
  const data = await payloads(), events: string[] = [], queries: Prisma.Sql[] = []
  const person = { id: 904, activo: true, nombre: 'Persona ficticia', rol: 'VENTAS', roles: [], perfilAsignado: null, permisos: [] }
  const db: any = {
    usuarioAdmin: { findMany: async () => [person], findUnique: async () => ({ perfilAsignado: null }) },
    $queryRaw: async (query: Prisma.Sql) => {
      assert.match(query.text, /FROM public\.m2_dashboard_resumen AS c/)
      events.push('summary-select'); queries.push(query)
      if (options.missing) return []
      return store.M2_DASHBOARD_SOURCES.map(source => ({ control_generation: BigInt(0), source, scope_key: source === 'crm' ? `person:${options.person ? 904 : 3}` : 'global',
        period: '2026-11', business_day: '2026-11-25', state: 'ready', payload: json(data[source]), calculated_at: now, generation: BigInt(0), error_code: null }))
    },
    $transaction: async () => { throw Error('NATIVE_BUSINESS_TRANSACTION_FORBIDDEN') },
  }
  const server = evaluate(readFileSync(resolve(root, 'lib/area4/dashboard-server.ts'), 'utf8'), {
    '@/lib/prisma': { __esModule: true, default: db }, 'next/navigation': { redirect: (path: string) => { throw Error(`REDIRECT:${path}`) } },
    '@/lib/admin-permissions-ssr': { readAdminPermissionsSsrWithFallback: async () => [] },
    '@/components/admin/sidebar-access-evaluator': { hasAccess: () => true },
    '@/lib/api-admin-area-read': { checkAdminAreaRead: async () => { events.push('native-finance-guard'); return options.financeDenied ? {} : null } },
    './policy': { isArea4Owner: (principal: any) => policy.isArea4Owner(principal, env) },
    './live-admin': { resolveLiveAdminPrincipal: async (_db: unknown, id: number) => id === 3 ? owner : id === 904 ? person : null, readLiveArea4Adoption: async () => false },
    './surface-access': { readArea4SurfacePermissionSeedWithFallback: async () => [] }, './surface-access-contract': { area4SurfaceSeedAllows: () => true },
    './dashboard-model': modelModule, './section-registry': registry, './approved-roles': { protectedPersonReason: () => null },
    './dashboard-person-preview': { parseDashboardPerson: (input: unknown) => input === undefined ? null : Number(input), selectDashboardPerson: (_owner: boolean, _acting: boolean, _viewer: number, id: number | null, people: any[]) => id === null ? null : people.find(person => person.id === id) },
    './dashboard-reader-budget': { DASHBOARD_READER_TIMEOUT_MS: 8000 },
    '@/lib/m2/dashboard-summary-access': { ...access, m2DashboardStagingEnabled: () => access.m2DashboardStagingEnabled(env) },
    '@/lib/m2/dashboard-summary-store': store, '@/lib/m2/dashboard-summary-reader': readerModule,
    '@/lib/finanzas/finance-runtime-safety': { assertFinanceRuntimeReady: async () => { events.push('native-finance-integrity') } },
    './dashboard-readers': { authorizeDashboardRentabilidad: async () => { events.push('native-margin-guard') } },
    '@/lib/area5/server': { actorRevisor: async () => { events.push('native-reviewer-guard'); if (options.reviewerDenied) throw Error('NATIVE_REVIEWER_DENIED'); return { usuarioId: 3, revisor: true, actuando: false } } },
    '@/lib/estado-panel/dashboard': panelProjection,
  })
  const prepared = await server.prepareDashboardForSession({ user: { id: '3', userType: 'admin', name: 'Owner sintético' } }, now, options.person ? '904' : undefined)
  return { model: await prepared.read(), events, queries }
}

test('authenticated server wiring uses ONE summary SELECT after all live native guards and no original business reader', async () => {
  const h = await serverHarness()
  assert.equal(h.queries.length, 1); assert.match(h.queries[0].text, /LIMIT 6/)
  for (const guard of ['native-finance-guard', 'native-finance-integrity', 'native-margin-guard', 'native-reviewer-guard']) assert(h.events.indexOf(guard) < h.events.indexOf('summary-select'))
  assert.equal(h.model.summaryMode, true); assert.equal(h.model.summaryUpdatedAt, now.toISOString()); assert.equal(h.model.canRecalculateSummary, true)
  assert.equal(h.model.columns.flat().find(block => block.id === 'facturado').state, 'ready')
})

test('failed native finance guard excludes finance from SQL and retains other summary sources', async () => {
  const h = await serverHarness({ financeDenied: true })
  assert.equal(h.queries.length, 1); assert(!h.queries[0].values.includes('finance'))
  assert.equal(h.model.columns.flat().find(block => block.id === 'facturado').message, 'Sin dato, reintentar')
  assert(h.queries[0].values.includes('crm'))
})

test('person preview selects only its CRM scope, never global owner finance/margin/decisions', async () => {
  const h = await serverHarness({ person: true })
  assert.equal(h.queries.length, 1); assert(h.queries[0].values.includes('person:904'))
  for (const source of ['finance', 'rentabilidad', 'decisions', 'clients', 'contracts']) assert(!h.queries[0].values.includes(source))
  assert.equal(h.model.canRecalculateSummary, false); assert.equal(h.model.previewingPerson, true)
  assert(h.model.kpis.every(kpi => !kpi.href)); assert(h.model.columns.flat().every(block => !block.href))
})

test('missing summary stays unknown with no current-time timestamp, no fallback query and no false zero', async () => {
  const h = await serverHarness({ missing: true })
  assert.equal(h.queries.length, 1); assert.equal(h.model.summaryUpdatedAt, null)
  assert.equal(h.model.columns.flat().find(block => block.id === 'facturado').message, 'Sin dato, reintentar')
  assert(h.model.kpis.some(kpi => kpi.value === 'sin dato'))
})

test('page skips the M3 HTTP fetch wrapper only for summaryMode and retains original auth before preparing', () => {
  const page = readFileSync(resolve(root, 'app/admin/page.tsx'), 'utf8')
  assert.match(page, /!model.summaryMode && panelStatusStagingEnabled/)
  assert(page.indexOf("await requireAuth('admin')") < page.indexOf('await prepareDashboardForSession'))
})
