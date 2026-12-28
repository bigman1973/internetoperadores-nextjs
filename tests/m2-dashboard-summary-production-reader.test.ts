import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { Prisma } from '@prisma/client'
import * as modelModule from '../lib/area4/dashboard-model'
import * as registry from '../lib/area4/section-registry'
import * as policy from '../lib/area4/policy'
import * as access from '../lib/m2/dashboard-summary-access'
import * as store from '../lib/m2/dashboard-summary-store'
import * as readerModule from '../lib/m2/dashboard-summary-reader'
import * as panelProjection from '../lib/estado-panel/dashboard'
import { parseDashboardPerson, selectDashboardPerson } from '../lib/area4/dashboard-person-preview'
import { protectedPersonReason } from '../lib/area4/approved-roles'

// Real Main model/registry/parser/store SQL construction, explicit synthetic IO only.
// No browser, HTTP, database engine, real auth or source-table writes are exercised.
const now = new Date('2026-11-25T11:00:00.000Z')
const env = { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', AREA4_OWNER_USER_ID: '3' }
const previousOwner = process.env.AREA4_OWNER_USER_ID
process.env.AREA4_OWNER_USER_ID = '3'
test.after(() => { if (previousOwner === undefined) delete process.env.AREA4_OWNER_USER_ID; else process.env.AREA4_OWNER_USER_ID = previousOwner })
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const owner = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] as string[] }
const context = (canRead = (_key: string, _path: string) => true): modelModule.DashboardContext => ({ principal: owner, name: 'Owner sintético', owner: true, acting: false, now, canRead })
const emptyPanel = { generatedAt: now.toISOString(), day: '2026-11-25', processes: [], alerts: [] }
const margin = [{ month: '2026-01', value: 40, reliability: 90, provisional: false }, { month: '2026-02', value: null, reliability: null, provisional: false }, { month: '2026-10', value: -25, reliability: 55, provisional: true }]
function payloads() {
  return {
    finance: { points: [{ month: '2026-01', value: 0 }, { month: '2026-11', value: 120.125 }], yearTotal: 120.125, monthTotal: 120.125, invoiceCount: 2, monthCount: 1, confirmed: 50, pendingReal: 20, withoutStatement: 50.125, revisionCount: 1, cutoff: '2026-11-24' },
    clients: { total: 12, empresas: 8, particulares: 4 }, contracts: { total: 16, tarifas: 3 },
    crm: { fecha: now.toISOString(), kpis: { leadsSinContactar: 2, leadsAbiertos: 3, reunionesSemana: 1, ganadosMes: 0 },
      reunionesHoy: [{ hora: '12:00', quien: 'Ficha sintética', que: 'Reunión sintética', contactoId: 'local:test' }],
      tareas: [{ grupo: 'HOY', titulo: 'Tarea sintética', detalle: 'Detalle sintético', contactoId: 'local:test' }],
      pipelines: [{ id: 'test', nombre: 'Pipeline sintético', total: 2, etapas: [{ nombre: 'Abierto', n: 2 }] }] },
    rentabilidad: margin,
    decisions: { rows: [{ badge: '1 dic', title: 'Revisar la subida de precios 2027', detail: 'Aviso sintético de fecha', href: '/admin/subida-precios', action: 'Revisar' }], panelStatus: emptyPanel, panelStatusUnavailable: false },
  }
}
const guards = { finance: async () => {}, rentabilidad: async () => {}, decisions: async () => {} }
function cached(ctx = context(), data = payloads()) {
  return readerModule.createM2DashboardSummaryReaders(ctx, async source => ({ state: 'ready', payload: data[source] }), guards)
}
function evaluate(code: string, imports: Record<string, unknown>) {
  const module = { exports: {} as any }
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  runInNewContext(js, { module, exports: module.exports, Date, Intl, performance, Number, Object, Set, Map, JSON,
    console: { info() {} }, require: (name: string) => {
      if (!Object.hasOwn(imports, name)) throw new Error(`UNEXPECTED_IMPORT:${name}`)
      return imports[name]
    } })
  return module.exports
}

