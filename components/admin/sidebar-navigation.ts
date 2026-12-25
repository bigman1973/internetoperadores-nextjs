import {
  AREA4_GROUPED_MENU, AREA4_HISTORICAL_MENU, AREA4_MENU_GROUP_METADATA,
  area4EasyMenu, area4RegisteredSurface, area4SectionByKey, type Area4MenuItem,
} from '@/lib/area4/section-registry'
import { DRAXTON_PAGE_SURFACES, DRAXTON_OWN_PAGES } from '@/lib/area4/draxton-page-contract'

export { resolveSidebarActiveLink, resolveSidebarActiveNavigation, sidebarItemContainsActivePath } from './sidebar-active'

export type FinanceEnvironment = 'staging' | 'production' | null
export type SidebarPresentation = 'historico' | 'agrupado' | 'ordenado'
/** Puertas de producción calculadas en servidor (el cliente no ve process.env). */
export interface SidebarGates { crmImportacionesCerradas?: boolean; isActing?: boolean; orderedEnabled?: boolean }

export type SidebarIconName =
  | 'academicCap' | 'arrowPath' | 'arrowTrendingUp' | 'arrowsRightLeft'
  | 'banknotes' | 'bookOpen' | 'briefcase' | 'buildingLibrary' | 'buildingOffice'
  | 'calendarDays' | 'calculator' | 'chartBar' | 'chatBubbleLeftEllipsis' | 'chatBubbleLeftRight'
  | 'circleStack' | 'clipboardDocumentList' | 'cloudArrowUp' | 'clock' | 'cog' | 'creditCard'
  | 'documentDuplicate' | 'documentText' | 'folder' | 'globeAlt' | 'home' | 'inboxStack'
  | 'lightBulb' | 'link' | 'megaphone' | 'queueList' | 'receiptPercent' | 'rocketLaunch'
  | 'shieldCheck' | 'signal' | 'sparkles' | 'sun' | 'user' | 'userGroup' | 'users' | 'wrenchScrewdriver'

export interface SidebarNavigationItem {
  name: string
  href: string
  icon: SidebarIconName
  section?: string
  exact?: boolean
  collapsible?: boolean
  preserveContainer?: boolean
  /** Canonical href remains metadata only; a denied container never renders a link. */
  containerOnly?: boolean
  subitems?: SidebarNavigationItem[]
}
export interface SidebarNavigationGroup {
  name: string
  icon: SidebarIconName
  section?: string
  children: SidebarNavigationItem[]
}
export type SidebarNavigationEntry = SidebarNavigationItem | SidebarNavigationGroup
export function isSidebarNavigationGroup(entry: SidebarNavigationEntry): entry is SidebarNavigationGroup {
  return 'children' in entry
}

/** Server-controlled presentation, independent from FinanceEnvironment. */
export function resolveSidebarPresentation(orderedEnabled: boolean, configuredPresentation: 'historico' | 'agrupado'): SidebarPresentation {
  return orderedEnabled ? 'ordenado' : configuredPresentation
}

const ORDERED_GROUPS: readonly { name: string; icon: SidebarIconName }[] = [
  { name: 'Inicio', icon: 'home' }, { name: 'Clientes', icon: 'users' },
  { name: 'Dinero', icon: 'banknotes' }, { name: 'Proyectos', icon: 'folder' },
  { name: 'Equipo', icon: 'userGroup' }, { name: 'Mi espacio', icon: 'user' },
  { name: 'Herramientas', icon: 'wrenchScrewdriver' },
]

