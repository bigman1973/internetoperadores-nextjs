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
import { readDraxtonPageScope } from '../../lib/area4/draxton-page-server'

export default async function EmpleadoLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await requireAuth('admin') // Todos los de Azure AD son 'admin' userType
  // El servidor revalida el marcador y la identidad efectiva; no se infiere del rol.
  const pageScope = await readDraxtonPageScope(prisma, Number(session.user.id))
  if (pageScope !== null && pageScope.valid !== true) {
    return <main className="p-6" role="alert"><h1>{DRAXTON_PAGE_DENIED}</h1></main>
  }
  const restricted = pageScope?.valid === true
  const canAccessAdmin = restricted ? false : await canAccessAdminPanel(session.user, usuarioId =>
    prisma.permisoUsuario.count({ where: { usuarioId, lectura: true } }),
  )
  // Sólo reserva altura (evita el salto del contenido); el banner decide en cliente si se muestra.
  const reservarBanner = !(session as any).impersonation && ['SUPER_ADMIN', 'GERENTE'].includes(String(session.user.role || ''))
  const content = (
    <div className="min-h-screen overflow-x-hidden bg-gray-50 text-gray-900">
      <EmpleadoSidebar user={session.user} canAccessAdmin={canAccessAdmin} />
      <div className="min-w-0 lg:pl-64">
        <main className="min-w-0 p-4 sm:p-6 lg:p-8">
          {!restricted && (
            <div className={reservarBanner ? 'min-h-[52px]' : undefined}>
              <ImpersonationBannerWrapper />
            </div>
          )}
          {children}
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
