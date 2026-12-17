import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { projectDashboardDurableMargin, dashboardMarginOwnerAllowed, type DashboardDurablePresentation } from '../lib/area4/dashboard-readers'
import { isArea4Owner } from '../lib/area4/policy'
import { dashboardMarginOwnerAllowed as modelMarginOwnerAllowed, type DashboardContext } from '../lib/area4/dashboard-model'

// Only synthetic figures/identities. Native auth and durable IO are simulated below.
process.env.AREA4_OWNER_USER_ID = '3'
const month = '2026-11'
const total = { id: 'TOTAL', income: 200, cost: 80, knownCost: 60, estimatedCost: 20,
  margin: 120, marginPct: 60.123456, afterPersonal: 101, status: 'ESTIMADO', provisional: true }
function fixture(): NonNullable<DashboardDurablePresentation> {
  return { publicationStatus: { servedRevision: '7', currentRevision: '7', sourceHash: 'synthetic-pin', pending: false },
    payload: { period: month, revision: '7', selected: { month, total: { ...total },
      // Deliberately different: product percentages and afterPersonal must not replace total.marginPct.
      blocks: [{ id: 'SYNTHETIC_PRODUCT', income: 100, cost: 99, marginPct: 1 }] },
      ytd: { total: { ...total, income: 2000, cost: 1500, margin: 500, marginPct: 25, afterPersonal: 400, provisional: false } } } }
}
function project(change?: (f: any) => void) {
  const f = fixture(); change?.(f)
  return projectDashboardDurableMargin(f, month)
}
function owner(): DashboardContext {
  return { principal: { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] }, name: 'Owner sintético',
    owner: true, acting: false, now: new Date('2026-11-25T12:00:00Z'), canRead: () => true }
}
function harness(options: { deniedAuth?: boolean; changedLive?: boolean; impersonating?: boolean; throws?: boolean; absent?: boolean } = {}) {
  const calls: string[] = []
  const module = { exports: {} as any }
  const imports: Record<string, unknown> = {
    './policy': { isArea4Owner },
    './dashboard-model': { dashboardMarginOwnerAllowed: modelMarginOwnerAllowed },
    '../rentabilidad/auth': { requireRentabilidadAdmin: async () => {
      calls.push('native-live-auth')
      if (options.deniedAuth) return { error: {} }
      return { userId: 3, session: options.impersonating ? { impersonation: { actorId: 3 } } : {},
        principal: { id: 3, activo: !options.changedLive, rol: 'SUPER_ADMIN' } }
    } },
    '../rentabilidad/durable-runtime-read': { readDurableRuntimePresentation: async (period: string, kind: string) => {
      calls.push(`durable:${period}:${kind}`)
      if (options.throws) throw new Error('SYNTHETIC_DURABLE_FAILURE')
      return options.absent ? null : fixture()
    } },
  }
  const file = 'lib/area4/dashboard-readers.ts'
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  runInNewContext(js, { module, exports: module.exports, Date, Intl, Number, Object, process,
    require: (name: string) => { if (!(name in imports)) throw new Error(`UNEXPECTED_IMPORT:${name}`); return imports[name] } }, { filename: file })
  return { calls, read: module.exports.readDashboardRentabilidad }
}

test('consolidado: copia selected.total.marginPct exacto, nunca productos, coste o afterPersonal', () => {
  const f = fixture(), before = structuredClone(f), result = projectDashboardDurableMargin(f, month)
  assert.equal(result.state, 'ready')
  assert.deepEqual(result.points, [{ month, value: 60.123456, provisional: true }])
  assert.deepEqual(result.total, Object.fromEntries(Object.entries(total).filter(([key]) => key !== 'id')))
  assert.equal(result.ytd?.marginPct, 25)
  assert.equal(result.total?.afterPersonal, 101)
  assert.deepEqual(f, before)
})

test('no existe selected.consolidated: total canónico basta; una falsa consolidated nunca sirve de fallback', () => {
  assert.equal(project().points[0].value, total.marginPct)
  const result = project(f => { f.payload.selected.consolidated = { ...total, marginPct: 99 }; delete f.payload.selected.total })
  assert.equal(result.state, 'unavailable'); assert.equal(result.points[0].value, null)
})

test('mensual y acumulado son independientes; no cambia el mes por el porcentaje YTD', () => {
  const result = project(f => { f.payload.ytd.total.marginPct = -23.75 })
  assert.equal(result.points[0].value, total.marginPct); assert.equal(result.ytd?.marginPct, -23.75)
  const absentYtd = project(f => { delete f.payload.ytd })
  assert.equal(absentYtd.state, 'ready'); assert.equal(absentYtd.ytd, null)
  assert.equal(project(f => { f.payload.ytd.total.status = 'PENDIENTE' }).ytd, null)
})