function orderedGroup(href: string): string {
  const path = href.split('?')[0]
  if (path === '/admin' || path === '/admin/estadisticas') return 'Inicio'
  if (path === '/admin/crm/isp') return 'Herramientas'
  // Esta página financiera ya pertenece al submenú Draxton: solo se conserva.
  if (path === '/admin/finanzas/clientes/ggcc-draxton' ||
      /^\/admin\/(crm|clientes|leads(?:-soluciones|-mantenimiento)?|contratos|altas-pendientes|tarifas|subida-precios)(\/|$)/.test(path)) return 'Clientes'
  if (path === '/admin/renovaciones' || /^\/admin\/(finanzas|facturacion|rentabilidad|gastos-extras)(\/|$)/.test(path)) return 'Dinero'
  if (/^\/admin\/(proyectos|proyectos-internos|aapp|certificaciones)(\/|$)/.test(path)) return 'Proyectos'
  if (/^\/admin\/(empleados|imputaciones|peticiones)(\/|$)/.test(path)) return 'Equipo'
  if (path === '/empleado' || path.startsWith('/empleado/') || path === '/peticiones') return 'Mi espacio'
  return 'Herramientas'
}

const ORDERED_LABELS: Readonly<Record<string, string>> = {
  '/admin': 'Dashboard', '/admin/crm': 'Resumen CRM', '/admin/crm/empresas': 'Empresas',
  '/admin/crm/listas': 'Listas', '/admin/crm/isp': 'Gestión ISP',
  '/admin/clientes': 'Todos los clientes', '/admin/clientes/migracion-adamo': 'Migración Adamo',
  '/admin/clientes/ggcc/draxton': 'Draxton', '/admin/clientes/ggcc/exagrid': 'Exagrid',
  '/admin/leads': 'Generales', '/admin/leads-soluciones': 'Soluciones', '/admin/leads-mantenimiento': 'Mantenimiento',
  '/admin/finanzas': 'Resumen financiero', '/admin/finanzas/facturas': 'Facturas de proveedores',
  '/admin/finanzas/reparto-clientes': 'Reparto por cliente', '/admin/finanzas/analitica-cliente': 'Analítica por cliente',
  '/admin/finanzas/analitica-costes': 'Analítica de costes',
  '/admin/finanzas/analitica-costes/red-propia': 'Red propia',
  '/admin/finanzas/analitica-costes/costes-operadora': 'Operadoras',
  '/admin/finanzas/tickets': 'Conciliar tickets', '/admin/finanzas/importar': 'Importar',
  '/admin/finanzas/exportar-a3': 'Exportar A3', '/admin/rentabilidad': 'Rentabilidad',
  '/admin/gastos-extras': 'Gastos del equipo', '/admin/proyectos': 'Proyectos',
  '/admin/aapp': 'Administraciones públicas', '/admin/certificaciones/cuestionarios': 'Cuestionarios',
  '/admin/empleados/nominas': 'Nóminas', '/empleado': 'Mi portal',
  '/admin/sistemas': 'Sistemas y servicios',
}

const ORDERED_TOP_LEVEL: Readonly<Record<string, readonly string[]>> = {
  Clientes: ['Resumen CRM', 'Empresas', 'Particulares', 'Contactos', 'Leads', 'Contratos',
    'Altas pendientes', 'Grandes cuentas', 'Tarifas', 'Subida de precios', 'Listas', 'Partners', 'Migración Adamo'],
  Dinero: ['Resumen financiero', 'Facturación', 'Cobros pendientes', 'Gastos del equipo',
    'Facturas de proveedores', 'Banco', 'Rentabilidad', 'Presupuesto', 'Costes',
    'Reparto por cliente', 'Analítica por cliente', 'Centros de coste', 'Impuestos y A3'],
  'Mi espacio': ['Mi portal', 'Mis peticiones', 'Mis gastos', 'Mis nóminas'],
}

/** Add only the already-registered own-expense page BEFORE the original ACL callbacks.
 * This is a menu occurrence, not a new surface, grant or action.
 */
