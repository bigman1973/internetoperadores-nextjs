import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { getSidebarNavigation, filterAuthorizedSidebarNavigation, isSidebarNavigationGroup } from '../../components/admin/sidebar-navigation'
import { area4RegisteredSurface, AREA4_BASELINE_DESCRIPTORS_SHA256 } from '../../lib/area4/section-registry'
import { M15_SECTIONS } from '../../lib/m15/registry'

const path = '/admin/herramientas/copias-seguridad'
const find = (entries: ReturnType<typeof getSidebarNavigation>) => entries.flatMap(entry => isSidebarNavigationGroup(entry) ? entry.children : [entry]).find(item => item.href === path)

test('M15 aparece en Herramientas en los entornos autorizados y se filtra sin acceso de superficie', () => {
  const gates = { orderedEnabled: true }
  const stage = getSidebarNavigation('staging', true, 'ordenado', false, gates)
  const tools = stage.find(entry => isSidebarNavigationGroup(entry) && entry.name === 'Herramientas')
  assert.ok(tools && isSidebarNavigationGroup(tools) && tools.children.some(item => item.href === path))
  assert.ok(find(getSidebarNavigation('production', false, 'ordenado', false, gates)))
  for (const environment of ['staging', 'production'] as const) {
    assert.equal(find(filterAuthorizedSidebarNavigation(environment, () => false, true, 'ordenado', () => false, false, gates)), undefined)
    assert.ok(find(filterAuthorizedSidebarNavigation(environment, () => true, true, 'ordenado', () => true, false, gates)))
    assert.equal(find(filterAuthorizedSidebarNavigation(environment, () => true, true, 'ordenado', undefined, false, gates)), undefined)
  }
})
test('las superficies son nuevas, cerradas y dentro del prefijo de control de Sistemas', () => {
  const match = area4RegisteredSurface(path, 'page')!
  assert.equal(match.section.areaCode, 'admin.sistemas.copias_seguridad')
  assert.equal(match.baseline, false)
  assert.equal(area4RegisteredSurface(path + '/extra', 'page'), null)
  assert.equal(AREA4_BASELINE_DESCRIPTORS_SHA256, '46f6730c0eb75836ee9fbf311d6ebb38b1b5e70babedc56591f6d6c97854a92f')
  assert.equal(M15_SECTIONS[0].baselineIdentity, undefined)
})
test('el registro solo añade una aparición de cada literal M15 y conserva el oráculo', () => {
  const registry = readFileSync('lib/area4/section-registry.ts', 'utf8')
  assert.equal(registry.split("import { M15_SECTIONS } from '@/lib/m15/registry'\n").length, 2)
  assert.equal(registry.split('  ...M15_SECTIONS,\n').length, 2)
  const inventory = readFileSync('scripts/test-area4-surface-registry.ts', 'utf8')
  assert.ok(inventory.includes("assert.deepEqual([...area4RegisteredSurfacePaths('page')].sort(), discoveredPages)"))
  assert.ok(inventory.includes("assert.deepEqual([...area4RegisteredSurfacePaths('api')].sort(), discoveredApis)"))
  assert.ok(registry.includes('46f6730c0eb75836ee9fbf311d6ebb38b1b5e70babedc56591f6d6c97854a92f'))
})
