import { constants, closeSync, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { APPROVED_ROLES_VERSION, USERS_SECTIONS, proposedRoleFor } from '../lib/area4/approved-roles'
import { appendArea4Audit } from '../lib/area4/audit'
import { AREA4_SECTION_REGISTRY as AREA4_SECTIONS, area4RegistrySurfaceMatches, area4SectionIsBaseline } from '../lib/area4/section-registry'
import { area4Digest, buildArea4RegistrySnapshot, emptyArea4SectionAssignmentState } from '../lib/area4/section-assignments'
import { applyUsersProposal, buildUsersProposal, intendedSectionPermissions, normalizeUsersDrafts, previewUsersProposal, readUsersCurrentState, resolvedUsersRoles, usersApplyEnvironment, type UsersApplyDatabase, type UsersCurrentState } from '../lib/area4/users-proposals'
import type { UsersDraft, UsersProposal } from '../lib/area4/users-contract'

/** No dotenv, DSN CLI/env input, fallback, remote deployment check or automatic confirmation.
 * catalog WRITES additive metadata only; preview READ ONLY; apply is a separate human command.
 * Registration NEVER assigns roles to new surfaces. SQL triggers and application middleware stay enabled.
 * Commands (execute only when the parent authorizes the corresponding operation):
 * pnpm exec tsx scripts/area4-staging-roles.ts catalog --access-file /home/ubuntu/upload/staging-db-access-areas-20261217.json
 * pnpm exec tsx scripts/area4-staging-roles.ts preview --access-file /home/ubuntu/upload/staging-db-access-areas-20261217.json
 * pnpm exec tsx scripts/area4-staging-roles.ts apply --access-file /home/ubuntu/upload/staging-db-access-areas-20261217.json --preview-file <private-preview.json> --deployed-sha <40-hex-reviewed-deployment> --confirmed-revision <64-hex-from-preview>
 * --deployed-sha is an explicit operator attestation, NOT a remote deployment verification.
 */
export const ACCESS_FILE = '/home/ubuntu/upload/staging-db-access-areas-20261217.json'
export const PRIVATE_ROOT = '/home/ubuntu/area4-staging-private-20261217'
export const REPORT_ROOT = '/home/ubuntu/entregas-area4-staging-roles-20261217'
export const OWNER_ID = 3
export const STAGING_ORIGIN = 'https://staging.internetoperadores.com'
const IDENTITY = { db: 'io_staging_finanzas', usr: 'io_staging_finanzas', replication: 'origin', port: 5432 } as const
const HASH = /^[a-f0-9]{64}$/
const SHA = /^[a-f0-9]{40}$/
const TARGETS: readonly UsersDraft[] = [
  { userId: 1, role: 'gerente', extras: {}, active: true },
  { userId: 10, role: 'gerente', extras: {}, active: true },
  { userId: 4, role: 'contabilidad', extras: { clientes: 'V', personal: 'VECX', imputaciones: 'VECX', 'crm-revision-vinculos': 'V' }, active: true },
  { userId: 5, role: 'draxton', extras: {}, active: true },
  { userId: 7, role: 'draxton', extras: {}, active: true },
  { userId: 8, role: 'empleado', extras: {}, active: true },
]
const APPROVED_LABELS: Readonly<Record<number, string>> = { 1: 'David', 10: 'Jordi', 4: 'Lorena', 5: 'Jesús', 7: 'Alejandro', 8: 'Patricia' }
export class StagingRolesError extends Error {
  constructor(public readonly code: string) { super(code) }
}
const fail = (code: string): never => { throw new StagingRolesError(code) }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export type Options = { mode: 'catalog' | 'preview' | 'apply'; accessFile: string; previewFile?: string; deployedSha?: string; confirmedRevision?: string }
export function parseArgs(argv: string[]): Options {
  const [mode, ...rest] = argv
  if (!['catalog', 'preview', 'apply'].includes(mode)) fail('MODE_REQUIRED')
  const allowed = mode === 'apply' ? ['--access-file', '--preview-file', '--deployed-sha', '--confirmed-revision'] : ['--access-file']
  const values: Record<string, string> = {}
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i], value = rest[i + 1]
    if (!allowed.includes(key) || key in values || !value || value.startsWith('--')) fail('INVALID_ARGUMENTS')
    values[key] = value
  }
  if (values['--access-file'] !== ACCESS_FILE) fail('EXACT_ACCESS_FILE_REQUIRED')
  if (mode === 'apply' && (!SHA.test(values['--deployed-sha'] || '') || !HASH.test(values['--confirmed-revision'] || '') || !values['--preview-file'])) fail('EXPLICIT_APPLY_CONFIRMATION_REQUIRED')
  return { mode: mode as Options['mode'], accessFile: values['--access-file'], previewFile: values['--preview-file'], deployedSha: values['--deployed-sha'], confirmedRevision: values['--confirmed-revision'] }
}
export function validateAccess(value: unknown): { DATABASE_URL: string } {
  if (!object(value) || value.environment !== 'STAGING_ONLY' || value.production !== false || typeof value.DATABASE_URL !== 'string'
    || value.expectedDatabase !== IDENTITY.db || value.expectedUser !== IDENTITY.usr
    || value.expectedReplication !== IDENTITY.replication || value.expectedServerPort !== IDENTITY.port) fail('ACCESS_NOT_STAGING')
  const access = value as Record<string, unknown>
  let url: URL
  try { url = new URL(access.DATABASE_URL as string) } catch { return fail('DESTINATION_NOT_ALLOWED') }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.username !== IDENTITY.usr || url.pathname !== `/${IDENTITY.db}`
    || url.hostname !== 'yamanote.proxy.rlwy.net' || url.port !== '34880' || !url.password || url.hash) fail('DESTINATION_NOT_ALLOWED')
  // Prisma/PG connection parameters may change destination or session privilege. No unreviewed parameters.
  const parameters = [...url.searchParams.entries()]
  if (parameters.some(([key, v]) => key !== 'sslmode' || !['require', 'prefer', 'verify-full'].includes(v))
    || new Set(parameters.map(([key]) => key)).size !== parameters.length) fail('DESTINATION_NOT_ALLOWED')
  return { DATABASE_URL: access.DATABASE_URL as string }
}
export function validateSqlIdentity(value: unknown): void {
  if (!object(value) || value.db !== IDENTITY.db || value.usr !== IDENTITY.usr || value.replication !== IDENTITY.replication || value.port !== IDENTITY.port) fail('SQL_IDENTITY_MISMATCH')
}
/** Open atomically, refuse symlinks, other owners, group/world access and oversized input. */
export function readPrivateJson(file: string, limit = 32 * 1024 * 1024): unknown {
  if (!isAbsolute(file) || realpathSync(file) !== file) fail('PRIVATE_PATH_REQUIRED')
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.uid !== process.getuid?.() || info.nlink !== 1 || info.size > limit) fail('PRIVATE_FILE_REQUIRED')
    try { return JSON.parse(readFileSync(fd, 'utf8')) } catch { return fail('INVALID_PRIVATE_JSON') }
  } finally { closeSync(fd) }
}
export function assertOutsideGit(file: string, repository: string): void {
  const rel = relative(repository, file)
  if (!isAbsolute(file) || !rel || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))) fail('PRIVATE_OUTSIDE_GIT_REQUIRED')
}
function secureDirectory(directory: string, repository: string): void {
  assertOutsideGit(directory, repository)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const info = lstatSync(directory)
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(directory) !== directory || info.uid !== process.getuid?.() || (info.mode & 0o777) !== 0o700) fail('PRIVATE_DIRECTORY_REQUIRED')
}
export function writePrivateJson(file: string, value: unknown, repository: string): string {
  assertOutsideGit(file, repository)
  secureDirectory(dirname(file), repository)
  const content = JSON.stringify(value, null, 2) + '\n'
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
  try { fchmodSync(fd, 0o600); writeFileSync(fd, content); fsyncSync(fd) } finally { closeSync(fd) }
  const directoryFd = openSync(dirname(file), constants.O_RDONLY | constants.O_DIRECTORY)
  try { fsyncSync(directoryFd) } finally { closeSync(directoryFd) }
  return createHash('sha256').update(content).digest('hex')
}
export function closedDrafts(state: UsersCurrentState, identify: typeof proposedRoleFor = proposedRoleFor): UsersDraft[] {
  assertOwner(state)
  const people = state.users.map(u => ({ id: u.id, name: u.nombre }))
  for (const target of TARGETS) {
    const users = state.users.filter(u => u.id === target.userId)
    if (users.length !== 1 || !users[0].activo) fail('TARGET_MISSING_OR_INACTIVE')
    const approved = identify({ id: users[0].id, name: users[0].nombre }, people, OWNER_ID)
    if (!approved || approved.role !== target.role || area4Digest(approved.extras) !== area4Digest(target.extras)) fail('TARGET_IDENTITY_NOT_APPROVED')
  }
  return normalizeUsersDrafts(structuredClone(TARGETS))
}
function assertOwner(state: UsersCurrentState): void {
  const owners = state.users.filter(u => u.id === OWNER_ID)
  if (owners.length !== 1 || !owners[0].activo || owners[0].rol !== 'SUPER_ADMIN') fail('LIVE_OWNER_REQUIRED')
}
export type PendingAssignment = { userId: number; sectionKey: string }
/** Block only requested unreviewed surfaces, but report the complete pending inventory separately.
 * No call to applyArea4SectionAssignments and no broad parent-code compensation.
 */