function orderedMenuSources(entries: readonly SidebarNavigationEntry[], gates: SidebarGates): SidebarNavigationEntry[] {
  const ownPages = [
    { name: 'Mis gastos', path: '/empleado/gastos', icon: 'receiptPercent' },
    { name: 'Mis nóminas', path: '/empleado/nominas', icon: 'documentText' },
  ] as const
  return [...entries, ...ownPages.flatMap(page => {
    const match = area4RegisteredSurface(page.path, 'page')
    if (!match?.baseline || match.surface.path !== page.path || match.section.areaCode !== 'empleado.portal') return []
    return [{ name: page.name, href: match.surface.path, icon: page.icon,
      section: match.section.areaCode, exact: true }]
  })]
}

/** Pure presentation of an ALREADY authorized tree. No lookup, grants or filtering here.
 * Only the approved Clientes/Leads aliases lose duplicate occurrences, never their URL.
 */
export function reorderSidebarNavigation(entries: readonly SidebarNavigationEntry[]): SidebarNavigationEntry[] {
  const buckets = new Map(ORDERED_GROUPS.map(group => [group.name, [] as SidebarNavigationItem[]]))
  const rename = (item: SidebarNavigationItem): SidebarNavigationItem => ({ ...item,
    name: item.href === '/admin/empleados' && item.name === 'Costes de personal' ? 'Costes de personal'
      : item.href === '/admin/rentabilidad' && item.name === 'Rentabilidad · solo lectura' ? item.name
      : ORDERED_LABELS[item.href] ?? item.name,
  })
  const visit = (source: SidebarNavigationItem): void => {
    const item = rename(source)
    const group = orderedGroup(item.href)
    const children = source.subitems ?? []
    if (/^\/admin\/leads(?:-soluciones|-mantenimiento)?$/.test(item.href) && children.length) {
      // A non-link Leads wrapper replaces the parent alias; the three pages survive.
      if (!item.containerOnly && !children.some(child => child.href === item.href)) {
        buckets.get(group)!.push({ ...item, subitems: undefined, collapsible: false })
      }
      children.forEach(visit)
      return
    }
    if (item.href === '/admin/clientes') {
      if (!item.containerOnly) buckets.get(group)!.push({ ...item, subitems: undefined, collapsible: false })
      children.filter(child => child.href !== item.href).forEach(visit)
      return
    }
    // Acercar los apartados al grupo: no obliga a abrir CRM/Finanzas/Personal antes.
    const flatten = ['/admin/crm', '/admin/finanzas', '/admin/empleados'].includes(item.href)
    if (flatten) {
      const aliases = children.filter(child => child.href === item.href).map(child => ({ ...rename(child), subitems: child.subitems?.map(rename) }))
      if (!item.containerOnly || aliases.length) buckets.get(group)!.push({ ...item, subitems: aliases.length ? aliases : undefined,
        collapsible: aliases.length > 0 })
      children.filter(child => child.href !== item.href).forEach(visit)
      return
    }
    const keep = (node: SidebarNavigationItem): SidebarNavigationItem => {
      const ownChildren: SidebarNavigationItem[] = []
      for (const child of node.subitems ?? []) {
        if (orderedGroup(child.href) !== group) visit(child)
        else ownChildren.push(keep(child))
      }
      return { ...rename(node), subitems: ownChildren.length ? ownChildren : undefined,
        collapsible: ownChildren.length > 0 }
    }
    const projected = keep(source)
    if (!projected.containerOnly || projected.subitems?.length) buckets.get(group)!.push(projected)
  }
  entries.forEach(entry => isSidebarNavigationGroup(entry) ? entry.children.forEach(visit) : visit(entry))

  const wrap = (group: string, name: string, key: string, icon: SidebarIconName, matches: (href: string) => boolean): void => {
    const list = buckets.get(group)!
    const selected = list.filter(item => matches(item.href))
    if (!selected.length) return
    if (selected.length === 1 && selected[0].name === name && selected[0].subitems?.length) return
    const first = list.findIndex(item => matches(item.href))
    const rest = list.filter(item => !matches(item.href))
    // Synthetic identifiers are never links and never enter the ACL evaluator.
    rest.splice(first, 0, { name, href: `#menu-${key}`, icon, containerOnly: true, collapsible: true, subitems: selected })
    buckets.set(group, rest)
  }
  wrap('Clientes', 'Grandes cuentas', 'grandes-cuentas', 'buildingOffice', href => href.startsWith('/admin/clientes/ggcc/') || href === '/admin/finanzas/clientes/ggcc-draxton')
  wrap('Clientes', 'Leads', 'leads', 'inboxStack', href => /^\/admin\/leads(?:-soluciones|-mantenimiento)?$/.test(href))
  const clientItems = buckets.get('Clientes')!
  const crmOrder = ['/admin/clientes']
  const crmChildren = clientItems.filter(item => crmOrder.includes(item.href))
    .sort((a, b) => crmOrder.indexOf(a.href) - crmOrder.indexOf(b.href))
  if (crmChildren.length) {
    const crmRoot = clientItems.find(item => item.href === '/admin/crm')
    const remaining = clientItems.filter(item => item !== crmRoot && !crmChildren.includes(item))
    remaining.unshift(crmRoot ? { ...crmRoot, subitems: [...(crmRoot.subitems ?? []), ...crmChildren], collapsible: true }
      : { name: 'Resumen CRM', href: '#menu-resumen-crm', icon: 'users', containerOnly: true, collapsible: true, subitems: crmChildren })
    buckets.set('Clientes', remaining)
  }
  wrap('Dinero', 'Banco', 'banco', 'buildingLibrary', href => [
    '/admin/finanzas/movimientos', '/admin/finanzas/conciliar', '/admin/finanzas/conciliacion-remesas',
    '/admin/finanzas/tickets', '/admin/finanzas/importar', '/admin/finanzas/pendientes',
    '/admin/finanzas/conciliacion-v2', '/admin/finanzas/modo-facil', '/admin/finanzas/para-pedir',
  ].includes(href))
  wrap('Dinero', 'Costes', 'costes', 'calculator', href => href.startsWith('/admin/finanzas/analitica-costes'))
  wrap('Dinero', 'Impuestos y A3', 'impuestos-a3', 'receiptPercent', href => [
    '/admin/finanzas/impuestos', '/admin/finanzas/datos-fiscales', '/admin/finanzas/exportar-a3',
  ].includes(href))
  const orderChildren = (group: string, name: string, hrefOrder: readonly string[]) => {
    const item = buckets.get(group)!.find(node => node.name === name)
    if (!item?.subitems) return
    const rank = (href: string) => { const index = hrefOrder.indexOf(href); return index < 0 ? hrefOrder.length : index }
    item.subitems = [...item.subitems].sort((a, b) => rank(a.href) - rank(b.href))
  }
  orderChildren('Clientes', 'Leads', ['/admin/leads', '/admin/leads-soluciones', '/admin/leads-mantenimiento'])
  orderChildren('Dinero', 'Banco', ['/admin/finanzas/movimientos', '/admin/finanzas/conciliar',
    '/admin/finanzas/conciliacion-remesas', '/admin/finanzas/tickets', '/admin/finanzas/importar'])
  return ORDERED_GROUPS.flatMap(group => {
    const order = ORDERED_TOP_LEVEL[group.name] ?? []
    const rank = (name: string) => { const index = order.indexOf(name === 'Rentabilidad · solo lectura' ? 'Rentabilidad' : name); return index < 0 ? order.length : index }
    const children = [...buckets.get(group.name)!].sort((a, b) => rank(a.name) - rank(b.name))
    return children.length ? [{ ...group, children }] : []
  })
}

