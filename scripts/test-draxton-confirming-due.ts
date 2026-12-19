/* Synthetic, reusable regression: no DB, Graph, ISP, writes or build.
 * PATH=/home/ubuntu/.nvm/versions/node/v22.13.0/bin:$PATH node_modules/.bin/tsx --test scripts/test-draxton-confirming-due.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { calculateBankInvoicing, exactSourceCents, type BankCoverage } from '../lib/finanzas/bank-invoicing-core'
import { buildPaidInvoicesReport } from '../lib/finanzas/paid-invoices-report'
import type { PaidInvoiceCollectionEvidence } from '../lib/finanzas/paid-invoices-collection-db'
import type { ConfirmingPaidInvoiceEvidence, ConfirmingPaidInvoiceRead } from '../lib/finanzas/confirming-paid-evidence'
import { buildDraxtonFinanceReport, type DraxtonFiscalInvoice } from '../lib/finanzas/draxton-finance-report'
import { renderDraxtonFinanceHtml } from '../lib/finanzas/draxton-finance-html'

const today = '2026-12-18'
const bank: BankCoverage = { status: 'KNOWN', asOf: '2026-12-01', activeAccountCount: 1, accountsWithKnownCutoff: 1 }
type InvoiceSpec = { id: string; due?: string | null; total?: string; issue?: string; paid?: 'B4' | 'ISP' | 'CONFIRMING'; returned?: boolean; review?: boolean; proof?: 'PAID' | 'REVIEW' | 'UNAVAILABLE' }
function fixture(specs: InvoiceSpec[]) {
  const fiscal: DraxtonFiscalInvoice[] = specs.map(s => ({ id: s.id, numero: `SYN-${s.id}`, fecha: s.issue ?? '2026-01-01', cliente: 'Sociedad sintética',
    baseText: s.total ?? '100.00', ivaText: '0.00', totalText: s.total ?? '100.00', estadoFiscal: 'EMITIDA',
    ...(Object.hasOwn(s, 'due') ? { fechaVencimiento: s.due } : {}) }))
  const proofs: ConfirmingPaidInvoiceEvidence[] = specs.filter(s => s.paid === 'CONFIRMING' || s.proof).map(s => ({
    invoiceId: s.id, coverage: s.proof ?? 'PAID', nominalCents: 10000, paymentDateISO: '2026-12-03',
    liquidations: [{ liquidationId: `liq-${s.id}`, confirmingId: 'confirming-synthetic', version: 1, sourceHash: 'a'.repeat(64) }], reasonCodes: [],
  }))
  const confirming: ConfirmingPaidInvoiceRead = { invoices: proofs, coverage: 'AVAILABLE', warningCodes: [] }
  const population = calculateBankInvoicing({ bankCoverage: bank,
    invoices: specs.map(s => ({ id: s.id, sourceTotalText: s.total ?? '100.00', b2Economic: true, numFactura: `SYN-${s.id}`, cliente: 'Sociedad sintética',
      fechaISO: s.issue ?? '2026-01-01', fechaVencimientoISO: null, facturaISPId: null })),
    directDocumentLines: specs.filter(s => s.paid === 'B4').map(s => {
      const cents = exactSourceCents(s.total ?? '100.00')!
      return { lineId: `line-${s.id}`, movementId: `movement-${s.id}`, invoiceId: s.id, signedCents: cents,
        active: true, documentActive: true, documentKind: 'FACTURA_EMITIDA' as const, wrapperTargetCents: cents,
        operationApplied: true, operationReverted: false, movementJustified: true, physicalBankCents: cents, sumAllActiveCents: cents,
        activeDocumentLineCount: 1, allActiveLinesApplied: true }
    }),
  })
  const evidence: PaidInvoiceCollectionEvidence[] = specs.map(s => ({ invoiceId: s.id, ispPaid: s.paid === 'ISP', returned: s.returned === true,
    remittancePaid: false, paymentDateISO: s.paid ? '2026-12-03' : null, remittanceId: null, contractReferences: ['Contrato sintético'], series: null,
    concept: null, draxton: true, ...(s.review ? { invalidReason: 'SYNTHETIC_REVIEW' } : {}),
    ...(proofs.some(p => p.invoiceId === s.id) ? { confirming: proofs.find(p => p.invoiceId === s.id)! } : {}) }))
  const report = buildPaidInvoicesReport(population, { grupo: 'DRAXTON', fechaEmisionDesdeISO: '2026-01-01', fechaEmisionHastaISO: '2026-12-31' }, evidence)
  assert.deepEqual(report.diagnostics, [])
  return { report, confirming, fiscal, population }
}
function build(specs: InvoiceSpec[], asOf: Date | string = today) {
  const f = fixture(specs)
  return buildDraxtonFinanceReport(2026, f.report, f.confirming, f.fiscal, bank, asOf)
}
const rowOf = (data: ReturnType<typeof build>, id: string) => data.detalle.find(row => row.id === id)!

for (const [label, due, state, missing, future, unknown] of [
  ['futuro explícito', '2026-12-19', 'Aún no vence', 0, 1, 0],
  ['hoy explícito', today, 'Falta liquidación', 1, 0, 0],
  ['pasado explícito', '2026-12-17', 'Falta liquidación', 1, 0, 0],
  ['futuro del año siguiente', '2027-04-01', 'Aún no vence', 0, 1, 0],
  ['fecha ausente', undefined, 'Fecha de pago sin confirmar', 0, 0, 1],
  ['fecha null', null, 'Fecha de pago sin confirmar', 0, 0, 1],
  ['día imposible', '2026-02-30', 'Fecha de pago sin confirmar', 0, 0, 1],
  ['fecha inválida', 'invalid', 'Fecha de pago sin confirmar', 0, 0, 1],
  ['fecha vacía', '', 'Fecha de pago sin confirmar', 0, 0, 1],
  ['formato ambiguo', '18/12/2026', 'Fecha de pago sin confirmar', 0, 0, 1],
  ['basura tras fecha', '2026-12-17-invalid', 'Fecha de pago sin confirmar', 0, 0, 1],
] as const) {
  test(`${label}: estado sin inferir plazo ni deuda`, () => {
    const data = build([{ id: 'invoice', ...(due !== undefined ? { due } : {}) }])
    const row = data.detalle[0]
    assert.equal(row.fechaPagoPrevista, unknown ? null : due)
    assert.equal(row.estadoLiquidacion, state)
    assert.equal(row.faltaLiquidacion, missing === 1)
    assert.deepEqual([data.confirming.faltan, data.confirming.aunNoVence, data.confirming.fechaPagoSinConfirmar], [missing, future, unknown])
    assert.equal(row.situacion, 'SIN CONFIRMAR')
    assert.equal(row.pendiente, 100)
  })
}

test('60 cobradas por otros medios no necesitan confirming ni entran en ningún faltante', () => {
  const data = build(Array.from({ length: 60 }, (_, n) => ({ id: `native-${n}`, due: n % 3 === 0 ? null : n % 3 === 1 ? '2026-12-17' : '2027-04-01', paid: n % 2 === 0 ? 'ISP' : 'B4' })))
  assert.equal(data.resumen.cobradas, 60)
  assert.equal(data.resumen.totalCobrado, 6000)
  assert.equal(data.resumen.totalPendiente, 0)
  assert.deepEqual([data.confirming.faltan, data.confirming.aunNoVence, data.confirming.fechaPagoSinConfirmar], [0, 0, 0])
  assert.equal(data.confirming.facturas, 0)
  assert.equal(data.confirming.nominal, 0)
  assert(data.detalle.every(row => row.situacion === 'COBRADA' && !row.faltaLiquidacion && row.estadoLiquidacion === null))
})

test('confirming cobrado conserva nominal, fechas y documentos concordantes sin doble cómputo', () => {
  const f = fixture([{ id: 'confirmed', paid: 'CONFIRMING', due: '2027-01-01' }])
  f.confirming.invoices[0].liquidations.push({ liquidationId: 'concordant', confirmingId: 'other', version: 2, sourceHash: 'b'.repeat(64) })
  f.confirming.invoices[0].reasonCodes.push('CONFIRMING_CONCORDANT_DOCUMENTS')
  const before = JSON.stringify(f)
  const data = buildDraxtonFinanceReport(2026, f.report, f.confirming, f.fiscal, bank, today)
  assert.equal(data.resumen.totalCobrado, 100)
  assert.equal(data.confirming.facturas, 1)
  assert.equal(data.confirming.nominal, 100)
  assert.equal(data.confirming.composicionRepetida, 1)
  assert.deepEqual(data.confirming.porFechaLiquidacion, [{ fechaLiquidacionISO: '2026-12-03', nominal: 100, facturas: 1 }])
  assert.deepEqual([data.confirming.faltan, data.confirming.aunNoVence, data.confirming.fechaPagoSinConfirmar], [0, 0, 0])
  assert.equal(data.detalle[0].estadoLiquidacion, null)
  assert.equal(data.detalle[0].fechaCobro, '2026-12-03')
  assert.equal(data.detalle[0].liquidacionReferencias.length, 2)
  assert.equal(JSON.stringify(f), before, 'no se mutan report.items, pruebas ni población B7')
})

test('review/unavailable no prueban liquidación; siguen la fecha explícita', () => {
  const data = build([{ id: 'future', due: '2027-01-01', proof: 'REVIEW' }, { id: 'past', due: '2026-12-17', proof: 'UNAVAILABLE' }, { id: 'unknown', proof: 'REVIEW' }])
  assert.equal(rowOf(data, 'future').estadoLiquidacion, 'Aún no vence')
  assert.equal(rowOf(data, 'past').estadoLiquidacion, 'Falta liquidación')
  assert.equal(rowOf(data, 'unknown').estadoLiquidacion, 'Fecha de pago sin confirmar')
  assert.deepEqual([data.confirming.faltan, data.confirming.aunNoVence, data.confirming.fechaPagoSinConfirmar], [1, 1, 1])
})

test('devueltas y por revisar conservan su situación, sin deducir vencimiento de emisión', () => {
  const data = build([{ id: 'returned', due: '2027-01-01', returned: true }, { id: 'review', review: true }, { id: 'due-review', review: true, due: today }])
  assert.equal(rowOf(data, 'returned').situacion, 'DEVUELTA')
  assert.equal(rowOf(data, 'returned').estadoLiquidacion, 'Aún no vence')
  assert.equal(rowOf(data, 'review').situacion, 'POR REVISAR')
  assert.equal(rowOf(data, 'review').estadoLiquidacion, 'Fecha de pago sin confirmar')
  assert.equal(rowOf(data, 'due-review').faltaLiquidacion, true)
  assert.deepEqual([data.confirming.faltan, data.confirming.aunNoVence, data.confirming.fechaPagoSinConfirmar], [1, 1, 1])
})

test('rectificativas negativas conservan signos de facturado, cobrado y pendiente', () => {
  const data = build([{ id: 'positive', paid: 'B4', total: '0.07', due: today }, { id: 'credit', paid: 'B4', total: '-0.05', due: today }, { id: 'pending-credit', total: '-0.03', due: '2027-01-01' }])
  assert.equal(rowOf(data, 'credit').cobrado, -0.05)
  assert.equal(rowOf(data, 'credit').total, -0.05)
  assert.equal(rowOf(data, 'credit').pendiente, 0)
  assert.equal(rowOf(data, 'credit').faltaLiquidacion, false)
  assert.equal(rowOf(data, 'pending-credit').pendiente, -0.03)
  assert.equal(data.resumen.totalBase, -0.01)
  assert.equal(data.resumen.totalTotal, -0.01)
  assert.equal(data.resumen.totalCobrado, 0.02)
  assert.equal(data.resumen.totalPendiente, -0.03)
  assert.equal(data.porMes[0].total, -0.01)
  assert.equal(data.porSociedad[0].cobrado, 0.02)
})

test('asOf usa Europe/Madrid en invierno y verano, no corte bancario ni TZ del proceso', () => {
  assert.equal(build([{ id: 'winter', due: '2026-12-19' }], new Date('2026-12-18T22:59:59Z')).detalle[0].estadoLiquidacion, 'Aún no vence')
  assert.equal(build([{ id: 'winter', due: '2026-12-19' }], new Date('2026-12-18T23:00:00Z')).detalle[0].estadoLiquidacion, 'Falta liquidación')
  assert.equal(build([{ id: 'summer', due: '2026-07-02' }], new Date('2026-07-01T21:59:59Z')).detalle[0].estadoLiquidacion, 'Aún no vence')
  assert.equal(build([{ id: 'summer', due: '2026-07-02' }], new Date('2026-07-01T22:00:00Z')).detalle[0].estadoLiquidacion, 'Falta liquidación')
  assert.equal(build([{ id: 'bank-cutoff-not-today', due: today }]).detalle[0].estadoLiquidacion, 'Falta liquidación')
  for (const bad of ['2026-02-30', 'invalid', new Date('invalid')]) assert.throws(() => build([{ id: 'bad' }], bad), /DRAXTON_AS_OF_INVALID/)
})

test('HTML interno distingue fechas; export cliente no expone el detalle operativo', () => {
  const data = build([{ id: 'future', due: '2027-01-01' }, { id: 'past', due: '2026-12-17' }, { id: 'unknown' }])
  data.detalle[0].numero = '<script>unsafe</script>'
  const internal = renderDraxtonFinanceHtml(data, 'interno')
  for (const phrase of ['Fecha de pago prevista / vencimiento', 'Aún no vence', 'Falta liquidación', 'Fecha de pago sin confirmar', '01/01/2027', '17/12/2026', 'No se estima el vencimiento por la fecha de emisión']) assert(internal.includes(phrase), phrase)
  assert(internal.includes('&lt;script&gt;unsafe&lt;/script&gt;'))
  assert(!internal.includes('<script>unsafe'))
  const client = renderDraxtonFinanceHtml(data, 'cliente')
  for (const phrase of ['Fecha de pago prevista', 'Aún no vence', 'Falta liquidación', 'Contrato sintético', 'unsafe']) assert(!client.includes(phrase), phrase)
  assert(client.includes('Sin confirmar no significa deuda confirmada'))
  // El renderer sigue admitiendo el DTO legacy con los nuevos campos omitidos.
  const legacy = structuredClone(data)
  delete legacy.confirming.aunNoVence
  delete legacy.confirming.fechaPagoSinConfirmar
  for (const row of legacy.detalle) { delete row.fechaPagoPrevista; delete row.estadoLiquidacion }
  assert.doesNotThrow(() => renderDraxtonFinanceHtml(legacy, 'interno'))
})

test('se mantienen rechazos de cobertura, población, fecha fiscal, nominal y duplicación', () => {
  const f = fixture([{ id: 'invoice' }])
  const run = (report = f.report, confirming = f.confirming, fiscal = f.fiscal) => buildDraxtonFinanceReport(2026, report, confirming, fiscal, bank, today)
  assert.throws(() => run({ ...f.report, diagnostics: [{ code: 'INVALID_INVOICE_ID', inputIndexes: [0] }] }), /DRAXTON_COVERAGE_UNVERIFIED/)
  assert.throws(() => run(f.report, { ...f.confirming, coverage: 'UNAVAILABLE' }), /DRAXTON_COVERAGE_UNVERIFIED/)
  assert.throws(() => run({ ...f.report, filters: { ...f.report.filters, grupo: undefined } }), /DRAXTON_SCOPE_INVALID/)
  assert.throws(() => run(f.report, f.confirming, []), /DRAXTON_POPULATION_MISMATCH/)
  assert.throws(() => run(f.report, f.confirming, [{ ...f.fiscal[0], fecha: '2026-02-30' }]), /DRAXTON_DATE_INVALID/)
  assert.throws(() => run(f.report, f.confirming, [{ ...f.fiscal[0], totalText: '100.01' }]), /DRAXTON_FISCAL_NOMINAL_MISMATCH/)
  assert.throws(() => run(f.report, f.confirming, [{ ...f.fiscal[0], totalText: '100.001' }]), /DRAXTON_FISCAL_AMOUNT_UNVERIFIED/)
  const p = fixture([{ id: 'confirmed', paid: 'CONFIRMING' }])
  assert.throws(() => buildDraxtonFinanceReport(2026, p.report, { ...p.confirming, invoices: [...p.confirming.invoices, ...p.confirming.invoices] }, p.fiscal, bank, today), /DRAXTON_CONFIRMING_DUPLICATE/)
  assert.throws(() => buildDraxtonFinanceReport(2026, p.report, { ...p.confirming, invoices: [] }, p.fiscal, bank, today), /DRAXTON_CONFIRMING_MISMATCH/)
  assert.throws(() => buildDraxtonFinanceReport(2026, { ...p.report, items: [{ ...p.report.items[0], paidDocumentaryCents: 9999 }] }, p.confirming, p.fiscal, bank, today), /DRAXTON_PAID_NOMINAL_MISMATCH/)
})

test('Finanzas Draxton lee vencimiento fiscal explícito sin otra fecha ni inferir 120 días', () => {
  const financeRoute = readFileSync(new URL('../app/api/admin/clientes/ggcc/draxton/finanzas/route.ts', import.meta.url), 'utf8')
  const financeReport = readFileSync(new URL('../lib/finanzas/draxton-finance-report.ts', import.meta.url), 'utf8')
  const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8')
  const get = financeRoute.slice(financeRoute.indexOf('export async function GET'), financeRoute.indexOf('export async function POST'))
  const emitted = schema.slice(schema.indexOf('model FacturaEmitida {'), schema.indexOf('// Categorías de imputación'))
  const isp = schema.slice(schema.indexOf('model Factura {'), schema.indexOf('model Remesa {'))
  assert.match(emitted, /fechaVencimiento DateTime\? @map\("fecha_vencimiento"\)/)
  assert.doesNotMatch(isp, /fechaVencimiento|fecha_vencimiento/)
  assert.match(get, /select: \{[^\n]+fechaVencimiento: true/)
  assert.match(get, /fechaVencimiento: row\.fechaVencimiento\?\.toISOString\(\)\.slice\(0, 10\) \?\? null/)
  assert.match(get, /SET TRANSACTION READ ONLY/)
  assert.doesNotMatch(get, /(?:prisma|tx)\.\w+\.(?:create|update|delete)\(|fetch\(/)
  assert.match(financeReport, /timeZone: 'Europe\/Madrid'/)
  assert.match(financeReport, /fechaPagoPrevista <= today/)
  assert.match(financeReport, /!paid && \(!proof \|\| proof\.coverage !== 'PAID'\)/)
  assert.doesNotMatch(financeReport, /\b120\b|setDate\(|setUTCDate\(|fecha\w*\s*\+\s*\d/)
})
