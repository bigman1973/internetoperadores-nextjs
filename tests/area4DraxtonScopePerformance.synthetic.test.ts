import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInThisContext } from 'node:vm'
import * as crypto from 'node:crypto'
import ts from 'typescript'

/** PRIVATE DRAFT — NOT RUN. Integrate at tests/area4DraxtonScopePerformance.synthetic.test.ts.
 * currentSource=true: candidate server, contract and classifier are read from this checkout.
 * OLD is a literal frozen source fixture, verified before VM evaluation. No Git/history/path dependency.
 * Synthetic IO only: no PrismaClient, DB connection, SQL execution, runtime factory or package hook.
 */
const SOURCE = {
  currentSource: true,
  old: new URL('./fixtures/area4-performance-scope-baseline.txt', import.meta.url),
  next: new URL('../lib/area4/draxton-page-server.ts', import.meta.url),
  contract: new URL('../lib/area4/draxton-page-contract.ts', import.meta.url),
  prisma: new URL('../lib/prisma.ts', import.meta.url),
  reviewed: new URL('../lib/finanzas/conciliar-recovery-lock-sql.ts', import.meta.url),
} as const
const EXPECTED_BASELINE_SHA256 = '9cc38470d430840162b6229bb31489ea7561fdfd7573fdccac166e3caf4b4193'

type RecordValue = Record<string, unknown>
type Flags = { lectura: boolean; escritura: boolean; confirmar: boolean; exportar: boolean }
type Grant = Flags & { codigo: string }
type User = { id: number; activo: boolean; email: string; perfilAsignado: string | null; permisosArea4Vivos: boolean }
type Catalog = { id: string; codigo: string; activo: boolean }
type Permission = Flags & { id: string; usuarioId: number; areaId: string }
type Audit = { id: string; actorId: number; objetivoUsuarioId: number; operacion: string; origen: string | null; antes: unknown; despues: unknown; createdAt: Date }
type State = { users: User[]; catalog: Catalog[]; permissions: Permission[]; audits: Audit[] }
type Scope = null | { userId: number; valid: boolean; email: string; revision: string; grants: readonly Grant[] }
type SqlTemplate = { strings: readonly string[]; values: readonly unknown[] }
type Selection = { readonly [key: string]: true | { select: Selection } }
type UserRead = { where: { id: number }; select: Selection }
type PermissionRead = { where: { usuarioId: number }; select: Selection }
type AuditRead = { where: { objetivoUsuarioId: number; operacion: string; origen: string }; select: Selection; orderBy: unknown }
type Contract = { DRAXTON_PAGE_PROFILE: string; DRAXTON_PAGE_GRANTS: readonly Grant[] }
type Server = {
  DRAXTON_PAGE_AUDIT_ORIGIN: string;
  readDraxtonPageScope(database: unknown, userId: number): Promise<Scope>;
  authorizeDraxtonOperationalRequest(database: unknown, request: unknown): Promise<unknown>;
  draxtonPageRevision(value: unknown): string;
}
type Classifier = { classifyPrisma5RawSqlStatement(args: unknown): string }
const read = (file: string | URL): string => readFileSync(file, 'utf8')
const clone = <T>(value: T): T => structuredClone(value)
const ownerId = 9001, arbitraryId = 9901
const sql = (strings: TemplateStringsArray, ...values: unknown[]): SqlTemplate => ({ strings: [...strings], values })
const stageEnv = {
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview',
  DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic-fixture-only@yamanote.proxy.rlwy.net:34880/io_staging_finanzas?sslmode=require',
}
function evaluate<T>(source: string, dependencies: RecordValue, env: Record<string, string> = {}): T {
  const exports: RecordValue = {}
  const output = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  const execute = runInThisContext(`(function(exports, require, process) {\n${output}\n})`) as
    (exports: RecordValue, require: (name: string) => unknown, process: { env: Record<string, string> }) => void
  execute(exports, name => {
    if (Object.prototype.hasOwnProperty.call(dependencies, name)) return dependencies[name]
    throw new Error('Unexpected dependency in isolated source fixture: ' + name)
  }, { env: { ...env } })
  return exports as unknown as T
}
const baselineSource = read(SOURCE.old)
assert.equal(crypto.createHash('sha256').update(baselineSource).digest('hex'), EXPECTED_BASELINE_SHA256,
  'OLD must be the literal reviewed baseline, never the candidate itself')
