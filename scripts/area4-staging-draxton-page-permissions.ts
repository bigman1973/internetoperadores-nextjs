import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  ACCESS_FILE, StagingRolesError, assertOutsideGit, readPrivateJson, validateAccess, validateSqlIdentity, writePrivateJson,
} from './area4-staging-roles'
import {
  DRAXTON_PAGE_OWNER_ID, DRAXTON_PAGE_STAGING_ORIGIN, DraxtonPageApplicationError,
  applyDraxtonPagePermissions, buildDraxtonPagePreview, draxtonPageApplicationDigest, readDraxtonPageApplicationState,
  type DraxtonPagePreview,
} from '../lib/area4/draxton-page-apply'
import {
  DRAXTON_PAGE_ACL_ROWS, DRAXTON_PAGE_GRANTS, DRAXTON_PAGE_PROFILE, DRAXTON_PAGE_TARGETS, draxtonStageEnvironment,
} from '../lib/area4/draxton-page-contract'
import { usersApplyEnvironment, usersApplyOriginAllowed } from '../lib/area4/users-proposals'

/** CODE ONLY until the coordinator has exact-SHA tests/build, coordinated push and exact READY.
 * preview: --access-file /home/ubuntu/upload/staging-db-access-areas-20261217.json
 * apply:   the same --access-file plus --preview-file, --deployed-sha (40 hex), --confirmed-revision (64 hex).
 * The SHA is the operator's attestation, NOT Vercel verification. No remote check, dotenv,
 * DSN argument/env fallback, catalogue DML, backup, rollback command or automatic retry.
 * Importing this file does not read credentials, construct Prisma or execute either mode.
 */
export const PRIVATE_ROOT = '/home/ubuntu/area4-staging-draxton-private-20261221'
export const REPORT_ROOT = '/home/ubuntu/entregas-area4-permisos-pagina-20261221/native-receipts'
const HASH = /^[a-f0-9]{64}$/
const SHA = /^[a-f0-9]{40}$/
export class DraxtonPageCliError extends Error {
  constructor(public readonly code: string) { super(code) }
}
const fail = (code: string): never => { throw new DraxtonPageCliError(code) }
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
function keys(value: unknown, expected: readonly string[]): value is Record<string, unknown> {
  return object(value) && Object.keys(value).length === expected.length && Object.keys(value).every(key => expected.includes(key))
}
export type Options = {
  mode: 'preview' | 'apply'; accessFile: string; previewFile?: string; deployedSha?: string; confirmedRevision?: string
}
export function parseArgs(argv: string[]): Options {
  const [mode, ...rest] = argv
  if (mode !== 'preview' && mode !== 'apply') fail('MODE_REQUIRED')
  const allowed = mode === 'apply'
    ? ['--access-file', '--preview-file', '--deployed-sha', '--confirmed-revision'] : ['--access-file']
  const values: Record<string, string> = {}
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index], value = rest[index + 1]
    if (!allowed.includes(key) || key in values || !value || value.startsWith('--')) fail('INVALID_ARGUMENTS')
    values[key] = value
  }
  if (values['--access-file'] !== ACCESS_FILE) fail('EXACT_ACCESS_FILE_REQUIRED')
  if (mode === 'apply' && (!values['--preview-file'] || !SHA.test(values['--deployed-sha'] || '')
    || !HASH.test(values['--confirmed-revision'] || ''))) fail('EXPLICIT_APPLICATION_CONFIRMATION_REQUIRED')
  return { mode, accessFile: values['--access-file'], previewFile: values['--preview-file'],
    deployedSha: values['--deployed-sha'], confirmedRevision: values['--confirmed-revision'] }
}

export type PersistedPreview = {
  version: 1; environment: 'STAGING_ONLY'; mode: 'preview'; ownerId: 3;
  origin: typeof DRAXTON_PAGE_STAGING_ORIGIN; profile: typeof DRAXTON_PAGE_PROFILE;
  generatedAt: string; preview: DraxtonPagePreview; payloadHash: string
}
export function persistablePreview(preview: DraxtonPagePreview): PersistedPreview {
  const payload = { version: 1 as const, environment: 'STAGING_ONLY' as const, mode: 'preview' as const,
    ownerId: DRAXTON_PAGE_OWNER_ID, origin: DRAXTON_PAGE_STAGING_ORIGIN, profile: DRAXTON_PAGE_PROFILE,
    generatedAt: new Date().toISOString(), preview }
  return { ...payload, payloadHash: draxtonPageApplicationDigest(payload) }
}
function validCounts(value: Record<string, unknown>): boolean {
  return value.aclRows === DRAXTON_PAGE_ACL_ROWS
    && ['lectura', 'escritura', 'confirmar', 'exportar'].every(key => typeof value[key] === 'number'
      && Number.isSafeInteger(value[key]) && (value[key] as number) >= 0 && (value[key] as number) <= DRAXTON_PAGE_ACL_ROWS)
}
/** Hash the ORIGINAL private payload. Never replace its confirmation with a rebuilt live proposal.
 * File ownership/mode protect provenance; the content hash is integrity, not a deployment signature.
 */