test('null durable queda sin dato; no fabrica un cero ni doce meses', () => {
  const result = projectDashboardDurableMargin(null, month)
  assert.equal(result.state, 'unavailable'); assert.deepEqual(result.points, [{ month, value: null }])
  assert.equal(result.total, null); assert.equal(result.ytd, null); assert.match(result.message, /Sin dato/)
})

test('publicación pending, revisión desfasada o metadatos ausentes: Pendiente de actualizar', () => {
  for (const change of [
    (f: any) => { f.publicationStatus.pending = true },
    (f: any) => { f.publicationStatus.currentRevision = '8' },
    (f: any) => { delete f.publicationStatus },
    (f: any) => { delete f.publicationStatus.pending },
    (f: any) => { f.payload.revision = '6' },
  ]) { const result = project(change); assert.equal(result.points[0].value, null); assert.equal(result.total, null); assert.match(result.message, /Pendiente de actualizar/) }
})

test('resumen de otro mes no se presenta como vigente', () => {
  for (const change of [
    (f: any) => { f.payload.period = '2026-10' },
    (f: any) => { f.payload.selected.month = '2026-10' },
    (f: any) => { delete f.payload.selected.month },
  ]) { const result = project(change); assert.equal(result.state, 'unavailable'); assert.equal(result.points[0].value, null); assert.match(result.message, /Pendiente de actualizar/) }
})

test('mes abierto y total pendiente o no consolidable nunca muestran margen', () => {
  for (const change of [
    (f: any) => { f.payload.selected.periodState = { state: 'ABIERTO' } },
    (f: any) => { f.payload.selected.total.status = 'PENDIENTE' },
    (f: any) => { f.payload.selected.total.status = 'OBSERVADO_NO_CONSOLIDABLE' },
  ]) { const result = project(change); assert.equal(result.points[0].value, null); assert.match(result.message, /Pendiente de actualizar/) }
})

test('ingreso, coste, margen o porcentaje null permanecen sin dato aunque haya productos conocidos', () => {
  for (const field of ['income', 'cost', 'margin', 'marginPct']) {
    const result = project(f => { f.payload.selected.total[field] = null })
    assert.equal(result.state, 'unavailable', field); assert.equal(result.points[0].value, null, field)
  }
})

test('transporte inválido no se convierte a número; rechaza strings, booleanos, NaN e Infinity', () => {
  for (const invalid of [undefined, '0', '', true, NaN, Infinity, -Infinity]) {
    const result = project(f => { f.payload.selected.total.marginPct = invalid })
    assert.equal(result.points[0].value, null)
  }
  assert.equal(project(f => { f.payload.selected.total.id = 'NOT_TOTAL' }).state, 'unavailable')
})

test('porcentaje publicado cero o negativo es dato, sin recalcular el denominador', () => {
  assert.equal(project(f => { f.payload.selected.total.marginPct = 0 }).points[0].value, 0)
  assert.equal(project(f => { f.payload.selected.total.marginPct = -12.3456 }).points[0].value, -12.3456)
})

test('provisional se copia del total, no se infiere de costes ni de coverage opcional', () => {
  const result = project(f => { f.payload.selected.total.provisional = false; f.payload.selected.total.coverage = 12 })
  assert.equal(result.points[0].provisional, false); assert.equal(result.points[0].reliability, undefined)
  const absent = project(f => { delete f.payload.selected.total.provisional })
  assert.equal(absent.points[0].provisional, undefined)
})

test('guardia del owner canónico: otros actores, gerente, inactivo, actuación o sin V no leen', async () => {
  assert.equal(dashboardMarginOwnerAllowed(owner()), true)
  for (const change of [
    (ctx: DashboardContext) => { ctx.owner = false },
    (ctx: DashboardContext) => { ctx.principal = { ...ctx.principal, id: 903 } },
    (ctx: DashboardContext) => { ctx.principal = { ...ctx.principal, rol: 'GERENTE' } },
    (ctx: DashboardContext) => { ctx.principal = { ...ctx.principal, activo: false } },
    (ctx: DashboardContext) => { ctx.acting = true },
    (ctx: DashboardContext) => { ctx.canRead = () => false },
  ]) {
    const ctx = owner(); change(ctx); const h = harness()
    assert.equal(dashboardMarginOwnerAllowed(ctx), false)
    await assert.rejects(() => h.read(ctx), /DASHBOARD_OWNER_REQUIRED/)
    assert.deepEqual(h.calls, [])
  }
})

