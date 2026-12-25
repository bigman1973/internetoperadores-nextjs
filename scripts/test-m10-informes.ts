import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { buildCierre, type CierreSources, type SavedCierre } from '../lib/m10/cierre'
import { buildCierrePanelReport } from '../lib/m10/panel-report'
import { renderCierrePdf } from '../lib/m10/cierre-pdf'

const period = '2026-11'
function saved(): SavedCierre {
  const sources: CierreSources = { report: null, evidence: [{ source: 'rentabilidad', id: 'SYN-SNAPSHOT', version: 4, hash: 'a'.repeat(64), observedAt: '2026-12-01T00:00:00.000Z' }], collections: [{ invoiceId: 'SYN-FINAL', clientCode: 'SYN-001', label: 'Cliente sintético', totalIncludingTax: '12100', status: 'CONFIRMADO', paymentDate: '2026-12-02' }], providers: [], payroll: { loaded: 4, documented: 3, complete: null }, issues: [] }
  const snapshot = buildCierre(period, sources, new Date('2026-12-05T03:30:00.000Z'))
  return { id: '11111111-1111-4111-8111-111111111111', period, version: 7, snapshotHash: 'b'.repeat(64), snapshot, createdAt: snapshot.generatedAt, reviewed: null }
}

test('SINTÉTICA · cierre registra informe completo interno sin versión cliente', () => {
  const report = buildCierrePanelReport(saved())
  assert.equal(report.kind, 'monthly-close')
  assert.equal(report.allowClientVersion, false)
  assert(report.filters.some(filter => filter.includes('2026-11')))
  assert(report.tables.some(table => table.title.includes('Evidencia')))
  assert(report.sections.some(section => section.title.includes('ENVÍO DESHABILITADO')))
  assert(report.tables.some(table => table.columns.some(column => column.key === 'cargadas' && column.sensitivity === 'payroll')))
  assert(!JSON.stringify(report).includes('nombreCompleto'))
  const summary = report.sections.find(section => section.title.startsWith('Resumen de cobros'))!
  assert(summary.text.includes('Confirmados: 121,00 €'))
  const unknown = saved(); unknown.snapshot.collectionSummary.pending = null
  assert(buildCierrePanelReport(unknown).sections.find(section => section.title.startsWith('Resumen de cobros'))!.text.includes('Pendientes acreditados: Sin datos'))
})

test('SINTÉTICA · sin permiso payroll el modelo M11 omite esa tabla sin ampliar ACL', async () => {
  const { buildSafeReport } = await import('../lib/m11/report-model')
  const input = { ...buildCierrePanelReport(saved()), printedBy: 'Victor QA', generatedAt: '2026-12-25T08:00:00.000Z', audience: 'internal' as const }
  const safe = buildSafeReport(input, { canRead: true, canExport: true, canReadPayroll: false })
  assert(!safe.tables.some(table => table.title.startsWith('Nóminas')))
  assert(safe.tables.some(table => table.title.startsWith('Cobros')))
})

test('SINTÉTICA · PDF conserva última factura, hash, pie y paginación estable', async () => {
  const close = saved()
  close.snapshot.collections = Array.from({ length: 304 }, (_, index) => ({ invoiceId: `SYN-INVOICE-${index}`, clientCode: `SYN-${index}`, label: `Cliente ${index}`, totalIncludingTax: '12100', status: 'DESCONOCIDO' as const, paymentDate: null }))
  const bytes = await renderCierrePdf(close, { printedBy: 'Impresor efectivo', canReadPayroll: false })
  const document = await PDFDocument.load(bytes)
  assert(document.getPageCount() > 5)
  const text = (await import('pdf-parse/lib/pdf-parse.js')).default
  const parsed = await text(Buffer.from(bytes))
  assert.match(parsed.text, /SYN-INVOICE-303/)
  assert.match(parsed.text, /bbbbbbbb/)
  assert.match(parsed.text, /Página 1 de/)
  assert.match(parsed.text, /ENVÍO DESHABILITADO/)
  assert.doesNotMatch(parsed.text, /Impresor efectivo.*@/)
})

test('SINTÉTICA · cierre M11 rechaza versión cliente, falta V/X y excesos sin truncar', async () => {
  const { buildSafeReport, REPORT_LIMITS } = await import('../lib/m11/report-model')
  const input = { ...buildCierrePanelReport(saved()), printedBy: 'Usuario sintético', generatedAt: '2026-12-25T08:00:00Z', audience: 'internal' as const }
  const permissions = { canRead: true, canExport: true, canReadPayroll: true }
  assert.throws(() => buildSafeReport({ ...input, audience: 'client' }, permissions), /versión para cliente/)
  for (const key of ['canRead', 'canExport']) assert.throws(() => buildSafeReport(input, { ...permissions, [key]: false }), /lectura y exportación/)
  const table = input.tables[2]
  assert.throws(() => buildSafeReport({ ...input, tables: [{ ...table, rows: Array.from({ length: REPORT_LIMITS.rowsPerTable + 1 }, () => table.rows[0]) }] }, permissions), /no se han recortado datos/)
})

test('CONTRATO · cierre memoizado/null durante error o carga, acciones M11 y PDF con identidad efectiva', () => {
  const ui = readFileSync('components/admin/m10/CierreMesClient.tsx', 'utf8')
  assert.match(ui, /useMemo<PanelReportData \| null>/)
  assert.match(ui, /if \(busy \|\| error \|\| !close \|\| !snapshot \|\| close.period !== period\) return null/)
  assert.match(ui, /usePanelReport\(report\)/)
  assert.match(ui, /onClick=\{focusPanelReportActions\}/)
  assert.match(ui, /TableExportActions table=\{report.tables\[0\]\}/)
  const route = readFileSync('app/api/admin/finanzas/cierre-mes/pdf/route.ts', 'utf8')
  assert.match(route, /requireM10Access\('cierre', 'exportar'\)/)
  assert.match(route, /printedBy: access.session.user.name/)
  assert.match(route, /canReadPayroll: isArea4Owner\(access.principal\)/)
})

console.log('SINTÉTICAS · M10 informe adapter: fixtures sintéticos, no QA real ni acceso a credenciales.')
