export const dynamic = "force-dynamic";
import { requireAuth } from '../../lib/middleware/auth'
import EmpleadoSidebar from '../../components/empleado/EmpleadoSidebar'
import SessionProvider from '../../components/SessionProvider'
import { ImpersonationProvider } from '../../components/empleado/ImpersonationContext'
import ImpersonationBannerWrapper from '../../components/empleado/ImpersonationBannerWrapper'
import prisma from '../../lib/prisma'
import { canAccessAdminPanel } from '../../lib/admin-panel-access'
import { DraxtonPageScopeProvider } from '../../components/admin/DraxtonPageScope'
import { DRAXTON_PAGE_DENIED } from '../../lib/area4/draxton-page-contract'
import { readDraxtonPageScope, draxtonScopeCapability } from '../../lib/area4/draxton-page-server'
import AdminMobileContent from '../../components/admin/mobile/AdminMobileContent'
import '../../components/admin/mobile/admin-shell-mobile.css'
import '../../components/admin/mobile/admin-content-mobile.css'

export default async function EmpleadoLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const denied = () => <main className="p-6" role="alert"><h1>{DRAXTON_PAGE_DENIED}</h1></main>
  const { trustedImpersonationContextResolutionFromRequest } = await import('@/lib/impersonation-context')
  const context = await trustedImpersonationContextResolutionFromRequest()
  if (context.status === 'invalid') return denied()
  // Auth's native session projection revalidates the ledger and both live identities.
  let nativeSession: import('next-auth').Session | null
  let decodedToken: import('next-auth/jwt').JWT | null
  try {
    const [{ getToken }, { nextAuthSessionCookieName }, { headers, cookies }] = await Promise.all([
      import('next-auth/jwt'), import('@/lib/impersonation'), import('next/headers'),
    ])
    const nativeHeaders = await headers()
    if (nativeHeaders.has('x-io-acting-session')) return denied()
    const nativeCookies = (await cookies()).getAll()
    const cookieName = nextAuthSessionCookieName()
    // Same headers/cookies reconstruction as NextAuth's native RSC getServerSession.
    const nativeRequest = { headers: Object.fromEntries(nativeHeaders),
      cookies: Object.fromEntries(nativeCookies.map(cookie => [cookie.name, cookie.value])) } as Parameters<typeof getToken>[0]['req']
    decodedToken = await getToken({ req: nativeRequest, secret: process.env.NEXTAUTH_SECRET, cookieName })
    if (!decodedToken && (nativeCookies.some(cookie => cookie.name === cookieName || cookie.name.startsWith(`${cookieName}.`))
      || nativeHeaders.get('authorization')?.startsWith('Bearer '))) return denied()
    const [{ getServerSession }, { authOptions }] = await Promise.all([import('next-auth'), import('@/lib/auth')])
    nativeSession = await getServerSession(authOptions)
  } catch { return denied() }
  const identifiableActing = Boolean(decodedToken?.impersonation) || Boolean(nativeSession?.impersonation) || context.status !== 'absent'
  const session = identifiableActing ? nativeSession : await requireAuth('admin') // Todos los de Azure AD son 'admin' userType
  if (!session?.user || session.user.userType !== 'admin') return denied()
  // El servidor revalida el marcador y la identidad efectiva; no se infiere del rol.
  let pageScope
  try { pageScope = await readDraxtonPageScope(prisma, Number(session.user.id)) } catch { return denied() }
  if (pageScope === null && identifiableActing) return denied()
  if (pageScope !== null) {
    const { configuredArea4OwnerId } = await import('@/lib/area4/policy')
    const nativeActing = session.impersonation
    const actingAllowed = nativeActing && context.status === 'valid'
      && context.context.method === 'GET' && context.context.action === null
      && ['/empleado', '/empleado/gastos', '/empleado/nominas'].includes(context.context.path)
      && context.context.actorId === configuredArea4OwnerId()
      && context.context.actorId === Number(nativeActing.actorId)
      && context.context.targetId === pageScope.userId
      && context.context.targetId === Number(nativeActing.targetId)
      && context.context.sessionId === nativeActing.sessionId
    if (!pageScope.valid || pageScope.userId !== Number(session.user.id)
      || (identifiableActing ? !actingAllowed : context.status !== 'absent')
      || !draxtonScopeCapability(pageScope, 'empleado.portal', 'lectura')) return denied()
    if (identifiableActing) {
      if (!decodedToken || context.status !== 'valid') return denied()
      try {
        const { resolveLiveImpersonation } = await import('@/lib/impersonation')
        const live = await resolveLiveImpersonation(decodedToken)
        if (live.target.id !== pageScope.userId || live.actor.id !== context.context.actorId
          || live.active.sessionId !== context.context.sessionId) return denied()
      } catch { return denied() }
    }
  }
  const restricted = pageScope?.valid === true
  const canAccessAdmin = restricted ? false : await canAccessAdminPanel(session.user, usuarioId =>
    prisma.permisoUsuario.count({ where: { usuarioId, lectura: true } }),
  )
  // Sólo reserva altura (evita el salto del contenido); el banner decide en cliente si se muestra.
  const reservarBanner = !(session as any).impersonation && ['SUPER_ADMIN', 'GERENTE'].includes(String(session.user.role || ''))
  const content = (
    <div data-admin-shell className="min-h-screen overflow-x-hidden bg-gray-50 text-gray-900">
      <a href="#io-employee-content" className="io-admin-skip-link">Ir al contenido</a>
      <EmpleadoSidebar user={session.user} canAccessAdmin={canAccessAdmin} />
      <div className="min-w-0 lg:pl-64">
        <main id="io-employee-content" tabIndex={-1} className="min-w-0 p-4 sm:p-6 lg:p-8">
          <AdminMobileContent>
          {!restricted && (
            <div className={reservarBanner ? 'min-h-[52px]' : undefined}>
              <ImpersonationBannerWrapper />
            </div>
          )}
          {children}
          </AdminMobileContent>
        </main>
      </div>
    </div>
  )
  return (
    <DraxtonPageScopeProvider restricted={restricted}>
      <SessionProvider session={session}>
        {/* El selector legado carga un censo: no se monta en el espacio propio limitado. */}
        {restricted ? content : <ImpersonationProvider>{content}</ImpersonationProvider>}
      </SessionProvider>
    </DraxtonPageScopeProvider>
  )
}
