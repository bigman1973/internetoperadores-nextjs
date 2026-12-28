import { createHash } from 'node:crypto'
import { z } from 'zod'
import { M2_DASHBOARD_SOURCES } from './dashboard-summary-types'
import type { M2DashboardSummaryReason, M2DashboardSummaryRecalculation } from './dashboard-summary-producer'

const count = z.number().int().nonnegative()
const counters = z.object({ ready: count, error: count })
const resultSchema = z.object({
  state: z.enum(['ready', 'error', 'pending', 'busy', 'forbidden']),
  counts: z.object({ finance: counters, clients: counters, contracts: counters, crm: counters, rentabilidad: counters, decisions: counters }),
  updatedAt: z.string().datetime().nullable(),
  equivalence: z.object({ checked: count, matched: count, differences: z.array(z.enum(M2_DASHBOARD_SOURCES)) }),
  elapsedMs: count,
})
type AuditDatabase = { syncLog: {
  findUnique(input: { where: { id: string }; select: { mensaje: true; fuente: true; tipo: true } }): Promise<{ mensaje: string | null; fuente: string; tipo: string } | null>
  create(input: { data: { id?: string; fuente: string; tipo: string; registros: number; estado: string; mensaje: string } }): Promise<unknown>
} }
const SOURCE = 'm2-dashboard-resumen'

/** Stable execution receipt PK; existing sync_logs.id is the deduplication constraint. */
function receiptId(runId: string): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(runId)) throw new Error('M2_AUDIT_INVALID')
  const hex = createHash('sha256').update(`m2-dashboard-execution-v1:${runId}`).digest('hex').slice(0, 32)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Call while the producer's advisory lock is held, BEFORE any source calculation. */
export async function readM2DashboardExecutionReceipt(db: AuditDatabase, reason: M2DashboardSummaryReason, runId?: string): Promise<M2DashboardSummaryRecalculation | null> {
  if (!runId) return null
  const row = await db.syncLog.findUnique({ where: { id: receiptId(runId) }, select: { mensaje: true, fuente: true, tipo: true } })
  if (!row) return null
  try {
    if (row.fuente !== SOURCE || row.tipo !== `recalculo-${reason}` || !row.mensaje) throw new Error()
    const data = JSON.parse(row.mensaje)
    if (data.runId !== runId || data.actorId !== 3 || data.reason !== reason) throw new Error()
    return resultSchema.parse(data.result) as M2DashboardSummaryRecalculation
  } catch { throw new Error('M2_AUDIT_INVALID') }
}

/** Await under the same coordinator lock, AFTER publication/readback and before success. */
export async function appendM2DashboardExecutionReceipt(db: AuditDatabase, actorId: number, reason: M2DashboardSummaryReason, result: M2DashboardSummaryRecalculation, runId?: string): Promise<void> {
  if (actorId !== 3) throw new Error('M2_AUDIT_INVALID')
  const safeResult = resultSchema.parse(result)
  await db.syncLog.create({ data: {
    ...(runId ? { id: receiptId(runId) } : {}), fuente: SOURCE, tipo: `recalculo-${reason}`,
    registros: Object.values(safeResult.counts).reduce((sum, source) => sum + source.ready, 0),
    estado: safeResult.state === 'ready' ? 'OK' : 'ERROR',
    mensaje: JSON.stringify({ version: 1, actorId, reason, runId: runId ?? null, result: safeResult }),
  } })
}
