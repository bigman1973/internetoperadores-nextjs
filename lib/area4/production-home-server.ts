import type { Session } from 'next-auth'
import { evaluateArea4Capability, isArea4Owner, type Area4Principal, type Area4Grant } from './policy'
import { area4SurfaceSeedAllows } from './surface-access-contract'
import { resolveArea4MenuPresentation } from './menu-presentation'
import type { DraxtonPageScope } from './draxton-page-server'
import { productionPresentationEnabled, type ProductionPresentationEnvironment } from './production-presentation'
import { rentabilidadReadonlyMenuDisponible } from '../produccion-disponibilidad'
import { importacionesCrmCerradas } from '../area1-puertas-produccion'
import { hasAccess } from '../../components/admin/sidebar-access-evaluator'
import {
  filterAuthorizedSidebarNavigation, filterDraxtonSidebarNavigation, sidebarAuthorizedHomeItems,
  type SidebarNavigationEntry,
} from '../../components/admin/sidebar-navigation'

export type ProductionHomeItem = Readonly<{ name: string; href: string }>
export type ProductionHomeDecision =
  | Readonly<{ kind: 'legacy' | 'dashboard' | 'denied' }>
  | Readonly<{ kind: 'home'; items: readonly ProductionHomeItem[]; homePath: '/admin' }>
  | Readonly<{ kind: 'redirect'; path: string; items: readonly ProductionHomeItem[] }>

/** No Dashboard model or business readers exist in this decision. */
export function decideProductionHome(input: {
  enabled: boolean; principal: Area4Principal | null; grants: readonly Area4Grant[] | null;
  permissionsAdopted: boolean | null; rootAvailable: boolean;
  navigation: readonly SidebarNavigationEntry[]; scope: DraxtonPageScope | null;
  isActing?: boolean
}): ProductionHomeDecision {
  if (input.scope && !input.scope.valid) return { kind: 'denied' }
  if (!input.enabled && !input.scope) return { kind: 'legacy' }
  if (!input.principal?.activo || input.grants === null || input.permissionsAdopted === null
    || (input.scope && input.scope.userId !== input.principal.id)) return { kind: 'denied' }
  const navigation = filterDraxtonSidebarNavigation(input.navigation, input.scope !== null, input.isActing)
  const items = sidebarAuthorizedHomeItems(navigation)
  if (input.scope && input.isActing) return { kind: 'denied' } // root is not one of the four acting GET pages
  if (input.scope) return items.length ? { kind: 'redirect', path: items[0].href, items } : { kind: 'denied' }
  const rootAllowed = input.rootAvailable && evaluateArea4Capability({
    principal: input.principal, grants: input.grants, codigoArea: 'admin', capability: 'lectura',
    permissionsAdopted: input.permissionsAdopted, isImpersonating: input.isActing,
  })
  return rootAllowed ? { kind: 'dashboard' } : { kind: 'home', items, homePath: '/admin' }
}

export type ProductionHomeDatabase = Parameters<typeof import('./live-admin').resolveLiveAdminPrincipal>[0]
  & Parameters<typeof import('./surface-access').readArea4SurfacePermissionSeed>[0]
  & Parameters<typeof import('./menu-presentation').readArea4MenuConfiguration>[0]
  & Parameters<typeof import('./draxton-page-server').readDraxtonPageScope>[0]

/** Only the verified EFFECTIVE session ID is used. Errors never fall back to Dashboard. */
export async function readProductionHomeForSession(
  database: ProductionHomeDatabase, session: Session, origin: string,
  env: ProductionPresentationEnvironment = process.env,
): Promise<ProductionHomeDecision> {
  try {
    if (!session?.user || session.user.userType !== 'admin') return { kind: 'denied' }
    const [{ resolveLiveAdminPrincipal, readLiveArea4Adoption }, { readAdminPermissionsSsr },
      { readArea4SurfacePermissionSeed }, { readArea4MenuConfiguration }, { readDraxtonPageScope }] = await Promise.all([
      import('./live-admin'), import('../admin-permissions-ssr'), import('./surface-access'),
      import('./menu-presentation'), import('./draxton-page-server'),
    ])
    const userId = Number(session.user.id)
    const principal = await resolveLiveAdminPrincipal(database, userId)
    if (!principal) return { kind: 'denied' }
    const scope = await readDraxtonPageScope(database, userId)
    if (scope && !scope.valid) return { kind: 'denied' }
    const enabled = productionPresentationEnabled(origin, env)
    if (!enabled && !scope) return { kind: 'legacy' }
    const isActing = Boolean(session.impersonation)
    const isOwner = !isActing && isArea4Owner(principal, env)
    const [grants, permissionsAdopted, surfacePermissions, rootArea, configuration] = await Promise.all([
      readAdminPermissionsSsr(database, userId), readLiveArea4Adoption(database, userId),
      isOwner ? Promise.resolve([]) : readArea4SurfacePermissionSeed(database, userId),
      database.permisoArea.findUnique({ where: { codigo: 'admin' }, select: { activo: true } }),
      readArea4MenuConfiguration(database),
    ])
    if (grants === null) return { kind: 'denied' }
    // These are the ORIGINAL Main availability readers; presentation does not expand Finance.
    const [{ getFinanceEasyRuntimeContext, getFinanceEasyProfileRuntime }, { getConciliarRuntimeContext }] = await Promise.all([
      import('../finanzas/prototype-staging'), import('../finanzas/conciliar-runtime'),
    ])
    const [financeContext, profileEnvironment, conciliarContext] = await Promise.all([
      getFinanceEasyRuntimeContext(), getFinanceEasyProfileRuntime(), getConciliarRuntimeContext(),
    ])
    const financeEnvironment = financeContext?.runtime ?? null
    const rentabilidadReadonlyEnabled = rentabilidadReadonlyMenuDisponible(financeEnvironment ?? profileEnvironment, env)
    const userRoles = [...(principal.roles || [])]
    const viewingUser = isActing ? { id: principal.id, nombre: '', email: scope?.email || '', rol: principal.rol, roles: userRoles } : null
    const navigation = filterAuthorizedSidebarNavigation(financeEnvironment, section => hasAccess({
      section, effectiveRole: principal.rol, isSuperAdmin: principal.rol === 'SUPER_ADMIN', isArea4Owner: isOwner,
      isViewingAs: false, isViewingAsUser: isActing, viewAsRole: null, userRoles, viewingUser,
      permisosGranulares: grants, tienePermisosGranulares: permissionsAdopted || grants.length > 0,
      permissionsAdopted, surfacePermissions,
    }), conciliarContext !== null, enabled ? 'ordenado' : resolveArea4MenuPresentation(configuration, principal),
    href => isOwner || area4SurfaceSeedAllows(surfacePermissions, href), rentabilidadReadonlyEnabled,
    { orderedEnabled: enabled, isActing, crmImportacionesCerradas: importacionesCrmCerradas() })
    return decideProductionHome({ enabled, principal, grants, permissionsAdopted, rootAvailable: rootArea?.activo === true,
      navigation, scope, isActing })
  } catch { return { kind: 'denied' } }
}
