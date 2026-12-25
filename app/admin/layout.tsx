export const dynamic = "force-dynamic";
import { Suspense } from 'react'
import { headers } from 'next/headers'
import { ADMIN_RENDER_SURFACE_HEADER, RENTABILIDAD_LOADING_SURFACE } from '@/lib/admin-render-surface'
import LoadingRentabilidad from './rentabilidad/loading'
import { requireAuth } from '../../lib/middleware/auth'
import { redirect } from 'next/navigation'
import AdminSidebar from '../../components/admin/AdminSidebar'
import { SidebarProvider } from '../../components/admin/AdminSidebarContext'
import AdminHeader from '../../components/admin/AdminHeader'
import SessionProvider from '../../components/SessionProvider'
import { RoleProvider } from '../../components/admin/RoleContext'
import ProtectedRoute from '../../components/admin/ProtectedRoute'
import prisma from '../../lib/prisma'
import { canAccessAdminPanel } from '../../lib/admin-panel-access'
import { countReadableAdminPermissionSeeds } from '../../lib/admin-permissions-ssr-contract'
import { readAdminPermissionsSsrWithFallback } from '../../lib/admin-permissions-ssr'
import ImpersonationBanner from '@/components/impersonation/ImpersonationBanner'
import { ActuationProvider } from '@/components/impersonation/ActuationProvider'
import PendingTicketsNotice from '../../components/finanzas/PendingTicketsNotice'
import { isEasyOnlyFinanceUser } from '@/lib/finanzas/easy-access-profile'
import { getFinanceEasyProfileRuntime, getFinanceEasyRuntimeContext } from '@/lib/finanzas/prototype-staging'
import { getConciliarRuntimeContext } from '@/lib/finanzas/conciliar-runtime'
import { hasAccess, permissionSignature, type AdminSidebarPreviewUser } from '@/components/admin/sidebar-access-evaluator'
import {
  filterAuthorizedSidebarNavigation,
  filterDraxtonSidebarNavigation,
  sidebarAuthorizedHomeItems,
  getEasyOnlySidebarNavigation,
  type FinanceEnvironment,
  type SidebarPresentation,
  type SidebarNavigationEntry,
  resolveSidebarPresentation,
} from '@/components/admin/sidebar-navigation'
import AdminSidebarMenu from '@/components/admin/server/AdminSidebarMenu'
import { AdminSidebarPlaceholder } from '@/components/admin/presentation/AdminSidebarPlaceholder'
import { isArea4Owner } from '@/lib/area4/policy'
import { importacionesCrmCerradas } from '@/lib/area1-puertas-produccion'
import { resolveLiveAdminPrincipal, readLiveArea4Adoption } from '@/lib/area4/live-admin'
import { readArea4MenuConfiguration, resolveArea4MenuPresentation } from '@/lib/area4/menu-presentation'
import { readArea4SurfacePermissionSeedWithFallback } from '@/lib/area4/surface-access'
import { area4SurfacePermissionSignature, area4SurfaceSeedAllows, type Area4SurfacePermissionSeed } from '@/lib/area4/surface-access-contract'
import { area4CanManagePayroll, area4PayrollSurface } from '@/lib/area4/payroll-access'
import { readDraxtonPageScope, type DraxtonPageScope } from '@/lib/area4/draxton-page-server'
import { draxtonPageAllows, DRAXTON_PAGE_DENIED } from '@/lib/area4/draxton-page-contract'
import { DraxtonPageScopeProvider } from '@/components/admin/DraxtonPageScope'
import AdminMobileContent from '@/components/admin/mobile/AdminMobileContent'
import '@/components/admin/mobile/admin-shell-mobile.css'
import '@/components/admin/mobile/admin-content-mobile.css'
import PanelReports from '@/components/admin/m11/PanelReports'
import Link from 'next/link'
import { m16Staging } from '@/lib/m16/core'

type SidebarInitialModel = Readonly<{
  mode: 'easy' | 'privileged' | 'seed'
  navigation: ReturnType<typeof filterAuthorizedSidebarNavigation> | ReturnType<typeof getEasyOnlySidebarNavigation>
  permissionSignature: string
}>

/** Cotejo de presentación de esta respuesta; no reconstruye grants ni autoriza APIs.
 * El scope ya validó entorno Stage, marcador, auditoría, ACL exacta y áreas positivas.
 * La foto sólo contiene áreas activas: puede omitir denegaciones inactivas, nunca positivos.
 */
