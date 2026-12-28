import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { APPROVED_ROLES, ROLE_ENUM } from '../lib/area4/approved-roles'
import { dashboardPreview } from '../lib/area4/dashboard-model'
import { area4RegisteredSurface } from '../lib/area4/section-registry'
import { M2_DASHBOARD_SOURCES } from '../lib/m2/dashboard-summary-types'
import type { DashboardModel } from '../lib/area4/dashboard-contract'
import type { M2DashboardSummaryRecalculation } from '../lib/m2/dashboard-summary-producer'

// Real client, preview/registry and view. Hooks/Next/action IO are synthetic; no browser, SQL or auth.
const file = 'components/admin/DashboardClient.tsx'
const source = readFileSync(file, 'utf8')
const viewSource = readFileSync('components/admin/dashboard/DashboardView.tsx', 'utf8')
function fixture(overrides: Partial<DashboardModel> = {}): DashboardModel {
  return { version: 1, role: 'superadmin', roleLabel: 'Dirección', userName: 'Owner sintético', greeting: 'Hola',
    dateLabel: '28 de diciembre de 2026', month: '2026-12', owner: true, acting: false, actorId: 3, viewerId: 3,
    summaryMode: true, summaryUpdatedAt: '2026-12-28T11:12:00.000Z', canRecalculateSummary: true,
    notice: 'Aviso sintético conservado', permissionText: 'Permisos vivos',
    kpis: [{ id: 'clientes', sectionKey: 'clientes', label: 'Clientes', value: '789', sub: 'Owner dato sintético', href: '/admin/clientes?modo=sintetico#kpi' },
      { id: 'denegado', sectionKey: 'facturacion', label: 'Dato denegado', value: '678', sub: 'Denegado', href: '/admin/facturacion' }],
    columns: [[{ id: 'client-block', sectionKey: 'clientes', title: 'Clientes sintéticos', help: 'Resumen sintético', state: 'ready', href: '/admin/clientes',
      rows: [{ badge: '1', title: 'Fila sintética permitida', detail: 'Detalle sintético', action: 'Abrir', href: '/admin/clientes?modo=sintetico#detalle' },
        { badge: '2', title: 'Fila no registrada', detail: 'No debe aparecer', href: '/admin/no-existe-sintetico' }] }]],
    ...overrides }
}
function response(state: M2DashboardSummaryRecalculation['state'] = 'ready'): M2DashboardSummaryRecalculation {
  return { state, counts: Object.fromEntries(M2_DASHBOARD_SOURCES.map(source => [source, { ready: 1, error: 0 }])) as M2DashboardSummaryRecalculation['counts'],
    updatedAt: state === 'ready' ? '2026-12-28T12:30:00.000Z' : null,
    equivalence: { checked: 6, matched: 6, differences: [] }, elapsedMs: 200 }
}
function elements(node: any): React.ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!React.isValidElement<any>(node)) return []
  return [node, ...elements(node.props.children), ...elements(node.props.controls)]
}
function text(node: any): string {
  if (Array.isArray(node)) return node.map(text).join('')
  if (React.isValidElement<any>(node)) return text(node.props.children)
  return typeof node === 'string' || typeof node === 'number' ? String(node) : ''
}
function compile(code: string, imports: Record<string, unknown>) {
  const exports: any = {}
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText
  runInNewContext(js, { exports, React, Date, Intl, console, require: (name: string) => {
    if (!(name in imports)) throw new Error(`UNEXPECTED_SYNTHETIC_IMPORT:${name}`)
    const imported = imports[name]
    return typeof imported === 'function' ? imported() : imported
  } }, { filename: file })
  return exports
}
function harness(model = fixture(), overrides: Record<string, unknown> = {}, action: () => Promise<M2DashboardSummaryRecalculation> = async () => response()) {
  const calls = { actionImports: 0, actions: 0, refreshes: 0, replace: [] as unknown[][], links: [] as { href: string; prefetch: unknown }[] }
  const io = { role: { isArea4Owner: true, realRole: 'SUPER_ADMIN', effectiveRole: 'SUPER_ADMIN', effectiveUserId: 3, isViewingAs: false,
    hasAccess: (section: string) => section !== 'facturacion', hasSurfaceAccess: (path: string) => !path.startsWith('/admin/facturacion'), ...overrides }, pending: false }
  const slots: any[] = [], effects: { deps: unknown[] }[] = []
  let cursor = 0, effectCursor = 0, queuedEffects: (() => void)[] = []
  const hooks = { ...React,
    useState: (initial: any) => {
      const index = cursor++
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      return [slots[index], (next: any) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next }]
    },
    useRef: (initial: any) => { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index] },
    useEffect: (effect: () => void, deps: unknown[]) => {
      const index = effectCursor++, previous = effects[index]
      if (!previous || previous.deps.some((dep, i) => !Object.is(dep, deps[i]))) queuedEffects.push(effect)
      effects[index] = { deps }
    },
    useTransition: () => [io.pending, (fn: () => void) => fn()],
  }
  const view = compile(viewSource, {
    'next/link': { __esModule: true, default: ({ href, prefetch, children, ...props }: any) => {
      calls.links.push({ href, prefetch }); return React.createElement('a', { href, ...props }, children)
    } },
    '@/components/io-ui/kit': { IoShell: ({ children }: any) => React.createElement('section', null, children),
      Panel: ({ title, children }: any) => React.createElement('section', null, React.createElement('h2', null, title), children) },
    './DashboardLoadState': { DashboardRetry: () => React.createElement('button', null, 'Reintentar') },
    './dashboard.css': {},
  }).DashboardView
  const client = compile(source, {
    react: hooks, 'next/navigation': { useRouter: () => ({ refresh: () => calls.refreshes++, replace: (...args: unknown[]) => calls.replace.push(args) }) },
    './RoleContext': { useRole: () => io.role }, './dashboard/DashboardView': { DashboardView: view },
    '@/lib/area4/approved-roles': { APPROVED_ROLES, ROLE_ENUM }, '@/lib/area4/dashboard-model': { dashboardPreview },
    '@/lib/area4/section-registry': { area4RegisteredSurface },
    '@/app/admin/m2-dashboard-actions': () => {
      calls.actionImports++
      return { recalculateM2DashboardAction: async (...args: unknown[]) => { assert.deepEqual(args, []); calls.actions++; return action() } }
    },
  }).default
  let tree: any
  const render = (nextModel = model) => {
    model = nextModel; cursor = 0; effectCursor = 0; queuedEffects = []
    tree = client({ model }); queuedEffects.forEach(effect => effect()); return tree
  }
  const button = (label = 'Recalcular ahora') => elements(tree).find(element => element.type === 'button' && text(element) === label)
  const html = () => { calls.links.length = 0; return renderToStaticMarkup(tree) }
  const visible = () => elements(tree).find(element => element.type === view)!.props.model as DashboardModel
  render()
  return { render, button, html, visible, calls, io, get tree() { return tree } }
}
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }

test('hora real de Europe/Madrid, aviso y enlaces originales conservados; sin carga inicial de acción', () => {
  const model = fixture(), before = JSON.stringify(model), h = harness(model)
  assert.match(h.html(), /Actualizado a las 12:12/)
  assert.match(h.html(), /Aviso sintético conservado/); assert.ok(h.button()); assert.equal(h.calls.actionImports, 0)
  assert.equal(JSON.stringify(model), before)
  assert.deepEqual(h.calls.links.map(link => link.href), ['/admin/clientes?modo=sintetico#kpi', '/admin/clientes', '/admin/clientes?modo=sintetico#detalle'])
  assert.equal(h.calls.links.every(link => link.prefetch === false), true)
  assert.doesNotMatch(h.html(), /Dato denegado|Fila no registrada|no-existe-sintetico/)
})
for (const [stamp, expected] of [
  ['2026-07-10T11:12:00.000Z', '13:12'], ['2026-12-27T23:00:00.000Z', '00:00'],
  ['2026-12-28T11:12:00.000Z', '12:12'],
] as const) test(`hora ${stamp}: Madrid ${expected}, sin reloj actual`, () => {
  const h = harness(fixture({ summaryUpdatedAt: stamp }))
  assert.match(h.html(), new RegExp(`Actualizado a las ${expected}`))
})
for (const stamp of [null, undefined, '', 'no-fecha']) test(`fecha ausente o inválida ${String(stamp)} no se inventa`, () => {
  const h = harness(fixture({ summaryUpdatedAt: stamp }))
  assert.match(h.html(), /Resumen pendiente de calcular/); assert.doesNotMatch(h.html(), /Actualizado a las/)
})
test('fuera de summaryMode no hay estado ni botón ni acción', () => {
  const h = harness(fixture({ summaryMode: false }))
  assert.equal(h.button(), undefined); assert.doesNotMatch(h.html(), /Resumen precalculado|Resumen pendiente|Actualizado a las/)
  assert.equal(h.calls.actionImports, 0)
})
for (const [name, model, role] of [
  ['sin autorización del servidor', { canRecalculateSummary: false }, {}],
  ['sin owner del modelo', { owner: false }, {}], ['sin owner real del contexto', {}, { isArea4Owner: false }],
  ['rol real ajeno', {}, { realRole: 'GERENTE' }], ['actuación real', {}, { isViewingAs: true }],
  ['actor efectivo cambiado', {}, { effectiveUserId: 904, effectiveRole: 'VENTAS' }],
  ['modelo actuando', { acting: true }, {}], ['vista de persona', { previewingPerson: true }, {}],
  ['rol seleccionado no Dirección', { role: 'comercial' }, {}],
] as const) test(`${name}: nunca muestra ni importa recálculo`, () => {
  const h = harness(fixture(model), role)
  assert.equal(h.button(), undefined); assert.equal(h.calls.actionImports, 0); assert.equal(h.calls.actions, 0)
})
test('cambiar a otro rol conserva RoleContext y muestra datos neutros sin hora del propietario', () => {
  const h = harness(), contextBefore = { ...h.io.role }
  const commercial = h.button('Comercial')!; commercial.props.onClick(); h.render()
  assert.deepEqual(h.io.role, contextBefore); assert.equal(h.button(), undefined)
  assert.equal(h.visible().role, 'comercial'); assert.equal(h.visible().userName, 'Vista del rol')
  assert.ok(h.visible().kpis.every(kpi => kpi.value === 'sin dato' && !kpi.href))
  assert.doesNotMatch(h.html(), /Owner dato sintético|Actualizado a las/)
  assert.equal(h.calls.actionImports, 0)
})
test('sourceChanged sigue usando preview neutro y filtros vivos, sin datos/fecha del owner', () => {
  const h = harness(); h.io.role.effectiveUserId = 904; h.io.role.effectiveRole = 'VENTAS'; h.render()
  assert.equal(h.button(), undefined); assert.equal(h.visible().userName, 'Vista del rol')
  assert.doesNotMatch(h.html(), /Owner dato sintético|Actualizado a las/)
  assert.equal(h.calls.actions, 0)
})
test('vista real de persona respeta datos sin filtrar por ACL del owner y no habilita al pulsar Dirección', () => {
  const model = fixture({ role: 'comercial', actorId: 904, previewingPerson: true,
    kpis: [{ id: 'person-kpi', sectionKey: 'clientes', label: 'Persona', value: '23', sub: 'Persona sintética' }],
    columns: [], people: [{ id: 904, name: 'Persona sintética', role: 'comercial' }] })
  const h = harness(model, { hasAccess: () => false, hasSurfaceAccess: () => false })
  assert.equal(h.visible().kpis[0].value, '23'); assert.equal(h.button(), undefined)
  h.button('Dirección')!.props.onClick(); h.render()
  assert.equal(h.button(), undefined); assert.deepEqual(JSON.parse(JSON.stringify(h.calls.replace)), [['/admin', { scroll: false }]])
  assert.equal(h.calls.actionImports, 0)
})
test('filtros por superficie viva eliminan KPI y bloque, sin mutar permisos ni href', () => {
  const model = fixture(), before = JSON.stringify(model)
  const h = harness(model, { hasSurfaceAccess: () => false })
  assert.equal(h.visible().kpis.length, 0); assert.equal(h.visible().columns.flat().length, 0)
  h.html(); assert.deepEqual(h.calls.links, []); assert.equal(JSON.stringify(model), before)
})
for (const [state, expected, alert] of [
  ['ready', /Resumen recalculado y comprobado\./, false], ['error', /fuentes no disponibles/, true],
  ['pending', /fuentes cambiaron durante el cálculo/, false], ['busy', /No se ha iniciado otro/, false],
  ['forbidden', /No tienes permiso/, true],
] as const) test(`click ${state}: carga perezosa, mensaje honesto y refresh sin fecha optimista`, async () => {
  const h = harness(fixture(), {}, async () => response(state))
  assert.equal(h.calls.actionImports, 0)
  await h.button()!.props.onClick(); h.render()
  assert.equal(h.calls.actionImports, 1); assert.equal(h.calls.actions, 1); assert.equal(h.calls.refreshes, 1)
  assert.match(h.html(), expected); assert.match(h.html(), /Actualizado a las 12:12/)
  assert.doesNotMatch(h.html(), /Actualizado a las 13:30/)
  assert.ok(elements(h.tree).some(element => element.props.role === (alert ? 'alert' : 'status') && expected.test(text(element))))
})
for (const mutation of ['differences', 'matched', 'unchecked', 'source-error'] as const) test(`ready falso ${mutation}: no anuncia éxito`, async () => {
  const result = response()
  if (mutation === 'differences') result.equivalence.differences = ['crm']
  if (mutation === 'matched') result.equivalence.matched = 5
  if (mutation === 'unchecked') result.equivalence = { checked: 0, matched: 0, differences: [] }
  if (mutation === 'source-error') result.counts.crm.error = 1
  const h = harness(fixture(), {}, async () => result)
  await h.button()!.props.onClick(); h.render()
  assert.match(h.html(), /No se pudo comprobar la equivalencia/); assert.doesNotMatch(h.html(), /Resumen recalculado y comprobado/)
  assert.equal(h.calls.refreshes, 1)
})
test('doble click incluso antes de rerender: una sola acción, botón bloqueado y sin reintento automático', async () => {
  let resolve!: (result: M2DashboardSummaryRecalculation) => void
  const result = new Promise<M2DashboardSummaryRecalculation>(done => { resolve = done })
  const h = harness(fixture(), {}, () => result), originalButton = h.button()!
  const first = originalButton.props.onClick(), second = originalButton.props.onClick()
  await second; await flush(); h.render()
  assert.equal(h.calls.actionImports, 1); assert.equal(h.calls.actions, 1); assert.equal(h.calls.refreshes, 0)
  assert.equal(h.button()!.props.disabled, true); assert.match(h.html(), /Recalculando resumen/)
  resolve(response('busy')); await first; h.render(); await flush()
  assert.equal(h.calls.actions, 1); assert.equal(h.calls.refreshes, 1); assert.equal(h.button()!.props.disabled, false)
  assert.match(h.html(), /No se ha iniciado otro/)
})
test('navegación pending deshabilita click sin importar acción', async () => {
  const h = harness(); h.io.pending = true; h.render()
  assert.equal(h.button()!.props.disabled, true); await h.button()!.props.onClick()
  assert.equal(h.calls.actionImports, 0); assert.equal(h.calls.refreshes, 0)
})
test('error de transporte: no expone excepción ni PII, desbloquea y refresca', async () => {
  const h = harness(fixture(), {}, async () => { throw new Error('SYNTHETIC_PRIVATE_FAILURE_fixture@example.invalid') })
  await h.button()!.props.onClick(); h.render()
  assert.match(h.html(), /fuentes o el servicio no están disponibles/)
  assert.doesNotMatch(h.html(), /PRIVATE_FAILURE|fixture@example/)
  assert.equal(h.button()!.props.disabled, false); assert.equal(h.calls.refreshes, 1)
})
test('respuesta tardía tras cambiar actor: no muestra éxito ni restaura controles del propietario', async () => {
  let resolve!: (result: M2DashboardSummaryRecalculation) => void
  const result = new Promise<M2DashboardSummaryRecalculation>(done => { resolve = done })
  const h = harness(fixture(), {}, () => result), click = h.button()!.props.onClick()
  await flush(); h.io.role.effectiveUserId = 904; h.io.role.effectiveRole = 'VENTAS'; h.render()
  resolve(response()); await click; h.render()
  assert.equal(h.button(), undefined); assert.doesNotMatch(h.html(), /Resumen recalculado y comprobado|Owner dato sintético/)
  assert.equal(h.calls.refreshes, 1)
})
test('cliente conserva contexto, selector y cuatro sitios prefetch false de la vista sin nuevas dependencias iniciales del motor', () => {
  assert.match(source, /await import\('@\/app\/admin\/m2-dashboard-actions'\)/)
  assert.doesNotMatch(source, /import .* from ['"]@\/app\/admin\/m2-dashboard-actions|setViewAsRole|setViewAsUser|\/actuar-como|router\.prefetch|recalculateM2DashboardSummary/)
  assert.match(source, /dashboardPersona=/)
  assert.equal((viewSource.match(/prefetch=\{false\}/g) || []).length, 4)
  assert.doesNotMatch(viewSource, /prefetch=\{true\}/)
})