test('JSON completo del modelo Main coincide con el adaptador, incluidos puntos de Margen, calidad y nulls', async () => {
  const data = payloads()
  const originals: modelModule.DashboardReaders = {
    finance: async () => data.finance, clients: async () => data.clients, contracts: async () => data.contracts,
    crm: async () => ({ ...data.crm, fecha: now }) as any, rentabilidad: async () => data.rentabilidad,
    decisions: async () => data.decisions.rows,
  }
  const before = await modelModule.loadDashboardModel(context(), originals)
  const after = await modelModule.loadDashboardModel(context(), cached())
  assert.deepEqual(json(after), json(before))
  assert.deepEqual(await cached().rentabilidad(), margin)
  assert.equal(after.kpis.find(k => k.id === 'margen-ultimo')?.value, '-25 %')
})

test('máscaras nativas de banco y tarifas se intersectan con los permisos actuales', async () => {
  const data = payloads(), readers = cached(context(key => !['conciliacion', 'tarifas'].includes(key)))
  const finance = await readers.finance()
  for (const key of ['confirmed', 'pendingReal', 'withoutStatement', 'revisionCount', 'cutoff']) assert.equal(finance[key], null)
  assert.deepEqual(finance.points, data.finance.points); assert.equal(finance.yearTotal, data.finance.yearTotal)
  assert.equal((await readers.contracts()).tarifas, null)
})

for (const source of store.M2_DASHBOARD_SOURCES) test(`missing/error ${source}: sin cero fabricado ni fallback`, async () => {
  const data = payloads()
  for (const state of ['missing', 'error']) {
    const readers = readerModule.createM2DashboardSummaryReaders(context(), async key => key === source ? { state, payload: null } : { state: 'ready', payload: data[key] }, guards)
    await assert.rejects(readers[source]!, /M2_SUMMARY_UNAVAILABLE/)
  }
})

for (const source of ['finance', 'rentabilidad', 'decisions'] as const) test(`denegación nativa ${source} antes de recuperar payload`, async () => {
  let reads = 0
  const readers = readerModule.createM2DashboardSummaryReaders(context(), async () => { reads++; return { state: 'ready', payload: {} } }, { ...guards, [source]: async () => { throw Error('NATIVE_DENIED') } })
  await assert.rejects(readers[source]!, /NATIVE_DENIED/); assert.equal(reads, 0)
})

test('Margen rechaza DTO durable Stage, año anterior fuera de enero, años mezclados y no finitos', async () => {
  for (const payload of [{ state: 'ready', points: margin, total: null, ytd: null }, [{ month: '2025-10', value: 50 }], [{ month: '2026-01', value: 50 }, { month: '2025-10', value: 40 }], [{ month: '2026-13', value: 0 }], [{ month: '2026-10', value: NaN }]]) {
    const readers = readerModule.createM2DashboardSummaryReaders(context(), async () => ({ state: 'ready', payload }), guards)
    await assert.rejects(readers.rentabilidad)
  }
})

test('enero respeta excepción Main de la foto diciembre del año anterior, no permite dos años', async () => {
  const ctx = { ...context(), now: new Date('2027-01-02T11:00:00Z') }
  const readers = readerModule.createM2DashboardSummaryReaders(ctx, async () => ({ state: 'ready', payload: margin }), guards)
  assert.deepEqual(await readers.rentabilidad(), margin)
})

test('Finanzas valida año y números sin redondear importes originales', async () => {
  for (const payload of [{ ...payloads().finance, points: [{ month: '2025-11', value: null }] }, { ...payloads().finance, yearTotal: NaN }]) {
    const readers = readerModule.createM2DashboardSummaryReaders(context(), async () => ({ state: 'ready', payload }), guards)
    await assert.rejects(readers.finance)
  }
  assert.equal((await cached().finance()).yearTotal, 120.125)
})

