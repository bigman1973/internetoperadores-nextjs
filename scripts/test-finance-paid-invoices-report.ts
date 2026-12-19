import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { calculateBankInvoicing, summarizeBankInvoicing } from '../lib/finanzas/bank-invoicing-core'
import type { BankInvoicingResult, CanonicalInvoiceInput, InvoiceSettlement } from '../lib/finanzas/bank-invoicing-core'
import { buildPaidInvoicesReport, PaidInvoicesReportError } from '../lib/finanzas/paid-invoices-report'
import type { PaidInvoicesReportFilters } from '../lib/finanzas/paid-invoices-report'

const period: PaidInvoicesReportFilters = { fechaEmisionDesdeISO: '2026-10-01', fechaEmisionHastaISO: '2026-10-31' }
const canonical = (id: string, sourceTotalText: string | null = '100.00'): CanonicalInvoiceInput => ({
  id, sourceTotalText, b2Economic: true, numFactura: `F-${id}`, cliente: 'Cliente exacto',
  fechaISO: '2026-10-22', fechaVencimientoISO: null, facturaISPId: null,
})
function calculated(id = 'paid', target = '100.00', paid = 10_000): BankInvoicingResult {
  const invoice = canonical(id, target)
  return calculateBankInvoicing({
    invoices: [invoice], directDocumentLines: [{
      lineId: `line-${id}`, movementId: `movement-${id}`, invoiceId: id, signedCents: paid,
      active: true, documentActive: true, documentKind: 'FACTURA_EMITIDA',
      wrapperTargetCents: target.startsWith('-') ? -Math.abs(paid) : paid,
      operationApplied: true, operationReverted: false, movementJustified: true,
      physicalBankCents: paid, sumAllActiveCents: paid, activeDocumentLineCount: 1, allActiveLinesApplied: true,
    }],
  })
}
const full = (): InvoiceSettlement => calculated().invoices[0]
const resultOf = (invoices: InvoiceSettlement[]): BankInvoicingResult => ({ ...calculated(), invoices })
const reportOf = (invoices: InvoiceSettlement[], filters = period) => buildPaidInvoicesReport(resultOf(invoices), filters)

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value)
    Object.values(value).forEach(deepFreeze)
  }
  return value
}

