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
import { area4RegisteredSurface } from '../lib/area4/section-registry'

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

function assertSameHrefs(actual: readonly string[], expected: readonly string[], message: string) {
  assert.deepEqual([...new Set(actual)].sort(), [...new Set(expected)].sort(), message)
}

function findHref(tree: readonly SidebarNavigationEntry[], href: string): SidebarNavigationItem | undefined {
  return clickable(tree).find(item => item.href === href)
}

const OWN_EXPENSE: SidebarNavigationItem = {
  name: 'Mis gastos', href: '/empleado/gastos', icon: 'receiptPercent', section: 'empleado.portal', exact: true,
}
const OWN_PAYROLL: SidebarNavigationItem = {
  name: 'Mis nóminas', href: '/empleado/nominas', icon: 'documentText', section: 'empleado.portal', exact: true,
}
const LEGACY_DRAXTON_FINANCE = '/admin/finanzas/clientes/ggcc-draxton'
const DRAXTON_FINANCE = '/admin/clientes/ggcc/draxton/finanzas'
const APPROVED_ALIASES = ['/admin/clientes', '/admin/leads-soluciones'] as const

// M3 añade esta única URL. Retirarla conserva los contadores anteriores, sin ampliar el oráculo.
const M3_MENU_HREF = '/admin/estado-panel'
function withoutM3MenuHrefs(values: readonly string[]): string[] {
  assert.equal(values.filter(href => href === M3_MENU_HREF).length, 1, 'M3 debe aparecer exactamente una vez')
  return values.filter(href => href !== M3_MENU_HREF)
}


// Independent oracle: retain every original occurrence except the approved Clientes
// child alias and Leads parent alias. Personal/finance/other duplicates are NOT deduped.
// Each registered own page is an independent source addition, never invented by reorder.
function expectedOrderedItems(original: readonly SidebarNavigationEntry[], ownExpenseAllowed = false, ownPayrollAllowed = false): SidebarNavigationItem[] {
  const source = clickable(original)
  assert.equal(source.some(item => item.href === OWN_EXPENSE.href), false, 'own no forma parte del menú original')
  assert.equal(source.some(item => item.href === OWN_PAYROLL.href), false, 'payroll own no forma parte del menú original')
  const aliases = APPROVED_ALIASES.map(href => source.filter(item => item.href === href))
  for (const occurrences of aliases) assert.ok(occurrences.length <= 2, 'solo están aprobados los dos aliases originales')
  const removed = new Set([aliases[0].length === 2 ? aliases[0][1] : undefined,
    aliases[1].length === 2 ? aliases[1][0] : undefined])
  return [...source.filter(item => !removed.has(item)),
    ...(ownExpenseAllowed ? [OWN_EXPENSE] : []), ...(ownPayrollAllowed ? [OWN_PAYROLL] : [])]
}

function signature(source: readonly SidebarNavigationItem[]): string[] {
  return source.map(item => JSON.stringify([item.href, item.section, Boolean(item.exact)])).sort()
}

function assertOrderedMatchesOriginal(
  ordered: readonly SidebarNavigationEntry[], original: readonly SidebarNavigationEntry[], ownExpenseAllowed = false, ownPayrollAllowed = false,
) {
  const originalHrefs = hrefs(original)
  const actualHrefs = hrefs(ordered)
  const expected = expectedOrderedItems(original, ownExpenseAllowed, ownPayrollAllowed)
  assertSameHrefs(actualHrefs, [...originalHrefs, ...(ownExpenseAllowed ? [OWN_EXPENSE.href] : []), ...(ownPayrollAllowed ? [OWN_PAYROLL.href] : [])],
    'ninguna URL original, query incluida, se pierde; solo se puede añadir own autorizado')
  assertSameMultiset(actualHrefs, expected.map(item => item.href), 'solo se eliminan los dos aliases aprobados')
  assert.deepEqual(signature(clickable(ordered)), signature(expected), 'cada aparición restante conserva sección y exact')
  const before = multiset(originalHrefs)
  const after = multiset(actualHrefs)
  for (const [href, count] of before) {
    const approvedRemoval = APPROVED_ALIASES.some(alias => alias === href) && count === 2 ? 1 : 0
    assert.equal(after.get(href), count - approvedRemoval, `apariciones originales de ${href}`)
  }
  assert.equal(after.get(OWN_EXPENSE.href) ?? 0, ownExpenseAllowed ? 1 : 0)
  assert.equal(after.get(OWN_PAYROLL.href) ?? 0, ownPayrollAllowed ? 1 : 0)
  assert.ok(actualHrefs.every(href => !href.startsWith('#menu-')), 'ningún contenedor sintético es un enlace')
}