test('CRM conserva Main contactoId nullable y fecha nativa; no acepta sustitución href-only', async () => {
  const data = payloads(); data.crm.reunionesHoy[0].contactoId = null as any
  const parsed = await cached(context(), data).crm()
  assert.equal(parsed.fecha.getTime(), now.getTime()); assert.equal(parsed.reunionesHoy[0].contactoId, null)
  const malformed = { ...data.crm, reunionesHoy: [{ hora: '12:00', quien: 'Fixture', que: 'Fixture', href: '/admin/crm' }] }
  const readers = readerModule.createM2DashboardSummaryReaders(context(), async () => ({ state: 'ready', payload: malformed }), guards)
  await assert.rejects(readers.crm)
})

test('envelope M3 propio Main conserva sus campos y falla cerrado ante metadatos malformados', () => {
  assert.deepEqual(readerModule.parseM2DecisionEnvelope(payloads().decisions), payloads().decisions)
  assert.throws(() => readerModule.parseM2DecisionEnvelope({ rows: [], panelStatus: { processes: [], alerts: [{}] }, panelStatusUnavailable: false }))
})

interface ServerOptions { financeDenied?: boolean; integrityDenied?: boolean; marginDenied?: boolean; missing?: boolean; errorSource?: store.Source; stale?: boolean; failedSelect?: boolean; person?: boolean; acting?: boolean; blocked?: string[]; badPanel?: boolean; disabled?: boolean; selectedFinance?: boolean }
async function serverHarness(options: ServerOptions = {}) {
  const data = payloads(), events: string[] = [], queries: Prisma.Sql[] = []
  const person = { id: 904, activo: true, nombre: 'Persona ficticia', rol: options.selectedFinance ? 'CONTABILIDAD' : 'VENTAS', roles: [], perfilAsignado: null, permisos: [] }
  const canRead = (key: string) => !options.blocked?.includes(key)
  const db: any = {
    usuarioAdmin: { findMany: async () => { events.push('directory'); return [person] }, findUnique: async () => { events.push('profile'); return { perfilAsignado: null } } },
    $queryRaw: async (query: Prisma.Sql) => {
      assert.match(query.text, /FROM public\.m2_dashboard_resumen AS c/)
      events.push('summary-select'); queries.push(query)
      if (options.failedSelect) throw Error('PRIVATE_SYNTHETIC_DB_MESSAGE')
      if (options.missing) return []
      return store.M2_DASHBOARD_SOURCES.map(source => ({ control_generation: BigInt(5), source, scope_key: source === 'crm' ? `person:${options.person ? 904 : 3}` : 'global',
        period: '2026-11', business_day: '2026-11-25', state: source === options.errorSource ? 'error' : 'ready',
        payload: source === options.errorSource ? null : source === 'decisions' && options.badPanel ? { rows: [], panelStatus: { alerts: [{}] }, panelStatusUnavailable: false } : json(data[source]),
        calculated_at: new Date(source === 'finance' ? '2026-11-25T08:00:00Z' : '2026-11-25T10:00:00Z'), generation: BigInt(options.stale ? 4 : 5), error_code: source === options.errorSource ? 'M2_SOURCE_ERROR' : null }))
    },
    $transaction: async () => { throw Error('NATIVE_BUSINESS_TRANSACTION_FORBIDDEN') },
  }
  const server = evaluate(readFileSync('lib/area4/dashboard-server.ts', 'utf8'), {
    '@/lib/prisma': { __esModule: true, default: db }, 'next/navigation': { redirect: (path: string) => { throw Error(`REDIRECT:${path}`) } },
    '@/lib/admin-permissions-ssr': { readAdminPermissionsSsrWithFallback: async () => { events.push('permissions'); return [] } },
    '@/components/admin/sidebar-access-evaluator': { hasAccess: ({ section }: any) => canRead(section) },
    '@/lib/api-admin-area-read': { checkAdminAreaRead: async () => { events.push('native-finance-guard'); return options.financeDenied ? {} : null } },
    '@/lib/permisos': { verificarPermisoServer: async (id: number) => { events.push(`native-person-finance:${id}`); return { lectura: !options.financeDenied } } },
    './policy': { isArea4Owner: (principal: any) => policy.isArea4Owner(principal, env) },
    './live-admin': { resolveLiveAdminPrincipal: async (_db: unknown, id: number) => { events.push(`live:${id}`); return id === 3 ? owner : id === 904 ? person : null }, readLiveArea4Adoption: async () => false },
    './surface-access': { readArea4SurfacePermissionSeedWithFallback: async () => [] }, './surface-access-contract': { area4SurfaceSeedAllows: () => true },
    './dashboard-model': modelModule, './section-registry': registry, './approved-roles': { protectedPersonReason },
    './dashboard-person-preview': { parseDashboardPerson, selectDashboardPerson },
    './dashboard-reader-budget': { DASHBOARD_READER_TIMEOUT_MS: 8000 },
    '@/lib/estado-panel/access': { panelStatusStagingEnabled: () => true },
    '@/lib/m2/dashboard-summary-access': { ...access, m2DashboardSummaryEnabled: () => !options.disabled },
    '@/lib/m2/dashboard-summary-store': store, '@/lib/m2/dashboard-summary-reader': readerModule,
    '@/lib/finanzas/finance-runtime-safety': { assertFinanceRuntimeReady: async (database: unknown) => { assert.equal(database, db); events.push('native-finance-integrity'); if (options.integrityDenied) throw Error('INTEGRITY_DENIED') } },
    '@/lib/rentabilidad/auth': { requireRentabilidadAdmin: async () => { events.push('native-margin-guard'); return options.marginDenied ? { error: {} } : { userId: 3 } } },
    '@/lib/estado-panel/dashboard': panelProjection,
  })
  const session: any = { user: { id: '3', userType: 'admin', name: 'Owner sintético' }, ...(options.acting ? { impersonation: { actorId: 3 } } : {}) }
  const prepared = await server.prepareDashboardForSession(session, now, options.person ? '904' : undefined)
  assert.equal(queries.length, 0, 'preparación y autoridad preceden a toda lectura de summary')
  const model = await prepared.read()
  return { model, events, queries, prepared }
}

