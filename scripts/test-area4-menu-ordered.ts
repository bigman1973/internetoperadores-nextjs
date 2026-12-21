import assert from 'node:assert/strict'
import test from 'node:test'
import {
  filterAuthorizedSidebarNavigation, getSidebarNavigation, isSidebarNavigationGroup,
  reorderSidebarNavigation, resolveSidebarPresentation, resolveSidebarActiveNavigation,
  type SidebarNavigationEntry, type SidebarNavigationItem,
} from '../components/admin/sidebar-navigation'
import { area4RegisteredSurface } from '../lib/area4/section-registry'
import { AREA4_PRODUCTION_ORIGIN, productionPresentationEnabled } from '../lib/area4/production-presentation'

const own: SidebarNavigationItem = { name: 'Mis gastos', href: '/empleado/gastos', icon: 'receiptPercent', section: 'empleado.portal', exact: true }
const groups = ['Inicio', 'Clientes', 'Dinero', 'Proyectos', 'Equipo', 'Mi espacio', 'Herramientas']
const aliases = ['/admin/clientes', '/admin/leads-soluciones']
function nodes(tree: readonly SidebarNavigationEntry[]): SidebarNavigationItem[] {
  const visit = (item: SidebarNavigationItem): SidebarNavigationItem[] => [item, ...(item.subitems || []).flatMap(visit)]
  return tree.flatMap(entry => isSidebarNavigationGroup(entry) ? entry.children.flatMap(visit) : visit(entry))
}
function links(tree: readonly SidebarNavigationEntry[]) { return nodes(tree).filter(item => !item.containerOnly) }
function signature(items: readonly SidebarNavigationItem[]) {
  return items.map(item => JSON.stringify([item.href, item.section, Boolean(item.exact)])).sort()
}
function oracle(original: readonly SidebarNavigationEntry[], ownAllowed: boolean) {
  const source = links(original)
  const removed = new Set<SidebarNavigationItem>()
  for (const href of aliases) {
    const occurrences = source.filter(item => item.href === href)
    assert.ok(occurrences.length <= 2)
    if (occurrences.length === 2) removed.add(occurrences[href === '/admin/clientes' ? 1 : 0])
  }
  return [...source.filter(item => !removed.has(item)), ...(ownAllowed ? [own] : [])]
}
function compare(original: readonly SidebarNavigationEntry[], ordered: readonly SidebarNavigationEntry[], ownAllowed: boolean) {
  assert.deepEqual(signature(links(ordered)), signature(oracle(original, ownAllowed)), 'URL/query/sección/exact MAIN, sólo aliases aprobados y own autorizado')
  assert.ok(links(ordered).every(item => !item.href.startsWith('#menu-')))
  assert.deepEqual(ordered.map(entry => entry.name), groups.filter(name => ordered.some(entry => entry.name === name)))
}

