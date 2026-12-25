import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToBuffer } from '@react-pdf/renderer'
import { buildSafeReport, type ReportPermissions } from '@/lib/m11/report-model'
import { ReportPdfDocument } from '@/lib/m11/report-pdf'
import { buildCierrePanelReport } from './panel-report'
import type { SavedCierre } from './cierre'

/** Render puro de un snapshot ya autorizado; no hace lecturas, fetch ni amplía permisos. */
export async function renderCierrePdf(
  close: SavedCierre,
  options: { printedBy?: string; canReadPayroll?: boolean } = {},
): Promise<Uint8Array> {
  const input = buildCierrePanelReport(close)
  const permissions: ReportPermissions = { canRead: true, canExport: true, canReadPayroll: options.canReadPayroll === true }
  const report = buildSafeReport({ ...input, printedBy: options.printedBy || 'Usuario', generatedAt: new Date().toISOString(), audience: 'internal' }, permissions)
  let logoUrl = ''
  try { logoUrl = `data:image/png;base64,${readFileSync(join(process.cwd(), 'public/images/logo-internetoperadores.png')).toString('base64')}` } catch { /* texto de marca como fallback */ }
  const buffer = await renderToBuffer(React.createElement(ReportPdfDocument, { document: report, logoUrl }) as any)
  return new Uint8Array(buffer)
}