function groupChildren(tree: readonly SidebarNavigationEntry[], name: string): SidebarNavigationItem[] {
  const group = tree.find(entry => entry.name === name)
  assert.ok(group && isSidebarNavigationGroup(group), `grupo esperado: ${name}`)
  return group.children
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

test('M5: Renovaciones aparece una vez en staging y nunca en producción o entorno nulo, sin baseline', () => {
  const path = '/admin/renovaciones'
  for (const presentation of ['agrupado', 'historico', 'ordenado'] as const) {
    assert.equal(hrefs(getSidebarNavigation('staging', true, presentation)).filter(href => href === path).length, 1)
    for (const environment of ['production', null] as const) {
      assert.equal(hrefs(getSidebarNavigation(environment, true, presentation)).filter(href => href === path).length, 0)
    }
  }
  const match = area4RegisteredSurface(path, 'page')!
  assert.ok(match)
  assert.equal(match.baseline, false)
  assert.deepEqual(match.surface.actions, ['V'])
  assert.deepEqual(match.surface.availability, { stagingOnly: true })
})

test('M4: Tesorería aparece una vez en staging con Finanzas, nunca en producción o entorno nulo, V y sin baseline', () => {
  const path = '/admin/finanzas/tesoreria'
  for (const presentation of ['agrupado', 'historico', 'ordenado'] as const) {
    assert.equal(hrefs(getSidebarNavigation('staging', true, presentation)).filter(href => href === path).length, 1)
    // El segundo argumento desactiva Conciliar, no el módulo de Finanzas.
    assert.equal(hrefs(getSidebarNavigation('staging', false, presentation)).filter(href => href === path).length, 1)
    for (const environment of ['production', null] as const) {
      assert.equal(hrefs(getSidebarNavigation(environment, true, presentation)).filter(href => href === path).length, 0)
    }
  }
  const match = area4RegisteredSurface(path, 'page')!
  assert.ok(match)
  assert.equal(match.baseline, false)
  assert.equal(match.section.areaCode, 'admin.finanzas.tesoreria')
  assert.equal(match.section.baselineIdentity, undefined)
  assert.deepEqual(match.surface.actions, ['V'])
  assert.deepEqual(match.surface.availability, { stagingOnly: true, needsFinance: true })
})

test('retirar solo el menú financiero antiguo deja agrupado en 92 apariciones/89 URLs e histórico en 86 URLs', () => {
  const grouped = withoutM3MenuHrefs(hrefs(STAGING)).filter(href => href !== '/admin/finanzas/tesoreria').filter(href => href !== '/admin/renovaciones')
  const historical = withoutM3MenuHrefs(hrefs(HISTORICAL)).filter(href => href !== '/admin/finanzas/tesoreria').filter(href => href !== '/admin/renovaciones')
  assert.equal(grouped.length, 92)
  assert.equal(new Set(grouped).size, 89)
  assert.equal(new Set(historical).size, 86)
  for (const href of new Set(historical)) assert.ok(grouped.includes(href), href)
})

test('ordenado conserva URLs y solo cambia los dos aliases aprobados más own: 92 apariciones y 91 URLs', () => {
  for (const href of APPROVED_ALIASES) {
    assert.equal(hrefs(STAGING).filter(value => value === href).length, 2, href)
    assert.equal(hrefs(ORDERED).filter(value => value === href).length, 1, href)
  }
  assertOrderedMatchesOriginal(ORDERED, STAGING, true, true)
  // Source contract: (93 - 1 legacy finance menu) - 1 Clientes alias - 1 Leads alias + 2 registered own.
  assert.equal(withoutM3MenuHrefs(hrefs(ORDERED)).filter(href => href !== '/admin/finanzas/tesoreria').filter(href => href !== '/admin/renovaciones').length, 92)
  assert.equal(new Set(withoutM3MenuHrefs(hrefs(ORDERED)).filter(href => href !== '/admin/finanzas/tesoreria').filter(href => href !== '/admin/renovaciones')).size, 91)
  assert.deepEqual(ORDERED.map(entry => entry.name), [
    'Inicio', 'Clientes', 'Dinero', 'Proyectos', 'Equipo', 'Mi espacio', 'Herramientas',
  ])
  assert.deepEqual(STAGING, getSidebarNavigation('staging', true, 'agrupado'), 'la lectura de presentación es pura')
  assert.deepEqual(HISTORICAL, getSidebarNavigation('staging', true, 'historico'), 'histórico no cambia')
})

test('Clientes y Dinero tienen el orden TOP fijo y Banco conserva sus cinco URLs antiguas en orden', () => {
  assert.deepEqual(groupChildren(ORDERED, 'Clientes').map(item => item.name), [
    'Resumen CRM', 'Empresas', 'Particulares', 'Contactos', 'Leads', 'Contratos',
    'Altas pendientes', 'Grandes cuentas', 'Tarifas', 'Subida de precios', 'Listas', 'Partners', 'Migración Adamo',
  ])
  assert.deepEqual(groupChildren(ORDERED, 'Dinero').filter(item => item.href !== '/admin/finanzas/tesoreria').map(item => item.name), [
    'Resumen financiero', 'Facturación', 'Cobros pendientes', 'Gastos del equipo',
    'Facturas de proveedores', 'Banco', 'Rentabilidad', 'Presupuesto', 'Costes',
    'Reparto por cliente', 'Analítica por cliente', 'Centros de coste', 'Impuestos y A3',
    'Renovaciones y próximas facturas',
  ])
  const bank = groupChildren(ORDERED, 'Dinero').find(item => item.name === 'Banco')
  assert.ok(bank)
  assert.equal(bank.href, '#menu-banco')
  assert.equal(bank.containerOnly, true)
  assert.deepEqual(bank.subitems?.map(item => item.href), [
    '/admin/finanzas/movimientos', '/admin/finanzas/conciliar', '/admin/finanzas/conciliacion-remesas',
    '/admin/finanzas/tickets', '/admin/finanzas/importar',
  ])
})

test('Todos los clientes queda una vez bajo Resumen CRM, Gestión ISP queda en Herramientas y Leads es un solo contenedor de tres páginas', () => {
  const clients = groupChildren(ORDERED, 'Clientes')
  const crm = clients.find(item => item.name === 'Resumen CRM')
  assert.ok(crm)
  assert.equal(crm.href, '/admin/crm')
  assert.equal(Boolean(crm.containerOnly), false)
  assertSameMultiset(crm.subitems?.map(item => item.href) ?? [], ['/admin/clientes'], 'hijos CRM')
  assert.equal(crm.subitems?.find(item => item.href === '/admin/clientes')?.name, 'Todos los clientes')
  assert.equal(findHref(clients, '/admin/crm/isp'), undefined, 'ISP no queda bajo Clientes ni CRM')
  const isp = groupChildren(ORDERED, 'Herramientas').find(item => item.href === '/admin/crm/isp')
  assert.ok(isp)
  assert.equal(isp.name, 'Gestión ISP')
  assert.equal(isp.section, 'admin.crm')
  assert.equal(isp.exact, findHref(STAGING, '/admin/crm/isp')?.exact, 'ISP conserva exact de la fuente original')
  assert.equal(hrefs(ORDERED).filter(href => href === '/admin/crm/isp').length, 1)
  assert.equal(clients.some(item => item.href === '/admin/clientes'), false)
  const leads = clients.filter(item => item.name === 'Leads')
  assert.equal(leads.length, 1)
  assert.equal(leads[0].href, '#menu-leads')
  assert.equal(leads[0].containerOnly, true)
  assert.deepEqual(leads[0].subitems?.map(item => [item.name, item.href]), [
    ['Generales', '/admin/leads'], ['Soluciones', '/admin/leads-soluciones'], ['Mantenimiento', '/admin/leads-mantenimiento'],
  ])
  assert.equal(items(ORDERED).filter(item => item.href === '#menu-leads').length, 1)
})

test('Resumen CRM denegado conserva únicamente contenedor con Clientes autorizados e ISP separado en Herramientas, no un enlace al padre', () => {
  const allowedChildren = ['/admin/clientes', '/admin/crm/isp']
  const surfaceAccess = (href: string) => allowedChildren.includes(href)
  const original = filterAuthorizedSidebarNavigation('staging', () => true, true, 'agrupado', surfaceAccess)
  const ordered = filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado', surfaceAccess)
  assertOrderedMatchesOriginal(ordered, original)
  assert.equal(findHref(ordered, '/admin/crm'), undefined)
  const crm = groupChildren(ordered, 'Clientes').find(item => item.name === 'Resumen CRM')
  assert.ok(crm)
  assert.equal(crm.href, '#menu-resumen-crm')
  assert.equal(crm.containerOnly, true)
  assertSameMultiset(crm.subitems?.map(item => item.href) ?? [], ['/admin/clientes'], 'solo Clientes autorizado bajo CRM')
  assert.equal(crm.subitems?.find(item => item.href === '/admin/clientes')?.name, 'Todos los clientes')
  assert.equal(findHref(groupChildren(ordered, 'Clientes'), '/admin/crm/isp'), undefined, 'ISP no queda bajo Clientes ni CRM')
  assert.deepEqual(groupChildren(ordered, 'Herramientas').map(item => [item.name, item.href]), [
    ['Gestión ISP', '/admin/crm/isp'],
  ])
  assertSameMultiset(hrefs(ordered), allowedChildren, 'Clientes e ISP siguen autorizados sin conceder CRM')
})

test('admin.crm denegado mantiene ISP cerrado aunque se presente en Herramientas', () => {
  const sectionAccess = (section: string) => section !== 'admin.crm'
  const original = filterAuthorizedSidebarNavigation('staging', sectionAccess, true, 'agrupado', () => true)
  const ordered = filterAuthorizedSidebarNavigation('staging', sectionAccess, true, 'ordenado', () => true)
  assertOrderedMatchesOriginal(ordered, original, true, true)
  assert.equal(findHref(ordered, '/admin/crm/isp'), undefined, 'Herramientas no concede admin.crm')
  assert.equal(findHref(groupChildren(ordered, 'Herramientas'), '/admin/crm/isp'), undefined)
  assert.equal(findHref(ordered, '/admin/crm'), undefined, 'la sección CRM continúa denegada')
})

test('la superficie ISP denegada sigue cerrada con admin.crm autorizado y grupo Herramientas visible', () => {
  const surfaceAccess = (href: string) => href !== '/admin/crm/isp'
  const original = filterAuthorizedSidebarNavigation('staging', () => true, true, 'agrupado', surfaceAccess)
  const ordered = filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado', surfaceAccess)
  assertOrderedMatchesOriginal(ordered, original, true, true)
  assert.equal(findHref(ordered, '/admin/crm/isp'), undefined, 'Herramientas no concede la superficie ISP')
  assert.equal(findHref(groupChildren(ordered, 'Herramientas'), '/admin/crm/isp'), undefined)
  assert.ok(findHref(ordered, '/admin/crm'), 'denegar ISP no deniega la superficie CRM autorizada')
})

test('solo ISP autorizado puede dar Herramientas sin conceder CRM ni Clientes', () => {
  const sectionAccess = (section: string) => section === 'admin.crm'
  const surfaceAccess = (href: string) => href === '/admin/crm/isp'
  const original = filterAuthorizedSidebarNavigation('staging', sectionAccess, true, 'agrupado', surfaceAccess)
  const ordered = filterAuthorizedSidebarNavigation('staging', sectionAccess, true, 'ordenado', surfaceAccess)
  assertOrderedMatchesOriginal(ordered, original)
  assert.deepEqual(hrefs(ordered), ['/admin/crm/isp'])
  assert.deepEqual(ordered.map(entry => entry.name), ['Herramientas'])
  assert.deepEqual(groupChildren(ordered, 'Herramientas').map(item => [item.name, item.href, item.section]), [
    ['Gestión ISP', '/admin/crm/isp', 'admin.crm'],
  ])
  assert.equal(findHref(ordered, '/admin/crm'), undefined, 'ISP no concede el padre CRM')
  assert.equal(findHref(ordered, '/admin/clientes'), undefined, 'ISP no concede Todos los clientes')
})

test('reorderSidebarNavigation es pura: dedup aprobada sin añadir own, que se registra fuera de reorder', () => {
  const before = JSON.stringify(STAGING)
  const reordered = reorderSidebarNavigation(STAGING)
  assertOrderedMatchesOriginal(reordered, STAGING)
  assert.equal(findHref(reordered, OWN_EXPENSE.href), undefined, 'reorder no registra páginas')
  assert.equal(findHref(reordered, OWN_PAYROLL.href), undefined, 'reorder tampoco registra payroll')
  assert.deepEqual(reorderSidebarNavigation([...STAGING, OWN_EXPENSE, OWN_PAYROLL]), ORDERED, 'own son adiciones externas a la función pura')
  assert.equal(JSON.stringify(STAGING), before)

  const allowed = filterAuthorizedSidebarNavigation('staging', section => section === 'admin', true, 'agrupado')
  const authorizedBefore = JSON.stringify(allowed)
  const ordered = filterAuthorizedSidebarNavigation('staging', section => section === 'admin', true, 'ordenado')
  assertOrderedMatchesOriginal(ordered, allowed)
  assert.deepEqual(ordered, reorderSidebarNavigation(allowed), 'sin empleado.portal no se añade own autorizado')
  assert.equal(JSON.stringify(allowed), authorizedBefore)
})

test('las 89 páginas de menú aisladas y 32 combinaciones de revocación conservan URLs, secciones y exactitud', () => {
  const urls = [...new Set(hrefs(STAGING))]
  assert.equal(withoutM3MenuHrefs(urls).filter(href => href !== '/admin/finanzas/tesoreria').filter(href => href !== '/admin/renovaciones').length, 89)
  const compare = (sectionAccess: (section: string) => boolean, surfaceAccess: (href: string) => boolean) => {
    const original = filterAuthorizedSidebarNavigation('staging', sectionAccess, true, 'agrupado', surfaceAccess)
    const ordered = filterAuthorizedSidebarNavigation('staging', sectionAccess, true, 'ordenado', surfaceAccess)
    const ownExpenseAllowed = surfaceAccess(OWN_EXPENSE.href) && sectionAccess('empleado.portal')
    const ownPayrollAllowed = surfaceAccess(OWN_PAYROLL.href) && sectionAccess('empleado.portal')
    assertOrderedMatchesOriginal(ordered, original, ownExpenseAllowed, ownPayrollAllowed)
    const historical = hrefs(filterAuthorizedSidebarNavigation('staging', sectionAccess, true, 'historico', surfaceAccess))
    for (const href of historical) assert.ok(hrefs(ordered).includes(href), `histórico perdido: ${href}`)
  }
  for (const target of urls) compare(() => true, href => href === target)
  for (let seed = 0; seed < 32; seed++) {
    const permits = (value: string) => [...value].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, seed) % 5 !== 0
    compare(permits, permits)
  }
})

