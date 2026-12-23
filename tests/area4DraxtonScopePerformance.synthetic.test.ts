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
const EXPECTED_BASELINE_SHA256 = '4f28012375bea5fceddb0167f7b365e9e24f59cbd8ff0584fce354d9f172eb51'

type RecordValue = Record<string, unknown>
type Flags = { lectura: boolean; escritura: boolean; confirmar: boolean; exportar: boolean }
type Grant = Flags & { codigo: string }
type User = { id: number; nombre: string; email: string; activo: boolean; rol: string; roles: string[]; perfilAsignado: string | null; permisosArea4Vivos: boolean }
type Catalog = { id: string; codigo: string; activo: boolean }
type Permission = Flags & { id: string; usuarioId: number; areaId: string }
type Audit = { id: string; actorId: number; objetivoUsuarioId: number | null; operacion: string; origen: string | null; antes: unknown; despues: unknown; createdAt: Date; wireTimestamp?: string }
type State = { users: User[]; catalog: Catalog[]; permissions: Permission[]; audits: Audit[] }
type Binding = { ownerId: number; targets: Array<{ id: number; identityHash: string }> }
type Target = Omit<User, 'id' | 'nombre' | 'email'> & { userId: number; identityHash: string; rows: Array<Flags & Catalog & { areaId: string }> }
type Scope = null | { userId: number; valid: boolean; email: string; revision: string; grants: readonly Grant[]; reason?: string }
type SqlTemplate = { strings: readonly string[]; values: readonly unknown[] }
type Selection = { readonly [key: string]: true | { select: Selection } }
type UserRead = { where: { id: number }; select: Selection }
type PermissionRead = { where: { usuarioId: number }; select: Selection; orderBy?: unknown }
type AuditRead = { where: { objetivoUsuarioId: number | { in: number[] }; operacion?: string; origen?: string }; select: Selection; orderBy: unknown; take?: number; skip?: number }
type Contract = {
  DRAXTON_PAGE_PROFILE: string; DRAXTON_PAGE_GRANTS: readonly Grant[]; DRAXTON_PAGE_AUDIT_ORIGIN?: string;
  DRAXTON_PRODUCTION_BINDING_HASH?: string; DRAXTON_PRODUCTION_TARGET_BINDING_HINTS?: readonly { id: number; identityHash: string }[];
  draxtonExactAcl(rows: readonly Grant[]): boolean;
}
type Server = {
  DRAXTON_PRODUCTION_RECEIPT_SCHEMA: string; DRAXTON_PRODUCTION_BEFORE_SCHEMA: string; DRAXTON_PAGE_AUDIT_ORIGIN: string;
  readDraxtonPageScope(database: unknown, userId: number): Promise<Scope>;
  authorizeDraxtonOperationalRequest(database: unknown, request: unknown): Promise<unknown>;
  draxtonIdentityHash(nombre: string, email: string): string; draxtonBindingHash(binding: Binding): string;
  draxtonBindingValid(binding: Binding, ownerId: number, expected?: string): boolean;
  draxtonStateHash(value: unknown): string; draxtonTargetRevision(value: unknown): string;
  draxtonPostRevision(value: unknown): string; draxtonSnapshotRevision(value: unknown): string;
  draxtonPageRevision(value: unknown): string; draxtonParseReceipt(value: unknown, ownerId: number): unknown;
}
type Classifier = { classifyPrisma5RawSqlStatement(args: unknown): string }
const read = (file: string | URL): string => readFileSync(file, 'utf8')
const clone = <T>(value: T): T => structuredClone(value)
const ownerId = 9001, firstId = 9101, secondId = 9102, arbitraryId = 9901
const sql = (strings: TemplateStringsArray, ...values: unknown[]): SqlTemplate => ({ strings: [...strings], values })
const productionEnv = {
  VERCEL_ENV: 'production', AREA4_OWNER_USER_ID: String(ownerId),
  DATABASE_URL: 'postgresql://postgres:synthetic-fixture-only@yamanote.proxy.rlwy.net:34880/railway?sslmode=require',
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
const realContract = evaluate<Contract>(read(SOURCE.contract), {}, productionEnv)
function loadServer(version: 'old' | 'next', contract = realContract): Server {
  return evaluate<Server>(version === 'old' ? baselineSource : read(SOURCE.next), {
    'node:crypto': crypto, '@prisma/client': { Prisma: { sql } },
    'next/server': { NextResponse: { json: (body: unknown, options: unknown) => ({ body, options }) } },
    './policy': { configuredArea4OwnerId: () => ownerId }, './draxton-page-contract': contract,
    '@/lib/impersonation-context': {
      // Parser-result fixture only. This suite does not assess MAC/JWT or alter their implementation.
      resolveSignedImpersonationContext: (header: string | null) => header ? { status: 'invalid' } : { status: 'absent' },
    },
  }, productionEnv)
}
const originalProduction = loadServer('old')
const originalNextProduction = loadServer('next')
const baseUsers: User[] = [
  { id: ownerId, nombre: 'Synthetic owner', email: 'owner@example.invalid', activo: true, rol: 'SUPER_ADMIN', roles: ['SUPER_ADMIN'], perfilAsignado: null, permisosArea4Vivos: false },
  ...[firstId, secondId].map((id, i) => ({ id, nombre: 'Synthetic target ' + i, email: `target${i}@example.invalid`, activo: true, rol: 'GERENTE', roles: ['GERENTE'], perfilAsignado: 'Synthetic before', permisosArea4Vivos: false })),
  { id: arbitraryId, nombre: 'Synthetic arbitrary', email: 'arbitrary@example.invalid', activo: true, rol: 'VISOR', roles: [], perfilAsignado: null, permisosArea4Vivos: false },
]
const binding: Binding = { ownerId, targets: baseUsers.slice(1, 3).map(u => ({ id: u.id, identityHash: originalProduction.draxtonIdentityHash(u.nombre, u.email) })) }
const fixtureHash = originalProduction.draxtonBindingHash(binding)
const fixtureContract: Contract = Object.freeze({ ...realContract,
  DRAXTON_PRODUCTION_BINDING_HASH: fixtureHash, DRAXTON_PRODUCTION_TARGET_BINDING_HINTS: binding.targets,
})
const production = { old: loadServer('old', fixtureContract), next: loadServer('next', fixtureContract) }
const server = production.old
const uuid = (n: number): string => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
function user(state: State, id: number): User {
  const found = state.users.find(u => u.id === id); assert.ok(found); return found
}
function target(state: State, id: number): Target {
  const u = user(state, id)
  return { userId: u.id, identityHash: server.draxtonIdentityHash(u.nombre, u.email), activo: u.activo, rol: u.rol,
    roles: [...u.roles], perfilAsignado: u.perfilAsignado, permisosArea4Vivos: u.permisosArea4Vivos,
    rows: state.permissions.filter(p => p.usuarioId === id).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(p => {
      const a = state.catalog.find(a => a.id === p.areaId); assert.ok(a)
      return { id: p.id, areaId: p.areaId, codigo: a.codigo, activo: a.activo,
        lectura: p.lectura, escritura: p.escritura, confirmar: p.confirmar, exportar: p.exportar }
    }) }
}
function owner(state: State): unknown {
  const u = user(state, ownerId)
  return { id: u.id, identityHash: server.draxtonIdentityHash(u.nombre, u.email), activo: u.activo, rol: u.rol, roles: [...u.roles] }
}
function wireTime(a: Audit): string { return a.wireTimestamp ?? a.createdAt.toISOString().replace(/(\.\d{3})Z$/, '$1000Z') }
function auditOrder(a: Audit, b: Audit): number {
  const at = wireTime(a), bt = wireTime(b)
  return at < bt ? 1 : at > bt ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}
function benign(id: number, n: number): Audit {
  return { id: uuid(id * 1000 + n), actorId: ownerId, objetivoUsuarioId: id, operacion: 'OTHER', origen: null,
    antes: null, despues: { synthetic: true }, createdAt: new Date(Date.UTC(2026, 10, 1, 0, 0, n)) }
}
function appliedFixture(historySize = 101): State {
  const grants = realContract.DRAXTON_PAGE_GRANTS
  const existingCodes = [...grants.slice(0, 4).map(g => g.codigo), 'synthetic.denied.1', 'synthetic.denied.2', 'synthetic.denied.3', 'synthetic.denied.4']
  const catalog = [...existingCodes, 'empleado.portal', 'empleado.peticiones', 'synthetic.unrelated'].map((codigo, i) => ({ id: 'area-' + String(i).padStart(3, '0'), codigo, activo: true }))
  const state: State = { users: clone(baseUsers), catalog, permissions: [], audits: [] }
  for (const id of [firstId, secondId]) {
    state.permissions.push(...existingCodes.map((codigo, i) => ({ id: 'permission-' + id + '-' + i, usuarioId: id,
      areaId: catalog.find(a => a.codigo === codigo)!.id, lectura: i < 6, escritura: i < 6, confirmar: i === 7, exportar: i === 7 })))
    for (let i = 0; i < Math.max(0, historySize - 1); i++) state.audits.push(benign(id, i))
  }
  const beforeTargets = [firstId, secondId].map(id => target(state, id))
  const priorAuditIds = [firstId, secondId].map(userId => ({ userId, auditId: [...state.audits].sort(auditOrder).find(a => a.objetivoUsuarioId === userId)?.id ?? null }))
  const confirmedRevision = server.draxtonSnapshotRevision({ owner: owner(state), catalog, targets: beforeTargets, latestAuditIds: priorAuditIds })
  const createdRows: Array<Permission & Catalog & { beforeExists: false }> = []
  for (const id of [firstId, secondId]) {
    for (const p of state.permissions.filter(p => p.usuarioId === id)) {
      const area = catalog.find(a => a.id === p.areaId)!; const desired = grants.find(g => g.codigo === area.codigo)
      Object.assign(p, { lectura: desired?.lectura ?? false, escritura: desired?.escritura ?? false, confirmar: false, exportar: false })
    }
    for (const codigo of ['empleado.portal', 'empleado.peticiones']) {
      const area = catalog.find(a => a.codigo === codigo)!; const desired = grants.find(g => g.codigo === codigo)!
      const row = { id: 'created-' + id + '-' + codigo, usuarioId: id, areaId: area.id,
        lectura: desired.lectura, escritura: desired.escritura, confirmar: false, exportar: false }
      state.permissions.push(row); createdRows.push({ ...row, codigo, activo: area.activo, beforeExists: false })
    }
    Object.assign(user(state, id), { perfilAsignado: fixtureContract.DRAXTON_PAGE_PROFILE, permisosArea4Vivos: true })
  }
  const postStates = [firstId, secondId].map(id => target(state, id))
  const evidence = { backup: { verified: true, snapshotHash: '1'.repeat(64), archiveHash: '2'.repeat(64), verificationHash: '3'.repeat(64), verifiedAt: '2026-12-20T00:00:00.000Z' },
    ready: { status: 'READY', target: 'production', origin: 'https://www.internetoperadores.com', deployedSha: 'a'.repeat(40), deploymentId: 'synthetic', proofHash: '4'.repeat(64), newReady: true },
    destination: { database: 'railway', user: 'postgres', proofHash: '5'.repeat(64) }, ownerIdentityHash: binding.targets[0].identityHash }
  evidence.ownerIdentityHash = server.draxtonIdentityHash(baseUsers[0].nombre, baseUsers[0].email)
  const before2 = { schema: server.DRAXTON_PRODUCTION_BEFORE_SCHEMA, operationId: 'synthetic-perf-operation-0001', binding, bindingHash: fixtureHash,
    deployedSha: 'a'.repeat(40), evidence, owner: owner(state), catalog: clone(catalog), targets: beforeTargets, postStates, createdRows, priorAuditIds, confirmedRevision }
  const before2Hash = server.draxtonStateHash(before2)
  if (historySize > 0) for (const id of [firstId, secondId]) {
    const receipt = { schema: server.DRAXTON_PRODUCTION_RECEIPT_SCHEMA, kind: 'APPLIED', operationId: before2.operationId,
      usuarioId: id, binding, bindingHash: fixtureHash, deployedSha: before2.deployedSha, before2, before2Hash,
      revision: server.draxtonTargetRevision(postStates.find(t => t.userId === id)), postRevision: server.draxtonPostRevision(postStates),
      durableBefore2: { before2Hash, fsynced: true, directoryFsynced: true, exclusive: true, mode: 0o600 } }
    state.audits.push({ id: uuid(50000 + id), actorId: ownerId, objetivoUsuarioId: id, operacion: 'PERMISO_CAMBIO', origen: server.DRAXTON_PAGE_AUDIT_ORIGIN,
      antes: clone(before2), despues: receipt, createdAt: new Date('2026-12-22T00:00:00.000Z') })
  }
  return state
}
function record(value: unknown): RecordValue {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value)); return value as RecordValue
}
function receiptFor(state: State, id: number): RecordValue {
  const audit = state.audits.find(a => a.objetivoUsuarioId === id && a.origen === server.DRAXTON_PAGE_AUDIT_ORIGIN)
  assert.ok(audit); return record(audit.despues)
}
function rolledBackFixture(): State {
  const state = appliedFixture(101)
  const originals = [firstId, secondId].map(id => state.audits.find(a => a.objetivoUsuarioId === id && a.origen === server.DRAXTON_PAGE_AUDIT_ORIGIN)!)
  const before = record(record(originals[0].despues).before2)
  const beforeTargets = before.targets as Target[]
  const references = originals.map(a => ({ userId: a.objetivoUsuarioId, auditId: a.id }))
  state.permissions = beforeTargets.flatMap(t => t.rows.map(r => ({ id: r.id, areaId: r.areaId, usuarioId: t.userId,
    lectura: r.lectura, escritura: r.escritura, confirmar: r.confirmar, exportar: r.exportar })))
  for (const t of beforeTargets) {
    Object.assign(user(state, t.userId), { perfilAsignado: t.perfilAsignado, permisosArea4Vivos: t.permisosArea4Vivos })
    const applied = record(originals.find(a => a.objetivoUsuarioId === t.userId)!.despues)
    state.audits.push({ id: uuid(60000 + t.userId), actorId: ownerId, objetivoUsuarioId: t.userId, operacion: 'PERMISO_CAMBIO', origen: server.DRAXTON_PAGE_AUDIT_ORIGIN,
      antes: clone(before), despues: { ...clone(applied), kind: 'ROLLED_BACK', revision: server.draxtonTargetRevision(t),
        restoredRevision: server.draxtonPostRevision(beforeTargets), rollbackOfAuditIds: references }, createdAt: new Date('2026-12-23T00:00:00.000Z') })
  }
  return state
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
  destination = 'railway'
  constructor(readonly state: State, readonly version: 'old' | 'next') {}
  auditRows(args: AuditRead): Audit[] {
    const ids = typeof args.where.objetivoUsuarioId === 'number' ? [args.where.objetivoUsuarioId] : args.where.objetivoUsuarioId.in
    const filtered = this.state.audits.filter(a => ids.includes(a.objetivoUsuarioId as number)
      && (args.where.operacion === undefined || a.operacion === args.where.operacion)
      && (args.where.origen === undefined || a.origen === args.where.origen))
    return filtered.sort(auditOrder)
  }
  permissions(id: number): object[] {
    return this.state.permissions.filter(p => p.usuarioId === id).map(p => ({ ...p, area: this.state.catalog.find(a => a.id === p.areaId) }))
  }
  delegate(name: string): void {
    this.calls.push(name)
    assert.equal(this.version, 'old', 'new scope must not fall back to any delegate')
  }
  get database(): unknown {
    return {
      usuarioAdmin: { findUnique: async (a: UserRead) => { this.delegate('user'); return selected(this.state.users.find(u => u.id === a.where.id), a.select) } },
      permisoArea: { findMany: async (a: { select: Selection }) => { this.delegate('catalog'); return [...this.state.catalog].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(r => selected(r, a.select)) } },
      permisoUsuario: { findMany: async (a: PermissionRead) => { this.delegate('acl'); const rows = this.permissions(a.where.usuarioId); if (a.orderBy) rows.sort((a, b) => String(record(a).id).localeCompare(String(record(b).id))); return rows.map(r => selected(r, a.select)) } },
      auditoriaPermisosArea4: {
        findFirst: async (a: AuditRead) => { this.delegate('latest'); return selected(this.auditRows(a)[0], a.select) },
        findMany: async (a: AuditRead) => { this.delegate('history'); const from = a.skip ?? 0; return this.auditRows(a).slice(from, a.take === undefined ? undefined : from + a.take).map(r => selected(r, a.select)) },
      },
      $queryRaw: async (template: SqlTemplate) => {
        this.templates.push(template); this.calls.push('raw')
        assert.equal(currentClassifier.classifyPrisma5RawSqlStatement([template]), 'read_only', 'must pass CURRENT classifier unchanged')
        const text = template.strings.join('?')
        if (/SELECT current_database\(\)/.test(text)) return [{ database_name: this.destination, database_user: 'postgres' }]
        assert.equal(this.version, 'next', 'old server only has its original identity raw read')
        if (this.throwRaw) throw new Error('SYNTHETIC_RAW_FAILURE')
        if (this.malformed !== undefined) return clone(this.malformed)
        const requestedId = template.values[0] as number
        assert.match(text, /ORDER BY h\."createdAt" DESC, h\.id DESC/)
        assert.doesNotMatch(text, /LIMIT|OFFSET|jsonb_agg|password_hash|importe|coste|nomina/i)
        assert.deepEqual(template.values, [requestedId, ownerId, firstId, secondId, firstId, secondId, requestedId, firstId, secondId])
        const ids = new Set([requestedId, firstId, secondId])
        return [{ users: clone(this.state.users.filter(u => ids.has(u.id) || u.id === ownerId)),
          permissions: [firstId, secondId].flatMap(id => this.permissions(id)).sort((a, b) => String(record(a).id).localeCompare(String(record(b).id))),
          catalog: clone([...this.state.catalog].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
          history: [...this.state.audits].filter(a => ids.has(a.objetivoUsuarioId as number)).sort(auditOrder).map(a => {
            const { wireTimestamp: _wire, ...row } = a
            return { ...clone(row), createdAt: wireTime(a) }
          }) }]
      },
    }
  }
}
async function differential(state: State, id: number, expected: 'valid' | 'invalid' | 'null'): Promise<{ old: Adapter; next: Adapter }> {
  const modules = production
  const old = new Adapter(clone(state), 'old'), next = new Adapter(clone(state), 'next')
  const oldResult = await modules.old.readDraxtonPageScope(old.database, id)
  const newResult = await modules.next.readDraxtonPageScope(next.database, id)
  assert.deepEqual(newResult, oldResult, 'complete scope/reason/email/revision/grants equality')
  if (expected === 'null') assert.equal(newResult, null)
  else { assert.notEqual(newResult, null); assert.equal(newResult?.valid, expected === 'valid') }
  return { old, next }
}

test('immutable shipped binding still rejects synthetic fixtures; no runtime override was added', () => {
  assert.notEqual(fixtureHash, realContract.DRAXTON_PRODUCTION_BINDING_HASH)
  assert.equal(originalProduction.draxtonBindingValid(binding, ownerId), false)
  assert.equal(originalNextProduction.draxtonBindingValid(binding, ownerId), false)
  assert.equal(production.old.draxtonBindingValid(binding, ownerId), true)
  assert.equal(production.next.draxtonBindingValid(binding, ownerId), true)
})

test('Production exact history sizes 0/99/100/101/200 per target, old pagination retained by fixture, new one evidence SELECT', async () => {
  for (const size of [0, 99, 100, 101, 200]) {
    const state = appliedFixture(size)
    for (const id of [firstId, secondId]) {
      assert.equal(state.audits.filter(a => a.objetivoUsuarioId === id).length, size)
      const rig = await differential(state, id, size === 0 ? 'invalid' : 'valid')
      assert.equal(rig.next.calls.filter(x => x === 'raw').length, size === 0 ? 1 : 2)
      if (size > 0) assert.equal(rig.old.calls.length, 10 + Math.floor(size / 100) + 1 + Math.floor(2 * size / 100) + 1)
      assert.equal(rig.next.calls.some(c => c !== 'raw'), false)
    }
  }
})

test('Production pair-history boundary itself is 99/100/101/200, not only the requested-user subset', async () => {
  for (const size of [99, 100, 101, 200]) {
    const state = appliedFixture(1)
    const oldSecond = state.audits.find(a => a.objetivoUsuarioId === secondId)!
    // Ordinary non-namespace rows after apply invalidate latest/lineage; they must never be trimmed away.
    for (let i = 0; i < size - 2; i++) state.audits.push({ ...benign(secondId, i), createdAt: new Date('2026-12-22T01:00:00.000Z') })
    assert.ok(state.audits.includes(oldSecond)); assert.equal(state.audits.length, size)
    await differential(state, firstId, 'invalid')
  }
})

test('all history is visible: old namespace/origin, malformed receipt, duplicate and partial pair fail closed', async () => {
  const cases: Array<(s: State) => void> = [
    s => { s.audits.find(a => a.objetivoUsuarioId === secondId && a.operacion === 'PERMISO_CAMBIO')!.despues = { schema: 'area4.production.draxton-pages.altered' } },
    s => { s.audits.find(a => a.objetivoUsuarioId === secondId && a.operacion === 'PERMISO_CAMBIO')!.origen = 'alien' },
    s => { s.audits = s.audits.filter(a => !(a.objetivoUsuarioId === secondId && a.operacion === 'PERMISO_CAMBIO')) },
    s => { const a = s.audits.find(a => a.operacion === 'PERMISO_CAMBIO')!; s.audits.push({ ...clone(a), id: uuid(70001) }) },
    s => { s.audits.push({ ...benign(secondId, 999), antes: { schema: 'area4.unknown.draxton-pages.old' } }) },
    s => { receiptFor(s, firstId).before2Hash = '0'.repeat(64) },
    s => { receiptFor(s, firstId).binding = { ownerId: ownerId + 1, targets: binding.targets } },
    s => { record(receiptFor(s, firstId).durableBefore2).fsynced = false },
  ]
  for (const mutate of cases) { const state = appliedFixture(101); mutate(state); await differential(state, firstId, 'invalid') }
})

test('marker removal stays identifiable and invalid; marker alone/malformed receipts cannot reopen legacy', async () => {
  const removed = appliedFixture(101); user(removed, firstId).perfilAsignado = null
  await differential(removed, firstId, 'invalid')
  for (const marker of [null, 'area4:production:draxton-pages:unknown', fixtureContract.DRAXTON_PAGE_PROFILE]) {
    const state = appliedFixture(0); user(state, firstId).perfilAsignado = marker
    await differential(state, firstId, 'invalid')
  }
})

test('no-hint arbitrary user and owner: complete OWN history at 0/99/100/101/200, including an old namespace', async () => {
  for (const id of [arbitraryId, ownerId]) for (const size of [0, 99, 100, 101, 200]) {
    const state = appliedFixture(1)
    state.audits.push(...Array.from({ length: size }, (_, i) => benign(id, i)))
    const rig = await differential(state, id, 'null')
    assert.equal(rig.next.calls.length, 1)
    assert.equal(rig.old.calls.length, 1 + Math.floor(size / 100) + 1)
    if (size > 0) {
      const oldest = state.audits.find(a => a.objetivoUsuarioId === id)!
      oldest.antes = { schema: 'area4.alien.draxton-pages.old' }
      await differential(state, id, 'invalid')
    }
  }
  const overlap = appliedFixture(1)
  Object.assign(user(overlap, arbitraryId), { nombre: user(overlap, firstId).nombre, email: user(overlap, firstId).email, permisosArea4Vivos: true })
  overlap.audits.push({ ...benign(arbitraryId, 1), origen: 'area4/alien/draxton-pages/v0' })
  await differential(overlap, arbitraryId, 'invalid')
})

test('owner, other-target, ACL, catalog, PK, false/null, and latest-other-operation drift preserve exact denial', async () => {
  const cases: Array<(s: State) => void> = [
    s => { user(s, ownerId).activo = false }, s => { user(s, ownerId).nombre += ' changed' },
    s => { user(s, ownerId).rol = 'VISOR' }, s => { s.users = s.users.filter(u => u.id !== ownerId) },
    s => { user(s, secondId).email = 'changed@example.invalid' }, s => { user(s, secondId).activo = false },
    s => { user(s, secondId).roles.push('EXTRA') }, s => { s.users = s.users.filter(u => u.id !== secondId) },
    s => { s.permissions.find(p => p.usuarioId === secondId)!.exportar = true },
    s => { s.permissions.find(p => p.usuarioId === secondId)!.id += '-changed' },
    s => { s.permissions = s.permissions.filter(p => !(p.usuarioId === secondId && p.id.startsWith('created-'))) },
    s => { s.catalog[0].activo = false }, s => { s.catalog.push({ id: 'zz-new', codigo: 'synthetic.new', activo: false }) },
    s => { s.users = s.users.filter(u => u.id !== firstId) },
    s => { s.catalog[s.catalog.length - 1].codigo += '.changed' },
    s => { s.audits.push({ ...benign(secondId, 999), createdAt: new Date('2026-12-23T00:00:00.000Z') }) },
  ]
  for (const mutate of cases) { const state = appliedFixture(101); mutate(state); await differential(state, firstId, 'invalid') }
})

test('full rollback pair alone permits null; malformed lineage/restored revision/partial rollback stay closed', async () => {
  for (const id of [firstId, secondId]) await differential(rolledBackFixture(), id, 'null')
  for (const mutate of [
    (s: State) => { s.audits = s.audits.filter(a => !(a.objetivoUsuarioId === secondId && record(a.despues).kind === 'ROLLED_BACK')) },
    (s: State) => { const r = s.audits.find(a => a.objetivoUsuarioId === firstId && record(a.despues).kind === 'ROLLED_BACK')!; record(r.despues).restoredRevision = 'f'.repeat(64) },
    (s: State) => { const r = s.audits.find(a => a.objetivoUsuarioId === firstId && record(a.despues).kind === 'ROLLED_BACK')!; record(r.despues).rollbackOfAuditIds = [] },
    (s: State) => { s.audits.find(a => a.objetivoUsuarioId === secondId && record(a.despues).kind === 'APPLIED')!.origen = 'alien' },
  ]) { const state = rolledBackFixture(); mutate(state); await differential(state, firstId, 'invalid') }
})

test('SQL ordering preserves equal-date id tie and microseconds before JS Date normalization', async () => {
  const tie = appliedFixture(1)
  tie.audits.push({ ...benign(firstId, 900), id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', createdAt: new Date('2026-12-22T00:00:00.000Z'), origen: 'area4/alien/draxton-pages/v0' })
  await differential(tie, firstId, 'invalid')
  const micro = appliedFixture(1)
  const applied = micro.audits.find(a => a.objetivoUsuarioId === firstId)!
  applied.wireTimestamp = '2026-12-22T00:00:00.000002Z'
  micro.audits.push({ ...benign(firstId, 901), id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', createdAt: new Date('2026-12-22T00:00:00.000Z'), wireTimestamp: '2026-12-22T00:00:00.000001Z' })
  await differential(micro, firstId, 'valid')
  const integerActor = appliedFixture(101)
  integerActor.audits.find(a => a.operacion === 'OTHER')!.actorId = 0
  await differential(integerActor, firstId, 'valid')
})

test('Production malformed/failed raw never tries delegate fallback and unavailable is invalid', async () => {
  for (const malformed of [[], [{}], [null], [{ users: [], permissions: [], catalog: [], history: null }]]) {
    const adapter = new Adapter(appliedFixture(101), 'next'); adapter.malformed = malformed
    const result = await production.next.readDraxtonPageScope(adapter.database, firstId)
    assert.notEqual(result, null); assert.equal(result?.valid, false)
    assert.deepEqual(adapter.calls, ['raw'])
  }
  const failed = new Adapter(appliedFixture(101), 'next'); failed.throwRaw = true
  assert.equal((await production.next.readDraxtonPageScope(failed.database, firstId))?.valid, false)
  assert.deepEqual(failed.calls, ['raw'])
  const wrongDestination = new Adapter(appliedFixture(101), 'next'); wrongDestination.destination = 'wrong'
  assert.equal((await production.next.readDraxtonPageScope(wrongDestination.database, firstId))?.valid, false)
  assert.deepEqual(wrongDestination.calls, ['raw', 'raw'])
})

test('Production invalid signed header/legacy acting header deny before native session, scope, any SELECT; same old/new', async () => {
  for (const version of ['old', 'next'] as const) for (const headers of [
    new Headers({ 'x-io-impersonation-context': 'synthetic-invalid-parser-result' }), new Headers({ 'x-io-acting-session': '1' }),
  ]) {
    const adapter = new Adapter(appliedFixture(101), version)
    const result = record(await production[version].authorizeDraxtonOperationalRequest(adapter.database, { headers }))
    assert.equal(result.ok, false); assert.deepEqual(adapter.calls, [])
  }
})

test('native snapshot and all predicate/hash/authorizer source blocks remain byte-identical', () => {
  const oldProduction = read(SOURCE.old), newProduction = read(SOURCE.next)
  const range = (source: string, from: string, to: string): string => {
    const start = source.indexOf(from), end = source.indexOf(to, start)
    assert.ok(start >= 0 && end > start, 'literal invariant boundaries must exist')
    return source.slice(start, end)
  }
  assert.equal(range(newProduction, 'export function draxtonSha256', 'export const DRAXTON_AUDIT_SELECT'), range(oldProduction, 'export function draxtonSha256', 'export const DRAXTON_AUDIT_SELECT'))
  assert.equal(range(newProduction, '/** No fabricated Stage flags:', '/** Both complete receipts,'), range(oldProduction, '/** No fabricated Stage flags:', '/** Both complete receipts,'))
  assert.equal(range(newProduction, '/** Both complete receipts,', 'type DraxtonScopeUser ='), range(oldProduction, '/** Both complete receipts,', '/** Read all relevant own history,'))
  assert.equal(newProduction.slice(newProduction.indexOf('export function draxtonScopeCapability')), oldProduction.slice(oldProduction.indexOf('export function draxtonScopeCapability')))
})
