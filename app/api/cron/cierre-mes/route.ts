import { NextRequest } from 'next/server'
import { assertM10StageConfiguration, m10Failure, m10Json, M10Error } from '@/lib/m10/runtime'
import { authorizeCierreCron } from '@/lib/m10/cierre-http'
import { getDueMonthlyCloseStatus, runDueMonthlyClose } from '@/lib/m10/cierre-store'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 180
/** GET is deliberately status-only. Stage scheduler must POST, never use a Vercel production GET cron. */
export async function GET(request: NextRequest) {
  try {
    assertM10StageConfiguration(); authorizeCierreCron(request)
    return m10Json({ ...await getDueMonthlyCloseStatus(), executionMethod: 'POST', readOnly: true })
  } catch (error) { return m10Failure(error) }
}
export async function POST(request: NextRequest) {
  try {
    assertM10StageConfiguration(); authorizeCierreCron(request)
    if (request.body) {
      const reader = request.body.getReader()
      try {
        const first = await reader.read()
        if (!first.done) { await reader.cancel(); throw new M10Error('M10_CRON_EMPTY_BODY_REQUIRED') }
      } finally { reader.releaseLock() }
    }
    const result = await runDueMonthlyClose(new Date())
    // No financial payload leaves the service endpoint; the snapshot is accessed via ACL UI/API.
    return m10Json({ due: result.due, period: result.period, mailEnabled: false, ...('close' in result ? { id: result.close.id, version: result.close.version, idempotent: result.idempotent } : {}) })
  } catch (error) { return m10Failure(error) }
}
