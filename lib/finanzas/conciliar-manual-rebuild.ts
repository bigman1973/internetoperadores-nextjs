import { createHash, randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import prisma, { runWithConciliarSerializableAuthorization } from '@/lib/prisma'
import { trustedImpersonationContextResolutionFromRequest } from '@/lib/impersonation-context'
import { assertConciliarLiveAccessTx } from './conciliar-live-access'
import { rebuildConciliarProjectionTx } from './conciliar-db'
import { ConciliarDbError, conciliarDbErrorResponse } from './conciliar-errors'
import { ConciliarDirectMaterializationError, materializeConciliarDirectProposalsTx } from './conciliar-direct-proposals'
import { ConciliarRuntimeError } from './conciliar-runtime'
import {
  CONCILIAR_REBUILD_ACTION,
  ConciliarRebuildValidationError,
  parseConciliarRebuildCommand,
  parseConciliarRebuildResponse,
  type ConciliarRebuildCommand,
  type ConciliarRebuildResponse,
} from './conciliar-rebuild-contract'

const fail = (status: number, code: string, message: string): never => { throw new ConciliarDbError(status, code, message) }

type ActorPhoto = Readonly<{
  actorRealId: number
  actorEffectiveId: number
  actorRealDisplay: string
  actorEffectiveDisplay: string
}>

/** Signed request identity is attribution, never B4 authorization. Prisma's
 * unchanged acting guard independently proves the real actor/live session. */
async function readActorPhotoTx(tx: Prisma.TransactionClient, actorId: number): Promise<ActorPhoto> {
  const resolution = await trustedImpersonationContextResolutionFromRequest()
  if (resolution.status === 'invalid' || (resolution.status === 'valid' && resolution.context.targetId !== actorId)) {
    fail(403, 'CONTEXTO_ACTUACION_CONCILIAR_INVALIDO', 'La identidad efectiva no coincide con el contexto firmado de actuación.')
  }
  const actorRealId = resolution.status === 'valid' ? resolution.context.actorId : actorId
  const rows = await tx.$queryRaw<Array<{ id: number; nombre: string }>>(Prisma.sql`
    SELECT id,nombre FROM usuarios_admin WHERE id IN (${actorRealId},${actorId}) ORDER BY id ASC LIMIT 2
  `)
  const names = new Map(rows.map(row => [row.id, typeof row.nombre === 'string' ? row.nombre.trim().slice(0, 240) : '']))
  const actorRealDisplay = names.get(actorRealId), actorEffectiveDisplay = names.get(actorId)
  if (!actorRealDisplay || !actorEffectiveDisplay) fail(503, 'AUDITORIA_ACTOR_NO_DISPONIBLE', 'No se pudo conservar la identidad de la reconstrucción.')
  return { actorRealId, actorEffectiveId: actorId, actorRealDisplay, actorEffectiveDisplay }
}

type Receipt = Readonly<{
  id: string
  requestHash: string
  state: string
  result: unknown
  beforeVersion: string
  afterVersion: string
}>

/** Fixed typed tuple: never hashes arbitrary browser fields or presentation state. */
function requestHash(actorId: number, command: ConciliarRebuildCommand): string {
  return createHash('sha256').update(JSON.stringify([
    'CONCILIAR_MANUAL_REBUILD_V1', actorId, CONCILIAR_REBUILD_ACTION, command.idempotencyKey,
  ])).digest('hex')
}

function projectionVersion(value: unknown): string {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value)
    || (value.length === 19 && value > '9223372036854775807')) {
    return fail(503, 'CONCILIAR_PROJECTION_STATE_INVALID', 'No se pudo comprobar la versión de la bandeja.')
  }
  return value
}