test('céntimos enteros exactos desde B7, incluso un céntimo y cantidades seguras grandes', () => {
  for (const cents of [1, 10_001, 2_147_483_647]) {
    const total = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`
    const report = buildPaidInvoicesReport(calculated(`p-${cents}`, total, cents), period)
    assert.equal(report.items[0].paidDocumentaryCents, cents)
    assert.equal(report.summary.facturado.cents, cents)
    assert.equal(report.summary.cobroDocumentalConfirmado.cents, cents)
    assert.equal(report.summary.pendienteNoConfirmado.cents, 0)
  }
})

test('rectificativas y abonos negativos conservan signo y suman sin abs ni redondeo', () => {
  const invoices = [calculated('p', '0.07', 7).invoices[0], calculated('abono', '-0.05', -5).invoices[0]]
  const report = reportOf(invoices)
  assert.deepEqual(report.items.map(row => row.targetCents), [7, -5])
  assert.deepEqual(report.items.map(row => row.cashCents), [7, -5])
  assert.equal(report.summary.facturado.cents, 2)
})

test('full dentro; parcial, pendiente sin pago y revisión fuera de tabla y resumen', () => {
  const partial = { ...full(), invoiceId: 'partial', paymentState: 'PENDIENTE_COBRO' as const,
    paidDocumentaryCents: 2_500, remainingCents: 7_500, cashCents: 2_500 }
  const pending = calculateBankInvoicing({ invoices: [canonical('pending')] }).invoices[0]
  const review = calculateBankInvoicing({ invoices: [canonical('review', null)] }).invoices[0]
  const report = reportOf([full(), partial, pending, review])
  assert.deepEqual(report.items.map(row => row.invoiceId), ['paid'])
  assert.deepEqual(report.excluded, { pending: 2, partiallyPaid: 1, review: 1 })
  assert.deepEqual(report.diagnostics, [])
  assert.equal(report.summary.invoicesTotal, 1)
  assert.equal(report.summary.facturado.cents, 10_000)
  assert.equal(report.summary.pendientesCobro, 0)
  assert.equal(report.summary.revisiones, 0)
  assert.equal(report.summaryScope, 'SOLO_COMPLETAMENTE_COBRADAS_FILTRADAS_SIN_PARCIALES_NI_REVISIONES')
})

test('desconocido nativo permanece null en entrada y nunca se certifica como cero o pagado', () => {
  const unknown = calculateBankInvoicing({ invoices: [canonical('unknown', null)] })
  const before = JSON.stringify(unknown)
  const report = buildPaidInvoicesReport(unknown, period)
  assert.equal(report.items.length, 0)
  assert.equal(report.excluded.review, 1)
  assert.equal(unknown.invoices[0].targetCents, null)
  assert.equal(unknown.invoices[0].paidDocumentaryCents, null)
  assert.equal(JSON.stringify(unknown), before)
})

test('cero nativo B7 es neutro conocido en revisión, no completamente cobrado', () => {
  const zero = calculateBankInvoicing({ invoices: [canonical('zero', '0')] })
  const report = buildPaidInvoicesReport(zero, period)
  assert.deepEqual([zero.invoices[0].targetCents, zero.invoices[0].paidDocumentaryCents, zero.invoices[0].remainingCents], [0, 0, 0])
  assert.equal(report.items.length, 0)
  assert.equal(report.excluded.review, 1)
  assert.deepEqual(report.diagnostics, [])
  assert.equal(report.summary.facturado.cents, 0, 'Suma de población vacía, no sustitución del importe desconocido.')
})

test('null de caja de remesa y diferencia cero directa se conservan, sin comisiones añadidas', () => {
  const remittance: InvoiceSettlement = { ...full(), invoiceId: 'remittance', paymentSources: ['B4_REMESA'],
    cashCents: null, attributableCashDifferenceCents: null }
  const report = reportOf([remittance, full()])
  assert.equal(report.items[0].cashCents, null)
  assert.equal(report.items[0].attributableCashDifferenceCents, null)
  assert.equal(report.items[1].attributableCashDifferenceCents, 0)
})

test('resumen reutiliza summarizeBankInvoicing sólo sobre la población pagada filtrada', () => {
  const selected = { ...full(), invoiceId: 'selected', cliente: 'A' }
  const result = resultOf([selected, { ...full(), invoiceId: 'other', cliente: 'B' }])
  result.summary.facturado.cents = 999_999
  result.summary.diferenciasCaja.sinAtribuir.cents = 700
  const report = buildPaidInvoicesReport(result, { ...period, cliente: 'A' })
  assert.deepEqual(report.summary, summarizeBankInvoicing([selected], null))
  assert.equal(report.summary.diferenciasCaja.sinAtribuir.cents, null)
  assert.equal(report.unallocatedCashDifferenceScope, 'NO_ATRIBUIBLE_A_ESTA_POBLACION')
})

test('duplicados idénticos no se suman ni se escoge arbitrariamente una copia', () => {
  const report = reportOf([full(), full(), { ...full(), invoiceId: 'unique' }])
  assert.deepEqual(report.items.map(row => row.invoiceId), ['unique'])
  assert.deepEqual(report.diagnostics, [{ code: 'DUPLICATE_INVOICE_ID', inputIndexes: [0, 1] }])
  assert.equal(report.summary.facturado.cents, 10_000)
})

test('identidad duplicada se bloquea antes de filtrar cliente o periodo', () => {
  const report = reportOf([full(), { ...full(), cliente: 'Otro', fechaISO: '2025-01-01' }], { ...period, cliente: 'Cliente exacto' })
  assert.equal(report.items.length, 0)
  assert.equal(report.diagnostics[0].code, 'DUPLICATE_INVOICE_ID')
})

test('cliente es igualdad literal: no trim, case-folding, subcadenas ni heurísticas', () => {
  const clients = ['Draxton', 'Draxton filial', 'draxton', ' Draxton ', 'Verdura', null, '']
  const invoices = clients.map((cliente, i) => ({ ...full(), invoiceId: String(i), cliente }))
  for (const cliente of clients) {
    const report = reportOf(invoices, { ...period, cliente })
    assert.deepEqual(report.items.map(row => row.cliente), [cliente])
  }
  assert.equal(reportOf(invoices).items.length, clients.length)
})

test('periodo obligatorio e inclusivo se basa sólo en emisión, no vencimiento', () => {
  const dates = ['2026-09-30', '2026-10-01', '2026-10-31', '2026-11-01']
  const report = reportOf(dates.map((fechaISO, i) => ({ ...full(), invoiceId: String(i), fechaISO, fechaVencimientoISO: '2030-01-01' })))
  assert.deepEqual(report.items.map(row => row.fechaEmisionISO), ['2026-10-01', '2026-10-31'])
  assert.equal(report.dateBasis, 'EMISION_NO_FECHA_COBRO')
  assert.equal(report.dateRangeInclusive, true)
})

test('fecha ISO con zona filtra por día de emisión escrito, no por conversión UTC', () => {
  const date = '2026-10-31T23:30:00-03:00'
  const report = reportOf([{ ...full(), fechaISO: date }])
  assert.equal(report.items[0].fechaEmisionISO, date)
})

test('fechas bisiestas válidas y rango de un solo día', () => {
  const report = reportOf([{ ...full(), fechaISO: '2024-02-29' }], { fechaEmisionDesdeISO: '2024-02-29', fechaEmisionHastaISO: '2024-02-29' })
  assert.equal(report.items.length, 1)
})

test('fechas ausentes, imposibles, texto y timestamps inválidos son diagnóstico, nunca cobro certificado', () => {
  const dates = [null, '2026-02-29', '2026-10-32', '2026-13-01', '2026-10-01T25:00:00Z',
    '2026-10-01T12:00:00', '2026-10-01T12:00:00+99:00', '2026-10-01 basura', '2026-2-01']
  const report = reportOf(dates.map((fechaISO, i) => ({ ...full(), invoiceId: String(i), fechaISO })))
  assert.equal(report.items.length, 0)
  assert.equal(report.diagnostics.length, dates.length)
  assert.ok(report.diagnostics.every(d => d.code === 'INVALID_ISSUE_DATE'))
})

test('periodos inválidos, invertidos u omitidos producen errores limpios sin volcar entrada', () => {
  const invalid = [
    { ...period, fechaEmisionDesdeISO: '2026-02-29' }, { ...period, fechaEmisionHastaISO: '2026-10-32' },
    { ...period, fechaEmisionDesdeISO: '2026-11-01' }, { ...period, fechaEmisionDesdeISO: 'secret-token' },
    { ...period, fechaEmisionHastaISO: '2026-10-31T00:00:00Z' }, {}, null,
  ]
  for (const filters of invalid) {
    assert.throws(() => buildPaidInvoicesReport(calculated(), filters as PaidInvoicesReportFilters), error => {
      assert.ok(error instanceof PaidInvoicesReportError)
      assert.equal(error.code, 'PAID_INVOICES_REPORT_INVALID_INPUT')
      assert.doesNotMatch(error.message, /secret-token/)
      return true
    })
  }
})

test('no admite filtros de cobro, legacy, personal ni cliente no textual', () => {
  for (const extra of [{ fechaCobro: 'secret' }, { estadoLegacy: 'secret' }, { personal: 'secret' }, { cliente: 42 }]) {
    assert.throws(() => reportOf([full()], { ...period, ...extra } as PaidInvoicesReportFilters), PaidInvoicesReportError)
  }
})

test('pagadas con null, cero, céntimos no seguros, razones o saldo incoherente se diagnostican', () => {
  const patches: Partial<InvoiceSettlement>[] = [
    { targetCents: null }, { paidDocumentaryCents: null }, { remainingCents: null },
    { targetCents: 0, paidDocumentaryCents: 0, cashCents: 0 }, { paidDocumentaryCents: 9_999 },
    { targetCents: 10_000.1 }, { cashCents: Number.MAX_SAFE_INTEGER + 1 },
    { reasons: ['secret-raw-source'] }, { paymentSources: [] }, { cashCents: 9_000 },
    { paymentSources: ['B4_DIRECTO', 'B4_DIRECTO'] },
    { paymentSources: ['B4_DIRECTO', 'B4_REMESA'], cashCents: null, attributableCashDifferenceCents: null },
  ]
  const report = reportOf(patches.map((patch, i) => ({ ...full(), ...patch, invoiceId: String(i) })))
  assert.equal(report.items.length, 0)
  assert.equal(report.diagnostics.length, patches.length)
  assert.ok(report.diagnostics.every(d => d.code === 'INCONSISTENT_SETTLEMENT'))
  assert.doesNotMatch(JSON.stringify(report), /secret-raw-source/)
})

test('estado desconocido o pendiente/revisión incoherentes no se reinterpretan como cobro', () => {
  const report = reportOf([
    { ...full(), invoiceId: 'a', paymentState: 'LEGACY_PAID' as InvoiceSettlement['paymentState'] },
    { ...full(), invoiceId: 'b', paymentState: 'PENDIENTE_COBRO' },
    { ...full(), invoiceId: 'c', paymentState: 'PENDIENTE_COBRO_REVISION' },
    { ...full(), invoiceId: 'd', paymentState: 'PENDIENTE_COBRO', paidDocumentaryCents: null },
  ])
  assert.equal(report.items.length, 0)
  assert.equal(report.diagnostics.length, 4)
  assert.deepEqual(report.excluded, { pending: 0, partiallyPaid: 0, review: 0 })
})

test('invoiceId ausente y entrada no B7 producen diagnóstico o error limpio', () => {
  const report = reportOf([{ ...full(), invoiceId: '' }, { ...full(), invoiceId: ' ' }, null as unknown as InvoiceSettlement])
  assert.equal(report.diagnostics.length, 3)
  assert.ok(report.diagnostics.every(d => d.code === 'INVALID_INVOICE_ID'))
  assert.throws(() => buildPaidInvoicesReport(null as unknown as BankInvoicingResult, period), PaidInvoicesReportError)
})

test('DTO de lista blanca no transporta personal, legacy, fechaCobro ni razones libres', () => {
  const invoice = { ...full(), personal: { salario: 999 }, estadoLegacy: 'PAID', importeCobrado: 999,
    fechaCobro: '2026-10-30', session: 'secret', unknown: 'secret' }
  const report = reportOf([invoice])
  assert.deepEqual(Object.keys(report.items[0]).sort(), [
    'invoiceId', 'numFactura', 'cliente', 'fechaEmisionISO', 'targetCents', 'paidDocumentaryCents',
    'remainingCents', 'cashCents', 'attributableCashDifferenceCents', 'paymentSources', 'paymentState',
    'emissionMonth', 'paymentDateISO', 'paymentMonth', 'remittanceId', 'contractReferences', 'series', 'concept',
  ].sort())
  assert.doesNotMatch(JSON.stringify(report), /personal|salario|estadoLegacy|importeCobrado|"fechaCobro"|session|secret/)
})

test('no muta entrada congelada; salida no comparte arrays de fuentes o filtros', () => {
  const input = deepFreeze(calculated())
  const filters = deepFreeze({ ...period })
  const report = buildPaidInvoicesReport(input, filters)
  report.items[0].paymentSources.push('B4_REMESA')
  report.filters.fechaEmisionDesdeISO = '2000-01-01'
  assert.deepEqual(input.invoices[0].paymentSources, ['B4_DIRECTO'])
  assert.equal(filters.fechaEmisionDesdeISO, '2026-10-01')
})

test('overflow de suma conserva diagnóstico agregado B7: total null, no redondeo', () => {
  const row: InvoiceSettlement = { ...full(), targetCents: Number.MAX_SAFE_INTEGER, paidDocumentaryCents: Number.MAX_SAFE_INTEGER,
    cashCents: null, attributableCashDifferenceCents: null, paymentSources: ['B4_REMESA'] }
  const report = reportOf([row, { ...row, invoiceId: 'second' }])
  assert.equal(report.items.length, 2)
  assert.equal(report.summary.facturado.cents, null)
  assert.equal(report.summary.facturado.knownCents, null)
  assert.equal(report.summary.facturado.unknownInvoiceCount, 1)
})

test('módulo sólo importa motor puro B7: sin DB, red, entorno ni segundo cálculo', () => {
  const source = readFileSync(new URL('../lib/finanzas/paid-invoices-report.ts', import.meta.url), 'utf8')
  const imports = [...source.matchAll(/from ['"]([^'"]+)['"]/g)].map(match => match[1])
  assert.deepEqual([...new Set(imports)], ['./bank-invoicing-core', './paid-invoices-collection-db'])
  assert.match(source, /import type \{ PaidInvoiceCollectionEvidence \} from '\.\/paid-invoices-collection-db'/)
  assert.doesNotMatch(source, /process\s*\.|import\s*\(|require\s*\(|fetch\s*\(|Prisma|calculateBankInvoicing|readBankInvoicing|\.env/)
})

test('ejecución separada con entorno sintético mínimo, sin credenciales ni DB y fetch bloqueado', () => {
  const script = `globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN') };\n`
    + `const {buildPaidInvoicesReport} = require('./lib/finanzas/paid-invoices-report.ts');\n`
    + `const result = new Proxy({invoices: []}, {get(target, key) { if (key !== 'invoices') throw Error('SOURCE_READ_FORBIDDEN'); return target[key] }});\n`
    + `const report = buildPaidInvoicesReport(result, {fechaEmisionDesdeISO:'2026-10-01', fechaEmisionHastaISO:'2026-10-31'});\n`
    + `if (report.items.length !== 0 || report.summary.facturado.cents !== 0) throw Error('BAD_REPORT'); console.log('OFFLINE_OK');`
  const child = spawnSync(process.execPath, ['--require', 'tsx/cjs', '-e', script], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), env: { NODE_ENV: 'test' }, encoding: 'utf8', timeout: 20_000,
  })
  assert.equal(child.status, 0, child.stderr)
  assert.equal(child.stdout.trim(), 'OFFLINE_OK')
})

