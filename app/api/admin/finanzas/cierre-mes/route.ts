import { NextRequest } from 'next/server'
import { requireM10Access, isM10ProductionConfigured, M10Error, m10Failure, m10Json } from '@/lib/m10/runtime'
import { m10ProductionRequestAllowed } from '@/lib/m10/boundary'
import { generateMonthlyClose, getMonthlyClose, getMonthlyCloseHistory, reviewMonthlyClose } from '@/lib/m10/cierre-store'
import { parseCierreQuery, readCierreAction } from '@/lib/m10/cierre-http'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 180
export async function GET(request: NextRequest) {
  try {
    await requireM10Access('cierre')
    const query = parseCierreQuery(request.nextUrl)
    const close = await getMonthlyClose(query.period, query.version)
    const history = await getMonthlyCloseHistory(query.period, query.offset)
    return m10Json({ close, history, nextOffset: history.length === 25 ? query.offset + 25 : null, mailEnabled: false })
  } catch (error) { return m10Failure(error) }
}
export async function POST(request: NextRequest) {
  try {
    await requireM10Access('cierre', 'confirmar')
    if (isM10ProductionConfigured() && !m10ProductionRequestAllowed(request, process.env)) throw new M10Error('M10_MANUAL_BOUNDARY_REQUIRED', 403, 'La operación manual exige el origen de producción autorizado, sin actuación y fuera de solo lectura.')
    const input = await readCierreAction(request)
    if (input.action === 'generar') return m10Json(await generateMonthlyClose(input.period))
    const { action: _action, ...expected } = input
    return m10Json(await reviewMonthlyClose(expected))
  } catch (error) { return m10Failure(error) }
}
