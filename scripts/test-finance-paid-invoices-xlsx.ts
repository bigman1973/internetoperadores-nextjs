import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import { summarizeBankInvoicing } from '../lib/finanzas/bank-invoicing-core'
import type { BankInvoicingResult, InvoiceSettlement } from '../lib/finanzas/bank-invoicing-core'
import { buildPaidInvoicesReport } from '../lib/finanzas/paid-invoices-report'
import { paidInvoicesJsonResponse, parsePaidInvoicesHttpQuery } from '../lib/finanzas/paid-invoices-http'
import { buildPaidInvoicesWorkbook, paidInvoicesEuroCell, writePaidInvoicesXlsx, paidInvoicesXlsxFilename, PAID_INVOICES_XLSX_CONTENT_TYPE } from '../lib/finanzas/paid-invoices-xlsx'

const filters = { fechaEmisionDesdeISO: '2026-10-01', fechaEmisionHastaISO: '2026-10-31' }
const row = (invoiceId: string, cents = 7, cliente: string | null = 'Draxton'): InvoiceSettlement => ({
  invoiceId, cliente, numFactura: `F-${invoiceId}`, fechaISO: '2026-10-31', fechaVencimientoISO: null, facturaISPId: null,
  targetCents: cents, paidDocumentaryCents: cents, remainingCents: 0, cashCents: null,
  attributableCashDifferenceCents: null, paymentSources: ['B4_REMESA'], paymentState: 'COBRADA_CALCULADA', reasons: [],
})
function population(invoices: InvoiceSettlement[]): BankInvoicingResult {
  return { invoices, summary: summarizeBankInvoicing(invoices, 500),
    bankCoverage: { status: 'UNKNOWN', asOf: null, activeAccountCount: 0, accountsWithKnownCutoff: 0 },
    calculationBasis: 'B4_ACTIVE_APLICADA_NO_REVERTIDA_JUSTIFICADO_DOCUMENTO__B6_EXPLICITA__RECIBO_REMESA_B7_V1' }
}
const report = (invoices: InvoiceSettlement[]) => buildPaidInvoicesReport(population(invoices), filters)
const read = (input: import('../lib/finanzas/paid-invoices-report').PaidInvoicesReport = report([row('a')])) => XLSX.read(writePaidInvoicesXlsx(input), { type: 'buffer', cellNF: true })

