export type ReportAudience = 'internal' | 'client'
export type ReportSensitivity = 'public' | 'internal' | 'payroll'
export type ReportKind = 'monthly-close' | 'treasury' | 'client-profitability' | 'client-file' | 'panel-status' | 'generic'
export type ReportColumn = { key: string; label: string; sensitivity?: ReportSensitivity }
export type ReportTable = { title: string; columns: ReportColumn[]; rows: Record<string, string | number | null>[] }
export type ReportSection = { title: string; text: string[]; sensitivity?: ReportSensitivity }
export type ReportInput = {
  title: string
  kind?: ReportKind
  filters: string[]
  printedBy: string
  generatedAt: string
  sections: ReportSection[]
  tables: ReportTable[]
  audience: ReportAudience
  allowClientVersion?: boolean
}
export type ReportPermissions = { canRead: boolean; canExport: boolean; canReadPayroll: boolean }
export type ReportDocument = Omit<ReportInput, 'kind'> & { kind: ReportKind; confidential: boolean }

export const REPORT_CONFIDENTIAL_LABEL = 'Confidencial · uso interno'
export const REPORT_LIMITS = Object.freeze({
  title: 240, metadata: 240, filters: 24, sections: 100, paragraphs: 1000,
  paragraph: 8000, tables: 50, columns: 24, rowsPerTable: 10000,
  totalRows: 20000, totalCells: 250000, cell: 2000, totalCharacters: 2000000,
})

export class ReportError extends Error {
  constructor(public readonly code: 'PERMISSION_DENIED' | 'CLIENT_VERSION_DENIED' | 'INVALID_REPORT' | 'REPORT_LIMIT', message: string) {
    super(message)
    this.name = 'ReportError'
  }
}

const kinds: ReportKind[] = ['monthly-close', 'treasury', 'client-profitability', 'client-file', 'panel-status', 'generic']
const sensitivities: ReportSensitivity[] = ['public', 'internal', 'payroll']
const normalized = (value: string) => value.replace(/([a-z])([A-Z])/g, '$1 $2').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[_-]/g, ' ')
// Defence in depth, not a classifier for raw business data. The caller must classify its DTO.
const payrollPattern = /\b(nominas?|sueldos?|salarios?|salarial(?:es)?|retribuci\w*|payroll|salary|salaries|wages?|bruto\s+anual|seguridad\s+social|irpf|bolsa\s+(?:de\s+)?personal|cost[eo]s?\s+(?:de\s+)?personal|(?:staff|personnel)\s+costs?)\b/
const internalPattern = /\b(margen(?:es)?|margins?|comision(?:es)?|commissions?|rentabilidad\w*|profitability|cost[eo]s?|costs?|outlook|beneficio\s+intern\w*|uso\s+interno|confidencial|confidential|intern[oa]s?)\b/
const secretPattern = /\b(passwords?|contrasen\w*|secret\w*|secreto\w*|tokens?|api\s*keys?|api\s*key|claves?\s+(?:privadas?|api|de\s+acceso)|credencial\w*|bearer|authorization|iban)\b|\b(?:sk|ghp|gho|xoxb)[\s_-][a-z0-9]+|begin\s+.*private\s+key/i
const isPayroll = (value: string) => payrollPattern.test(normalized(value))
const isInternal = (value: string) => internalPattern.test(normalized(value))
const isSecret = (value: string) => secretPattern.test(normalized(value))
const unsafeForClient = (value: string) => isPayroll(value) || isInternal(value) || isSecret(value)

function invalid(message: string): never { throw new ReportError('INVALID_REPORT', message) }
function limit(message: string): never { throw new ReportError('REPORT_LIMIT', `${message} Reduce el alcance del informe; no se han recortado datos.`) }
function array(value: unknown, maximum: number, label: string): asserts value is unknown[] {
  if (!Array.isArray(value)) invalid(`${label}: se esperaba una lista.`)
  if (value.length > maximum) limit(`${label}: límite de ${maximum}.`)
}
function classification(value: unknown): ReportSensitivity {
  if (value === undefined) return 'internal'
  if (!sensitivities.includes(value as ReportSensitivity)) invalid('Clasificación del informe no válida.')
  return value as ReportSensitivity
}
function effectiveClassification(explicit: ReportSensitivity, values: string[]): ReportSensitivity {
  if (explicit === 'payroll' || values.some(isPayroll)) return 'payroll'
  if (explicit === 'internal' || values.some(isInternal) || values.some(isSecret)) return 'internal'
  return 'public'
}

