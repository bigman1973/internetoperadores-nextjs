import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import * as React from 'react'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import './adminSidebarMount.synthetic.test'
import * as sidebarActive from '../components/admin/sidebar-active'
import { AREA4_DRAXTON_TECHNICAL_MENU, area4SectionByKey } from '../lib/area4/section-registry'
import * as sidebarNavigation from '../components/admin/sidebar-navigation'
import * as sidebarIcons from '../components/admin/presentation/AdminSidebarIcon'
import * as draxtonPageScope from '../components/admin/DraxtonPageScope'
import {
  hasAccess,
  permissionSignature,
} from '../components/admin/sidebar-access-evaluator'
import {
  filterAuthorizedSidebarNavigation,
  getEasyOnlySidebarNavigation,
  isSidebarNavigationGroup,
  getSidebarNavigation,
  sidebarItemContainsActivePath,
  type SidebarNavigationEntry,
  type SidebarNavigationItem,
} from '../components/admin/sidebar-navigation'
import AdminSidebarMenu from '../components/admin/server/AdminSidebarMenu'
import { AdminSidebarPlaceholder } from '../components/admin/presentation/AdminSidebarPlaceholder'

const noPreview = {
  isArea4Owner: false,
  isViewingAs: false,
  isViewingAsUser: false,
  viewAsRole: null,
  viewingUser: null,
}

const granularOnly = [{ codigo: 'admin.crm.contactos', lectura: true, escritura: false }]
assert.equal(hasAccess({
  section: 'crm',
  effectiveRole: 'VISOR',
  isSuperAdmin: false,
  userRoles: ['VISOR'],
  permisosGranulares: granularOnly,
  tienePermisosGranulares: true,
  ...noPreview,
}), false, 'un permiso hijo no autoriza el enlace del padre; el contenedor conserva el hijo autorizado')
assert.equal(hasAccess({
  section: 'tarifas',
  effectiveRole: 'VENTAS',
  isSuperAdmin: false,
  userRoles: ['VENTAS'],
  permisosGranulares: granularOnly,
  tienePermisosGranulares: true,
  ...noPreview,
}), false, 'una ACL granular existente no cae al rol legacy para rutas no concedidas')
assert.equal(hasAccess({
  section: 'finanzas-tickets',
  effectiveRole: 'GERENTE',
  isSuperAdmin: false,
  userRoles: ['GERENTE'],
  permisosGranulares: [],
  tienePermisosGranulares: false,
  ...noPreview,
}), true, 'GERENTE opera todo el negocio, incluidos Tickets/Gastos, salvo revocación explícita')
const revokedTickets = [{ codigo: 'admin.finanzas.tickets', lectura: false, escritura: false }]
assert.equal(hasAccess({
  section: 'finanzas-tickets',
  effectiveRole: 'GERENTE',
  isSuperAdmin: false,
  userRoles: ['GERENTE'],
  permisosGranulares: revokedTickets,
  tienePermisosGranulares: true,
  ...noPreview,
}), false, 'una revocación explícita con todos los grants false prevalece sobre GERENTE')
assert.equal(hasAccess({
  section: 'portal-empleado',
  effectiveRole: 'VISOR',
  isSuperAdmin: false,
  userRoles: [],
  permisosGranulares: granularOnly,
  tienePermisosGranulares: true,
  ...noPreview,
}), false, 'Portal Empleado no es una excepción universal ante una ACL explícita sin portal')
assert.equal(hasAccess({
  section: 'portal-empleado',
  effectiveRole: 'VISOR',
  isSuperAdmin: false,
  userRoles: [],
  permisosGranulares: [],
  tienePermisosGranulares: false,
  ...noPreview,
}), true, 'Portal Empleado conserva el fallback legacy cuando no existe ACL explícita')
assert.equal(hasAccess({
  section: 'portal-empleado',
  effectiveRole: 'VISOR',
  isSuperAdmin: false,
  userRoles: [],
  permisosGranulares: [{ codigo: 'empleado.portal', lectura: false, escritura: false }],
  tienePermisosGranulares: true,
  ...noPreview,
}), false, 'la revocación explícita del portal tampoco cae al fallback legacy')
assert.equal(hasAccess({
  section: 'crm.contactos',
  effectiveRole: 'VENTAS',
  isSuperAdmin: false,
  userRoles: ['VENTAS'],
  permisosGranulares: [{ codigo: 'admin.crm.contactos', lectura: false, escritura: true }],
  tienePermisosGranulares: true,
  ...noPreview,
}), false, 'escritura sin lectura no hace visible una entrada granular')
assert.equal(hasAccess({
  section: 'finanzas',
  effectiveRole: 'GERENTE',
  isSuperAdmin: true,
  isArea4Owner: false,
  userRoles: ['SUPER_ADMIN'],
  permisosGranulares: [],
  tienePermisosGranulares: false,
  isViewingAs: true,
  isViewingAsUser: false,
  viewAsRole: 'GERENTE',
  viewingUser: null,
}), true, 'la previsualización de rol conserva la política legacy')

