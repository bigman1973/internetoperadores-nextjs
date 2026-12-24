import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { assertFinanceRuntimeReady } from '@/lib/finanzas/finance-runtime-safety'
import { readBankInvoicingPopulation } from '@/lib/finanzas/bank-invoicing-db'
import { readPaidInvoiceCollectionEvidence } from '@/lib/finanzas/paid-invoices-collection-db'
import { buildPaidInvoicesReport } from '@/lib/finanzas/paid-invoices-report'
import { facturaEconomicaWhere } from '@/lib/finanzas/invoice-economic-filter'
import { derivarOrdenBancarioPorSaldo } from '@/lib/finanzas/bank-order-by-balance'
import { addDays, groupCustomers, isoDay, knownSum, madridDay, moneyCents, weeklyForecast, type Receivable } from './core'
import { buildTreasuryReturns, directBankPaymentDate, type B6ReturnInput } from './returns'
import type { FlowCategory, Money, TreasuryAccount, TreasuryConfirming, TreasuryFlow, TreasurySnapshot } from './types'

const MAX = 25_000
function bounded(rows: readonly unknown[]): void {
  if (rows.length > MAX) throw new Error('TESORERIA_POBLACION_INCOMPLETA')
}
const taxId = (value: string | null | undefined) => value?.trim().toUpperCase().replace(/[\s.-]/g, '') || null
const normalized = (value: string | null | undefined) => value?.trim().toLocaleLowerCase('es-ES') || ''
type Settlement = { tipo: string; sourceId: string; documentos: number; objetivo: number | null; importe: string; valido: boolean }
type Legacy = { tipo: string; sourceId: string; importe: string }
type BankDate = { invoiceId: string; fecha: Date; importe: string }
type Balance = { id: string; cuentaId: string; fechaOperacion: Date; importe: number; saldo: number | null }

/** Query text is constant; no request input or interpolated identifiers. B4 proof is
 * the same active/applied/not-reverted/justified/exact physical closure as B7. */
