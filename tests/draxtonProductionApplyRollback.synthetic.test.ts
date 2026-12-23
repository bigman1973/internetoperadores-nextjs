import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as crypto from 'node:crypto'
import * as path from 'node:path'
import { readFileSync, mkdtempSync, openSync, writeFileSync, fsyncSync, closeSync, statSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import vm from 'node:vm'
import ts from 'typescript'
import * as registry from '../lib/area4/section-registry'
import type { DraxtonProductionDatabase, DraxtonProductionInput, DraxtonProductionPreviewInput, DraxtonDurableBefore2Writer, DraxtonProductionRollbackInput } from '../lib/area4/draxton-production-apply'
import type { DraxtonBinding, DraxtonProductionBefore2, DraxtonProductionEvidence } from '../lib/area4/draxton-page-server'

/** No real personal data, connection, credentials, browser, SQL or runtime digest override.
 * VM loads the ACTUAL source modules. Only infrastructure and the immutable imported
 * digest are synthetic fixtures; the shipped runtime has no test factory/override.
 * The unmodified production module is separately checked to reject this synthetic binding.
 */
const sha = (v: string) => createHash('sha256').update(v).digest('hex')
const clone = <T>(v: T): T => structuredClone(v)
const fixtureEnv: Record<string, string | undefined> = {
  VERCEL_ENV: 'production', AREA4_OWNER_USER_ID: '9001',
  DATABASE_URL: 'postgresql://postgres:synthetic-not-a-secret@yamanote.proxy.rlwy.net:34880/railway?sslmode=require',
}
const prismaInfrastructure = { Prisma: {
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({ sql: strings.join('?'), values }),
  TransactionIsolationLevel: { Serializable: 'Serializable' },
} }
const fakeNext = { NextResponse: { json: (body: unknown, options: unknown) => ({ body, options }) } }
function moduleSource(file: string, dependencies: Record<string, unknown>, env = fixtureEnv): any {
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
  } }).outputText
  const mod: any = { exports: {} }
  vm.runInNewContext(code, {
    module: mod, exports: mod.exports, Buffer, URL, URLSearchParams, console,
    process: { env, cwd: () => process.cwd() },
    require(name: string) {
      if (Object.prototype.hasOwnProperty.call(dependencies, name)) return dependencies[name]
      throw new Error('Unexpected CORE dependency: ' + name)
    },
  }, { filename: file })
  return mod.exports
}
const policy = moduleSource('lib/area4/policy.ts', {
  '../impuestos/auth-permisos': { permisosFin: () => ({ acceso: false, puedeAprobar: false, puedeEditar: false }) },
  './section-registry': registry,
})
const productionContract = moduleSource('lib/area4/draxton-page-contract.ts', {})
const serverDependencies = (contract: unknown) => ({
  'node:crypto': crypto, '@prisma/client': prismaInfrastructure, 'next/server': fakeNext,
  './policy': policy, './draxton-page-contract': contract,
})
const productionServer: typeof import('../lib/area4/draxton-page-server') = moduleSource('lib/area4/draxton-page-server.ts', serverDependencies(productionContract))
const targets = [9101, 9102]
const syntheticUsers = [
  { id: 9001, nombre: 'Synthetic Owner', email: 'synthetic-owner@example.test', activo: true, rol: 'SUPER_ADMIN', roles: ['SUPER_ADMIN'], perfilAsignado: null, permisosArea4Vivos: false },
  ...targets.map((id, i) => ({ id, nombre: 'Synthetic Target ' + (i + 1), email: 'synthetic-target-' + (i + 1) + '@example.test',
    activo: true, rol: 'GERENTE', roles: ['GERENTE'], perfilAsignado: 'Synthetic prior profile', permisosArea4Vivos: false })),
  { id: 9901, nombre: 'Synthetic Unrelated', email: 'synthetic-unrelated@example.test', activo: true, rol: 'VISOR', roles: [], perfilAsignado: null, permisosArea4Vivos: false },
]
const binding: DraxtonBinding = { ownerId: syntheticUsers[0].id, targets: syntheticUsers.slice(1, 3).map(u => ({
  id: u.id, identityHash: productionServer.draxtonIdentityHash(u.nombre, u.email),
})) }
const syntheticBindingHash = productionServer.draxtonBindingHash(binding)
assert.notEqual(syntheticBindingHash, productionContract.DRAXTON_PRODUCTION_BINDING_HASH)
assert.equal(productionServer.draxtonBindingValid(binding, binding.ownerId), false)
assert.equal(productionServer.draxtonBindingValid(binding, binding.ownerId, syntheticBindingHash), true)
// Both imported binding constants belong to this exact synthetic fixture. The
// real current Production contract above still rejects it without an override.
const contract = Object.freeze({ ...productionContract, DRAXTON_PRODUCTION_BINDING_HASH: syntheticBindingHash,
  DRAXTON_PRODUCTION_TARGET_BINDING_HINTS: binding.targets })
