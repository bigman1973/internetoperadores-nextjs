import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { isAbsolute, resolve, sep } from 'node:path'
import { configuredArea4OwnerId } from './policy'
import { DRAXTON_PAGE_PROFILE, DRAXTON_PAGE_GRANTS, DRAXTON_PRODUCTION_BINDING_HASH } from './draxton-page-contract'
import {
  DRAXTON_PAGE_AUDIT_ORIGIN, DRAXTON_PRODUCTION_RECEIPT_SCHEMA, DRAXTON_PRODUCTION_BEFORE_SCHEMA,
  DRAXTON_AUDIT_ORDER, DRAXTON_AUDIT_SELECT, draxtonAssertProductionDatabase,
  draxtonBindingValid, draxtonBindingHash, draxtonEvidenceValid, draxtonReadLiveSnapshot,
  draxtonSnapshotRevision, draxtonStateHash, draxtonPostRevision, draxtonTargetRevision,
  draxtonBefore2Valid, draxtonParseReceipt, draxtonReceiptPairValid, draxtonHasReceiptNamespace,
  type DraxtonPageDatabase, type DraxtonBinding, type DraxtonProductionEvidence, type DraxtonProductionBefore2,
  type DraxtonProductionReceipt, type DraxtonTargetState, type DraxtonCreatedPermission,
  type DraxtonPermissionState, type DraxtonLiveSnapshot, type DraxtonAuditRow,
} from './draxton-page-server'

export type { DraxtonBinding, DraxtonProductionEvidence, DraxtonProductionBefore2, DraxtonProductionReceipt,
  DraxtonLiveSnapshot, DraxtonTargetState, DraxtonCreatedPermission } from './draxton-page-server'

