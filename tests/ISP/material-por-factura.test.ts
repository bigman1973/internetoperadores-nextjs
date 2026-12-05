import assert from 'node:assert/strict'
import test from 'node:test'
import Module from 'node:module'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { inspectMaterialTargetShape, materialTargetIdentityMatches, ISP_MATERIAL_FIELDS,
  ISP_MATERIAL_SCAN_LIMITS, parseMaterialField } from '../../lib/area1/isp-material-probe'

// Sólo fixtures sintéticas. No dotenv, manifiesto privado, HTTP/BD reales ni secretos.
const original = (Module as any)._load
let clientAPI: typeof import('../../lib/area1/isp-advanced-client')
let probeAPI: typeof import('../../lib/area1/isp-advanced-probe')
try {
  ;(Module as any)._load = function (id: string, parent: unknown, main: boolean) {
    return id === 'server-only' ? {} : original.call(this, id, parent, main)
  }
  clientAPI = require('../../lib/area1/isp-advanced-client')
  probeAPI = require('../../lib/area1/isp-advanced-probe')
} finally { (Module as any)._load = original }
const realFetch = globalThis.fetch
globalThis.fetch = (async () => { throw Error('OFFLINE_NETWORK_FORBIDDEN') }) as typeof fetch
test.after(() => { globalThis.fetch = realFetch })
const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  DATABASE_URL: 'postgresql://io_staging_finanzas:fixture@127.0.0.1:1/io_staging_finanzas',
  ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '1', ISPGESTION_ADVANCED_USER: 'fixture', ISPGESTION_ADVANCED_PASSWORD: 'fixture',
  ISPGESTION_CF_ACCESS_CLIENT_ID: 'fixture', ISPGESTION_CF_ACCESS_CLIENT_SECRET: 'fixture', RENTABILIDAD_STAGING_CRON_SECRET: 'fixture' }
const fields = 'product_name,id_articulo,cantidad,precio_producto,total_linea,precio_costo,iva'
const line = () => ({ product_name: 'SYNTHETIC_PRIVATE_VALUE', id_articulo: 'SYNTHETIC_REF', cantidad: 2,
  precio_producto: '100.00', total_linea: '121.00', precio_costo: '0.00', iva: '21' })
const wide = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`header_${i}`, 'PRIVATE_SCALAR']))
const has = (s: ReturnType<typeof inspectMaterialTargetShape>, field: string) => s.catalogo.some(e => e.ruta.at(-1) === field)
const request = (query = '', headers: Record<string, string> = {}) => new Request(
  'https://staging.fixture.invalid/api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=material-objetivo&operacion=facturas_avanzadas&objetivo=1' + query,
  { headers: { authorization: 'Bearer fixture', ...headers } })
const forbidden = async () => { throw Error('UNEXPECTED_PROVIDER') }

for (const n of [511, 512, 513, 1024, 4096, 20000]) test(`clasificación exhaustiva ${n} hojas con wrapper posterior a 512`, () => {
  const s = inspectMaterialTargetShape({ iva: 'HEADER_IVA', ...wide(n), wrapper: { items: [line()] } })
  assert.equal(s.completo, true)
  assert.equal(s.clasificacionCompleta, true)
  assert.equal(s.catalogoCompleto, true)
  assert.deepEqual(s.motivosIncompleto, [])
  assert.equal(s.cobertura.propiedadesClasificadas, n + 10)
  assert.equal(s.cobertura.elementosClasificados, 1)
  assert.equal(s.cobertura.clasificaciones, n + 12)
  assert.equal(s.cobertura.hojasEscalaresClasificadas, n + 8)
  assert.equal(s.cobertura.hojasEscalaresNoMaterialOmitidas, n)
  assert.equal(s.cobertura.estructurasExpandidas, 4)
  for (const field of ISP_MATERIAL_FIELDS) assert.ok(has(s, field))
  assert.ok(s.catalogo.length < 20)
  assert.equal(s.ausenciaDetalleAcreditada, false)
  assert.equal(s.costeCeroInferido, false)
  const text = JSON.stringify(s)
  for (const value of ['HEADER_IVA', 'PRIVATE_SCALAR', 'SYNTHETIC_PRIVATE_VALUE', 'SYNTHETIC_REF', 'header_0', 'wrapper']) assert.equal(text.includes('"' + value + '"'), false)
  assert.equal(text.includes(createHash('sha256').update('PRIVATE_SCALAR').digest('hex')), false)
})