const prod = { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production' }
test('presentation Production www exacta es independiente de Finance', () => {
  assert.equal(productionPresentationEnabled(AREA4_PRODUCTION_ORIGIN, prod), true)
  for (const origin of ['http://www.internetoperadores.com', 'https://internetoperadores.com', 'https://staging.internetoperadores.com', 'https://www.internetoperadores.com:443', 'https://www.internetoperadores.com.evil.test']) {
    assert.equal(productionPresentationEnabled(origin, prod), false, origin)
  }
  for (const env of [{ VERCEL_ENV: 'preview' }, { VERCEL_ENV: 'staging' }, { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'preview' }, {}]) {
    assert.equal(productionPresentationEnabled(AREA4_PRODUCTION_ORIGIN, env), false)
  }
  for (const configured of ['historico', 'agrupado'] as const) {
    assert.equal(resolveSidebarPresentation(false, configured), configured)
    assert.equal(resolveSidebarPresentation(true, configured), 'ordenado')
  }
})

test('matriz MAIN completa conserva disponibilidad y firma readonly, sin forzar 91 URLs Stage', () => {
  for (const environment of ['staging', 'production', null] as const) for (const conciliar of [false, true]) {
    for (const readonly of [false, true]) for (const closed of [false, true]) {
      const gates = { crmImportacionesCerradas: closed, orderedEnabled: true }
      const original = getSidebarNavigation(environment, conciliar, 'agrupado', readonly, gates)
      const before = JSON.stringify(original)
      const ordered = getSidebarNavigation(environment, conciliar, 'ordenado', readonly, gates)
      compare(original, ordered, true)
      assert.equal(JSON.stringify(original), before, 'reordenado puro')
      const disabled = getSidebarNavigation(environment, conciliar, 'ordenado', readonly, { crmImportacionesCerradas: closed })
      assert.deepEqual(disabled, getSidebarNavigation(environment, conciliar, 'historico', readonly, { crmImportacionesCerradas: closed }))
      const rent = links(ordered).find(item => item.href === '/admin/rentabilidad')
      if (rent && environment !== 'staging') assert.equal(rent.name, 'Rentabilidad · solo lectura')
      for (const href of ['/admin/finanzas/clientes/ggcc-draxton', '/admin/clientes/ggcc/draxton/finanzas']) {
        assert.deepEqual(signature(links(ordered).filter(item => item.href === href)), signature(links(original).filter(item => item.href === href)))
      }
    }
  }
})

test('callbacks originales antes de sintéticos, y cada hoja aislada conserva ACL/surface independientes', () => {
  const original = getSidebarNavigation(null, false, 'agrupado')
  const visitedSurfaces: string[] = []
  const visitedSections: string[] = []
  const tree = filterAuthorizedSidebarNavigation(null, section => { visitedSections.push(section); return true }, false, 'ordenado', href => { visitedSurfaces.push(href); return true }, false, { orderedEnabled: true })
  assert.deepEqual([...visitedSurfaces].sort(), [...nodes(original).map(item => item.href), own.href].sort())
  assert.deepEqual([...visitedSections].sort(), [...nodes(original).flatMap(item => item.section ? [item.section] : []), own.section!].sort())
  assert.ok(visitedSurfaces.every(href => !href.startsWith('#menu-')))
  compare(original, tree, true)
  const urls = [...new Set([...links(original).map(item => item.href), own.href])]
  assert.ok(urls.length > 0)
  for (const target of urls) {
    const surface = (href: string) => href === target
    const baseline = filterAuthorizedSidebarNavigation(null, () => true, false, 'agrupado', surface)
    const ordered = filterAuthorizedSidebarNavigation(null, () => true, false, 'ordenado', surface, false, { orderedEnabled: true })
    compare(baseline, ordered, target === own.href)
    assert.deepEqual(filterAuthorizedSidebarNavigation(null, () => false, false, 'ordenado', surface, false, { orderedEnabled: true }), [])
  }
  for (let seed = 0; seed < 32; seed++) {
    const allowed = (value: string) => [...value].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, seed) % 5 !== 0
    const baseline = filterAuthorizedSidebarNavigation(null, allowed, false, 'agrupado', allowed)
    const ordered = filterAuthorizedSidebarNavigation(null, allowed, false, 'ordenado', allowed, false, { orderedEnabled: true })
    compare(baseline, ordered, allowed(own.href) && allowed(own.section!))
  }
})

test('own pasa ambos callbacks, acting lo excluye ANTES, y NEW queda cerrado por defecto', () => {
  assert.equal(area4RegisteredSurface(own.href, 'page')?.baseline, true)
  for (const section of [false, true]) for (const surface of [false, true]) {
    const tree = filterAuthorizedSidebarNavigation(null, code => section && code === own.section, false, 'ordenado', href => surface && href === own.href, false, { orderedEnabled: true })
    assert.deepEqual(links(tree).map(item => item.href), section && surface ? [own.href] : [])
  }
  const visited: string[] = []
  const acting = filterAuthorizedSidebarNavigation(null, () => true, false, 'ordenado', href => { visited.push(href); return true }, false, { orderedEnabled: true, isActing: true })
  assert.ok(!visited.includes(own.href))
  assert.ok(!links(acting).some(item => item.href === own.href))
  const defaultClosed = filterAuthorizedSidebarNavigation(null, () => true, false, 'ordenado', undefined, false, { orderedEnabled: true })
  assert.ok(links(defaultClosed).every(item => area4RegisteredSurface(item.href, 'page')?.baseline === true))
  const before = JSON.stringify(acting)
  reorderSidebarNavigation(acting)
  assert.equal(JSON.stringify(acting), before)
})

test('labels/orden aprobado y ramas reales, con las dos Finance URLs sin redirects', () => {
  const ordered = getSidebarNavigation('production', false, 'ordenado', true, { orderedEnabled: true })
  const find = (href: string) => links(ordered).find(item => item.href === href)
  for (const [href, label] of [['/admin', 'Dashboard'], ['/admin/crm', 'Resumen CRM'], ['/admin/clientes', 'Todos los clientes'], ['/admin/clientes/ggcc/draxton', 'Draxton'], ['/empleado', 'Mi portal'], ['/admin/finanzas', 'Resumen financiero']] as const) {
    if (find(href)) assert.equal(find(href)!.name, label)
  }
  const leads = nodes(ordered).find(item => item.href === '#menu-leads')
  assert.deepEqual(leads?.subitems?.map(item => [item.name, item.href]), [['Generales', '/admin/leads'], ['Soluciones', '/admin/leads-soluciones'], ['Mantenimiento', '/admin/leads-mantenimiento']])
  for (const href of ['/admin/finanzas/clientes/ggcc-draxton', '/admin/clientes/ggcc/draxton/finanzas']) {
    assert.equal(links(ordered).filter(item => item.href === href).length, 1)
    const active = resolveSidebarActiveNavigation(ordered, href)
    assert.equal(active.item?.href, href)
    assert.ok(active.openGroups.includes('Clientes'))
    assert.ok(!active.openGroups.includes('Dinero'))
  }
})
