import type { ReportInput, ReportKind, ReportSection, ReportTable } from './report-model'

const OMIT = '[data-m11-controls], [data-m11-print-document], [data-report-exclude], script, style, template, input, select, textarea, [role="dialog"], [role="tooltip"]'
const PAYROLL = /sueldo|salari|n[oó]mina|comisi[oó]n|retribuci[oó]n|seguridad social|coste.*personal|bolsa.*personal/i
const FILTER_KEYS = /^(mes|month|periodo|period|serie|year|anio|año|cliente|client|estado|status|q|search|from|to|desde|hasta|tipo|category|categoria|producto|view|vista)$/i
const SECRET_FILTER = /password|contrase[nñ]a|secret|secreto|token|api[ _-]?key|credencial|authorization|bearer|clave.*(?:privada|acceso)/i

/** Visibility means rendered, not within the viewport: off-screen rows are included. */
export function reportElementVisible(element: Element, root: Element): boolean {
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (current.matches('[hidden], [aria-hidden="true"]')) return false
    const style = current.ownerDocument.defaultView?.getComputedStyle(current)
    if (style?.display === 'none' || style?.visibility === 'hidden' || style?.visibility === 'collapse') return false
    if (current instanceof HTMLDetailsElement && !current.open && element !== current && !current.querySelector('summary')?.contains(element)) return false
    if (current === root) break
  }
  return true
}

export function reportVisibleText(element: Element, root: Element, canReadPayroll: boolean): string {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const pieces: string[] = []
  let node: Node | null
  while ((node = walker.nextNode())) {
    const parent = node.parentElement
    if (!parent || parent.closest(OMIT) || !reportElementVisible(parent, root)) continue
    if (!canReadPayroll && parent.closest('[data-report-sensitivity="payroll"]')) continue
    pieces.push(node.textContent || '')
  }
  return pieces.join(' ').replace(/\s+/g, ' ').trim()
}

export function reportKindForPath(path: string): ReportKind {
  if (/cierre(?:-mes|s)?(?:\/|$)/.test(path)) return 'monthly-close'
  if (/tesoreria(?:\/|$)/.test(path)) return 'treasury'
  if (/rentabilidad(?:\/|$)/.test(path)) return 'client-profitability'
  if (/clientes\/[^/]+\/(?:ficha|editar)$/.test(path)) return 'client-file'
  if (/estado-panel(?:\/|$)/.test(path)) return 'panel-status'
  return 'generic'
}

export function captureReportTable(table: HTMLTableElement, root: Element, canReadPayroll: boolean): ReportTable {
  const ownRows = Array.from(table.rows).filter(row => row.closest('table') === table && reportElementVisible(row, root))
  const headers = ownRows.filter(row => row.closest('thead'))
  const header = headers[headers.length - 1] || ownRows.find(row => Array.from(row.cells).some(cell => cell.tagName === 'TH'))
  const firstData = ownRows.find(row => row !== header && !row.closest('thead') && !row.closest('tfoot'))
  // Expand the HTML header grid: a rowspan cell from an earlier row remains a leaf.
  const headerRows = headers.length ? headers : header ? [header] : []
  const grid: HTMLTableCellElement[][] = []
  headerRows.forEach((row, rowIndex) => {
    grid[rowIndex] ||= []
    let column = 0
    for (const cell of Array.from(row.cells)) {
      while (grid[rowIndex][column]) column++
      const endRow = Math.min(headerRows.length, rowIndex + Math.max(1, cell.rowSpan))
      for (let y = rowIndex; y < endRow; y++) {
        grid[y] ||= []
        for (let x = column; x < column + Math.max(1, cell.colSpan); x++) grid[y][x] = cell
      }
      column += Math.max(1, cell.colSpan)
    }
  })
  const reference = header ? grid[grid.length - 1] : Array.from(firstData?.cells || [])
  const selected = reference.map((cell, index) => ({ cell, index, label: header ? reportVisibleText(cell, root, canReadPayroll) || `Columna ${index + 1}` : `Columna ${index + 1}` }))
    .filter(({ cell, label }) => reportElementVisible(cell, root) && !/^(acciones?|opciones?|seleccionar)$/i.test(label) && (canReadPayroll || !PAYROLL.test(label)))
  const columns = selected.map(({ cell, label, index }) => ({ key: `c${index}`, label, sensitivity: (cell.getAttribute('data-report-sensitivity') === 'payroll' || PAYROLL.test(label) ? 'payroll' : 'internal') as 'payroll' | 'internal' }))
  const rows = ownRows.filter(row => row !== header && !row.closest('thead')).map(row => {
    const result: Record<string, string> = {}
    // Colspan rows (empty states / expanded details) remain explicit, never shift financial values into another column.
    if (Array.from(row.cells).some(cell => cell.colSpan > 1)) {
      if (selected[0]) result[`c${selected[0].index}`] = reportVisibleText(row, root, canReadPayroll)
    } else for (const { index, label } of selected) {
      const cell = row.cells[index]
      if (cell && reportElementVisible(cell, root) && (canReadPayroll || !PAYROLL.test(label))) result[`c${index}`] = reportVisibleText(cell, root, canReadPayroll)
    }
    return result
  }).filter(row => Object.values(row).some(Boolean))
  return { title: table.caption ? reportVisibleText(table.caption, root, canReadPayroll) : table.getAttribute('aria-label') || 'Tabla de la vista actual', columns, rows }
}

