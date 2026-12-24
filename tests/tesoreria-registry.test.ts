import test from 'node:test'
import assert from 'node:assert/strict'
import { TESORERIA_SECTIONS } from '../lib/tesoreria/registry'

test('M4 registra exactamente dos superficies Stage V, sin baseline ni delegaciones', () => {
  assert.deepEqual(TESORERIA_SECTIONS, [
    {
      key: 'finanzas-tesoreria', areaCode: 'admin.finanzas.tesoreria', group: 'Finanzas', label: 'Tesorería',
      surfaces: [
        {
          path: '/admin/finanzas/tesoreria', kind: 'page', actions: ['V'],
          availability: { stagingOnly: true, needsFinance: true },
          menu: [{ id: 'finanzas-tesoreria:0:0', label: 'Tesorería', icon: 'banknotes', appearances: [
            { presentation: 'agrupado', order: 16, parent: 'finanzas:0:0' },
            { presentation: 'historico', order: 20, parent: 'container:finanzas' },
          ] }],
        },
        {
          path: '/api/admin/finanzas/tesoreria', kind: 'api', actions: ['V'],
          availability: { stagingOnly: true, needsFinance: true },
        },
      ],
    },
  ])
  for (const section of TESORERIA_SECTIONS) {
    assert.equal('baselineIdentity' in section, false)
    assert.equal('delegatedReads' in section, false)
    for (const surface of section.surfaces) assert.equal('baselineDescriptor' in surface, false)
  }
})