function registryItem(item: Area4MenuItem): SidebarNavigationItem {
  const section = area4SectionByKey(item.section)
  if (!section) throw new Error(`Sección no registrada en el menú: ${item.section}`)
  return { name: item.name, href: item.href, icon: item.icon as SidebarIconName, section: section.areaCode,
    ...(item.exact ? { exact: true } : {}),
    ...(item.collapsible ? { collapsible: true } : {}),
    ...(item.preserveContainer ? { preserveContainer: true } : {}),
    subitems: item.subitems?.map(registryItem) }
}
function groupedNavigation(): SidebarNavigationEntry[] {
  return AREA4_MENU_GROUP_METADATA.map(({ name, icon }) => ({ name, icon, section: 'admin',
    children: AREA4_GROUPED_MENU[name].map(registryItem) }))
}
function historicalNavigation(): SidebarNavigationEntry[] {
  return AREA4_HISTORICAL_MENU.map(entry => 'children' in entry
    ? { name: entry.name, icon: entry.icon as SidebarIconName, section: area4SectionByKey(entry.section)?.areaCode,
      children: entry.children.map(registryItem) }
    : registryItem(entry))
}

/** Presentation and availability are projections; neither grants a parent permission. */
export function getSidebarNavigation(
  financeEnvironment: FinanceEnvironment,
  conciliarEnabled = financeEnvironment === 'staging',
  presentation: SidebarPresentation = 'historico',
  /** Explicit server-derived production read-only availability; never an ACL. */
  rentabilidadReadonlyEnabled = false,
  gates: SidebarGates = {},
): SidebarNavigationEntry[] {
  const adaptItem = (item: SidebarNavigationItem): SidebarNavigationItem | null => {
    if (financeEnvironment !== 'staging' && ['/admin/sistemas', '/admin/finanzas/impuestos', '/admin/finanzas/presupuesto']
      .some(path => item.href === path || item.href.startsWith(path + '/'))) return null
    const match = area4RegisteredSurface(item.href, 'page')
    if (!match) return null
    const availability = match.surface.availability
    if (item.href === '/admin/rentabilidad' && financeEnvironment !== 'staging' && !rentabilidadReadonlyEnabled) return null
    const rentabilidadReadonly = item.href === '/admin/rentabilidad' && rentabilidadReadonlyEnabled === true && financeEnvironment !== 'staging'
    if (availability?.stagingOnly && financeEnvironment !== 'staging' && !rentabilidadReadonly) return null
    if (availability?.conciliarOnly && !conciliarEnabled) return null
    if (availability?.replacedByConciliar && conciliarEnabled) return null
    if (availability?.needsFinance && financeEnvironment === null) return null
    if (availability?.closedByGate === 'crmImportaciones' && gates.crmImportacionesCerradas) return null
    return { ...item,
      name: rentabilidadReadonly ? 'Rentabilidad · solo lectura'
        : availability?.financeSuffix && financeEnvironment === 'staging' ? `${item.name} · staging` : item.name,
      subitems: item.subitems?.map(adaptItem).filter((child): child is SidebarNavigationItem => child !== null) }
  }
  const ordered = presentation === 'ordenado' && gates.orderedEnabled === true
  const base = presentation === 'agrupado' || ordered ? groupedNavigation() : historicalNavigation()
  const adapted = base.map(entry => !isSidebarNavigationGroup(entry) ? adaptItem(entry)
    : { ...entry, children: entry.children.map(adaptItem).filter((child): child is SidebarNavigationItem => child !== null) })
    .filter((entry): entry is SidebarNavigationEntry => entry !== null)
  return ordered ? reorderSidebarNavigation(orderedMenuSources(adapted, gates)) : adapted
}

