'use client'

import { type MouseEvent, type ReactNode, useEffect, useRef } from 'react'
import dynamic from 'next/dynamic'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useRole } from './RoleContext'
import { useSidebar } from './AdminSidebarContext'
import { permissionSignature } from './sidebar-access-evaluator'
import { resolveSidebarActiveLink } from './sidebar-active'
import { area4SurfacePermissionSignature } from '@/lib/area4/surface-access-contract'
import type { FinanceEnvironment, SidebarPresentation } from './sidebar-navigation'
import type { AdminSidebarUser } from './server/AdminSidebarMenu'
import { AdminSidebarPlaceholder } from './presentation/AdminSidebarPlaceholder'

// Se conserva esta exportación para los consumidores existentes, aunque la
// cabecera importa AdminSidebarContext directamente y no arrastra navegación.
export { SidebarProvider, SidebarContext } from './AdminSidebarContext'

const InteractiveAdminSidebarMenu = dynamic(
  () => import('./lazy/InteractiveAdminSidebarMenu'),
  {
    ssr: false,
    loading: () => <AdminSidebarPlaceholder />,
  },
)

type InitialMenuMode = 'easy' | 'privileged' | 'seed' | 'unavailable'

interface AdminSidebarProps {
  easyOnly?: boolean
  financeEnvironment?: FinanceEnvironment
  /** Render hint derived by the current server response, never API authority. */
  conciliarEnabled?: boolean
  rentabilidadReadonlyEnabled?: boolean
  /** Puerta de producción calculada en servidor: oculta ISP Gestión. */
  crmImportacionesCerradas?: boolean
  user: AdminSidebarUser
  /** Árbol ya autorizado de la respuesta SSR actual, formado por el layout. */
  initialMenu: ReactNode
  initialMenuMode: InitialMenuMode
  initialPermissionSignature?: string
  /** Sólo presentación; los permisos efectivos se recalculan dentro del menú. */
  menuPresentation?: SidebarPresentation
  orderedEnabled?: boolean
  homePath?: string
}

/**
 * Puerta cliente pequeña. El catálogo, los iconos y los grupos interactivos no
 * se cargan durante la entrada: sólo se solicitan para móvil sin semilla acting
 * verificada, previsualización o tras invalidar/cambiar la foto ACL viva.
 */