export function validatePersistedPreview(value: unknown, confirmedRevision: string): PersistedPreview {
  if (!HASH.test(confirmedRevision) || !keys(value,
    ['version', 'environment', 'mode', 'ownerId', 'origin', 'profile', 'generatedAt', 'preview', 'payloadHash'])
    || value.version !== 1 || value.environment !== 'STAGING_ONLY' || value.mode !== 'preview'
    || value.ownerId !== DRAXTON_PAGE_OWNER_ID || value.origin !== DRAXTON_PAGE_STAGING_ORIGIN
    || value.profile !== DRAXTON_PAGE_PROFILE || typeof value.generatedAt !== 'string'
    || !Number.isFinite(Date.parse(value.generatedAt)) || typeof value.payloadHash !== 'string' || !HASH.test(value.payloadHash)
    || !keys(value.preview, ['version', 'profile', 'revision', 'rows'])) fail('INVALID_PERSISTED_PREVIEW')
  const { payloadHash, ...payload } = value
  if (draxtonPageApplicationDigest(payload) !== payloadHash) fail('PREVIEW_INTEGRITY_MISMATCH')
  const preview = value.preview as Record<string, unknown>
  if (preview.version !== 1 || preview.profile !== DRAXTON_PAGE_PROFILE || preview.revision !== confirmedRevision
    || !Array.isArray(preview.rows) || preview.rows.length !== DRAXTON_PAGE_TARGETS.length) fail('CONFIRMED_REVISION_MISMATCH')
  for (const [index, row] of preview.rows.entries()) {
    if (!keys(row, ['userId', 'name', 'hoy', 'vera']) || row.userId !== DRAXTON_PAGE_TARGETS[index]
      || row.name !== (row.userId === 5 ? 'Jesús Parra' : 'Alejandro Martínez')
      || !keys(row.hoy, ['activo', 'perfilAsignado', 'permisosArea4Vivos', 'aclRows', 'lectura', 'escritura', 'confirmar', 'exportar', 'exactPageAcl'])
      || !keys(row.vera, ['activo', 'perfilAsignado', 'permisosArea4Vivos', 'aclRows', 'lectura', 'escritura', 'confirmar', 'exportar', 'visiblePages', 'allOtherPagesDenied'])) fail('INVALID_PERSISTED_PREVIEW')
    const hoy = row.hoy as Record<string, unknown>, vera = row.vera as Record<string, unknown>
    if (!validCounts(hoy) || hoy.activo !== true || typeof hoy.permisosArea4Vivos !== 'boolean'
      || typeof hoy.exactPageAcl !== 'boolean' || !(hoy.perfilAsignado === null || typeof hoy.perfilAsignado === 'string')
      || !validCounts(vera) || vera.activo !== true || vera.perfilAsignado !== DRAXTON_PAGE_PROFILE
      || vera.permisosArea4Vivos !== true || vera.lectura !== DRAXTON_PAGE_GRANTS.filter(grant => grant.lectura).length
      || vera.escritura !== DRAXTON_PAGE_GRANTS.filter(grant => grant.escritura).length || vera.confirmar !== 0 || vera.exportar !== 0
      || vera.visiblePages !== 7 || vera.allOtherPagesDenied !== true) fail('INVALID_PERSISTED_PREVIEW')
  }
  return value as unknown as PersistedPreview
}
function readConfirmedPreview(options: Options, repository: string): PersistedPreview | undefined {
  if (options.mode !== 'apply') return undefined
  assertOutsideGit(options.previewFile!, repository)
  if (dirname(options.previewFile!) !== PRIVATE_ROOT) fail('EXACT_PRIVATE_PREVIEW_ROOT_REQUIRED')
  return validatePersistedPreview(readPrivateJson(options.previewFile!, 64 * 1024), options.confirmedRevision!)
}