function replayReceipt(receipt: Receipt, hash: string): ConciliarRebuildResponse {
  if (receipt.requestHash !== hash) fail(409, 'IDEMPOTENCY_PAYLOAD_MISMATCH', 'La clave de idempotencia pertenece a otra solicitud.')
  if (receipt.state !== 'RECONSTRUIDA') fail(409, 'CONCILIAR_REBUILD_RECEIPT_INVALID', 'El recibo de reconstrucción no está completo.')
  let response: ConciliarRebuildResponse
  try {
    const raw = typeof receipt.result === 'string' ? JSON.parse(receipt.result) : receipt.result
    response = parseConciliarRebuildResponse(raw)
    const before = projectionVersion(receipt.beforeVersion)
    const after = projectionVersion(receipt.afterVersion)
    if (response.operationId !== receipt.id || response.idempotent || response.projectionVersion !== after || BigInt(after) <= BigInt(before)) {
      fail(409, 'CONCILIAR_REBUILD_RECEIPT_INVALID', 'El recibo de reconstrucción no conserva su resultado.')
    }
  } catch {
    fail(409, 'CONCILIAR_REBUILD_RECEIPT_INVALID', 'El recibo de reconstrucción no conserva su resultado.')
  }
  // Only the replay indicator changes. No current projection is read or returned.
  return { ...response, idempotent: true }
}

async function rebuildTx(tx: Prisma.TransactionClient, actorId: number, command: ConciliarRebuildCommand): Promise<ConciliarRebuildResponse> {
  const hash = requestHash(actorId, command)
  const actors = await readActorPhotoTx(tx, actorId)
  // Exact reviewed advisory grammar. Actor/key -> singleton -> global rebuild,
  // preserving the native publication order before any derived source write.
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`conciliar:${actorId}:${command.idempotencyKey}`},0))::text AS locked`)
  const receipts = await tx.$queryRaw<Receipt[]>(Prisma.sql`
    SELECT id::text,request_hash AS "requestHash",estado AS state,resultado AS result,
      projection_version_before::text AS "beforeVersion",projection_version_after::text AS "afterVersion"
    FROM recibos_reconstruccion_conciliar
    WHERE actor_id=${actorId} AND idempotency_key=CAST(${command.idempotencyKey} AS uuid)
    LIMIT 1 FOR UPDATE
  `)
  if (receipts.length > 1) fail(409, 'CONCILIAR_REBUILD_RECEIPT_INVALID', 'No se pudo comprobar el recibo de reconstrucción.')
  if (receipts.length === 1) return replayReceipt(receipts[0], hash)

  const before = await tx.$queryRaw<Array<{ projectionVersion: string }>>(Prisma.sql`
    SELECT projection_version::text AS "projectionVersion"
    FROM estado_proyeccion_conciliar WHERE singleton=true LIMIT 1 FOR UPDATE
  `)
  if (before.length !== 1) fail(503, 'CONCILIAR_MIGRATION_PENDING', 'La proyección de Conciliar aún no está preparada.')
  const beforeVersion = projectionVersion(before[0].projectionVersion)
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'conciliar:projection:rebuild:v1'},0))::text AS locked`)
  // Direct proposals only. The materializer's internal diagnostics never become
  // browser authority or an alternative financial-confirmation command.
  const materialized = await materializeConciliarDirectProposalsTx(tx, actorId)
  // No affected scope: publish the complete population or roll everything back.
  const rebuilt = await rebuildConciliarProjectionTx(tx, actorId, undefined, true, materialized.reviewSources)
  const after = await tx.$queryRaw<Array<{ projectionVersion: string }>>(Prisma.sql`
    SELECT projection_version::text AS "projectionVersion"
    FROM estado_proyeccion_conciliar WHERE singleton=true LIMIT 1
  `)
  if (after.length !== 1) fail(503, 'CONCILIAR_PROJECTION_STATE_INVALID', 'No se pudo comprobar la versión reconstruida.')
  const afterVersion = projectionVersion(after[0].projectionVersion)
  if (BigInt(afterVersion) <= BigInt(beforeVersion)) fail(503, 'CONCILIAR_PROJECTION_STATE_INVALID', 'La reconstrucción no publicó una nueva versión.')
  const result = parseConciliarRebuildResponse({
    action: CONCILIAR_REBUILD_ACTION, operationId: randomUUID(),
    rows: rebuilt.rows, emitted: rebuilt.emitted, rebuiltAt: rebuilt.rebuiltAt,
    projectionVersion: afterVersion, confirmed: 0, idempotent: false,
  })
  // The receipt, proposals, projection/dirty state and Prisma acting-audit writes
  // commit together. Failed attempts leave no misleading success/PENDING row.
  const inserted = await tx.$executeRaw(Prisma.sql`
    INSERT INTO recibos_reconstruccion_conciliar
      (id,actor_id,idempotency_key,request_hash,estado,resultado,created_at,projection_version_before,projection_version_after,
       actor_real_id,actor_real_display,actor_effective_display)
    VALUES(CAST(${result.operationId} AS uuid),${actorId},CAST(${command.idempotencyKey} AS uuid),${hash},'RECONSTRUIDA',
      CAST(${JSON.stringify(result)} AS jsonb),CURRENT_TIMESTAMP,CAST(${beforeVersion} AS bigint),CAST(${afterVersion} AS bigint),
      ${actors.actorRealId},${actors.actorRealDisplay},${actors.actorEffectiveDisplay})
  `)
  if (inserted !== 1) fail(503, 'CONCILIAR_REBUILD_RECEIPT_INVALID', 'No se pudo conservar el recibo de reconstrucción.')
  return result
}

