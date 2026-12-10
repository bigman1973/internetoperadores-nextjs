import { projectBilledLineInspection, type IspBilledInvoiceInspection, ISP_BILLED_LINE_FIELDS } from './isp-billed-lines-probe'

/** Finite consumer, no network/env/DB/session/writer. Transport must enforce GET.
 * Initial 300 are already sanitized inspections, not raw upstream objects.
 * 20/page, zero-based offset: first resumed page = 300/20 = 15.
 */
export const ISP_BILLED_RESUME_LIMITS = Object.freeze({ batch: 20, pauseMs: 1_000, retries502: 2, maxNewPages: 26 })
export type BilledResumePage = Readonly<{ records: readonly Readonly<Record<string, unknown>>[]; inspections?: readonly IspBilledInvoiceInspection[]; http: number; truncated: boolean }>
export type BilledResumeReceipt = { page: number; attempt: number; http: number | null; received: number | null; added: number; code?: string }
export class IspBilledResumeError extends Error {
  constructor(public readonly code: string, public readonly http: number | null = null, public readonly retryable502 = http === 502) { super(code); this.name = 'IspBilledResumeError' }
}
const fail = (code: string): never => { throw new IspBilledResumeError(code) }
function invoiceIdentity(row: IspBilledInvoiceInspection): string {
  const { factura, fecha } = row.cabecera
  if (typeof factura !== 'string' || !factura || typeof fecha !== 'string' || !/^2026-11-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?$/.test(fecha)) return fail('RESUME_INVOICE_IDENTITY_INVALID')
  // Native/source id may be a customer id on another projection; never use it alone.
  return JSON.stringify([factura, fecha.slice(0, 10)])
}
function signature(row: IspBilledInvoiceInspection): string {
  return JSON.stringify([row.cabecera, row.estadoLineasFacturas, row.lineas_facturas ?? null, row.lineFields])
}
function validateInspections(rows: readonly IspBilledInvoiceInspection[]): IspBilledInvoiceInspection[] {
  if (!Array.isArray(rows) || rows.length > 300 + ISP_BILLED_RESUME_LIMITS.batch * ISP_BILLED_RESUME_LIMITS.maxNewPages) return fail('RESUME_INITIAL_INVALID')
  const output: IspBilledInvoiceInspection[] = []
  for (let start = 0; start < rows.length; start += 100) {
    const original = rows.slice(start, start + 100)
    const projected = projectBilledLineInspection(original.map(row => {
      if (!row || row.truncado !== false || !['ABSENT','NULL','EMPTY','VALUE'].includes(row.estadoLineasFacturas)) return fail('RESUME_INITIAL_INVALID')
      const lines = row.lineas_facturas
      if (lines && (!Array.isArray(lines) || row.lineasRecibidas !== lines.length || row.lineasDevueltas !== lines.length)) return fail('RESUME_INITIAL_INVALID')
      if (row.lineFields.some(k => !(ISP_BILLED_LINE_FIELDS as readonly string[]).includes(k) && !['description','descripcion'].includes(k) && !/^key_sha256_[a-f0-9]{64}$/.test(k))) return fail('RESUME_INITIAL_INVALID')
      for (const line of lines ?? []) for (const [key, value] of Object.entries(line)) {
        if (['description_hash','descripcion_hash'].includes(key)) {
          if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) return fail('RESUME_INITIAL_INVALID')
        } else if (!(ISP_BILLED_LINE_FIELDS as readonly string[]).includes(key) && !['description','descripcion'].includes(key)) return fail('RESUME_INITIAL_INVALID')
      }
      return { ...row.cabecera, ...(row.estadoLineasFacturas === 'ABSENT' ? {} : { lineas_facturas: lines }) }
    })).billedInvoices
    output.push(...projected.map((row, i) => ({ ...row, lineFields: original[i].lineFields,
      ...(row.lineas_facturas ? { lineas_facturas: row.lineas_facturas.map((line, j) => ({ ...line,
        ...Object.fromEntries(Object.entries(original[i].lineas_facturas![j]).filter(([k, v]) => ['description_hash','descripcion_hash'].includes(k) && typeof v === 'string') as [string, string][]) })) } : {}) })))
  }
  return output
}
export async function readIspBilledResume(options: Readonly<{
  initial: readonly IspBilledInvoiceInspection[];
  /** Explicit trusted checkpoint; default retains the original 300-only gate. */
  resumePage?: number;
  readPage: (page: number) => Promise<BilledResumePage>;
  pause?: (milliseconds: number) => Promise<void>;
  checkpoint?: (invoices: readonly IspBilledInvoiceInspection[], receipts: readonly BilledResumeReceipt[]) => Promise<void>;
}>) {
  if (!Array.isArray(options.initial)) return fail('RESUME_INITIAL_300_REQUIRED')
  const firstPage = options.resumePage ?? 15
  if (options.resumePage === undefined && options.initial.length !== 300) return fail('RESUME_INITIAL_300_REQUIRED')
  if (!Number.isInteger(firstPage) || firstPage < 15 || firstPage > 40 || options.initial.length < 300
    || Math.ceil(options.initial.length / ISP_BILLED_RESUME_LIMITS.batch) !== firstPage) return fail('RESUME_CHECKPOINT_PAGE_MISMATCH')
  const invoices = validateInspections(options.initial), receipts: BilledResumeReceipt[] = []
  const keys = new Map<string, string>()
  for (const row of invoices) {
    const identity = invoiceIdentity(row)
    if (keys.has(identity)) return fail('RESUME_INITIAL_DUPLICATE')
    keys.set(identity, signature(row))
  }
  const pause = options.pause ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
  let complete = false, duplicates = 0, failure: string | null = null, shortPage = invoices.length % ISP_BILLED_RESUME_LIMITS.batch !== 0
  for (let page = firstPage; page < 15 + ISP_BILLED_RESUME_LIMITS.maxNewPages; page++) {
    let received: BilledResumePage | undefined
    for (let attempt = 1; attempt <= 1 + ISP_BILLED_RESUME_LIMITS.retries502; attempt++) {
      await pause(ISP_BILLED_RESUME_LIMITS.pauseMs)
      try {
        received = await options.readPage(page)
        receipts.push({ page, attempt, http: received.http, received: received.inspections?.length ?? received.records.length, added: 0 })
        if (received.http !== 200) throw new IspBilledResumeError('RESUME_HTTP_ERROR', received.http)
        break
      } catch (error) {
        const http = error instanceof IspBilledResumeError ? error.http : null
        const code = error instanceof IspBilledResumeError ? error.code : 'RESUME_READER_FAILURE'
        const last = receipts[receipts.length - 1]
        if (!last || last.page !== page || last.attempt !== attempt) receipts.push({ page, attempt, http, received: null, added: 0, code })
        else last.code = code
        received = undefined
        if (http !== 502 || error instanceof IspBilledResumeError && !error.retryable502 || attempt > ISP_BILLED_RESUME_LIMITS.retries502) { failure = code; break }
      }
    }
    if (!received || failure) break
    try {
      if (received.truncated || (received.inspections?.length ?? received.records.length) > ISP_BILLED_RESUME_LIMITS.batch) return fail('RESUME_BATCH_NOT_HONOURED')
      const projected = received.inspections ? validateInspections(received.inspections) : projectBilledLineInspection(received.records).billedInvoices
      if (projected.length === 0) { complete = true; break }
      if (shortPage) return fail('RESUME_DATA_AFTER_SHORT_PAGE')
      const additions: IspBilledInvoiceInspection[] = [], batch = new Map<string, string>()
      let repeated = 0
      for (const row of projected) {
        const identity = invoiceIdentity(row), content = signature(row), previous = batch.get(identity) ?? keys.get(identity)
        if (previous !== undefined) {
          if (previous !== content) return fail('RESUME_SOURCE_CHANGED_IDENTITY')
          repeated++
        } else { batch.set(identity, content); additions.push(row) }
      }
      if (!additions.length) return fail('RESUME_REPEATED_PAGE')
      for (const row of additions) keys.set(invoiceIdentity(row), signature(row))
      invoices.push(...additions); duplicates += repeated
      receipts[receipts.length - 1].added = additions.length
      shortPage = projected.length < ISP_BILLED_RESUME_LIMITS.batch
      await options.checkpoint?.(invoices, receipts)
    } catch (error) {
      failure = error instanceof IspBilledResumeError ? error.code : error instanceof Error && /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'RESUME_PROJECTION_FAILURE'
      receipts[receipts.length - 1].code = failure
      break
    }
  }
  if (!complete && !failure) failure = 'RESUME_FINITE_PAGE_LIMIT'
  return { invoices, receipts, complete, duplicates, failure, previousInvoices: options.initial.length,
    uniqueInvoices: invoices.length, knownCensus: 346, differenceFromKnown: invoices.length - 346,
    coverage: complete ? 'RESUMED_TERMINAL_NOT_SNAPSHOT_ATOMIC' as const : 'PARTIAL' as const,
    batch: ISP_BILLED_RESUME_LIMITS.batch, pauseMs: ISP_BILLED_RESUME_LIMITS.pauseMs, retries502: ISP_BILLED_RESUME_LIMITS.retries502 }
}

