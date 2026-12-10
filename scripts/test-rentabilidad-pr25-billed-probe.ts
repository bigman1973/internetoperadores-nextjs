import assert from 'node:assert/strict'
import test from 'node:test'
import Module from 'node:module'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  projectBilledLineInspection, IspBilledLinesError, ISP_BILLED_LINE_FIELDS,
  ISP_BILLED_HEADER_FIELDS, ISP_BILLED_PROBE_LIMITS,
} from '../lib/area1/isp-billed-lines-probe'

// Stub ONLY Next's server-only marker; real modules, but synthetic env/fetch.
const original = (Module as any)._load
let clientApi: typeof import('../lib/area1/isp-advanced-client')
let probeApi: typeof import('../lib/area1/isp-advanced-probe')
try {
  ;(Module as any)._load = function (id: string, parent: unknown, main: boolean) {
    return id === 'server-only' ? {} : original.call(this, id, parent, main)
  }
  clientApi = require('../lib/area1/isp-advanced-client')
  probeApi = require('../lib/area1/isp-advanced-probe')
} finally { (Module as any)._load = original }
const env = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  DATABASE_URL: 'postgresql://io_staging_finanzas:fixture@127.0.0.1:9/io_staging_finanzas',
  ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '1', ISPGESTION_ADVANCED_USER: 'fixture-user',
  ISPGESTION_ADVANCED_PASSWORD: 'fixture-password', ISPGESTION_CF_ACCESS_CLIENT_ID: 'fixture-id',
  ISPGESTION_CF_ACCESS_CLIENT_SECRET: 'fixture-access', RENTABILIDAD_STAGING_CRON_SECRET: 'fixture',
}
const request = (extra = '', headers: HeadersInit = {}) => new Request(
  'https://staging.fixture.invalid/api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=libro&operacion=facturas_avanzadas&pagina=0&periodo=2026-11&campos=billed-lines-v1' + extra,
  { headers: { authorization: 'Bearer fixture', ...headers } },
)
const forbidden = async () => { throw Error('NO_NETWORK_IMPORT_RECALC_DAILY_OR_SESSION') }
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const invoice = (extra: Record<string, unknown> = {}) => ({
  id: '000012', factura: 'AB26/010', fecha: '2026-11-05', base_imponible: '-10,00',
  base_imponible_operacion: '-10,00', clienteid: '000014', clientcode: '000014',
  lineas_facturas: [{ id_linea: '0001', id_contrato: '000123', cantidad: '2', precio: '-5,00', total_linea: '-10,00' }],
  ...extra,
})
const code = (expected: string) => (error: unknown) => error instanceof IspBilledLinesError && error.code === expected

test('closed business field lists and immutable limits', () => {
  assert.deepEqual(ISP_BILLED_LINE_FIELDS, ['id','id_linea','id_contrato','contrato','codigo','cantidad','precio','precio_producto','precio_unitario','descuento','total_descuento','descuento_total','base','base_imponible','total','total_linea','importe_remesar','iva','precio_costo'])
  assert.equal(ISP_BILLED_PROBE_LIMITS.records, 100)
  assert.equal(ISP_BILLED_PROBE_LIMITS.linesPerInvoice, 1000)
  assert.ok(Object.isFrozen(ISP_BILLED_LINE_FIELDS))
  assert.ok(Object.isFrozen(ISP_BILLED_HEADER_FIELDS))
})

