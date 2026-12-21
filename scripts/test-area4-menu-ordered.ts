import assert from 'node:assert/strict'
import test from 'node:test'
import {
  filterAuthorizedSidebarNavigation,
  getSidebarNavigation,
  isSidebarNavigationGroup,
  reorderSidebarNavigation,
  resolveSidebarActiveNavigation,
  resolveSidebarPresentation,
  type SidebarNavigationEntry,
  type SidebarNavigationItem,
} from '../components/admin/sidebar-navigation'

function items(tree: readonly SidebarNavigationEntry[]): SidebarNavigationItem[] {
  const visit = (item: SidebarNavigationItem): SidebarNavigationItem[] => [item, ...(item.subitems ?? []).flatMap(visit)]
  return tree.flatMap(entry => isSidebarNavigationGroup(entry) ? entry.children.flatMap(visit) : visit(entry))
}

function clickable(tree: readonly SidebarNavigationEntry[]): SidebarNavigationItem[] {
  return items(tree).filter(item => !item.containerOnly && item.href !== '')
}

function hrefs(tree: readonly SidebarNavigationEntry[]): string[] {
  return clickable(tree).map(item => item.href)
}

function multiset(values: readonly string[]): Map<string, number> {
  return values.reduce((out, value) => out.set(value, (out.get(value) ?? 0) + 1), new Map<string, number>())
}

function assertSameMultiset(actual: readonly string[], expected: readonly string[], message: string) {
  assert.deepEqual(multiset(actual), multiset(expected), message)
}

function findHref(tree: readonly SidebarNavigationEntry[], href: string): SidebarNavigationItem | undefined {
  return clickable(tree).find(item => item.href === href)
}

const STAGING = getSidebarNavigation('staging', true, 'agrupado')
const ORDERED = getSidebarNavigation('staging', true, 'ordenado')
const HISTORICAL = getSidebarNavigation('staging', true, 'historico')

// The new presentation is selected only by the environment resolver; callers retain the
// old configured value in production and for a missing environment.
test('ordenado solo se resuelve en staging y producción conserva la presentación configurada', () => {
  assert.equal(resolveSidebarPresentation('staging', 'historico'), 'ordenado')
  assert.equal(resolveSidebarPresentation('staging', 'agrupado'), 'ordenado')
  assert.equal(resolveSidebarPresentation('production', 'historico'), 'historico')
  assert.equal(resolveSidebarPresentation('production', 'agrupado'), 'agrupado')
  assert.equal(resolveSidebarPresentation(null, 'historico'), 'historico')
  assert.equal(resolveSidebarPresentation(null, 'agrupado'), 'agrupado')
})

test('el staging agrupado conserva 93 apariciones y 90 URLs, y el histórico es subconjunto de 87 URLs', () => {
  const grouped = hrefs(STAGING)
  const historical = hrefs(HISTORICAL)
  assert.equal(grouped.length, 93)
  assert.equal(new Set(grouped).size, 90)
  assert.equal(new Set(historical).size, 87)
  for (const href of new Set(historical)) assert.ok(grouped.includes(href), href)
})

test('ordenado cambia únicamente la presentación: conserva el multiconjunto de enlaces', () => {
  assertSameMultiset(hrefs(ORDERED), hrefs(STAGING), 'ordenado debe conservar todos los href, incluyendo query strings')
  assert.deepEqual(ORDERED.map(entry => entry.name), [
    'Inicio', 'Clientes', 'Dinero', 'Proyectos', 'Equipo', 'Mi espacio', 'Herramientas',
  ])
  assert.deepEqual(ORDERED.map(entry => entry.name), [...new Set(ORDERED.map(entry => entry.name))])
  assert.deepEqual(STAGING, getSidebarNavigation('staging', true, 'agrupado'), 'la lectura de presentación es pura')
})

