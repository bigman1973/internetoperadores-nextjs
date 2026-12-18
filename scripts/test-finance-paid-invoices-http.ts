import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { summarizeBankInvoicing } from '../lib/finanzas/bank-invoicing-core'
import type { BankInvoicingResult, InvoiceSettlement } from '../lib/finanzas/bank-invoicing-core'
import { buildPaidInvoicesReport } from '../lib/finanzas/paid-invoices-report'
import { parsePaidInvoicesHttpQuery, paidInvoicesJsonResponse, PaidInvoicesHttpError } from '../lib/finanzas/paid-invoices-http'

const base = 'informe=cobradas&desde=2026-10-01&hasta=2026-10-31'
const parse = (extra = '') => parsePaidInvoicesHttpQuery(new URLSearchParams(`${base}${extra}`))
const row = (invoiceId: string, cliente: string | null, fechaISO = '2026-10-01', cents = 7): InvoiceSettlement => ({
  invoiceId, cliente, fechaISO, numFactura: invoiceId, fechaVencimientoISO: null, facturaISPId: null,
  targetCents: cents, paidDocumentaryCents: cents, remainingCents: 0, cashCents: null,
  attributableCashDifferenceCents: null, paymentSources: ['B4_REMESA'], paymentState: 'COBRADA_CALCULADA', reasons: [],
})
const population = (invoices: InvoiceSettlement[]): BankInvoicingResult => ({
  invoices, summary: summarizeBankInvoicing(invoices, 999),
  bankCoverage: { status: 'PARTIAL', asOf: null, activeAccountCount: 2, accountsWithKnownCutoff: 1 },
  calculationBasis: 'B4_ACTIVE_APLICADA_NO_REVERTIDA_JUSTIFICADO_DOCUMENTO__B6_EXPLICITA__RECIBO_REMESA_B7_V1',
})

test('HTTP: defaults y límites positivos seguros', () => {
  assert.deepEqual(parse(), { filters: { fechaEmisionDesdeISO: '2026-10-01', fechaEmisionHastaISO: '2026-10-31' }, page: 1, limit: 50, formato: 'json' })
  assert.equal(parse('&limit=100&page=9007199254740991&formato=xlsx').page, Number.MAX_SAFE_INTEGER)
  assert.equal(parse('&page=01&limit=001').limit, 1)
})

test('HTTP: duplicados de cada clave y desconocidos fallan cerrado', () => {
  for (const key of ['informe', 'desde', 'hasta', 'cliente', 'page', 'limit', 'formato']) {
    const p = new URLSearchParams(base)
    if (!p.has(key)) p.append(key, key === 'cliente' ? 'A' : key === 'formato' ? 'json' : '1')
    p.append(key, p.get(key)!)
    assert.throws(() => parsePaidInvoicesHttpQuery(p), PaidInvoicesHttpError)
  }
  for (const key of ['q', 'estado', 'serie', 'imputacion', 'fechaCobro', 'salario', 'Informe', '']) {
    assert.throws(() => parse(`&${key}=secret`), PaidInvoicesHttpError)
  }
})

test('HTTP: informe y formato son exactos; no fallback de inválidos', () => {
  for (const value of ['', 'Cobradas', 'pendientes', ' cobradas']) {
    const p = new URLSearchParams(base); p.set('informe', value)
    assert.throws(() => parsePaidInvoicesHttpQuery(p), PaidInvoicesHttpError)
  }
  for (const value of ['', 'JSON', 'csv', ' xlsx']) assert.throws(() => parse(`&formato=${value}`), PaidInvoicesHttpError)
})

test('HTTP: fechas obligatorias, válidas y ordenadas mediante el núcleo', () => {
  for (const value of ['', '2026-02-29', '2026-10-32', '2026-13-01', '2026-1-01', '2026-10-01T00:00:00Z', 'secret']) {
    const p = new URLSearchParams(base); p.set('desde', value)
    assert.throws(() => parsePaidInvoicesHttpQuery(p), error => {
      assert(error instanceof PaidInvoicesHttpError); assert.doesNotMatch(error.message, /secret/); return true
    })
  }
  for (const key of ['desde', 'hasta']) {
    const p = new URLSearchParams(base); p.delete(key)
    assert.throws(() => parsePaidInvoicesHttpQuery(p), PaidInvoicesHttpError)
  }
  assert.throws(() => parsePaidInvoicesHttpQuery(new URLSearchParams('informe=cobradas&desde=2026-11-01&hasta=2026-10-01')), PaidInvoicesHttpError)
  assert.equal(parsePaidInvoicesHttpQuery(new URLSearchParams('informe=cobradas&desde=2024-02-29&hasta=2024-02-29')).filters.fechaEmisionDesdeISO, '2024-02-29')
})

