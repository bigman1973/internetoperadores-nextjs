import assert from 'node:assert/strict'
import test from 'node:test'
import Module from 'node:module'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { projectIspMaterialLines, IspMaterialLinesError, ISP_MATERIAL_LINES_SCHEMA,
  ISP_MATERIAL_LINES_LIMITS as limits } from '../../lib/area1/isp-material-lines'

// Fixtures sintéticas exclusivamente. Sin dotenv, red, BD, sesiones ni secretos.
const realFetch = globalThis.fetch
let blockedFetches = 0
const forbiddenFetch = (async () => { blockedFetches++; throw Error('OFFLINE_NETWORK_FORBIDDEN') }) as typeof fetch
globalThis.fetch = forbiddenFetch
test.after(() => { globalThis.fetch = realFetch; assert.equal(blockedFetches, 0) })
const original = (Module as any)._load
let probe: typeof import('../../lib/area1/isp-advanced-probe')
try {
  ;(Module as any)._load = function (id: string, parent: unknown, main: boolean) {
    return id === 'server-only' ? {} : original.call(this, id, parent, main)
  }
  probe = require('../../lib/area1/isp-advanced-probe')
} finally { (Module as any)._load = original }
const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  DATABASE_URL: 'postgresql://io_staging_finanzas:fixture@127.0.0.1:1/io_staging_finanzas',
  ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '1', RENTABILIDAD_STAGING_CRON_SECRET: 'fixture',
  ISPGESTION_ADVANCED_USER: 'fixture', ISPGESTION_ADVANCED_PASSWORD: 'fixture',
  ISPGESTION_CF_ACCESS_CLIENT_ID: 'fixture', ISPGESTION_CF_ACCESS_CLIENT_SECRET: 'fixture' }
const line = (patch: Record<string, unknown> = {}) => ({ descripcion: 'Switch sintético', codigo: '000017-X',
  categoria: 'PRIVATE_CATEGORY', es_servicio: 0, cantidad: '2.000000', precio: '100,120000',
  importe_remesar: '242.2904', impuesto: 'PRIVATE_TAX', iva: 'PRIVATE_VAT', ...patch })
const row = (patch: Record<string, unknown> = {}) => ({ factura: 'INST26/105', fecha: '2026-08-03',
  base_imponible: '1300.000000', base_imponible_operacion: '1300,00',
  lineas_facturas: Array.from({ length: 13 }, (_, i) => line({ codigo: `0000${i}-REF`,
    ...(i < 11 ? { descripcion_ampliacion: 'PRIVATE_EXTENSION' } : {}) })), ...patch })
const request = (query = '', headers: Record<string, string> = {}) => new Request(
  'https://fixture.invalid/api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=material-lineas&operacion=facturas_avanzadas&objetivo=1' + query,
  { headers: { authorization: 'Bearer fixture', ...headers } })
const no = async () => { throw Error('UNEXPECTED_PROVIDER') }
const readResult = (r: Record<string, unknown> = row()) => ({ records: [r], receivedRecords: 1, responseBytes: 4000 })
const invalid = (code: string) => (error: unknown) => {
  assert.ok(error instanceof IspMaterialLinesError)
  assert.equal(error.code, code)
  assert.equal(error.message, code)
  assert.deepEqual(JSON.parse(JSON.stringify(error)), { code })
  return true
}

