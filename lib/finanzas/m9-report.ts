import type { PanelReportData } from '@/components/admin/m11/PanelReports'
import { REPORT_LIMITS } from '@/lib/m11/report-model'
import type { ReportTable } from '@/lib/m11/report-model'
import type { M9Company, M9View } from './m9-types'

export type M9ReportState = {
  view: M9View | null
  empresa: M9Company
  mes: string
  cuentaBancoId: string | null
  canWrite: boolean
  canExport: boolean
  loading: boolean
  scanning: boolean
  error: string | null
  scanWarning: string | null
}

const text = (value: unknown): string | null => typeof value === 'string' ? value : null
const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null
const proposalLabel = {
  PROPUESTA: 'Propuesta pendiente de revisión (no confirmada)',
  AMBIGUO: 'Coincidencia ambigua (no confirmada)',
  SIN_COINCIDENCIA: 'Sin coincidencia',
}
function table(title: string, columns: Array<[string, string]>, rows: ReportTable['rows']): ReportTable {
  return { title, columns: columns.map(([key, label]) => ({ key, label, sensitivity: 'internal' })), rows }
}

/** No silent truncation: an oversized DTO stays unavailable until its scope is reduced. */
function withinLimits(report: PanelReportData): boolean {
  const limits = REPORT_LIMITS
  // The common toolbar adds its own two metadata fields after registration.
  let characters = limits.metadata * 2
  const fits = (value: string, max: number) => {
    characters += value.length
    return value.length <= max && characters <= limits.totalCharacters
  }
  if (!fits(report.title, limits.title) || report.filters.length > limits.filters
    || report.sections.length > limits.sections || report.tables.length > limits.tables) return false
  if (!report.filters.every(value => fits(value, limits.metadata))) return false
  let paragraphs = 0; let rows = 0; let cells = 0
  for (const section of report.sections) {
    paragraphs += section.text.length
    if (paragraphs > limits.paragraphs || !fits(section.title, limits.title)
      || !section.text.every(value => fits(value, limits.paragraph))) return false
  }
  for (const source of report.tables) {
    rows += source.rows.length
    cells += source.rows.length * source.columns.length
    if (!fits(source.title, limits.title) || source.columns.length > limits.columns
      || source.rows.length > limits.rowsPerTable || rows > limits.totalRows || cells > limits.totalCells) return false
    if (!source.columns.every(column => fits(column.key, limits.title) && fits(column.label, limits.title))) return false
    for (const row of source.rows) for (const column of source.columns) {
      const value = row[column.key]
      if (typeof value === 'string' && !fits(value, limits.cell)) return false
      if (value !== null && typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value))) return false
    }
  }
  return true
}