test('Mis gastos es baseline registrado, exact y aislable solo si sección y superficie lo permiten', () => {
  const registered = area4RegisteredSurface(OWN_EXPENSE.href, 'page')
  assert.ok(registered)
  assert.equal(registered.baseline, true, 'aparición own de una página baseline; no un grant NEW')
  assert.equal(registered.section.areaCode, 'empleado.portal')
  assert.equal(registered.surface.path, OWN_EXPENSE.href)
  for (const sectionAllowed of [false, true]) {
    for (const surfaceAllowed of [false, true]) {
      const sectionsVisited: string[] = []
      const surfacesVisited: string[] = []
      const sectionAccess = (section: string) => {
        sectionsVisited.push(section)
        return sectionAllowed && section === 'empleado.portal'
      }
      const surfaceAccess = (href: string) => {
        surfacesVisited.push(href)
        return surfaceAllowed && href === OWN_EXPENSE.href
      }
      const ordered = filterAuthorizedSidebarNavigation('staging', sectionAccess, true, 'ordenado', surfaceAccess)
      assert.deepEqual(hrefs(ordered), sectionAllowed && surfaceAllowed ? [OWN_EXPENSE.href] : [])
      assert.equal(surfacesVisited.filter(href => href === OWN_EXPENSE.href).length, 1, 'own entra antes del callback de superficie')
      assert.equal(sectionsVisited.filter(section => section === 'empleado.portal').length, surfaceAllowed ? 1 : 0,
        'own también pasa por el callback de sección cuando la superficie permite')
      assert.ok(surfacesVisited.every(href => !href.startsWith('#menu-')), 'ningún sintético visita ACL')
      if (sectionAllowed && surfaceAllowed) {
        assert.deepEqual(signature(clickable(ordered)), signature([OWN_EXPENSE]))
        assert.deepEqual(groupChildren(ordered, 'Mi espacio').map(item => [item.name, item.href]), [['Mis gastos', OWN_EXPENSE.href]])
        assert.equal(findHref(ordered, '/empleado'), undefined, 'own no concede su padre')
      }
    }
  }
})

