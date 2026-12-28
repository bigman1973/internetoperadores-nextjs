import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { supportDownloadRequestAllowed } from '@/lib/soporte-remoto/boundary'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request) {
  if (!supportDownloadRequestAllowed(request)) return NextResponse.json({ code: 'STAGING_CHECK_UNAVAILABLE' }, { status: 404, headers })
  const secret = process.env.RENTABILIDAD_STAGING_CRON_SECRET
  const actual = request.headers.get('authorization') ?? ''
  const expected = `Bearer ${secret ?? ''}`
  if (!secret || secret.length < 16 || /[\r\n]/.test(secret)
    || Buffer.byteLength(actual) !== Buffer.byteLength(expected)
    || !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) {
    return NextResponse.json({ code: 'CHECK_UNAUTHORIZED' }, { status: 401, headers })
  }
  try {
    const { executeSupportDownloadMonitor } = await import('@/lib/soporte-remoto/store')
    const result = await executeSupportDownloadMonitor()
    return NextResponse.json(result, { headers })
  } catch {
    // No provider responses, credentials, URLs or raw errors in the API/logs.
    return NextResponse.json({ code: 'SUPPORT_DOWNLOAD_CHECK_FAILED' }, { status: 503, headers })
  }
}