const SETTLEMENTS_SQL = `WITH proof AS (
 SELECT d.id, d.importe_objetivo_centimos AS objetivo, d.factura_recibida_id, d.nomina_id, d.documento_aapp_id, d.pago_fraccionado_id,
   COALESCE(SUM(v.importe_centimos),0)::text AS importe,
   COALESCE(bool_and(v.id IS NULL OR (
     o.estado::text='APLICADA' AND o.revertida_at IS NULL AND e.estado::text='JUSTIFICADO'
     AND m.duplicado_de_id IS NULL AND sign(m.importe)=sign(v.importe_centimos)
     AND v.tipo_linea::text='DOCUMENTO'
     AND b4_importe_bancario_centimos(m.importe)=(SELECT SUM(x.importe_centimos) FROM vinculos_movimiento_documento x WHERE x.movimiento_id=m.id AND x.activo)
     AND NOT EXISTS(SELECT 1 FROM vinculos_movimiento_documento x LEFT JOIN operaciones_justificacion_b4 ox ON ox.id=x.operacion_creacion_id
       WHERE x.movimiento_id=m.id AND x.activo AND (ox.id IS NULL OR ox.estado::text<>'APLICADA' OR ox.revertida_at IS NOT NULL) LIMIT 1)
   )),false) AS valido
 FROM documentos_conciliables d
 LEFT JOIN vinculos_movimiento_documento v ON v.documento_conciliable_id=d.id AND v.activo
 LEFT JOIN movimientos_bancarios m ON m.id=v.movimiento_id
 LEFT JOIN operaciones_justificacion_b4 o ON o.id=v.operacion_creacion_id
 LEFT JOIN estado_justificacion_movimientos e ON e.movimiento_id=m.id
 WHERE d.activo AND (d.factura_recibida_id IS NOT NULL OR d.nomina_id IS NOT NULL OR d.documento_aapp_id IS NOT NULL OR d.pago_fraccionado_id IS NOT NULL)
 GROUP BY d.id
), sources AS (
 SELECT 'proveedores' AS tipo,factura_recibida_id AS "sourceId",objetivo,importe,valido FROM proof WHERE factura_recibida_id IS NOT NULL
 UNION ALL SELECT 'nominas',nomina_id,objetivo,importe,valido FROM proof WHERE nomina_id IS NOT NULL
 UNION ALL SELECT 'documento',documento_aapp_id::text,objetivo,importe,valido FROM proof WHERE documento_aapp_id IS NOT NULL
 UNION ALL SELECT 'cuota',pago_fraccionado_id::text,objetivo,importe,valido FROM proof WHERE pago_fraccionado_id IS NOT NULL
)
SELECT tipo,"sourceId",count(*)::int AS documentos,MIN(objetivo) AS objetivo,SUM(importe::bigint)::text AS importe,bool_and(valido) AS valido
FROM sources GROUP BY tipo,"sourceId" ORDER BY tipo,"sourceId" LIMIT 25001`
const LEGACY_SQL = `WITH sources AS (
 SELECT 'proveedores' AS tipo,m.factura_id AS "sourceId",m.importe FROM movimientos_bancarios m
 WHERE m.factura_id IS NOT NULL AND m.nomina_id IS NULL AND m.gasto_id IS NULL AND m.conciliado AND m.duplicado_de_id IS NULL AND m.importe<0
 AND NOT EXISTS(SELECT 1 FROM vinculos_movimiento_documento v WHERE v.movimiento_id=m.id AND v.activo LIMIT 1)
 UNION ALL SELECT 'nominas',m.nomina_id,m.importe FROM movimientos_bancarios m
 WHERE m.nomina_id IS NOT NULL AND m.factura_id IS NULL AND m.gasto_id IS NULL AND m.conciliado AND m.duplicado_de_id IS NULL AND m.importe<0
 AND NOT EXISTS(SELECT 1 FROM vinculos_movimiento_documento v WHERE v.movimiento_id=m.id AND v.activo LIMIT 1)
)
SELECT tipo,"sourceId",SUM(importe::numeric)::text AS importe FROM sources GROUP BY tipo,"sourceId" ORDER BY tipo,"sourceId" LIMIT 25001`
const BANK_DATES_SQL = `SELECT d.factura_emitida_id AS "invoiceId",m.fecha_operacion AS fecha,SUM(v.importe_centimos)::text AS importe
 FROM documentos_conciliables d JOIN vinculos_movimiento_documento v ON v.documento_conciliable_id=d.id
 JOIN movimientos_bancarios m ON m.id=v.movimiento_id JOIN operaciones_justificacion_b4 o ON o.id=v.operacion_creacion_id
 JOIN estado_justificacion_movimientos e ON e.movimiento_id=m.id
 WHERE d.activo AND v.activo AND v.importe_centimos>0 AND m.importe>0 AND m.duplicado_de_id IS NULL
 AND v.tipo_linea::text='DOCUMENTO' AND d.tipo::text='FACTURA_EMITIDA'
 AND d.importe_objetivo_centimos BETWEEN 1 AND 2147483647
 AND o.estado::text='APLICADA' AND o.revertida_at IS NULL AND e.estado::text='JUSTIFICADO' AND d.factura_emitida_id IS NOT NULL
 AND b4_importe_bancario_centimos(m.importe)=(SELECT SUM(x.importe_centimos) FROM vinculos_movimiento_documento x WHERE x.movimiento_id=m.id AND x.activo)
 AND 1<=(SELECT COUNT(*) FROM vinculos_movimiento_documento x WHERE x.movimiento_id=m.id AND x.activo AND x.tipo_linea::text='DOCUMENTO')
 AND NOT EXISTS(SELECT 1 FROM vinculos_movimiento_documento x LEFT JOIN operaciones_justificacion_b4 ox ON ox.id=x.operacion_creacion_id
   WHERE x.movimiento_id=m.id AND x.activo AND (ox.id IS NULL OR ox.estado::text<>'APLICADA' OR ox.revertida_at IS NOT NULL) LIMIT 1)
 GROUP BY d.factura_emitida_id,m.fecha_operacion ORDER BY d.factura_emitida_id,m.fecha_operacion LIMIT 25001`