test('HTTP: page y limit rechazan cero, signos, fracciones, espacios y overflow', () => {
  for (const value of ['', '0', '-1', '+1', '1.5', '1e2', 'Infinity', ' 1', '9007199254740992']) {
    for (const key of ['page', 'limit']) assert.throws(() => parse(`&${key}=${encodeURIComponent(value)}`), PaidInvoicesHttpError)
  }
  assert.throws(() => parse('&limit=101'), PaidInvoicesHttpError)
})

test('HTTP: cliente literal, vacío y texto null no adquieren semánticas especiales', () => {
  const names = ['Draxton', 'Draxton filial', 'draxton', ' Draxton ', 'Verdura', '', 'null', null]
  const input = population(names.map((name, index) => row(String(index), name)))
  for (const name of names.filter(name => name !== null)) {
    const query = parse(`&cliente=${encodeURIComponent(name)}`)
    assert.equal(query.filters.cliente, name)
    assert.deepEqual(buildPaidInvoicesReport(input, query.filters).items.map(item => item.cliente), [name])
  }
  assert.equal(buildPaidInvoicesReport(input, parse().filters).items.length, names.length)
})

test('HTTP: emisión inclusiva escrita, signo y summary completo independiente de página', () => {
  const input = population([
    row('before', 'A', '2026-09-30'), row('first', 'A'), row('last', 'A', '2026-10-31T23:30:00-03:00', -5),
    row('after', 'A', '2026-11-01'), row('other', 'B'),
  ])
  const query = parse('&cliente=A&page=2&limit=1')
  const report = buildPaidInvoicesReport(input, query.filters)
  const response = paidInvoicesJsonResponse(report, input, query)
  assert.deepEqual(response.items.map(item => item.invoiceId), ['last'])
  assert.equal(response.total, 2); assert.equal(response.totalPages, 2)
  assert.equal(response.summary.facturado.cents, 2)
  assert.equal(response.summary.diferenciasCaja.sinAtribuir.cents, null)
  assert.equal(response.items[0].cashCents, null)
  assert.equal(response.bankCoverage, input.bankCoverage)
  assert.equal(response.calculationBasis, input.calculationBasis)
  assert.equal(report.items.length, 2)
  assert.deepEqual(paidInvoicesJsonResponse(report, input, { ...query, page: Number.MAX_SAFE_INTEGER }).items, [])
})

test('HTTP: overflow agregado y exclusión de parcial/revisión permanecen nativos', () => {
  const large = row('large', 'A', '2026-10-01', Number.MAX_SAFE_INTEGER)
  const partial: InvoiceSettlement = { ...row('partial', 'A'), paymentState: 'PENDIENTE_COBRO', paidDocumentaryCents: 2, remainingCents: 5 }
  const review: InvoiceSettlement = { ...row('review', 'A'), paymentState: 'PENDIENTE_COBRO_REVISION', targetCents: null, paidDocumentaryCents: null, remainingCents: null, reasons: ['REVISION'] }
  const input = population([large, { ...large, invoiceId: 'second' }, partial, review])
  const query = parse('&limit=1')
  const response = paidInvoicesJsonResponse(buildPaidInvoicesReport(input, query.filters), input, query)
  assert.equal(response.items.length, 1); assert.equal(response.total, 2)
  assert.equal(response.summary.facturado.cents, null)
  assert.equal(response.summary.facturado.unknownInvoiceCount, 1)
  assert.deepEqual(response.excluded, { pending: 1, partiallyPaid: 1, review: 1 })
})

test('HTTP: adaptador puro sin runtime, DB, red ni cálculo alternativo', () => {
  const source = readFileSync(new URL('../lib/finanzas/paid-invoices-http.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /process\s*\.|fetch\s*\(|Prisma|readBankInvoicing|calculateBankInvoicing|\bany\b/)
  assert.match(source, /buildPaidInvoicesReport\(/)
})

test('HTTP: grupo Draxton explícito, sin sustituir cliente literal ni admitir mezclas ambiguas', () => {
  assert.equal(parse('&grupo=DRAXTON').filters.grupo, 'DRAXTON')
  for (const extra of ['&grupo=', '&grupo=draxton', '&grupo=OTRO', '&grupo=DRAXTON&grupo=DRAXTON', '&grupo=DRAXTON&cliente=DRAXTON']) {
    assert.throws(() => parse(extra), PaidInvoicesHttpError)
  }
})
