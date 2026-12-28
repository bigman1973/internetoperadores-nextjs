import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { isArea4Owner } from '../lib/area4/policy'
import { protectedPersonReason } from '../lib/area4/approved-roles'
import { parseDashboardPerson, selectDashboardPerson } from '../lib/area4/dashboard-person-preview'
import { dashboardRole, type DashboardContext, type DashboardReaders } from '../lib/area4/dashboard-model'
import type { DashboardModel } from '../lib/area4/dashboard-contract'
import { hasAccess } from '../components/admin/sidebar-access-evaluator'
import * as registry from '../lib/area4/section-registry'
import * as surfaceContract from '../lib/area4/surface-access-contract'
import * as readerBudget from '../lib/area4/dashboard-reader-budget'
import { panelStatusStagingEnabled } from '../lib/estado-panel/access'

// Adaptador propio: assertions Main originales intactas; sólo dobles explícitos para los imports M2 nuevos.
// Summary deshabilitado para comprobar la ruta Native Main sin modificar su baseline.
// Módulo SSR REAL; dobles explícitos sólo para IO/modelo. No SQL, HTTP, Flight,
// seguridad global, benchmarks ni autoridad persistente probados por esta batería.
const file = resolve('lib/area4/dashboard-server.ts'), source = readFileSync(file, 'utf8')
const now = new Date('2026-12-25T12:00:00Z'), ownerId = 903, personId = 910
const nativeKeys = ['clients', 'contracts', 'crm', 'decisions', 'finance', 'rentabilidad']
const plain = (value: unknown) => JSON.parse(JSON.stringify(value))
const session = (id = ownerId, role = 'SUPER_ADMIN', acting = false): any => ({
  user: { id: String(id), name: 'Nombre de sesión', role, userType: 'admin' },
  ...(acting ? { impersonation: { actorId: ownerId } } : {}),
})
function execute(imports: Record<string, unknown>) {
  const module = { exports: {} as any }
  const js = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  runInNewContext(js, { module, exports: module.exports, Date, Intl, require: (name: string) => {
    if (!Object.hasOwn(imports, name)) throw new Error(`Unexpected import: ${name}`)
    return imports[name]
  } }, { filename: file, timeout: 1000 })
  return module.exports
}
function dto(context: DashboardContext): DashboardModel {
  const block = { id: 'datos', sectionKey: 'crm', title: 'Título', help: 'Ayuda', href: '/admin/crm',
    chart: 'money' as const, rows: [{ badge: 'Pendiente', tone: 'w' as const, title: 'Fila', detail: 'Detalle', href: '/admin/leads', action: 'Abrir' }],
    points: [{ month: '2026-12', value: null, provisional: true, reliability: 80 }],
    checks: [{ label: 'Comprobar', detail: 'Detalle', done: null, href: '/admin/crm' }],
    goals: [{ label: 'Objetivo', current: null, target: 10, unit: '€' }] }
  return { version: 1, role: context.owner ? 'superadmin' : 'comercial', roleLabel: 'Rol sintético',
    userName: context.name, greeting: 'Buenas tardes', dateLabel: '25 de diciembre', month: '2026-12',
    owner: context.owner, acting: context.acting, actorId: context.principal.id,
    notice: 'Sin dato no equivale a cero.', permissionText: 'Permisos vivos de la fuente.',
    kpis: [{ id: 'leads', sectionKey: 'leads', label: 'Leads', value: 'sin dato', sub: 'Pendiente', tone: 'a', href: '/admin/leads' }],
    columns: [[{ ...block, state: 'ready' }, { ...block, id: 'vacío', state: 'empty', message: 'Vacío' }],
      [{ ...block, id: 'sin-dato', state: 'unavailable', message: 'No comprobado' }, { ...block, id: 'futuro', state: 'soon', message: 'Próximamente' }]],
  }
}
function harness() {
  const events: string[] = [], captures: { context: DashboardContext; readers: DashboardReaders }[] = [], models: DashboardModel[] = []
  const snapshots: string[] = []
  const row = (id: number, nombre: string, rol: string) => ({ id, nombre, rol, roles: [], activo: true,
    perfilAsignado: null, permisos: [{ area: { codigo: 'admin.crm' } }] })
  const rows = new Map([[ownerId, row(ownerId, 'Propietario ficticio', 'SUPER_ADMIN')],
    [personId, row(personId, 'Persona ficticia', 'VENTAS')], [911, row(911, 'Tutorial Bot', 'VISOR')],
    [912, row(912, 'Iván Pérez', 'VISOR')], [913, row(913, 'Otro superadmin', 'SUPER_ADMIN')]])
  const state = { permissions: [{ codigo: 'admin.crm', lectura: true, escritura: false }],
    adopted: true, surfaces: [] as any[], selectedLive: undefined as any, permissionGate: undefined as Promise<void> | undefined }
  const closed = (name: string): never => { events.push(`io-denied:${name}`); throw new Error(`Unexpected IO: ${name}`) }
  const db = new Proxy({ usuarioAdmin: {
    findMany: async (query: any) => { events.push('directory'); assert.deepEqual(plain(query.where), { activo: true });
      assert.equal(query.take, 100); assert.deepEqual(plain(query.orderBy), { nombre: 'asc' }); return [...rows.values()].filter(p => p.activo) },
    findUnique: async (query: any) => { events.push(`profile:${query.where.id}`);
      assert.deepEqual(plain(query.select), { perfilAsignado: true }); return rows.get(query.where.id) ?? null },
  } }, { get: (target, key: string) => Object.hasOwn(target, key) ? (target as any)[key] : closed(key) })
  const imports = {
    '@/lib/prisma': { __esModule: true, default: db },
    'next/navigation': { redirect: (path: string): never => { events.push(`redirect:${path}`); throw new Error(`REDIRECT:${path}`) } },
    '@/lib/admin-permissions-ssr': { readAdminPermissionsSsrWithFallback: async (database: any, id: number) => {
      assert.equal(database, db); events.push(`permissions:start:${id}`); await state.permissionGate;
      events.push(`permissions:done:${id}`); return state.permissions } },
    '@/components/admin/sidebar-access-evaluator': { hasAccess: (input: any) => { events.push(`access:${input.effectiveRole}`); return hasAccess(input) } },
    '@/lib/api-admin-area-read': { checkAdminAreaRead: async (_code: string, _roles: unknown, current: any) => {
      events.push(`native-session:${current.user.id}`); return null } },
    '@/lib/permisos': { verificarPermisoServer: async (id: number, code: string, rol: string) => {
      events.push(`native-person:${id}:${code}:${rol}`); return { lectura: false } } },
    './policy': { isArea4Owner: (p: any) => isArea4Owner(p, { AREA4_OWNER_USER_ID: String(ownerId) }) },
    './live-admin': { resolveLiveAdminPrincipal: async (database: any, id: number) => {
      assert.equal(database, db); events.push(`live:${id}`)
      const p = id === personId && state.selectedLive !== undefined ? state.selectedLive : rows.get(id)
      return Number.isSafeInteger(id) && id > 0 && p?.activo ? { ...p, roles: [...p.roles] } : null
    }, readLiveArea4Adoption: async (_db: any, id: number) => { events.push(`adoption:${id}`); return state.adopted } },
    './surface-access': { readArea4SurfacePermissionSeedWithFallback: async (_db: any, id: number) => { events.push(`surfaces:${id}`); return state.surfaces } },
    './surface-access-contract': surfaceContract,
    './dashboard-model': { dashboardRole, loadDashboardModel: async (context: DashboardContext, readers: DashboardReaders) => {
      events.push(`model:${context.principal.id}`); captures.push({ context, readers }); const model = dto(context); models.push(model); snapshots.push(JSON.stringify(model)); return model } },
    './dashboard-reader-budget': readerBudget,
    '@/lib/estado-panel/access': { panelStatusStagingEnabled },
    '@/lib/m2/dashboard-summary-access': { m2DashboardSummaryEnabled: () => false },
    '@/lib/m2/dashboard-summary-store': {},
    '@/lib/m2/dashboard-summary-reader': {},
    './section-registry': registry, './approved-roles': { protectedPersonReason },
    './dashboard-person-preview': {
      parseDashboardPerson: (value: unknown) => { events.push('parse'); return parseDashboardPerson(value) },
      selectDashboardPerson: (...args: Parameters<typeof selectDashboardPerson>) => { events.push('select'); return selectDashboardPerson(...args) },
    },
  }
  return { ...execute(imports), events, captures, models, snapshots, rows, state }
}
const modelCalls = (h: ReturnType<typeof harness>) => h.events.filter((e: string) => e.startsWith('model:')).length

