import { NextRequest, NextResponse } from 'next/server'
import { requireM10Access, m10Failure, M10Error, M10_HEADERS } from '@/lib/m10/runtime'
import { getMonthlyClose } from '@/lib/m10/cierre-store'
import { parseCierreQuery } from '@/lib/m10/cierre-http'
import { renderCierrePdf } from '@/lib/m10/cierre-pdf'
import { isArea4Owner } from '@/lib/area4/policy'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120
export async function GET(request: NextRequest) {
  try {
    const access = await requireM10Access('cierre', 'exportar')
    const query = parseCierreQuery(request.nextUrl)
    const close = await getMonthlyClose(query.period, query.version)
    if (!close) throw new M10Error('M10_CIERRE_NOT_FOUND', 404, 'No hay borrador persistido para ese mes.')
    const pdf = await renderCierrePdf(close, { printedBy: access.session.user.name || 'Usuario', canReadPayroll: isArea4Owner(access.principal) })
    return new NextResponse(Buffer.from(pdf), { headers: { ...M10_HEADERS, 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="cierre-${close.period}-v${close.version}-BORRADOR.pdf"` } })
  } catch (error) { return m10Failure(error) }
}
