import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { loadDashboardModel, dashboardPreview, type DashboardContext, type DashboardReaders } from '../lib/area4/dashboard-model'
import { DASHBOARD_READER_TIMEOUT_MS } from '../lib/area4/dashboard-reader-budget'

// Synthetic clocks/DTOs only: no database, session, HTTP, React hydration or production timing.
process.env.AREA4_OWNER_USER_ID = '3'
const flush = async () => { for (let n = 0; n < 12; n++) await Promise.resolve() }
function clockHarness() {
  let clock = 0, serial = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  const exports: any = {}
  const js = ts.transpileModule(readFileSync('lib/area4/dashboard-reader-budget.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  runInNewContext(js, { exports, performance: { now: () => clock }, Number, Promise,
    setTimeout: (fn: () => void, ms: number) => { const id = ++serial; timers.set(id, { at: clock + ms, fn }); return id },
    clearTimeout: (id: number) => timers.delete(id),
  })
  const metrics: any[] = []
  return { read: (fn: () => Promise<unknown>, onMetric = (m: any) => metrics.push(m)) => exports.readDashboardSource('finance', fn, { timeoutMs: 8000, onMetric }), metrics, timers,
    tick: (ms: number, runTimers = true) => { clock += ms; if (runTimers) for (const [id, timer] of [...timers]) if (timer.at <= clock && timers.has(id)) { timers.delete(id); timer.fn() } },
  }
}
test('presupuesto de producción solicitado: 8000 ms exactos', () => assert.equal(DASHBOARD_READER_TIMEOUT_MS, 8000))
test('lector rápido una vez, valor intacto y ningún temporizador retenido', async () => {
  const h = clockHarness(); let calls = 0
  const value = Object.freeze({ amount: null, provisional: true })
  const result = await h.read(async () => { calls++; return value })
  assert.equal(result.state, 'ready'); assert.equal(result.value, value); assert.equal(calls, 1)
  assert.equal(h.timers.size, 0); assert.deepEqual(h.metrics.map(m => m.status), ['ready'])
  assert.deepEqual(Object.keys(h.metrics[0]).sort(), ['elapsedMs', 'reader', 'status'])
})
test('nunca resuelve: no vence a 7999 y sí a 8000; sin reintento automático', async () => {
  const h = clockHarness(); let settled = false, calls = 0
  const p = h.read(() => { calls++; return new Promise(() => {}) }).then((r: any) => { settled = true; return r })
  await flush(); h.tick(7999); await flush(); assert.equal(settled, false)
  h.tick(1); const result = await p
  assert.equal(result.state, 'timeout'); assert.equal(calls, 1); assert.equal(h.timers.size, 0)
  assert.deepEqual(h.metrics.map(m => m.status), ['timeout']); assert.equal(h.metrics[0].elapsedMs, 8000)
})
test('éxito tardío descartado y rechazo tardío consumido sin mutar el resultado', async () => {
  for (const rejectLate of [false, true]) {
    const h = clockHarness(); let resolve!: (v: unknown) => void, reject!: (v: unknown) => void
    const pending = new Promise((yes, no) => { resolve = yes; reject = no })
    const p = h.read(() => pending); await flush(); h.tick(8000)
    const result = await p; const before = JSON.stringify(result)
    if (rejectLate) reject(new Error('SENSITIVE_FIXTURE_NOT_LOGGED')); else resolve({ SENSITIVE_FIXTURE_NOT_LOGGED: 1 })
    await flush(); assert.equal(JSON.stringify(result), before); assert.equal(result.state, 'timeout')
    assert.deepEqual(h.metrics.map(m => m.status), ['timeout', rejectLate ? 'late-error' : 'late-ready'])
    assert.doesNotMatch(JSON.stringify(h.metrics), /SENSITIVE|amount|value/)
  }
})
test('evento síncrono lento: comprueba tiempo aunque el timer aún no haya podido ejecutarse', async () => {
  const h = clockHarness()
  const result = await h.read(async () => { h.tick(8001, false); return 'NO_PUBLICAR' })
  assert.equal(result.state, 'timeout'); assert.equal(h.timers.size, 0)
  assert.deepEqual(h.metrics.map(m => m.status), ['timeout', 'late-ready'])
})
test('throw síncrono, rechazo y logger roto: sin dato, timer limpio y sin filtrar excepción', async () => {
  for (const read of [() => { throw new Error('PRIVATE') }, () => Promise.reject(new Error('PRIVATE'))]) {
    const h = clockHarness(), result = await h.read(read)
    assert.equal(result.state, 'error'); assert.equal(h.timers.size, 0)
    assert.deepEqual(h.metrics.map(m => m.status), ['error']); assert.doesNotMatch(JSON.stringify(h.metrics), /PRIVATE/)
  }
  const h = clockHarness(); assert.equal((await h.read(async () => 1, () => { throw new Error('LOGGER') })).state, 'ready')
})
function context(): DashboardContext {
  return { principal: { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] }, name: 'Persona sintética', owner: true, acting: false, now: new Date('2026-11-25T12:00:00Z'), canRead: () => true }
}
function readers(): DashboardReaders {
  return {
    finance: async () => ({ points: [], yearTotal: 40, monthTotal: null, invoiceCount: 1, monthCount: 1, confirmed: null, pendingReal: null, withoutStatement: null, revisionCount: null, cutoff: null }),
    clients: async () => ({ total: 4, empresas: 3, particulares: 1 }), contracts: async () => ({ total: 5, tarifas: null }),
    crm: async () => ({ kpis: { leadsAbiertos: 1, leadsSinContactar: 1, reunionesSemana: 1, ganadosMes: 1 }, reunionesHoy: [], tareas: [], pipelines: [] }) as any,
    rentabilidad: async () => { throw new Error('LEGACY_MUST_NOT_RUN') },
    durableRentabilidad: async () => ({ state: 'unavailable', points: [{ month: '2026-11', value: null }], total: null, ytd: null, message: 'Pendiente de actualizar' }), decisions: async () => [],
  }
}
test('modelo real: un lector colgado no borra bloques rápidos, no inventa ceros y no publica éxito tardío', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const r = readers(); let resolve!: (v: any) => void, calls = 0
  r.finance = () => { calls++; return new Promise(yes => { resolve = yes }) }
  const p = loadDashboardModel(context(), r, { timeoutMs: 8000 })
  await flush(); t.mock.timers.tick(8000); const m = await p
  const block = m.columns.flat().find(b => b.id === 'facturado')!
  assert.equal(block.state, 'unavailable'); assert.equal(block.message, 'Sin dato, reintentar'); assert.equal(block.retry, true)
  assert.equal(block.points, undefined); assert.equal(m.kpis.find(k => k.id === 'facturado-anio')?.value, 'sin dato')
  assert.equal(m.kpis.find(k => k.id === 'facturado-anio')?.retry, true)
  assert.equal(m.kpis.find(k => k.id === 'clientes')?.value, '4'); assert.equal(calls, 1)
  const margin = m.columns.flat().find(b => b.id === 'margen')!
  assert.equal(margin.message, 'Pendiente de actualizar'); assert.equal(margin.retry, undefined); assert.equal(margin.points?.[0].value, null)
  const before = JSON.stringify(m); resolve(await readers().finance()); await flush(); assert.equal(JSON.stringify(m), before)
})
test('decisiones fallidas no se presentan como ausencia comprobada de decisiones', async () => {
  const r = readers(); r.decisions = async () => { throw new Error('FAILED') }
  const m = await loadDashboardModel(context(), r, { timeoutMs: 8000 })
  const b = m.columns.flat().find(b => b.id === 'decisiones')!
  assert.equal(b.state, 'unavailable'); assert.equal(b.message, 'Sin dato, reintentar'); assert.equal(b.retry, true)
})
test('presupuesto conserva DTO completo en éxito y el estado pendiente no es error', async () => {
  const a = await loadDashboardModel(context(), readers()), b = await loadDashboardModel(context(), readers(), { timeoutMs: 8000 })
  assert.deepEqual(b, a)
  assert.equal(b.columns.flat().find(b => b.id === 'margen')?.message, 'Pendiente de actualizar')
})
test('con timeout: revocación y actuación siguen excluyendo lectores privados; preview sigue sin datos', async () => {
  const r = readers(); let calls = 0
  for (const key of Object.keys(r)) (r as any)[key] = async () => { calls++; throw new Error('MUST_NOT_RUN') }
  const denied = context(); denied.owner = false; denied.canRead = () => false
  const m = await loadDashboardModel(denied, r, { timeoutMs: 8000 })
  assert.equal(calls, 0); assert.deepEqual(m.kpis, []); assert.deepEqual(m.columns.flat(), [])
  const acting = context(); acting.acting = true
  const allowed = readers(); allowed.durableRentabilidad = async () => { throw new Error('PRIVATE_CALLED') }
  const metrics: any[] = []
  const model = await loadDashboardModel(acting, allowed, { timeoutMs: 8000, onMetric: m => metrics.push(m) })
  assert.equal(metrics.some(m => ['rentabilidad', 'decisions'].includes(m.reader)), false)
  const preview = dashboardPreview(model, 'comercial')
  assert.equal(preview.kpis.every(k => !k.href && !k.retry && k.value === 'sin dato'), true)
  assert.equal(preview.columns.flat().every(b => !b.points && !b.rows && !b.href && !b.retry), true)
})
function uiHarness() {
  const values: any[] = [], refs: any[] = [], effects: (() => void | (() => void))[] = [], timers = new Map<number, () => void>()
  let index = 0, refIndex = 0, serial = 0, reloads = 0
  let currentContext: any = null
  const exports: any = {}
  const source = readFileSync('components/admin/dashboard/DashboardLoadState.tsx', 'utf8')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
  runInNewContext(js, { exports, window: { location: { reload: () => reloads++ } },
    setTimeout: (fn: () => void, ms: number) => { assert.equal(ms, 8000); timers.set(++serial, fn); return serial }, clearTimeout: (id: number) => timers.delete(id),
    require: (name: string) => {
      if (name === 'react/jsx-runtime') {
        const jsx = (type: any, props: any) => { if (type === 'Provider') currentContext = props.value; return { type, props } }
        return { jsx, jsxs: jsx }
      }
      if (name === 'react') return { createContext: () => ({ Provider: 'Provider' }), useContext: () => currentContext, useState: (initial: unknown) => { const id = index++; if (!(id in values)) values[id] = initial; return [values[id], (v: unknown) => { values[id] = v }] }, useRef: (initial: unknown) => refs[refIndex++] ?? (refs[refIndex - 1] = { current: initial }), useEffect: (fn: () => void) => effects.push(fn) }
      if (name === '@/lib/area4/dashboard-reader-budget') return { DASHBOARD_READER_TIMEOUT_MS }
      throw new Error(`UNEXPECTED_UI_IMPORT:${name}`)
    },
  })
  return { source, effects, timers, reloads: () => reloads, render: (key = 'default') => { index = 0; refIndex = 0; const element = exports[key]({ children: { type: 'PendingSyntheticBoundary' } }); return element?.type === 'Provider' ? element.props.children : element } }
}
test('fallback neutro: mensaje exacto a 8 s desde hidratación, aria-busy finaliza y limpia timer al desmontar', () => {
  const h = uiHarness(); const initial = h.render()
  assert.equal(initial.props['aria-busy'], true); assert.equal(initial.props.children[0].props.children[0].props.children, 'Cargando el panel…')
  const cleanup = h.effects[0]() as () => void; assert.equal(h.timers.size, 1)
  for (const timer of h.timers.values()) timer()
  const expired = h.render(); assert.equal(expired.props['aria-busy'], false)
  assert.equal(expired.props.children[0].props.children[0].props.children, 'Sin dato, reintentar'); assert.equal(typeof expired.props.children[0].props.children[1].type, 'function')
  cleanup(); assert.equal(h.timers.size, 0)
  assert.doesNotMatch(h.source, /fetch\(|router\.refresh|setInterval|sessionStorage|localStorage|dashboardPersona|usuarioId|email/)
})
test('señal resuelta sólo cambia presentación, retira el mensaje y no vuelve a armar el temporizador', () => {
  const h = uiHarness(); h.render(); const cleanup = h.effects[0]() as () => void
  h.render('DashboardReadySignal'); h.effects[1]()
  const ready = h.render(); assert.equal(ready.props['aria-busy'], false); assert.equal(ready.props.children[0], false)
  cleanup(); assert.equal(h.effects[2](), undefined); assert.equal(h.timers.size, 0); assert.equal(h.reloads(), 0)
})
test('reintento es sólo GET manual de la URL actual, se bloquea doble clic y no hay enlace envolviendo botón KPI', () => {
  const h = uiHarness(); const button = h.render('DashboardRetry')
  assert.equal(h.reloads(), 0); button.props.onClick(); button.props.onClick(); assert.equal(h.reloads(), 1)
  assert.equal(h.render('DashboardRetry').props.disabled, true)
  assert.match(h.source, /window\.location\.reload\(\)/)
  const view = readFileSync('components/admin/dashboard/DashboardView.tsx', 'utf8')
  assert.match(view, /if \(kpi\.retry\) return <div className="kpi dashboard-kpi">\{content\}<DashboardRetry \/><\/div>/)
  assert.equal((view.match(/prefetch=\{false\}/g) || []).length, 4)
})
test('boundary sigue después de auth y selector; cinco gates de estado y DTO sin función de lectura al cliente', () => {
  const page = readFileSync('app/admin/page.tsx', 'utf8')
  assert.ok(page.indexOf("await requireAuth('admin')") < page.indexOf('await prepareDashboardForSession'))
  assert.ok(page.indexOf('await prepareDashboardForSession') < page.indexOf('<Suspense'))
  assert.match(page, /panelStatusStagingEnabled\(\) && model\.owner && model\.role === 'superadmin' && !model\.acting && !model\.previewingPerson/)
  assert.match(page, /return <DashboardLoadState><Suspense fallback=\{null\}>/)
  assert.doesNotMatch(page, /fallback=\{<DashboardLoadState/)
  assert.match(page, /<DashboardReadySignal>\{await DashboardReady\(\{ prepared \}\)\}<\/DashboardReadySignal>/)
  const server = readFileSync('lib/area4/dashboard-server.ts', 'utf8')
  assert.match(server, /process\.env\.VERCEL_ENV === 'preview'/)
  assert.match(server, /process\.env\.VERCEL_ENV !== 'production' && process\.env\.VERCEL_GIT_COMMIT_REF === 'staging'/)
  assert.match(server, /console\.info\('\[dashboard-reader\]', JSON\.stringify\(metric\)\)/)
  assert.doesNotMatch(server, /console\.(info|log|error)\([^\n]*(principal|session|name|viewerId|error)/)
})
