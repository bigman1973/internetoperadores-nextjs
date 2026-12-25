import test from 'node:test'
import assert from 'node:assert/strict'
import { isM12Staging, m12BlockAllowed, parseM12Id, persistedIspNumericId } from './policy'
import type { M12Permissions } from './types'

const denied: M12Permissions = { clientes: false, contactos: false, crm: false, finanzas: false, margen: false, exportar: false, notas: false, correos: false }

test('stage fail closed: nunca producción ni otras ramas preview', () => {
  assert.equal(isM12Staging({ VERCEL_ENV: 'production', NODE_ENV: 'development' }), false)
  assert.equal(isM12Staging({ NODE_ENV: 'production' }), false)
  assert.equal(isM12Staging({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' }), false)
  assert.equal(isM12Staging({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', NODE_ENV: 'production' }), true)
  assert.equal(isM12Staging({ VERCEL_ENV: 'preview' }), false)
  assert.equal(isM12Staging({ NODE_ENV: 'development' }), true)
  assert.equal(isM12Staging({ NODE_ENV: 'development', VERCEL: '1' }), false)
  assert.equal(isM12Staging({ NODE_ENV: 'test' }), false)
})

test('ids exactos sin parseInt permisivo ni aliases numéricos', () => {
  assert.deepEqual(parseM12Id('12'), { kind: 'cliente', clienteId: 12 })
  assert.deepEqual(parseM12Id('crm-clm_123'), { kind: 'crm', empresaId: 'clm_123' })
  for (const value of ['0', '01', '-1', '12x', '12.0', ' 12', '2147483648', 'crm-', 'crm-../x', 'crm-a/b']) assert.equal(parseM12Id(value), null)
})

test('cada bloque tiene puerta propia, finanzas requiere clientes, correos contactos', () => {
  for (const block of ['datos', 'contratos', 'facturas', 'margen', 'renovaciones', 'actividad', 'correos'] as const) assert.equal(m12BlockAllowed(denied, block), false)
  assert.equal(m12BlockAllowed({ ...denied, crm: true }, 'datos'), true)
  assert.equal(m12BlockAllowed({ ...denied, crm: true }, 'contratos'), false)
  assert.equal(m12BlockAllowed({ ...denied, clientes: true }, 'contratos'), true)
  assert.equal(m12BlockAllowed({ ...denied, finanzas: true }, 'facturas'), false)
  assert.equal(m12BlockAllowed({ ...denied, clientes: true, finanzas: true }, 'facturas'), true)
  assert.equal(m12BlockAllowed({ ...denied, margen: true }, 'margen'), false)
  assert.equal(m12BlockAllowed({ ...denied, clientes: true, margen: true }, 'margen'), true)
  assert.equal(m12BlockAllowed({ ...denied, crm: true, correos: true }, 'correos'), false)
  assert.equal(m12BlockAllowed({ ...denied, crm: true, contactos: true, correos: true }, 'correos'), true)
})

test('id web o manual no se convierte por heurística en id_cliente ISP', () => {
  assert.equal(persistedIspNumericId('00012'), 12)
  for (const value of [null, '', 'MANUAL-12', 'ISP12', '12abc', '-12', '0', '2147483648']) assert.equal(persistedIspNumericId(value), null)
})