test('13 líneas: contrato exacto allowlist, lexemas intactos y coste pendiente', () => {
  const input = row({ cliente: 'PRIVATE_CLIENT', email: 'PRIVATE_EMAIL', password_app: 'PRIVATE_SECRET',
    total: 'PRIVATE_TOTAL', coste: 'PRIVATE_HEADER_COST' })
  const before = JSON.stringify(input)
  const result = projectIspMaterialLines(input)
  assert.deepEqual(Object.keys(result).sort(), ['schema', 'header', 'detailState', 'lines', 'costStatus'].sort())
  assert.equal(result.schema, ISP_MATERIAL_LINES_SCHEMA)
  assert.deepEqual(result.header, { number: 'INST26/105', date: '2026-08-03', baseText: '1300.000000' })
  assert.equal(result.detailState, 'PRESENT')
  assert.equal(result.lines.length, 13)
  assert.deepEqual(result.lines[0], { description: 'Switch sintético', reference: '00000-REF', quantityText: '2.000000',
    unitPriceText: '100,120000', importeRemesarText: '242.2904', priceCostText: null, priceCostBasis: 'UNKNOWN', source: 'ISP' })
  assert.equal(result.costStatus, 'PENDIENTE')
  assert.equal(JSON.stringify(input), before)
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.lines) && Object.isFrozen(result.lines[0]))
  const output = JSON.stringify(result)
  for (const forbidden of ['PRIVATE_', 'lineAmountText', 'impuesto', 'iva', 'categoria', 'es_servicio', 'descripcion_ampliacion',
    'cliente', 'email', 'password', 'raw', 'records', 'costCents', 'totalCost', 'margin']) assert.equal(output.includes(forbidden), false)
})

test('descripción y referencia conservan espacios/Unicode, nunca truncar/normalizar', () => {
  const p = projectIspMaterialLines(row({ lineas_facturas: [line({ descripcion: '  Cable é Ω  ', codigo: ' 000A-01 ' })] }))
  assert.equal(p.lines[0].description, '  Cable é Ω  ')
  assert.equal(p.lines[0].reference, ' 000A-01 ')
})

