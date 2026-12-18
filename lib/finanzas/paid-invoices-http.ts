import { buildPaidInvoicesReport, PaidInvoicesReportError } from './paid-invoices-report'
import type { PaidInvoicesReport, PaidInvoicesReportFilters } from './paid-invoices-report'
import { summarizeBankInvoicing } from './bank-invoicing-core'
import type { BankInvoicingResult } from './bank-invoicing-core'

export interface PaidInvoicesHttpQuery {
  filters: PaidInvoicesReportFilters
  page: number
  limit: number
  formato: 'json' | 'xlsx'
}

export class PaidInvoicesHttpError extends Error {
  constructor() {
    super('Parámetros del informe no válidos.')
    this.name = 'PaidInvoicesHttpError'
  }
}

const allowed = new Set(['informe', 'desde', 'hasta', 'cliente', 'grupo', 'page', 'limit', 'formato'])

function positiveInteger(value: string, maximum: number): number {
  if (!/^\d+$/.test(value)) throw new PaidInvoicesHttpError()
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) throw new PaidInvoicesHttpError()
  return parsed
}

/** Sin fuentes: el mismo núcleo valida el periodo antes de abrir un snapshot. */
export function parsePaidInvoicesHttpQuery(params: URLSearchParams): PaidInvoicesHttpQuery {
  const seen = new Set<string>()
  for (const key of params.keys()) {
    if (!allowed.has(key) || seen.has(key)) throw new PaidInvoicesHttpError()
    seen.add(key)
  }
  if (params.get('informe') !== 'cobradas') throw new PaidInvoicesHttpError()
  const formato = params.get('formato') ?? 'json'
  if (formato !== 'json' && formato !== 'xlsx') throw new PaidInvoicesHttpError()
  if (params.has('grupo') && (params.get('grupo') !== 'DRAXTON' || params.has('cliente'))) throw new PaidInvoicesHttpError()
  const filters: PaidInvoicesReportFilters = {
    fechaEmisionDesdeISO: params.get('desde') ?? '',
    fechaEmisionHastaISO: params.get('hasta') ?? '',
    ...(params.has('cliente') ? { cliente: params.get('cliente')! } : {}),
    ...(params.has('grupo') ? { grupo: 'DRAXTON' as const } : {}),
  }
  try {
    // La proyección sólo necesita invoices; no se reconstruye ni se consulta B7.
    buildPaidInvoicesReport({
      invoices: [],
      summary: summarizeBankInvoicing([], null),
      bankCoverage: { status: 'UNKNOWN', asOf: null, activeAccountCount: 0, accountsWithKnownCutoff: 0 },
      calculationBasis: 'B4_ACTIVE_APLICADA_NO_REVERTIDA_JUSTIFICADO_DOCUMENTO__B6_EXPLICITA__RECIBO_REMESA_B7_V1',
    }, filters)
  } catch (error) {
    if (error instanceof PaidInvoicesReportError) throw new PaidInvoicesHttpError()
    throw error
  }
  return {
    filters,
    page: positiveInteger(params.get('page') ?? '1', Number.MAX_SAFE_INTEGER),
    limit: positiveInteger(params.get('limit') ?? '50', 100),
    formato,
  }
}

/** Summary y cobertura pertenecen al conjunto completo, nunca a la página. */
export function paidInvoicesJsonResponse(report: PaidInvoicesReport, population: BankInvoicingResult, query: PaidInvoicesHttpQuery) {
  const offset = (query.page - 1) * query.limit
  return {
    ...report,
    items: report.items.slice(offset, offset + query.limit),
    total: report.items.length,
    page: query.page,
    limit: query.limit,
    totalPages: Math.ceil(report.items.length / query.limit),
    bankCoverage: population.bankCoverage,
    calculationBasis: population.calculationBasis,
    collectionBasis: 'BANCO_DIRECTO_REMESA_ABONADA_ISP_SIN_DEVOLUCION',
  }
}
