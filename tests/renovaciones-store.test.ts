import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as core from '../lib/renovaciones/core'
import * as inventory from '../lib/renovaciones/inventario'
import * as evidence from '../lib/renovaciones/evidence'
import * as zoom from '../lib/renovaciones/zoom'
import { leerFuentesRenovaciones, renovacionesProduccion, type RenovacionesQuery } from '../lib/renovaciones/store'

// Exclusivamente memoria: ninguna conexión, red, transporte ISP o DB real.
const ROOT = resolve(__dirname, '..')
const FECHA = '2026-12-24'
const PROD = { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', FINANCE_STAGING_SANDBOX: '0', DATABASE_URL: 'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/railway' }
const TABLES = ['contratos_servicio', 'clientes_web', 'area1_isp_contratos', 'area1_isp_clientes', 'rentabilidad_snapshots', 'rentabilidad_versiones', 'rentabilidad_lineas', 'facturas', 'facturas_emitidas']
type Kind = 'identity' | 'tables' | 'received' | 'native' | 'imported' | 'snapshot' | 'projection' | 'versions' | 'lines' | 'headers' | 'manual'
type Row = Record<string, any>
const identity = () => ({ db: 'railway', usr: 'postgres', ro: 'on' })
const contrato = (patch: Row = {}): Row => ({ contrato: '9001', cliente_clave: 'cliente-sintetico', cliente: 'Cliente ficticio', nif: 'B11111111', producto: 'Hosting licencia', concepto: 'Trimestral', venta: '10.00', inicio: '2027-01-01', fin: null, ...patch })
const linea = (patch: Row = {}): Row => ({ id: 'linea-sintetica', contrato: '9001', mes: '2027-01', importe: '10.00', numero: 'F-SYNTHETIC', fecha: '2027-01-02', cliente_clave: 'cliente-sintetico', nif: 'B11111111', periodStart: '2027-01-01', periodEnd: '2027-03-31', ...patch })
const manual = (patch: Row = {}): Row => ({ id: 'manual-sintetica', numero: 'M-SYNTHETIC', fecha: '2027-01-02', nif: 'B11111111', estado: 'EMITIDA', lineas: [{ contractCode: '9001', periodStart: '2027-01-01', periodEnd: '2027-03-31', importeBase: '10.00' }], ...patch })

function classify(sql: string): Kind {
  const s = sql.replace(/\s+/g, ' ').trim()
  assert.match(s, /^SELECT /, 'el doble sólo admite SELECT')
  assert.doesNotMatch(s, /;|\b(?:INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE|CREATE|CALL|COPY|GRANT|REVOKE)\b/i, 'sin SQL mutante ni múltiples sentencias')
  assert.doesNotMatch(s, /SELECT\s+(?:\w+\.)?\*/i, 'columnas seleccionadas explícitamente')
  assert.match(s, / LIMIT (?:1|10|500)(?: OFFSET \d+)?$/, 'LIMIT explícito y acotado')
  if (s === "SELECT current_database() AS db, current_user AS usr, current_setting('transaction_read_only') AS ro LIMIT 1") return 'identity'
  if (s === "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name=ANY($1::text[]) ORDER BY table_name LIMIT 10") return 'tables'
  if (s === "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name='facturas_recibidas' LIMIT 1") return 'received'
  const allowed: [Kind, RegExp, RegExp][] = [
    ['native', /^SELECT cs\.isp_gestion_contrato_id::text AS contrato,/, / FROM contratos_servicio cs LEFT JOIN clientes_web cw ON cw\.cliente_id_isp=cs\.cliente_id WHERE cs\.activo=true ORDER BY cs\.isp_gestion_contrato_id, cs\.id LIMIT 500 OFFSET \d+$/],
    ['imported', /^SELECT c\.isp_contrato_id::text AS contrato,/, / FROM area1_isp_contratos c LEFT JOIN area1_isp_clientes cl ON cl\.id=c\.isp_cliente_row_id LEFT JOIN clientes_web cw ON cw\.id=cl\.cliente_web_id WHERE c\.activo=true AND c\.presente_en_ultimo_fichero=true ORDER BY c\.isp_contrato_id,c\.id LIMIT 500 OFFSET \d+$/],
    ['snapshot', /^SELECT id,month,version FROM rentabilidad_snapshots /, / WHERE kind='PROYECCION' AND month <= \$1 ORDER BY month DESC,version DESC LIMIT 1$/],
    ['projection', /^SELECT c->>'contractCode' AS contrato,/, / FROM rentabilidad_snapshots s CROSS JOIN LATERAL jsonb_array_elements\(.+\) AS c WHERE s\.id=\$1 ORDER BY c->>'contractCode' LIMIT 500 OFFSET \d+$/],
    ['versions', /^SELECT contrato,periodicidad FROM \(SELECT DISTINCT ON\(stable_key\)/, / FROM rentabilidad_versiones WHERE kind='contract' ORDER BY stable_key,version DESC\) v ORDER BY stable_key LIMIT 500 OFFSET \d+$/],
    ['lines', /^SELECT l\.id,l\.codigo_contrato_isp AS contrato,/, / FROM rentabilidad_lineas l JOIN facturas f ON f\.id=l\.factura_isp_id LEFT JOIN clientes_web cw ON cw\.codigo=f\.codigo_cliente WHERE l\.codigo_contrato_isp=ANY\(\$1::text\[\]\) AND l\.mes_servicio >= \$2 AND l\.mes_servicio <= \$3 AND f\.situacion NOT IN \('ANULADA','RECHAZADA'\) ORDER BY l\.id LIMIT 500 OFFSET \d+$/],
    ['headers', /^SELECT f\.id::text AS id,f\.numero_documento AS numero,/, / FROM facturas f LEFT JOIN clientes_web cw ON cw\.codigo=f\.codigo_cliente WHERE f\.nif_cif=ANY\(\$1::text\[\]\) AND f\.fecha >= \$2::date AND f\.fecha <= \$3::date AND f\.situacion NOT IN \('ANULADA','RECHAZADA'\) ORDER BY f\.id LIMIT 500 OFFSET \d+$/],
    ['manual', /^SELECT id::text AS id,num_factura AS numero,/, / FROM facturas_emitidas WHERE cif=ANY\(\$1::text\[\]\) AND fecha >= \$2::date AND fecha <= \$3::date AND estado::text<>'ANULADA' ORDER BY id LIMIT 500 OFFSET \d+$/],
  ]
  const match = allowed.find(([, start, end]) => start.test(s) && end.test(s))
  assert.ok(match, `SQL fuera de allowlist: ${s}`)
  return match[0]
}
function queryDouble(options: { fecha?: string; identities?: Row[]; tables?: string[]; data?: Partial<Record<Kind, Row[]>>; page?: (kind: Kind, offset: number, args: unknown[]) => Row[] | undefined; failure?: { kind: Kind; offset?: number; error: Error } } = {}) {
  const calls: { kind: Kind; sql: string; args: unknown[]; offset: number }[] = []
  let verified = false
  const query: RenovacionesQuery = async (sql, args = []) => {
    const kind = classify(sql), offset = Number(/ OFFSET (\d+)\s*$/.exec(sql)?.[1] ?? 0)
    if (kind !== 'identity') assert.equal(verified, true, 'identidad DB/usr/read-only antes de cualquier otra consulta')
    else assert.equal(calls.length, 0, 'identity es la primera consulta y no se repite')
    calls.push({ kind, sql, args, offset })
    if (options.failure?.kind === kind && (options.failure.offset ?? 0) === offset) throw options.failure.error
    if (kind === 'identity') {
      const rows = options.identities ?? [identity()]
      verified = rows.length === 1 && rows[0].db === 'railway' && rows[0].usr === 'postgres' && rows[0].ro === 'on'
      return rows
    }
    if (kind === 'tables') {
      assert.deepEqual(JSON.parse(JSON.stringify(args)), [TABLES])
      return (options.tables ?? TABLES).map(table_name => ({ table_name }))
    }
    if (kind === 'received') { assert.deepEqual(args, []); return [] }
    if (kind === 'snapshot') assert.deepEqual(JSON.parse(JSON.stringify(args)), [(options.fecha ?? FECHA).slice(0, 7)])
    if (kind === 'projection') assert.deepEqual(args, ['projection-synthetic'])
    if (kind === 'lines') {
      assert.ok(Array.isArray(args[0]) && (args[0] as string[]).includes('9001'))
      assert.deepEqual(JSON.parse(JSON.stringify(args.slice(1))), [core.sumarMeses(options.fecha ?? FECHA, -12).slice(0, 7), core.sumarMeses(options.fecha ?? FECHA, 2).slice(0, 7)])
    }
    if (kind === 'headers' || kind === 'manual') assert.deepEqual(JSON.parse(JSON.stringify(args.slice(1))), [core.sumarMeses(options.fecha ?? FECHA, -12), core.sumarMeses(options.fecha ?? FECHA, 2)])
    const custom = options.page?.(kind, offset, args)
    if (custom !== undefined) return custom
    const defaults: Partial<Record<Kind, Row[]>> = { native: [contrato()] }
    return (options.data?.[kind] ?? defaults[kind] ?? []).slice(offset, offset + (kind === 'snapshot' ? 1 : 500))
  }
  return { query, calls }
}
function nativeWrapper(env: Record<string, string | undefined>, prisma: any) {
  const rel = 'lib/renovaciones/store.ts', module = { exports: {} as any }
  const compiled = ts.transpileModule(readFileSync(resolve(ROOT, rel), 'utf8'), { fileName: rel, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  runInNewContext(compiled.outputText, {
    module, exports: module.exports, process: { env: { ...env } }, URL, Date, Error,
    require(name: string) {
      const allowed: Record<string, unknown> = { './core': core, './inventario': inventory, './evidence': evidence, './zoom': zoom, '../prisma': { prisma } }
      assert.ok(Object.hasOwn(allowed, name), `require fuera de allowlist: ${name}`)
      return allowed[name]
    },
    fetch() { throw Error('RED_PROHIBIDA') },
  }, { filename: resolve(ROOT, rel) })
  return module.exports as { leerRenovaciones(): Promise<core.RenovacionesDTO> }
}

test('allowlist del doble rechaza SQL mutante, SELECT *, ausencia de LIMIT y tablas no autorizadas', async () => {
  for (const sql of ['UPDATE contratos_servicio SET activo=false LIMIT 1', 'SELECT * FROM contratos_servicio LIMIT 500', 'SELECT id FROM contratos_servicio', 'SELECT password FROM usuarios_admin LIMIT 1', 'SELECT 1 LIMIT 1; DROP TABLE facturas']) {
    const q = queryDouble()
    await assert.rejects(q.query(sql))
    assert.equal(q.calls.length, 0)
  }
})
test('Production exige main, transporte Railway e identidad exactos; staging y previews cerrados', () => {
  assert.equal(renovacionesProduccion(PROD), true)
  for (const env of [{}, { ...PROD, VERCEL_ENV: 'preview' }, { ...PROD, VERCEL_ENV: undefined }, { ...PROD, VERCEL_TARGET_ENV: 'preview' }, { ...PROD, VERCEL_GIT_COMMIT_REF: undefined }, { ...PROD, VERCEL_GIT_COMMIT_REF: 'staging' }, { ...PROD, FINANCE_STAGING_SANDBOX: '1' }, { ...PROD, DATABASE_URL: undefined }, { ...PROD, DATABASE_URL: 'not-a-url' }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace('/railway', '/io_staging_finanzas') }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace('postgres:', 'io_staging_finanzas:') }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace('yamanote.proxy.rlwy.net', 'invalid.example') }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace(':34880/', ':5432/') }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace('postgresql:', 'https:') }]) assert.equal(renovacionesProduccion(env), false, JSON.stringify(env))
})
for (const [name, rows] of [
  ['DB incorrecta', [{ ...identity(), db: 'io_production' }]], ['usuario incorrecto', [{ ...identity(), usr: 'io_staging_finanzas' }]], ['read-only off', [{ ...identity(), ro: 'off' }]], ['read-only ausente', [{ db: identity().db, usr: identity().usr }]], ['sin identidad', []], ['identidad ambigua', [identity(), identity()]],
] as [string, Row[]][]) test(`identidad previa: ${name} aborta antes de discovery/datos`, async () => {
  const q = queryDouble({ identities: rows })
  await assert.rejects(leerFuentesRenovaciones(q.query, FECHA), /PRODUCTION_REQUERIDO/)
  assert.deepEqual(q.calls.map(c => c.kind), ['identity'])
})
test('fecha inválida aborta incluso antes de consultar identidad', async () => {
  const q = queryDouble()
  await assert.rejects(leerFuentesRenovaciones(q.query, '2026-02-30'), /FECHA_INVALIDA/)
  assert.equal(q.calls.length, 0)
})
for (const missing of ['contratos_servicio', 'clientes_web']) test(`sin ${missing} no se devuelve inventario parcial ni planificación sola`, async () => {
  const q = queryDouble({ tables: TABLES.filter(t => t !== missing) })
  await assert.rejects(leerFuentesRenovaciones(q.query, FECHA), /CONTRATOS_NO_DISPONIBLES/)
  assert.deepEqual(q.calls.map(c => c.kind), ['identity', 'tables'])
})
test('SELECT de fuentes completas verifica identidad, binding, DTO y evidencia explícita real', async () => {
  const q = queryDouble({ data: { lines: [linea()] } })
  const dto = await leerFuentesRenovaciones(q.query, FECHA)
  assert.equal(dto.version, 'M5_V1'); assert.equal(dto.soloLectura, true); assert.equal(dto.fecha, FECHA)
  assert.equal(dto.cobertura.completa, true)
  const aviso = dto.avisos.find(a => a.contrato === '9001' && a.fecha === '2027-01-01')
  assert.ok(aviso); assert.equal(aviso.estado, 'FACTURADO')
  assert.equal(q.calls[0].kind, 'identity'); assert.equal(q.calls[1].kind, 'tables')
})
for (const missing of ['rentabilidad_lineas', 'facturas', 'facturas_emitidas']) test(`cobertura sin ${missing}: nunca FACTURADO aunque haya otra evidencia suficiente`, async () => {
  const q = queryDouble({ tables: TABLES.filter(t => t !== missing), data: { lines: [linea()], manual: [manual()] } })
  const dto = await leerFuentesRenovaciones(q.query, FECHA)
  assert.equal(dto.cobertura.completa, false)
  assert.ok(dto.avisos.some(a => a.contrato === '9001'))
  assert.equal(dto.avisos.some(a => a.estado === 'FACTURADO'), false)
})
test('cabeceras sin código y detalle de periodo no cierran un aviso', async () => {
  const q = queryDouble({ data: { headers: [{ id: 'h', numero: 'F-H', fecha: '2027-01-02', nif: 'B11111111', cliente_clave: 'cliente-sintetico' }] } })
  const dto = await leerFuentesRenovaciones(q.query, FECHA)
  assert.equal(dto.avisos.find(a => a.contrato === '9001' && a.fecha === '2027-01-01')?.estado, 'REVISAR')
  assert.equal(dto.avisos.some(a => a.estado === 'FACTURADO'), false)
})
test('paginación 500: segunda página y ORDER BY, sin truncar 501 contratos', async () => {
  const rows = Array.from({ length: 501 }, (_, i) => contrato({ contrato: String(9001 + i) }))
  const q = queryDouble({ data: { native: rows } })
  const dto = await leerFuentesRenovaciones(q.query, FECHA)
  assert.deepEqual(q.calls.filter(c => c.kind === 'native').map(c => c.offset), [0, 500])
  assert.equal(dto.servicios.filter(s => s.contrato !== null && Number(s.contrato) >= 9001).length, 501)
})
for (const kind of ['native', 'imported', 'projection', 'versions', 'lines', 'headers', 'manual'] as Kind[]) test(`cap 50000 en ${kind}: aborta sin éxito parcial ni offset superior al cap`, async () => {
  const q = queryDouble({ data: { snapshot: [{ id: 'projection-synthetic', month: '2026-12', version: 1 }] }, page: (k) => k === kind ? Array.from({ length: 500 }, () => ({})) : undefined })
  await assert.rejects(leerFuentesRenovaciones(q.query, FECHA), /INVENTARIO_INCOMPLETO/)
  assert.deepEqual(q.calls.filter(c => c.kind === kind).map(c => c.offset), Array.from({ length: 100 }, (_, i) => i * 500))
  assert.equal(q.calls.at(-1)?.kind, kind)
})
for (const kind of ['identity', 'tables', 'native', 'imported', 'snapshot', 'projection', 'versions', 'lines', 'headers', 'manual', 'received'] as Kind[]) test(`fallo SQL ${kind} propaga exactamente el error original`, async () => {
  const error = Error(`SQL_SYNTHETIC_${kind}`)
  const q = queryDouble({ data: { snapshot: [{ id: 'projection-synthetic', month: '2026-12', version: 1 }] }, failure: { kind, error } })
  await assert.rejects(leerFuentesRenovaciones(q.query, FECHA), e => e === error)
  assert.equal(q.calls.at(-1)?.kind, kind)
})
test('fallo SQL después de una página de 500 no se convierte en éxito parcial', async () => {
  const error = Error('SQL_SECOND_PAGE')
  const q = queryDouble({ data: { native: Array.from({ length: 500 }, (_, i) => contrato({ contrato: String(9001 + i) })) }, failure: { kind: 'native', offset: 500, error } })
  await assert.rejects(leerFuentesRenovaciones(q.query, FECHA), e => e === error)
  assert.deepEqual(q.calls.filter(c => c.kind === 'native').map(c => c.offset), [0, 500])
})
test('parse JSON manual inválido hace cobertura falsa aun con línea ISP válida', async () => {
  const q = queryDouble({ data: { lines: [linea()], manual: [manual({ lineas: '{json-roto' })] } })
  const dto = await leerFuentesRenovaciones(q.query, FECHA)
  assert.equal(dto.cobertura.completa, false)
  assert.equal(dto.avisos.some(a => a.estado === 'FACTURADO'), false)
})
for (const invalid of [{}, 'null', '[', '"texto"']) test(`detalle manual no-array ${JSON.stringify(invalid)} cierra cobertura`, async () => {
  const q = queryDouble({ data: { manual: [manual({ lineas: invalid })] } })
  const dto = await leerFuentesRenovaciones(q.query, FECHA)
  assert.equal(dto.cobertura.completa, false)
})
test('línea ISP con fecha/mes inválidos invalida cobertura, no se ignora como fuente completa', async () => {
  for (const patch of [{ fecha: '2027-02-30' }, { mes: '2027-13' }]) {
    const dto = await leerFuentesRenovaciones(queryDouble({ data: { lines: [linea(patch)] } }).query, FECHA)
    assert.equal(dto.cobertura.completa, false)
    assert.equal(dto.avisos.some(a => a.estado === 'FACTURADO'), false)
  }
})
test('códigos manuales son exactos y no se extraen de descripción ni códigos contradictorios', () => {
  for (const line of [{ descripcion: 'Contrato 9001' }, { contractCode: '9001-X' }, { contractCode: '9001', codigoContratoIsp: '9002' }, { contractCode: '' }, { contractCode: ' 9001 ' }]) assert.deepEqual(evidence.evidenciaManualFactura(manual({ lineas: [line] })).evidencias, [])
  for (const contractCode of ['9001', '09001', 9001]) {
    const out = evidence.evidenciaManualFactura(manual({ lineas: [{ contractCode }] })).evidencias
    assert.equal(out.length, 1); assert.equal(out[0].contrato, String(contractCode))
  }
})
test('periodos manuales sólo explícitos, reales y ordenados; ningún periodo inventado desde fecha de factura', () => {
  assert.deepEqual(evidence.periodoExplicito({}), { periodoInicio: null, periodoFin: null, periodoValidado: false })
  assert.equal(evidence.periodoExplicito({ periodStart: '2027-01-01', periodEnd: '2027-03-31' }).periodoValidado, true)
  for (const line of [{}, { periodStart: '2027-01-01' }, { periodEnd: '2027-03-31' }, { periodStart: '2027-02-30', periodEnd: '2027-03-31' }, { periodStart: '2027-04-01', periodEnd: '2027-03-31' }, { periodStart: '2027-01-01', periodEnd: '2027-03-31', periodoValidado: false }, { periodStart: '2027-01-01', periodEnd: '2027-03-31', periodConflict: true }, { periodStart: '2027-01-01', periodEnd: '2027-03-31', periodoConflictivo: true }]) {
    const e = evidence.evidenciaManualFactura(manual({ lineas: [{ contractCode: '9001', ...line }] })).evidencias[0]
    assert.ok(e); assert.equal(e.periodoValidado, false)
    if (!('periodStart' in line)) assert.equal(e.periodoInicio, null)
    if (!('periodEnd' in line)) assert.equal(e.periodoFin, null)
  }
})
test('manual anulada/rechazada no produce evidencia ni suma importes', () => {
  for (const estado of ['ANULADA', 'RECHAZADA']) assert.deepEqual(evidence.evidenciaManualFactura(manual({ estado })), { evidencias: [], detalleInvalido: false })
})
test('leerRenovaciones runtime real bloquea entorno antes de importar/usar prisma', async () => {
  let accessed = 0
  const prisma = new Proxy({}, { get() { accessed++; throw Error('DB_NO_DEBE_TOCARSE') } })
  for (const env of [{}, { ...PROD, VERCEL_ENV: 'preview' }, { ...PROD, VERCEL_ENV: undefined }, { ...PROD, VERCEL_TARGET_ENV: 'preview' }, { ...PROD, VERCEL_GIT_COMMIT_REF: undefined }, { ...PROD, VERCEL_GIT_COMMIT_REF: 'staging' }, { ...PROD, FINANCE_STAGING_SANDBOX: '1' }, { ...PROD, DATABASE_URL: undefined }, { ...PROD, DATABASE_URL: 'not-a-url' }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace('/railway', '/io_staging_finanzas') }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace('postgres:', 'io_staging_finanzas:') }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace('yamanote.proxy.rlwy.net', 'invalid.example') }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace(':34880/', ':5432/') }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace('postgresql:', 'https:') }]) await assert.rejects(nativeWrapper(env, prisma).leerRenovaciones(), /PRODUCTION_REQUERIDO/)
  assert.equal(accessed, 0)
})
test('leerRenovaciones runtime real usa RepeatableRead y SET READ ONLY antes de SELECT identidad', async () => {
  const q = queryDouble({ fecha: core.fechaMadrid() }), events: string[] = []
  const prisma = { async $transaction(callback: any, options: unknown) {
    assert.deepEqual(JSON.parse(JSON.stringify(options)), { isolationLevel: 'RepeatableRead', timeout: 20000, maxWait: 5000 })
    events.push('transaction')
    return callback({ async $executeRawUnsafe(sql: string) { assert.equal(sql, 'SET TRANSACTION READ ONLY'); events.push('read-only'); return 0 }, async $queryRawUnsafe(sql: string, ...args: unknown[]) { assert.equal(events[1], 'read-only'); events.push('select'); return q.query(sql, args) } })
  } }
  const dto = await nativeWrapper(PROD, prisma).leerRenovaciones()
  assert.equal(dto.soloLectura, true)
  assert.deepEqual(events.slice(0, 3), ['transaction', 'read-only', 'select'])
  assert.equal(q.calls[0].kind, 'identity')
})
test('fallo al activar READ ONLY no abre ninguna consulta ni devuelve cifras', async () => {
  const error = Error('READ_ONLY_FAILED'); let selects = 0
  const prisma = { async $transaction(callback: any) { return callback({ async $executeRawUnsafe() { throw error }, async $queryRawUnsafe() { selects++; return [] } }) } }
  await assert.rejects(nativeWrapper(PROD, prisma).leerRenovaciones(), e => e === error)
  assert.equal(selects, 0)
})

