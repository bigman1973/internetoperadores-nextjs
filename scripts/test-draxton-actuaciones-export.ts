import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PDFDocument } from 'pdf-lib'
import * as XLSX from 'xlsx'
import { buildDeliveryPdf, buildDeliveryXlsx } from '../lib/draxton-actuaciones-export'
import type { ActuacionDelivery, ActuacionRate, ActuacionRow } from '../lib/draxton-actuaciones-contract'

// Import the actual native parser module, not its index.js debug sample-file loader.
const pdfParse = require('pdf-parse/lib/pdf-parse.js') as (buffer: Buffer, options?: Record<string, unknown>) => Promise<{ text: string; numpages: number }>
const secrets = ['PRIVATE_OBSERVATIONS', 'PRIVATE_PAYROLL_MONTH', 'PRIVATE_SOURCE_SHEET', 'PRIVATE_FINGERPRINT', 'PRIVATE_SHA256', 'PRIVATE_RATE_NOTES', 'PRIVATE_REQUEST_ID', 'PRIVATE_TECH_ID', 'PRIVATE_RATE_ID']
const rate: ActuacionRate = {
  id: 'PRIVATE_RATE_ID', version: 7, from: '2026-01-01', hourCents: 5000, kmCents: 37, fixedCents: 1250,
  travelMode: 'fijo_horas_km', notes: 'PRIVATE_RATE_NOTES', actorId: 987654321012,
}
function line(index = 1, patch: Partial<ActuacionRow> = {}): ActuacionRow {
  return {
    id: `synthetic-line-${index}`, version: 1, tecnicoId: 'PRIVATE_TECH_ID', tecnicoNombre: 'José Muñoz', fecha: '2026-12-02',
    minutos: 90, tipo: 'presencial', kmHundredths: 0, gastoCents: 0, rate: { ...rate }, hourRateCents: 5000,
    amountCents: 7500, pendingReasons: [], descripcion: `ACTUACION-${index.toString().padStart(3, '0')} reparación eléctrica`,
    solicitadoPor: 'PRIVATE_REQUESTER', incidenciaId: 'PRIVATE_INCIDENT', pagadoNomina: true, mesNomina: 'PRIVATE_PAYROLL_MONTH',
    estado: 'en_albaran', albaranId: 'PRIVATE_DELIVERY_ID', albaranNumero: 'PRIVATE_ROW_NUMBER', facturaNumero: 'PRIVATE_INVOICE',
    observaciones: 'PRIVATE_OBSERVATIONS', source: { sheet: 'PRIVATE_SOURCE_SHEET', row: 987654321013, fingerprint: 'PRIVATE_FINGERPRINT', fileSha256: 'PRIVATE_SHA256' },
    ...patch,
  }
}
function delivery(lines = [line()], patch: Partial<ActuacionDelivery> = {}): ActuacionDelivery {
  return {
    id: 'PRIVATE_DELIVERY_ID', version: 1, numero: 'BOR-DRAX-2026-00001', fecha: '2026-12-02', estado: 'borrador', lines,
    totalCents: lines.reduce((sum, row) => sum + (row.amountCents || 0), 0), requestId: 'PRIVATE_REQUEST_ID', actorId: 987654321012,
    ...patch,
  }
}
function workbook(bytes: Uint8Array): XLSX.WorkBook { return XLSX.read(bytes, { type: 'buffer', cellStyles: true, cellNF: true }) }
function zipXml(bytes: Uint8Array): Record<string, string> {
  const zip = XLSX.CFB.read(Buffer.from(bytes), { type: 'buffer' })
  return Object.fromEntries((zip.FullPaths as string[]).filter(path => path.endsWith('.xml')).map(path => [path, Buffer.from(XLSX.CFB.find(zip, path).content).toString('utf8')]))
}
function assertNoSecrets(text: string) {
  for (const secret of [...secrets, 'PRIVATE_REQUESTER', 'PRIVATE_INCIDENT', 'PRIVATE_DELIVERY_ID', 'PRIVATE_ROW_NUMBER', 'PRIVATE_INVOICE', '987654321012', '987654321013', 'pagadoNomina', 'mesNomina', 'observaciones', 'fingerprint', 'fileSha256']) {
    assert.ok(!text.includes(secret), `Internal field leaked: ${secret}`)
  }
}
function numeric(cell: XLSX.CellObject, expected: number) {
  assert.equal(cell.t, 'n')
  assert.equal(cell.v, expected)
  assert.equal(cell.f, undefined)
}