/** Configuration is returned for a NEW process only. The calling process is never mutated.
 * Inherited production/read-only protections are refused, never cleared to enable the operation.
 */
export function childEnvironment(dsn: string, mode: Options['mode'], inherited: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  if (inherited.VERCEL_ENV === 'production' || inherited.IO_PRODUCTION_READ_ONLY === '1'
    || inherited.FINANCE_DEPLOYMENT_READ_ONLY === '1') fail('READ_ONLY_OR_PRODUCTION_ENVIRONMENT')
  const env = { ...inherited, DATABASE_URL: dsn, FINANCE_STAGING_SANDBOX: '1',
    AREA4_STAGING_USER_APPLY: mode === 'apply' ? '1' : '0', VERCEL_ENV: 'preview', AREA4_OWNER_USER_ID: String(DRAXTON_PAGE_OWNER_ID) }
  if (!draxtonStageEnvironment(env) || !usersApplyOriginAllowed(DRAXTON_PAGE_STAGING_ORIGIN, env)
    || (mode === 'apply' && !usersApplyEnvironment(env).allowed)) fail('STAGING_ENVIRONMENT_REQUIRED')
  return env
}
async function checkIdentity(tx: Prisma.TransactionClient): Promise<void> {
  const rows = await tx.$queryRaw<unknown[]>(Prisma.sql`SELECT current_database() AS db,current_user AS usr,current_setting('session_replication_role') AS replication,inet_server_port() AS port LIMIT 1`)
  if (rows.length !== 1) fail('SQL_IDENTITY_MISMATCH')
  validateSqlIdentity(rows[0])
}
export async function previewInTransaction(tx: Prisma.TransactionClient): Promise<DraxtonPagePreview> {
  await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`)
  await checkIdentity(tx)
  return buildDraxtonPagePreview(await readDraxtonPageApplicationState(tx))
}
function safeCode(error: unknown): string {
  return error instanceof DraxtonPageCliError || error instanceof DraxtonPageApplicationError || error instanceof StagingRolesError
    ? error.code : 'DRAXTON_PAGE_CLI_FAILED'
}

/** Only this isolated worker imports the middleware-equipped client, AFTER private DSN/env validation. */
async function runWorker(options: Options, repository: string): Promise<Record<string, unknown>> {
  const persisted = readConfirmedPreview(options, repository)
  const access = validateAccess(readPrivateJson(options.accessFile, 64 * 1024))
  const expected = childEnvironment(access.DATABASE_URL, options.mode)
  // Reject direct worker invocation under any unvalidated/different connection or flag.
  if (process.env.DATABASE_URL !== access.DATABASE_URL
    || ['FINANCE_STAGING_SANDBOX', 'AREA4_STAGING_USER_APPLY', 'VERCEL_ENV', 'AREA4_OWNER_USER_ID']
      .some(key => process.env[key] !== expected[key])) fail('VALIDATED_CHILD_ENVIRONMENT_REQUIRED')
  if (!draxtonStageEnvironment(process.env) || (options.mode === 'apply' && !usersApplyEnvironment(process.env).allowed)) fail('STAGING_ENVIRONMENT_REQUIRED')
  const { default: database } = await import('../lib/prisma')
  const db: PrismaClient = database
  try {
    const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`
    const receiptFile = resolve(REPORT_ROOT, `${options.mode}-${runId}.json`)
    if (options.mode === 'preview') {
      const preview = await db.$transaction(tx => previewInTransaction(tx),
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5000, timeout: 30000 })
      // Read-only transaction has completed. Only minimum preview metadata is persisted, never a Stage copy.
      const privatePreviewFile = resolve(PRIVATE_ROOT, `preview-${runId}.json`)
      const envelope = persistablePreview(preview)
      const privatePreviewHash = writePrivateJson(privatePreviewFile, envelope, repository)
      const report = { version: 1, environment: 'STAGING_ONLY', mode: 'preview', outcome: 'PREVIEW_ONLY',
        userIds: [...DRAXTON_PAGE_TARGETS], aclRowsPerUser: DRAXTON_PAGE_ACL_ROWS,
        positiveCodesPerUser: DRAXTON_PAGE_GRANTS.length, revision: preview.revision,
        writes: { users: 0, aclRows: 0, audits: 0 }, privatePreviewFile, privatePreviewHash, previewPayloadHash: envelope.payloadHash }
      const receiptHash = writePrivateJson(receiptFile, report, repository)
      return { ...report, receiptFile, receiptHash }
    }
    // No extra transaction, external backup or state output. The engine rechecks identity/live state/confirmation itself.
    const result = await applyDraxtonPagePermissions(db, { actorId: DRAXTON_PAGE_OWNER_ID,
      confirmedRevision: persisted!.preview.revision, deployedSha: options.deployedSha! }, process.env)
    // Only after commit; a later receipt/disconnect error is honestly UNVERIFIED, never permission to retry blindly.
    const report = { ...result, mode: 'apply', previewPayloadHash: persisted!.payloadHash,
      deployedShaAttestation: 'OPERATOR_ONLY', deploymentRemotelyVerified: false }
    const receiptHash = writePrivateJson(receiptFile, report, repository)
    return { ...report, receiptFile, receiptHash }
  } finally { await db.$disconnect() }
}