test('prepara viewer/selector/directorio/live target y todas las IO de permisos antes del primer read', async () => {
  const h = harness(), current = session(), before = JSON.stringify(current)
  let release!: () => void, settled = false
  h.state.permissionGate = new Promise<void>(resolve => { release = resolve })
  const pending = h.prepareDashboardForSession(current, now, String(personId)).then((value: any) => { settled = true; return value })
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(settled, false); assert.equal(modelCalls(h), 0)
  assert.deepEqual(h.events, ['live:903', 'parse', 'directory', 'select', 'live:910',
    'permissions:start:910', 'adoption:910', 'surfaces:910', 'profile:910'])
  release(); const prepared = await pending
  assert.equal(prepared.canStream, false); assert.equal(modelCalls(h), 0)
  assert.equal(h.events.at(-1), 'permissions:done:910')
  await prepared.read(); assert.equal(modelCalls(h), 1)
  assert.equal(h.captures[0].context.principal.id, personId); assert.equal(h.captures[0].context.name, 'Persona ficticia')
  assert.equal(h.captures[0].context.owner, false); assert.equal(h.captures[0].context.acting, false)
  assert.equal(h.captures[0].context.canRead('crm', '/admin/crm'), true)
  assert.equal(JSON.stringify(current), before)
})

test('read carga exactamente una vez por invocación; wrapper prepara y carga una vez, sin memoización', async () => {
  const h = harness(), prepared = await h.prepareDashboardForSession(session(), now)
  assert.equal(modelCalls(h), 0)
  await Promise.all([prepared.read(), prepared.read()]); assert.equal(modelCalls(h), 2)
  await prepared.read(); assert.equal(modelCalls(h), 3)
  const wrapper = harness(), result = await wrapper.readDashboardForSession(session(), now)
  assert.equal(modelCalls(wrapper), 1); assert.equal(result.actorId, ownerId)
  assert.deepEqual(wrapper.events, ['live:903', 'parse', 'directory', 'select', 'permissions:start:903',
    'adoption:903', 'profile:903', 'permissions:done:903', 'model:903'])
})

