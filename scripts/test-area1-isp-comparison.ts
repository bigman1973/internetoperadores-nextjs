import assert from 'node:assert/strict'
import test from 'node:test'
import Module from 'node:module'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const load = (Module as any)._load
let api: typeof import('../lib/area1/isp-advanced-client')
let probe: typeof import('../lib/area1/isp-advanced-probe')
try {
  ;(Module as any)._load = function (id: string, parent: unknown, main: boolean) { return id === 'server-only' ? {} : load.call(this, id, parent, main) }
  api = require('../lib/area1/isp-advanced-client'); probe = require('../lib/area1/isp-advanced-probe')
} finally { (Module as any)._load = load }
const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1', DATABASE_URL: 'postgresql://io_staging_finanzas:fixture@127.0.0.1:9/io_staging_finanzas', ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '1', ISPGESTION_ADVANCED_USER: 'fixture', ISPGESTION_ADVANCED_PASSWORD: 'fixture', ISPGESTION_CF_ACCESS_CLIENT_ID: 'fixture', ISPGESTION_CF_ACCESS_CLIENT_SECRET: 'fixture', RENTABILIDAD_STAGING_CRON_SECRET: 'fixture' }
const request = (q: string, headers = {}) => new Request('https://fixture.invalid/api/cron/rentabilidad-daily?diagnostico=isp-avanzada&' + q, { headers: { Authorization: 'Bearer fixture', ...headers } })
const fakeRows = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, codigo: String(i).padStart(6, '0') }))
const json = (rows: unknown) => Response.json(rows)
const make = (fetcher: typeof fetch, patch = {}) => api.createIspAdvancedClient({ env: { ...env, ...patch }, fetch: fetcher, retryDelayMs: 0 })
for (const operation of api.ISP_COMPARISON_OPERATIONS) for (const periodo of ['2026-10', '2026-11'] as const) {
  test(`contraste ${operation} ${periodo}: página fija 100, GET y fechas exactas`, async () => {
    let calls = 0
    const c = make((async (input, init) => {
      calls++; const u = new URL(String(input)); assert.equal(u.origin, 'https://isp.internetpanel.net')
      assert.equal(init?.method, 'GET'); assert.equal('body' in init!, false); assert.equal(init?.redirect, 'error')
      assert.equal(u.searchParams.get('mostrar'), '100'); assert.equal(u.searchParams.get('pagina'), '14')
      const financial = !['clientes', 'contratos_todos'].includes(operation)
      if (financial) {
        assert.equal(u.searchParams.get('fecha_inicio'), `${periodo}-01`)
        assert.equal(u.searchParams.get(operation === 'facturacion' ? 'fecha_din' : 'fecha_fin'), `${periodo}-${periodo === '2026-10' ? '31' : '30'}`)
        if (operation === 'facturacion') assert.equal(u.searchParams.has('fecha_fin'), false)
      } else assert.equal(u.searchParams.has('fecha_inicio'), false)
      if (operation === 'efectos') { assert.equal(u.searchParams.get('tipo'), 'Ventas'); assert.equal(u.searchParams.has('orden'), false) }
      return json(fakeRows)
    }) as typeof fetch)
    const page = { pagina: 14, ...(!['clientes', 'contratos_todos'].includes(operation) ? { periodo } : {}) }
    const r = await c.readComparisonPage(operation, page)
    assert.equal(calls, 1); assert.equal(r.records.length, 100); assert.equal(r.receivedRecords, 100); assert.equal(r.truncated, false)
    assert.equal(JSON.stringify(r).includes('000099'), false)
  })
}
for (const [op, page] of [
  ['clientes', { pagina: -1 }], ['clientes', { pagina: 201 }], ['clientes', { pagina: 1.5 }], ['clientes', { pagina: '1' }],
  ['clientes', { pagina: 0, periodo: '2026-10' }], ['efectos', { pagina: 0 }], ['efectos', { pagina: 0, periodo: '2026-12' }],
  ['facturacion', { pagina: 0, periodo: '2026-10', fecha_fin: '2026-10-31' }], ['tarifas', { pagina: 0 }],
  ['create/cobrar_efecto', { pagina: 0 }], ['clientes', { pagina: 0, mostrar: 10000 }], ['clientes', { pagina: 0, method: 'POST' }],
] as const) test('contraste rechaza opciones ajenas sin red ' + JSON.stringify([op, page]), async () => {
  let calls = 0; const c = make((async () => { calls++; return json([]) }) as typeof fetch)
  await assert.rejects(async () => c.readComparisonPage(op as any, page as any), /ISP_ADVANCED_REQUEST_NOT_ALLOWED/); assert.equal(calls, 0)
})
for (const patch of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_STAGING_SANDBOX: '0' }, { ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '0' }, { DATABASE_URL: 'postgresql://postgres:fixture@127.0.0.1:9/railway' }]) {
  test('contraste no elude guard ' + JSON.stringify(patch), async () => {
    let calls = 0; const c = make((async () => { calls++; return json([]) }) as typeof fetch, patch)
    await assert.rejects(async () => c.readComparisonPage('clientes', { pagina: 0 }), /ISP_ADVANCED_/); assert.equal(calls, 0)
  })
}
test('API no respeta mostrar: se rechaza, no se trunca ni afirma completitud', async () => {
  const c = make((async () => json([...fakeRows, { id: 101 }])) as typeof fetch)
  await assert.rejects(() => c.readComparisonPage('clientes', { pagina: 0 }), /ISP_ADVANCED_RESPONSE_INVALID/)
})
test('read de muestras conserva sus límites originales aunque exista contraste', async () => {
  let calls = 0; const c = make((async () => { calls++; return json([]) }) as typeof fetch)
  await assert.rejects(async () => c.read('clientes', { query: { mostrar: 100, pagina: 14 } }), /ISP_ADVANCED_REQUEST_NOT_ALLOWED/)
  assert.equal(calls, 0)
})
test('proyección completa conserva 100 filas y elimina PII/contactos/password/banco/observaciones', () => {
  const rows = fakeRows.map(r => ({ ...r, nombrecompleto: '  ÁCME s.l. ', nif: ' ES-123 ', fecha_inicio: '2026-01-01', precio: '10.50', email: 'PRIVATE_EMAIL', password_app: 'PRIVATE_PASSWORD', banco: 'PRIVATE_BANK', observaciones: 'PRIVATE_NOTE', domicilio: 'PRIVATE_HOME', telefono1: 'PRIVATE_PHONE', nested: { x: 'PRIVATE_NESTED' } }))
  const out = probe.projectComparisonRecords(rows); assert.equal(out.length, 100)
  assert.equal(JSON.stringify(out).includes('PRIVATE_'), false); assert.equal(JSON.stringify(out).includes('ÁCME'), false)
  assert.equal(out[0].nombrecompleto_hash, createHash('sha256').update('nombre:ACMESL').digest('hex'))
  assert.equal(out[0].nif_hash, createHash('sha256').update('nif:ES123').digest('hex')); assert.equal(out[0].precio, '10.50')
})
for (const query of ['modo=contraste&operacion=clientes&pagina=0', 'modo=contraste&operacion=contratos_todos&pagina=200', 'modo=contraste&operacion=efectos&pagina=1&periodo=2026-10', 'modo=contraste&operacion=facturacion&pagina=1&periodo=2026-11']) test('guard admite contraste cerrado ' + query, () => assert.equal(probe.probeRequestGate(request(query), env), null))
for (const query of ['modo=contraste&operacion=clientes&pagina=201', 'modo=contraste&operacion=clientes&pagina=-1', 'modo=contraste&operacion=clientes&periodo=2026-11', 'modo=contraste&operacion=facturacion', 'modo=contraste&operacion=facturacion&periodo=2026-09', 'modo=lectura&operacion=clientes&periodo=2026-10', 'modo=contraste&operacion=clientes&mostrar=5000', 'modo=contraste&operacion=clientes&pagina=0&pagina=1']) test('guard niega entrada de contraste ' + query, () => assert.equal(probe.probeRequestGate(request(query), env)?.status, 400))
test('diagnóstico contraste solo llama al lector paginado, nunca al diario/fetch ni al de muestras', async () => {
  const r = await probe.runIspAdvancedProbe(request('modo=contraste&operacion=facturacion&pagina=3&periodo=2026-11'), async () => { throw Error('NO_SAMPLE') }, env, async () => { throw Error('NO_FETCH') }, async (op, page) => {
    assert.equal(op, 'facturacion'); assert.deepEqual(page, { pagina: 3, periodo: '2026-11' }); return { records: fakeRows, receivedRecords: 100 }
  })
  assert.equal(r.status, 200); assert.equal((r.body as any).registros.length, 100); assert.equal((r.body as any).cobertura, 'PAGINA_NO_TOTAL')
  assert.equal((r.body as any).importaciones, 0); assert.equal((r.body as any).recalculos, 0)
})
test('sin sesión real ni actuación: cookie sigue rechazada antes del lector', async () => {
  const r = await probe.runIspAdvancedProbe(request('modo=contraste&operacion=clientes', { Cookie: 'fixture' }), async () => { throw Error('NO_READ') }, env, async () => { throw Error('NO_FETCH') }, async () => { throw Error('NO_COMPARE') })
  assert.equal(r.status, 403)
})
test('estática: ampliación sin escritores, sesiones ni nuevas rutas/cron/flags', () => {
  const source = readFileSync('lib/area1/isp-advanced-probe.ts', 'utf8')
  assert.doesNotMatch(source, /from ['"][^'"]*(?:prisma|importador|automation)/)
  // createHash(...).update(...) es hashing en memoria, no un UPDATE de negocio.
  assert.doesNotMatch(source, /\.\$executeRaw|\.upsert\(|\.create\(|\b(?:prisma|tx|db)\.[\w.]*update\(|\.delete\(|runRentabilidadDaily\(/)
})

for (const marker of ['No se han encontrado registros.', 'No se han encontrado resultados para los parametros especificados.', 'No hay datos', 'La consulta no ha devuelto ningún resultado.']) test('fin textual explícito queda etiquetado y no altera read: ' + marker, async () => {
  const c = make((async () => new Response(marker, { headers: { 'Content-Type': 'text/html' } })) as typeof fetch)
  const r = await c.readComparisonPage('clientes', { pagina: 12 }); assert.equal(r.envelope, 'TERMINAL_MESSAGE'); assert.equal(r.records.length, 0)
  await assert.rejects(() => c.read('clientes'), /ISP_ADVANCED_RESPONSE_INVALID/)
})
for (const marker of ['Usuario o contraseña incorrectos', '<html>No hay registros</html>', 'Error en la consulta SQL', 'No se han encontrado registros para PRIVATE_PERSON', 'PRIVATE_PERSON no encontrado']) test('no convierte un error en fin: ' + marker, async () => {
  const c = make((async () => new Response(marker, { headers: { 'Content-Type': 'text/html' } })) as typeof fetch)
  await assert.rejects(() => c.readComparisonPage('clientes', { pagina: 12 }), (e: unknown) => {
    assert.ok(e instanceof api.IspAdvancedError); assert.equal(e.code, 'ISP_ADVANCED_RESPONSE_INVALID')
    assert.equal(JSON.stringify(e.responseEvidence).includes('PRIVATE_PERSON'), false); return true
  })
})

test('marcador terminal con formato mínimo no admite página HTML ni atributos', async () => {
  const c = make((async () => new Response('<br>No se han encontrado registros.<br>', { headers: { 'Content-Type': 'text/html' } })) as typeof fetch)
  assert.equal((await c.readComparisonPage('clientes', { pagina: 12 })).envelope, 'TERMINAL_MESSAGE')
  const invalid = make((async () => new Response('<div data-secret="PRIVATE_ATTRIBUTE">PRIVATE_PERSON error de consulta</div>', { headers: { 'Content-Type': 'text/html' } })) as typeof fetch)
  await assert.rejects(() => invalid.readComparisonPage('clientes', { pagina: 12 }), (e: unknown) => {
    assert.ok(e instanceof api.IspAdvancedError); const serialized = JSON.stringify(e.responseEvidence)
    assert.equal(serialized.includes('PRIVATE_'), false); assert.deepEqual(e.responseEvidence?.safeHtmlTags, ['div','div']); return true
  })
})

for (const marker of ['No se han encontrado datos para el <b>filtro solicitado</b>', 'No se han encontrado datos para el <b>listado seleccionado</b>']) test('aviso de fin con filtro explícito: ' + marker, async () => {
  const c = make((async () => new Response(marker, { headers: { 'Content-Type': 'text/html' } })) as typeof fetch)
  const page = await c.readComparisonPage('clientes', { pagina: 12 }); assert.equal(page.envelope, 'TERMINAL_MESSAGE'); assert.equal(page.receivedRecords, 0)
})
