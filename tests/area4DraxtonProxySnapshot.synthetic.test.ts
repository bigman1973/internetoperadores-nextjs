import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import * as crypto from 'node:crypto'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'

/** PRIVATE PROPOSED TEST SOURCE — NOT RUN.
 * Same source-transpile/VM pattern as scripts/test-high-risk-api-middleware.ts,
 * but NEVER replace verificarPermisoServer, policy or either real guard by a boolean.
 * Evaluate full proxy source; expose its real guard block for this bounded differential.
 * Native resolver/MAC/audit/profile are NOT faked positive: they are outside this
 * isolated permission-cut test and remain protected by byte invariants below.
 * No PrismaClient, env file, connection, HTTP, build or package hooks.
 */
const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const nativeRequire = createRequire(join(REPO, 'package.json'))
const read = (p: string) => readFileSync(p, 'utf8')
const clone = <T>(v: T): T => structuredClone(v)
const hash = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const OLD = read(join(HERE, 'fixtures/area4-proxy-snapshot-production-baseline.txt'))
assert.equal(hash(OLD), '32aa6d431aec158c0fb73a82991ad417fbebfcfe36305b4b7b5b5195ddb34b8b')

const NEXT = read(join(REPO, 'proxy.js'))
const ENV = {
  VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', FINANCE_STAGING_SANDBOX: '0', AREA4_OWNER_USER_ID: '3',
  // Synthetic credential ONLY; never read a real DSN or process.env.
  DATABASE_URL: 'postgresql://postgres:synthetic-fixture-only@yamanote.proxy.rlwy.net:34880/railway?sslmode=require',
}
type Sql = { strings: string[]; values: unknown[] }
const sql = (strings: TemplateStringsArray, ...values: unknown[]): Sql => ({ strings: [...strings], values })
function evaluate(source: string, requireFn: (s: string) => unknown, env: Record<string, string> = ENV): any {
  const module = { exports: {} }
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  runInNewContext(js, { module, exports: module.exports, require: requireFn, process: { env: { ...env } },
    Buffer, URL, URLSearchParams, Headers, Response, Request, structuredClone, TextEncoder, TextDecoder, performance,
    console: { error() {}, info() {}, log() { assert.fail('Unexpected runtime log') } },
    fetch() { assert.fail('HTTP forbidden') } })
  return module.exports
}
function classifier(): any {
  const source = read(join(REPO, 'lib/prisma.ts'))
  const a = source.indexOf('export type RawSqlClassification ='), b = source.indexOf('export function impersonationPrismaMutation(', a)
  assert.ok(a >= 0 && b > a)
  const reviewed = evaluate(read(join(REPO, 'lib/finanzas/conciliar-recovery-lock-sql.ts')), () => assert.fail('Unexpected classifier import'))
  return evaluate("const {REVIEWED_CONCILIAR_RECOVERY_LOCK_SQL} = require('reviewed');\n" + source.slice(a, b),
    n => n === 'reviewed' ? reviewed : assert.fail('Unexpected classifier import'))
}
const realClassifier = classifier()
type Flags = { lectura: boolean; escritura: boolean; confirmar: boolean; exportar: boolean }
type Principal = { id: number; activo: boolean; rol: string; roles: string[]; permisosArea4Vivos: boolean }
type State = { users: Principal[]; areas: { codigo: string; activo: boolean }[]; grants: (Flags & { usuarioId: number; codigo: string })[]; missing: boolean }
const routes = ['actualizaciones', 'guardias', 'organigrama', 'personal-contrato'].map(s => '/api/admin/clientes/ggcc/draxton/' + s)
const codes = ['actualizaciones', 'contrato_guardias', 'organigrama', 'personal'].map(s => 'admin.clientes.ggcc.draxton.' + s)
const flags = { lectura: true, escritura: false, confirmar: false, exportar: false }
function fixture(): State {
  return { users: [5, 7].map(id => ({ id, activo: true, rol: 'VISOR', roles: [], permisosArea4Vivos: true })),
    areas: codes.map(codigo => ({ codigo, activo: true })),
    grants: [5, 7].flatMap(usuarioId => codes.map(codigo => ({ usuarioId, codigo, ...flags }))), missing: false }
}
function selected(row: any, selection: any): any {
  if (row === null) return null
  return Object.fromEntries(Object.entries(selection).map(([k, spec]: [string, any]) => [k,
    spec === true ? clone(row[k]) : Array.isArray(row[k]) ? row[k].map((r: any) => selected(r, spec.select)) : selected(row[k], spec.select)]))
}
class IO {
  calls: string[] = []; templates: Sql[] = []; rawFailure: unknown; malformed: unknown
  constructor(readonly state: State) {}
  grants(id: number, codeList?: string[]): any[] {
    return this.state.grants.filter(g => g.usuarioId === id && this.state.areas.some(a => a.codigo === g.codigo && a.activo)
      && (!codeList || codeList.includes(g.codigo))).map(g => ({ ...g, area: { codigo: g.codigo } }))
  }
  get db(): any {
    const missing = () => Object.assign(new Error('synthetic missing marker'), { code: 'P2022', meta: { column: 'usuarios_admin.permisos_area4_vivos' } })
    return {
      usuarioAdmin: { findUnique: async (a: any) => {
        this.calls.push('principal/marker/user'); assert.deepEqual(Object.keys(a).sort(), ['select', 'where'])
        assert.deepEqual(Object.keys(a.where), ['id'])
        const u = this.state.users.find(u => u.id === a.where.id) ?? null
        if (a.select.permisosArea4Vivos && this.state.missing) throw missing()
        return selected(u && { ...u, permisos: this.grants(u.id) }, a.select)
      } },
      permisoArea: { findUnique: async (a: any) => { this.calls.push('area'); return selected(this.state.areas.find(x => x.codigo === a.where.codigo) ?? null, a.select) } },
      permisoUsuario: {
        findMany: async (a: any) => { this.calls.push('grants'); return this.grants(a.where.usuarioId, a.where.area.codigo.in).map(g => selected(g, a.select)) },
        count: async (a: any) => { this.calls.push('legacyCount'); assert.deepEqual(clone(a.where.OR), [{ lectura: true }, { escritura: true }]);
          return this.state.grants.filter(g => g.usuarioId === a.where.usuarioId && (g.lectura || g.escritura)).length },
      },
      $queryRaw: async (template: Sql) => {
        this.calls.push('raw'); this.templates.push(template)
        assert.equal(realClassifier.classifyPrisma5RawSqlStatement([template]), 'read_only', 'CURRENT real classifier unchanged')
        assert.equal(template.values.length, 6)
        const [id, id2, id3, c1, c2, id4] = template.values
        assert.deepEqual([id2, id3, id4], [id, id, id]); assert.ok(codes.includes(c1 as string) && codes.includes(c2 as string))
        const text = template.strings.join('?')
        assert.match(text, /row_to_json\(u\)::jsonb \? 'permisos_area4_vivos'/)
        assert.match(text, /SELECT count\(\*\)::text FROM permiso_usuarios\s+WHERE usuario_id = \? AND \(lectura = true OR escritura = true\)/)
        assert.doesNotMatch(text, /\b(?:INSERT|UPDATE|DELETE|to_jsonb|email|nombre|password_hash|auditoria_permisos_area4)\b/i)
        if (this.rawFailure) throw this.rawFailure
        if (this.malformed !== undefined) return clone(this.malformed)
        const u = this.state.users.find(u => u.id === id) ?? null
        return [{ principal: u && selected(u, { id: true, activo: true, rol: true, roles: true }),
          marker: u && { present: !this.state.missing, value: this.state.missing ? null : u.permisosArea4Vivos },
          grants: this.grants(Number(id)).map(g => selected(g, { ...flagsSelect, area: { select: { codigo: true } } })),
          areas: this.state.areas.filter(a => a.codigo === c1 || a.codigo === c2),
          legacyCount: String(this.state.grants.filter(g => g.usuarioId === id && (g.lectura || g.escritura)).length) }]
      },
    }
  }
}
const flagsSelect = { lectura: true, escritura: true, confirmar: true, exportar: true }
function rig(source: string, io: IO, id = 5, env = ENV): any {
  const cache = new Map<string, any>()
  const token = { id: String(id), userType: 'admin', role: 'SUPER_ADMIN', impersonation: { syntheticCredential: 'IO seam only' } }
  function load(name: string, parent: string): any {
    if (name === 'next/server') return { NextResponse }
    if (name === 'next-auth/jwt') return { getToken: async () => token } // Credential-decoding IO only, NOT authority.
    if (name === '@/lib/prisma') return { __esModule: true, default: io.db }
    if (name === '@prisma/client') return { Prisma: { sql } } // No PrismaClient export.
    if (name === 'node:crypto') return crypto
    if (name === 'zod') return nativeRequire('zod') // Actual pure validation library.
    const file = name.startsWith('@/') ? join(REPO, name.slice(2) + '.ts')
      : name.startsWith('.') ? resolve(dirname(parent), name + '.ts') : assert.fail('Unexpected import: ' + name)
    // Native security machinery is NOT substituted: entering it fails this isolated test.
    assert.ok(!/\/(?:prisma|auth|impersonation|impersonation-context)\.ts$/.test(file), 'Forbidden native/connection import in bounded guard VM')
    if (!cache.has(file)) cache.set(file, evaluate(read(file), n => load(n, file), env))
    return cache.get(file)
  }
  const begin = source.indexOf('  // Rutas internas de alto riesgo fuera de Finanzas:')
  const end = source.indexOf('  // Las APIs financieras heredadas se comprueban', begin)
  assert.ok(begin >= 0 && end > begin)
  const cut = '\nexports.guardRegistry = area4RegisteredAdminApiBoundary; exports.guardRisk = highRiskApiBoundary;\n'
    + 'exports.permissionCut = async function(request, actingBoundary) { const path = request.nextUrl.pathname;\n'
    + source.slice(begin, end) + '\nreturn null; };'
  const proxy = evaluate(source + cut, n => load(n, join(REPO, 'proxy.js')), env)
  const snapshot = load('@/lib/area4/draxton-proxy-permission-snapshot', join(REPO, 'proxy.js'))
  const verifier = load('@/lib/permisos', join(REPO, 'proxy.js'))
  const policy = load('@/lib/area4/policy', join(REPO, 'proxy.js'))
  return { ...proxy, snapshot, verifier, policy }
}
const request = (route: string, method = 'GET', origin = 'https://www.internetoperadores.com') => new NextRequest(origin + route, { method })
async function result(value: any): Promise<any> { return value === null ? null : { status: value.status, body: await value.json(), headers: [...value.headers.entries()] } }
async function differential(state: State, route = routes[0], expected: number | null = null): Promise<{ old: IO; next: IO }> {
  const old = new IO(clone(state)), next = new IO(clone(state)), a = rig(OLD, old), b = rig(NEXT, next)
  const scope = { draxtonScope: { userId: 5, valid: true } }
  const previous = await result(await a.permissionCut(request(route), scope))
  const proposed = await result(await b.permissionCut(request(route), scope))
  assert.deepEqual(proposed, previous, 'Real serial guard cut response/body/headers')
  assert.equal(proposed?.status ?? null, expected)
  return { old, next }
}

