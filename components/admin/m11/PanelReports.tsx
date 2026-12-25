'use client'

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { usePathname } from 'next/navigation'
import { useRole } from '@/components/admin/RoleContext'
import { area4RegisteredSurface } from '@/lib/area4/section-registry'
import { buildSafeReport, type ReportAudience, type ReportDocument, type ReportInput, type ReportPermissions, type ReportTable } from '@/lib/m11/report-model'
import { capturePanelReport, reportElementVisible } from '@/lib/m11/dom-report'
import './panel-reports.css'

export type PanelReportData = Omit<ReportInput, 'printedBy' | 'generatedAt' | 'audience'>
type ExportFormat = 'print' | 'pdf' | 'excel'
type Registration = { id: string; path: string; data: PanelReportData | null }
type ReportContextValue = {
  register: (entry: Registration) => () => void
  exportReport: (format: ExportFormat, table?: ReportTable | HTMLTableElement, title?: string, filters?: string[]) => Promise<void>
  allowed: boolean
  busy: boolean
}
const ReportContext = createContext<ReportContextValue | null>(null)

/** Data must already be projected by the caller's authorized reader. Null means still loading. */
export function usePanelReport(data: PanelReportData | null): void {
  const context = useContext(ReportContext)
  const register = context?.register
  const path = usePathname() || ''
  const id = useId()
  useEffect(() => register?.({ id, path, data }), [register, id, path, data])
}

/** Navigation helper only; never generates or exports an incomplete report. */
export function focusPanelReportActions(): void {
  if (typeof window === 'undefined') return
  const actions = window.document.getElementById('io-panel-report-actions')
  actions?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  actions?.focus({ preventScroll: true })
}

export function TableExportActions({ table, title, filters }: { table: ReportTable; title?: string; filters?: string[] }) {
  const context = useContext(ReportContext)
  if (!context) return null
  return <div data-m11-controls data-report-table-actions className="m11-table-actions" role="group" aria-label={`Exportar ${title || table.title}`}>
    <button type="button" className="m11-button" disabled={!context.allowed || context.busy} onClick={() => void context.exportReport('pdf', table, title, filters)}>PDF de la tabla</button>
    <button type="button" className="m11-button" disabled={!context.allowed || context.busy} onClick={() => void context.exportReport('excel', table, title, filters)}>Exportar a Excel</button>
  </div>
}

function AutoTableActions({ table, context }: { table: HTMLTableElement; context: ReportContextValue }) {
  const title = table.caption?.textContent?.trim() || table.getAttribute('aria-label') || 'tabla de la vista actual'
  return <div data-m11-controls className="m11-table-actions" role="group" aria-label={`Exportar ${title}`}>
    <button type="button" className="m11-button" disabled={!context.allowed || context.busy} onClick={() => void context.exportReport('pdf', table)}>PDF de la tabla</button>
    <button type="button" className="m11-button" disabled={!context.allowed || context.busy} onClick={() => void context.exportReport('excel', table)}>Exportar a Excel</button>
  </div>
}

