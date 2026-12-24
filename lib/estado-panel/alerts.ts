import type { AlertGroup, AlertKey, BusinessAlert } from './types'
import type { BankInvoicingResult, InvoiceSettlement } from '@/lib/finanzas/bank-invoicing-core'
import { exactSourceCents } from '@/lib/finanzas/bank-invoicing-core'
import { withReadDeadline, SOURCE_READ_DEADLINE_MS, SOURCE_TRANSACTION_TIMEOUT_MS } from './read-deadline'

/** No HTTP, sync, Graph, writes or payment-status fallbacks belong in this reader.
 * Prisma/runtime modules are loaded only at the I/O boundary, keeping the core
 * importable by synthetic tests without a connection or environment changes.
 */
const SOURCE_LIMIT = 10_000
const ITEM_LIMIT = 20
const LABELS: Record<AlertKey, string> = {
  'missing-invoice': 'Proveedor recurrente sin factura del mes',
  'wrong-customer': 'Facturado a cliente distinto del contratado',
  'missing-payment': 'Cobro vencido sin confirmación bancaria',
  'returned-payment': 'Recibo devuelto por revisar',
  'pending-confirming': 'Liquidación confirming pendiente de revisión',
}
const INVOICES_HREF = '/admin/finanzas/facturas'
const BANK_HREF = '/admin/finanzas/conciliar'

export type AlertSource<T> = { data: T; complete: boolean }
export type RecurringInvoiceSource = {
  id: string; supplier: string; taxId: string | null; number: string | null
  day: string; total: string | null; quality: string; copyOfId: string | null
  state: string; nature: string; identityConflict: boolean; externalDuplicate: boolean
  /** B2/C9, including current AND historical confirming folders. */
  economic: boolean
}
export type ReturnEvidence = {
  invoiceId: string; linkId: string; kind: 'direct' | 'remittance'
}
export type BankAlertSource = {
  population: BankInvoicingResult
  invoiceStates: { id: string; state: string }[]
  /** Current negative direct B4 / human-assigned B6 lines, never legacy returns. */
  returns: ReturnEvidence[]
  /** A negative REMESA line lacking an explicit human B6 attribution is unknown. */
  unattributedReturns: number
  /** Presence only: never trust legacy return/payment states as current B4 facts. */
  legacyReturnsPresent: boolean
}
export type ConfirmingAlertSource = {
  documents: {
    id: string; confirmingId: string; version: number; day: string
    state: string; hasCurrentSupport: boolean; hasRevokedSupport: boolean
  }[]
  /** Known confirming sources without any C11 evidence cannot be counted as clear. */
  withoutDocumentaryEvidence: number
}
export type BusinessAlertReaders = {
  recurring(): Promise<AlertSource<RecurringInvoiceSource[]>>
  bank(): Promise<AlertSource<BankAlertSource>>
  confirming(): Promise<AlertSource<ConfirmingAlertSource>>
}

/** Calendar decisions use Europe/Madrid, not the host timezone or UTC month. */
export function madridAlertCalendar(now: Date) {
  if (!Number.isFinite(now.getTime())) throw new Error('ESTADO_PANEL_FECHA_INVALIDA')
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now)
  const part = (key: string) => parts.find(item => item.type === key)!.value
  const day = `${part('year')}-${part('month')}-${part('day')}`
  const month = day.slice(0, 7)
  const previous = (offset: number) => {
    const date = new Date(Date.UTC(Number(part('year')), Number(part('month')) - 1 - offset, 1))
    return date.toISOString().slice(0, 7)
  }
  return { day, month, previousMonth: previous(1), secondPreviousMonth: previous(2) }
}