test('reorderSidebarNavigation es pura y funciona igual sobre el árbol ya autorizado', () => {
  const before = JSON.stringify(STAGING)
  const reordered = reorderSidebarNavigation(STAGING)
  assertSameMultiset(hrefs(reordered), hrefs(STAGING), 'reorder no puede perder ni inventar enlaces')
  assert.deepEqual(reordered, ORDERED)
  assert.equal(JSON.stringify(STAGING), before)

  const allowed = filterAuthorizedSidebarNavigation('staging', section => section === 'admin', true, 'agrupado')
  const authorizedBefore = JSON.stringify(allowed)
  assert.deepEqual(
    filterAuthorizedSidebarNavigation('staging', section => section === 'admin', true, 'ordenado'),
    reorderSidebarNavigation(allowed),
  )
  assert.equal(JSON.stringify(allowed), authorizedBefore)
})

test('todas las páginas aisladas y combinaciones de revocación conservan URLs, secciones y exactitud', () => {
  const signature = (tree: readonly SidebarNavigationEntry[]) => clickable(tree)
    .map(item => JSON.stringify([item.href, item.section, Boolean(item.exact)])).sort()
  const urls = [...new Set(hrefs(STAGING))]
  const compare = (sectionAccess: (section: string) => boolean, surfaceAccess: (href: string) => boolean) => {
    const original = filterAuthorizedSidebarNavigation('staging', sectionAccess, true, 'agrupado', surfaceAccess)
    const ordered = filterAuthorizedSidebarNavigation('staging', sectionAccess, true, 'ordenado', surfaceAccess)
    assert.deepEqual(signature(ordered), signature(original))
    const historical = hrefs(filterAuthorizedSidebarNavigation('staging', sectionAccess, true, 'historico', surfaceAccess))
    for (const href of historical) assert.ok(hrefs(ordered).includes(href), `histórico perdido: ${href}`)
  }
  for (const target of urls) compare(() => true, href => href === target)
  for (let seed = 0; seed < 32; seed++) {
    const permits = (value: string) => [...value].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, seed) % 5 !== 0
    compare(permits, permits)
  }
})

test('el filtrado angosto permite una página sin conceder su padre', () => {
  const target = '/admin/clientes/ggcc/draxton/informes'
  const tree = filterAuthorizedSidebarNavigation(
    'staging', section => section === 'admin.clientes.ggcc.draxton.informes', true, 'ordenado',
    href => href === target,
  )
  assert.deepEqual(hrefs(tree), [target])
  assert.equal(findHref(tree, '/admin/clientes'), undefined)
  assert.equal(findHref(tree, '/admin/clientes/ggcc/draxton'), undefined)
  assert.ok(items(tree).some(item => item.href === '/admin/clientes/ggcc/draxton' && item.containerOnly))
})

test('los descriptores nuevos permanecen cerrados con hasAccess amplio por defecto', () => {
  const tree = filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado')
  const broad = hrefs(tree)
  const raw = hrefs(ORDERED)
  assert.ok(broad.length < raw.length)
  // /empleado/gastos pertenece a otra dependencia y no puede aparecer por proyección de Area4.
  assert.equal(broad.includes('/empleado/gastos'), false)
  assert.equal(raw.includes('/empleado/gastos'), false)
})

test('las denegaciones de grupo y de superficie son independientes', () => {
  const target = '/admin/clientes/ggcc/draxton/informes'
  const groupDenied = filterAuthorizedSidebarNavigation('staging', () => false, true, 'ordenado', href => href === target)
  assert.deepEqual(hrefs(groupDenied), [])
  const surfaceDenied = filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado', href => href !== target)
  assert.equal(hrefs(surfaceDenied).includes(target), false)
})

test('la nómina puede ser denegada por callback de superficie aunque su sección tenga acceso', () => {
  const payroll = '/admin/empleados/nominas'
  const all = filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado', () => true)
  assert.ok(findHref(all, payroll), `no se encontró la ruta esperada ${payroll}`)
  const denied = filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado', href => href !== payroll)
  assert.equal(findHref(denied, payroll), undefined)
})

test('la actuación usa las decisiones de callbacks, no un grant runtime heredado', () => {
  const actingOnly = '/admin/clientes/ggcc/draxton/informes'
  const tree = filterAuthorizedSidebarNavigation(
    'staging', section => section === 'admin.clientes.ggcc.draxton.informes', true, 'ordenado',
    href => href === actingOnly,
  )
  assert.deepEqual(hrefs(tree), [actingOnly])
  assert.equal(hrefs(tree).includes('/admin/clientes'), false)
  assert.equal(hrefs(tree).includes('/admin/clientes/ggcc/draxton'), false)
})

