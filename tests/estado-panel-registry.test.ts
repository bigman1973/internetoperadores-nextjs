import test from 'node:test'
import assert from 'node:assert/strict'
import { ESTADO_PANEL_SECTIONS } from '../lib/estado-panel/registry'
import { isArea4OwnerOnlyArea } from '../lib/area4/policy'

test('array completo único con dos superficies V y menús exactos, sin disponibilidad ni baseline ni usersRow', () => {
  assert.deepEqual(ESTADO_PANEL_SECTIONS, [{
    key: 'estado-panel', areaCode: 'admin.sistemas.estado_panel',
    label: 'Estado del panel', group: 'Operación',
    surfaces: [
      { path: '/admin/estado-panel', kind: 'page', actions: ['V'],
        menu: [{ id: 'estado-panel:0:0', label: 'Estado del panel', icon: 'signal', appearances: [
          { presentation: 'agrupado', order: 6 }, { presentation: 'historico', order: 25 },
        ] }] },
      { path: '/api/admin/estado-panel', kind: 'api', actions: ['V'] },
    ],
  }])
  assert.equal(isArea4OwnerOnlyArea(ESTADO_PANEL_SECTIONS[0].areaCode), true)
})
