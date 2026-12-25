import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { cloneElement } from 'react'
import * as XLSX from 'xlsx'
import { PDFDocument } from 'pdf-lib'
import { buildSafeReport, formatReportDate, ReportError, REPORT_CONFIDENTIAL_LABEL, REPORT_LIMITS, type ReportInput, type ReportPermissions, type ReportSensitivity } from '../lib/m11/report-model'
import { downloadReportExcel, reportWorkbook, sanitizeExcelText } from '../lib/m11/report-excel'

const all: ReportPermissions = { canRead: true, canExport: true, canReadPayroll: true }
const technical: ReportPermissions = { ...all, canReadPayroll: false }
const fixture = (override: Partial<ReportInput> = {}): ReportInput => ({
  title: 'Informe de seguimiento', kind: 'panel-status', filters: ['Periodo: diciembre 2026'],
  printedBy: 'Ana García <ana@empresa.example>', generatedAt: '2026-12-24T12:30:45Z',
  audience: 'internal',
  sections: [{ title: 'Seguimiento', text: ['Servicio operativo'], sensitivity: 'public' }],
  tables: [{ title: 'Clientes', columns: [{ key: 'cliente', label: 'Cliente', sensitivity: 'public' }], rows: [{ cliente: 'Cliente A' }] }],
  ...override,
})

type PdfLayoutNode = { box: { top: number; height: number }; style?: { bottom?: number }; children?: PdfLayoutNode[] }
function assertFooterInsideA4(layout: PdfLayoutNode) {
  assert.ok(layout.children?.length)
  for (const page of layout.children!) {
    const footers = page.children?.filter(node => node.style?.bottom === 25) || []
    assert.equal(footers.length, 1)
    const footer = footers[0]
    assert.ok(footer.box.top >= page.box.height - 60, `Pie fuera de A4: ${footer.box.top}`)
    assert.ok(footer.box.top + footer.box.height <= page.box.height - 20)
    for (const text of footer.children || []) {
      assert.ok(footer.box.top + text.box.top >= 0)
      assert.ok(footer.box.top + text.box.top + text.box.height <= page.box.height - 20)
    }
  }
}

for (const [label, permissions] of [
  ['lectura', { ...all, canRead: false }], ['exportación', { ...all, canExport: false }],
  ['ambos permisos', { ...all, canRead: false, canExport: false }],
] as const) {
  test(`deniega sin ${label}`, () => {
    assert.throws(() => buildSafeReport(fixture(), permissions), (error: unknown) => error instanceof ReportError && error.code === 'PERMISSION_DENIED')
  })
}

test('los cinco tipos y generic se conservan; la ausencia de tipo usa generic', () => {
  for (const kind of ['monthly-close', 'treasury', 'client-profitability', 'client-file', 'panel-status', 'generic'] as const) {
    assert.equal(buildSafeReport(fixture({ kind }), all).kind, kind)
  }
  assert.equal(buildSafeReport(fixture({ kind: undefined }), all).kind, 'generic')
})

test('la clasificación ausente es interna y marca confidencial', () => {
  const report = buildSafeReport(fixture({ sections: [{ title: 'Notas', text: ['Dato no clasificado'] }], tables: [{ title: 'Estado', columns: [{ key: 'estado', label: 'Estado' }], rows: [{ estado: 'OK' }] }] }), all)
  assert.equal(report.confidential, true)
  assert.equal(report.sections[0].sensitivity, 'internal')
  assert.equal(report.tables[0].columns[0].sensitivity, 'internal')
})

test('interno totalmente público no necesita etiqueta confidencial', () => {
  assert.equal(buildSafeReport(fixture(), all).confidential, false)
})