test('abonos preserve signs, decimal strings, leading zeroes and all declared price/discount fields without inference', () => {
  const line = { id: '0009', id_linea: '0001', id_contrato: '000123', contrato: 123, codigo: 'PR-01',
    cantidad: '02.500', precio: '-10,50', precio_producto: '-4.2000', precio_unitario: '-1.00',
    descuento: '15', total_descuento: '0.00', descuento_total: -1.5, base: '-10,00',
    base_imponible: '-10.00', total: '-12.10', total_linea: '-12,10', importe_remesar: '-12.10',
    iva: '21', precio_costo: '0', descripcion: 'Abono servicio fibra noviembre 2026' }
  const result = projectBilledLineInspection([invoice({ lineas_facturas: [line] })])
  assert.deepEqual(result.billedInvoices[0].lineas_facturas, [line])
  assert.deepEqual(result.billedInvoices[0].cabecera, { id: '000012', factura: 'AB26/010', fecha: '2026-11-05', base_imponible: '-10,00', base_imponible_operacion: '-10,00', clienteid: '000014', clientcode: '000014' })
  assert.equal(result.semanticaImportes, 'LITERAL_NO_INFERIDA')
  assert.equal(JSON.stringify(result).includes('netIncome'), false)
})

test('Workspace conserva su descripción económica y 45 licencias sin copiar datos personales ni inferir neto', () => {
  const line = { codigo: '3981', cantidad: '45', precio: '8.10', descripcion: 'WORKSPACE OFICINAS – Cuota LICENCIA GOOGLE WORKSPACE INDIVIDUAL' }
  const result = projectBilledLineInspection([invoice({ lineas_facturas: [line] })])
  assert.deepEqual(result.billedInvoices[0].lineas_facturas, [line])
  assert.equal(result.semanticaImportes, 'LITERAL_NO_INFERIDA')
  assert.equal(JSON.stringify(result).includes('364.50'), false)
})

test('missing, null, empty and zero scalars remain distinguishable with no default values', () => {
  const result = projectBilledLineInspection([invoice({ lineas_facturas: [
    { id_linea: 1 }, { id_linea: 2, cantidad: null, precio: '' },
    { id_linea: 3, cantidad: '0', precio: 0, descuento: '0.000' },
  ] })])
  const lines = result.billedInvoices[0].lineas_facturas!
  assert.equal(Object.hasOwn(lines[0], 'cantidad'), false)
  assert.equal(lines[1].cantidad, null)
  assert.equal(lines[1].precio, '')
  assert.equal(lines[2].cantidad, '0')
  assert.equal(lines[2].precio, 0)
  assert.equal(lines[2].descuento, '0.000')
})

test('lineas_facturas absent/null/empty each has a distinct state and literal container', () => {
  const result = projectBilledLineInspection([{ id: 1 }, { id: 2, lineas_facturas: null }, { id: 3, lineas_facturas: [] }])
  assert.deepEqual(result.billedInvoices.map(row => row.estadoLineasFacturas), ['ABSENT', 'NULL', 'EMPTY'])
  assert.equal(Object.hasOwn(result.billedInvoices[0], 'lineas_facturas'), false)
  assert.equal(result.billedInvoices[1].lineas_facturas, null)
  assert.deepEqual(result.billedInvoices[2].lineas_facturas, [])
  assert.deepEqual(result.billedInvoices.map(row => row.lineasRecibidas), [null, null, 0])
  assert.equal(result.ausenciaDetalleAcreditada, false)
})

test('all lines beyond five, including the 1000th line and unknown field name, are inspected', () => {
  const lines = Array.from({ length: 1000 }, (_, index) => ({ id_linea: index + 1, cantidad: '2', precio: '3.50',
    ...(index === 999 ? { undocumented_contract_link: 'UNKNOWN_VALUE_NEVER_RETURN' } : {}) }))
  const result = projectBilledLineInspection([invoice({ lineas_facturas: lines })])
  assert.equal(result.billedInvoices[0].lineas_facturas!.length, 1000)
  assert.equal(result.billedInvoices[0].lineas_facturas![999].id_linea, 1000)
  assert.equal(result.billedInvoices[0].lineasRecibidas, 1000)
  assert.equal(result.billedInvoices[0].lineasDevueltas, 1000)
  assert.equal(result.billedInvoices[0].truncado, false)
  assert.ok(result.lineFields.includes('key_sha256_' + digest('undocumented_contract_link')))
  assert.equal(JSON.stringify(result).includes('UNKNOWN_VALUE'), false)
  assert.equal(JSON.stringify(result).includes('undocumented_contract_link'), false)
})

