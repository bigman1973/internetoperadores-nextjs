import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { supportDownloadOperatorTestRequestAllowed } from '@/lib/soporte-remoto/boundary'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const headers = { 'Cache-Control': 'private, no-store' }

async function emptyNativePost(request: Request): Promise<boolean> {
  if (!request.body) return true
  const reader = request.body.getReader()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const first = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('TEST_BODY_TIMEOUT')), 1_000) }),
    ])
    return first.done === true
  } catch { return false }
  finally {
    if (timer !== undefined) clearTimeout(timer)
    void reader.cancel().catch(() => {})
  }
}

export async function POST(request: Request) {
  if (!supportDownloadOperatorTestRequestAllowed(request)) return NextResponse.json({ code: 'STAGING_TEST_UNAVAILABLE' }, { status: 404, headers })
  const secret = process.env.RENTABILIDAD_STAGING_CRON_SECRET
  const actual = request.headers.get('authorization') ?? ''
  const expected = `Bearer ${secret ?? ''}`
  if (!secret || secret.length < 16 || /[\r\n]/.test(secret)
    || Buffer.byteLength(actual) !== Buffer.byteLength(expected)
    || !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) {
    return NextResponse.json({ code: 'TEST_UNAUTHORIZED' }, { status: 401, headers })
  }
  try {
    if (!await emptyNativePost(request)) return NextResponse.json({ code: 'STAGING_TEST_UNAVAILABLE' }, { status: 404, headers })
    const { executeSupportDownloadOperatorTest } = await import('@/lib/soporte-remoto/operator-test')
    const { SUPPORT_OPERATOR_TEST_CONFIRMATION } = await import('@/lib/soporte-remoto/operator-test-receipt')
    const result = await executeSupportDownloadOperatorTest(SUPPORT_OPERATOR_TEST_CONFIRMATION)
    // Only our outcome, never provider objects, URLs, credentials or raw errors.
    return NextResponse.json({
      mode: result.mode, scenario: result.scenario, ok: result.ok, scenarioPassed: result.scenarioPassed,
      checkId: result.checkId, day: result.day, runId: result.runId, mailStatus: result.mailStatus,
      ...(result.errorCode ? { errorCode: result.errorCode } : {}),
    }, { status: result.errorCode ? 503 : 200, headers })
  } catch {
    return NextResponse.json({ code: 'SUPPORT_DOWNLOAD_TEST_FAILED' }, { status: 503, headers })
  }
}