test('disponibilidad respeta conciliar, entorno nulo, producción y gates', () => {
  const stagingOn = hrefs(getSidebarNavigation('staging', true, 'ordenado'))
  const stagingOff = hrefs(getSidebarNavigation('staging', false, 'ordenado'))
  const unavailable = hrefs(getSidebarNavigation(null, false, 'ordenado'))
  const production = hrefs(getSidebarNavigation('production', false, 'ordenado'))
  const gated = hrefs(getSidebarNavigation('staging', true, 'ordenado', { crmImportacionesCerradas: true }))

  assert.ok(stagingOn.includes('/admin/finanzas/conciliar'))
  assert.ok(stagingOn.includes('/admin/finanzas/analitica-cliente'))
  assert.ok(!stagingOff.includes('/admin/finanzas/conciliar'))
  // registry: needsFinance + replacedByConciliar; no conciliarOnly.
  assert.ok(stagingOff.includes('/admin/finanzas/para-pedir'))
  assert.ok(!stagingOn.includes('/admin/finanzas/para-pedir'))
  assert.ok(!unavailable.includes('/admin/rentabilidad'))
  assert.ok(!unavailable.includes('/admin/finanzas/conciliar'))
  assert.ok(!production.includes('/admin/rentabilidad'))
  assert.ok(!production.includes('/admin/finanzas/conciliar'))
  // registry: closedByGate crmImportaciones is /admin/crm/isp, not historial.
  assert.ok(stagingOn.includes('/admin/crm/isp'))
  assert.ok(!gated.includes('/admin/crm/isp'))
  for (const enabled of [false, true]) {
    assertSameMultiset(hrefs(getSidebarNavigation('staging', enabled, 'ordenado')),
      hrefs(getSidebarNavigation('staging', enabled, 'agrupado')), 'misma disponibilidad original')
  }
})

test('active resolver distingue query, mantiene un solo modelo aria-current y no muta el árbol', () => {
  const tree = getSidebarNavigation('staging', true, 'ordenado')
  const before = JSON.stringify(tree)
  const plain = resolveSidebarActiveNavigation(tree, '/admin/clientes', 'segmento=EMPRESA')
  const particular = resolveSidebarActiveNavigation(tree, '/admin/clientes', 'segmento=PARTICULAR&pagina=2')
  assert.equal(plain.item?.href, '/admin/clientes')
  assert.equal(particular.item?.href, '/admin/clientes?segmento=PARTICULAR')
  assert.notEqual(plain.item, particular.item)
  assert.equal(resolveSidebarActiveNavigation(tree, '/admin/clientes', 'segmento=NO_EXISTE').item?.href, '/admin/clientes')
  assert.deepEqual(resolveSidebarActiveNavigation(tree, '/no-menu'), { item: null, openGroups: [] })
  assert.equal(JSON.stringify(tree), before)
})

test('tickets y las dos finanzas Draxton conservan identidad y URLs exactas', () => {
  const original = filterAuthorizedSidebarNavigation('staging', () => true, true, 'agrupado', () => true)
  const ordered = filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado', () => true)
  const ticketHrefs = hrefs(original).filter(href => hrefref(href))
  function hrefref(href: string) { return href === '/admin/peticiones' || href === '/peticiones' || href === '/admin/finanzas/tickets' }
  assertSameMultiset(hrefs(ordered).filter(href => hrefref(href)), ticketHrefs, 'tickets deben permanecer visibles con el mismo callback')
  for (const href of ['/admin/finanzas/clientes/ggcc-draxton', '/admin/clientes/ggcc/draxton/finanzas']) {
    assert.equal(hrefs(ordered).filter(value => value === href).length, 1, href)
  }
  assert.equal(hrefs(ordered).includes('/empleado/gastos'), false)
  const extras = findHref(ordered, '/admin/gastos-extras')
  assert.ok(extras)
  assert.equal(extras?.section, 'admin.empleados')
})
