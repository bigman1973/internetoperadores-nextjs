import { DraxtonPageScopeProvider } from '@/components/admin/DraxtonPageScope'
import { readDraxtonPageScope, draxtonScopeCapability } from '@/lib/area4/draxton-page-server'
import { DRAXTON_PAGE_DENIED } from '@/lib/area4/draxton-page-contract'
export const dynamic = "force-dynamic";
import { requireAuth } from '../../lib/middleware/auth'
import EmpleadoSidebar from '../../components/empleado/EmpleadoSidebar'
import SessionProvider from '../../components/SessionProvider'
import { ImpersonationProvider } from '../../components/empleado/ImpersonationContext'
import ImpersonationBannerWrapper from '../../components/empleado/ImpersonationBannerWrapper'
import prisma from '../../lib/prisma'
import { canAccessAdminPanel } from '../../lib/admin-panel-access'
import AdminMobileContent from '../../components/admin/mobile/AdminMobileContent'
import '../../components/admin/mobile/admin-shell-mobile.css'
import '../../components/admin/mobile/admin-content-mobile.css'

export default async function EmpleadoLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // Live scope/identity before any general portal reader or impersonation provider.
  const { trustedImpersonationContextResolutionFromRequest } = await import('@/lib/impersonation-context')
  const context = await trustedImpersonationContextResolutionFromRequest()
  if (context.status === 'invalid')
    return <main role="alert" className="p-6"><h1>{DRAXTON_PAGE_DENIED}</h1></main>
  // requireAuth redirects missing/wrong-type sessions: identifiable acting must deny first.
  let nativeSession: import('next-auth').Session | null
  let decodedToken: import('next-auth/jwt').JWT | null
  try {
    const [{ getToken }, { nextAuthSessionCookieName }, { headers, cookies }] = await Promise.all([
      import('next-auth/jwt'), import('@/lib/impersonation'), import('next/headers'),
    ])
    const nativeHeaders = await headers()
    if (nativeHeaders.has('x-io-acting-session'))
      return <main role="alert" className="p-6"><h1>{DRAXTON_PAGE_DENIED}</h1></main>
    const nativeCookies = (await cookies()).getAll()
    const cookieName = nextAuthSessionCookieName()
    // Native NextAuth RSC request shape; preserve chunked cookies without inventing credentials.
    const nativeRequest = { headers: Object.fromEntries(nativeHeaders),
      cookies: Object.fromEntries(nativeCookies.map(cookie => [cookie.name, cookie.value])) } as Parameters<typeof getToken>[0]['req']
    decodedToken = await getToken({ req: nativeRequest, secret: process.env.NEXTAUTH_SECRET, cookieName })
    if (!decodedToken && (nativeCookies.some(cookie => cookie.name === cookieName || cookie.name.startsWith(`${cookieName}.`))
      || /^Bearer\s/i.test(nativeHeaders.get('authorization') || '')))
      return <main role="alert" className="p-6"><h1>{DRAXTON_PAGE_DENIED}</h1></main>
    const [{ getServerSession }, { authOptions }] = await Promise.all([import('next-auth'), import('@/lib/auth')])
    nativeSession = await getServerSession(authOptions)
  } catch { return <main role="alert" className="p-6"><h1>{DRAXTON_PAGE_DENIED}</h1></main> }
  const identifiableActing = Boolean(decodedToken?.impersonation) || Boolean(nativeSession?.impersonation) || context.status !== 'absent'
  const session = identifiableActing ? nativeSession : await requireAuth('admin') // Todos los de Azure AD son 'admin' userType
  if (!session?.user || session.user.userType !== 'admin')
    return <main role="alert" className="p-6"><h1>{DRAXTON_PAGE_DENIED}</h1></main>
  const scope = await readDraxtonPageScope(prisma, Number(session.user.id))
  if (scope === null && (identifiableActing || session.impersonation))
    return <main role="alert" className="p-6"><h1>{DRAXTON_PAGE_DENIED}</h1></main>
  if (scope !== null) {
    const { configuredArea4OwnerId } = await import('@/lib/area4/policy')
    const nativeActing = session.impersonation
    const actingAllowed = nativeActing && context.status === 'valid'
      && context.context.method === 'GET' && context.context.action === null
      && ['/empleado', '/empleado/gastos', '/empleado/nominas'].includes(context.context.path)
      && context.context.actorId === configuredArea4OwnerId()
      && context.context.actorId === Number(nativeActing.actorId)
      && context.context.targetId === scope.userId
      && context.context.targetId === Number(nativeActing.targetId)
      && context.context.sessionId === nativeActing.sessionId
    if (!scope.valid || scope.userId !== Number(session.user.id)
      || (identifiableActing ? !actingAllowed : context.status !== 'absent')
      || !draxtonScopeCapability(scope, 'empleado.portal', 'lectura'))
      return <main role="alert" className="p-6"><h1>{DRAXTON_PAGE_DENIED}</h1></main>
    if (identifiableActing) {
      if (!decodedToken?.impersonation || decodedToken.userType !== 'admin' || Number(decodedToken.id) !== scope.userId || context.status !== 'valid')
        return <main role="alert" className="p-6"><h1>{DRAXTON_PAGE_DENIED}</h1></main>
      try {
        const { resolveLiveImpersonation } = await import('@/lib/impersonation')
        const live = await resolveLiveImpersonation(decodedToken)
        if (Number(live.target.id) !== scope.userId || Number(live.actor.id) !== context.context.actorId
          || live.active.sessionId !== context.context.sessionId)
          return <main role="alert" className="p-6"><h1>{DRAXTON_PAGE_DENIED}</h1></main>
      } catch { return <main role="alert" className="p-6"><h1>{DRAXTON_PAGE_DENIED}</h1></main> }
    }
    return <DraxtonPageScopeProvider restricted={true}><SessionProvider session={session}>
      <div data-admin-shell className="min-h-screen overflow-x-hidden bg-gray-50 text-gray-900">
        <a href="#io-employee-content" className="io-admin-skip-link">Ir al contenido</a>
        <EmpleadoSidebar user={session.user} canAccessAdmin={false} />
        <div className="min-w-0 lg:pl-64"><main id="io-employee-content" tabIndex={-1} className="min-w-0 p-4 sm:p-6 lg:p-8"><AdminMobileContent>{children}</AdminMobileContent></main></div>
      </div>
    </SessionProvider></DraxtonPageScopeProvider>
  }
  const canAccessAdmin = await canAccessAdminPanel(session.user, usuarioId =>
    prisma.permisoUsuario.count({ where: { usuarioId, lectura: true } }),
  )
  // Sólo reserva altura (evita el salto del contenido); el banner decide en cliente si se muestra.
  const reservarBanner = !(session as any).impersonation && ['SUPER_ADMIN', 'GERENTE'].includes(String(session.user.role || ''))
  return (
    <SessionProvider session={session}>
      <ImpersonationProvider>
        <div data-admin-shell className="min-h-screen overflow-x-hidden bg-gray-50 text-gray-900">
          <a href="#io-employee-content" className="io-admin-skip-link">Ir al contenido</a>
          <EmpleadoSidebar user={session.user} canAccessAdmin={canAccessAdmin} />
          <div className="min-w-0 lg:pl-64">
            <main id="io-employee-content" tabIndex={-1} className="min-w-0 p-4 sm:p-6 lg:p-8">
              <AdminMobileContent>
              <div className={reservarBanner ? 'min-h-[52px]' : undefined}>
                <ImpersonationBannerWrapper />
              </div>
              {children}
              </AdminMobileContent>
            </main>
          </div>
        </div>
      </ImpersonationProvider>
    </SessionProvider>
  )
}
