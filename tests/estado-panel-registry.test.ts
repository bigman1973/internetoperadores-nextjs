import test from 'node:test'
import assert from 'node:assert/strict'
import { ESTADO_PANEL_SECTIONS } from '../lib/estado-panel/registry'
import { isArea4OwnerOnlyArea } from '../lib/area4/policy'

test('dos superficies Stage V nuevas bajo la protección existente del propietario', () => {
  assert.equal(ESTADO_PANEL_SECTIONS.length, 1)
  const section = ESTADO_PANEL_SECTIONS[0]
  assert.equal(section.key, 'estado-panel')
  assert.equal(section.areaCode, 'admin.sistemas.estado_panel')
  assert.equal(isArea4OwnerOnlyArea(section.areaCode), true)
  assert.equal(section.baselineIdentity, undefined)
  assert.equal(section.usersRow, undefined)
  assert.deepEqual(section.surfaces.map(surface => surface.path), ['/admin/estado-panel', '/api/admin/estado-panel'])
  for (const surface of section.surfaces) {
    assert.deepEqual(surface.actions, ['V'])
    assert.deepEqual(surface.availability, { stagingOnly: true })
    assert.equal(surface.baselineDescriptor, undefined)
    assert.equal(surface.request, undefined)
  }
  assert.equal(section.surfaces[0].menu?.[0].label, 'Estado del panel')
})
