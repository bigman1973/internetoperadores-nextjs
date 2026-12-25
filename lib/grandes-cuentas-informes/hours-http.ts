import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireReportsRequest, reportsErrorResponse, reportsHeaders } from '@/lib/grandes-cuentas-informes/auth'
import { ReportsError } from '@/lib/grandes-cuentas-informes/core'
import { parseHoursReportQuery } from '@/lib/grandes-cuentas-informes/report-core'
import { readHoursReport } from '@/lib/grandes-cuentas-informes/report-reader'
import { renderHoursReportPdf } from '@/lib/grandes-cuentas-informes/report-pdf'

/**
 * Mounted by the existing /informes/generar route (Node.js, maxDuration 120).
 * GET ?formato=horas&desde=YYYY-MM&hasta=YYYY-MM (inclusive; 1–24 months).
 * A normal authenticated link downloads a real application/pdf in one click.
 * Errors are non-cacheable JSON; sources are read-only, complete and public.
 * The report never changes balances or archives data and performs no Graph IO.
 */
export async function hoursReportGET(req: NextRequest) {
  try {
    const principal = await requireReportsRequest(req)
    const query = new URLSearchParams(req.nextUrl.searchParams)
    if (query.getAll('formato').length !== 1 || query.get('formato') !== 'horas') throw new ReportsError('Formato de informe no válido.', 400)
    query.delete('formato')
    const period = parseHoursReportQuery(query)
    const report = await readHoursReport(prisma, period)
    const pdf = await renderHoursReportPdf(report)
    // Rendering can outlive a privilege/session change. Recheck canonical access
    // and ensure the effective principal has not changed before returning bytes.
    const refreshed = await requireReportsRequest(req)
    if (refreshed.id !== principal.id) throw new ReportsError('La autorización del informe ha cambiado; vuelve a solicitarlo.', 403)
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        ...reportsHeaders,
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="draxton_horas_actuaciones_${period.desde}_${period.hasta}.pdf"`,
        'Content-Length': String(pdf.length),
      },
    })
  } catch (error: unknown) {
    return reportsErrorResponse(error)
  }
}