export function pendingRequestedAssignments(state: UsersCurrentState, drafts: UsersDraft[]): PendingAssignment[] {
  const matches = state.registryMatches ?? area4RegistrySurfaceMatches()
  const registry = buildArea4RegistrySnapshot(state.assignments ?? emptyArea4SectionAssignmentState(matches), {}, matches)
  const pendingIds = new Set(registry.pending.flatMap(p => p.surfaces.map(s => s.id)))
  const result: PendingAssignment[] = []
  for (const draft of drafts) {
    const requested = intendedSectionPermissions(draft.role, draft.extras, resolvedUsersRoles(state))
    for (const match of matches.filter(m => !m.baseline && pendingIds.has(m.id))) {
      const key = match.section.key
      const rowKey = USERS_SECTIONS.find(s => s.key === key)?.key ?? (area4SectionIsBaseline(match.section)
        ? match.section.usersRowKey ?? USERS_SECTIONS.find(s => s.codes.includes(match.section.areaCode))?.key : undefined)
      if (rowKey && (match.surface.actions ?? ['V', 'E', 'C', 'X']).some(a => (requested[rowKey] || '').includes(a))
        && !result.some(r => r.userId === draft.userId && r.sectionKey === key)) result.push({ userId: draft.userId, sectionKey: key })
    }
  }
  return result.sort((a, b) => a.userId - b.userId || a.sectionKey.localeCompare(b.sectionKey))
}
export function safeReport(proposal: UsersProposal, state: UsersCurrentState, mode: 'preview' | 'apply') {
  const matches = state.registryMatches ?? area4RegistrySurfaceMatches()
  const registry = buildArea4RegistrySnapshot(state.assignments ?? emptyArea4SectionAssignmentState(matches), {}, matches)
  const pendingRequested = pendingRequestedAssignments(state, proposal.drafts)
  const blocked = proposal.rows.some(r => r.blockedReason) || pendingRequested.length > 0 || !registry.available
  return { version: 1, environment: 'STAGING_ONLY', mode, applied: mode === 'apply', templateVersion: APPROVED_ROLES_VERSION,
    revision: proposal.revision, draftsHash: area4Digest(proposal.drafts), diffsHash: area4Digest(proposal.rows.map(r => r.differences)),
    assignmentRevision: registry.revision, catalogueRevision: registry.catalogueRevision, blocked,
    pendingSections: registry.pending.map(p => p.sectionKey).sort(), pendingRequested,
    rows: proposal.rows.map(r => ({ userId: r.userId, name: APPROVED_LABELS[r.userId] ?? 'Cuenta fuera del lote', role: r.role,
      active: r.active, changes: r.changes, differences: { count: r.differences.length, hash: area4Digest(r.differences),
        gains: r.differences.filter(d => d.gained).length, losses: r.differences.filter(d => d.lost).length },
      blocked: Boolean(r.blockedReason) || pendingRequested.some(p => p.userId === r.userId),
      blockedCodes: [...(r.blockedReason ? ['ENGINE_BLOCKED'] : []), ...(pendingRequested.some(p => p.userId === r.userId) ? ['PENDING_SECTION_ASSIGNMENTS'] : []), ...(!registry.available ? ['ASSIGNMENT_AUDIT_UNAVAILABLE'] : [])] })),
    notes: ['Solo nombres aprobados; sin emails, estado personal ni detalle de grants.', 'El SHA de despliegue se declara por el operador; esta utilidad no consulta red para comprobarlo.', 'Ninguna asignación de apartado pendiente se confirma automáticamente.'] }
}
export type PersistedPreview = { version: 1; mode: 'preview'; environment: 'STAGING_ONLY'; ownerId: number; origin: string;
  templateVersion: string; generatedAt: string; proposal: UsersProposal; state: UsersCurrentState; report: ReturnType<typeof safeReport>; payloadHash: string }