// Contrato de colección: sólo fixtures sintéticos, sin lector DB ni ISP.
const collection = (invoiceId: string, patch: Partial<import('../lib/finanzas/paid-invoices-collection-db').PaidInvoiceCollectionEvidence> = {}): import('../lib/finanzas/paid-invoices-collection-db').PaidInvoiceCollectionEvidence => ({
  invoiceId, ispPaid: false, returned: false, remittancePaid: false, paymentDateISO: null,
  remittanceId: null, contractReferences: [], series: null, concept: null, ...patch,
})
const unpaid = (invoiceId: string, sourceTotalText = '100.00') => calculateBankInvoicing({ invoices: [canonical(invoiceId, sourceTotalText)] }).invoices[0]

test('ISP confirmado incluye pendiente B7 sin inventar fuente bancaria, caja o fecha', () => {
  const input = resultOf([unpaid('isp')])
  const report = buildPaidInvoicesReport(input, period, [collection('isp', { ispPaid: true })])
  assert.equal(report.items.length, 1)
  assert.deepEqual(report.items[0].paymentSources, ['ISP'])
  assert.equal(report.items[0].paidDocumentaryCents, 10_000)
  assert.equal(report.items[0].remainingCents, 0)
  assert.equal(report.items[0].cashCents, null)
  assert.equal(report.items[0].paymentDateISO, null)
  assert.equal(report.items[0].paymentMonth, null)
  assert.equal(report.items[0].emissionMonth, '2026-10')
  assert.deepEqual(input.invoices[0].paymentSources, [])
  assert.equal(input.invoices[0].paidDocumentaryCents, 0)
  assert.equal(report.summary.cobroDocumentalConfirmado.cents, 10_000)
})