test('quince slots en 100 filas: sólo se inspecciona el objetivo, sin inanición por otros 85', () => {
  const rows = Array.from({ length: 100 }, (_, i) => i === 0 ? { bad: Array.from({ length: 100_000 }, () => null) }
    : { ...wide(1024), wrapper: [line()] })
  for (const i of [1, ...Array.from({ length: 14 }, (_, i) => 86 + i)]) assert.equal(inspectMaterialTargetShape(rows[i]).completo, true)
})

test('STRING Unicode/largo/JSON aparente siempre hoja; no índices, ni JSON.parse interno', () => {
  const baseline = inspectMaterialTargetShape({ iva: 'a' })
  for (const value of ['x'.repeat(10000), 'é😀'.repeat(1000), '{"precio_costo":"secret"}']) assert.deepEqual(inspectMaterialTargetShape({ iva: value }), baseline)
  assert.equal(baseline.cobertura.clasificaciones, 2)
  assert.equal(baseline.cobertura.propiedadesClasificadas, 1)
  assert.equal(inspectMaterialTargetShape(new String('hello')).tipoRaiz, 'NON_JSON')
})

test('separación clasificación completa vs catálogo truncado', () => {
  const s = inspectMaterialTargetShape(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`wrapper_${i}`, {}])))
  assert.equal(s.clasificacionCompleta, true)
  assert.equal(s.catalogoCompleto, false)
  assert.equal(s.completo, false)
  assert.ok(s.motivosIncompleto.includes('CATALOG_BUDGET'))
  assert.equal(s.cobertura.propiedadesClasificadas, 300)
  assert.equal(s.catalogo.length, 256)
})

test('límite de trabajo explícito con contadores exactos de prefijo, no falso EOF', () => {
  const s = inspectMaterialTargetShape({ ...wide(1000), items: [line()] }, { maxClassifications: 514 })
  assert.equal(s.completo, false)
  assert.equal(s.clasificacionCompleta, false)
  assert.ok(s.motivosIncompleto.includes('SCAN_LIMIT'))
  assert.equal(s.cobertura.clasificaciones, 514)
  assert.equal(s.cobertura.propiedadesClasificadas, 513)
  assert.equal(has(s, 'precio_costo'), false)
})

test('no getters/toJSON/herencia: cortes sensibles, ciclos, profundidad y NON_JSON honestos', () => {
  let calls = 0
  const row = Object.defineProperties({}, { cantidad: { enumerable: true, get() { calls++; throw Error('NO_GETTER') } },
    toJSON: { enumerable: true, value() { calls++; throw Error('NO_TOJSON') } } })
  const s = inspectMaterialTargetShape(row)
  JSON.stringify(s)
  assert.equal(calls, 0)
  assert.ok(s.motivosIncompleto.includes('ACCESSOR'))
  assert.ok(s.motivosIncompleto.includes('NON_JSON'))
  assert.equal(inspectMaterialTargetShape(Object.create({ precio_costo: 3 })).tipoRaiz, 'NON_JSON')
  const cycle: Record<string, unknown> = {}; cycle.data = cycle
  assert.ok(inspectMaterialTargetShape(cycle).motivosIncompleto.includes('CYCLE'))
  const sensitive = inspectMaterialTargetShape({ email: { precio_costo: 'NO_PUBLICAR' } })
  assert.ok(sensitive.motivosIncompleto.includes('SENSITIVE_BRANCH'))
  assert.equal(has(sensitive, 'precio_costo'), false)
  assert.equal(JSON.stringify(sensitive).includes('email'), false)
  let deep: unknown = { precio_costo: 3 }
  for (let i = 0; i < 8; i++) deep = { data: deep }
  assert.ok(inspectMaterialTargetShape(deep).motivosIncompleto.includes('DEPTH_LIMIT'))
  assert.ok(inspectMaterialTargetShape({ items: Array.from({ length: 2100 }, () => ({})) }).motivosIncompleto.includes('STRUCTURE_BUDGET'))
})

test('techo de salida seguro incluso con rutas largas hasheadas', () => {
  const s = inspectMaterialTargetShape({ uno: { dos: { tres: { cuatro: Object.fromEntries(Array.from({ length: 260 }, (_, i) => [`wrapper_${i}`, {}])) } } } })
  assert.ok(Buffer.byteLength(JSON.stringify(s)) <= ISP_MATERIAL_SCAN_LIMITS.maxOutputBytes)
  assert.equal(s.completo, false)
})

