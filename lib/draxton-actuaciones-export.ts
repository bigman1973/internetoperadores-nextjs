import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import * as XLSX from 'xlsx'
import type { ActuacionDelivery, ActuacionRow, ActuacionType, TravelMode } from './draxton-actuaciones-contract'

const TITLE = 'ALBARÁN BORRADOR — NO ENVIADO'
const DISCLAIMER = 'Base: suma de importes de las actuaciones. IVA no calculado. No es factura.'
const MONEY_FORMAT = '#,##0.00 "€"'
const MAX_LINES = 200
const TYPE_LABELS: Record<ActuacionType, string> = {
  presencial: 'Presencial', remoto: 'Remoto', desplazamiento: 'Desplazamiento', gasto: 'Gasto',
}
const MODE_LABELS: Record<TravelMode, string> = {
  pendiente: 'Pendiente', fijo_km: 'Fijo + km', horas_km: 'Horas + km', fijo_horas_km: 'Fijo + horas + km',
}
const HEADERS = ['Fecha', 'Técnico', 'Descripción', 'Tipo', 'Horas hh:mm', 'Tarifa €/h', 'Fijo €', 'Km', 'Precio €/km', 'Gasto €', 'Importe €']

// An allowlist, not object spreading/serialization: no payroll, internal notes, actor,
// source fingerprint/hash, request identifiers or registration fields reach the documents.
interface ExportLine {
  fecha: string
  tecnico: string
  descripcion: string
  tipo: ActuacionType
  minutos: number | null
  hourRateCents: number | null
  fixedCents: number | null
  kmHundredths: number | null
  kmRateCents: number | null
  gastoCents: number
  amountCents: number
  rateFrom: string
  rateVersion: number
  travelMode: TravelMode | null
}
interface ExportDelivery { numero: string; fecha: string; lines: ExportLine[]; totalCents: number }