test('remesa cargada vigente entra aunque ISP no marque cobrada; sólo enviada no entra', () => {
  const report = buildPaidInvoicesReport(resultOf([unpaid('charged'), unpaid('sent')]), period, [
    collection('charged', { remittancePaid: true, remittanceId: 'r1' }), collection('sent', { remittanceId: 'r2' }),
  ])
  assert.deepEqual(report.items.map(row => row.invoiceId), ['charged'])
  assert.deepEqual(report.items[0].paymentSources, ['REMESA'])
  assert.deepEqual(report.pendingItems.map(row => row.invoiceId), ['sent'])
  assert.match(report.pendingItems[0].reason, /mera inclusión o envío/)
  assert.deepEqual(report.excluded, { returned: 0, pending: 1, partiallyPaid: 0, review: 0 })
})

test('ISP + remesa es una sola factura y un solo importe; no solapamiento falso B4', () => {
  const report = buildPaidInvoicesReport(resultOf([unpaid('both')]), period, [collection('both', {
    ispPaid: true, remittancePaid: true, remittanceId: 'r',
  })])
  assert.equal(report.items.length, 1)
  assert.deepEqual(report.items[0].paymentSources, ['ISP', 'REMESA'])
  assert.equal(report.summary.invoicesTotal, 1)
  assert.equal(report.summary.facturado.cents, 10_000)
  assert.equal(report.summary.cobroDocumentalConfirmado.cents, 10_000)
})