test('identidad sintética estricta conserva signos/decimales y rechaza conflictos o formatos no acreditados', () => {
  const number = 'SYNTH26/1', date = '2026-02-03', base = '-12340000'
  const digest = createHash('sha256').update(JSON.stringify([number, date, base])).digest('hex')
  const row = { factura: number, fecha: date, base_imponible: '-12.34', base_imponible_operacion: '-12,340000' }
  assert.equal(materialTargetIdentityMatches(row, number, digest), true)
  for (const patch of [{ factura: 'OTHER' }, { fecha: '2026-02-30' }, { fecha: '03/02/2026' },
    { base_imponible: '1e3' }, { base: '0.00' }, { base_imponible_operacion: '-12.35' }]) assert.equal(materialTargetIdentityMatches({ ...row, ...patch }, number, digest), false)
  assert.equal(parseMaterialField({}, 'precio_costo').state, 'ABSENT')
  assert.equal(parseMaterialField({ precio_costo: '0.00' }, 'precio_costo').state, 'DECLARED_ZERO')
})

for (const variant of ['pagina-original', 'numero-minimo', 'numero-cabecera'] as const) test(`cliente GET fijo ${variant}: query exacto, mostrar acotado, rechazo de identidad ajena`, async () => {
  let calls = 0
  const client = clientAPI.createIspAdvancedClient({ env, fetch: (async (input, init) => {
    calls++
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://isp.internetpanel.net')
    assert.equal(url.pathname, '/api/facturas_avanzadas/')
    assert.equal(url.searchParams.get('campos_detalle'), fields)
    assert.equal(url.searchParams.get('mostrar'), variant === 'pagina-original' ? '100' : '1')
    assert.equal(url.searchParams.get('pagina'), variant === 'pagina-original' ? '3' : '0')
    assert.equal(url.searchParams.get('fecha_inicio'), '2026-08-01')
    assert.equal(url.searchParams.get('fecha_fin'), '2026-08-31')
    assert.equal(url.searchParams.get('orden'), 'ASC')
    assert.equal(url.searchParams.get('filtrar'), variant === 'pagina-original' ? null : 'factura')
    assert.equal(url.searchParams.get('valor_filtro'), variant === 'pagina-original' ? null : 'INST26/105')
    assert.equal(url.searchParams.get('simbolo_filtro'), variant === 'pagina-original' ? null : '=')
    assert.equal(url.searchParams.get('campos_cabecera'), variant === 'numero-minimo' ? 'factura,fecha,base_imponible,base_imponible_operacion' : null)
    assert.equal(init?.method, 'GET'); assert.equal(init?.body, undefined); assert.equal(init?.credentials, 'omit'); assert.equal(init?.redirect, 'error')
    assert.equal(new Headers(init?.headers).has('Cookie'), false)
    return Response.json([{ factura: 'SYNTH26/OTHER', detalle: [line()] }])
  }) as typeof fetch })
  await assert.rejects(async () => client.readMaterialTarget({ objetivo: 1, variante: variant }), /ISP_ADVANCED_RESPONSE_INVALID/)
  assert.equal(calls, 1)
})

for (const objective of [0, -1, 16, 1.5, '1', NaN]) test(`cliente rechaza ordinal ${objective}`, async () => {
  const client = clientAPI.createIspAdvancedClient({ env, fetch: forbidden as typeof fetch })
  await assert.rejects(async () => client.readMaterialTarget({ objetivo: objective as number, variante: 'numero-minimo' }), /ISP_ADVANCED_REQUEST_NOT_ALLOWED/)
})
for (const patch of [{ query: { filtrar: 'id' } }, { numero: 'OTHER' }, { url: 'https://evil.invalid' },
  { mostrar: 2 }, { campos_cabecera: '*' }, { id: 1 }, { pagina: 2 }, { variante: 'arbitraria' }]) test(`cliente rechaza caller ${Object.keys(patch)[0]}`, async () => {
  const client = clientAPI.createIspAdvancedClient({ env, fetch: forbidden as typeof fetch })
  await assert.rejects(async () => client.readMaterialTarget({ objetivo: 1, variante: 'numero-minimo', ...patch } as any), /ISP_ADVANCED_REQUEST_NOT_ALLOWED/)
})
for (const patch of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_STAGING_SANDBOX: '0' },
  { DATABASE_URL: 'postgres://postgres:fixture@127.0.0.1:1/production' }, { ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '0' },
  { ISPGESTION_ADVANCED_USER: '' }]) test(`cliente mantiene guarda ${Object.keys(patch)[0]}`, async () => {
  const client = clientAPI.createIspAdvancedClient({ env: { ...env, ...patch }, fetch: forbidden as typeof fetch })
  await assert.rejects(async () => client.readMaterialTarget({ objetivo: 1, variante: 'numero-minimo' }))
})

