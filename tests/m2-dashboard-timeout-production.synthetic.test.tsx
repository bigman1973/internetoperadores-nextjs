import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { loadDashboardModel, dashboardPreview, type DashboardContext, type DashboardReaders } from '../lib/area4/dashboard-model'
import { DASHBOARD_READER_TIMEOUT_MS, type DashboardReaderBudget } from '../lib/area4/dashboard-reader-budget'
import * as approvedRoles from '../lib/area4/approved-roles'
import * as registry from '../lib/area4/section-registry'
import { panelStatusStagingEnabled } from '../lib/estado-panel/access'

// Sólo relojes/DTOs sintéticos e imports cerrados: no SQL, sesión real, HTTP,
// Flight, hidratación React, build, credenciales ni medición de producción. PR81 excluido.
process.env.AREA4_OWNER_USER_ID = '3'
const flush = async () => { for (let n = 0; n < 12; n++) await Promise.resolve() }
const plain = (value: unknown) => JSON.parse(JSON.stringify(value))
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
    rentabilidad: async () => [{ month: '2026-11', value: null, provisional: true }], decisions: async () => [],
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
  assert.equal(margin.state, 'unavailable'); assert.equal(margin.message, 'Sin dato. No se ha podido comprobar la fuente.')
  assert.equal(margin.retry, undefined); assert.equal(margin.points, undefined)
  assert.equal(m.kpis.find(k => k.id === 'margen-ultimo')?.value, 'sin dato')
  const before = JSON.stringify(m); resolve(await readers().finance()); await flush(); assert.equal(JSON.stringify(m), before)
})
test('decisiones fallidas no se presentan como ausencia comprobada de decisiones', async () => {
  const r = readers(); r.decisions = async () => { throw new Error('FAILED') }
  const m = await loadDashboardModel(context(), r, { timeoutMs: 8000 })
  const b = m.columns.flat().find(b => b.id === 'decisiones')!
  assert.equal(b.state, 'unavailable'); assert.equal(b.message, 'Sin dato, reintentar'); assert.equal(b.retry, true)
})
test('presupuesto conserva DTO completo en éxito y el margen nativo sin valor no es error de lectura', async () => {
  const a = await loadDashboardModel(context(), readers()), b = await loadDashboardModel(context(), readers(), { timeoutMs: 8000 })
  assert.deepEqual(b, a)
  assert.deepEqual(await readers().rentabilidad(), [{ month: '2026-11', value: null, provisional: true }])
  const margin = b.columns.flat().find(b => b.id === 'margen')!
  assert.equal(margin.message, 'Sin dato. No se ha podido comprobar la fuente.'); assert.equal(margin.retry, undefined)
  assert.doesNotMatch(JSON.stringify(b), /Pendiente de actualizar|durableRentabilidad/)
})
test('con timeout: revocación y actuación siguen excluyendo lectores privados; preview sigue sin datos', async () => {
  const r = readers(); let calls = 0
  for (const key of Object.keys(r)) (r as any)[key] = async () => { calls++; throw new Error('MUST_NOT_RUN') }
  const denied = context(); denied.owner = false; denied.canRead = () => false
  const m = await loadDashboardModel(denied, r, { timeoutMs: 8000 })
  assert.equal(calls, 0); assert.deepEqual(m.kpis, []); assert.deepEqual(m.columns.flat(), [])
  const acting = context(); acting.acting = true
  const allowed = readers(); allowed.rentabilidad = async () => { throw new Error('PRIVATE_CALLED') }
  allowed.decisions = async () => { throw new Error('PRIVATE_CALLED') }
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
test('boundary sigue después de auth, home y selector; cinco gates Main y DTO sin función de lectura al cliente', () => {
  const page = readFileSync('app/admin/page.tsx', 'utf8')
  assert.ok(page.indexOf("await requireAuth('admin')") < page.indexOf('await readProductionHomeForSession'))
  assert.ok(page.indexOf('await readProductionHomeForSession') < page.indexOf('await prepareDashboardForSession'))
  assert.ok(page.indexOf('await prepareDashboardForSession') < page.indexOf('<Suspense'))
  assert.match(page, /if \(home\.kind === 'denied'\) return <section role="alert">\{DRAXTON_PAGE_DENIED\}<\/section>/)
  assert.match(page, /if \(home\.kind === 'redirect'\) redirect\(home\.path\)/)
  assert.match(page, /if \(home\.kind === 'home'\) return <ProductionHome items=\{home\.items\} \/>/)
  assert.match(page, /panelStatusStagingEnabled\(\) && model\.owner && model\.role === 'superadmin' && !model\.acting && !model\.previewingPerson/)
  assert.match(page, /panelStatusStagingEnabled\(\) && prepared\.canStream/)
  assert.match(page, /return <DashboardLoadState><Suspense fallback=\{null\}>/)
  assert.doesNotMatch(page, /fallback=\{<DashboardLoadState/)
  assert.match(page, /<DashboardReadySignal>\{await DashboardReady\(\{ prepared \}\)\}<\/DashboardReadySignal>/)
  assert.match(page, /<DashboardStatusClient model=\{model\} \/>/)
  assert.match(page, /<DashboardClient model=\{model\} \/>/)
  const server = readFileSync('lib/area4/dashboard-server.ts', 'utf8')
  assert.match(server, /import \{ panelStatusStagingEnabled \} from '@\/lib\/estado-panel\/access'/)
  assert.match(server, /readers, panelStatusStagingEnabled\(\) \? \{\s*timeoutMs: DASHBOARD_READER_TIMEOUT_MS,\s*onMetric: metric => console\.info\('\[dashboard-reader\]', JSON\.stringify\(metric\)\),\s*\} : undefined\)/)
  assert.doesNotMatch(server, /process\.env\.VERCEL|function dashboardReaderBudget|durableRentabilidad|durableStage/)
  assert.match(server, /console\.info\('\[dashboard-reader\]', JSON\.stringify\(metric\)\)/)
  assert.doesNotMatch(server, /console\.(info|log|error)\([^\n]*(principal|session|name|viewerId|error)/)
})

const baselineFiles = new Map<string, string>()
// Authentic Main source captured from 79a0781a before this candidate, never from
// the new HEAD. Missing/corrupt fixtures fail closed; no Git/network fallback.
function baseline(path: string): string {
  if (!baselineFiles.size) {
    const original = JSON.parse(gunzipSync(readFileSync('scripts/fixtures/m2-dashboard-main-79a0781a.json.gz')).toString('utf8'))
    assert.equal(original.sourceCommit, '79a0781a545bc3bab05aca5a998acec151830574')
    for (const [name, text] of Object.entries(original.files)) {
      assert.equal(typeof text, 'string')
      baselineFiles.set(name, text as string)
    }
  }
  assert(baselineFiles.has(path), `Original Main source absent: ${path}`)
  return baselineFiles.get(path)!
}
function executeClosed(source: string, imports: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  const module = { exports: {} as any }, importsUsed: string[] = []
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  runInNewContext(js, { module, exports: module.exports, Date, Intl, ...globals, require: (name: string) => {
    importsUsed.push(name)
    if (!Object.hasOwn(imports, name)) throw new Error(`CLOSED_IMPORT:${name}`)
    return imports[name]
  } }, { timeout: 1000 })
  return { exports: module.exports, js, importsUsed }
}
function richReaders(trace: string[]) {
  const data = {
    finance: { points: [{ month: '2026-10', value: 4500.25 }, { month: '2026-11', value: null, provisional: true }], yearTotal: 4500.25, monthTotal: null, invoiceCount: 2, monthCount: 1, confirmed: 0, pendingReal: 12, withoutStatement: null, revisionCount: 1, cutoff: '2026-11-24' },
    clients: { total: 4, empresas: 3, particulares: 1 }, contracts: { total: 5, tarifas: null },
    crm: { kpis: { leadsAbiertos: 3, leadsSinContactar: 2, reunionesSemana: 1, ganadosMes: 0 },
      reunionesHoy: [{ hora: '12:30', quien: 'Contacto sintético', que: 'Reunión guardada', contactoId: 'synthetic-contact' }],
      tareas: [{ grupo: 'VENCIDA', titulo: 'Tarea guardada', detalle: 'Detalle sintético', contactoId: 'synthetic-contact' }, { grupo: 'SEMANA', titulo: 'No para hoy', detalle: 'No mostrar', contactoId: 'synthetic-contact' }],
      pipelines: [{ id: 'synthetic-pipeline', nombre: 'Pipeline sintético', total: 3, etapas: [{ nombre: 'Abierto', n: 3 }] }] },
    rentabilidad: [{ month: '2026-10', value: 18.4, provisional: true, reliability: 93 }, { month: '2026-11', value: null, provisional: true, reliability: null }],
    decisions: [
      { badge: 'Revisar', tone: 'w', title: 'Permitida', detail: 'Fuente nativa', href: '/admin/facturacion', action: 'Abrir' },
      { badge: 'Revisar', title: 'Conciliación', detail: 'Requiere V propio', href: '/admin/finanzas/conciliar', action: 'Ver' },
      { badge: 'No', title: 'Fuera de registro', detail: 'No publicar URL', href: '/synthetic-unregistered', action: 'Abrir' },
      { badge: 'Nota', title: 'Sin enlace', detail: 'Conservar fila nativa' },
    ],
  }
  const r = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, async () => { trace.push(key); return value }])) as unknown as DashboardReaders
  return { r, data, before: JSON.stringify(data) }
}
test('equivalencia completa budget/no-budget: puntos null/provisional, filas y mensaje Main permanecen intactos', async () => {
  const traceA: string[] = [], traceB: string[] = [], a = richReaders(traceA), b = richReaders(traceB), metrics: any[] = []
  const native = await loadDashboardModel(context(), a.r)
  const budgeted = await loadDashboardModel(context(), b.r, { timeoutMs: 8000, onMetric: m => metrics.push(m) })
  assert.deepEqual(budgeted, native); assert.deepEqual(traceB, traceA)
  assert.deepEqual([...traceB].sort(), ['clients', 'contracts', 'crm', 'decisions', 'finance', 'rentabilidad'])
  assert.equal(new Set(traceB).size, traceB.length)
  const margin = budgeted.columns.flat().find(b => b.id === 'margen')!
  assert.equal(margin.state, 'ready'); assert.deepEqual(margin.points, b.data.rentabilidad)
  assert.equal(margin.message, 'Fuente: último informe preparado de Rentabilidad; no se recalcula ni se confirma nada.')
  assert.equal(margin.retry, undefined); assert.equal(margin.points?.[1].value, null); assert.equal(margin.points?.[1].provisional, true)
  assert.deepEqual(budgeted.columns.flat().find(b => b.id === 'facturado')?.points, b.data.finance.points)
  assert.equal(budgeted.kpis.find(k => k.id === 'facturado-mes')?.value, 'sin dato')
  assert.equal(budgeted.kpis.find(k => k.id === 'cobro')?.value, '0 €')
  assert.match(budgeted.kpis.find(k => k.id === 'margen-ultimo')!.sub, /2026-10 · provisional · fiabilidad 93 %/)
  assert.deepEqual(budgeted.columns.flat().find(b => b.id === 'decisiones')?.rows?.map(r => r.title), ['Permitida', 'Conciliación', 'Sin enlace'])
  assert.deepEqual(metrics.map(m => m.reader).sort(), [...traceB].sort()); assert.equal(metrics.every(m => m.status === 'ready'), true)
  for (const metric of metrics) assert.deepEqual(Object.keys(metric).sort(), ['elapsedMs', 'reader', 'status'])
  assert.equal(JSON.stringify(a.data), a.before); assert.equal(JSON.stringify(b.data), b.before)
})
test('BASE Main original 79a0781a: DTO entero, trazas nativas y filtros de fuente equivalentes sin presupuesto y con éxito', async () => {
  const original = executeClosed(baseline('lib/area4/dashboard-model.ts'), { './approved-roles': approvedRoles, './section-registry': registry })
  assert.deepEqual(original.importsUsed, ['./approved-roles', './section-registry'])
  assert.doesNotMatch(original.js, /require\(["'](?:\.\/users-contract|\.\/policy|\.\/dashboard-contract|\.\.\/area1-crm-resumen)["']\)/)
  const scenarios: { label: string; change: (c: DashboardContext) => void; forbidden?: string[] }[] = [
    { label: 'owner', change: () => {} },
    { label: 'actuación', change: c => { c.acting = true }, forbidden: ['rentabilidad', 'decisions'] },
    { label: 'revocación completa', change: c => { c.owner = false; c.canRead = () => false }, forbidden: ['finance', 'clients', 'contracts', 'crm', 'rentabilidad', 'decisions'] },
    { label: 'comercial con grants globales', change: c => { c.owner = false; c.principal.rol = 'VENTAS' }, forbidden: ['finance', 'clients', 'contracts', 'rentabilidad', 'decisions'] },
    { label: 'gerente', change: c => { c.owner = false; c.principal.rol = 'GERENTE' }, forbidden: ['rentabilidad', 'decisions'] },
    { label: 'contabilidad', change: c => { c.owner = false; c.principal.rol = 'CONTABILIDAD' }, forbidden: ['rentabilidad', 'decisions'] },
    { label: 'técnico por perfil', change: c => { c.owner = false; c.principal.rol = 'VISOR'; c.profile = 'Técnico Draxton' }, forbidden: ['finance', 'clients', 'contracts', 'rentabilidad', 'decisions'] },
    { label: 'empleado por perfil', change: c => { c.owner = false; c.principal.rol = 'VISOR'; c.profile = 'Empleado' }, forbidden: ['finance', 'clients', 'contracts', 'rentabilidad', 'decisions'] },
    { label: 'fuentes facturación y conciliación revocadas', change: c => { c.canRead = key => key !== 'facturacion' && key !== 'conciliacion' }, forbidden: ['finance'] },
    { label: 'fuente CRM contactos revocada', change: c => { c.canRead = key => key !== 'crm.contactos' }, forbidden: ['crm'] },
    { label: 'drill-down conciliación revocado', change: c => { c.canRead = (_key, path) => path !== '/admin/finanzas/conciliar' } },
  ]
  for (const scenario of scenarios) {
    const run = async (load: typeof loadDashboardModel, budget?: DashboardReaderBudget) => {
      const c = context(); scenario.change(c)
      const acl: string[] = [], calls: string[] = [], r = richReaders(calls), permit = c.canRead
      c.canRead = (key, path) => { acl.push(`${key}:${path}`); return permit(key, path) }
      const model = await load(c, r.r, budget)
      assert.equal(JSON.stringify(r.data), r.before, scenario.label)
      return { model: plain(model), acl, calls }
    }
    const expected = await run(original.exports.loadDashboardModel)
    const native = await run(loadDashboardModel), budgeted = await run(loadDashboardModel, { timeoutMs: 8000 })
    assert.deepEqual(native, expected, `${scenario.label}: sin presupuesto frente a BASE`)
    assert.deepEqual(budgeted, expected, `${scenario.label}: éxito con presupuesto frente a BASE`)
    assert.equal(new Set(native.calls).size, native.calls.length, scenario.label)
    for (const key of scenario.forbidden ?? []) assert.equal(native.calls.includes(key), false, `${scenario.label}:${key}`)
    if (scenario.label === 'drill-down conciliación revocado') {
      assert.equal(native.model.columns.flat().some((b: any) => b.rows?.some((r: any) => r.href === '/admin/finanzas/conciliar')), false)
      assert.ok(native.model.columns.flat().find((b: any) => b.id === 'decisiones').rows.some((r: any) => r.title === 'Sin enlace'))
    }
  }
  // Fuera del gate se conserva incluso el comportamiento BASE de errores nativos;
  // con presupuesto el cambio explícito es señalar unknown/retry, probado arriba.
  for (const failedKey of ['finance', 'rentabilidad', 'decisions'] as const) {
    const run = async (load: typeof loadDashboardModel) => {
      const trace: string[] = [], r = readers()
      r[failedKey] = async () => { trace.push(failedKey); throw new Error('BASE_SYNTHETIC_ERROR') }
      return { model: plain(await load(context(), r)), trace }
    }
    assert.deepEqual(await run(loadDashboardModel), await run(original.exports.loadDashboardModel), failedKey)
  }
})
function alias(source: string, name: string): ts.TypeAliasDeclaration {
  const tree = ts.createSourceFile('synthetic.ts', source, ts.ScriptTarget.Latest, true)
  const result = tree.statements.find(s => ts.isTypeAliasDeclaration(s) && s.name.text === name)
  assert.ok(result && ts.isTypeAliasDeclaration(result), `Declaración nativa ausente: ${name}`)
  return result as ts.TypeAliasDeclaration
}
function readerDeclarations(source: string) {
  const tree = ts.createSourceFile('server.ts', source, ts.ScriptTarget.Latest, true), found: ts.ObjectLiteralExpression[] = []
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'readers' && node.initializer && ts.isObjectLiteralExpression(node.initializer)) found.push(node.initializer)
    ts.forEachChild(node, visit)
  }
  visit(tree); assert.equal(found.length, 1)
  return Object.fromEntries(found[0].properties.map(p => [p.name!.getText(tree), p.getText(tree)]))
}
test('contratos Native intactos contra Main original: seis lectores originales, data y DTO sólo añaden retry opcional', () => {
  const model = readFileSync('lib/area4/dashboard-model.ts', 'utf8'), baseModel = baseline('lib/area4/dashboard-model.ts')
  for (const name of ['DashboardContext', 'DashboardFinance', 'DashboardReaders']) assert.equal(alias(model, name).type.getText(), alias(baseModel, name).type.getText(), name)
  assert.match(alias(model, 'DashboardReaders').type.getText(), /rentabilidad: \(\) => Promise<DashboardPoint\[\]>/)
  assert.doesNotMatch(model, /durableRentabilidad|durableStage/)
  assert.match(model, /budget\?: DashboardReaderBudget/)
  const dataType = (source: string) => {
    const tree = ts.createSourceFile('model.ts', source, ts.ScriptTarget.Latest, true), found: string[] = []
    const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'data') found.push(node.type!.getText(tree)); ts.forEachChild(node, visit) }
    visit(tree); assert.equal(found.length, 1); return found[0]
  }
  assert.equal(dataType(model), dataType(baseModel))
  const contract = readFileSync('lib/area4/dashboard-contract.ts', 'utf8'), baseContract = baseline('lib/area4/dashboard-contract.ts')
  for (const name of ['DashboardRow', 'DashboardPoint', 'DashboardCheck', 'DashboardGoal', 'DashboardData', 'DashboardBlock', 'DashboardKpi', 'DashboardPerson', 'DashboardModel']) {
    const current = alias(contract, name).type, previous = alias(baseContract, name).type
    if (!ts.isTypeLiteralNode(current) || !ts.isTypeLiteralNode(previous)) { assert.equal(current.getText(), previous.getText(), name); continue }
    const fields = (node: ts.TypeLiteralNode) => node.members.filter(p => p.name?.getText() !== 'retry').map(p => {
      assert.ok(ts.isPropertySignature(p)); return [p.name!.getText(), Boolean(p.questionToken), p.type!.getText()]
    })
    assert.deepEqual(fields(current), fields(previous), name)
    const retries = current.members.filter(p => p.name?.getText() === 'retry')
    assert.equal(retries.length, ['DashboardData', 'DashboardKpi'].includes(name) ? 1 : 0, name)
    for (const p of retries) { assert.ok(ts.isPropertySignature(p) && p.questionToken); assert.equal(p.type!.getText(), 'boolean') }
  }
  const server = readFileSync('lib/area4/dashboard-server.ts', 'utf8')
  assert.deepEqual(readerDeclarations(server), readerDeclarations(baseline('lib/area4/dashboard-server.ts')))
  assert.deepEqual(Object.keys(readerDeclarations(server)).sort(), ['clients', 'contracts', 'crm', 'decisions', 'finance', 'rentabilidad'])
  const registered = readFileSync('lib/area4/section-registry.ts', 'utf8')
  assert.equal(alias(registered, 'Area4DashboardReader').type.getText(), alias(baseline('lib/area4/section-registry.ts'), 'Area4DashboardReader').type.getText())
})
function serverGateHarness(env: Record<string, string | undefined>, dto: any) {
  const captures: { readers: DashboardReaders; budget?: DashboardReaderBudget }[] = [], logs: unknown[][] = [], events: string[] = []
  const principal = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] }, session = { user: { id: '3', name: 'Sintético' } }
  const db = new Proxy({ usuarioAdmin: {
    findMany: async () => { events.push('directory'); return [] },
    findUnique: async () => { events.push('profile'); return { perfilAsignado: null } },
  } }, { get: (target, key: string) => { if (!Object.hasOwn(target, key)) throw new Error(`NO_NATIVE_IO:${key}`); return (target as any)[key] } })
  const module = executeClosed(readFileSync('lib/area4/dashboard-server.ts', 'utf8'), {
    '@/lib/prisma': { __esModule: true, default: db },
    'next/navigation': { redirect: (path: string) => { throw new Error(`REDIRECT:${path}`) } },
    '@/lib/admin-permissions-ssr': { readAdminPermissionsSsrWithFallback: async () => { events.push('permissions'); return [] } },
    '@/components/admin/sidebar-access-evaluator': { hasAccess: () => true },
    '@/lib/api-admin-area-read': { checkAdminAreaRead: () => { throw new Error('NO_READER_IO') } },
    './policy': { isArea4Owner: () => true },
    './live-admin': { resolveLiveAdminPrincipal: async () => { events.push('live'); return principal }, readLiveArea4Adoption: async () => false },
    './surface-access': { readArea4SurfacePermissionSeedWithFallback: async () => [] },
    './surface-access-contract': { area4SurfaceSeedAllows: () => false },
    './dashboard-model': { dashboardRole: () => 'comercial', loadDashboardModel: async (_context: DashboardContext, readers: DashboardReaders, budget?: DashboardReaderBudget) => {
      events.push('model'); captures.push({ readers, budget }); return dto
    } },
    './section-registry': registry, './approved-roles': { protectedPersonReason: () => undefined },
    './dashboard-person-preview': { parseDashboardPerson: (value: unknown) => { assert.equal(value, undefined); return null }, selectDashboardPerson: () => null },
    './dashboard-reader-budget': { DASHBOARD_READER_TIMEOUT_MS },
    '@/lib/estado-panel/access': { panelStatusStagingEnabled: () => panelStatusStagingEnabled(env) },
    // This historical harness covers the native path; real summary-mode tests are separate.
    '@/lib/m2/dashboard-summary-access': { m2DashboardSummaryEnabled: () => false, canRecalculateM2Dashboard: () => false },
    '@/lib/m2/dashboard-summary-store': {},
    '@/lib/m2/dashboard-summary-reader': {},
  }, { console: { info: (...values: unknown[]) => logs.push(values) } })
  return { ...module, captures, logs, events, prepare: () => module.exports.prepareDashboardForSession(session, context().now) }
}
test('servidor Main real: presupuesto y telemetría sólo cuando habilita el gate compartido; nunca llama lectores en el arnés', async () => {
  const dto = await loadDashboardModel(context(), readers())
  const cases: [Record<string, string | undefined>, boolean][] = [
    [{ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' }, true],
    [{ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' }, true],
    [{ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'preview' }, false],
    [{ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging' }, false],
    [{ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' }, false],
    [{ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' }, true],
    [{}, false],
  ]
  for (const [env, enabled] of cases) {
    assert.equal(panelStatusStagingEnabled(env), enabled)
    const h = serverGateHarness(env, dto), prepared = await h.prepare()
    assert.equal(prepared.canStream, true); assert.equal(h.captures.length, 0)
    const output = await prepared.read(); assert.equal(h.captures.length, 1)
    assert.deepEqual(Object.keys(h.captures[0].readers).sort(), ['clients', 'contracts', 'crm', 'decisions', 'finance', 'rentabilidad'])
    assert.deepEqual(plain(output), plain({ ...dto, owner: true, viewerId: 3, previewingPerson: false, people: [] }))
    assert.equal(output.kpis, dto.kpis); assert.equal(output.columns, dto.columns); assert.equal(h.logs.length, 0)
    if (enabled) {
      const budget = h.captures[0].budget!
      assert.equal(budget.timeoutMs, 8000); assert.deepEqual(Object.keys(budget).sort(), ['onMetric', 'timeoutMs'])
      budget.onMetric!({ reader: 'finance', elapsedMs: 8000, status: 'timeout' })
      assert.deepEqual(h.logs, [['[dashboard-reader]', '{"reader":"finance","elapsedMs":8000,"status":"timeout"}']])
    } else assert.equal(h.captures[0].budget, undefined)
    assert.equal(h.events.at(-1), 'model'); assert.equal(h.importsUsed.some(name => /rentabilidad\/|finanzas\/|area1-crm/.test(name)), false)
  }
})

function pageHarness(options: { enabled?: boolean; model?: any; canStream?: boolean; home?: any; auth?: Promise<void> } = {}) {
  const events: string[] = [], session = { user: { id: '3' } }, db = Object.freeze({ synthetic: true }), headers = Object.freeze({ synthetic: true })
  const model = options.model ?? { owner: true, role: 'superadmin', acting: false, previewingPerson: false, kpis: [], columns: [] }
  const jsx = (type: unknown, props: unknown) => ({ type, props })
  const module = executeClosed(readFileSync('app/admin/page.tsx', 'utf8'), {
    'react': { Suspense: 'Suspense' }, 'react/jsx-runtime': { jsx, jsxs: jsx },
    '@/lib/middleware/auth': { requireAuth: async (kind: string) => { assert.equal(kind, 'admin'); events.push('auth'); await options.auth; return session } },
    'next/headers': { headers: async () => { events.push('headers'); return headers } },
    'next/navigation': { redirect: (path: string) => { events.push(`redirect:${path}`); throw new Error(`REDIRECT:${path}`) } },
    '@/lib/prisma': { __esModule: true, default: db },
    '@/lib/area4/production-presentation': { productionPresentationOrigin: (value: any) => { assert.equal(value, headers); events.push('origin'); return 'synthetic-origin' } },
    '@/lib/area4/production-home-server': { readProductionHomeForSession: async (database: any, value: any, origin: string) => {
      assert.equal(database, db); assert.equal(value, session); assert.equal(origin, 'synthetic-origin'); events.push('home'); return options.home ?? { kind: 'dashboard' }
    } },
    '@/components/admin/ProtectedRoute': { ProductionHome: 'ProductionHome' },
    '@/lib/area4/draxton-page-contract': { DRAXTON_PAGE_DENIED: 'DENIED_SYNTHETIC' },
    '@/lib/area4/dashboard-server': { prepareDashboardForSession: async (value: any, now: Date, selector: unknown) => {
      assert.equal(value, session); assert.ok(Number.isFinite(now.getTime())); assert.equal(selector, undefined); events.push('prepare')
      return { canStream: options.canStream ?? true, read: async () => { events.push('read'); return model } }
    } },
    '@/components/admin/DashboardClient': { __esModule: true, default: 'DashboardClient' },
    '@/components/admin/estado-panel/DashboardStatusClient': { __esModule: true, default: 'DashboardStatusClient' },
    '@/components/admin/dashboard/DashboardLoadState': { __esModule: true, default: 'DashboardLoadState', DashboardReadySignal: 'DashboardReadySignal' },
    '@/lib/estado-panel/access': { panelStatusStagingEnabled: () => options.enabled ?? true },
  })
  return { events, model, page: (searchParams: Promise<any> = Promise.resolve({})) => module.exports.default({ searchParams }) }
}
test('página Main ejecutada: cinco gates de estado no conceden acceso y el cliente recibe sólo el DTO', async () => {
  const owner = { owner: true, role: 'superadmin', acting: false, previewingPerson: false, kpis: [], columns: [] }
  const cases = [
    { enabled: false, model: owner },
    { model: { ...owner, owner: false } },
    { model: { ...owner, role: 'comercial' } },
    { model: { ...owner, acting: true } },
    { model: { ...owner, previewingPerson: true } },
    { model: owner },
  ]
  for (const [index, options] of cases.entries()) {
    const h = pageHarness({ ...options, canStream: false }), result = await h.page()
    assert.equal(result.type, index === 5 ? 'DashboardStatusClient' : 'DashboardClient')
    assert.deepEqual(Object.keys(result.props), ['model']); assert.equal(result.props.model, h.model)
    assert.deepEqual(h.events, ['auth', 'headers', 'origin', 'home', 'prepare', 'read'])
  }
})
test('página Main ejecutada: auth y selector pendientes no emiten wrapper; resolución usa señal y lectura única', async () => {
  let releaseAuth!: () => void, releaseSelector!: (value: any) => void, settled = false
  const auth = new Promise<void>(resolve => { releaseAuth = resolve }), searchParams = new Promise(resolve => { releaseSelector = resolve })
  const h = pageHarness({ auth }), pending = h.page(searchParams).then((value: any) => { settled = true; return value })
  await flush(); assert.equal(settled, false); assert.deepEqual(h.events, ['auth'])
  releaseAuth(); await flush(); assert.equal(settled, false); assert.deepEqual(h.events, ['auth', 'headers', 'origin', 'home'])
  releaseSelector({}); const shell = await pending
  assert.equal(shell.type, 'DashboardLoadState'); assert.equal(shell.props.children.type, 'Suspense'); assert.equal(shell.props.children.props.fallback, null)
  assert.deepEqual(h.events, ['auth', 'headers', 'origin', 'home', 'prepare'])
  const streamReady = shell.props.children.props.children, result = await streamReady.type(streamReady.props)
  assert.equal(result.type, 'DashboardReadySignal'); assert.equal(result.props.children.type, 'DashboardStatusClient')
  assert.deepEqual(Object.keys(result.props.children.props), ['model']); assert.equal(result.props.children.props.model, h.model)
  assert.deepEqual(h.events, ['auth', 'headers', 'origin', 'home', 'prepare', 'read'])
})
test('página Main ejecutada: home, denial y redirect cortan antes del selector; auth fallida no alcanza home ni lectores', async () => {
  const items = [{ href: '/synthetic-home', label: 'Sintético' }], params = new Promise<any>(() => {})
  const denied = pageHarness({ home: { kind: 'denied' } }), denial = await denied.page(params)
  assert.equal(denial.type, 'section'); assert.equal(denial.props.role, 'alert'); assert.equal(denial.props.children, 'DENIED_SYNTHETIC')
  assert.deepEqual(denied.events, ['auth', 'headers', 'origin', 'home'])
  const home = pageHarness({ home: { kind: 'home', items } }), result = await home.page(params)
  assert.equal(result.type, 'ProductionHome'); assert.equal(result.props.items, items); assert.deepEqual(home.events, denied.events)
  const redirect = pageHarness({ home: { kind: 'redirect', path: '/synthetic-redirect' } })
  await assert.rejects(() => redirect.page(params), /REDIRECT:\/synthetic-redirect$/)
  assert.deepEqual(redirect.events, ['auth', 'headers', 'origin', 'home', 'redirect:/synthetic-redirect'])
  const rejected = pageHarness({ auth: Promise.reject(new Error('AUTH_DENIED_SYNTHETIC')) })
  await assert.rejects(() => rejected.page(), /AUTH_DENIED_SYNTHETIC/); assert.deepEqual(rejected.events, ['auth'])
})
