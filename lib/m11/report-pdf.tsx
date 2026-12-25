import React from 'react'
import { Document, Image, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { formatReportDate, REPORT_CONFIDENTIAL_LABEL, ReportError, reportFilename, type ReportDocument, type ReportTable } from './report-model'

const ORANGE = '#E87A2E'
const GRAY = '#1f2937'
const PAGE_WIDTH = 595.28
const MARGIN = 36
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2
const styles = StyleSheet.create({
  // Keep lineHeight on leaf Text nodes, not Page: the browser's dynamic page-number
  // pass re-resolves inherited numeric lineHeight and can push the footer off A4.
  page: { fontFamily: 'Helvetica', fontSize: 9, color: GRAY, paddingHorizontal: MARGIN, paddingBottom: 58 },
  header: { position: 'absolute', top: 24, left: MARGIN, right: MARGIN, borderBottomWidth: 2, borderBottomColor: ORANGE, paddingBottom: 8 },
  headerTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 },
  logo: { width: 125, height: 34, objectFit: 'contain' },
  heading: { width: 368, textAlign: 'right' },
  title: { fontSize: 16, lineHeight: 1.2, fontFamily: 'Helvetica-Bold', marginBottom: 5 },
  metadata: { fontSize: 7.5, lineHeight: 1.4, color: '#6b7280' },
  footer: { position: 'absolute', bottom: 25, left: MARGIN, right: MARGIN, borderTopWidth: 1, borderTopColor: '#e5e7eb', paddingTop: 7, flexDirection: 'row', justifyContent: 'space-between', fontSize: 8, color: '#6b7280' },
  footerText: { fontSize: 8 },
  confidential: { color: GRAY, fontFamily: 'Helvetica-Bold' },
  sectionTitle: { fontSize: 12, color: ORANGE, fontFamily: 'Helvetica-Bold', marginBottom: 8, marginTop: 12 },
  paragraph: { marginBottom: 7, lineHeight: 1.4 },
  tableTitle: { position: 'absolute', left: MARGIN, right: MARGIN, fontFamily: 'Helvetica-Bold', fontSize: 11, color: ORANGE },
  tableHead: { position: 'absolute', left: MARGIN, right: MARGIN, flexDirection: 'row', backgroundColor: ORANGE, color: '#ffffff', fontFamily: 'Helvetica-Bold', fontSize: 8, lineHeight: 1.35, paddingVertical: 7 },
  row: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: '#e5e7eb', minHeight: 24, fontSize: 8, lineHeight: 1.4 },
  cell: { paddingHorizontal: 5, paddingVertical: 6 },
  empty: { color: '#6b7280', fontSize: 9, marginTop: 10 },
})

// Conservative layout estimates reserve space for the complete fixed metadata; no slicing.
function lines(value: string, charactersPerLine: number): number {
  return value.split(/\r\n|\r|\n/).reduce((count, line) => count + Math.max(1, Math.ceil(line.length / charactersPerLine)), 0)
}
function headerHeight(report: ReportDocument): number {
  const titleHeight = lines(report.title, 23) * 20 + 18
  const filterHeight = lines(`Filtros: ${report.filters.join(' · ') || 'Sin filtros'}`, 69) * 11
  const userHeight = lines(`Imprime: ${report.printedBy}`, 69) * 11
  const height = Math.max(40, titleHeight) + filterHeight + userHeight + 24
  if (height > 300) throw new ReportError('REPORT_LIMIT', 'Los metadatos son demasiado extensos para la cabecera PDF. Reduce los filtros; no se ha recortado contenido.')
  return height
}