test('all 100 invoices retained, with no header names/CIF, bank, contact, credential or unknown values', () => {
  let rawCalls = 0
  const unknown = { toJSON() { rawCalls++; throw Error('RAW_SERIALIZATION') } }
  const result = projectBilledLineInspection(Array.from({ length: 100 }, (_, index) => invoice({
    id: index, nombrecompleto: 'PRIVATE_NAME', CIF: 'B12345678', email: 'private@example.invalid',
    password_app: 'PRIVATE_PASSWORD', banco: { iban: 'ES9121000418450200051332' }, raw: unknown,
    lineas_facturas: [{ id_linea: index, password: 'PRIVATE_PASSWORD', email: 'private@example.invalid',
      bank: unknown, 'PRIVATE_NAME@example.invalid': 'UNKNOWN_SECRET', hidden_contract: 'UNKNOWN_CONTRACT' }],
  })))
  assert.equal(result.billedInvoices.length, 100)
  const json = JSON.stringify(result)
  for (const text of ['PRIVATE_NAME', 'B12345678', 'private@example.invalid', 'PRIVATE_PASSWORD', 'ES9121000418450200051332', 'UNKNOWN_SECRET', 'UNKNOWN_CONTRACT', 'password', 'hidden_contract']) assert.equal(json.includes(text), false, text)
  assert.equal(rawCalls, 0)
  assert.ok(result.lineFields.includes('key_sha256_' + digest('hidden_contract')))
})

for (const text of [
  'Fibra contacto private@example.invalid', 'Servicio +34 612 345 678',
  'Servicio 912345678', 'Cuota IBAN ES91 2100 0418 4502 0005 1332',
  'Factura B12345678', 'Servicio 12345678Z', 'Servicio X1234567L',
  'Servicio +1 (202) 555-0199', 'Servicio 020 7946 0958',
  'Servicio Ana Pérez', 'Bearer PRIVATE_TOKEN', 'Servicio password PRIVATE_PASSWORD',
]) test('description PII/non-economic text is hash-only: ' + digest(text).slice(0, 10), () => {
  const result = projectBilledLineInspection([invoice({ lineas_facturas: [{ description: text, descripcion: text }] })])
  assert.deepEqual(result.billedInvoices[0].lineas_facturas, [{ description_hash: digest(text), descripcion_hash: digest(text) }])
  assert.equal(JSON.stringify(result).includes(text), false)
})

test('economic description stays literal and length 1000 is not cut', () => {
  const text = 'Servicio fibra '.repeat(60).padEnd(1000, ' ')
  assert.equal(text.length, 1000)
  const output = projectBilledLineInspection([invoice({ lineas_facturas: [{ descripcion: text, description: '' }] })])
  assert.equal(output.billedInvoices[0].lineas_facturas![0].descripcion, text)
  assert.equal(output.billedInvoices[0].lineas_facturas![0].description, '')
})

for (const length of [1001, 100000]) test('long description is full digest only, financial fields intact: ' + length, () => {
  const text = 'Servicio fibra PRIVATE_PERSON private@example.invalid '.repeat(length).slice(0, length)
  const result = projectBilledLineInspection([invoice({ lineas_facturas: [{ descripcion: text, cantidad: '45', precio: '8.10' }] })])
  assert.deepEqual(result.billedInvoices[0].lineas_facturas, [{ descripcion_hash: digest(text), cantidad: '45', precio: '8.10' }])
  assert.equal(result.truncado, false)
  assert.equal(result.billedInvoices[0].lineasRecibidas, 1)
  assert.equal(JSON.stringify(result).includes('PRIVATE_PERSON'), false)
})

