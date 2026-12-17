import { summarizeBankInvoicing } from './bank-invoicing-core'
import type { BankInvoicingResult, BankInvoicingSummary, InvoiceSettlement } from './bank-invoicing-core'

export interface PaidInvoicesReportFilters {
  /** Igualdad literal, sin trim ni búsqueda. Omitido = todos; null = cliente desconocido. */
  cliente?: string | null
  /** Fechas YYYY-MM-DD de emisión, ambas obligatorias e inclusivas. */
  fechaEmisionDesdeISO: string
  fechaEmisionHastaISO: string
}

export interface PaidInvoiceReportRow {
  invoiceId: string
  numFactura: string | null
  cliente: string | null
  /** Copia de InvoiceSettlement.fechaISO: emisión, nunca fecha de cobro. */
  fechaEmisionISO: string
  targetCents: number
  paidDocumentaryCents: number
  remainingCents: 0
  cashCents: number | null
  attributableCashDifferenceCents: number | null
  paymentSources: InvoiceSettlement['paymentSources']
  paymentState: 'COBRADA_CALCULADA'
}

export interface PaidInvoicesReportDiagnostic {
  code: 'INVALID_INVOICE_ID' | 'DUPLICATE_INVOICE_ID' | 'INVALID_ISSUE_DATE' | 'INCONSISTENT_SETTLEMENT'
  /** Índices base cero en la entrada; no se vuelcan valores ni razones potencialmente sensibles. */
  inputIndexes: number[]
}

export interface PaidInvoicesReport {
  filters: PaidInvoicesReportFilters
  dateBasis: 'EMISION_NO_FECHA_COBRO'
  /** Se compara el día escrito en fechaISO, sin trasladarlo a otra zona horaria. */
  dateRangeInclusive: true
  summaryScope: 'SOLO_COMPLETAMENTE_COBRADAS_FILTRADAS_SIN_PARCIALES_NI_REVISIONES'
  /** B7 no permite atribuir la diferencia global sinAtribuir a este subconjunto: queda null. */
  unallocatedCashDifferenceScope: 'NO_ATRIBUIBLE_A_ESTA_POBLACION'
  summary: BankInvoicingSummary
  items: PaidInvoiceReportRow[]
  /** partiallyPaid es un subconjunto de pending, no un contador adicional de documentos. */
  excluded: { pending: number; partiallyPaid: number; review: number }
  diagnostics: PaidInvoicesReportDiagnostic[]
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
  // Sólo fecha o timestamp ISO con hora y zona explícitas; no fechas normalizadas silenciosamente.
  if (!/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/.test(value)) return null
  const day = value.slice(0, 10)
  return validDay(day) && Number.isFinite(Date.parse(value)) ? day : null
}

function nullableCents(value: unknown): boolean {
  return value === null || (typeof value === 'number' && Number.isSafeInteger(value))
}

/** Valida el contrato calculado, no reconstruye evidencia ni reclasifica cobros. */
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
  if (sources.length > 1) return false // B7 exige revisión ante solapamiento FI directa/remesa.
  if ((cash !== null || difference !== null) && (sources.length !== 1 || sources[0] !== 'B4_DIRECTO')) return false
  if (cash !== null && (difference === null || BigInt(cash) !== BigInt(paid) + BigInt(difference))) return false
  return invoice.paymentState === 'COBRADA_CALCULADA'
    ? paid === target && remaining === 0 && sources.length > 0
    : remaining !== 0
}

/**
 * Proyección offline del resultado B7 ya calculado. No consulta fuentes ni calcula cobro.
 * Duplicados por invoiceId se excluyen TODOS antes de filtrar, incluso si una copia cae
 * fuera del cliente/periodo solicitado. Los diagnósticos no certifican esos documentos.
 * Las revisiones (incluidos desconocidos y totales cero nativos) y los pendientes,
 * con o sin cobro parcial, quedan fuera tanto de items como de summary.
 */
export function buildPaidInvoicesReport(result: BankInvoicingResult, filters: PaidInvoicesReportFilters): PaidInvoicesReport {
  if (!filters || typeof filters !== 'object'
    || Object.keys(filters).some(key => !['cliente', 'fechaEmisionDesdeISO', 'fechaEmisionHastaISO'].includes(key))) {
    throw new PaidInvoicesReportError('Filtros no admitidos.')
  }
  if (filters.cliente !== undefined && filters.cliente !== null && typeof filters.cliente !== 'string') {
    throw new PaidInvoicesReportError('El cliente debe ser texto exacto o null.')
  }
  if (!validDay(filters.fechaEmisionDesdeISO) || !validDay(filters.fechaEmisionHastaISO)
    || filters.fechaEmisionDesdeISO > filters.fechaEmisionHastaISO) {
    throw new PaidInvoicesReportError('Se requiere un periodo de emisión YYYY-MM-DD válido y ordenado.')
  }
  if (!result || !Array.isArray(result.invoices)) throw new PaidInvoicesReportError('Se requiere un resultado B7 calculado.')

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
  const excluded = { pending: 0, partiallyPaid: 0, review: 0 }
  for (const indexes of indexesById.values()) {
    if (indexes.length > 1) {
      diagnostics.push({ code: 'DUPLICATE_INVOICE_ID', inputIndexes: indexes })
      continue
    }
    const invoice = result.invoices[indexes[0]]
    if (filters.cliente !== undefined && invoice.cliente !== filters.cliente) continue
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
    if (invoice.paymentState === 'COBRADA_CALCULADA') selected.push(invoice)
    else if (invoice.paymentState === 'PENDIENTE_COBRO_REVISION') excluded.review++
    else {
      excluded.pending++
      if (invoice.paidDocumentaryCents !== 0) excluded.partiallyPaid++
    }
  }

  return {
    filters: {
      ...(filters.cliente !== undefined ? { cliente: filters.cliente } : {}),
      fechaEmisionDesdeISO: filters.fechaEmisionDesdeISO,
      fechaEmisionHastaISO: filters.fechaEmisionHastaISO,
    },
    dateBasis: 'EMISION_NO_FECHA_COBRO',
    dateRangeInclusive: true,
    summaryScope: 'SOLO_COMPLETAMENTE_COBRADAS_FILTRADAS_SIN_PARCIALES_NI_REVISIONES',
    unallocatedCashDifferenceScope: 'NO_ATRIBUIBLE_A_ESTA_POBLACION',
    summary: summarizeBankInvoicing(selected, null),
    items: selected.map(invoice => ({
      invoiceId: invoice.invoiceId,
      numFactura: invoice.numFactura,
      cliente: invoice.cliente,
      fechaEmisionISO: invoice.fechaISO!,
      targetCents: invoice.targetCents!,
      paidDocumentaryCents: invoice.paidDocumentaryCents!,
      remainingCents: 0,
      cashCents: invoice.cashCents,
      attributableCashDifferenceCents: invoice.attributableCashDifferenceCents,
      paymentSources: [...invoice.paymentSources],
      paymentState: 'COBRADA_CALCULADA',
    })),
    excluded,
    diagnostics,
  }
}
