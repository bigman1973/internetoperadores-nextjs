import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { RENOVACIONES_SECTIONS } from '../lib/renovaciones/registry'
import { AREA4_SECTION_REGISTRY, area4RegisteredSurface } from '../lib/area4/section-registry'
import { getSidebarNavigation, filterAuthorizedSidebarNavigation, isSidebarNavigationGroup, type SidebarNavigationEntry, type SidebarNavigationItem } from '../components/admin/sidebar-navigation'

function links(tree: readonly SidebarNavigationEntry[]): SidebarNavigationItem[] {
  const visit = (item: SidebarNavigationItem): SidebarNavigationItem[] => [...(!item.containerOnly ? [item] : []), ...(item.subitems ?? []).flatMap(visit)]
  return tree.flatMap(entry => isSidebarNavigationGroup(entry) ? entry.children.flatMap(visit) : visit(entry))
}

test('integración M5 retira únicamente import/spread y restaura el registro main b5b2 exacto', () => {
  const source = readFileSync(resolve(__dirname, '../lib/area4/section-registry.ts'), 'utf8')
  const imp = "import { RENOVACIONES_SECTIONS } from '../renovaciones/registry'\n"
  const spread = '  ...RENOVACIONES_SECTIONS,\n'
  assert.equal(source.split(imp).length - 1, 1)
  assert.equal(source.split(spread).length - 1, 1)
  const baseline = source.replace(imp, '').replace(spread, '')
  assert.equal(createHash('sha256').update(baseline).digest('hex'), '41881b300b71537145b1c23e208900ac56ba296671d0a45f67406a78a01f94d6')
})

test('M5 describe exactamente dos superficies V, sin baseline, grants ni mutaciones', () => {
  assert.equal(AREA4_SECTION_REGISTRY.filter(s => s.key === 'renovaciones').length, 1)
  assert.equal(RENOVACIONES_SECTIONS.length, 1)
  for (const [path, kind] of [['/admin/renovaciones', 'page'], ['/api/admin/renovaciones', 'api']] as const) {
    const match = area4RegisteredSurface(path, kind)
    assert.ok(match)
    assert.equal(match.section.areaCode, 'admin.finanzas.renovaciones')
    assert.equal(match.baseline, false)
    assert.equal(match.surface.baselineDescriptor, undefined)
    assert.deepEqual(match.surface.actions, ['V'])
    assert.equal(match.surface.availability, undefined)
  }
})

for (const presentation of ['historico', 'agrupado', 'ordenado'] as const) test(`M5 aparece una vez en Production ${presentation} y sigue cerrado sin consentimiento`, () => {
  const gates = { orderedEnabled: true }
  const tree = getSidebarNavigation('production', false, presentation, true, gates)
  const m5 = links(tree).filter(i => i.href === '/admin/renovaciones')
  assert.equal(m5.length, 1)
  assert.equal(m5[0].icon, 'calendarDays')
  const denied = filterAuthorizedSidebarNavigation('production', () => true, false, presentation, undefined, true, gates)
  assert.equal(links(denied).filter(i => i.href === '/admin/renovaciones').length, 0)
  const deniedArea = filterAuthorizedSidebarNavigation('production', () => false, false, presentation, () => true, true, gates)
  assert.equal(links(deniedArea).filter(i => i.href === '/admin/renovaciones').length, 0)
})
