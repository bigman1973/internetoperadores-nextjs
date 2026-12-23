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
const PRIVATE_ROOT = '/home/ubuntu/area4-stage-performance-proposal-20261223-2256'
const REPO = HERE === PRIVATE_ROOT ? '/home/ubuntu/area4-staging-quality-20261223-0130' : resolve(HERE, '..')
const nativeRequire = createRequire(join(REPO, 'package.json'))
const read = (p: string) => readFileSync(p, 'utf8')
const clone = <T>(v: T): T => structuredClone(v)
const hash = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const OLD = read(join(HERE, 'fixtures/area4-proxy-snapshot-baseline.txt'))
assert.equal(hash(OLD), '5374aa3be6110397b8bf14f2fffb2d86ea3e36e644ab9a62199d984d20050585')

/** Applies the private proxy hunk to a string, NEVER a checkout or a subprocess. */
function candidate(): string {
  const diff = read(join(HERE, 'proposal.diff')).split('\n')
  const start = diff.indexOf('+++ b/proxy.js') + 1
  assert.ok(start > 0)
  const end = diff.findIndex((s, i) => i > start && s.startsWith('--- '))
  const lines = OLD.split('\n'); const out: string[] = []; let cursor = 0
  for (let i = start; i < (end < 0 ? diff.length : end);) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(diff[i++])
    assert.ok(h)
    const at = Number(h[1]) - 1
    out.push(...lines.slice(cursor, at)); cursor = at
    while (i < (end < 0 ? diff.length : end) && !diff[i].startsWith('@@ ')) {
      const line = diff[i++]
      if (line.startsWith('+')) out.push(line.slice(1))
      else if (line.startsWith('-')) { assert.equal(lines[cursor++], line.slice(1)) }
      else if (line.startsWith(' ')) { assert.equal(lines[cursor], line.slice(1)); out.push(lines[cursor++]) }
      else if (line === '') break
      else assert.fail('Unexpected private patch line')
    }
  }
  out.push(...lines.slice(cursor)); return out.join('\n')
}
const NEXT = HERE === PRIVATE_ROOT ? candidate() : read(join(REPO, 'proxy.js'))
const ENV = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1', AREA4_OWNER_USER_ID: '3',
  // Synthetic credential ONLY; never read a real DSN or process.env.
  DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic-fixture-only@yamanote.proxy.rlwy.net:34880/io_staging_finanzas?sslmode=require',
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
    const file = name === '@/lib/area4/draxton-proxy-permission-snapshot' && HERE === PRIVATE_ROOT ? join(HERE, 'draxton-proxy-permission-snapshot.ts')
      : name.startsWith('@/') ? join(REPO, name.slice(2) + '.ts')
      : name.startsWith('.') ? resolve(dirname(parent), name + '.ts') : assert.fail('Unexpected import: ' + name)
    // Native security machinery is NOT substituted: attempting to enter it fails this isolated test.
    assert.ok(!/\/(?:prisma|auth|impersonation|impersonation-context)\.ts$/.test(file), 'Forbidden native/connection import in bounded guard VM')
    const virtualFile = file === join(PRIVATE_ROOT, 'draxton-proxy-permission-snapshot.ts') ? join(REPO, 'lib/area4/draxton-proxy-permission-snapshot.ts') : file
    if (!cache.has(file)) cache.set(file, evaluate(read(file), n => load(n, virtualFile), env))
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
const request = (route: string, method = 'GET', origin = 'https://staging.internetoperadores.com') => new NextRequest(origin + route, { method })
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
    [request(routes[0]), scope, t, { ...ENV, VERCEL_ENV: 'production' }], [request(routes[0]), scope, t, { ...ENV, VERCEL_GIT_COMMIT_REF: 'main' }],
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
test('native security/profile/handlers byte invariants and exact default Prisma outside Stage optimization', () => {
  const hashes = JSON.parse(read(join(HERE, 'fixtures/area4-proxy-snapshot-reviewed-sha256.json')))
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
