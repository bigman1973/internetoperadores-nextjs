import { createHash, randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import prisma, { runWithConciliarSerializableAuthorization } from '@/lib/prisma'
import { trustedImpersonationContextResolutionFromRequest } from '@/lib/impersonation-context'
import { assertConciliarLiveAccessTx } from './conciliar-live-access'
import {
  applyConciliarDocumentSourceGuardToRebuildRowsTx, calculateConciliarProjectionPlan,
  insertProjectionBatches, materializeConciliarReadMetadataTx, readConciliarProjectionPlanSourcesTx,
  sealConciliarProjectionRowsTx, type RebuildRow,
} from './conciliar-db'
import { decorateConciliarDirectReviewRows } from './conciliar-direct-review'
import { readConciliarPreparationSourceEpochTx, readConciliarPreparationEpochFailureDiagnostics,
  type ConciliarPreparationEpochFailureDiagnostics } from './conciliar-preparation-epoch'
import { ConciliarDbError, conciliarDbErrorResponse } from './conciliar-errors'
import {
  ConciliarDirectMaterializationError, materializeConciliarDirectProposalsBatched,
  readConciliarDirectReviewSourcesBatched,
} from './conciliar-direct-proposals'
import { ConciliarRuntimeError } from './conciliar-runtime'
import {
  CONCILIAR_REBUILD_ACTION, ConciliarRebuildValidationError, parseConciliarRebuildCommand,
  parseConciliarRebuildResponse, type ConciliarRebuildCommand, type ConciliarRebuildResponse,
} from './conciliar-rebuild-contract'

const fail = (status: number, code: string, message: string): never => { throw new ConciliarDbError(status, code, message) }
const BATCH_SIZE = 50
// G7 can perform several native reads per green row. Keep that expensive batch
// smaller than the physical projection/document batch, not one global seal.
const G7_BATCH_SIZE = 20
const MAX_ROWS = 25_000
const TX_OPTIONS = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 30_000 }
// Only the complete baseline and final epoch/publication need this budget.
// Still separate real transactions, never one 90-second whole rebuild.
const EPOCH_TX_OPTIONS = { ...TX_OPTIONS, timeout: 90_000 }
const RETRY_DELAYS_MS = [25, 50] as const

type RebuildPhase = 'RECEIPT' | 'MATERIALIZATION' | 'BASELINE' | 'REVIEW' | 'DOCUMENT' | 'G7' | 'PUBLICATION'
type StepDiagnostic = Readonly<{ step: 'EPOCH' | 'PLAN'; elapsedMs: number; completed: boolean }>
type MeasureStep = <T>(step: StepDiagnostic['step'], action: () => Promise<T>) => Promise<T>
type FailureDiagnostics = Readonly<{ phase: RebuildPhase; elapsedMs: number; steps?: readonly StepDiagnostic[];
  epochPage?: ConciliarPreparationEpochFailureDiagnostics }>
// Technical attribution only: never a memo of authority, source data or ACL.
// Keep the original thrown object and unchanged safe HTTP error contract.
const failureDiagnostics = new WeakMap<object, FailureDiagnostics>()
export function readConciliarManualRebuildFailureDiagnostics(error: unknown): FailureDiagnostics | null {
  return typeof error === 'object' && error !== null ? failureDiagnostics.get(error) ?? null : null
}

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

