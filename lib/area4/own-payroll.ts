import type { Session } from 'next-auth'
import { NextResponse, type NextRequest } from 'next/server'
import { DRAXTON_PAGE_DENIED, draxtonOwnPayrollRequestAllowed, DRAXTON_PRODUCTION_ORIGIN, draxtonProductionEnvironment } from './draxton-page-contract'
import {
  readDraxtonPageScope, draxtonScopeCapability,
  type DraxtonPageDatabase,
} from './draxton-page-server'

export type Area4OwnPayrollAuthorization =
  | Readonly<{ ok: true; session: Session }>
  | Readonly<{ ok: false; response: NextResponse }>

function effectiveUserId(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^[1-9][0-9]*$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id <= 2_147_483_647 && String(id) === raw ? id : null
}

/**
 * Production-only own read boundary. Native auth is authority, never a payroll-admin
 * role or an actor selector. No body, domain, Graph, write or fake scope here.
 * Ordinary/no-scope principals still need A5's current active SQL identity and
 * employee/document ownership checks; this guard does not replace that domain.
 */
export async function authorizeArea4OwnPayrollRequest(
  database: DraxtonPageDatabase,
  request: NextRequest,
): Promise<Area4OwnPayrollAuthorization> {
  const deny = (status = 403): Area4OwnPayrollAuthorization => ({
    ok: false,
    response: NextResponse.json({ error: DRAXTON_PAGE_DENIED }, {
      status,
      headers: { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' },
    }),
  })
  try {
    // Same native MAC-first ordering as the existing Own/Draxton guard.
    const { resolveSignedImpersonationContext } = await import('@/lib/impersonation-context')
    const context = resolveSignedImpersonationContext(request.headers.get('x-io-impersonation-context'))
    if (context.status === 'invalid' || request.headers.has('x-io-acting-session')) return deny()

    const path = request.nextUrl.pathname
    const query = request.nextUrl.searchParams
    if ((!draxtonProductionEnvironment() || request.nextUrl.origin !== DRAXTON_PRODUCTION_ORIGIN) || request.headers.has('next-action')
      || !draxtonOwnPayrollRequestAllowed(path, request.method, query)) return deny()

    const [{ getToken }, { resolveLiveImpersonation, nextAuthSessionCookieName }, { rawRequestPathBeforeNormalization }] = await Promise.all([
      import('next-auth/jwt'), import('@/lib/impersonation'), import('@/lib/impersonation-policy'),
    ])
    // Preserve mixed-case ASCII document ids; do not use the lowercase finance
    // canonicalizer. Reject transport/Next path mismatch and all encoded paths.
    if (rawRequestPathBeforeNormalization(request.url) !== path) return deny()
    const cookieName = nextAuthSessionCookieName()
    const decodedToken = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET, cookieName })
    const nativeCredential = request.cookies.getAll().some(cookie => cookie.name === cookieName || cookie.name.startsWith(`${cookieName}.`))
      || request.headers.get('authorization')?.startsWith('Bearer ')
    if (!decodedToken && nativeCredential) return deny()

    const [{ getServerSession }, { authOptions }] = await Promise.all([import('next-auth'), import('@/lib/auth')])
    const session = await getServerSession(authOptions)
    // Even malformed/falsy envelopes are identifiable; they cannot become an
    // ordinary request when native session or adopted scope is unavailable.
    const identifiableActing = decodedToken?.impersonation !== undefined || decodedToken?.original !== undefined
      || session?.impersonation !== undefined || context.status !== 'absent'
    if (!session?.user) return deny(identifiableActing ? 403 : 401)
    const userId = effectiveUserId(session.user.id)
    if (!decodedToken || session.user.userType !== 'admin' || decodedToken.userType !== 'admin'
      || userId === null || decodedToken.id !== session.user.id) return deny()

    const scope = await readDraxtonPageScope(database, userId)
    if (scope === null) return identifiableActing ? deny() : { ok: true, session }
    if (!scope.valid || scope.userId !== userId || !draxtonScopeCapability(scope, 'empleado.portal', 'lectura')) return deny()

    if (identifiableActing) {
      const { configuredArea4OwnerId } = await import('@/lib/area4/policy')
      if (!session.impersonation || !decodedToken.impersonation || context.status !== 'valid'
        || context.context.path !== path || context.context.method !== request.method || context.context.action !== null
        || context.context.actorId !== configuredArea4OwnerId()
        || context.context.actorId !== Number(session.impersonation.actorId)
        || context.context.targetId !== scope.userId || session.impersonation.targetId !== session.user.id
        || context.context.sessionId !== session.impersonation.sessionId) return deny()
      // Always global native ledger/fingerprint/current identities, never the
      // passed scope client, a transaction snapshot or cached permission proof.
      const live = await resolveLiveImpersonation(decodedToken)
      if (live.target.id !== userId || live.actor.id !== context.context.actorId
        || live.active.targetId !== session.user.id || live.active.sessionId !== context.context.sessionId) return deny()
    }
    return { ok: true, session }
  } catch { return deny() }
}