test('PDF valid A4, Spanish text, exact stored base and no invented VAT or internal data', async () => {
  const data = delivery()
  const bytes = await buildDeliveryPdf(data)
  assert.ok(bytes instanceof Uint8Array)
  assert.equal(Buffer.from(bytes).subarray(0, 5).toString(), '%PDF-')
  const pdf = await PDFDocument.load(bytes)
  assert.equal(pdf.getPageCount(), 1)
  for (const page of pdf.getPages()) {
    assert.equal(page.getWidth(), 595.28)
    assert.equal(page.getHeight(), 841.89)
  }
  const parsed = await pdfParse(Buffer.from(bytes))
  assert.equal(parsed.numpages, 1)
  for (const expected of ['Internet Operadores', 'Draxton', 'ALBARÁN BORRADOR', 'NO ENVIADO', data.numero, '02/12/2026', 'José Muñoz', 'reparación', 'eléctrica', '01:30', '75,00', 'Total base:', 'IVA no calculado', 'No es factura', 'Página 1 de 1']) {
    assert.ok(parsed.text.includes(expected), `Missing PDF text: ${expected}`)
  }
  assertNoSecrets(parsed.text + JSON.stringify(pdf.getTitle()) + JSON.stringify(pdf.getAuthor()) + JSON.stringify(pdf.getSubject()))
  assert.ok(!parsed.text.includes('21%'))
})

test('XLSX exactly two sheets, numeric dates/time/euros, literal totals and real frozen panes', () => {
  const rows = [
    line(1),
    line(2, { tipo: 'remoto', minutos: 1, hourRateCents: 1, amountCents: 0 }),
    line(3, { tipo: 'desplazamiento', minutos: 60, kmHundredths: 1234, gastoCents: 101, amountCents: 6808 }),
    line(4, { tipo: 'gasto', minutos: null, gastoCents: 12345, amountCents: 12345 }),
    line(5, { tipo: 'desplazamiento', rate: { ...rate, travelMode: 'fijo_km' }, minutos: null, kmHundredths: 100, amountCents: 1287 }),
  ]
  const data = delivery(rows)
  const before = JSON.stringify(data)
  const bytes = buildDeliveryXlsx(data)
  assert.ok(bytes instanceof Uint8Array)
  assert.equal(Buffer.from(bytes).subarray(0, 2).toString(), 'PK')
  assert.equal(JSON.stringify(data), before, 'Exporter mutated source snapshot')
  const wb = workbook(bytes)
  assert.deepEqual(wb.SheetNames, ['Albarán', 'Información'])
  const sheet = wb.Sheets['Albarán'], info = wb.Sheets['Información']
  assert.equal(sheet.A3.v, 'ALBARÁN BORRADOR — NO ENVIADO')
  assert.equal(sheet.B4.t, 's')
  assert.equal(sheet.B4.v, data.numero)
  assert.equal(sheet.A8.t, 'n')
  const date = XLSX.SSF.parse_date_code(sheet.A8.v as number)
  assert.deepEqual([date.y, date.m, date.d], [2026, 12, 2])
  numeric(sheet.E8, 90 / 1440)
  assert.equal(sheet.E8.z, '[h]:mm')
  numeric(sheet.F8, 50)
  numeric(sheet.H10, 12.34)
  numeric(sheet.I10, 0.37)
  numeric(sheet.G10, 12.5)
  numeric(sheet.J10, 1.01)
  numeric(sheet.K10, 68.08)
  numeric(sheet.K9, 0)
  numeric(sheet.J11, 123.45)
  assert.equal(sheet.E11, undefined, 'Expense must not expose irrelevant hours')
  assert.equal(sheet.F11, undefined, 'Expense must not expose irrelevant hourly tariff')
  assert.equal(sheet.I11, undefined, 'Expense must not expose irrelevant km tariff')
  assert.equal(sheet.E12, undefined, 'Fixed/km travel must not expose irrelevant hours')
  assert.equal(sheet.F12, undefined)
  numeric(sheet.G12, 12.5)
  const totalRow = data.lines.length + 9
  numeric(sheet[`K${totalRow}`], data.totalCents / 100)
  numeric(info.B5, data.totalCents / 100)
  assert.equal(info.G13.v, 'Fijo + horas + km')
  numeric(info.D13, 50)
  numeric(info.F13, 12.5)
  let sum = 0
  rows.forEach((row, index) => { sum += Math.round(Number(sheet[`K${index + 8}`].v) * 100); numeric(sheet[`K${index + 8}`], row.amountCents! / 100) })
  assert.equal(sum, data.totalCents)
  assert.equal(sheet['!autofilter']?.ref, `A7:K${rows.length + 7}`)
  assert.ok((sheet['!cols']?.[2]?.wch || 0) > 60)
  for (const ws of [sheet, info]) for (const [key, cell] of Object.entries(ws)) {
    if (key.startsWith('!')) continue
    assert.equal(cell.f, undefined, `${key} must not have formula`)
    if (typeof cell.v === 'string') assert.equal(cell.t, 's', `${key} must be explicitly text`)
  }
  const xml = zipXml(bytes)
  assert.match(xml['Root Entry/xl/worksheets/sheet1.xml'], /<pane ySplit="7" topLeftCell="A8" activePane="bottomLeft" state="frozen"/)
  assert.match(xml['Root Entry/xl/worksheets/sheet2.xml'], /<pane ySplit="10" topLeftCell="A11" activePane="bottomLeft" state="frozen"/)
  assertNoSecrets(Object.values(xml).join('\n'))
})

