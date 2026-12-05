import assert from 'node:assert/strict'
import test from 'node:test'
import Module from 'node:module'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { inspectMaterialDiscovery, inspectMaterialFilterBasis, materialDiscoveryName,
  ISP_MATERIAL_DISCOVERY_LIMITS as limits } from '../../lib/area1/isp-material-discovery'

const original = (Module as any)._load
let api: typeof import('../../lib/area1/isp-advanced-client')
let probe: typeof import('../../lib/area1/isp-advanced-probe')
try {
  ;(Module as any)._load = function (id: string, parent: unknown, main: boolean) {
    return id === 'server-only' ? {} : original.call(this, id, parent, main)
  }
  api = require('../../lib/area1/isp-advanced-client')
  probe = require('../../lib/area1/isp-advanced-probe')
} finally { (Module as any)._load = original }
const realFetch = globalThis.fetch
globalThis.fetch = (async () => { throw Error('OFFLINE_NETWORK_FORBIDDEN') }) as typeof fetch
test.after(() => { globalThis.fetch = realFetch })
const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  DATABASE_URL: 'postgresql://io_staging_finanzas:fixture@127.0.0.1:1/io_staging_finanzas',
  ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '1', ISPGESTION_ADVANCED_USER: 'fixture', ISPGESTION_ADVANCED_PASSWORD: 'fixture',
  ISPGESTION_CF_ACCESS_CLIENT_ID: 'fixture', ISPGESTION_CF_ACCESS_CLIENT_SECRET: 'fixture', RENTABILIDAD_STAGING_CRON_SECRET: 'fixture' }
const line = { product_name: 'PRIVATE_LINE_VALUE', cantidad: 2, precio_costo: '92.45', iva: '21' }
const req = (query = '', headers = {}) => new Request('https://fixture.invalid/api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=material-descubrimiento&operacion=facturas_avanzadas&objetivo=1' + query,
  { headers: { authorization: 'Bearer fixture', ...headers } })
const no = async () => { throw Error('UNEXPECTED_PROVIDER') }
const has = (s: ReturnType<typeof inspectMaterialDiscovery>, name: string) => s.campos.some(f => f.ruta.at(-1) === name)

test('598 escalares: catálogo técnico completo, no sólo siete campos ni hash de columnas útiles', () => {
  const row = Object.fromEntries(Array.from({ length: 594 }, (_, i) => [`campo_tecnico_${i}`, 'PRIVATE_COLUMN_VALUE']))
  Object.assign(row, { numero_operacion: '105', serie_facturacion: 'INST26', impuesto_repercutido: '91.73', detalle_serializado: 'not-json' })
  const s = inspectMaterialDiscovery(row)
  assert.equal(s.completo, true); assert.equal(s.campos.length, 598)
  for (const name of ['campo_tecnico_593', 'numero_operacion', 'serie_facturacion', 'impuesto_repercutido', 'detalle_serializado']) assert.ok(has(s, name))
  assert.equal(s.stringsCandidatos.length, 0)
  assert.equal(JSON.stringify(s).includes('PRIVATE_COLUMN_VALUE'), false)
  assert.equal(JSON.stringify(s).includes('91.73'), false)
})