function Chrome({ report, logoUrl }: { report: ReportDocument; logoUrl: string }) {
  return <>
    <View style={styles.header} fixed>
      <View style={styles.headerTop}>
        {logoUrl ? <Image src={logoUrl} style={styles.logo} /> : <Text style={{ color: ORANGE, fontFamily: 'Helvetica-Bold', width: 125 }}>Internet Operadores</Text>}
        <View style={styles.heading}>
          <Text style={styles.title}>{report.title}</Text>
          <Text style={styles.metadata}>{formatReportDate(report.generatedAt)} · Europe/Madrid</Text>
        </View>
      </View>
      <Text style={styles.metadata}>Filtros: {report.filters.join(' · ') || 'Sin filtros'}</Text>
      <Text style={styles.metadata}>Imprime: {report.printedBy}</Text>
    </View>
    <View style={styles.footer} fixed>
      <Text style={[styles.footerText, report.confidential ? styles.confidential : {}]}>{report.confidential ? REPORT_CONFIDENTIAL_LABEL : 'Internet Operadores'}</Text>
      <Text style={styles.footerText} render={({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}`} />
    </View>
  </>
}

const displayCell = (value: string | number | null | undefined) => value === null || value === undefined ? '—' : typeof value === 'number' ? value.toLocaleString('es-ES', { maximumSignificantDigits: 21 }) : value

function TablePage({ report, table, logoUrl, top }: { report: ReportDocument; table: ReportTable; logoUrl: string; top: number }) {
  const width = `${100 / table.columns.length}%`
  const chars = Math.max(1, Math.floor((CONTENT_WIDTH / table.columns.length - 10) / 8))
  const headingHeight = Math.max(...table.columns.map(column => lines(column.label, chars))) * 11 + 14
  const titleHeight = lines(table.title, 47) * 16 + 10
  const tableHeadTop = top + titleHeight
  const bodyTop = tableHeadTop + headingHeight
  if (bodyTop > 500) throw new ReportError('REPORT_LIMIT', 'Las cabeceras de tabla son demasiado extensas para el PDF. Reduce las columnas; no se han recortado filas.')
  return <Page size="A4" wrap style={[styles.page, { paddingTop: bodyTop }]}>
    <Chrome report={report} logoUrl={logoUrl} />
    <Text style={[styles.tableTitle, { top }]} fixed>{table.title}</Text>
    <View style={[styles.tableHead, { top: tableHeadTop }]} fixed>
      {table.columns.map(column => <Text key={column.key} style={{ width, paddingHorizontal: 5 }}>{column.label}</Text>)}
    </View>
    {table.rows.length === 0 && <Text style={styles.empty}>Sin registros para los filtros seleccionados.</Text>}
    {table.rows.map((row, index) => {
      const values = table.columns.map(column => displayCell(row[column.key]))
      const height = Math.max(...values.map(value => lines(value, chars))) * 12 + 12
      // Ordinary rows stay together; unusually tall cells can wrap instead of disappearing.
      const canWrap = height > 770 - bodyTop
      return <View key={index} style={[styles.row, { backgroundColor: index % 2 === 0 ? '#ffffff' : '#f3f4f6' }]} wrap={canWrap}>
        {values.map((value, columnIndex) => <Text key={table.columns[columnIndex].key} style={[styles.cell, { width }]}>{value}</Text>)}
      </View>
    })}
  </Page>
}

/** Exported component supports server-side renderToBuffer tests without touching the browser. */
export function ReportPdfDocument({ document: report, logoUrl = '/images/logo-internetoperadores.png' }: { document: ReportDocument; logoUrl?: string }) {
  const top = 24 + headerHeight(report) + 16
  return <Document title={report.title} author={report.printedBy} subject={report.confidential ? REPORT_CONFIDENTIAL_LABEL : 'Informe'} language="es-ES">
    {(report.sections.length > 0 || report.tables.length === 0) && <Page size="A4" wrap style={[styles.page, { paddingTop: top }]}>
      <Chrome report={report} logoUrl={logoUrl} />
      {report.sections.map((section, index) => <View key={index}>
        <Text style={styles.sectionTitle} minPresenceAhead={35}>{section.title}</Text>
        {section.text.map((line, lineIndex) => <Text key={lineIndex} style={styles.paragraph} orphans={2} widows={2}>{line}</Text>)}
      </View>)}
      {report.sections.length === 0 && <Text style={styles.empty}>Sin datos para los filtros seleccionados.</Text>}
    </Page>}
    {report.tables.map((table, index) => <TablePage key={index} report={report} table={table} logoUrl={logoUrl} top={top} />)}
  </Document>
}

/** The caller lazy-loads this module on export; importing it does not trigger a download. */
export async function downloadReportPdf(document: ReportDocument, logoUrl = '/images/logo-internetoperadores.png'): Promise<void> {
  if (typeof window === 'undefined' || typeof globalThis.document === 'undefined') {
    throw new Error('La descarga de PDF solo está disponible en el navegador.')
  }
  const blob = await pdf(<ReportPdfDocument document={document} logoUrl={logoUrl} />).toBlob()
  const url = URL.createObjectURL(blob)
  const link = globalThis.document.createElement('a')
  try {
    link.href = url
    link.download = reportFilename(document, 'pdf')
    link.style.display = 'none'
    globalThis.document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
