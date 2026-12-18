import { exactSourceCents } from './bank-invoicing-core'
import type { BankCoverage } from './bank-invoicing-core'
import type { BuiltPaidInvoicesReport } from './paid-invoices-report'
import { sumConfirmingPaidNominalByLiquidationDate, type ConfirmingPaidInvoiceRead } from './confirming-paid-evidence'
import { isCivilDay } from './confirming-liquidation-core'

export interface DraxtonFiscalInvoice {
  id: string; numero: string; fecha: string; cliente: string;
  baseText: string; ivaText: string; totalText: string; estadoFiscal: string
  /** Fecha explícita de FacturaEmitida; ausente en fixtures anteriores. Nunca se estima. */
  fechaVencimiento?: string | null
}
type Bucket = { facturas: number; base: number; total: number; cobrado: number; pendiente: number }
export interface DraxtonFinanceResult {
  year: number
  resumen: { totalFacturas: number; totalBase: number; totalTotal: number; totalCobrado: number; totalPendiente: number; cobradas: number; pendientes: number; revision: number; devueltas: number }
  porMes: (Bucket & { mes: string })[]
  porSociedad: (Bucket & { codigo: string; nombre: string })[]
  /** Los campos nuevos son opcionales para DTO/fixtures legacy; el constructor siempre los emite. */
  detalle: { id: string; numero: string; fecha: string; sociedad: string; base: number; iva: number; total: number; cobrado: number; pendiente: number; situacion: string; estadoFiscal: string; fechaCobro: string | null; fechaPagoPrevista?: string | null; estadoLiquidacion?: string | null; origenes: string[]; liquidaciones: string[]; liquidacionReferencias: { id: string; confirmingId: string; version: number }[]; contractReferences: string[]; faltaLiquidacion: boolean }[]
  confirming: { cobertura: ConfirmingPaidInvoiceRead['coverage']; facturas: number; nominal: number; faltan: number; aunNoVence?: number; fechaPagoSinConfirmar?: number; aviso: string | null; porFechaLiquidacion: { fechaLiquidacionISO: string; nominal: number; facturas: number }[]; composicionRepetida: number }
  bancoActualizadoHasta: string | null
  criterio: 'MISMO_INFORME_FACTURAS_COBRADAS'
}
const newBucket = (): Bucket => ({ facturas: 0, base: 0, total: 0, cobrado: 0, pendiente: 0 })
function money(text: string): number {
  const n = exactSourceCents(text)
  if (n === null) throw new Error('DRAXTON_FISCAL_AMOUNT_UNVERIFIED')
  return n
}
function add(bucket: Bucket, row: { base: number; total: number; cobrado: number; pendiente: number }) {
  bucket.facturas++
  for (const field of ['base', 'total', 'cobrado', 'pendiente'] as const) {
    bucket[field] += row[field]
    if (!Number.isSafeInteger(bucket[field])) throw new Error('DRAXTON_AMOUNT_OVERFLOW')
  }
}
function euros(bucket: Bucket): Bucket {
  return { ...bucket, base: bucket.base / 100, total: bucket.total / 100, cobrado: bucket.cobrado / 100, pendiente: bucket.pendiente / 100 }
}
function madridDay(asOf: Date | string): string {
  // Un string es un día civil ya fijado; un Date es un instante convertido a Madrid.
  if (isCivilDay(asOf)) return asOf
  if (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime())) throw new Error('DRAXTON_AS_OF_INVALID')
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(asOf)
  const part = (type: string) => parts.find(x => x.type === type)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}
/** Sin un segundo clasificador. Cobro nominal firmado, una vez por factura;
 * meses por emisión, C11 por liquidación sólo como desglose informativo.
 * Sin confirmar NO significa deuda confirmada. Importes siempre en céntimos. */
