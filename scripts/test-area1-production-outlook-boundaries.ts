/** Production f67 · puertas/ACL/agenda/página Outlook afectadas. Fuentes reales en VM.
 * node_modules/.bin/tsx scripts/test-area1-production-outlook-boundaries.ts
 * Sin Git/build/SQL/red/env reales. Imports allowlist; sin grants/escrituras reales.
 * No prueba el proxy (pertenece al agente QA proxy f67) ni sustituye auth E2E.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
const ROOT = resolve(__dirname, '..')
const ts = createRequire(resolve(ROOT, 'package.json'))('typescript') as typeof import('typescript')
const files = ['lib/area1-m365.ts', 'lib/m365-legacy-policy.ts', 'lib/area1-puertas-produccion.ts', 'lib/crm-empresas-auth.ts', 'lib/area1-crm-agenda.ts', 'lib/area1-crm-resumen.ts', 'lib/area1-m365-graph.ts', 'app/admin/crm/empresas/[id]/page.tsx']
const CODE = Object.fromEntries(files.map(file => [file, ts.transpileModule(readFileSync(resolve(ROOT, file), 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText]))
const plain = (x: unknown) => JSON.parse(JSON.stringify(x))
const ID = 71, EMAIL = 'lector@internetoperadores.com', NOW = new Date('2026-12-24T08:00:00.000Z')
const env = { NODE_ENV: 'production', VERCEL_ENV: 'production', AREA1_M365_PRODUCCION: '0', AREA1_M365_SOLO_LECTURA: '1', AREA1_FICHA_NUEVA_PRODUCCION: '1', M365_LEGACY_CRM_EXTERNAL_ENABLED: '0' }
let denied: string[] = []
function deny(name: string): never { denied.push(name); throw Error(`OPERACION_PROHIBIDA:${name}`) }
function ns(name: string, values: Record<string, any> = {}) {
  return new Proxy(values, { get(target, key, receiver) {
    if (typeof key === 'symbol') return Reflect.get(target, key, receiver)
    if (Object.hasOwn(target, key)) return Reflect.get(target, key, receiver)
    if (key === '__esModule') return false
    return deny(`${name}.${key}`)
  } })
}
function load(file: string, imports: Record<string, any> = {}, localEnv: Record<string, string | undefined> = env) {
  const module = { exports: {} as any }
  runInNewContext(CODE[file], {
    module, exports: module.exports, Date, Intl, Error, URL, URLSearchParams, Request, Response, Headers, AbortSignal,
    process: Object.freeze({ env: Object.freeze({ ...localEnv }) }),
    fetch: () => deny('fetch real'), console: ns('console'),
    require: (name: string) => Object.hasOwn(imports, name) ? imports[name] : deny(`import:${file}:${name}`),
  }, { filename: file, timeout: 2000 })
  return module.exports
}
const m365 = load('lib/area1-m365.ts'), policy = load('lib/m365-legacy-policy.ts'), doors = load('lib/area1-puertas-produccion.ts')
const tests: Array<{ name: string; run: () => any }> = []
const test = (name: string, run: () => any) => tests.push({ name, run })
for (const value of [undefined, '', '0', 'true', '01', ' 1', '1 ', '2', '1']) {
  test(`RO puerta literal ${String(value)} sin abrir writers/envíos/importaciones`, () => {
    const e = { ...env, AREA1_M365_SOLO_LECTURA: value }
    assert.equal(m365.m365SoloLecturaConfigurado(e), value === '1')
    assert.equal(m365.m365LecturaHabilitada(e), value === '1')
    assert.equal(m365.m365Habilitado(e), false)
    assert.equal(policy.m365LegacyEnabled('crm', e), false)
    assert.equal(doors.importacionesCrmCerradas(e), true)
    assert.equal(doors.vinculosBloqueProduccionHabilitado(e), false)
  })
}
test('permisos RO exactos no conceden writers; scopes vecinos no equivalen a lectura propia', () => {
  assert.deepEqual(plain(m365.M365_SCOPES_LECTURA), ['offline_access', 'User.Read', 'Mail.Read', 'Calendars.Read'])
  for (const need of ['correo', 'calendario']) assert.equal(m365.tienePermiso('User.Read Mail.Read Calendars.Read', need), false)
  for (const scopes of ['Mail.ReadBasic', 'Mail.Read.Shared', 'Mail.Read.All', 'Mail.Send', '', null]) assert.equal(m365.tienePermiso(scopes, 'correo-lectura'), false)
  for (const scopes of ['Calendars.ReadBasic', 'Calendars.Read.Shared', 'Calendars.Read.All', '', null]) assert.equal(m365.tienePermiso(scopes, 'calendario-lectura'), false)
})
// ACL REAL; sólo sesión, consulta de usuario vivo y verificación de permisos son dobles.
function aclHarness() {
  const state = { session: { user: { id: String(ID), userType: 'admin' } } as any,
    account: { activo: true, rol: 'COMERCIAL', email: EMAIL, nombre: 'Fixture' } as any,
    permission: { lectura: true, escritura: false }, grants: 1 }
  const calls = { live: [] as any[], permissions: [] as any[], counts: [] as any[] }
  const api = load('lib/crm-empresas-auth.ts', {
    'next-auth': ns('next-auth', { getServerSession: async () => state.session }), '@/lib/auth': { authOptions: {} },
    '@/lib/permisos': ns('permisos', { verificarPermisoServer: async (...args: any[]) => { calls.permissions.push(args); return state.permission } }),
    '@/lib/prisma': { __esModule: true, default: ns('prisma', {
      usuarioAdmin: ns('usuarioAdmin', { findUnique: async (q: any) => { calls.live.push(q); assert.deepEqual(plain(q), { where: { id: ID }, select: { activo: true, rol: true, email: true, nombre: true } }); return state.account } }),
      permisoUsuario: ns('permisoUsuario', { count: async (q: any) => { calls.counts.push(q); return state.grants } }),
    }) },
  })
  return { state, calls, api }
}
for (const condition of ['no-session', 'no-admin', 'bad-id', 'inactive', 'missing-account', 'no-read', 'read-no-write']) {
  test(`ACL real ${condition}; flag RO nunca sustituye Empresas V ni concede E`, async () => {
    const h = aclHarness()
    if (condition === 'no-session') h.state.session = null
    if (condition === 'no-admin') h.state.session.user.userType = 'cliente'
    if (condition === 'bad-id') h.state.session.user.id = 'no-numero'
    if (condition === 'inactive') h.state.account.activo = false
    if (condition === 'missing-account') h.state.account = null
    if (condition === 'no-read') h.state.permission.lectura = false
    const result = await h.api.authorizeCrmEmpresas()
    assert.equal(result.status, condition === 'read-no-write' ? 200 : condition === 'no-read' ? 403 : 401)
    if (condition === 'read-no-write') {
      assert.deepEqual(h.calls.permissions[0], [ID, 'admin.crm.empresas', 'COMERCIAL'])
      assert.equal((await h.api.authorizeCrmEmpresas(true)).status, 403)
    }
  })
}
for (const role of ['MARKETING', 'VENTAS']) {
  for (const grants of [0, 1]) test(`ACL compat MAIN ${role} grants=${grants} sólo lectura; no abre Clientes ni escritura`, async () => {
    const h = aclHarness(); h.state.account.rol = role; h.state.permission.lectura = false; h.state.grants = grants
    assert.equal((await h.api.authorizeCrmEmpresas()).status, grants === 0 ? 200 : 403)
    const user = { id: ID, role }
    assert.equal(await h.api.canAccessCrmRelated(user, 'admin.crm.contactos'), grants === 0)
    assert.equal(await h.api.canAccessCrmRelated(user, 'admin.clientes'), false)
    assert.equal(await h.api.canAccessCrmRelated(user, 'admin.crm.contactos', true), false)
    assert.equal((await h.api.authorizeCrmEmpresas(true)).status, 403)
  })
}
test('ACL Empresas V no concede V a contactos ni clientes; cuenta sólo lecturas', async () => {
  const h = aclHarness(); assert.equal((await h.api.authorizeCrmEmpresas()).status, 200)
  h.state.permission.lectura = false
  for (const area of ['admin.crm.contactos', 'admin.clientes']) assert.equal(await h.api.canAccessCrmRelated({ id: ID, role: 'COMERCIAL' }, area), false)
})
// Agenda real + parser Graph real, limitados a GET propio en fetch fixture.
function agendaHarness() {
  const state = { connection: { enabled: true, connected: true } as any, tokenError: '', graphStatus: 200, participants: true }
  const calls = { statuses: [] as any[], tokens: [] as any[], graph: [] as any[], db: [] as any[] }
  const resumen = load('lib/area1-crm-resumen.ts', {
    '@prisma/client': { Prisma: ns('Prisma') }, '@/lib/prisma': { __esModule: true, default: ns('prisma-resumen') },
    '@/lib/brevo-listas-io': {}, '@/lib/area1-crm-resumen-vista': {},
  })
  const graph = load('lib/area1-m365-graph.ts')
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input)); assert.equal(url.origin, 'https://graph.microsoft.com'); assert.equal(url.pathname, '/v1.0/me/calendarView')
    assert.equal(init?.method, 'GET'); assert.equal(init?.body, undefined); assert.equal(init?.cache, 'no-store')
    calls.graph.push({ url: url.href, method: init?.method })
    return Response.json({ value: [{ id: 'agenda-fixture', subject: 'Reunión sintética', start: { dateTime: '2026-12-24T10:00:00' }, attendees: state.participants ? [{ emailAddress: { address: 'persona@cliente.example' } }] : [] }] }, { status: state.graphStatus })
  }
  const api = load('lib/area1-crm-agenda.ts', {
    '@/lib/prisma': { __esModule: true, default: ns('prisma-agenda', Object.fromEntries(['crmRegistroHubspot', 'crmEmpresa'].map(model => [model, ns(model, { findMany: async (query: any) => { calls.db.push({ model, query }); return [] } })]))) },
    '@/lib/outlook-user-connection': ns('outlook', {
      getOutlookConnectionStatus: async (id: number) => { calls.statuses.push(id); return state.connection },
      getOutlookUserAccessToken: async (...args: any[]) => { calls.tokens.push(args); if (state.tokenError) throw Error(state.tokenError); return { accessToken: 'access-agenda-fixture', mailbox: EMAIL } },
    }),
    '@/lib/area1-crm-resumen': resumen,
    '@/lib/area1-m365-graph': ns('graph', { leerAgendaOutlook: (token: string, from: Date, to: Date) => { assert.equal(token, 'access-agenda-fixture'); return graph.leerAgendaOutlook(token, from, to, fakeFetch) } }),
  })
  const run = (blocked: string | null = null) => api.cargarAgendaOutlook({ userId: ID, email: EMAIL, bloqueada: blocked }, NOW)
  return { state, calls, run }
}
for (const condition of ['acting', 'view-as', 'disabled', 'disconnected', 'scope', 'expired', 'graph-error', 'success', 'no-participants']) {
  test(`Mi Día real ${condition}: lector calendario propio sin writers ni consultas adicionales`, async () => {
    const h = agendaHarness()
    if (condition === 'disabled') h.state.connection.enabled = false
    if (condition === 'disconnected') h.state.connection.connected = false
    if (condition === 'scope') h.state.tokenError = 'Falta permiso Calendars.Read'
    if (condition === 'expired') h.state.tokenError = 'Conexión caducada'
    if (condition === 'graph-error') h.state.graphStatus = 503
    if (condition === 'no-participants') h.state.participants = false
    const blocked = ['acting', 'view-as'].includes(condition)
    const result = await h.run(blocked ? 'bloqueado' : null)
    const expected: Record<string, string> = { acting: 'no_disponible', 'view-as': 'no_disponible', disabled: 'desactivado', disconnected: 'sin_conexion', scope: 'sin_permiso', expired: 'sin_conexion', 'graph-error': 'error', success: 'ok', 'no-participants': 'ok' }
    assert.equal(result.estado, expected[condition])
    assert.equal(h.calls.statuses.length, blocked ? 0 : 1)
    const tokenExpected = !blocked && !['disabled', 'disconnected'].includes(condition)
    assert.deepEqual(h.calls.tokens, tokenExpected ? [[ID, EMAIL, 'calendario-lectura']] : [])
    assert.equal(h.calls.graph.length, tokenExpected && !['scope', 'expired'].includes(condition) ? 1 : 0)
    assert.equal(h.calls.db.length, condition === 'success' ? 2 : 0)
    if (condition === 'success') {
      assert.equal(result.correo, EMAIL)
      assert.equal(h.calls.db[0].query.take, 300); assert.equal(h.calls.db[1].query.take, 100)
      const url = new URL(h.calls.graph[0].url)
      assert.equal(url.searchParams.get('startDateTime'), '2026-12-23T23:00:00.000Z')
      assert.equal(url.searchParams.get('endDateTime'), '2026-12-25T23:00:00.000Z')
    }
  })
}
// Página server real. Guardas de sesión/permisos se instrumentan, nunca se saltan.
function pageHarness() {
  const state = { session: { user: { id: String(ID), role: 'GERENTE', name: 'Fixture' }, impersonation: null as any }, active: true, role: 'GERENTE', roles: [] as string[], canReadContacts: false, write: false, denyAuth: false }
  const calls = { guard: [] as any[], related: [] as any[], live: 0, status: 0, ficha: 0, permissions: [] as any[], editor: 0 }
  const Ficha = () => null, noop = () => null
  const jsx = (type: any, props: any) => ({ type, props })
  const page = load('app/admin/crm/empresas/[id]/page.tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
    'next/navigation': { notFound: () => { throw Error('NOT_FOUND_FIXTURE') } },
    '@/lib/prisma': { __esModule: true, default: ns('prisma-page', {
      usuarioAdmin: ns('usuarioAdmin', { findUnique: async (q: any) => { calls.live++; assert.deepEqual(plain(q), { where: { id: ID }, select: { activo: true, rol: true, roles: true } }); return { activo: state.active, rol: state.role, roles: state.roles } } }),
      crmEmpresa: ns('crmEmpresa', { findFirst: async (q: any) => { calls.editor++; if (!q.select) throw Error('LEGACY_PAGE_FIXTURE'); return { id: 'empresa-fixture', version: 1, nombre: 'Empresa sintética', tipo: 'Empresa', segmentoCrm: 'CLIENTE' } } }),
    }) },
    '@/lib/admin-area-auth': { requireAdminAreaRead: async (...args: any[]) => { calls.guard.push(args); if (state.denyAuth) throw Error('AUTH_DENIED_FIXTURE'); return state.session } },
    '@/lib/crm-empresas-auth': { canAccessCrmRelated: async (user: any, area: string) => { calls.related.push([user.id, area]); return area === 'admin.crm.contactos' && state.canReadContacts } },
    '@/lib/permisos': { registrarArea: async () => null, verificarPermisoServer: async (...args: any[]) => { calls.permissions.push(args); return { lectura: true, escritura: state.write } } },
    '@/lib/area1-ficha-cliente': { cargarFichaCliente: async () => { calls.ficha++; return { empresa: { id: 'empresa-fixture' } } } },
    '@/lib/area1-crm-resumen-vista': { nivelDe: (role: string) => role },
    '@/lib/area1-m365': m365, '@/lib/area1-puertas-produccion': doors,
    '@/lib/email': { getDefaultEmailSender: () => 'corporativo@example.invalid' },
    '@/lib/outlook-user-connection': { getOutlookConnectionStatus: async (id: number) => { calls.status++; assert.equal(id, ID); return { enabled: true, connected: true, email: EMAIL, mail: false, m365: false, envios: false, lectura: true, mailRead: true, calendarRead: true } } },
    '@/lib/area1-isp-identidad': { leerIdentidadIspEmpresa: () => deny('ISP no solicitado'), identidadIspNoVerificable: (x: any) => x },
    '@/components/admin/FichaCliente': { __esModule: true, default: Ficha },
    '@/components/admin/CrmCompanyWorkspace': { __esModule: true, default: noop },
    '@/components/admin/CrmCompanyContactsMore': { __esModule: true, default: noop },
    '@/components/admin/CrmIspFichaResumen': { __esModule: true, default: noop },
    '@/components/io-ui/io-ui.css': {}, '@/components/io-ui/fonts': { ioFontClasses: 'fixture-font' }, './area1-ficha.css': {},
  })
  return { state, calls, Ficha, run: () => page.default({ params: Promise.resolve({ id: 'empresa-fixture' }) }) }
}
for (const condition of ['own', 'acting', 'writer', 'deny-auth', 'inactive', 'live-role-disallowed']) {
  test(`página server real ${condition}: identity propia, actuación failclosed y guardas conservadas`, async () => {
    const h = pageHarness()
    if (condition === 'acting') { h.state.session.impersonation = { actorId: 1 }; h.state.write = true }
    if (condition === 'writer') h.state.write = true
    if (condition === 'deny-auth') h.state.denyAuth = true
    if (condition === 'inactive') h.state.active = false
    if (condition === 'live-role-disallowed') h.state.role = 'COMERCIAL'
    if (condition === 'deny-auth') {
      await assert.rejects(h.run, /AUTH_DENIED_FIXTURE/); assert.equal(h.calls.live, 0); assert.equal(h.calls.ficha, 0); assert.equal(h.calls.status, 0); return
    }
    if (['inactive', 'live-role-disallowed'].includes(condition)) {
      await assert.rejects(h.run, /LEGACY_PAGE_FIXTURE/); assert.equal(h.calls.ficha, 0); assert.equal(h.calls.status, 0); return
    }
    const tree = await h.run(), child = tree.props.children
    assert.equal(child.type, h.Ficha)
    assert.deepEqual(plain(h.calls.guard), [['admin.crm.empresas', ['MARKETING', 'VENTAS']]])
    assert.deepEqual(h.calls.related, [[ID, 'admin.crm.contactos'], [ID, 'admin.clientes']])
    assert.equal(h.calls.live, 1); assert.equal(h.calls.ficha, 1)
    assert.equal(child.props.puedeEscribir, condition === 'writer')
    assert.equal(h.calls.editor, condition === 'writer' ? 1 : 0)
    if (condition === 'acting') {
      assert.equal(h.calls.status, 0)
      assert.deepEqual(plain(child.props.m365.conexion), { enabled: false, connected: false, email: null, mail: false, m365: false, envios: false, lectura: false, mailRead: false, calendarRead: false })
      assert.equal(child.props.puedeEscribirContactos, false)
    } else { assert.equal(h.calls.status, 1); assert.equal(child.props.m365.conexion.email, EMAIL); assert.equal(child.props.m365.conexion.envios, false) }
  })
}
async function main() {
  let passed = 0
  const failures: any[] = []
  const selected = process.argv[2] ? tests.filter(item => new RegExp(process.argv[2]).test(item.name)) : tests
  assert.ok(selected.length > 0, 'El filtro debe seleccionar pruebas reales')
  for (const item of selected) {
    denied = []
    try { await item.run(); assert.deepEqual(denied, []); passed++; console.log(`PASS ${item.name}`) }
    catch (error) { failures.push({ name: item.name, error: String(error instanceof Error ? error.stack : error) }); console.error(`FAIL ${item.name}: ${String(error)}`) }
  }
  console.log(JSON.stringify({ registered: tests.length, count: selected.length, passed, failed: failures.length, filter: process.argv[2] || null, isolation: 'VM real puertas/ACL/agenda/página; Graph parser real con fetch memoria; cero red/BD/grants/vars/Git/build reales; proxy excluido', failures }, null, 2))
  process.exitCode = failures.length ? 1 : 0
}
main().catch(error => { console.error(String(error)); process.exitCode = 1 })
