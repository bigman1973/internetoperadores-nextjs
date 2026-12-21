import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import * as React from 'react'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import './adminSidebarMount.synthetic.test'
import './adminSidebarPrefetch.synthetic.test'
import * as payroll from '../lib/area4/payroll-access'
import { AREA4_DRAXTON_TECHNICAL_MENU, area4SectionByKey } from '../lib/area4/section-registry'
import * as sidebarNavigation from '../components/admin/sidebar-navigation'
import * as sidebarIcons from '../components/admin/presentation/AdminSidebarIcon'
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
function clientRender(presentation: 'historico' | 'agrupado', canRead: (section: string) => boolean, opened = true, pathname = financeDraxton, options: { payrollAllowed?: boolean; isViewingAs?: boolean; search?: string; financeEnvironment?: sidebarNavigation.FinanceEnvironment; conciliarEnabled?: boolean; easyOnly?: boolean; hasSurfaceAccess?: (href: string) => boolean } = {}) {
  const financeEnvironment = options.financeEnvironment === undefined ? 'staging' : options.financeEnvironment
  const conciliarEnabled = options.conciliarEnabled ?? true
  const navigation = options.easyOnly ? getEasyOnlySidebarNavigation(financeEnvironment, conciliarEnabled)
    : filterAuthorizedSidebarNavigation(financeEnvironment, canRead, conciliarEnabled, presentation, options.hasSurfaceAccess ?? (() => true))
  const initialOpen = opened ? [...navigation.map(entry => entry.name), ...allNodes(navigation).map(item => `item:${item.href}`)] : []
  let autoOpened: string[] = []
  const exports: Record<string, any> = {}
  runInNewContext(clientSource, { exports, React, require: (id: string) => {
    if (id === 'react') return { ...React, useState: () => [initialOpen, (update: (prev: string[]) => string[]) => { autoOpened = update(initialOpen) }], useMemo: (fn: () => unknown) => fn(), useEffect: (fn: () => void) => fn() }
    if (id === 'next/link') return { default: ({ href, children, className, ...props }: any) => createElement('a', { href, className, 'aria-label': props['aria-label'], 'aria-current': props['aria-current'] }, children) }
    if (id === 'next/navigation') return { usePathname: () => pathname, useSearchParams: () => new URLSearchParams(options.search) }
    if (id === '../RoleContext') return { useRole: () => ({ hasAccess: canRead, hasSurfaceAccess: options.hasSurfaceAccess ?? (() => true), effectiveRole: 'VISOR', isViewingAs: Boolean(options.isViewingAs) }) }
    if (id === '../sidebar-navigation') return sidebarNavigation
    if (id === '../presentation/AdminSidebarIcon') return sidebarIcons
    if (id === '@/lib/area4/payroll-access') return payroll
    throw new Error(`Dependencia cliente inesperada: ${id}`)
  } })
  const html = renderToStaticMarkup(createElement(exports.default, { user: { name: 'Sintético', email: 'sintetico@example.test' }, financeEnvironment, conciliarEnabled, menuPresentation: presentation, payrollAllowed: options.payrollAllowed, easyOnly: options.easyOnly }))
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

// Real pure SSR function, isolated from session/DB. The server boolean is presentation only.
const layoutText = readFileSync('app/admin/layout.tsx', 'utf8')
const pureLayoutText = layoutText.slice(layoutText.indexOf('function getSidebarInitialModel('), layoutText.indexOf('export default async function AdminLayout('))
const pureExports: Record<string, any> = {}
runInNewContext(ts.transpileModule(pureLayoutText + '\nexports.initial = getSidebarInitialModel', { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
  { exports: pureExports, hasAccess: () => true, filterAuthorizedSidebarNavigation, getEasyOnlySidebarNavigation, permissionSignature,
    area4PayrollSurface: payroll.area4PayrollSurface, area4SurfaceSeedAllows: () => true,
    area4SurfacePermissionSignature: () => '', importacionesCrmCerradas: () => false })
for (const presentation of ['historico', 'agrupado'] as const) {
  for (const allowed of [false, true]) {
    const ssr = pureExports.initial({ userRole: 'GERENTE', userRoles: ['GERENTE'], easyOnly: false, financeEnvironment: 'staging',
      conciliarEnabled: true, initialPermissions: [], isArea4Owner: false, isViewingAsUser: false, viewingUser: null,
      menuPresentation: presentation, permissionsAdopted: true, surfacePermissions: [], payrollAllowed: allowed })
    const client = clientRender(presentation, () => true, true, '/admin', { payrollAllowed: allowed })
    const ssrSalary = links(ssr.navigation).filter(payroll.area4PayrollSurface)
    const clientSalary = [...client.html.matchAll(/href="([^"]+)"/g)].map(m => m[1]).filter(payroll.area4PayrollSurface).sort()
    assert.deepEqual(clientSalary, ssrSalary, `${presentation}: equivalencia salarial SSR/móvil`)
    assert.equal(ssrSalary.length > 0, allowed, 'cuenta contable o gerente no revisor sin enlaces; revisor nativo y owner sí')
  }
  const preview = clientRender(presentation, () => true, true, '/admin', { payrollAllowed: true, isViewingAs: true })
  assert.ok(![...preview.html.matchAll(/href="([^"]+)"/g)].some(m => payroll.area4PayrollSurface(m[1])), 'ni siquiera el booleano del owner abre salario durante previsualización')
}
assert.match(layoutText, /area4CanManagePayroll\(payrollIdentity, isViewingAsUser\)/, 'el booleano viene de identidad SQL viva, no del rol ni del email JWT')
console.log('payroll native boolean, salary links SSR/mobile equivalence and preview veto synthetic tests: ok')

// Synthetic HTML/hooks only: no browser, session, database or route-access assertion.
const currentLinks = (html: string) => [...html.matchAll(/<a\b[^>]*>/g)]
  .map(match => match[0]).filter(tag => /aria-current="page"/.test(tag))
const currentHref = (html: string) => currentLinks(html)[0]?.match(/href="([^"]+)"/)?.[1].replaceAll('&amp;', '&')
const activeGroupLabels = (html: string) => [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
  .filter(match => /class="[^"]* text-orange-600(?: |")/.test(match[1]) && !/bg-orange-50/.test(match[1]))
  .map(match => match[2].replace(/<svg\b[\s\S]*?<\/svg>/g, ''))
let checkedVisibleHrefs = 0
for (const presentation of ['historico', 'agrupado'] as const) {
  for (const [financeEnvironment, conciliarEnabled] of [['staging', true], ['staging', false], ['production', false], [null, false]] as const) {
    const navigation = filterAuthorizedSidebarNavigation(financeEnvironment, () => true, conciliarEnabled, presentation, () => true)
    const hrefs = [...new Set(links(navigation))]
    for (const href of hrefs) {
      const [pathname, search = ''] = href.split('?')
      const options = { financeEnvironment, conciliarEnabled, search, payrollAllowed: true }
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
      const html = clientRender(presentation, () => true, true, pathname, { search: 'segmento=PARTICULAR', payrollAllowed: true }).html
      assert.equal(currentHref(html), item.href, `${presentation}: ${pathname}`)
      assert.equal(currentLinks(html).length, 1)
      assert.deepEqual(activeGroupLabels(html), [clientGroup], 'solo su grupo real se marca, jamás CRM ni Finanzas')
      const closed = clientRender(presentation, () => true, false, pathname, { search: 'segmento=PARTICULAR', payrollAllowed: true })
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
console.log(`sidebar active link/query, negative segment boundaries and ancestry HTML synthetic tests: ok (${checkedVisibleHrefs} visible href/environment/presentation cases)`)

// Ordered staging regressions. Keep the historical harness and expectations above intact.
const orderedLabels = ['Inicio', 'Clientes', 'Dinero', 'Proyectos', 'Equipo', 'Mi espacio', 'Herramientas']
const orderedOwnerAccess = (section: string) => hasAccess({ ...noPreview, section, isArea4Owner: true,
  isSuperAdmin: true, effectiveRole: 'SUPER_ADMIN', userRoles: ['SUPER_ADMIN'], permisosGranulares: [], tienePermisosGranulares: false })
const orderedNavigation = (canRead: (section: string) => boolean, surface: (href: string) => boolean = () => true) =>
  filterAuthorizedSidebarNavigation('staging', canRead, true, 'ordenado', surface)
// The brand is outside nav and is an extra /admin anchor, not a menu occurrence.
const orderedHtmlLinks = (html: string) => [...(html.match(/<nav\b[\s\S]*?<\/nav>/)?.[0] ?? '').matchAll(/href="([^"]+)"/g)]
  .map(match => match[1].replaceAll('&amp;', '&')).sort()
const orderedRaw = getSidebarNavigation('staging', true, 'ordenado')
const orderedOwnerTree = orderedNavigation(orderedOwnerAccess)
assert.equal(links(orderedRaw).length, 93, 'ordenado raw: se conservan 93 apariciones, no se deduplican padres ni vistas')
assert.equal(new Set(links(orderedRaw)).size, 90, 'ordenado raw: 90 URLs distintas')
assert.deepEqual(links(orderedOwnerTree), links(getSidebarNavigation('staging', true, 'agrupado')), 'owner con evidencia de superficie conserva el multiconjunto original')
assert.deepEqual(orderedOwnerTree.map(entry => entry.name), orderedLabels)
for (const configured of ['historico', 'agrupado'] as const) {
  assert.equal(sidebarNavigation.resolveSidebarPresentation('staging', configured), 'ordenado')
  assert.equal(sidebarNavigation.resolveSidebarPresentation('production', configured), configured)
  assert.equal(sidebarNavigation.resolveSidebarPresentation(null, configured), configured)
}
const orderedOwnerSsr = ssrHtml(orderedOwnerTree)
assert.deepEqual([...orderedOwnerSsr.matchAll(/data-admin-sidebar-group="([^"]+)"/g)].map(match => match[1]), orderedLabels, 'SSR real: siete grupos en orden')
assert.deepEqual(orderedHtmlLinks(orderedOwnerSsr), links(orderedOwnerTree), 'SSR: exactamente los enlaces del árbol autorizado, sin contar el logotipo')
assert.match(orderedOwnerSsr, /<details data-admin-sidebar-item="Grandes cuentas">/)
assert.match(orderedOwnerSsr, /<details data-admin-sidebar-item="Draxton">/)
assert.doesNotMatch(orderedOwnerSsr, /href="#menu-/)
for (const item of allNodes(orderedOwnerTree).filter(item => item.href.startsWith('#menu-'))) {
  assert.equal(item.containerOnly, true, `${item.href}: identificador sintético nunca concede enlace`)
  assert.equal(item.section, undefined, `${item.href}: contenedor sintético no representa una sección ACL`)
}
const orderedEvaluatedSections: string[] = []
const orderedEvaluatedSurfaces: string[] = []
orderedNavigation(section => { orderedEvaluatedSections.push(section); return true }, href => { orderedEvaluatedSurfaces.push(href); return true })
assert.ok(orderedEvaluatedSections.length > 0 && orderedEvaluatedSurfaces.length > 0)
assert.ok(!orderedEvaluatedSections.some(section => section.startsWith('#menu-')))
assert.ok(!orderedEvaluatedSurfaces.some(href => href.startsWith('#menu-')), 'autorizar ANTES de reordenar: ningún identificador sintético entra en el evaluador')

// Reuse clientSource, React, icons, payroll and tree helpers; only adapt hooks to
// direct setState + dependency-aware rerenders. No DOM/browser/DB or network.
function orderedClient(canRead: (section: string) => boolean, options: {
  allOpen?: boolean; initialOpen?: string[]; payrollAllowed?: boolean; isViewingAs?: boolean;
  hasSurfaceAccess?: (href: string) => boolean; pathname?: string; search?: string;
} = {}) {
  const surface = options.hasSurfaceAccess ?? (() => true)
  const payrollAllowed = options.payrollAllowed ?? false
  const tree = orderedNavigation(canRead, href => (!payroll.area4PayrollSurface(href) || payrollAllowed && !options.isViewingAs) && surface(href))
  let state = options.allOpen ? [...tree.map(entry => entry.name), ...allNodes(tree).map(item => `item:${item.href}`)] : options.initialOpen ?? []
  let pathname = options.pathname ?? financeDraxton
  let search = options.search ?? ''
  let dirty = false
  let memoCursor = 0
  let effectCursor = 0
  let pending: (() => void)[] = []
  const memos: { deps: readonly unknown[]; value: unknown }[] = []
  const effects: (readonly unknown[])[] = []
  const sameDeps = (a: readonly unknown[] | undefined, b: readonly unknown[]) => Boolean(a && a.length === b.length && a.every((value, index) => Object.is(value, b[index])))
  const setState = (update: string[] | ((previous: string[]) => string[])) => {
    const next = typeof update === 'function' ? update(state) : update
    if (!Object.is(next, state)) { state = next; dirty = true }
  }
  const exports: Record<string, any> = {}
  const role = { hasAccess: canRead, hasSurfaceAccess: surface, effectiveRole: 'VISOR', isViewingAs: Boolean(options.isViewingAs) }
  runInNewContext(clientSource, { exports, React, require: (id: string) => {
    if (id === 'react') return { ...React, useState: () => [state, setState],
      useMemo: (fn: () => unknown, deps: readonly unknown[]) => {
        const index = memoCursor++
        if (!sameDeps(memos[index]?.deps, deps)) memos[index] = { deps, value: fn() }
        return memos[index].value
      },
      useEffect: (fn: () => void, deps: readonly unknown[]) => {
        const index = effectCursor++
        if (!sameDeps(effects[index], deps)) { effects[index] = deps; pending.push(fn) }
      } }
    if (id === 'next/link') return { default: ({ href, children, className, ...props }: any) => createElement('a', { href, className, 'aria-label': props['aria-label'], 'aria-current': props['aria-current'] }, children) }
    if (id === 'next/navigation') return { usePathname: () => pathname, useSearchParams: () => new URLSearchParams(search) }
    if (id === '../RoleContext') return { useRole: () => role }
    if (id === '../sidebar-navigation') return sidebarNavigation
    if (id === '../presentation/AdminSidebarIcon') return sidebarIcons
    if (id === '@/lib/area4/payroll-access') return payroll
    throw new Error(`Dependencia cliente ordenado inesperada: ${id}`)
  } })
  let element: React.ReactNode
  function render(flushEffects = true): string {
    for (let attempt = 0; attempt < 8; attempt++) {
      memoCursor = 0; effectCursor = 0; dirty = false; pending = []
      element = exports.default({ user: { name: 'Sintético', email: 'sintetico@example.test' }, financeEnvironment: 'staging', conciliarEnabled: true, menuPresentation: 'ordenado', payrollAllowed })
      const html = renderToStaticMarkup(element)
      if (flushEffects) pending.forEach(fn => fn())
      if (!dirty) return html
    }
    throw new Error('Los hooks ordenados no estabilizaron en ocho renders')
  }
  const text = (node: React.ReactNode): string => React.Children.toArray(node).map(child => React.isValidElement<{ children?: React.ReactNode }>(child)
    ? text(child.props.children) : typeof child === 'string' ? child : '').join('')
  function click(label: string) {
    const buttons: React.ReactElement<any>[] = []
    const visit = (node: React.ReactNode) => React.Children.forEach(node, child => {
      if (!React.isValidElement<any>(child)) return
      if (child.type === 'button' && (child.props['aria-label'] === `Desplegar ${label}` || text(child.props.children) === label)) buttons.push(child)
      visit(child.props.children)
    })
    visit(element)
    assert.equal(buttons.length, 1, `un único botón real para ${label}`)
    buttons[0].props.onClick()
  }
  return { render, click, open: () => Array.from(state), route: (nextPath: string, nextSearch = '') => { pathname = nextPath; search = nextSearch } }
}
const orderedOwnerClient = orderedClient(orderedOwnerAccess, { allOpen: true, payrollAllowed: true }).render(false)
for (const label of orderedLabels) assert.match(orderedOwnerClient, new RegExp(`>${label}<`), `móvil real: grupo ${label}`)
assert.deepEqual(orderedHtmlLinks(orderedOwnerClient), links(orderedOwnerTree), 'móvil totalmente expandido: mismo multiconjunto de enlaces que SSR')
assert.doesNotMatch(orderedOwnerClient, /href="#menu-/)

const orderedTechnical = orderedNavigation(technicalAccess())
assert.deepEqual(links(orderedTechnical), expectedTechnical, 'ordenado técnico: ocho enlaces exactos, no padres ni Finanzas')
assert.deepEqual(orderedTechnical.map(entry => entry.name), ['Clientes'], 'no se fabrican grupos vacíos ni autorizaciones')
for (const html of [ssrHtml(orderedTechnical), orderedClient(technicalAccess(), { allOpen: true }).render(false)]) {
  assert.deepEqual(orderedHtmlLinks(html), expectedTechnical)
  assert.doesNotMatch(html, /href="\/admin\/clientes"|href="\/admin\/clientes\/ggcc\/draxton"|href="\/admin\/finanzas\/clientes\/ggcc-draxton"|href="#menu-/)
}
const orderedRevoked = technicalGrants.map(grant => ({ ...grant, lectura: !grant.codigo.endsWith('.informes') }))
for (const html of [ssrHtml(orderedNavigation(technicalAccess(orderedRevoked))), orderedClient(technicalAccess(orderedRevoked), { allOpen: true }).render(false)]) {
  assert.equal(orderedHtmlLinks(html).length, 7)
  assert.doesNotMatch(html, /href="\/admin\/clientes\/ggcc\/draxton\/informes"/)
}
const orderedNarrowHref = `${draxtonRoot}/informes`
const orderedNarrowSurface = (href: string) => href === orderedNarrowHref
for (const html of [ssrHtml(orderedNavigation(technicalAccess(), orderedNarrowSurface)), orderedClient(technicalAccess(), { allOpen: true, hasSurfaceAccess: orderedNarrowSurface }).render(false)]) {
  assert.deepEqual(orderedHtmlLinks(html), [orderedNarrowHref], 'callback de superficie no concede el root ni hermanos')
  assert.doesNotMatch(html, /href="#menu-/)
}
const orderedActing = orderedNavigation(section => hasAccess({ ...actingAsUser, section }))
assert.deepEqual(links(orderedActing), ['/admin/crm/contactos'])
assert.deepEqual(orderedHtmlLinks(orderedClient(section => hasAccess({ ...actingAsUser, section }), { allOpen: true }).render(false)), links(orderedActing), 'actuación móvil conserva únicamente ACL efectiva')
for (const canRead of [() => false, (section: string) => hasAccess({ ...actingAsUser, section, viewingUser: null }), (section: string) => hasAccess({ ...closedManager, section })]) {
  assert.deepEqual(orderedNavigation(canRead), [], 'denegación, actuación sin identidad y ACL adoptada vacía siguen cerradas')
  assert.deepEqual(orderedHtmlLinks(orderedClient(canRead).render()), [])
}
const orderedDefaultSeed = filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado')
assert.ok(links(orderedDefaultSeed).length < links(orderedOwnerTree).length, 'la superficie por defecto no abre descriptores nuevos ni siquiera con callback amplio')
const orderedOriginalSeed = filterAuthorizedSidebarNavigation('staging', () => true, true, 'agrupado')
assert.deepEqual(links(orderedDefaultSeed), links(orderedOriginalSeed), 'reordenar después del filtro mantiene el fail-closed original')
for (const allowed of [false, true]) {
  const tree = orderedNavigation(() => true, href => !payroll.area4PayrollSurface(href) || allowed)
  const html = orderedClient(() => true, { allOpen: true, payrollAllowed: allowed }).render(false)
  assert.deepEqual(orderedHtmlLinks(html), links(tree), 'ordenado: booleano de nómina mantiene equivalencia SSR/móvil')
  assert.equal(orderedHtmlLinks(html).some(payroll.area4PayrollSurface), allowed)
}
assert.ok(!orderedHtmlLinks(orderedClient(() => true, { allOpen: true, payrollAllowed: true, isViewingAs: true }).render(false)).some(payroll.area4PayrollSurface), 'ordenado: previsualización veta nóminas aunque el booleano sea true')

const orderedDraxtonAncestry = ['Clientes', 'item:#menu-grandes-cuentas', `item:${draxtonRoot}`]
for (const href of [financeDraxton, draxtonRoot, ...AREA4_DRAXTON_TECHNICAL_MENU.map(item => item.href)]) {
  const mobile = orderedClient(orderedOwnerAccess, { pathname: href, search: 'segmento=PARTICULAR', payrollAllowed: true })
  const html = mobile.render()
  assert.equal(currentLinks(html).length, 1)
  assert.equal(currentHref(html), href, 'la query Particular no secuestra una ruta Draxton ni su Finanzas fuera del prefix')
  assert.deepEqual(mobile.open(), orderedDraxtonAncestry, 'móvil abre exactamente Clientes → Grandes cuentas → Draxton')
  assert.deepEqual(activeGroupLabels(html), ['Clientes'], 'Dinero no se activa para la Finanzas alojada bajo Draxton')
  assert.doesNotMatch(html, /href="#menu-/)
}
for (const search of ['segmento=PARTICULAR', 'pagina=2&segmento=%50ARTICULAR']) {
  const mobile = orderedClient(orderedOwnerAccess, { pathname: '/admin/clientes', search })
  const html = mobile.render()
  assert.equal(currentLinks(html).length, 1)
  assert.equal(currentHref(html), '/admin/clientes?segmento=PARTICULAR')
  assert.deepEqual(mobile.open(), ['Clientes'], 'Particular no abre Grandes cuentas ni Draxton')
  assert.doesNotMatch(html, /aria-label="Desplegar Draxton" aria-expanded="true"/)
}
for (const search of ['', 'pagina=2', 'segmento=particular', 'segmento=EMPRESA']) {
  const mobile = orderedClient(orderedOwnerAccess, { pathname: '/admin/clientes', search })
  assert.equal(currentHref(mobile.render()), '/admin/clientes')
  assert.deepEqual(mobile.open(), ['Clientes', 'item:/admin/clientes'], 'solo la ascendencia real de Todos los clientes, nunca Grandes cuentas ni Draxton')
}
const orderedNegative = orderedClient(orderedOwnerAccess, { pathname: `${financeDraxton}-no-es-esta-pagina`, search: 'segmento=PARTICULAR' })
const orderedNegativeHtml = orderedNegative.render()
assert.equal(currentLinks(orderedNegativeHtml).length, 1)
assert.equal(currentHref(orderedNegativeHtml), '/admin/finanzas', 'el límite negativo de segmento no engancha Draxton: solo el fallback financiero real')
assert.deepEqual(orderedNegative.open(), ['Dinero'], 'el fallback no abre Clientes, Grandes cuentas ni Draxton')

const orderedLifecycle = orderedClient(orderedOwnerAccess, { payrollAllowed: true, initialOpen: ['Dinero', 'item:#menu-banco'] })
assert.equal(currentHref(orderedLifecycle.render()), financeDraxton)
assert.deepEqual(orderedLifecycle.open(), orderedDraxtonAncestry, 'setOpenGroups(activeGroups) cierra ramas previamente abiertas')
orderedLifecycle.click('Draxton')
assert.equal(currentHref(orderedLifecycle.render()), undefined, 'colapsar Draxton oculta su enlace activo, no fabrica otro activo')
assert.deepEqual(orderedLifecycle.open(), orderedDraxtonAncestry.slice(0, 2))
orderedLifecycle.render()
assert.deepEqual(orderedLifecycle.open(), orderedDraxtonAncestry.slice(0, 2), 'el efecto no reabre el colapso manual sin cambio de ruta/árbol')
orderedLifecycle.route(orderedNarrowHref)
assert.equal(currentHref(orderedLifecycle.render()), orderedNarrowHref)
assert.deepEqual(orderedLifecycle.open(), orderedDraxtonAncestry, 'una ruta nueva reabre su ascendencia')
orderedLifecycle.route('/admin/finanzas/conciliar')
assert.equal(currentHref(orderedLifecycle.render()), '/admin/finanzas/conciliar')
assert.deepEqual(orderedLifecycle.open(), ['Dinero', 'item:#menu-banco'], 'cambio a Banco cierra Clientes, Grandes cuentas y Draxton')
orderedLifecycle.click('Dinero')
orderedLifecycle.render()
assert.deepEqual(orderedLifecycle.open(), ['item:#menu-banco'])
orderedLifecycle.render()
assert.deepEqual(orderedLifecycle.open(), ['item:#menu-banco'], 'grupo superior permanece colapsado hasta cambiar la ruta')
orderedLifecycle.route('/admin/no-menu-ordenado')
assert.deepEqual(currentLinks(orderedLifecycle.render()), [])
assert.deepEqual(orderedLifecycle.open(), [], 'ruta sin menú limpia todas las ramas anteriores')
orderedLifecycle.route(financeDraxton, 'segmento=PARTICULAR')
assert.equal(currentHref(orderedLifecycle.render()), financeDraxton)
assert.deepEqual(orderedLifecycle.open(), orderedDraxtonAncestry)
console.log('ordered staging real SSR/mobile: seven groups, authorized links, fail-closed, payroll, synthetic containers, Draxton/query ancestry and route/manual-collapse lifecycle: ok')

assert.equal(allNodes(orderedOwnerTree).filter(item => item.name === 'Leads' && item.collapsible).length, 1, 'ordenado: un solo contenedor Leads, sin wrapper duplicado')
assert.equal((orderedOwnerSsr.match(/aria-label="Desplegar Leads"/g) ?? []).length, 1, 'SSR real: un único Desplegar Leads')
assert.equal((orderedOwnerClient.match(/aria-label="Desplegar Leads"/g) ?? []).length, 1, 'cliente real expandido: un único Desplegar Leads')
console.log('ordered staging Leads unique SSR/mobile toggle: ok')