for (const key of ['password_app', 'email', 'IBAN', 'banco', 'clienteid', 'nombrecompleto', 'nombre_comercial', 'direccion',
  'telefono', 'mobile', 'nif', 'account_number', 'contacto', 'observaciones', 'session', 'secret', 'token', 'firstName', 'username', '__proto__']) test('excluir nombre/descendientes sensibles ' + key, () => {
  assert.equal(materialDiscoveryName(key), null)
  const s = inspectMaterialDiscovery({ [key]: { detalle: JSON.stringify([line]) } })
  assert.equal(s.campos.length, 0); assert.equal(s.stringsCandidatos.length, 0)
  assert.equal(JSON.stringify(s).includes(key), false)
})
test('nombre arbitrario hasheado sin inspeccionar su valor; nombre técnico identificador en claro', () => {
  const s = inspectMaterialDiscovery({ 'PRIVATE PERSON': [line], fecha_facturacion: 'PRIVATE_DATE', product_name: 'PRIVATE_NAME' })
  assert.ok(has(s, 'key_sha256_' + createHash('sha256').update('PRIVATE PERSON').digest('hex')))
  assert.ok(has(s, 'fecha_facturacion')); assert.ok(has(s, 'product_name'))
  assert.equal(s.cobertura.objetosCandidatosLinea, 0)
  for (const text of ['PRIVATE PERSON', 'PRIVATE_DATE', 'PRIVATE_NAME', 'precio_costo']) assert.equal(JSON.stringify(s).includes('"' + text + '"'), false)
})
for (const encode of [(v: unknown) => JSON.stringify(v), (v: unknown) => JSON.stringify(JSON.stringify(v))]) test('JSON string y doble string: tipos/nombres/conteos sin valores, ni semántica aplicada', () => {
  const s = inspectMaterialDiscovery({ detalle_serializado: encode([line, { ...line, email: 'PRIVATE_PII' }]) })
  assert.equal(s.completo, true)
  const c = s.stringsCandidatos[0]
  assert.equal(c.formato, 'JSON'); assert.equal(c.estado, 'PARSED_TYPES_ONLY')
  assert.equal(c.objetosCandidatosLinea, 2)
  assert.ok(c.campos.some(f => f.ruta.join('.') === '[].precio_costo'))
  assert.ok(c.tokensMateriales.includes('precio_costo'))
  for (const v of ['PRIVATE_LINE_VALUE', 'PRIVATE_PII', '92.45', 'email']) assert.equal(JSON.stringify(s).includes(v), false)
  assert.equal(s.parserAdaptado, false); assert.equal(s.semanticaCosteAcreditada, false)
})
for (const text of ['<?xml version="1.0"?><lineas><linea><precio_costo>92.45</precio_costo></linea></lineas>',
  '<table onclick="PRIVATE_JS"><tr><td data-key="precio_costo">PRIVATE_PERSON</td></tr></table><script>PRIVATE_CODE</script>']) test('HTML/XML sólo tokenizado: sin DOM, atributos, entidades ni ejecución', () => {
  const s = inspectMaterialDiscovery({ detalle: text }), c = s.stringsCandidatos[0]
  assert.equal(c.estado, 'TOKENIZED_NOT_PARSED')
  assert.ok(c.tokensMateriales.includes('precio_costo'))
  for (const raw of ['PRIVATE_', '92.45', 'onclick', 'data-key']) assert.equal(JSON.stringify(s).includes(raw), false)
  assert.equal(c.objetosCandidatosLinea, 0)
})
const phpString = (s: string) => `s:${Buffer.byteLength(s)}:"${s}";`
test('PHP serialized validado sin unserialize, bytes Unicode y campos de línea', () => {
  const php = `a:1:{i:0;a:3:{${phpString('product_name')}${phpString('PRIVADO_é')}${phpString('cantidad')}i:2;${phpString('precio_costo')}${phpString('92.45')}}}`
  const s = inspectMaterialDiscovery({ detalles_pedido: php }), c = s.stringsCandidatos[0]
  assert.equal(c.estado, 'LEXED_TYPES_ONLY'); assert.equal(c.objetosCandidatosLinea, 1)
  assert.ok(c.tokensMateriales.includes('precio_costo'))
  assert.equal(JSON.stringify(s).includes('PRIVADO_'), false)
  assert.equal(JSON.stringify(s).includes('92.45'), false)
})
for (const text of ['O:4:"Evil":0:{}', 'a:1:{i:0;R:1;}', 'a:1:{s:3:"bad";s:99:"x";}', '{"cantidad":', '[(()=>{throw Error()})()]']) test('serializaciones inválidas/objetos/referencias/JS no ejecutados ' + text.slice(0, 4), () => {
  const s = inspectMaterialDiscovery({ detalle: text })
  assert.equal(s.stringsCandidatos[0].estado, 'INVALID_OR_UNSUPPORTED')
  assert.equal(s.completo, false)
})
test('PHP rama sensible opaca no revela nombres interiores', () => {
  const text = `a:1:{${phpString('email')}a:1:{${phpString('SECRET_FIELD')}${phpString('PRIVATE')}}}`
  const s = inspectMaterialDiscovery({ detalle: text })
  assert.equal(s.stringsCandidatos[0].estado, 'LEXED_TYPES_ONLY')
  assert.equal(JSON.stringify(s).includes('SECRET_FIELD'), false)
})
test('límites de bytes/candidatos/campos/trabajo explícitos; no falso catálogo completo', () => {
  const huge = inspectMaterialDiscovery({ detalle: '[' + ' '.repeat(limits.maxStringBytes) + ']' })
  assert.ok(huge.motivosIncompleto.includes('STRING_BYTES_LIMIT'))
  const many = inspectMaterialDiscovery(Object.fromEntries(Array.from({ length: limits.maxCandidates + 1 }, (_, i) => [`detalle_${i}`, '[]'])))
  assert.equal(many.stringsCandidatos.length, limits.maxCandidates)
  assert.ok(many.motivosIncompleto.includes('CANDIDATE_LIMIT'))
  const fields = inspectMaterialDiscovery(Object.fromEntries(Array.from({ length: limits.maxFields + 1 }, (_, i) => [`columna_${i}`, null])))
  assert.ok(fields.motivosIncompleto.includes('FIELD_LIMIT'))
  assert.ok(Buffer.byteLength(JSON.stringify(fields)) <= limits.maxOutputBytes)
})
test('getters/toJSON/ciclo/profundidad no ejecutados; no JSON recursivo infinito', () => {
  let calls = 0
  const value = Object.defineProperty({}, 'detalle', { enumerable: true, get() { calls++; throw Error() } })
  assert.ok(inspectMaterialDiscovery(value).motivosIncompleto.includes('ACCESSOR'))
  const cyclic: any = {}; cyclic.data = cyclic
  assert.ok(inspectMaterialDiscovery(cyclic).motivosIncompleto.includes('CYCLE'))
  assert.equal(calls, 0)
})
test('filtro compuesto sólo evidencia de forma, sin construir IDs ni habilitar encoding conjetural', () => {
  const s = inspectMaterialFilterBasis({ factura: 'INST26/105', numero_operacion: '105', serie_facturacion: 'INST26', id: 'CLIENT_ID' })
  assert.equal(s.composicionSerieBarraNumeroCoincide, true)
  assert.equal(s.filtroCompuestoHabilitado, false)
  assert.equal(s.idClienteNoEsIdFactura, true)
  assert.equal(JSON.stringify(s).includes('INST26'), false)
  assert.equal(inspectMaterialFilterBasis({ numero_operacion: 105, serie_facturacion: 'OTHER', factura: 'INST26/105' }).composicionSerieBarraNumeroCoincide, false)
})

