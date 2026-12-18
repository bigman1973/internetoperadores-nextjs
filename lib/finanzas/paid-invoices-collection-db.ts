import type { B7ReadDatabase } from './bank-invoicing-db'
import { exactSourceCents } from './bank-invoicing-core'
import { readConfirmingPaidInvoiceEvidence, type ConfirmingPaidInvoiceEvidence, type ConfirmingPaidInvoiceRead } from './confirming-paid-evidence'

export interface PaidInvoiceCollectionEvidence {
  invoiceId: string
  ispPaid: boolean
  returned: boolean
  remittancePaid: boolean
  paymentDateISO: string | null
  remittanceId: string | null
  contractReferences: string[]
  series: string | null
  concept: string | null
  invalidReason?: string
  draxton?: boolean
  localPaid?: boolean
  recovered?: boolean
  confirming?: ConfirmingPaidInvoiceEvidence
}

/** Identidades fiscales explícitas acreditadas; no son patrones de nombre/serie. */
export const PAID_INVOICES_DRAXTON_TAX_IDS: readonly string[] = Object.freeze([
  'B62926118', 'B66605593', 'CZ46962913',
])
const MAX_ROWS = 25_000
const READ_LIMIT = MAX_ROWS + 1

type InvoiceRow = {
  invoiceId: string; invoiceDateISO: string | null; asOfDayISO: string
  invoiceCancelled: boolean
  localPaid: boolean
  draxtonCensus: boolean
  sourceTotalText: string | null
  facturaISPId: number | null; sourceInvoiceId: number | null
  ispStatus: string | null; ispPendingText: string | null
  series: string | null; concept: string | null; invoiceTaxId: string | null; sourceTaxId: string | null
  remittanceId: number | null; remittanceDateISO: string | null; remittanceTotalText: string | null
  remittanceReceiptCount: number | null; reconciliationId: string | null; reconciliationState: string | null
  rejectedReceiptCount: number | null; outstandingText: string | null
  movementId: string | null; movementDateISO: string | null; movementAmountText: string | null; movementDuplicateOf: string | null
}
type SubRow = {
  id: string; remittanceId: number; paid: boolean; receiptCount: number; amountText: string
  movementId: string | null; movementDateISO: string | null; movementAmountText: string | null; movementDuplicateOf: string | null
}
type ReturnRow = {
  id: string; sourceInvoiceId: number | null; remittanceId: number | null; returnDateISO: string | null; amountText: string | null
  sourceRemittanceId: number | null
  recoveryState?: string | null; recoveryDateISO?: string | null; recoveredAmountText?: string | null
  recoveryMovementId?: string | null; recoveryMovementDateISO?: string | null; recoveryMovementAmountText?: string | null
  recoveryMovementDuplicateOf?: string | null; recoveryMovementOwners?: number
}
type ReferenceRow = { invoiceId: string; reference: string | null; draxton: boolean }

