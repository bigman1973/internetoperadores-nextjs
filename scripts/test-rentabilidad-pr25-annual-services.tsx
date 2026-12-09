import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildAnnualServices, readAnnualServiceReport, type AnnualServiceSource } from '../lib/rentabilidad/annual-services'
import AnnualServicesPanel from '../app/admin/rentabilidad/AnnualServicesPanel'

const source: AnnualServiceSource = {
  sourceHash: 'a'.repeat(64), selectedMonth: '2026-12', asOfDate: '2026-12-09', nativeCustomerId: 681, fichaReference: null,
  nativeInvoice: { id: 'native-231001', number: '231001', date: '2026-10-08', amount: 1980 },
  declaredInvoice: { number: '231328', date: '2026-10-26', amount: 1980, currency: 'USD', periodStart: '2026-10-26', periodEnd: '2027-10-26' },
  bankCharge: { id: 'bank-13c60ed8', operationDate: '2026-10-28', valueDate: '2026-10-27', amount: -1834.58, merchant: 'Dacast Inc And Ltd', cardLast4: '6440' },
  costConfirmation: { amount: 1834.58, serviceAmount: 1781.15, commissionAmount: 53.43, currency: 'EUR', month: '2026-10', confirmedBy: 'VICTOR', confirmedAt: '2026-12-09T23:22:20+01:00' },
  lines: [
    { contractCode: '4922', invoiceNumber: 'CLL26/1740', month: '2026-10', amount: 2000, currency: 'EUR', role: 'LICENSE', source: 'NATIVE_HEADER_DECLARATION_MAP', state: 'DECLARADO' },
    { contractCode: '4923', invoiceNumber: 'CLL26/1740', month: '2026-10', amount: 100, currency: 'EUR', role: 'SUPPORT', source: 'NATIVE_HEADER_DECLARATION_MAP', state: 'DECLARADO' },
    { contractCode: '4923', invoiceNumber: 'CLL26/1934', month: '2026-11', amount: 100, currency: 'EUR', role: 'SUPPORT', source: 'NATIVE_HEADER_DECLARATION_MAP', state: 'DECLARADO' },
    { contractCode: '4923', invoiceNumber: 'CLL26/2122', month: '2026-12', amount: 100, currency: 'EUR', role: 'SUPPORT', source: 'NATIVE_HEADER_DECLARATION_MAP', state: 'DECLARADO' },
  ],
  headerCandidates: Array.from({ length: 12 }, (_, i) => ({ invoiceNumber: `CLL26/${i}`, month: `2026-${String(i + 1).padStart(2, '0')}`, amount: i === 9 ? 2100 : 100 })),
}
const dto = buildAnnualServices(source)

test('preserva factura nativa y declaración con identidad/moneda separadas', () => {
  assert.equal(dto.invoices.length, 2)
  assert.deepEqual(dto.invoices.map(invoice => [invoice.number, invoice.currency]), [['231001', null], ['231328', 'USD']])
  assert.equal(dto.controls.identityDiscrepancyPreserved, true)
  assert.equal(dto.customer.nativeCustomerId, 681)
  assert.equal(dto.customer.fichaReference, null)
})

test('coste REAL confirmado por Víctor: servicio y comisión exactos, sin FX ni conciliación inventada', () => {
  assert.equal(dto.charges[0].amount, 1834.58)
  assert.equal(dto.charges[0].assignment, 'REAL')
  assert.equal(dto.charges[0].commissionMentioned, 53.43)
  assert.equal(dto.charges[0].commissionAdded, false)
  assert.equal(dto.charges[0].invoiceId, null)
  assert.equal(dto.charges[0].reconciled, false)
  assert.equal(dto.contracts[0].costState, 'REAL')
  assert.equal(dto.costConfirmation?.serviceAmount, 1781.15)
  assert.equal(dto.costConfirmation?.month, '2026-10')
  assert.equal(dto.contracts[0].marginBeforeOtherCosts, 165.42)
  assert.equal(dto.contracts[0].marginPctBeforeOtherCosts, 8.27)
  assert.equal(dto.controls.noFxInference, true)
})

test('mantiene plan 3200 separado de actual certificado y no mensualiza licencia', () => {
  assert.deepEqual(dto.plan, { license: 2000, support: 1200, total: 3200, currency: 'EUR', actualBilledTotal: null, state: 'NOT_CERTIFIED', marginBeforeOtherCosts: 1365.42, marginPctBeforeOtherCosts: 42.67 })
  assert.equal(dto.contracts[0].noMonthlySpread, true)
  assert.equal(dto.contracts[0].saleMonth, '2026-10')
  assert.equal(dto.lines.find(line => line.contractCode === '4922')!.amount, 2000)
})