/** Worker output is piped and discarded; the only accepted public output is a validated receipt pointer. */
function launchWorker(argv: string[], env: Record<string, string | undefined>): Promise<Record<string, unknown>> {
  return new Promise((accept, reject) => {
    const child = fork(resolve(__filename), argv, { env, execArgv: process.execArgv,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
    child.stdout?.resume()
    child.stderr?.resume()
    let message: Record<string, unknown> | undefined
    let invalid = false
    child.on('message', value => {
      if (message || !keys(value, ['ok', 'result']) || value.ok !== true || !object(value.result)) {
        invalid = true
        return
      }
      message = value.result
    })
    child.once('error', () => reject(new DraxtonPageCliError('ISOLATED_WORKER_FAILED')))
    child.once('exit', (code, signal) => {
      if (code !== 0 || signal || invalid || !message) { reject(new DraxtonPageCliError('ISOLATED_WORKER_UNVERIFIED')); return }
      if (!['PREVIEW_ONLY', 'APPLIED', 'IDEMPOTENT'].includes(String(message.outcome))
        || typeof message.receiptFile !== 'string' || dirname(message.receiptFile) !== REPORT_ROOT
        || typeof message.receiptHash !== 'string' || !HASH.test(message.receiptHash)
        || typeof message.revision !== 'string' || !HASH.test(message.revision)) {
        reject(new DraxtonPageCliError('INVALID_WORKER_RECEIPT')); return
      }
      accept(message)
    })
  })
}
export async function main(argv = process.argv.slice(2)): Promise<void> {
  const options = parseArgs(argv) // All closed arguments and original preview checked BEFORE credential access.
  const repository = realpathSync(resolve(__dirname, '..'))
  assertOutsideGit(PRIVATE_ROOT, repository)
  assertOutsideGit(REPORT_ROOT, repository)
  readConfirmedPreview(options, repository)
  if (typeof process.send === 'function') {
    const result = await runWorker(options, repository)
    await new Promise<void>((accept, reject) => process.send!({ ok: true, result }, (error: Error | null) => error ? reject(error) : accept()))
    process.disconnect()
    return
  }
  const access = validateAccess(readPrivateJson(options.accessFile, 64 * 1024))
  const result = await launchWorker(argv, childEnvironment(access.DATABASE_URL, options.mode))
  // Explicit whitelist: no DSN, names, emails, profiles or raw ACL on stdout.
  console.log(JSON.stringify({ environment: 'STAGING_ONLY', mode: options.mode, outcome: result.outcome,
    receiptFile: result.receiptFile, receiptHash: result.receiptHash, userIds: result.userIds,
    aclRowsPerUser: result.aclRowsPerUser, positiveCodesPerUser: result.positiveCodesPerUser,
    revision: result.revision, sourceRevision: result.sourceRevision, writes: result.writes,
    ...(options.mode === 'preview' ? { privatePreviewFile: result.privatePreviewFile, privatePreviewHash: result.privatePreviewHash } : {}) }))
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  main().catch(error => {
    const result = { environment: 'STAGING_ONLY', error: safeCode(error), outcome: 'UNVERIFIED_ON_ERROR' }
    if (typeof process.send === 'function') {
      process.send({ ok: false, result }, () => { if (process.connected) process.disconnect() })
    } else console.error(JSON.stringify(result))
    process.exitCode = 1
  })
}