function cleanText(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Exportación: campo de texto no válido.')
  return value.normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/[\u2028\u2029]/g, '\n')
}
function integer(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Exportación: ${label} debe ser un entero seguro no negativo.`)
  }
  return value
}
function isoDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Exportación: fecha ISO no válida.')
  const y = Number(value.slice(0, 4)), m = Number(value.slice(5, 7)), d = Number(value.slice(8, 10))
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > days[m - 1]) throw new Error('Exportación: fecha de calendario no válida.')
  return value
}
function projectDelivery(delivery: ActuacionDelivery): ExportDelivery {
  if (!delivery || delivery.estado !== 'borrador') throw new Error('Exportación: solo se admiten albaranes en borrador.')
  if (!Array.isArray(delivery.lines) || delivery.lines.length < 1 || delivery.lines.length > MAX_LINES) {
    throw new Error('Exportación: el albarán debe contener entre 1 y 200 líneas.')
  }
  const totalCents = integer(delivery.totalCents, 'total en céntimos')
  const numero = cleanText(delivery.numero)
  if (!numero.trim()) throw new Error('Exportación: falta el número de albarán.')
  const fecha = isoDate(delivery.fecha)
  let sum = 0
  const seen = new Set<string>()
  const lines = delivery.lines.map((row: ActuacionRow): ExportLine => {
    if (!row || typeof row.id !== 'string' || !row.id || seen.has(row.id)) throw new Error('Exportación: línea no válida o duplicada.')
    seen.add(row.id)
    if (row.amountCents === null || !Array.isArray(row.pendingReasons) || row.pendingReasons.length !== 0) {
      throw new Error('Exportación: no se admiten líneas pendientes de calcular.')
    }
    const amountCents = integer(row.amountCents, 'importe de línea en céntimos')
    sum += amountCents
    if (!Number.isSafeInteger(sum)) throw new Error('Exportación: la suma supera el rango entero seguro.')
    if (!Object.prototype.hasOwnProperty.call(TYPE_LABELS, row.tipo)) throw new Error('Exportación: tipo de actuación no válido.')
    if (!row.rate || !Object.prototype.hasOwnProperty.call(MODE_LABELS, row.rate.travelMode)) throw new Error('Exportación: tarifa no válida.')
    const travel = row.tipo === 'desplazamiento'
    if (travel && row.rate.travelMode === 'pendiente') throw new Error('Exportación: desplazamiento pendiente de tarifa.')
    const hours = row.tipo === 'presencial' || row.tipo === 'remoto' || (travel && ['horas_km', 'fijo_horas_km'].includes(row.rate.travelMode))
    const fixed = travel && ['fijo_km', 'fijo_horas_km'].includes(row.rate.travelMode)
    if (hours && row.minutos === null) throw new Error('Exportación: horas pendientes de completar.')
    const minutos = row.minutos === null ? null : integer(row.minutos, 'minutos')
    const km = integer(row.kmHundredths, 'kilómetros en centésimas')
    const expense = integer(row.gastoCents, 'gasto en céntimos')
    const hourRate = integer(row.hourRateCents, 'tarifa por hora en céntimos')
    const kmRate = integer(row.rate.kmCents, 'precio por km en céntimos')
    const fixedRate = integer(row.rate.fixedCents, 'importe fijo en céntimos')
    if (row.tipo === 'gasto' && ((minutos !== null && minutos !== 0) || km !== 0)) throw new Error('Exportación: gasto con horas o kilómetros incompatibles.')
    const rateVersion = integer(row.rate.version, 'versión de tarifa')
    if (rateVersion < 1) throw new Error('Exportación: versión de tarifa no válida.')
    return {
      fecha: isoDate(row.fecha), tecnico: cleanText(row.tecnicoNombre), descripcion: cleanText(row.descripcion), tipo: row.tipo,
      minutos: hours ? minutos : null, hourRateCents: hours ? hourRate : null, fixedCents: fixed ? fixedRate : null,
      kmHundredths: row.tipo === 'gasto' ? null : km, kmRateCents: row.tipo === 'gasto' ? null : kmRate,
      gastoCents: expense, amountCents, rateFrom: isoDate(row.rate.from), rateVersion,
      travelMode: travel ? row.rate.travelMode : null,
    }
  })
  // Both formats use the very same validated stored amounts. Do not recalculate
  // line prices from current rates, floating-point hours, or tax assumptions.
  if (sum !== totalCents) throw new Error('Exportación: la suma exacta de las líneas no coincide con totalCents.')
  return { numero, fecha, lines, totalCents }
}
function dateLabel(value: string): string { return `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}` }
function decimalHundredths(value: number): string {
  return `${Math.floor(value / 100)},${(value % 100).toString().padStart(2, '0')}`
}
function money(value: number): string { return `${decimalHundredths(value)} €` }
function hoursLabel(value: number): string {
  return `${Math.floor(value / 60).toString().padStart(2, '0')}:${(value % 60).toString().padStart(2, '0')}`
}

/** A4 portrait, with repeated headings and splittable rows (even one very long description). */
export async function buildDeliveryPdf(delivery: ActuacionDelivery): Promise<Uint8Array> {
  const data = projectDelivery(delivery)
  const doc = await PDFDocument.create()
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const encoded = new Map<string, string>()
  function printable(value: string): string {
    let result = ''
    for (const character of cleanText(value)) {
      if (character === '\n') { result += character; continue }
      let replacement = encoded.get(character)
      if (replacement === undefined) {
        try { regular.encodeText(character); bold.encodeText(character); replacement = character }
        catch { replacement = '?' }
        encoded.set(character, replacement)
      }
      result += replacement
    }
    return result
  }
  function wrap(value: string, width: number, font: PDFFont, size: number): string[] {
    const lines: string[] = []
    for (const paragraph of printable(value).split('\n')) {
      let line = ''
      // Split at words when possible; break long unspaced tokens by glyph. Every
      // returned line is measured with the actual embedded WinAnsi font.
      for (const word of paragraph.split(/ +/)) {
        if (!word) continue
        const candidate = line ? `${line} ${word}` : word
        if (font.widthOfTextAtSize(candidate, size) <= width) { line = candidate; continue }
        if (line) { lines.push(line); line = '' }
        for (const character of word) {
          if (line && font.widthOfTextAtSize(line + character, size) > width) { lines.push(line); line = '' }
          line += character
        }
      }
      lines.push(line)
    }
    return lines.length ? lines : ['']
  }
  const pageWidth = 595.28, pageHeight = 841.89, margin = 36
  const widths = [45, 49, 119, 59, 32, 38, 32, 30, 38, 33, 48]
  const tableWidth = widths.reduce((sum, width) => sum + width, 0)
  const ink = rgb(0.12, 0.16, 0.21), light = rgb(0.86, 0.88, 0.90)
  const size = 7, leading = 10, padding = 4, bottom = 74
  const pages: PDFPage[] = []
  let page: PDFPage
  let y = 0
  function text(value: string, x: number, baseline: number, font = regular, fontSize = size) {
    page.drawText(printable(value), { x, y: baseline, font, size: fontSize, color: ink })
  }
  function cellRow(cells: string[][], count: number, offset: number, fill: boolean, header = false) {
    const height = count * leading + 2 * padding
    if (fill) page.drawRectangle({ x: margin, y: y - height, width: tableWidth, height, color: header ? rgb(0.88, 0.92, 0.96) : rgb(0.97, 0.98, 0.99) })
    let x = margin
    for (let col = 0; col < widths.length; col++) {
      const font = header ? bold : regular
      for (let index = 0; index < count; index++) {
        const line = cells[col][offset + index] || ''
        const rightAligned = col >= 4 && !header
        const tx = rightAligned ? x + widths[col] - padding - font.widthOfTextAtSize(line, size) : x + padding
        text(line, tx, y - padding - size - index * leading, font)
      }
      page.drawLine({ start: { x, y }, end: { x, y: y - height }, color: light, thickness: 0.4 })
      x += widths[col]
    }
    page.drawLine({ start: { x, y }, end: { x, y: y - height }, color: light, thickness: 0.4 })
    page.drawLine({ start: { x: margin, y: y - height }, end: { x: margin + tableWidth, y: y - height }, color: light, thickness: 0.4 })
    y -= height
  }
  function newPage() {
    page = doc.addPage([pageWidth, pageHeight]); pages.push(page)
    text('Internet Operadores', margin, pageHeight - margin - 14, bold, 16)
    text('Draxton', margin, pageHeight - margin - 34, bold, 12)
    text(TITLE, margin, pageHeight - margin - 56, bold, 11)
    y = pageHeight - margin - 75
    const metadata = wrap(`Número: ${data.numero}    Fecha: ${dateLabel(data.fecha)}`, tableWidth, regular, 9)
    for (const line of metadata) { text(line, margin, y, regular, 9); y -= 12 }
    text('Base / IVA no calculado / No es factura', margin, y - 3, regular, 8)
    y -= 21
    const headers = HEADERS.map((value, col) => wrap(value, widths[col] - padding * 2, bold, size))
    cellRow(headers, Math.max(...headers.map(cell => cell.length)), 0, true, true)
    if (y - bottom < leading + padding * 2) throw new Error('Exportación: número de albarán demasiado largo para la cabecera PDF.')
  }
  newPage()
  data.lines.forEach((line, index) => {
    const values = [
      dateLabel(line.fecha), line.tecnico, line.descripcion, TYPE_LABELS[line.tipo],
      line.minutos === null ? '-' : hoursLabel(line.minutos),
      line.hourRateCents === null ? '-' : money(line.hourRateCents),
      line.fixedCents === null ? '-' : money(line.fixedCents),
      line.kmHundredths === null ? '-' : decimalHundredths(line.kmHundredths),
      line.kmRateCents === null ? '-' : money(line.kmRateCents), money(line.gastoCents), money(line.amountCents),
    ]
    const cells = values.map((value, col) => wrap(value, widths[col] - padding * 2, regular, size))
    const count = Math.max(...cells.map(cell => cell.length))
    const fullHeight = count * leading + padding * 2
    const capacityOnNewPage = pageHeight - margin - 180 - bottom
    if (fullHeight <= capacityOnNewPage && fullHeight > y - bottom) newPage()
    let offset = 0
    while (offset < count) {
      let capacity = Math.floor((y - bottom - padding * 2) / leading)
      if (capacity < 1) { newPage(); capacity = Math.floor((y - bottom - padding * 2) / leading) }
      const take = Math.min(capacity, count - offset)
      cellRow(cells, take, offset, index % 2 === 1)
      offset += take
      if (offset < count) newPage()
    }
  })
  const totalLines = wrap(`Total base: ${money(data.totalCents)}`, tableWidth, bold, 12)
  const notes = wrap(DISCLAIMER, tableWidth, regular, 8)
  const totalHeight = 20 + totalLines.length * 16 + notes.length * 12
  if (y - totalHeight < bottom) newPage()
  y -= 20
  for (const line of totalLines) { text(line, margin, y, bold, 12); y -= 16 }
  for (const note of notes) { text(note, margin, y - 4, regular, 8); y -= 12 }
  pages.forEach((current, index) => {
    page = current
    page.drawLine({ start: { x: margin, y: 57 }, end: { x: margin + tableWidth, y: 57 }, color: light, thickness: 0.6 })
    text('BORRADOR NO ENVIADO · No es factura', margin, 42, regular, 8)
    const label = `Página ${index + 1} de ${pages.length}`
    text(label, margin + tableWidth - regular.widthOfTextAtSize(printable(label), 8), 42, regular, 8)
  })
  doc.setTitle(`${TITLE} - ${printable(data.numero).replace(/\n/g, ' ')}`)
  doc.setAuthor('Internet Operadores')
  doc.setSubject('Draxton - Actuaciones facturables - No es factura')
  return doc.save({ useObjectStreams: false })
}

function stringCell(value: string): XLSX.CellObject { return { t: 's', v: cleanText(value) } }
function numberCell(value: number, format?: string): XLSX.CellObject { return { t: 'n', v: value, ...(format ? { z: format } : {}) } }
function dateCell(value: string): XLSX.CellObject {
  const date = new Date(0)
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCFullYear(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)))
  // Excel's 1900 date system, including its fictitious leap day. Numeric cells,
  // not locale strings or Date objects which a viewer can reinterpret by timezone.
  const serial = (date.getTime() - Date.UTC(1899, 11, 31)) / 86_400_000 + (value >= '1900-03-01' ? 1 : 0)
  return numberCell(serial, 'dd/mm/yyyy')
}
function moneyCell(cents: number | null): XLSX.CellObject | null { return cents === null ? null : numberCell(cents / 100, MONEY_FORMAT) }
function rowOfStrings(values: string[]): XLSX.CellObject[] { return values.map(stringCell) }

// SheetJS CE 0.18 does not write frozen panes. Patch only the generated
// sheetViews XML using its bundled public CFB ZIP API (no dependencies/config).
function withFrozenHeaders(bytes: Uint8Array, headerRows: number[]): Uint8Array {
  const zip = XLSX.CFB.read(Buffer.from(bytes), { type: 'buffer' })
  headerRows.forEach((headerRow, index) => {
    const suffix = `/xl/worksheets/sheet${index + 1}.xml`
    const path = (zip.FullPaths as string[]).find(value => value.endsWith(suffix))
    const entry = path && XLSX.CFB.find(zip, path)
    if (!entry) throw new Error('Exportación: hoja XLSX no disponible para congelar la cabecera.')
    const xml = Buffer.from(entry.content).toString('utf8')
    const views = `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${headerRow + 1}" sqref="A${headerRow + 1}"/></sheetView></sheetViews>`
    if (!/<sheetViews>[\s\S]*?<\/sheetViews>/.test(xml)) throw new Error('Exportación: cabecera XML de XLSX no válida.')
    XLSX.CFB.utils.cfb_add(zip, path, Buffer.from(xml.replace(/<sheetViews>[\s\S]*?<\/sheetViews>/, views), 'utf8'))
  })
  return new Uint8Array(XLSX.CFB.write(zip, { type: 'buffer', fileType: 'zip', compression: true }))
}