test('nueva operación sin retries incluso con default cliente=2', async () => {
  let calls = 0
  const client = clientAPI.createIspAdvancedClient({ env, fetch: (async () => { calls++; return new Response('', { status: 503 }) }) as typeof fetch })
  await assert.rejects(async () => client.readMaterialTarget({ objetivo: 1, variante: 'numero-minimo' }), /ISP_ADVANCED_HTTP_ERROR/)
  assert.equal(calls, 1)
})

test('10MiB exactos aceptados por transporte; exceso +1 rechazado por length y por chunks', async () => {
  const max = 10 * 1024 * 1024
  const body = '[{"factura":"SYNTHETIC"}]'
  const exact = body + ' '.repeat(max - Buffer.byteLength(body))
  const client = clientAPI.createIspAdvancedClient({ env, fetch: (async () => new Response(exact, { headers: { 'Content-Type': 'application/json', 'Content-Length': String(max) } })) as typeof fetch })
  // Transporte completo, después falla correctamente el match (no TOO_LARGE).
  await assert.rejects(async () => client.readMaterialTarget({ objetivo: 1, variante: 'numero-minimo' }), /ISP_ADVANCED_RESPONSE_INVALID/)
  for (const advertised of [false, true]) {
    let cancelled = false
    const tooLarge = clientAPI.createIspAdvancedClient({ env, fetch: (async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(max)); controller.enqueue(new Uint8Array(1)) },
      cancel() { cancelled = true },
    }), { headers: { 'Content-Type': 'application/json', ...(advertised ? { 'Content-Length': String(max + 1) } : {}) } })) as typeof fetch })
    await assert.rejects(async () => tooLarge.readMaterialTarget({ objetivo: 1, variante: 'numero-minimo' }), /ISP_ADVANCED_RESPONSE_TOO_LARGE/)
    assert.equal(cancelled, true)
  }
})

for (const query of ['&filtrar=id', '&valor_filtro=1', '&simbolo_filtro==', '&campos_detalle=*', '&campos_cabecera=*',
  '&url=https://evil.invalid', '&numero=OTHER', '&id=1', '&objetivo=2', '&periodo=2026-08', '&campos=material-v1', '&pagina=1', '&variante=unknown']) test('endpoint rechaza query abierta ' + query, async () => {
  const result = await probeAPI.runIspAdvancedProbe(request(query), forbidden, env, forbidden as typeof fetch)
  assert.equal(result.status, 400)
})
for (const [headers, status] of [[{ authorization: 'Bearer wrong' }, 401], [{ cookie: 'existing' }, 403],
  [{ 'x-io-acting-session': 'existing' }, 403], [{ 'x-io-impersonation-context': 'existing' }, 403]] as const) test('endpoint sin bypass ' + Object.keys(headers)[0], async () => {
  const result = await probeAPI.runIspAdvancedProbe(request('', headers), forbidden, env, forbidden as typeof fetch)
  assert.equal(result.status, status)
})

test('endpoint éxito sintético sólo-forma: no registros, material, hashes contenido, importes, nombres ni PII', async () => {
  const row = { factura: 'SYNTH26/PRIVATE', fecha: '2026-01-01', base_imponible: '9876.54', ...wide(1024), wrapper: [line()] }
  let called = 0
  const result = await probeAPI.runIspAdvancedProbe(request('&variante=numero-minimo&pagina=1'), forbidden, env,
    forbidden as typeof fetch, undefined, undefined, async params => {
      called++; assert.deepEqual(params, { objetivo: 1, variante: 'numero-minimo', pagina: 1 })
      return { records: [row], receivedRecords: 1, responseBytes: 40000 }
    })
  assert.equal(result.status, 200); assert.equal(called, 1)
  const body = result.body as any
  assert.equal(body.identidadVerificada, true)
  assert.equal(body.shapes.completo, true)
  assert.equal(body.bytesEntradaHTTP, 40000)
  assert.equal(body.escriturasISP + body.importaciones + body.recalculos, 0)
  const text = JSON.stringify(body)
  for (const value of ['SYNTH26/PRIVATE', '2026-01-01', '9876.54', 'PRIVATE_SCALAR', 'SYNTHETIC_PRIVATE_VALUE',
    'registros', 'huellaPagina', 'material', 'identidadSHA256']) assert.equal(Object.hasOwn(body, value) || text.includes('"' + value + '"'), false)
  assert.equal(text.includes(createHash('sha256').update(JSON.stringify(row)).digest('hex')), false)
})

