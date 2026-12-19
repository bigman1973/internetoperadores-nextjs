import { summarizeBankInvoicing } from './bank-invoicing-core'
import type { BankInvoicingResult, BankInvoicingSummary, InvoiceSettlement } from './bank-invoicing-core'
import type { PaidInvoiceCollectionEvidence } from './paid-invoices-collection-db'

export interface PaidInvoicesReportFilters {
  /** Igualdad literal, sin trim ni búsqueda. Omitido = todos; null = cliente desconocido. */
  cliente?: string | null
  /** Grupo explícitamente acreditado por el lector, nunca por texto parecido. */
  grupo?: 'DRAXTON'
  /** Fechas YYYY-MM-DD de emisión, ambas obligatorias e inclusivas. */
  fechaEmisionDesdeISO: string
  fechaEmisionHastaISO: string
}

/** Fuentes de ESTE informe. La evidencia adicional nunca se hace pasar por B4. */
export type PaidInvoiceReportPaymentSource = InvoiceSettlement['paymentSources'][number] | 'ISP' | 'REMESA' | 'RECOBRO' | 'CONFIRMING'

export interface PaidInvoiceReportRow {
  invoiceId: string
  numFactura: string | null
  cliente: string | null
  /** Copia de InvoiceSettlement.fechaISO: emisión, nunca fecha de cobro. */
  fechaEmisionISO: string
  emissionMonth?: string
  /** Sólo la fecha explícita de la evidencia; nunca se deduce de la emisión. */
  paymentDateISO?: string | null
  paymentMonth?: string | null
  targetCents: number
  /** Total original firmado de la factura, una sola vez aunque haya varias fuentes. */
  paidDocumentaryCents: number
  remainingCents: 0
  cashCents: number | null
  attributableCashDifferenceCents: number | null
  paymentSources: PaidInvoiceReportPaymentSource[]
  paymentState: 'COBRADA_CALCULADA'
  remittanceId?: string | null
  contractReferences?: string[]
  series?: string | null
  concept?: string | null
}

export interface PaidInvoiceExcludedRow {
  invoiceId: string
  numFactura: string | null
  cliente: string | null
  fechaEmisionISO: string
  emissionMonth: string
  targetCents: number | null
  paidDocumentaryCents: number | null
  remainingCents: number | null
  paymentSources: PaidInvoiceReportPaymentSource[]
  reasonCode: 'RETURNED' | 'PENDING' | 'PARTIALLY_PAID' | 'NATIVE_REVIEW' | 'INVALID_COLLECTION_EVIDENCE' | 'DUPLICATE_COLLECTION_EVIDENCE'
  /** Texto de lista blanca, nunca se vuelca invalidReason ni los motivos B7. */
  reason: string
  remittanceId: string | null
  contractReferences: string[]
  series: string | null
  concept: string | null
}

export interface PaidInvoicesReportMonth {
  /** Mes calendario de emisión. Los meses sin documentos también aparecen. */
  month: string
  invoiceCount: number
  totalCents: number | null
  emissionMonth?: string
  paidCount?: number
  returnedCount?: number
  pendingCount?: number
  reviewCount?: number
  /** Totales firmados de las cobradas, NO base imponible ni caja bancaria. */
  targetCents?: number | null
  paidDocumentaryCents?: number | null
}

export interface PaidInvoicesReportDiagnostic {
  code: 'INVALID_INVOICE_ID' | 'DUPLICATE_INVOICE_ID' | 'INVALID_ISSUE_DATE' | 'INCONSISTENT_SETTLEMENT'
  /** Índices base cero en la entrada; no se vuelcan valores ni razones potencialmente sensibles. */
  inputIndexes: number[]
}