function draxtonPermissionSeedMatches(
  scope: DraxtonPageScope | null,
  actorId: number,
  permissions: Awaited<ReturnType<typeof readAdminPermissionsSsrWithFallback>>,
  adopted: boolean,
): boolean {
  if (!scope?.valid || scope.userId !== actorId || adopted !== true || !Array.isArray(permissions)) return false
  const grants = new Map(scope.grants.map(grant => [grant.codigo, grant]))
  const seen = new Set<string>()
  return permissions.every(permission => {
    if (typeof permission.codigo !== 'string' || !permission.codigo || seen.has(permission.codigo)) return false
    seen.add(permission.codigo)
    const expected = grants.get(permission.codigo)
    return Boolean(expected && (['lectura', 'escritura', 'confirmar', 'exportar'] as const)
      .every(capability => typeof permission[capability] === 'boolean' && permission[capability] === expected[capability]))
  }) && scope.grants.every(grant => !grant.lectura || seen.has(grant.codigo))
}

/**
 * Forma un árbol de presentación sólo a partir de datos ya leídos para esta
 * respuesta. La semilla no se cachea ni se reutiliza en una API o request nuevo.
 */
function getSidebarInitialModel({
  userRole,
  userRoles,
  easyOnly,
  financeEnvironment,
  conciliarEnabled,
  initialPermissions,
  isArea4Owner: isOwner,
  isViewingAsUser,
  viewingUser,
  menuPresentation,
  permissionsAdopted,
  surfacePermissions,
  payrollAllowed,
  draxtonRestricted = false,
}: {
  userRole: string
  userRoles: string[]
  easyOnly: boolean
  financeEnvironment: FinanceEnvironment
  /** Server-derived render/navigation seed; never authorization for an API. */
  conciliarEnabled: boolean
  initialPermissions: Awaited<ReturnType<typeof readAdminPermissionsSsrWithFallback>>
  isArea4Owner: boolean
  isViewingAsUser: boolean
  viewingUser: AdminSidebarPreviewUser | null
  menuPresentation: SidebarPresentation
  permissionsAdopted: boolean
  surfacePermissions: readonly Area4SurfacePermissionSeed[]
  payrollAllowed: boolean
  draxtonRestricted?: boolean
}): SidebarInitialModel | null {
  if (easyOnly) {
    return {
      mode: 'easy',
      navigation: getEasyOnlySidebarNavigation(financeEnvironment, conciliarEnabled),
      permissionSignature: '',
    }
  }

  const isSuperAdmin = userRole === 'SUPER_ADMIN'
  const isPrivilegedRealRole = isOwner || userRole === 'GERENTE'
  // Si falla la lectura no se puede inferir que el usuario efectivo no tenga
  // ACL granular: también Gerente puede tener revocaciones explícitas.
  // Se mantiene un placeholder seguro hasta que RoleContext consulta la ACL viva.
  if (!isOwner && initialPermissions === null) return null

  const permissions = initialPermissions || []
  const tienePermisosGranulares = permissionsAdopted || permissions.length > 0
  const navigation = filterAuthorizedSidebarNavigation(financeEnvironment, section => hasAccess({
    section,
    effectiveRole: userRole,
    isSuperAdmin,
    isArea4Owner: isOwner,
    // La actuación real conserva los grants del usuario efectivo. Marcar sólo
    // isViewingAs simularía un rol y el evaluador descartaría esos grants.
    isViewingAs: false,
    isViewingAsUser,
    viewAsRole: null,
    userRoles,
    viewingUser,
    permisosGranulares: permissions,
    tienePermisosGranulares,
    permissionsAdopted,
    surfacePermissions,
  }), conciliarEnabled, menuPresentation, href => (!area4PayrollSurface(href) || payrollAllowed) && (isOwner || area4SurfaceSeedAllows(surfacePermissions, href)) && (!draxtonRestricted || draxtonPageAllows(href)),
    { crmImportacionesCerradas: importacionesCrmCerradas(), isActing: isViewingAsUser && !draxtonRestricted })

  return {
    mode: draxtonRestricted ? 'seed' : isPrivilegedRealRole ? 'privileged' : 'seed',
    navigation: filterDraxtonSidebarNavigation(navigation, draxtonRestricted, isViewingAsUser),
    permissionSignature: `${permissionSignature(permissions)}::${area4SurfacePermissionSignature(surfacePermissions)}`,
  }
}