type Receipt = Readonly<{ id: string; requestHash: string; state: string; result: unknown; beforeVersion: string; afterVersion: string }>
/** Keep V1 so a completed previous request remains a valid historical replay. */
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
    const before = projectionVersion(receipt.beforeVersion), after = projectionVersion(receipt.afterVersion)
    if (response.operationId !== receipt.id || response.idempotent || response.projectionVersion !== after || BigInt(after) <= BigInt(before)) {
      fail(409, 'CONCILIAR_REBUILD_RECEIPT_INVALID', 'El recibo de reconstrucción no conserva su resultado.')
    }
  } catch { fail(409, 'CONCILIAR_REBUILD_RECEIPT_INVALID', 'El recibo de reconstrucción no conserva su resultado.') }
  return { ...response, idempotent: true }
}
async function readReceiptTx(tx: Prisma.TransactionClient, actorId: number, command: ConciliarRebuildCommand) {
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`conciliar:${actorId}:${command.idempotencyKey}`},0))::text AS locked`)
  const receipts = await tx.$queryRaw<Receipt[]>(Prisma.sql`
    SELECT id::text,request_hash AS "requestHash",estado AS state,resultado AS result,
      projection_version_before::text AS "beforeVersion",projection_version_after::text AS "afterVersion"
    FROM recibos_reconstruccion_conciliar
    WHERE actor_id=${actorId} AND idempotency_key=CAST(${command.idempotencyKey} AS uuid)
    LIMIT 1 FOR UPDATE
  `)
  if (receipts.length > 1) fail(409, 'CONCILIAR_REBUILD_RECEIPT_INVALID', 'No se pudo comprobar el recibo de reconstrucción.')
  return receipts[0] ? replayReceipt(receipts[0], requestHash(actorId, command)) : null
}

/** Every callback is a NEW real transaction with native runtime/B4/acting checks
 * and its own audit flush. Retry only this rolled-back P2034 batch, never P2028. */
async function shortTransaction<T>(actorId: number, work: (tx: Prisma.TransactionClient, actors: ActorPhoto, measure: MeasureStep) => Promise<T>, phase: RebuildPhase = 'MATERIALIZATION'): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const startedAt = Date.now()
    const steps: StepDiagnostic[] = []
    try {
      const options = phase === 'BASELINE' || phase === 'PUBLICATION' ? EPOCH_TX_OPTIONS : TX_OPTIONS
      return await prisma.$transaction(async tx => {
        const access = await assertConciliarLiveAccessTx(tx, actorId)
        if ('response' in access) fail(access.response.status, 'ACCESS_REVOKED', 'Tu permiso para conciliar ya no está vigente.')
        const actors = await readActorPhotoTx(tx, actorId)
        const measure: MeasureStep = async (step, action) => {
          const stepStartedAt = Date.now()
          let completed = false
          try { const result = await action(); completed = true; return result }
          finally { steps.push(Object.freeze({ step, elapsedMs: Math.max(0, Date.now() - stepStartedAt), completed })) }
        }
        return runWithConciliarSerializableAuthorization(tx, () => work(tx, actors, measure), actorId)
      }, options)
    } catch (error) {
      const epochPage = readConciliarPreparationEpochFailureDiagnostics(error)
      if (typeof error === 'object' && error !== null) failureDiagnostics.set(error, Object.freeze({ phase, elapsedMs: Math.max(0, Date.now() - startedAt),
        ...(steps.length ? { steps: Object.freeze([...steps]) } : {}), ...(epochPage ? { epochPage } : {}) }))
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034' || attempt >= RETRY_DELAYS_MS.length) throw error
      await new Promise<void>(resolve => setTimeout(resolve, RETRY_DELAYS_MS[attempt]))
    }
  }
}

type Control = Readonly<{ stateXmin: string; projectionVersion: string; dirtyAt: string | null; dirtyReason: string | null; queueHash: string }>
type QueueEntry = Readonly<{ kind: string; sourceId: string; xmin: string; changedAt: string }>
async function readQueueTx(tx: Prisma.TransactionClient): Promise<QueueEntry[]> {
  const queue = await tx.$queryRaw<QueueEntry[]>(Prisma.sql`
    SELECT kind,source_id AS "sourceId",xmin::text AS xmin,changed_at::text AS "changedAt"
    FROM area3_conciliar_projection_changes ORDER BY kind,source_id LIMIT ${MAX_ROWS + 1}
  `)
  if (queue.length > MAX_ROWS) fail(409, 'PROYECCION_DEMASIADA', 'No se publica una cola de cambios truncada.')
  return queue
}
async function readControlTx(tx: Prisma.TransactionClient): Promise<Control> {
  const state = await tx.$queryRaw<Array<Omit<Control, 'queueHash'>>>(Prisma.sql`
    SELECT xmin::text AS "stateXmin",projection_version::text AS "projectionVersion",dirty_at::text AS "dirtyAt",dirty_reason AS "dirtyReason"
    FROM estado_proyeccion_conciliar WHERE singleton=true LIMIT 1
  `)
  if (state.length !== 1 || !state[0].stateXmin) fail(503, 'CONCILIAR_MIGRATION_PENDING', 'La proyección de Conciliar aún no está preparada.')
  projectionVersion(state[0].projectionVersion)
  const queue = await readQueueTx(tx)
  return { ...state[0], queueHash: createHash('sha256').update(JSON.stringify(queue)).digest('hex') }
}
function sourceChanged(): never {
  return fail(409, 'CONCILIAR_REBUILD_SOURCE_CHANGED', 'La información cambió durante los lotes. Reintenta la misma reconstrucción; los lotes ya guardados no se duplicarán.')
}
async function assertControlTx(tx: Prisma.TransactionClient, expected: Control) {
  if (JSON.stringify(await readControlTx(tx)) !== JSON.stringify(expected)) sourceChanged()
}

/** Native source materialization commits in small, idempotent batches. Failed
 * later batches leave only derived proposals, never a partial current Bandeja.
 * Reads/G7 are recalculated on relaunch; only the complete result gets a receipt. */
export async function runConciliarManualRebuild(actorId: number, raw: unknown): Promise<ConciliarRebuildResponse> {
  const command = parseConciliarRebuildCommand(raw)
  if (!Number.isSafeInteger(actorId) || actorId < 1) fail(403, 'ACCESS_REVOKED', 'Tu permiso para conciliar ya no está vigente.')
  const runTx = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => shortTransaction(actorId, work)
  const previous = await shortTransaction(actorId, tx => readReceiptTx(tx, actorId, command), 'RECEIPT')
  if (previous) return previous
  const materialized = await materializeConciliarDirectProposalsBatched(actorId, runTx)
  const picture = await shortTransaction(actorId, async (tx, _actors, measure) => ({
    control: await readControlTx(tx),
    queue: await readQueueTx(tx),
    // Complete SQL epoch includes financial receipts, capacity, documents, users,
    // sessions, source xmin and schema. No names/amounts/hashes leave this service.
    epoch: await measure('EPOCH', () => readConciliarPreparationSourceEpochTx(tx, true)),
    sources: await measure('PLAN', () => readConciliarProjectionPlanSourcesTx(tx, undefined, true)),
  }), 'BASELINE')
  // Discovery happened before this baseline. Re-read implicated FI natively in
  // separate short transactions; no stale residual/label/capacity can decorate
  // today's plan. The final complete epoch protects this whole later interval.
  const reviewSources = await readConciliarDirectReviewSourcesBatched(
    [...new Set(materialized.reviewSources.map(source => source.facturaEmitidaId))],
    work => shortTransaction(actorId, async tx => {
      await assertControlTx(tx, picture.control)
      return work(tx)
    }, 'REVIEW'),
  )
  // Global allocation/co-citation/reservations are calculated once OUTSIDE a tx.
  const plan = calculateConciliarProjectionPlan(picture.sources)
  const presented = decorateConciliarDirectReviewRows(plan.rows, reviewSources)
  if (presented.length > MAX_ROWS || new Set(presented.map(item => item.row.id)).size !== presented.length) {
    fail(409, 'PROYECCION_DEMASIADA', 'No se publica una población incompleta o duplicada.')
  }
  const guarded: RebuildRow[] = []
  for (let offset = 0; offset < presented.length; offset += BATCH_SIZE) {
    const page = presented.slice(offset, offset + BATCH_SIZE)
    guarded.push(...await shortTransaction(actorId, async tx => {
      await assertControlTx(tx, picture.control)
      return applyConciliarDocumentSourceGuardToRebuildRowsTx(tx, page)
    }, 'DOCUMENT'))
  }
  const sealed: RebuildRow[] = []
  for (let offset = 0; offset < guarded.length; offset += G7_BATCH_SIZE) {
    const page = guarded.slice(offset, offset + G7_BATCH_SIZE)
    sealed.push(...await shortTransaction(actorId, async tx => {
      await assertControlTx(tx, picture.control)
      // Each native G7 receives the COMPLETE context, never only its page.
      return sealConciliarProjectionRowsTx(tx, page, guarded)
    }, 'G7'))
  }
  if (sealed.length !== presented.length || sealed.some((item, index) => item.row.id !== presented[index].row.id)) sourceChanged()

  // Only publication is atomic. No native per-FI/G7 loop is inside this short tx.
  // Full epoch is checked before the singleton lock against the final snapshot.
  // It does not promise absence of future changes by an untracked source writer;
  // every human confirmation independently revalidates its live native G7.
  return shortTransaction(actorId, async (tx, actors, measure) => {
    const replay = await readReceiptTx(tx, actorId, command)
    if (replay) return replay
    await assertControlTx(tx, picture.control)
    if (await measure('EPOCH', () => readConciliarPreparationSourceEpochTx(tx, true)) !== picture.epoch) sourceChanged()
    const locked = await tx.$queryRaw<Array<{ stateXmin: string }>>(Prisma.sql`
      SELECT xmin::text AS "stateXmin" FROM estado_proyeccion_conciliar WHERE singleton=true LIMIT 1 FOR UPDATE
    `)
    if (locked.length !== 1 || locked[0].stateXmin !== picture.control.stateXmin) sourceChanged()
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'conciliar:projection:rebuild:v1'},0))::text AS locked`)
    await tx.$executeRaw(Prisma.sql`DELETE FROM conciliar_proyecciones`)
    await insertProjectionBatches(tx, sealed, BATCH_SIZE)
    for (let offset = 0; offset < sealed.length; offset += BATCH_SIZE) {
      await materializeConciliarReadMetadataTx(tx, sealed.slice(offset, offset + BATCH_SIZE).map(item => item.row.id))
    }
    const accounts = await tx.$queryRaw<Array<{ id: string; banco: string; alias: string | null }>>(Prisma.sql`
      SELECT id,banco,alias FROM cuentas_bancarias WHERE activa=true ORDER BY banco,alias NULLS LAST,id LIMIT 101
    `)
    if (accounts.length > 100) fail(409, 'PROYECCION_DEMASIADA', 'No se publica un listado de cuentas truncado.')
    await tx.$executeRaw(Prisma.sql`UPDATE estado_proyeccion_conciliar SET read_accounts=CAST(${JSON.stringify(accounts)} AS jsonb) WHERE singleton=true`)
    for (let offset = 0; offset < picture.queue.length; offset += BATCH_SIZE) {
      const page = picture.queue.slice(offset, offset + BATCH_SIZE)
      const consumed = await tx.$executeRaw(Prisma.sql`
        DELETE FROM area3_conciliar_projection_changes q
        USING jsonb_to_recordset(CAST(${JSON.stringify(page)} AS jsonb)) AS old(kind text,"sourceId" text,xmin text)
        WHERE q.kind=old.kind AND q.source_id=old."sourceId" AND q.xmin::text=old.xmin
      `)
      if (consumed !== page.length) sourceChanged()
    }
    if ((await readQueueTx(tx)).length) sourceChanged()
    const after = await tx.$queryRaw<Array<{ projectionVersion: string; rebuiltAt: Date }>>(Prisma.sql`
      UPDATE estado_proyeccion_conciliar SET dirty_at=NULL,dirty_reason=NULL,
        rebuilt_at=CURRENT_TIMESTAMP,rebuilt_by_id=${actorId},projection_version=projection_version+1
      WHERE singleton=true RETURNING projection_version::text AS "projectionVersion",rebuilt_at AS "rebuiltAt"
    `)
    if (after.length !== 1) fail(503, 'CONCILIAR_PROJECTION_STATE_INVALID', 'No se pudo comprobar la versión reconstruida.')
    const beforeVersion = picture.control.projectionVersion, afterVersion = projectionVersion(after[0].projectionVersion)
    if (BigInt(afterVersion) <= BigInt(beforeVersion)) sourceChanged()
    const result = parseConciliarRebuildResponse({
      action: CONCILIAR_REBUILD_ACTION, operationId: randomUUID(), rows: sealed.length, emitted: plan.emitted,
      rebuiltAt: new Date(after[0].rebuiltAt).toISOString(), projectionVersion: afterVersion, confirmed: 0, idempotent: false,
    })
    const inserted = await tx.$executeRaw(Prisma.sql`
      INSERT INTO recibos_reconstruccion_conciliar
        (id,actor_id,idempotency_key,request_hash,estado,resultado,created_at,projection_version_before,projection_version_after,
         actor_real_id,actor_real_display,actor_effective_display)
      VALUES(CAST(${result.operationId} AS uuid),${actorId},CAST(${command.idempotencyKey} AS uuid),${requestHash(actorId, command)},'RECONSTRUIDA',
        CAST(${JSON.stringify(result)} AS jsonb),CURRENT_TIMESTAMP,CAST(${beforeVersion} AS bigint),CAST(${afterVersion} AS bigint),
        ${actors.actorRealId},${actors.actorRealDisplay},${actors.actorEffectiveDisplay})
    `)
    if (inserted !== 1) fail(503, 'CONCILIAR_REBUILD_RECEIPT_INVALID', 'No se pudo conservar el recibo de reconstrucción.')
    return result
  }, 'PUBLICATION')
}

/** Safe HTTP mapping; no raw SQL, environment or source data. */
export function conciliarManualRebuildErrorResponse(error: unknown): { status: number; body: Record<string, unknown> } {
  if (error instanceof ConciliarRebuildValidationError || error instanceof ConciliarRuntimeError) {
    return { status: error.status, body: { error: error.message, codigo: error.code } }
  }
  if (error instanceof ConciliarDirectMaterializationError) return { status: error.status, body: { error: error.message, codigo: error.code } }
  if (error instanceof ConciliarDbError) return conciliarDbErrorResponse(error)
  if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) {
    return { status: 409, body: { error: 'La información cambió mientras se reconstruía. Reintenta la misma reconstrucción.', codigo: 'CONCURRENT_CONFLICT' } }
  }
  return { status: 503, body: { error: 'No se pudo comprobar la reconstrucción. Reintenta exactamente la misma acción para evitar duplicados.', codigo: 'CONCILIAR_RESULTADO_INCIERTO' } }
}