test('Untrusted Excel strings starting with = + - @ remain exact text, never formulas or links', () => {
  const malicious = ['=HYPERLINK("https://example.invalid","click")', '+SUM(1,2)', '-1+2', '@SUM(A1:A2)', '=cmd|\'/C calc\'!A0']
  const data = delivery(malicious.map((value, index) => line(index + 1, { descripcion: value, tecnicoNombre: value })), { numero: '=SUM(A1:A9)' })
  const bytes = buildDeliveryXlsx(data)
  const wb = workbook(bytes), sheet = wb.Sheets['Albarán']
  assert.deepEqual({ t: sheet.B4.t, v: sheet.B4.v, f: sheet.B4.f }, { t: 's', v: '=SUM(A1:A9)', f: undefined })
  malicious.forEach((value, index) => {
    for (const column of ['B', 'C']) {
      const cell = sheet[`${column}${index + 8}`]
      assert.equal(cell.t, 's'); assert.equal(cell.v, value); assert.equal(cell.f, undefined); assert.equal(cell.l, undefined)
    }
  })
  assert.ok(!Object.values(zipXml(bytes)).some(xml => /<f(?:\s|>)/.test(xml)))
})

test('Both formats sanitize controls, PDF gracefully replaces unsupported Unicode without losing Spanish', async () => {
  const description = 'España: áéíóú ü ñ ¿Qué? ¡Sí!\u0000\u0007\t🙂 漢字 e\u0301\nSegunda línea\u202e'
  const data = delivery([line(1, { descripcion: description })])
  const bytes = await buildDeliveryPdf(data)
  const parsed = await pdfParse(Buffer.from(bytes))
  assert.ok(parsed.text.includes('España: áéíóú ü ñ ¿Qué? ¡Sí!'))
  assert.match(parsed.text, /\? \?\?/)
  assert.ok(parsed.text.includes('Segunda línea'))
  const sheet = workbook(buildDeliveryXlsx(data)).Sheets['Albarán']
  assert.equal(sheet.C8.t, 's')
  assert.equal(sheet.C8.v, 'España: áéíóú ü ñ ¿Qué? ¡Sí! 🙂 漢字 é\nSegunda línea')
})

test('200-line PDF repeats headers, exports each line once, puts total only on last page with no footer overlap', async () => {
  const data = delivery(Array.from({ length: 200 }, (_, index) => line(index + 1)))
  const bytes = await buildDeliveryPdf(data)
  const doc = await PDFDocument.load(bytes)
  assert.ok(doc.getPageCount() > 1)
  const texts: string[] = []
  const parsed = await pdfParse(Buffer.from(bytes), {
    pagerender: async (page: { getTextContent: () => Promise<{ items: { str: string; width: number; transform: number[] }[] }> }) => {
      const content = await page.getTextContent()
      const text = content.items.map(item => item.str).join('\n')
      texts.push(text)
      for (const item of content.items) {
        const [,,,, x, y] = item.transform
        assert.ok(x >= 35 && x + item.width <= 561, `PDF text spills outside A4 table: ${item.str}`)
        if (y > 57) assert.ok(y >= 74, `PDF body overlaps footer: ${item.str} at ${y}`)
      }
      return text
    },
  })
  assert.equal(parsed.numpages, doc.getPageCount())
  assert.equal(texts.length, doc.getPageCount())
  texts.forEach((text, index) => {
    assert.ok(text.includes('Internet Operadores'))
    assert.ok(text.includes('ALBARÁN BORRADOR'))
    assert.ok(text.includes('Descripción'))
    assert.ok(text.includes(data.numero))
    assert.ok(text.includes(`Página ${index + 1} de ${texts.length}`))
    assert.equal(text.includes('Total base:'), index === texts.length - 1)
  })
  for (let index = 1; index <= 200; index++) assert.equal(parsed.text.split(`ACTUACION-${index.toString().padStart(3, '0')}`).length - 1, 1)
  assert.ok(texts[texts.length - 1].includes('15000,00'))
  assertNoSecrets(parsed.text)
  const sheet = workbook(buildDeliveryXlsx(data)).Sheets['Albarán']
  numeric(sheet.K209, 15000)
  numeric(sheet.K207, 75)
})