/** Retain uncertain confirmed B6 records as null, but revalidate all live B4
 * provenance in the pure builder. Metadata/status alone never proves settlement. */
const B6_RETURNS_SQL = `SELECT a.id::text AS id,a.remesa_id AS "remittanceId",a.factura_isp_id AS "facturaISPId",
 a.movimiento_id AS "movementId",a.vinculo_id::text AS "linkId",a.importe_centimos AS "signedCents",
 (a.estado::text='CONFIRMADA') AS confirmed,(a.confirmada_por_id IS NOT NULL AND a.confirmada_at IS NOT NULL) AS "confirmedByHuman",
 f.remesa_id AS "sourceRemittanceId",f.nombre_completo AS cliente,f.numero_documento AS factura,m.fecha_operacion AS fecha,
 v.movimiento_id AS "linkedMovementId",v.importe_centimos AS "lineCents",v.tipo_linea::text AS "lineType",v.activo AS active,
 d.remesa_id AS "linkedRemittanceId",d.activo AS "documentActive",d.tipo::text AS "documentKind",
 (o.estado::text='APLICADA') AS "operationApplied",(o.revertida_at IS NOT NULL) AS "operationReverted",
 (e.estado::text='JUSTIFICADO') AS "movementJustified",m.duplicado_de_id AS "movementDuplicateOf",
 b4_importe_bancario_centimos(m.importe) AS "physicalBankCents",closure.sum_active::text AS "sumAllActiveCents",
 closure.document_count AS "activeDocumentLineCount",closure.all_active_lines_applied AS "allActiveLinesApplied"
 FROM asignaciones_devolucion_remesa_b6 a
 JOIN facturas f ON f.id=a.factura_isp_id
 LEFT JOIN vinculos_movimiento_documento v ON v.id=a.vinculo_id
 LEFT JOIN documentos_conciliables d ON d.id=v.documento_conciliable_id
 LEFT JOIN movimientos_bancarios m ON m.id=v.movimiento_id
 LEFT JOIN operaciones_justificacion_b4 o ON o.id=v.operacion_creacion_id
 LEFT JOIN estado_justificacion_movimientos e ON e.movimiento_id=v.movimiento_id
 LEFT JOIN LATERAL (
   SELECT COALESCE(SUM(x.importe_centimos),0)::bigint AS sum_active,
     COUNT(*) FILTER(WHERE x.tipo_linea::text='DOCUMENTO')::integer AS document_count,
     BOOL_AND(COALESCE(ox.estado::text='APLICADA' AND ox.revertida_at IS NULL,FALSE)) AS all_active_lines_applied
   FROM vinculos_movimiento_documento x LEFT JOIN operaciones_justificacion_b4 ox ON ox.id=x.operacion_creacion_id
   WHERE x.movimiento_id=v.movimiento_id AND x.activo
 ) closure ON TRUE
 WHERE a.estado::text='CONFIRMADA' ORDER BY a.id LIMIT 25001`
type B6ReturnRow = Omit<B6ReturnInput, 'sumAllActiveCents'> & { sumAllActiveCents: string | null }
const BALANCES_SQL = `WITH latest_balance_day AS (
 SELECT x.cuenta_id,MAX(x.fecha_operacion::date) AS day FROM movimientos_bancarios x
 WHERE x.duplicado_de_id IS NULL AND x.saldo IS NOT NULL GROUP BY x.cuenta_id
)
 SELECT m.id,m.cuenta_id AS "cuentaId",m.fecha_operacion AS "fechaOperacion",m.importe,m.saldo
 FROM movimientos_bancarios m JOIN latest_balance_day d ON d.cuenta_id=m.cuenta_id AND m.fecha_operacion::date=d.day
 WHERE m.duplicado_de_id IS NULL
 ORDER BY m.cuenta_id,m.fecha_operacion,m.id LIMIT 25001`