/** Narrow transport adapter, for createIspAdvancedClient({fetch: ...}) only.
 * Public API docs p96 accredits mostrar/page; previous pages confirm zero-based.
 * All URL fields are checked BEFORE reducing 100->20, no caller projections.
 */
export function createIspBilledSmallBatchFetch(http: typeof fetch, observe: (status: number) => void): typeof fetch {
  return (async (input, init) => {
    const url = new URL(String(input))
    const expected = ['mostrar','pagina','orden','fecha_inicio','fecha_fin','campos_detalle','campos_cabecera']
    if (url.origin !== 'https://isp.internetpanel.net' || url.pathname !== '/api/facturas_avanzadas/' || url.username || url.password || url.hash
      || [...url.searchParams.keys()].length !== expected.length || expected.some(k => url.searchParams.getAll(k).length !== 1)
      || url.searchParams.get('mostrar') !== '100' || !/^(1[5-9]|[23]\d|40)$/.test(url.searchParams.get('pagina') ?? '')
      || url.searchParams.get('orden') !== 'ASC' || url.searchParams.get('fecha_inicio') !== '2026-11-01' || url.searchParams.get('fecha_fin') !== '2026-11-30'
      || url.searchParams.get('campos_detalle') !== 'precio_costo' || url.searchParams.get('campos_cabecera') !== 'factura,fecha,base_imponible,base_imponible_operacion'
      || init?.method !== 'GET' || init.redirect !== 'error' || init.cache !== 'no-store' || init.credentials !== 'omit' || init.body !== undefined) return fail('RESUME_GET_ALLOWLIST_DENIED')
    url.searchParams.set('mostrar', '20')
    const response = await http(url, init)
    observe(response.status)
    return response
  }) as typeof fetch
}