/** Pure presentation boundary. Does not authorize an endpoint or read any source data. */
export function buildSafeReport(input: ReportInput, permissions: ReportPermissions): ReportDocument {
  if (permissions?.canRead !== true || permissions?.canExport !== true) {
    throw new ReportError('PERMISSION_DENIED', 'Se requieren permisos de lectura y exportación para generar el informe.')
  }
  if (!input || typeof input !== 'object') invalid('Informe no válido.')
  if (input.audience !== 'internal' && input.audience !== 'client') invalid('Destinatario del informe no válido.')
  const client = input.audience === 'client'
  if (client && input.allowClientVersion !== true) {
    throw new ReportError('CLIENT_VERSION_DENIED', 'Este informe no permite una versión para cliente.')
  }
  const kind = input.kind ?? 'generic'
  if (!kinds.includes(kind)) invalid('Tipo de informe no válido.')
  let characters = 0
  const text = (value: unknown, maximum: number, label: string): string => {
    if (typeof value !== 'string') invalid(`${label}: se esperaba texto.`)
    if (value.length > maximum) limit(`${label}: texto demasiado largo (máximo ${maximum}).`)
    characters += value.length
    if (characters > REPORT_LIMITS.totalCharacters) limit('El informe supera el límite total de texto.')
    // Remove non-printable controls without changing line breaks or cutting visible text.
    return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  }
  const title = text(input.title, REPORT_LIMITS.title, 'Título').trim()
  if (!title) invalid('El informe necesita un título.')
  if (client && unsafeForClient(title)) throw new ReportError('CLIENT_VERSION_DENIED', 'El título contiene información no apta para cliente.')
  if (!client && permissions.canReadPayroll !== true && isPayroll(title)) throw new ReportError('PERMISSION_DENIED', 'El título requiere acceso a nóminas.')
  const generatedAt = text(input.generatedAt, REPORT_LIMITS.metadata, 'Fecha')
  // Require an explicit offset to keep output deterministic across browser/server time zones.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(generatedAt) || !Number.isFinite(Date.parse(generatedAt))) invalid('La fecha de generación debe ser ISO 8601 con zona horaria.')
  let printedBy = text(input.printedBy, REPORT_LIMITS.metadata, 'Usuario').trim()
  printedBy = printedBy.replace(/<?[\w.!#$%&'*+/=?^`{|}~-]+@[\w.-]+\.[a-z]{2,}>?/gi, '').replace(/\(\s*\)/g, '').trim()
  if (client) {
    if (!printedBy || unsafeForClient(printedBy)) printedBy = 'Usuario'
  } else if (permissions.canReadPayroll !== true && isPayroll(printedBy)) printedBy = 'Usuario'
  array(input.filters, REPORT_LIMITS.filters, 'Filtros')
  const filters = input.filters.map(value => text(value, REPORT_LIMITS.metadata, 'Filtro'))
    .filter(value => client ? !unsafeForClient(value) : permissions.canReadPayroll === true || !isPayroll(value))
  array(input.sections, REPORT_LIMITS.sections, 'Secciones')
  array(input.tables, REPORT_LIMITS.tables, 'Tablas')
  let confidential = !client && [title, printedBy, ...filters].some(value => isInternal(value) || isPayroll(value) || isSecret(value))
  const allowed = (sensitivity: ReportSensitivity) => client ? sensitivity === 'public' : sensitivity !== 'payroll' || permissions.canReadPayroll === true
  let paragraphs = 0
  const sections: ReportSection[] = []
  for (const source of input.sections) {
    if (!source || typeof source !== 'object') invalid('Sección no válida.')
    const sectionTitle = text(source.title, REPORT_LIMITS.title, 'Título de sección')
    array(source.text, REPORT_LIMITS.paragraphs, 'Párrafos')
    paragraphs += source.text.length
    if (paragraphs > REPORT_LIMITS.paragraphs) limit('Demasiados párrafos en el informe.')
    const lines = source.text.map(value => text(value, REPORT_LIMITS.paragraph, 'Párrafo'))
    const sensitivity = effectiveClassification(classification(source.sensitivity), [sectionTitle, ...lines])
    if (!allowed(sensitivity)) continue
    if (sensitivity !== 'public') confidential = true
    sections.push({ title: sectionTitle, text: lines, sensitivity })
  }
  let totalRows = 0
  let totalCells = 0
  const tables: ReportTable[] = []
  for (const source of input.tables) {
    if (!source || typeof source !== 'object') invalid('Tabla no válida.')
    const tableTitle = text(source.title, REPORT_LIMITS.title, 'Título de tabla')
    array(source.columns, REPORT_LIMITS.columns, 'Columnas')
    array(source.rows, REPORT_LIMITS.rowsPerTable, 'Filas')
    totalRows += source.rows.length
    totalCells += source.rows.length * source.columns.length
    if (totalRows > REPORT_LIMITS.totalRows) limit('Demasiadas filas en el informe.')
    if (totalCells > REPORT_LIMITS.totalCells) limit('Demasiadas celdas en el informe.')
    const keys = new Set<string>()
    const columns = source.columns.map(column => {
      if (!column || typeof column !== 'object') invalid('Columna no válida.')
      const key = text(column.key, REPORT_LIMITS.title, 'Clave de columna')
      if (!key || keys.has(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) invalid('Clave de columna vacía, duplicada o no válida.')
      keys.add(key)
      const label = text(column.label, REPORT_LIMITS.title, 'Etiqueta de columna')
      return { key, label, sensitivity: classification(column.sensitivity) }
    })
    const rows = source.rows.map(row => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) invalid('Fila no válida.')
      if (Object.keys(row).length > 256) limit('Demasiados campos en una fila.')
      const output: Record<string, string | number | null> = {}
      for (const column of columns) {
        const value = Object.prototype.hasOwnProperty.call(row, column.key) ? row[column.key] : null
        if (typeof value === 'string') output[column.key] = text(value, REPORT_LIMITS.cell, 'Celda')
        else if (value === null || (typeof value === 'number' && Number.isFinite(value))) output[column.key] = value
        else invalid('Las celdas deben ser texto, números finitos o null.')
      }
      return output
    })
    if (client && unsafeForClient(tableTitle)) continue
    if (!client && permissions.canReadPayroll !== true && isPayroll(tableTitle)) continue
    const safeColumns = columns.map(column => ({ ...column, sensitivity: effectiveClassification(column.sensitivity, [column.key, column.label, ...rows.map(row => row[column.key]).filter((value): value is string => typeof value === 'string')]) }))
      .filter(column => allowed(column.sensitivity))
    if (!safeColumns.length) continue
    if (!client && (safeColumns.some(column => column.sensitivity !== 'public') || unsafeForClient(tableTitle))) confidential = true
    tables.push({ title: tableTitle, columns: safeColumns, rows: rows.map(row => Object.fromEntries(safeColumns.map(column => [column.key, row[column.key]]))) })
  }
  const result: ReportDocument = { title, kind, filters, printedBy: printedBy || 'Usuario', generatedAt, sections, tables, audience: input.audience, allowClientVersion: input.allowClientVersion === true, confidential: !client && confidential }
  // Detached and immutable: a caller cannot accidentally reintroduce raw fields after sanitizing.
  for (const section of result.sections) { Object.freeze(section.text); Object.freeze(section) }
  for (const table of result.tables) {
    table.columns.forEach(Object.freeze); table.rows.forEach(Object.freeze)
    Object.freeze(table.columns); Object.freeze(table.rows); Object.freeze(table)
  }
  Object.freeze(result.sections); Object.freeze(result.tables); Object.freeze(result.filters)
  return Object.freeze(result)
}

export function formatReportDate(generatedAt: string): string {
  const date = new Date(generatedAt)
  if (!Number.isFinite(date.getTime())) invalid('Fecha de generación no válida.')
  return new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'medium' }).format(date)
}

export function reportFilename(report: ReportDocument, extension: 'pdf' | 'xlsx'): string {
  const stem = normalized(report.title).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100) || 'informe'
  return `${stem}-${report.generatedAt.slice(0, 10)}.${extension}`
}
