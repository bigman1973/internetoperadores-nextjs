import assert from 'node:assert/strict'
import test from 'node:test'
import { AREA4_VINCULOS_REVIEW_CODE, area4VinculosReviewAllows, area4VinculosReviewSurface } from '../lib/area4/crm-vinculos-review'
import { area4SectionByKey, area4RegisteredSurface } from '../lib/area4/section-registry'

process.env.AREA4_OWNER_USER_ID = '3'
const principal = { id: 22, activo: true, rol: 'CONTABILIDAD' }
const grant = { codigo: AREA4_VINCULOS_REVIEW_CODE, lectura: true, escritura: false }
test('solo tres lecturas exactas; POST y CRM general intactos', () => {
  for (const path of ['/admin/crm/isp/vinculos-bloque','/api/admin/crm/isp/vinculos','/api/admin/crm/isp/vinculos/bloque']) {
    assert.equal(area4VinculosReviewSurface(path, 'GET'), true)
    assert.equal(area4VinculosReviewSurface(path, 'HEAD'), true)
    assert.equal(area4VinculosReviewSurface(path, 'POST'), false)
    assert.equal(area4RegisteredSurface(path, path.startsWith('/api/') ? 'api' : 'page')?.section.areaCode, 'admin.crm')
  }
  for (const path of ['/admin/crm','/api/admin/crm/isp/importar','/api/admin/crm/isp/regla-isp-manda','/api/admin/crm/contactos']) assert.equal(area4VinculosReviewSurface(path, 'GET'), false)
  assert.deepEqual(area4SectionByKey('crm-revision-vinculos')?.surfaces, [])
})
test('Contabilidad viva con V exacta adoptada; no herencia, otros roles ni actuación', () => {
  const input = { principal, grants: [grant], adopted: true }
  assert.equal(area4VinculosReviewAllows(input), true)
  assert.equal(area4VinculosReviewAllows({ ...input, adopted: false }), false)
  assert.equal(area4VinculosReviewAllows({ ...input, isImpersonating: true }), false)
  for (const rol of ['GERENTE','RRHH','VENTAS','VISOR','SUPER_ADMIN']) assert.equal(area4VinculosReviewAllows({ ...input, principal: { ...principal, rol } }), false)
  assert.equal(area4VinculosReviewAllows({ ...input, principal: { ...principal, activo: false } }), false)
  for (const grants of [[], [{ ...grant, codigo: 'admin.crm' }], [{ ...grant, lectura: false, escritura: true }]]) assert.equal(area4VinculosReviewAllows({ ...input, grants }), false)
  assert.equal(area4VinculosReviewAllows({ principal: { id: 3, activo: true, rol: 'SUPER_ADMIN' }, grants: [], adopted: false }), true)
})