test('banco directo + ISP + remesa tampoco duplica y conserva caja bancaria original', () => {
  const report = buildPaidInvoicesReport(calculated(), period, [collection('paid', { ispPaid: true, remittancePaid: true, remittanceId: 'r' })])
  assert.deepEqual(report.items[0].paymentSources, ['B4_DIRECTO', 'ISP', 'REMESA'])
  assert.equal(report.items[0].cashCents, 10_000)
  assert.equal(report.summary.cobroDocumentalConfirmado.cents, 10_000)
})

test('devolución vigente prevalece sobre ISP, remesa y B7 cobrada; se separa de pendientes', () => {
  const report = buildPaidInvoicesReport(calculated(), period, [collection('paid', {
    returned: true, ispPaid: true, remittancePaid: true, remittanceId: 'r', paymentDateISO: '2026-12-01',
  })])
  assert.equal(report.items.length, 0)
  assert.equal(report.excluded.returned, 1)
  assert.equal(report.excluded.pending, 0)
  assert.equal(report.returnedItems[0].reasonCode, 'RETURNED')
  assert.equal(report.returnedItems[0].paidDocumentaryCents, 0)
  assert.equal(report.returnedItems[0].remainingCents, 10_000)
  assert.match(report.returnedItems[0].reason, /recobro explícito/)
  assert.equal(report.summary.facturado.cents, 0)
})

test('sin prueba expresa de devolución, pendiente nativo no se llama devuelto', () => {
  const report = buildPaidInvoicesReport(resultOf([unpaid('pending')]), period, [])
  assert.equal(report.pendingItems.length, 1)
  assert.equal(report.returnedItems.length, 0)
})

test('marca local de cobro sin confirmación es revisión, no cobrada ni deuda real', () => {
  const report = buildPaidInvoicesReport(resultOf([unpaid('conflict')]), period, [collection('conflict', { localPaid: true })])
  assert.equal(report.items.length, 0)
  assert.equal(report.pendingItems.length, 0)
  assert.equal(report.reviewItems.length, 1)
  assert.match(report.reviewItems[0].reason, /figura cobrada.*falta confirmar/)
  assert.equal(report.monthly[0].reviewCount, 1)
})

test('marca local discrepante no veta banco directo, ISP confirmado ni devolución explícita', () => {
  const bank = buildPaidInvoicesReport(calculated(), period, [collection('paid', { localPaid: true })])
  assert.equal(bank.items.length, 1)
  const isp = buildPaidInvoicesReport(resultOf([unpaid('isp')]), period, [collection('isp', { localPaid: true, ispPaid: true })])
  assert.equal(isp.items.length, 1)
  const returned = buildPaidInvoicesReport(resultOf([unpaid('returned')]), period, [collection('returned', { localPaid: true, returned: true })])
  assert.equal(returned.returnedItems.length, 1)
  assert.equal(returned.reviewItems.length, 0)
})