export function getEasyOnlySidebarNavigation(financeEnvironment: FinanceEnvironment, conciliarEnabled = financeEnvironment === 'staging'): SidebarNavigationItem[] {
  return area4EasyMenu(conciliarEnabled).map(registryItem)
}

function filterItem(
  item: SidebarNavigationItem,
  hasAccess: (section: string) => boolean,
  hasSurfaceAccess: (href: string) => boolean,
): SidebarNavigationItem[] {
  const subitems = item.subitems?.flatMap(subitem => filterItem(subitem, hasAccess, hasSurfaceAccess))
  // Opt-in containers retain structure, never convert child V into a parent link.
  if (!hasSurfaceAccess(item.href) || (item.section && !hasAccess(item.section))) {
    if (item.preserveContainer && subitems?.length) return [{ ...item, containerOnly: true, subitems }]
    return subitems || []
  }
  return [{ ...item, subitems }]
}

/** The optional surface-aware evaluator must enforce live owner/assignment/adoption evidence.
 * Without it, new descriptors remain closed even if a broad hasAccess returns true.
 */
export function filterAuthorizedSidebarNavigation(
  financeEnvironment: FinanceEnvironment,
  hasAccess: (section: string) => boolean,
  conciliarEnabled = financeEnvironment === 'staging',
  presentation: SidebarPresentation = 'historico',
  hasSurfaceAccess: (href: string) => boolean = href => area4RegisteredSurface(href, 'page')?.baseline === true,
  rentabilidadReadonlyEnabled = false,
  gates: SidebarGates = {},
): SidebarNavigationEntry[] {
  const ordered = presentation === 'ordenado' && gates.orderedEnabled === true
  // Authorize only original registered occurrences; synthetic wrappers never become grants.
  const source = getSidebarNavigation(financeEnvironment, conciliarEnabled, ordered ? 'agrupado' : presentation, rentabilidadReadonlyEnabled, gates)
  const filtered = (ordered ? orderedMenuSources(source, gates) : source)
    .flatMap((entry): SidebarNavigationEntry[] => {
      if (!isSidebarNavigationGroup(entry)) return filterItem(entry, hasAccess, hasSurfaceAccess)
      const children = entry.children.flatMap(child => filterItem(child, hasAccess, hasSurfaceAccess))
      return children.length > 0 ? [{ ...entry, children }] : []
    })
  return ordered ? reorderSidebarNavigation(filtered) : filtered
}