export interface PaidInvoicesReport {
  filters: PaidInvoicesReportFilters
  dateBasis: 'EMISION_NO_FECHA_COBRO'
  dateRangeInclusive: true
  summaryScope: 'SOLO_COMPLETAMENTE_COBRADAS_FILTRADAS_SIN_PARCIALES_NI_REVISIONES'
  unallocatedCashDifferenceScope: 'NO_ATRIBUIBLE_A_ESTA_POBLACION'
  summary: BankInvoicingSummary
  items: PaidInvoiceReportRow[]
  /** partiallyPaid es subconjunto de pending. returned se añade al aportar evidencia. */
  excluded: { pending: number; partiallyPaid: number; review: number; returned?: number }
  returnedItems?: PaidInvoiceExcludedItem[]
  pendingItems?: PaidInvoiceExcludedItem[]
  reviewItems?: PaidInvoiceExcludedItem[]
  monthly?: PaidInvoicesReportMonth[]
  diagnostics: PaidInvoicesReportDiagnostic[]
}

export type PaidInvoiceExcludedItem = Pick<PaidInvoiceExcludedRow,
  'invoiceId' | 'numFactura' | 'cliente' | 'fechaEmisionISO' | 'targetCents' | 'reason'> & Partial<PaidInvoiceExcludedRow>

type CompletePaidRow = PaidInvoiceReportRow & Required<Pick<PaidInvoiceReportRow,
  'emissionMonth' | 'paymentDateISO' | 'paymentMonth' | 'remittanceId' | 'contractReferences' | 'series' | 'concept'>>

/** La función genera estos campos siempre; el DTO público admite fixtures anteriores. */
export interface BuiltPaidInvoicesReport extends PaidInvoicesReport {
  items: CompletePaidRow[]
  returnedItems: PaidInvoiceExcludedRow[]
  pendingItems: PaidInvoiceExcludedRow[]
  reviewItems: PaidInvoiceExcludedRow[]
  monthly: Required<PaidInvoicesReportMonth>[]
}

export class PaidInvoicesReportError extends Error {
  readonly code = 'PAID_INVOICES_REPORT_INVALID_INPUT'
  constructor(message: string) {
    super(message)
    this.name = 'PaidInvoicesReportError'
  }
}

function validDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function issueDay(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (!/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/.test(value)) return null
  const day = value.slice(0, 10)
  return validDay(day) && Number.isFinite(Date.parse(value)) ? day : null
}

function nullableCents(value: unknown): boolean {
  return value === null || (typeof value === 'number' && Number.isSafeInteger(value))
}

/** Valida el contrato calculado antes de considerar evidencia adicional. */
function coherent(invoice: InvoiceSettlement): boolean {
  const { targetCents: target, paidDocumentaryCents: paid, remainingCents: remaining,
    cashCents: cash, attributableCashDifferenceCents: difference, paymentSources: sources, reasons } = invoice
  if (![target, paid, remaining, cash, difference].every(nullableCents)) return false
  if (![invoice.numFactura, invoice.cliente].every(value => value === null || typeof value === 'string')) return false
  if (!Array.isArray(reasons) || !reasons.every(reason => typeof reason === 'string')) return false
  if (!Array.isArray(sources) || sources.some(source => source !== 'B4_DIRECTO' && source !== 'B4_REMESA')
    || new Set(sources).size !== sources.length) return false
  if (invoice.paymentState === 'PENDIENTE_COBRO_REVISION') {
    return reasons.length > 0 && cash === null && difference === null
      && ((target === 0 && paid === 0 && remaining === 0) || (paid === null && remaining === null))
  }
  if (invoice.paymentState !== 'COBRADA_CALCULADA' && invoice.paymentState !== 'PENDIENTE_COBRO') return false
  if (reasons.length || target === null || target === 0 || paid === null || remaining === null) return false
  if (BigInt(target) !== BigInt(paid) + BigInt(remaining)) return false
  if (target > 0 ? paid < 0 || paid > target : paid > 0 || paid < target) return false
  if (paid !== 0 && sources.length === 0) return false
  if (sources.length > 1) return false
  if ((cash !== null || difference !== null) && (sources.length !== 1 || sources[0] !== 'B4_DIRECTO')) return false
  if (cash !== null && (difference === null || BigInt(cash) !== BigInt(paid) + BigInt(difference))) return false
  return invoice.paymentState === 'COBRADA_CALCULADA'
    ? paid === target && remaining === 0 && sources.length > 0
    : remaining !== 0
}

