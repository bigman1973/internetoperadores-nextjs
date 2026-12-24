import type { InvoiceSettlement, RemittanceRefundInput } from '../finanzas/bank-invoicing-core'
import { B7_MAX_B4_CENTS } from '../finanzas/bank-invoicing-core'
import { isoDay } from './core'
import type { TreasuryReturn } from './types'

export type LegacyReturnInput = {
  id: string; facturaId: number | null; movimientoBancarioId: string | null;
  nombreCliente: string; numeroFactura: string; fechaDevolucion: Date | string;
  motivoBanco: string | null; motivo: string | null;
}

/** All live provenance is supplied by the read-only snapshot, never by legacy UI fields. */
export type B6ReturnInput = RemittanceRefundInput & {
  id: string; remittanceId: number; sourceRemittanceId: number | null;
  movementId: string | null; linkedMovementId: string | null; linkedRemittanceId: number | null;
  lineCents: number | null; lineType: string | null; movementDuplicateOf: string | null;
  cliente: string; factura: string; fecha: Date | string | null;
}

const b4Cents = (value: number | null): value is number => Number.isSafeInteger(value) && Math.abs(value!) <= B7_MAX_B4_CENTS
const positiveId = (value: number | null): value is number => Number.isSafeInteger(value) && value! > 0

/** A CONFIRMADA flag alone does not prove a current bank return. */
export function hasCurrentB6ReturnProof(row: B6ReturnInput): boolean {
  return row.confirmed === true && row.confirmedByHuman === true
    && positiveId(row.facturaISPId) && positiveId(row.remittanceId)
    && row.sourceRemittanceId === row.remittanceId && row.linkedRemittanceId === row.remittanceId
    && !!row.linkId && !!row.movementId && row.linkedMovementId === row.movementId
    && row.active === true && row.documentActive === true
    && row.lineType === 'DOCUMENTO' && row.documentKind === 'REMESA'
    && row.operationApplied === true && row.operationReverted === false && row.movementJustified === true
    && row.movementDuplicateOf === null
    && b4Cents(row.signedCents) && row.signedCents < 0 && row.lineCents === row.signedCents
    && b4Cents(row.physicalBankCents) && row.physicalBankCents < 0
    && Number.isSafeInteger(row.sumAllActiveCents) && row.sumAllActiveCents === row.physicalBankCents
    && row.activeDocumentLineCount === 1 && row.allActiveLinesApplied === true
}

/** No paid-report nominal or editable recovery field is a return residual. */
function canonicalResidual(invoice: InvoiceSettlement | undefined): number | null {
  if (!invoice || invoice.paymentState === 'PENDIENTE_COBRO_REVISION') return null
  const { targetCents: target, paidDocumentaryCents: paid, remainingCents: remaining } = invoice
  if (![target, paid, remaining].every(value => Number.isSafeInteger(value) && value! >= 0)
    || target! - paid! !== remaining) return null
  return remaining
}

type Candidate = {
  facturaId: number | null; movementId: string | null; proof: boolean; row: TreasuryReturn;
}

/**
 * The only ISP → FI association is InvoiceSettlement.facturaISPId (the persisted
 * FacturaEmitida FK). Name, invoice number, nominal and recovery status never join
 * identities or settle debt. Missing/ambiguous evidence stays visible as null.
 */
export function buildTreasuryReturns(
  invoices: readonly InvoiceSettlement[],
  legacy: readonly LegacyReturnInput[],
  b6: readonly B6ReturnInput[],
): TreasuryReturn[] {
  const canonicalByIsp = new Map<number, InvoiceSettlement[]>()
  for (const invoice of invoices) {
    if (!positiveId(invoice.facturaISPId)) continue
    canonicalByIsp.set(invoice.facturaISPId, [...(canonicalByIsp.get(invoice.facturaISPId) ?? []), invoice])
  }
  const candidates: Candidate[] = []
  const byIdentity = new Map<string, Candidate>()
  const key = (invoiceId: number | null, movementId: string | null) => positiveId(invoiceId) && movementId ? JSON.stringify([invoiceId, movementId]) : null
  const append = (candidate: Candidate) => {
    const identity = key(candidate.facturaId, candidate.movementId)
    const previous = identity ? byIdentity.get(identity) : undefined
    if (previous) { previous.proof ||= candidate.proof; return }
    candidates.push(candidate)
    if (identity) byIdentity.set(identity, candidate)
  }
  for (const row of legacy) {
    append({ facturaId: row.facturaId, movementId: row.movimientoBancarioId, proof: true,
      row: { id: row.id, cliente: row.nombreCliente, factura: row.numeroFactura,
        fecha: isoDay(row.fechaDevolucion) ?? '', pendienteCentimos: null, motivo: row.motivoBanco || row.motivo } })
  }
  for (const row of b6) {
    if (!row.confirmed) continue // A proposal is not even a recorded return.
    append({ facturaId: row.facturaISPId, movementId: row.movementId, proof: hasCurrentB6ReturnProof(row),
      row: { id: row.id, cliente: row.cliente, factura: row.factura, fecha: isoDay(row.fecha) ?? '',
        pendienteCentimos: null, motivo: 'Devolución B6 registrada; pendiente exacto sujeto a evidencia canónica.' } })
  }
  const counts = new Map<number, number>()
  for (const item of candidates) if (positiveId(item.facturaId)) counts.set(item.facturaId, (counts.get(item.facturaId) ?? 0) + 1)
  const result: TreasuryReturn[] = []
  for (const item of candidates) {
    const matches = item.facturaId === null ? [] : canonicalByIsp.get(item.facturaId) ?? []
    const invoice = matches.length === 1 ? matches[0] : undefined
    const residual = canonicalResidual(invoice)
    // A known zero is no pending debt, even with multiple historical returns.
    if (residual === 0) continue
    const attributable = item.proof && invoice?.paymentSources.includes('B4_REMESA')
      && counts.get(item.facturaId!) === 1
    result.push({ ...item.row, pendienteCentimos: attributable ? residual : null })
  }
  return result
}

export type DirectBankDate = { fecha: Date | string; importe: string }

/** SQL must have proved every B4 line; a partial/mismatching dated sum is not a payment date. */
export function directBankPaymentDate(invoice: InvoiceSettlement | undefined, dates: readonly DirectBankDate[], today: string): string | null {
  if (!invoice || invoice.paymentState === 'PENDIENTE_COBRO_REVISION' || !invoice.paymentSources.includes('B4_DIRECTO')
    || !Number.isSafeInteger(invoice.paidDocumentaryCents) || invoice.paidDocumentaryCents! <= 0 || !dates.length) return null
  const issued = isoDay(invoice.fechaISO)
  if (!issued) return null
  let total = BigInt(0)
  const days: string[] = []
  for (const row of dates) {
    const day = isoDay(row.fecha)
    if (!/^[1-9]\d*$/.test(row.importe) || !day || day < issued || day > today) return null
    total += BigInt(row.importe)
    days.push(day)
  }
  return total === BigInt(invoice.paidDocumentaryCents!) ? days.sort().at(-1)! : null
}
