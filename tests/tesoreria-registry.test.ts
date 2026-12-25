import test from 'node:test'
import assert from 'node:assert/strict'
import { TESORERIA_SECTIONS } from '../lib/tesoreria/registry'
import { area4CodeIsBaseline, area4RegisteredSurface, area4RegisteredSurfacePaths } from '../lib/area4/section-registry'

test('M4 registra exactamente dos superficies financieras V, sin baseline ni delegaciones', () => {
  assert.deepEqual(TESORERIA_SECTIONS, [
    {
      key: 'finanzas-tesoreria', areaCode: 'admin.finanzas.tesoreria', group: 'Finanzas', label: 'Tesorería',
      surfaces: [
        {
          path: '/admin/finanzas/tesoreria', kind: 'page', actions: ['V'],
          availability: { needsFinance: true },
          menu: [{ id: 'finanzas-tesoreria:0:0', label: 'Tesorería', icon: 'banknotes', appearances: [
            { presentation: 'agrupado', order: 16, parent: 'finanzas:0:0' },
            { presentation: 'historico', order: 20, parent: 'container:finanzas' },
          ] }],
        },
        {
          path: '/api/admin/finanzas/tesoreria', kind: 'api', actions: ['V'],
          availability: { needsFinance: true },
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

test('el registro real encuentra una sola página y API M4, sin baseline ni superficies añadidas', () => {
  assert.equal(area4CodeIsBaseline('admin.finanzas.tesoreria'), false)
  for (const [path, kind] of [['/admin/finanzas/tesoreria', 'page'], ['/api/admin/finanzas/tesoreria', 'api']] as const) {
    const match = area4RegisteredSurface(path, kind)
    assert.ok(match, path)
    assert.equal(match.section.key, 'finanzas-tesoreria')
    assert.equal(match.section.areaCode, 'admin.finanzas.tesoreria')
    assert.equal(match.id, `${kind}:${path}`)
    assert.equal(match.baseline, false)
    assert.equal(match.section.surfaces.length, 2)
    assert.deepEqual(match.surface.actions, ['V'])
    assert.deepEqual(match.surface.availability, { needsFinance: true })
    assert.equal(area4RegisteredSurfacePaths(kind).filter(candidate => candidate === path).length, 1)
    assert.equal(area4RegisteredSurface(path, kind === 'api' ? 'page' : 'api'), null)
    for (const variant of [`${path}/extra`, `${path}2`, path.replace('tesoreria', 'Tesoreria')]) {
      assert.notEqual(area4RegisteredSurface(variant, kind)?.section.key, 'finanzas-tesoreria', variant)
    }
  }
})