export function persistablePreview(state: UsersCurrentState, proposal: UsersProposal): PersistedPreview {
  const payload = { version: 1 as const, mode: 'preview' as const, environment: 'STAGING_ONLY' as const, ownerId: OWNER_ID,
    origin: STAGING_ORIGIN, templateVersion: APPROVED_ROLES_VERSION, generatedAt: new Date().toISOString(), proposal, state, report: safeReport(proposal, state, 'preview') }
  return { ...payload, payloadHash: area4Digest(payload) }
}
/** Rebuild ONLY to validate the persisted snapshot's integrity; NEVER substitute a fresh revision for the user's confirmation. */
export function validatePersistedPreview(value: unknown, confirmedRevision: string): PersistedPreview {
  if (!object(value) || value.version !== 1 || value.mode !== 'preview' || value.environment !== 'STAGING_ONLY' || value.ownerId !== OWNER_ID
    || value.origin !== STAGING_ORIGIN || value.templateVersion !== APPROVED_ROLES_VERSION || !object(value.proposal) || !object(value.state)
    || !object(value.report) || typeof value.payloadHash !== 'string' || !HASH.test(confirmedRevision)) fail('INVALID_PERSISTED_PREVIEW')
  const { payloadHash, ...payload } = value as Record<string, unknown>
  if (area4Digest(payload) !== payloadHash) fail('PREVIEW_INTEGRITY_MISMATCH')
  const preview = value as unknown as PersistedPreview
  if (preview.proposal.revision !== confirmedRevision) fail('CONFIRMED_REVISION_MISMATCH')
  const normalized = normalizeUsersDrafts(preview.proposal.drafts)
  if (area4Digest(normalized) !== area4Digest(normalizeUsersDrafts(structuredClone(TARGETS)))) fail('CLOSED_BATCH_REQUIRED')
  const rebuilt = buildUsersProposal(preview.state, normalized, OWNER_ID)
  if (area4Digest(rebuilt) !== area4Digest(preview.proposal) || area4Digest(safeReport(rebuilt, preview.state, 'preview')) !== area4Digest(preview.report)) fail('PREVIEW_INTEGRITY_MISMATCH')
  if (preview.report.blocked || rebuilt.rows.some(r => r.blockedReason)) fail('BLOCKED_PROPOSAL')
  return preview
}
/** Alias of the ONE registered inventory, not a second code list; missing parent rows are never fabricated. */
export function catalogRows() {
  const seen = new Set<string>()
  return AREA4_SECTIONS.flatMap((s, order) => {
    if (seen.has(s.areaCode)) return []
    seen.add(s.areaCode)
    const parent = s.areaCode.includes('.') ? s.areaCode.split('.').slice(0, -1).join('.') : null
    return [{ codigo: s.areaCode, nombre: s.label, padre: parent, orden: order, activo: true }]
  }).sort((a, b) => a.codigo.localeCompare(b.codigo))
}
export async function catalogInTransaction(tx: Prisma.TransactionClient) {
  const owner = await tx.usuarioAdmin.findUnique({ where: { id: OWNER_ID }, select: { id: true, activo: true, rol: true } })
  if (!owner?.activo || owner.rol !== 'SUPER_ADMIN') fail('LIVE_OWNER_REQUIRED')
  const rows = catalogRows()
  const existing = await tx.permisoArea.findMany({ take: 2001, orderBy: { codigo: 'asc' }, select: { id: true, codigo: true, activo: true } })
  if (existing.length > 2000) fail('CATALOG_LIMIT')
  const codes = new Set(existing.map(r => r.codigo))
  const created: string[] = []
  for (const row of rows.filter(r => !codes.has(r.codigo))) {
    const added = await tx.permisoArea.create({ data: row, select: { id: true, codigo: true } })
    // Existing typed operation; audit JSON explicitly identifies catalogue metadata, not a user grant.
    await appendArea4Audit(tx, { actorId: OWNER_ID, operacion: 'PERMISO_CAMBIO', areaCodigo: row.codigo, antes: null,
      despues: { kind: 'AREA_CATALOG_ADDED', id: added.id, ...row, templateVersion: APPROVED_ROLES_VERSION }, origen: 'area4-staging-roles:catalog:20261217' })
    created.push(added.codigo)
  }
  return { version: 1, environment: 'STAGING_ONLY', mode: 'catalog', createdCount: created.length, createdHash: area4Digest(created),
    inactiveRegisteredCount: existing.filter(r => !r.activo && rows.some(s => s.codigo === r.codigo)).length, grantsChanged: false, sectionAssignmentsChanged: false }
}
async function checkIdentity(tx: Prisma.TransactionClient) {
  const rows = await tx.$queryRaw<unknown[]>(Prisma.sql`SELECT current_database() AS db,current_user AS usr,current_setting('session_replication_role') AS replication,inet_server_port() AS port LIMIT 1`)
  if (rows.length !== 1) fail('SQL_IDENTITY_MISMATCH')
  validateSqlIdentity(rows[0])
}
function stagingEnvironment(dsn: string, mode: Options['mode']): Record<string, string | undefined> {
  // Never clear inherited production/read-only protections or expand Area 5 reviewer identities.
  if (process.env.VERCEL_ENV === 'production' || process.env.IO_PRODUCTION_READ_ONLY === '1' || process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1') fail('READ_ONLY_OR_PRODUCTION_ENVIRONMENT')
  return { ...process.env, DATABASE_URL: dsn, FINANCE_STAGING_SANDBOX: '1', AREA4_STAGING_USER_APPLY: mode === 'apply' ? '1' : '0',
    AREA4_STAGING_SECTION_ASSIGN: '0', AREA4_OWNER_USER_ID: String(OWNER_ID), VERCEL_ENV: 'preview' }
}
/** Public for offline adapter tests. CLI always uses the normal closed identity resolver. */
export async function previewInTransaction(tx: Prisma.TransactionClient, identify: typeof proposedRoleFor = proposedRoleFor) {
  const state = await readUsersCurrentState(tx, OWNER_ID)
  const drafts = closedDrafts(state, identify)
  const proposal = buildUsersProposal(state, drafts, OWNER_ID)
  const sameSnapshotDb = Object.assign(Object.create(tx), { $transaction: async (callback: (client: Prisma.TransactionClient) => Promise<UsersProposal>) => callback(tx) }) as UsersApplyDatabase
  const preview = await previewUsersProposal(sameSnapshotDb, OWNER_ID, drafts)
  if (area4Digest(preview) !== area4Digest(proposal)) fail('PREVIEW_SNAPSHOT_MISMATCH')
  return persistablePreview(state, preview)
}
export async function main(argv = process.argv.slice(2)): Promise<void> {
  const options = parseArgs(argv) // All required confirmations and paths checked BEFORE reading the access file.
  const repository = realpathSync(resolve(__dirname, '..'))
  secureDirectory(PRIVATE_ROOT, repository)
  secureDirectory(REPORT_ROOT, repository)
  let persisted: PersistedPreview | undefined
  if (options.mode === 'apply') {
    assertOutsideGit(options.previewFile!, repository)
    if (dirname(options.previewFile!) !== PRIVATE_ROOT) fail('PRIVATE_PREVIEW_ROOT_REQUIRED')
    persisted = validatePersistedPreview(readPrivateJson(options.previewFile!), options.confirmedRevision!)
  }
  const access = validateAccess(readPrivateJson(options.accessFile, 64 * 1024))
  const env = stagingEnvironment(access.DATABASE_URL, options.mode)
  for (const key of ['DATABASE_URL', 'FINANCE_STAGING_SANDBOX', 'AREA4_STAGING_USER_APPLY', 'AREA4_STAGING_SECTION_ASSIGN', 'AREA4_OWNER_USER_ID', 'VERCEL_ENV']) process.env[key] = env[key]
  if (options.mode === 'apply' && !usersApplyEnvironment(env).allowed) fail('APPLY_NOT_AUTHORIZED')
  // Import only AFTER explicit DSN validation: preserves the normal Prisma middleware instead of bypassing it.
  const { default: db } = await import('../lib/prisma')
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`
  const privateFile = resolve(PRIVATE_ROOT, `${options.mode}-${runId}.json`)
  const reportFile = resolve(REPORT_ROOT, `${options.mode}-${runId}.json`)
  let report: unknown
  let backupHash: string
  try {
    if (options.mode === 'catalog') {
      report = await db.$transaction(async tx => {
        await checkIdentity(tx)
        const before = await tx.permisoArea.findMany({ take: 2001, orderBy: { codigo: 'asc' }, select: { id: true, codigo: true, nombre: true, descripcion: true, padre: true, orden: true, activo: true, createdAt: true } })
        if (before.length > 2000) fail('CATALOG_LIMIT')
        backupHash = writePrivateJson(privateFile, { environment: 'STAGING_ONLY', mode: 'catalog', before }, repository)
        return catalogInTransaction(tx)
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000, maxWait: 5000 })
    } else if (options.mode === 'preview') {
      const preview = await db.$transaction(async tx => {
        await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`)
        await checkIdentity(tx)
        return previewInTransaction(tx)
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000, maxWait: 5000 })
      backupHash = writePrivateJson(privateFile, preview, repository)
      report = { ...preview.report, privatePreviewFile: privateFile }
    } else {
      // Identity, live blockers and a durable private pre-write backup precede the engine INSIDE its Serializable transaction.
      const checkedDb = Object.assign(Object.create(db), { $transaction: async (callback: (tx: Prisma.TransactionClient) => Promise<unknown>, settings: object) =>
        db.$transaction(async tx => {
          await checkIdentity(tx)
          const live = await readUsersCurrentState(tx, OWNER_ID)
          closedDrafts(live)
          const current = buildUsersProposal(live, persisted!.proposal.drafts, OWNER_ID)
          if (current.revision !== options.confirmedRevision) fail('STALE_REVISION')
          if (safeReport(current, live, 'preview').blocked) fail('BLOCKED_PROPOSAL')
          backupHash = writePrivateJson(privateFile, { environment: 'STAGING_ONLY', mode: 'apply-before', deployedSha: options.deployedSha,
            confirmedRevision: options.confirmedRevision, previewPayloadHash: persisted!.payloadHash, state: live }, repository)
          return callback(tx)
        }, settings),
      }) as UsersApplyDatabase
      const snapshot = await applyUsersProposal(checkedDb, { actorId: OWNER_ID, ownerId: OWNER_ID, origin: STAGING_ORIGIN, confirmed: true,
        revision: options.confirmedRevision!, drafts: persisted!.proposal.drafts }, env)
      // Never expose the returned full UsersSnapshot (it contains emails).
      report = { ...persisted!.report, mode: 'apply', applied: true, deployedSha: options.deployedSha,
        confirmedRevision: options.confirmedRevision, postApplyRevision: snapshot.proposal.revision }
    }
    const reportHash = writePrivateJson(reportFile, { ...(report as object), backupHash: backupHash! }, repository)
    console.log(JSON.stringify({ environment: 'STAGING_ONLY', mode: options.mode, reportFile, reportHash, privateFile, backupHash: backupHash!,
      ...(options.mode === 'preview' ? { revision: (report as ReturnType<typeof safeReport>).revision, blocked: (report as ReturnType<typeof safeReport>).blocked } : {}) }))
  } finally { await db.$disconnect() }
}
// Importing this module in offline tests never reads credentials, initializes Prisma or executes a mode.
if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  main().catch(error => {
    const code = error instanceof StagingRolesError ? error.code : 'STAGING_ROLES_FAILED'
    console.error(JSON.stringify({ environment: 'STAGING_ONLY', error: code, outcome: 'UNVERIFIED_ON_ERROR',
      note: 'No se reintenta. Si falló la entrega del informe o la desconexión, verificar el resultado por auditoría antes de otra operación.' }))
    process.exitCode = 1
  })
}