export function captureReportFilters(root: Element, url: string): string[] {
  const filters = new Set<string>()
  const parsed = new URL(url, 'https://panel.invalid')
  parsed.searchParams.forEach((value, key) => { if (FILTER_KEYS.test(key) && value) filters.add(`${key}: ${value}`) })
  for (const control of root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('select, input[type="search"], input[type="date"], input[type="month"], [data-io-report-filter]')) {
    if (control.closest('[data-m11-controls], [data-report-exclude], [data-m11-print-document], [role="dialog"], [role="tooltip"]') || !reportElementVisible(control, root) || !control.value || ['password', 'hidden'].includes(control.type)) continue
    const label = control.getAttribute('aria-label') || control.labels?.[0]?.textContent?.replace(/\s+/g, ' ').trim() || control.name || 'Filtro'
    if (SECRET_FILTER.test(`${label} ${control.name}`)) continue
    const value = control instanceof HTMLSelectElement ? control.selectedOptions[0]?.textContent?.trim() || control.value : control.value
    if (label && value) filters.add(`${label.slice(0, 100)}: ${value.slice(0, 250)}`)
  }
  const current = Array.from(root.querySelectorAll('[aria-current="page"], [aria-selected="true"]')).find(element => !element.closest('[data-m11-controls], [data-report-exclude]') && reportElementVisible(element, root))
  const currentLabel = current ? reportVisibleText(current, root, true) : ''
  if (currentLabel) filters.add(`Vista: ${currentLabel}`)
  return [...filters]
}

/** No data fetch or hidden application state. Client versions require an explicit typed payload instead. */
export function capturePanelReport(root: Element, options: { title: string; path: string; url: string; printedBy: string; canReadPayroll: boolean; table?: HTMLTableElement }): ReportInput {
  const { canReadPayroll } = options
  const sections: ReportSection[] = []
  if (!options.table) {
    let current: ReportSection = { title: 'Resumen de la vista actual', text: [], sensitivity: 'internal' }
    for (const element of root.querySelectorAll('h1, h2, h3, p, li, dd, [data-report-summary]')) {
      if (element.closest(`${OMIT}, table, nav, button`) || !reportElementVisible(element, root)) continue
      if (!canReadPayroll && (element.closest('[data-report-sensitivity="payroll"]') || PAYROLL.test(element.textContent || ''))) continue
      if (element.matches('li, dd, [data-report-summary]') && element.querySelector('p, li, dd, [data-report-summary]')) continue
      const text = reportVisibleText(element, root, canReadPayroll)
      if (!text) continue
      if (/^H[123]$/.test(element.tagName)) {
        if (current.text.length) sections.push(current)
        current = { title: text, text: [], sensitivity: PAYROLL.test(text) ? 'payroll' : 'internal' }
      } else if (!current.text.includes(text)) current.text.push(text)
    }
    if (current.text.length) sections.push(current)
  }
  sections.unshift({ title: 'Alcance del informe', text: ['Vista actual con sus filtros. Solo incluye datos cargados y visibles; no todos los registros ni pestañas cerradas.', 'Solo incluye información permitida para el usuario que imprime.'], sensitivity: 'internal' })
  const tables = (options.table ? [options.table] : Array.from(root.querySelectorAll<HTMLTableElement>('table')))
    .filter(table => !table.closest(OMIT) && reportElementVisible(table, root)).map(table => captureReportTable(table, root, canReadPayroll)).filter(table => table.columns.length)
  return { title: options.title, kind: reportKindForPath(options.path), filters: captureReportFilters(root, options.url), printedBy: options.printedBy, generatedAt: new Date().toISOString(), audience: 'internal', allowClientVersion: false, sections, tables }
}