for (const value of [undefined, null]) test(`campos de línea ${String(value)} no se convierten en cero`, () => {
  const p = projectIspMaterialLines(row({ lineas_facturas: [{ descripcion: value, codigo: value, cantidad: value,
    precio: value, importe_remesar: value, precio_costo: value }] }))
  assert.deepEqual(p.lines[0], { description: null, reference: null, quantityText: null, unitPriceText: null,
    importeRemesarText: null, priceCostText: null, priceCostBasis: 'UNKNOWN', source: 'ISP' })
  assert.equal(p.costStatus, 'PENDIENTE')
})
test('ausencia total de campos mantiene incógnitas, no suma ni fabrica detalle', () => {
  const p = projectIspMaterialLines(row({ lineas_facturas: [{}] }))
  assert.equal(p.lines[0].quantityText, null)
  assert.equal(p.lines[0].priceCostText, null)
  assert.equal(p.costStatus, 'PENDIENTE')
})
for (const value of ['0.00', '-0,000000', '0.000001', '-13.240000']) test(`precio_costo=${value}: literal UNKNOWN y nunca coste completo`, () => {
  const p = projectIspMaterialLines(row({ lineas_facturas: [line({ cantidad: '100', precio_costo: value,
    coste: 'DO_NOT_USE_ALIAS', total_linea: 'DO_NOT_USE_ALIAS' })] }))
  assert.equal(p.lines[0].priceCostText, value)
  assert.equal(p.lines[0].priceCostBasis, 'UNKNOWN')
  assert.equal(p.costStatus, 'PENDIENTE')
  assert.equal(Object.hasOwn(p.lines[0], 'lineAmountText'), false)
  assert.equal(JSON.stringify(p).includes('DO_NOT_USE_ALIAS'), false)
})
test('coste no se deduce de alias, impuestos ni cabecera', () => {
  const p = projectIspMaterialLines(row({ precio_costo: '0', coste: '0', lineas_facturas: [line({ coste: '0' })] }))
  assert.equal(p.lines[0].priceCostText, null)
})
for (const [value, state] of [[undefined, 'ABSENT'], [null, 'NULL'], [[], 'EMPTY']] as const) test(`detalle ${state}: incógnita explícita sin búsqueda heurística`, () => {
  const p = projectIspMaterialLines(row({ lineas_facturas: value, lineas: [line()], detalle: [line()], items: [line()] }))
  assert.equal(p.detailState, state)
  assert.deepEqual(p.lines, [])
  assert.equal(p.costStatus, 'PENDIENTE')
})
for (const value of [0, false, '{}', '[]', {}, { lines: [line()] }]) test('lineas_facturas rechaza shape no ARRAY ' + typeof value, () => {
  assert.throws(() => projectIspMaterialLines(row({ lineas_facturas: value })), invalid('MATERIAL_LINES_DETAIL_INVALID'))
})
for (const value of [null, undefined, [], 'PRIVATE_RAW', 1, Object.create({ factura: 'INST26/1' })]) test('raíz inválida nunca selecciona otra fila', () => {
  assert.throws(() => projectIspMaterialLines(value), invalid('MATERIAL_LINES_ROW_INVALID'))
})
for (const patch of [{ factura: null }, { factura: 'OTHER/1' }, { factura: 105 }, { factura: 'INST26/0' },
  { fecha: '03/08/2026' }, { fecha: '2026-02-30' }, { fecha: '2026-13-01' }, { fecha: null },
  { fecha: '2025-08-03' }, { base_imponible: null, base_imponible_operacion: null },
  { base_imponible: '1300.00', base_imponible_operacion: '1300.01' }, { base_imponible: 1300 },
  { base_imponible: '1e3' }, { base_imponible: '' }, { base_imponible: ' 1300.00' },
  { base_imponible: '1.300,00' }, { base_imponible: '1300.0000001' }]) test('cabecera inválida ' + Object.keys(patch).join(','), () => {
  assert.throws(() => projectIspMaterialLines(row(patch)), invalid('MATERIAL_LINES_HEADER_INVALID'))
})
test('fallback sólo entre las dos bases acreditadas, conserva el lexema y valida conflictos', () => {
  const p = projectIspMaterialLines(row({ base_imponible: undefined, base_imponible_operacion: '-13,240000' }))
  assert.equal(p.header.baseText, '-13,240000')
  assert.equal(projectIspMaterialLines(row({ base_imponible: '0.00', base_imponible_operacion: '-0,000000' })).header.baseText, '0.00')
  assert.throws(() => projectIspMaterialLines(row({ base_imponible: undefined, base_imponible_operacion: undefined,
    iva: '1300.00', total: '1300.00', importe_remesar: '1300.00', base: '1300.00' })), invalid('MATERIAL_LINES_HEADER_INVALID'))
})
for (const field of ['cantidad', 'precio', 'importe_remesar', 'precio_costo']) {
  for (const value of [0, 1.5, NaN, Infinity, true, {}, [], '', ' ', ' 1.00', '1.00 ', '1e3', '1,000.00',
    '1.000,00', '1.0000001', '+1', '01.00', '9999999999999', '<PRIVATE_RAW>', '1\n']) test(`decimal inválido ${field}/${String(value)}`, () => {
    assert.throws(() => projectIspMaterialLines(row({ lineas_facturas: [line({ [field]: value })] })), invalid('MATERIAL_LINES_LINE_INVALID'))
  })
}
for (const patch of [{ descripcion: '<PRIVATE_RAW>' }, { descripcion: 'PRIVATE\nRAW' }, { codigo: 17 },
  { descripcion: 'x'.repeat(limits.maxDescriptionLength + 1) }, { codigo: 'x'.repeat(limits.maxReferenceLength + 1) }]) test('texto inválido o largo se rechaza, nunca trunca', () => {
  assert.throws(() => projectIspMaterialLines(row({ lineas_facturas: [line(patch)] })), invalid('MATERIAL_LINES_LINE_INVALID'))
})
for (const value of [null, false, 1, 'PRIVATE_RAW', [], new Date(), Object.create({ descripcion: 'PRIVATE_RAW' })]) test('línea no JSON objeto rechazada atómicamente', () => {
  assert.throws(() => projectIspMaterialLines(row({ lineas_facturas: [line(), value] })), invalid('MATERIAL_LINES_LINE_INVALID'))
})
test('límite de 1000 líneas inclusivo, exceso rechazado y sin truncamiento', () => {
  assert.equal(projectIspMaterialLines(row({ lineas_facturas: Array.from({ length: limits.maxLines }, () => line()) })).lines.length, limits.maxLines)
  assert.throws(() => projectIspMaterialLines(row({ lineas_facturas: Array(limits.maxLines + 1).fill(line()) })), invalid('MATERIAL_LINES_LIMIT_EXCEEDED'))
  assert.throws(() => projectIspMaterialLines(row({ lineas_facturas: new Array(1) })), invalid('MATERIAL_LINES_LINE_INVALID'))
})
test('getters/toJSON no se ejecutan; ramas ajenas ignoradas sin inspección ni copia', () => {
  let calls = 0
  const bad = () => { calls++; throw Error('PRIVATE_RAW') }
  for (const [target, field, expected] of [[row(), 'fecha', 'MATERIAL_LINES_HEADER_INVALID'],
    [row(), 'lineas_facturas', 'MATERIAL_LINES_DETAIL_INVALID']] as const) {
    Object.defineProperty(target, field, { get: bad })
    assert.throws(() => projectIspMaterialLines(target), invalid(expected))
  }
  const l = line(); Object.defineProperty(l, 'precio', { get: bad })
  assert.throws(() => projectIspMaterialLines(row({ lineas_facturas: [l] })), invalid('MATERIAL_LINES_LINE_INVALID'))
  const ignored = row(); Object.defineProperty(ignored, 'cliente', { get: bad }); Object.defineProperty(ignored, 'toJSON', { value: bad })
  JSON.stringify(projectIspMaterialLines(ignored))
  assert.equal(calls, 0)
})
test('proxy no JSON saneado, nunca devuelve excepción ajena', () => {
  const evil = new Proxy({}, { getPrototypeOf() { throw Error('PRIVATE_RAW') } })
  assert.throws(() => projectIspMaterialLines(evil), invalid('MATERIAL_LINES_ROW_INVALID'))
})

