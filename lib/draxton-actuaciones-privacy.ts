import type {
  ActuacionDelivery, ActuacionDeliveryDTO, ActuacionDraft, ActuacionDraftInput,
  ActuacionRate, ActuacionRateDTO, ActuacionRow, ActuacionRowDTO, ActuacionesMutationDTO,
} from './draxton-actuaciones-contract'

export const ACTUACION_PRIVATE_FIELDS = ['pagadoNomina', 'mesNomina', 'observaciones', 'km', 'kmHundredths', 'kmCents', 'privateCost', 'source', 'notes'] as const

// Only the canonical live primary role qualifies; extra roles/claims never do.
export function actuacionesPrivateDataAllowed(principal: { activo?: boolean; rol?: string } | null | undefined): boolean {
  return principal?.activo === true && principal.rol === 'SUPER_ADMIN'
}

export function hasPrivateActuacionFields(draft: object): boolean {
  const seen = new Set<object>()
  function contains(value: unknown): boolean {
    if (!value || typeof value !== 'object' || seen.has(value)) return false
    seen.add(value)
    if (ACTUACION_PRIVATE_FIELDS.some(field => Object.prototype.hasOwnProperty.call(value, field))) return true
    return Object.values(value).some(contains)
  }
  return contains(draft)
}

/** Called after the store rejects non-SA private-field input. Never replace an
 * existing private value with the empty defaults of an unprivileged form. */
export function prepareActuacionPrivateDraft(draft: ActuacionDraftInput, canManage: boolean, previous?: ActuacionRow): ActuacionDraft {
  if (canManage) return { ...draft } as ActuacionDraft
  return {
    ...draft,
    // Decimal text from integer hundredths, no monetary rounding or float drift.
    km: previous ? `${Math.floor(previous.kmHundredths / 100)}.${String(previous.kmHundredths % 100).padStart(2, '0')}` : '0',
    pagadoNomina: previous?.pagadoNomina ?? false,
    mesNomina: previous?.mesNomina ?? null,
    observaciones: previous?.observaciones ?? '',
  }
}

// Explicit allowlists at every nested boundary: never spread stored payloads
// into HTTP responses, including old idempotency results with a broader shape.
export function projectActuacionRate(rate: ActuacionRate, canManage = false): ActuacionRateDTO {
  return {
    id: rate.id, version: rate.version, from: rate.from, hourCents: rate.hourCents,
    fixedCents: rate.fixedCents, travelMode: rate.travelMode,
    ...(rate.actorId !== undefined ? { actorId: rate.actorId } : {}),
    ...(rate.createdAt !== undefined ? { createdAt: rate.createdAt } : {}),
    ...(canManage ? { notes: rate.notes, kmCents: rate.kmCents } : {}),
  }
}

export function projectActuacionRow(row: ActuacionRow, canManage = false): ActuacionRowDTO {
  return {
    id: row.id, version: row.version, tecnicoId: row.tecnicoId, tecnicoNombre: row.tecnicoNombre,
    fecha: row.fecha, minutos: row.minutos, tipo: row.tipo,
    gastoCents: row.gastoCents, rate: projectActuacionRate(row.rate, canManage),
    hourRateCents: row.hourRateCents, amountCents: row.amountCents, pendingReasons: [...row.pendingReasons],
    descripcion: row.descripcion, solicitadoPor: row.solicitadoPor, incidenciaId: row.incidenciaId,
    estado: row.estado, albaranId: row.albaranId, albaranNumero: row.albaranNumero, facturaNumero: row.facturaNumero,
    ...(row.actualizacionId !== undefined ? { actualizacionId: row.actualizacionId } : {}),
    ...(row.expenseReceiptRef !== undefined ? { expenseReceiptRef: row.expenseReceiptRef } : {}),
    ...(row.declaredBy !== undefined ? { declaredBy: row.declaredBy } : {}),
    ...(row.roundingAdjustmentCents !== undefined ? { roundingAdjustmentCents: row.roundingAdjustmentCents } : {}),
    ...(row.roundingGroup !== undefined ? { roundingGroup: row.roundingGroup } : {}),
    ...(row.createdAt !== undefined ? { createdAt: row.createdAt } : {}),
    ...(row.updatedAt !== undefined ? { updatedAt: row.updatedAt } : {}),
    ...(canManage ? {
      kmHundredths: row.kmHundredths,
      pagadoNomina: row.pagadoNomina, mesNomina: row.mesNomina, observaciones: row.observaciones,
      ...(row.privateCost ? { privateCost: { hourCents: row.privateCost.hourCents, kmCents: row.privateCost.kmCents, totalCents: row.privateCost.totalCents } } : {}),
      ...(row.source ? { source: { sheet: row.source.sheet, row: row.source.row, fingerprint: row.source.fingerprint, fileSha256: row.source.fileSha256 } } : {}),
    } : {}),
  }
}

export function projectActuacionDeliverySummary(delivery: ActuacionDelivery): Omit<ActuacionDeliveryDTO, 'lines'> {
  return {
    id: delivery.id, version: delivery.version, numero: delivery.numero, fecha: delivery.fecha,
    estado: delivery.estado, totalCents: delivery.totalCents, requestId: delivery.requestId,
    ...(delivery.actorId !== undefined ? { actorId: delivery.actorId } : {}),
    ...(delivery.createdAt !== undefined ? { createdAt: delivery.createdAt } : {}),
  }
}

export function projectActuacionDelivery(delivery: ActuacionDelivery, canManage = false): ActuacionDeliveryDTO {
  return { ...projectActuacionDeliverySummary(delivery), lines: delivery.lines.map(row => projectActuacionRow(row, canManage)) }
}

export function projectActuacionesMutation(result: unknown, canManage = false): ActuacionesMutationDTO {
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Resultado de actuaciones no válido.')
  const stored = result as { success?: unknown; row?: ActuacionRow; rate?: ActuacionRate; delivery?: ActuacionDelivery }
  return {
    success: stored.success === true,
    ...(stored.row ? { row: projectActuacionRow(stored.row, canManage) } : {}),
    ...(stored.rate ? { rate: projectActuacionRate(stored.rate, canManage) } : {}),
    ...(stored.delivery ? { delivery: projectActuacionDelivery(stored.delivery, canManage) } : {}),
  }
}