test('One very long unspaced description safely continues across pages, without truncation', async () => {
  const description = 'START-LONG-DESCRIPTION\n' + 'X'.repeat(14000) + '\nEND-LONG-DESCRIPTION'
  const data = delivery([line(1, { descripcion: description })])
  const bytes = await buildDeliveryPdf(data)
  const doc = await PDFDocument.load(bytes)
  assert.ok(doc.getPageCount() >= 3)
  const parsed = await pdfParse(Buffer.from(bytes))
  assert.ok(parsed.text.includes('START-LONG-DESCRIPTION'))
  assert.ok(parsed.text.includes('END-LONG-DESCRIPTION'))
  assert.equal((parsed.text.match(/X/g) || []).length, 14000 + doc.getPageCount(), 'Every X retained (plus DRAX in each repeated number)')
  assert.equal(parsed.text.split('Total base:').length - 1, 1)
  assert.equal(workbook(buildDeliveryXlsx(data)).Sheets['Albarán'].C8.v, description)
})

test('Shared validation rejects unknown amounts, pending reasons, inconsistent cents, duplicate/over-limit rows and unsafe numbers', async () => {
  const fixtures: ActuacionDelivery[] = [
    delivery([], { totalCents: 0 }),
    delivery([line(1, { amountCents: null })]),
    delivery([line(1, { pendingReasons: ['Horas pendientes'] })]),
    delivery([line(1, { minutos: null })]),
    delivery([line(1, { tipo: 'desplazamiento', rate: { ...rate, travelMode: 'pendiente' } })]),
    delivery([line(1)], { totalCents: 7501 }),
    delivery([line(1, { amountCents: 75.01 })]),
    delivery([line(1, { amountCents: -1 })]),
    delivery([line(1, { amountCents: Number.NaN })]),
    delivery([line(1, { amountCents: Number.POSITIVE_INFINITY })]),
    delivery([line(1, { amountCents: Number.MAX_SAFE_INTEGER + 1 })]),
    delivery([line(1, { amountCents: Number.MAX_SAFE_INTEGER }), line(2, { amountCents: 1 })]),
    delivery([line(1), line(1)]),
    delivery(Array.from({ length: 201 }, (_, index) => line(index + 1))),
    delivery([line(1, { fecha: '2026-02-30' })]),
    delivery([line(1)], { fecha: '2026-02-29' }),
    delivery([line(1, { tipo: 'gasto', minutos: 1 })]),
    delivery([line(1)], { numero: '' }),
    delivery([line(1, { hourRateCents: 1.2 })]),
  ]
  for (const fixture of fixtures) {
    assert.throws(() => buildDeliveryXlsx(fixture), /Exportación:/)
    await assert.rejects(buildDeliveryPdf(fixture), /Exportación:/)
  }
})

test('Stored amounts are authoritative; zero and awkward cents have consistent totals in both formats', async () => {
  const data = delivery([line(1, { amountCents: 1 }), line(2, { amountCents: 2 }), line(3, { amountCents: 0 }), line(4, { amountCents: 101 })])
  const sheet = workbook(buildDeliveryXlsx(data)).Sheets['Albarán']
  numeric(sheet.K8, 0.01); numeric(sheet.K9, 0.02); numeric(sheet.K10, 0); numeric(sheet.K11, 1.01); numeric(sheet.K13, 1.04)
  const text = (await pdfParse(Buffer.from(await buildDeliveryPdf(data)))).text
  assert.ok(text.includes('0,01')); assert.ok(text.includes('0,02')); assert.ok(text.includes('0,00')); assert.ok(text.includes('1,04'))
  const zero = delivery([line(1, { amountCents: 0 })])
  numeric(workbook(buildDeliveryXlsx(zero)).Sheets['Albarán'].K10, 0)
  assert.ok((await pdfParse(Buffer.from(await buildDeliveryPdf(zero)))).text.includes('Total base: 0,00'))
})