test('ISP y remesa pueden salvar exclusivamente falta de recibo nuevo, sin fuente B4 fingida', () => {
  for (const patch of [{ ispPaid: true }, { remittancePaid: true, remittanceId: 'r' }]) {
    const invoice: InvoiceSettlement = { ...unpaid('review'), paymentState: 'PENDIENTE_COBRO_REVISION',
      paidDocumentaryCents: null, remainingCents: null, paymentSources: ['B4_REMESA'],
      reasons: ['RECIBO_REMESA_B7_ABONO_SIN_RECIBO'] }
    const report = buildPaidInvoicesReport(resultOf([invoice]), period, [collection('review', patch)])
    assert.equal(report.items.length, 1)
    assert.deepEqual(report.items[0].paymentSources, patch.ispPaid ? ['ISP'] : ['REMESA'])
    assert.equal(report.summary.cobroDocumentalConfirmado.cents, 10_000)
    assert.equal(invoice.paymentState, 'PENDIENTE_COBRO_REVISION')
  }
})

test('ISP nunca relaja importe fuente, identidad, capacidad, mapa ni devolución en revisión', () => {
  const reasons = ['IMPORTE_FUENTE_INEXACTO_O_AUSENTE', 'REMESA_FUENTE_O_MAPA_FI_INEXACTO',
    'RECIBO_REMESA_B7_CAPACIDAD_EXCEDIDA', 'RECIBO_REMESA_B7_INEXACTO', 'REMESA_DEVOLUCION_SIN_ATRIBUCION_B6_EXACTA',
    'COBRO_DOCUMENTAL_FUERA_DE_RANGO_FIRMADO', 'SOLAPAMIENTO_FI_DIRECTA_Y_REMESA', 'FUENTE_B2_NO_ECONOMICA']
  const invoices = reasons.map((reason, i): InvoiceSettlement => ({ ...unpaid(String(i)),
    paymentState: 'PENDIENTE_COBRO_REVISION', paidDocumentaryCents: null, remainingCents: null, reasons: [reason] }))
  const report = buildPaidInvoicesReport(resultOf(invoices), period, invoices.map(row => collection(row.invoiceId, { ispPaid: true })))
  assert.equal(report.items.length, 0)
  assert.equal(report.reviewItems.length, reasons.length)
  assert.ok(report.reviewItems.every(row => row.reasonCode === 'NATIVE_REVIEW'))
})

test('falta de recibo combinada con importe inválido no se salva', () => {
  const invoice: InvoiceSettlement = { ...unpaid('r'), paymentState: 'PENDIENTE_COBRO_REVISION',
    paidDocumentaryCents: null, remainingCents: null,
    reasons: ['RECIBO_REMESA_B7_ABONO_SIN_RECIBO', 'IMPORTE_FUENTE_INEXACTO_O_AUSENTE'] }
  const report = buildPaidInvoicesReport(resultOf([invoice]), period, [collection('r', { ispPaid: true })])
  assert.equal(report.items.length, 0)
  assert.equal(report.excluded.review, 1)
})

test('cancelación o invalidReason bloquea incluso marca cobrada nativa; no se vuelca la razón libre', () => {
  const report = buildPaidInvoicesReport(calculated(), period, [collection('paid', { ispPaid: true, invalidReason: 'CANCELADA_secret_raw' })])
  assert.equal(report.items.length, 0)
  assert.equal(report.reviewItems[0].reasonCode, 'INVALID_COLLECTION_EVIDENCE')
  assert.doesNotMatch(JSON.stringify(report), /CANCELADA_secret_raw/)
})

test('recobro acreditado se suma una vez con origen propio y fecha real, sin inventar B4', () => {
  const report = buildPaidInvoicesReport(resultOf([unpaid('recovered')]), period, [collection('recovered', {
    recovered: true, ispPaid: true, paymentDateISO: '2026-11-02',
  })])
  assert.equal(report.items.length, 1)
  assert.deepEqual(report.items[0].paymentSources, ['ISP', 'RECOBRO'])
  assert.equal(report.items[0].paymentDateISO, '2026-11-02')
  assert.equal(report.summary.facturado.cents, 10_000)
  assert.equal(report.returnedItems.length, 0)
})

test('importe nulo o cero nunca se acredita por marca ISP', () => {
  for (const total of [null, '0']) {
    const input = calculateBankInvoicing({ invoices: [canonical('invalid', total)] })
    const report = buildPaidInvoicesReport(input, period, [collection('invalid', { ispPaid: true })])
    assert.equal(report.items.length, 0)
    assert.equal(report.reviewItems.length, 1)
  }
})

