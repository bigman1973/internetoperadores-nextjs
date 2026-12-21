'use client'

import { createContext, useContext, useState, useCallback, useEffect } from 'react'
import { grantAllowsArea4Capability, isArea4OwnerOnlyArea, area4FinanceModuleAllows, type Area4Capability } from '@/lib/area4/policy'
import { area4CodeIsBaseline, area4RegisteredSurface } from '@/lib/area4/section-registry'
import { draxtonPageAllows, DRAXTON_PAGE_SURFACES } from '@/lib/area4/draxton-page-contract'
import { useDraxtonPageScope } from './DraxtonPageScope'
import { area4CodeSeedAllows, area4SurfaceSeedAllows, type Area4SurfacePermissionSeed } from '@/lib/area4/surface-access-contract'
import {
  decideAdminPermissionSeedLoad,
  type AdminPermissionSsrSeed,
} from '@/lib/admin-permissions-ssr-contract'
import {
  hasAccess as evaluateSidebarAccess,
  type AdminSidebarPermission,
  type AdminSidebarPreviewUser,
} from './sidebar-access-evaluator'

// Roles disponibles en el sistema
export const ROLES_DISPONIBLES = [
  { id: 'SUPER_ADMIN', label: 'Super Admin', color: 'bg-red-100 text-red-800' },
  { id: 'GERENTE', label: 'Gerente', color: 'bg-purple-100 text-purple-800' },
  { id: 'MARKETING', label: 'Marketing', color: 'bg-pink-100 text-pink-800' },
  { id: 'VENTAS', label: 'Ventas', color: 'bg-blue-100 text-blue-800' },
  { id: 'CONTABILIDAD', label: 'Contabilidad', color: 'bg-green-100 text-green-800' },
  { id: 'RRHH', label: 'RRHH', color: 'bg-yellow-100 text-yellow-800' },
  { id: 'VISOR', label: 'Visor', color: 'bg-gray-100 text-gray-800' },
] as const

export type RolId = typeof ROLES_DISPONIBLES[number]['id']

// Se mantienen estas exportaciones de política para los consumidores existentes.
export { PERMISOS_POR_ROL, SECCIONES_SUPER_ADMIN_ONLY } from './sidebar-access-evaluator'

// Interfaz de permisos granulares
interface PermisoGranular extends AdminSidebarPermission {
  areaId?: string
}

interface UsuarioSimulado extends AdminSidebarPreviewUser {}

interface RoleContextType {
  activeRole: RolId | null
  isViewingAs: boolean
  isViewingAsUser: boolean
  viewingUser: UsuarioSimulado | null
  realRole: string
  realRoles: string[]
  isSuperAdmin: boolean
  isArea4Owner: boolean
  setViewAsRole: (role: RolId | null) => void
  setViewAsUser: (user: UsuarioSimulado | null) => void
  hasAccess: (section: string) => boolean
  hasSurfaceAccess: (href: string) => boolean
  hasAreaAccess: (codigoArea: string, tipo?: Area4Capability) => boolean
  effectiveRole: RolId
  permisosGranulares: PermisoGranular[]
  surfacePermissions: readonly Area4SurfacePermissionSeed[]
  effectiveUserId: number | null
  tienePermisosGranulares: boolean
  permisosLoaded: boolean
}

const RoleContext = createContext<RoleContextType>({
  activeRole: null,
  isViewingAs: false,
  isViewingAsUser: false,
  viewingUser: null,
  realRole: '',
  realRoles: [],
  isSuperAdmin: false,
  isArea4Owner: false,
  setViewAsRole: () => {},
  setViewAsUser: () => {},
  hasAccess: () => false,
  hasSurfaceAccess: () => false,
  hasAreaAccess: () => false,
  effectiveRole: 'VISOR',
  permisosGranulares: [],
  surfacePermissions: [],
  effectiveUserId: null,
  tienePermisosGranulares: false,
  permisosLoaded: false,
})