test('Mis nóminas es baseline exact independiente de gastos y requiere sección y superficie propias', () => {
  const registered = area4RegisteredSurface(OWN_PAYROLL.href, 'page')
  assert.ok(registered)
  assert.equal(registered.baseline, true, 'nóminas reutiliza Portal, no un grant NEW')
  assert.equal(registered.section.areaCode, 'empleado.portal')
  assert.equal(registered.surface.path, OWN_PAYROLL.href)
  for (const sectionAllowed of [false, true]) {
    for (const surfaceAllowed of [false, true]) {
      const sectionsVisited: string[] = []
      const surfacesVisited: string[] = []
      const ordered = filterAuthorizedSidebarNavigation('staging', section => {
        sectionsVisited.push(section)
        return sectionAllowed && section === 'empleado.portal'
      }, true, 'ordenado', href => {
        surfacesVisited.push(href)
        return surfaceAllowed && href === OWN_PAYROLL.href
      })
      assert.deepEqual(hrefs(ordered), sectionAllowed && surfaceAllowed ? [OWN_PAYROLL.href] : [])
      assert.equal(surfacesVisited.filter(href => href === OWN_PAYROLL.href).length, 1)
      assert.equal(sectionsVisited.filter(section => section === 'empleado.portal').length, surfaceAllowed ? 1 : 0)
      assert.equal(findHref(ordered, OWN_EXPENSE.href), undefined, 'nóminas no concede gastos')
      assert.ok(surfacesVisited.every(href => !href.startsWith('#menu-')))
      if (sectionAllowed && surfaceAllowed) {
        assert.deepEqual(signature(clickable(ordered)), signature([OWN_PAYROLL]))
        assert.equal(findHref(ordered, OWN_PAYROLL.href)?.icon, 'documentText')
        assert.deepEqual(groupChildren(ordered, 'Mi espacio').map(item => [item.name, item.href]), [['Mis nóminas', OWN_PAYROLL.href]])
        assert.equal(findHref(ordered, '/empleado'), undefined, 'nóminas no concede el padre')
      }
    }
  }
  for (const expenseAllowed of [false, true]) {
    for (const payrollAllowed of [false, true]) {
      const ordered = filterAuthorizedSidebarNavigation('staging', section => section === 'empleado.portal', true, 'ordenado',
        href => expenseAllowed && href === OWN_EXPENSE.href || payrollAllowed && href === OWN_PAYROLL.href)
      assertOrderedMatchesOriginal(ordered, [], expenseAllowed, payrollAllowed)
    }
  }
})