/** No HTTP handler or factory: the native private CLI supplies trusted evidence and a filesystem writer. */
export type DraxtonProductionDatabase = Pick<PrismaClient, 'usuarioAdmin' | 'permisoUsuario' | 'permisoArea' | 'auditoriaPermisosArea4' | '$queryRaw' | '$transaction'>
export type DraxtonProductionPreviewInput = Readonly<{
  operationId: string; binding: DraxtonBinding; deployedSha: string; evidence: DraxtonProductionEvidence
}>
export type DraxtonProductionInput = DraxtonProductionPreviewInput & Readonly<{ confirmedRevision: string }>
export type DraxtonDurableBefore2Proof = Readonly<{
  path: string; before2Hash: string; fsynced: true; directoryFsynced: true; exclusive: true; mode: 384
}>
/** Writer MUST use exclusive create, 0600, file fsync and parent-directory fsync, then reread/hash. */
export type DraxtonDurableBefore2Writer = (before2: DraxtonProductionBefore2, before2Hash: string) => Promise<DraxtonDurableBefore2Proof>
export type DraxtonProductionPreview = Readonly<{
  status: 'PREVIEW'; operationId: string; revision: string; snapshot: DraxtonLiveSnapshot;
  existingRowsPerTarget: 8; insertRowsPerTarget: 2; postRowsPerTarget: 10;
  effective: Readonly<{ lectura: 6; escritura: 3; confirmar: 0; exportar: 0 }>
}>
export type DraxtonProductionVerification = Readonly<{
  status: 'NOT_APPLIED' | 'APPLIED' | 'ROLLED_BACK'; operationId: string; revision: string;
  auditIds: readonly string[]; before2?: DraxtonProductionBefore2; before2Hash?: string
}>
export type DraxtonProductionResult = DraxtonProductionVerification & Readonly<{
  idempotent: boolean; permissionUpdates: number; permissionInserts: number; permissionDeletes: number;
  userUpdates: number; auditAppends: number
}>
export type DraxtonProductionRollbackInput = DraxtonProductionInput & Readonly<{ before2: DraxtonProductionBefore2; before2Hash: string }>
export type DraxtonProductionRollbackPreview = Readonly<{
  status: 'ROLLBACK_PREVIEW'; operationId: string; revision: string; before2Hash: string;
  restorePermissionIds: readonly string[]; deletePermissionIds: readonly string[]; userIds: readonly number[]
}>
export class DraxtonProductionStop extends Error {
  readonly stop = true
  constructor(readonly code: string, readonly commitState: 'NOT_COMMITTED' | 'UNCERTAIN' = 'NOT_COMMITTED', options?: { cause?: unknown }) {
    super(code); this.name = 'DraxtonProductionStop'
    if (options?.cause !== undefined) Object.defineProperty(this, 'cause', { value: options.cause, enumerable: false })
  }
}
function stop(code: string): never { throw new DraxtonProductionStop(code) }
function assertInput(input: DraxtonProductionPreviewInput): void {
  const ownerId = configuredArea4OwnerId()
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(input.operationId)) stop('INVALID_OPERATION_ID')
  // Runtime always uses the compiled approved digest; never a browser/JWT/CLI override.
  if (!draxtonBindingValid(input.binding, ownerId)) stop('BINDING_OR_CONFIGURED_OWNER_MISMATCH')
  if (!draxtonEvidenceValid(input.evidence, input.deployedSha)) stop('BACKUP_NEW_READY_OR_DESTINATION_PROOF_INVALID')
}
function assertIdentity(snapshot: DraxtonLiveSnapshot, input: DraxtonProductionPreviewInput): void {
  if (snapshot.owner.id !== configuredArea4OwnerId() || snapshot.owner.id !== input.binding.ownerId
    || !snapshot.owner.activo || snapshot.owner.rol !== 'SUPER_ADMIN'
    || snapshot.owner.identityHash !== input.evidence.ownerIdentityHash) stop('LIVE_OWNER_DRIFT')
  if (snapshot.targets.length !== 2 || !input.binding.targets.every(t => snapshot.targets.some(s => s.userId === t.id
    && s.identityHash === t.identityHash && s.activo && s.rol !== 'SUPER_ADMIN'))) stop('LIVE_TARGET_IDENTITY_DRIFT')
  if (new Set(snapshot.catalog.map(a => a.id)).size !== snapshot.catalog.length
    || new Set(snapshot.catalog.map(a => a.codigo)).size !== snapshot.catalog.length
    || !DRAXTON_PAGE_GRANTS.every(g => snapshot.catalog.some(a => a.codigo === g.codigo && a.activo))) stop('CATALOG_INCOMPLETE_OR_AMBIGUOUS')
  for (const t of snapshot.targets) {
    if (new Set(t.rows.map(r => r.id)).size !== t.rows.length || new Set(t.rows.map(r => r.areaId)).size !== t.rows.length
      || new Set(t.rows.map(r => r.codigo)).size !== t.rows.length
      || t.rows.some(r => !snapshot.catalog.some(a => a.id === r.areaId && a.codigo === r.codigo && a.activo === r.activo))) stop('LIVE_PERMISSION_CATALOG_DRIFT')
  }
}
function assertBefore(snapshot: DraxtonLiveSnapshot): void {
  for (const t of snapshot.targets) {
    if (t.rows.length !== 8 || t.permisosArea4Vivos || t.perfilAsignado === DRAXTON_PAGE_PROFILE) stop('NOT_EXPECTED_EIGHT_ROW_BEFORE_STATE')
    if (t.rows.some(r => ['empleado.portal', 'empleado.peticiones'].includes(r.codigo))) stop('OWN_POSITIVES_NOT_MISSING')
    if (!DRAXTON_PAGE_GRANTS.filter(g => g.codigo.startsWith('admin.')).every(g => t.rows.some(r => r.codigo === g.codigo))) stop('EXISTING_DRAXTON_ROWS_INCOMPLETE')
  }
}
async function readAudits(database: DraxtonPageDatabase, binding: DraxtonBinding): Promise<readonly DraxtonAuditRow[]> {
  return database.auditoriaPermisosArea4.findMany({ where: { objetivoUsuarioId: { in: binding.targets.map(t => t.id) } },
    orderBy: DRAXTON_AUDIT_ORDER, select: DRAXTON_AUDIT_SELECT })
}
function namespaceAudits(audits: readonly DraxtonAuditRow[]): readonly DraxtonAuditRow[] {
  return audits.filter(a => a.origen?.includes('draxton-pages') || draxtonHasReceiptNamespace(a.despues) || draxtonHasReceiptNamespace(a.antes))
}
function stateFromAudits(audits: readonly DraxtonAuditRow[], snapshot: DraxtonLiveSnapshot, input: DraxtonProductionPreviewInput): DraxtonProductionVerification {
  const own = namespaceAudits(audits)
  if (own.length === 0) {
    // A prior Stage marker is never an application receipt. It can only be replaced by this native reviewed operation.
    if (snapshot.targets.some(t => t.perfilAsignado === DRAXTON_PAGE_PROFILE || t.permisosArea4Vivos)) stop('ADOPTED_STATE_WITHOUT_COMPLETE_RECEIPTS')
    return { status: 'NOT_APPLIED', operationId: input.operationId, revision: draxtonSnapshotRevision(snapshot), auditIds: [] }
  }
  const parsed = own.map(a => ({ a, r: draxtonParseReceipt(a.despues, configuredArea4OwnerId()) }))
  if (parsed.some(p => !p.r)) stop('INVALID_NAMESPACE_OR_RECEIPT')
  const exact = parsed.filter(p => p.r!.operationId === input.operationId)
  if (exact.length === 0) stop('ALIEN_OPERATION_LINEAGE')
  if (parsed.some(p => p.r!.operationId !== input.operationId)) stop('ALIEN_OPERATION_LINEAGE')
  const rollbacks = exact.filter(p => p.r!.kind === 'ROLLED_BACK')
  const kind = rollbacks.length > 0 ? 'ROLLED_BACK' as const : 'APPLIED' as const
  if (exact.length !== (kind === 'APPLIED' ? 2 : 4)
    || !draxtonReceiptPairValid(audits, snapshot, kind, input.operationId, configuredArea4OwnerId())) stop('PARTIAL_STALE_OR_DRIFTED_OPERATION')
  const pair = exact.filter(p => p.r!.kind === kind)
  const first = pair[0].r!
  if (first.deployedSha !== input.deployedSha || draxtonStateHash(first.before2.evidence) !== draxtonStateHash(input.evidence)
    || draxtonBindingHash(first.binding) !== draxtonBindingHash(input.binding)) stop('EXACT_OPERATION_EVIDENCE_MISMATCH')
  return { status: kind, operationId: input.operationId, revision: draxtonSnapshotRevision(snapshot), auditIds: pair.map(p => p.a.id),
    before2: first.before2, before2Hash: first.before2Hash }
}
async function readContext(database: DraxtonPageDatabase, input: DraxtonProductionPreviewInput): Promise<{
  snapshot: DraxtonLiveSnapshot; audits: readonly DraxtonAuditRow[]; verification: DraxtonProductionVerification
}> {
  assertInput(input)
  await draxtonAssertProductionDatabase(database)
  const snapshot = await draxtonReadLiveSnapshot(database, input.binding)
  assertIdentity(snapshot, input)
  const audits = await readAudits(database, input.binding)
  return { snapshot, audits, verification: stateFromAudits(audits, snapshot, input) }
}
export async function previewDraxtonProduction(database: DraxtonProductionDatabase, input: DraxtonProductionPreviewInput): Promise<DraxtonProductionPreview | DraxtonProductionVerification> {
  const { snapshot, verification } = await readContext(database, input)
  if (verification.status !== 'NOT_APPLIED') return verification
  assertBefore(snapshot)
  return { status: 'PREVIEW', operationId: input.operationId, revision: draxtonSnapshotRevision(snapshot), snapshot,
    existingRowsPerTarget: 8, insertRowsPerTarget: 2, postRowsPerTarget: 10, effective: { lectura: 6, escritura: 3, confirmar: 0, exportar: 0 } }
}
/** Read-only, particularly mandatory after an uncertain commit. It never retries or compensates. */
export async function verifyDraxtonProduction(database: DraxtonProductionDatabase, input: DraxtonProductionPreviewInput): Promise<DraxtonProductionVerification> {
  return (await readContext(database, input)).verification
}
function desired(row: DraxtonPermissionState): DraxtonPermissionState {
  const expected = DRAXTON_PAGE_GRANTS.find(g => g.codigo === row.codigo)
  return { ...row, lectura: expected?.lectura ?? false, escritura: expected?.escritura ?? false, confirmar: false, exportar: false }
}
function prepareBefore2(snapshot: DraxtonLiveSnapshot, input: DraxtonProductionInput): DraxtonProductionBefore2 {
  const createdRows: DraxtonCreatedPermission[] = []
  const postStates: DraxtonTargetState[] = snapshot.targets.map(t => {
    const own = ['empleado.portal', 'empleado.peticiones'].map(code => {
      const area = snapshot.catalog.find(a => a.codigo === code)!
      const row: DraxtonCreatedPermission = { id: randomUUID(), usuarioId: t.userId, areaId: area.id, codigo: area.codigo, activo: area.activo,
        lectura: true, escritura: code === 'empleado.peticiones', confirmar: false, exportar: false, beforeExists: false }
      createdRows.push(row)
      const { usuarioId: _user, beforeExists: _before, ...permission } = row
      return permission
    })
    return { ...t, perfilAsignado: DRAXTON_PAGE_PROFILE, permisosArea4Vivos: true,
      rows: [...t.rows.map(desired), ...own].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) }
  })
  return { schema: DRAXTON_PRODUCTION_BEFORE_SCHEMA, operationId: input.operationId, binding: input.binding,
    bindingHash: DRAXTON_PRODUCTION_BINDING_HASH, deployedSha: input.deployedSha, evidence: input.evidence,
    owner: snapshot.owner, catalog: snapshot.catalog, targets: snapshot.targets, postStates, createdRows,
    priorAuditIds: snapshot.latestAuditIds, confirmedRevision: input.confirmedRevision }
}
function assertDurableProof(proof: DraxtonDurableBefore2Proof, before2Hash: string): void {
  const sourceRoot = resolve(process.cwd())
  const path = proof && typeof proof.path === 'string' ? resolve(proof.path) : ''
  if (!proof || !isAbsolute(proof.path) || path === sourceRoot || path.startsWith(sourceRoot + sep)
    || !path || proof.before2Hash !== before2Hash || proof.fsynced !== true || proof.directoryFsynced !== true
    || proof.exclusive !== true || proof.mode !== 0o600) stop('BEFORE2_NOT_EXCLUSIVE_PRIVATE_FSYNC_HASH_VERIFIED')
}
function noDml(v: DraxtonProductionVerification): DraxtonProductionResult {
  return { ...v, idempotent: true, permissionUpdates: 0, permissionInserts: 0, permissionDeletes: 0, userUpdates: 0, auditAppends: 0 }
}
function receipt(before2: DraxtonProductionBefore2, kind: 'APPLIED' | 'ROLLED_BACK', userId: number,
  rollbackOfAuditIds?: readonly Readonly<{ userId: number; auditId: string }>[]): DraxtonProductionReceipt {
  const state = (kind === 'APPLIED' ? before2.postStates : before2.targets).find(t => t.userId === userId)!
  return { schema: DRAXTON_PRODUCTION_RECEIPT_SCHEMA, kind, operationId: before2.operationId, usuarioId: userId,
    binding: before2.binding, bindingHash: before2.bindingHash, deployedSha: before2.deployedSha,
    before2, before2Hash: draxtonStateHash(before2), revision: draxtonTargetRevision(state), postRevision: draxtonPostRevision(before2.postStates),
    durableBefore2: { before2Hash: draxtonStateHash(before2), fsynced: true, directoryFsynced: true, exclusive: true, mode: 0o600 },
    ...(kind === 'ROLLED_BACK' ? { restoredRevision: draxtonPostRevision(before2.targets), rollbackOfAuditIds } : {}) }
}
function asJson(value: unknown): Prisma.InputJsonValue { return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue }
/** No automatic retries. Known transaction aborts and unknown transport outcomes are distinct STOPs. */
async function serializable<T>(database: DraxtonProductionDatabase, body: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try { return await database.$transaction(body, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 60000 }) }
  catch (error) {
    if (error instanceof DraxtonProductionStop) throw error
    const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
    if (code === 'P2034') throw new DraxtonProductionStop('P2034_STOP_NO_RETRY', 'NOT_COMMITTED', { cause: error })
    if (typeof code === 'string' && ['P2002', 'P2003', 'P2025', 'P2010'].includes(code)) {
      throw new DraxtonProductionStop('TRANSACTION_ABORTED_STOP', 'NOT_COMMITTED', { cause: error })
    }
    // Includes a lost COMMIT response. Caller must verify RO first, never blind apply/rollback.
    throw new DraxtonProductionStop('COMMIT_UNCERTAIN_VERIFY_READ_ONLY_FIRST', 'UNCERTAIN', { cause: error })
  }
}
export async function applyDraxtonProduction(database: DraxtonProductionDatabase, input: DraxtonProductionInput,
  persistBefore2: DraxtonDurableBefore2Writer): Promise<DraxtonProductionResult> {
  if (typeof persistBefore2 !== 'function') stop('DURABLE_BEFORE2_CALLBACK_REQUIRED')
  assertInput(input)
  return serializable(database, async tx => {
    const { snapshot, verification } = await readContext(tx, input)
    if (verification.status === 'APPLIED') {
      if (input.confirmedRevision !== verification.before2?.confirmedRevision) stop('EXACT_OPERATION_CONFIRMED_REVISION_MISMATCH')
      return noDml(verification)
    }
    if (verification.status === 'ROLLED_BACK') stop('COMPENSATED_OPERATION_CANNOT_BE_REAPPLIED')
    assertBefore(snapshot)
    if (input.confirmedRevision !== draxtonSnapshotRevision(snapshot)) stop('STALE_CONFIRMED_REVISION')
    const before2 = prepareBefore2(snapshot, input)
    if (!draxtonBefore2Valid(before2, configuredArea4OwnerId())) stop('BEFORE2_INTERNAL_INVARIANT_FAILED')
    const before2Hash = draxtonStateHash(before2)
    const proof = await persistBefore2(before2, before2Hash)
    if (draxtonStateHash(before2) !== before2Hash) stop('DURABLE_WRITER_MUTATED_BEFORE2')
    assertDurableProof(proof, before2Hash)
    // Re-read within the SAME Serializable transaction after the durable boundary, before any DML.
    const stillBefore = await draxtonReadLiveSnapshot(tx, input.binding)
    if (draxtonSnapshotRevision(stillBefore) !== input.confirmedRevision) stop('STALE_BEFORE_DML')
    for (const target of before2.targets) {
      for (const old of target.rows) {
        const after = desired(old)
        await tx.permisoUsuario.update({ where: { id: old.id, usuarioId: target.userId, areaId: old.areaId },
          data: { lectura: after.lectura, escritura: after.escritura, confirmar: false, exportar: false } })
      }
      for (const row of before2.createdRows.filter(r => r.usuarioId === target.userId)) {
        await tx.permisoUsuario.create({ data: { id: row.id, usuarioId: row.usuarioId, areaId: row.areaId,
          lectura: row.lectura, escritura: row.escritura, confirmar: false, exportar: false } })
      }
      await tx.usuarioAdmin.update({ where: { id: target.userId }, data: { perfilAsignado: DRAXTON_PAGE_PROFILE, permisosArea4Vivos: true } })
    }
    const afterDml = await draxtonReadLiveSnapshot(tx, input.binding)
    if (draxtonPostRevision(afterDml.targets) !== draxtonPostRevision(before2.postStates)
      || draxtonStateHash(afterDml.owner) !== draxtonStateHash(before2.owner)
      || draxtonStateHash(afterDml.catalog) !== draxtonStateHash(before2.catalog)
      || draxtonStateHash(afterDml.latestAuditIds) !== draxtonStateHash(before2.priorAuditIds)) stop('POST_DML_STATE_OR_LINEAGE_MISMATCH')
    for (const target of before2.targets) {
      await tx.auditoriaPermisosArea4.create({ data: { id: randomUUID(), actorId: input.binding.ownerId,
        objetivoUsuarioId: target.userId, operacion: 'PERMISO_CAMBIO', origen: DRAXTON_PAGE_AUDIT_ORIGIN,
        antes: asJson(before2), despues: asJson(receipt(before2, 'APPLIED', target.userId)) } })
    }
    const final = await readContext(tx, input)
    if (final.verification.status !== 'APPLIED') stop('POST_APPEND_VERIFICATION_FAILED')
    return { ...final.verification, idempotent: false, permissionUpdates: 16, permissionInserts: 4,
      permissionDeletes: 0, userUpdates: 2, auditAppends: 2 }
  })
}
function assertRollbackArtifact(input: DraxtonProductionRollbackInput, verification: DraxtonProductionVerification): void {
  if (!draxtonBefore2Valid(input.before2, configuredArea4OwnerId()) || input.before2Hash !== draxtonStateHash(input.before2)
    || verification.before2Hash !== input.before2Hash || input.before2.operationId !== input.operationId
    || draxtonStateHash(input.before2) !== draxtonStateHash(verification.before2)) stop('ROLLBACK_BEFORE2_OR_RECEIPT_MISMATCH')
}
export async function previewDraxtonProductionRollback(database: DraxtonProductionDatabase, input: DraxtonProductionRollbackInput): Promise<DraxtonProductionRollbackPreview | DraxtonProductionVerification> {
  const { verification } = await readContext(database, input)
  if (verification.status === 'NOT_APPLIED') stop('NO_COMMITTED_APPLICATION_TO_COMPENSATE')
  assertRollbackArtifact(input, verification)
  if (verification.status === 'ROLLED_BACK') return verification
  return { status: 'ROLLBACK_PREVIEW', operationId: input.operationId, revision: verification.revision, before2Hash: input.before2Hash,
    restorePermissionIds: input.before2.targets.flatMap(t => t.rows.map(r => r.id)),
    deletePermissionIds: input.before2.createdRows.map(r => r.id), userIds: input.before2.targets.map(t => t.userId) }
}
export async function rollbackDraxtonProduction(database: DraxtonProductionDatabase, input: DraxtonProductionRollbackInput): Promise<DraxtonProductionResult> {
  assertInput(input)
  return serializable(database, async tx => {
    const { snapshot, verification, audits } = await readContext(tx, input)
    if (verification.status === 'NOT_APPLIED') stop('NO_COMMITTED_APPLICATION_TO_COMPENSATE')
    assertRollbackArtifact(input, verification)
    if (verification.status === 'ROLLED_BACK') return noDml(verification)
    if (input.confirmedRevision !== draxtonSnapshotRevision(snapshot)) stop('STALE_ROLLBACK_CONFIRMED_REVISION')
    const before2 = input.before2
    const references = before2.targets.map(t => {
      const a = audits.find(a => verification.auditIds.includes(a.id) && a.objetivoUsuarioId === t.userId)
      if (!a) stop('ROLLBACK_LINEAGE_INCOMPLETE')
      return { userId: t.userId, auditId: a.id }
    })
    // readContext verified both receipts AND the entire poststate (PK, area, flags, roles, marker, catalogue, lineage).
    for (const target of before2.targets) {
      for (const row of target.rows) {
        await tx.permisoUsuario.update({ where: { id: row.id, usuarioId: target.userId, areaId: row.areaId },
          data: { lectura: row.lectura, escritura: row.escritura, confirmar: row.confirmar, exportar: row.exportar } })
      }
      for (const row of before2.createdRows.filter(r => r.usuarioId === target.userId)) {
        // Individual exact deletion only; these PKs were missing before THIS operation.
        await tx.permisoUsuario.delete({ where: { id: row.id, usuarioId: target.userId, areaId: row.areaId,
          lectura: row.lectura, escritura: row.escritura, confirmar: false, exportar: false } })
      }
      await tx.usuarioAdmin.update({ where: { id: target.userId }, data: {
        perfilAsignado: target.perfilAsignado, permisosArea4Vivos: target.permisosArea4Vivos } })
    }
    const restored = await draxtonReadLiveSnapshot(tx, input.binding)
    if (draxtonPostRevision(restored.targets) !== draxtonPostRevision(before2.targets)
      || draxtonStateHash(restored.owner) !== draxtonStateHash(before2.owner)
      || draxtonStateHash(restored.catalog) !== draxtonStateHash(before2.catalog)
      || draxtonStateHash(restored.latestAuditIds) !== draxtonStateHash(snapshot.latestAuditIds)) stop('RESTORED_STATE_NOT_EXACT')
    for (const target of before2.targets) {
      await tx.auditoriaPermisosArea4.create({ data: { id: randomUUID(), actorId: input.binding.ownerId,
        objetivoUsuarioId: target.userId, operacion: 'PERMISO_CAMBIO', origen: DRAXTON_PAGE_AUDIT_ORIGIN,
        antes: asJson(before2), despues: asJson(receipt(before2, 'ROLLED_BACK', target.userId, references)) } })
    }
    const final = await readContext(tx, input)
    if (final.verification.status !== 'ROLLED_BACK') stop('COMPENSATION_RECEIPT_VERIFICATION_FAILED')
    return { ...final.verification, idempotent: false, permissionUpdates: 16, permissionInserts: 0,
      permissionDeletes: 4, userUpdates: 2, auditAppends: 2 }
  })
}

// Explicit names for native CLI consumers; no unsafe configurable production factory.
export const draxtonProductionPreview = previewDraxtonProduction
export const draxtonProductionApply = applyDraxtonProduction
export const draxtonProductionVerify = verifyDraxtonProduction
export const draxtonProductionRollbackPreview = previewDraxtonProductionRollback
export const draxtonProductionRollback = rollbackDraxtonProduction