const block = (model: any, id: string) => model.columns.flat().find((item: any) => item.id === id)

test('SSR ONE SELECT tras guardas nativas, sin lector pesado, M3 proyectado desde envelope almacenado', async () => {
  const h = await serverHarness()
  assert.equal(h.queries.length, 1); assert.match(h.queries[0].text, /LIMIT 6/)
  for (const guard of ['permissions', 'native-finance-guard', 'native-finance-integrity', 'native-margin-guard']) assert(h.events.indexOf(guard) < h.events.indexOf('summary-select'))
  assert.equal(h.model.summaryMode, true); assert.equal(h.model.summaryUpdatedAt, '2026-11-25T08:00:00.000Z'); assert.equal(h.model.canRecalculateSummary, true)
  assert.equal(block(h.model, 'facturado').state, 'ready'); assert.equal(block(h.model, 'margen').state, 'ready')
  assert(!h.events.some(event => event.includes('reviewer')))
})

for (const options of [{ financeDenied: true }, { integrityDenied: true }]) test(`denegación financiera ${JSON.stringify(options)} excluye source del SELECT`, async () => {
  const h = await serverHarness(options)
  assert.equal(h.queries.length, 1); assert(!h.queries[0].values.includes('finance'))
  assert.equal(block(h.model, 'facturado').message, 'Sin dato, reintentar')
  assert(h.queries[0].values.includes('crm')); assert.equal(h.model.summaryUpdatedAt, '2026-11-25T10:00:00.000Z')
})