test('identidades B7 duplicadas siguen bloqueadas con evidencia válida', () => {
  const report = buildPaidInvoicesReport(resultOf([unpaid('duplicate'), unpaid('duplicate')]), period,
    [collection('duplicate', { ispPaid: true })])
  assert.equal(report.items.length, 0)
  assert.equal(report.diagnostics[0].code, 'DUPLICATE_INVOICE_ID')
})

test('duplicar evidencia es revisión, no dos cobros; devolución entre duplicadas prevalece', () => {
  const input = resultOf([unpaid('a')])
  const report = buildPaidInvoicesReport(input, period, [collection('a', { ispPaid: true }), collection('a', { remittancePaid: true, remittanceId: 'r' })])
  assert.equal(report.items.length, 0)
  assert.equal(report.reviewItems[0].reasonCode, 'DUPLICATE_COLLECTION_EVIDENCE')
  const returned = buildPaidInvoicesReport(input, period, [collection('a', { ispPaid: true }), collection('a', { returned: true })])
  assert.equal(returned.returnedItems.length, 1)
  assert.equal(returned.reviewItems.length, 0)
})

test('evidencia corrupta o remesa sin identidad se rechaza, no se certifica', () => {
  const patches = [{ ispPaid: 'true' }, { remittancePaid: true }, { contractReferences: null }, { returned: 'false' }]
  for (const patch of patches) {
    const ev = { ...collection('a', { ispPaid: true }), ...patch } as unknown as ReturnType<typeof collection>
    const report = buildPaidInvoicesReport(resultOf([unpaid('a')]), period, [ev])
    assert.equal(report.items.length, 0)
    assert.equal(report.reviewItems[0].reasonCode, 'INVALID_COLLECTION_EVIDENCE')
  }
})

test('fecha de cobro real distingue mes posterior, no aplica al filtro de emisión', () => {
  const report = buildPaidInvoicesReport(resultOf([unpaid('a')]), period, [collection('a', { ispPaid: true, paymentDateISO: '2026-12-01' })])
  assert.equal(report.items[0].emissionMonth, '2026-10')
  assert.equal(report.items[0].paymentMonth, '2026-12')
  assert.equal(report.items[0].paymentDateISO, '2026-12-01')
  assert.equal(report.monthly[0].month, '2026-10')
  assert.equal(report.monthly[0].totalCents, 10_000)
})

test('cobro sin fecha, fecha imposible o previa a emisión mantiene null sin copiar emisión', () => {
  for (const paymentDateISO of [null, '', '2026-02-29', '2026-10-21', '2026-11-01T25:00:00Z']) {
    const report = buildPaidInvoicesReport(resultOf([unpaid('a')]), period, [collection('a', { ispPaid: true, paymentDateISO })])
    assert.equal(report.items[0].paymentDateISO, null)
    assert.equal(report.items[0].paymentMonth, null)
    assert.equal(report.items.length, 1)
  }
})