export function RoleProvider({
  children,
  userRole,
  userRoles,
  isArea4Owner,
  userId,
  initialPermissions,
  initialPermissionsLoaded,
  skipPermissionLoad,
  permissionsAdopted,
  actingUser,
  initialSurfacePermissions,
}: {
  children: React.ReactNode
  userRole: string
  userRoles: string[]
  /** Identidad efectiva resuelta en servidor; nunca se infiere del JWT en cliente. */
  isArea4Owner: boolean
  userId?: number
  /** Foto serializada sólo para el actor efectivo de la respuesta SSR actual. */
  initialPermissions?: readonly AdminPermissionSsrSeed[]
  initialPermissionsLoaded?: boolean
  /** MODO_FACIL_ONLY no monta ProtectedRoute y no debe competir con un GET inútil. */
  skipPermissionLoad?: boolean
  /** Marcador vivo: cero grants adoptados nunca activa compatibilidad legacy. */
  permissionsAdopted?: boolean
  /** Destino efectivo resuelto por el servidor, nunca el actor original. */
  actingUser?: UsuarioSimulado
  /** Solo superficies nuevas con consentimiento vivo del actor efectivo. */
  initialSurfacePermissions?: readonly Area4SurfacePermissionSeed[]
}) {
  const draxtonRestricted = useDraxtonPageScope()
  const [viewAsRole, setViewAsRoleState] = useState<RolId | null>(null)
  const [viewingUser, setViewingUser] = useState<UsuarioSimulado | null>(null)
  const [permisosGranulares, setPermisosGranulares] = useState<PermisoGranular[]>(() =>
    (initialPermissions || []).map(permission => ({ ...permission })),
  )
  const [permisosLoaded, setPermisosLoaded] = useState(initialPermissionsLoaded === true)
  const [adopted, setAdopted] = useState(permissionsAdopted === true)
  const [surfacePermissions, setSurfacePermissions] = useState<readonly Area4SurfacePermissionSeed[]>(initialSurfacePermissions || [])
  // Una previsualización es local y no cambia la sesión. Tras usarla no se puede
  // restaurar una ACL serializada al hidratar: incluso al volver al actor inicial
  // se consulta de nuevo la API, que vuelve a validar la sesión.
  const [initialSeedInvalidated, setInitialSeedInvalidated] = useState(false)

  const isSuperAdmin = userRole === 'SUPER_ADMIN'
  const effectiveViewingUser = actingUser || (isArea4Owner ? viewingUser : null)
  const isViewingAsUser = effectiveViewingUser !== null
  const isViewingAs = Boolean(actingUser) || (isArea4Owner && (viewAsRole !== null || viewingUser !== null))

  const effectiveRole: RolId = isViewingAsUser
    ? (effectiveViewingUser!.rol as RolId)
    : (viewAsRole ? viewAsRole : (userRole as RolId))

  const effectiveUserId = isViewingAsUser ? effectiveViewingUser!.id : (userId || null)
  // Gerente necesita leer su ACL: también puede tener denegaciones explícitas.
  const isPrivilegedRealRole = !isViewingAs && isArea4Owner

  // Una ACL negativa o adoptada vacía sigue siendo una política explícita.
  const tienePermisosGranulares = adopted || permisosGranulares.length > 0

  // Cargar permisos granulares del usuario efectivo. La foto SSR sólo evita el
  // GET inicial del mismo actor, no concede permisos a una API ni sobrevive a
  // una previsualización local.
  useEffect(() => {
    const mode = decideAdminPermissionSeedLoad({
      // userId ya existía en el contrato del provider; identifica al actor
      // inicial de esta respuesta sin exponer un identificador adicional.
      actorId: userId,
      effectiveUserId,
      initialPermissionsLoaded,
      skipPermissionLoad,
      isPrivilegedRealRole,
      isViewingAs,
      initialSeedInvalidated,
    })

    if (mode === 'idle') return

    if (mode === 'seed' || mode === 'skip' || mode === 'privileged') {
      if (permissionsAdopted !== undefined) setAdopted(permissionsAdopted)
      setPermisosGranulares(mode === 'seed' ? (initialPermissions || []).map(permission => ({ ...permission })) : [])
      setSurfacePermissions(mode === 'seed' ? initialSurfacePermissions || [] : [])
      setPermisosLoaded(true)
      return
    }

    const uid = effectiveUserId
    if (!uid) return
    const controller = new AbortController()
    let current = true
    setPermisosGranulares([])
    setSurfacePermissions([])
    setAdopted(false)
    setPermisosLoaded(false)
    fetch(`/api/admin/permisos?action=usuario&usuarioId=${uid}`, { signal: controller.signal, cache: 'no-store' })
      .then(res => {
        if (!res.ok) throw new Error('No se pudo verificar tu acceso')
        return res.json()
      })
      .then(data => {
        if (!current) return
        if (Array.isArray(data.permisos)) {
          setAdopted(data.permisosArea4Vivos === true)
          setSurfacePermissions(Array.isArray(data.surfacePermissions) ? data.surfacePermissions : [])
          setPermisosGranulares(data.permisos.map((p: any) => ({
            areaId: p.areaId,
            codigo: p.area.codigo,
            lectura: p.lectura,
            escritura: p.escritura,
            confirmar: p.confirmar === true,
            exportar: p.exportar === true,
          })))
        } else {
          throw new Error('La respuesta no incluye permisos verificables')
        }
        setPermisosLoaded(true)
      })
      .catch(err => {
        if (!current || controller.signal.aborted) return
        console.error('Error cargando permisos granulares:', err)
        setPermisosLoaded(false)
      })
    return () => {
      current = false
      controller.abort()
    }
  }, [effectiveUserId, initialPermissions, initialPermissionsLoaded, initialSeedInvalidated, isPrivilegedRealRole, isViewingAs, skipPermissionLoad, userId, permissionsAdopted, initialSurfacePermissions])

  const setViewAsRole = useCallback((role: RolId | null) => {
    if (role !== null) setInitialSeedInvalidated(true)
    setViewAsRoleState(role)
  }, [])

  const setViewAsUser = useCallback((user: UsuarioSimulado | null) => {
    if (user) setInitialSeedInvalidated(true)
    setViewingUser(user)
    if (user) {
      setViewAsRoleState(null)
    }
  }, [])

  const hasAccess = useCallback((section: string) => (permisosLoaded || (isArea4Owner && !isViewingAs)) && evaluateSidebarAccess({
    section,
    effectiveRole,
    isSuperAdmin,
    isArea4Owner,
    isViewingAs,
    isViewingAsUser,
    viewAsRole,
    userRoles,
    viewingUser: effectiveViewingUser,
    permisosGranulares,
    tienePermisosGranulares,
    permissionsAdopted: adopted,
    surfacePermissions,
  }), [effectiveRole, isSuperAdmin, isArea4Owner, isViewingAs, isViewingAsUser, viewAsRole, userRoles, effectiveViewingUser, permisosGranulares, tienePermisosGranulares, permisosLoaded, adopted, surfacePermissions])

  const hasSurfaceAccess = useCallback((href: string) => {
    if (draxtonRestricted && (!draxtonPageAllows(href)
      || Boolean(actingUser) && !DRAXTON_PAGE_SURFACES.some(surface => surface.path === href.split('?')[0]))) return false
    const match = area4RegisteredSurface(href.split('?')[0], 'page')
    if (!match) return false
    if (isArea4Owner && !isViewingAs) return true
    if (match.baseline) return true
    if (!permisosLoaded || !adopted || (viewAsRole !== null && !isViewingAsUser)) return false
    return area4SurfaceSeedAllows(surfacePermissions, href)
      && permisosGranulares.some(p => p.codigo === match.section.areaCode && p.lectura)
  }, [isArea4Owner, isViewingAs, permisosLoaded, adopted, viewAsRole, isViewingAsUser, surfacePermissions, permisosGranulares, draxtonRestricted, actingUser])

  // Verificación granular por código de área
  const hasAreaAccess = useCallback((codigoArea: string, tipo: Area4Capability = 'lectura') => {
    const moduleRoles = isViewingAsUser ? effectiveViewingUser?.roles || [] : isViewingAs ? [] : userRoles
    if (!area4FinanceModuleAllows({ principal: { id: effectiveUserId || 0, activo: true, rol: effectiveRole, roles: moduleRoles },
      codigoArea, capability: tipo, isImpersonating: isViewingAs })) return false
    if (isArea4Owner && !isViewingAs) return true
    if (isArea4OwnerOnlyArea(codigoArea)) return false
    if (!permisosLoaded) return false
    if (!area4CodeIsBaseline(codigoArea)) {
      if (viewAsRole !== null && !isViewingAsUser) return false
      return adopted && area4CodeSeedAllows(surfacePermissions, codigoArea, tipo)
        && permisosGranulares.some(p => p.codigo === codigoArea && p.lectura && p[tipo] === true)
    }
    if (!hasAccess(codigoArea)) return false
    if (tipo === 'lectura') return true
    const matches = permisosGranulares.filter(p => codigoArea === p.codigo || codigoArea.startsWith(`${p.codigo}.`))
    if (effectiveRole === 'GERENTE' && !adopted && matches.length === 0) return true
    // Un hijo sólo abre su enlace; nunca concede datos ni edición del padre.
    return grantAllowsArea4Capability(permisosGranulares, codigoArea, tipo)
  }, [isArea4Owner, isViewingAs, effectiveRole, permisosLoaded, permisosGranulares, hasAccess, isViewingAsUser, effectiveViewingUser, userRoles, effectiveUserId, adopted, surfacePermissions, viewAsRole])

  return (
    <RoleContext.Provider value={{
      activeRole: viewAsRole,
      isViewingAs,
      isViewingAsUser,
      viewingUser: effectiveViewingUser,
      realRole: userRole,
      realRoles: userRoles,
      isSuperAdmin,
      isArea4Owner,
      setViewAsRole,
      setViewAsUser,
      hasAccess,
      hasSurfaceAccess,
      hasAreaAccess,
      effectiveRole,
      permisosGranulares,
      surfacePermissions,
      effectiveUserId,
      tienePermisosGranulares,
      permisosLoaded,
    }}>
      {children}
    </RoleContext.Provider>
  )
}

export function useRole() {
  return useContext(RoleContext)
}