function classifier(): Classifier {
  const text = read(SOURCE.prisma)
  // Exact classifier/extractor implementation, not a copied/reimplemented allow-list.
  const start = text.indexOf('export type RawSqlClassification =')
  const end = text.indexOf('export function impersonationPrismaMutation(', start)
  assert.ok(start >= 0 && end > start)
  const reviewed = evaluate<RecordValue>(read(SOURCE.reviewed), {})
  return evaluate<Classifier>(
    "const { REVIEWED_CONCILIAR_RECOVERY_LOCK_SQL } = require('reviewed');\n" + text.slice(start, end),
    { reviewed },
  )
}
const currentClassifier = classifier()
const realContract = evaluate<Contract>(read(SOURCE.contract), {})
function loadServer(version: 'old' | 'next', io: RecordValue = {}): Server {
  return evaluate<Server>(version === 'old' ? baselineSource : read(SOURCE.next), {
    'node:crypto': crypto, '@prisma/client': { Prisma: { sql } },
    'next/server': { NextResponse: { json: (body: unknown, options: unknown) => ({ body, options }) } },
    './draxton-page-contract': realContract,
    '@/lib/impersonation-context': {
      // Parser-result seam only: no MAC/JWT implementation is evaluated or changed.
      resolveSignedImpersonationContext: (header: string | null) => header ? { status: 'invalid' } : { status: 'absent' },
    },
    ...io,
  }, stageEnv)
}
const stage = { old: loadServer('old'), next: loadServer('next') }
const uuid = (n: number): string => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
function user(state: State, id: number): User {
  const found = state.users.find(u => u.id === id); assert.ok(found); return found
}
function record(value: unknown): RecordValue {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value)); return value as RecordValue
}
function selected(input: object | undefined, selection: Selection): RecordValue | null {
  if (!input) return null
  const row = input as RecordValue
  return Object.fromEntries(Object.entries(selection).map(([key, value]) => [key,
    value === true ? clone(row[key]) : selected(record(row[key]), value.select)]))
}
class Adapter {
  calls: string[] = []
  templates: SqlTemplate[] = []
  malformed: unknown = undefined
  throwRaw = false
  constructor(readonly state: State, readonly version: 'old' | 'next') {}
  permissions(id: number): object[] {
    return this.state.permissions.filter(p => p.usuarioId === id).map(p => ({ ...p, area: this.state.catalog.find(a => a.id === p.areaId) }))
  }
  latest(id: number, operation: string, origin: string): Audit | undefined {
    // Match the original Stage order, with no invented id tie-breaker.
    return [...this.state.audits].filter(a => a.objetivoUsuarioId === id && a.operacion === operation && a.origen === origin)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
  }
  delegate(name: string): void {
    this.calls.push(name)
    assert.equal(this.version, 'old', 'new scope must not fall back to any delegate')
  }
  get database(): unknown {
    return {
      usuarioAdmin: { findUnique: async (a: UserRead) => { this.delegate('user'); return selected(this.state.users.find(u => u.id === a.where.id), a.select) } },
      permisoUsuario: { findMany: async (a: PermissionRead) => { this.delegate('acl'); return this.permissions(a.where.usuarioId).map(r => selected(r, a.select)) } },
      auditoriaPermisosArea4: { findFirst: async (a: AuditRead) => {
        this.delegate('latest'); return selected(this.latest(a.where.objetivoUsuarioId, a.where.operacion, a.where.origen), a.select)
      } },
      $queryRaw: async (template: SqlTemplate) => {
        this.templates.push(template); this.calls.push('raw')
        assert.equal(this.version, 'next', 'old Stage reader has no raw read')
        assert.equal(currentClassifier.classifyPrisma5RawSqlStatement([template]), 'read_only', 'must pass CURRENT classifier unchanged')
        const text = template.strings.join('?')
        assert.match(text, /ORDER BY created_at DESC LIMIT 1/)
        assert.doesNotMatch(text, /created_at DESC\s*,|jsonb_agg|current_database|antes|FROM permiso_areas\)/)
        const requestedId = template.values[0] as number
        assert.deepEqual(template.values, [requestedId, requestedId, stage.old.DRAXTON_PAGE_AUDIT_ORIGIN, requestedId])
        if (this.throwRaw) throw new Error('SYNTHETIC_RAW_FAILURE')
        if (this.malformed !== undefined) return clone(this.malformed)
        const latest = this.latest(requestedId, 'PERMISO_CAMBIO', stage.old.DRAXTON_PAGE_AUDIT_ORIGIN)
        return [{ user: selected(this.state.users.find(u => u.id === requestedId), { id: true, activo: true, email: true, perfilAsignado: true, permisosArea4Vivos: true }),
          latest: latest ? { despues: clone(latest.despues) } : null,
          rows: this.permissions(requestedId).map(r => selected(r, { lectura: true, escritura: true, confirmar: true, exportar: true, area: { select: { codigo: true, activo: true } } })) }]
      },
    }
  }
}
async function differential(state: State, id: number, expected: 'valid' | 'invalid' | 'null'): Promise<{ old: Adapter; next: Adapter }> {
  const old = new Adapter(clone(state), 'old'), next = new Adapter(clone(state), 'next')
  const oldResult = await stage.old.readDraxtonPageScope(old.database, id)
  const newResult = await stage.next.readDraxtonPageScope(next.database, id)
  assert.deepEqual(newResult, oldResult, 'complete scope/email/revision/grants equality')
  if (expected === 'null') assert.equal(newResult, null)
  else { assert.notEqual(newResult, null); assert.equal(newResult?.valid, expected === 'valid') }
  return { old, next }
}

