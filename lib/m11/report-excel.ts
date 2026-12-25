import * as XLSX from 'xlsx'
import { formatReportDate, REPORT_CONFIDENTIAL_LABEL, reportFilename, type ReportDocument } from './report-model'

/** Prefix text only; genuine numbers (including negative values) remain numeric. */
export function sanitizeExcelText(value: string): string {
  return /^[\s\u200b\u200c\u200d]*[=+\-@]/u.test(value) ? `'${value}` : value
}

function sheetName(title: string, used: Set<string>): string {
  const clean = title.replace(/[\\/?*\[\]:\u0000-\u001f\u007f]/g, ' ').trim().replace(/^'+|'+$/g, '').trim()
  const base = (!clean || clean.toLowerCase() === 'history' ? 'Informe' : clean).slice(0, 31).replace(/'+$/g, '') || 'Informe'
  let name = base
  let index = 2
  while (used.has(name.toLowerCase())) {
    const suffix = ` (${index++})`
    name = `${base.slice(0, 31 - suffix.length)}${suffix}`
  }
  used.add(name.toLowerCase())
  return name
}

type Cell = string | number | null
const safeCell = (value: Cell): Cell => typeof value === 'string' ? sanitizeExcelText(value) : value

/** Deterministic workbook construction: no browser globals, downloads, network or source reads. */
export function reportWorkbook(report: ReportDocument): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new()
  workbook.Props = {
    Title: sanitizeExcelText(report.title), Author: sanitizeExcelText(report.printedBy),
    Subject: report.confidential ? REPORT_CONFIDENTIAL_LABEL : 'Informe',
    CreatedDate: new Date(report.generatedAt),
  }
  const names = new Set<string>()
  const metadata = (): Cell[][] => [
    ['Informe', report.title],
    ['Tipo', report.kind],
    ['Fecha y hora (Europe/Madrid)', formatReportDate(report.generatedAt)],
    ['Imprime', report.printedBy],
    ['Destinatario', report.audience === 'client' ? 'Cliente' : 'Interno'],
    ['Clasificación', report.confidential ? REPORT_CONFIDENTIAL_LABEL : 'Público'],
    ...report.filters.map(filter => ['Filtro', filter]),
    [],
    ...report.sections.flatMap(section => [[section.title], ...section.text.map(line => [line]), []]),
  ]
  // A text-only report still produces a usable workbook; otherwise exactly one sheet per table.
  const tables = report.tables.length ? report.tables : [{ title: 'Informe', columns: [], rows: [] }]
  for (const table of tables) {
    const rows = metadata()
    rows.push([table.title])
    const headingRow = rows.length
    if (table.columns.length) rows.push(table.columns.map(column => column.label))
    for (const row of table.rows) rows.push(table.columns.map(column => row[column.key] ?? null))
    const sheet = XLSX.utils.aoa_to_sheet(rows.map(row => row.map(safeCell)))
    const width = Math.max(2, table.columns.length)
    sheet['!cols'] = Array.from({ length: width }, (_, index) => ({ wch: index === 0 ? 30 : 26 }))
    if (table.columns.length) {
      sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: headingRow, c: 0 }, e: { r: rows.length - 1, c: table.columns.length - 1 } }) }
    }
    XLSX.utils.book_append_sheet(workbook, sheet, sheetName(table.title, names))
  }
  return workbook
}

export async function downloadReportExcel(report: ReportDocument): Promise<void> {
  if (typeof window === 'undefined' || typeof globalThis.document === 'undefined') {
    throw new Error('La descarga de Excel solo está disponible en el navegador.')
  }
  const bytes = XLSX.write(reportWorkbook(report), { bookType: 'xlsx', type: 'array', compression: true })
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const link = globalThis.document.createElement('a')
  try {
    link.href = url
    link.download = reportFilename(report, 'xlsx')
    link.style.display = 'none'
    globalThis.document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