/** Exact personal leaves, applied AFTER the original ACL and surface evaluators. */
export function filterDraxtonSidebarNavigation(entries: readonly SidebarNavigationEntry[], restricted: boolean, isActing = false): SidebarNavigationEntry[] {
  if (!restricted) return [...entries]
  const allowed = new Set<string>([
    ...DRAXTON_PAGE_SURFACES.map(surface => surface.path),
    ...DRAXTON_OWN_PAGES.map(surface => surface.path),
  ])
  const visit = (item: SidebarNavigationItem): SidebarNavigationItem[] => {
    const subitems = item.subitems?.flatMap(visit)
    if (!allowed.has(item.href)) return subitems?.length ? [{ ...item, containerOnly: true, subitems }] : []
    return item.containerOnly ? [] : [{ ...item, subitems }]
  }
  return entries.flatMap((entry): SidebarNavigationEntry[] => {
    if (!isSidebarNavigationGroup(entry)) return visit(entry)
    const children = entry.children.flatMap(visit)
    return children.length ? [{ ...entry, children }] : []
  })
}

/** No root/container aliases in the home or restricted logo destination. */
export function sidebarAuthorizedHomeItems(entries: readonly SidebarNavigationEntry[]): { name: string; href: string }[] {
  const result: { name: string; href: string }[] = []
  const seen = new Set<string>()
  const visit = (item: SidebarNavigationItem) => {
    if (!item.containerOnly && item.href.split('?')[0] !== '/admin' && item.href.startsWith('/')
      && !item.href.startsWith('//') && !seen.has(item.href)) {
      seen.add(item.href); result.push({ name: item.name, href: item.href })
    }
    item.subitems?.forEach(visit)
  }
  entries.forEach(entry => isSidebarNavigationGroup(entry) ? entry.children.forEach(visit) : visit(entry))
  return result
}