for (const variant of ['pagina-original', 'pagina-minima', 'pagina-json', 'pagina-array'] as const) test('preset cerrado ' + variant, async () => {
  let calls = 0
  const client = api.createIspAdvancedClient({ env, fetch: (async input => {
    calls++; const u = new URL(String(input))
    assert.equal(u.searchParams.get('mostrar'), '100'); assert.equal(u.searchParams.get('pagina'), '3')
    assert.equal(u.searchParams.get('filtrar'), null)
    assert.equal(u.searchParams.get('fecha_inicio'), '2026-08-01')
    const expected = ['product_name', 'id_articulo', 'cantidad', 'precio_producto', 'total_linea', 'precio_costo', 'iva']
    if (variant === 'pagina-array') {
      assert.deepEqual(u.searchParams.getAll('campos_detalle[]'), expected)
      assert.deepEqual(u.searchParams.getAll('campos_cabecera[]'), api.ISP_MATERIAL_HEADER_FIELDS)
      assert.equal(u.searchParams.has('campos_detalle'), false)
    } else if (variant === 'pagina-json') {
      assert.deepEqual(JSON.parse(u.searchParams.get('campos_detalle')!), expected)
      assert.deepEqual(JSON.parse(u.searchParams.get('campos_cabecera')!), api.ISP_MATERIAL_HEADER_FIELDS)
    } else {
      assert.equal(u.searchParams.get('campos_detalle'), expected.join(','))
      assert.equal(u.searchParams.get('campos_cabecera'), variant === 'pagina-minima' ? api.ISP_MATERIAL_HEADER_FIELDS.join(',') : null)
    }
    return Response.json([])
  }) as typeof fetch })
  await assert.rejects(async () => client.readMaterialTarget({ objetivo: 1, variante: variant }))
  assert.equal(calls, 1)
  assert.equal(probe.probeRequestGate(req('&variante=' + variant), env), null)
  assert.equal(probe.probeRequestGate(req('&variante=' + variant + '&pagina=1'), env)?.status, 400)
})
for (const [body, phase, jsonKind, rows] of [[JSON.stringify('Unknown column f.factura in SQL PRIVATE_PERSON'), 'EXTRACT', 'STRING', null],
  ['<b>No se han encontrado registros para PRIVATE_PERSON</b>', 'JSON_PARSE', 'INVALID', null],
  ['[]', 'NUMBER_MATCH', 'ARRAY', 0], ['[{"factura":"OTHER"}]', 'NUMBER_MATCH', 'ARRAY', 1],
  ['[{"factura":"OTHER"},{"factura":"ANOTHER"}]', 'ROW_LIMIT', 'ARRAY', 2],
  ['[{"factura":"INST26/105","fecha":"PRIVATE_DATE","base_imponible":"PRIVATE_AMOUNT"}]', 'IDENTITY_MATCH', 'ARRAY', 1]] as const) test('evidencia segura error ' + phase + '/' + jsonKind, async () => {
  let calls = 0
  const client = api.createIspAdvancedClient({ env, fetch: (async () => { calls++; return new Response(body, { headers: { 'content-type': 'text/html' } }) }) as typeof fetch })
  await assert.rejects(async () => client.readMaterialTarget({ objetivo: 1, variante: 'numero-minimo' }), (error: unknown) => {
    assert.ok(error instanceof api.IspAdvancedError)
    const e = error.responseEvidence!
    assert.equal(e.jsonKind, jsonKind); assert.equal(e.materialTarget?.phase, phase)
    assert.equal(e.materialTarget?.extractedRows, rows)
    assert.equal(e.materialTarget?.identityChecked, phase === 'IDENTITY_MATCH')
    assert.equal(e.materialTarget?.identityMatch, phase === 'IDENTITY_MATCH' ? false : null)
    if (jsonKind === 'STRING') assert.equal(e.errorFlags?.unknownColumn, true)
    for (const value of ['PRIVATE_PERSON', 'PRIVATE_DATE', 'PRIVATE_AMOUNT', 'INST26/105', 'OTHER']) assert.equal(JSON.stringify(e).includes('"' + value + '"'), false)
    return true
  })
  assert.equal(calls, 1)
})
for (const query of ['&campos_detalle=*', '&campos_cabecera=*', '&filtrar=numero_operacion', '&valor_filtro=105', '&objetivo=2', '&variante=unknown', '&periodo=2026-08', '&campos=material-v1']) test('descubrimiento rechaza entrada libre ' + query, () => {
  assert.equal(probe.probeRequestGate(req(query), env)?.status, 400)
})
test('descubrimiento mantiene guardas de entorno/Bearer/sesión', () => {
  assert.equal(probe.probeRequestGate(req('', { cookie: 'session' }), env)?.status, 403)
  assert.equal(probe.probeRequestGate(req('', { authorization: 'Bearer wrong' }), env)?.status, 401)
  assert.equal(probe.probeRequestGate(req(), { ...env, VERCEL_ENV: 'production' })?.status, 404)
})
test('flujo cliente→endpoint sólo objetivo validado, catálogo nuevo sin repetir shape antiguo', async () => {
  const row = { factura: 'INST26/105', fecha: '2026-08-03', base_imponible: '100.00', numero_operacion: '105', serie_facturacion: 'INST26',
    detalle_serializado: JSON.stringify([line]), email: 'PRIVATE_PII' }
  const digest = createHash('sha256').update(JSON.stringify([row.factura, row.fecha, '100000000'])).digest('hex')
  const filename = path.resolve('lib/area1/isp-advanced-client.ts')
  const source = readFileSync(filename, 'utf8').replace(/('INST26\/105','2026-08',3,')[a-f0-9]{64}/, '$1' + digest)
  const fixtureModule = new (Module as any)(filename, module)
  fixtureModule.filename = filename; fixtureModule.paths = (Module as any)._nodeModulePaths(path.dirname(filename))
  const previous = (Module as any)._load
  try {
    ;(Module as any)._load = function (id: string, parent: unknown, main: boolean) { return id === 'server-only' ? {} : previous.call(this, id, parent, main) }
    fixtureModule._compile(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, filename)
  } finally { (Module as any)._load = previous }
  let calls = 0
  const client = fixtureModule.exports.createIspAdvancedClient({ env, fetch: async () => { calls++; return Response.json([{ factura: 'OTHER', detalle: [line] }, row]) } })
  const result = await probe.runIspAdvancedProbe(req(), no, env, no as typeof fetch, undefined, undefined, params => client.readMaterialTarget(params))
  assert.equal(result.status, 200); assert.equal(calls, 1)
  const body = result.body as any
  assert.equal(body.identidadVerificada, true)
  assert.equal(body.descubrimiento.campos.some((f: any) => f.ruta[0] === 'numero_operacion'), true)
  assert.equal(Object.hasOwn(body, 'shapes'), false)
  assert.equal(body.descubrimiento.stringsCandidatos[0].objetosCandidatosLinea, 1)
  for (const raw of ['PRIVATE_', 'INST26/105', '2026-08-03', digest, '100.00']) assert.equal(JSON.stringify(body).includes(raw), false)
  assert.equal(body.escriturasISP + body.importaciones + body.recalculos, 0)
})

test('dominio factura legible aunque tenga subcadena sensible; no abre sufijos PII', () => {
  for (const name of ['nombre_articulo', 'nombre_producto', 'nombre_servicio', 'bonificacion', 'nota_credito']) assert.equal(materialDiscoveryName(name), name)
  assert.equal(materialDiscoveryName('nombre_articulo_password'), null)
  assert.equal(materialDiscoveryName('nombre_producto_cliente'), null)
})
test('HTML SQL: flags seguros de columna/sintaxis/proyección y ningún mensaje/número/PII', async () => {
  const body = '<b>SQLSTATE Unknown column PRIVATE_COLUMN: syntax error campos_detalle factura PRIVATE_INVOICE base PRIVATE_AMOUNT</b>'
  const client = api.createIspAdvancedClient({ env, fetch: (async () => new Response(body, { headers: { 'content-type': 'text/html' } })) as typeof fetch })
  await assert.rejects(async () => client.readMaterialTarget({ objetivo: 1, variante: 'numero-cabecera' }), (error: unknown) => {
    assert.ok(error instanceof api.IspAdvancedError)
    assert.deepEqual(error.responseEvidence?.errorFlags, { emptyResult: false, sqlError: true, unknownColumn: true, querySyntax: true, projectionMention: true })
    assert.equal(JSON.stringify(error.responseEvidence).includes('PRIVATE_'), false)
    return true
  })
})
for (const variant of ['pagina-minima', 'pagina-json', 'pagina-array'] as const) test('preset nuevo cero retries ' + variant, async () => {
  let calls = 0
  const client = api.createIspAdvancedClient({ env, fetch: (async () => { calls++; return new Response('', { status: 503 }) }) as typeof fetch })
  await assert.rejects(async () => client.readMaterialTarget({ objetivo: 1, variante: variant }), /ISP_ADVANCED_HTTP_ERROR/)
  assert.equal(calls, 1)
})
test('HTML aperturas repetidas y JSON enorme: presupuesto/salida acotados y honestos', () => {
  const s = inspectMaterialDiscovery({ detalle: '<x'.repeat(30_000) })
  assert.equal(s.completo, false)
  assert.ok(s.motivosIncompleto.includes('WORK_LIMIT'))
  assert.ok(Buffer.byteLength(JSON.stringify(s)) <= limits.maxOutputBytes)
})

test('preset solo coste conserva cabecera mínima, literal precio_costo y cero retries', async () => {
  let calls = 0
  const client = api.createIspAdvancedClient({ env, fetch: (async input => {
    calls++; const u = new URL(String(input))
    assert.equal(u.searchParams.get('campos_detalle'), 'precio_costo')
    assert.equal(u.searchParams.get('campos_cabecera'), api.ISP_MATERIAL_HEADER_FIELDS.join(','))
    assert.equal(u.searchParams.get('mostrar'), '100'); assert.equal(u.searchParams.get('pagina'), '3')
    assert.equal(u.searchParams.get('filtrar'), null)
    return new Response('', { status: 503 })
  }) as typeof fetch })
  await assert.rejects(async () => client.readMaterialTarget({ objetivo: 1, variante: 'pagina-solo-costo' }), /ISP_ADVANCED_HTTP_ERROR/)
  assert.equal(calls, 1)
  assert.equal(probe.probeRequestGate(req('&variante=pagina-solo-costo'), env), null)
  assert.equal(probe.probeRequestGate(req('&variante=pagina-solo-costo&pagina=1'), env)?.status, 400)
})