test('técnico puede leer datos internos pero nunca nóminas ni valores salariales falsamente públicos', () => {
  const report = buildSafeReport(fixture({
    filters: ['Mes: diciembre', 'Nómina: diciembre'],
    sections: [
      { title: 'Resumen', text: ['Estado operativo'], sensitivity: 'internal' },
      { title: 'Personal', text: ['Datos clasificados'], sensitivity: 'payroll' },
      { title: 'Nota', text: ['Sueldo mensual: 3000'], sensitivity: 'public' },
    ],
    tables: [{ title: 'Equipo', columns: [
      { key: 'nombre', label: 'Nombre', sensitivity: 'internal' },
      { key: 'nomina', label: 'Importe', sensitivity: 'public' },
      { key: 'detalle', label: 'Detalle', sensitivity: 'public' },
      { key: 'importe', label: 'Importe', sensitivity: 'payroll' },
    ], rows: [{ nombre: 'Ana', nomina: 3000, detalle: 'Salario: 3000', importe: 3000, secretoNoDeclarado: 'No copiar' }] }],
  }), technical)
  assert.deepEqual(report.filters, ['Mes: diciembre'])
  assert.equal(report.sections.length, 1)
  assert.equal(report.confidential, true)
  assert.deepEqual(report.tables[0].columns.map(column => column.key), ['nombre'])
  assert.deepEqual(report.tables[0].rows, [{ nombre: 'Ana' }])
  assert.doesNotMatch(JSON.stringify(report), /3000|secretoNoDeclarado/)
})

test('acceso de nómina explícito conserva nómina y marca confidencial', () => {
  const report = buildSafeReport(fixture({ sections: [{ title: 'Nóminas', text: ['Importe: 3000'], sensitivity: 'payroll' }] }), all)
  assert.equal(report.sections[0].sensitivity, 'payroll')
  assert.equal(report.confidential, true)
})

test('bolsa y coste de personal requieren permiso de nómina aunque se etiqueten públicos', () => {
  for (const title of ['Bolsa de personal', 'Coste de personal', 'Costes personal', 'Personnel costs']) {
    const input = fixture({ sections: [{ title, text: ['1000'], sensitivity: 'public' }], tables: [{ title: 'Equipo', columns: [{ key: 'importe', label: title, sensitivity: 'public' }], rows: [{ importe: 1000 }] }] })
    assert.deepEqual(buildSafeReport(input, technical).sections, [])
    assert.deepEqual(buildSafeReport(input, technical).tables, [])
    assert.equal(buildSafeReport(input, all).confidential, true)
  }
})

test('cliente exige allowClientVersion estrictamente true', () => {
  for (const allowClientVersion of [undefined, false, 'true' as unknown as boolean]) {
    assert.throws(() => buildSafeReport(fixture({ audience: 'client', allowClientVersion }), all), (error: unknown) => error instanceof ReportError && error.code === 'CLIENT_VERSION_DENIED')
  }
})

test('cliente explícito conserva solo public, sin correo del impresor ni campos internos', () => {
  const input = fixture({ audience: 'client', allowClientVersion: true, sections: [
    { title: 'Publicable', text: ['Actividad del servicio'], sensitivity: 'public' },
    { title: 'No clasificada', text: ['Dato sin clasificación'] },
    { title: 'Notas', text: ['Seguimiento de equipo'], sensitivity: 'internal' },
    { title: 'Personal', text: ['Importes'], sensitivity: 'payroll' },
  ], tables: [{ title: 'Actividad', columns: [
    { key: 'cliente', label: 'Cliente', sensitivity: 'public' },
    { key: 'saldo', label: 'Saldo' },
  ], rows: [{ cliente: 'A', saldo: 100, claveOculta: 'No copiar' }] }] })
  const report = buildSafeReport(input, all)
  assert.equal(report.confidential, false)
  assert.equal(report.sections.length, 1)
  assert.deepEqual(report.tables[0].rows, [{ cliente: 'A' }])
  assert.equal(report.printedBy, 'Ana García')
  assert.doesNotMatch(JSON.stringify(report), /@|claveOculta|Dato sin clasificación/)
  assert.equal(input.printedBy, 'Ana García <ana@empresa.example>')
})

test('cliente no recibe datos sin clasificación incluso con permiso de nómina', () => {
  const report = buildSafeReport(fixture({ audience: 'client', allowClientVersion: true, sections: [{ title: 'Notas', text: ['No clasificado'] }], tables: [{ title: 'Estado', columns: [{ key: 'estado', label: 'Estado' }], rows: [{ estado: 'OK' }] }] }), all)
  assert.deepEqual(report.sections, [])
  assert.deepEqual(report.tables, [])
  assert.equal(report.confidential, false)
})