export async function readTreasurySnapshot(now = new Date()): Promise<TreasurySnapshot> {
  await assertFinanceRuntimeReady()
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`
    await assertFinanceRuntimeReady(tx)
    const today = madridDay(now)
    const [population, evidence, accounts, balances, metadata, fiscal, suppliers, payroll, taxes, installments, remittances, returns, settlements, legacy, bankDates, orphanIsp, b6Returns] = await Promise.all([
      readBankInvoicingPopulation(tx, { enabled: true, assertIsolatedStaging: () => assertFinanceRuntimeReady(tx) }),
      readPaidInvoiceCollectionEvidence(tx),
      tx.cuentaBancaria.findMany({ select: { id: true, banco: true, alias: true, iban: true, activa: true, fechaCorteExtracto: true }, orderBy: { id: 'asc' }, take: MAX + 1 }),
      tx.$queryRawUnsafe<Balance[]>(BALANCES_SQL),
      tx.facturaEmitida.findMany({ select: { id: true, cliente: true, cif: true, numFactura: true, fecha: true, fechaVencimiento: true, formaCobro: true, estado: true, facturaISPId: true, facturaISP: { select: { idCliente: true, remesaId: true } } }, orderBy: { id: 'asc' }, take: MAX + 1 }),
      tx.entidadFiscal.findMany({ where: { activo: true }, select: { nifCif: true, tipo: true, plazoVencimiento: true }, orderBy: { id: 'asc' }, take: MAX + 1 }),
      tx.facturaRecibida.findMany({ where: { AND: [facturaEconomicaWhere], duplicadoExterno: false, conflictoIdentidad: false, estado: { in: ['VALIDADA', 'CONTABILIZADA'] } }, select: { id: true, proveedor: true, cif: true, numFactura: true, fecha: true, fechaVencimiento: true, total: true }, orderBy: { id: 'asc' }, take: MAX + 1 }),
      tx.nomina.findMany({ select: { id: true, mes: true, anio: true, netoPercibir: true }, orderBy: { id: 'asc' }, take: MAX + 1 }),
      tx.documentoAAPP.findMany({ where: { organismo: { in: ['hacienda', 'seguridad_social', 'cnmc'] }, categoria: { in: ['iva', 'irpf', 'tasa_tgo', 'recargo'] }, estado: { notIn: ['pagado', 'resuelto', 'anulado'] } }, select: { id: true, titulo: true, organismo: true, importe: true, fechaLimite: true, _count: { select: { pagos: true } } }, orderBy: { id: 'asc' }, take: MAX + 1 }),
      tx.pagoFraccionado.findMany({ where: { estado: { in: ['pendiente', 'vencido'] } }, select: { id: true, documentoId: true, numeroCuota: true, importe: true, fechaVencimiento: true, documento: { select: { titulo: true, organismo: true } } }, orderBy: { id: 'asc' }, take: MAX + 1 }),
      tx.remesa.findMany({ select: { id: true, nombre: true, fecha: true, totalImporte: true, remesado: true, conciliacion: { select: { estado: true, pendienteAbonar: true, subRemesas: { select: { id: true, fechaVencimiento: true, importe: true, cobrado: true, movimientoBancarioId: true }, take: MAX + 1 } } } }, orderBy: { id: 'asc' }, take: MAX + 1 }),
      tx.devolucionRemesa.findMany({ select: { id: true, nombreCliente: true, numeroFactura: true, fechaDevolucion: true, motivoBanco: true, motivo: true, facturaId: true, movimientoBancarioId: true }, orderBy: { id: 'asc' }, take: MAX + 1 }),
      tx.$queryRawUnsafe<Settlement[]>(SETTLEMENTS_SQL), tx.$queryRawUnsafe<Legacy[]>(LEGACY_SQL), tx.$queryRawUnsafe<BankDate[]>(BANK_DATES_SQL),
      tx.factura.findMany({ where: { facturaEmitidaB4: null, totalPendiente: { gt: 0 }, situacion: { notIn: ['COBRADA', 'ANULADA'] } }, select: { id: true, idCliente: true, nombreCompleto: true, nifCif: true, numeroDocumento: true, totalPendiente: true, remesaId: true, situacion: true }, orderBy: { id: 'asc' }, take: MAX + 1 }),
      tx.$queryRawUnsafe<B6ReturnRow[]>(B6_RETURNS_SQL),
    ])
    for (const rows of [accounts, balances, metadata, fiscal, suppliers, payroll, taxes, installments, remittances, returns, settlements, legacy, bankDates, orphanIsp, b6Returns]) bounded(rows)
    for (const remittance of remittances) if (remittance.conciliacion) bounded(remittance.conciliacion.subRemesas)
    const avisos: string[] = []
    const flows: TreasuryFlow[] = []
    const receivables: Receivable[] = []
    const confirmed: TreasuryConfirming[] = []
    const byInvoice = new Map(metadata.map(row => [row.id, row]))
    const byFiscal = new Map<string, typeof fiscal>()
    for (const row of fiscal) {
      const key = taxId(row.nifCif)
      if (!key) continue
      const rows = byFiscal.get(key) ?? []
      rows.push(row)
      byFiscal.set(key, rows)
    }
    const entity = (cif: string | null) => { const rows = byFiscal.get(taxId(cif) ?? '') ?? []; return rows.length === 1 ? rows[0] : null }
    const due = (date: Date | null, issued: Date, cif: string | null) => {
      if (date) return isoDay(date)
      const term = entity(cif)?.plazoVencimiento
      const issue = isoDay(issued)
      return issue && Number.isInteger(term) && term! >= 0 && term! <= 365 ? addDays(issue, term!) : null
    }
    const customerId = (cif: string | null, name: string, ispClient?: number) => taxId(cif) ? `fiscal:${taxId(cif)}` : ispClient ? `isp:${ispClient}` : `nombre:${normalized(name)}`
    const evidenceMap = new Map(evidence.map(row => [row.invoiceId, row]))
    const datedByInvoice = new Map<string, BankDate[]>()
    for (const row of bankDates) {
      const rows = datedByInvoice.get(row.invoiceId) ?? []
      rows.push(row)
      datedByInvoice.set(row.invoiceId, rows)
    }
    const report = buildPaidInvoicesReport(population, { fechaEmisionDesdeISO: '1900-01-01', fechaEmisionHastaISO: addDays(today, 89) }, evidence)
    const native = new Map(population.invoices.map(row => [row.invoiceId, row]))
    const paymentDate = (id: string) => {
      const collectionDate = evidenceMap.get(id)?.paymentDateISO ?? null
      const directDate = directBankPaymentDate(native.get(id), datedByInvoice.get(id) ?? [], today)
      return [collectionDate, directDate].filter((date): date is string => !!date && date <= today).sort().at(-1) ?? null
    }
    for (const paid of report.items) {
      const meta = byInvoice.get(paid.invoiceId)
      if (!meta) continue
      receivables.push({ id: paid.invoiceId, clienteId: customerId(meta.cif, meta.cliente, meta.facturaISP?.idCliente), cliente: meta.cliente, pendienteCentimos: 0, fechaVencimiento: null, ultimaFechaPago: paymentDate(paid.invoiceId), impagada: false })
    }
    const remittancesCovered = new Set<number>()
    // A dated bank tranche is scheduled once only when its whole uncollected
    // amount agrees with the exact canonical pending member population. Never
    // distribute a tranche by proportion/name or use its gross after a partial payment.
    const pendingByRemittance = new Map<number, number>()
    for (const item of report.pendingItems) {
      const remesaId = byInvoice.get(item.invoiceId)?.facturaISP?.remesaId
      if (remesaId && item.remainingCents !== null) pendingByRemittance.set(remesaId, (pendingByRemittance.get(remesaId) ?? 0) + item.remainingCents)
    }
    const uncertainRemittances = new Set<number>()
    for (const item of [...report.reviewItems, ...report.returnedItems]) {
      const id = byInvoice.get(item.invoiceId)?.facturaISP?.remesaId
      if (id) uncertainRemittances.add(id)
    }
    for (const item of orphanIsp) if (item.remesaId) uncertainRemittances.add(item.remesaId)
    for (const remittance of remittances) {
      const subs = remittance.conciliacion?.subRemesas ?? []
      const outstanding = subs.filter(row => !row.cobrado && !row.movimientoBancarioId)
      const scheduledAmount = knownSum(outstanding.map(row => moneyCents(row.importe)))
      if (!outstanding.length || uncertainRemittances.has(remittance.id) || scheduledAmount === null || scheduledAmount !== pendingByRemittance.get(remittance.id)) continue
      remittancesCovered.add(remittance.id)
      for (const sub of outstanding) flows.push({ id: `remesa:${sub.id}`, categoria: 'remesas', sentido: 'entrada', fecha: isoDay(sub.fechaVencimiento), importeCentimos: moneyCents(sub.importe), referencia: remittance.nombre, tercero: 'Clientes de la remesa', nota: 'Vencimiento de subremesa registrado y pendiente concordante; no equivale a cobro confirmado.' })
    }
    for (const row of [...report.pendingItems, ...report.returnedItems]) {
      const meta = byInvoice.get(row.invoiceId)
      if (!meta || meta.estado === 'ANULADA') continue
      const calculation = native.get(row.invoiceId)
      // returnedItems uses full nominal for exclusion from the paid report; it
      // is NOT a partial-refund settlement. Only native B7 can certify its residual.
      const pending = row.reasonCode !== 'RETURNED' ? row.remainingCents
        : calculation?.paymentState !== 'PENDIENTE_COBRO_REVISION' && calculation?.paymentSources.includes('B4_REMESA') ? calculation.remainingCents : null
      if (pending === null || pending === undefined) {
        flows.push({ id: `revision:${row.invoiceId}`, categoria: 'otrosCobros', sentido: 'entrada', fecha: null, importeCentimos: null, referencia: meta.numFactura, tercero: meta.cliente, nota: 'Devolución registrada: el importe pendiente exacto requiere revisión; no se suma todo el nominal.' })
        continue
      }
      if (pending <= 0) continue
      const date = due(meta.fechaVencimiento, meta.fecha, meta.cif)
      receivables.push({ id: row.invoiceId, clienteId: customerId(meta.cif, meta.cliente, meta.facturaISP?.idCliente), cliente: meta.cliente, pendienteCentimos: pending, fechaVencimiento: date, ultimaFechaPago: paymentDate(row.invoiceId), impagada: row.reasonCode === 'RETURNED' || meta.estado === 'IMPAGADA' })
      const proof = evidenceMap.get(row.invoiceId)
      const confirming = normalized(meta.formaCobro) === 'confirming' && proof?.draxton === true
      const category: FlowCategory = confirming ? 'confirming' : entity(meta.cif)?.tipo === 'AAPP' ? 'administraciones' : normalized(meta.formaCobro) === 'transferencia' ? 'transferencias' : normalized(meta.formaCobro) === 'remesa' || meta.facturaISP?.remesaId ? 'remesas' : 'otrosCobros'
      if (confirming) confirmed.push({ id: row.invoiceId, referencia: meta.numFactura, cliente: meta.cliente, fecha: date, importeCentimos: pending, nota: date ? 'Nominal pendiente según factura; no se descuentan comisiones no documentadas.' : 'Sin fecha o plazo de vencimiento registrado.' })
      if (meta.facturaISP?.remesaId && remittancesCovered.has(meta.facturaISP.remesaId) && row.reasonCode !== 'RETURNED') continue
      flows.push({ id: `emitida:${row.invoiceId}`, categoria: category, sentido: 'entrada', fecha: row.reasonCode === 'RETURNED' ? null : date, importeCentimos: pending, referencia: meta.numFactura, tercero: meta.cliente, nota: row.reasonCode === 'RETURNED' ? 'Devuelto pendiente: sin nueva fecha de recobro; fuera de las semanas.' : null })
    }
    if (report.reviewItems.length) avisos.push(`${report.reviewItems.length} facturas requieren revisar el cobro. Su pendiente es «sin dato» y no se suma como deuda ni entrada prevista.`)
    if (report.diagnostics.length) avisos.push(`${report.diagnostics.length} avisos de fuentes requieren revisión; no se cuentan como facturas adicionales ni permiten publicar totales completos.`)
    for (const row of report.reviewItems) {
      const meta = byInvoice.get(row.invoiceId)
      if (!meta || meta.estado === 'ANULADA') continue
      if (normalized(meta.formaCobro) === 'confirming' && evidenceMap.get(row.invoiceId)?.draxton) confirmed.push({ id: row.invoiceId, referencia: meta.numFactura, cliente: meta.cliente, fecha: due(meta.fechaVencimiento, meta.fecha, meta.cif), importeCentimos: null, nota: 'El cobro requiere revisión: importe pendiente sin dato.' })
    }
    if (orphanIsp.length) avisos.push(`${orphanIsp.length} facturas ISP no tienen una proyección financiera vinculada. Su estado importado no acredita deuda bancaria: pendiente verificable «sin dato», fuera de los totales conocidos.`)
    for (const row of orphanIsp) {
      flows.push({ id: `isp:${row.id}`, categoria: row.remesaId ? 'remesas' : 'otrosCobros', sentido: 'entrada', fecha: null, importeCentimos: null, referencia: row.numeroDocumento, tercero: row.nombreCompleto, nota: 'Declaración ISP sin proyección financiera vinculada ni vencimiento: requiere revisión. No se suma a deuda conocida ni a las semanas.' })
    }
    const settlementMap = new Map(settlements.map(row => [`${row.tipo}:${row.sourceId}`, row]))
    const legacyMap = new Map(legacy.map(row => [`${row.tipo}:${row.sourceId}`, row]))
    function remaining(kind: string, id: string, total: unknown): Money {
      const target = moneyCents(total)
      if (target === null || target < 0) return null
      const key = `${kind}:${id}`
      const proof = settlementMap.get(key)
      if (proof && (!proof.valido || proof.documentos !== 1 || proof.objetivo !== -target || !Number.isSafeInteger(Number(proof.importe)))) return null
      const old = legacyMap.get(key)
      const legacyPaid = old ? moneyCents(old.importe) : 0
      if (legacyPaid === null) return null
      const result = target + (proof ? Number(proof.importe) : 0) + legacyPaid
      return Number.isSafeInteger(result) && result >= 0 && result <= target ? result : null
    }
    const supplierCredits = suppliers.filter(row => (moneyCents(row.total) ?? 0) < 0).length
    if (supplierCredits) avisos.push(`${supplierCredits} abonos de proveedores no tienen una devolución de dinero programada; no se convierten en una entrada ni se compensan automáticamente con otras facturas.`)
    for (const row of suppliers) {
      if ((moneyCents(row.total) ?? 0) < 0) continue
      const amount = remaining('proveedores', row.id, row.total)
      if (amount === 0) continue
      flows.push({ id: `proveedor:${row.id}`, categoria: 'proveedores', sentido: 'salida', fecha: due(row.fechaVencimiento, row.fecha, row.cif), importeCentimos: amount, referencia: row.numFactura || 'Factura sin número', tercero: row.proveedor, nota: amount === null ? 'La conciliación requiere revisión: pendiente sin dato.' : 'Pendiente según facturas válidas y pagos conciliados. No se repiten facturas futuras no recibidas.' })
    }
    for (const row of payroll) {
      const amount = remaining('nominas', row.id, row.netoPercibir)
      if (amount === 0) continue
      flows.push({ id: `nomina:${row.id}`, categoria: 'nominas', sentido: 'salida', fecha: null, importeCentimos: amount, referencia: `Nómina ${String(row.mes).padStart(2, '0')}/${row.anio}`, tercero: 'Equipo', nota: 'El mes de nómina no fija un día de pago. Sin fecha registrada: no se asigna a una semana ni se repiten nóminas futuras.' })
    }
    for (const row of taxes) {
      if (row._count.pagos) continue // Instalments replace the parent obligation, never both.
      const amount = remaining('documento', String(row.id), row.importe)
      if (amount === 0) continue
      flows.push({ id: `impuesto:${row.id}`, categoria: 'impuestos', sentido: 'salida', fecha: isoDay(row.fechaLimite), importeCentimos: amount, referencia: row.titulo, tercero: row.organismo, nota: 'Obligación registrada, no una estimación fiscal.' })
    }
    for (const row of installments) {
      const amount = remaining('cuota', String(row.id), row.importe)
      if (amount === 0) continue
      flows.push({ id: `cuota:${row.id}`, categoria: 'impuestos', sentido: 'salida', fecha: isoDay(row.fechaVencimiento), importeCentimos: amount, referencia: `${row.documento.titulo} · cuota ${row.numeroCuota}`, tercero: row.documento.organismo, nota: 'La cuota sustituye al total del documento para evitar duplicarlo.' })
    }
    const devoluciones = buildTreasuryReturns(population.invoices, returns, b6Returns.map(row => ({
      ...row, sumAllActiveCents: row.sumAllActiveCents !== null && /^-?\d+$/.test(row.sumAllActiveCents)
        && Number.isSafeInteger(Number(row.sumAllActiveCents)) ? Number(row.sumAllActiveCents) : null,
    })))
    const unknownReturns = devoluciones.filter(row => row.pendienteCentimos === null).length
    if (unknownReturns) avisos.push(`${unknownReturns} devoluciones tienen pendiente sin dato; no se usa el nominal ni importeCobrado editable.`)
    const balancesByAccount = new Map<string, Balance[]>()
    for (const row of balances) {
      const rows = balancesByAccount.get(row.cuentaId) ?? []
      rows.push(row)
      balancesByAccount.set(row.cuentaId, rows)
    }
    const cuentas: TreasuryAccount[] = accounts.map(row => {
      const movements = balancesByAccount.get(row.id) ?? []
      const order = derivarOrdenBancarioPorSaldo(movements, null)
      const ordered = movements.map((movement, index) => ({ ...movement, order: order[index] })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      const ambiguous = movements.length > 1 && order.some(value => value === null || value === undefined)
      const last = ambiguous ? null : ordered.at(-1)
      if (ambiguous) avisos.push(`${row.alias || row.banco}: el último día de extracto tiene orden ambiguo. Saldo: sin dato.`)
      return { id: row.id, nombre: row.alias ? `${row.banco} · ${row.alias}` : row.banco, terminacion: row.iban.slice(-4), activa: row.activa, saldoCentimos: last ? moneyCents(last.saldo) : null, fechaSaldo: last ? isoDay(last.fechaOperacion) : null, fechaExtracto: isoDay(row.fechaCorteExtracto), origen: last ? 'Saldo del extracto cargado' : null }
    })
    avisos.push('Los saldos son los últimos conocidos en extractos, no el saldo bancario en tiempo real. No se suman a la previsión como si correspondieran a hoy.')
    avisos.push('No se suponen plazos de 30 o 60 días: se usan el vencimiento de la factura o el plazo registrado de una entidad fiscal identificada de forma única por NIF.')
    avisos.push('No se extrapolan movimientos recurrentes, nóminas ni impuestos. Los importes sin fecha y los vencidos sin nueva fecha quedan fuera de las semanas.')
    return { generadoEn: now.toISOString(), desde: today, hasta: addDays(today, 89), cuentas, saldoConocidoCentimos: knownSum(cuentas.filter(row => row.saldoCentimos !== null).map(row => row.saldoCentimos)), cuentasSinSaldo: cuentas.filter(row => row.saldoCentimos === null).length, clientes: groupCustomers(receivables, today), devoluciones, confirming: confirmed.filter(row => !row.fecha || row.fecha >= today).sort((a, b) => (a.fecha || '9999').localeCompare(b.fecha || '9999')), ...weeklyForecast(flows, today), avisos }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 10_000, timeout: 60_000 })
}