function stageFixture(): State {
  const grants = realContract.DRAXTON_PAGE_GRANTS
  const catalog = [...grants.map(g => g.codigo), ...Array.from({ length: 116 }, (_, i) => 'synthetic.stage.denied.' + i)].map((codigo, i) => ({ id: 'stage-area-' + i, codigo, activo: i !== 121 }))
  const u: User = { id: 5, activo: true, email: 'target@example.invalid', perfilAsignado: realContract.DRAXTON_PAGE_PROFILE, permisosArea4Vivos: true }
  const permissions = catalog.map((a, i) => { const desired = grants.find(g => g.codigo === a.codigo); return { id: 'stage-permission-' + i, usuarioId: 5, areaId: a.id,
    lectura: desired?.lectura ?? false, escritura: desired?.escritura ?? false, confirmar: false, exportar: false } })
  const revision = stage.old.draxtonPageRevision({ userId: 5, activo: u.activo, permisosArea4Vivos: u.permisosArea4Vivos, perfilAsignado: u.perfilAsignado,
    grants: catalog.map((a, i) => ({ codigo: a.codigo, lectura: permissions[i].lectura, escritura: permissions[i].escritura, confirmar: false, exportar: false })) })
  return { users: [u], permissions, catalog, audits: [{ id: uuid(1), actorId: ownerId, objetivoUsuarioId: 5, operacion: 'PERMISO_CAMBIO', origen: stage.old.DRAXTON_PAGE_AUDIT_ORIGIN,
    antes: null, despues: { usuarioId: 5, perfilAsignado: realContract.DRAXTON_PAGE_PROFILE, revision }, createdAt: new Date('2026-12-22T00:00:00.000Z') }] }
}
test('Stage remains compact original policy 122; no target/no IO, no pair/catalog/identity/fullhistory promotion', async () => {
  const base = stageFixture(); assert.equal(base.permissions.length, 122)
  const rig = await differential(base, 5, 'valid'); assert.equal(rig.old.calls.length, 3); assert.equal(rig.next.calls.length, 1)
  const nonTarget = await differential(base, arbitraryId, 'null'); assert.equal(nonTarget.old.calls.length, 0); assert.equal(nonTarget.next.calls.length, 0)
  for (const mutate of [
    (s: State) => { s.permissions.pop() },
    (s: State) => { s.permissions.push({ ...s.permissions[121], id: 'extra', areaId: s.catalog[0].id }) },
    (s: State) => { s.permissions[121].lectura = true }, (s: State) => { s.catalog[0].activo = false },
    (s: State) => { user(s, 5).perfilAsignado = null }, (s: State) => { s.audits[0].despues = null },
    (s: State) => { s.audits[0].despues = { revision: 'wrong' } },
  ]) { const state = clone(base); mutate(state); await differential(state, 5, 'invalid') }
  const irrelevantLatest = clone(base)
  irrelevantLatest.audits.push({ ...clone(base.audits[0]), id: uuid(2), operacion: 'OTHER', despues: null, createdAt: new Date('2026-12-23') })
  await differential(irrelevantLatest, 5, 'valid')
  const nullLatest = clone(base); nullLatest.users = []; nullLatest.audits[0].despues = null
  await differential(nullLatest, 5, 'invalid')
  const noScope = clone(base); user(noScope, 5).perfilAsignado = null; noScope.audits = []
  await differential(noScope, 5, 'null')
})