const server: typeof import('../lib/area4/draxton-page-server') = moduleSource('lib/area4/draxton-page-server.ts', serverDependencies(contract))
const engine: typeof import('../lib/area4/draxton-production-apply') = moduleSource('lib/area4/draxton-production-apply.ts', {
  'node:crypto': crypto, 'node:path': path, '@prisma/client': prismaInfrastructure, './policy': policy,
  './draxton-page-contract': contract, './draxton-page-server': server,
})
const deployedSha = 'a'.repeat(40)
const evidence: DraxtonProductionEvidence = {
  backup: { verified: true, snapshotHash: sha('synthetic snapshot'), archiveHash: sha('synthetic archive'),
    verificationHash: sha('synthetic full verification'), verifiedAt: '2026-12-21T23:53:21.000Z' },
  ready: { status: 'READY', target: 'production', origin: 'https://www.internetoperadores.com', deployedSha,
    deploymentId: 'synthetic-new-deployment', proofHash: sha('synthetic NEW READY proof'), newReady: true },
  destination: { database: 'railway', user: 'postgres', proofHash: sha('synthetic destination proof') },
  ownerIdentityHash: server.draxtonIdentityHash(syntheticUsers[0].nombre, syntheticUsers[0].email),
}
const baseInput: DraxtonProductionPreviewInput = { operationId: 'synthetic-operation-20261222', binding, deployedSha, evidence }
const existingCodes = [
  ...contract.DRAXTON_PAGE_SURFACES.map((s: any) => s.code),
  'admin.clientes.ggcc.draxton.seguimiento', 'admin.clientes.ggcc.draxton.kpis', 'admin.clientes', 'admin.finanzas',
]
const catalogCodes = [...existingCodes, 'empleado.portal', 'empleado.peticiones', 'synthetic.unrelated.catalog']
const catalog = catalogCodes.map((codigo, i) => ({ id: 'synthetic-area-' + String(i).padStart(3, '0'), codigo, activo: true }))
const initialRows = targets.flatMap(usuarioId => existingCodes.map((codigo, i) => ({
  id: 'synthetic-permission-' + usuarioId + '-' + i, usuarioId, areaId: catalog.find(a => a.codigo === codigo)!.id,
  lectura: i < 6, escritura: i < 6, confirmar: i === 7, exportar: i === 7,
})))
initialRows.push({ id: 'synthetic-unrelated-permission', usuarioId: 9901, areaId: catalog[0].id,
  lectura: true, escritura: false, confirmar: false, exportar: false })