for (let objetivo = 1; objetivo <= 15; objetivo++) test(`modo nuevo ordinal cerrado ${objetivo}: un callback pagina-minima y valores autorizados`, async () => {
  let calls = 0
  const req = new Request(request().url.replace('objetivo=1', `objetivo=${objetivo}`), request())
  const result = await probe.runIspAdvancedProbe(req, no, env, forbiddenFetch, no, no, async params => {
    calls++; assert.deepEqual(params, { objetivo, variante: 'pagina-minima' }); return readResult()
  })
  assert.equal(result.status, 200)
  assert.equal(calls, 1)
  const body = result.body as any
  assert.equal(body.modo, 'material-lineas')
  assert.equal(body.variante, 'pagina-minima')
  assert.equal(body.identidadVerificada, true)
  assert.equal(body.material.lines.length, 13)
  assert.equal(body.material.lines[0].description, 'Switch sintético')
  assert.equal(body.material.costStatus, 'PENDIENTE')
  assert.equal(body.escriturasISP + body.importaciones + body.recalculos, 0)
  assert.equal(body.cobertura, 'SOLO_OBJETIVO_MANIFIESTO_NO_TOTAL')
})
test('variante pagina-minima explícita también aceptada', async () => {
  const r = await probe.runIspAdvancedProbe(request('&variante=pagina-minima'), no, env, forbiddenFetch, no, no, async () => readResult())
  assert.equal(r.status, 200)
})
for (const query of ['&variante=pagina-original', '&variante=numero-minimo', '&variante=numero-cabecera', '&variante=pagina-json',
  '&variante=pagina-array', '&variante=pagina-solo-costo', '&variante=', '&pagina=0', '&pagina=1', '&periodo=2026-08', '&campos=material-v1',
  '&campos_detalle=*', '&campos_cabecera=*', '&filtrar=factura', '&valor_filtro=PRIVATE', '&simbolo_filtro==',
  '&numero=PRIVATE', '&id=1', '&cliente=1', '&url=https://other.invalid', '&objetivo=2']) test('query abierta rechazada ' + query, async () => {
  const r = await probe.runIspAdvancedProbe(request(query), no, env, forbiddenFetch, no, no, no)
  assert.equal(r.status, 400)
})
for (const value of ['0', '16', '-1', '1.0', '01', '1e0', '', 'NaN']) test('ordinal inválido ' + value, async () => {
  const r = await probe.runIspAdvancedProbe(new Request(request().url.replace('objetivo=1', `objetivo=${value}`), request()), no, env, forbiddenFetch, no, no, no)
  assert.equal(r.status, 400)
})
for (const patch of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_STAGING_SANDBOX: '0' },
  { ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '0' }, { DATABASE_URL: 'postgresql://other:fixture@127.0.0.1:1/other' }]) test('env guardado ' + Object.keys(patch)[0], async () => {
  const r = await probe.runIspAdvancedProbe(request(), no, { ...env, ...patch }, forbiddenFetch, no, no, no)
  assert.equal(r.status, 404)
})
for (const [headers, status] of [[{ authorization: 'Bearer wrong' }, 401], [{ authorization: '' }, 401], [{ cookie: 'existing' }, 403],
  [{ 'x-io-acting-session': 'existing' }, 403], [{ 'x-io-impersonation-context': 'existing' }, 403]] as const) test('Bearer/servicio guardado ' + Object.keys(headers)[0], async () => {
  const r = await probe.runIspAdvancedProbe(request('', headers), no, env, forbiddenFetch, no, no, no)
  assert.equal(r.status, status)
})
test('método/operación/ruta sin ampliar, no endpoints nuevos', async () => {
  for (const req of [new Request(request(), { method: 'POST' }),
    new Request(request().url.replace('facturas_avanzadas', 'clientes'), request()),
    new Request(request().url.replace('/api/cron/rentabilidad-daily', '/api/other'), request())]) {
    assert.equal((await probe.runIspAdvancedProbe(req, no, env, forbiddenFetch, no, no, no)).status, 400)
  }
})
test('lector obligatorio, sin bypass libro/compare/read', async () => {
  assert.equal((await probe.runIspAdvancedProbe(request(), no, env, forbiddenFetch, no, no)).status, 503)
})
test('pagina-solo-costo sólo en material-descubrimiento, nunca material-objetivo', () => {
  for (const [mode, status] of [['material-descubrimiento', null], ['material-objetivo', 400]] as const) {
    const req = new Request(request('&variante=pagina-solo-costo').url.replace('modo=material-lineas', `modo=${mode}`), request())
    const gate = probe.probeRequestGate(req, env)
    assert.equal(gate?.status ?? null, status)
  }
})
for (const patch of [{ records: [] }, { records: [row(), row()] }, { receivedRecords: 0 }, { receivedRecords: undefined },
  { responseBytes: undefined }, { responseBytes: 0 }, { responseBytes: 1.5 }, { responseBytes: 10 * 1024 * 1024 + 1 }]) test('resultado lector acotado, sin elegir otra fila ' + Object.keys(patch)[0], async () => {
  let calls = 0
  const r = await probe.runIspAdvancedProbe(request(), no, env, forbiddenFetch, no, no, async () => { calls++; return { ...readResult(), ...patch } })
  assert.equal(r.status, 502)
  assert.equal(calls, 1)
  assert.equal((r.body as any).codigo, 'MATERIAL_LINES_READ_FAILED')
  assert.equal(JSON.stringify(r.body).includes('Switch sintético'), false)
})
test('error callback identidad no produce fallback, evidencia raw ni otra selección', async () => {
  let calls = 0
  const r = await probe.runIspAdvancedProbe(request(), no, env, forbiddenFetch, no, no, async () => {
    calls++; throw Object.assign(Error('PRIVATE_RAW'), { records: [row()], responseEvidence: { raw: 'PRIVATE_RAW' } })
  })
  assert.equal(r.status, 502)
  assert.equal(calls, 1)
  assert.deepEqual(r.body, { codigo: 'MATERIAL_LINES_READ_FAILED', escriturasISP: 0, importaciones: 0, recalculos: 0 })
})
test('proyección inválida entrega sólo código, jamás cabecera/detalle parcial', async () => {
  const r = await probe.runIspAdvancedProbe(request(), no, env, forbiddenFetch, no, no, async () => readResult(row({ lineas_facturas: [line(), line({ precio: 'PRIVATE_RAW' })] })))
  assert.equal(r.status, 502)
  assert.deepEqual(r.body, { codigo: 'MATERIAL_LINES_LINE_INVALID', escriturasISP: 0, importaciones: 0, recalculos: 0 })
})

