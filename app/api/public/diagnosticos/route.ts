import { NextResponse } from 'next/server'
import { m17Enabled } from '@/lib/m17/environment'
import { M17_HEADERS, m17Failure } from '@/lib/m17/http'
import { handlePublicM17 } from '@/lib/m17/public-handler'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30
export async function POST(request: Request) {
  if (!m17Enabled()) return NextResponse.json({ error: 'No disponible.' }, { status: 404, headers: M17_HEADERS })
  try {
    const [{ evaluateM17 }, { reserveM17Submission, persistM17Submission }] = await Promise.all([
      import('@/lib/m17/evaluate'), import('@/lib/m17/server'),
    ])
    const result = await handlePublicM17(request, { enabled: m17Enabled, evaluate: evaluateM17, reserve: reserveM17Submission, persist: persistM17Submission })
    return NextResponse.json(result, { status: 200, headers: M17_HEADERS })
  } catch (error) {
    const result = m17Failure(error)
    return NextResponse.json(result.body, { status: result.status, headers: result.headers })
  }
}