const actingAsUser = {
  effectiveRole: 'VISOR',
  isSuperAdmin: false,
  isArea4Owner: false,
  isViewingAs: false,
  isViewingAsUser: true,
  viewAsRole: null,
  userRoles: ['VISOR'],
  viewingUser: { id: 42, nombre: 'Usuario efectivo', email: 'efectivo@example.test', rol: 'VISOR', roles: ['VISOR'] },
  permisosGranulares: granularOnly,
  tienePermisosGranulares: true,
}
assert.equal(hasAccess({ ...actingAsUser, section: 'crm.contactos' }), true, 'la actuación real conserva la ACL del usuario efectivo')
assert.equal(hasAccess({ ...actingAsUser, section: 'tarifas' }), false, 'la actuación no hereda accesos ajenos a la ACL efectiva')
assert.equal(hasAccess({ ...actingAsUser, section: 'crm.contactos', viewingUser: null }), false, 'la actuación sin identidad efectiva falla cerrada')
assert.equal(hasAccess({
  ...actingAsUser,
  section: 'crm.contactos',
  isViewingAs: true,
  isViewingAsUser: false,
  viewingUser: null,
  viewAsRole: 'VISOR',
}), false, 'simular sólo un rol descarta los grants y no hereda la ACL del actor')
assert.equal(hasAccess({
  ...actingAsUser,
  section: 'finanzas-tickets',
  effectiveRole: 'GERENTE',
  userRoles: ['GERENTE'],
  viewingUser: { ...actingAsUser.viewingUser, rol: 'GERENTE', roles: ['GERENTE'] },
  permisosGranulares: revokedTickets,
}), false, 'actuar como GERENTE mantiene su revocación explícita de Tickets/Gastos')
assert.equal(hasAccess({
  ...actingAsUser,
  section: 'subida-precios',
  effectiveRole: 'GERENTE',
  userRoles: ['GERENTE'],
  viewingUser: { ...actingAsUser.viewingUser, rol: 'GERENTE', roles: ['GERENTE'] },
  permisosGranulares: [],
  tienePermisosGranulares: false,
}), false, 'la actuación como GERENTE no abre Subida de Precios reservada al rol real')
assert.equal(hasAccess({ ...actingAsUser, section: 'usuarios' }), false, 'la actuación no concede las áreas exclusivas del propietario')
assert.equal(hasAccess({ ...actingAsUser, section: 'rentabilidad' }), false, 'la actuación conserva la restricción de Rentabilidad staging')

const authorized = filterAuthorizedSidebarNavigation('staging', section => hasAccess({
  section,
  effectiveRole: 'VISOR',
  isSuperAdmin: false,
  userRoles: ['VISOR'],
  permisosGranulares: granularOnly,
  tienePermisosGranulares: true,
  ...noPreview,
}))
const serializedAuthorized = JSON.stringify(authorized)
assert.match(serializedAuthorized, /Contactos/, 'el árbol autorizado conserva la entrada granular concedida')
assert.doesNotMatch(serializedAuthorized, /Tarifas/, 'el árbol autorizado omite enlaces no concedidos')
assert.doesNotMatch(serializedAuthorized, /Tickets\/Gastos/, 'el árbol autorizado no incluye Tickets/Gastos sin permiso')
const crmContainer = authorized.find(entry => entry.name === 'CRM')
assert.ok(crmContainer && isSidebarNavigationGroup(crmContainer), 'CRM permanece como contenedor, no como enlace autorizado')
assert.deepEqual(crmContainer.children.map(item => item.name), ['Contactos'], 'el contenedor promueve únicamente Contactos autorizado')
assert.ok(!('href' in crmContainer), 'el contenedor CRM no convierte el permiso hijo en acceso al root')
const authorizedHtml = renderToStaticMarkup(createElement(AdminSidebarMenu, {
  navigation: authorized,
  user: { name: 'Usuario efectivo', email: 'efectivo@example.test', role: 'VISOR' },
  financeEnvironment: 'staging',
}))
assert.match(authorizedHtml, /href="\/admin\/crm\/contactos"/, 'el HTML SSR mantiene la URL de Contactos')
assert.doesNotMatch(authorizedHtml, /href="\/admin\/crm"/, 'el HTML SSR no emite un enlace al padre no autorizado')
const actingNavigation = filterAuthorizedSidebarNavigation('staging', section => hasAccess({ ...actingAsUser, section }))
assert.deepEqual(actingNavigation, authorized, 'la actuación SSR muestra sólo el mismo árbol autorizado por su ACL efectiva')
const managerNavigation = filterAuthorizedSidebarNavigation('staging', section => hasAccess({
  section,
  effectiveRole: 'GERENTE',
  isSuperAdmin: false,
  userRoles: ['GERENTE'],
  permisosGranulares: [
    { codigo: 'admin.finanzas', lectura: true, escritura: false, confirmar: false, exportar: true },
    ...revokedTickets,
  ],
  tienePermisosGranulares: true,
  ...noPreview,
}))
assert.match(JSON.stringify(managerNavigation), /Finanzas/, 'la revocación de Tickets no elimina el resto del módulo Finanzas')
assert.doesNotMatch(JSON.stringify(managerNavigation), /Tickets\/Gastos/, 'el árbol de GERENTE respeta la revocación explícita de Tickets/Gastos')
assert.equal(permissionSignature(granularOnly), permissionSignature([...granularOnly].reverse()), 'la firma de semilla no depende del orden de lectura')

const lorenaNavigation = getEasyOnlySidebarNavigation('staging')
assert.deepEqual(lorenaNavigation.map(item => item.name), ['Conciliar'], 'Lorena ve solo Conciliar en staging (pedir y remesas son vistas de la misma pantalla)')
const lorenaHtml = renderToStaticMarkup(createElement(AdminSidebarMenu, {
  navigation: lorenaNavigation,
  user: { name: 'Lorena', email: 'lorena@example.test', role: 'CONTABILIDAD' },
  easyOnly: true,
  financeEnvironment: 'staging',
}))
assert.match(lorenaHtml, /href="\/admin\/finanzas\/conciliar"/, 'el HTML SSR de Lorena incluye Conciliar en staging')
assert.doesNotMatch(lorenaHtml, /href="\/admin\/finanzas\/para-pedir"/, 'Para pedir ya no es enlace de menú: es una vista de Conciliar')
assert.match(lorenaHtml, />Lorena</, 'el HTML SSR conserva la identidad del usuario')
assert.doesNotMatch(lorenaHtml, /next\/link|prefetch/i, 'el HTML SSR no requiere el cliente de Link ni solicita prefetch')