test('four eligible positive cuts: 9 logical Prisma reads become one; no parallel IO', async () => {
  for (const route of routes) { const io = await differential(fixture(), route); assert.equal(io.old.calls.length, 9); assert.deepEqual(io.next.calls, ['raw']) }
})
test('real guards preserve inactive, SUPER_ADMIN non-owner, grant removal and area inactivity', async () => {
  for (const [change, status] of [
    [(s: State) => { s.users[0].activo = false }, 401],
    [(s: State) => { s.users[0].rol = 'SUPER_ADMIN' }, 403],
    [(s: State) => { s.grants = s.grants.filter(g => g.usuarioId !== 5) }, 403],
    [(s: State) => { s.areas[0].activo = false }, 403],
    [(s: State) => { s.grants.find(g => g.usuarioId === 5 && g.codigo === codes[0])!.lectura = false }, 403],
  ] as const) { const s = fixture(); change(s); await differential(s, routes[0], status) }
})
test('real verifier all capabilities, inheritance and legacy count include unrelated/inactive positives', async () => {
  for (const change of [
    (s: State) => { s.grants[0].confirmar = true; s.grants[0].exportar = true },
    (s: State) => { s.grants[0].lectura = false; s.areas.push({ codigo: 'admin.clientes', activo: true }); s.grants.push({ usuarioId: 5, codigo: 'admin.clientes', ...flags }) },
    (s: State) => { s.users[0].permisosArea4Vivos = false; s.users[0].rol = 'GERENTE' },
    (s: State) => { s.areas = s.areas.filter(a => a.codigo !== codes[0]) },
    (s: State) => { s.missing = true },
  ]) {
    const s = fixture(); change(s); const old = new IO(clone(s)), next = new IO(clone(s))
    const a = rig(OLD, old), b = rig(NEXT, next)
    const db = await b.snapshot.readDraxtonProxyPermissionDatabase(next.db, { userId: 5, codes: [codes[0], codes[0]] })
    assert.deepEqual(clone(await b.verifier.verificarPermisoServer(5, codes[0], 'SUPER_ADMIN', db)), clone(await a.verifier.verificarPermisoServer(5, codes[0], 'SUPER_ADMIN')))
    assert.deepEqual(await result(await b.guardRisk(request(routes[0]), db)), await result(await a.guardRisk(request(routes[0]))))
    assert.deepEqual(next.calls, ['raw'])
  }
  const s = fixture(); s.grants = [{ usuarioId: 5, codigo: 'unrelated.inactive', ...flags }]; s.areas.push({ codigo: 'unrelated.inactive', activo: false })
  const io = new IO(s), b = rig(NEXT, io), db = await b.snapshot.readDraxtonProxyPermissionDatabase(io.db, { userId: 5, codes: [codes[0], codes[0]] })
  assert.equal(await db.permisoUsuario.count({ where: { usuarioId: 5, OR: [{ lectura: true }, { escritura: true }] } }), 1)
})
test('exact missing marker remains P2022; classifier rejects unrelated P2022; eligible cut deliberately tightens marker removal', async () => {
  const s = fixture(); s.missing = true; const io = new IO(s), b = rig(NEXT, io)
  const db = await b.snapshot.readDraxtonProxyPermissionDatabase(io.db, { userId: 5, codes: [codes[0], codes[0]] })
  await assert.rejects(db.usuarioAdmin.findUnique({ where: { id: 5 }, select: { permisosArea4Vivos: true } }), (e: any) =>
    e.code === 'P2022' && e.meta.column === 'usuarios_admin.permisos_area4_vivos' && b.policy.isArea4MissingAdoptionColumn(e))
  assert.equal(b.policy.isArea4MissingAdoptionColumn({ code: 'P2022', meta: { column: 'unrelated' } }), false)
  assert.equal((await result(await b.permissionCut(request(routes[0]), { draxtonScope: { userId: 5, valid: true } }))).status, 503)
  s.missing = false; s.users[0].permisosArea4Vivos = false
  assert.equal((await result(await b.permissionCut(request(routes[0]), { draxtonScope: { userId: 5, valid: true } }))).status, 403)
})
test('closed facade rejects wrong identity/select/codes/methods/raw/writes; returns copied rows', async () => {
  const io = new IO(fixture()), b = rig(NEXT, io), db = await b.snapshot.readDraxtonProxyPermissionDatabase(io.db, { userId: 5, codes: [codes[0], codes[0]] })
  for (const args of [{ where: { id: 7 }, select: { id: true } }, { where: { id: 5 }, select: { email: true } }, { where: { id: 5 }, select: { id: true, activo: true, rol: true, roles: true }, extra: true }]) await assert.rejects(db.usuarioAdmin.findUnique(args))
  assert.throws(() => db.$queryRaw); assert.throws(() => db.$transaction); assert.throws(() => db.altaServicio); assert.throws(() => db.usuarioAdmin.update)
  await assert.rejects(db.permisoArea.findUnique({ where: { codigo: 'admin.usuarios' }, select: { activo: true } }))
  await assert.rejects(db.permisoUsuario.count({ where: { usuarioId: 7, OR: [{ lectura: true }, { escritura: true }] } }))
  const select = { id: true, activo: true, rol: true, roles: true }, u = await db.usuarioAdmin.findUnique({ where: { id: 5 }, select }); u.roles.push('SUPER_ADMIN')
  assert.deepEqual(clone((await db.usuarioAdmin.findUnique({ where: { id: 5 }, select })).roles), [])
})
test('fresh next request observes revocation; concurrent requests cannot share targets; malformed/raw failure closes', async () => {
  const s = fixture(), io = new IO(s), b = rig(NEXT, io), scope = { draxtonScope: { userId: 5, valid: true } }
  assert.equal(await b.permissionCut(request(routes[0]), scope), null)
  s.users[0].activo = false
  assert.equal((await result(await b.permissionCut(request(routes[0]), scope))).status, 401)
  assert.deepEqual(io.calls, ['raw', 'raw'])
  s.users[0].activo = true
  const [a, c] = await Promise.all([b.snapshot.readDraxtonProxyPermissionDatabase(io.db, { userId: 5, codes: [codes[0], codes[0]] }), b.snapshot.readDraxtonProxyPermissionDatabase(io.db, { userId: 7, codes: [codes[0], codes[0]] })])
  await assert.rejects(a.usuarioAdmin.findUnique({ where: { id: 7 }, select: { id: true, activo: true, rol: true, roles: true } }))
  assert.equal((await c.usuarioAdmin.findUnique({ where: { id: 7 }, select: { id: true, activo: true, rol: true, roles: true } })).id, 7)
  for (const malformed of [[], [{}], [null], [{ principal: null, marker: null, grants: [], areas: [], legacyCount: '-1' }]]) {
    const broken = new IO(fixture()); broken.malformed = malformed; const x = rig(NEXT, broken)
    assert.equal((await result(await x.permissionCut(request(routes[0]), scope))).status, 503); assert.deepEqual(broken.calls, ['raw'])
  }
  const failed = new IO(fixture()); failed.rawFailure = new Error('synthetic'); const x = rig(NEXT, failed)
  assert.equal((await result(await x.permissionCut(request(routes[0]), scope))).status, 503); assert.deepEqual(failed.calls, ['raw'])
})
test('eligibility real helper: token/scope mismatch, query, next-action, wrong env/alias, Own/native/HEAD never optimize', async () => {
  const io = new IO(fixture()), b = rig(NEXT, io), t = { id: '5', userType: 'admin', impersonation: {} }, scope = { userId: 5, valid: true }
  assert.ok(b.snapshot.draxtonProxyPermissionContext(request(routes[0]), scope, t))
  for (const [r, sc, token, env] of [
    [request(routes[0] + '?usuarioId=5'), scope, t, ENV], [request(routes[0], 'HEAD'), scope, t, ENV],
    [request('/api/peticiones'), scope, t, ENV], [request(routes[0]), scope, { ...t, id: '7' }, ENV],
    [request(routes[0]), scope, { ...t, impersonation: null }, ENV], [request(routes[0]), { ...scope, valid: false }, t, ENV],
    [request(routes[0], 'GET', 'https://preview.example.invalid'), scope, t, ENV],
    [request(routes[0]), scope, t, { ...ENV, VERCEL_ENV: 'preview' }], [request(routes[0]), scope, t, { ...ENV, VERCEL_GIT_COMMIT_REF: 'staging' }],
  ]) assert.equal(b.snapshot.draxtonProxyPermissionContext(r, sc, token, env), null)
  const action = request(routes[0]); action.headers.set('next-action', 'synthetic')
  assert.equal(b.snapshot.draxtonProxyPermissionContext(action, scope, t), null)
  assert.deepEqual(io.calls, [])
})
test('GET next-action keeps exact OLD registry denial and never reads a snapshot', async () => {
  const old = new IO(fixture()), next = new IO(fixture()), a = rig(OLD, old), b = rig(NEXT, next)
  const previousRequest = request(routes[0]), proposedRequest = request(routes[0])
  previousRequest.headers.set('next-action', 'synthetic'); proposedRequest.headers.set('next-action', 'synthetic')
  const scope = { draxtonScope: { userId: 5, valid: true } }
  const previous = await result(await a.permissionCut(previousRequest, scope))
  const proposed = await result(await b.permissionCut(proposedRequest, scope))
  assert.deepEqual(proposed, previous)
  assert.equal(proposed.status, 403)
  assert.deepEqual(next.calls, old.calls)
  assert.equal(next.calls.includes('raw'), false)
})
test('native security/profile/handlers byte invariants and exact default Prisma outside Production optimization', () => {
  const hashes = JSON.parse(read(join(HERE, 'fixtures/area4-proxy-snapshot-production-reviewed-sha256.json')))
  for (const [file, expected] of Object.entries(hashes)) if (file !== 'proxy.js') assert.equal(hash(read(join(REPO, file))), expected, file)
  const prefix = OLD.indexOf('  // Rutas internas de alto riesgo fuera de Finanzas:', OLD.indexOf('export async function proxy(request)'))
  const end = OLD.indexOf('  // Las APIs financieras heredadas se comprueban', prefix)
  const nextPrefix = NEXT.indexOf('  // Rutas internas de alto riesgo fuera de Finanzas:', NEXT.indexOf('export async function proxy(request)'))
  const nextEnd = NEXT.indexOf('  // Las APIs financieras heredadas se comprueban', nextPrefix)
  assert.equal(NEXT.slice(NEXT.indexOf('export async function proxy(request)'), nextPrefix), OLD.slice(OLD.indexOf('export async function proxy(request)'), prefix), 'profileFinance and earlier closures unchanged')
  assert.equal(NEXT.slice(nextEnd), OLD.slice(end), 'dispatch/header/config/matcher unchanged')
  assert.equal(NEXT.slice(NEXT.indexOf('async function impersonationBoundary'), NEXT.indexOf('function financeAreas')), OLD.slice(OLD.indexOf('async function impersonationBoundary'), OLD.indexOf('function financeAreas')), 'native audit/MAC/scope revalidation unchanged')
  assert.doesNotMatch(NEXT.slice(nextPrefix, nextEnd), /Promise\.allSettled|Promise\.all\(\[\s*area4Registered/)
})

test('Production alias/runtime/ref/native/scope exclusions keep the exact ordinary real cut and zero raw', async () => {
  for (const option of [
    { origin: 'https://internetoperadores.com' }, { origin: 'https://www.internetoperadores.com.evil.invalid' },
    { origin: 'http://www.internetoperadores.com' }, { origin: 'https://staging.internetoperadores.com' },
    { env: { ...ENV, VERCEL_ENV: 'preview' } }, { env: { ...ENV, VERCEL_GIT_COMMIT_REF: 'staging' } },
    { scope: undefined }, { scope: { userId: 5, valid: false } },
    { route: routes[0] + '?x=1' }, { method: 'HEAD' }, { route: '/api/asistente/config', expected: null },
  ] as any[]) {
    const old = new IO(fixture()), next = new IO(fixture())
    const a = rig(OLD, old, 5, option.env ?? ENV), b = rig(NEXT, next, 5, option.env ?? ENV)
    const acting = { draxtonScope: 'scope' in option ? option.scope : { userId: 5, valid: true } }
    const r = () => request(option.route ?? routes[0], option.method ?? 'GET', option.origin ?? 'https://www.internetoperadores.com')
    assert.deepEqual(await result(await b.permissionCut(r(), acting)), await result(await a.permissionCut(r(), acting)))
    assert.deepEqual(next.calls, old.calls); assert.equal(next.calls.includes('raw'), false)
  }
})
test('invalid native token, scope identity, Production runtime or snapshot context never performs raw IO', async () => {
  const scope = { draxtonScope: { userId: 5, valid: true } }
  for (const [id, env, sc] of [
    [7, ENV, scope], [5, { ...ENV, FINANCE_STAGING_SANDBOX: '1' }, scope],
    [5, { ...ENV, IO_PRODUCTION_READ_ONLY: '1' }, scope],
    [5, { ...ENV, FINANCE_DEPLOYMENT_READ_ONLY: '1' }, scope],
    [5, { ...ENV, DATABASE_URL: 'postgresql://postgres:synthetic@wrong.invalid:34880/railway' }, scope],
    [5, ENV, { draxtonScope: { userId: 7, valid: true } }],
  ] as const) {
    const io = new IO(fixture()), b = rig(NEXT, io, id, env as typeof ENV)
    assert.equal((await result(await b.permissionCut(request(routes[0]), sc))).status, 403)
    assert.deepEqual(io.calls, [])
  }
})
test('separate simultaneous real permission cuts retain both request-local identities', async () => {
  const io = new IO(fixture()), a = rig(NEXT, io, 5), b = rig(NEXT, io, 7)
  const responses = await Promise.all([
    a.permissionCut(request(routes[0]), { draxtonScope: { userId: 5, valid: true } }),
    b.permissionCut(request(routes[0]), { draxtonScope: { userId: 7, valid: true } }),
  ])
  assert.deepEqual(responses, [null, null]); assert.deepEqual(io.calls, ['raw', 'raw'])
  assert.deepEqual(io.templates.map(t => t.values[0]).sort(), [5, 7])
})
