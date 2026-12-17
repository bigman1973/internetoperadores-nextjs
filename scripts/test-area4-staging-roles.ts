import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, statSync, symlinkSync, rmSync, chmodSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Prisma } from '@prisma/client'
import {
  ACCESS_FILE, OWNER_ID, STAGING_ORIGIN, StagingRolesError, assertOutsideGit, catalogInTransaction, catalogRows,
  closedDrafts, parseArgs, pendingRequestedAssignments, persistablePreview, previewInTransaction,
  readPrivateJson, safeReport, validateAccess, validatePersistedPreview, validateSqlIdentity, writePrivateJson,
} from './area4-staging-roles'
import { area4Digest, emptyArea4SectionAssignmentState } from '../lib/area4/section-assignments'
import { AREA4_SECTION_REGISTRY, area4RegistrySurfaceMatches } from '../lib/area4/section-registry'
import { approvedCodePermissions, proposedRoleFor } from '../lib/area4/approved-roles'
import { applyUsersProposal, buildUsersProposal, type UsersCurrentState, type UsersCurrentUser } from '../lib/area4/users-proposals'
import { createProposalStub } from './area4-users-proposals-fixture'

// Only anonymous fixtures; no access file reads, credentials, network or real database clients.
const at = '2026-12-17T00:00:00.000Z'
function user(id: number, overrides: Partial<UsersCurrentUser> = {}): UsersCurrentUser {
  return { id, nombre: `Cuenta sintética ${id}`, email: `synthetic-${id}@example.invalid`, activo: true, rol: 'VISOR', roles: ['VISOR'],
    perfilAsignado: null, permisosArea4Vivos: false, ultimoAcceso: null, createdAt: at, updatedAt: at, grants: [], ...overrides }
}
const extras = { clientes: 'V', personal: 'VECX', imputaciones: 'VECX', 'crm-revision-vinculos': 'V' }
const anonymousIdentity: typeof proposedRoleFor = person => {
  const roles = { 1: 'gerente', 10: 'gerente', 4: 'contabilidad', 5: 'draxton', 7: 'draxton', 8: 'empleado' } as const
  const role = roles[person.id as keyof typeof roles]
  return role ? { role, extras: person.id === 4 ? { ...extras } : {} } : null
}
function state(): UsersCurrentState {
  const matches = area4RegistrySurfaceMatches().filter(m => m.baseline)
  return { users: [user(OWNER_ID, { rol: 'SUPER_ADMIN', roles: ['SUPER_ADMIN'] }), ...[1, 10, 4, 5, 7, 8].map(id => user(id)),
      user(6, { activo: false }), user(9, { activo: false }), user(99)],
    areas: catalogRows().map((r, i) => ({ id: `synthetic-area-${i}`, codigo: r.codigo, padre: r.padre, activo: true })),
    profiles: [], registryMatches: matches, assignments: emptyArea4SectionAssignmentState(matches) }
}
const fails = (code: string) => (e: unknown) => e instanceof StagingRolesError && e.code === code
const argv = (mode: string, extra: string[] = []) => [mode, '--access-file', ACCESS_FILE, ...extra]
const revision = 'a'.repeat(64), sha = 'b'.repeat(40)
const accessFixture = () => ({ environment: 'STAGING_ONLY', production: false, expectedDatabase: 'io_staging_finanzas', expectedUser: 'io_staging_finanzas',
  expectedReplication: 'origin', expectedServerPort: 5432, DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic-only@yamanote.proxy.rlwy.net:34880/io_staging_finanzas' })

test('CLI cerrado: destino exacto, tres modos y confirmaciones explícitas antes de cualquier I/O', () => {
  assert.equal(parseArgs(argv('preview')).mode, 'preview')
  assert.equal(parseArgs(argv('catalog')).mode, 'catalog')
  const opts = parseArgs(argv('apply', ['--preview-file', '/private/synthetic.json', '--deployed-sha', sha, '--confirmed-revision', revision]))
  assert.equal(opts.confirmedRevision, revision); assert.equal(opts.deployedSha, sha)
  for (const invalid of [[], ['preview'], ['preview', '--access-file', '/other.json'], argv('preview', ['--confirmed', 'true']),
    argv('catalog', ['--deployed-sha', sha]), argv('apply'), argv('apply', ['--deployed-sha', sha, '--confirmed-revision', revision]),
    argv('apply', ['--preview-file', '/private/synthetic.json', '--deployed-sha', 'HEAD', '--confirmed-revision', revision]),
    argv('apply', ['--preview-file', '/private/synthetic.json', '--deployed-sha', sha, '--confirmed-revision', 'latest']),
    argv('preview', ['--access-file', ACCESS_FILE]), argv('preview', ['--database-url', 'forbidden']), argv('preview', ['--'])]) {
    assert.throws(() => parseArgs(invalid), StagingRolesError)
  }
})
test('autorización exacta sin fallback: environment, production, DSN, host, puerto e identidad esperada', () => {
  const base = accessFixture()
  assert.equal(validateAccess(base).DATABASE_URL, base.DATABASE_URL)
  for (const change of [{ production: true }, { production: 'false' }, { environment: 'production' }, { expectedDatabase: 'other' },
    { expectedUser: 'other' }, { expectedReplication: 'replica' }, { expectedServerPort: 34880 }, { expectedServerPort: '5432' },
    { DATABASE_URL: 'invalid' }, { DATABASE_URL: base.DATABASE_URL.replace('34880', '5432') },
    { DATABASE_URL: base.DATABASE_URL.replace('yamanote.proxy.rlwy.net', 'localhost') },
    { DATABASE_URL: base.DATABASE_URL.replace('/io_staging_finanzas', '/production') },
    { DATABASE_URL: base.DATABASE_URL.replace('postgresql:', 'http:') }, { DATABASE_URL: base.DATABASE_URL.replace('io_staging_finanzas:', 'other:') },
    { DATABASE_URL: `${base.DATABASE_URL}?host=attacker.invalid` }, { DATABASE_URL: `${base.DATABASE_URL}?options=replica` },
    { DATABASE_URL: `${base.DATABASE_URL}?schema=other` }, { DATABASE_URL: `${base.DATABASE_URL}#extra` }]) {
    assert.throws(() => validateAccess({ ...base, ...change }), StagingRolesError)
  }
  assert.throws(() => validateAccess(null), StagingRolesError)
  const identity = { db: 'io_staging_finanzas', usr: 'io_staging_finanzas', replication: 'origin', port: 5432 }
  validateSqlIdentity(identity)
  for (const change of [{ db: 'other' }, { usr: 'other' }, { replication: 'replica' }, { port: 34880 }, { port: '5432' }]) {
    assert.throws(() => validateSqlIdentity({ ...identity, ...change }), fails('SQL_IDENTITY_MISMATCH'))
  }
})
test('lote cerrado de seis IDs y cuatro extras exactos; propietario, bajas y desconocidas quedan fuera', () => {
  const initial = state(), original = structuredClone(initial)
  const drafts = closedDrafts(initial, anonymousIdentity)
  assert.deepEqual(drafts.map(d => d.userId), [1, 4, 5, 7, 8, 10])
  assert.deepEqual(drafts.find(d => d.userId === 4)!.extras, extras)
  assert.deepEqual(drafts.map(d => d.role), ['gerente', 'contabilidad', 'draxton', 'draxton', 'empleado', 'gerente'])
  assert.ok(!drafts.some(d => [OWNER_ID, 6, 9, 99].includes(d.userId)))
  assert.deepEqual(initial, original)
  assert.throws(() => closedDrafts(initial), fails('TARGET_IDENTITY_NOT_APPROVED'), 'anonymous names must NOT bypass production identity checks')
  for (const id of [1, 4, 5, 7, 8, 10]) {
    const changed = state(); changed.users.find(u => u.id === id)!.activo = false
    assert.throws(() => closedDrafts(changed, anonymousIdentity), fails('TARGET_MISSING_OR_INACTIVE'))
  }
  const absent = state(); absent.users = absent.users.filter(u => u.id !== 8)
  assert.throws(() => closedDrafts(absent, anonymousIdentity), fails('TARGET_MISSING_OR_INACTIVE'))
  const revoked = state(); revoked.users.find(u => u.id === OWNER_ID)!.rol = 'GERENTE'
  assert.throws(() => closedDrafts(revoked, anonymousIdentity), fails('LIVE_OWNER_REQUIRED'))
  assert.throws(() => closedDrafts(initial, () => ({ role: 'comercial', extras: {} })), fails('TARGET_IDENTITY_NOT_APPROVED'))
})
test('preview reutiliza read/build/preview existentes sin escribir ni auditar y conserva revisión del snapshot', async () => {
  const initial = state(), stub = createProposalStub(initial)
  await stub.db.$transaction(async tx => {
    const preview = await previewInTransaction(tx, anonymousIdentity)
    assert.deepEqual(preview.proposal.drafts, closedDrafts(initial, anonymousIdentity))
    assert.match(preview.proposal.revision, /^[a-f0-9]{64}$/)
    assert.equal(preview.mode, 'preview')
    assert.equal(preview.ownerId, OWNER_ID); assert.equal(preview.origin, STAGING_ORIGIN)
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  assert.equal(stub.stats.writes, 0); assert.equal(stub.stats.auditWrites, 0)
  assert.deepEqual(stub.state(), initial)
})
test('asignaciones pendientes solicitadas bloquean apply; no se inventa consentimiento de nuevas superficies', () => {
  const initial = state(), drafts = closedDrafts(initial, anonymousIdentity)
  const matches = area4RegistrySurfaceMatches()
  initial.registryMatches = matches; initial.assignments = emptyArea4SectionAssignmentState(matches)
  const pending = pendingRequestedAssignments(initial, drafts)
  assert.ok(pending.some(p => p.userId === 1 && p.sectionKey === 'crm'))
  const proposal = buildUsersProposal(initial, drafts, OWNER_ID)
  const report = safeReport(proposal, initial, 'preview')
  assert.equal(report.blocked, true)
  assert.ok(report.rows.find(r => r.userId === 1)!.blockedCodes.includes('PENDING_SECTION_ASSIGNMENTS'))
  const persisted = persistablePreview(initial, proposal)
  assert.throws(() => validatePersistedPreview(persisted, proposal.revision), fails('BLOCKED_PROPOSAL'))
  assert.deepEqual(initial.assignments.assignments, [])
})
test('informe público minimizado: no emails, nombres vivos, grants, acciones ni perfiles; hashes y conteos de diffs', () => {
  const initial = state(), drafts = closedDrafts(initial, anonymousIdentity), proposal = buildUsersProposal(initial, drafts, OWNER_ID)
  const report = safeReport(proposal, initial, 'preview'), serialized = JSON.stringify(report)
  assert.ok(!serialized.includes('example.invalid')); assert.ok(!serialized.includes('Cuenta sintética'))
  for (const forbidden of ['"email"', '"grants"', '"extras"', '"lost"', '"gained"', '"perfilAsignado"', '"lectura"', '"VECX"']) assert.ok(!serialized.includes(forbidden))
  assert.ok(report.rows.every(r => /^[a-f0-9]{64}$/.test(r.differences.hash)))
  assert.equal(report.rows.length, 6)
  assert.equal(report.draftsHash, area4Digest(drafts))
})
test('preview persistido exige confirmación original, integridad, lote exacto y aborta bloqueos', () => {
  const initial = state(), drafts = closedDrafts(initial, anonymousIdentity), proposal = buildUsersProposal(initial, drafts, OWNER_ID)
  const preview = persistablePreview(initial, proposal)
  assert.equal(preview.report.blocked, false)
  assert.deepEqual(validatePersistedPreview(preview, proposal.revision), preview)
  assert.throws(() => validatePersistedPreview(preview, revision), fails('CONFIRMED_REVISION_MISMATCH'))
  const altered = structuredClone(preview); altered.proposal.drafts[0].role = 'superadmin'
  assert.throws(() => validatePersistedPreview(altered, proposal.revision), fails('PREVIEW_INTEGRITY_MISMATCH'))
  const extra = structuredClone(preview); extra.proposal.drafts.push({ userId: 99, role: 'empleado', extras: {}, active: true })
  const { payloadHash: ignored, ...payload } = extra; extra.payloadHash = area4Digest(payload)
  assert.throws(() => validatePersistedPreview(extra, proposal.revision), fails('CLOSED_BATCH_REQUIRED'))
  const engineBlocked = structuredClone(preview); engineBlocked.proposal.rows[0].blockedReason = 'Synthetic blocker'
  assert.throws(() => validatePersistedPreview(engineBlocked, proposal.revision), StagingRolesError)
})
test('CAS engine no recalcula confirmación automáticamente y propietario/inactivos/desconocidos no se alteran', async () => {
  // Engine receives the persisted revision verbatim; use its default registry to match the live reread.
  const initial = state(); delete initial.registryMatches; delete initial.assignments
  const drafts = closedDrafts(initial, anonymousIdentity)
  const proposal = buildUsersProposal(initial, drafts, OWNER_ID)
  const stub = createProposalStub(initial)
  await assert.rejects(applyUsersProposal(stub.db, { actorId: OWNER_ID, ownerId: OWNER_ID, origin: STAGING_ORIGIN,
    confirmed: true, revision, drafts }, { AREA4_OWNER_USER_ID: String(OWNER_ID), FINANCE_STAGING_SANDBOX: '1',
    AREA4_STAGING_USER_APPLY: '1', VERCEL_ENV: 'preview', DATABASE_URL: accessFixture().DATABASE_URL }),
    (e: any) => e.code === 'STALE_REVISION')
  assert.notEqual(proposal.revision, revision)
  assert.equal(stub.stats.writes, 0); assert.equal(stub.audits().length, 0)
  assert.deepEqual(stub.state().users.filter(u => [OWNER_ID, 6, 9, 99].includes(u.id)), initial.users.filter(u => [OWNER_ID, 6, 9, 99].includes(u.id)))
})
test('catálogo exclusivamente registrado e idempotente: no upsert destructivo, grants, perfiles o asignaciones', async () => {
  const rows = catalogRows()
  assert.deepEqual(rows.map(r => r.codigo).sort(), [...new Set(AREA4_SECTION_REGISTRY.map(s => s.areaCode))].sort())
  const existing = rows.slice(0, -2).map((r, i) => ({ id: `synthetic-${i}`, codigo: r.codigo, activo: i !== 0 }))
  const audits: any[] = [], created: any[] = []
  const tx = { usuarioAdmin: { async findUnique() { return { id: OWNER_ID, activo: true, rol: 'SUPER_ADMIN' } } },
    permisoArea: { async findMany() { return [...existing] }, async create(args: any) {
      const row = { id: `new-${created.length}`, ...args.data }; existing.push(row); created.push(row); return row
    } }, auditoriaPermisosArea4: { async create(args: any) { audits.push(args.data); return { id: `audit-${audits.length}` } } } } as unknown as Prisma.TransactionClient
  const first = await catalogInTransaction(tx)
  assert.equal(first.createdCount, 2); assert.equal(audits.length, 2)
  assert.equal(first.grantsChanged, false); assert.equal(first.sectionAssignmentsChanged, false)
  assert.equal(first.inactiveRegisteredCount, 1)
  assert.ok(audits.every(a => a.operacion === 'PERMISO_CAMBIO' && a.despues.kind === 'AREA_CATALOG_ADDED' && a.actorId === OWNER_ID && a.objetivoUsuarioId === null))
  const second = await catalogInTransaction(tx)
  assert.equal(second.createdCount, 0); assert.equal(audits.length, 2)
  assert.equal(existing[0].activo, false, 'do not reactivate existing metadata')
})
test('ACL de técnicos y contabilidad no concede VE al padre ni nóminas/ámbitos propietario mediante extras', () => {
  const codes = state().areas.map(a => a.codigo)
  const technician = approvedCodePermissions('draxton', {}, codes)
  assert.equal(technician['admin.clientes.ggcc.draxton'], '')
  const accounting = approvedCodePermissions('contabilidad', extras, codes)
  for (const code of ['admin.crm', 'admin.empleados.nominas', 'admin.usuarios', 'admin.permisos', 'admin.rentabilidad']) {
    if (code in accounting) assert.equal(accounting[code], '')
  }
  assert.equal(accounting['admin.crm.isp.revision_vinculos'], 'V')
})
test('backup privado fuera de Git, 0600, directorio 0700, sin sobreescribir ni seguir symlinks', () => {
  const root = mkdtempSync(join(tmpdir(), 'area4-roles-offline-'))
  const repo = join(root, 'repo'); mkdirSync(repo, { mode: 0o700 })
  const privateFile = join(root, 'private', 'preview.json')
  try {
    const payload = { anonymous: true, hash: revision }
    const hash = writePrivateJson(privateFile, payload, repo)
    assert.match(hash, /^[a-f0-9]{64}$/)
    assert.equal(statSync(privateFile).mode & 0o777, 0o600)
    assert.equal(statSync(join(root, 'private')).mode & 0o777, 0o700)
    assert.deepEqual(readPrivateJson(privateFile), payload)
    assert.throws(() => writePrivateJson(privateFile, payload, repo))
    assert.throws(() => assertOutsideGit(join(repo, 'backup.json'), repo), fails('PRIVATE_OUTSIDE_GIT_REQUIRED'))
    const link = join(root, 'private', 'link.json'); symlinkSync(privateFile, link)
    assert.throws(() => readPrivateJson(link), fails('PRIVATE_PATH_REQUIRED'))
    chmodSync(privateFile, 0o644)
    assert.throws(() => readPrivateJson(privateFile), fails('PRIVATE_FILE_REQUIRED'))
  } finally { rmSync(root, { recursive: true, force: true }) }
})
test('archivo de utilidad no ejecuta modos al importarlo ni ofrece banderas de omisión/confirmación automática', () => {
  const source = readFileSync(resolve(__dirname, 'area4-staging-roles.ts'), 'utf8')
  assert.ok(source.includes("await import('../lib/prisma')"))
  assert.ok(source.includes('SET TRANSACTION READ ONLY'))
  assert.ok(source.includes('Prisma.TransactionIsolationLevel.Serializable'))
  assert.ok(source.includes('revision: options.confirmedRevision!'))
  assert.ok(!source.includes('process.env.AREA4_STAGING_ACCESS_FILE'))
  assert.ok(!source.includes("from 'pg'")); assert.ok(!source.includes('console.error(error'))
  assert.ok(!source.includes('applyArea4SectionAssignments('))
  assert.ok(!source.includes('replication_role =')); assert.ok(!source.includes('disable trigger'))
})
