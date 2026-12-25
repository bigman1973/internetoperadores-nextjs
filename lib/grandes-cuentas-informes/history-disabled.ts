import { NextRequest, NextResponse } from 'next/server'

/**
 * Production's selective M6 package contains no archive implementation or Graph imports.
 * Fail closed on historical selectors, including empty/unknown/duplicated modo,
 * or multipart uploads; never let them fall through to monthly legacy CRUD.
 */
export function rejectDisabledReportsHistory(req: NextRequest): NextResponse | null {
  const historicalKeys = ['modo', 'cuenta', 'informeId', 'download', 'limit', 'offset'] as const
  const historicalQuery = historicalKeys.some(key => req.nextUrl.searchParams.has(key))
  const multipart = /^multipart\//i.test(req.headers.get('content-type')?.trim() ?? '')
  if (!historicalQuery && !multipart) return null
  return NextResponse.json({error: 'El histórico de OneDrive no está habilitado.'}, {
    status: 403,
    headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie' },
  })
}
