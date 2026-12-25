import { NextRequest } from 'next/server'
import { requireM10Access, m10Failure, m10Json } from '@/lib/m10/runtime'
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
    const input = await readCierreAction(request)
    if (input.action === 'generar') return m10Json(await generateMonthlyClose(input.period))
    const { action: _action, ...expected } = input
    return m10Json(await reviewMonthlyClose(expected))
  } catch (error) { return m10Failure(error) }
}
