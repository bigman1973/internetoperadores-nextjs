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
  assert.deepEqual([...new Set(imports)], ['./bank-invoicing-core'])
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