const placeholderHtml = renderToStaticMarkup(createElement(AdminSidebarPlaceholder))
assert.match(placeholderHtml, /data-admin-sidebar-placeholder/, 'el fallback expone un marcador explícito de carga segura')
assert.doesNotMatch(placeholderHtml, /href=/, 'el fallback durante una ACL viva no emite enlaces potencialmente no autorizados')

const closedManager = { ...noPreview, effectiveRole: 'GERENTE', isSuperAdmin: false, userRoles: ['GERENTE'], permisosGranulares: [], tienePermisosGranulares: true, permissionsAdopted: true }
assert.equal(hasAccess({ ...closedManager, section: 'clientes' }), false, 'una ACL adoptada vacía no recupera menú por GERENTE')
for (const explicit of [false, true]) {
  assert.equal(hasAccess({ ...closedManager, section: 'admin.futura', tienePermisosGranulares: explicit, permissionsAdopted: explicit }), false, 'un código futuro sin consentimiento no abre por rol')
  assert.equal(hasAccess({ ...closedManager, section: 'admin.futura', permisosGranulares: [{ codigo: 'admin.futura', lectura: true, escritura: true }] }), false, 'un grant exacto solo no demuestra consentimiento futuro')
}
assert.equal(hasAccess({ ...closedManager, section: 'admin.futura', surfacePermissions: [{ id: 'page:/admin/futura', descriptor: 'inventado', actions: 'VECX' }], permisosGranulares: [{ codigo: 'admin.futura', lectura: true, escritura: true }] }), false, 'una semilla inventada no coincide con superficie canónica')

console.log('admin sidebar evaluator, SSR HTML, actuation ACL, Gerente revocations, Lorena and secure placeholder synthetic tests: ok')