test('sin owner configurado o configuración divergente: no importa ni llama a fuentes nativas', async () => {
  const before = process.env.AREA4_OWNER_USER_ID, legacy = process.env.IMPERSONATION_ALLOWED_ACTOR_IDS
  try {
    for (const configured of ['', '903']) {
      process.env.AREA4_OWNER_USER_ID = configured; delete process.env.IMPERSONATION_ALLOWED_ACTOR_IDS
      const h = harness(); await assert.rejects(() => h.read(owner()), /DASHBOARD_OWNER_REQUIRED/); assert.deepEqual(h.calls, [])
    }
  } finally {
    if (before === undefined) delete process.env.AREA4_OWNER_USER_ID; else process.env.AREA4_OWNER_USER_ID = before
    if (legacy === undefined) delete process.env.IMPERSONATION_ALLOWED_ACTOR_IDS; else process.env.IMPERSONATION_ALLOWED_ACTOR_IDS = legacy
  }
})

test('guardia nativa revalida la sesión viva antes del durable y falla cerrada si cambia', async () => {
  for (const options of [{ deniedAuth: true }, { changedLive: true }, { impersonating: true }]) {
    const h = harness(options); await assert.rejects(() => h.read(owner()), /DASHBOARD_SOURCE_DENIED/)
    assert.deepEqual(h.calls, ['native-live-auth'])
  }
})

test('lector mensual: una autorización y una llamada summary, no report ni year', async () => {
  const h = harness(), result = await h.read(owner())
  assert.equal(result.points[0].value, total.marginPct)
  assert.deepEqual(h.calls, ['native-live-auth', 'durable:2026-11:summary'])
  await h.read(owner())
  assert.deepEqual(h.calls, ['native-live-auth', 'durable:2026-11:summary', 'native-live-auth', 'durable:2026-11:summary'])
})

test('mes civil de Madrid y años no soportados: sin extrapolar diciembre ni hacer IO anual', async () => {
  const ctx = owner(); ctx.now = new Date('2026-10-31T23:30:00Z')
  const h = harness(); await h.read(ctx)
  assert.deepEqual(h.calls, ['native-live-auth', 'durable:2026-11:summary'])
  ctx.now = new Date('2027-01-01T12:00:00Z')
  const unsupported = harness(), result = await unsupported.read(ctx)
  assert.equal(result.state, 'unavailable'); assert.equal(result.points[0].month, '2027-01'); assert.match(result.message, /Pendiente de actualizar/)
  assert.deepEqual(unsupported.calls, ['native-live-auth'])
})

test('durable ausente no utiliza listSnapshots ni getRentabilidadReport; error no activa fallback', async () => {
  const absent = harness({ absent: true }), result = await absent.read(owner())
  assert.equal(result.state, 'unavailable'); assert.equal(result.points[0].value, null)
  assert.deepEqual(absent.calls, ['native-live-auth', 'durable:2026-11:summary'])
  const failed = harness({ throws: true }); await assert.rejects(() => failed.read(owner()), /SYNTHETIC_DURABLE_FAILURE/)
  assert.deepEqual(failed.calls, ['native-live-auth', 'durable:2026-11:summary'])
})

test('cableado seguro: sin motor, Graph, escrituras, twelve-report year ni productos; RR/RO queda nativo', () => {
  const reader = readFileSync('lib/area4/dashboard-readers.ts', 'utf8')
  assert.match(reader, /readDurableRuntimePresentation\(month, 'summary'\)/)
  assert.doesNotMatch(reader, /readDurableRuntimeYear|listSnapshots|getRentabilidadReport|monthProducts|totalsOf|fetch\(|\.create\(|\.update\(|\.delete\(/)
  const native = readFileSync('lib/rentabilidad/durable-runtime-read.ts', 'utf8')
  assert.match(native, /SET TRANSACTION READ ONLY/); assert.match(native, /isolationLevel: 'RepeatableRead'/)
  const model = readFileSync('lib/area4/dashboard-model.ts', 'utf8')
  assert.match(model, /key === 'rentabilidad'/); assert.match(model, /readers\.durableRentabilidad/)
  assert.doesNotMatch(model, /readers\.rentabilidad\(\)/)
  assert.doesNotMatch(model, /import\(['"](?:\.\.\/rentabilidad|\.\/dashboard-readers)/)
  assert.match(model, /import type.*DashboardRentabilidad.*dashboard-readers/)
})