test('callbacks autorizan la fuente original más own antes de reordenar y nunca ven contenedores sintéticos', () => {
  const surfacesVisited: string[] = []
  const sectionsVisited: string[] = []
  const ordered = filterAuthorizedSidebarNavigation('staging', section => {
    sectionsVisited.push(section)
    return true
  }, true, 'ordenado', href => {
    surfacesVisited.push(href)
    return true
  })
  assertSameMultiset(surfacesVisited, [...items(STAGING).map(item => item.href), OWN_EXPENSE.href, OWN_PAYROLL.href], 'fuente real antes de dedup')
  assertSameMultiset(sectionsVisited, [...items(STAGING).flatMap(item => item.section ? [item.section] : []), 'empleado.portal', 'empleado.portal'],
    'secciones originales más own, sin grant de grupo')
  assert.ok(surfacesVisited.every(href => !href.startsWith('#menu-')))
  assertOrderedMatchesOriginal(ordered, STAGING, true, true)
})

test('acting Own exact evalúa ACL/surface; modos antiguos, producción y null no lo añaden', () => {
  const cases = [
    { environment: 'staging', presentation: 'ordenado', gates: { isActing: true } },
    { environment: 'staging', presentation: 'agrupado', gates: {} },
    { environment: 'staging', presentation: 'historico', gates: {} },
    { environment: 'production', presentation: 'ordenado', gates: {} },
    { environment: null, presentation: 'ordenado', gates: {} },
  ] as const
  for (const { environment, presentation, gates } of cases) {
    const surfacesVisited: string[] = []
    const ordered = filterAuthorizedSidebarNavigation(environment, () => true, true, presentation, href => {
      surfacesVisited.push(href)
      return true
    }, gates)
    const actingOwnRead = environment === 'staging' && presentation === 'ordenado' && 'isActing' in gates && gates.isActing
    if (actingOwnRead) {
      assert.equal(findHref(ordered, OWN_EXPENSE.href)?.href, OWN_EXPENSE.href)
      assert.equal(findHref(ordered, OWN_PAYROLL.href)?.href, OWN_PAYROLL.href)
      assert.equal(surfacesVisited.filter(href => href === OWN_EXPENSE.href).length, 1, 'Own exact evalúa la superficie original una vez, no concede por actuación')
      assert.equal(surfacesVisited.filter(href => href === OWN_PAYROLL.href).length, 1)
      assert.equal(findHref(getSidebarNavigation(environment, true, presentation, gates), OWN_EXPENSE.href)?.href, OWN_EXPENSE.href)
      assert.equal(findHref(getSidebarNavigation(environment, true, presentation, gates), OWN_PAYROLL.href)?.href, OWN_PAYROLL.href)
      assert.equal(findHref(filterAuthorizedSidebarNavigation(environment, section => section !== 'empleado.portal', true, presentation, () => true, gates), OWN_EXPENSE.href), undefined)
      assert.equal(findHref(filterAuthorizedSidebarNavigation(environment, section => section !== 'empleado.portal', true, presentation, () => true, gates), OWN_PAYROLL.href), undefined)
      assert.equal(findHref(filterAuthorizedSidebarNavigation(environment, () => true, true, presentation, href => href !== OWN_EXPENSE.href, gates), OWN_EXPENSE.href), undefined)
      assert.equal(findHref(filterAuthorizedSidebarNavigation(environment, () => true, true, presentation, href => href !== OWN_PAYROLL.href, gates), OWN_PAYROLL.href), undefined)
    } else {
      assert.equal(findHref(ordered, OWN_EXPENSE.href), undefined)
      assert.equal(findHref(ordered, OWN_PAYROLL.href), undefined)
      assert.equal(surfacesVisited.includes(OWN_EXPENSE.href), false, 'own omitido en la fuente, no ocultado tras ACL')
      assert.equal(surfacesVisited.includes(OWN_PAYROLL.href), false)
      assert.equal(findHref(getSidebarNavigation(environment, true, presentation, gates), OWN_EXPENSE.href), undefined)
      assert.equal(findHref(getSidebarNavigation(environment, true, presentation, gates), OWN_PAYROLL.href), undefined)
    }
    assert.equal(surfacesVisited.some(href => href.startsWith('#menu-')), false)
    if (environment === 'staging' && presentation === 'ordenado') {
      const original = filterAuthorizedSidebarNavigation(environment, () => true, true, 'agrupado', () => true, gates)
      assertOrderedMatchesOriginal(ordered, original, actingOwnRead, actingOwnRead)
    }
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

test('los descriptores NEW permanecen cerrados por defecto; own baseline requiere solo el acceso a empleado.portal', () => {
  const tree = filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado')
  const broad = hrefs(tree)
  const raw = hrefs(ORDERED)
  assert.ok(broad.length < raw.length)
  const newHrefs = [...new Set(hrefs(STAGING))].filter(href => area4RegisteredSurface(href, 'page')?.baseline !== true)
  assert.ok(newHrefs.length > 0, 'la prueba negativa NEW no es vacía')
  for (const href of newHrefs) assert.equal(broad.includes(href), false, `NEW cerrado sin evaluator: ${href}`)
  // Own is baseline, not a NEW grant. The default surface callback already permits it;
  // the section callback must still permit empleado.portal independently.
  assert.equal(raw.includes(OWN_EXPENSE.href), true)
  assert.equal(broad.includes(OWN_EXPENSE.href), true)
  assert.equal(findHref(tree, OWN_EXPENSE.href)?.exact, true)
  assert.equal(raw.includes(OWN_PAYROLL.href), true)
  assert.equal(broad.includes(OWN_PAYROLL.href), true)
  assert.equal(findHref(tree, OWN_PAYROLL.href)?.exact, true)
  const portalOnly = filterAuthorizedSidebarNavigation('staging', section => section === 'empleado.portal', true, 'ordenado')
  assert.equal(findHref(portalOnly, OWN_EXPENSE.href)?.section, 'empleado.portal')
  assert.equal(findHref(portalOnly, OWN_PAYROLL.href)?.section, 'empleado.portal')
  for (const href of newHrefs) assert.equal(hrefs(portalOnly).includes(href), false, href)
  const portalDenied = filterAuthorizedSidebarNavigation('staging', section => section !== 'empleado.portal', true, 'ordenado')
  assert.equal(findHref(portalDenied, OWN_EXPENSE.href), undefined)
  assert.equal(findHref(portalDenied, OWN_PAYROLL.href), undefined)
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
    for (const gates of [{}, { crmImportacionesCerradas: true }]) {
      assertOrderedMatchesOriginal(getSidebarNavigation('staging', enabled, 'ordenado', gates),
        getSidebarNavigation('staging', enabled, 'agrupado', gates), true, true)
    }
  }
})

test('producción y entorno nulo conservan íntegra la proyección histórica y la presentación agrupada configurada', () => {
  for (const environment of ['production', null] as const) {
    for (const enabled of [false, true]) {
      for (const gates of [{}, { crmImportacionesCerradas: true }]) {
        assert.deepEqual(getSidebarNavigation(environment, enabled, 'ordenado', gates),
          getSidebarNavigation(environment, enabled, 'historico', gates))
        const surfaceAccess = (href: string) => href !== '/admin/empleados/nominas'
        assert.deepEqual(filterAuthorizedSidebarNavigation(environment, () => true, enabled, 'ordenado', surfaceAccess, gates),
          filterAuthorizedSidebarNavigation(environment, () => true, enabled, 'historico', surfaceAccess, gates))
        assert.equal(resolveSidebarPresentation(environment, 'agrupado'), 'agrupado')
        for (const presentation of ['historico', 'agrupado'] as const) {
          const original = getSidebarNavigation(environment, enabled, presentation, gates)
          assert.equal(findHref(original, OWN_EXPENSE.href), undefined)
          assert.equal(findHref(original, OWN_PAYROLL.href), undefined)
          const authorized = filterAuthorizedSidebarNavigation(environment, () => true, enabled, presentation, () => true, gates)
          assert.deepEqual(signature(clickable(authorized)), signature(clickable(original)), 'no cambia ninguna página original')
        }
      }
    }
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

test('tickets conservan identidad, Finanzas Draxton es canónica única y gastos/nóminas se añaden solo autorizados', () => {
  const original = filterAuthorizedSidebarNavigation('staging', () => true, true, 'agrupado', () => true)
  const ordered = filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado', () => true)
  const ticketHrefs = hrefs(original).filter(href => hrefref(href))
  function hrefref(href: string) { return href === '/admin/peticiones' || href === '/peticiones' || href === '/admin/finanzas/tickets' }
  assertSameMultiset(hrefs(ordered).filter(href => hrefref(href)), ticketHrefs, 'tickets deben permanecer visibles con el mismo callback')
  // Remove only legacy menu metadata; the registered baseline surface remains intact.
  const legacy = area4RegisteredSurface(LEGACY_DRAXTON_FINANCE, 'page')
  assert.ok(legacy)
  assert.equal(legacy.baseline, true)
  assert.equal(legacy.surface.path, LEGACY_DRAXTON_FINANCE)
  assert.equal(legacy.surface.menu, undefined, 'la superficie vieja existe, pero no registra apariciones de menú')
  const canonical = area4RegisteredSurface(DRAXTON_FINANCE, 'page')
  assert.ok(canonical)
  assert.equal(canonical.baseline, true)
  assert.equal(canonical.section.areaCode, 'admin.clientes.ggcc.draxton.finanzas')
  assert.deepEqual(canonical.surface.menu?.flatMap(menu => menu.appearances.map(appearance =>
    [menu.label, appearance.presentation, appearance.order, appearance.parent])), [
    ['Draxton · Finanzas', 'agrupado', 13, 'clientes.ggcc.draxton:0:0'],
    ['Draxton · Finanzas', 'historico', 13, 'clientes.ggcc.draxton:0:0'],
  ], 'la etiqueta, order 13 y padre canónicos se conservan')
  for (const presentation of ['agrupado', 'historico', 'ordenado'] as const) {
    const raw = getSidebarNavigation('staging', true, presentation)
    const surfacesVisited: string[] = []
    const sectionsVisited: string[] = []
    const filtered = filterAuthorizedSidebarNavigation('staging', section => {
      sectionsVisited.push(section)
      return true
    }, true, presentation, href => {
      surfacesVisited.push(href)
      return true
    })
    for (const tree of [raw, filtered]) {
      assert.equal(hrefs(tree).includes(LEGACY_DRAXTON_FINANCE), false, `${presentation}: vieja ausente`)
      assert.equal(hrefs(tree).filter(href => href === DRAXTON_FINANCE).length, 1, `${presentation}: canónica única`)
      assert.equal(findHref(tree, DRAXTON_FINANCE)?.name, 'Draxton · Finanzas')
      assert.equal(findHref(tree, DRAXTON_FINANCE)?.section, canonical.section.areaCode)
    }
    assert.equal(surfacesVisited.includes(LEGACY_DRAXTON_FINANCE), false, 'la URL antigua no llega al callback')
    assert.equal(surfacesVisited.filter(href => href === DRAXTON_FINANCE).length, 1, 'la canónica pasa por superficie una vez')
    assert.equal(sectionsVisited.filter(section => section === canonical.section.areaCode).length, 1, 'la canónica pasa por sección una vez')
  }
  assert.deepEqual(signature(clickable(ordered).filter(item => item.href === DRAXTON_FINANCE)),
    signature(clickable(original).filter(item => item.href === DRAXTON_FINANCE)), 'identidad canónica sin cambio')
  assertOrderedMatchesOriginal(ordered, original, true, true)
  assert.equal(hrefs(original).includes(OWN_EXPENSE.href), false)
  assert.equal(hrefs(ordered).filter(href => href === OWN_EXPENSE.href).length, 1)
  assert.equal(findHref(ordered, OWN_EXPENSE.href)?.exact, true)
  assert.equal(hrefs(original).includes(OWN_PAYROLL.href), false)
  assert.equal(hrefs(ordered).filter(href => href === OWN_PAYROLL.href).length, 1)
  assert.equal(findHref(ordered, OWN_PAYROLL.href)?.exact, true)
  assert.equal(findHref(ordered, OWN_PAYROLL.href)?.icon, 'documentText')
  const ownDenied = filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado', href => href !== OWN_EXPENSE.href)
  assertOrderedMatchesOriginal(ownDenied, original, false, true)
  const payrollDenied = filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado', href => href !== OWN_PAYROLL.href)
  assertOrderedMatchesOriginal(payrollDenied, original, true, false)
  const extras = findHref(ordered, '/admin/gastos-extras')
  assert.ok(extras)
  assert.equal(extras?.section, 'admin.empleados')
})

test('M3 conserva una única aparición en Herramientas de Stage y sus denegaciones independientes', () => {
  for (const tree of [STAGING, HISTORICAL, ORDERED]) {
    const menu = clickable(tree).filter(item => item.href === M3_MENU_HREF)
    assert.equal(menu.length, 1)
    const item = menu[0]
    assert.deepEqual([item.name, item.href, item.icon, item.section, Boolean(item.exact)],
      ['Estado del panel', M3_MENU_HREF, 'signal', 'admin.sistemas.estado_panel', false])
  }
  assert.ok(findHref(groupChildren(ORDERED, 'Herramientas'), M3_MENU_HREF))
  for (const environment of ['production', null] as const) {
    for (const presentation of ['agrupado', 'historico', 'ordenado'] as const) {
      assert.equal(findHref(getSidebarNavigation(environment, true, presentation), M3_MENU_HREF), undefined)
    }
  }
  assert.equal(findHref(filterAuthorizedSidebarNavigation('staging', () => true, true, 'ordenado'), M3_MENU_HREF), undefined,
    'NEW continúa cerrado sin evaluador')
  for (const [sectionAllowed, surfaceAllowed] of [[false, true], [true, false], [false, false]] as const) {
    const filtered = filterAuthorizedSidebarNavigation('staging', section => sectionAllowed && section === 'admin.sistemas.estado_panel', true, 'ordenado', href => surfaceAllowed && href === M3_MENU_HREF)
    assert.equal(findHref(filtered, M3_MENU_HREF), undefined)
  }
})