for (const [name, value, error] of [
  ['page over limit', Array.from({ length: 101 }, () => invoice()), 'BILLED_PAGE_TOO_LARGE'],
  ['page not array', {}, 'BILLED_PAGE_INVALID'],
  ['row null', [null], 'BILLED_OBJECT_INVALID'],
  ['lines object', [invoice({ lineas_facturas: { 0: { id_linea: 1 } } })], 'BILLED_LINES_INVALID'],
  ['lines string', [invoice({ lineas_facturas: '[{"id_linea":1}]' })], 'BILLED_LINES_INVALID'],
  ['lines false', [invoice({ lineas_facturas: false })], 'BILLED_LINES_INVALID'],
  ['line null', [invoice({ lineas_facturas: [{ id_linea: 1 }, null] })], 'BILLED_OBJECT_INVALID'],
  ['line array', [invoice({ lineas_facturas: [[]] })], 'BILLED_OBJECT_INVALID'],
  ['lines over limit', [invoice({ lineas_facturas: Array.from({ length: 1001 }, () => ({ id: 1 })) })], 'BILLED_LINES_TOO_LARGE'],
  ['numeric malformed', [invoice({ lineas_facturas: [{ precio: 'credential@example.invalid' }] })], 'BILLED_FIELD_INVALID'],
  ['numeric nonfinite', [invoice({ lineas_facturas: [{ cantidad: Infinity }] })], 'BILLED_FIELD_INVALID'],
  ['scalar object', [invoice({ lineas_facturas: [{ precio: { secret: 'PRIVATE' } }] })], 'BILLED_FIELD_INVALID'],
] as const) test('bad shape atomically rejects: ' + name, () => {
  assert.throws(() => projectBilledLineInspection(value as any), code(error))
})

test('no getters/raw accessors, even unknown ones or after five valid lines', () => {
  let calls = 0
  const getter = () => { calls++; throw Error('PRIVATE_RAW_ERROR') }
  for (const target of ['header', 'line', 'unknown', 'array'] as const) {
    const lines: any[] = Array.from({ length: 7 }, (_, id) => ({ id_linea: id }))
    const row = invoice({ lineas_facturas: lines })
    if (target === 'header') Object.defineProperty(row, 'factura', { get: getter, enumerable: true })
    if (target === 'line') Object.defineProperty(lines[6], 'cantidad', { get: getter, enumerable: true })
    if (target === 'unknown') Object.defineProperty(lines[6], 'unknown_secret', { get: getter, enumerable: true })
    if (target === 'array') Object.defineProperty(lines, '6', { get: getter, enumerable: true })
    assert.throws(() => projectBilledLineInspection([row]), code('BILLED_ACCESSOR_NOT_ALLOWED'))
  }
  assert.equal(calls, 0)
})

test('sparse arrays, non-JSON prototype and oversized metadata fail without truncating', () => {
  assert.throws(() => projectBilledLineInspection([invoice({ lineas_facturas: Array(2) })]), code('BILLED_LINES_INVALID'))
  assert.throws(() => projectBilledLineInspection([Object.assign(new Date(), { id: 1 })] as any), code('BILLED_OBJECT_INVALID'))
  assert.throws(() => projectBilledLineInspection([invoice({ lineas_facturas: [Object.fromEntries(Array.from({ length: 257 }, (_, i) => ['unknown_' + i, 'PRIVATE']))] })]), code('BILLED_FIELDS_TOO_LARGE'))
})

test('catalog and output budgets reject the whole page instead of cutting safe lines/names', () => {
  const lines = Array.from({ length: 3 }, (_, line) => Object.fromEntries(Array.from({ length: 200 }, (_, key) => [`unknown_${line}_${key}`, 'PRIVATE'])))
  assert.throws(() => projectBilledLineInspection([invoice({ lineas_facturas: lines })]), code('BILLED_FIELDS_TOO_LARGE'))
  const description = 'Servicio fibra '.repeat(60).padEnd(1000, ' ')
  const rows = Array.from({ length: 11 }, () => invoice({ lineas_facturas: Array.from({ length: 1000 }, () => ({ descripcion: description })) }))
  assert.throws(() => projectBilledLineInspection(rows), code('BILLED_OUTPUT_TOO_LARGE'))
})

