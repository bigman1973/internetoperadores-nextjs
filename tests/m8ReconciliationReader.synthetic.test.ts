import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import * as crypto from 'node:crypto'
import { Prisma } from '@prisma/client'
import * as matching from '../lib/finanzas/easy-collections-matching'
import * as proposals from '../lib/finanzas/reconciliation-proposals'
import * as amounts from '../lib/finanzas/reconciliation-core'
import * as receiptCore from '../lib/finanzas/remittance-payment-receipts-core'
import * as mapCore from '../lib/finanzas/area3-remittance-map-core'

// No singleton Prisma, .env, HTTP, auth, corporate DB, generation or B4 apply.
// Transpile the COMPLETE unmodified reader and seal adapter in memory. The
// matcher, amount conversion, seal, composition parser and G7 DB/core are real.
const local = createRequire(import.meta.url)
const { transformSync } = createRequire(local.resolve('tsx/package.json'))('esbuild')
type Row = Record<string, any>
type Query = { sql: string; text: string; values: any[] }
function sourceModule(file: string, dependencies: Row): Row {
  const module = { exports: {} }
  const code = transformSync(readFileSync(new URL(`../lib/finanzas/${file}.ts`, import.meta.url), 'utf8'), {
    loader: 'ts', format: 'cjs', platform: 'node', target: 'es2022',
  }).code
  new Function('require', 'module', 'exports', code)((name: string) => {
    assert.ok(Object.hasOwn(dependencies, name), `Import no autorizado: ${file}: ${name}`)
    return dependencies[name]
  }, module, module.exports)
  return module.exports
}
function reader(db: Row) {
  const deny = (operation: string): never => { throw Error(`OPERACION_PROHIBIDA:${operation}`) }
  const mutations = new Proxy({}, { get: (_target, name) => name === '__esModule' ? true : () => deny(String(name)) })
  const receiptDb = sourceModule('remittance-payment-receipts-db', {
    'node:crypto': { ...crypto, randomUUID: () => deny('randomUUID') }, '@prisma/client': { Prisma },
    '@/lib/prisma': { __esModule: true, default: db }, './remittance-payment-receipts-core': receiptCore,
    '@/lib/finanzas/finance-runtime-safety': mutations, '@/lib/finanzas/reconciliation-db': mutations,
    './b6-remesas-pure': mutations, './b6-remesas-db': mutations, './easy-auto-core': mutations,
  })
  const mapDb = sourceModule('area3-remittance-map-db', { '@prisma/client': { Prisma }, './area3-remittance-map-core': mapCore })
  return sourceModule('reconciliation-proposals-db', {
    crypto, '@prisma/client': { Prisma }, '@/lib/prisma': { __esModule: true, default: db },
    '@/lib/finanzas/reconciliation-core': amounts, './easy-collections-matching': matching,
    './remittance-payment-receipts-db': receiptDb, './remittance-payment-receipts-core': receiptCore,
    './area3-remittance-map-db': mapDb, '@/lib/finanzas/reconciliation-proposals': proposals,
    // Existing confirming authority is outside these two regressions. Never
    // substitute a fabricated positive candidate or run its wider census.
    './conciliar-confirming': mutations, '@/lib/finanzas/reconciliation-db': mutations,
  }).readPropuestasFacturaM8 as (id: string) => Promise<any>
}
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const P = '33333333-3333-4333-8333-333333333333'
const G = '44444444-4444-4444-8444-444444444444'
const uuid = (index: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`
function invoice(extra: Row = {}): Row {
  return { id: A, numero: 'FAC-A', cliente: 'Cliente A SL', fecha: '2026-10-01', vencimiento: null,
    totalDecimal: '100', documentoId: null, objetivo: null, asignado: '0', documentoActivo: null,
    facturaISPId: null, ispTotalDecimal: null, anulada: false, ...extra }
}
function bank(extra: Row = {}): Row {
  return { id: 'mov-a', fecha: '2026-11-01', concepto: 'FAC-A', referencia: null, infoAdicional: null,
    tercero: 'Cliente A SL', cuentaId: 'cuenta-sintetica', importeDecimal: '100', version: 7, utilizado: false,
    estado: 'SIN_DOCUMENTO', duplicado: false, activeLink: false, ...extra }
}
function stored(extra: Row = {}): Row {
  return { propuestaId: P, generacionId: G, movimientoId: 'mov-a', metodo: 'REMESA_UNION', fingerprint: 'a'.repeat(64),
    importeMovimientoCentimos: 10000,
    lineas: [{ tipo: 'DOCUMENTO', tipoDocumento: 'REMESA', sourceId: '19', importeCentimos: 10000 }],
    composicion: [{ facturaEmitidaId: A, importeCentimos: 6000 }, { facturaEmitidaId: B, importeCentimos: 4000 }], ...extra }
}
function evidence(row: Row, index: number): Row {
  return { facturaEmitidaId: row.id, facturaISPId: index + 1, facturaISPGestionId: 700 + index, remesaId: 19,
    identityAuditPresent: true, facturaEmitidaOrigenSistema: 'ISPGestion', facturaEmitidaRemoteId: String(700 + index),
    facturaEmitidaNumero: row.numero, facturaISPNumero: row.numero, facturaEmitidaSerie: null, facturaISPSerie: null,
    facturaEmitidaCliente: row.cliente, facturaISPCliente: row.cliente, facturaEmitidaCif: null, facturaISPCif: null }
}
const text = (row: Row) => [row.concepto, row.referencia ?? '', row.infoAdicional ?? ''].join('\n')
function assertRead(query: Query) {
  assert.match(query.sql, /^\s*SELECT\b/)
  assert.doesNotMatch(query.sql, /\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|FOR\s+(?:UPDATE|SHARE)|pg_advisory)\b/i)
  assert.match(query.sql, /\bLIMIT\s+(?:\?|\d+)/i)
}
function assertBankBoundary(query: Query, remittances: boolean) {
  assert.equal(query.values.at(-1), 201)
  const guards = query.sql.split('AND ((btrim')[0]
  for (const guard of ["='SIN_DOCUMENTO'", 'm.duplicado_de_id IS NULL', 'm.importe>0', 'm.fecha_operacion::date>=',
    'm.factura_id IS NULL', 'm.factura_emitida_id IS NULL', 'm.gasto_id IS NULL', 'm.nomina_id IS NULL',
    'm.entrega_a_cuenta_empleado_id IS NULL', 'NOT EXISTS (SELECT 1 FROM vinculos_movimiento_documento']) assert.ok(guards.includes(guard), guard)
  if (remittances) {
    assert.match(query.sql, /OR EXISTS\s*\(\s*SELECT 1 FROM modo_facil_propuestas_cobro p/)
    assert.match(query.sql, /p\.movimiento_id=m\.id/)
    assert.match(query.sql, /ORDER BY creada_at DESC,id DESC LIMIT 1/)
    assert.match(query.sql, /CASE WHEN jsonb_typeof\(p\.composicion\)='array'/)
    assert.match(query.sql, /entry->>'facturaEmitidaId'/)
  } else assert.doesNotMatch(query.sql, /modo_facil_|jsonb_array_elements/)
  assert.doesNotMatch(query.sql, /confirming_lineas/)
}
type Fixture = { invoices?: Row[]; banks?: Row[]; stored?: Row[]; sources?: Row[]; remittances?: boolean; remittanceMap?: boolean }
function fixture(options: Fixture = {}) {
  const invoices = options.invoices ?? [invoice()]
  const banks = options.banks ?? [bank()]
  const persisted = options.stored ?? []
  const available = { remittances: options.remittances ?? false, remittanceMap: options.remittanceMap ?? false, confirming: false }
  const sources = options.sources ?? invoices.map(evidence)
  const queries: Query[] = []
  let readOnly = false, transactions = 0
  let selected: Row
  const tx = new Proxy({
    $executeRaw: async (strings: TemplateStringsArray) => {
      assert.equal(strings.join(''), 'SET TRANSACTION READ ONLY')
      assert.equal(readOnly, false)
      readOnly = true
      return 0
    },
    $queryRaw: async (query: Query) => {
      assert.equal(readOnly, true, 'RO antes de cualquier lectura')
      queries.push(query)
      // The to_regclass-only availability read needs no LIMIT: it has one row.
      if (query.sql.includes('to_regclass')) {
        assert.equal(queries.length, 2)
        assert.doesNotMatch(query.sql, /\bFROM\b/)
        return [available]
      }
      assertRead(query)
      if (query.sql.includes('WHERE fe.id=') && /LIMIT 2\s*$/.test(query.sql)) {
        const rows = invoices.filter(row => row.id === query.values[0])
        selected = rows[0]
        return rows
      }
      if (query.sql.includes('FROM movimientos_bancarios m')) {
        assertBankBoundary(query, available.remittances)
        return banks.filter(row => {
          const eligible = !row.utilizado && row.estado === 'SIN_DOCUMENTO' && !row.duplicado && !row.activeLink
            && Number(row.importeDecimal) > 0 && row.fecha >= selected.fecha
            && !['factura_id', 'factura_emitida_id', 'gasto_id', 'nomina_id', 'entrega_a_cuenta_empleado_id'].some(key => row[key])
          const named = row.tercero === selected.cliente || text(row).includes(selected.cliente)
          const referenced = text(row).toUpperCase().includes(selected.numero.toUpperCase())
          const documented = available.remittances && persisted.some(proposal => proposal.generacionId === G && proposal.movimientoId === row.id
            && ['REMESA_UNION', 'REMESA_VENCIMIENTO', 'REMESA_RESIDUO'].includes(proposal.metodo)
            && Array.isArray(proposal.composicion) && proposal.composicion.some((entry: Row) => entry?.facturaEmitidaId?.toLowerCase() === selected.id))
          return eligible && (named || referenced || documented)
        }).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id.localeCompare(b.id)).slice(0, 201)
      }
      if (query.sql.includes('FROM modo_facil_propuestas_cobro p')) {
        assert.equal(available.remittances, true)
        assert.equal(query.values.at(-1), 201)
        assert.match(query.sql, /ORDER BY creada_at DESC,id DESC LIMIT 1/)
        assert.match(query.sql, /p\.movimiento_id IN/)
        return persisted.filter(row => row.generacionId === G && query.values.includes(row.movimientoId)).slice(0, 201)
      }
      if (query.sql.includes('identity_event')) {
        assert.equal(available.remittanceMap, true)
        const ids = query.values.slice(0, -1)
        assert.ok(ids.length <= 2000)
        assert.equal(query.values.at(-1), ids.length + 1)
        return sources.filter(row => ids.includes(row.facturaEmitidaId))
      }
      if (query.sql.includes('WHERE fe.id IN')) {
        const ids = query.values.slice(0, -1)
        assert.ok(ids.length <= 2000, 'missing documental acotado')
        assert.equal(query.values.at(-1), ids.length + 1)
        return invoices.filter(row => ids.includes(row.id))
      }
      if (query.sql.includes('ORDER BY fe.id LIMIT')) {
        assert.equal(query.values.at(-1), 201)
        const where = query.sql.split(') a ON TRUE')[1]
        assert.doesNotMatch(where, /fe\.(?:cliente|fecha|estado)|asignado|objetivo/)
        assert.match(where, /WHERE fe\.id=/)
        const texts = banks.slice(0, 200).map(row => proposals.normalizarReferenciaLiteral(text(row)))
        if (query.sql.includes('candidate_text')) {
          assert.match(query.sql, /COLLATE "C" ~ '\[\^ -~\]'/)
          assert.match(query.sql, /strpos\(candidate_text\.texto,translate\(normalize\(btrim\(fe\.num_factura/)
          assert.doesNotMatch(where, /upper\(normalize/)
          for (const candidate of texts) assert.ok(query.values.includes(candidate))
        }
        return invoices.filter(row => {
          if (row.id === selected.id) return true
          if (!query.sql.includes('candidate_text') || !row.numero?.trim()) return false
          const normalized = row.numero.normalize('NFKC').trim()
          return /[^ -~]/u.test(normalized) || texts.some(candidate => candidate.includes(normalized.toUpperCase()))
        }).slice(0, 201)
      }
      assert.fail(`Consulta DB inesperada: ${query.sql}`)
    },
  }, { get: (target, key) => {
    assert.ok(Object.hasOwn(target, key), `Modelo/operación DB prohibida: ${String(key)}`)
    return target[key as keyof typeof target]
  } })
  const db = { $transaction: async (fn: (transaction: unknown) => Promise<unknown>, settings: Row) => {
    assert.equal(++transactions, 1)
    assert.equal(settings.isolationLevel, Prisma.TransactionIsolationLevel.RepeatableRead)
    assert.equal(settings.maxWait, 10000)
    assert.equal(settings.timeout, 45000)
    return fn(tx)
  } }
  return { run: (id = A) => reader(db)(id), queries }
}
const remittanceFixture = (extra: Fixture = {}) => fixture({
  invoices: [invoice({ totalDecimal: '60' }), invoice({ id: B, numero: 'FAC-B', cliente: 'Cliente B SL', totalDecimal: '40' })],
  banks: [bank({ concepto: 'ABONO SEPA', tercero: null })], stored: [stored()], remittances: true, remittanceMap: true, ...extra,
})
const noHigh = (result: any) => assert.ok(result.propuestas.every((row: Row) => row.confianza !== 'ALTA'))

test('lector real: FAC-A 100 + FAC-B 50 de otro cliente no desaparece ni produce residual cero', async () => {
  const f = fixture({ invoices: [invoice(), invoice({ id: B, numero: 'FAC-B', cliente: 'Cliente B SL', totalDecimal: '50' })],
    banks: [bank({ concepto: 'FAC-A FAC-B' })] })
  const result = await f.run()
  assert.equal(result.propuestas.length, 1)
  assert.equal(result.propuestas[0].confianza, 'BAJA')
  assert.equal(result.propuestas[0].totalFacturasCentimos, 15000)
  assert.equal(result.propuestas[0].residualCentimos, -5000)
  assert.equal(result.propuestas[0].cierreExacto, false)
  assert.deepEqual(result.propuestas[0].facturaIds, [A, B])
  assert.equal(result.noEscrituras, true)
})
test('lector real: dos referencias del mismo cliente conservan cierre legítimo', async () => {
  const result = await fixture({ invoices: [invoice({ totalDecimal: '60' }), invoice({ id: B, numero: 'FAC-B', totalDecimal: '40' })],
    banks: [bank({ concepto: 'FAC-A FAC-B' })] }).run()
  assert.equal(result.propuestas[0].confianza, 'ALTA')
  assert.equal(result.propuestas[0].residualCentimos, 0)
  assert.deepEqual(result.propuestas[0].facturaIds, [A, B])
})
test('lector real: duplicados de cualquier cliente, incluso anulados o ya asignados, siguen siendo ambigüedad', async () => {
  for (const extra of [{}, { anulada: true }, { documentoId: P, documentoActivo: true, objetivo: 5000, asignado: '5000' }]) {
    const result = await fixture({ invoices: [invoice(), invoice({ id: B, cliente: 'Cliente B SL', totalDecimal: '50', ...extra })] }).run()
    assert.equal(result.propuestas[0].confianza, 'BAJA')
    assert.ok(result.propuestas[0].razones.includes('REFERENCIA_O_FACTURA_AMBIGUA'))
  }
})
test('lector real: referencias co-citadas por referencia/info adicional y NFKC no se ocultan', async () => {
  for (const field of ['referencia', 'infoAdicional']) {
    const result = await fixture({ invoices: [invoice(), invoice({ id: B, numero: '\ufeffＦＡＣ－Ｂ\u00a0', cliente: 'Cliente B SL', totalDecimal: '50' })],
      banks: [bank({ [field]: 'FAC-B' })] }).run()
    assert.equal(result.propuestas[0].totalFacturasCentimos, 15000)
    assert.equal(result.propuestas[0].confianza, 'BAJA')
  }
})
test('lector real: el prefiltro SQL no sustituye límites literales del matcher canónico', async () => {
  assert.deepEqual((await fixture({ banks: [bank({ concepto: 'XFAC-AZ', tercero: null })] }).run()).propuestas, [])
})
test('lector real: universo de facturas 201 lleva sentinel y falla cerrado aunque el subconjunto cierre', async () => {
  const result = await fixture({ invoices: [invoice(), ...Array.from({ length: 200 }, (_, index) => invoice({ id: uuid(index), numero: 'F' }))] }).run()
  assert.equal(result.lecturasTruncadas, true)
  assert.equal(result.propuestas[0].residualCentimos, 0)
  assert.equal(result.propuestas[0].confianza, 'BAJA')
  assert.ok(result.propuestas[0].razones.includes('LECTURA_TRUNCADA_NO_PRUEBA_UNICIDAD'))
})
test('lector real: movimientos 201 no usan el sentinel como candidato ni prueban unicidad', async () => {
  const result = await fixture({ banks: Array.from({ length: 201 }, (_, index) => bank({ id: `mov-${String(index).padStart(3, '0')}` })) }).run()
  assert.equal(result.lecturasTruncadas, true)
  assert.equal(result.propuestas.length, 200)
  assert.ok(!result.propuestas.some((row: Row) => row.movimientoId === 'mov-200'))
  noHigh(result)
})
test('lector real: ABONO SEPA sin nombre/número se descubre por JSON real latest y pasa sello/parser/G7 reales', async () => {
  const f = remittanceFixture()
  const result = await f.run()
  assert.equal(result.propuestas.length, 1)
  assert.equal(result.propuestas[0].metodo, 'REMESA')
  assert.equal(result.propuestas[0].confianza, 'ALTA')
  assert.equal(result.propuestas[0].residualCentimos, 0)
  assert.deepEqual(result.propuestas[0].facturaIds, [A, B])
  assert.ok(f.queries.some(query => query.sql.includes('identity_event')))
  assert.ok(f.queries.some(query => query.sql.includes('WHERE fe.id IN')))
})
test('lector real: remesa no validada o mapa ausente nunca ALTA y no consulta tabla ausente', async () => {
  const source = evidence(invoice(), 0)
  const unvalidated = await remittanceFixture({ sources: [{ ...source, identityAuditPresent: false }] }).run()
  assert.equal(unvalidated.propuestas[0].confianza, 'BAJA')
  const f = remittanceFixture({ remittanceMap: false })
  const missingMap = await f.run()
  assert.equal(missingMap.propuestas[0].confianza, 'BAJA')
  assert.ok(!f.queries.some(query => query.sql.includes('identity_event')))
})
test('lector real: composición/sello inválido, incompleto o FI ausente nunca ALTA', async () => {
  for (const proposal of [stored({ composicion: null }), stored({ composicion: {} }), stored({ composicion: [{ facturaEmitidaId: A, importeCentimos: 0 }] }),
    stored({ lineas: [{ tipo: 'DOCUMENTO', tipoDocumento: 'FACTURA_EMITIDA', sourceId: A, importeCentimos: 10000 }] })]) {
    const result = await remittanceFixture({ stored: [proposal], banks: [bank({ concepto: 'ABONO SEPA FAC-A', tercero: null })] }).run()
    noHigh(result)
    assert.ok(result.advertencias.includes('REMESA_SIN_COMPOSICION_SELLADA'))
  }
  const missing = await remittanceFixture({ invoices: [invoice({ totalDecimal: '60' })] }).run()
  noHigh(missing)
  assert.ok(missing.advertencias.includes('GRUPO_CON_FACTURA_AUSENTE'))
  const incomplete = await remittanceFixture({ stored: [stored({ composicion: [{ facturaEmitidaId: A, importeCentimos: 6000 }] })] }).run()
  assert.equal(incomplete.propuestas[0].confianza, 'BAJA')
  assert.equal(incomplete.propuestas[0].residualCentimos, 4000)
})
test('lector real: una remesa inválida coexistente no se oculta detrás de una composición válida', async () => {
  const invalid = stored({ propuestaId: uuid(99), lineas: [] })
  const result = await remittanceFixture({ stored: [stored(), invalid] }).run()
  assert.equal(result.propuestas[0].confianza, 'BAJA')
  assert.equal(result.propuestas[0].cierreExacto, false)
  assert.ok(result.advertencias.includes('REMESA_SIN_COMPOSICION_SELLADA'))
})
test('lector real: tablas opcionales ausentes y generación anterior no inventan propuestas', async () => {
  const f = fixture()
  assert.equal((await f.run()).propuestas[0].confianza, 'ALTA')
  assert.ok(!f.queries.some(query => /FROM modo_facil_|identity_event|FROM confirming_lineas/.test(query.sql)))
  assert.deepEqual((await remittanceFixture({ remittances: false }).run()).propuestas, [])
  assert.deepEqual((await remittanceFixture({ stored: [stored({ generacionId: B })] }).run()).propuestas, [])
})
test('lector real: ruta remesa no salta importe, fecha, uso, duplicado, asignación ni estado B4', async () => {
  for (const extra of [{ utilizado: true }, { fecha: '2026-09-30' }, { importeDecimal: '0' }, { importeDecimal: '-100' },
    { duplicado: true }, { activeLink: true }, { estado: 'JUSTIFICADO' }, { factura_id: 'isp' }, { factura_emitida_id: A },
    { gasto_id: 'gasto' }, { nomina_id: 'nomina' }, { entrega_a_cuenta_empleado_id: 'empleado' }]) {
    assert.deepEqual((await remittanceFixture({ banks: [bank({ concepto: 'ABONO SEPA', tercero: null, ...extra })] }).run()).propuestas, [], JSON.stringify(extra))
  }
})
test('lector real: universo almacenado 201 y unión documental >2000 fallan cerrado antes de G7/missing masivos', async () => {
  const truncated = await remittanceFixture({ stored: Array.from({ length: 201 }, (_, index) => stored({ propuestaId: uuid(index) })) }).run()
  assert.equal(truncated.lecturasTruncadas, true)
  noHigh(truncated)
  const composition = (from: number) => Array.from({ length: 1001 }, (_, index) => ({ facturaEmitidaId: uuid(from + index), importeCentimos: 1 }))
  const first = composition(1)
  first[0] = { facturaEmitidaId: A, importeCentimos: 1 }
  const f = remittanceFixture({ stored: [stored({ composicion: first }), stored({ propuestaId: uuid(0), composicion: composition(1002) })] })
  const result = await f.run()
  assert.equal(result.lecturasTruncadas, true)
  assert.ok(result.advertencias.includes('GRUPO_SUPERA_LIMITE_DOCUMENTAL'))
  assert.ok(!f.queries.some(query => query.sql.includes('identity_event') || query.sql.includes('WHERE fe.id IN')))
  noHigh(result)
})
test('lector real: límite documental 2000 admite lectura acotada y detecta fuente missing', async () => {
  const composition = [{ facturaEmitidaId: A, importeCentimos: 1 }, ...Array.from({ length: 1999 }, (_, index) => ({ facturaEmitidaId: uuid(index), importeCentimos: 1 }))]
  const f = remittanceFixture({ stored: [stored({ composicion: composition })] })
  const result = await f.run()
  const mapRead = f.queries.find(query => query.sql.includes('identity_event'))!
  assert.equal(mapRead.values.length, 2001)
  assert.equal(mapRead.values.at(-1), 2001)
  const missingRead = f.queries.find(query => query.sql.includes('WHERE fe.id IN'))!
  assert.equal(missingRead.values.length, 2000)
  noHigh(result)
})
test('lector real: validación inicial no abre DB y fuentes inválidas no se convierten en propuestas', async () => {
  await assert.rejects(fixture().run('no-uuid'), { code: 'VALIDATION_ERROR' })
  await assert.rejects(fixture({ invoices: [] }).run(), { code: 'FACTURA_NO_ENCONTRADA' })
  await assert.rejects(fixture({ invoices: [invoice({ totalDecimal: '100.001' })] }).run(), { code: 'FACTURA_REQUIERE_REVISION' })
})

// A finite private Unix-socket cluster, built from EMPTY initdb, never a service
// or an existing database. Fixture DDL/DML belongs only to this local test.
test('PostgreSQL local vacío: SQL real RO, co-citas, duplicados, latest/remesa, tablas ausentes y guardas', { timeout: 60000 }, async t => {
  const bin = '/usr/lib/postgresql/16/bin'
  if (!existsSync(`${bin}/initdb`) || process.getuid?.() === 0) {
    t.skip('initdb PostgreSQL 16 no disponible como usuario no-root; no se usa DB externa')
    return
  }
  const root = mkdtempSync(join(tmpdir(), 'm8-reader-pg-'))
  const data = join(root, 'data')
  const log = join(root, 'postgres.log')
  let started = false
  let client: any
  try {
    execFileSync(`${bin}/initdb`, ['-D', data, '--auth=trust', '--encoding=UTF8', '--no-locale', '--no-instructions'], { stdio: 'pipe', timeout: 15000 })
    execFileSync(`${bin}/pg_ctl`, ['-D', data, '-l', log, '-o', `-k ${root} -c listen_addresses= -p 5432 -F`, '-w', 'start'], { stdio: 'pipe', timeout: 15000 })
    started = true
    const { Client } = local('pg')
    client = new Client({ host: root, port: 5432, database: 'postgres', user: userInfo().username, password: '', connectionTimeoutMillis: 3000 })
    await client.connect()
    await client.query(`
      CREATE TYPE "TipoDocumentoConciliable" AS ENUM ('FACTURA_EMITIDA');
      CREATE TABLE facturas_emitidas (id text PRIMARY KEY,num_factura text,cliente text,fecha timestamp,fecha_vencimiento timestamp,total double precision,
        factura_isp_id integer,estado text,origen_sistema text,id_externo text,serie text,cif text);
      CREATE TABLE facturas (id integer PRIMARY KEY,total double precision,isp_gestion_id integer,remesa_id integer,numero_documento text,serie_factura text,nombre_completo text,nif_cif text);
      CREATE TABLE documentos_conciliables (id uuid PRIMARY KEY,factura_emitida_id text,tipo "TipoDocumentoConciliable",importe_objetivo_centimos integer,activo boolean,created_at timestamp);
      CREATE TABLE vinculos_movimiento_documento (documento_conciliable_id uuid,movimiento_id text,importe_centimos integer,activo boolean);
      CREATE TABLE movimientos_bancarios (id text PRIMARY KEY,fecha_operacion timestamp,concepto text,referencia text,info_adicional text,tercero text,cuenta_id text,importe double precision,
        duplicado_de_id text,factura_id text,factura_emitida_id text,gasto_id text,nomina_id text,entrega_a_cuenta_empleado_id text);
      CREATE TABLE estado_justificacion_movimientos (movimiento_id text PRIMARY KEY,version integer,estado text);
    `)
    let reads = 0, transactions = 0
    const db = { $transaction: async (fn: (tx: Row) => Promise<any>, settings: Row) => {
      assert.equal(settings.isolationLevel, 'RepeatableRead')
      transactions++
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
      try {
        return await fn(new Proxy({
          $executeRaw: async (strings: TemplateStringsArray) => {
            assert.equal(strings.join(''), 'SET TRANSACTION READ ONLY')
            await client.query('SET TRANSACTION READ ONLY')
            assert.equal((await client.query('SHOW transaction_read_only')).rows[0].transaction_read_only, 'on')
            assert.equal((await client.query('SHOW transaction_isolation')).rows[0].transaction_isolation, 'repeatable read')
            return 0
          },
          $queryRaw: async (query: Query) => {
            reads++
            if (!query.sql.includes('to_regclass')) assertRead(query)
            assert.doesNotMatch(query.sql, /FOR UPDATE|FOR SHARE|pg_advisory|\b(?:INSERT|DELETE)\b/)
            return (await client.query(query.text, query.values)).rows
          },
        }, { get: (target, key) => {
          assert.ok(Object.hasOwn(target, key), `Operación fuera de RO: ${String(key)}`)
          return target[key as keyof typeof target]
        } }))
      } finally { await client.query('ROLLBACK') }
    } }
    const run = reader(db)
    await assert.rejects(run(A), { code: 'FACTURA_NO_ENCONTRADA' })
    await client.query(`INSERT INTO facturas_emitidas(id,num_factura,cliente,fecha,total,estado) VALUES ($1,'FAC-A','Cliente A SL','2026-10-01',100,'EMITIDA'),($2,'FAC-B','Cliente B SL','2026-10-01',50,'EMITIDA')`, [A, B])
    await client.query(`INSERT INTO movimientos_bancarios(id,fecha_operacion,concepto,tercero,cuenta_id,importe) VALUES ('mov-a','2026-11-01','FAC-A FAC-B','Cliente A SL','cuenta-sintetica',100)`)
    const coCited = await run(A)
    assert.equal(coCited.propuestas[0].confianza, 'BAJA')
    assert.equal(coCited.propuestas[0].residualCentimos, -5000)
    await client.query(`UPDATE facturas_emitidas SET num_factura='FAß-B' WHERE id=$1`, [B])
    await client.query(`UPDATE movimientos_bancarios SET concepto='FAC-A FASS-B'`)
    const expandedUppercase = await run(A)
    assert.equal(expandedUppercase.propuestas[0].confianza, 'BAJA', 'SQL C y JS no deben ocultar una co-cita por expansión ß→SS')
    assert.equal(expandedUppercase.propuestas[0].residualCentimos, -5000)
    await client.query(`UPDATE movimientos_bancarios SET concepto='FAC-A FAC-B'`)
    await client.query(`UPDATE facturas_emitidas SET num_factura='FAC-A' WHERE id=$1`, [B])
    assert.ok((await run(A)).propuestas[0].razones.includes('REFERENCIA_O_FACTURA_AMBIGUA'))
    await client.query(`UPDATE facturas_emitidas SET num_factura='\ufeffＦＡＣ－Ｂ\u00a0' WHERE id=$1`, [B])
    assert.equal((await run(A)).propuestas[0].residualCentimos, -5000)
    // The SQL prefilter must discover compact/space references AND every
    // co-citation, including an unusable invoice belonging to another client.
    await client.query(`UPDATE facturas_emitidas SET num_factura='DRAX26/108' WHERE id=$1`, [A])
    await client.query(`UPDATE facturas_emitidas SET num_factura='DRAX26/109',estado='ANULADA' WHERE id=$1`, [B])
    for (const concept of ['DRAX26 /108', 'DRAX 26 / 108', 'Drax26108', 'DRAX26\u00a0/\u00a0108']) {
      await client.query(`UPDATE movimientos_bancarios SET concepto=$1,tercero='Cliente A SL',importe=100`, [concept])
      const normalized = await run(A)
      assert.equal(normalized.propuestas[0].confianza, 'ALTA', concept)
      assert.equal(normalized.propuestas[0].residualCentimos, 0)
    }
    await client.query(`UPDATE movimientos_bancarios SET concepto='DRAX26 /108 DRAX26109'`)
    const compactCoCited = await run(A)
    assert.equal(compactCoCited.propuestas[0].confianza, 'BAJA')
    assert.ok(compactCoCited.propuestas[0].razones.includes('FECHA_O_CAPACIDAD_NO_VERIFICABLE'))
    await client.query(`UPDATE facturas_emitidas SET num_factura='DRAX26108' WHERE id=$1`, [B])
    await client.query(`UPDATE movimientos_bancarios SET concepto='DRAX26 /108'`)
    assert.ok((await run(A)).propuestas[0].razones.includes('REFERENCIA_O_FACTURA_AMBIGUA'))
    await client.query(`UPDATE facturas_emitidas SET num_factura='FAC-B',estado='EMITIDA' WHERE id=$1`, [B])
    await client.query(`UPDATE movimientos_bancarios SET concepto='DRAX26/108',importe=100.05`)
    const residual = (await run(A)).propuestas[0]
    assert.equal(residual.confianza, 'BAJA')
    assert.equal(residual.residualCentimos, 5)
    assert.equal(residual.cierreExacto, false)
    assert.deepEqual(residual.diferencias, [])
    // Every ECMAScript whitespace accepted by the matcher must survive the SQL
    // discovery superset, especially FEFF (not a PostgreSQL POSIX space).
    await client.query(`UPDATE facturas_emitidas SET num_factura='FAC26/42',estado='EMITIDA' WHERE id=$1`, [B])
    for (const whitespace of [...' \t\n\r\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff']) {
      await client.query(`UPDATE movimientos_bancarios SET concepto=$1,importe=100`, [`DRAX26/108 FAC26${whitespace}/42`])
      const coCitation = (await run(A)).propuestas[0]
      assert.equal(coCitation.confianza, 'BAJA', `Co-cita Unicode ${whitespace.codePointAt(0)}`)
      assert.equal(coCitation.residualCentimos, -5000)
      assert.equal(coCitation.cierreExacto, false)
      assert.deepEqual(coCitation.facturaIds, [A, B])
      await client.query(`UPDATE movimientos_bancarios SET concepto=$1,tercero=NULL`, [`DRAX26${whitespace}/108`])
      const discovered = await run(A)
      assert.equal(discovered.propuestas.length, 1, `Discovery Unicode ${whitespace.codePointAt(0)}`)
      assert.equal(discovered.propuestas[0].cierreExacto, true)
      await client.query(`UPDATE movimientos_bancarios SET tercero='Cliente A SL'`)
    }
    await client.query(`UPDATE facturas_emitidas SET num_factura='FAC-B' WHERE id=$1`, [B])
    await client.query(`UPDATE facturas_emitidas SET num_factura='FAC-A' WHERE id=$1`, [A])
    await client.query(`
      CREATE TABLE modo_facil_generaciones_cobro (id uuid PRIMARY KEY,creada_at timestamp);
      CREATE TABLE modo_facil_propuestas_cobro (id uuid PRIMARY KEY,generacion_id uuid,movimiento_id text,metodo text,fingerprint text,importe_movimiento_centimos integer,lineas jsonb,composicion jsonb);
      CREATE TABLE identidad_factura_isp_eventos_b7 (id uuid PRIMARY KEY,factura_emitida_id text,factura_isp_id integer);
    `)
    await client.query(`INSERT INTO modo_facil_generaciones_cobro VALUES ($1,'2026-11-02')`, [G])
    const proposal = stored()
    await client.query(`INSERT INTO modo_facil_propuestas_cobro VALUES ($1,$2,'mov-a','REMESA_UNION',$3,10000,$4::jsonb,$5::jsonb)`, [P, G, proposal.fingerprint, JSON.stringify(proposal.lineas), JSON.stringify(proposal.composicion)])
    await client.query(`UPDATE movimientos_bancarios SET concepto='ABONO SEPA',tercero=NULL,importe=100`)
    for (const [index, id, number, name, total] of [[1, A, 'FAC-A', 'Cliente A SL', 60], [2, B, 'FAC-B', 'Cliente B SL', 40]] as const) {
      await client.query(`INSERT INTO facturas VALUES ($1,$2,$3,19,$4,NULL,$5,NULL)`, [index, total, 700 + index, number, name])
      await client.query(`UPDATE facturas_emitidas SET total=$1,num_factura=$2,factura_isp_id=$3,origen_sistema='ISPGestion',id_externo=$4 WHERE id=$5`, [total, number, index, String(700 + index), id])
      await client.query(`INSERT INTO identidad_factura_isp_eventos_b7 VALUES ($1,$2,$3)`, [uuid(index), id, index])
    }
    const remittance = await run(A)
    assert.equal(remittance.propuestas[0].confianza, 'ALTA')
    assert.equal(remittance.propuestas[0].metodo, 'REMESA')
    assert.deepEqual(remittance.propuestas[0].facturaIds, [A, B])
    for (const change of ["importe=0", "importe=-100", "fecha_operacion='2026-09-30'", "duplicado_de_id='otra'", "factura_id='asignada'", "factura_emitida_id='asignada'", "gasto_id='asignado'", "nomina_id='asignada'", "entrega_a_cuenta_empleado_id='asignada'"]) {
      await client.query('BEGIN')
      await client.query(`UPDATE movimientos_bancarios SET ${change}`)
      // The reader needs its own top-level transaction, so use committed fixture
      // changes, then restore exactly the changed base row for the next case.
      await client.query('COMMIT')
      assert.deepEqual((await run(A)).propuestas, [], change)
      await client.query(`UPDATE movimientos_bancarios SET importe=100,fecha_operacion='2026-11-01',duplicado_de_id=NULL,factura_id=NULL,factura_emitida_id=NULL,gasto_id=NULL,nomina_id=NULL,entrega_a_cuenta_empleado_id=NULL`)
    }
    await client.query(`INSERT INTO estado_justificacion_movimientos VALUES ('mov-a',2,'JUSTIFICADO')`)
    assert.deepEqual((await run(A)).propuestas, [])
    await client.query(`DELETE FROM estado_justificacion_movimientos; INSERT INTO vinculos_movimiento_documento(movimiento_id,importe_centimos,activo) VALUES ('mov-a',10000,true)`)
    assert.deepEqual((await run(A)).propuestas, [])
    await client.query(`DELETE FROM vinculos_movimiento_documento; DELETE FROM identidad_factura_isp_eventos_b7 WHERE factura_emitida_id='${B}'`)
    assert.equal((await run(A)).propuestas[0].confianza, 'BAJA')
    await client.query(`DROP TABLE identidad_factura_isp_eventos_b7`)
    assert.equal((await run(A)).propuestas[0].confianza, 'BAJA')
    await client.query(`UPDATE modo_facil_propuestas_cobro SET composicion='{}'::jsonb`)
    assert.deepEqual((await run(A)).propuestas, [])
    await client.query(`UPDATE modo_facil_propuestas_cobro SET composicion=$1::jsonb`, [JSON.stringify(proposal.composicion)])
    await client.query(`INSERT INTO modo_facil_generaciones_cobro VALUES ($1,'2026-11-03')`, [uuid(99)])
    assert.deepEqual((await run(A)).propuestas, [], 'no recuperar generación obsoleta')
    await client.query(`DROP TABLE modo_facil_propuestas_cobro; DROP TABLE modo_facil_generaciones_cobro`)
    assert.deepEqual((await run(A)).propuestas, [])
    t.diagnostic(`PostgreSQL 16 local: ${transactions} transacciones RepeatableRead/RO, ${reads} SELECT reales, socket privado sin TCP`)
  } catch (error) {
    t.diagnostic(`PG local raw: ${String(error)}\n${existsSync(log) ? readFileSync(log, 'utf8') : ''}`)
    throw error
  } finally {
    if (client) await client.end()
    if (started) execFileSync(`${bin}/pg_ctl`, ['-D', data, '-m', 'immediate', '-w', 'stop'], { stdio: 'pipe', timeout: 10000 })
    rmSync(root, { recursive: true, force: true })
  }
})