function evidenceShape(value: PaidInvoiceCollectionEvidence): boolean {
  return typeof value.ispPaid === 'boolean' && typeof value.returned === 'boolean' && typeof value.remittancePaid === 'boolean'
    && [value.paymentDateISO, value.remittanceId, value.series, value.concept].every(v => v === null || typeof v === 'string')
    && Array.isArray(value.contractReferences) && value.contractReferences.every(v => typeof v === 'string')
    && (value.invalidReason === undefined || typeof value.invalidReason === 'string')
    && (value.recovered === undefined || typeof value.recovered === 'boolean')
    && (value.localPaid === undefined || typeof value.localPaid === 'boolean')
    && (value.confirming === undefined || (value.confirming.invoiceId === value.invoiceId
      && ['PAID','REVIEW','UNAVAILABLE'].includes(value.confirming.coverage)
      && Array.isArray(value.confirming.liquidations) && Array.isArray(value.confirming.reasonCodes)
      && (value.confirming.coverage !== 'PAID' || (Number.isSafeInteger(value.confirming.nominalCents)
        && value.confirming.nominalCents! > 0 && validDay(value.confirming.paymentDateISO)
        && value.confirming.liquidations.length > 0
        && value.confirming.reasonCodes.every(code => code === 'CONFIRMING_CONCORDANT_DOCUMENTS')))))
    && (!value.remittancePaid || (typeof value.remittanceId === 'string' && value.remittanceId.trim().length > 0))
}

function collectionMetadata(evidence?: PaidInvoiceCollectionEvidence) {
  return {
    remittanceId: evidence?.remittanceId ?? null,
    contractReferences: [...(evidence?.contractReferences ?? [])],
    series: evidence?.series ?? null,
    concept: evidence?.concept ?? null,
  }
}

const exclusionReasons: Record<PaidInvoiceExcludedRow['reasonCode'], string> = {
  RETURNED: 'Devolución vigente: no se considera cobrada aunque ISP conserve la marca de cobro. No consta recobro explícito acreditado.',
  PENDING: 'Pendiente real: sin confirmación de cobro completo. La mera inclusión o envío en remesa no acredita cobro.',
  PARTIALLY_PAID: 'Cobro parcial confirmado: queda saldo pendiente y no se incluye entre las completamente cobradas.',
  NATIVE_REVIEW: 'Revisión necesaria: fuente, importe o evidencia bancaria sin validación suficiente.',
  INVALID_COLLECTION_EVIDENCE: 'Evidencia adicional no válida: cancelación, fuente, importe o identidad sin verificar.',
  DUPLICATE_COLLECTION_EVIDENCE: 'Identidad de evidencia duplicada: no se elige ni suma una copia arbitrariamente.',
}

/** Sólo falta de recibo nuevo. Importes, mapas/identidades, capacidad o devoluciones NO se relajan. */
function canConfirmWithCollection(invoice: InvoiceSettlement): boolean {
  return invoice.targetCents !== null && invoice.targetCents !== 0
    && (invoice.paymentState !== 'PENDIENTE_COBRO_REVISION'
      || invoice.reasons.every(reason => reason === 'RECIBO_REMESA_B7_ABONO_SIN_RECIBO'))
}

function calendarMonths(from: string, to: string): Required<PaidInvoicesReportMonth>[] {
  const months: Required<PaidInvoicesReportMonth>[] = []
  let month = from.slice(0, 7)
  const last = to.slice(0, 7)
  while (month <= last) {
    months.push({ month, invoiceCount: 0, totalCents: 0, emissionMonth: month, paidCount: 0, returnedCount: 0, pendingCount: 0, reviewCount: 0,
      targetCents: 0, paidDocumentaryCents: 0 })
    if (month === last) break
    const year = Number(month.slice(0, 4)), number = Number(month.slice(5, 7))
    month = number === 12 ? `${String(year + 1).padStart(4, '0')}-01` : `${month.slice(0, 4)}-${String(number + 1).padStart(2, '0')}`
  }
  return months
}