test('XLSX: tres hojas legibles, buffer puro y nombre fijo sin cliente', () => {
  const input = report([row('a', 100)])
  assert(Buffer.isBuffer(writePaidInvoicesXlsx(input)))
  const workbook = read(input)
  assert.deepEqual(workbook.SheetNames, ['Facturas cobradas', 'Resumen', 'Criterio'])
  assert.equal(paidInvoicesXlsxFilename(input), 'facturas-cobradas-2026-10-01-2026-10-31.xlsx')
  assert.equal(PAID_INVOICES_XLSX_CONTENT_TYPE, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  assert.equal(workbook.Sheets['Facturas cobradas'].A1.v, 'Número de factura')
  assert.equal(workbook.Sheets['Facturas cobradas'].D2.z, '0.00')
})

test('XLSX: moneda numérica sólo si recupera exactamente céntimos y decimal', () => {
  for (const cents of [1, 7, -5, 0, 10_000, -10_001, 2_147_483_647]) {
    const cell = paidInvoicesEuroCell(cents)
    const exact = `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, '0')}`
    if (cell.t === 'n') {
      assert.equal(typeof cell.v, 'number')
      if (typeof cell.v !== 'number') throw new Error('Expected numeric cell')
      assert.equal(cell.v * 100, cents); assert.equal(cell.v.toFixed(2), exact); assert.equal(cell.z, '0.00')
    } else assert.deepEqual(cell, { t: 's', v: exact })
  }
  assert.equal(paidInvoicesEuroCell(10_000).t, 'n')
  assert.equal(paidInvoicesEuroCell(29).t, 's', '0.29 * 100 no conserva exactamente 29')
})

test('XLSX: extremos seguros y signos conservan texto decimal exacto sin perder céntimos', () => {
  for (const cents of [Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1]) {
    const workbook = read(report([row('large', cents)]))
    const integer = BigInt(cents), magnitude = integer < BigInt(0) ? -integer : integer
    const expected = `${integer < BigInt(0) ? '-' : ''}${magnitude / BigInt(100)}.${String(magnitude % BigInt(100)).padStart(2, '0')}`
    assert.equal(workbook.Sheets['Facturas cobradas'].D2.t, 's')
    assert.equal(workbook.Sheets['Facturas cobradas'].D2.v, expected)
    assert.equal(workbook.Sheets.Resumen.B2.v, expected)
  }
  assert.throws(() => paidInvoicesEuroCell(Number.MAX_SAFE_INTEGER + 1))
  assert.throws(() => paidInvoicesEuroCell(1.1))
})

test('XLSX: null visible Sin dato, nunca cero; diferencia global no atribuible', () => {
  const workbook = read(report([row('a', 100, null)]))
  for (const cell of ['B2', 'G2', 'H2']) assert.deepEqual({ t: workbook.Sheets['Facturas cobradas'][cell].t, v: workbook.Sheets['Facturas cobradas'][cell].v }, { t: 's', v: 'Sin dato' })
  assert.equal(workbook.Sheets['Facturas cobradas'].F2.v, 0)
  assert.equal(workbook.Sheets.Resumen.B6.v, 'Sin dato')
  assert.equal(workbook.Sheets.Resumen.C6.v, 1)
  assert.match(workbook.Sheets.Criterio.B9.v, /NO es atribuible.*Sin dato; no se reparte/)
})

test('XLSX: =,+,-,@ y texto malicioso siempre t:s sin fórmulas, preservados', () => {
  const texts = ['=HYPERLINK("https://secret","x")', '+SUM(1,2)', '-1+2', '@SUM(1,2)', '\t=1+2', '\n+1', ' Draxton ', '']
  const input = report(texts.map((value, i) => ({ ...row(String(i), 100, value), numFactura: value })))
  const workbooks = [buildPaidInvoicesWorkbook(input), read(input)]
  for (const workbook of workbooks) {
    texts.forEach((value, i) => {
      for (const column of ['A', 'B']) {
        const cell = workbook.Sheets['Facturas cobradas'][`${column}${i + 2}`]
        assert.equal(cell.t, 's'); assert.equal(cell.v, value); assert.equal(cell.f, undefined)
      }
    })
    for (const sheet of Object.values(workbook.Sheets)) {
      for (const [key, cell] of Object.entries(sheet)) if (!key.startsWith('!')) assert.equal(cell.f, undefined)
    }
  }
})

test('XLSX: exporta toda población filtrada, resumen equivalente a JSON no página', () => {
  const input = population([row('first', 100), row('second', -5), row('other', 500, 'Draxton filial')])
  const query = parsePaidInvoicesHttpQuery(new URLSearchParams('informe=cobradas&desde=2026-10-01&hasta=2026-10-31&cliente=Draxton&page=2&limit=1'))
  const filtered = buildPaidInvoicesReport(input, query.filters)
  const json = paidInvoicesJsonResponse(filtered, input, query)
  const workbook = read(filtered)
  assert.equal(json.items.length, 1); assert.equal(json.total, 2)
  assert.equal(workbook.Sheets['Facturas cobradas']['!ref'], 'A1:P3')
  assert.equal(workbook.Sheets['Facturas cobradas'].A2.v, 'F-first')
  assert.equal(workbook.Sheets['Facturas cobradas'].A3.v, 'F-second')
  const aggregates = [json.summary.facturado, json.summary.cobroDocumentalConfirmado, json.summary.pendienteNoConfirmado, json.summary.diferenciasCaja.atribuible, json.summary.diferenciasCaja.sinAtribuir]
  aggregates.forEach((aggregate, i) => {
    const expected = paidInvoicesEuroCell(aggregate.cents)
    assert.equal(workbook.Sheets.Resumen[`B${i + 2}`].v, expected.v)
    assert.equal(workbook.Sheets.Resumen[`B${i + 2}`].t, expected.t)
    assert.equal(workbook.Sheets.Resumen[`C${i + 2}`].v, aggregate.unknownInvoiceCount)
  })
  assert.equal(workbook.Sheets.Resumen.B7.v, json.summary.invoicesTotal)
})

test('XLSX: overflow nativo del resumen es Sin dato sin sumar floats', () => {
  const input = report([row('first', Number.MAX_SAFE_INTEGER), row('second', Number.MAX_SAFE_INTEGER)])
  const workbook = read(input)
  assert.equal(input.summary.facturado.cents, null)
  assert.equal(workbook.Sheets.Resumen.B2.v, 'Sin dato'); assert.equal(workbook.Sheets.Resumen.C2.v, 1)
  assert.equal(workbook.Sheets['Facturas cobradas'].D2.v, '90071992547409.91')
})

test('XLSX: criterio emisión inclusiva, exclusiones y resumen recibido, no recalculado', () => {
  const input = report([row('a')])
  input.summary.facturado.cents = 12_345
  const workbook = read(input)
  assert.equal(workbook.Sheets.Resumen.B2.v, 123.45)
  const criterion = JSON.stringify(workbook.Sheets.Criterio)
  assert.match(criterion, /Emisión; NO fecha de cobro.*inclusivos/)
  assert.match(criterion, /Pendientes, cobros parciales y revisiones/)
  assert.match(criterion, /Todo el conjunto filtrado/)
})

test('XLSX: cliente exacto en Criterio tampoco es fórmula, sin prefijos ni trim', () => {
  for (const cliente of ['=1+2', '+1+2', '-1+2', '@SUM(1,2)', ' Draxton ', '']) {
    const input = buildPaidInvoicesReport(population([row('a', 100, cliente)]), { ...filters, cliente })
    const workbook = read(input)
    const cell = workbook.Sheets.Criterio.B4
    assert.equal(cell.t, 's'); assert.equal(cell.v, cliente); assert.equal(cell.f, undefined)
    assert.equal(workbook.Sheets['Facturas cobradas'].B2.v, cliente)
    assert.equal(paidInvoicesXlsxFilename(input), 'facturas-cobradas-2026-10-01-2026-10-31.xlsx')
  }
})

test('XLSX: población vacía válida conserva cabeceras y summary nativo', () => {
  const input = report([])
  const workbook = read(input)
  assert.equal(workbook.Sheets['Facturas cobradas']['!ref'], 'A1:P1')
  assert.equal(workbook.Sheets.Resumen.B2.v, 0)
  assert.equal(workbook.Sheets.Resumen.B7.v, 0)
  assert.equal(workbook.Sheets.Resumen.B6.v, 'Sin dato')
})

test('XLSX: emisión conserva el día escrito y las fuentes usan lenguaje sencillo', () => {
  const input = report([{ ...row('date', 100), fechaISO: '2026-10-31T23:45:00-03:00' }])
  const workbook = read(input)
  assert.equal(workbook.Sheets['Facturas cobradas'].C2.v, '2026-10-31')
  assert.equal(workbook.Sheets['Facturas cobradas'].I2.v, 'Remesa bancaria')
  assert.equal(workbook.Sheets['Facturas cobradas'].J2.v, 'Cobro completo confirmado')
  const visibleText = Object.entries(workbook.Sheets.Criterio)
    .filter(([address]) => !address.startsWith('!'))
    .map(([, cell]) => String(cell.v ?? '')).join('\n')
  assert.doesNotMatch(visibleText, /B4|B6|B7|\bJSON\b|\bnull\b/)
})

test('XLSX: no metadata sensible, IDs, hashes, diagnósticos ni personal; no mutación', () => {
  const input = report([row('secret-internal-id')])
  input.diagnostics = [{ code: 'INVALID_INVOICE_ID', inputIndexes: [123] }]
  const before = JSON.stringify(input)
  const workbook = buildPaidInvoicesWorkbook(input)
  assert.equal(JSON.stringify(input), before)
  writePaidInvoicesXlsx(input)
  assert.equal(JSON.stringify(input), before)
  // numFactura sí es información legible autorizada, no el invoiceId interno.
  input.items[0].numFactura = 'F-visible'
  const safe = JSON.stringify(buildPaidInvoicesWorkbook(input))
  assert.doesNotMatch(safe, /secret-internal-id|inputIndexes|INVALID_INVOICE_ID|sourceHash|salario|comision|facturaISPId/)
  assert.equal(workbook.Props, undefined)
  input.items[0].numFactura = 'F-secret-internal-id'
  assert.equal(JSON.stringify(input), before)
  const source = readFileSync(new URL('../lib/finanzas/paid-invoices-xlsx.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /fetch\s*\(|writeFile|process\s*\.|\bany\b|summarizeBankInvoicing|calculateBankInvoicing/)
})

const collection = (invoiceId: string, patch: Partial<import('../lib/finanzas/paid-invoices-collection-db').PaidInvoiceCollectionEvidence> = {}): import('../lib/finanzas/paid-invoices-collection-db').PaidInvoiceCollectionEvidence => ({
  invoiceId, ispPaid: false, returned: false, remittancePaid: false, paymentDateISO: null,
  remittanceId: null, contractReferences: [], series: null, concept: null, ...patch,
})
const pendingRow = (id: string): InvoiceSettlement => ({ ...row(id, 100), paidDocumentaryCents: 0,
  remainingCents: 100, paymentSources: [], paymentState: 'PENDIENTE_COBRO' })

test('XLSX: origen ISP y remesa explícito, sin duplicar y con fecha/mes ausentes Sin dato', () => {
  const input = buildPaidInvoicesReport(population([pendingRow('both')]), filters,
    [collection('both', { ispPaid: true, remittancePaid: true, remittanceId: 'secret-remittance' })])
  const workbook = read(input)
  const sheet = workbook.Sheets['Facturas cobradas']
  assert.equal(sheet.I2.v, 'ISP: marcada cobrada, Remesa cargada y no devuelta')
  assert.equal(sheet.K2.v, '2026-10')
  assert.equal(sheet.L2.v, 'Sin dato')
  assert.equal(sheet.M2.v, 'Sin dato')
  assert.equal(sheet.E2.v, 1)
  assert.equal(workbook.Sheets.Resumen.B7.v, 1)
  assert.doesNotMatch(JSON.stringify(workbook), /secret-remittance/)
})

test('XLSX: diferencia mes emisión y cobro real y conserva contratos, serie y concepto literal', () => {
  const input = buildPaidInvoicesReport(population([pendingRow('isp')]), filters, [collection('isp', {
    ispPaid: true, paymentDateISO: '2026-12-01', contractReferences: ['DRAX-01', '=1+2'], series: 'DRAX', concept: '@Telecom',
  })])
  const sheet = read(input).Sheets['Facturas cobradas']
  assert.equal(sheet.K2.v, '2026-10'); assert.equal(sheet.L2.v, '2026-12-01'); assert.equal(sheet.M2.v, '2026-12')
  assert.equal(sheet.N2.v, 'DRAX-01, =1+2'); assert.equal(sheet.O2.v, 'DRAX'); assert.equal(sheet.P2.v, '@Telecom')
  for (const address of ['N2', 'O2', 'P2']) { assert.equal(sheet[address].t, 's'); assert.equal(sheet[address].f, undefined) }
})

test('XLSX: tres hojas con secciones devueltas/pendientes/revisión claramente fuera del total', () => {
  const invalid: InvoiceSettlement = { ...pendingRow('review'), targetCents: null, paidDocumentaryCents: null,
    remainingCents: null, paymentState: 'PENDIENTE_COBRO_REVISION', reasons: ['IMPORTE_FUENTE_INEXACTO_O_AUSENTE'] }
  const input = buildPaidInvoicesReport(population([row('paid', 100), row('returned', 300), pendingRow('pending'), invalid]), filters,
    [collection('returned', { returned: true, ispPaid: true })])
  const workbook = read(input)
  assert.deepEqual(workbook.SheetNames, ['Facturas cobradas', 'Resumen', 'Criterio'])
  const details = XLSX.utils.sheet_to_json(workbook.Sheets['Facturas cobradas'], { header: 1 }) as unknown[][]
  assert.equal(details[1][0], 'F-paid')
  const visible = JSON.stringify(details)
  assert.match(visible, /DEVUELTAS — excluidas del total cobrado/)
  assert.match(visible, /PENDIENTES REALES — excluidas del total cobrado/)
  assert.match(visible, /EN REVISIÓN — excluidas del total cobrado/)
  assert.match(visible, /F-returned/)
  assert.match(visible, /Devolución vigente/)
  assert.equal(workbook.Sheets.Resumen.B2.v, 1)
  assert.equal(workbook.Sheets.Resumen.B7.v, 1)
  assert.equal(workbook.Sheets.Resumen.B13.v, 1)
  assert.equal(workbook.Sheets.Resumen.B14.v, 1)
  assert.equal(workbook.Sheets.Resumen.B16.v, 1)
})

test('XLSX: resumen mensual por emisión con meses calendario vacíos, signos y no base imponible', () => {
  const input = buildPaidInvoicesReport(population([row('positive', 100), row('negative', -5)]),
    { fechaEmisionDesdeISO: '2026-09-01', fechaEmisionHastaISO: '2026-11-30' })
  const workbook = read(input)
  const sheet = workbook.Sheets.Resumen
  assert.match(sheet.A18.v, /EMISIÓN — NO mes de cobro.*NO base imponible/)
  assert.equal(sheet.A20.v, '2026-09'); assert.equal(sheet.B20.v, 0); assert.equal(sheet.C20.v, 0)
  assert.equal(sheet.A21.v, '2026-10'); assert.equal(sheet.B21.v, 2); assert.equal(sheet.C21.v, 0.95)
  assert.equal(sheet.A22.v, '2026-11'); assert.equal(sheet.B22.v, 0); assert.equal(sheet.C22.v, 0)
})

test('XLSX: motivos seguros de exclusión conservan texto como texto, sin fórmulas ni motivos internos', () => {
  const input = buildPaidInvoicesReport(population([{ ...row('secret-id', 100), numFactura: '=1+2' }]), filters,
    [collection('secret-id', { invalidReason: 'secret-source' })])
  const workbook = read(input)
  const cells = Object.entries(workbook.Sheets['Facturas cobradas']).filter(([key]) => !key.startsWith('!')).map(([, cell]) => cell)
  const number = cells.find(cell => cell.v === '=1+2')!
  assert.equal(number.t, 's'); assert.equal(number.f, undefined)
  assert.doesNotMatch(JSON.stringify(workbook), /secret-id|secret-source|INVALID_COLLECTION_EVIDENCE/)
})

test('XLSX: fixtures antiguos sin campos nuevos siguen admitidos y no inventan datos', () => {
  const original = report([row('old', 100)])
  const { monthly: _monthly, returnedItems: _returned, pendingItems: _pending, reviewItems: _review, ...legacy } = original
  const input: import('../lib/finanzas/paid-invoices-report').PaidInvoicesReport = {
    ...legacy, items: legacy.items.map(({ paymentDateISO: _payment, paymentMonth: _month, emissionMonth: _emission,
      remittanceId: _remittance, contractReferences: _contracts, concept: _concept, series: _series, ...item }) => item),
  }
  const workbook = read(input)
  assert.equal(workbook.Sheets['Facturas cobradas'].K2.v, '2026-10')
  assert.equal(workbook.Sheets['Facturas cobradas'].L2.v, 'Sin dato')
  assert.equal(workbook.Sheets['Facturas cobradas'].M2.v, 'Sin dato')
})

test('XLSX: filtro de grupo acreditado documentado, sin etiqueta de cliente inventada', () => {
  const input = buildPaidInvoicesReport(population([row('group', 100, 'Empresa fiscal acreditada')]), { ...filters, grupo: 'DRAXTON' },
    [collection('group', { draxton: true })])
  const workbook = read(input)
  assert.equal(workbook.Sheets.Criterio.B4.v, 'Todos (sin filtro)')
  const criterion = JSON.stringify(workbook.Sheets.Criterio)
  assert.match(criterion, /DRAXTON: censo empresarial.*acreditados/)
  assert.match(criterion, /empresas del grupo sin Draxton en su nombre/)
  assert.equal(workbook.Sheets['Facturas cobradas'].B2.v, 'Empresa fiscal acreditada')
})

test('XLSX: recobro bancario acreditado conserva origen y fecha, sin códigos internos', () => {
  const input = buildPaidInvoicesReport(population([pendingRow('recovered')]), filters,
    [collection('recovered', { recovered: true, paymentDateISO: '2026-11-02' })])
  const workbook = read(input); const sheet = workbook.Sheets['Facturas cobradas']
  assert.equal(sheet.I2.v, 'Recobro bancario posterior acreditado')
  assert.equal(sheet.L2.v, '2026-11-02')
  assert.doesNotMatch(JSON.stringify(workbook), /RECOBRO|B4_DIRECTO/)
})