// Draxton is registry-driven in both presentations; structure is not a parent grant.
const draxtonRoot = '/admin/clientes/ggcc/draxton'
const financeDraxton = '/admin/finanzas/clientes/ggcc-draxton'
const expectedTechnical = AREA4_DRAXTON_TECHNICAL_MENU.map(item => item.href).sort()
assert.equal(expectedTechnical.length, 8, 'el catálogo técnico ACL sigue exactamente ocho')
const technicalGrants = AREA4_DRAXTON_TECHNICAL_MENU.map(item => ({
  codigo: area4SectionByKey(item.section)!.areaCode, lectura: true, escritura: true,
}))
const technicalAccess = (grants = technicalGrants) => (section: string) => hasAccess({
  ...noPreview, section, effectiveRole: 'VISOR', isSuperAdmin: false, userRoles: ['VISOR'],
  permisosGranulares: grants, tienePermisosGranulares: true,
})
const allNodes = (tree: readonly SidebarNavigationEntry[]): SidebarNavigationItem[] => {
  const visit = (item: SidebarNavigationItem): SidebarNavigationItem[] => [item, ...(item.subitems || []).flatMap(visit)]
  return tree.flatMap(entry => isSidebarNavigationGroup(entry) ? entry.children.flatMap(visit) : visit(entry))
}
const links = (tree: readonly SidebarNavigationEntry[]) => allNodes(tree).filter(item => !item.containerOnly).map(item => item.href).sort()
const ssrHtml = (navigation: SidebarNavigationEntry[]) => renderToStaticMarkup(createElement(AdminSidebarMenu, {
  navigation, user: { name: 'Sintético', email: 'sintetico@example.test', role: 'VISOR' }, financeEnvironment: 'staging',
}))
const clientSource = ts.transpileModule(readFileSync('components/admin/lazy/InteractiveAdminSidebarMenu.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
}).outputText
type ClientOptions = {
  isViewingAs?: boolean
  search?: string
  financeEnvironment?: sidebarNavigation.FinanceEnvironment
  conciliarEnabled?: boolean
  easyOnly?: boolean
  hasSurfaceAccess?: (href: string) => boolean
  rentabilidadReadonlyEnabled?: boolean
  crmImportacionesCerradas?: boolean
  orderedEnabled?: boolean
  restricted?: boolean
}
function clientRender(presentation: 'historico' | 'agrupado', canRead: (section: string) => boolean, opened = true, pathname = financeDraxton, options: ClientOptions = {}) {
  const financeEnvironment = options.financeEnvironment === undefined ? 'staging' : options.financeEnvironment
  const conciliarEnabled = options.conciliarEnabled ?? true
  const navigation = options.easyOnly ? getEasyOnlySidebarNavigation(financeEnvironment, conciliarEnabled)
    : sidebarNavigation.filterDraxtonSidebarNavigation(filterAuthorizedSidebarNavigation(financeEnvironment, canRead, conciliarEnabled, options.orderedEnabled ? 'ordenado' : presentation,
      options.hasSurfaceAccess ?? (() => true), options.rentabilidadReadonlyEnabled ?? false,
      { crmImportacionesCerradas: options.crmImportacionesCerradas, orderedEnabled: options.orderedEnabled, isActing: options.isViewingAs }), Boolean(options.restricted), Boolean(options.isViewingAs))
  const initialOpen = opened ? [...navigation.map(entry => entry.name), ...allNodes(navigation).map(item => `item:${item.href}`)] : []
  let autoOpened: string[] = []
  const exports: Record<string, any> = {}
  runInNewContext(clientSource, { exports, React, require: (id: string) => {
    if (id === 'react') return { ...React, useState: () => [initialOpen, (update: (prev: string[]) => string[]) => { autoOpened = update(initialOpen) }], useMemo: (fn: () => unknown) => fn(), useEffect: (fn: () => void) => fn() }
    if (id === 'next/link') return { default: ({ href, children, className, ...props }: any) => createElement('a', { href, className, 'aria-label': props['aria-label'], 'aria-current': props['aria-current'] }, children) }
    if (id === 'next/navigation') return { usePathname: () => pathname, useSearchParams: () => new URLSearchParams(options.search) }
    if (id === '../RoleContext') return { useRole: () => ({ hasAccess: canRead, hasSurfaceAccess: options.hasSurfaceAccess ?? (() => true), effectiveRole: 'VISOR', isViewingAs: Boolean(options.isViewingAs) }) }
    if (id === '../DraxtonPageScope') return draxtonPageScope
    if (id === '../sidebar-navigation') return sidebarNavigation
    if (id === '../sidebar-active') return sidebarActive
    if (id === '../presentation/AdminSidebarIcon') return sidebarIcons
    throw new Error(`Dependencia cliente inesperada: ${id}`)
  } })
  const html = renderToStaticMarkup(createElement(draxtonPageScope.DraxtonPageScopeProvider, { restricted: Boolean(options.restricted), children: createElement(exports.default, { user: { name: 'Sintético', email: 'sintetico@example.test' }, financeEnvironment, conciliarEnabled, menuPresentation: presentation,
    rentabilidadReadonlyEnabled: options.rentabilidadReadonlyEnabled, crmImportacionesCerradas: options.crmImportacionesCerradas, easyOnly: options.easyOnly, orderedEnabled: options.orderedEnabled }) }))
  return { html, autoOpened }
}
for (const presentation of ['historico', 'agrupado'] as const) {
  const ownerAccess = (section: string) => hasAccess({ ...noPreview, section, isArea4Owner: true, isSuperAdmin: true, effectiveRole: 'SUPER_ADMIN', userRoles: ['SUPER_ADMIN'], permisosGranulares: [], tienePermisosGranulares: false })
  const ownerNavigation = filterAuthorizedSidebarNavigation('staging', ownerAccess, true, presentation)
  const ownerRoot = allNodes(ownerNavigation).filter(item => item.href === draxtonRoot)
  assert.equal(ownerRoot.length, 1, `${presentation}: único root Draxton`)
  assert.equal(ownerRoot[0].name, 'GGCC Draxton')
  assert.equal(ownerRoot[0].collapsible, true)
  assert.equal(ownerRoot[0].preserveContainer, true)
  assert.ok(!ownerRoot[0].containerOnly)
  assert.deepEqual(ownerRoot[0].subitems!.slice(0, 8).map(item => item.name), ['Actualizaciones', 'Contrato de guardias', 'Informes', 'KPIs', 'Organigrama', 'Personal', 'Proyectos', 'Seguimiento'])
  assert.equal(ownerRoot[0].subitems![8].name, 'Finanzas Draxton')
  assert.equal(ownerRoot[0].subitems![8].href, financeDraxton)
  for (const suffix of ['contratos', 'finanzas', 'proyectos-singulares']) assert.ok(ownerRoot[0].subitems!.some(item => item.href === `${draxtonRoot}/${suffix}`), `${presentation}: conserva ${suffix}`)
  const finance = getSidebarNavigation('staging', true, presentation).find(entry => entry.name === 'Finanzas')!
  assert.ok(!allNodes([finance]).some(item => item.href === financeDraxton), 'Finanzas Draxton ya no aparece bajo Finanzas')
  const ownerHtml = ssrHtml(ownerNavigation)
  assert.equal((ownerHtml.match(/data-admin-sidebar-item="GGCC Draxton"/g) || []).length, 1)
  assert.match(ownerHtml, /<details data-admin-sidebar-item="GGCC Draxton">/)
  assert.match(ownerHtml, /aria-label="Desplegar GGCC Draxton"/)
  assert.equal((ownerHtml.match(/href="\/admin\/clientes\/ggcc\/draxton"/g) || []).length, 1, 'el propietario mantiene exactamente un enlace al root')
  assert.match(ownerHtml, /href="\/admin\/finanzas\/clientes\/ggcc-draxton"/)
  const technicalNavigation = filterAuthorizedSidebarNavigation('staging', technicalAccess(), true, presentation)
  const technicalRoot = allNodes(technicalNavigation).filter(item => item.href === draxtonRoot)
  assert.equal(technicalRoot.length, 1)
  assert.equal(technicalRoot[0].containerOnly, true, 'href canónico no implica enlace autorizado')
  assert.deepEqual(links(technicalNavigation), expectedTechnical, 'técnico: ocho enlaces exactos sin Finanzas ni root')
  const technicalHtml = ssrHtml(technicalNavigation)
  assert.match(technicalHtml, /<details data-admin-sidebar-item="GGCC Draxton">/)
  assert.doesNotMatch(technicalHtml, /href="\/admin\/clientes\/ggcc\/draxton"|href="\/admin\/finanzas\/clientes\/ggcc-draxton"/)
  const htmlLinks = [...technicalHtml.matchAll(/href="([^"]+)"/g)].map(match => match[1]).filter(href => href !== '/admin').sort()
  assert.deepEqual(htmlLinks, expectedTechnical)
  const revoked = technicalGrants.map(grant => ({ ...grant, lectura: grant.codigo.endsWith('.informes') ? false : grant.lectura }))
  const revokedNavigation = filterAuthorizedSidebarNavigation('staging', technicalAccess(revoked), true, presentation)
  assert.equal(links(revokedNavigation).length, 7)
  assert.doesNotMatch(ssrHtml(revokedNavigation), /href="\/admin\/clientes\/ggcc\/draxton\/informes"/)
  const surfaceRevoked = filterAuthorizedSidebarNavigation('staging', technicalAccess(), true, presentation, href => href !== `${draxtonRoot}/kpis`)
  assert.equal(links(surfaceRevoked).length, 7)
  assert.ok(!links(surfaceRevoked).includes(`${draxtonRoot}/kpis`))
  const empty = filterAuthorizedSidebarNavigation('staging', () => false, true, presentation)
  assert.deepEqual(empty, [])
  assert.doesNotMatch(ssrHtml(empty), /GGCC Draxton/, 'root sin V ni hijos desaparece')
  const crm = filterAuthorizedSidebarNavigation('staging', section => section === 'admin.crm.contactos', true, presentation)
  assert.deepEqual(links(crm), ['/admin/crm/contactos'])
  assert.doesNotMatch(ssrHtml(crm), /href="\/admin\/crm"/)
  assert.equal(sidebarItemContainsActivePath(ownerRoot[0], financeDraxton), true, 'autoapertura recursiva detecta URL Finanzas externa al prefix')
  const ownerClient = clientRender(presentation, ownerAccess)
  assert.match(ownerClient.html, /aria-label="Desplegar GGCC Draxton" aria-expanded="true"|aria-expanded="true" aria-label="Desplegar GGCC Draxton"/)
  assert.match(ownerClient.html, /href="\/admin\/clientes\/ggcc\/draxton"/)
  const technicalClient = clientRender(presentation, technicalAccess())
  const clientLinks = [...technicalClient.html.matchAll(/href="([^"]+)"/g)].map(match => match[1]).filter(href => href !== '/admin').sort()
  assert.deepEqual(clientLinks, expectedTechnical, 'cliente: mismos ocho enlaces exactos, sin ancla al contenedor')
  assert.ok(clientRender(presentation, ownerAccess, false).autoOpened.includes(`item:${draxtonRoot}`), 'cliente autoabre Draxton para Finanzas, aunque la URL no comparte prefix')
}
console.log('Draxton registry tree, SSR/client links, recursive autoopen, exact eight technical ACL and CRM promotion: ok')