test('probe only calls book, returns all safe lines and no raw hash, imports/recalcs/ISP writes', async () => {
  let reads = 0
  const result = await probeApi.runIspAdvancedProbe(request(), forbidden, env, forbidden as typeof fetch, forbidden, async (operation, page) => {
    reads++
    assert.equal(operation, 'facturas_avanzadas')
    assert.deepEqual(page, { pagina: 0, periodo: '2026-11', campos: 'billed-lines-v1' })
    return { records: [invoice({ lineas_facturas: Array.from({ length: 9 }, (_, index) => ({ id_linea: index, precio: '2.00' })) })], receivedRecords: 1, envelope: 'ARRAY' }
  }, forbidden)
  assert.equal(reads, 1)
  assert.equal(result.status, 200)
  const body = result.body as any
  assert.equal(body.billedInvoices[0].lineas_facturas.length, 9)
  assert.equal(body.camposSolicitados, 'billed-lines-v1')
  assert.equal(body.huellaPagina, undefined)
  assert.equal(body.cobertura, 'PAGINA_NO_TOTAL')
  assert.equal(body.escriturasISP, 0); assert.equal(body.importaciones, 0); assert.equal(body.recalculos, 0)
})

for (const kind of ['late-invalid', 'truncated', 'raw-error', 'envelope'] as const) test('probe failure atomic, sanitized and no partial invoices: ' + kind, async () => {
  const result = await probeApi.runIspAdvancedProbe(request(), forbidden, env, forbidden as typeof fetch, undefined, async () => {
    if (kind === 'raw-error') throw Error('PRIVATE_CREDENTIAL_UPSTREAM')
    return { records: [invoice(), invoice({ lineas_facturas: kind === 'late-invalid' ? [{ precio: {} }] : [] })],
      receivedRecords: kind === 'truncated' ? 3 : 2, envelope: kind === 'envelope' ? 'PRIVATE_CREDENTIAL_UPSTREAM' : 'ARRAY' }
  })
  assert.equal(result.status, 502)
  assert.deepEqual(Object.keys(result.body).sort(), ['codigo', 'escriturasISP', 'importaciones', 'recalculos'].sort())
  assert.equal(JSON.stringify(result.body).includes('PRIVATE'), false)
})

test('probe missing reader and terminal empty page remain explicit', async () => {
  assert.equal((await probeApi.runIspAdvancedProbe(request(), forbidden, env, forbidden as typeof fetch)).status, 503)
  const result = await probeApi.runIspAdvancedProbe(request(), forbidden, env, forbidden as typeof fetch, undefined, async () => ({ records: [], receivedRecords: 0, envelope: 'TERMINAL_MESSAGE' }))
  assert.equal(result.status, 200)
  assert.deepEqual((result.body as any).billedInvoices, [])
  assert.equal((result.body as any).formato, 'TERMINAL_MESSAGE')
})

for (const patch of [
  { VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_STAGING_SANDBOX: '0' },
  { DATABASE_URL: 'postgresql://postgres:fixture@127.0.0.1:9/railway' }, { ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '0' },
]) test('staging isolation gate denies before any reader: ' + Object.keys(patch)[0], async () => {
  let reads = 0
  const denied = async () => { reads++; throw Error('NO_READER') }
  const result = await probeApi.runIspAdvancedProbe(request(), denied, { ...env, ...patch }, denied as typeof fetch, denied, denied, denied)
  assert.equal(result.status, 404); assert.equal(reads, 0)
  const client = clientApi.createIspAdvancedClient({ env: { ...env, ...patch }, fetch: denied as typeof fetch })
  await assert.rejects(client.readBookPage('facturas_avanzadas', { pagina: 0, periodo: '2026-11', campos: 'billed-lines-v1' }))
  assert.equal(reads, 0)
})

