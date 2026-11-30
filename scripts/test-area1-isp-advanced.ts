import assert from 'node:assert/strict'
import test from 'node:test'
import Module from 'node:module'
import { readFileSync } from 'node:fs'
import { inspect } from 'node:util'
import type { IspAdvancedClientOptions, IspAdvancedOperation, IspAdvancedRequest } from '../lib/area1/isp-advanced-client'

/** Offline fixtures ONLY. No dotenv, env files, DB or legacy client imports.
 * Next aliases server-only at build time. The test loader stubs ONLY that marker
 * for this one module; production code keeps the real poisoning import.
 * Run: node_modules/.bin/tsx scripts/test-area1-isp-advanced.ts
 */
const originalLoad = (Module as any)._load
let api: typeof import('../lib/area1/isp-advanced-client')
try {
  ;(Module as any)._load = function (id: string, parent: unknown, isMain: boolean) {
    if (id === 'server-only') return {}
    return originalLoad.call(this, id, parent, isMain)
  }
  api = require('../lib/area1/isp-advanced-client')
} finally { (Module as any)._load = originalLoad }
const { createIspAdvancedClient, IspAdvancedError, ISP_ADVANCED_OPERATIONS, ISP_ADVANCED_LIMITS } = api
const realFetch = globalThis.fetch
// A forgotten injection is a test failure, never a real network request.
globalThis.fetch = (async () => { throw new Error('OFFLINE_TEST_NETWORK_FORBIDDEN') }) as typeof fetch
test.after(() => { globalThis.fetch = realFetch })
function environment(patch: Record<string, string | undefined> = {}) {
  return { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
    DATABASE_URL: 'postgresql://io_staging_finanzas:fixture@127.0.0.1:1/io_staging_finanzas',
    FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '1',
    ISPGESTION_ADVANCED_USER: 'fixture-reader', ISPGESTION_ADVANCED_PASSWORD: 'fixture-password',
    ISPGESTION_CF_ACCESS_CLIENT_ID: 'fixture-access-id', ISPGESTION_CF_ACCESS_CLIENT_SECRET: 'fixture-access-secret', ...patch }
}
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json', ...headers },
})
function client(fetcher: typeof fetch, patch: Partial<IspAdvancedClientOptions> = {}) {
  return createIspAdvancedClient({ env: environment(), fetch: fetcher, retryDelayMs: 0, ...patch })
}
async function code(work: () => unknown, expected: string) {
  await assert.rejects(async () => await work(), (error: unknown) => {
    assert.ok(error instanceof IspAdvancedError)
    assert.equal(error.code, expected)
    assert.equal(error.message, expected)
    assert.equal('cause' in error, false)
    assert.deepEqual(JSON.parse(JSON.stringify(error)), { code: expected })
    return true
  })
}
const cases: { op: IspAdvancedOperation; path: string; request: IspAdvancedRequest; fixture: unknown; query?: string }[] = [
  { op: 'clientes', path: '/api/clientes', request: {}, fixture: [{ id: 11, codigo: '000123', clienteid: 99 }] },
  { op: 'tarifas', path: '/api/tarifas', request: { query: { mostrar_todas: 1 } }, fixture: { data: [{ id: 1, precio: '19.9900' }], total: 1 } },
  { op: 'contratos_cliente', path: '/api/contratos/p/000123', request: { cliente: '000123' }, fixture: { datos: [{ id: 12, cliente: '000123' }] } },
  { op: 'contratos_todos', path: '/api/contratos_todos', request: { query: { mostrar: 3, pagina: 0, orden: 'ASC' } }, fixture: { data: { items: [{ id: 12 }] }, meta: { total: 1 } } },
  { op: 'servicios_contrato', path: '/api/servicios_contrato', request: { query: { contrato: '12' } }, fixture: { records: [{ id: 13, contrato: 12 }] } },
  { op: 'facturas_cliente', path: '/api/facturas/p/000123', request: { cliente: '000123', query: { fecha_inicio: '2026-11-01', fecha_fin: '2026-11-30' } }, fixture: { resultados: [{ id: 14, Factura: 'A/14', base_imponible: '100.00' }] } },
  { op: 'grupo_facturacion_cliente', path: '/api/grupo_facturacion/p/000123', request: { cliente: '000123' }, fixture: { items: [{ id: 15, efectos_forma_pago: '1' }] } },
  { op: 'formas_pago', path: '/api/formas_pago', request: {}, fixture: { formas_pago: [{ codigo: '1', nombre: 'fixture', es_remesable: 1 }] } },
  { op: 'efectos', path: '/api/efectos', request: { query: { tipo: 'Ventas', order: 'ASC', situacion: 'N' } }, fixture: { results: [{ id: 16, situacion: 'N' }] } },
  { op: 'situacion_efectos', path: '/api/situacion_efectos', request: { query: { id: '16' } }, fixture: 'N' },
  { op: 'facturas_avanzadas', path: '/api/facturas_avanzadas/', request: { query: { cliente: '000123', facturas_exportadas_api: 0 } }, fixture: { resultado: [{ id: 14, detalle: [{ contrato: 12, importe: '100.00' }] }], success: true } },
  { op: 'facturacion', path: '/api/facturacion', request: { query: { fecha_inicio: '2026-11-01', fecha_din: '2026-11-30' } }, fixture: [{ cuota: '99.00', fecha: '2026-11-30' }] },
]
for (const entry of cases) test(`familia mock ${entry.op}: ruta exacta, GET, envelope propio y DTO interno`, async () => {
  let calls = 0
  const c = client((async (input, init) => {
    calls++
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://isp.internetpanel.net')
    assert.equal(url.pathname, entry.path)
    assert.equal(init?.method, 'GET')
    assert.equal('body' in init!, false)
    assert.equal(init?.redirect, 'error')
    assert.equal(init?.cache, 'no-store')
    assert.equal(init?.credentials, 'omit')
    assert.ok(init?.signal instanceof AbortSignal)
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('Authorization'), `Basic ${Buffer.from('fixture-reader:fixture-password').toString('base64')}`)
    assert.equal(headers.get('CF-Access-Client-Id'), 'fixture-access-id')
    assert.equal(headers.get('CF-Access-Client-Secret'), 'fixture-access-secret')
    assert.equal(headers.get('Accept'), 'application/json')
    assert.equal(headers.get('Cache-Control'), 'no-store')
    assert.equal([...headers.keys()].length, 5)
    if (['clientes', 'contratos_todos', 'facturas_cliente', 'efectos', 'facturas_avanzadas', 'facturacion'].includes(entry.op)) {
      assert.ok(Number(url.searchParams.get('mostrar')) <= 3)
      assert.equal(url.searchParams.get('pagina'), entry.op === 'contratos_todos' ? '0' : '1')
    } else { assert.equal(url.searchParams.has('mostrar'), false); assert.equal(url.searchParams.has('pagina'), false) }
    if (entry.op === 'efectos') { assert.equal(url.searchParams.get('order'), 'ASC'); assert.equal(url.searchParams.has('orden'), false) }
    if (entry.op === 'facturacion') { assert.equal(url.searchParams.get('fecha_din'), '2026-11-30'); assert.equal(url.searchParams.has('fecha_fin'), false) }
    return json(entry.fixture)
  }) as typeof fetch)
  const dto = await c.read(entry.op, entry.request)
  assert.equal(calls, 1)
  assert.equal(dto.records.length, 1)
  assert.equal(dto.coverage, 'DIAGNOSTIC_ONLY')
  assert.equal(dto.schema, 'UNVERIFIED')
  assert.equal(dto.receivedRecords, 1)
  assert.equal(dto.attempts, 1)
  assert.ok(Object.isFrozen(dto)); assert.ok(Object.isFrozen(dto.records))
  assert.equal(Object.keys(dto).includes('records'), false)
  assert.equal('records' in JSON.parse(JSON.stringify(dto)), false)
  assert.equal(inspect(dto).includes('records:'), false)
  if (entry.op === 'clientes') assert.deepEqual(dto.records[0], { id: 11, codigo: '000123', clienteid: 99 })
  if (entry.op === 'facturas_avanzadas') assert.deepEqual(dto.records[0].detalle, [{ contrato: 12, importe: '100.00' }])
})
test('exactamente 12 familias y healthz no concede lectura de datos', async () => {
  assert.equal(ISP_ADVANCED_OPERATIONS.length, 12)
  assert.equal(new Set(cases.map(c => c.op)).size, 12)
  assert.deepEqual(ISP_ADVANCED_LIMITS, { timeoutMs: 45000, responseBytes: 10485760, concurrency: 2, retries: 2, sampleRecords: 5, queuedRequests: 16 })
  for (const response of [new Response('ok\n', { headers: { 'Content-Type': 'text/plain' } }), json({ status: 'ok' }),
    json({ estado: 'PUENTE_LOCAL_OK', isp_verificado: false })]) {
    const c = client((async (input, init) => {
      assert.equal(String(input), 'https://isp.internetpanel.net/healthz')
      assert.equal(init?.method, 'GET'); assert.equal('body' in init!, false)
      return response
    }) as typeof fetch)
    assert.deepEqual(await c.healthz(), { operation: 'healthz', status: 'TRANSPORT_OK', attempts: 1 })
  }
})
const fences: [string, Record<string, string | undefined>, string][] = [
  ['production', { VERCEL_ENV: 'production' }, 'ISP_ADVANCED_STAGING_ONLY'],
  ['development', { VERCEL_ENV: 'development' }, 'ISP_ADVANCED_STAGING_ONLY'],
  ['env ausente', { VERCEL_ENV: undefined }, 'ISP_ADVANCED_STAGING_ONLY'],
  ['rama main', { VERCEL_GIT_COMMIT_REF: 'main' }, 'ISP_ADVANCED_STAGING_ONLY'],
  ['rama ausente', { VERCEL_GIT_COMMIT_REF: undefined }, 'ISP_ADVANCED_STAGING_ONLY'],
  ['sandbox apagado', { FINANCE_STAGING_SANDBOX: '0' }, 'ISP_ADVANCED_STAGING_ISOLATION_REQUIRED'],
  ['DSN ausente', { DATABASE_URL: undefined }, 'ISP_ADVANCED_STAGING_ISOLATION_REQUIRED'],
  ['DSN producción sintética', { DATABASE_URL: 'postgresql://postgres:fixture@fixture.invalid/railway' }, 'ISP_ADVANCED_STAGING_ISOLATION_REQUIRED'],
  ['DSN inválida', { DATABASE_URL: 'postgresql://%ZZ:fixture@fixture.invalid/io_staging_finanzas' }, 'ISP_ADVANCED_STAGING_ISOLATION_REQUIRED'],
  ['DSN otro usuario', { DATABASE_URL: 'postgresql://postgres:fixture@fixture.invalid/io_staging_finanzas' }, 'ISP_ADVANCED_STAGING_ISOLATION_REQUIRED'],
  ['DSN otra base', { DATABASE_URL: 'postgresql://io_staging_finanzas:fixture@fixture.invalid/railway' }, 'ISP_ADVANCED_STAGING_ISOLATION_REQUIRED'],
  ['flag ausente', { ISPGESTION_ADVANCED_STAGING_READ_ENABLED: undefined }, 'ISP_ADVANCED_READ_DISABLED'],
  ['flag cero', { ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '0' }, 'ISP_ADVANCED_READ_DISABLED'],
  ['flag truthy', { ISPGESTION_ADVANCED_STAGING_READ_ENABLED: 'true' }, 'ISP_ADVANCED_READ_DISABLED'],
  ['sync flag no sustituye lectura', { ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '0', ISPGESTION_ADVANCED_SYNC_ENABLED: '1' }, 'ISP_ADVANCED_READ_DISABLED'],
]
for (const [label, patch, expected] of fences) test(`fence ${label}: read y healthz SIN fetch`, async () => {
  let calls = 0
  const c = client((async () => { calls++; return json([]) }) as typeof fetch, { env: environment(patch) })
  await code(() => c.read('clientes'), expected)
  await code(() => c.healthz(), expected)
  assert.equal(calls, 0)
})
for (const key of ['ISPGESTION_ADVANCED_USER', 'ISPGESTION_ADVANCED_PASSWORD', 'ISPGESTION_CF_ACCESS_CLIENT_ID', 'ISPGESTION_CF_ACCESS_CLIENT_SECRET']) {
  test(`credencial ${key} ausente sin fallback legacy`, async () => {
    let calls = 0
    const c = client((async () => { calls++; return json([]) }) as typeof fetch, { env: environment({ [key]: undefined,
      ISPGESTION_API_USER: 'legacy-fixture', ISPGESTION_API_HASH: 'legacy-fixture', ISPGESTION_API_URL: 'https://legacy.invalid/api' }) })
    await code(() => c.read('clientes'), 'ISP_ADVANCED_CREDENTIALS_MISSING'); assert.equal(calls, 0)
  })
}
for (const base of ['https://isp-proxy.internetoperadores.com/api', 'http://isp.internetpanel.net/api', 'https://isp.internetpanel.net/api/',
  'https://isp.internetpanel.net/api?method=POST', 'https://isp.internetpanel.net/api#x', 'https://user:pass@isp.internetpanel.net/api',
  'https://isp.internetpanel.net:8443/api', 'https://ISP.internetpanel.net/api', 'https://isp.internetpanel.net/api/../api', '',
  'https://isp.internetpanel.net.evil.invalid/api']) test(`base manipulada rechazada ${base.replace(/user:pass@/, '')}`, async () => {
  let calls = 0
  const c = client((async () => { calls++; return json([]) }) as typeof fetch, { env: environment({ ISPGESTION_ADVANCED_BASE_URL: base }) })
  await code(() => c.read('clientes'), 'ISP_ADVANCED_BASE_INVALID'); assert.equal(calls, 0)
})
test('base exacta admitida; flag ISP no modifica ni abre flag global', async () => {
  const env = environment({ ISPGESTION_ADVANCED_BASE_URL: 'https://isp.internetpanel.net/api' })
  const c = client((async () => json([])) as typeof fetch, { env })
  await c.read('clientes')
  assert.equal(env.FINANCE_EXTERNAL_ACTIONS_DISABLED, '1')
  env.ISPGESTION_ADVANCED_STAGING_READ_ENABLED = '0'
  env.FINANCE_EXTERNAL_ACTIONS_DISABLED = '0'
  await code(() => c.read('clientes'), 'ISP_ADVANCED_READ_DISABLED')
})
test('createIspAdvancedClient sin env explícito soporta el prototipo nativo de Node, con valores sintéticos', async () => {
  const originalEnv = process.env
  try {
    process.env = Object.assign(Object.create(Object.getPrototypeOf(originalEnv)), environment())
    const dto = await createIspAdvancedClient({ fetch: (async () => json([])) as typeof fetch }).read('clientes')
    assert.equal(dto.returnedRecords, 0)
  } finally { process.env = originalEnv }
})
for (const patch of [{ ISPGESTION_ADVANCED_USER: 'reader:admin' }, { ISPGESTION_ADVANCED_PASSWORD: '\r\nfixture' },
  { ISPGESTION_CF_ACCESS_CLIENT_SECRET: 'x'.repeat(4097) }]) test('credenciales inválidas sanitizadas', async () => {
  let calls = 0
  const c = client((async () => { calls++; return json([]) }) as typeof fetch, { env: environment(patch) })
  await code(() => c.read('clientes'), 'ISP_ADVANCED_CREDENTIALS_INVALID'); assert.equal(calls, 0)
})
const invalidRequests: [string, unknown, unknown][] = [
  ['mutación GET', '/api/create/cobrar_efecto', {}], ['mutación update', 'update/clientes', {}], ['mutación delete', 'delete/clientes', {}],
  ['URL libre', 'https://evil.invalid/api/clientes', {}], ['traversal operación', 'clientes/../create/x', {}],
  ['propiedad heredada', 'toString', {}], ['proto operación', '__proto__', {}],
  ['POST', 'clientes', { method: 'POST' }], ['HEAD', 'clientes', { method: 'HEAD' }],
  ['GET override tampoco', 'clientes', { method: 'GET' }], ['body', 'clientes', { body: {} }],
  ['headers override', 'clientes', { headers: { 'X-HTTP-Method-Override': 'DELETE' } }], ['URL override', 'clientes', { url: 'https://evil.invalid' }],
  ['query method', 'clientes', { query: { _method: 'DELETE' } }], ['query auth', 'clientes', { query: { user: 'other' } }],
  ['query endpoint', 'clientes', { query: { endpoint: '/api/create/x' } }], ['query URL', 'clientes', { query: { url: 'https://evil.invalid' } }],
  ['query duplicada array', 'clientes', { query: { mostrar: [1, 3] } }], ['query URLSearchParams', 'clientes', { query: new URLSearchParams('mostrar=1&mostrar=5') }],
  ['mostrar máximo', 'clientes', { query: { mostrar: 6 } }], ['mostrar cero', 'clientes', { query: { mostrar: 0 } }],
  ['pagina máximo', 'clientes', { query: { pagina: 3 } }], ['pagina negativa', 'clientes', { query: { pagina: -1 } }],
  ['pagina decimal', 'clientes', { query: { pagina: 1.5 } }], ['mostrar boolean', 'clientes', { query: { mostrar: true } }],
  ['orden efectos equivocado', 'efectos', { query: { orden: 'ASC' } }], ['order clientes equivocado', 'clientes', { query: { order: 'ASC' } }],
  ['fecha_fin cuotas inventada', 'facturacion', { query: { fecha_fin: '2026-11-30' } }], ['proyección cerrada', 'clientes', { query: { campos_res: 'id' } }],
  ['filtro cerrado', 'contratos_todos', { query: { filtrar: 'id', valor_filtro: '1', simbolo_filtro: '=' } }],
  ['tarifas sin paginación', 'tarifas', { query: { mostrar: 1 } }], ['servicios sin contrato', 'servicios_contrato', {}],
  ['estado sin id', 'situacion_efectos', {}], ['path sin cliente', 'contratos_cliente', {}], ['path extra cliente', 'clientes', { cliente: '1' }],
  ['contrato cero', 'servicios_contrato', { query: { contrato: '0' } }], ['id negativo', 'situacion_efectos', { query: { id: '-1' } }],
  ['fecha inválida', 'facturacion', { query: { fecha_inicio: '2026-02-30' } }], ['fechas invertidas', 'facturacion', { query: { fecha_inicio: '2026-11-30', fecha_din: '2026-11-01' } }],
  ['tipo compras cerrado', 'efectos', { query: { tipo: 'Compras' } }], ['situación arbitraria', 'efectos', { query: { situacion: 'X' } }],
  ['request null', 'clientes', null], ['query null', 'clientes', { query: null }], ['signal falso', 'clientes', { signal: {} }],
]
for (const bad of ['../1', '%2e%2e', '%252e%252e', 'a/b', 'a\\b', 'a?method=POST', 'a#x', 'a;delete=1', '1\n', ' 1', '', 'x'.repeat(65), 123]) {
  invalidRequests.push(['cliente traversal/inválido', 'contratos_cliente', { cliente: bad }])
}
for (const [label, op, request] of invalidRequests) test(`negativo ${label}: ninguna petición`, async () => {
  let calls = 0
  const c = client((async () => { calls++; return json([]) }) as typeof fetch)
  await code(() => c.read(op as any, request as any), 'ISP_ADVANCED_REQUEST_NOT_ALLOWED'); assert.equal(calls, 0)
})
test('propiedades heredadas, getters y símbolos no pueden inyectar query o headers', async () => {
  let calls = 0, gets = 0
  const c = client((async () => { calls++; return json([]) }) as typeof fetch)
  for (const request of [Object.create({ method: 'POST' }), { query: Object.create({ _method: 'POST' }) },
    { query: Object.defineProperty({}, 'mostrar', { enumerable: true, get() { gets++; return 1 } }) }, { [Symbol('method')]: 'POST' }]) {
    await code(() => c.read('clientes', request), 'ISP_ADVANCED_REQUEST_NOT_ALLOWED')
  }
  assert.equal(gets, 0); assert.equal(calls, 0)
})
test('subconjunto documentado por operación permite filtros seguros exactos', async () => {
  const requests: [IspAdvancedOperation, IspAdvancedRequest][] = [
    ['tarifas', { query: { mostrar_todas: 1, campos_adicionales: 0, id: '1', activo: 1, comprobarFechas: 1, promociones_tarifas: 0 } }],
    ['efectos', { query: { tipo: 'Ventas', id: '1', situacion: 'C', fecha_inicio: '2026-11-01', fecha_fin: '2026-11-30', remesado: 0, efectos_exportado_api: 1, mostrar: 1, pagina: 1, order: 'DESC' } }],
    ['facturas_avanzadas', { query: { cliente: '000123', fecha_inicio: '2026-11-01', fecha_fin: '2026-11-30', facturas_exportadas_api: 1, mostrar: 5, pagina: 2, orden: 'DESC' } }],
    ['facturas_cliente', { cliente: '000123', query: { tipo_documento: 'Factura Ventas' } }],
  ]
  for (const [op, request] of requests) await client((async () => json([])) as typeof fetch).read(op, request)
})
const invalidResponses: [string, () => Response, string][] = [
  ['HTML', () => new Response('<html>login</html>', { headers: { 'Content-Type': 'text/html' } }), 'ISP_ADVANCED_RESPONSE_INVALID'],
  ['texto error', () => new Response('Error de acceso', { headers: { 'Content-Type': 'text/plain' } }), 'ISP_ADVANCED_RESPONSE_INVALID'],
  ['texto disfrazado JSON', () => new Response('Error de acceso', { headers: { 'Content-Type': 'application/json' } }), 'ISP_ADVANCED_RESPONSE_INVALID'],
  ['string JSON error', () => json('Error de licencia'), 'ISP_ADVANCED_RESPONSE_INVALID'],
  ['JSON null', () => json(null), 'ISP_ADVANCED_RESPONSE_INVALID'], ['JSON boolean', () => json(true), 'ISP_ADVANCED_RESPONSE_INVALID'],
  ['JSON objeto inesperado', () => json({ unrecognized: [] }), 'ISP_ADVANCED_RESPONSE_INVALID'],
  ['filas escalares', () => json([1]), 'ISP_ADVANCED_RESPONSE_INVALID'], ['fila vacía', () => json([{}]), 'ISP_ADVANCED_RESPONSE_INVALID'],
  ['envelope ambiguo', () => json({ data: [], items: [] }), 'ISP_ADVANCED_RESPONSE_INVALID'],
  ['envelope sin lista', () => json({ success: true, total: 0 }), 'ISP_ADVANCED_RESPONSE_INVALID'],
  ['array meta no confundido', () => json({ data: { invalid: [] }, meta: [] }), 'ISP_ADVANCED_RESPONSE_INVALID'],
  ['error 200', () => json({ error: 'fixture-private-response', data: [] }), 'ISP_ADVANCED_REMOTE_ERROR'],
  ['errors 200', () => json({ errors: ['fixture'], data: [] }), 'ISP_ADVANCED_REMOTE_ERROR'],
  ['success false 200', () => json({ success: false, data: [] }), 'ISP_ADVANCED_REMOTE_ERROR'],
  ['ok false 200', () => json({ ok: false, records: [] }), 'ISP_ADVANCED_REMOTE_ERROR'],
  ['estado error 200', () => json({ status: 'error', data: [] }), 'ISP_ADVANCED_REMOTE_ERROR'],
  ['code 403 200', () => json({ code: 403, data: [] }), 'ISP_ADVANCED_REMOTE_ERROR'],
  ['mensaje licencia 200', () => json({ mensaje: 'Licencia no contratada', data: [] }), 'ISP_ADVANCED_REMOTE_ERROR'],
  ['error envelope anidado 200', () => json({ data: { error: 'fixture', items: [] } }), 'ISP_ADVANCED_REMOTE_ERROR'],
  ['error dentro array 200', () => json([{ error: 'fixture' }]), 'ISP_ADVANCED_REMOTE_ERROR'],
  ['Content-Type ausente', () => new Response('[]'), 'ISP_ADVANCED_RESPONSE_INVALID'],
  ['UTF8 inválido', () => new Response(new Uint8Array([0xff, 0xff]), { headers: { 'Content-Type': 'application/json' } }), 'ISP_ADVANCED_RESPONSE_INVALID'],
]
for (const [label, fixture, expected] of invalidResponses) test(`respuesta inválida ${label}: NO reintentos`, async () => {
  let calls = 0
  const c = client((async () => { calls++; return fixture() }) as typeof fetch)
  await code(() => c.read('clientes'), expected); assert.equal(calls, 1)
})
test('arrays vacíos y JSON vendor válidos, sin afirmar completitud', async () => {
  for (const fixture of [[], { data: [], meta: { page: 1, total: 0 }, error: null }]) {
    const dto = await client((async () => json(fixture, 200, { 'Content-Type': 'application/vnd.fixture+json' })) as typeof fetch).read('clientes')
    assert.equal(dto.records.length, 0); assert.equal(dto.coverage, 'DIAGNOSTIC_ONLY')
  }
})
test('situacion_efectos admite estado JSON puntual solo en esa operación', async () => {
  for (const fixture of ['N', 'C', 'P', { id: 16, situacion: 'P' }]) {
    const c = client((async () => json(fixture)) as typeof fetch)
    const dto = await c.read('situacion_efectos', { query: { id: '16' } })
    assert.equal(dto.envelope, 'EFFECT_STATUS'); assert.equal(dto.records.length, 1)
    await code(() => c.read('clientes'), 'ISP_ADVANCED_RESPONSE_INVALID')
  }
})
for (const status of [401, 403, 400, 404, 405, 500]) test(`HTTP ${status} no se reintenta`, async () => {
  let calls = 0
  const c = client((async () => { calls++; return json({ error: 'fixture' }, status) }) as typeof fetch)
  await code(() => c.read('clientes'), [401, 403].includes(status) ? 'ISP_ADVANCED_ACCESS_DENIED' : 'ISP_ADVANCED_HTTP_ERROR')
  assert.equal(calls, 1)
})
for (const status of [429, 502, 503, 504]) test(`HTTP transitorio ${status}: máximo 2 reintentos y recuperación`, async () => {
  let calls = 0
  const c = client((async () => { calls++; return calls <= 2 ? json({}, status, { 'Retry-After': '0' }) : json([]) }) as typeof fetch)
  assert.equal((await c.read('clientes')).attempts, 3); assert.equal(calls, 3)
  calls = 0
  const failing = client((async () => { calls++; return json({}, status) }) as typeof fetch)
  await code(() => failing.read('clientes'), 'ISP_ADVANCED_HTTP_ERROR'); assert.equal(calls, 3)
})
test('retry de red solo causas transitorias conocidas; error privado no se propaga', async () => {
  let calls = 0
  const c = client((async () => {
    calls++
    if (calls < 3) throw new TypeError('private URL/header/message', { cause: { code: 'ECONNRESET' } })
    return json([])
  }) as typeof fetch)
  assert.equal((await c.read('clientes')).attempts, 3)
  for (const err of [new Error('private-url?pii=fixture'), new TypeError('fetch failed', { cause: { code: 'CERT_HAS_EXPIRED' } })]) {
    calls = 0
    await code(() => client((async () => { calls++; throw err }) as typeof fetch).read('clientes'), 'ISP_ADVANCED_NETWORK_ERROR')
    assert.equal(calls, 1)
  }
})
test('redirect no se sigue ni se reintenta, tampoco credentials redirect', async () => {
  for (const status of [301, 302, 307, 308]) {
    let calls = 0
    await code(() => client((async (_url, init) => {
      calls++; assert.equal(init?.redirect, 'error')
      return new Response(null, { status, headers: { Location: 'https://evil.invalid/receive' } })
    }) as typeof fetch).read('clientes'), 'ISP_ADVANCED_REDIRECT')
    assert.equal(calls, 1)
  }
  let calls = 0
  await code(() => client((async () => { calls++; throw new TypeError('fetch failed', { cause: { message: 'unexpected redirect' } }) }) as typeof fetch).read('clientes'), 'ISP_ADVANCED_REDIRECT')
  assert.equal(calls, 1)
  const redirected = json([]); Object.defineProperty(redirected, 'redirected', { value: true })
  await code(() => client((async () => redirected) as typeof fetch).read('clientes'), 'ISP_ADVANCED_REDIRECT')
})
test('credenciales y flag se revalidan después de cada retry', async () => {
  let calls = 0
  const env = environment()
  const c = client((async () => { calls++; env.ISPGESTION_ADVANCED_STAGING_READ_ENABLED = '0'; return json({}, 503) }) as typeof fetch, { env })
  await code(() => c.read('clientes'), 'ISP_ADVANCED_READ_DISABLED'); assert.equal(calls, 1)
})
test('límite de tamaño por Content-Length cancela sin leer ni retry', async () => {
  let reads = 0, cancelled = false, calls = 0
  const response = new Response(new ReadableStream<Uint8Array>({ pull() { reads++ }, cancel() { cancelled = true } }), {
    headers: { 'Content-Type': 'application/json', 'Content-Length': String(ISP_ADVANCED_LIMITS.responseBytes + 1) },
  })
  await code(() => client((async () => { calls++; return response }) as typeof fetch).read('clientes'), 'ISP_ADVANCED_RESPONSE_TOO_LARGE')
  assert.ok(reads <= 1); assert.equal(cancelled, true); assert.equal(calls, 1)
})
test('límite streaming sin Content-Length y sin confiar en tamaño declarado', async () => {
  for (const headers of [{}, { 'Content-Length': '1' }] as Record<string, string>[]) {
    let cancelled = false, calls = 0
    const response = new Response(new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(new Uint8Array(ISP_ADVANCED_LIMITS.responseBytes)); controller.enqueue(new Uint8Array(1))
    }, cancel() { cancelled = true } }), { headers: { 'Content-Type': 'application/json', ...headers } })
    await code(() => client((async () => { calls++; return response }) as typeof fetch).read('clientes'), 'ISP_ADVANCED_RESPONSE_TOO_LARGE')
    assert.equal(cancelled, true); assert.equal(calls, 1)
  }
})
test('Content-Length malformado rechazado; límite reducido admite tamaño exacto', async () => {
  for (const declared of ['-1', 'NaN', '1.5', '999999999999999999999999']) {
    await code(() => client((async () => json([], 200, { 'Content-Length': declared })) as typeof fetch).read('clientes'), 'ISP_ADVANCED_RESPONSE_INVALID')
  }
  await client((async () => json([])) as typeof fetch, { maxResponseBytes: 2 }).read('clientes')
  await code(() => client((async () => json([])) as typeof fetch, { maxResponseBytes: 1 }).read('clientes'), 'ISP_ADVANCED_RESPONSE_TOO_LARGE')
})
test('DTO hasta 3 por defecto o 5, sin log PII ni inferencias de filas omitidas', async () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, nombre: 'fixture-private-name', nif: 'fixture-private-nif', amount: '10.0050' }))
  const log = console.log, error = console.error, warn = console.warn
  let logs = 0
  try {
    console.log = console.error = console.warn = () => { logs++ }
    for (const sampleLimit of [3, 5] as const) {
      const c = client((async () => json(rows)) as typeof fetch, { sampleLimit })
      const dto = await c.read('clientes')
      assert.equal(dto.records.length, sampleLimit); assert.equal(dto.receivedRecords, 8); assert.equal(dto.truncated, true)
      assert.equal(dto.records[0].amount, '10.0050')
      assert.equal(JSON.stringify(dto).includes('fixture-private'), false)
      assert.equal(inspect(dto).includes('fixture-private'), false)
      const limited = await c.read('clientes', { query: { mostrar: 1 } }); assert.equal(limited.records.length, 1)
    }
    await code(() => client((async () => { throw new Error('fixture-private') }) as typeof fetch).read('clientes'), 'ISP_ADVANCED_NETWORK_ERROR')
    assert.equal(logs, 0)
  } finally { console.log = log; console.error = error; console.warn = warn }
})
test('timeout de fetch aborta, termina y NO se reintenta', async () => {
  let calls = 0, aborted = false
  const c = client((async (_url, init) => {
    calls++
    return new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener('abort', () => {
      aborted = true; reject(new Error('fixture-private-abort'))
    }, { once: true }))
  }) as typeof fetch, { timeoutMs: 15 })
  await code(() => c.read('clientes'), 'ISP_ADVANCED_TIMEOUT'); assert.equal(aborted, true); assert.equal(calls, 1)
})
test('timeout cuerpo streaming cancela lector sin Content-Length', async () => {
  let cancelled = false
  const c = client((async () => new Response(new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new TextEncoder().encode('[{"id":1}'))
  }, cancel() { cancelled = true } }), { headers: { 'Content-Type': 'application/json' } })) as typeof fetch, { timeoutMs: 15 })
  await code(() => c.read('clientes'), 'ISP_ADVANCED_TIMEOUT'); assert.equal(cancelled, true)
})
test('abort del caller antes y durante fetch; no fetch cuando ya abortado', async () => {
  const controller = new AbortController(); controller.abort()
  let calls = 0
  await code(() => client((async () => { calls++; return json([]) }) as typeof fetch).read('clientes', { signal: controller.signal }), 'ISP_ADVANCED_ABORTED')
  assert.equal(calls, 0)
  const during = new AbortController()
  const c = client((async (_url, init) => {
    calls++; setTimeout(() => during.abort(new Error('fixture-private-reason')), 5)
    return new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('abort')), { once: true }))
  }) as typeof fetch)
  await code(() => c.read('clientes', { signal: during.signal }), 'ISP_ADVANCED_ABORTED'); assert.equal(calls, 1)
})
test('presupuesto único incluye retry-after acotado y no inicia nuevo fetch tras timeout', async () => {
  let calls = 0
  const c = client((async () => { calls++; return json({}, 429, { 'Retry-After': '99999999' }) }) as typeof fetch, { timeoutMs: 15 })
  await code(() => c.read('clientes'), 'ISP_ADVANCED_TIMEOUT'); assert.equal(calls, 1)
})
test('concurrencia máxima 2 compartida entre instancias y cola cancela', async () => {
  let inFlight = 0, maximum = 0, calls = 0
  const mock = (async () => {
    calls++; inFlight++; maximum = Math.max(maximum, inFlight)
    await new Promise(resolve => setTimeout(resolve, 5))
    inFlight--; return json([])
  }) as typeof fetch
  const a = client(mock), b = client(mock)
  await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).read('clientes')))
  assert.equal(calls, 12); assert.equal(maximum, 2); assert.equal(inFlight, 0)
})
test('cola con timeout/abort NO fetch; revocación del flag mientras espera NO fetch', async () => {
  let unblock!: () => void, calls = 0
  const gate = new Promise<void>(resolve => { unblock = resolve })
  const mock = (async () => { calls++; await gate; return json([]) }) as typeof fetch
  const blockers = client(mock)
  const pending = [blockers.read('clientes'), blockers.read('clientes')]
  await new Promise(resolve => setTimeout(resolve, 0))
  const timeout = client(mock, { timeoutMs: 10 })
  await code(() => timeout.read('clientes'), 'ISP_ADVANCED_TIMEOUT'); assert.equal(calls, 2)
  const controller = new AbortController()
  const queued = blockers.read('clientes', { signal: controller.signal }); controller.abort()
  await code(() => queued, 'ISP_ADVANCED_ABORTED'); assert.equal(calls, 2)
  const env = environment(), revoked = client(mock, { env })
  const waiting = revoked.read('clientes'); env.ISPGESTION_ADVANCED_STAGING_READ_ENABLED = '0'
  const denied = code(() => waiting, 'ISP_ADVANCED_READ_DISABLED')
  unblock(); await Promise.all([...pending, denied]); assert.equal(calls, 2)
  await client((async () => json([])) as typeof fetch).read('clientes') // semaphore fully released
})
test('cola acotada a 16 y no usa red para rechazo BUSY', async () => {
  let unblock!: () => void, calls = 0
  const gate = new Promise<void>(resolve => { unblock = resolve })
  const c = client((async () => { calls++; await gate; return json([]) }) as typeof fetch)
  const held = [c.read('clientes'), c.read('clientes')]
  await new Promise(resolve => setTimeout(resolve, 0))
  const queued = Array.from({ length: 16 }, () => c.read('clientes'))
  await code(() => c.read('clientes'), 'ISP_ADVANCED_BUSY'); assert.equal(calls, 2)
  unblock(); await Promise.all([...held, ...queued]); assert.equal(calls, 18)
})
test('límites no ampliables ni bypass por options; runtime browser bloqueado', async () => {
  for (const patch of [{ timeoutMs: 45001 }, { maxResponseBytes: 10485761 }, { maxRetries: 3 }, { sampleLimit: 10 },
    { timeoutMs: 0 }, { maxResponseBytes: 0 }, { maxRetries: -1 }, { retryDelayMs: 1001 }, { concurrency: 3 },
    { diagnosticAuthorized: true }, { enabled: true }, { env: null }, { fetch: null }]) {
    // null env/fetch explicitly rejected instead of silently falling back.
    await code(() => createIspAdvancedClient({ env: environment(), fetch: (async () => json([])) as typeof fetch, ...patch } as any),
      ['concurrency', 'diagnosticAuthorized', 'enabled'].some(k => k in patch) ? 'ISP_ADVANCED_REQUEST_NOT_ALLOWED' : 'ISP_ADVANCED_OPTIONS_INVALID')
  }
  ;(globalThis as any).window = {}
  try { await code(() => createIspAdvancedClient({ env: environment() }), 'ISP_ADVANCED_SERVER_ONLY') }
  finally { delete (globalThis as any).window }
})
test('healthz rechaza texto/HTML/error y cualquier override', async () => {
  for (const fixture of [new Response('Error', { headers: { 'Content-Type': 'text/plain' } }),
    new Response('<html>login</html>', { headers: { 'Content-Type': 'text/html' } }), json({ status: 'ok', data: [] }), json({ status: 'error' }),
    json({ estado: 'PUENTE_LOCAL_OK', isp_verificado: true }), json({ estado: 'PUENTE_LOCAL_OK' }),
    json({ estado: 'PUENTE_LOCAL_OK', isp_verificado: false, extra: 1 })]) {
    await code(() => client((async () => fixture) as typeof fetch).healthz(), 'ISP_ADVANCED_RESPONSE_INVALID')
  }
  let calls = 0
  const c = client((async () => { calls++; return json({ status: 'ok' }) }) as typeof fetch)
  for (const request of [{ method: 'HEAD' }, { query: { x: 1 } }, { url: 'https://evil.invalid' }]) {
    await code(() => c.healthz(request as any), 'ISP_ADVANCED_REQUEST_NOT_ALLOWED')
  }
  assert.equal(calls, 0)
})
test('auditoría estática: server-only, sin legado/DB/logs/escrituras/rutas/override', () => {
  const source = readFileSync(new URL('../lib/area1/isp-advanced-client.ts', import.meta.url), 'utf8')
  assert.match(source, /import 'server-only'/)
  assert.doesNotMatch(source, /from ['"][^'"]*(?:prisma|ispgestion|crm-isp|rentabilidad\/isp)/)
  assert.doesNotMatch(source, /console\.(?:log|info|warn|error|debug)|\.\$executeRaw|\.upsert\(|\.create\(|\.update\(|\.delete\(/)
  assert.doesNotMatch(source, /ISPGESTION_API_(?:USER|HASH|URL)|NEXT_PUBLIC_|method:\s*['"](?:POST|PUT|PATCH|DELETE|HEAD)/)
  assert.doesNotMatch(source, /env\.FINANCE_EXTERNAL_ACTIONS_DISABLED\s*=/)
})

test('superar tamaño aborta explícitamente señal de fetch además de cancelar cuerpo', async () => {
  let signal: AbortSignal | undefined
  await code(() => client((async (_url, init) => {
    signal = init!.signal!
    return json([], 200, { 'Content-Length': '3' })
  }) as typeof fetch, { maxResponseBytes: 2 }).read('clientes'), 'ISP_ADVANCED_RESPONSE_TOO_LARGE')
  assert.equal(signal!.aborted, true)
})
test('causas Error nativas undici se reconocen: transitorio retry, redirect no retry', async () => {
  let calls = 0
  const nativeCause = Object.assign(new Error('fixture-native'), { code: 'UND_ERR_SOCKET' })
  const c = client((async () => { calls++; if (calls === 1) throw new TypeError('fetch failed', { cause: nativeCause }); return json([]) }) as typeof fetch)
  assert.equal((await c.read('clientes')).attempts, 2)
  calls = 0
  await code(() => client((async () => { calls++; throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') }) }) as typeof fetch).read('clientes'), 'ISP_ADVANCED_REDIRECT')
  assert.equal(calls, 1)
})
test('UTF8 inválido cancela un stream abierto y libera semáforo sin retry', async () => {
  let cancelled = false, calls = 0
  await code(() => client((async () => {
    calls++
    return new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([0xff])) },
      cancel() { cancelled = true } }), { headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch).read('clientes'), 'ISP_ADVANCED_RESPONSE_INVALID')
  assert.equal(cancelled, true); assert.equal(calls, 1)
  await client((async () => json([])) as typeof fetch).read('clientes')
})

// Primera respuesta real: diagnóstico de estructura sin filtrar el error ni PII.
test('evidencia HTTP200 identifica un error de autenticación sin divulgarlo', async () => {
  let calls=0
  try { await client((async()=>{calls++;return json('Usuario o contraseña incorrectos: FIXTURE_PII')}) as typeof fetch).read('clientes');assert.fail('Debe rechazar') }
  catch(error) { assert.ok(error instanceof IspAdvancedError);assert.equal(error.code,'ISP_ADVANCED_RESPONSE_INVALID');assert.equal(error.responseEvidence?.http,200);assert.equal(error.responseEvidence?.jsonKind,'STRING');assert.equal(error.responseEvidence?.authenticationError,true);assert.equal(JSON.stringify(error.responseEvidence).includes('FIXTURE_PII'),false);assert.equal(inspect(error).includes('FIXTURE_PII'),false) }
  assert.equal(calls,1)
})
test('evidencia no expone claves personales o valores de un envelope desconocido', async()=>{
  try { await client((async()=>json({'FIXTURE_PERSONAL_NAME':[{'PII':'FIXTURE_PII'}]})) as typeof fetch).read('clientes');assert.fail('Debe rechazar') }
  catch(error) { assert.ok(error instanceof IspAdvancedError);assert.equal(error.responseEvidence?.jsonKind,'OBJECT');assert.deepEqual(error.responseEvidence?.topLevelKeys,['<unaccredited-key>']);assert.equal(JSON.stringify(error.responseEvidence).includes('FIXTURE_PERSONAL_NAME'),false);assert.equal(JSON.stringify(error.responseEvidence).includes('FIXTURE_PII'),false) }
})
test('evidencia conserva HTTP y clase JSON aunque el content-type sea inesperado',async()=>{
  try { await client((async()=>json([{id:1}],202,{'Content-Type':'text/plain'})) as typeof fetch).read('clientes');assert.fail('Debe rechazar') }
  catch(error) { assert.ok(error instanceof IspAdvancedError);assert.equal(error.responseEvidence?.http,202);assert.equal(error.responseEvidence?.contentType,'TEXT');assert.equal(error.responseEvidence?.jsonKind,'ARRAY');assert.equal(error.responseEvidence?.jsonRecords,1) }
})

test('formato real ISP: text/html con array JSON estricto de tres registros',async()=>{
 const c=client((async()=>json([{id:1},{id:2},{id:3}],200,{'Content-Type':'text/html; charset=utf-8'})) as typeof fetch)
 const r=await c.read('clientes',{query:{mostrar:3,pagina:1}});assert.equal(r.receivedRecords,3);assert.equal(r.returnedRecords,3);assert.equal(r.coverage,'DIAGNOSTIC_ONLY')
})
test('text/html real no se acepta y su cuerpo no se divulga',async()=>{
 let calls=0
 try{await client((async()=>{calls++;return new Response('<html>FIXTURE_PII</html>',{headers:{'Content-Type':'text/html'}})}) as typeof fetch).read('clientes');assert.fail('Debe rechazar')}
 catch(error){assert.ok(error instanceof IspAdvancedError);assert.equal(error.code,'ISP_ADVANCED_RESPONSE_INVALID');assert.equal(error.responseEvidence?.jsonKind,'INVALID');assert.equal(inspect(error).includes('FIXTURE_PII'),false)}
 assert.equal(calls,1)
})
test('text/html con JSON de error HTTP200 sigue rechazado sin retries',async()=>{
 let calls=0
 try{await client((async()=>{calls++;return json('Usuario o contraseña incorrectos: FIXTURE_PII',200,{'Content-Type':'text/html'})}) as typeof fetch).read('clientes');assert.fail('Debe rechazar')}
 catch(error){assert.ok(error instanceof IspAdvancedError);assert.equal(error.code,'ISP_ADVANCED_RESPONSE_INVALID');assert.equal(error.responseEvidence?.authenticationError,true);assert.equal(inspect(error).includes('FIXTURE_PII'),false)}
 assert.equal(calls,1)
})
