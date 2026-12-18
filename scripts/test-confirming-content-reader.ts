/* Fixtures SINTÉTICAS generadas en memoria con el constructor del arnés tanda3.
 * Sin red, DB, Graph, OCR, LLM, originales privados ni escrituras de negocio. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
import * as XLSX from 'xlsx'
import { PDFDocument } from 'pdf-lib'
import { createTanda3PdfFixture } from './fixtures/tanda3-pdf-fixture'
import { parseConfirmingFile, extractConfirmingPdf, parseCaixaBankPDFText,
  extractBBVACesionNominalLines, extractBBVALiquidacionLines } from '../lib/finanzas/confirming-parser'
import { leerConfirmingDocumento, ConfirmingDocumentosError, readConfirmingDocumentosMultipart,
  validateConfirmingDocumentosFile, CONFIRMING_FILE_MAX_BYTES } from '../lib/finanzas/confirming-documentos'

const BBVA = ['BBVA', 'Liquidació de bestretes', 'Data de liquidació 10/08/2026',
  'Import nominal 300,00 EUR', 'Import comissió 1,50 EUR', 'Impostos S/COM (IVA 21%) 0,32 EUR',
  'Import interessos 4,00 EUR', 'Import a deduir 5,82 EUR', 'Líquid a favor seu 294,18 EUR']
const CAIXA = ['CaixaBank', 'Cliente CLIENTE SINTETICO', 'Fecha liquidación 03 mar 26',
  'Importe factura 1.000,00', 'Intereses 17,00', 'Comisiones 2,50', 'IVA comisiones 0,50',
  'Total a deducir 20,00', 'Importe neto 980,00']
type Row = { text: string; x: number; y: number }
const BBVA_ROWS: Row[] = [
  ['Núm.', 40, 500], ['factura', 67, 500], ['Referència', 127, 500], ['Data', 194, 500],
  ['Comissió', 292, 500], ['Interès', 385, 500], ['Tipus', 429, 500], ['Import', 520, 500],
  ['DRAX26/901', 40, 460], ['01/01/2026', 194, 460], ['1,00', 292, 460], ['200,00', 357, 460], ['2.100', 429, 460], ['3,00', 504, 460],
  ['DRAX26/902', 40, 420], ['01/01/2026', 194, 420], ['0,50', 292, 420], ['100,00', 357, 420], ['2.100', 429, 420], ['1,00', 504, 420],
].map(([text, x, y]) => ({ text: String(text), x: Number(x), y: Number(y) }))
const CAIXA_ROWS: Row[] = [
  ['Núm. factura', 30, 500], ['Importe factura', 250, 500], ['Intereses', 400, 500], ['Comisiones', 500, 500],
  ['DRAX26/903', 30, 460], ['600,00', 250, 460], ['10,00', 400, 460], ['1,50', 500, 460],
  ['DRAX26/904', 30, 420], ['400,00', 250, 420], ['7,00', 400, 420], ['1,00', 500, 420],
].map(([text, x, y]) => ({ text: String(text), x: Number(x), y: Number(y) }))
const pdf = (lines: readonly string[], rows: readonly Row[] = []) => createTanda3PdfFixture([
  ...lines.map((text, index) => ({ text, x: 30, y: 770 - index * 20, size: 10 })), ...rows,
])
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const readPdf = (bytes: Buffer, nombre = 'documento-aleatorio.pdf') => leerConfirmingDocumento({ nombre, extension: 'pdf', bytes })
const sheetRows = (net = '980,50') => [['CaixaBank'], [], ['Núm. factura', 'Importe factura', 'Importe neto', 'Fecha factura'], ['DRAX26/903', '1.000,00', net, '15 abr 26']]
function book(sheets: readonly unknown[][][], extension: 'xls' | 'xlsx' = 'xlsx') {
  const workbook = XLSX.utils.book_new()
  sheets.forEach((rows, index) => XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows as any[][]), `Hoja${index}`))
  return Buffer.from(XLSX.write(workbook, { type: 'buffer', bookType: extension }))
}
const code = (expected: string, status?: number) => (error: unknown) => {
  assert(error instanceof ConfirmingDocumentosError)
  assert.equal(error.code, expected)
  if (status) assert.equal(error.status, status)
  return true
}

test('BBVA PDF nativo: nombre aleatorio y nombre Caixa no cambian banco, coordenadas ni hash', async () => {
  const bytes = pdf(BBVA, BBVA_ROWS)
  for (const nombre of ['random-9.pdf', 'Confirming Caixa 03.12.2026.pdf']) {
    const parsed = await parseConfirmingFile(bytes, nombre)
    assert.equal(parsed?.banco, 'BBVA'); assert.equal(parsed?.tipoDocumento, 'LIQUIDACION')
    assert.equal(parsed?.sourceHash, sha(bytes)); assert.equal(parsed?.nombreOriginal, nombre)
    assert.equal(parsed?.fechaDocumento, '10/08/2026')
    assert.deepEqual(parsed?.lineas.map(line => [line.importe, line.intereses, line.comision]), [[200, 3, 1], [100, 1, 0.5]])
    const read = await readPdf(bytes, nombre)
    assert.equal(read.archivo.nombre, nombre); assert.equal(read.archivo.sha256, sha(bytes))
    assert.equal(read.cuadre.estado, 'CUADRA'); assert.equal(read.procedencia?.lineas, 'COORDENADAS_PDF')
    assert.equal(read.confirmable, false); assert.equal(read.persistido, false); assert.equal(read.archivado, false)
    assert.deepEqual(read.efectos, { businessWrites: 0, imports: 0, cobrosConfirmados: 0, facturasMarcadasPagadas: 0 })
  }
})

test('razón social Banco Bilbao identifica BBVA; el nombre no rellena sociedad ni fecha', async () => {
  const bytes = pdf(BBVA.map(line => line === 'BBVA' ? 'Banco Bilbao Vizcaya Argentaria' : line), BBVA_ROWS)
  const parsed = await parseConfirmingFile(bytes, 'DEA_Confirming BBVA_14122026.pdf')
  assert.equal(parsed?.banco, 'BBVA'); assert.equal(parsed?.sociedad, undefined)
  assert.equal(parsed?.fechaDocumento, '10/08/2026')
})

test('cesión BBVA binaria conserva nominal solamente, con nombre aleatorio', async () => {
  const result = await readPdf(pdf(['BBVA', 'CESIÓN DE CRÉDITOS'], [
    { text: 'NÚM. FACTURA', x: 30, y: 500 }, { text: 'IMPORTE/(EUR)', x: 320, y: 500 },
    { text: 'DRAX26/904', x: 34, y: 450 }, { text: '10-08-2026', x: 237, y: 450 }, { text: '123,45', x: 350, y: 450 },
  ]))
  assert.equal(result.tipoDocumento, 'AVISO_CESION'); assert.equal(result.importes.nominal, 123.45)
  assert.equal(result.lineas[0].intereses, null); assert.equal(result.importes.comision, null)
})

const bbvaInvoiceRows = (factura: string): Row[] => BBVA_ROWS
  .filter(row => row.y !== 420)
  .map(row => row.text === 'DRAX26/901' ? { ...row, text: factura } : row)
const bbvaCesionRows = (factura: string): Row[] => [
  { text: 'CESIÓN DE CRÉDITOS', x: 30, y: 700 },
  { text: 'NÚM. FACTURA', x: 30, y: 500 }, { text: 'IMPORTE/(EUR)', x: 320, y: 500 },
  { text: factura, x: 34, y: 450 }, { text: '123,45', x: 350, y: 450 },
]
const positioned = (rows: readonly Row[]) => [rows.map(row => ({ ...row, width: 30 }))]

test('BBVA: ambos consumidores conservan todos los dígitos, ceros y serie literal sin inferirla', () => {
  for (const factura of ['DRAX26/1234', 'DRAX26/12345', 'DRAX26/0001234', 'DRAX27/123456789012345', 'DRAX/123']) {
    for (const lineas of [extractBBVACesionNominalLines(positioned(bbvaCesionRows(factura))),
      extractBBVALiquidacionLines(positioned(bbvaInvoiceRows(factura)))]) {
      assert.deepEqual(lineas.map(line => line.numFactura), [factura])
      assert(!lineas.some(line => line.numFactura === 'DRAX26/123'))
    }
  }
})

test('BBVA: prefijos, sufijos y basura de celda no se convierten en una factura parcial', () => {
  for (const factura of ['XDRAX26/1234', 'factura DRAX26/1234', 'DRAX26/1234X', 'DRAX26/1234 texto',
    'DRAX26/1234/5', 'DRAX26/1234.0', '(DRAX26/1234)', 'DRAX26/1234 DRAX26/123',
    'DRAX2/1234', 'DRAX2026/1234', 'DRAX26/', 'DRAX26/12 34']) {
    assert.deepEqual(extractBBVACesionNominalLines(positioned(bbvaCesionRows(factura))), [], factura)
    assert.deepEqual(extractBBVALiquidacionLines(positioned(bbvaInvoiceRows(factura))), [], factura)
  }
  const rows = [...bbvaInvoiceRows('DRAX26/1234'), { text: 'basura', x: 105, y: 460 }]
  assert.deepEqual(extractBBVALiquidacionLines(positioned(rows)), [])
})

test('BBVA: celda física fragmentada conserva número largo completo, nunca 123 recortado', () => {
  const rows = bbvaInvoiceRows('DRAX26/1234').flatMap(row => row.text === 'DRAX26/1234'
    ? [{ text: 'DRAX26', x: 40, y: row.y }, { text: '/', x: 77, y: row.y }, { text: '1234', x: 84, y: row.y }]
    : [row])
  assert.deepEqual(extractBBVALiquidacionLines(positioned(rows)).map(line => line.numFactura), ['DRAX26/1234'])
})

test('BBVA binario y lector manual: 1234 y 123 con igual nominal siguen siendo IDs distintos', async () => {
  const liquidacionRows = BBVA_ROWS.map(row => row.text === 'DRAX26/901' ? { ...row, text: 'DRAX26/1234' }
    : row.text === 'DRAX26/902' ? { ...row, text: 'DRAX26/123' }
      : row.text === '100,00' ? { ...row, text: '200,00' } : row)
  const cesionRows = [...bbvaCesionRows('DRAX26/1234'),
    { text: 'DRAX26/123', x: 34, y: 420 }, { text: '123,45', x: 350, y: 420 }]
  for (const bytes of [pdf(BBVA, liquidacionRows), pdf(['BBVA'], cesionRows)]) {
    const parsed = await parseConfirmingFile(bytes, 'random.pdf')
    assert.deepEqual(parsed?.lineas.map(line => line.numFactura), ['DRAX26/1234', 'DRAX26/123'])
    assert.equal(parsed?.lineas[0].importe, parsed?.lineas[1].importe)
    const result = await readPdf(bytes)
    assert.deepEqual(result.lineas.map(line => line.factura), ['DRAX26/1234', 'DRAX26/123'])
  }
})

test('unknown y banco ambiguo fallan cerrados; ni filename ni títulos genéricos acreditan banco', async () => {
  for (const lines of [ ['SOPORTE SINTETICO'], BBVA.slice(1), ['BBVA', ...CAIXA], ['CaixaBank', 'Santander', ...CAIXA.slice(1)], ['BBVA', 'Documento cualquiera'] ]) {
    const bytes = pdf(lines)
    assert.equal(await parseConfirmingFile(bytes, 'DPC_Confirming BBVA_04092026.pdf'), null)
    await assert.rejects(readPdf(bytes, 'Confirming Caixa sintético.pdf'), code('CONFIRMING_FORMAT_UNKNOWN', 422))
  }
  assert.equal(await parseConfirmingFile(Buffer.from('not-pdf'), 'Confirming BBVA.pdf'), null)
})

test('Caixa PDF resumen: Santander sólo en nombre no es ambigüedad; falta detalle sin exigir exclusivamente XLS', async () => {
  const bytes = pdf(CAIXA)
  const result = await readPdf(bytes, 'Confirming Caixabank-Santander SEPTIEMBRE 2026.pdf')
  assert.equal(result.banco, 'CaixaBank'); assert.equal(result.tipoDocumento, 'LIQUIDACION')
  assert.equal(result.lineas.length, 0); assert.equal(result.detalleFacturasPdfCompleto, undefined)
  assert.equal(result.importes.netoBancario, 980); assert.equal(result.importes.ivaComision, 0.5)
  assert(result.avisos.some(s => /Falta detalle/.test(s)))
  assert(result.avisos.some(s => /propio PDF/.test(s)))
})

test('Caixa PDF autocontenido SINTÉTICO: tabla explícita, nominal exacto, flag mínimo y no obligación XLS', async () => {
  const result = await readPdf(pdf(CAIXA, CAIXA_ROWS), 'random.pdf')
  assert.equal(result.detalleFacturasPdfCompleto, true)
  assert.equal(result.procedencia?.lineas, 'TABLA_PDF')
  assert.equal(result.lineas.length, 2); assert.equal(result.lineas[0].procedencia, 'TABLA_PDF')
  assert.equal(result.lineas[0].nominal, 600); assert.equal(result.lineas[0].intereses, 10)
  assert.equal(result.cuadre.estado, 'CUADRA'); assert.equal(result.cuadre.diferenciaNominalLineasCentimos, 0)
  assert(result.avisos.some(s => /no requiere XLS/.test(s)))
  assert(!result.avisos.some(s => /Falta detalle/.test(s)))
})

test('Caixa PDF: ID en párrafo/total no crea filas; no exige cuotas financieras por línea ausentes', async () => {
  const prose = await readPdf(pdf([...CAIXA, 'Detalle factura DRAX26/903 por total 1.000,00']))
  assert.equal(prose.lineas.length, 0); assert.equal(prose.detalleFacturasPdfCompleto, undefined)
  const nominalOnly = CAIXA_ROWS.filter(row => row.x < 400)
  const result = await readPdf(pdf(CAIXA, nominalOnly))
  assert.equal(result.lineas.length, 2); assert.equal(result.lineas[0].intereses, null)
  assert.equal(result.lineas[0].comision, null); assert.equal(result.detalleFacturasPdfCompleto, true)
  assert.equal(result.cuadre.diferenciaInteresesLineasCentimos, undefined)
})

test('tabla PDF parcial, duplicada, nominal ausente o cabecera ambigua nunca declara detalle completo', async () => {
  for (const rows of [CAIXA_ROWS.filter(row => row.y !== 420),
    CAIXA_ROWS.map(row => row.text === 'DRAX26/904' ? { ...row, text: 'DRAX26/903' } : row),
    CAIXA_ROWS.filter(row => !(row.x === 250 && row.y === 420)),
    [...CAIXA_ROWS, { text: 'Importe nominal', x: 140, y: 500 }],
  ]) {
    const result = await readPdf(pdf(CAIXA, rows))
    assert.equal(result.detalleFacturasPdfCompleto, undefined)
    assert(result.avisos.some(s => /Falta detalle/.test(s)))
    assert.notEqual(result.cuadre.estado, 'CUADRA')
  }
})

test('PDF sin nominal explícito no se completa con cero ni se convierte en liquidación por neto', async () => {
  const result = await readPdf(pdf(BBVA.filter(line => !line.startsWith('Import nominal'))))
  assert.equal(result.importes.nominal, null); assert.equal(result.cuadre.estado, 'NO_VERIFICABLE')
  assert.equal(result.cuadre.diferenciaCentimos, undefined)
  const detail = await readPdf(pdf(CAIXA.filter(line => !line.startsWith('Importe factura')), CAIXA_ROWS))
  assert.equal(detail.tipoDocumento, 'DETALLE_FACTURAS'); assert.equal(detail.detalleFacturasPdfCompleto, undefined)
  assert.equal(detail.importes.netoBancario, null)
})

test('PDF: IVA, deducciones e interés ausentes no se deducen por porcentaje o residuo', async () => {
  const result = await readPdf(pdf(CAIXA.filter(line => !/^(?:IVA|Intereses|Total a deducir)/.test(line)), CAIXA_ROWS.filter(row => row.x < 400)))
  assert.equal(result.importes.ivaComision, null); assert.equal(result.importes.intereses, null)
  assert.equal(result.importes.deducciones, null); assert.equal(result.cuadre.estado, 'NO_VERIFICABLE')
  const pure = parseCaixaBankPDFText(CAIXA.map(line => line.startsWith('IVA') ? 'IVA comisiones 21,00%' : line).join('\n'))
  assert.equal(pure.totalIvaComision, undefined)
})

test('XLS/XLSX: banco en contenido, portada y cabecera no fila 1; conserva nombre original', async () => {
  for (const extension of ['xls', 'xlsx'] as const) {
    const bytes = book([[['Portada sintética']], sheetRows()], extension)
    const parsed = await parseConfirmingFile(bytes, `random.${extension}`)
    assert.equal(parsed?.banco, 'CaixaBank'); assert.equal(parsed?.tipoDocumento, 'DETALLE_FACTURAS')
    assert.equal(parsed?.nombreOriginal, `random.${extension}`); assert.equal(parsed?.sourceHash, sha(bytes))
    const result = await leerConfirmingDocumento({ nombre: `random.${extension}`, extension, bytes })
    assert.equal(result.importes.nominal, 1000); assert.equal(result.importes.netoDetalleXlsSinIva, 980.5)
    assert.equal(result.lineas[0].fechaFactura, '15-04-2026'); assert.equal(result.importes.netoBancario, null)
    assert.equal(result.importes.ivaComision, null); assert.equal(result.cuadre.estado, 'NO_VERIFICABLE')
  }
})

test('XLS/XLSX ambiguo y sin banco fallan cerrados aunque el nombre diga Caixa', async () => {
  for (const sheets of [[sheetRows(), sheetRows()], [sheetRows().slice(2)],
    [[['CaixaBank'], ['Núm. factura', 'Importe factura', 'Importe nominal'], ['DRAX26/901', '1.000,00', '1.000,00']]],
    [[['BBVA'], ...sheetRows()]], [[['CaixaBank'], ...Array.from({ length: 64 }, () => []), ...sheetRows().slice(2)]],
  ]) {
    const bytes = book(sheets)
    assert.equal(await parseConfirmingFile(bytes, 'Confirming Caixa.xlsx'), null)
    await assert.rejects(leerConfirmingDocumento({ nombre: 'Confirming Caixa.xlsx', extension: 'xlsx', bytes }), code('CONFIRMING_FORMAT_UNKNOWN', 422))
  }
})

test('XLS incompleto: nominal null, neto parcial no total y nunca campos financieros inferidos', async () => {
  const rows = sheetRows('')
  rows.push(['DRAX26/904', '', '99,99', '15 abr 26'])
  const result = await leerConfirmingDocumento({ nombre: 'random.xlsx', extension: 'xlsx', bytes: book([rows]) })
  assert.equal(result.importes.nominal, null); assert.equal(result.lineas[1].nominal, null)
  assert.equal(result.importes.netoDetalleXlsSinIva, null); assert.equal(result.importes.intereses, null)
})

test('PDF pooled slab: extracción usa sólo bytes de la vista', async () => {
  const bytes = pdf(CAIXA, CAIXA_ROWS), pooled = Buffer.allocUnsafe(bytes.length + 100)
  bytes.copy(pooled, 37)
  const view = pooled.subarray(37, 37 + bytes.length)
  const result = await readPdf(view)
  assert.equal(result.detalleFacturasPdfCompleto, true); assert.equal(result.archivo.sha256, sha(view))
})

test('extracción PDF única compartida: lector sólo llama una vez a pdf-parse', async () => {
  const native = createRequire(import.meta.url), dependencies: Record<string, any> = {
    'node:crypto': native('node:crypto'), xlsx: XLSX,
  }
  let calls = 0
  dependencies['pdf-parse'] = { __esModule: true, default: (...args: any[]) => { calls++; return native('pdf-parse/lib/pdf-parse.js')(...args) } }
  const load = (file: string) => {
    const module = { exports: {} }
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
    vm.runInNewContext(compiled, { module, exports: module.exports,
      require(name: string) { if (!(name in dependencies)) throw new Error(`UNEXPECTED_DEPENDENCY:${name}`); return dependencies[name] },
      Buffer, Uint8Array, Map, Set, Headers, URL, TextDecoder, TextEncoder,
    }, { filename: file })
    return module.exports as any
  }
  dependencies['./confirming-caixa-catalan'] = load('lib/finanzas/confirming-caixa-catalan.ts')
  dependencies['./confirming-parser'] = load('lib/finanzas/confirming-parser.ts')
  const lib = load('lib/finanzas/confirming-documentos.ts')
  await lib.leerConfirmingDocumento({ nombre: 'random.pdf', extension: 'pdf', bytes: pdf(BBVA, BBVA_ROWS) })
  assert.equal(calls, 1)
})

test('firmas, ZIP-bomb, dimensiones, nombre/rutas y fichero >4 MiB siguen rechazándose', async () => {
  for (const extension of ['pdf', 'xls', 'xlsx'] as const) {
    assert.throws(() => validateConfirmingDocumentosFile({ nombre: `a.${extension}`, extension, bytes: Buffer.from('not a binary') }), code('CONFIRMING_FILE_HEADER_INVALID', 415))
  }
  assert.throws(() => validateConfirmingDocumentosFile({ nombre: '../a.pdf', extension: 'pdf', bytes: pdf(CAIXA) }), code('CONFIRMING_FILENAME_INVALID', 400))
  assert.throws(() => validateConfirmingDocumentosFile({ nombre: 'a.pdf', extension: 'pdf', bytes: Buffer.alloc(CONFIRMING_FILE_MAX_BYTES + 1) }), code('CONFIRMING_FILE_LIMIT', 413))
  const bomb = book([sheetRows()]), central = bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  bomb.writeUInt32LE(26 * 1024 * 1024, central + 24)
  assert.throws(() => validateConfirmingDocumentosFile({ nombre: 'a.xlsx', extension: 'xlsx', bytes: bomb }), code('CONFIRMING_WORKBOOK_LIMIT', 413))
  const workbook = XLSX.utils.book_new(), sheet = XLSX.utils.aoa_to_sheet(sheetRows())
  sheet['!ref'] = 'A1:IZ4'; XLSX.utils.book_append_sheet(workbook, sheet, 'TooWide')
  await assert.rejects(leerConfirmingDocumento({ nombre: 'a.xlsx', extension: 'xlsx', bytes: Buffer.from(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })) }), code('CONFIRMING_DOCUMENT_LIMIT', 413))
  const bytes = pdf(CAIXA), malformed = Buffer.from('%PDF-invalid')
  await assert.rejects(readPdf(malformed), code('CONFIRMING_PARSE_FAILED', 422))
  assert.equal((await extractConfirmingPdf(bytes)).numpages, 1)
})

const BOUNDARY = 'ContentReaderBoundary'
const multipart = (bytes: Buffer, suffix = '--\r\n') => Buffer.concat([
  Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="archivo"; filename="random.pdf"\r\nContent-Type: application/pdf\r\n\r\n`), bytes,
  Buffer.from(`\r\n--${BOUNDARY}${suffix}`),
])
function req(body: Buffer, declared = body.length): Pick<Request, 'headers' | 'body'> {
  let at = 0
  return { headers: new Headers({ 'content-type': `multipart/form-data; boundary=${BOUNDARY}`, 'content-length': String(declared) }),
    body: new ReadableStream({ pull(controller) {
      if (at >= body.length) { controller.close(); return }
      const end = Math.min(body.length, at + 17); controller.enqueue(new Uint8Array(body.subarray(at, end))); at = end
    } }) }
}
test('multipart acotado: streaming, nombre aleatorio intacto, campos extra y longitud falsa rechazados', async () => {
  const bytes = pdf(CAIXA), good = await readConfirmingDocumentosMultipart(req(multipart(bytes)))
  assert.equal(good.nombre, 'random.pdf'); assert.deepEqual(good.bytes, bytes)
  await assert.rejects(readConfirmingDocumentosMultipart(req(multipart(bytes), 1)), code('CONFIRMING_CONTENT_LENGTH_MISMATCH', 400))
  const extra = '\r\nContent-Disposition: form-data; name="actorId"\r\n\r\n7\r\n--' + BOUNDARY + '--\r\n'
  await assert.rejects(readConfirmingDocumentosMultipart(req(multipart(bytes, extra))), code('CONFIRMING_MULTIPART_FIELDS', 400))
})


test('emisor inequívoco explícito en contenido admite banco cliente distinto; emisores contradictorios fallan', async () => {
  const result = await readPdf(pdf(['Entidad emisora: CaixaBank', 'Banco cliente: Santander', ...CAIXA.slice(1)]))
  assert.equal(result.banco, 'CaixaBank')
  assert.equal(await parseConfirmingFile(pdf(['Entidad emisora: CaixaBank', 'Emitido por: BBVA', ...CAIXA.slice(1)]), 'random.pdf'), null)
})

test('etiquetas ambiguas, importes malformados y porcentajes no crean resumen completo', async () => {
  const duplicate = await readPdf(pdf([...CAIXA, 'Intereses 16,99']))
  assert.equal(duplicate.importes.intereses, null); assert.equal(duplicate.cuadre.estado, 'NO_VERIFICABLE')
  const percentage = await readPdf(pdf(CAIXA.map(line => line.startsWith('Intereses') ? 'Intereses 17,00%' : line)))
  assert.equal(percentage.importes.intereses, null)
  assert.equal(await parseConfirmingFile(pdf(CAIXA.map(line => line.startsWith('Importe factura') ? 'Importe factura 1.000,00,99' : line)), 'random.pdf'), null)
  const correspondence = pdf(['CaixaBank', 'Outlook', 'Desde REMITENTE SINTETICO', 'Os paso detalle de las facturas', 'DRAX26/901'])
  assert.equal(await parseConfirmingFile(correspondence, 'random.pdf'), null)
})

test('límites PDF: más de 80 páginas o texto >1 MiB producen error controlado 413', async () => {
  const document = await PDFDocument.create()
  for (let i = 0; i < 81; i++) document.addPage([100, 100])
  await assert.rejects(readPdf(Buffer.from(await document.save({ useObjectStreams: false }))), code('CONFIRMING_DOCUMENT_LIMIT', 413))
  const huge = pdf(Array.from({ length: 110 }, () => 'A'.repeat(10_000)))
  assert(huge.length < CONFIRMING_FILE_MAX_BYTES)
  await assert.rejects(readPdf(huge), code('CONFIRMING_DOCUMENT_LIMIT', 413))
})


test('referencia documental PDF/XLS explícita permite pairing por contenido sin contrato ni nombre', async () => {
  const reference = 'SYN-OP-2026-001'
  const pdfResult = await parseConfirmingFile(pdf(['Referencia de operación: ' + reference, ...CAIXA]), 'random.pdf')
  const rows = sheetRows(); rows.splice(1, 0, ['Número de liquidación', reference])
  const xlsResult = await parseConfirmingFile(book([rows]), 'different.xlsx')
  assert.equal(pdfResult?.documentReference, reference); assert.equal(xlsResult?.documentReference, reference)
  const catalan = await parseConfirmingFile(pdf(['Referència de liquidació: ' + reference, ...CAIXA]), 'random.pdf')
  assert.equal(catalan?.documentReference, reference)
  const ambiguous = await parseConfirmingFile(pdf(['Referencia: ' + reference, 'Número de operación: SYN-OP-2026-002', ...CAIXA]), 'random.pdf')
  assert.equal(ambiguous?.documentReference, undefined)
  const ambiguousRows = [...rows.slice(0, 2), ['Referencia de operación', 'SYN-OP-2026-002'], ...rows.slice(2)]
  assert.equal((await parseConfirmingFile(book([ambiguousRows]), 'random.xlsx'))?.documentReference, undefined)
  for (const label of ['Contrato: 123456789', 'Referencia: ES9900000000000000000000', 'Referencia: 03/12/2026', 'Referencia: 1.000,00']) {
    const parsed = await parseConfirmingFile(pdf([label, ...CAIXA]), 'Confirming Caixa 03.12.2026.pdf')
    assert.equal(parsed?.documentReference, undefined)
  }
})