const dateLabel = (value: string) => new Intl.DateTimeFormat('es-ES', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Madrid' }).format(new Date(value))
function PrintDocument({ document, error }: { document: ReportDocument | null; error: string }) {
  if (!document) return <div data-m11-print-document role="alert"><h1>No se puede imprimir este informe</h1><p>{error || 'Usa el botón Imprimir / PDF de la pantalla para preparar una copia autorizada.'}</p></div>
  return <div data-m11-print-document>
    <style media="print">{'@page { size: A4; margin: 14mm 14mm 18mm; @bottom-right { content: "Página " counter(page); font: 8pt sans-serif; color: #64748b; } }'}</style>
    <table className="m11-print-layout"><thead><tr><td>
    <header className="m11-print-header"><img src="/images/logo-internetoperadores.png" alt="Internet Operadores" /><div className="m11-print-meta"><strong>{document.title}</strong><div>{dateLabel(document.generatedAt)} · {document.printedBy}</div><div>{document.filters.join(' · ') || 'Sin filtros adicionales'}</div>{document.confidential && <div className="m11-print-confidential">Confidencial · uso interno</div>}</div></header>
    </td></tr></thead><tbody><tr className="m11-print-body-row"><td>
    <h1>{document.title}</h1>
    {document.sections.map((section, index) => <section className="m11-print-section" key={index}><h2>{section.title}</h2>{section.text.map((text, row) => <p key={row}>{text}</p>)}</section>)}
    {document.tables.map((table, index) => <section className="m11-print-section" key={index}><h2>{table.title}</h2><table><thead><tr>{table.columns.map(column => <th key={column.key}>{column.label}</th>)}</tr></thead><tbody>{table.rows.map((row, rowIndex) => <tr key={rowIndex}>{table.columns.map(column => <td key={column.key}>{String(row[column.key] ?? '—')}</td>)}</tr>)}</tbody></table></section>)}
    </td></tr></tbody><tfoot><tr><td>
    <footer className="m11-print-footer">Internet Operadores · {document.audience === 'client' ? 'Versión para cliente' : 'Versión interna'}{document.confidential ? ' · Confidencial · uso interno' : ''}</footer>
    </td></tr></tfoot></table>
  </div>
}

/** Mounted inside ProtectedRoute. No endpoint, grant reconstruction, database or network reads. */
export default function PanelReports({ children, printedBy, payrollAllowed = false }: { children: ReactNode; printedBy: string; payrollAllowed?: boolean }) {
  const path = usePathname() || ''
  const role = useRole()
  const root = useRef<HTMLDivElement>(null)
  const [registration, setRegistration] = useState<Registration | null>(null)
  const [audience, setAudience] = useState<ReportAudience>('internal')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [printDocument, setPrintDocument] = useState<ReportDocument | null>(null)
  const [tables, setTables] = useState<HTMLTableElement[]>([])
  const [mounted, setMounted] = useState(false)
  const activeRegistration = registration?.path === path ? registration : null
  const match = area4RegisteredSurface(path, 'page')
  const permissions: ReportPermissions = {
    canRead: role.hasSurfaceAccess(path),
    canExport: Boolean(match && role.hasSurfaceAccess(path) && role.hasAreaAccess(match.section.areaCode, 'exportar')),
    canReadPayroll: payrollAllowed && !role.isViewingAs && !role.isViewingAsUser,
  }
  const pending = activeRegistration !== null && activeRegistration.data === null
  const allowed = permissions.canRead && permissions.canExport && !pending
  const clientAvailable = activeRegistration?.data?.allowClientVersion === true
  const currentAudience: ReportAudience = clientAvailable ? audience : 'internal'
  const register = useCallback((entry: Registration) => {
    setRegistration(entry)
    return () => setRegistration(current => current?.id === entry.id ? null : current)
  }, [])
  const prepareRef = useRef<() => ReportDocument>(() => { throw new Error('El informe todavía no está listo.') })

  function prepare(table?: ReportTable | HTMLTableElement, title?: string, filters?: string[]): ReportDocument {
    const content = root.current
    if (!content) throw new Error('La pantalla todavía no está lista.')
    if (pending) throw new Error('Espera a que termine la carga del informe.')
    // A DOM table cannot become a client report: it has no public allowlist.
    if (currentAudience === 'client' && table instanceof HTMLTableElement) throw new Error('Para cliente, usa el informe completo con sus datos públicos revisados.')
    const effectivePrinter = role.isViewingAsUser && role.viewingUser ? role.viewingUser.nombre || 'Usuario efectivo' : printedBy
    let input: ReportInput
    if (activeRegistration?.data && !(table instanceof HTMLTableElement)) {
      input = { ...activeRegistration.data, printedBy: effectivePrinter, generatedAt: new Date().toISOString(), audience: currentAudience }
      if (table) input = { ...input, title: title || table.title, filters: filters || input.filters, sections: [], tables: [table] }
    } else if (table && !(table instanceof HTMLTableElement)) {
      input = { title: title || table.title, kind: 'generic', filters: filters || [], sections: [], tables: [table], printedBy: effectivePrinter, generatedAt: new Date().toISOString(), audience: 'internal' }
    } else {
      const heading = Array.from(content.querySelectorAll('h1, h2')).find(element => !element.closest('[data-m11-controls]') && reportElementVisible(element, content))
      input = capturePanelReport(content, { title: title || heading?.textContent?.trim() || 'Informe del panel', path, url: window.location.href, printedBy: effectivePrinter, canReadPayroll: permissions.canReadPayroll, table: table instanceof HTMLTableElement ? table : undefined })
    }
    return buildSafeReport(input, permissions)
  }
  prepareRef.current = () => prepare()

  const exportReport = useCallback(async (format: ExportFormat, table?: ReportTable | HTMLTableElement, title?: string, filters?: string[]) => {
    if (busy) return
    setBusy(true); setStatus('Preparando el informe…')
    try {
      const document = prepare(table, title, filters)
      if (format === 'print') {
        flushSync(() => { setPrintDocument(document); setStatus(''); setBusy(false) })
        // Give the local logo and fonts time to settle; no data retrieval.
        const images = Array.from(window.document.querySelectorAll<HTMLImageElement>('[data-m11-print-document] img'))
        await Promise.all(images.map(image => image.decode?.().catch(() => undefined)))
        window.print()
      } else if (format === 'pdf') {
        const { downloadReportPdf } = await import('@/lib/m11/report-pdf')
        await downloadReportPdf(document)
        setStatus('PDF descargado. Revisa la versión antes de compartirlo.')
      } else {
        const { downloadReportExcel } = await import('@/lib/m11/report-excel')
        await downloadReportExcel(document)
        setStatus('Excel descargado con los mismos datos y permisos del informe.')
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'No se ha podido preparar el informe. Inténtalo de nuevo.')
    } finally { setBusy(false) }
  }, [busy, activeRegistration, currentAudience, path, printedBy, permissions.canRead, permissions.canExport, permissions.canReadPayroll, pending, role.viewingUser, role.isViewingAsUser])
  const context = useMemo(() => ({ register, exportReport, allowed, busy }), [register, exportReport, allowed, busy])

  useEffect(() => { setMounted(true) }, [])
  useEffect(() => { setAudience('internal'); setStatus(''); setPrintDocument(null) }, [path])
  useEffect(() => {
    // Ctrl+P uses the same safe projection; the original shell is never the printed document.
    const beforePrint = () => {
      try { const document = prepareRef.current(); flushSync(() => setPrintDocument(document)) }
      catch (error) { flushSync(() => { setPrintDocument(null); setStatus(error instanceof Error ? error.message : 'No tienes permiso para imprimir esta página.') }) }
    }
    window.addEventListener('beforeprint', beforePrint)
    return () => window.removeEventListener('beforeprint', beforePrint)
  }, [])
  useEffect(() => {
    const content = root.current
    if (!content) return
    let scheduled = 0
    const survey = () => {
      scheduled = 0
      const next = Array.from(content.querySelectorAll<HTMLTableElement>('table')).filter(table => !table.closest('[data-m11-controls], [data-report-exclude], [role="dialog"]') && reportElementVisible(table, content) && table.parentElement && !table.parentElement.querySelector('[data-report-table-actions]'))
      setTables(previous => previous.length === next.length && previous.every((table, index) => table === next[index]) ? previous : next)
    }
    const schedule = () => { if (!scheduled) scheduled = window.requestAnimationFrame(survey) }
    const observer = new MutationObserver(schedule)
    observer.observe(content, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'style', 'aria-hidden', 'open'] })
    window.addEventListener('resize', schedule); survey()
    return () => { observer.disconnect(); window.removeEventListener('resize', schedule); window.cancelAnimationFrame(scheduled) }
  }, [path])

  return <ReportContext.Provider value={context}><div ref={root} data-m11-panel>
    <div id="io-panel-report-actions" tabIndex={-1} data-m11-controls className="m11-toolbar" role="group" aria-label="Imprimir y exportar este apartado">
      <p>{pending ? 'Cargando los datos del informe…' : activeRegistration?.data ? 'Informe preparado con los datos autorizados de este apartado.' : 'Exporta la vista actual, con sus filtros. No incluye otras páginas de la tabla.'}</p>
      {clientAvailable && <label><span className="sr-only">Versión del informe</span><select className="m11-select" aria-label="Versión del informe" value={currentAudience} onChange={event => setAudience(event.target.value as ReportAudience)} disabled={busy}><option value="internal">Versión interna</option><option value="client">Versión para cliente</option></select></label>}
      <button className="m11-button" type="button" disabled={!allowed || busy} onClick={() => void exportReport('print')}>Imprimir / PDF</button>
      <button className="m11-button" type="button" disabled={!allowed || busy} onClick={() => void exportReport('pdf')}>Descargar PDF</button>
      <button className="m11-button" type="button" disabled={!allowed || busy} onClick={() => void exportReport('excel')}>Exportar a Excel</button>
      {!allowed && !pending && <span className="m11-status">No tienes permiso de exportación en este apartado.</span>}
      <span role="status" aria-live="polite" className="m11-status">{status}</span>
    </div>
    {children}
    {tables.filter(table => table.isConnected && table.parentElement).map((table, index) => createPortal(<AutoTableActions table={table} context={context} />, table.parentElement!, `${path}:table:${index}`))}
  </div>{mounted && createPortal(<PrintDocument document={printDocument} error={status} />, window.document.body)}</ReportContext.Provider>
}