for (const sensitive of ['Márgenes', 'Sueldos', 'Comisiones', 'Coste', 'Costes', 'Costos', 'cost', 'costs', 'Outlook', 'Notas internas', 'Bolsa de personal', 'Coste de personal', 'Costes internos', 'costoInterno', 'internal_costs', 'NÓMINAS', 'API key', 'Contraseña', 'ghp_abcdef12345']) {
  test(`defensa frente a falso public: ${sensitive}`, () => {
    const report = buildSafeReport(fixture({ audience: 'client', allowClientVersion: true,
      sections: [{ title: 'Nota pública', text: [`${sensitive}: 42`], sensitivity: 'public' }],
      tables: [{ title: 'Resumen', columns: [
        { key: 'publico', label: 'Estado', sensitivity: 'public' },
        { key: 'dato', label: sensitive, sensitivity: 'public' },
        { key: 'descripcion', label: 'Descripción', sensitivity: 'public' },
      ], rows: [{ publico: 'OK', dato: 42, descripcion: `${sensitive}: 42` }] }],
      filters: ['Periodo: diciembre', `${sensitive}: 42`],
    }), all)
    assert.equal(report.sections.length, 0)
    assert.deepEqual(report.tables[0].rows, [{ publico: 'OK' }])
    assert.deepEqual(report.filters, ['Periodo: diciembre'])
    assert.equal(report.confidential, false)
  })
}

test('títulos sensibles no se filtran de forma ambigua en versión cliente', () => {
  assert.throws(() => buildSafeReport(fixture({ title: 'Informe de márgenes', audience: 'client', allowClientVersion: true }), all), /título/i)
  const report = buildSafeReport(fixture({ audience: 'client', allowClientVersion: true, tables: [{ title: 'Comisiones', columns: [{ key: 'dato', label: 'Dato', sensitivity: 'public' }], rows: [{ dato: 20 }] }] }), all)
  assert.deepEqual(report.tables, [])
})

test('cliente con solo correo obtiene un impresor neutral', () => {
  assert.equal(buildSafeReport(fixture({ audience: 'client', allowClientVersion: true, printedBy: 'admin@empresa.example' }), all).printedBy, 'Usuario')
})

test('precio y facturación comercial públicos siguen disponibles al cliente', () => {
  const report = buildSafeReport(fixture({ audience: 'client', allowClientVersion: true, tables: [{ title: 'Facturación comercial', columns: [{ key: 'precio', label: 'Precio (EUR)', sensitivity: 'public' }], rows: [{ precio: 42 }] }], filters: ['Precio: tarifa contratada'] }), all)
  assert.deepEqual(report.tables[0].rows, [{ precio: 42 }])
  assert.deepEqual(report.filters, ['Precio: tarifa contratada'])
  assert.equal(report.confidential, false)
})

test('interno también muestra solo el nombre del impresor, nunca su correo', () => {
  assert.equal(buildSafeReport(fixture(), all).printedBy, 'Ana García')
})

test('se preservan todas las filas y tablas dentro del límite, sin mutar origen', () => {
  const rows = Array.from({ length: 1050 }, (_, index) => ({ cliente: `Cliente ${index}`, noDeclarado: 'Oculto' }))
  const input = fixture({ tables: Array.from({ length: 3 }, () => ({ title: 'Clientes', columns: [{ key: 'cliente', label: 'Cliente', sensitivity: 'public' as ReportSensitivity }], rows })) })
  const report = buildSafeReport(input, all)
  assert.equal(report.tables.length, 3)
  assert.equal(report.tables[2].rows.length, 1050)
  assert.equal(report.tables[2].rows[1049].cliente, 'Cliente 1049')
  assert.notEqual(report.tables[0].rows, rows)
  assert.equal(rows[0].noDeclarado, 'Oculto')
  assert.equal(Object.isFrozen(report.tables[0].rows[0]), true)
})

test('los límites abusivos son errores explícitos, no truncamientos', () => {
  for (const input of [
    fixture({ title: 'a'.repeat(REPORT_LIMITS.title + 1) }),
    fixture({ tables: Array.from({ length: REPORT_LIMITS.tables + 1 }, () => fixture().tables[0]) }),
    fixture({ tables: [{ ...fixture().tables[0], rows: Array.from({ length: REPORT_LIMITS.rowsPerTable + 1 }, () => ({ cliente: 'A' })) }] }),
  ]) {
    assert.throws(() => buildSafeReport(input, all), (error: unknown) => error instanceof ReportError && error.code === 'REPORT_LIMIT' && /no se han recortado/.test(error.message))
  }
})