// Factura.situacion is copied verbatim by applyIspInvoiceSnapshot. The incremental
// provider deliberately preserves it (new rows start PENDIENTE). Neither a zero
// total_pendiente nor the editable FI payment fields are independent paid proof.
// fe.estado excludes ANULADA or flags a discrepancy for review, never paid authority.
const INVOICES_SQL = `
  SELECT fe.id AS "invoiceId", fe.fecha::date::text AS "invoiceDateISO", CURRENT_DATE::text AS "asOfDayISO",
    (fe.estado::text = 'ANULADA') AS "invoiceCancelled",
    (fe.estado::text = 'COBRADA') AS "localPaid",
    EXISTS (SELECT 1 FROM empresas_grupo_draxton eg JOIN clientes_web cw ON cw.id = eg.cliente_web_id
      WHERE cw.isp_gestion_id = f.id_cliente::text LIMIT 1) AS "draxtonCensus",
    f.total::text AS "sourceTotalText",
    fe.factura_isp_id AS "facturaISPId", f.id AS "sourceInvoiceId",
    f.situacion AS "ispStatus", f.total_pendiente::text AS "ispPendingText",
    fe.serie AS series, fe.concepto AS concept, fe.cif AS "invoiceTaxId", f.nif_cif AS "sourceTaxId",
    r.id AS "remittanceId", r.fecha::text AS "remittanceDateISO", r.total_importe::text AS "remittanceTotalText",
    r.numero_registros AS "remittanceReceiptCount", c.id AS "reconciliationId", c.estado::text AS "reconciliationState",
    c.rechazos AS "rejectedReceiptCount", c.pendiente_abonar::text AS "outstandingText",
    m.id AS "movementId", m.fecha_operacion::date::text AS "movementDateISO",
    m.importe::text AS "movementAmountText", m.duplicado_de_id AS "movementDuplicateOf"
  FROM facturas_emitidas fe
  LEFT JOIN facturas f ON fe.factura_isp_id = f.id
  LEFT JOIN remesas r ON f.remesa_id = r.id
  LEFT JOIN conciliaciones_remesas c ON c.remesa_id = r.id
  LEFT JOIN movimientos_bancarios m ON m.id = c.movimiento_bancario_id
  ORDER BY fe.id
  LIMIT ${READ_LIMIT}
`
const SUB_REMITTANCES_SQL = `
  SELECT s.id, c.remesa_id AS "remittanceId", s.cobrado AS paid, s.num_recibos AS "receiptCount", s.importe::text AS "amountText",
    m.id AS "movementId", m.fecha_operacion::date::text AS "movementDateISO",
    m.importe::text AS "movementAmountText", m.duplicado_de_id AS "movementDuplicateOf"
  FROM sub_remesas_banco s
  JOIN conciliaciones_remesas c ON c.id = s.conciliacion_id
  LEFT JOIN movimientos_bancarios m ON m.id = s.movimiento_bancario_id
  WHERE EXISTS (SELECT 1 FROM facturas f JOIN facturas_emitidas fe ON fe.factura_isp_id = f.id WHERE f.remesa_id = c.remesa_id LIMIT 1)
  ORDER BY s.id
  LIMIT ${READ_LIMIT}
`
// The persisted invoice FK identifies a return, not numero_factura/name/amount.
// A remittance-only return is ambiguous for its members; it is never distributed.
// fecha_devolucion can have an importer fallback: it is NOT a payment date.
const RETURNS_SQL = `
  SELECT d.id, d.factura_id AS "sourceInvoiceId", d.remesa_id AS "remittanceId",
    d.fecha_devolucion::text AS "returnDateISO", d.importe::text AS "amountText", rf.remesa_id AS "sourceRemittanceId",
    d.estado::text AS "recoveryState", d.fecha_cobro::text AS "recoveryDateISO", d.importe_cobrado::text AS "recoveredAmountText",
    cm.id AS "recoveryMovementId", cm.fecha_operacion::date::text AS "recoveryMovementDateISO",
    cm.importe::text AS "recoveryMovementAmountText", cm.duplicado_de_id AS "recoveryMovementDuplicateOf",
    (SELECT count(DISTINCT x.factura_id)::int FROM devoluciones_remesas x WHERE x.movimiento_cobro_id = cm.id LIMIT 1) AS "recoveryMovementOwners"
  FROM devoluciones_remesas d
  LEFT JOIN facturas rf ON rf.id = d.factura_id
  LEFT JOIN movimientos_bancarios cm ON cm.id = d.movimiento_cobro_id
  WHERE EXISTS (SELECT 1 FROM facturas f JOIN facturas_emitidas fe ON fe.factura_isp_id = f.id
    WHERE d.factura_id = f.id OR d.remesa_id = f.remesa_id LIMIT 1)
  ORDER BY d.id
  LIMIT ${READ_LIMIT}
`
// Confirmed B6 metadata alone is not a live refund: a later B4 undo deactivates
// the negative line. Keep the provenance checks here, without changing B7.
const B6_RETURNS_SQL = `
  SELECT a.id::text AS id, a.factura_isp_id AS "sourceInvoiceId", a.remesa_id AS "remittanceId",
    m.fecha_operacion::date::text AS "returnDateISO", ROUND(-a.importe_centimos::numeric / 100, 2)::text AS "amountText",
    f.remesa_id AS "sourceRemittanceId"
  FROM asignaciones_devolucion_remesa_b6 a
  JOIN facturas f ON f.id = a.factura_isp_id AND f.remesa_id = a.remesa_id
  JOIN facturas_emitidas fe ON fe.factura_isp_id = f.id
  JOIN vinculos_movimiento_documento v ON v.id = a.vinculo_id AND v.movimiento_id = a.movimiento_id
  JOIN documentos_conciliables d ON d.id = v.documento_conciliable_id AND d.remesa_id = a.remesa_id
  JOIN movimientos_bancarios m ON m.id = v.movimiento_id
  JOIN operaciones_justificacion_b4 o ON o.id = v.operacion_creacion_id
  JOIN estado_justificacion_movimientos e ON e.movimiento_id = m.id
  WHERE a.estado::text = 'CONFIRMADA' AND a.confirmada_por_id IS NOT NULL AND a.confirmada_at IS NOT NULL
    AND a.importe_centimos < 0 AND v.importe_centimos = a.importe_centimos AND v.activo AND d.activo
    AND v.tipo_linea::text = 'DOCUMENTO' AND d.tipo::text = 'REMESA'
    AND o.estado::text = 'APLICADA' AND o.revertida_at IS NULL AND e.estado::text = 'JUSTIFICADO'
    AND m.duplicado_de_id IS NULL AND m.importe < 0
    AND b4_importe_bancario_centimos(m.importe) = (SELECT SUM(x.importe_centimos) FROM vinculos_movimiento_documento x WHERE x.movimiento_id = m.id AND x.activo)
    AND 1 = (SELECT COUNT(*) FROM vinculos_movimiento_documento x WHERE x.movimiento_id = m.id AND x.activo AND x.tipo_linea::text = 'DOCUMENTO')
    AND NOT EXISTS (SELECT 1 FROM vinculos_movimiento_documento x LEFT JOIN operaciones_justificacion_b4 ox ON ox.id = x.operacion_creacion_id
      WHERE x.movimiento_id = m.id AND x.activo AND (ox.id IS NULL OR ox.estado::text <> 'APLICADA' OR ox.revertida_at IS NOT NULL) LIMIT 1)
  ORDER BY a.id
  LIMIT ${READ_LIMIT}
`
const REFERENCES_SQL = `
  SELECT DISTINCT refs."invoiceId", refs.reference, refs.draxton
  FROM (
    SELECT fe.id AS "invoiceId", COALESCE(NULLIF(c.codigo_contrato, ''), c.id) AS reference, TRUE AS draxton
    FROM facturas_emitidas fe JOIN facturas f ON fe.factura_isp_id = f.id
    JOIN facturas_contratos_draxton fc ON fc.factura_id = f.id JOIN contratos_draxton c ON c.id = fc.contrato_draxton_id
    UNION ALL
    SELECT fe.id AS "invoiceId", COALESCE(NULLIF(c.codigo_contrato, ''), c.id) AS reference, TRUE AS draxton
    FROM facturas_emitidas fe JOIN proyectos_contratos_draxton p ON p.id = fe.proyecto_singular_id
    JOIN contratos_draxton c ON c.id = p.contrato_draxton_id
    UNION ALL
    SELECT fe.id AS "invoiceId", l.codigo_contrato_isp AS reference, FALSE AS draxton
    FROM facturas_emitidas fe JOIN facturas f ON fe.factura_isp_id = f.id JOIN rentabilidad_lineas l ON l.factura_isp_id = f.id
  ) refs
  ORDER BY refs."invoiceId", refs.reference, refs.draxton
  LIMIT ${READ_LIMIT}
`