test('Stage removed/changed marker, receipt JSON null and missing-user distinctions remain fail closed', async () => {
  for (const marker of [null, 'area4:staging:draxton-pages:unknown', 'unrelated']) {
    const state = stageFixture(); user(state, 5).perfilAsignado = marker
    await differential(state, 5, 'invalid')
  }
  const noAudit = stageFixture(); noAudit.audits = []
  await differential(noAudit, 5, 'invalid')
  const missingUser = stageFixture(); missingUser.users = []; missingUser.audits = []
  await differential(missingUser, 5, 'null')
  for (const id of [ownerId, 0, -1]) {
    const rig = await differential(stageFixture(), id, 'null')
    assert.deepEqual(rig.old.calls, []); assert.deepEqual(rig.next.calls, [])
  }
})

test('Stage malformed/failed raw throws and never tries a delegate fallback', async () => {
  const malformedRows = [[], [{}], [null], [{ user: null, latest: null, rows: null }],
    [{ user: null, latest: {}, rows: [] }], [{ user: null, latest: [], rows: [] }],
    [{ user: { ...stageFixture().users[0], id: 7 }, latest: null, rows: [] }],
    [{ user: null, latest: null, rows: [{ lectura: true, escritura: false, confirmar: false, exportar: false, area: null }] }]]
  for (const malformed of malformedRows) {
    const adapter = new Adapter(stageFixture(), 'next'); adapter.malformed = malformed
    await assert.rejects(() => stage.next.readDraxtonPageScope(adapter.database, 5))
    assert.deepEqual(adapter.calls, ['raw'])
  }
  const failed = new Adapter(stageFixture(), 'next'); failed.throwRaw = true
  await assert.rejects(() => stage.next.readDraxtonPageScope(failed.database, 5))
  assert.deepEqual(failed.calls, ['raw'])
})

test('Stage first scope IO failure is denied by the real authorizer before native/business dispatch', async () => {
  const calls: string[] = []
  const module = loadServer('next', {
    'next-auth/jwt': { getToken: async () => { calls.push('token'); return { id: '5', userType: 'admin' } } },
    '@/lib/impersonation': {
      nextAuthSessionCookieName: () => 'synthetic-native-cookie',
      resolveLiveImpersonation: async () => { calls.push('native'); throw new Error('UNEXPECTED_NATIVE') },
    },
    'next-auth': { getServerSession: async () => { calls.push('session'); return { user: { id: '5', userType: 'admin' } } } },
    '@/lib/auth': { authOptions: {} },
  })
  const adapter = new Adapter(stageFixture(), 'next'); adapter.throwRaw = true
  const result = record(await module.authorizeDraxtonOperationalRequest(adapter.database, {
    headers: new Headers(), cookies: { getAll: () => [] },
  }))
  assert.equal(result.ok, false)
  assert.equal(record(record(result.response).options).status, 403)
  assert.deepEqual(calls, ['token', 'session']); assert.deepEqual(adapter.calls, ['raw'])
})

test('Stage invalid signed header/legacy acting header deny before session, scope or any SELECT; same old/new', async () => {
  for (const version of ['old', 'next'] as const) for (const headers of [
    new Headers({ 'x-io-impersonation-context': 'synthetic-invalid-parser-result' }), new Headers({ 'x-io-acting-session': '1' }),
  ]) {
    const adapter = new Adapter(stageFixture(), version)
    const result = record(await stage[version].authorizeDraxtonOperationalRequest(adapter.database, { headers }))
    assert.equal(result.ok, false); assert.deepEqual(adapter.calls, [])
  }
})

test('Stage predicate/hash/authorizer source blocks remain byte-identical', () => {
  const oldStage = baselineSource, newStage = read(SOURCE.next)
  const range = (source: string, from: string, to: string): string => {
    const start = source.indexOf(from), end = source.indexOf(to, start)
    assert.ok(start >= 0 && end > start, 'literal invariant boundaries must exist')
    return source.slice(start, end)
  }
  assert.equal(range(newStage, 'export function draxtonPageRevision', 'type DraxtonStageScopeUser ='), range(oldStage, 'export function draxtonPageRevision', '/** null is exclusively'))
  assert.equal(newStage.slice(newStage.indexOf('export function draxtonScopeCapability')), oldStage.slice(oldStage.indexOf('export function draxtonScopeCapability')))
})