// Synthetic HTML/hooks only: no browser, session, database or route-access assertion.
const currentLinks = (html: string) => [...html.matchAll(/<a\b[^>]*>/g)]
  .map(match => match[0]).filter(tag => /aria-current="page"/.test(tag))
const currentHref = (html: string) => currentLinks(html)[0]?.match(/href="([^"]+)"/)?.[1].replaceAll('&amp;', '&')
const activeGroupLabels = (html: string) => [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
  .filter(match => /class="[^"]* text-orange-600(?: |")/.test(match[1]) && !/bg-orange-50/.test(match[1]))
  .map(match => match[2].replace(/<svg\b[\s\S]*?<\/svg>/g, ''))
let checkedVisibleHrefs = 0
let expectedVisibleHrefs = 0
for (const presentation of ['historico', 'agrupado'] as const) {
  for (const [financeEnvironment, conciliarEnabled] of [['staging', true], ['staging', false], ['production', false], [null, false]] as const) {
    const navigation = filterAuthorizedSidebarNavigation(financeEnvironment, () => true, conciliarEnabled, presentation, () => true)
    const hrefs = [...new Set(links(navigation))]
    assert.ok(hrefs.length > 0, `${presentation}/${financeEnvironment}/${conciliarEnabled}: matriz main no vacía`)
    expectedVisibleHrefs += hrefs.length
    for (const href of hrefs) {
      const [pathname, search = ''] = href.split('?')
      const options = { financeEnvironment, conciliarEnabled, search }
      const rendered = clientRender(presentation, () => true, true, pathname, options)
      assert.equal(currentLinks(rendered.html).length, 1, `${presentation}/${financeEnvironment}: un único enlace marcado para ${href}`)
      assert.equal(currentHref(rendered.html), href)
      assert.match(currentLinks(rendered.html)[0], /bg-orange-50 text-orange-600/, 'el marcador accesible coincide con la presentación visual')
      const withExtraQuery = clientRender(presentation, () => true, true, pathname, { ...options, search: [search, 'pagina=2&orden=nombre'].filter(Boolean).join('&') })
      assert.equal(currentHref(withExtraQuery.html), href, 'las queries ajenas no cambian la selección')
      const negative = clientRender(presentation, () => true, true, `${pathname}-no-es-esta-pagina`, options)
      assert.notEqual(currentHref(negative.html), href, 'un prefijo sin límite de segmento no marca el enlace')
      assert.notEqual(currentHref(negative.html), '/admin', 'el root no se marca para páginas descendientes')
      checkedVisibleHrefs++
    }
  }
  const clientGroup = presentation === 'agrupado' ? 'Clientes y contratos' : 'Clientes'
  const commercialGroup = presentation === 'agrupado' ? 'Comercial' : 'CRM'
  const rootNavigation = getSidebarNavigation('staging', true, presentation)
  const root = allNodes(rootNavigation).find(item => item.href === draxtonRoot)!
  for (const item of [root, ...root.subitems!]) {
    for (const pathname of [item.href, `${item.href}/detalle/42`]) {
      const html = clientRender(presentation, () => true, true, pathname, { search: 'segmento=PARTICULAR' }).html
      assert.equal(currentHref(html), item.href, `${presentation}: ${pathname}`)
      assert.equal(currentLinks(html).length, 1)
      assert.deepEqual(activeGroupLabels(html), [clientGroup], 'solo su grupo real se marca, jamás CRM ni Finanzas')
      const closed = clientRender(presentation, () => true, false, pathname, { search: 'segmento=PARTICULAR' })
      assert.deepEqual(Array.from(closed.autoOpened), [clientGroup, `item:${draxtonRoot}`], 'se abre únicamente su ascendencia real')
    }
  }
  for (const search of ['', 'pagina=2', 'segmento=EMPRESA', 'segmento=particular', 'segmento=']) {
    const html = clientRender(presentation, () => true, true, '/admin/clientes', { search }).html
    assert.equal(currentHref(html), '/admin/clientes')
    assert.equal(currentLinks(html).length, 1)
    assert.match(currentLinks(html)[0], /aria-label="Abrir Todos los clientes"/, 'el duplicado padre no se marca')
    assert.deepEqual(activeGroupLabels(html), [clientGroup])
  }
  for (const search of ['segmento=PARTICULAR', 'pagina=2&segmento=%50ARTICULAR']) {
    const html = clientRender(presentation, () => true, true, '/admin/clientes', { search }).html
    assert.equal(currentHref(html), '/admin/clientes?segmento=PARTICULAR')
    assert.equal(currentLinks(html).length, 1)
    assert.deepEqual(activeGroupLabels(html), [commercialGroup])
    assert.deepEqual(Array.from(clientRender(presentation, () => true, false, '/admin/clientes', { search }).autoOpened), [commercialGroup])
  }
  const rootHtml = clientRender(presentation, () => true, true, '/admin').html
  assert.equal(currentHref(rootHtml), '/admin')
  assert.equal(currentLinks(rootHtml).length, 1)
  assert.deepEqual(activeGroupLabels(rootHtml), presentation === 'agrupado' ? ['Inicio'] : [])
  const missing = clientRender(presentation, () => true, false, '/admin/no-menu-sintetico')
  assert.deepEqual(currentLinks(missing.html), [])
  assert.deepEqual(Array.from(missing.autoOpened), [])
  const technicalChild = `${draxtonRoot}/informes`
  const technical = clientRender(presentation, technicalAccess(), true, technicalChild)
  assert.equal(currentHref(technical.html), technicalChild)
  assert.deepEqual(activeGroupLabels(technical.html), [clientGroup])
  assert.doesNotMatch(technical.html, /href="\/admin\/clientes\/ggcc\/draxton"/, 'el contenedor no enlaza ni se marca como página')
  assert.deepEqual(Array.from(clientRender(presentation, technicalAccess(), false, technicalChild).autoOpened), [clientGroup, `item:${draxtonRoot}`])
  const syntheticSurfaceFilter = clientRender(presentation, () => true, true, technicalChild, { hasSurfaceAccess: href => href === technicalChild })
  assert.equal(currentHref(syntheticSurfaceFilter.html), technicalChild)
  assert.doesNotMatch(syntheticSurfaceFilter.html, /href="\/admin\/clientes\/ggcc\/draxton"/)
  for (const conciliarEnabled of [true, false]) {
    const href = conciliarEnabled ? '/admin/finanzas/conciliar' : '/admin/finanzas/modo-facil'
    const easy = clientRender(presentation, () => false, true, href, { easyOnly: true, conciliarEnabled })
    assert.equal(currentHref(easy.html), href, 'Modo fácil reutiliza la resolución central sin alterar sus enlaces')
    assert.equal(currentLinks(easy.html).length, 1)
  }
}
assert.equal(checkedVisibleHrefs, expectedVisibleHrefs, 'se comprueban todos los href de la matriz main preservada')
console.log(`sidebar active link/query, negative segment boundaries and ancestry HTML synthetic tests: ok (${checkedVisibleHrefs} visible href/environment/presentation cases)`)

// Stateful hooks execute the real interactive component across rerenders. The
// matcher and expansion effect are not reimplemented by this synthetic harness.
type InteractiveHookSlot = {
  value?: any
  deps?: unknown[]
  effect?: () => void
}
function interactiveMount(presentation: 'historico' | 'agrupado', canRead: (section: string) => boolean, initialPath: string, initialSearch = '') {
  let pathname = initialPath
  let search = initialSearch
  let hookIndex = 0
  let dirty = false
  let pending: (() => void)[] = []
  const slots: InteractiveHookSlot[] = []
  const surfaceAccess = () => true
  const changed = (previous: unknown[] | undefined, next: unknown[]) => !previous || previous.length !== next.length
    || next.some((value, index) => !Object.is(value, previous[index]))
  const exports: Record<string, any> = {}
  runInNewContext(clientSource, { exports, React, require: (id: string) => {
    if (id === 'react') return {
      ...React,
      useState: (initial: unknown) => {
        const index = hookIndex++
        const slot = slots[index] ?? (slots[index] = { value: initial })
        return [slot.value, (update: any) => {
          const next = typeof update === 'function' ? update(slot.value) : update
          if (!Object.is(next, slot.value)) { slot.value = next; dirty = true }
        }]
      },
      useMemo: (fn: () => unknown, deps: unknown[]) => {
        const index = hookIndex++
        const slot = slots[index] ?? (slots[index] = {})
        if (changed(slot.deps, deps)) { slot.value = fn(); slot.deps = deps }
        return slot.value
      },
      useEffect: (fn: () => void, deps: unknown[]) => {
        const index = hookIndex++
        const slot = slots[index] ?? (slots[index] = {})
        if (changed(slot.deps, deps)) pending.push(fn)
        slot.deps = deps
        slot.effect = fn
      },
    }
    if (id === 'next/link') return { default: ({ href, children, className, ...props }: any) => createElement('a', {
      href, className, 'aria-label': props['aria-label'], 'aria-current': props['aria-current'],
    }, children) }
    if (id === 'next/navigation') return { usePathname: () => pathname, useSearchParams: () => new URLSearchParams(search) }
    if (id === '../RoleContext') return { useRole: () => ({ hasAccess: canRead, hasSurfaceAccess: surfaceAccess, effectiveRole: 'VISOR', isViewingAs: false }) }
    if (id === '../DraxtonPageScope') return draxtonPageScope
    if (id === '../sidebar-navigation') return sidebarNavigation
    if (id === '../sidebar-active') return sidebarActive
    if (id === '../presentation/AdminSidebarIcon') return sidebarIcons
    throw new Error(`Dependencia interactiva inesperada: ${id}`)
  } })
  let tree: any
  let html = ''
  function render(nextPath = pathname, nextSearch = search) {
    pathname = nextPath
    search = nextSearch
    let renders = 0
    do {
      assert.ok(renders++ < 10, 'los hooks sintéticos alcanzan una actualización estable')
      hookIndex = 0
      dirty = false
      pending = []
      // Execute the new REAL context hook inside a real React render dispatcher;
      // the existing stateful expansion harness remains unchanged.
      html = renderToStaticMarkup(createElement(() => {
        tree = exports.default({ user: { name: 'Sintético', email: 'sintetico@example.test' },
          financeEnvironment: 'staging', conciliarEnabled: true, rentabilidadReadonlyEnabled: false,
          crmImportacionesCerradas: false, menuPresentation: presentation })
        return tree
      }))
      for (const effect of pending) effect()
    } while (dirty)
    return html
  }
  const buttons = () => {
    const result: any[] = []
    const visit = (node: any) => {
      if (!node || typeof node !== 'object') return
      if (node.type === 'button') result.push(node)
      React.Children.forEach(node.props?.children, visit)
    }
    visit(tree)
    return result
  }
  const draxtonToggle = () => buttons().find(button => button.props['aria-label'] === 'Desplegar GGCC Draxton')
  render()
  return {
    render,
    get html() { return html },
    get draxtonExpanded() { return draxtonToggle()?.props['aria-expanded'] },
    groupExpanded: (name: string) => buttons().find(button => React.Children.toArray(button.props.children).includes(name))?.props['aria-expanded'],
    toggleDraxton: () => {
      const button = draxtonToggle()
      assert.ok(button, 'el contenedor Draxton tiene control, no permiso de root implícito')
      button.props.onClick()
      render()
    },
    toggleGroup: (name: string) => {
      const button = buttons().find(candidate => React.Children.toArray(candidate.props.children).includes(name))
      assert.ok(button, `existe el control del grupo ${name}`)
      button.props.onClick()
      render()
    },
  }
}
for (const presentation of ['historico', 'agrupado'] as const) {
  const clientGroup = presentation === 'agrupado' ? 'Clientes y contratos' : 'Clientes'
  const commercialGroup = presentation === 'agrupado' ? 'Comercial' : 'CRM'
  const firstChild = `${draxtonRoot}/informes`
  const secondChild = `${draxtonRoot}/kpis`
  const mounted = interactiveMount(presentation, technicalAccess(), firstChild, 'segmento=PARTICULAR')
  assert.equal(mounted.draxtonExpanded, true, 'la ruta técnica abre la ascendencia real')
  assert.equal(currentHref(mounted.html), firstChild)
  assert.equal(currentLinks(mounted.html).length, 1)
  assert.deepEqual(activeGroupLabels(mounted.html), [clientGroup])
  mounted.toggleDraxton()
  assert.equal(mounted.draxtonExpanded, false, 'el cierre manual se mantiene tras el rerender del estado')
  mounted.render(firstChild, 'segmento=PARTICULAR')
  mounted.render(firstChild, 'segmento=PARTICULAR')
  assert.equal(mounted.draxtonExpanded, false, 'misma ruta y query no reabren el contenedor interactivo')
  assert.deepEqual(currentLinks(mounted.html), [], 'una rama cerrada no inventa un enlace current al contenedor')
  mounted.render(secondChild, 'segmento=PARTICULAR')
  assert.equal(mounted.draxtonExpanded, true, 'una navegación real vuelve a abrir la rama del hijo autorizado')
  assert.equal(currentHref(mounted.html), secondChild)
  assert.equal(currentLinks(mounted.html).length, 1)
  assert.doesNotMatch(mounted.html, /href="\/admin\/clientes\/ggcc\/draxton"|href="\/admin\/finanzas\/clientes\/ggcc-draxton"/)

  // Manual expansion of an unrelated group is retained by the actual interactive
  // effect; unlike the desktop SSR effect it does not close unrelated branches.
  const ownerAccess = (section: string) => hasAccess({ ...noPreview, section, isArea4Owner: true,
    isSuperAdmin: true, effectiveRole: 'SUPER_ADMIN', userRoles: ['SUPER_ADMIN'], permisosGranulares: [], tienePermisosGranulares: false })
  const ownerMounted = interactiveMount(presentation, ownerAccess, financeDraxton)
  assert.equal(currentHref(ownerMounted.html), financeDraxton)
  assert.deepEqual(activeGroupLabels(ownerMounted.html), [clientGroup], 'Finanzas externa al prefix sólo marca su grupo del árbol')
  ownerMounted.toggleGroup(commercialGroup)
  ownerMounted.toggleDraxton()
  ownerMounted.render(financeDraxton)
  assert.equal(ownerMounted.draxtonExpanded, false, 'se conserva cierre manual con otra expansión manual abierta')
  assert.equal(ownerMounted.groupExpanded(commercialGroup), true, 'el rerender no elimina la expansión manual ajena')
  assert.deepEqual(activeGroupLabels(ownerMounted.html), [clientGroup], 'abrir Comercial no lo convierte en grupo activo')

  for (const item of AREA4_DRAXTON_TECHNICAL_MENU) {
    for (const pathname of [item.href, `${item.href}/detalle/42`]) {
      const rendered = clientRender(presentation, technicalAccess(), true, pathname, { search: 'segmento=PARTICULAR' })
      assert.equal(currentLinks(rendered.html).length, 1, `${presentation}: técnico marca sólo ${item.href}`)
      assert.equal(currentHref(rendered.html), item.href)
      assert.deepEqual(activeGroupLabels(rendered.html), [clientGroup])
      assert.doesNotMatch(rendered.html, /href="\/admin\/clientes\/ggcc\/draxton"|href="\/admin\/finanzas\/clientes\/ggcc-draxton"/)
    }
  }
  for (const pathname of [draxtonRoot, financeDraxton]) {
    const rendered = clientRender(presentation, technicalAccess(), true, pathname)
    assert.deepEqual(currentLinks(rendered.html), [], 'metadatos de contenedor y Finanzas no conceden enlace current al técnico')
    assert.deepEqual(Array.from(clientRender(presentation, technicalAccess(), false, pathname).autoOpened), [])
  }
}
console.log('interactive manual collapse/rerender, external Finanzas ancestry and eight technical current-link negatives: synthetic only')

// Production presentation extends, never replaces, the original matrix above.
import { DRAXTON_PAGE_GRANTS, DRAXTON_PAGE_SURFACES, DRAXTON_OWN_PAGES } from '../lib/area4/draxton-page-contract'
const productionPersonalAccess = (section: string) => hasAccess({ ...noPreview, section, effectiveRole: 'VISOR', isSuperAdmin: false,
  userRoles: ['VISOR'], permisosGranulares: [...DRAXTON_PAGE_GRANTS], tienePermisosGranulares: true, permissionsAdopted: true })
const personalExpected = [...DRAXTON_PAGE_SURFACES, ...DRAXTON_OWN_PAGES].map(surface => surface.path).sort()
const personalOrdered = sidebarNavigation.filterDraxtonSidebarNavigation(filterAuthorizedSidebarNavigation(null,
  productionPersonalAccess, false, 'ordenado', () => true, false, { orderedEnabled: true }), true)
assert.deepEqual(links(personalOrdered), personalExpected, 'Production scope conserva sólo cuatro páginas + tres Own después de ACL')
const orderedSsr = renderToStaticMarkup(createElement(AdminSidebarMenu, { navigation: personalOrdered,
  user: { name: 'Sintético', email: 'sintetico@example.test' }, financeEnvironment: null, orderedEnabled: true,
  pathname: DRAXTON_PAGE_SURFACES[0].path, restricted: true, homePath: DRAXTON_PAGE_SURFACES[0].path }))
assert.match(orderedSsr, /data-admin-sidebar-group="Clientes" open=""/)
assert.doesNotMatch(orderedSsr, /href="\/admin"|href="\/admin\/clientes\/ggcc\/draxton"|prefetch/)
for (const path of personalExpected) {
  const rendered = clientRender('agrupado', productionPersonalAccess, true, path,
    { financeEnvironment: null, conciliarEnabled: false, orderedEnabled: true, restricted: true })
  const hrefs = [...rendered.html.matchAll(/href="([^"]+)"/g)].map(match => match[1])
  assert.deepEqual([...new Set(hrefs)].sort(), personalExpected, 'lazy mantiene exactas las siete rutas y logo ya autorizado')
  assert.equal(currentLinks(rendered.html).length, 1)
  assert.equal(currentHref(rendered.html), path)
  assert.doesNotMatch(rendered.html, /href="\/admin"|href="\/admin\/clientes\/ggcc\/draxton"/)
}
const personalSurfaceRevoked = clientRender('agrupado', productionPersonalAccess, true, DRAXTON_PAGE_SURFACES[0].path,
  { financeEnvironment: null, conciliarEnabled: false, orderedEnabled: true, restricted: true,
    hasSurfaceAccess: href => href !== DRAXTON_PAGE_SURFACES[0].path })
assert.doesNotMatch(personalSurfaceRevoked.html, /href="\/admin\/clientes\/ggcc\/draxton\/actualizaciones"/)
const personalActing = clientRender('agrupado', productionPersonalAccess, true, DRAXTON_PAGE_SURFACES[0].path,
  { financeEnvironment: null, conciliarEnabled: false, orderedEnabled: true, restricted: true, isViewingAs: true })
assert.deepEqual([...new Set([...personalActing.html.matchAll(/href="([^"]+)"/g)].map(match => match[1]))].sort(), personalExpected, 'Main11 acting conserva Own autorizado después de ACL, no el árbol anterior')
assert.doesNotMatch(personalActing.html, /href="\/admin"|href="\/admin\/clientes\/ggcc\/draxton"/, 'acting sigue sin root ni contenedor enlazado')
console.log('Production ordered SSR/lazy and REAL Scope exact seven/post-surface revocation/acting seven: synthetic only')

// Causal logo oracle: no allowed leaf means no invented /admin link in either renderer.
const noLeafSsr = renderToStaticMarkup(createElement(AdminSidebarMenu, { navigation: [],
  user: { name: 'Sintético', email: 'sintetico@example.test' }, orderedEnabled: true, restricted: true }))
assert.doesNotMatch(noLeafSsr, /href=/)
const noLeafClient = clientRender('agrupado', () => false, true, '/admin',
  { financeEnvironment: null, conciliarEnabled: false, orderedEnabled: true, restricted: true })
assert.doesNotMatch(noLeafClient.html, /href=/)