/** Flatten only the already-authorized menu; never introduce a catalog or root link. */
function stagingHomeItems(navigation: readonly SidebarNavigationEntry[]): { name: string; href: string }[] {
  const items = new Map<string, { name: string; href: string }>()
  const visit = (entry: SidebarNavigationEntry) => {
    if ('children' in entry) {
      entry.children.forEach(visit)
      return
    }
    if (!entry.containerOnly && entry.href.split('?')[0] !== '/admin' && !items.has(entry.href)) {
      items.set(entry.href, { name: entry.name, href: entry.href })
    }
    entry.subitems?.forEach(visit)
  }
  navigation.forEach(visit)
  return [...items.values()]
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  if (process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'staging') {
    const requestHeaders = await headers()
    // Presentation hint only: no session, menu, links, amounts or authority.
    if (requestHeaders.get(ADMIN_RENDER_SURFACE_HEADER) === RENTABILIDAD_LOADING_SURFACE) {
      return <Suspense fallback={<LoadingRentabilidad />}><AuthorizedAdminLayout>{children}</AuthorizedAdminLayout></Suspense>
    }
  }
  return AuthorizedAdminLayout({ children })
}

async function AuthorizedAdminLayout({ children }: { children: React.ReactNode }) {
  const start = performance.now()
  const trace = (phase: string) => {
    if (process.env.FINANCE_STAGING_SANDBOX === '1') console.info('conciliar-layout-timing', { phase, elapsedMs: Math.round(performance.now() - start) })
  }
  const session = await requireAuth('admin')
  trace('session')
  // requireAuth devuelve session.user efectivo: auth valida la actuación viva
  // antes de construir la sesión. Nunca se consulta la ACL de impersonation.actorId.
  const effectiveUserId = Number(session.user.id)
  const livePrincipal = await resolveLiveAdminPrincipal(prisma, effectiveUserId)
  if (!livePrincipal) redirect('/login')
  const draxtonScope = await readDraxtonPageScope(prisma, effectiveUserId)
  if (draxtonScope !== null && !draxtonScope.valid) return <main role="alert">{DRAXTON_PAGE_DENIED}</main>
  const draxtonRestricted = draxtonScope?.valid === true
  const userRole = livePrincipal.rol
  const userRoles = [...(livePrincipal.roles || [])]
  const isViewingAsUser = Boolean(session.impersonation)
  const viewingUser: AdminSidebarPreviewUser | null = isViewingAsUser ? {
    id: livePrincipal.id,
    nombre: session.user.name || '',
    email: session.user.email || '',
    rol: userRole,
    roles: userRoles,
  } : null
  const isOwner = !isViewingAsUser && isArea4Owner(livePrincipal)
  const payrollIdentity = !isViewingAsUser && !isOwner && userRole === 'GERENTE'
    ? await prisma.usuarioAdmin.findUnique({ where: { id: effectiveUserId }, select: { id: true, activo: true, rol: true, email: true } }) : null
  const payrollAllowed = isOwner || Boolean(payrollIdentity && area4CanManagePayroll(payrollIdentity, isViewingAsUser))
  // Esta foto pertenece sólo a este render y al actor efectivo que requireAuth
  // acaba de comprobar. No es autoridad para APIs ni se conserva entre requests.
  const permissionSeed = !isOwner
    ? readAdminPermissionsSsrWithFallback(prisma, effectiveUserId)
    : Promise.resolve(null)
  // Las lecturas posteriores a la autenticación son independientes y no mutan
  // estado. La foto, si está disponible, reutiliza su propio conteo de lectura;
  // ante un error se conserva exactamente el fallback histórico de count().
  const [profileEnvironment, financeContext, conciliarContext, initialPermissions, canAccessAdmin, menuConfiguration, permissionsAdopted, surfacePermissions] = await Promise.all([
    getFinanceEasyProfileRuntime(),
    getFinanceEasyRuntimeContext(),
    getConciliarRuntimeContext(),
    permissionSeed,
    canAccessAdminPanel({ ...session.user, role: userRole, roles: userRoles }, async usuarioId => {
      const permissions = await permissionSeed
      if (permissions !== null && usuarioId === effectiveUserId) return countReadableAdminPermissionSeeds(permissions)
      return prisma.permisoUsuario.count({ where: { usuarioId, lectura: true, area: { activo: true, codigo: { startsWith: 'admin.' } } } })
    }),
    readArea4MenuConfiguration(prisma),
    readLiveArea4Adoption(prisma, effectiveUserId),
    isOwner ? Promise.resolve([]) : readArea4SurfacePermissionSeedWithFallback(prisma, effectiveUserId),
  ])
  const verifiedDraxtonPermissionSeed = draxtonPermissionSeedMatches(draxtonScope, effectiveUserId, initialPermissions, permissionsAdopted)
  if (draxtonRestricted && !verifiedDraxtonPermissionSeed) return <main role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
    No se pudo verificar tu acceso. Vuelve a cargar la página.
  </main>
  trace('environment-and-access')
  const easyOnly = !draxtonRestricted && profileEnvironment !== null && await isEasyOnlyFinanceUser(Number(session.user.id))
  trace('profile')
  if (!canAccessAdmin && !easyOnly) {
    redirect('/empleado')
  }

  const financeEnvironment = financeContext?.runtime ?? null
  const conciliarEnabled = conciliarContext !== null
  const menuPresentation = resolveSidebarPresentation(financeEnvironment,
    resolveArea4MenuPresentation(menuConfiguration, livePrincipal))
  const initialSidebar = getSidebarInitialModel({
    userRole,
    userRoles,
    easyOnly,
    financeEnvironment,
    conciliarEnabled,
    initialPermissions,
    isArea4Owner: isOwner,
    isViewingAsUser,
    viewingUser,
    menuPresentation,
    permissionsAdopted,
    surfacePermissions,
    payrollAllowed,
    draxtonRestricted,
  })
  // El logo restringido sólo apunta a una hoja de este árbol ya autorizado.
  const restrictedHomePath = draxtonRestricted ? sidebarAuthorizedHomeItems(initialSidebar?.navigation ?? [])[0]?.href : undefined
  const initialMenu = initialSidebar ? (
    <AdminSidebarMenu
      navigation={initialSidebar.navigation}
      user={session.user}
      easyOnly={easyOnly}
      financeEnvironment={financeEnvironment}
      conciliarEnabled={conciliarEnabled}
      restricted={draxtonRestricted}
      homePath={restrictedHomePath}
    />
  ) : <AdminSidebarPlaceholder />
  const stagingHomeEnabled = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'staging'
  const panelReportsEnabled = process.env.VERCEL_ENV === 'preview'

  return (
    <SessionProvider session={session}>
      <ActuationProvider>
        <ImpersonationBanner />
      <DraxtonPageScopeProvider restricted={draxtonRestricted}>
      <RoleProvider
        key={`effective-actor:${session.user.id}`}
        userRole={userRole}
        userRoles={userRoles}
        userId={session.user.id ? parseInt(session.user.id as string) : undefined}
        initialPermissions={initialPermissions ?? undefined}
        initialPermissionsLoaded={initialPermissions !== null}
        skipPermissionLoad={easyOnly}
        isArea4Owner={isOwner}
        permissionsAdopted={permissionsAdopted}
        actingUser={viewingUser ?? undefined}
        initialSurfacePermissions={surfacePermissions}
        initialActingSeedVerified={verifiedDraxtonPermissionSeed && isViewingAsUser}
      >
        <SidebarProvider>
          <div data-admin-shell className="min-h-screen overflow-x-hidden bg-gray-50 text-gray-900">
            <a href="#io-admin-content" className="io-admin-skip-link">Ir al contenido</a>
            <AdminSidebar
              user={session.user}
              easyOnly={easyOnly}
              financeEnvironment={financeEnvironment}
              conciliarEnabled={conciliarEnabled}
              crmImportacionesCerradas={importacionesCrmCerradas()}
              initialMenu={initialMenu}
              initialMenuMode={initialSidebar?.mode ?? 'unavailable'}
              initialPermissionSignature={initialSidebar?.permissionSignature}
              menuPresentation={menuPresentation}
              payrollAllowed={payrollAllowed}
            />
            <div className="min-w-0 lg:pl-64">
              <AdminHeader />
              <main id="io-admin-content" tabIndex={-1} className="min-w-0 px-3 py-4 sm:p-6 lg:p-8">
                <AdminMobileContent>
                {easyOnly ? (panelReportsEnabled ? <PanelReports printedBy={session.user.name || 'Usuario'} payrollAllowed={payrollAllowed}>{children}</PanelReports> : children) : <ProtectedRoute stagingHomeEnabled={stagingHomeEnabled}
                  stagingHomeItems={stagingHomeEnabled ? stagingHomeItems(initialSidebar?.navigation ?? []) : undefined}
                  stagingHomeName={stagingHomeEnabled ? session.user.name ?? 'Usuario' : undefined}>
                  {!draxtonRestricted && process.env.FINANCE_STAGING_SANDBOX === '1' && <PendingTicketsNotice />}
                  {isOwner && m16Staging() && <div className="mb-4 flex justify-end"><Link prefetch={false} href="/admin/preguntale-al-panel" className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600">Pregúntale al panel</Link></div>}
                  {panelReportsEnabled ? <PanelReports printedBy={session.user.name || 'Usuario'} payrollAllowed={payrollAllowed}>{children}</PanelReports> : children}
                </ProtectedRoute>}
                </AdminMobileContent>
              </main>
            </div>
          </div>
        </SidebarProvider>
      </RoleProvider>
      </DraxtonPageScopeProvider>
      </ActuationProvider>
    </SessionProvider>
  )
}