for (const [headers, status] of [
  [{ authorization: '' }, 401], [{ authorization: 'Bearer wrong' }, 401],
  [{ authorization: 'bearer fixture' }, 401], [{ authorization: 'Bearer fixtureX' }, 401],
  [{ cookie: 'fixture' }, 403], [{ 'x-io-acting-session': 'fixture' }, 403],
  [{ 'x-io-impersonation-context': 'fixture' }, 403],
] as const) test('exact service Bearer only, no session/cookie: ' + JSON.stringify(headers), async () => {
  let reads = 0
  const denied = async () => { reads++; throw Error('NO_READER') }
  assert.equal((await probeApi.runIspAdvancedProbe(request('', headers), denied, env, denied as typeof fetch, denied, denied)).status, status)
  assert.equal(reads, 0)
})

for (const extra of ['&campos_detalle=*','&campos_cabecera=id','&url=https://evil.invalid','&filtrar=id','&valor_filtro=1','&simbolo_filtro==','&id=1','&objetivo=1','&variante=pagina-minima','&campos=billed-lines-v1','&pagina=1','&periodo=2026-10']) test('gate no widening/duplicate params: ' + extra, () => {
  assert.equal(probeApi.probeRequestGate(request(extra), env)?.status, 400)
})
for (const mode of ['lectura','contraste','puente','familias','material-lineas','material-objetivo','material-descubrimiento']) test('preset forbidden in other mode: ' + mode, () => {
  const url = new URL(request().url); url.searchParams.set('modo', mode)
  assert.equal(probeApi.probeRequestGate(new Request(url, { headers: { authorization: 'Bearer fixture' } }), env)?.status, 400)
})

test('GET URL/params and transport headers stay closed; new preset only adds literal cabecera', async () => {
  let calls = 0
  const client = clientApi.createIspAdvancedClient({ env, fetch: (async (input, init) => {
    calls++
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://isp.internetpanel.net')
    assert.equal(url.pathname, '/api/facturas_avanzadas/')
    assert.deepEqual(Object.fromEntries(url.searchParams), { mostrar: '100', pagina: '0', orden: 'ASC', fecha_inicio: '2026-11-01', fecha_fin: '2026-11-30', campos_detalle: 'precio_costo', campos_cabecera: 'factura,fecha,base_imponible,base_imponible_operacion' })
    assert.equal(init?.method, 'GET'); assert.equal(init?.redirect, 'error'); assert.equal(init?.cache, 'no-store'); assert.equal(init?.credentials, 'omit'); assert.equal(init?.body, undefined)
    assert.deepEqual(init?.headers, { Authorization: 'Basic ' + Buffer.from('fixture-user:fixture-password').toString('base64'), 'CF-Access-Client-Id': 'fixture-id', 'CF-Access-Client-Secret': 'fixture-access', Accept: 'application/json', 'Cache-Control': 'no-store' })
    return Response.json([invoice()])
  }) as typeof fetch })
  const result = await client.readBookPage('facturas_avanzadas', { pagina: 0, periodo: '2026-11', campos: 'billed-lines-v1' })
  assert.equal(calls, 1); assert.equal(result.attempts, 1); assert.equal(result.truncated, false)
  assert.equal(JSON.stringify(result).includes('AB26/010'), false)
})

for (const failure of ['503', 'ECONNRESET'] as const) test('new preset has zero automatic retries: ' + failure, async () => {
  let calls = 0
  const client = clientApi.createIspAdvancedClient({ env, maxRetries: 2, retryDelayMs: 0, fetch: (async () => {
    calls++
    if (failure === '503') return new Response('PRIVATE_UPSTREAM', { status: 503 })
    throw Object.assign(new Error('PRIVATE_NETWORK'), { cause: { code: 'ECONNRESET' } })
  }) as typeof fetch })
  await assert.rejects(client.readBookPage('facturas_avanzadas', { pagina: 0, periodo: '2026-11', campos: 'billed-lines-v1' }))
  assert.equal(calls, 1)
})