test('cliente→probe offline: identidad sintética sellada, sólo seleccionado y ningún fallback ante mismatch', async () => {
  const fixture = row()
  const digest = createHash('sha256').update(JSON.stringify([fixture.factura, fixture.fecha, '1300000000'])).digest('hex')
  const filename = path.resolve('lib/area1/isp-advanced-client.ts')
  const source = readFileSync(filename, 'utf8')
  // Sustitución sólo en memoria en el loader de test; no archivo/manifest/env nuevo.
  const synthetic = source.replace(/('INST26\/105','2026-08',3,')[a-f0-9]{64}/, '$1' + digest)
  assert.notEqual(synthetic, source)
  const fixtureModule = new (Module as any)(filename, module)
  fixtureModule.filename = filename
  fixtureModule.paths = (Module as any)._nodeModulePaths(path.dirname(filename))
  const previous = (Module as any)._load
  try {
    ;(Module as any)._load = function (id: string, parent: unknown, main: boolean) {
      return id === 'server-only' ? {} : previous.call(this, id, parent, main)
    }
    fixtureModule._compile(ts.transpileModule(synthetic, { compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, filename)
  } finally { (Module as any)._load = previous }
  let calls = 0
  let payload = [{ ...fixture, factura: 'INST26/999', lineas_facturas: [line({ descripcion: 'PRIVATE_OTHER_ROW' })] }, fixture]
  const client = fixtureModule.exports.createIspAdvancedClient({ env, fetch: async (input: unknown, init: RequestInit) => {
    calls++
    const url = new URL(String(input))
    assert.equal(url.searchParams.get('campos_cabecera'), 'factura,fecha,base_imponible,base_imponible_operacion')
    assert.equal(url.searchParams.get('pagina'), '3')
    assert.equal(url.searchParams.has('filtrar'), false)
    assert.equal(init.method, 'GET')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.body, undefined)
    return Response.json(payload)
  } })
  const run = () => probe.runIspAdvancedProbe(request(), no, env, forbiddenFetch, no, no, params => client.readMaterialTarget(params))
  const r = await run()
  assert.equal(r.status, 200)
  assert.equal((r.body as any).material.lines.length, 13)
  assert.equal(JSON.stringify(r.body).includes('PRIVATE_OTHER_ROW'), false)
  assert.equal(calls, 1)
  // Una fila alternativa con detalle válido nunca reemplaza al objetivo fallido.
  payload = [{ ...fixture, factura: 'INST26/999' }, { ...fixture, base_imponible: '1300.01' }]
  const mismatch = await run()
  assert.equal(mismatch.status, 502)
  assert.equal(calls, 2)
  assert.deepEqual(mismatch.body, { codigo: 'MATERIAL_LINES_READ_FAILED', escriturasISP: 0, importaciones: 0, recalculos: 0 })
  payload = [fixture, fixture]
  assert.equal((await run()).status, 502)
  assert.equal(calls, 3)
})
test('tenant y actor siguen antes del callback cerrado en la ruta existente', () => {
  const source = readFileSync(new URL('../../app/api/cron/rentabilidad-daily/route.ts', import.meta.url), 'utf8')
  assert.ok(source.indexOf("actor.rol!=='SUPER_ADMIN'") < source.indexOf('client.readMaterialTarget'))
  assert.ok(source.indexOf("tenant[0].db!=='io_staging_finanzas'") < source.indexOf('client.readMaterialTarget'))
  assert.match(source, /params=>client\.readMaterialTarget\(params\)/)
})