for (const [label, id, role, acting, selector, expected] of [
  ['owner real aunque sesión diga VISOR', 903, 'VISOR', false, undefined, true],
  ['selector vacío', 903, 'SUPER_ADMIN', false, '', true],
  ['selector propio sin persona seleccionada', 903, 'SUPER_ADMIN', false, '903', true],
  ['actuación', 903, 'SUPER_ADMIN', true, undefined, false],
  ['persona seleccionada', 903, 'SUPER_ADMIN', false, '910', false],
  ['SUPER_ADMIN no canónico', 913, 'SUPER_ADMIN', false, undefined, false],
  ['sesión SUPER_ADMIN con principal live VENTAS', 910, 'SUPER_ADMIN', false, undefined, false],
] as const) test(`canStream: ${label}`, async () => {
  const h = harness(), prepared = await h.prepareDashboardForSession(session(id, role, acting), now, selector)
  assert.equal(prepared.canStream, expected); assert.equal(modelCalls(h), 0)
  await prepared.read(); assert.equal(h.captures[0].context.principal.rol, h.rows.get(selector === '910' ? personId : id)!.rol)
})

for (const [label, mutate, current, selector, expected] of [
  ['viewer revocado', (h: any) => { h.rows.get(903).activo = false }, session(), undefined, ['live:903', 'redirect:/login']],
  ['viewer ausente', (h: any) => { h.rows.delete(903) }, session(), undefined, ['live:903', 'redirect:/login']],
  ['id de sesión inválido', (_h: any) => {}, session(NaN), undefined, ['live:NaN', 'redirect:/login']],
  ['selector inválido', (_h: any) => {}, session(), ['910'], ['live:903', 'parse', 'redirect:/admin']],
  ['persona por noowner', (_h: any) => {}, session(910), '913', ['live:910', 'parse', 'redirect:/admin']],
  ['persona actuando', (_h: any) => {}, session(903, 'SUPER_ADMIN', true), '910', ['live:903', 'parse', 'redirect:/admin']],
  ['persona protegida Bot', (_h: any) => {}, session(), '911', ['live:903', 'parse', 'directory', 'select', 'redirect:/admin']],
  ['persona protegida Iván', (_h: any) => {}, session(), '912', ['live:903', 'parse', 'directory', 'select', 'redirect:/admin']],
  ['persona missing', (_h: any) => {}, session(), '999', ['live:903', 'parse', 'directory', 'select', 'redirect:/admin']],
  ['SUPER_ADMIN de directorio', (_h: any) => {}, session(), '913', ['live:903', 'parse', 'directory', 'select', 'redirect:/admin']],
  ['selected revocado después del directorio', (h: any) => { h.state.selectedLive = { ...h.rows.get(910), activo: false } }, session(), '910', ['live:903', 'parse', 'directory', 'select', 'live:910', 'redirect:/admin']],
  ['selected ausente después del directorio', (h: any) => { h.state.selectedLive = null }, session(), '910', ['live:903', 'parse', 'directory', 'select', 'live:910', 'redirect:/admin']],
  ['selected live SUPER_ADMIN', (h: any) => { h.state.selectedLive = { ...h.rows.get(910), rol: 'SUPER_ADMIN' } }, session(), '910', ['live:903', 'parse', 'directory', 'select', 'live:910', 'redirect:/admin']],
] as const) test(`redirect antes de modelo: ${label}`, async () => {
  for (const entry of ['prepareDashboardForSession', 'readDashboardForSession']) {
    const h = harness(); mutate(h)
    await assert.rejects(() => h[entry](current, now, selector), /REDIRECT:\/(?:admin|login)$/)
    assert.deepEqual(h.events, expected); assert.equal(modelCalls(h), 0); assert.equal(h.captures.length, 0)
  }
})