test('rechaza celdas inválidas, sensibilidades desconocidas y claves duplicadas', () => {
  assert.throws(() => buildSafeReport(fixture({ tables: [{ ...fixture().tables[0], rows: [{ cliente: Number.NaN }] }] }), all), /finitos/)
  assert.throws(() => buildSafeReport(fixture({ sections: [{ title: 'Nota', text: ['OK'], sensitivity: 'unknown' as ReportSensitivity }] }), all), /Clasificación/)
  assert.throws(() => buildSafeReport(fixture({ tables: [{ ...fixture().tables[0], columns: [fixture().tables[0].columns[0], fixture().tables[0].columns[0]] }] }), all), /duplicada/)
})

test('fecha/hora es-ES Europe/Madrid, también en verano', () => {
  assert.match(formatReportDate('2026-12-24T12:30:45Z'), /24\/12\/26.*13:30:45/)
  assert.match(formatReportDate('2026-07-24T12:30:45Z'), /24\/7\/26.*14:30:45/)
  assert.throws(() => buildSafeReport(fixture({ generatedAt: '2026-12-24T12:30:45' }), all), /zona horaria/)
})

test('Excel sanitiza fórmulas, metadatos y encabezados, pero preserva números reales', () => {
  const values = ['=1+1', '+SUM(A1:A2)', '-2+3', '@SUM(A1)', '  =HYPERLINK("x")', '\t+1', '\u200b=1', 'Texto normal']
  const report = buildSafeReport(fixture({ title: '=Informe', printedBy: '+Ana', filters: ['@Filtro'], sections: [{ title: '-Nota', text: ['=Texto'], sensitivity: 'public' }], tables: [{ title: '=Detalle', columns: [
    { key: 'texto', label: '=Etiqueta', sensitivity: 'public' }, { key: 'numero', label: 'Número', sensitivity: 'public' },
  ], rows: values.map(texto => ({ texto, numero: -12.5 })) }] }), all)
  const workbook = reportWorkbook(report)
  const roundtrip = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' })
  const sheet = roundtrip.Sheets[roundtrip.SheetNames[0]]
  const entries = Object.entries(sheet).filter(([key]) => !key.startsWith('!')).map(([, value]) => value as XLSX.CellObject)
  for (const value of values.slice(0, -1)) assert.ok(entries.some(cell => cell.v === `'${value}` && cell.t === 's'))
  for (const value of ['=Informe', '+Ana', '@Filtro', '-Nota', '=Texto', '=Detalle', '=Etiqueta']) assert.ok(entries.some(cell => cell.v === `'${value}`))
  assert.equal(entries.filter(cell => cell.v === -12.5 && cell.t === 'n').length, values.length)
  assert.ok(entries.every(cell => cell.f === undefined))
  assert.equal(sanitizeExcelText('Texto normal'), 'Texto normal')
  assert.ok(entries.some(cell => String(cell.v).includes('13:30:45')))
})

test('Excel sanea nombres inválidos, deduplica sin distinguir mayúsculas y respeta 31 caracteres', () => {
  const report = buildSafeReport(fixture({ tables: ['A/B:*?[]', 'a b    ', 'x'.repeat(80), 'x'.repeat(80), "'", 'History'].map(title => ({ title, columns: fixture().tables[0].columns, rows: fixture().tables[0].rows })) }), all)
  const workbook = reportWorkbook(report)
  assert.equal(workbook.SheetNames.length, 6)
  assert.equal(new Set(workbook.SheetNames.map(name => name.toLowerCase())).size, 6)
  for (const name of workbook.SheetNames) {
    assert.ok(name.length > 0 && name.length <= 31)
    assert.doesNotMatch(name, /[\\/?*\[\]:]/)
    assert.doesNotMatch(name, /^'|'$/)
  }
})

