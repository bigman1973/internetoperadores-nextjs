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

export default async function EmpleadoLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await requireAuth('admin') // Todos los de Azure AD son 'admin' userType
  // Live scope/identity before any general portal reader or impersonation provider.
  const scope = await readDraxtonPageScope(prisma, Number(session.user.id))
  if (scope !== null) {
    if (!scope.valid || session.impersonation || !draxtonScopeCapability(scope, 'empleado.portal', 'lectura'))
      return <main role="alert" className="p-6"><h1>{DRAXTON_PAGE_DENIED}</h1></main>
    return <DraxtonPageScopeProvider restricted={true}><SessionProvider session={session}>
      <div className="min-h-screen overflow-x-hidden bg-gray-50 text-gray-900">
        <EmpleadoSidebar user={session.user} canAccessAdmin={false} />
        <div className="min-w-0 lg:pl-64"><main className="min-w-0 p-4 sm:p-6 lg:p-8">{children}</main></div>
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
        <div className="min-h-screen overflow-x-hidden bg-gray-50 text-gray-900">
          <EmpleadoSidebar user={session.user} canAccessAdmin={canAccessAdmin} />
          <div className="min-w-0 lg:pl-64">
            <main className="min-w-0 p-4 sm:p-6 lg:p-8">
              <div className={reservarBanner ? 'min-h-[52px]' : undefined}>
                <ImpersonationBannerWrapper />
              </div>
              {children}
            </main>
          </div>
        </div>
      </ImpersonationProvider>
    </SessionProvider>
  )
}