export function normalizeSupplierTaxId(value: string | null): string | null {
  let result = (value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (/^ES[A-Z0-9]{9}$/.test(result)) result = result.slice(2)
  return /^[A-Z0-9]{6,20}$/.test(result) && /\d/.test(result) ? result : null
}

function unavailable(key: AlertKey, detail: string, items: BusinessAlert[] = [], truncated = false): AlertGroup {
  return { key, label: LABELS[key], state: 'unavailable', detail, count: null, items, truncated }
}
function group(key: AlertKey, detail: string, allItems: BusinessAlert[], unknown = 0): AlertGroup {
  const unique = [...new Map(allItems.map(item => [item.id, item])).values()]
    .sort((a, b) => a.id.localeCompare(b.id))
  const items = unique.slice(0, ITEM_LIMIT)
  const truncated = unique.length > items.length
  const explanation = `${detail}${truncated ? ` Lista limitada a ${ITEM_LIMIT}; hay ${unique.length} casos verificados.` : ''}`
  if (unknown) return unavailable(key, `${explanation} ${unknown} casos no comprobables: el total es desconocido, no cero.`, items, truncated)
  return { key, label: LABELS[key], state: 'ready', detail: explanation, count: unique.length, items, truncated }
}
function item(id: string, title: string, detail: string, href = BANK_HREF, light: 'amber' | 'red' = 'amber'): BusinessAlert {
  return { id, title, detail, light, href, action: 'Revisar' }
}
function euros(cents: number): string {
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(cents / 100)
}
function validDay(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export function buildRecurringInvoiceAlerts(source: AlertSource<RecurringInvoiceSource[]>, now: Date): AlertGroup {
  const key = 'missing-invoice'
  if (!source.complete) return unavailable(key, 'La lectura de facturas supera el límite seguro; una lista parcial no permite demostrar que falte la factura del mes.')
  const calendar = madridAlertCalendar(now)
  const months = new Set([calendar.secondPreviousMonth, calendar.previousMonth, calendar.month])
  const suppliers = new Map<string, { name: string; months: Set<string> }>()
  let unidentified = 0
  for (const row of source.data) {
    if (!row.economic || row.quality !== 'VALIDA' || row.copyOfId !== null || row.nature !== 'FACTURA_RECIBIDA'
      || row.identityConflict || row.externalDuplicate || !['VALIDADA', 'CONTABILIZADA'].includes(row.state)
      || !validDay(row.day) || row.day > calendar.day || !months.has(row.day.slice(0, 7))) continue
    const total = exactSourceCents(row.total)
    if (total === null || total <= 0) continue // Abonos/zero/inexact amounts never establish recurrence.
    const taxId = normalizeSupplierTaxId(row.taxId)
    if (!taxId) { unidentified++; continue }
    const supplier = suppliers.get(taxId) ?? { name: row.supplier, months: new Set<string>() }
    supplier.months.add(row.day.slice(0, 7))
    suppliers.set(taxId, supplier)
  }
  const items: BusinessAlert[] = []
  for (const [taxId, supplier] of suppliers) {
    if (supplier.months.has(calendar.previousMonth) && supplier.months.has(calendar.secondPreviousMonth) && !supplier.months.has(calendar.month)) {
      items.push(item(`recurring:${taxId}`, supplier.name,
        `CIF ${taxId}: tuvo factura validada en ${calendar.secondPreviousMonth} y ${calendar.previousMonth}, pero no encontramos una validada de ${calendar.month} a ${calendar.day}. Puede que todavía no haya llegado: revísalo con el proveedor. Es una suposición por los meses anteriores, no una deuda.`, INVOICES_HREF))
    }
  }
  return group(key,
    `Buscamos proveedores con factura validada los dos meses anteriores y ninguna validada este mes. Es una suposición, no una obligación de pago: el mes sigue abierto y no sabemos si ya se han importado todos los documentos. No contamos copias, abonos ni documentos rechazados. ${unidentified} facturas sin CIF válido no se pueden comparar.`, items, unidentified)
}

function settlementMap(source: BankAlertSource): Map<string, InvoiceSettlement> {
  return new Map(source.population.invoices.map(invoice => [invoice.invoiceId, invoice]))
}

export function buildMissingPaymentAlerts(source: AlertSource<BankAlertSource>, now: Date): AlertGroup {
  const key = 'missing-payment'
  if (!source.complete) return unavailable(key, 'No hemos podido revisar todas las facturas y sus cobros. No podemos asegurar cuántos faltan.')
  const { day } = madridAlertCalendar(now)
  const { population } = source.data
  if (population.bankCoverage.status !== 'KNOWN' || !validDay(population.bankCoverage.asOf) || population.bankCoverage.asOf < day) {
    return unavailable(key, 'No tenemos todos los movimientos del banco hasta hoy, según la hora de Madrid. No podemos asegurar que falte el cobro.')
  }
  const states = new Map(source.data.invoiceStates.map(row => [row.id, row.state]))
  const items: BusinessAlert[] = []
  let unknown = 0
  for (const invoice of population.invoices) {
    const state = states.get(invoice.invoiceId)
    if (state === 'ANULADA') continue // Cancellation veto only, never a payment signal.
    if (!state || !validDay(invoice.fechaISO) || invoice.fechaISO > day || invoice.targetCents === null) { unknown++; continue }
    if (invoice.targetCents <= 0 || invoice.paymentState === 'COBRADA_CALCULADA') continue
    if (!validDay(invoice.fechaVencimientoISO)) { unknown++; continue }
    if (invoice.fechaVencimientoISO >= day) continue // Today is not yet overdue.
    // Native B7 says 0 paid on untouched legacy rows. That is NOT proof of an
    // expected unpaid collection. Require current attributable B4/B6 evidence.
    if (!invoice.paymentSources.length || invoice.paymentState === 'PENDIENTE_COBRO_REVISION'
      || invoice.reasons.length || invoice.remainingCents === null) { unknown++; continue }
    if (invoice.remainingCents > 0) items.push(item(`unpaid:${invoice.invoiceId}`, invoice.numFactura?.trim() || 'Factura sin número',
      `${invoice.cliente ?? 'Cliente sin identificar'}: venció el ${invoice.fechaVencimientoISO} y quedan ${euros(invoice.remainingCents)} por comprobar, tras descontar los cobros confirmados y tener en cuenta las devoluciones. Revísalo en Conciliar antes de reclamar un pago.`))
  }
  return group(key,
    'Revisamos facturas vencidas antes de hoy con cobros ya comprobados en Conciliar y movimientos del banco completos hasta hoy. Descontamos cobros y devoluciones; excluimos facturas anuladas. No damos por impagada una factura antigua sólo por su estado guardado: si faltan comprobantes o fecha de vencimiento, no podemos asegurar el total.', items, unknown)
}

export function buildReturnedPaymentAlerts(source: AlertSource<BankAlertSource>): AlertGroup {
  const key = 'returned-payment'
  if (!source.complete) return unavailable(key, 'No hemos podido revisar todas las devoluciones. No podemos asegurar cuántas siguen por resolver.')
  const invoices = settlementMap(source.data)
  const states = new Map(source.data.invoiceStates.map(row => [row.id, row.state]))
  let unknown = source.data.unattributedReturns
  const items: BusinessAlert[] = []
  const seen = new Set<string>()
  for (const evidence of source.data.returns) {
    const identity = `${evidence.kind}:${evidence.linkId}:${evidence.invoiceId}`
    if (seen.has(identity)) continue
    seen.add(identity)
    const invoice = invoices.get(evidence.invoiceId)
    if (states.get(evidence.invoiceId) === 'ANULADA') continue
    if (!states.has(evidence.invoiceId) || !invoice || invoice.targetCents === null || invoice.targetCents <= 0
      || invoice.paymentState === 'PENDIENTE_COBRO_REVISION' || invoice.reasons.length || invoice.remainingCents === null
      || !invoice.paymentSources.includes(evidence.kind === 'direct' ? 'B4_DIRECTO' : 'B4_REMESA')) { unknown++; continue }
    if (invoice.remainingCents <= 0) continue // Returned then re-collected is no longer open.
    items.push(item(`returned:${invoice.invoiceId}`, invoice.numFactura?.trim() || 'Factura sin número',
      `${invoice.cliente ?? 'Cliente sin identificar'}: hay un cargo bancario confirmado contra un cobro de esta factura y quedan ${euros(invoice.remainingCents)} por comprobar. Revísalo en Conciliar antes de reclamar: no afirmamos que exista deuda.`, BANK_HREF, 'red'))
  }
  const result = group(key,
    'Mostramos una alerta por factura con un cargo contra su cobro confirmado en Conciliar y un importe que sigue por comprobar. No contamos dos veces las copias ni los casos ya cobrados de nuevo o deshechos. Los cargos sin factura identificada no permiten asegurar el total.', items, unknown)
  if (source.data.legacyReturnsPresent) return unavailable(key,
    `${result.detail} Hay registros antiguos de devoluciones que no podemos comprobar con estos datos, incluido si se cobraron después. Sólo mostramos los casos comprobados, sin un total global.`, result.items, result.truncated)
  return result
}

export function buildConfirmingAlerts(source: AlertSource<ConfirmingAlertSource>, now: Date): AlertGroup {
  const key = 'pending-confirming'
  if (!source.complete) return unavailable(key, 'No hemos podido revisar todas las liquidaciones de confirming. No podemos asegurar cuántas faltan por revisar.')
  const { day } = madridAlertCalendar(now)
  const latest = new Map<string, ConfirmingAlertSource['documents'][number]>()
  // Reader already selects latest per (confirming, liquidation key); id identifies
  // that latest evidence, not a loose confirming-line null or a matched name.
  for (const document of source.data.documents) latest.set(document.id, document)
  const items: BusinessAlert[] = []
  let unknown = source.data.withoutDocumentaryEvidence
  for (const document of latest.values()) {
    if (!validDay(document.day) || !Number.isSafeInteger(document.version) || document.version < 1
      || !['CUADRA', 'REQUIERE_REVISION_DOCUMENTAL'].includes(document.state)) { unknown++; continue }
    if (document.day > day || (document.hasCurrentSupport && document.state === 'CUADRA')) continue
    items.push(item(`confirming:${document.id}`, 'Liquidación confirming por revisar',
      `Liquidación de fecha ${document.day}: ${document.state === 'CUADRA' ? 'la última versión del documento no tiene un comprobante confirmado válido' : 'hay que revisar los documentos de la liquidación'}.${document.hasRevokedSupport ? ' Una confirmación anterior se anuló o se deshizo.' : ''} Revísala en Conciliar. Esto no significa que falte un cobro ni que haya deuda.`))
  }
  return group(key,
    'Comprobamos la última versión de cada liquidación documentada y si su confirmación sigue siendo válida. Las confirmaciones anuladas no sirven. Si faltan documentos fiables, no damos la liquidación por resuelta ni calculamos una deuda.', items, unknown)
}

/** Failure isolation: a rejected source never clears or disables other groups. */
export async function collectBusinessAlerts(now: Date, readers: BusinessAlertReaders, timeoutMs = SOURCE_READ_DEADLINE_MS): Promise<AlertGroup[]> {
  madridAlertCalendar(now)
  const safe = <T>(read: () => Promise<T>) => withReadDeadline(read, timeoutMs)
  const [recurring, bank, confirming] = await Promise.allSettled([
    safe(readers.recurring), safe(readers.bank), safe(readers.confirming),
  ])
  const build = <T>(key: AlertKey, result: PromiseSettledResult<T>, compute: (value: T) => AlertGroup) => {
    if (result.status !== 'fulfilled') return unavailable(key, 'No hemos podido comprobar estos datos de forma segura. No disponible no significa que no haya casos: revísalo en Finanzas.')
    try { return compute(result.value) } catch {
      return unavailable(key, 'Los datos disponibles no permiten completar la comprobación. No mostramos un total que podría ser incorrecto.')
    }
  }
  return [
    build('missing-invoice', recurring, value => buildRecurringInvoiceAlerts(value, now)),
    unavailable('wrong-customer', 'No tenemos una relación comprobada entre cada factura, su contrato y el cliente que lo firmó. Comparar nombres puede dar errores. Para detectar estos casos con seguridad, hace falta identificar el contrato y el cliente de la factura.'),
    build('missing-payment', bank, value => buildMissingPaymentAlerts(value, now)),
    build('returned-payment', bank, buildReturnedPaymentAlerts),
    build('pending-confirming', confirming, value => buildConfirmingAlerts(value, now)),
  ]
}

async function readRecurring(now: Date): Promise<AlertSource<RecurringInvoiceSource[]>> {
  const [{ prisma }, { Prisma }, { assertFinanceRuntimeReady }, { facturaEconomicaSQL }] = await Promise.all([
    import('@/lib/prisma'), import('@prisma/client'), import('@/lib/finanzas/finance-runtime-safety'), import('@/lib/finanzas/invoice-economic-filter'),
  ])
  await assertFinanceRuntimeReady()
  const calendar = madridAlertCalendar(now)
  return prisma.$transaction(async tx => {
    await assertFinanceRuntimeReady(tx)
    const rows = await tx.$queryRaw<RecurringInvoiceSource[]>(Prisma.sql`
      SELECT fr.id,fr.proveedor AS supplier,fr.cif AS "taxId",fr.num_factura AS number,
        fr.fecha::date::text AS day,fr.total::text AS total,fr.calidad::text AS quality,
        fr.copia_de_id AS "copyOfId",fr.estado::text AS state,fr.naturaleza_documento::text AS nature,
        fr.conflicto_identidad AS "identityConflict",fr.duplicado_externo AS "externalDuplicate",TRUE AS economic
      FROM facturas_recibidas fr
      WHERE fr.fecha::date >= CAST(${`${calendar.secondPreviousMonth}-01`} AS date)
        AND fr.fecha::date <= CAST(${calendar.day} AS date) AND ${facturaEconomicaSQL('fr')}
      ORDER BY fr.fecha ASC,fr.id ASC LIMIT ${SOURCE_LIMIT + 1}
    `)
    return { data: rows, complete: rows.length <= SOURCE_LIMIT }
  }, { isolationLevel: 'RepeatableRead', timeout: SOURCE_TRANSACTION_TIMEOUT_MS, maxWait: 1_000 })
}

async function readBank(): Promise<AlertSource<BankAlertSource>> {
  const [{ prisma }, { assertConciliarRuntime }, native] = await Promise.all([
    import('@/lib/prisma'), import('@/lib/finanzas/conciliar-runtime'), import('@/lib/finanzas/conciliar-bank-invoicing-db'),
  ])
  await assertConciliarRuntime()
  return prisma.$transaction(async tx => {
    // Same live runtime + same entire canonical FI/B4/B6 population as Conciliar.
    const sources = await native.readConciliarBankInvoicingSources(tx, {
      enabled: true, assertIsolatedStaging: async () => { await assertConciliarRuntime(tx) },
    })
    const population = native.calculateConciliarBankInvoicingSources(sources)
    const invoiceStates = await tx.facturaEmitida.findMany({
      select: { id: true, estado: true }, orderBy: { id: 'asc' }, take: 25_001,
    })
    const legacyReturns = await tx.devolucionRemesa.findMany({ select: { id: true }, take: 1 })
    const returns: ReturnEvidence[] = []
    for (const line of population.directB4Lines) {
      if (line.invoiceId && line.active && line.signedCents !== null && line.signedCents < 0) {
        returns.push({ invoiceId: line.invoiceId, linkId: line.lineId, kind: 'direct' })
      }
    }
    const assigned = new Set<string>()
    const remittanceLines = new Map(sources.remittanceLines.map(line => [`${line.remittanceId}:${line.lineId}`, line]))
    const remittanceMembers = new Map(sources.memberRows.map(member => [`${member.remittanceId}:${member.facturaISPId}`, member]))
    const receiptRemittances = new Set(sources.receiptRows.map(receipt => receipt.remittanceId))
    for (const refund of sources.refundRows) {
      const line = remittanceLines.get(`${refund.remittanceId}:${refund.linkId}`)
      if (!line || !refund.confirmed || !refund.confirmedByHuman || !refund.active || Number(refund.signedCents) >= 0) continue
      const member = remittanceMembers.get(`${refund.remittanceId}:${refund.facturaISPId}`)
      if (!member?.invoiceId || !refund.linkId) continue
      // A V1 receipt changes native attribution rules. Do not reinterpret its
      // negative lines with the historical B6 algorithm in this panel.
      if (receiptRemittances.has(refund.remittanceId)) continue
      assigned.add(refund.linkId)
      returns.push({ invoiceId: member.invoiceId, linkId: refund.linkId, kind: 'remittance' })
    }
    const unattributedReturns = sources.remittanceLines.filter(line => line.active && Number(line.signedCents) < 0 && !assigned.has(line.lineId)).length
    return { complete: invoiceStates.length < 25_001, data: {
      population, returns, unattributedReturns, legacyReturnsPresent: legacyReturns.length > 0,
      invoiceStates: invoiceStates.map(row => ({ id: row.id, state: row.estado })),
    } }
  }, { isolationLevel: 'RepeatableRead', timeout: SOURCE_TRANSACTION_TIMEOUT_MS, maxWait: 1_000 })
}

async function readConfirming(): Promise<AlertSource<ConfirmingAlertSource>> {
  const [{ prisma }, { Prisma }, { assertConciliarRuntime }] = await Promise.all([
    import('@/lib/prisma'), import('@prisma/client'), import('@/lib/finanzas/conciliar-runtime'),
  ])
  await assertConciliarRuntime()
  return prisma.$transaction(async tx => {
    await assertConciliarRuntime(tx)
    const documents = await tx.$queryRaw<ConfirmingAlertSource['documents']>(Prisma.sql`
      SELECT l.id::text AS id,l.confirming_id AS "confirmingId",l.version,
        l.fecha_liquidacion::date::text AS day,l.estado_documental::text AS state,
        EXISTS (
          SELECT 1 FROM soportes_liquidacion_confirming s
          JOIN operaciones_justificacion_b4 o ON o.id=s.operacion_b4_id
          JOIN estado_justificacion_movimientos e ON e.movimiento_id=s.movimiento_id
          WHERE s.liquidacion_id=l.id AND s.fuente_hash=l.fuente_hash
            AND s.estado::text='CONFIRMADO' AND o.estado::text='APLICADA' AND o.revertida_at IS NULL
            AND o.movimiento_id=s.movimiento_id AND e.estado::text='JUSTIFICADO'
            AND NOT EXISTS (SELECT 1 FROM revocaciones_soporte_liquidacion_confirming r WHERE r.soporte_id=s.id AND r.version_soporte=s.version)
        ) AS "hasCurrentSupport",
        EXISTS (
          SELECT 1 FROM soportes_liquidacion_confirming s
          JOIN operaciones_justificacion_b4 o ON o.id=s.operacion_b4_id
          WHERE s.liquidacion_id=l.id AND (o.revertida_at IS NOT NULL OR EXISTS (
            SELECT 1 FROM revocaciones_soporte_liquidacion_confirming r WHERE r.soporte_id=s.id AND r.version_soporte=s.version
          ))
        ) AS "hasRevokedSupport"
      FROM liquidaciones_confirming_documentales l
      JOIN facturas_recibidas fr ON fr.id=l.confirming_id
      WHERE fr.calidad::text='VALIDA' AND fr.copia_de_id IS NULL AND fr.estado::text<>'RECHAZADA'
        AND NOT fr.conflicto_identidad AND NOT fr.duplicado_externo
        AND NOT EXISTS (SELECT 1 FROM liquidaciones_confirming_documentales newer
          WHERE newer.confirming_id=l.confirming_id AND newer.liquidacion_key=l.liquidacion_key AND newer.version>l.version)
      ORDER BY l.confirming_id,l.liquidacion_key,l.id LIMIT ${SOURCE_LIMIT + 1}
    `)
    // Same exact B1/C9 folder fence as invoice-economic-filter.ts. Legacy C9
    // sources may still have the default invoice nature and no confirming lines.
    const legacyFolder = '%3. Confirming Draxton 2026%'
    const unknown = await tx.$queryRaw<{ count: bigint }[]>(Prisma.sql`
      SELECT COUNT(*) AS count FROM facturas_recibidas fr
      WHERE fr.calidad::text='VALIDA' AND fr.copia_de_id IS NULL AND fr.estado::text<>'RECHAZADA'
        AND (fr.naturaleza_documento::text='SOPORTE_CONFIRMING_CLIENTE'
          OR EXISTS (SELECT 1 FROM confirming_lineas cl WHERE cl.confirming_id=fr.id)
          OR COALESCE(fr.carpeta_origen,'') ILIKE ${legacyFolder}
          OR COALESCE(fr.archivo_onedrive,'') ILIKE ${legacyFolder}
          OR COALESCE(fr.onedrive_ruta_actual,'') ILIKE ${legacyFolder}
          OR EXISTS (SELECT 1 FROM historial_ubicaciones_facturas_recibidas h WHERE h.factura_id=fr.id
            AND (h.anterior::text ILIKE ${legacyFolder} OR h.actual::text ILIKE ${legacyFolder})))
        AND NOT EXISTS (SELECT 1 FROM liquidaciones_confirming_documentales l WHERE l.confirming_id=fr.id)
      LIMIT 1
    `)
    const count = unknown[0] ? Number(unknown[0].count) : NaN
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('ESTADO_PANEL_CONFIRMING_COUNT_INVALIDO')
    return { complete: documents.length <= SOURCE_LIMIT, data: { documents, withoutDocumentaryEvidence: count } }
  }, { isolationLevel: 'RepeatableRead', timeout: SOURCE_TRANSACTION_TIMEOUT_MS, maxWait: 1_000 })
}

export async function readBusinessAlerts(now = new Date()): Promise<AlertGroup[]> {
  return collectBusinessAlerts(now, {
    recurring: () => readRecurring(now), bank: readBank, confirming: readConfirming,
  })
}