test('cada request vuelve a resolver autoridad live, perfil, ACL/adopción/superficies sin cache entre preparaciones', async () => {
  const h = harness(), current = session(), first = await h.prepareDashboardForSession(current, now)
  await first.read(); assert.equal(first.canStream, true)
  h.rows.get(ownerId)!.rol = 'VENTAS'; h.state.permissions = []; h.state.adopted = true
  const start = h.events.length, second = await h.prepareDashboardForSession(current, now)
  assert.equal(second.canStream, false); assert.equal(modelCalls(h), 1)
  await second.read(); assert.equal(h.captures[1].context.owner, false)
  assert.equal(h.captures[1].context.principal.rol, 'VENTAS')
  assert.equal(h.captures[1].context.canRead('crm', '/admin/crm'), false)
  assert.deepEqual(h.events.slice(start, -1), ['live:903', 'parse', 'select', 'permissions:start:903', 'adoption:903',
    'surfaces:903', 'profile:903', 'permissions:done:903', 'model:903'])
  h.rows.get(ownerId)!.activo = false
  await assert.rejects(() => h.prepareDashboardForSession(current, now), /REDIRECT:\/login$/)
  assert.equal(modelCalls(h), 2)
})

test('ACL revocada del selected no hereda al owner y no inventa redirect inexistente', async () => {
  const h = harness(); h.state.permissions = []
  const prepared = await h.prepareDashboardForSession(session(), now, '910')
  assert.equal(prepared.canStream, false); assert.equal(modelCalls(h), 0)
  await prepared.read(); const context = h.captures[0].context
  assert.equal(context.owner, false); assert.equal(context.canRead('crm', '/admin/crm'), false)
  assert.equal(context.canRead('rentabilidad', '/admin/rentabilidad'), false)
  assert.ok(h.events.includes('permissions:done:910')); assert.ok(!h.events.includes('permissions:start:903'))
})

test('DTO completo preservado, incluida estructura, estados, puntos, checks, goals y enlaces del owner', async () => {
  const h = harness(), output = await h.readDashboardForSession(session(), now), model = h.models[0]
  assert.deepEqual(plain(output), plain({ ...model, owner: true, viewerId: ownerId, previewingPerson: false,
    people: [{ id: personId, name: 'Persona ficticia', role: 'comercial' }] }))
  assert.equal(output.kpis, model.kpis); assert.equal(output.columns, model.columns)
  assert.equal(output.columns[0][0].rows[0].action, 'Abrir')
})