test('Excel incluye confidencialidad solo en documentos internos sensibles y admite informe sin tablas', () => {
  const report = buildSafeReport(fixture({ tables: [], sections: [{ title: 'Notas', text: ['Seguimiento'] }] }), all)
  const workbook = reportWorkbook(report)
  assert.equal(workbook.SheetNames.length, 1)
  assert.ok(JSON.stringify(workbook).includes(REPORT_CONFIDENTIAL_LABEL))
  const client = reportWorkbook(buildSafeReport(fixture({ audience: 'client', allowClientVersion: true }), all))
  assert.ok(!JSON.stringify(client).includes(REPORT_CONFIDENTIAL_LABEL))
})

test('exportadores son importables en Node sin DOM; descargar requiere navegador', async () => {
  assert.equal(typeof globalThis.document, 'undefined')
  await assert.rejects(downloadReportExcel(buildSafeReport(fixture(), all)), /navegador/)
  const { downloadReportPdf } = await import('../lib/m11/report-pdf')
  await assert.rejects(downloadReportPdf(buildSafeReport(fixture(), all)), /navegador/)
})

test('PDF A4 real pagina todas las filas con cabeceras y footer fijos', async () => {
  const { renderToBuffer } = await import('@react-pdf/renderer')
  const { ReportPdfDocument } = await import('../lib/m11/report-pdf')
  const report = buildSafeReport(fixture({ sections: [], tables: [{ title: 'Detalle de actividad', columns: [{ key: 'cliente', label: 'Cliente', sensitivity: 'internal' }], rows: Array.from({ length: 100 }, (_, index) => ({ cliente: `Registro ${index + 1}` })) }] }), all)
  let layout: PdfLayoutNode | undefined
  const buffer = await renderToBuffer(cloneElement(ReportPdfDocument({ document: report, logoUrl: '' }), { onRender: (data: { _INTERNAL__LAYOUT__DATA_: PdfLayoutNode }) => { layout = data._INTERNAL__LAYOUT__DATA_ } }))
  assert.ok(layout)
  assertFooterInsideA4(layout)
  const parsed = await PDFDocument.load(buffer)
  assert.ok(parsed.getPageCount() >= 3)
  assert.equal(buffer.subarray(0, 5).toString(), '%PDF-')
  for (const page of parsed.getPages()) {
    assert.ok(Math.abs(page.getWidth() - 595.28) < 1)
    assert.ok(Math.abs(page.getHeight() - 841.89) < 1)
  }
  // Parse actual page text to verify the last row and repeated metadata, not just page count.
  const parse: (data: Buffer) => Promise<{ text: string }> = createRequire(import.meta.url)('pdf-parse/lib/pdf-parse.js')
  const result = await parse(buffer)
  assert.match(result.text, /Registro 100/)
  assert.equal((result.text.match(/Registro \d+/g) || []).length, 100)
  assert.equal((result.text.match(/Informe de seguimiento/g) || []).length, parsed.getPageCount())
  assert.equal((result.text.match(/Imprime: Ana García/g) || []).length, parsed.getPageCount())
  assert.doesNotMatch(result.text, /@empresa/)
  assert.equal((result.text.match(/Detalle de actividad/g) || []).length, parsed.getPageCount())
  assert.equal((result.text.match(/Confidencial · uso interno/g) || []).length, parsed.getPageCount())
  assert.match(result.text, /Página 1 de/)
  assert.match(result.text, new RegExp(`Página ${parsed.getPageCount()} de ${parsed.getPageCount()}`))
})

test('PDF cliente público no incluye etiqueta confidencial ni correo interno', async () => {
  const { renderToBuffer } = await import('@react-pdf/renderer')
  const { ReportPdfDocument } = await import('../lib/m11/report-pdf')
  const report = buildSafeReport(fixture({ audience: 'client', allowClientVersion: true }), all)
  let layout: PdfLayoutNode | undefined
  const buffer = await renderToBuffer(cloneElement(ReportPdfDocument({ document: report, logoUrl: '' }), { onRender: (data: { _INTERNAL__LAYOUT__DATA_: PdfLayoutNode }) => { layout = data._INTERNAL__LAYOUT__DATA_ } }))
  assert.ok(layout)
  assertFooterInsideA4(layout)
  const parse: (data: Buffer) => Promise<{ text: string }> = createRequire(import.meta.url)('pdf-parse/lib/pdf-parse.js')
  const { text } = await parse(buffer)
  assert.doesNotMatch(text, /Confidencial|@empresa/)
  assert.match(text, /Cliente A/)
  assert.match(text, /Imprime: Ana García/)
})