test('calcula renovación y fechas de inventario sin crear automatización', () => {
  assert.equal(dto.renewal.renewalDate, '2027-10-26')
  assert.equal(dto.renewal.nextCustomerInvoiceMonth, '2027-10')
  assert.equal(dto.renewal.inventory.find(item => item.days === 60)!.targetDate, '2027-08-27')
  assert.equal(dto.renewal.inventory.find(item => item.days === 30)!.targetDate, '2027-09-26')
  assert.equal(dto.renewal.automation, 'NONE')
})

test('readAnnualServiceReport solo añade contexto y panel distingue REAL de ESTIMADO', () => {
  const report = { period: '2026-12', mode: 'real', controls: { untouched: true }, summary: { income: 100 } }
  const enriched = readAnnualServiceReport(report, dto)
  assert.equal(enriched.summary.income, 100)
  assert.equal(enriched.controls.untouched, true)
  assert.equal((enriched.controls as any).annualServices.version, 'PR25_DACAST_ANNUAL_SERVICES_V1')
  const html = renderToStaticMarkup(<AnnualServicesPanel services={dto} />)
  for (const text of ['Nº 4922', '231001', '231328', '2027', 'pendiente del roadmap', 'no aditiva', 'Coste REAL de octubre', 'confirmado por Víctor', 'Sin vínculo de factura']) assert(html.includes(text), text)
  assert(!html.includes('asociación a la licencia ESTIMADA'))
})

test('sin cargo ni confirmación no inventa coste, cambio, ficha ni Templus', () => {
  const x = buildAnnualServices({ ...source, bankCharge: null, costConfirmation: undefined, nativeInvoice: null, templus: undefined, nativeCustomerId: undefined, fichaReference: null })
  assert.equal(x.charges.length, 0)
  assert.equal(x.contracts[0].costAmount, null)
  assert.equal(x.contracts[0].costState, 'PENDIENTE')
  assert.equal(x.plan.marginBeforeOtherCosts, null)
  assert.equal(x.contracts[0].templus.amount, null)
  assert.equal(x.customer.nativeCustomerId, null)
  assert.match(renderToStaticMarkup(<AnnualServicesPanel services={x} />), /Coste en euros pendiente/)
  assert.match(renderToStaticMarkup(<AnnualServicesPanel services={dto} />), /moneda no acreditada/)
})

test('declaración explícita conserva coste REAL si la lectura bancaria falta, sin fabricar movimiento', () => {
  const x = buildAnnualServices({ ...source, bankCharge: null })
  assert.equal(x.charges.length, 0)
  assert.equal(x.contracts[0].costAmount, 1834.58)
  assert.equal(x.contracts[0].costState, 'REAL')
  assert.match(renderToStaticMarkup(<AnnualServicesPanel services={x} />), /cargo nativo no disponible/)
})

test('sin confirmación la asociación sigue estimada y no inventa desglose', () => {
  const x = buildAnnualServices({ ...source, costConfirmation: undefined })
  assert.equal(x.contracts[0].costState, 'ESTIMADO')
  assert.equal(x.charges[0].assignment, 'ESTIMADO')
  assert.equal(x.charges[0].commissionMentioned, null)
  assert.equal(x.costConfirmation, null)
})

test('participación Templus procede del mes seleccionado y mantiene producto Dacast/Red propia', () => {
  const x = buildAnnualServices({ ...source, templus: { '4922': 9.34, '4923': 0 } })
  assert.equal(x.contracts[0].templus.amount, 9.34)
  assert.equal(x.contracts[1].templus.amount, 0)
  assert.deepEqual(x.contracts.map(c => c.product), ['Dacast', 'Red propia'])
})

test('desglose alterado o débito discrepante fallan cerrado, no se fuerzan a 1834.58', () => {
  assert.throws(() => buildAnnualServices({ ...source, costConfirmation: { ...source.costConfirmation!, commissionAmount: 53.44 } }), /CONFIRMATION_INVALID/)
  assert.throws(() => buildAnnualServices({ ...source, bankCharge: { ...source.bankCharge!, amount: -1781.15 } }), /CONFIRMATION_MISMATCH/)
})

test('cargo no debitado, importe no finito y fecha inválida fallan cerrado', () => {
  for (const amount of [0, 1834.58, NaN, Infinity, Number.MAX_SAFE_INTEGER]) assert.throws(() => buildAnnualServices({ ...source, bankCharge: { ...source.bankCharge!, amount } }))
  assert.throws(() => buildAnnualServices({ ...source, asOfDate: '2026-02-30' }))
})

test('modo contratado y objetos de entrada permanecen intactos', () => {
  const r = { mode: 'contratado', income: 100, controls: { safe: true } }, before = structuredClone(r)
  assert.equal(readAnnualServiceReport(r, dto), r)
  assert.deepEqual(r, before)
})