export default function AdminSidebar({
  user,
  easyOnly = false,
  financeEnvironment = null,
  conciliarEnabled = false,
  rentabilidadReadonlyEnabled = false,
  crmImportacionesCerradas = false,
  initialMenu,
  initialMenuMode,
  initialPermissionSignature = '',
  menuPresentation = 'historico',
  orderedEnabled = false,
  homePath,
}: AdminSidebarProps) {
  const { isOpen, setIsOpen } = useSidebar()
  const pathname = usePathname()
  const search = useSearchParams()?.toString() || ''
  const router = useRouter()
  const menuRef = useRef<HTMLDivElement>(null)
  const mobileMenuRef = useRef<HTMLDivElement>(null)
  const previousPath = useRef(pathname)
  const previousActiveMenus = useRef(new WeakMap<Element, {
    pathname: string; search: string; anchor: HTMLAnchorElement | null
  }>())
  const {
    isViewingAs,
    isViewingAsUser,
    permisosGranulares,
    surfacePermissions,
    permisosLoaded,
    permisosError,
    hasVerifiedActingSeed,
    permissionsSnapshotPending = false,
    effectiveUserId,
  } = useRole()
  const livePermissionSignature = `${permissionSignature(permisosGranulares)}::${area4SurfacePermissionSignature(surfacePermissions)}`
  // Sólo reutiliza el árbol autorizado de ESTA respuesta, nunca concede un grant.
  const verifiedInitialActingMenu = !permissionsSnapshotPending && hasVerifiedActingSeed && initialMenuMode === 'seed'
    && permisosLoaded && livePermissionSignature === initialPermissionSignature
  const previewSync = useRef({
    wasViewingAs: false,
    wasViewingAsUser: false,
    wasVerifiedActingSeed: false,
    userPreviewReady: true,
    previewUserId: null as number | null,
    restoringInitialActor: false,
    restoreSawUnloaded: false,
    hasInvalidatedSeed: false,
  })

  // La primera semilla acting estricta ya está loaded en SSR: no exige un ciclo
  // artificial. Preview local, cambio de usuario y retorno siguen esperando la
  // lectura viva y nunca reutilizan el árbol del actor o destino anterior.
  if (isViewingAs) {
    if (!previewSync.current.wasViewingAs && !hasVerifiedActingSeed) {
      previewSync.current.hasInvalidatedSeed = true
    }
    if (previewSync.current.wasVerifiedActingSeed && !hasVerifiedActingSeed) {
      previewSync.current.hasInvalidatedSeed = true
      previewSync.current.userPreviewReady = false
      previewSync.current.restoreSawUnloaded = false
    }
    if (isViewingAsUser && (!previewSync.current.wasViewingAsUser || previewSync.current.previewUserId !== effectiveUserId)) {
      if (previewSync.current.wasViewingAsUser && previewSync.current.previewUserId !== effectiveUserId) {
        previewSync.current.hasInvalidatedSeed = true
      }
      previewSync.current.userPreviewReady = hasVerifiedActingSeed && !previewSync.current.hasInvalidatedSeed
      previewSync.current.restoreSawUnloaded = false
      previewSync.current.previewUserId = effectiveUserId
    }
    if (isViewingAsUser && !permisosLoaded) {
      previewSync.current.restoreSawUnloaded = true
    }
    if (isViewingAsUser && previewSync.current.restoreSawUnloaded && permisosLoaded) {
      previewSync.current.userPreviewReady = true
    }
    previewSync.current.wasViewingAs = true
    previewSync.current.wasViewingAsUser = isViewingAsUser
  } else if (previewSync.current.wasViewingAs) {
    previewSync.current.hasInvalidatedSeed = true
    previewSync.current.wasViewingAs = false
    previewSync.current.wasViewingAsUser = false
    previewSync.current.previewUserId = null
    previewSync.current.restoringInitialActor = true
    previewSync.current.restoreSawUnloaded = false
  }
  previewSync.current.wasVerifiedActingSeed = hasVerifiedActingSeed

  if (previewSync.current.restoringInitialActor && !permisosLoaded) {
    previewSync.current.restoreSawUnloaded = true
  }
  if (previewSync.current.restoringInitialActor && previewSync.current.restoreSawUnloaded && permisosLoaded) {
    previewSync.current.restoringInitialActor = false
  }

  const hasLiveSeedChange = ['seed', 'privileged'].includes(initialMenuMode) && livePermissionSignature !== initialPermissionSignature
  const needsLiveMenu = !easyOnly && (
    permissionsSnapshotPending ||
    initialMenuMode === 'unavailable' ||
    (isViewingAs && !verifiedInitialActingMenu) ||
    hasLiveSeedChange ||
    previewSync.current.hasInvalidatedSeed
  )
  // Una previsualización de usuario y cualquier retorno al actor inicial
  // esperan la lectura actual con un placeholder sin enlaces; nunca muestran
  // un árbol anterior ni una inferencia basada en user.role.
  const waitsForLivePermissions = !easyOnly && (
    permissionsSnapshotPending ||
    (needsLiveMenu && !permisosLoaded) ||
    (isViewingAsUser && !previewSync.current.userPreviewReady) ||
    previewSync.current.restoringInitialActor ||
    (hasLiveSeedChange && !permisosLoaded)
  )
  const permissionFailure = !easyOnly && Boolean(permisosError)

  // El HTML sigue usando anclas nativas sin JS. Tras hidratar se conserva la
  // navegación interna de Next sin descargar el catálogo ni precargar destinos.
  const navigateInitialMenu = (event: MouseEvent<HTMLDivElement>, closeMobile = false) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    const target = event.target
    if (!(target instanceof Element)) return
    const anchor = target.closest<HTMLAnchorElement>('[data-admin-sidebar-ssr] a[href]')
    if (!anchor || anchor.target || anchor.hasAttribute('download')) return
    const destination = new URL(anchor.href, window.location.href)
    const ownPage = ['/empleado', '/peticiones', '/empleado/gastos', '/empleado/nominas'].includes(destination.pathname)
    if (destination.origin !== window.location.origin || (!/^\/admin(?:\/|$)/.test(destination.pathname) && !ownPage)) return
    event.preventDefault()
    router.push(destination.pathname + destination.search + destination.hash)
    if (closeMobile) setIsOpen(false)
  }

  useEffect(() => {
    for (const root of [menuRef.current, mobileMenuRef.current]) {
      const menu = root?.querySelector('[data-admin-sidebar-ssr] nav')
      if (!menu) continue
      // Sólo enlaces del nav autorizado: el logo no compite con Inicio/Modo fácil.
      const links = Array.from(menu.querySelectorAll<HTMLAnchorElement>('a[href]'), anchor => ({
        anchor,
        href: anchor.getAttribute('href') || '',
        exact: anchor.getAttribute('data-admin-sidebar-exact') === 'true',
        depth: Number(anchor.getAttribute('data-admin-sidebar-depth') || 0),
      }))
      const selected = resolveSidebarActiveLink(links, pathname, search)
      for (const { anchor } of links) {
        const active = anchor === selected?.anchor
        if (active) anchor.setAttribute('aria-current', 'page')
        else anchor.removeAttribute('aria-current')
        anchor.classList.toggle('bg-orange-50', active)
        anchor.classList.toggle('text-orange-600', active)
        anchor.classList.toggle('text-gray-700', !active)
      }
      const previous = previousActiveMenus.current.get(menu)
      // Estado independiente por DOM: reevaluar misma ruta/selección conserva
      // cierres manuales de details tanto en desktop como en el overlay abierto.
      if (!previous || previous.pathname !== pathname || previous.search !== search ||
        previous.anchor !== (selected?.anchor ?? null)) {
        for (const group of menu.querySelectorAll<HTMLDetailsElement>('details')) group.open = false
        let group = selected?.anchor.closest('details') || null
        while (group && menu.contains(group)) {
          group.open = true
          group = group.parentElement?.closest('details') || null
        }
      }
      previousActiveMenus.current.set(menu, { pathname, search, anchor: selected?.anchor ?? null })
    }
  }, [pathname, search, initialMenu, needsLiveMenu, isOpen, waitsForLivePermissions, permisosError])

  // No cerrar en el primer montaje: la cabecera puede haber procesado un clic
  // mientras este módulo terminaba de hidratar. Sólo una navegación lo cierra.
  useEffect(() => {
    if (previousPath.current !== null && previousPath.current !== pathname) setIsOpen(false)
    previousPath.current = pathname
  }, [pathname, setIsOpen])

  // Bloquear scroll del body y permitir cerrar con Escape en móvil
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false)
    }

    if (isOpen) {
      document.body.style.overflow = 'hidden'
      document.addEventListener('keydown', handleKeyDown)
    } else {
      document.body.style.overflow = ''
    }

    return () => {
      document.body.style.overflow = ''
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, setIsOpen])

  const terminalPermissionError = () => (
    <div role="alert" className="flex grow flex-col gap-y-5 overflow-y-auto bg-white px-6 pb-4">
      <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
        No se pudo verificar tu acceso. Vuelve a cargar la página.
      </p>
    </div>
  )
  const interactiveMenu = (onNavigate?: () => void) => {
    if (permissionFailure) return terminalPermissionError()
    if (waitsForLivePermissions) return <AdminSidebarPlaceholder />
    return (
      <InteractiveAdminSidebarMenu
        user={user}
        easyOnly={easyOnly}
        financeEnvironment={financeEnvironment}
        conciliarEnabled={conciliarEnabled}
        rentabilidadReadonlyEnabled={rentabilidadReadonlyEnabled}
        crmImportacionesCerradas={crmImportacionesCerradas}
        menuPresentation={menuPresentation}
        orderedEnabled={orderedEnabled}
        homePath={homePath}
        onNavigate={onNavigate}
      />
    )
  }

  return (
    <>
      {/* El árbol SSR permanece visible y navegable sin descargar el menú pesado. */}
      <div ref={menuRef} onClick={navigateInitialMenu} className="hidden lg:fixed lg:inset-y-0 lg:z-50 lg:flex lg:w-64 lg:flex-col">
        <div className="flex grow flex-col overflow-y-auto border-r border-gray-200">
          {permissionFailure ? terminalPermissionError() : needsLiveMenu ? interactiveMenu() : initialMenu}
        </div>
      </div>

      {/* Semilla acting verificada: el MISMO initialMenu, sin catálogo adicional. */}
      {isOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navegación del panel">
          <button
            type="button"
            aria-label="Cerrar menú"
            className="fixed inset-0 cursor-default bg-gray-950/70 backdrop-blur-[2px]"
            onClick={() => setIsOpen(false)}
          />

          <div className="fixed inset-0 flex">
            <div ref={mobileMenuRef} onClick={event => navigateInitialMenu(event, true)} className="relative flex w-[min(88vw,22rem)] flex-none overflow-y-auto shadow-2xl">
              <div className="absolute left-full top-0 flex w-12 justify-center pt-3">
                <button
                  type="button"
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-gray-950/40 text-2xl leading-none text-white backdrop-blur active:scale-95"
                  onClick={() => setIsOpen(false)}
                >
                  <span className="sr-only">Cerrar menú</span>
                  <span aria-hidden="true">×</span>
                </button>
              </div>

              {permissionFailure ? terminalPermissionError() : verifiedInitialActingMenu && !needsLiveMenu ? initialMenu : interactiveMenu(() => setIsOpen(false))}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
