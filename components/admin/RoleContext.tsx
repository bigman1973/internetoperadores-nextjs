'use client'

import { createContext, useContext, useState, useCallback, useEffect } from 'react'
import { grantAllowsArea4Capability, isArea4OwnerOnlyArea, area4FinanceModuleAllows, type Area4Capability } from '@/lib/area4/policy'
import { area4CodeIsBaseline, area4RegisteredSurface } from '@/lib/area4/section-registry'
import { draxtonPageAllows } from '@/lib/area4/draxton-page-contract'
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
  permisosError: string | null
  /** Señal de presentación de la semilla SSR estricta existente; no autoridad. */
  hasVerifiedActingSeed: boolean
  /** Sólo presentación: la foto anterior no pertenece al scope del render actual. */
  permissionsSnapshotPending?: boolean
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
  permisosError: null,
  hasVerifiedActingSeed: false,
  permissionsSnapshotPending: false,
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
  initialActingSeedVerified = false,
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
  /** Sólo presentación: el layout cotejó la foto con el scope vivo de esta respuesta. */
  initialActingSeedVerified?: boolean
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
  const [permisosError, setPermisosError] = useState<string | null>(null)

  // Se añade después del estado existente para no cambiar sus posiciones.
  const [permissionGeneration, setPermissionGeneration] = useState(0)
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

  // Incluye la foto SSR: otro scope del mismo UID tampoco reutiliza su ACL.
  const permissionSnapshotKey = JSON.stringify([
    userId, effectiveUserId, userRole, userRoles, isArea4Owner, viewAsRole,
    effectiveViewingUser && [effectiveViewingUser.id, effectiveViewingUser.rol, effectiveViewingUser.roles],
    Boolean(actingUser), initialPermissionsLoaded, permissionsAdopted, skipPermissionLoad,
    initialActingSeedVerified, draxtonRestricted, initialSeedInvalidated, permissionGeneration,
    (initialPermissions || []).map(p => [p.codigo, p.lectura, p.escritura, p.confirmar, p.exportar]),
    (initialSurfacePermissions || []).map(p => [p.id, p.descriptor, p.actions]),
  ])

  // Una ACL negativa o adoptada vacía sigue siendo una política explícita.
  const tienePermisosGranulares = adopted || permisosGranulares.length > 0
  // The layout validated the real acting target for this same SSR response.
  // Local previews still invalidate it; this seed never authorizes an API.
  const reusableDraxtonActingSeed = initialActingSeedVerified && draxtonRestricted && Boolean(actingUser)
    && userId === effectiveUserId && initialPermissionsLoaded === true
    && !initialSeedInvalidated
  const [permissionSnapshot, setPermissionSnapshot] = useState<string | null>(() =>
    !isViewingAs || reusableDraxtonActingSeed ? permissionSnapshotKey : null,
  )
  const permissionsSnapshotCurrent = permissionSnapshot === permissionSnapshotKey

  // Cargar permisos granulares del usuario efectivo. La foto SSR sólo evita el
  // GET inicial del mismo actor, no concede permisos a una API ni sobrevive a
  // una previsualización local.
  useEffect(() => {
    const snapshotKey = permissionSnapshotKey
    const mode = decideAdminPermissionSeedLoad({
      // userId ya existía en el contrato del provider; identifica al actor
      // inicial de esta respuesta sin exponer un identificador adicional.
      actorId: userId,
      effectiveUserId,
      initialPermissionsLoaded,
      skipPermissionLoad,
      isPrivilegedRealRole,
      isViewingAs: isViewingAs && !reusableDraxtonActingSeed,
      initialSeedInvalidated,
    })

    if (mode === 'idle') {
      setPermisosGranulares([]); setSurfacePermissions([])
      setPermisosLoaded(false)
      setPermisosError('No se pudo verificar tu acceso. Vuelve a cargar la página.')
      setPermissionSnapshot(snapshotKey)
      return
    }

    if (mode === 'seed' || mode === 'skip' || mode === 'privileged') {
      setPermisosError(null)
      if (permissionsAdopted !== undefined) setAdopted(permissionsAdopted)
      setPermisosGranulares(mode === 'seed' ? (initialPermissions || []).map(permission => ({ ...permission })) : [])
      setSurfacePermissions(mode === 'seed' ? initialSurfacePermissions || [] : [])
      setPermisosLoaded(true)
      setPermissionSnapshot(snapshotKey)
      return
    }

    const uid = effectiveUserId
    if (!uid) return
    const controller = new AbortController()
    let current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    setPermisosError(null)
    setPermisosGranulares([])
    setSurfacePermissions([])
    setAdopted(false)
    setPermisosLoaded(false)
    const pending = fetch(`/api/admin/permisos?action=usuario&usuarioId=${uid}`, { signal: controller.signal, cache: 'no-store' })
      .then(res => {
        if (!res.ok) throw new Error('No se pudo verificar tu acceso')
        return res.json()
      })
    Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('No se pudo verificar tu acceso'))
          controller.abort()
        }, 15_000)
      }),
    ])
      .then(data => {
        if (!current) return
        const isObject = (value: unknown) => value !== null && typeof value === 'object'
          && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
        const validPermission = (value: any) => isObject(value)
          && typeof value.areaId === 'string' && value.areaId.trim().length > 0
          && isObject(value.area) && typeof value.area.codigo === 'string' && value.area.codigo.trim().length > 0
          && ['lectura', 'escritura', 'confirmar', 'exportar'].every(key => typeof value[key] === 'boolean')
        const validSurface = (value: any) => isObject(value)
          && typeof value.id === 'string' && typeof value.descriptor === 'string' && typeof value.actions === 'string'
        // A missing/invalid adoption marker is never evidence of legacy access.
        // Validate the complete response before changing any permission state.
        if (!isObject(data) || !Array.isArray(data.permisos) || typeof data.permisosArea4Vivos !== 'boolean'
          || !Array.isArray(data.surfacePermissions) || !data.permisos.every(validPermission)
          || !data.surfacePermissions.every(validSurface)) {
          throw new Error('La respuesta no incluye permisos verificables')
        }
        setAdopted(data.permisosArea4Vivos)
        setSurfacePermissions(data.surfacePermissions)
        setPermisosGranulares(data.permisos.map((p: any) => ({
          areaId: p.areaId,
          codigo: p.area.codigo,
          lectura: p.lectura,
          escritura: p.escritura,
          confirmar: p.confirmar,
          exportar: p.exportar,
        })))
        setPermisosLoaded(true)
        setPermissionSnapshot(snapshotKey)
      })
      .catch(() => {
        if (!current) return
        setPermisosGranulares([]); setSurfacePermissions([])
        setPermisosLoaded(false)
        setPermisosError('No se pudo verificar tu acceso. Vuelve a cargar la página.')
        setPermissionSnapshot(snapshotKey)
      })
      .finally(() => { if (timer !== undefined) clearTimeout(timer) })
    return () => {
      current = false
      if (timer !== undefined) clearTimeout(timer)
      controller.abort()
    }
  }, [effectiveUserId, initialPermissions, initialPermissionsLoaded, initialSeedInvalidated, isPrivilegedRealRole, isViewingAs, skipPermissionLoad, userId, permissionsAdopted, initialSurfacePermissions, reusableDraxtonActingSeed, permissionSnapshotKey])

  const setViewAsRole = useCallback((role: RolId | null) => {
    setPermissionGeneration(generation => generation + 1)
    if (role !== null) setInitialSeedInvalidated(true)
    setViewAsRoleState(role)
  }, [])

  const setViewAsUser = useCallback((user: UsuarioSimulado | null) => {
    setPermissionGeneration(generation => generation + 1)
    if (user) setInitialSeedInvalidated(true)
    setViewingUser(user)
    if (user) {
      setViewAsRoleState(null)
    }
  }, [])

  const hasAccess = useCallback((section: string) => permissionsSnapshotCurrent && (permisosLoaded || (isArea4Owner && !isViewingAs)) && evaluateSidebarAccess({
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
  }), [permissionsSnapshotCurrent, effectiveRole, isSuperAdmin, isArea4Owner, isViewingAs, isViewingAsUser, viewAsRole, userRoles, effectiveViewingUser, permisosGranulares, tienePermisosGranulares, permisosLoaded, adopted, surfacePermissions])

  const hasSurfaceAccess = useCallback((href: string) => {
    if (!permissionsSnapshotCurrent) return false
    if (draxtonRestricted && !draxtonPageAllows(href)) return false
    const match = area4RegisteredSurface(href.split('?')[0], 'page')
    if (!match) return false
    if (isArea4Owner && !isViewingAs) return true
    if (match.baseline) return true
    if (!permisosLoaded || !adopted || (viewAsRole !== null && !isViewingAsUser)) return false
    return area4SurfaceSeedAllows(surfacePermissions, href)
      && permisosGranulares.some(p => p.codigo === match.section.areaCode && p.lectura)
  }, [permissionsSnapshotCurrent, isArea4Owner, isViewingAs, permisosLoaded, adopted, viewAsRole, isViewingAsUser, surfacePermissions, permisosGranulares, draxtonRestricted])

  // Verificación granular por código de área
  const hasAreaAccess = useCallback((codigoArea: string, tipo: Area4Capability = 'lectura') => {
    if (!permissionsSnapshotCurrent) return false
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
  }, [permissionsSnapshotCurrent, isArea4Owner, isViewingAs, effectiveRole, permisosLoaded, permisosGranulares, hasAccess, isViewingAsUser, effectiveViewingUser, userRoles, effectiveUserId, adopted, surfacePermissions, viewAsRole])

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
      permisosGranulares: permissionsSnapshotCurrent ? permisosGranulares : [],
      surfacePermissions: permissionsSnapshotCurrent ? surfacePermissions : [],
      effectiveUserId,
      tienePermisosGranulares: permissionsSnapshotCurrent && tienePermisosGranulares,
      permisosLoaded: permissionsSnapshotCurrent && permisosLoaded,
      permisosError: permissionsSnapshotCurrent ? permisosError : null,
      hasVerifiedActingSeed: permissionsSnapshotCurrent && reusableDraxtonActingSeed,
      permissionsSnapshotPending: !permissionsSnapshotCurrent,
    }}>
      {children}
    </RoleContext.Provider>
  )
}

export function useRole() {
  return useContext(RoleContext)
}
