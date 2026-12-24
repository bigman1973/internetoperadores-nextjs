import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'

/**
 * R2 M2 CPU — propuesta de test, no cambio de runtime.
 * Copiar a tests/r2-cpu.synthetic.test.ts y, DESPUÉS de aplicar el runtime,
 * ejecutar desde la raíz: pnpm exec tsx --test tests/r2-cpu.synthetic.test.ts
 * El archivo también resuelve las dependencias desde cwd si se mantiene externo.
 * Base: bytes locales capturados en staging HEAD indicado 109fea; sin usar Git.
 * No importa auth/Prisma real, no ejecuta SQL/red/build ni usa JWT/cookies/env.
 * Los SQL se entregan únicamente a mocks. No hay afirmación de latencia global.
 */
const ROOT = process.cwd()
const localRequire = createRequire(resolve(ROOT, 'package.json'))
const ts = localRequire('typescript') as typeof import('typescript')
const TREASURY_PATH = 'lib/tesoreria/db.ts'
const CONFIRMING_PATH = 'lib/finanzas/confirming-paid-evidence.ts'
const SHA_TREASURY = 'f2dcb75f8db4715f9f2f36d78b2c2bfa61d8cd0623afc722eb73e62462ec8801'
const SHA_CONFIRMING = '86728d5762deec0fa8daaeff0701041fca7a8e69ea62f64c3a93372d6c99e473'
const BASE_TREASURY: string = "import { Prisma } from '@prisma/client'\nimport prisma from '@/lib/prisma'\nimport { assertFinanceRuntimeReady } from '@/lib/finanzas/finance-runtime-safety'\nimport { readBankInvoicingPopulation } from '@/lib/finanzas/bank-invoicing-db'\nimport { readPaidInvoiceCollectionEvidence } from '@/lib/finanzas/paid-invoices-collection-db'\nimport { buildPaidInvoicesReport } from '@/lib/finanzas/paid-invoices-report'\nimport { facturaEconomicaWhere } from '@/lib/finanzas/invoice-economic-filter'\nimport { derivarOrdenBancarioPorSaldo } from '@/lib/finanzas/bank-order-by-balance'\nimport { addDays, groupCustomers, isoDay, knownSum, madridDay, moneyCents, weeklyForecast, type Receivable } from './core'\nimport { buildTreasuryReturns, directBankPaymentDate, type B6ReturnInput } from './returns'\nimport type { FlowCategory, Money, TreasuryAccount, TreasuryConfirming, TreasuryFlow, TreasurySnapshot } from './types'\n\nconst MAX = 25_000\nfunction bounded(rows: readonly unknown[]): void {\n  if (rows.length > MAX) throw new Error('TESORERIA_POBLACION_INCOMPLETA')\n}\nconst taxId = (value: string | null | undefined) => value?.trim().toUpperCase().replace(/[\\s.-]/g, '') || null\nconst normalized = (value: string | null | undefined) => value?.trim().toLocaleLowerCase('es-ES') || ''\ntype Settlement = { tipo: string; sourceId: string; documentos: number; objetivo: number | null; importe: string; valido: boolean }\ntype Legacy = { tipo: string; sourceId: string; importe: string }\ntype BankDate = { invoiceId: string; fecha: Date; importe: string }\ntype Balance = { id: string; cuentaId: string; fechaOperacion: Date; importe: number; saldo: number | null }\n\n/** Query text is constant; no request input or interpolated identifiers. B4 proof is\n * the same active/applied/not-reverted/justified/exact physical closure as B7. */\nconst SETTLEMENTS_SQL = `WITH proof AS (\n SELECT d.id, d.importe_objetivo_centimos AS objetivo, d.factura_recibida_id, d.nomina_id, d.documento_aapp_id, d.pago_fraccionado_id,\n   COALESCE(SUM(v.importe_centimos),0)::text AS importe,\n   COALESCE(bool_and(v.id IS NULL OR (\n     o.estado::text='APLICADA' AND o.revertida_at IS NULL AND e.estado::text='JUSTIFICADO'\n     AND m.duplicado_de_id IS NULL AND sign(m.importe)=sign(v.importe_centimos)\n     AND v.tipo_linea::text='DOCUMENTO'\n     AND b4_importe_bancario_centimos(m.importe)=(SELECT SUM(x.importe_centimos) FROM vinculos_movimiento_documento x WHERE x.movimiento_id=m.id AND x.activo)\n     AND NOT EXISTS(SELECT 1 FROM vinculos_movimiento_documento x LEFT JOIN operaciones_justificacion_b4 ox ON ox.id=x.operacion_creacion_id\n       WHERE x.movimiento_id=m.id AND x.activo AND (ox.id IS NULL OR ox.estado::text<>'APLICADA' OR ox.revertida_at IS NOT NULL) LIMIT 1)\n   )),false) AS valido\n FROM documentos_conciliables d\n LEFT JOIN vinculos_movimiento_documento v ON v.documento_conciliable_id=d.id AND v.activo\n LEFT JOIN movimientos_bancarios m ON m.id=v.movimiento_id\n LEFT JOIN operaciones_justificacion_b4 o ON o.id=v.operacion_creacion_id\n LEFT JOIN estado_justificacion_movimientos e ON e.movimiento_id=m.id\n WHERE d.activo AND (d.factura_recibida_id IS NOT NULL OR d.nomina_id IS NOT NULL OR d.documento_aapp_id IS NOT NULL OR d.pago_fraccionado_id IS NOT NULL)\n GROUP BY d.id\n), sources AS (\n SELECT 'proveedores' AS tipo,factura_recibida_id AS \"sourceId\",objetivo,importe,valido FROM proof WHERE factura_recibida_id IS NOT NULL\n UNION ALL SELECT 'nominas',nomina_id,objetivo,importe,valido FROM proof WHERE nomina_id IS NOT NULL\n UNION ALL SELECT 'documento',documento_aapp_id::text,objetivo,importe,valido FROM proof WHERE documento_aapp_id IS NOT NULL\n UNION ALL SELECT 'cuota',pago_fraccionado_id::text,objetivo,importe,valido FROM proof WHERE pago_fraccionado_id IS NOT NULL\n)\nSELECT tipo,\"sourceId\",count(*)::int AS documentos,MIN(objetivo) AS objetivo,SUM(importe::bigint)::text AS importe,bool_and(valido) AS valido\nFROM sources GROUP BY tipo,\"sourceId\" ORDER BY tipo,\"sourceId\" LIMIT 25001`\nconst LEGACY_SQL = `WITH sources AS (\n SELECT 'proveedores' AS tipo,m.factura_id AS \"sourceId\",m.importe FROM movimientos_bancarios m\n WHERE m.factura_id IS NOT NULL AND m.nomina_id IS NULL AND m.gasto_id IS NULL AND m.conciliado AND m.duplicado_de_id IS NULL AND m.importe<0\n AND NOT EXISTS(SELECT 1 FROM vinculos_movimiento_documento v WHERE v.movimiento_id=m.id AND v.activo LIMIT 1)\n UNION ALL SELECT 'nominas',m.nomina_id,m.importe FROM movimientos_bancarios m\n WHERE m.nomina_id IS NOT NULL AND m.factura_id IS NULL AND m.gasto_id IS NULL AND m.conciliado AND m.duplicado_de_id IS NULL AND m.importe<0\n AND NOT EXISTS(SELECT 1 FROM vinculos_movimiento_documento v WHERE v.movimiento_id=m.id AND v.activo LIMIT 1)\n)\nSELECT tipo,\"sourceId\",SUM(importe::numeric)::text AS importe FROM sources GROUP BY tipo,\"sourceId\" ORDER BY tipo,\"sourceId\" LIMIT 25001`\nconst BANK_DATES_SQL = `SELECT d.factura_emitida_id AS \"invoiceId\",m.fecha_operacion AS fecha,SUM(v.importe_centimos)::text AS importe\n FROM documentos_conciliables d JOIN vinculos_movimiento_documento v ON v.documento_conciliable_id=d.id\n JOIN movimientos_bancarios m ON m.id=v.movimiento_id JOIN operaciones_justificacion_b4 o ON o.id=v.operacion_creacion_id\n JOIN estado_justificacion_movimientos e ON e.movimiento_id=m.id\n WHERE d.activo AND v.activo AND v.importe_centimos>0 AND m.importe>0 AND m.duplicado_de_id IS NULL\n AND v.tipo_linea::text='DOCUMENTO' AND d.tipo::text='FACTURA_EMITIDA'\n AND d.importe_objetivo_centimos BETWEEN 1 AND 2147483647\n AND o.estado::text='APLICADA' AND o.revertida_at IS NULL AND e.estado::text='JUSTIFICADO' AND d.factura_emitida_id IS NOT NULL\n AND b4_importe_bancario_centimos(m.importe)=(SELECT SUM(x.importe_centimos) FROM vinculos_movimiento_documento x WHERE x.movimiento_id=m.id AND x.activo)\n AND 1<=(SELECT COUNT(*) FROM vinculos_movimiento_documento x WHERE x.movimiento_id=m.id AND x.activo AND x.tipo_linea::text='DOCUMENTO')\n AND NOT EXISTS(SELECT 1 FROM vinculos_movimiento_documento x LEFT JOIN operaciones_justificacion_b4 ox ON ox.id=x.operacion_creacion_id\n   WHERE x.movimiento_id=m.id AND x.activo AND (ox.id IS NULL OR ox.estado::text<>'APLICADA' OR ox.revertida_at IS NOT NULL) LIMIT 1)\n GROUP BY d.factura_emitida_id,m.fecha_operacion ORDER BY d.factura_emitida_id,m.fecha_operacion LIMIT 25001`\n/** Retain uncertain confirmed B6 records as null, but revalidate all live B4\n * provenance in the pure builder. Metadata/status alone never proves settlement. */\nconst B6_RETURNS_SQL = `SELECT a.id::text AS id,a.remesa_id AS \"remittanceId\",a.factura_isp_id AS \"facturaISPId\",\n a.movimiento_id AS \"movementId\",a.vinculo_id::text AS \"linkId\",a.importe_centimos AS \"signedCents\",\n (a.estado::text='CONFIRMADA') AS confirmed,(a.confirmada_por_id IS NOT NULL AND a.confirmada_at IS NOT NULL) AS \"confirmedByHuman\",\n f.remesa_id AS \"sourceRemittanceId\",f.nombre_completo AS cliente,f.numero_documento AS factura,m.fecha_operacion AS fecha,\n v.movimiento_id AS \"linkedMovementId\",v.importe_centimos AS \"lineCents\",v.tipo_linea::text AS \"lineType\",v.activo AS active,\n d.remesa_id AS \"linkedRemittanceId\",d.activo AS \"documentActive\",d.tipo::text AS \"documentKind\",\n (o.estado::text='APLICADA') AS \"operationApplied\",(o.revertida_at IS NOT NULL) AS \"operationReverted\",\n (e.estado::text='JUSTIFICADO') AS \"movementJustified\",m.duplicado_de_id AS \"movementDuplicateOf\",\n b4_importe_bancario_centimos(m.importe) AS \"physicalBankCents\",closure.sum_active::text AS \"sumAllActiveCents\",\n closure.document_count AS \"activeDocumentLineCount\",closure.all_active_lines_applied AS \"allActiveLinesApplied\"\n FROM asignaciones_devolucion_remesa_b6 a\n JOIN facturas f ON f.id=a.factura_isp_id\n LEFT JOIN vinculos_movimiento_documento v ON v.id=a.vinculo_id\n LEFT JOIN documentos_conciliables d ON d.id=v.documento_conciliable_id\n LEFT JOIN movimientos_bancarios m ON m.id=v.movimiento_id\n LEFT JOIN operaciones_justificacion_b4 o ON o.id=v.operacion_creacion_id\n LEFT JOIN estado_justificacion_movimientos e ON e.movimiento_id=v.movimiento_id\n LEFT JOIN LATERAL (\n   SELECT COALESCE(SUM(x.importe_centimos),0)::bigint AS sum_active,\n     COUNT(*) FILTER(WHERE x.tipo_linea::text='DOCUMENTO')::integer AS document_count,\n     BOOL_AND(COALESCE(ox.estado::text='APLICADA' AND ox.revertida_at IS NULL,FALSE)) AS all_active_lines_applied\n   FROM vinculos_movimiento_documento x LEFT JOIN operaciones_justificacion_b4 ox ON ox.id=x.operacion_creacion_id\n   WHERE x.movimiento_id=v.movimiento_id AND x.activo\n ) closure ON TRUE\n WHERE a.estado::text='CONFIRMADA' ORDER BY a.id LIMIT 25001`\ntype B6ReturnRow = Omit<B6ReturnInput, 'sumAllActiveCents'> & { sumAllActiveCents: string | null }\nconst BALANCES_SQL = `WITH latest_balance_day AS (\n SELECT x.cuenta_id,MAX(x.fecha_operacion::date) AS day FROM movimientos_bancarios x\n WHERE x.duplicado_de_id IS NULL AND x.saldo IS NOT NULL GROUP BY x.cuenta_id\n)\n SELECT m.id,m.cuenta_id AS \"cuentaId\",m.fecha_operacion AS \"fechaOperacion\",m.importe,m.saldo\n FROM movimientos_bancarios m JOIN latest_balance_day d ON d.cuenta_id=m.cuenta_id AND m.fecha_operacion::date=d.day\n WHERE m.duplicado_de_id IS NULL\n ORDER BY m.cuenta_id,m.fecha_operacion,m.id LIMIT 25001`\n\nexport async function readTreasurySnapshot(now = new Date()): Promise<TreasurySnapshot> {\n  await assertFinanceRuntimeReady()\n  return prisma.$transaction(async tx => {\n    await tx.$executeRaw`SET TRANSACTION READ ONLY`\n    await assertFinanceRuntimeReady(tx)\n    const today = madridDay(now)\n    const [population, evidence, accounts, balances, metadata, fiscal, suppliers, payroll, taxes, installments, remittances, returns, settlements, legacy, bankDates, orphanIsp, b6Returns] = await Promise.all([\n      readBankInvoicingPopulation(tx, { enabled: true, assertIsolatedStaging: () => assertFinanceRuntimeReady(tx) }),\n      readPaidInvoiceCollectionEvidence(tx),\n      tx.cuentaBancaria.findMany({ select: { id: true, banco: true, alias: true, iban: true, activa: true, fechaCorteExtracto: true }, orderBy: { id: 'asc' }, take: MAX + 1 }),\n      tx.$queryRawUnsafe<Balance[]>(BALANCES_SQL),\n      tx.facturaEmitida.findMany({ select: { id: true, cliente: true, cif: true, numFactura: true, fecha: true, fechaVencimiento: true, formaCobro: true, estado: true, facturaISPId: true, facturaISP: { select: { idCliente: true, remesaId: true } } }, orderBy: { id: 'asc' }, take: MAX + 1 }),\n      tx.entidadFiscal.findMany({ where: { activo: true }, select: { nifCif: true, tipo: true, plazoVencimiento: true }, orderBy: { id: 'asc' }, take: MAX + 1 }),\n      tx.facturaRecibida.findMany({ where: { AND: [facturaEconomicaWhere], duplicadoExterno: false, conflictoIdentidad: false, estado: { in: ['VALIDADA', 'CONTABILIZADA'] } }, select: { id: true, proveedor: true, cif: true, numFactura: true, fecha: true, fechaVencimiento: true, total: true }, orderBy: { id: 'asc' }, take: MAX + 1 }),\n      tx.nomina.findMany({ select: { id: true, mes: true, anio: true, netoPercibir: true }, orderBy: { id: 'asc' }, take: MAX + 1 }),\n      tx.documentoAAPP.findMany({ where: { organismo: { in: ['hacienda', 'seguridad_social', 'cnmc'] }, categoria: { in: ['iva', 'irpf', 'tasa_tgo', 'recargo'] }, estado: { notIn: ['pagado', 'resuelto', 'anulado'] } }, select: { id: true, titulo: true, organismo: true, importe: true, fechaLimite: true, _count: { select: { pagos: true } } }, orderBy: { id: 'asc' }, take: MAX + 1 }),\n      tx.pagoFraccionado.findMany({ where: { estado: { in: ['pendiente', 'vencido'] } }, select: { id: true, documentoId: true, numeroCuota: true, importe: true, fechaVencimiento: true, documento: { select: { titulo: true, organismo: true } } }, orderBy: { id: 'asc' }, take: MAX + 1 }),\n      tx.remesa.findMany({ select: { id: true, nombre: true, fecha: true, totalImporte: true, remesado: true, conciliacion: { select: { estado: true, pendienteAbonar: true, subRemesas: { select: { id: true, fechaVencimiento: true, importe: true, cobrado: true, movimientoBancarioId: true }, take: MAX + 1 } } } }, orderBy: { id: 'asc' }, take: MAX + 1 }),\n      tx.devolucionRemesa.findMany({ select: { id: true, nombreCliente: true, numeroFactura: true, fechaDevolucion: true, motivoBanco: true, motivo: true, facturaId: true, movimientoBancarioId: true }, orderBy: { id: 'asc' }, take: MAX + 1 }),\n      tx.$queryRawUnsafe<Settlement[]>(SETTLEMENTS_SQL), tx.$queryRawUnsafe<Legacy[]>(LEGACY_SQL), tx.$queryRawUnsafe<BankDate[]>(BANK_DATES_SQL),\n      tx.factura.findMany({ where: { facturaEmitidaB4: null, totalPendiente: { gt: 0 }, situacion: { notIn: ['COBRADA', 'ANULADA'] } }, select: { id: true, idCliente: true, nombreCompleto: true, nifCif: true, numeroDocumento: true, totalPendiente: true, remesaId: true, situacion: true }, orderBy: { id: 'asc' }, take: MAX + 1 }),\n      tx.$queryRawUnsafe<B6ReturnRow[]>(B6_RETURNS_SQL),\n    ])\n    for (const rows of [accounts, balances, metadata, fiscal, suppliers, payroll, taxes, installments, remittances, returns, settlements, legacy, bankDates, orphanIsp, b6Returns]) bounded(rows)\n    for (const remittance of remittances) if (remittance.conciliacion) bounded(remittance.conciliacion.subRemesas)\n    const avisos: string[] = []\n    const flows: TreasuryFlow[] = []\n    const receivables: Receivable[] = []\n    const confirmed: TreasuryConfirming[] = []\n    const byInvoice = new Map(metadata.map(row => [row.id, row]))\n    const byFiscal = new Map<string, typeof fiscal>()\n    for (const row of fiscal) { const key = taxId(row.nifCif); if (key) byFiscal.set(key, [...(byFiscal.get(key) ?? []), row]) }\n    const entity = (cif: string | null) => { const rows = byFiscal.get(taxId(cif) ?? '') ?? []; return rows.length === 1 ? rows[0] : null }\n    const due = (date: Date | null, issued: Date, cif: string | null) => {\n      if (date) return isoDay(date)\n      const term = entity(cif)?.plazoVencimiento\n      const issue = isoDay(issued)\n      return issue && Number.isInteger(term) && term! >= 0 && term! <= 365 ? addDays(issue, term!) : null\n    }\n    const customerId = (cif: string | null, name: string, ispClient?: number) => taxId(cif) ? `fiscal:${taxId(cif)}` : ispClient ? `isp:${ispClient}` : `nombre:${normalized(name)}`\n    const evidenceMap = new Map(evidence.map(row => [row.invoiceId, row]))\n    const datedByInvoice = new Map<string, BankDate[]>()\n    for (const row of bankDates) datedByInvoice.set(row.invoiceId, [...(datedByInvoice.get(row.invoiceId) ?? []), row])\n    const report = buildPaidInvoicesReport(population, { fechaEmisionDesdeISO: '1900-01-01', fechaEmisionHastaISO: addDays(today, 89) }, evidence)\n    const native = new Map(population.invoices.map(row => [row.invoiceId, row]))\n    const paymentDate = (id: string) => {\n      const collectionDate = evidenceMap.get(id)?.paymentDateISO ?? null\n      const directDate = directBankPaymentDate(native.get(id), datedByInvoice.get(id) ?? [], today)\n      return [collectionDate, directDate].filter((date): date is string => !!date && date <= today).sort().at(-1) ?? null\n    }\n    for (const paid of report.items) {\n      const meta = byInvoice.get(paid.invoiceId)\n      if (!meta) continue\n      receivables.push({ id: paid.invoiceId, clienteId: customerId(meta.cif, meta.cliente, meta.facturaISP?.idCliente), cliente: meta.cliente, pendienteCentimos: 0, fechaVencimiento: null, ultimaFechaPago: paymentDate(paid.invoiceId), impagada: false })\n    }\n    const remittancesCovered = new Set<number>()\n    // A dated bank tranche is scheduled once only when its whole uncollected\n    // amount agrees with the exact canonical pending member population. Never\n    // distribute a tranche by proportion/name or use its gross after a partial payment.\n    const pendingByRemittance = new Map<number, number>()\n    for (const item of report.pendingItems) {\n      const remesaId = byInvoice.get(item.invoiceId)?.facturaISP?.remesaId\n      if (remesaId && item.remainingCents !== null) pendingByRemittance.set(remesaId, (pendingByRemittance.get(remesaId) ?? 0) + item.remainingCents)\n    }\n    const uncertainRemittances = new Set<number>()\n    for (const item of [...report.reviewItems, ...report.returnedItems]) {\n      const id = byInvoice.get(item.invoiceId)?.facturaISP?.remesaId\n      if (id) uncertainRemittances.add(id)\n    }\n    for (const item of orphanIsp) if (item.remesaId) uncertainRemittances.add(item.remesaId)\n    for (const remittance of remittances) {\n      const subs = remittance.conciliacion?.subRemesas ?? []\n      const outstanding = subs.filter(row => !row.cobrado && !row.movimientoBancarioId)\n      const scheduledAmount = knownSum(outstanding.map(row => moneyCents(row.importe)))\n      if (!outstanding.length || uncertainRemittances.has(remittance.id) || scheduledAmount === null || scheduledAmount !== pendingByRemittance.get(remittance.id)) continue\n      remittancesCovered.add(remittance.id)\n      for (const sub of outstanding) flows.push({ id: `remesa:${sub.id}`, categoria: 'remesas', sentido: 'entrada', fecha: isoDay(sub.fechaVencimiento), importeCentimos: moneyCents(sub.importe), referencia: remittance.nombre, tercero: 'Clientes de la remesa', nota: 'Vencimiento de subremesa registrado y pendiente concordante; no equivale a cobro confirmado.' })\n    }\n    for (const row of [...report.pendingItems, ...report.returnedItems]) {\n      const meta = byInvoice.get(row.invoiceId)\n      if (!meta || meta.estado === 'ANULADA') continue\n      const calculation = native.get(row.invoiceId)\n      // returnedItems uses full nominal for exclusion from the paid report; it\n      // is NOT a partial-refund settlement. Only native B7 can certify its residual.\n      const pending = row.reasonCode !== 'RETURNED' ? row.remainingCents\n        : calculation?.paymentState !== 'PENDIENTE_COBRO_REVISION' && calculation?.paymentSources.includes('B4_REMESA') ? calculation.remainingCents : null\n      if (pending === null || pending === undefined) {\n        flows.push({ id: `revision:${row.invoiceId}`, categoria: 'otrosCobros', sentido: 'entrada', fecha: null, importeCentimos: null, referencia: meta.numFactura, tercero: meta.cliente, nota: 'Devolución registrada: el importe pendiente exacto requiere revisión; no se suma todo el nominal.' })\n        continue\n      }\n      if (pending <= 0) continue\n      const date = due(meta.fechaVencimiento, meta.fecha, meta.cif)\n      receivables.push({ id: row.invoiceId, clienteId: customerId(meta.cif, meta.cliente, meta.facturaISP?.idCliente), cliente: meta.cliente, pendienteCentimos: pending, fechaVencimiento: date, ultimaFechaPago: paymentDate(row.invoiceId), impagada: row.reasonCode === 'RETURNED' || meta.estado === 'IMPAGADA' })\n      const proof = evidenceMap.get(row.invoiceId)\n      const confirming = normalized(meta.formaCobro) === 'confirming' && proof?.draxton === true\n      const category: FlowCategory = confirming ? 'confirming' : entity(meta.cif)?.tipo === 'AAPP' ? 'administraciones' : normalized(meta.formaCobro) === 'transferencia' ? 'transferencias' : normalized(meta.formaCobro) === 'remesa' || meta.facturaISP?.remesaId ? 'remesas' : 'otrosCobros'\n      if (confirming) confirmed.push({ id: row.invoiceId, referencia: meta.numFactura, cliente: meta.cliente, fecha: date, importeCentimos: pending, nota: date ? 'Nominal pendiente según factura; no se descuentan comisiones no documentadas.' : 'Sin fecha o plazo de vencimiento registrado.' })\n      if (meta.facturaISP?.remesaId && remittancesCovered.has(meta.facturaISP.remesaId) && row.reasonCode !== 'RETURNED') continue\n      flows.push({ id: `emitida:${row.invoiceId}`, categoria: category, sentido: 'entrada', fecha: row.reasonCode === 'RETURNED' ? null : date, importeCentimos: pending, referencia: meta.numFactura, tercero: meta.cliente, nota: row.reasonCode === 'RETURNED' ? 'Devuelto pendiente: sin nueva fecha de recobro; fuera de las semanas.' : null })\n    }\n    if (report.reviewItems.length) avisos.push(`${report.reviewItems.length} facturas requieren revisar el cobro. Su pendiente es «sin dato» y no se suma como deuda ni entrada prevista.`)\n    if (report.diagnostics.length) avisos.push(`${report.diagnostics.length} avisos de fuentes requieren revisión; no se cuentan como facturas adicionales ni permiten publicar totales completos.`)\n    for (const row of report.reviewItems) {\n      const meta = byInvoice.get(row.invoiceId)\n      if (!meta || meta.estado === 'ANULADA') continue\n      if (normalized(meta.formaCobro) === 'confirming' && evidenceMap.get(row.invoiceId)?.draxton) confirmed.push({ id: row.invoiceId, referencia: meta.numFactura, cliente: meta.cliente, fecha: due(meta.fechaVencimiento, meta.fecha, meta.cif), importeCentimos: null, nota: 'El cobro requiere revisión: importe pendiente sin dato.' })\n    }\n    if (orphanIsp.length) avisos.push(`${orphanIsp.length} facturas ISP no tienen una proyección financiera vinculada. Su estado importado no acredita deuda bancaria: pendiente verificable «sin dato», fuera de los totales conocidos.`)\n    for (const row of orphanIsp) {\n      flows.push({ id: `isp:${row.id}`, categoria: row.remesaId ? 'remesas' : 'otrosCobros', sentido: 'entrada', fecha: null, importeCentimos: null, referencia: row.numeroDocumento, tercero: row.nombreCompleto, nota: 'Declaración ISP sin proyección financiera vinculada ni vencimiento: requiere revisión. No se suma a deuda conocida ni a las semanas.' })\n    }\n    const settlementMap = new Map(settlements.map(row => [`${row.tipo}:${row.sourceId}`, row]))\n    const legacyMap = new Map(legacy.map(row => [`${row.tipo}:${row.sourceId}`, row]))\n    function remaining(kind: string, id: string, total: unknown): Money {\n      const target = moneyCents(total)\n      if (target === null || target < 0) return null\n      const key = `${kind}:${id}`\n      const proof = settlementMap.get(key)\n      if (proof && (!proof.valido || proof.documentos !== 1 || proof.objetivo !== -target || !Number.isSafeInteger(Number(proof.importe)))) return null\n      const old = legacyMap.get(key)\n      const legacyPaid = old ? moneyCents(old.importe) : 0\n      if (legacyPaid === null) return null\n      const result = target + (proof ? Number(proof.importe) : 0) + legacyPaid\n      return Number.isSafeInteger(result) && result >= 0 && result <= target ? result : null\n    }\n    const supplierCredits = suppliers.filter(row => (moneyCents(row.total) ?? 0) < 0).length\n    if (supplierCredits) avisos.push(`${supplierCredits} abonos de proveedores no tienen una devolución de dinero programada; no se convierten en una entrada ni se compensan automáticamente con otras facturas.`)\n    for (const row of suppliers) {\n      if ((moneyCents(row.total) ?? 0) < 0) continue\n      const amount = remaining('proveedores', row.id, row.total)\n      if (amount === 0) continue\n      flows.push({ id: `proveedor:${row.id}`, categoria: 'proveedores', sentido: 'salida', fecha: due(row.fechaVencimiento, row.fecha, row.cif), importeCentimos: amount, referencia: row.numFactura || 'Factura sin número', tercero: row.proveedor, nota: amount === null ? 'La conciliación requiere revisión: pendiente sin dato.' : 'Pendiente según facturas válidas y pagos conciliados. No se repiten facturas futuras no recibidas.' })\n    }\n    for (const row of payroll) {\n      const amount = remaining('nominas', row.id, row.netoPercibir)\n      if (amount === 0) continue\n      flows.push({ id: `nomina:${row.id}`, categoria: 'nominas', sentido: 'salida', fecha: null, importeCentimos: amount, referencia: `Nómina ${String(row.mes).padStart(2, '0')}/${row.anio}`, tercero: 'Equipo', nota: 'El mes de nómina no fija un día de pago. Sin fecha registrada: no se asigna a una semana ni se repiten nóminas futuras.' })\n    }\n    for (const row of taxes) {\n      if (row._count.pagos) continue // Instalments replace the parent obligation, never both.\n      const amount = remaining('documento', String(row.id), row.importe)\n      if (amount === 0) continue\n      flows.push({ id: `impuesto:${row.id}`, categoria: 'impuestos', sentido: 'salida', fecha: isoDay(row.fechaLimite), importeCentimos: amount, referencia: row.titulo, tercero: row.organismo, nota: 'Obligación registrada, no una estimación fiscal.' })\n    }\n    for (const row of installments) {\n      const amount = remaining('cuota', String(row.id), row.importe)\n      if (amount === 0) continue\n      flows.push({ id: `cuota:${row.id}`, categoria: 'impuestos', sentido: 'salida', fecha: isoDay(row.fechaVencimiento), importeCentimos: amount, referencia: `${row.documento.titulo} · cuota ${row.numeroCuota}`, tercero: row.documento.organismo, nota: 'La cuota sustituye al total del documento para evitar duplicarlo.' })\n    }\n    const devoluciones = buildTreasuryReturns(population.invoices, returns, b6Returns.map(row => ({\n      ...row, sumAllActiveCents: row.sumAllActiveCents !== null && /^-?\\d+$/.test(row.sumAllActiveCents)\n        && Number.isSafeInteger(Number(row.sumAllActiveCents)) ? Number(row.sumAllActiveCents) : null,\n    })))\n    const unknownReturns = devoluciones.filter(row => row.pendienteCentimos === null).length\n    if (unknownReturns) avisos.push(`${unknownReturns} devoluciones tienen pendiente sin dato; no se usa el nominal ni importeCobrado editable.`)\n    const balancesByAccount = new Map<string, Balance[]>()\n    for (const row of balances) balancesByAccount.set(row.cuentaId, [...(balancesByAccount.get(row.cuentaId) ?? []), row])\n    const cuentas: TreasuryAccount[] = accounts.map(row => {\n      const movements = balancesByAccount.get(row.id) ?? []\n      const order = derivarOrdenBancarioPorSaldo(movements, null)\n      const ordered = movements.map((movement, index) => ({ ...movement, order: order[index] })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))\n      const ambiguous = movements.length > 1 && order.some(value => value === null || value === undefined)\n      const last = ambiguous ? null : ordered.at(-1)\n      if (ambiguous) avisos.push(`${row.alias || row.banco}: el último día de extracto tiene orden ambiguo. Saldo: sin dato.`)\n      return { id: row.id, nombre: row.alias ? `${row.banco} · ${row.alias}` : row.banco, terminacion: row.iban.slice(-4), activa: row.activa, saldoCentimos: last ? moneyCents(last.saldo) : null, fechaSaldo: last ? isoDay(last.fechaOperacion) : null, fechaExtracto: isoDay(row.fechaCorteExtracto), origen: last ? 'Saldo del extracto cargado' : null }\n    })\n    avisos.push('Los saldos son los últimos conocidos en extractos, no el saldo bancario en tiempo real. No se suman a la previsión como si correspondieran a hoy.')\n    avisos.push('No se suponen plazos de 30 o 60 días: se usan el vencimiento de la factura o el plazo registrado de una entidad fiscal identificada de forma única por NIF.')\n    avisos.push('No se extrapolan movimientos recurrentes, nóminas ni impuestos. Los importes sin fecha y los vencidos sin nueva fecha quedan fuera de las semanas.')\n    return { generadoEn: now.toISOString(), desde: today, hasta: addDays(today, 89), cuentas, saldoConocidoCentimos: knownSum(cuentas.filter(row => row.saldoCentimos !== null).map(row => row.saldoCentimos)), cuentasSinSaldo: cuentas.filter(row => row.saldoCentimos === null).length, clientes: groupCustomers(receivables, today), devoluciones, confirming: confirmed.filter(row => !row.fecha || row.fecha >= today).sort((a, b) => (a.fecha || '9999').localeCompare(b.fecha || '9999')), ...weeklyForecast(flows, today), avisos }\n  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 10_000, timeout: 60_000 })\n}\n"
const BASE_CONFIRMING: string = "import type { B7ReadDatabase } from './bank-invoicing-db'\nimport { exactSourceCents } from './bank-invoicing-core'\nimport {\n  assessConfirmingLiquidationEvidence, CONFIRMING_LIQUIDATION_SCHEMA, isCivilDay,\n  type ConfirmingLiquidationEvidence,\n} from './confirming-liquidation-core'\n\nexport type ConfirmingPaidCoverage = 'PAID' | 'REVIEW' | 'UNAVAILABLE'\nexport interface ConfirmingPaidInvoiceEvidence {\n  invoiceId: string\n  coverage: ConfirmingPaidCoverage\n  nominalCents: number | null\n  paymentDateISO: string | null\n  liquidations: { liquidationId: string; confirmingId: string; version: number; sourceHash: string }[]\n  reasonCodes: string[]\n}\nexport interface ConfirmingPaidInvoiceRead {\n  invoices: ConfirmingPaidInvoiceEvidence[]\n  coverage: 'AVAILABLE' | 'UNAVAILABLE'\n  warningCodes: string[]\n}\nconst MAX_ROWS = 25_000\nconst LIMIT = MAX_ROWS + 1\nconst TABLES_SQL = `SELECT to_regclass('public.liquidaciones_confirming_documentales')::text AS liquidations,\n  to_regclass('public.documentos_liquidacion_confirming')::text AS documents,\n  to_regclass('public.lineas_liquidacion_confirming')::text AS lines LIMIT 1`\nconst LATEST = `NOT EXISTS (SELECT 1 FROM liquidaciones_confirming_documentales newer\n  WHERE newer.confirming_id = l.confirming_id AND newer.liquidacion_key = l.liquidacion_key AND newer.version > l.version LIMIT 1)`\nconst LIQUIDATIONS_SQL = `SELECT l.id::text AS id, l.confirming_id AS \"confirmingId\", l.liquidacion_key AS key, l.version,\n  l.banco::text AS bank, l.tipo_documento::text AS type, l.estado_documental::text AS state,\n  l.fecha_liquidacion::date::text AS date, CURRENT_DATE::text AS \"asOf\", l.cuenta_depositaria_id AS account,\n  l.nominal_centimos AS nominal, l.intereses_centimos AS interest, l.comision_centimos AS commission,\n  l.iva_comision_centimos AS vat, l.deduccion_total_centimos AS deduction, l.neto_bancario_centimos AS net,\n  l.fuente_hash AS hash, l.fuente_snapshot AS snapshot\n  FROM liquidaciones_confirming_documentales l JOIN facturas_recibidas fr ON fr.id = l.confirming_id\n  WHERE ${LATEST} ORDER BY l.confirming_id, l.liquidacion_key, l.id LIMIT ${LIMIT}`\nconst DOCUMENTS_SQL = `SELECT d.liquidacion_id::text AS \"liquidationId\", d.factura_recibida_id AS \"facturaRecibidaId\",\n  d.rol::text AS rol, d.hash_binario AS \"hashBinario\", d.procedencia::text AS procedencia,\n  d.archivo_controlado_id AS \"archivoControladoId\", d.onedrive_drive_id AS \"oneDriveDriveId\",\n  d.onedrive_item_id AS \"oneDriveItemId\", d.nombre_original AS \"nombreOriginal\",\n  fr.id AS \"liveDocumentId\"\n  FROM documentos_liquidacion_confirming d JOIN liquidaciones_confirming_documentales l ON l.id = d.liquidacion_id\n  LEFT JOIN facturas_recibidas fr ON fr.id = d.factura_recibida_id\n  WHERE ${LATEST} ORDER BY d.liquidacion_id, d.rol LIMIT ${LIMIT}`\nconst LINES_SQL = `SELECT x.liquidacion_id::text AS \"liquidationId\", x.confirming_linea_id AS \"confirmingLineaId\",\n  x.factura_emitida_id AS \"facturaEmitidaId\", x.numero_factura AS \"numeroFactura\", x.nominal_centimos AS \"nominalCentimos\",\n  x.fecha_emision::date::text AS \"fechaEmision\", x.fecha_vencimiento::date::text AS \"fechaVencimiento\",\n  x.intereses_explicitos_centimos AS \"interesesExplicitosCentimos\", x.comision_explicita_centimos AS \"comisionExplicitaCentimos\",\n  fe.id AS \"liveInvoiceId\", fe.num_factura AS \"liveNumber\", fe.fecha::date::text AS \"liveDate\", fe.total::text AS \"liveTotal\",\n  fe.estado::text AS \"liveState\", f.total::text AS \"ispTotal\",\n  (UPPER(TRIM(fe.cif)) IN ('B62926118','B66605593','CZ46962913') OR UPPER(TRIM(f.nif_cif)) IN ('B62926118','B66605593','CZ46962913')\n    OR EXISTS (SELECT 1 FROM empresas_grupo_draxton eg JOIN clientes_web cw ON cw.id = eg.cliente_web_id WHERE cw.isp_gestion_id = f.id_cliente::text LIMIT 1)\n    OR EXISTS (SELECT 1 FROM facturas_contratos_draxton fc JOIN contratos_draxton c ON c.id = fc.contrato_draxton_id WHERE fc.factura_id = f.id LIMIT 1)\n    OR EXISTS (SELECT 1 FROM proyectos_contratos_draxton p JOIN contratos_draxton c ON c.id = p.contrato_draxton_id WHERE p.id = fe.proyecto_singular_id LIMIT 1)) AS draxton\n  FROM lineas_liquidacion_confirming x JOIN liquidaciones_confirming_documentales l ON l.id = x.liquidacion_id\n  LEFT JOIN facturas_emitidas fe ON fe.id = x.factura_emitida_id LEFT JOIN facturas f ON f.id = fe.factura_isp_id\n  WHERE ${LATEST} ORDER BY x.liquidacion_id, x.id LIMIT ${LIMIT}`\n\ntype Root = { id: string; confirmingId: string; key: string; version: number; bank: string; type: string; state: string;\n  date: string | null; asOf: string; account: string | null; nominal: number; interest: number; commission: number; vat: number;\n  deduction: number | null; net: number; hash: string; snapshot: unknown }\ntype DocumentRow = ConfirmingLiquidationEvidence['documentos'][number] & { liquidationId: string; liveDocumentId: string | null }\ntype LineRow = ConfirmingLiquidationEvidence['lineas'][number] & { liquidationId: string; liveInvoiceId: string | null;\n  liveNumber: string | null; liveDate: string | null; liveTotal: string | null; liveState: string | null; ispTotal: string | null; draxton: boolean }\nfunction object(value: unknown): Record<string, unknown> | null {\n  if (typeof value === 'string') { try { value = JSON.parse(value) } catch { return null } }\n  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null\n}\nfunction checked<T>(rows: T[]): T[] {\n  if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw new Error('CONFIRMING_PAID_READ_LIMIT')\n  return rows\n}\nfunction commercialNumber(value: string | null): string {\n  return (value ?? '').normalize('NFKC').trim().toLocaleUpperCase('es-ES').replace(/[\\s\\u00a0]+/g, '').replace(/[‐‑‒–—―]/g, '-')\n}\nfunction sameFields(a: Record<string, unknown>, b: Record<string, unknown>, fields: string[]): boolean {\n  return fields.every(key => a[key] === b[key])\n}\n\n/** Caller owns the canonical guarded financial READ ONLY snapshot. No transaction,\n * client, env, parser, bank matching, writer or C9 monetary reinterpretation here.\n * Absence is UNAVAILABLE/null, never a fabricated zero or a pending debt claim. */\nexport async function readConfirmingPaidInvoiceEvidence(db: B7ReadDatabase): Promise<ConfirmingPaidInvoiceRead> {\n  const tables = await db.$queryRawUnsafe<Record<string, string | null>[]>(TABLES_SQL)\n  if (tables.length !== 1 || Object.values(tables[0]).length !== 3 || Object.values(tables[0]).some(value => !value)) {\n    return { invoices: [], coverage: 'UNAVAILABLE', warningCodes: ['CONFIRMING_DOCUMENTAL_UNAVAILABLE'] }\n  }\n  const [roots, documents, lines] = await Promise.all([\n    db.$queryRawUnsafe<Root[]>(LIQUIDATIONS_SQL).then(checked),\n    db.$queryRawUnsafe<DocumentRow[]>(DOCUMENTS_SQL).then(checked),\n    db.$queryRawUnsafe<LineRow[]>(LINES_SQL).then(checked),\n  ])\n  const byInvoice = new Map<string, ConfirmingPaidInvoiceEvidence>()\n  const candidates = new Map<string, { root: Root; line: LineRow; fingerprint: string }[]>()\n  for (const root of roots) {\n    const ownLines = lines.filter(line => line.liquidationId === root.id)\n    const ownDocs = documents.filter(doc => doc.liquidationId === root.id)\n    const snapshot = object(root.snapshot)\n    const snapDocs = Array.isArray(snapshot?.documentos) ? snapshot.documentos : []\n    const snapLines = Array.isArray(snapshot?.lineas) ? snapshot.lineas : []\n    const reasons: string[] = []\n    if (!Number.isSafeInteger(root.version) || root.version < 1) reasons.push('CONFIRMING_VERSION_INVALID')\n    if (!isCivilDay(root.asOf) || !isCivilDay(root.date) || root.date > root.asOf) reasons.push('CONFIRMING_LIQUIDATION_DATE_INVALID')\n    const docsMatch = snapDocs.length === ownDocs.length && snapDocs.every(value => {\n      const doc = object(value)\n      return doc && ownDocs.filter(row => row.liveDocumentId === row.facturaRecibidaId && sameFields(doc, row as unknown as Record<string, unknown>,\n        ['facturaRecibidaId','rol','hashBinario','procedencia','archivoControladoId','oneDriveDriveId','oneDriveItemId','nombreOriginal'])).length === 1\n    })\n    const linesMatch = snapLines.length === ownLines.length && snapLines.every(value => {\n      const line = object(value)\n      return line && ownLines.filter(row => sameFields(line, row as unknown as Record<string, unknown>,\n        ['confirmingLineaId','facturaEmitidaId','numeroFactura','nominalCentimos','fechaEmision','fechaVencimiento','interesesExplicitosCentimos','comisionExplicitaCentimos'])).length === 1\n    })\n    if (!docsMatch || !linesMatch || snapshot?.schema !== CONFIRMING_LIQUIDATION_SCHEMA || snapshot?.liquidacionKey !== root.key\n      || snapshot?.confirmingId !== root.confirmingId || snapshot?.sourceHash !== root.hash) reasons.push('CONFIRMING_RELATIONAL_SNAPSHOT_MISMATCH')\n    if (!['BBVA','CAIXABANK'].includes(root.bank) || !['LIQUIDACION','AVISO_CESION'].includes(root.type)\n      || !['CUADRA','REQUIERE_REVISION_DOCUMENTAL'].includes(root.state)) reasons.push('CONFIRMING_DOCUMENT_INVALID')\n    const evidence = {\n      id: root.key, confirmingId: root.confirmingId, banco: root.bank, tipoDocumento: root.type, estadoDocumental: root.state,\n      fechaLiquidacion: root.date, cuentaDepositariaId: root.account, nominalCentimos: root.nominal, interesesCentimos: root.interest,\n      comisionCentimos: root.commission, ivaComisionCentimos: root.vat, deduccionTotalCentimos: root.deduction,\n      netoBancarioCentimos: root.net, documentos: snapDocs, lineas: snapLines, sourceHash: root.hash,\n      ...(snapshot?.detalleFacturasEnPdf === true ? { detalleFacturasEnPdf: true as const } : {}),\n      ...(snapshot?.pruebaCuenta !== undefined ? { pruebaCuenta: snapshot.pruebaCuenta } : {}),\n    } as ConfirmingLiquidationEvidence\n    try { reasons.push(...assessConfirmingLiquidationEvidence(evidence).bloqueos) } catch { reasons.push('CONFIRMING_SNAPSHOT_INVALID') }\n    const identitiesValid = ownLines.every(line => line.liveInvoiceId === line.facturaEmitidaId\n      && !!commercialNumber(line.numeroFactura) && commercialNumber(line.liveNumber) === commercialNumber(line.numeroFactura)\n      && line.liveDate === line.fechaEmision && line.liveState !== 'ANULADA'\n      && exactSourceCents(line.liveTotal) === line.nominalCentimos\n      && (line.ispTotal === null || exactSourceCents(line.ispTotal) === line.nominalCentimos))\n    if (!identitiesValid) reasons.push('CONFIRMING_INVOICE_FK_OR_NOMINAL_MISMATCH')\n    for (const line of ownLines.filter(line => line.draxton === true)) {\n      const entry = byInvoice.get(line.facturaEmitidaId) ?? { invoiceId: line.facturaEmitidaId, coverage: 'UNAVAILABLE' as const,\n        nominalCents: null, paymentDateISO: null, liquidations: [], reasonCodes: [] }\n      byInvoice.set(entry.invoiceId, entry)\n      if (reasons.length) { entry.reasonCodes.push(...reasons); continue }\n      // Duplicate archived imports can differ in local IDs, not documentary content.\n      const fingerprint = JSON.stringify([root.date, root.bank, line.nominalCentimos,\n        ownDocs.map(doc => [doc.rol, doc.hashBinario]).sort(), ownLines.map(x => [x.facturaEmitidaId,x.nominalCentimos]).sort()])\n      const bucket = candidates.get(entry.invoiceId) ?? []\n      bucket.push({ root, line, fingerprint }); candidates.set(entry.invoiceId, bucket)\n    }\n  }\n  for (const entry of byInvoice.values()) {\n    const choices = candidates.get(entry.invoiceId) ?? []\n    // Una liquidación bancaria revocada sólo retira su soporte B4; la autoridad\n    // documental C11 se valida arriba. Una fuente corrupta no se sortea con otra.\n    // Por FK exacta, nominal y fecha iguales constituyen UN cobro aunque difieran\n    // los PDFs o las otras facturas de las dos liquidaciones.\n    const unique = new Map(choices.map(choice => [JSON.stringify([choice.root.date, choice.line.nominalCentimos]), choice]))\n    if (entry.reasonCodes.length || unique.size !== 1) {\n      entry.coverage = 'REVIEW'\n      if (unique.size > 1) entry.reasonCodes.push('CONFIRMING_MULTIPLE_LIQUIDATIONS')\n    } else {\n      const choice = [...unique.values()][0]\n      entry.coverage = 'PAID'; entry.nominalCents = choice.line.nominalCentimos; entry.paymentDateISO = choice.root.date\n      entry.liquidations = choices.map(({ root }) => ({ liquidationId: root.id, confirmingId: root.confirmingId, version: root.version, sourceHash: root.hash }))\n      if (new Set(choices.map(({ root }) => root.id)).size > 1) entry.reasonCodes.push('CONFIRMING_CONCORDANT_DOCUMENTS')\n    }\n    entry.reasonCodes = [...new Set(entry.reasonCodes)].sort()\n  }\n  return { invoices: [...byInvoice.values()].sort((a,b) => a.invoiceId.localeCompare(b.invoiceId)), coverage: 'AVAILABLE', warningCodes: [] }\n}\n\n/** Exact nominal by LIQUIDATION day, deduped invoice identity. No net or expenses. */\nexport function sumConfirmingPaidNominalByLiquidationDate(invoices: readonly ConfirmingPaidInvoiceEvidence[]):\n  { fechaLiquidacionISO: string; nominalCents: number; invoiceCount: number }[] {\n  const grouped = new Map<string, { nominal: bigint; count: number }>()\n  const ids = new Set<string>()\n  for (const invoice of invoices) {\n    if (ids.has(invoice.invoiceId)) throw new Error('CONFIRMING_PAID_DUPLICATE_INVOICE')\n    ids.add(invoice.invoiceId)\n    if (invoice.coverage !== 'PAID') continue\n    if (!isCivilDay(invoice.paymentDateISO) || !Number.isSafeInteger(invoice.nominalCents) || invoice.nominalCents! <= 0) throw new Error('CONFIRMING_PAID_INVALID_NOMINAL')\n    const total = grouped.get(invoice.paymentDateISO) ?? { nominal: BigInt(0), count: 0 }\n    total.nominal += BigInt(invoice.nominalCents!); total.count++; grouped.set(invoice.paymentDateISO, total)\n  }\n  return [...grouped].sort(([a],[b]) => a.localeCompare(b)).map(([date,total]) => {\n    const nominalCents = Number(total.nominal)\n    if (!Number.isSafeInteger(nominalCents)) throw new Error('CONFIRMING_PAID_SUM_OVERFLOW')\n    return { fechaLiquidacionISO: date, nominalCents, invoiceCount: total.count }\n  })\n}\n"
const candidateTreasury = readFileSync(resolve(ROOT, TREASURY_PATH), 'utf8')
const candidateConfirming = readFileSync(resolve(ROOT, CONFIRMING_PATH), 'utf8')
const sha = (source: string) => createHash('sha256').update(source).digest('hex')
// structuredClone conserva campos undefined/null, números y fechas; no se recorta el DTO.
const plain = (value: any): any => structuredClone(value)
const NOW = '2026-12-24T12:00:00.000Z'
const day = (value: string) => new Date(`${value}T12:00:00.000Z`)
class FixedDate extends Date {
  constructor(value?: any) { super(value === undefined ? NOW : value) }
  static now() { return Date.parse(NOW) }
}
function compile(source: string, file: string, mocks: Record<string, any>, extra: Record<string, any> = {}, clock: any = Date) {
  const module = { exports: {} as any }
  const code = ts.transpileModule(source, { fileName: file, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  const names = Object.keys(extra)
  vm.compileFunction(code, ['module', 'exports', 'require', 'Date', ...names], { filename: file })(
    module, module.exports, (name: string) => {
      if (!Object.hasOwn(mocks, name)) throw Error(`R2_UNEXPECTED_IMPORT:${name}`)
      return mocks[name]
    }, clock, ...names.map(name => extra[name]),
  )
  return module.exports
}

// Allowlist cerrada de módulos puros reales, transpile + VM; nunca loader de runtime/auth.
const PURE = new Set([
  'lib/finanzas/bank-invoicing-core.ts', 'lib/finanzas/confirming-liquidation-core.ts',
  'lib/finanzas/bank-order-by-balance.ts', 'lib/finanzas/paid-invoices-report.ts',
  'lib/tesoreria/core.ts', 'lib/tesoreria/returns.ts', 'lib/tesoreria/types.ts',
])
const pureCache = new Map<string, any>()
function pure(file: string): any {
  if (!PURE.has(file)) throw Error(`R2_NON_PURE_FILE:${file}`)
  if (pureCache.has(file)) return pureCache.get(file)
  const source = readFileSync(resolve(ROOT, file), 'utf8')
  const mocks: Record<string, any> = {}
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true)
  for (const node of ast.statements) {
    if (!ts.isImportDeclaration(node) || node.importClause?.isTypeOnly) continue
    const specifier = (node.moduleSpecifier as any).text as string
    if (specifier === 'node:crypto') { mocks[specifier] = { createHash }; continue }
    let target: string
    if (specifier.startsWith('@/')) target = `${specifier.slice(2)}.ts`
    else if (specifier.startsWith('.')) target = resolve(dirname(resolve(ROOT, file)), `${specifier}.ts`).slice(ROOT.length + 1)
    else throw Error(`R2_NON_PURE_IMPORT:${specifier}`)
    mocks[specifier] = pure(target)
  }
  const result = compile(source, file, mocks)
  pureCache.set(file, result)
  return result
}
const bankCore = pure('lib/finanzas/bank-invoicing-core.ts')
const confirmingCore = pure('lib/finanzas/confirming-liquidation-core.ts')
const treasuryCore = pure('lib/tesoreria/core.ts')
const returnsCore = pure('lib/tesoreria/returns.ts')
const bankOrder = pure('lib/finanzas/bank-order-by-balance.ts')
const paidReport = pure('lib/finanzas/paid-invoices-report.ts')

// Máscaras exactas: sólo se permite cambiar los tres loops de agrupación y el índice/selección C11.
const groupPatterns = {
  fiscal: /(    const byFiscal = new Map<string, typeof fiscal>\(\)\n)([\s\S]*?)(    const entity =)/,
  bankDates: /(    const datedByInvoice = new Map<string, BankDate\[\]>\(\)\n)([\s\S]*?)(    const report =)/,
  balances: /(    const balancesByAccount = new Map<string, Balance\[\]>\(\)\n)([\s\S]*?)(    const cuentas:)/,
}
type GroupName = keyof typeof groupPatterns
function groupCode(source: string, name: GroupName) {
  const match = source.match(groupPatterns[name])
  assert.ok(match, `No se localiza el loop runtime exacto ${name}`)
  return match[2]
}
function maskTreasury(source: string) {
  for (const name of Object.keys(groupPatterns) as GroupName[]) {
    assert.ok(source.match(groupPatterns[name]), name)
    source = source.replace(groupPatterns[name], `$1R2_GROUP_${name}\n$3`)
  }
  return source
}
const confirmingSetup = /(  const \[roots, documents, lines\] = await Promise\.all\([\s\S]*?\n  \]\)\n)([\s\S]*?)(  for \(const root of roots\) \{\n)/
const confirmingOwn = /(  for \(const root of roots\) \{\n)([\s\S]*?)(    const snapshot = object\(root.snapshot\))/
function maskConfirming(source: string) {
  const setup = source.match(confirmingSetup), own = source.match(confirmingOwn)
  assert.ok(setup); assert.ok(own)
  const unchanged = [
    '  const byInvoice = new Map<string, ConfirmingPaidInvoiceEvidence>()\n',
    '  const candidates = new Map<string, { root: Root; line: LineRow; fingerprint: string }[]>()\n',
  ]
  for (const line of unchanged) assert.equal(setup[2].split(line).length, 2, 'Mapas de DTO/candidatos intactos')
  const ownAst = ts.createSourceFile('own.ts', `function scope() {\n${own[2]}\n}`, ts.ScriptTarget.ES2022, true)
  const declarations = (ownAst.statements[0] as any).body.statements
  assert.equal(declarations.length, 2, 'La selección por root sólo declara ownLines/ownDocs')
  assert.deepEqual(declarations.map((node: any) => node.declarationList.declarations[0].name.text), ['ownLines', 'ownDocs'])
  return source.replace(confirmingSetup, '$1R2_INDEX_SETUP\n$3').replace(confirmingOwn, '$1R2_OWN_SELECTION\n$3')
}

test('R2 base embebida SHA-256, source real y scope limitado; no rebaseline de tests existentes', () => {
  assert.equal(sha(BASE_TREASURY), SHA_TREASURY)
  assert.equal(sha(BASE_CONFIRMING), SHA_CONFIRMING)
  assert.equal(maskTreasury(candidateTreasury), maskTreasury(BASE_TREASURY))
  assert.equal(maskConfirming(candidateConfirming), maskConfirming(BASE_CONFIRMING))
  for (const name of Object.keys(groupPatterns) as GroupName[]) {
    assert.match(groupCode(candidateTreasury, name), /\.push\(row\)/, `Falta push en ${name}`)
    assert.doesNotMatch(groupCode(candidateTreasury, name), /\.\.\./, `No copiar prefijos en ${name}`)
  }
})

// Medición determinista del loop REAL extraído, no microbenchmark ni algoritmo futuro inventado.
function grouped(source: string, name: GroupName, rows: any[]) {
  const stats = { allocatedBuckets: 0, copiedPreviousReferences: 0, initializedReferenceSlots: 0, pushedReferences: 0 }
  let active = true
  const seen = new Set<any[]>()
  class CountedMap extends Map<string, any[]> {
    set(key: string, bucket: any[]) {
      if (!seen.has(bucket)) {
        seen.add(bucket)
        if (active) { stats.allocatedBuckets++; stats.initializedReferenceSlots += bucket.length }
        Object.defineProperty(bucket, Symbol.iterator, { configurable: true, value: function* () {
          for (let i = 0; i < this.length; i++) {
            if (active) stats.copiedPreviousReferences++
            yield this[i]
          }
        } })
        Object.defineProperty(bucket, 'push', { configurable: true, value: function (...values: any[]) {
          if (active) stats.pushedReferences += values.length
          return Array.prototype.push.apply(this, values)
        } })
      }
      return super.set(key, bucket)
    }
  }
  const variable = name === 'fiscal' ? 'fiscal' : name === 'bankDates' ? 'bankDates' : 'balances'
  const map = name === 'fiscal' ? 'byFiscal' : name === 'bankDates' ? 'datedByInvoice' : 'balancesByAccount'
  const sourceBefore = rows.slice()
  const before = plain(rows)
  const fn = compile(`exports.run = (${variable}: any[]) => {
    const taxId = (value: string | null | undefined) => value?.trim().toUpperCase().replace(/[\\s.-]/g, '') || null
    const ${map} = new Map<string, any[]>()
    ${groupCode(source, name)}
    return ${map}
  }`, `R2-exact-${name}.ts`, {}, { Map: CountedMap }).run
  const result = fn(rows) as Map<string, any[]>
  active = false
  assert.deepEqual(plain(rows), before, 'La fuente no se muta')
  sourceBefore.forEach((row, index) => assert.equal(rows[index], row, 'Referencia de fuente conservada'))
  return { result, stats }
}
function keyFor(name: GroupName, row: any) {
  return name === 'fiscal' ? row.nifCif?.trim().toUpperCase().replace(/[\s.-]/g, '') || null
    : name === 'bankDates' ? row.invoiceId : row.cuentaId
}
function checkGroups(result: Map<string, any[]>, rows: any[], name: GroupName) {
  const keys = [...new Set(rows.map(row => keyFor(name, row)).filter(key => key !== null))]
  assert.deepEqual([...result.keys()], keys, 'Orden de primera aparición de claves')
  for (const key of keys) {
    const expected = rows.filter(row => keyFor(name, row) === key)
    const actual = result.get(key)!
    assert.equal(actual.length, expected.length, 'Multiplicidad, no deduplicar')
    expected.forEach((row, index) => assert.equal(actual[index], row, 'Orden y referencia exacta'))
    assert.notEqual(actual, rows, 'Bucket nuevo: no reutilizar/mutar source')
  }
}
test('R2 Tesorería: loops exactos preservan orden, duplicados, referencias y claves normalizadas', () => {
  for (const name of Object.keys(groupPatterns) as GroupName[]) {
    const shared = { nifCif: ' B-2 ', invoiceId: 'b', cuentaId: 'b', tag: 'shared' }
    const rows = [
      { nifCif: ' A.1 ', invoiceId: 'a', cuentaId: 'a', tag: 'a-first' }, shared,
      { nifCif: 'a-1', invoiceId: 'a', cuentaId: 'a', tag: 'a-second' }, shared,
      { nifCif: null, invoiceId: '', cuentaId: '', tag: 'empty' },
      { nifCif: '  ', invoiceId: '__proto__', cuentaId: '__proto__', tag: 'opaque' },
    ]
    for (const source of [BASE_TREASURY, candidateTreasury]) checkGroups(grouped(source, name, rows).result, rows, name)
  }
})
test('R2 Tesorería: concentración causal N=1/2/32/256; N(N-1)/2 copias base, cero candidato', () => {
  for (const name of Object.keys(groupPatterns) as GroupName[]) for (const n of [1, 2, 32, 256]) {
    const rows = Array.from({ length: n }, (_, i) => ({ nifCif: ' A-1 ', invoiceId: 'one', cuentaId: 'one', i }))
    const old = grouped(BASE_TREASURY, name, rows), current = grouped(candidateTreasury, name, rows)
    checkGroups(old.result, rows, name); checkGroups(current.result, rows, name)
    assert.equal(old.stats.allocatedBuckets, n)
    assert.equal(old.stats.copiedPreviousReferences, n * (n - 1) / 2)
    assert.equal(old.stats.initializedReferenceSlots, n * (n + 1) / 2)
    assert.equal(current.stats.allocatedBuckets, 1)
    assert.equal(current.stats.copiedPreviousReferences, 0)
    assert.equal(current.stats.initializedReferenceSlots + current.stats.pushedReferences, n)
  }
})

// Fixtures C11 sintéticos y hash calculado por el core REAL. No importa el script con persist/auth.
type ConfirmingSeed = { tables: any[]; roots: any[]; documents: any[]; lines: any[] }
function liquidation(key: string, rootId: string, invoiceIds: string[], date = '2026-10-07') {
  const evidence: any = {
    id: key, confirmingId: `confirming-${key}`, banco: 'BBVA', tipoDocumento: 'LIQUIDACION', estadoDocumental: 'CUADRA',
    fechaLiquidacion: date, cuentaDepositariaId: '11111111-1111-4111-8111-111111111111',
    documentos: [{ id: `doc-${key}`, rol: 'LIQUIDACION_PDF', facturaRecibidaId: `confirming-${key}`,
      hashBinario: 'a'.repeat(64), procedencia: 'ARCHIVO_DESCARGADO_CONTROLADO', archivoControladoId: `controlled-${key}`,
      oneDriveDriveId: 'synthetic-drive', oneDriveItemId: `item-${key}`, nombreOriginal: 'synthetic.pdf' }],
    nominalCentimos: invoiceIds.length * 10000, interesesCentimos: invoiceIds.length * 100, comisionCentimos: 0,
    ivaComisionCentimos: 0, deduccionTotalCentimos: invoiceIds.length * 100, netoBancarioCentimos: invoiceIds.length * 9900,
    lineas: invoiceIds.map((id, i) => ({ id: `line-${key}-${i}`, confirmingLineaId: null, facturaEmitidaId: id,
      numeroFactura: `SYN/${id}`, nominalCentimos: 10000, fechaEmision: '2026-08-01', fechaVencimiento: null,
      interesesExplicitosCentimos: 100, comisionExplicitaCentimos: 0 })),
  }
  evidence.sourceHash = confirmingCore.hashConfirmingLiquidationEvidence(evidence)
  const snapshot = { schema: confirmingCore.CONFIRMING_LIQUIDATION_SCHEMA, liquidacionKey: key,
    confirmingId: evidence.confirmingId, sourceHash: evidence.sourceHash, documentos: evidence.documentos, lineas: evidence.lineas }
  const root = { id: rootId, confirmingId: evidence.confirmingId, key, version: 1, bank: evidence.banco,
    type: evidence.tipoDocumento, state: evidence.estadoDocumental, date, asOf: '2026-12-24', account: evidence.cuentaDepositariaId,
    nominal: evidence.nominalCentimos, interest: evidence.interesesCentimos, commission: 0, vat: 0,
    deduction: evidence.deduccionTotalCentimos, net: evidence.netoBancarioCentimos, hash: evidence.sourceHash, snapshot }
  const documents = evidence.documentos.map((d: any) => ({ ...d, liquidationId: rootId, liveDocumentId: d.facturaRecibidaId }))
  const lines = evidence.lineas.map((line: any) => ({ ...line, liquidationId: rootId, liveInvoiceId: line.facturaEmitidaId,
    liveNumber: line.numeroFactura, liveDate: line.fechaEmision, liveTotal: '100.00', liveState: 'EMITIDA', ispTotal: null, draxton: true }))
  return { evidence, root, documents, lines }
}
function seedOf(...parts: ReturnType<typeof liquidation>[]): ConfirmingSeed {
  return { tables: [{ liquidations: 'l', documents: 'd', lines: 'x' }], roots: parts.map(p => p.root),
    documents: parts.flatMap(p => p.documents), lines: parts.flatMap(p => p.lines) }
}
function interleave(parts: any[][]) {
  const result: any[] = []
  for (let index = 0; parts.some(part => index < part.length); index++) for (const part of parts) if (index < part.length) result.push(part[index])
  return result
}
function confirmingCases(): { name: string; seed: ConfirmingSeed; check: (dto: any) => void }[] {
  const a = liquidation('a', 'root-a', ['z-invoice', 'a-invoice']), b = liquidation('b', 'root-b', ['b-invoice', 'c-invoice'])
  const mixed = seedOf(a, b, liquidation('no-children', 'empty-root', []))
  mixed.roots = [b.root, a.root, b.root, mixed.roots[2]] // mismo root repetido, conserva también liquidations repetidas.
  const orphan = liquidation('orphan', 'unreferenced', ['orphan-invoice'])
  mixed.documents = interleave([b.documents, orphan.documents, a.documents])
  mixed.lines = interleave([a.lines.slice().reverse(), orphan.lines, b.lines.slice().reverse()])
  const duplicates = seedOf(liquidation('dups', 'dups-root', ['dup-invoice']))
  duplicates.documents.push(duplicates.documents[0]); duplicates.lines.push(duplicates.lines[0])
  const corrupt = seedOf(liquidation('corrupt', 'corrupt-root', ['corrupt-invoice']))
  const missing = seedOf(liquidation('missing', 'missing-root', ['missing-invoice']))
  missing.lines = []; missing.documents = []
  const concordant = seedOf(liquidation('copy-one', 'copy-one', ['concordant']), liquidation('copy-two', 'copy-two', ['concordant']))
  const differentDates = seedOf(liquidation('date-one', 'date-one', ['multiple']), liquidation('date-two', 'date-two', ['multiple'], '2026-12-14'))
  const cases = [
    { name: 'múltiples/intercaladas/roots duplicadas/huérfanos/no children', seed: mixed, check: (dto: any) => {
      assert.equal(dto.coverage, 'AVAILABLE'); assert.deepEqual(dto.warningCodes, [])
      assert.deepEqual(dto.invoices.map((x: any) => x.invoiceId), ['a-invoice', 'b-invoice', 'c-invoice', 'z-invoice'])
      assert.ok(dto.invoices.every((x: any) => x.coverage === 'PAID' && x.nominalCents === 10000 && x.paymentDateISO === '2026-10-07'))
      assert.deepEqual(dto.invoices.find((x: any) => x.invoiceId === 'b-invoice').liquidations.map((x: any) => x.liquidationId), ['root-b', 'root-b'])
    } },
    { name: 'duplicados children por misma referencia, no deduplicación', seed: duplicates, check: (dto: any) => {
      assert.equal(dto.invoices[0].coverage, 'REVIEW')
      assert.ok(dto.invoices[0].reasonCodes.includes('CONFIRMING_RELATIONAL_SNAPSHOT_MISMATCH'))
      assert.equal(dto.invoices[0].nominalCents, null); assert.equal(dto.invoices[0].paymentDateISO, null)
    } },
    { name: 'children ausentes no fabrican invoice', seed: missing, check: (dto: any) => assert.deepEqual(dto.invoices, []) },
    { name: 'documentos concordantes mantienen soporte ordenado', seed: concordant, check: (dto: any) => {
      assert.equal(dto.invoices[0].coverage, 'PAID'); assert.deepEqual(dto.invoices[0].reasonCodes, ['CONFIRMING_CONCORDANT_DOCUMENTS'])
      assert.deepEqual(dto.invoices[0].liquidations.map((x: any) => x.liquidationId), ['copy-one', 'copy-two'])
    } },
    { name: 'dos fechas no se eligen arbitrariamente', seed: differentDates, check: (dto: any) => {
      assert.equal(dto.invoices[0].coverage, 'REVIEW'); assert.ok(dto.invoices[0].reasonCodes.includes('CONFIRMING_MULTIPLE_LIQUIDATIONS'))
    } },
  ]
  for (const value of ['{invalid-json', null, [], { schema: 'WRONG' }, { ...corrupt.roots[0].snapshot, pruebaCuenta: { schema: 'WRONG' } }]) {
    const seed = plain(corrupt); seed.roots[0].snapshot = value
    cases.push({ name: `snapshot corrupto ${JSON.stringify(value)}`, seed, check: (dto: any) => {
      assert.equal(dto.invoices[0].coverage, 'REVIEW')
      assert.ok(dto.invoices[0].reasonCodes.some((x: string) => ['CONFIRMING_RELATIONAL_SNAPSHOT_MISMATCH', 'LIQUIDACION_HASH_INVALIDO', 'CONFIRMING_SNAPSHOT_INVALID'].includes(x)))
    } })
  }
  const serialized = seedOf(liquidation('json', 'json-root', ['json-invoice']))
  serialized.roots[0].snapshot = JSON.stringify(serialized.roots[0].snapshot)
  cases.push({ name: 'snapshot JSON string válido', seed: serialized, check: (dto: any) => assert.equal(dto.invoices[0].coverage, 'PAID') })
  for (const [field, value] of [
    ['liveInvoiceId', null], ['liveInvoiceId', 'other'], ['liveNumber', 'OTHER'], ['liveDate', '2026-08-02'],
    ['liveState', 'ANULADA'], ['liveTotal', '99.99'], ['liveTotal', '100.001'], ['ispTotal', '99.99'],
  ] as const) {
    const seed = seedOf(liquidation(`fk-${field}-${String(value)}`, 'fk-root', ['fk-invoice']))
    seed.lines[0][field] = value
    cases.push({ name: `FK/nominal exacto ${field}=${value}`, seed, check: (dto: any) => {
      assert.equal(dto.invoices[0].coverage, 'REVIEW'); assert.ok(dto.invoices[0].reasonCodes.includes('CONFIRMING_INVOICE_FK_OR_NOMINAL_MISMATCH'))
      assert.equal(dto.invoices[0].nominalCents, null); assert.equal(dto.invoices[0].paymentDateISO, null); assert.deepEqual(dto.invoices[0].liquidations, [])
    } })
  }
  const docFk = seedOf(liquidation('doc-fk', 'doc-fk', ['doc-fk-invoice'])); docFk.documents[0].liveDocumentId = null
  cases.push({ name: 'FK documento ausente', seed: docFk, check: (dto: any) => {
    assert.equal(dto.invoices[0].coverage, 'REVIEW'); assert.ok(dto.invoices[0].reasonCodes.includes('CONFIRMING_RELATIONAL_SNAPSHOT_MISMATCH'))
  } })
  const nonDraxton = seedOf(liquidation('not-draxton', 'not-draxton', ['not-draxton'])); nonDraxton.lines[0].draxton = false
  cases.push({ name: 'children no Draxton no crean invoice', seed: nonDraxton, check: (dto: any) => assert.deepEqual(dto.invoices, []) })
  cases.push({ name: 'población vacía', seed: seedOf(), check: (dto: any) => assert.deepEqual(dto, { invoices: [], coverage: 'AVAILABLE', warningCodes: [] }) })
  return cases
}
function queryKind(sql: string) {
  if (sql.includes('to_regclass')) return 'tables'
  if (sql.includes('FROM liquidaciones_confirming_documentales l JOIN')) return 'roots'
  if (sql.includes('FROM documentos_liquidacion_confirming d')) return 'documents'
  if (sql.includes('FROM lineas_liquidacion_confirming x')) return 'lines'
  throw Error(`R2_UNEXPECTED_QUERY:${sql}`)
}
function confirmingHarness(source: string, input: ConfirmingSeed) {
  const seed = plain(input) as ConfirmingSeed, before = plain(seed), calls: any[] = [], captures: any[] = []
  let accesses = 0
  // Instrumentación sólo de la clave que causaba el barrido global R*(L+D).
  // Los .filter de matching interno permanecen runtime REAL y no entran en este contador.
  for (const row of new Set([...seed.documents, ...seed.lines])) {
    const id = row.liquidationId
    Object.defineProperty(row, 'liquidationId', { enumerable: true, get: () => { accesses++; return id } })
    Object.freeze(row)
  }
  Object.freeze(seed.roots); Object.freeze(seed.documents); Object.freeze(seed.lines)
  const selector = source.match(confirmingOwn); assert.ok(selector)
  const instrumented = source.replace(confirmingOwn, '$1$2    __capture(root, ownLines, ownDocs)\n$3')
  const exports = compile(instrumented, CONFIRMING_PATH, {
    './bank-invoicing-core': bankCore, './confirming-liquidation-core': confirmingCore,
  }, { __capture: (root: any, lines: any[], documents: any[]) => captures.push({ root, lines, documents }) })
  const read = async () => {
    accesses = 0
    const result = await exports.readConfirmingPaidInvoiceEvidence({ $queryRawUnsafe: async (sql: string) => {
      const kind = queryKind(sql); calls.push({ kind, sql }); return seed[kind as keyof ConfirmingSeed]
    } })
    const keyAccesses = accesses
    assert.deepEqual(plain(seed), before, 'Fuente C11 completa sin mutaciones')
    return { dto: plain(result), keyAccesses }
  }
  return { read, seed, calls, captures, sum: exports.sumConfirmingPaidNominalByLiquidationDate }
}
function checkCaptures(h: ReturnType<typeof confirmingHarness>) {
  assert.equal(h.captures.length, h.seed.roots.length)
  h.captures.forEach((capture, index) => {
    assert.equal(capture.root, h.seed.roots[index])
    for (const name of ['lines', 'documents'] as const) {
      const expected = h.seed[name].filter(row => row.liquidationId === capture.root.id)
      assert.equal(capture[name].length, expected.length)
      expected.forEach((row, child) => assert.equal(capture[name][child], row, 'Child original, en orden, sin copia ni dedupe'))
      assert.notEqual(capture[name], h.seed[name], 'No usa/muta el array global como bucket')
    }
  })
}
for (const fixture of confirmingCases()) test(`R2 Confirming FULL DTO: ${fixture.name}`, async () => {
  const old = confirmingHarness(BASE_CONFIRMING, fixture.seed), current = confirmingHarness(candidateConfirming, fixture.seed)
  const a = await old.read(), b = await current.read()
  assert.deepEqual(b.dto, a.dto, 'FULL DTO, incluidos orden, null, liquidations, reasonCodes y warningCodes')
  assert.deepEqual(current.calls, old.calls, 'Mismos SELECT mockeados y orden Promise.all')
  fixture.check(b.dto); checkCaptures(old); checkCaptures(current)
  assert.deepEqual(plain(current.sum(b.dto.invoices)), plain(old.sum(a.dto.invoices)), 'Agregado nominal real completo')
  assert.deepEqual(current.calls.map(x => x.kind), ['tables', 'roots', 'documents', 'lines'])
  for (const call of current.calls) {
    assert.match(call.sql, call.kind === 'tables' ? /LIMIT 1\s*$/ : /LIMIT 25001\s*$/)
    assert.doesNotMatch(call.sql, /\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\b/i)
  }
})
test('R2 Confirming concentración causal: accesos de clave independientes de roots; bucket reutilizado para roots duplicadas', async () => {
  let indexReads: number | undefined
  for (const rootCount of [1, 2, 16, 64]) {
    const part = liquidation('concentrated', 'concentrated-root', ['paid-invoice'])
    const seed = seedOf(part)
    seed.roots = Array.from({ length: rootCount }, () => part.root)
    const orphan = liquidation('unmatched', 'unmatched-root', ['orphan'])
    seed.lines.push(...orphan.lines); seed.documents.push(...orphan.documents)
    const old = confirmingHarness(BASE_CONFIRMING, seed), current = confirmingHarness(candidateConfirming, seed)
    const a = await old.read(), b = await current.read(), children = seed.lines.length + seed.documents.length
    assert.deepEqual(b.dto, a.dto)
    assert.equal(a.keyAccesses, rootCount * children)
    if (indexReads === undefined) {
      indexReads = b.keyAccesses
      assert.ok(indexReads === children || indexReads === 2 * children, 'Una o dos lecturas get/set de clave por child en el único índice')
    }
    assert.equal(b.keyAccesses, indexReads, 'Mismo número de accesos aunque R pase de 1 a 64; sin rescans por root')
    checkCaptures(old); checkCaptures(current)
    for (let index = 1; index < rootCount; index++) for (const name of ['lines', 'documents'] as const) {
      assert.notEqual(old.captures[index][name], old.captures[0][name], 'Base asignaba un nuevo .filter por root')
      assert.equal(current.captures[index][name], current.captures[0][name], 'Candidato reutiliza el bucket, no .slice/spread')
    }
  }
})
for (const tables of [[], [{ liquidations: null, documents: 'd', lines: 'x' }], [{ liquidations: 'l', documents: null, lines: 'x' }],
  [{ liquidations: 'l', documents: 'd', lines: null }], [{ liquidations: 'l', documents: 'd' }],
  [{ liquidations: 'l', documents: 'd', lines: 'x', extra: 'unexpected' }],
  [{ liquidations: 'l', documents: 'd', lines: 'x' }, { liquidations: 'l', documents: 'd', lines: 'x' }],
]) test(`R2 Confirming missing tables UNAVAILABLE: ${JSON.stringify(tables)}`, async () => {
  const seed = seedOf(liquidation('unavailable', 'unavailable', ['must-not-read'])); seed.tables = tables
  const old = confirmingHarness(BASE_CONFIRMING, seed), current = confirmingHarness(candidateConfirming, seed)
  const a = await old.read(), b = await current.read()
  assert.deepEqual(b.dto, a.dto)
  assert.deepEqual(b.dto, { invoices: [], coverage: 'UNAVAILABLE', warningCodes: ['CONFIRMING_DOCUMENTAL_UNAVAILABLE'] })
  assert.deepEqual(current.calls, old.calls); assert.deepEqual(current.calls.map(x => x.kind), ['tables'])
  assert.equal(b.keyAccesses, 0); assert.deepEqual(current.captures, [])
})
for (const kind of ['roots', 'documents', 'lines'] as const) test(`R2 Confirming 25001 en ${kind}: rechazo antes de indexar/producir DTO, sólo mocks`, async () => {
  async function outcome(source: string) {
    const calls: any[] = []; let touched = 0
    const sentinel: any = {}
    for (const key of ['id', 'liquidationId']) Object.defineProperty(sentinel, key, { get() { touched++; throw Error('R2_SENTINEL_TOUCHED') } })
    const exports = compile(source, CONFIRMING_PATH, { './bank-invoicing-core': bankCore, './confirming-liquidation-core': confirmingCore })
    const db = { $queryRawUnsafe: async (sql: string) => {
      const query = queryKind(sql); calls.push({ query, sql })
      if (query === 'tables') return [{ liquidations: 'l', documents: 'd', lines: 'x' }]
      return Array.from({ length: query === kind ? 25001 : 1 }, () => sentinel)
    } }
    await assert.rejects(() => exports.readConfirmingPaidInvoiceEvidence(db), (error: any) => error.message === 'CONFIRMING_PAID_READ_LIMIT')
    assert.equal(touched, 0, 'Todos los checked deben completarse antes de construir índices')
    assert.deepEqual(calls.map(x => x.query), ['tables', 'roots', 'documents', 'lines'])
    calls.slice(1).forEach(x => assert.match(x.sql, /LIMIT 25001\s*$/))
    return calls
  }
  assert.deepEqual(await outcome(candidateConfirming), await outcome(BASE_CONFIRMING))
})

// Snapshot Tesorería FULL DTO: diecisiete readers mockeados, consumidores puros reales.
const readerNames = ['population', 'evidence', 'accounts', 'balances', 'metadata', 'fiscal', 'suppliers', 'payroll',
  'taxes', 'installments', 'remittances', 'returns', 'settlements', 'legacy', 'bankDates', 'orphanIsp', 'b6Returns'] as const
const boundedNames = readerNames.filter(name => name !== 'population' && name !== 'evidence')
function treasurySeed(): Record<string, any> {
  const metas = [
    { id: 'aapp', cliente: 'Administración sintética', cif: ' A-1 ', formaCobro: 'otro', fecha: day('2026-12-10') },
    { id: 'amb-fiscal', cliente: 'Fiscal ambiguo', cif: 'B.2', formaCobro: 'otro', fecha: day('2026-12-10') },
    { id: 'confirming', cliente: 'Confirming sintético', cif: 'C-3', formaCobro: 'confirming', fecha: day('2026-12-19') },
    { id: 'transfer', cliente: 'Cliente transferencia', cif: 'T-4', formaCobro: 'transferencia', fecha: day('2026-12-01') },
    { id: 'paid', cliente: 'Cliente transferencia', cif: 'T.4', formaCobro: 'transferencia', fecha: day('2026-12-01') },
    { id: 'returned', cliente: 'Cliente devuelto', cif: null, formaCobro: 'remesa', fecha: day('2026-12-01') },
    { id: 'review', cliente: 'Confirming revisión', cif: 'C.3', formaCobro: 'confirming', fecha: day('2026-12-19') },
    { id: 'remittance-member', cliente: 'Remesa sintética', cif: null, formaCobro: 'remesa', fecha: day('2026-12-10') },
    { id: 'no-fiscal', cliente: '  Nombre sintético  ', cif: null, formaCobro: 'otro', fecha: day('2026-12-10') },
  ].map((row, index) => ({ ...row, numFactura: `SYN/${row.id}`, fechaVencimiento: null, estado: 'EMITIDA', facturaISPId: index + 1,
    facturaISP: { idCliente: index + 100, remesaId: row.id === 'remittance-member' ? 1 : row.id === 'returned' ? 3 : null } }))
  const direct = (invoiceId: string, cents: number, tag: string) => ({ invoiceId, lineId: tag, movementId: tag, signedCents: cents,
    active: true, documentActive: true, documentKind: 'FACTURA_EMITIDA', wrapperTargetCents: 10000, operationApplied: true,
    operationReverted: false, movementJustified: true, physicalBankCents: cents, sumAllActiveCents: cents,
    activeDocumentLineCount: 1, allActiveLinesApplied: true })
  const population = bankCore.calculateBankInvoicing({
    invoices: metas.map(row => ({ id: row.id, sourceTotalText: row.id === 'review' ? 'bad' : '100.00', b2Economic: true,
      numFactura: row.numFactura, cliente: row.cliente, fechaISO: row.fecha.toISOString().slice(0, 10), fechaVencimientoISO: null, facturaISPId: row.facturaISPId })),
    directDocumentLines: [direct('transfer', 2500, 't1'), direct('transfer', 2500, 't2'), direct('paid', 10000, 'p1')],
  })
  // Reader mock de un residual B7 válido de remesa (no se invoca runtime B6 ni heurísticas).
  const returned = population.invoices.find((row: any) => row.invoiceId === 'returned')
  Object.assign(returned, { paidDocumentaryCents: 5000, remainingCents: 5000, paymentSources: ['B4_REMESA'], cashCents: null, attributableCashDifferenceCents: null })
  const fiscalShared = { nifCif: ' B-2 ', tipo: 'AAPP', plazoVencimiento: 30 }
  const bankShared = { invoiceId: 'transfer', fecha: day('2026-12-23'), importe: '2500' }
  const balanceShared = { id: 'duplicate', cuentaId: 'duplicate', fechaOperacion: day('2026-12-23'), importe: 0, saldo: 0 }
  const accounts = ['unique', 'ambiguous', 'single', 'duplicate', 'invalid', 'empty'].map(id => ({ id, banco: 'SINTETICO', alias: id,
    iban: `SYNTHETIC-${id}-0001`, activa: id !== 'empty', fechaCorteExtracto: day('2026-12-23') }))
  return {
    population, evidence: metas.map(row => ({ invoiceId: row.id, ispPaid: false, returned: row.id === 'returned', remittancePaid: false,
      paymentDateISO: null, remittanceId: null, contractReferences: [], series: null, concept: null,
      draxton: row.id === 'confirming' || row.id === 'review' })),
    accounts, metadata: metas,
    fiscal: [{ nifCif: 'A.1', tipo: 'AAPP', plazoVencimiento: 15 }, fiscalShared,
      { nifCif: 'C3', tipo: 'PRIVADA', plazoVencimiento: 10 }, fiscalShared,
      { nifCif: 'T4', tipo: 'PRIVADA', plazoVencimiento: 20 }, { nifCif: null, tipo: 'AAPP', plazoVencimiento: 1 }],
    balances: [
      { id: 'unique-last', cuentaId: 'unique', fechaOperacion: day('2026-12-23'), importe: 2, saldo: 12 },
      { id: 'cycle-plus', cuentaId: 'ambiguous', fechaOperacion: day('2026-12-23'), importe: 1, saldo: 11 }, balanceShared,
      { id: 'one', cuentaId: 'single', fechaOperacion: day('2026-12-23'), importe: 1, saldo: 7.25 },
      { id: 'unique-first', cuentaId: 'unique', fechaOperacion: day('2026-12-23'), importe: 1, saldo: 10 },
      { id: 'cycle-minus', cuentaId: 'ambiguous', fechaOperacion: day('2026-12-23'), importe: -1, saldo: 10 }, balanceShared,
      { id: 'bad-null', cuentaId: 'invalid', fechaOperacion: day('2026-12-23'), importe: 1, saldo: null },
      { id: 'bad-known', cuentaId: 'invalid', fechaOperacion: day('2026-12-23'), importe: 1, saldo: 1 },
      { id: 'orphan-balance', cuentaId: 'not-an-account', fechaOperacion: day('2026-12-23'), importe: 1, saldo: 9000 },
    ],
    bankDates: [bankShared, { invoiceId: 'paid', fecha: day('2026-12-20'), importe: '10000' },
      { invoiceId: 'orphan-invoice', fecha: day('2026-12-21'), importe: '1' }, bankShared],
    suppliers: [
      { id: 'supplier-a', proveedor: 'Proveedor A', cif: 'A1', numFactura: 'SYN/S1', fecha: day('2026-12-10'), fechaVencimiento: null, total: '100.00' },
      { id: 'supplier-amb', proveedor: 'Proveedor ambiguo', cif: 'B2', numFactura: 'SYN/S2', fecha: day('2026-12-10'), fechaVencimiento: null, total: '20.00' },
      { id: 'supplier-review', proveedor: 'Proveedor revisión', cif: null, numFactura: null, fecha: day('2026-12-10'), fechaVencimiento: day('2026-12-26'), total: '30.00' },
      { id: 'supplier-credit', proveedor: 'Abono', cif: null, numFactura: 'SYN/CREDIT', fecha: day('2026-12-10'), fechaVencimiento: null, total: '-10.00' },
    ],
    payroll: [{ id: 'payroll-a', mes: 12, anio: 2026, netoPercibir: '50.00' }, { id: 'payroll-b', mes: 12, anio: 2026, netoPercibir: null }],
    taxes: [{ id: 1, titulo: 'IVA sintético', organismo: 'hacienda', importe: '20.00', fechaLimite: day('2026-12-28'), _count: { pagos: 0 } },
      { id: 2, titulo: 'Parent sustituido', organismo: 'hacienda', importe: '999.00', fechaLimite: day('2026-12-28'), _count: { pagos: 1 } }],
    installments: [{ id: 3, documentoId: 2, numeroCuota: 1, importe: '10.00', fechaVencimiento: day('2026-12-27'), documento: { titulo: 'Parent sustituido', organismo: 'hacienda' } }],
    remittances: [{ id: 1, nombre: 'Remesa cubierta', fecha: day('2026-12-10'), totalImporte: '100.00', remesado: true,
      conciliacion: { estado: 'PENDIENTE', pendienteAbonar: '100.00', subRemesas: [{ id: 'sub-a', fechaVencimiento: day('2026-12-29'), importe: '100.00', cobrado: false, movimientoBancarioId: null }] } }],
    returns: [{ id: 'legacy-return', nombreCliente: 'Cliente devuelto', numeroFactura: 'SYN/returned', fechaDevolucion: day('2026-12-22'), motivoBanco: 'SYN', motivo: null, facturaId: 6, movimientoBancarioId: 'return-movement' }],
    settlements: [{ tipo: 'proveedores', sourceId: 'supplier-a', documentos: 1, objetivo: -10000, importe: '-1000', valido: true },
      { tipo: 'proveedores', sourceId: 'supplier-review', documentos: 2, objetivo: -3000, importe: '-100', valido: true }],
    legacy: [{ tipo: 'proveedores', sourceId: 'supplier-a', importe: '-5.00' }],
    orphanIsp: [{ id: 901, idCliente: 1, nombreCompleto: 'ISP huérfano', nifCif: null, numeroDocumento: 'SYN/ORPHAN', totalPendiente: '40.00', remesaId: 9, situacion: 'PENDIENTE' }],
    b6Returns: [],
  }
}
function treasuryQueryKind(sql: string) {
  if (sql.includes('WITH latest_balance_day AS')) return 'balances'
  if (sql.includes('WITH proof AS')) return 'settlements'
  if (sql.includes('WITH sources AS')) return 'legacy'
  if (sql.includes('AS "invoiceId"')) return 'bankDates'
  if (sql.includes('FROM asignaciones_devolucion_remesa_b6 a')) return 'b6Returns'
  throw Error(`R2_UNEXPECTED_TREASURY_QUERY:${sql}`)
}
function treasuryHarness(source: string, input: Record<string, any>, options: { fail?: string; tooMany?: string } = {}) {
  const seed = plain(input), before = plain(seed), calls: any[] = []; let guards = 0
  const readRows = async (name: string, query: any) => {
    calls.push(['reader', name, plain(query)])
    if (options.fail === name) throw Error(`R2_READER_FAILURE:${name}`)
    if (options.tooMany === name) return Array.from({ length: 25001 }, () => ({ sentinel: name }))
    return seed[name]
  }
  const tx: any = {
    $executeRaw: async (parts: any) => { calls.push(['execute-mock', parts.join('')]); return 0 },
    $queryRawUnsafe: async (sql: string) => readRows(treasuryQueryKind(sql), sql),
  }
  const delegates = { cuentaBancaria: 'accounts', facturaEmitida: 'metadata', entidadFiscal: 'fiscal', facturaRecibida: 'suppliers',
    nomina: 'payroll', documentoAAPP: 'taxes', pagoFraccionado: 'installments', remesa: 'remittances', devolucionRemesa: 'returns', factura: 'orphanIsp' }
  for (const [delegate, name] of Object.entries(delegates)) tx[delegate] = { findMany: (query: any) => readRows(name, query) }
  const guard = async (db?: any) => {
    guards++; calls.push(['guard', db === tx ? 'SAME_TX' : 'BEFORE'])
    if (options.fail === `guard-${guards}`) throw Error(`R2_GUARD_FAILURE:${guards}`)
  }
  const prisma = { $transaction: async (fn: any, opts: any) => {
    calls.push(['transaction', plain(opts)])
    try { const value = await fn(tx); calls.push(['commit-mock']); return value }
    catch (error) { calls.push(['rollback-mock']); throw error }
  } }
  const exports = compile(source, TREASURY_PATH, {
    '@prisma/client': { Prisma: { TransactionIsolationLevel: { RepeatableRead: 'RepeatableRead' } } },
    '@/lib/prisma': { __esModule: true, default: prisma },
    '@/lib/finanzas/finance-runtime-safety': { assertFinanceRuntimeReady: guard },
    '@/lib/finanzas/bank-invoicing-db': { readBankInvoicingPopulation: async (db: any, opts: any) => {
      assert.equal(db, tx); assert.equal(opts.enabled, true); await opts.assertIsolatedStaging(); return readRows('population', { enabled: opts.enabled })
    } },
    '@/lib/finanzas/paid-invoices-collection-db': { readPaidInvoiceCollectionEvidence: (db: any) => {
      assert.equal(db, tx); return readRows('evidence', null)
    } },
    '@/lib/finanzas/paid-invoices-report': paidReport,
    '@/lib/finanzas/invoice-economic-filter': { facturaEconomicaWhere: { syntheticEconomic: true } },
    '@/lib/finanzas/bank-order-by-balance': bankOrder,
    './core': treasuryCore, './returns': returnsCore,
  }, {}, FixedDate)
  const read = async () => {
    try { return plain(await exports.readTreasurySnapshot()) }
    finally { assert.deepEqual(plain(seed), before, 'Todos los inputs de los 17 readers intactos') }
  }
  return { read, calls, seed }
}
function treasuryFlows(dto: any) { return [...dto.semanas.flatMap((row: any) => row.detalle), ...dto.sinProgramar] }
async function compareTreasury(seed: Record<string, any>, options: { fail?: string; tooMany?: string } = {}) {
  const old = treasuryHarness(BASE_TREASURY, seed, options), current = treasuryHarness(candidateTreasury, seed, options)
  const outcome = async (h: ReturnType<typeof treasuryHarness>) => {
    try { return { dto: await h.read() } } catch (error: any) { return { error: { name: error.name, message: error.message } } }
  }
  const a = await outcome(old), b = await outcome(current)
  assert.deepEqual(b, a, 'FULL TreasurySnapshot o mismo rechazo, sin proyección parcial')
  assert.deepEqual(current.calls, old.calls, 'Guards, 17 lectores, SQL literal/argumentos, aislamiento y commit/rollback iguales')
  return { result: b, old, current }
}
test('R2 Tesorería FULL DTO: 17 readers, realtime fixed, ambigüedad fiscal length=1 y balances, fechas/consumidores reales', async () => {
  const { result, current } = await compareTreasury(treasurySeed())
  assert.ok('dto' in result); const dto = result.dto
  assert.equal(dto.generadoEn, NOW); assert.equal(dto.desde, '2026-12-24'); assert.equal(dto.hasta, '2027-03-23')
  const readers = current.calls.filter(x => x[0] === 'reader')
  assert.equal(readers.length, 17); assert.deepEqual(readers.map(x => x[1]).sort(), [...readerNames].sort())
  for (const [, name, query] of readers) if (!['population', 'evidence'].includes(name)) {
    if (typeof query === 'string') { assert.match(query, /LIMIT 25001\s*$/); assert.doesNotMatch(query, /\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\b/i) }
    else assert.equal(query.take, 25001)
  }
  assert.deepEqual(current.calls[0], ['guard', 'BEFORE'])
  assert.deepEqual(current.calls[1], ['transaction', { isolationLevel: 'RepeatableRead', maxWait: 10000, timeout: 60000 }])
  assert.deepEqual(current.calls[2], ['execute-mock', 'SET TRANSACTION READ ONLY'])
  assert.equal(current.calls.filter(x => x[0] === 'guard').length, 3)
  assert.deepEqual(current.calls.at(-1), ['commit-mock'])
  const account = (id: string) => dto.cuentas.find((row: any) => row.id === id)
  assert.equal(account('unique').saldoCentimos, 1200)
  assert.equal(account('single').saldoCentimos, 725, 'length=1 con order null NO se vuelve ambiguo')
  assert.equal(account('duplicate').saldoCentimos, 0, 'No eliminar filas idénticas')
  assert.equal(account('ambiguous').saldoCentimos, null); assert.equal(account('invalid').saldoCentimos, null); assert.equal(account('empty').saldoCentimos, null)
  assert.equal(dto.saldoConocidoCentimos, 1925); assert.equal(dto.cuentasSinSaldo, 3)
  assert.ok(dto.avisos.some((value: string) => value.includes('orden ambiguo')))
  const flows = treasuryFlows(dto), flow = (id: string) => flows.find((row: any) => row.id === id)
  assert.equal(flow('emitida:aapp').categoria, 'administraciones'); assert.equal(flow('emitida:aapp').fecha, '2026-12-25')
  assert.equal(flow('emitida:amb-fiscal').categoria, 'otrosCobros'); assert.equal(flow('emitida:amb-fiscal').fecha, null, 'Dos referencias fiscales iguales siguen siendo ambiguas')
  assert.equal(flow('proveedor:supplier-a').importeCentimos, 8500); assert.equal(flow('proveedor:supplier-amb').fecha, null)
  assert.equal(flow('proveedor:supplier-review').importeCentimos, null)
  assert.equal(flow('remesa:sub-a').importeCentimos, 10000); assert.equal(flow('emitida:remittance-member'), undefined)
  assert.equal(dto.confirming.find((row: any) => row.id === 'confirming').fecha, '2026-12-29')
  assert.equal(dto.confirming.find((row: any) => row.id === 'review').importeCentimos, null)
  assert.equal(dto.clientes.find((row: any) => row.id === 'fiscal:T4').ultimaFechaPago, '2026-12-23', 'BankDates duplicadas suman 5000 exactos; latest real')
  assert.equal(dto.devoluciones[0].pendienteCentimos, 5000)
  assert.equal(flow('isp:901').importeCentimos, null)
  assert.equal(flow('impuesto:2'), undefined, 'Cuotas sustituyen parent, sin duplicar deuda')
})
test('R2 Tesorería FULL DTO: BankDates desordenadas/inexactas/futuras y fiscal única/duplicada conservan consumidores', async () => {
  for (const variant of ['unique-fiscal', 'bad-sum', 'future-date', 'empty-groups'] as const) {
    const seed = treasurySeed()
    if (variant === 'unique-fiscal') seed.fiscal = seed.fiscal.filter((row: any, index: number) => index !== 3)
    if (variant === 'bad-sum') seed.bankDates = seed.bankDates.map((row: any) => row.invoiceId === 'transfer' ? { ...row, importe: '2499' } : row)
    if (variant === 'future-date') seed.bankDates = seed.bankDates.map((row: any) => row.invoiceId === 'transfer' ? { ...row, fecha: day('2026-12-25') } : row)
    if (variant === 'empty-groups') { seed.fiscal = []; seed.bankDates = []; seed.balances = [] }
    const { result } = await compareTreasury(seed); assert.ok('dto' in result)
    if (variant === 'unique-fiscal') {
      const flow = treasuryFlows(result.dto).find((row: any) => row.id === 'emitida:amb-fiscal')
      assert.equal(flow.categoria, 'administraciones'); assert.equal(flow.fecha, '2027-01-09')
    }
    if (variant === 'bad-sum' || variant === 'future-date') assert.equal(result.dto.clientes.find((row: any) => row.id === 'fiscal:T4').ultimaFechaPago, '2026-12-20')
    if (variant === 'empty-groups') assert.equal(result.dto.cuentasSinSaldo, seed.accounts.length)
  }
})
for (const name of boundedNames) test(`R2 Tesorería 25001 ${name}: conserva rechazo completo, guardas y rollback sin SQL`, async () => {
  const { result, current } = await compareTreasury(treasurySeed(), { tooMany: name })
  assert.deepEqual(result, { error: { name: 'Error', message: 'TESORERIA_POBLACION_INCOMPLETA' } })
  assert.equal(current.calls.filter(x => x[0] === 'reader').length, 17)
  assert.ok(current.calls.some(x => x[0] === 'rollback-mock')); assert.ok(!current.calls.some(x => x[0] === 'commit-mock'))
})
test('R2 Tesorería subRemesas 25001 conserva bound anidado, sin modificar consultas', async () => {
  const seed = treasurySeed(); seed.remittances[0].conciliacion.subRemesas = Array.from({ length: 25001 }, () => ({ sentinel: true }))
  const { result, current } = await compareTreasury(seed)
  assert.deepEqual(result, { error: { name: 'Error', message: 'TESORERIA_POBLACION_INCOMPLETA' } })
  assert.ok(!current.calls.some(x => x[0] === 'commit-mock'))
})
for (const fail of ['guard-1', 'guard-2', 'guard-3', 'balances', 'fiscal', 'bankDates', 'evidence']) test(`R2 Tesorería fallo ${fail}: no éxito parcial ni elusión de guardas`, async () => {
  const { result, current } = await compareTreasury(treasurySeed(), { fail })
  assert.ok('error' in result); assert.ok(!current.calls.some(x => x[0] === 'commit-mock'))
})