type State = { users: any[]; rows: any[]; catalog: any[]; audits: any[] }
type Event = { kind: string; id?: string; data?: unknown }
const initialState = (): State => clone({ users: syntheticUsers, rows: initialRows, catalog, audits: [] })
function matches(row: any, where: any): boolean {
  if (!where) return true
  return Object.entries(where).every(([k, v]: [string, any]) => {
    if (v && typeof v === 'object' && 'in' in v) return v.in.includes(row[k])
    if (v && typeof v === 'object' && 'contains' in v) return typeof row[k] === 'string' && row[k].includes(v.contains)
    return row[k] === v
  })
}
function project(row: any, select: any): any {
  if (!row) return null
  if (!select) return clone(row)
  return Object.fromEntries(Object.entries(select).map(([k, v]: [string, any]) => [k,
    v === true ? clone(row[k]) : project(row[k], v.select)]))
}
function sorted(rows: any[], orderBy: any): any[] {
  const orders = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []
  return [...rows].sort((a, b) => {
    for (const o of orders) for (const [k, direction] of Object.entries(o)) {
      const av = a[k] instanceof Date ? a[k].getTime() : a[k]
      const bv = b[k] instanceof Date ? b[k].getTime() : b[k]
      if (av !== bv) return (av < bv ? -1 : 1) * (direction === 'desc' ? -1 : 1)
    }
    return 0
  })
}
class SyntheticTransactionAdapter {
  state = initialState()
  committed: Event[] = []
  attempts: Event[] = []
  transactions = 0
  callbackRuns = 0
  active: State | null = null
  failSecondAudit = false
  conflict = false
  loseCommitResponse = false
  liveDatabase = 'railway'
  get database(): DraxtonProductionDatabase {
    const outer = this
    return { ...this.delegates(() => this.state, false), $transaction: async (body: any, options: any) => {
      outer.transactions++
      assert.equal(options.isolationLevel, 'Serializable')
      if (outer.conflict) throw Object.assign(new Error('synthetic serialization conflict'), { code: 'P2034' })
      const work = clone(outer.state)
      const start = outer.attempts.length
      outer.active = work
      try {
        const result = await body(outer.delegates(() => work, true))
        outer.state = work
        outer.committed.push(...outer.attempts.slice(start))
        if (outer.loseCommitResponse) throw new Error('synthetic lost COMMIT response')
        return result
      } finally { outer.active = null }
    } } as unknown as DraxtonProductionDatabase
  }
  delegates(get: () => State, inTx: boolean): any {
    const outer = this
    const emit = (event: Event) => {
      assert.equal(inTx, true, 'DML outside the single transaction is forbidden')
      outer.attempts.push(event)
    }
    const permissionView = (r: any) => ({ ...r, area: get().catalog.find(a => a.id === r.areaId) })
    const update = (table: 'users' | 'rows', args: any, kind: string) => {
      const row = get()[table].find(r => matches(r, args.where))
      if (!row) throw Object.assign(new Error('synthetic missing row'), { code: 'P2025' })
      const permitted = table === 'users' ? ['perfilAsignado', 'permisosArea4Vivos'] : ['lectura', 'escritura', 'confirmar', 'exportar']
      assert(Object.keys(args.data).every(k => permitted.includes(k)), 'Out-of-scope field update')
      emit({ kind, id: row.id, data: clone(args.data) })
      Object.assign(row, clone(args.data)); return clone(row)
    }
    return {
      $queryRaw: async (sql: any) => {
        if (!/SELECT current_database\(\)/.test(sql.sql)) {
          assert.match(sql.sql, /ORDER BY h\."createdAt" DESC, h\.id DESC/)
          assert.doesNotMatch(sql.sql, /LIMIT|OFFSET|jsonb_agg/i)
          const requestedId = sql.values[0]
          assert.deepEqual(sql.values, [requestedId, binding.ownerId, ...targets, ...targets, requestedId, ...targets])
          const historyIds = new Set([requestedId, ...targets])
          return [{ users: clone(get().users.filter(u => historyIds.has(u.id) || u.id === binding.ownerId)),
            permissions: sorted(get().rows.filter(r => targets.includes(r.usuarioId)), { id: 'asc' }).map(permissionView),
            catalog: clone(sorted(get().catalog, { id: 'asc' })),
            history: sorted(get().audits.filter(a => historyIds.has(a.objetivoUsuarioId)), [{ createdAt: 'desc' }, { id: 'desc' }])
              .map(a => ({ ...clone(a), createdAt: a.createdAt.toISOString() })) }]
        }
        assert.match(sql.sql, /SELECT current_database\(\).*current_user.*LIMIT 1/s)
        assert.equal(sql.values.length, 0)
        return [{ database_name: outer.liveDatabase, database_user: 'postgres' }]
      },
      usuarioAdmin: {
        findUnique: async (a: any) => project(get().users.find(u => matches(u, a.where)), a.select),
        update: async (a: any) => update('users', a, 'user:update'),
      },
      permisoArea: { findMany: async (a: any) => sorted(get().catalog.filter(r => matches(r, a.where)), a.orderBy).map(r => project(r, a.select)) },
      permisoUsuario: {
        findMany: async (a: any) => sorted(get().rows.filter(r => matches(r, a.where)), a.orderBy).map(r => project(permissionView(r), a.select)),
        update: async (a: any) => update('rows', a, 'permission:update'),
        create: async (a: any) => {
          if (get().rows.some(r => r.id === a.data.id || r.usuarioId === a.data.usuarioId && r.areaId === a.data.areaId)) {
            throw Object.assign(new Error('synthetic unique violation'), { code: 'P2002' })
          }
          assert(targets.includes(a.data.usuarioId))
          emit({ kind: 'permission:insert', id: a.data.id, data: clone(a.data) })
          get().rows.push(clone(a.data)); return clone(a.data)
        },
        delete: async (a: any) => {
          const index = get().rows.findIndex(r => matches(r, a.where))
          if (index < 0) throw Object.assign(new Error('synthetic missing exact PK'), { code: 'P2025' })
          const row = get().rows[index]
          assert(targets.includes(row.usuarioId)); assert.equal(typeof a.where.id, 'string')
          assert.equal(a.where.usuarioId, row.usuarioId); assert.equal(a.where.areaId, row.areaId)
          emit({ kind: 'permission:delete', id: row.id, data: clone(a.where) })
          get().rows.splice(index, 1); return clone(row)
        },
        deleteMany: () => { throw new Error('General deleteMany forbidden') },
      },
      auditoriaPermisosArea4: {
        findFirst: async (a: any) => project(sorted(get().audits.filter(r => matches(r, a.where)), a.orderBy)[0], a.select),
        findMany: async (a: any) => sorted(get().audits.filter(r => matches(r, a.where)), a.orderBy).map(r => project(r, a.select)),
        create: async (a: any) => {
          emit({ kind: 'audit:append', id: a.data.id, data: clone(a.data) })
          const createdInCurrentKind = get().audits.filter(r => r.despues.kind === a.data.despues.kind).length
          if (outer.failSecondAudit && createdInCurrentKind === 1) throw Object.assign(new Error('synthetic second Audit rejected'), { code: 'P2010' })
          const row = { ...clone(a.data), createdAt: new Date(Date.UTC(2026, 11, 22, 0, 0, get().audits.length + 1)) }
          get().audits.push(row); return clone(row)
        },
        delete: () => { throw new Error('Audit delete forbidden') },
        deleteMany: () => { throw new Error('Audit deleteMany forbidden') },
        update: () => { throw new Error('Audit update forbidden') },
      },
    }
  }
}
const temporaryDirectories: string[] = []
function durableWriter(adapter: SyntheticTransactionAdapter, mutate?: () => void): DraxtonDurableBefore2Writer {
  return async (before2, before2Hash) => {
    adapter.callbackRuns++
    assert.equal(adapter.attempts.filter(e => e.kind !== 'before2:durable').length, 0, 'Durable before2 must precede all DML')
    const directory = mkdtempSync(path.join(tmpdir(), 'area4-core-synthetic-'))
    temporaryDirectories.push(directory)
    const filename = path.join(directory, 'before2.json')
    const fd = openSync(filename, 'wx', 0o600)
    try { writeFileSync(fd, server.draxtonCanonicalJson(before2) + '\n'); fsyncSync(fd) } finally { closeSync(fd) }
    const dirfd = openSync(directory, 'r')
    try { fsyncSync(dirfd) } finally { closeSync(dirfd) }
    const readback = JSON.parse(readFileSync(filename, 'utf8'))
    assert.equal(server.draxtonStateHash(readback), before2Hash)
    assert.equal(statSync(filename).mode & 0o777, 0o600)
    adapter.attempts.push({ kind: 'before2:durable' })
    if (mutate) mutate()
    return { path: filename, before2Hash, fsynced: true, directoryFsynced: true, exclusive: true, mode: 0o600 }
  }
}
async function preview(adapter: SyntheticTransactionAdapter): Promise<DraxtonProductionInput> {
  const result = await engine.previewDraxtonProduction(adapter.database, baseInput)
  assert.equal(result.status, 'PREVIEW')
  return { ...baseInput, confirmedRevision: result.revision }
}
async function applied(adapter: SyntheticTransactionAdapter) {
  const input = await preview(adapter)
  const result = await engine.applyDraxtonProduction(adapter.database, input, durableWriter(adapter))
  assert.equal(result.status, 'APPLIED')
  return { input, result }
}
function rollbackInput(input: DraxtonProductionInput, result: Awaited<ReturnType<typeof engine.applyDraxtonProduction>>): DraxtonProductionRollbackInput {
  assert(result.before2); assert(result.before2Hash)
  return { ...input, confirmedRevision: result.revision, before2: result.before2, before2Hash: result.before2Hash }
}
const rejection = (code: string) => (error: any) => typeof error?.code === 'string' && error.code.includes(code)
let checks = 0
async function main() {
  assert.equal(contract.DRAXTON_PAGE_GRANTS.length, 6)
  assert.equal(contract.draxtonExactAcl(contract.DRAXTON_PAGE_GRANTS), true)
  assert.equal(contract.draxtonExactAcl([...contract.DRAXTON_PAGE_GRANTS, { codigo: 'synthetic.deny', lectura: false, escritura: false, confirmar: false, exportar: false }]), true)
  assert.equal(contract.draxtonExactAcl([...contract.DRAXTON_PAGE_GRANTS, { codigo: 'synthetic.deny', lectura: true, escritura: false, confirmar: false, exportar: false }]), false)
  assert.equal(contract.draxtonExactAcl([...contract.DRAXTON_PAGE_GRANTS, contract.DRAXTON_PAGE_GRANTS[0]]), false)
  assert.equal(contract.draxtonExactAcl(contract.DRAXTON_PAGE_GRANTS.slice(1)), false)
  assert.equal(contract.hasDraxtonPageMarker('area4:draxton-pages:v999'), true)
  assert.equal(contract.hasDraxtonPageMarker('area4:production:draxton-pages:v999'), true)
  assert.equal(contract.draxtonApiCapability('/api/empleado/gastos', 'POST'), null)
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) assert.equal(contract.draxtonApiCapability('/api/empleado/gastos', method), null)
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) assert(contract.draxtonApiCapability('/api/peticiones', method))
  assert.equal(contract.draxtonApiCapability('/api/peticiones', 'PATCH'), null)
  for (const surface of contract.DRAXTON_PAGE_SURFACES) {
    assert.equal(contract.draxtonActingReadAllows(surface.api, 'GET', new URLSearchParams()), true)
    assert.equal(contract.draxtonActingReadAllows(surface.api, 'POST', new URLSearchParams()), false)
    assert.equal(contract.draxtonActingReadAllows(surface.api, 'GET', new URLSearchParams('as=9101')), false)
  }
  assert.equal(contract.draxtonActingReadAllows('/empleado', 'GET', new URLSearchParams()), true)
  assert.equal(contract.draxtonActingReadAllows('/admin', 'GET', new URLSearchParams()), false)
  assert.equal(contract.draxtonProductionEnvironment(fixtureEnv), true)
  for (const env of [ { VERCEL_ENV: 'preview' }, { FINANCE_STAGING_SANDBOX: '1' }, { IO_PRODUCTION_READ_ONLY: '1' },
    { DATABASE_URL: 'postgresql://postgres:synthetic@foreign.example.test:34880/railway' },
    { DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@yamanote.proxy.rlwy.net:34880/io_staging_finanzas' } ]) {
    assert.equal(contract.draxtonProductionEnvironment({ ...fixtureEnv, ...env }), false)
  }
  assert.equal(server.draxtonIdentityHash(' Sýnthetic Target ', ' SAMPLE@EXAMPLE.TEST '), server.draxtonIdentityHash('synthetic target', 'sample@example.test'))
  assert.equal(server.draxtonBindingHash({ ...binding, targets: [...binding.targets].reverse() }), syntheticBindingHash)
  assert.equal(productionServer.draxtonBindingValid({ ...binding, ownerId: 9002 }, 9002, syntheticBindingHash), false)
  checks++

  const adapter = new SyntheticTransactionAdapter()
  const before = clone(adapter.state)
  const input = await preview(adapter)
  assert.equal(adapter.transactions, 0); assert.equal(adapter.attempts.length, 0)
  const result = await engine.applyDraxtonProduction(adapter.database, input, durableWriter(adapter))
  assert.equal(adapter.transactions, 1); assert.equal(adapter.callbackRuns, 1)
  assert.equal(result.permissionUpdates, 16); assert.equal(result.permissionInserts, 4)
  assert.equal(result.userUpdates, 2); assert.equal(result.auditAppends, 2)
  assert.equal(adapter.committed[0].kind, 'before2:durable')
  assert.equal(adapter.state.audits.length, 2)
  for (const id of targets) {
    const rows = adapter.state.rows.filter(r => r.usuarioId === id)
    assert.equal(rows.length, 10)
    assert.equal(rows.filter(r => r.lectura).length, 6); assert.equal(rows.filter(r => r.escritura).length, 3)
    assert.equal(rows.filter(r => r.confirmar || r.exportar).length, 0)
    const scope = await server.readDraxtonPageScope(adapter.database, id)
    assert(scope && scope.valid); assert.equal(scope.bindingHash, syntheticBindingHash)
  }
  assert.deepEqual(adapter.state.catalog, before.catalog)
  assert.deepEqual(adapter.state.users.filter(u => !targets.includes(u.id)), before.users.filter(u => !targets.includes(u.id)))
  assert.deepEqual(adapter.state.rows.filter(r => !targets.includes(r.usuarioId)), before.rows.filter(r => !targets.includes(r.usuarioId)))
  const committedBeforeRepeat = adapter.committed.length
  const repeat = await engine.applyDraxtonProduction(adapter.database, input, async () => { throw new Error('Idempotence must not persist another before2') })
  assert.equal(repeat.idempotent, true); assert.equal(repeat.auditAppends, 0); assert.equal(repeat.permissionUpdates, 0)
  assert.equal(adapter.committed.length, committedBeforeRepeat); assert.equal(adapter.state.audits.length, 2)
  checks++

  const markerUser = adapter.state.users.find(u => u.id === targets[0])!
  const marker = markerUser.perfilAsignado
  markerUser.perfilAsignado = null
  const removedMarker = await server.readDraxtonPageScope(adapter.database, targets[0])
  assert(removedMarker && !removedMarker.valid, 'Removed marker without compensation never returns null')
  markerUser.perfilAsignado = marker
  const rollback = rollbackInput(input, result)
  const rollbackPreview = await engine.previewDraxtonProductionRollback(adapter.database, rollback)
  assert.equal(rollbackPreview.status, 'ROLLBACK_PREVIEW')
  if (rollbackPreview.status === 'ROLLBACK_PREVIEW') {
    assert.equal(rollbackPreview.deletePermissionIds.length, 4); assert.equal(rollbackPreview.restorePermissionIds.length, 16)
  }
  const rollbackResult = await engine.rollbackDraxtonProduction(adapter.database, rollback)
  assert.equal(rollbackResult.status, 'ROLLED_BACK'); assert.equal(rollbackResult.permissionDeletes, 4)
  assert.deepEqual(adapter.state.rows, before.rows)
  assert.deepEqual(adapter.state.users, before.users)
  assert.equal(adapter.state.audits.length, 4)
  assert.deepEqual(adapter.state.audits.slice(0, 2).map(a => a.id).sort(), [...result.auditIds].sort())
  const deleted = adapter.committed.filter(e => e.kind === 'permission:delete').map(e => e.id).sort()
  assert.deepEqual(deleted, result.before2!.createdRows.map(r => r.id).sort())
  for (const id of targets) assert.equal(await server.readDraxtonPageScope(adapter.database, id), null)
  const repeatRollbackEvents = adapter.committed.length
  const repeatRollback = await engine.rollbackDraxtonProduction(adapter.database, rollback)
  assert.equal(repeatRollback.idempotent, true); assert.equal(repeatRollback.auditAppends, 0)
  assert.equal(adapter.committed.length, repeatRollbackEvents); assert.equal(adapter.state.audits.length, 4)
  await assert.rejects(engine.applyDraxtonProduction(adapter.database, input, durableWriter(adapter)), rejection('COMPENSATED_OPERATION'))
  checks++

  const compensation = clone(adapter.state)
  adapter.state.audits.pop()
  const incompleteCompensation = await server.readDraxtonPageScope(adapter.database, targets[0])
  assert(incompleteCompensation && !incompleteCompensation.valid)
  adapter.state = clone(compensation)
  adapter.state.rows.find(r => r.usuarioId === targets[1])!.lectura = false
  const wrongRestored = await server.readDraxtonPageScope(adapter.database, targets[0])
  assert(wrongRestored && !wrongRestored.valid, 'Both targets must be restored, not just the current user')
  adapter.state = clone(compensation)
  adapter.state.audits[3].despues.rollbackOfAuditIds[0].auditId = crypto.randomUUID()
  const wrongLineage = await server.readDraxtonPageScope(adapter.database, targets[0])
  assert(wrongLineage && !wrongLineage.valid)
  checks++

  const atomic = new SyntheticTransactionAdapter()
  const atomicBefore = clone(atomic.state)
  const atomicInput = await preview(atomic)
  atomic.failSecondAudit = true
  await assert.rejects(engine.applyDraxtonProduction(atomic.database, atomicInput, durableWriter(atomic)), rejection('TRANSACTION_ABORTED'))
  assert.equal(atomic.transactions, 1); assert.equal(atomic.committed.length, 0)
  assert.deepEqual(atomic.state, atomicBefore, 'Second Audit failure aborts both targets and both receipts')
  checks++

  const stale = new SyntheticTransactionAdapter()
  const staleInput = await preview(stale)
  stale.state.rows[0].escritura = !stale.state.rows[0].escritura
  await assert.rejects(engine.applyDraxtonProduction(stale.database, staleInput, durableWriter(stale)), rejection('STALE_CONFIRMED_REVISION'))
  assert.equal(stale.callbackRuns, 0); assert.equal(stale.attempts.length, 0)
  const beforeDml = new SyntheticTransactionAdapter()
  const beforeDmlInput = await preview(beforeDml)
  await assert.rejects(engine.applyDraxtonProduction(beforeDml.database, beforeDmlInput, durableWriter(beforeDml, () => {
    beforeDml.active!.rows[0].exportar = !beforeDml.active!.rows[0].exportar
  })), rejection('STALE_BEFORE_DML'))
  assert.equal(beforeDml.attempts.filter(e => e.kind !== 'before2:durable').length, 0)
  checks++

  const p2034 = new SyntheticTransactionAdapter()
  const conflictInput = await preview(p2034)
  p2034.conflict = true
  await assert.rejects(engine.applyDraxtonProduction(p2034.database, conflictInput, durableWriter(p2034)), (error: any) => {
    return error.code === 'P2034_STOP_NO_RETRY' && error.commitState === 'NOT_COMMITTED'
  })
  assert.equal(p2034.transactions, 1); assert.equal(p2034.callbackRuns, 0); assert.equal(p2034.attempts.length, 0)
  checks++

  const noDurability = new SyntheticTransactionAdapter()
  const noDurabilityInput = await preview(noDurability)
  await assert.rejects(engine.applyDraxtonProduction(noDurability.database, noDurabilityInput, undefined as any), rejection('CALLBACK_REQUIRED'))
  await assert.rejects(engine.applyDraxtonProduction(noDurability.database, noDurabilityInput, async (_before, hash) => ({
    path: '/tmp/synthetic-nondurable.json', before2Hash: hash, fsynced: false, directoryFsynced: true, exclusive: true, mode: 0o600,
  } as any)), rejection('BEFORE2_NOT_EXCLUSIVE'))
  assert.equal(noDurability.attempts.length, 0)
  const wrongDb = new SyntheticTransactionAdapter(); wrongDb.liveDatabase = 'synthetic_foreign_database'
  await assert.rejects(engine.previewDraxtonProduction(wrongDb.database, baseInput), /DRAXTON_LIVE_DESTINATION_MISMATCH/)
  assert.equal(wrongDb.attempts.length, 0)
  checks++

  const uncertain = new SyntheticTransactionAdapter()
  const uncertainInput = await preview(uncertain)
  uncertain.loseCommitResponse = true
  await assert.rejects(engine.applyDraxtonProduction(uncertain.database, uncertainInput, durableWriter(uncertain)), (error: any) => {
    return error.code === 'COMMIT_UNCERTAIN_VERIFY_READ_ONLY_FIRST' && error.commitState === 'UNCERTAIN'
  })
  assert.equal(uncertain.transactions, 1); assert.equal(uncertain.state.audits.length, 2)
  const eventsBeforeVerification = uncertain.attempts.length
  const determined = await engine.verifyDraxtonProduction(uncertain.database, baseInput)
  assert.equal(determined.status, 'APPLIED'); assert.equal(uncertain.transactions, 1)
  assert.equal(uncertain.attempts.length, eventsBeforeVerification)
  checks++

  const driftCases: Array<[string, (s: State) => void]> = [
    ['PK', s => { s.rows[0].id = 'synthetic-foreign-replacement-pk' }],
    ['area', s => { s.rows[0].areaId = catalog[catalog.length - 1].id }],
    ['flags', s => { s.rows[0].exportar = true }],
    ['role', s => { s.users[1].rol = 'VISOR' }],
    ['roles', s => { s.users[2].roles.push('RRHH') }],
    ['active', s => { s.users[1].activo = false }],
    ['email', s => { s.users[1].email = 'synthetic-drift@example.test' }],
    ['marker', s => { s.users[1].perfilAsignado = null }],
    ['adoption', s => { s.users[1].permisosArea4Vivos = false }],
    ['extra ACL', s => { s.rows.push({ ...s.rows[0], id: 'synthetic-extra-pk', areaId: catalog[catalog.length - 1].id }) }],
    ['catalog', s => { s.catalog[0].activo = false }],
    ['lineage', s => { s.audits.push({ id: crypto.randomUUID(), actorId: binding.ownerId, objetivoUsuarioId: targets[0],
      operacion: 'PERMISO_CAMBIO', origen: 'synthetic/unrelated/change', antes: null, despues: null, createdAt: new Date('2026-12-23T00:00:00Z') }) }],
  ]
  for (const [label, drift] of driftCases) {
    const a = new SyntheticTransactionAdapter()
    const ap = await applied(a)
    const ri = rollbackInput(ap.input, ap.result)
    drift(a.state)
    const stateAfterDrift = clone(a.state)
    const committedCount = a.committed.length
    await assert.rejects(engine.rollbackDraxtonProduction(a.database, ri), (e: any) => e.stop === true, label)
    assert.equal(a.committed.length, committedCount, label + ': no DML committed')
    assert.deepEqual(a.state, stateAfterDrift, label + ': third-party state never overwritten')
    const scope = await server.readDraxtonPageScope(a.database, targets[0])
    assert(scope && !scope.valid, label + ': no legacy fallback')
    checks++
  }

  const badReceipts: Array<(s: State) => void> = [
    s => { s.audits.pop() },
    s => { s.audits[0].despues = { schema: 'unknown-receipt-version' } },
    s => { s.audits[0].origen = 'area4/staging/draxton-pages/v1' },
    s => { s.audits[0].actorId = 9901 },
    s => { s.audits[0].despues.bindingHash = sha('synthetic wrong binding') },
    s => { s.audits[0].despues.before2Hash = sha('synthetic wrong before2') },
  ]
  for (const mutate of badReceipts) {
    const a = new SyntheticTransactionAdapter(); await applied(a); mutate(a.state)
    a.state.users[1].perfilAsignado = null
    const scope = await server.readDraxtonPageScope(a.database, targets[0])
    assert(scope && !scope.valid)
    const count = a.attempts.length
    await assert.rejects(engine.verifyDraxtonProduction(a.database, baseInput), (e: any) => e.stop === true)
    assert.equal(a.attempts.length, count)
    checks++
  }
  const invalidNamespace = new SyntheticTransactionAdapter()
  invalidNamespace.state.users[1].perfilAsignado = 'area4:production:draxton-pages:v999'
  const invalidNamespaceScope = await server.readDraxtonPageScope(invalidNamespace.database, targets[0])
  assert(invalidNamespaceScope && !invalidNamespaceScope.valid)
  const nonTargetScope = await server.readDraxtonPageScope(new SyntheticTransactionAdapter().database, 9901)
  assert.equal(nonTargetScope, null)
  checks++
  console.log('draxtonProductionApplyRollback synthetic: ' + checks + ' groups passed (not browser/SQL/OAuth evidence)')
}
void main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => {
  for (const directory of temporaryDirectories) rmSync(directory, { recursive: true, force: true })
})