test('existing presets keep URL fields/header behavior and automatic retry behavior', async () => {
  const urls: URL[] = []
  const client = clientApi.createIspAdvancedClient({ env, fetch: (async input => { urls.push(new URL(String(input))); return Response.json([invoice()]) }) as typeof fetch })
  for (const campos of [undefined, 'detalle-v1', 'material-v1'] as const) await client.readBookPage('facturas_avanzadas', { pagina: 0, periodo: '2026-11', ...(campos ? { campos } : {}) })
  assert.equal(urls[0].searchParams.get('campos_detalle'), null)
  assert.equal(urls[1].searchParams.get('campos_detalle'), 'id,id_factura,id_linea,contrato,id_contrato,conm_id,concepto,concepto_facturacion,descripcion,fecha_inicio,fecha_fin,periodo,unidades,cantidad,precio,precio_unitario,base_imponible,base,iva,total,total_linea,descuento')
  assert.equal(urls[2].searchParams.get('campos_detalle'), 'product_name,id_articulo,cantidad,precio_producto,total_linea,precio_costo,iva')
  for (const url of urls) assert.equal(url.searchParams.get('campos_cabecera'), null)
  let calls = 0
  const retry = clientApi.createIspAdvancedClient({ env, maxRetries: 1, retryDelayMs: 0, fetch: (async () => { calls++; return calls === 1 ? new Response('', { status: 503 }) : Response.json([invoice()]) }) as typeof fetch })
  const result = await retry.readBookPage('facturas_avanzadas', { pagina: 0, periodo: '2026-11', campos: 'material-v1' })
  assert.equal(calls, 2); assert.equal(result.attempts, 2)
})

for (const operation of ['clientes','contratos_todos'] as const) test('new preset not allowed for ' + operation, async () => {
  let calls = 0
  const client = clientApi.createIspAdvancedClient({ env, fetch: (async () => { calls++; throw Error('NO_FETCH') }) as typeof fetch })
  await assert.rejects(async () => client.readBookPage(operation, { pagina: 0, campos: 'billed-lines-v1' }))
  assert.equal(calls, 0)
  const url = new URL(request().url); url.searchParams.set('operacion', operation); url.searchParams.delete('periodo')
  assert.equal(probeApi.probeRequestGate(new Request(url, { headers: { authorization: 'Bearer fixture' } }), env)?.status, 400)
})
for (const page of [
  { pagina: 201, periodo: '2026-11', campos: 'billed-lines-v1' },
  { pagina: 0, periodo: '2025-11', campos: 'billed-lines-v1' },
  { pagina: 0, periodo: '2026-11', campos: 'billed-lines-v2' },
  { pagina: 0, periodo: '2026-11', campos: 'billed-lines-v1', campos_cabecera: '*' },
  { pagina: 0, periodo: '2026-11', campos: 'billed-lines-v1', query: { filtrar: 'id' } },
]) test('client refuses extra/invalid closed page options ' + JSON.stringify(page), async () => {
  let calls = 0
  const client = clientApi.createIspAdvancedClient({ env, fetch: (async () => { calls++; throw Error('NO_FETCH') }) as typeof fetch })
  await assert.rejects(async () => client.readBookPage('facturas_avanzadas', page as any))
  assert.equal(calls, 0)
})

test('static: pure projector no network/DB/auth/import/recalc; only the diagnostic path is reused', () => {
  const source = readFileSync('lib/area1/isp-billed-lines-probe.ts', 'utf8')
  assert.doesNotMatch(source, /\bfetch\s*\(|process\.env|DATABASE_URL|prisma|\$executeRaw|\$transaction|rentabilidad-daily|createIspAdvancedClient|syncIsp|recalculate/)
  assert.doesNotMatch(source, /\.slice\s*\(|Object\.entries\(row\)|JSON\.stringify\(records\)/)
  const probe = readFileSync('lib/area1/isp-advanced-probe.ts', 'utf8')
  const branch = probe.split("if(page.campos==='billed-lines-v1')")[1].split('const result=await book(operation,page)')[0]
  assert.doesNotMatch(branch, /session|cookie|fetch\(/)
})
