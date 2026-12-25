import test from 'node:test'
import assert from 'node:assert/strict'
import { isM12Staging, parseM12Id, persistedIspNumericId, m12BlockAllowed, m12Number } from '../lib/m12/policy'
import { debtDateBands, m12InvoiceGaps, unavailableM12Debt } from '../lib/m12/finance'
import type { M12Permissions } from '../lib/m12/types'

const denied: M12Permissions = { clientes: false, contactos: false, crm: false, finanzas: false, margen: false, exportar: false, notas: false, correos: false }

test('M12 nunca abre Production ni previews sin rama staging positiva', () => {
  assert.equal(isM12Staging({ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging' }), false)
  assert.equal(isM12Staging({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' }), false)
  assert.equal(isM12Staging({ VERCEL_ENV: 'preview' }), false)
  assert.equal(isM12Staging({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' }), true)
  assert.equal(isM12Staging({ NODE_ENV: 'development' }), true)
  assert.equal(isM12Staging({ NODE_ENV: 'production' }), false)
})

test('Preview de rama M12 exige perfil aislado, sin spoof de staging ni fallback a Production', () => {
  const profile = {
    VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/m12-ficha-cliente',
    FINANCE_STAGING_SANDBOX: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1',
    DATABASE_URL: 'postgresql://io_staging_finanzas@db.example.test/io_staging_finanzas',
  }
  assert.equal(isM12Staging(profile), true)
  assert.equal(isM12Staging({ ...profile, DATABASE_URL: undefined }), false)
  assert.equal(isM12Staging({ ...profile, VERCEL_ENV: 'production' }), false)
  assert.equal(isM12Staging({ ...profile, VERCEL_GIT_COMMIT_REF: 'feat/m11-informes-pdf-excel' }), false)
})

test('el permiso de ficha no inventa acceso a áreas relacionadas', () => {
  for (const b of ['datos','contratos','facturas','margen','renovaciones','actividad','correos'] as const) assert.equal(m12BlockAllowed(denied, b), false)
  const customer = { ...denied, clientes: true }
  assert.equal(m12BlockAllowed(customer, 'datos'), true)
  assert.equal(m12BlockAllowed(customer, 'contratos'), true)
  assert.equal(m12BlockAllowed(customer, 'facturas'), false)
  assert.equal(m12BlockAllowed(customer, 'margen'), false)
  assert.equal(m12BlockAllowed({ ...customer, finanzas: true }, 'facturas'), true)
  assert.equal(m12BlockAllowed({ ...customer, margen: true }, 'margen'), true)
  assert.equal(m12BlockAllowed({ ...denied, crm: true, correos: true }, 'correos'), false)
  assert.equal(m12BlockAllowed({ ...denied, crm: true, contactos: true, correos: true }, 'correos'), true)
})

test('identidades canónicas e ISP no aceptan parseInt parcial ni alias manuales', () => {
  assert.deepEqual(parseM12Id('12'), { kind: 'cliente', clienteId: 12 })
  assert.deepEqual(parseM12Id('crm-customer_12'), { kind: 'crm', empresaId: 'customer_12' })
  for (const id of ['0','-1','12abc','01','1e2','../12','9007199254740992','crm-','crm-../x']) assert.equal(parseM12Id(id), null)
  assert.equal(persistedIspNumericId('123'), 123)
  for (const id of ['manual-123','123abc','-1','0','2147483648',null]) assert.equal(persistedIspNumericId(id), null)
  assert.equal(m12Number(null), null)
  assert.equal(m12Number(''), null)
  assert.equal(m12Number('desconocido'), null)
  assert.equal(m12Number('0'), 0)
})

test('los tramos de antigüedad cubren límites 30/31/60/61/90/91 sin duplicar', () => {
  const today = new Date('2026-12-25T12:00:00Z')
  const bands = debtDateBands(today)
  for (const [days, expected] of [[0,0],[30,0],[31,1],[60,1],[61,2],[90,2],[91,3],[365,3]]) {
    const date = new Date(Date.UTC(2026,11,25) - days * 86400000)
    const matches = bands.flatMap((b,index) => (!b.gte || date >= b.gte) && (!b.lt || date < b.lt) ? [index] : [])
    assert.deepEqual(matches, [expected])
  }
  assert.equal(unavailableM12Debt('sin vínculo').total, null)
  assert.equal(unavailableM12Debt('sin vínculo').completa, false)
})

test('un periodo sin factura local se marca revisar, no se afirma impago', () => {
  assert.deepEqual(m12InvoiceGaps(['2026-10'], [], null), [])
  const gaps = m12InvoiceGaps(['2026-09','2026-10','2026-11'], ['2026-10'], '2026-10-15')
  assert.equal(gaps.length, 1)
  assert.equal(gaps[0].mes, '2026-11')
  assert.equal(gaps[0].estado, 'REVISAR')
  assert.match(gaps[0].descripcion, /no demuestra/)
})