/** Presentation only: consumes the already authorized current view; never fetches or reads a PDF. */
export function buildM9Report(state: M9ReportState): PanelReportData | null {
  const { view, empresa, mes, cuentaBancoId } = state
  if (!state.canWrite || !state.canExport || state.loading || state.scanning || state.error !== null
    || state.scanWarning !== null || !view || view.incompleto !== false
    || !['io', 'vola'].includes(empresa) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)
    || view.empresa !== empresa || view.mes !== mes || (view.cuentaSeleccionadaId ?? null) !== cuentaBancoId
    || !Number.isSafeInteger(view.totalDocumentos) || view.totalDocumentos < 0
    || !Array.isArray(view.documentos) || !Array.isArray(view.faltantes)
    || !Array.isArray(view.avisos) || !view.avisos.every(value => typeof value === 'string')) return null
  const bank = cuentaBancoId ? view.cuentasBanco?.find(value => value.id === cuentaBancoId) : null
  if (cuentaBancoId && (!bank || typeof bank.label !== 'string')) return null

  const documents: ReportTable['rows'] = []
  const contracts: ReportTable['rows'] = []
  const payments: ReportTable['rows'] = []
  const lines: ReportTable['rows'] = []
  const incidents: ReportTable['rows'] = []
  const missing: ReportTable['rows'] = []
  for (const proposal of view.documentos) {
    const document = proposal?.documento
    const result = document?.resultado
    if (!document || document.empresa !== empresa || typeof document.id !== 'string' || !result
      || !Array.isArray(result.lineas) || !Array.isArray(result.incidencias)
      || !result.incidencias.every(value => typeof value === 'string')
      || !Array.isArray(proposal.contratos) || !Array.isArray(proposal.pagos)
      || !Object.prototype.hasOwnProperty.call(proposalLabel, proposal.estadoVinculo)) return null
    // Explicit fields only: no spreads of documents/results, driveId/itemId, etag, hash or raw PDF.
    documents.push({
      documentoId: document.id, nombre: text(document.nombre), ruta: text(document.ruta),
      proveedor: text(result.proveedor), nif: text(result.nif), numero: text(result.numero),
      fecha: text(result.fecha), base: number(result.base), iva: number(result.iva), total: number(result.total),
      vencimiento: text(result.vencimiento), moneda: text(result.moneda), estado: text(document.estado),
      duplicadoDe: text(document.duplicadoDe), facturaExistenteId: text(proposal.facturaExistenteId),
      proveedorRegla: text(proposal.proveedorRegla), estadoVinculo: proposalLabel[proposal.estadoVinculo],
    })
    for (const contract of proposal.contratos) {
      if (!contract) return null
      contracts.push({ documentoId: document.id, contratoId: text(contract.id), codigo: text(contract.codigo),
        cliente: text(contract.cliente), motivo: text(contract.motivo), estado: 'Propuesta no confirmada' })
    }
    for (const payment of proposal.pagos) {
      if (!payment) return null
      payments.push({ documentoId: document.id, pagoId: text(payment.id), fecha: text(payment.fecha),
        importe: number(payment.importe), motivo: text(payment.motivo), estado: 'Propuesta no confirmada' })
    }
    for (const line of result.lineas) {
      if (!line || typeof line !== 'object') return null
      lines.push({ documentoId: document.id, descripcion: text(line.descripcion), importe: number(line.importe), moneda: text(result.moneda) })
    }
    for (const aviso of result.incidencias) incidents.push({ documentoId: document.id, aviso })
  }
  for (const item of view.faltantes) {
    if (!item || !Array.isArray(item.contratos) || !item.contratos.every(value => typeof value === 'string')) return null
    missing.push({ proveedor: text(item.proveedor), mes: text(item.mes), motivo: text(item.motivo),
      contratos: item.contratos.join(', '), estado: 'Indicio para revisión; no es un faltante confirmado' })
  }
  const report: PanelReportData = {
    title: `M9 · Entrada automática de facturas · BORRADOR · ${empresa.toUpperCase()} · ${mes}`,
    kind: 'generic',
    allowClientVersion: false,
    filters: [`Empresa: ${empresa.toUpperCase()}`, `Mes: ${mes}`,
      `Banco: ${bank ? bank.label : 'Sin cuenta seleccionada'}`,
      ...(cuentaBancoId ? [`ID de cuenta seleccionada: ${cuentaBancoId}`] : [])],
    sections: [{
      title: 'Alcance y revisión · BORRADOR', sensitivity: 'internal',
      text: [
        'Datos de la vista autorizada de la empresa y el mes indicados, sin consultas adicionales ni lectura de PDF.',
        `Documentos en el inventario: ${view.totalDocumentos}. Documentos en la vista del mes: ${view.documentos.length}. El inventario puede incluir otros meses; no se exportan sus documentos.`,
        'BORRADOR para revisión: las coincidencias con contratos, clientes y banco son propuestas no confirmadas. No se contabiliza, concilia ni confirma ningún vínculo o pago.',
        'Los posibles faltantes son indicios, no una garantía de que falte una factura.',
        'Importes originales según moneda documental, sin conversión ni totales calculados. Un importe desconocido permanece null, nunca se sustituye por cero.',
        'La cuenta bancaria se elige solo para esta vista. Su pertenencia a la empresa y cada coincidencia requieren revisión; no se guarda la elección.',
        'Este informe no es el CSV contable A3 ni sustituye su vista previa, huella y confirmación.',
      ],
    }],
    tables: [
      table('Documentos leídos · BORRADOR', [
        ['documentoId', 'ID documento'], ['nombre', 'Documento'], ['ruta', 'Ruta documental'],
        ['proveedor', 'Proveedor'], ['nif', 'NIF'], ['numero', 'Número'], ['fecha', 'Fecha documental'],
        ['base', 'Base original'], ['iva', 'IVA original'], ['total', 'Total original'],
        ['vencimiento', 'Vencimiento'], ['moneda', 'Moneda documental'], ['estado', 'Estado documental'],
        ['duplicadoDe', 'Duplicado de'], ['facturaExistenteId', 'ID factura existente'],
        ['proveedorRegla', 'Regla de proveedor propuesta'], ['estadoVinculo', 'Coincidencia no confirmada'],
      ], documents),
      table('Contratos y clientes propuestos · NO CONFIRMADOS', [
        ['documentoId', 'ID documento'], ['contratoId', 'ID contrato'], ['codigo', 'Código'],
        ['cliente', 'Cliente propuesto'], ['motivo', 'Motivo'], ['estado', 'Estado de la propuesta'],
      ], contracts),
      table('Pagos bancarios propuestos · NO CONFIRMADOS', [
        ['documentoId', 'ID documento'], ['pagoId', 'ID pago'], ['fecha', 'Fecha propuesta'],
        ['importe', 'Importe original'], ['motivo', 'Motivo'], ['estado', 'Estado de la propuesta'],
      ], payments),
      table('Líneas extraídas · BORRADOR', [
        ['documentoId', 'ID documento'], ['descripcion', 'Descripción'], ['importe', 'Importe original'], ['moneda', 'Moneda documental'],
      ], lines),
      table('Incidencias documentales', [['documentoId', 'ID documento'], ['aviso', 'Incidencia']], incidents),
      table('Posibles facturas que faltan · INDICIOS', [
        ['proveedor', 'Proveedor'], ['mes', 'Mes'], ['motivo', 'Motivo'], ['contratos', 'Contratos'], ['estado', 'Alcance'],
      ], missing),
      table('Avisos de la vista autorizada', [['aviso', 'Aviso']], view.avisos.map(aviso => ({ aviso }))),
    ],
  }
  return withinLimits(report) ? report : null
}