/**
 * Proyección pura: sin lectura DB/red y sin mutar B7. La evidencia de colección es
 * independiente de las fuentes bancarias nativas. Ninguna fecha de cobro se infiere.
 * Una devolución vigente prevalece salvo recobro posterior bancario exacto del lector.
 * El resumen contiene TODAS las cobradas filtradas, nunca una página ni las exclusiones.
 */
export function buildPaidInvoicesReport(result: BankInvoicingResult, filters: PaidInvoicesReportFilters,
  evidence?: readonly PaidInvoiceCollectionEvidence[]): BuiltPaidInvoicesReport {
  if (!filters || typeof filters !== 'object'
    || Object.keys(filters).some(key => !['cliente', 'grupo', 'fechaEmisionDesdeISO', 'fechaEmisionHastaISO'].includes(key))) {
    throw new PaidInvoicesReportError('Filtros no admitidos.')
  }
  if (filters.cliente !== undefined && filters.cliente !== null && typeof filters.cliente !== 'string') {
    throw new PaidInvoicesReportError('El cliente debe ser texto exacto o null.')
  }
  if (filters.grupo !== undefined && filters.grupo !== 'DRAXTON') {
    throw new PaidInvoicesReportError('Grupo de clientes no admitido.')
  }
  if (!validDay(filters.fechaEmisionDesdeISO) || !validDay(filters.fechaEmisionHastaISO)
    || filters.fechaEmisionDesdeISO > filters.fechaEmisionHastaISO) {
    throw new PaidInvoicesReportError('Se requiere un periodo de emisión YYYY-MM-DD válido y ordenado.')
  }
  if (!result || !Array.isArray(result.invoices)) throw new PaidInvoicesReportError('Se requiere un resultado B7 calculado.')
  if (evidence !== undefined && !Array.isArray(evidence)) throw new PaidInvoicesReportError('La evidencia de cobro debe ser una lista.')

  const evidenceById = new Map<string, PaidInvoiceCollectionEvidence[]>()
  for (const entry of evidence ?? []) {
    if (!entry || typeof entry.invoiceId !== 'string' || !entry.invoiceId.trim()) {
      throw new PaidInvoicesReportError('Identidad de evidencia de cobro no válida.')
    }
    const entries = evidenceById.get(entry.invoiceId) ?? []
    entries.push(entry)
    evidenceById.set(entry.invoiceId, entries)
  }
  const diagnostics: PaidInvoicesReportDiagnostic[] = []
  const indexesById = new Map<string, number[]>()
  result.invoices.forEach((invoice, index) => {
    if (!invoice || typeof invoice.invoiceId !== 'string' || !invoice.invoiceId.trim()) {
      diagnostics.push({ code: 'INVALID_INVOICE_ID', inputIndexes: [index] })
      return
    }
    const indexes = indexesById.get(invoice.invoiceId) ?? []
    indexes.push(index)
    indexesById.set(invoice.invoiceId, indexes)
  })

  const selected: InvoiceSettlement[] = []
  const items: CompletePaidRow[] = []
  const returnedItems: PaidInvoiceExcludedRow[] = [], pendingItems: PaidInvoiceExcludedRow[] = [], reviewItems: PaidInvoiceExcludedRow[] = []
  const excluded: PaidInvoicesReport['excluded'] = { pending: 0, partiallyPaid: 0, review: 0,
    ...(evidence !== undefined ? { returned: 0 } : {}) }
  for (const indexes of indexesById.values()) {
    if (indexes.length > 1) {
      diagnostics.push({ code: 'DUPLICATE_INVOICE_ID', inputIndexes: indexes })
      continue
    }
    const invoice = result.invoices[indexes[0]]
    if (filters.cliente !== undefined && invoice.cliente !== filters.cliente) continue
    const entries = evidenceById.get(invoice.invoiceId) ?? []
    if (filters.grupo === 'DRAXTON' && !entries.some(entry => entry.draxton === true)) continue
    const day = issueDay(invoice.fechaISO)
    if (day === null) {
      diagnostics.push({ code: 'INVALID_ISSUE_DATE', inputIndexes: indexes })
      continue
    }
    if (day < filters.fechaEmisionDesdeISO || day > filters.fechaEmisionHastaISO) continue
    if (!coherent(invoice)) {
      diagnostics.push({ code: 'INCONSISTENT_SETTLEMENT', inputIndexes: indexes })
      continue
    }
    const entry = entries.length === 1 && evidenceShape(entries[0]) ? entries[0] : undefined
    const exclude = (reasonCode: PaidInvoiceExcludedRow['reasonCode']): PaidInvoiceExcludedRow => ({
      invoiceId: invoice.invoiceId, numFactura: invoice.numFactura, cliente: invoice.cliente,
      fechaEmisionISO: invoice.fechaISO!, emissionMonth: day.slice(0, 7), targetCents: invoice.targetCents,
      paidDocumentaryCents: reasonCode === 'RETURNED' ? 0 : invoice.paidDocumentaryCents,
      remainingCents: reasonCode === 'RETURNED' ? invoice.targetCents : invoice.remainingCents,
      paymentSources: reasonCode === 'RETURNED' ? [] : [...invoice.paymentSources],
      reasonCode, reason: exclusionReasons[reasonCode], ...collectionMetadata(entry),
    })
    // Incluso con evidencia duplicada/inválida, una devolución explícita impide certificar cobro.
    if (entries.some(value => value.returned === true)) {
      returnedItems.push(exclude('RETURNED'))
      excluded.returned = (excluded.returned ?? 0) + 1
      continue
    }
    if (entries.length > 1 || (entries.length === 1 && (!entry || entry.invalidReason !== undefined))) {
      reviewItems.push(exclude(entries.length > 1 ? 'DUPLICATE_COLLECTION_EVIDENCE' : 'INVALID_COLLECTION_EVIDENCE'))
      excluded.review++
      continue
    }
    const confirmingConfirms = entry?.draxton === true && entry.confirming?.coverage === 'PAID'
      && entry.confirming.nominalCents === invoice.targetCents && canConfirmWithCollection(invoice)
    if (entry?.confirming?.coverage === 'PAID' && !confirmingConfirms) {
      excluded.review++; reviewItems.push(exclude('INVALID_COLLECTION_EVIDENCE')); continue
    }
    const collectionConfirms = confirmingConfirms || (!!entry && (entry.ispPaid || entry.remittancePaid || entry.recovered) && canConfirmWithCollection(invoice))
    if (invoice.paymentState === 'PENDIENTE_COBRO_REVISION' && !collectionConfirms) {
      excluded.review++
      reviewItems.push(exclude('NATIVE_REVIEW'))
      continue
    }
    if (invoice.paymentState !== 'COBRADA_CALCULADA' && !collectionConfirms && entry?.localPaid === true) {
      excluded.review++
      reviewItems.push({ ...exclude('NATIVE_REVIEW'), reason: 'La factura figura cobrada en el panel, pero falta confirmar el cobro en ISP o en el banco. No se presenta como deuda confirmada.' })
      continue
    }
    if (invoice.paymentState !== 'COBRADA_CALCULADA' && !collectionConfirms) {
      excluded.pending++
      const partial = invoice.paidDocumentaryCents !== 0
      if (partial) excluded.partiallyPaid++
      pendingItems.push(exclude(partial ? 'PARTIALLY_PAID' : 'PENDING'))
      continue
    }
    // Se proyecta sólo el importe para sumar; NO se introducen ISP/REMESA en paymentSources B7.
    selected.push({ ...invoice, paidDocumentaryCents: invoice.targetCents!, remainingCents: 0,
      paymentState: 'COBRADA_CALCULADA', reasons: [],
      ...(confirmingConfirms && invoice.paymentState !== 'COBRADA_CALCULADA' ? { cashCents: null, attributableCashDifferenceCents: null } : {}) })
    const paymentSources: PaidInvoiceReportPaymentSource[] = invoice.paymentState === 'COBRADA_CALCULADA' ? [...invoice.paymentSources] : []
    if (entry?.ispPaid) paymentSources.push('ISP')
    if (entry?.remittancePaid) paymentSources.push('REMESA')
    if (entry?.recovered) paymentSources.push('RECOBRO')
    if (confirmingConfirms) paymentSources.push('CONFIRMING')
    const paymentDay = confirmingConfirms ? entry!.confirming!.paymentDateISO : entry ? issueDay(entry.paymentDateISO) : null
    const paymentDateISO = confirmingConfirms ? paymentDay : paymentDay !== null && paymentDay >= day ? entry!.paymentDateISO : null
    items.push({
      invoiceId: invoice.invoiceId, numFactura: invoice.numFactura, cliente: invoice.cliente,
      fechaEmisionISO: invoice.fechaISO!, emissionMonth: day.slice(0, 7),
      paymentDateISO, paymentMonth: paymentDateISO?.slice(0, 7) ?? null,
      targetCents: invoice.targetCents!, paidDocumentaryCents: invoice.targetCents!, remainingCents: 0,
      cashCents: confirmingConfirms && invoice.paymentState !== 'COBRADA_CALCULADA' ? null : invoice.cashCents,
      attributableCashDifferenceCents: confirmingConfirms && invoice.paymentState !== 'COBRADA_CALCULADA' ? null : invoice.attributableCashDifferenceCents,
      paymentSources, paymentState: 'COBRADA_CALCULADA', ...collectionMetadata(entry),
    })
  }
  const monthly = calendarMonths(filters.fechaEmisionDesdeISO, filters.fechaEmisionHastaISO)
  const monthsById = new Map(monthly.map(month => [month.emissionMonth, month]))
  const selectedByMonth = new Map<string, InvoiceSettlement[]>()
  selected.forEach((invoice, index) => {
    const month = items[index].emissionMonth
    const invoices = selectedByMonth.get(month) ?? []
    invoices.push(invoice)
    selectedByMonth.set(month, invoices)
  })
  for (const month of monthly) {
    const summary = summarizeBankInvoicing(selectedByMonth.get(month.emissionMonth) ?? [], null)
    month.invoiceCount = summary.invoicesTotal
    month.totalCents = summary.facturado.cents
    month.paidCount = summary.invoicesTotal
    month.targetCents = summary.facturado.cents
    month.paidDocumentaryCents = summary.cobroDocumentalConfirmado.cents
  }
  for (const [rows, field] of [[returnedItems, 'returnedCount'], [pendingItems, 'pendingCount'], [reviewItems, 'reviewCount']] as const) {
    for (const row of rows) monthsById.get(row.emissionMonth)![field]++
  }
  return {
    filters: {
      ...(filters.cliente !== undefined ? { cliente: filters.cliente } : {}),
      ...(filters.grupo !== undefined ? { grupo: filters.grupo } : {}),
      fechaEmisionDesdeISO: filters.fechaEmisionDesdeISO, fechaEmisionHastaISO: filters.fechaEmisionHastaISO,
    },
    dateBasis: 'EMISION_NO_FECHA_COBRO', dateRangeInclusive: true,
    summaryScope: 'SOLO_COMPLETAMENTE_COBRADAS_FILTRADAS_SIN_PARCIALES_NI_REVISIONES',
    unallocatedCashDifferenceScope: 'NO_ATRIBUIBLE_A_ESTA_POBLACION',
    summary: summarizeBankInvoicing(selected, null), items, excluded,
    returnedItems, pendingItems, reviewItems, monthly, diagnostics,
  }
}