test('denegación Rentabilidad excluye source sin alcanzar listSnapshots ni informe', async () => {
  const h = await serverHarness({ marginDenied: true })
  assert.equal(h.queries.length, 1); assert(!h.queries[0].values.includes('rentabilidad'))
  assert.equal(block(h.model, 'margen').message, 'Sin dato, reintentar')
})

test('persona seleccionada usa sólo su CRM sin datos globales de Owner ni controles manuales', async () => {
  const h = await serverHarness({ person: true })
  assert.equal(h.queries.length, 1); assert(h.queries[0].values.includes('person:904'))
  for (const source of ['finance', 'rentabilidad', 'decisions', 'clients', 'contracts']) assert(!h.queries[0].values.includes(source))
  assert.equal(h.model.canRecalculateSummary, false); assert.equal(h.model.previewingPerson, true)
  assert(h.model.kpis.every(kpi => !kpi.href)); assert(h.model.columns.flat().every(b => !b.href))
})

test('selected de contabilidad usa verificarPermiso de su principal y no sesión owner para finanzas', async () => {
  const h = await serverHarness({ person: true, selectedFinance: true })
  assert(h.events.includes('native-person-finance:904')); assert(!h.events.includes('native-finance-guard'))
  assert.equal(h.model.canRecalculateSummary, false)
})

test('Actuar como no permite margen, decisions ni manual; persona actual conserva su ámbito', async () => {
  const h = await serverHarness({ acting: true })
  assert.equal(h.model.canRecalculateSummary, false); assert.equal(h.prepared.canStream, false)
  if (h.queries.length) for (const source of ['rentabilidad', 'decisions']) assert(!h.queries[0].values.includes(source))
})

test('permiso CRM/contactos revocado elimina CRM antes del SELECT', async () => {
  const h = await serverHarness({ blocked: ['crm.contactos'] })
  assert.equal(h.queries.length, 1); assert(!h.queries[0].values.includes('crm'))
})

for (const options of [{ missing: true }, { stale: true }, { failedSelect: true }]) test(`summary ${JSON.stringify(options)} visible sin fallback ni falsa fecha`, async () => {
  const h = await serverHarness(options)
  assert.equal(h.queries.length, 1); assert.equal(h.model.summaryUpdatedAt, null)
  assert.equal(block(h.model, 'facturado').message, 'Sin dato, reintentar')
  assert(h.model.kpis.some(kpi => kpi.value === 'sin dato'))
  assert.match(h.model.notice, /fuentes sin dato/)
  assert(!JSON.stringify(h.model).includes('PRIVATE_SYNTHETIC_DB_MESSAGE'))
})

test('M3 error/malformado genera el aviso Main unavailable sin segundo fetch pesado', async () => {
  for (const options of [{ errorSource: 'decisions' as const }, { badPanel: true }]) {
    const h = await serverHarness(options)
    assert.equal(h.queries.length, 1)
    assert(block(h.model, 'avisos').rows.some((row: any) => row.title === 'No se ha podido comprobar el estado del panel'))
    assert.match(h.model.notice, /fuentes sin dato/)
  }
})

test('M3 añadido respeta drill-down vivo y no expone enlace Estado del panel revocado', async () => {
  const h = await serverHarness({ errorSource: 'decisions', blocked: ['estado-panel'] })
  assert(h.model.columns.flat().every(b => b.rows?.every(r => r.href !== '/admin/estado-panel') ?? true))
})

test('plan de fuentes conserva restricciones originales Main: comercial nunca global; CRM necesita cuatro superficies', () => {
  const ctx = { ...context(), owner: false, principal: { id: 904, activo: true, rol: 'VENTAS', roles: [] } }
  assert.deepEqual([...modelModule.dashboardReadPlan(ctx).needed].sort(), ['crm', 'soon'])
  assert(!modelModule.dashboardReadPlan({ ...ctx, canRead: key => key !== 'crm.contactos' }).needed.has('crm'))
})