test('mensual incluye meses vacíos y cambio de año, cuenta exclusiones separadas y signos exactos', () => {
  const invoices = [unpaid('p', '100.01'), unpaid('negative', '-0.05'), unpaid('returned'), unpaid('pending'),
    calculateBankInvoicing({ invoices: [canonical('review', null)] }).invoices[0]]
  const report = buildPaidInvoicesReport(resultOf(invoices), { fechaEmisionDesdeISO: '2026-09-01', fechaEmisionHastaISO: '2027-01-31' }, [
    collection('p', { ispPaid: true }), collection('negative', { remittancePaid: true, remittanceId: 'r' }), collection('returned', { returned: true }),
  ])
  assert.deepEqual(report.monthly.map(row => row.month), ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01'])
  assert.equal(report.monthly[0].invoiceCount, 0)
  assert.equal(report.monthly[0].totalCents, 0)
  const october = report.monthly[1]
  assert.equal(october.invoiceCount, 2)
  assert.equal(october.totalCents, 9_996)
  assert.equal(october.paidDocumentaryCents, 9_996)
  assert.equal(october.returnedCount, 1)
  assert.equal(october.pendingCount, 1)
  assert.equal(october.reviewCount, 1)
  assert.equal(report.summary.cobroDocumentalConfirmado.cents, 9_996)
  assert.equal('baseCents' in report.items[0], false)
})

test('mensual conserva overflow null, no hace suma flotante', () => {
  const invoice = { ...full(), targetCents: Number.MAX_SAFE_INTEGER, paidDocumentaryCents: Number.MAX_SAFE_INTEGER,
    cashCents: null, attributableCashDifferenceCents: null, paymentSources: ['B4_REMESA'] as InvoiceSettlement['paymentSources'] }
  const report = buildPaidInvoicesReport(resultOf([invoice, { ...invoice, invoiceId: 'second' }]), period, [])
  assert.equal(report.monthly[0].invoiceCount, 2)
  assert.equal(report.monthly[0].totalCents, null)
})

test('metadatos de contratos y series no alteran cliente exacto ni deducen grupo Draxton', () => {
  const input = resultOf([unpaid('a'), { ...unpaid('b'), cliente: 'Cliente exacto filial' }])
  const evidence = [collection('a', { ispPaid: true, contractReferences: ['DRAX-01'], series: 'PC', concept: 'Telecom' }),
    collection('b', { ispPaid: true, contractReferences: ['DRAX-02'] })]
  const report = buildPaidInvoicesReport(input, { ...period, cliente: 'Cliente exacto' }, evidence)
  assert.deepEqual(report.items.map(row => row.invoiceId), ['a'])
  assert.deepEqual(report.items[0].contractReferences, ['DRAX-01'])
  assert.equal(report.items[0].series, 'PC')
  assert.equal(report.items[0].concept, 'Telecom')
})

test('evidencia congelada permanece intacta y arrays de contrato son copia propia', () => {
  const evidence = deepFreeze([collection('paid', { ispPaid: true, contractReferences: ['DRAX-01'] })])
  const report = buildPaidInvoicesReport(deepFreeze(calculated()), deepFreeze({ ...period }), evidence)
  report.items[0].contractReferences.push('not-original')
  assert.deepEqual(evidence[0].contractReferences, ['DRAX-01'])
})

test('evidencia fuera de población no crea factura ni cambia el resumen de la población seleccionada', () => {
  const report = buildPaidInvoicesReport(calculated(), period, [collection('not-canonical', { ispPaid: true }),
    collection('paid', { ispPaid: true })])
  assert.equal(report.items.length, 1)
  assert.equal(report.summary.invoicesTotal, 1)
  assert.equal(report.summary.cobroDocumentalConfirmado.cents, 10_000)
})

test('contrato inválido de evidencia produce error limpio', () => {
  for (const evidence of [null, {}, [null], [{ invoiceId: '' }]]) {
    assert.throws(() => buildPaidInvoicesReport(calculated(), period, evidence as unknown as ReturnType<typeof collection>[]), PaidInvoicesReportError)
  }
})

test('grupo DRAXTON reúne telecom y cinco referencias IT/guardias de tres identidades acreditadas, no concepto ajeno', () => {
  const identities = ['DRAXTON POWERTRAIN & CHASSIS,S.L.', 'DRAXTON EUROPE & ASIA S.L.U.', 'DRAXTON BRNO S.R.O.']
  const numbers = ['DRAX26-001', 'PC25-00599', 'PC25-00600', 'PC25-00601', 'PCB26-00799', 'PCL26-00039']
  const invoices = numbers.map((numFactura, i) => ({ ...unpaid(String(i)), numFactura, cliente: identities[i % 3] }))
  invoices.push({ ...unpaid('foreign'), numFactura: 'DRAX26-999', cliente: 'Empresa ajena' })
  const evidence = invoices.map((invoice, i) => collection(invoice.invoiceId, {
    ispPaid: true, draxton: i < numbers.length, series: i === 0 ? 'DRAX' : 'PC',
    concept: i < numbers.length ? 'Telecom / IT / guardias' : 'Proyecto Draxton',
    contractReferences: [`DRAX-${i}`],
  }))
  const report = buildPaidInvoicesReport(resultOf(invoices), { ...period, grupo: 'DRAXTON' }, evidence)
  assert.deepEqual(report.items.map(row => row.numFactura), numbers)
  assert.equal(report.summary.invoicesTotal, 6)
  assert.equal(report.summary.facturado.cents, 60_000)
  assert.equal(report.filters.grupo, 'DRAXTON')
  assert.equal(report.monthly[0].invoiceCount, 6)
  const exact = buildPaidInvoicesReport(resultOf(invoices), { ...period, grupo: 'DRAXTON', cliente: identities[0] }, evidence)
  assert.equal(exact.items.length, 2)
  const noEvidence = buildPaidInvoicesReport(resultOf(invoices), { ...period, grupo: 'DRAXTON' })
  assert.equal(noEvidence.items.length, 0)
})

test('grupo desconocido se rechaza y nombres parecidos sin acreditación no forman grupo', () => {
  assert.throws(() => buildPaidInvoicesReport(calculated(), { ...period, grupo: 'draxton' } as unknown as PaidInvoicesReportFilters), PaidInvoicesReportError)
  const invoices = [{ ...full(), cliente: 'DRAXTON', invoiceId: 'fake' }]
  const report = buildPaidInvoicesReport(resultOf(invoices), { ...period, grupo: 'DRAXTON' },
    [collection('fake', { ispPaid: true, series: 'DRAX', concept: 'Draxton', contractReferences: ['DRAX'] })])
  assert.equal(report.items.length, 0)
})
