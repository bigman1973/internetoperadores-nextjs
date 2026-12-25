import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { formatCierreMoney as money, type SavedCierre, type CierreMetric } from './cierre'

/** Pure render of an already-authorized immutable snapshot. No fonts/assets fetched. */
export async function renderCierrePdf(close: SavedCierre): Promise<Uint8Array> {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  pdf.setTitle(`BORRADOR · Cierre ${close.period} · v${close.version}`)
  pdf.setAuthor('Internet Operadores · M10')
  pdf.setCreationDate(new Date(close.createdAt))
  const width = 595.28, height = 841.89, margin = 42, contentWidth = width - margin * 2
  let page = pdf.addPage([width, height]), y = height - margin
  const encode = (raw: unknown) => Array.from(String(raw)).map(char => { try { font.encodeText(char); return char } catch { return `[U+${char.codePointAt(0)!.toString(16).toUpperCase()}]` } }).join('').replace(/[\r\n\t]+/g, ' ')
  const line = (text: string, heading = false) => {
    if (y < margin + 24) { page = pdf.addPage([width, height]); y = height - margin }
    page.drawText(text, { x: margin, y, size: heading ? 11 : 9, font: heading ? bold : font, color: rgb(0.1, 0.16, 0.22) })
    y -= heading ? 18 : 13
  }
  const write = (raw: unknown, heading = false) => {
    const text = encode(raw), size = heading ? 11 : 9, selectedFont = heading ? bold : font
    let pending = ''
    for (const char of text) {
      if (pending && selectedFont.widthOfTextAtSize(pending + char, size) > contentWidth) { line(pending, heading); pending = '' }
      pending += char
    }
    if (pending) line(pending, heading)
    y -= 4
  }
  const metric = (row: CierreMetric) => {
    write(`${row.label} [${row.key}]`, true)
    write(`Facturado base: ${money(row.billedBase)} | Contratado base: ${money(row.contractedBase)} | Diferencia base: ${money(row.differenceBase)}`)
    write(`Coste conocido: ${money(row.knownCostBase)} | Coste completo: ${money(row.costBase)} | Margen provisional: ${money(row.marginBase)} | % margen: ${row.marginPct === null ? 'Desconocido' : row.marginPct + '%'}`)
    for (const i of row.issues) write(`${i.severity} · ${i.code}: ${i.detail}`)
  }
  const snapshot = close.snapshot
  write(`BORRADOR · Cierre del mes ${close.period}`, true)
  write(`Semáforo ${snapshot.trafficLight} · Snapshot ${close.id} · Versión ${close.version}`)
  write(`Hash snapshot: ${close.snapshotHash}`)
  write(`Huella fuentes: ${snapshot.sourceFingerprint}`)
  write(`Generado: ${snapshot.generatedAt} · Persistido: ${close.createdAt}`)
  write(close.reviewed ? `Revisado por Víctor (ID ${close.reviewed.actorId}) el ${close.reviewed.at}. La revisión no declara definitivo el borrador.` : 'Pendiente de revisión por Víctor. No es un cierre contable definitivo.')
  write('Advertencias y bases de comparación', true)
  for (const note of snapshot.caveats) write(note)
  write('Fuentes y evidencia', true)
  for (const e of snapshot.evidence) write(`${e.source} | ID ${e.id ?? 'desconocido'} | versión ${e.version ?? 'desconocida'} | hash ${e.hash ?? 'desconocido'} | fecha ${e.observedAt ?? 'desconocida'}`)
  write('Facturado vs contratado y margen por cliente · base sin IVA', true)
  if (!snapshot.clients.length) write('Sin fuente de clientes: desconocido, no cero.')
  for (const row of snapshot.clients) metric(row)
  write('Margen por bloque · vista alternativa, no sumar a clientes', true)
  if (!snapshot.blocks.length) write('Sin fuente de bloques: desconocido, no cero.')
  for (const row of snapshot.blocks) metric(row)
  write('Cobros · total con impuestos, no comparable con base', true)
  write(`Confirmado: ${money(snapshot.collectionSummary.confirmed)} | Pendiente: ${money(snapshot.collectionSummary.pending)} | Desconocido: ${money(snapshot.collectionSummary.unknown)}`)
  if (!snapshot.collections.length) write('Sin cobros observados; cobertura desconocida.')
  for (const row of snapshot.collections) write(`${row.invoiceId} | ${row.label} | cliente ${row.clientCode ?? 'sin identificar'} | ${money(row.totalIncludingTax)} | ${row.status} | fecha cobro ${row.paymentDate ?? 'desconocida'}`)
  write('Facturas de proveedores por mes de servicio', true)
  if (!snapshot.providers.length) write('Cobertura de proveedores desconocida.')
  for (const row of snapshot.providers) write(`${row.key} | ${row.status} | documentos ${row.documents ?? 'desconocidos'} | neto base ${money(row.netBase)}`)
  write('Nóminas · solo conteos agregados', true)
  write(`Cargadas: ${snapshot.payroll.loaded ?? 'desconocido'} | Con soporte: ${snapshot.payroll.documented ?? 'desconocido'} | Cobertura completa: desconocida. No se incluyen nombres ni salarios.`)
  write('Incidencias del cierre', true)
  for (const i of snapshot.issues) write(`${i.severity} · ${i.code}: ${i.detail}`)
  write('Correo preparado · ENVÍO DESHABILITADO', true)
  write(snapshot.preparedMail.subject); write(snapshot.preparedMail.body)
  const pages = pdf.getPages()
  for (let i = 0; i < pages.length; i++) pages[i].drawText(`BORRADOR ${close.period} v${close.version} · ${i + 1}/${pages.length} · Envío apagado`, { x: margin, y: 25, size: 8, font })
  return pdf.save()
}