function day(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const d = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value ? value : null
}
function status(value: unknown): string { return typeof value === 'string' ? value.trim().toUpperCase() : '' }
function taxId(value: unknown): string { return typeof value === 'string' ? value.trim().toUpperCase() : '' }
function currentDay(value: unknown, asOf: string): value is string { const d = day(value); return d !== null && d <= asOf }
function positiveMoney(value: string | null): number | null {
  const cents = exactSourceCents(value)
  return cents !== null && cents > 0 ? cents : null
}
function group<T>(rows: readonly T[], key: (row: T) => string | number | null): Map<string | number, T[]> {
  const result = new Map<string | number, T[]>()
  for (const row of rows) {
    const k = key(row)
    if (k !== null) {
      const members = result.get(k) ?? []
      members.push(row); result.set(k, members)
    }
  }
  return result
}
function sum(values: number[]): bigint { return values.reduce((n, value) => n + BigInt(value), BigInt(0)) }

/**
 * Additional reporting evidence, NOT a B4/B7 settlement or a historical receipt.
 * The caller owns its guarded READ ONLY snapshot. No Prisma, env, network,
 * transaction, writer or inferred identity is created here. Overflow aborts the
 * whole read rather than publishing a truncated financial population.
 */
export async function readPaidInvoiceCollectionEvidence(db: B7ReadDatabase, confirmingRead?: ConfirmingPaidInvoiceRead): Promise<PaidInvoiceCollectionEvidence[]> {
  const [invoices, subs, legacyReturns, b6Returns, references] = await Promise.all([
    db.$queryRawUnsafe<InvoiceRow[]>(INVOICES_SQL),
    db.$queryRawUnsafe<SubRow[]>(SUB_REMITTANCES_SQL),
    db.$queryRawUnsafe<ReturnRow[]>(RETURNS_SQL),
    db.$queryRawUnsafe<ReturnRow[]>(B6_RETURNS_SQL),
    db.$queryRawUnsafe<ReferenceRow[]>(REFERENCES_SQL),
  ])
  for (const rows of [invoices, subs, legacyReturns, b6Returns, references]) {
    if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw new Error('PAID_INVOICES_COLLECTION_READ_LIMIT')
  }
  const returns = [...legacyReturns, ...b6Returns]
  const returnsByInvoice = group(returns, row => row.sourceInvoiceId)
  const returnsByRemittance = group(returns, row => row.remittanceId)
  const subsByRemittance = group(subs, row => row.remittanceId)
  const refsByInvoice = group(references, row => row.invoiceId)
  const duplicateInvoices = group(invoices, row => row.invoiceId)
  // An apunte cannot prove two different remittances, or two separate tranches.
  const movementOwners = new Map<string, Set<number>>()
  for (const row of [...invoices, ...subs]) {
    if (row.movementId && row.remittanceId !== null) {
      const owners = movementOwners.get(row.movementId) ?? new Set<number>()
      owners.add(row.remittanceId); movementOwners.set(row.movementId, owners)
    }
  }
  const collection = invoices.map(row => {
    const refs = refsByInvoice.get(row.invoiceId) ?? []
    const result: PaidInvoiceCollectionEvidence = {
      invoiceId: row.invoiceId, ispPaid: false, returned: false, remittancePaid: false, paymentDateISO: null,
      remittanceId: row.remittanceId === null ? null : String(row.remittanceId),
      contractReferences: [...new Set(refs.map(ref => ref.reference).filter((ref): ref is string => typeof ref === 'string' && !!ref.trim()))].sort(),
      series: row.series, concept: row.concept,
      draxton: row.draxtonCensus === true || refs.some(ref => ref.draxton === true)
        || [row.invoiceTaxId, row.sourceTaxId].some(id => PAID_INVOICES_DRAXTON_TAX_IDS.includes(taxId(id))),
      ...(row.localPaid === true ? { localPaid: true } : {}),
    }
    const invalid = (reason: string) => { result.invalidReason ??= reason }
    const asOf = day(row.asOfDayISO)
    const sourceStatus = status(row.ispStatus)
    const invoiceReturns = row.sourceInvoiceId === null ? [] : returnsByInvoice.get(row.sourceInvoiceId) ?? []
    // A persisted, explicitly linked return vetoes stale ISP COBRADA even when
    // its importer did not record a usable date. Never manufacture that date.
    result.returned = invoiceReturns.some(ret => day(ret.returnDateISO) === null || asOf === null || ret.returnDateISO! <= asOf)
      || sourceStatus === 'DEVUELTA' || sourceStatus === 'DEVUELTO'
    const effectiveInvoiceReturns = invoiceReturns.filter(ret => day(ret.returnDateISO) === null || asOf === null || ret.returnDateISO! <= asOf)
    const recoveries = asOf && positiveMoney(row.sourceTotalText) !== null ? effectiveInvoiceReturns.filter(ret =>
      ret.recoveryState === 'COBRADO_TRANSFERENCIA' && !!ret.recoveryMovementId
      && ret.recoveryMovementDuplicateOf === null && ret.recoveryMovementOwners === 1
      && currentDay(ret.recoveryDateISO, asOf) && ret.recoveryDateISO === ret.recoveryMovementDateISO
      && ret.recoveryDateISO! >= row.invoiceDateISO!
      && effectiveInvoiceReturns.every(other => day(other.returnDateISO) !== null && ret.recoveryDateISO! > other.returnDateISO!)
      && positiveMoney(ret.recoveredAmountText ?? null) === positiveMoney(row.sourceTotalText)
      && positiveMoney(ret.recoveryMovementAmountText ?? null) === positiveMoney(row.sourceTotalText)) : []
    if (recoveries.length) {
      result.recovered = true; result.returned = false
      result.paymentDateISO = recoveries.map(ret => ret.recoveryMovementDateISO!).sort().at(-1)!
    }
    if (duplicateInvoices.get(row.invoiceId)!.length > 1) invalid('DUPLICATE_INVOICE_ID')
    if (!asOf || !currentDay(row.invoiceDateISO, asOf)) invalid('INVALID_OR_FUTURE_INVOICE_DATE')
    if (row.invoiceCancelled || sourceStatus === 'ANULADA' || sourceStatus === 'ANULADO') invalid('CANCELLED_INVOICE')
    if (row.facturaISPId !== null && row.sourceInvoiceId !== row.facturaISPId) invalid('BROKEN_ISP_FOREIGN_KEY')
    if (sourceStatus === 'COBRADA') {
      if (exactSourceCents(row.ispPendingText) === 0) result.ispPaid = true
      else invalid('INCONSISTENT_ISP_PAID_BALANCE')
    }
    const remittanceInvalid = (reason: string) => { if (!result.ispPaid && !result.recovered) invalid(reason) }
    if (row.remittanceId !== null && asOf) {
      const remittanceSubs = subsByRemittance.get(row.remittanceId) ?? []
      const remittanceReturns = returnsByRemittance.get(row.remittanceId) ?? []
      const effectiveReturns = remittanceReturns.filter(ret => day(ret.returnDateISO) === null || ret.returnDateISO! <= asOf)
      const ambiguousReturn = effectiveReturns.some(ret => ret.sourceInvoiceId === null || ret.sourceRemittanceId !== row.remittanceId)
      if (ambiguousReturn) invalid('UNASSIGNED_REMITTANCE_RETURN')
      const total = positiveMoney(row.remittanceTotalText)
      const movementValid = (m: Pick<SubRow, 'movementId' | 'movementDateISO' | 'movementAmountText' | 'movementDuplicateOf'>) =>
        !!m.movementId && m.movementDuplicateOf === null && currentDay(m.movementDateISO, asOf)
        && positiveMoney(m.movementAmountText) !== null && movementOwners.get(m.movementId)?.size === 1
      if (!currentDay(row.remittanceDateISO, asOf)) invalid('INVALID_OR_FUTURE_REMITTANCE_DATE')
      else if (remittanceSubs.length) {
        const valid = remittanceSubs.every(sub => sub.paid === true && movementValid(sub))
        const uniqueMovements = new Set(remittanceSubs.map(sub => sub.movementId)).size === remittanceSubs.length
        const counts = remittanceSubs.map(sub => sub.receiptCount)
        const amounts = remittanceSubs.map(sub => positiveMoney(sub.amountText))
        const returnedByInvoice = group(effectiveReturns, ret => ret.sourceInvoiceId)
        const rejectCount = row.rejectedReceiptCount ?? 0
        // Legacy and B6 can describe the same returned receipt: never sum both
        // merely because there are two rows. Ambiguous partial refunds fail shut.
        const rejectionAmounts = [...returnedByInvoice.values()].map(returns => {
          const amounts = new Set(returns.map(ret => positiveMoney(ret.amountText)))
          return amounts.size === 1 && !amounts.has(null) ? [...amounts][0] : null
        })
        const coveredRejects = rejectCount === 0 || (returnedByInvoice.size === rejectCount
          && rejectionAmounts.every(amount => amount !== null))
        const countValid = Number.isSafeInteger(row.remittanceReceiptCount) && row.remittanceReceiptCount! > 0
          && counts.every(count => Number.isSafeInteger(count) && count > 0)
          && Number.isSafeInteger(rejectCount) && rejectCount >= 0 && coveredRejects
          && sum(counts) + BigInt(rejectCount) === BigInt(row.remittanceReceiptCount!)
        // The nominal subremittance total may be net of identified rejects; never
        // match invoice membership by amount or spread partial bank collections.
        const amountValid = total !== null && amounts.every(amount => amount !== null)
          && sum(amounts as number[]) <= BigInt(total)
          && (sum(amounts as number[]) === BigInt(total) || (rejectCount > 0 && coveredRejects
            && sum(amounts as number[]) + sum(rejectionAmounts as number[]) === BigInt(total)))
          && remittanceSubs.every(sub => positiveMoney(sub.movementAmountText) === positiveMoney(sub.amountText))
        if (valid && uniqueMovements && countValid && amountValid && !ambiguousReturn
          && (!row.movementId || remittanceSubs.some(sub => sub.movementId === row.movementId))) {
          result.remittancePaid = true
          result.paymentDateISO = [result.paymentDateISO, ...remittanceSubs.map(sub => sub.movementDateISO)].filter((d): d is string => d !== null).sort().at(-1)!
        } else if (remittanceSubs.some(sub => sub.paid || sub.movementId)) remittanceInvalid('PARTIAL_OR_AMBIGUOUS_REMITTANCE')
      } else if (row.movementId) {
        // Old imports sometimes store an aggregate amount and only its largest
        // movement. Only the physical linked credit can establish full coverage.
        if (row.reconciliationState === 'CONCILIADA' && movementValid(row) && total !== null
          && positiveMoney(row.movementAmountText) === total
          && (row.outstandingText === null || exactSourceCents(row.outstandingText) === 0)
          && (row.rejectedReceiptCount === null || row.rejectedReceiptCount === 0) && !ambiguousReturn) {
          result.remittancePaid = true; result.paymentDateISO = [result.paymentDateISO, row.movementDateISO].filter((d): d is string => d !== null).sort().at(-1)!
        } else remittanceInvalid('PARTIAL_OR_AMBIGUOUS_REMITTANCE')
      }
    }
    if (result.returned || result.invalidReason) {
      result.ispPaid = false; result.remittancePaid = false; result.paymentDateISO = null
      if (result.recovered) result.recovered = false
    }
    return result
  })
  if (!collection.some(row => row.draxton)) return collection
  const confirming = confirmingRead ?? await readConfirmingPaidInvoiceEvidence(db)
  const byId = group(confirming.invoices, row => row.invoiceId)
  return collection.map(row => {
    if (!row.draxton) return row
    const matches = byId.get(row.invoiceId) ?? []
    if (!matches.length) return row
    if (matches.length !== 1) return { ...row, invalidReason: 'CONFIRMING_DUPLICATE_EVIDENCE' }
    const proof = matches[0]
    if (proof.coverage !== 'PAID') return { ...row, confirming: proof, invalidReason: 'CONFIRMING_DOCUMENTAL_REVIEW' }
    // The documentary FK/nominal and actual liquidation outrank stale local/ISP
    // status and remittance bank candidates. Cancelled financing is rejected by
    // the native revocation ledger in the helper; no bank link is invented here.
    const structural = ['DUPLICATE_INVOICE_ID','INVALID_OR_FUTURE_INVOICE_DATE','CANCELLED_INVOICE','BROKEN_ISP_FOREIGN_KEY']
    if (row.invalidReason && structural.includes(row.invalidReason)) return { ...row, confirming: proof }
    return { ...row, confirming: proof, returned: false, invalidReason: undefined, paymentDateISO: proof.paymentDateISO }
  })
}