/** Literal numeric euros and dates; every text cell explicitly t:s and never f. */
export function buildDeliveryXlsx(delivery: ActuacionDelivery): Uint8Array {
  const data = projectDelivery(delivery)
  const rows: (XLSX.CellObject | null)[][] = [
    rowOfStrings(['Internet Operadores']), rowOfStrings(['Draxton']), rowOfStrings([TITLE]),
    [stringCell('Número'), stringCell(data.numero), null, stringCell('Fecha'), dateCell(data.fecha)],
    rowOfStrings([DISCLAIMER]), [], rowOfStrings(HEADERS),
    ...data.lines.map(line => [
      dateCell(line.fecha), stringCell(line.tecnico), stringCell(line.descripcion), stringCell(TYPE_LABELS[line.tipo]),
      line.minutos === null ? null : numberCell(line.minutos / 1440, '[h]:mm'),
      moneyCell(line.hourRateCents), moneyCell(line.fixedCents),
      line.kmHundredths === null ? null : numberCell(line.kmHundredths / 100, '0.00'),
      moneyCell(line.kmRateCents), moneyCell(line.gastoCents), moneyCell(line.amountCents),
    ]),
    [], [stringCell('Total base'), null, null, null, null, null, null, null, null, null, moneyCell(data.totalCents)],
    [stringCell('IVA'), stringCell('No calculado')], rowOfStrings(['No es factura']),
  ]
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  sheet['!cols'] = [14, 25, 68, 20, 15, 17, 16, 12, 18, 17, 20].map(wch => ({ wch }))
  sheet['!rows'] = rows.map((_, index) => index >= 7 && index < 7 + data.lines.length ? { hpt: 30 } : { hpt: 18 })
  sheet['!autofilter'] = { ref: `A7:K${7 + data.lines.length}` }
  sheet['!merges'] = [0, 1, 2, 4].map(row => ({ s: { r: row, c: 0 }, e: { r: row, c: 10 } }))
  const informationRows: (XLSX.CellObject | null)[][] = [
    rowOfStrings(['Internet Operadores / Draxton']), rowOfStrings([TITLE]),
    [stringCell('Número'), stringCell(data.numero)], [stringCell('Fecha'), dateCell(data.fecha)],
    [stringCell('Total base'), moneyCell(data.totalCents)], [stringCell('IVA'), stringCell('No calculado')],
    rowOfStrings(['No es factura']), rowOfStrings(['Tarifas aplicadas: copia histórica por línea. Solo conceptos aplicables.']), [],
    rowOfStrings(['Línea', 'Vigente desde', 'Versión', 'Tarifa €/h', 'Precio €/km', 'Fijo €', 'Modo de desplazamiento']),
    ...data.lines.map((line, index) => [
      numberCell(index + 1, '0'), dateCell(line.rateFrom), numberCell(line.rateVersion, '0'),
      moneyCell(line.hourRateCents), moneyCell(line.kmRateCents), moneyCell(line.fixedCents),
      line.travelMode === null ? null : stringCell(MODE_LABELS[line.travelMode]),
    ]),
  ]
  const information = XLSX.utils.aoa_to_sheet(informationRows)
  information['!cols'] = [24, 32, 12, 19, 19, 19, 32].map(wch => ({ wch }))
  information['!merges'] = [0, 1, 6, 7].map(row => ({ s: { r: row, c: 0 }, e: { r: row, c: 6 } }))
  information['!autofilter'] = { ref: `A10:G${10 + data.lines.length}` }
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, 'Albarán')
  XLSX.utils.book_append_sheet(workbook, information, 'Información')
  workbook.Props = { Title: `${TITLE} - ${data.numero}`, Author: 'Internet Operadores', Subject: 'Draxton - No es factura' }
  const bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer', compression: true, bookSST: false }) as Uint8Array
  return withFrozenHeaders(bytes, [7, 10])
}
