import type { ConciliarDirectReviewSource } from './conciliar-direct-proposals'
import type { RebuildRow } from './conciliar-db'
import { conciliarHash } from './conciliar-core'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SOURCE_KEYS = ['kind', 'code', 'facturaEmitidaId', 'movimientoId', 'fechaBanco', 'fechaFactura', 'numeroFactura', 'cliente',
  'importeBancoCentimos', 'importeFacturaCentimos', 'capacidadPendienteCentimos', 'residualCentimos', 'seleccionable'] as const

function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && !Object.is(value, -0)
    && value >= -2_147_483_648 && value <= 2_147_483_647
}
function civilDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}
function label(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 240
    && !/[\u0000-\u001F\u007F]/.test(value)
}
function reviewSource(value: unknown): value is ConciliarDirectReviewSource {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  const keys = Reflect.ownKeys(value)
  if (keys.length !== SOURCE_KEYS.length || keys.some(key => typeof key !== 'string' || !SOURCE_KEYS.includes(key as typeof SOURCE_KEYS[number]))) return false
  // Check descriptors before reading: accessors and hidden/symbol capabilities
  // are not server source data and must never execute during presentation.
  if (keys.some(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    return !descriptor.enumerable || !('value' in descriptor)
  })) return false
  const source = value as ConciliarDirectReviewSource
  return source.kind === 'M8_DIRECTA_REVISION' && source.code === 'M8_RESIDUAL_SIN_PUENTE_NATIVO' && source.seleccionable === false
    && typeof source.facturaEmitidaId === 'string' && UUID.test(source.facturaEmitidaId)
    && typeof source.movimientoId === 'string' && UUID.test(source.movimientoId)
    && civilDate(source.fechaBanco) && civilDate(source.fechaFactura) && source.fechaFactura <= source.fechaBanco
    && label(source.numeroFactura) && label(source.cliente)
    && integer(source.importeBancoCentimos) && source.importeBancoCentimos > 0
    && integer(source.importeFacturaCentimos) && source.importeFacturaCentimos > 0
    && integer(source.capacidadPendienteCentimos) && source.capacidadPendienteCentimos > 0
    && source.capacidadPendienteCentimos <= source.importeFacturaCentimos
    && integer(source.residualCentimos) && source.residualCentimos !== 0
    && source.residualCentimos === source.importeBancoCentimos - source.capacidadPendienteCentimos
}

/** Presentation ONLY, for fresh native rows and sources from the SAME caller's
 * SERIALIZABLE manual rebuild. This is not an HTTP parser, reservation, proposal
 * or G7 authority. Invalid/duplicate source batches fail closed without decoration.
 * Documentary/G7 guards run afterwards and remain the only final display seals. */
export function decorateConciliarDirectReviewRows(
  rows: readonly RebuildRow[],
  reviewSources?: readonly ConciliarDirectReviewSource[],
): RebuildRow[] {
  const unchanged = () => [...rows]
  if (reviewSources === undefined) return unchanged()
  if (!Array.isArray(reviewSources) || reviewSources.length > 500) return unchanged()
  const byMovement = new Map<string, ConciliarDirectReviewSource>(), invoiceIds = new Set<string>()
  for (const source of reviewSources) {
    if (!reviewSource(source)) return unchanged()
    const movementId = source.movimientoId.toLowerCase(), invoiceId = source.facturaEmitidaId.toLowerCase()
    if (byMovement.has(movementId) || invoiceIds.has(invoiceId)) return unchanged()
    byMovement.set(movementId, source)
    invoiceIds.add(invoiceId)
  }
  const movementCounts = new Map<string, number>()
  for (const item of rows) if ((item.tab === 'COBROS' || item.tab === 'PAGOS') && typeof item.row.movimientoId === 'string') {
    const id = item.row.movimientoId.toLowerCase()
    movementCounts.set(id, (movementCounts.get(id) ?? 0) + 1)
  }
  return rows.map(item => {
    const current = item.row, source = item.source
    const review = typeof current.movimientoId === 'string' ? byMovement.get(current.movimientoId.toLowerCase()) : undefined
    if (!review || item.tab !== 'COBROS' || movementCounts.get(review.movimientoId.toLowerCase()) !== 1
      || source.kind !== 'COBRO_PROPUESTA' || source.movimientoId !== current.movimientoId
      || source.movimientoId?.toLowerCase() !== review.movimientoId.toLowerCase()
      || Reflect.ownKeys(source).some(key => !['kind', 'movimientoId', 'versionB4'].includes(String(key)))
      || !integer(source.versionB4) || source.versionB4 < 1
      || current.propuesta !== null || current.seleccionable !== false || !['ROJO', 'AMBAR'].includes(current.color)
      || current.documento !== null || current.accionHumana !== undefined || current.linksMovimiento?.length
      || current.importeCentimos !== review.importeBancoCentimos || current.pendienteCentimos !== review.importeBancoCentimos
      || current.fecha !== review.fechaBanco) return item
    const residual = review.residualCentimos
    const row: RebuildRow['row'] = {
      ...current, color: 'AMBAR', seleccionable: false,
      documento: { referencia: review.numeroFactura, tercero: review.cliente, importeCentimos: review.importeFacturaCentimos,
        fecha: review.fechaFactura, href: null },
      diferenciaCentimos: residual,
      motivo: `Diferencia pendiente de revisar: ${residual > 0 ? '+' : ''}${residual} céntimos respecto a la capacidad pendiente actual. Revisa el cliente y el documento; no hay una propuesta de cobro confirmable para este residual.`,
      detail: `Factura ${review.numeroFactura} · ${review.cliente}. Capacidad pendiente actual: ${review.capacidadPendienteCentimos} céntimos. Revisión sin selección ni ajuste automático.`,
    }
    // Ordinary native projection hash only; never a proposal fingerprint/token.
    // Keep the generic source byte-for-byte: no FI ID, lines, routes or G7 stamp.
    return { ...item, row, sourceFingerprint: conciliarHash({ schema: 'CONCILIAR_SOURCE_V2', tab: item.tab, source,
      row: { id: row.id, movimientoId: row.movimientoId, fecha: row.fecha, importeCentimos: row.importeCentimos,
        pendienteCentimos: row.pendienteCentimos, documento: row.documento, propuesta: row.propuesta, linksMovimiento: row.linksMovimiento } }) }
  })
}