test('DTO selected conserva todo salvo href de KPI/bloque y href/action de fila; no muta modelo ni sesión', async () => {
  const h = harness(), current = session(), before = JSON.stringify(current)
  const output = await h.readDashboardForSession(current, now, '910'), model = h.models[0], snapshot = h.snapshots[0]
  const expected = { ...model, owner: true, viewerId: ownerId, previewingPerson: true,
    people: [{ id: personId, name: 'Persona ficticia', role: 'comercial' }],
    notice: 'Vista de Persona ficticia, de solo lectura. Usa sus permisos y su ámbito de datos; no cambia el menú, la sesión ni «Actuar como».',
    kpis: model.kpis.map(({ href, ...k }) => k),
    columns: model.columns.map(c => c.map(({ href, ...b }) => ({ ...b, rows: b.rows?.map(({ href, action, ...r }) => r) }))),
  }
  assert.deepEqual(plain(output), plain(expected)); assert.equal(output.actorId, personId); assert.equal(output.acting, false)
  for (const k of output.kpis) assert.equal(Object.hasOwn(k, 'href'), false)
  for (const b of output.columns.flat()) { assert.equal(Object.hasOwn(b, 'href'), false)
    for (const r of b.rows ?? []) { assert.equal(Object.hasOwn(r, 'href'), false); assert.equal(Object.hasOwn(r, 'action'), false) } }
  assert.equal(JSON.stringify(model), snapshot); assert.equal(JSON.stringify(current), before)
  assert.equal(model.kpis[0].href, '/admin/leads'); assert.equal(model.columns[0][0].rows![0].action, 'Abrir')
})

test('Main conserva exactamente seis readers nativos; séptimo valor de registro soon no es reader durable', async () => {
  const h = harness(); await h.readDashboardForSession(session(), now)
  const readers = h.captures[0].readers
  assert.deepEqual(Object.keys(readers).sort(), nativeKeys)
  for (const reader of Object.values(readers)) assert.equal(typeof reader, 'function')
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const initializers: ts.ObjectLiteralExpression[] = []
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'readers'
    && node.initializer && ts.isObjectLiteralExpression(node.initializer)) initializers.push(node.initializer); ts.forEachChild(node, visit) }
  visit(tree); assert.equal(initializers.length, 1)
  assert.deepEqual(initializers[0].properties.map(p => p.name!.getText(tree)).sort(), nativeKeys)
  const bodies = Object.fromEntries(initializers[0].properties.map(p => [p.name!.getText(tree), p.getText(tree)]))
  for (const [key, native] of Object.entries({ finance: 'readBankInvoicingPopulation', clients: 'FROM clientes_web',
    contracts: 'FROM contratos_servicio', crm: 'cargarResumenCrm', decisions: 'readDashboardDecisions', rentabilidad: 'getRentabilidadReport' })) assert.ok(bodies[key].includes(native))
  assert.doesNotMatch(source, /durableStage/)
  const registryTree = ts.createSourceFile('registry.ts', readFileSync(resolve('lib/area4/section-registry.ts'), 'utf8'), ts.ScriptTarget.Latest, true)
  const readerType = registryTree.statements.find(n => ts.isTypeAliasDeclaration(n) && n.name.text === 'Area4DashboardReader') as ts.TypeAliasDeclaration
  assert.deepEqual((readerType.type as ts.UnionTypeNode).types.map(n => n.getText(registryTree).replace(/'/g, '')).sort(), [...nativeKeys, 'soon'].sort())
})

test('guardias nativas selected y cierre de imports impiden alcanzar IO de readers en el arnés', async () => {
  const h = harness(); await h.readDashboardForSession(session(), now, '910')
  const readers = h.captures[0].readers
  await assert.rejects(() => readers.finance(), /DASHBOARD_SOURCE_DENIED/)
  await assert.rejects(() => readers.decisions!(), /DASHBOARD_OWNER_REQUIRED/)
  await assert.rejects(() => readers.rentabilidad(), /DASHBOARD_OWNER_REQUIRED/)
  assert.ok(h.events.includes('native-person:910:admin.facturacion:VENTAS'))
  await assert.rejects(() => readers.crm(), /Unexpected import: @\/lib\/area1-crm-resumen-vista/)
  const own = harness(); await own.readDashboardForSession(session(), now)
  await assert.rejects(() => own.captures[0].readers.finance(), /Unexpected import: @\/lib\/finanzas\/finance-runtime-safety/)
  assert.ok(own.events.includes('native-session:903'))
  assert.ok(![...h.events, ...own.events].some(e => e.startsWith('io-denied:')))
})