const RETRY_DELAYS_MS = [25, 50] as const

/** Same authenticated POST path; server actor is revalidated on EVERY attempt,
 * including replay. Never opens another client or bypasses Prisma's audit wrapper. */
export async function runConciliarManualRebuild(actorId: number, raw: unknown): Promise<ConciliarRebuildResponse> {
  const command = parseConciliarRebuildCommand(raw)
  if (!Number.isSafeInteger(actorId) || actorId < 1) fail(403, 'ACCESS_REVOKED', 'Tu permiso para conciliar ya no está vigente.')
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async tx => {
        // This guard itself proves the runtime identity and actual B4 write ACL
        // in tx. There is no environment, actor or capability supplied by raw.
        const access = await assertConciliarLiveAccessTx(tx, actorId)
        if ('response' in access) fail(access.response.status, 'ACCESS_REVOKED', 'Tu permiso para conciliar ya no está vigente.')
        return runWithConciliarSerializableAuthorization(tx, () => rebuildTx(tx, actorId, command), actorId)
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 120_000 })
    } catch (error) {
      // Only an actual Prisma rolled-back SERIALIZABLE P2034 is retryable. No
      // business/ACL/runtime failure, timeout, SQLSTATE or unknown code is retried.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034' || attempt >= RETRY_DELAYS_MS.length) throw error
      await new Promise<void>(resolve => setTimeout(resolve, RETRY_DELAYS_MS[attempt]))
    }
  }
}

/** Safe HTTP mapping for the parent POST; no raw SQL, environment or source data. */
export function conciliarManualRebuildErrorResponse(error: unknown): { status: number; body: Record<string, unknown> } {
  if (error instanceof ConciliarRebuildValidationError || error instanceof ConciliarRuntimeError) {
    return { status: error.status, body: { error: error.message, codigo: error.code } }
  }
  if (error instanceof ConciliarDirectMaterializationError) {
    return { status: error.status, body: { error: error.message, codigo: error.code } }
  }
  if (error instanceof ConciliarDbError) return conciliarDbErrorResponse(error)
  if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) {
    return { status: 409, body: { error: 'La información cambió mientras se reconstruía. Reintenta la misma reconstrucción.', codigo: 'CONCURRENT_CONFLICT' } }
  }
  return { status: 503, body: { error: 'No se pudo comprobar la reconstrucción. Reintenta exactamente la misma acción para evitar duplicados.', codigo: 'CONCILIAR_RESULTADO_INCIERTO' } }
}