test('flujo positivo cliente→endpoint usa identidad sintética sellada sólo en loader de test', async () => {
  const row = { factura: 'INST26/105', fecha: '2026-08-03', base_imponible: '100.00',
    base_imponible_operacion: '100,00', ...wide(1024), wrapper: [line()] }
  const syntheticDigest = createHash('sha256').update(JSON.stringify([row.factura, row.fecha, '100000000'])).digest('hex')
  const filename = path.resolve('lib/area1/isp-advanced-client.ts')
  const source = readFileSync(filename, 'utf8')
  // Sustituye una única huella del fixture cargado: no escribe código, no permite
  // manifiestos/env adicionales en producción y nunca abre identidades privadas.
  const syntheticSource = source.replace(/('INST26\/105','2026-08',3,')[a-f0-9]{64}/, '$1' + syntheticDigest)
  assert.notEqual(syntheticSource, source)
  const fixtureModule = new (Module as any)(filename, module)
  fixtureModule.filename = filename
  fixtureModule.paths = (Module as any)._nodeModulePaths(path.dirname(filename))
  const previous = (Module as any)._load
  try {
    ;(Module as any)._load = function (id: string, parent: unknown, main: boolean) {
      return id === 'server-only' ? {} : previous.call(this, id, parent, main)
    }
    fixtureModule._compile(ts.transpileModule(syntheticSource, { compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, filename)
  } finally { (Module as any)._load = previous }
  let calls = 0
  const client = fixtureModule.exports.createIspAdvancedClient({ env, fetch: async () => { calls++; return Response.json([row]) } })
  const result = await probeAPI.runIspAdvancedProbe(request('&variante=numero-minimo'), forbidden, env,
    forbidden as typeof fetch, undefined, undefined, params => client.readMaterialTarget(params))
  assert.equal(result.status, 200)
  assert.equal(calls, 1)
  const body = result.body as any
  assert.equal(body.identidadVerificada, true)
  assert.equal(body.shapes.completo, true)
  assert.ok(body.bytesEntradaHTTP > 1024)
  assert.equal(JSON.stringify(body).includes(syntheticDigest), false)
  assert.equal(JSON.stringify(body).includes('SYNTHETIC_PRIVATE_VALUE'), false)
  const duplicate = fixtureModule.exports.createIspAdvancedClient({ env, fetch: async () => Response.json([row, row]) })
  await assert.rejects(async () => duplicate.readMaterialTarget({ objetivo: 1, variante: 'pagina-original' }), /ISP_ADVANCED_RESPONSE_INVALID/)
  const mismatch = fixtureModule.exports.createIspAdvancedClient({ env, fetch: async () => Response.json([{ ...row, base: '101.00' }]) })
  await assert.rejects(async () => mismatch.readMaterialTarget({ objetivo: 1, variante: 'numero-minimo' }), /ISP_ADVANCED_RESPONSE_INVALID/)
})

test('endpoint requiere lector validado y evidencia HTTP; no reutiliza libro como bypass', async () => {
  assert.equal((await probeAPI.runIspAdvancedProbe(request(), forbidden, env, forbidden as typeof fetch)).status, 503)
  for (const responseBytes of [undefined, 0, 10 * 1024 * 1024 + 1]) await assert.rejects(probeAPI.runIspAdvancedProbe(request(), forbidden, env,
    forbidden as typeof fetch, undefined, undefined, async () => ({ records: [{}], receivedRecords: 1, responseBytes })), /MATERIAL_TARGET_INVALID/)
})

test('endpoint conserva tenant/actor y sólo conecta el lector cerrado después de sus guardas', () => {
  const source = readFileSync(new URL('../../app/api/cron/rentabilidad-daily/route.ts', import.meta.url), 'utf8')
  assert.ok(source.indexOf("actor.rol!=='SUPER_ADMIN'") < source.indexOf('client.readMaterialTarget'))
  assert.ok(source.indexOf("tenant[0].db!=='io_staging_finanzas'") < source.indexOf('client.readMaterialTarget'))
  assert.match(source, /params=>client\.readMaterialTarget\(params\)/)
})