for (const patch of [{ cliente_clave: 'otro-cliente', nif: 'B11111111' }, { cliente_clave: 'cliente-sintetico', nif: 'B22222222' }]) test(`identidad area1 conflictiva ${JSON.stringify(patch)} aborta sin fusionar contratos`, async () => {
  const q = queryDouble({ data: { imported: [contrato({ ...patch, periodicidad: 'Trimestral', descripcion: 'Hosting licencia' })] } })
  await assert.rejects(leerFuentesRenovaciones(q.query, FECHA), /CONTRATO_CLIENTE_CONFLICTO/)
  assert.equal(q.calls.at(-1)?.kind, 'imported')
})
test('identidad area1 equivalente normaliza NIF y no pierde clave nativa', async () => {
  const q = queryDouble({ data: { imported: [contrato({ cliente_clave: null, nif: 'b-11111111', periodicidad: 'Trimestral', descripcion: 'Hosting licencia' })] } })
  const dto = await leerFuentesRenovaciones(q.query, FECHA)
  assert.equal(dto.servicios.find(s => s.contrato === '9001')?.clienteClave, 'cliente-sintetico')
})
test('manual fecha de factura sin periodo nunca queda FACTURADO aunque tenga código/importe correctos', async () => {
  const q = queryDouble({ data: { manual: [manual({ lineas: [{ contractCode: '9001', importeBase: '10.00' }] })] } })
  const dto = await leerFuentesRenovaciones(q.query, FECHA)
  assert.equal(dto.avisos.some(a => a.estado === 'FACTURADO'), false)
  assert.equal(dto.avisos.find(a => a.contrato === '9001' && a.fecha === '2027-01-01')?.estado, 'REVISAR')
})