export function buildDraxtonFinanceReport(year: number, report: BuiltPaidInvoicesReport, confirming: ConfirmingPaidInvoiceRead, fiscal: readonly DraxtonFiscalInvoice[], bank: BankCoverage, asOf: Date | string = new Date()): DraxtonFinanceResult {
  if (!Number.isInteger(year) || year < 2000 || year > 2099) throw new Error('DRAXTON_YEAR_INVALID')
  if (report.diagnostics.length || confirming.coverage !== 'AVAILABLE') throw new Error('DRAXTON_COVERAGE_UNVERIFIED')
  if (report.filters.grupo !== 'DRAXTON' || report.filters.fechaEmisionDesdeISO !== `${year}-01-01` || report.filters.fechaEmisionHastaISO !== `${year}-12-31`) throw new Error('DRAXTON_SCOPE_INVALID')
  const today = madridDay(asOf)
  const selected = [...report.items, ...report.pendingItems, ...report.reviewItems, ...report.returnedItems]
  const ids = new Set(selected.map(x => x.invoiceId))
  if (ids.size !== selected.length || fiscal.length !== ids.size || new Set(fiscal.map(x => x.id)).size !== fiscal.length || fiscal.some(x => !ids.has(x.id))) throw new Error('DRAXTON_POPULATION_MISMATCH')
  const selectedById = new Map(selected.map(x => [x.invoiceId, x]))
  const statusById = new Map<string, string>([
    ...report.items.map(x => [x.invoiceId, 'COBRADA'] as const),
    ...report.pendingItems.map(x => [x.invoiceId, 'SIN CONFIRMAR'] as const),
    ...report.reviewItems.map(x => [x.invoiceId, 'POR REVISAR'] as const),
    ...report.returnedItems.map(x => [x.invoiceId, 'DEVUELTA'] as const),
  ])
  const paidById = new Map(report.items.map(x => [x.invoiceId, x]))
  const proofs = confirming.invoices.filter(x => ids.has(x.invoiceId))
  if (new Set(proofs.map(x => x.invoiceId)).size !== proofs.length) throw new Error('DRAXTON_CONFIRMING_DUPLICATE')
  const proofById = new Map(proofs.map(x => [x.invoiceId, x]))
  const months = new Map<string, Bucket>(Array.from({ length: 12 }, (_, i) => [`${year}-${String(i + 1).padStart(2, '0')}`, newBucket()] as const))
  const societies = new Map<string, Bucket>()
  const total = newBucket()
  let faltan = 0, aunNoVence = 0, fechaPagoSinConfirmar = 0
  const detalle = fiscal.map(row => {
    const day = row.fecha.slice(0, 10)
    const date = new Date(`${day}T00:00:00.000Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !day.startsWith(`${year}-`) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day || selectedById.get(row.id)!.fechaEmisionISO.slice(0, 10) !== day) throw new Error('DRAXTON_DATE_INVALID')
    const base = money(row.baseText), iva = money(row.ivaText), nominal = money(row.totalText)
    if (selectedById.get(row.id)!.targetCents !== nominal) throw new Error('DRAXTON_FISCAL_NOMINAL_MISMATCH')
    const paid = paidById.get(row.id)
    const cobrado = paid?.paidDocumentaryCents ?? 0
    if (!Number.isSafeInteger(cobrado) || (paid && cobrado !== nominal)) throw new Error('DRAXTON_PAID_NOMINAL_MISMATCH')
    const numbers = { base, total: nominal, cobrado, pendiente: nominal - cobrado }
    if (!Number.isSafeInteger(numbers.pendiente)) throw new Error('DRAXTON_AMOUNT_OVERFLOW')
    const month = months.get(day.slice(0, 7))
    if (!month) throw new Error('DRAXTON_MONTH_INVALID')
    add(month, numbers); add(total, numbers)
    const society = row.cliente || 'Sociedad sin nombre'
    const bucket = societies.get(society) ?? newBucket()
    add(bucket, numbers); societies.set(society, bucket)
    const proof = proofById.get(row.id)
    // Las otras cobradas nativas no necesitan un C11: 60 sin C11 no son 60 faltantes.
    const sinLiquidacion = !paid && (!proof || proof.coverage !== 'PAID')
    const fechaPagoPrevista = isCivilDay(row.fechaVencimiento) ? row.fechaVencimiento : null
    const estadoLiquidacion = !sinLiquidacion ? null : !fechaPagoPrevista ? 'Fecha de pago sin confirmar' : fechaPagoPrevista > today ? 'Aún no vence' : 'Falta liquidación'
    const faltaLiquidacion = sinLiquidacion && fechaPagoPrevista !== null && fechaPagoPrevista <= today
    if (faltaLiquidacion) faltan++
    if (estadoLiquidacion === 'Aún no vence') aunNoVence++
    if (estadoLiquidacion === 'Fecha de pago sin confirmar') fechaPagoSinConfirmar++
    return { id: row.id, numero: row.numero, fecha: day, sociedad: society, base: base / 100, iva: iva / 100, total: nominal / 100,
      cobrado: cobrado / 100, pendiente: numbers.pendiente / 100, situacion: statusById.get(row.id)!, estadoFiscal: row.estadoFiscal,
      fechaCobro: paid?.paymentDateISO?.slice(0, 10) ?? null, fechaPagoPrevista, estadoLiquidacion, origenes: [...(paid?.paymentSources ?? [])],
      liquidaciones: proof?.liquidations.map(x => x.liquidationId) ?? [],
      liquidacionReferencias: proof?.liquidations.map(x => ({ id: x.liquidationId, confirmingId: x.confirmingId, version: x.version })) ?? [],
      contractReferences: [...(selectedById.get(row.id)!.contractReferences ?? [])], faltaLiquidacion }
  }).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.numero.localeCompare(b.numero))
  const liquidations = proofs.filter(x => paidById.get(x.invoiceId)?.paymentSources.includes('CONFIRMING'))
  if (report.items.some(x => x.paymentSources.includes('CONFIRMING') && (!proofById.get(x.invoiceId) || proofById.get(x.invoiceId)!.coverage !== 'PAID' || proofById.get(x.invoiceId)!.nominalCents !== x.targetCents))) throw new Error('DRAXTON_CONFIRMING_MISMATCH')
  const dated = sumConfirmingPaidNominalByLiquidationDate(liquidations)
  const nominal = dated.reduce((sum, row) => sum + BigInt(row.nominalCents), BigInt(0))
  if (!Number.isSafeInteger(Number(nominal))) throw new Error('DRAXTON_AMOUNT_OVERFLOW')
  const totals = euros(total)
  return { year, resumen: { totalFacturas: total.facturas, totalBase: totals.base, totalTotal: totals.total, totalCobrado: totals.cobrado, totalPendiente: totals.pendiente,
      cobradas: report.items.length, pendientes: report.pendingItems.length, revision: report.reviewItems.length, devueltas: report.returnedItems.length },
    porMes: [...months].map(([mes, bucket]) => ({ mes, ...euros(bucket) })),
    porSociedad: [...societies].sort(([a], [b]) => a.localeCompare(b)).map(([nombre, bucket]) => ({ codigo: nombre, nombre, ...euros(bucket) })),
    detalle, confirming: { cobertura: confirming.coverage, facturas: liquidations.length, nominal: Number(nominal) / 100, faltan,
      aunNoVence, fechaPagoSinConfirmar, aviso: faltan ? 'Falta liquidación' : null,
      porFechaLiquidacion: dated.map(x => ({ fechaLiquidacionISO: x.fechaLiquidacionISO, nominal: x.nominalCents / 100, facturas: x.invoiceCount })),
      composicionRepetida: liquidations.filter(x => x.reasonCodes.includes('CONFIRMING_CONCORDANT_DOCUMENTS')).length },
    bancoActualizadoHasta: bank.asOf?.slice(0, 10) ?? null, criterio: 'MISMO_INFORME_FACTURAS_COBRADAS' }
}
