'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useRole } from '../RoleContext'
import { AdminSidebarChevron, AdminSidebarIcon } from '../presentation/AdminSidebarIcon'
import {
  filterAuthorizedSidebarNavigation,
  filterDraxtonSidebarNavigation,
  sidebarAuthorizedHomeItems,
  getEasyOnlySidebarNavigation,
  isSidebarNavigationGroup,
  resolveSidebarActiveNavigation,
  type FinanceEnvironment,
  type SidebarPresentation,
  type SidebarNavigationGroup,
  type SidebarNavigationItem,
} from '../sidebar-navigation'
import type { AdminSidebarUser } from '../server/AdminSidebarMenu'
import { area4PayrollSurface } from '@/lib/area4/payroll-access'
import { useDraxtonPageScope } from '../DraxtonPageScope'

interface InteractiveAdminSidebarMenuProps {
  user: AdminSidebarUser
  easyOnly?: boolean
  financeEnvironment?: FinanceEnvironment
  /** Presentation seed from the server; cannot authorize routes or writes. */
  conciliarEnabled?: boolean
  crmImportacionesCerradas?: boolean
  menuPresentation?: SidebarPresentation
  onNavigate?: () => void
  payrollAllowed?: boolean
}

export default function InteractiveAdminSidebarMenu({
  user,
  easyOnly = false,
  financeEnvironment = null,
  conciliarEnabled = false,
  crmImportacionesCerradas = false,
  menuPresentation = 'historico',
  onNavigate,
  payrollAllowed = false,
}: InteractiveAdminSidebarMenuProps) {
  const pathname = usePathname()
  const search = useSearchParams()?.toString() || ''
  const [openGroups, setOpenGroups] = useState<string[]>([])
  const { hasAccess, hasSurfaceAccess, effectiveRole, isViewingAs } = useRole()
  const draxtonRestricted = useDraxtonPageScope()
  const easyHome = conciliarEnabled ? '/admin/finanzas/conciliar' : '/admin/finanzas/modo-facil'
  const visibleNavigation = useMemo(() => (
    easyOnly
      ? []
      : filterDraxtonSidebarNavigation(filterAuthorizedSidebarNavigation(financeEnvironment, hasAccess, conciliarEnabled, menuPresentation,
        href => (!area4PayrollSurface(href) || payrollAllowed && !isViewingAs) && hasSurfaceAccess(href), { crmImportacionesCerradas, isActing: isViewingAs && !draxtonRestricted }), draxtonRestricted, isViewingAs)
  ), [easyOnly, financeEnvironment, conciliarEnabled, crmImportacionesCerradas, menuPresentation, hasAccess, hasSurfaceAccess, payrollAllowed, isViewingAs, draxtonRestricted])

  const easyNavigation = useMemo(() => getEasyOnlySidebarNavigation(financeEnvironment, conciliarEnabled),
    [financeEnvironment, conciliarEnabled])
  const navigation = easyOnly ? easyNavigation : visibleNavigation
  const restrictedHomePath = draxtonRestricted ? sidebarAuthorizedHomeItems(navigation)[0]?.href : undefined
  const activeNavigation = useMemo(() => resolveSidebarActiveNavigation(navigation, pathname, search),
    [navigation, pathname, search])

  // Auto-abrir solo los contenedores del enlace más específico del árbol visible.
  useEffect(() => {
    const activeGroups = activeNavigation.openGroups
    if (menuPresentation === 'ordenado' && !draxtonRestricted) {
      setOpenGroups(activeGroups)
      return
    }
    setOpenGroups(prev => activeGroups.some(name => !prev.includes(name))
      ? [...new Set([...prev, ...activeGroups])] : prev)
    // A manual collapse stays closed until the route or authorized tree changes.
  }, [activeNavigation, menuPresentation, draxtonRestricted])

  const toggleGroup = (name: string) => {
    setOpenGroups(prev => (
      prev.includes(name) ? prev.filter(group => group !== name) : [...prev, name]
    ))
  }

  const renderNavItem = (item: SidebarNavigationItem, isChild = false, depth = 0): React.ReactNode => {
    const isActive = activeNavigation.item === item
    const className = `group flex min-h-11 items-center gap-x-3 rounded-lg px-3 py-2 text-sm font-semibold leading-6 ${depth > 0 ? 'pl-8 text-xs' : isChild ? 'pl-10' : ''} ${isActive ? 'bg-orange-50 text-orange-600' : 'text-gray-700 hover:bg-gray-50 hover:text-orange-600'}`
    const label = <><AdminSidebarIcon name={item.icon} className={`${depth > 0 ? 'h-5 w-5' : 'h-6 w-6'} shrink-0 ${isActive ? 'text-orange-600' : 'text-gray-400 group-hover:text-orange-600'}`} />{item.name}</>
    const link = !item.containerOnly ? <Link href={item.href} prefetch={false} onClick={onNavigate} className={className} aria-current={isActive ? 'page' : undefined} aria-label={`Abrir ${item.name}`}>{label}</Link> : null
    const expandable = item.collapsible && !!item.subitems?.length
    const isOpen = openGroups.includes(`item:${item.href}`)

    return (
      <li key={item.href}>
        {expandable ? (
          <button type="button" onClick={() => toggleGroup(`item:${item.href}`)} aria-expanded={isOpen} aria-label={`Desplegar ${item.name}`} className={`${className} w-full text-left`}>
            {label}<AdminSidebarChevron className={`ml-auto h-4 w-4 shrink-0 text-gray-400 ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        ) : item.containerOnly ? <span className={className}>{label}</span> : link}
        {expandable && isOpen && link}
        {item.subitems && item.subitems.length > 0 && (!expandable || isOpen) && (
          <ul className="ml-5 mt-1 space-y-1 border-l border-slate-200" aria-label={`Subapartados de ${item.name}`}>
            {item.subitems.map(child => renderNavItem(child, true, depth + 1))}
          </ul>
        )}
      </li>
    )
  }

  const renderNavGroup = (group: SidebarNavigationGroup) => {
    const isOpen = openGroups.includes(group.name)
    const isChildActive = activeNavigation.openGroups.includes(group.name)

    return (
      <li key={group.name}>
        <button
          type="button"
          onClick={() => toggleGroup(group.name)}
          aria-expanded={isOpen}
          className={`group flex min-h-11 w-full items-center gap-x-3 rounded-lg px-3 py-2 text-left text-sm font-semibold leading-6 ${isChildActive ? 'text-orange-600' : 'text-gray-700 hover:bg-gray-50 hover:text-orange-600'}`}
        >
          <AdminSidebarIcon name={group.icon} className={`h-6 w-6 shrink-0 ${isChildActive ? 'text-orange-600' : 'text-gray-400 group-hover:text-orange-600'}`} />
          {group.name}
          <AdminSidebarChevron className={`ml-auto h-4 w-4 shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''} ${isChildActive ? 'text-orange-600' : 'text-gray-400'}`} />
        </button>
        {isOpen && (
          <ul className="mt-1 space-y-1">
            {group.children.map(child => renderNavItem(child, true))}
          </ul>
        )}
      </li>
    )
  }

  return (
    <div className="flex grow flex-col gap-y-5 overflow-y-auto bg-white px-6 pb-4">
      <div className="flex h-16 shrink-0 items-center">
        {draxtonRestricted && !restrictedHomePath ? <span className="text-2xl font-bold">
          <span className="text-black">internet</span><span className="text-orange-500">operadores</span>
        </span> : <Link href={easyOnly ? easyHome : restrictedHomePath || '/admin'} prefetch={false} className="flex items-center" onClick={onNavigate}>
          <span className="text-2xl font-bold">
            <span className="text-black">internet</span>
            <span className="text-orange-500">operadores</span>
          </span>
        </Link>}
      </div>

      {isViewingAs && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
          👁 Viendo como: <span className="font-bold">{effectiveRole.replace('_', ' ')}</span>
        </div>
      )}

      <nav className="flex flex-1 flex-col">
        <ul role="list" className="flex flex-1 flex-col gap-y-7">
          <li>
            <ul role="list" className="-mx-2 space-y-1">
              {navigation.map(entry => (
                isSidebarNavigationGroup(entry)
                  ? renderNavGroup(entry)
                  : renderNavItem(entry)
              ))}
            </ul>
          </li>

          <li className="mt-auto">
            <div className="flex items-center gap-x-4 border-t border-gray-200 px-2 py-3 text-sm font-semibold leading-6 text-gray-900">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-orange-500 font-bold text-white">
                {user.name.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-gray-900">{user.name}</p>
                <p className="truncate text-xs text-gray-500">{user.role?.replace('_', ' ')}</p>
              </div>
            </div>
          </li>
        </ul>
      </nav>
    </div>
  )
}
