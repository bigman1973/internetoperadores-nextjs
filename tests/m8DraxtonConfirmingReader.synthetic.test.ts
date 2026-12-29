/* M8: lector + C11 reales, fixtures sintéticos, PostgreSQL EMPTY por socket UNIX.
 * No singleton Prisma, .env, DSN, servicios externos, parser, importador ni B4 apply.
 */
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
import * as c11Core from '../lib/finanzas/confirming-liquidation-core'
import * as c11Candidates from '../lib/finanzas/confirming-liquidation-candidate-core'
import * as c9Core from '../lib/finanzas/conciliar-confirming-core'

type Row = Record<string, any>
type Query = { sql: string; text: string; values: any[] }
const local = createRequire(import.meta.url)
const { transformSync } = createRequire(local.resolve('tsx/package.json'))('esbuild')
const deny = (operation: string): never => { throw Error(`OPERACION_PROHIBIDA:${operation}`) }
const mutations = new Proxy({}, { get: (_target, name) => name === '__esModule' ? true : () => deny(String(name)) })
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
  const safeCrypto = { ...crypto, randomUUID: () => deny('randomUUID') }
  const runtime = sourceModule('confirming-liquidation-runtime', {
    'node:crypto': safeCrypto, '@prisma/client': { Prisma },
    '@/lib/finanzas/conciliar-runtime': mutations, '@/lib/finanzas/reconciliation-auth': mutations,
    '@/lib/impersonation-context': mutations, './confirming-liquidation-candidate-core': c11Candidates,
    './confirming-liquidation-core': c11Core,
  })
  const confirming = sourceModule('conciliar-confirming', {
    'node:crypto': safeCrypto, '@prisma/client': { Prisma }, './conciliar-core': mutations,
    '@/lib/finanzas/conciliar-runtime': mutations, '@/lib/finanzas/reconciliation-auth': mutations,
    '@/lib/finanzas/archivo-fuente-controlada': mutations, './confirming-liquidation-runtime': runtime,
    './conciliar-confirming-core': c9Core,
  })
  const receipts = sourceModule('remittance-payment-receipts-db', {
    'node:crypto': safeCrypto, '@prisma/client': { Prisma }, '@/lib/prisma': { __esModule: true, default: db },
    './remittance-payment-receipts-core': receiptCore, '@/lib/finanzas/finance-runtime-safety': mutations,
    '@/lib/finanzas/reconciliation-db': mutations, './b6-remesas-pure': mutations, './b6-remesas-db': mutations, './easy-auto-core': mutations,
  })
  const mapDb = sourceModule('area3-remittance-map-db', { '@prisma/client': { Prisma }, './area3-remittance-map-core': mapCore })
  return sourceModule('reconciliation-proposals-db', {
    crypto: safeCrypto, '@prisma/client': { Prisma }, '@/lib/prisma': { __esModule: true, default: db },
    '@/lib/finanzas/reconciliation-core': amounts, './easy-collections-matching': matching,
    './remittance-payment-receipts-db': receipts, './remittance-payment-receipts-core': receiptCore,
    './area3-remittance-map-db': mapDb, '@/lib/finanzas/reconciliation-proposals': proposals,
    './conciliar-confirming': confirming, '@/lib/finanzas/reconciliation-db': mutations,
  }).readPropuestasFacturaM8 as (id: string) => Promise<any>
}
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const L = '33333333-3333-4333-8333-333333333333'
const D = '44444444-4444-4444-8444-444444444444'
const W = ['55555555-5555-4555-8555-555555555555', '66666666-6666-4666-8666-666666666666']
const uuid = (index: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`
function evidence(): c11Core.ConfirmingLiquidationEvidence {
  const draft: Omit<c11Core.ConfirmingLiquidationEvidence, 'sourceHash'> = {
    id: 'drax-liquidation-synthetic', confirmingId: D, banco: 'BBVA', tipoDocumento: 'LIQUIDACION', estadoDocumental: 'CUADRA',
    fechaLiquidacion: '2026-11-15', cuentaDepositariaId: 'depositary-synthetic',
    documentos: [{ id: 'pdf-synthetic', rol: 'LIQUIDACION_PDF', facturaRecibidaId: D, hashBinario: 'a'.repeat(64),
      procedencia: 'ARCHIVO_DESCARGADO_CONTROLADO', archivoControladoId: 'controlled-synthetic',
      oneDriveDriveId: 'drive-synthetic', oneDriveItemId: 'item-synthetic', nombreOriginal: 'sintetica.pdf' }],
    nominalCentimos: 10000, interesesCentimos: 100, comisionCentimos: 20, ivaComisionCentimos: 4,
    deduccionTotalCentimos: 124, netoBancarioCentimos: 9876,
    lineas: [A, B].map((id, index) => ({ id: `line-${index}`, confirmingLineaId: null, facturaEmitidaId: id,
      numeroFactura: `DRAX26/SYN-${index}`, nominalCentimos: index === 0 ? 6000 : 4000, fechaEmision: '2026-10-01',
      fechaEmisionProcedencia: 'FACTURA_EMITIDA_REGISTRADA', fechaLineaDocumental: '2026-10-02', fechaVencimiento: '2026-11-15',
      interesesExplicitosCentimos: index === 0 ? 60 : 40, comisionExplicitaCentimos: index === 0 ? 12 : 8 })),
  }
  return { ...draft, sourceHash: c11Core.hashConfirmingLiquidationEvidence(draft) }
}
const schema = `
  CREATE TYPE "TipoDocumentoConciliable" AS ENUM ('FACTURA_EMITIDA');
  CREATE TABLE facturas_emitidas (id text PRIMARY KEY,num_factura text,cliente text,fecha timestamp,fecha_vencimiento timestamp,total double precision,factura_isp_id integer,estado text);
  CREATE TABLE facturas (id integer PRIMARY KEY,total double precision);
  CREATE TABLE documentos_conciliables (id uuid PRIMARY KEY,factura_emitida_id text,tipo "TipoDocumentoConciliable",importe_objetivo_centimos integer,activo boolean,created_at timestamp);
  CREATE TABLE vinculos_movimiento_documento (documento_conciliable_id uuid,movimiento_id text,importe_centimos integer,activo boolean);
  CREATE TABLE movimientos_bancarios (id text PRIMARY KEY,fecha_operacion timestamp,concepto text,referencia text,info_adicional text,tercero text,cuenta_id text,importe double precision,
    duplicado_de_id text,factura_id text,factura_emitida_id text,gasto_id text,nomina_id text,entrega_a_cuenta_empleado_id text);
  CREATE TABLE estado_justificacion_movimientos (movimiento_id text PRIMARY KEY,version integer,estado text);
  CREATE TABLE cuentas_bancarias (id text PRIMARY KEY,banco text,alias text);
  CREATE TABLE facturas_recibidas (id text PRIMARY KEY,proveedor text,fecha timestamp,num_factura text,carpeta_origen text,archivo_onedrive text,onedrive_ruta_actual text,onedrive_item_id text,onedrive_drive_id text);
  CREATE TABLE historial_ubicaciones_facturas_recibidas (factura_id text,anterior text,actual text);
  CREATE TABLE confirming_lineas (id text,confirming_id text,num_factura text,importe double precision,intereses double precision,comision double precision,gastos_financieros double precision,factura_emitida_id text);
  CREATE TABLE soportes_liquidacion_confirming (id uuid);
  CREATE TABLE liquidaciones_confirming_documentales (id uuid PRIMARY KEY,confirming_id text,liquidacion_key text,version integer,banco text,tipo_documento text,estado_documental text,
    fecha_liquidacion date,cuenta_depositaria_id text,nominal_centimos integer,intereses_centimos integer,comision_centimos integer,iva_comision_centimos integer,deduccion_total_centimos integer,neto_bancario_centimos integer,fuente_hash text,fuente_snapshot jsonb);
  CREATE TABLE documentos_liquidacion_confirming (liquidacion_id uuid,factura_recibida_id text,rol text,hash_binario text,procedencia text,archivo_controlado_id text,onedrive_drive_id text,onedrive_item_id text,nombre_original text);
  CREATE TABLE lineas_liquidacion_confirming (id text,liquidacion_id uuid,confirming_linea_id text,factura_emitida_id text,numero_factura text,nominal_centimos integer,fecha_emision date,fecha_vencimiento date,intereses_explicitos_centimos integer,comision_explicita_centimos integer);
`
const noHigh = (result: any) => assert.ok(result.propuestas.every((row: Row) => row.confianza !== 'ALTA'))

test('lector M8 + C11 reales en PostgreSQL temporal vacío, sin TCP', { timeout: 120000 }, async t => {
  const bin = '/usr/lib/postgresql/16/bin'
  assert.ok(existsSync(`${bin}/initdb`) && process.getuid?.() !== 0, 'PG local disponible; no fallback externo')
  const root = mkdtempSync(join(tmpdir(), 'm8-drax-reader-pg-'))
  const data = join(root, 'data'), log = join(root, 'postgres.log')
  let started = false, client: any
  let reads = 0, transactions = 0
  const queries: Query[] = []
  try {
    execFileSync(`${bin}/initdb`, ['-D', data, '--auth=trust', '--encoding=UTF8', '--no-locale', '--no-instructions'], { stdio: 'pipe', timeout: 15000 })
    execFileSync(`${bin}/pg_ctl`, ['-D', data, '-l', log, '-o', `-k ${root} -c listen_addresses= -c unix_socket_permissions=0700 -p 5432 -F`, '-w', 'start'], { stdio: 'pipe', timeout: 15000 })
    started = true
    const { Client } = local('pg')
    client = new Client({ host: root, port: 5432, database: 'postgres', user: userInfo().username, password: '', connectionTimeoutMillis: 3000 })
    await client.connect()
    assert.equal((await client.query('SHOW listen_addresses')).rows[0].listen_addresses, '')
    await client.query(schema)
    const db = { $transaction: async (fn: (tx: Row) => Promise<any>, settings: Row) => {
      assert.equal(settings.isolationLevel, 'RepeatableRead')
      transactions++
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
      let readOnly = false
      try {
        return await fn(new Proxy({
          $executeRaw: async (strings: TemplateStringsArray) => {
            assert.equal(strings.join(''), 'SET TRANSACTION READ ONLY')
            assert.equal(readOnly, false)
            await client.query('SET TRANSACTION READ ONLY')
            readOnly = true
            assert.equal((await client.query('SHOW transaction_read_only')).rows[0].transaction_read_only, 'on')
            return 0
          },
          $queryRaw: async (query: Query) => {
            assert.equal(readOnly, true)
            assert.match(query.sql, /^\s*(?:SELECT|WITH)\b/)
            assert.doesNotMatch(query.sql, /\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|FOR\s+(?:UPDATE|SHARE)|pg_advisory)\b/i)
            if (!query.sql.includes('to_regclass')) assert.match(query.sql, /\bLIMIT\s+(?:\?|\d+)/i)
            reads++
            queries.push(query)
            return (await client.query(query.text, query.values)).rows
          },
        }, { get: (target, key) => {
          if (key === '$transaction') return undefined // Already inside top-level RO transaction.
          assert.ok(Object.hasOwn(target, key), `Operación DB prohibida: ${String(key)}`)
          return target[key as keyof typeof target]
        } }))
      } finally { await client.query('ROLLBACK') }
    } }
    const run = reader(db)
    const source = evidence()
    const snapshot = { schema: c11Core.CONFIRMING_LIQUIDATION_SCHEMA, liquidacionKey: source.id, ...source }
    async function insertLiquidation(id = L, version = 1, key = source.id, sourceSnapshot: Row = snapshot) {
      const hash = c11Core.hashConfirmingLiquidationEvidence({ ...source, id: key })
      const storedSnapshot = { ...sourceSnapshot, id: key, liquidacionKey: key, sourceHash: hash }
      await client.query(`INSERT INTO liquidaciones_confirming_documentales VALUES ($1,$2,$3,$4,'BBVA','LIQUIDACION','CUADRA','2026-11-15','depositary-synthetic',10000,100,20,4,124,9876,$5,$6::jsonb)`,
        [id, D, key, version, hash, JSON.stringify(storedSnapshot)])
      const d = source.documentos[0]
      await client.query(`INSERT INTO documentos_liquidacion_confirming VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, d.facturaRecibidaId, d.rol, d.hashBinario, d.procedencia, d.archivoControladoId, d.oneDriveDriveId, d.oneDriveItemId, d.nombreOriginal])
      for (const line of source.lineas) await client.query(`INSERT INTO lineas_liquidacion_confirming VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9)`,
        [line.id, id, line.facturaEmitidaId, line.numeroFactura, line.nominalCentimos, line.fechaEmision, line.fechaVencimiento, line.interesesExplicitosCentimos, line.comisionExplicitaCentimos])
    }
    await client.query(`INSERT INTO cuentas_bancarias VALUES ('depositary-synthetic','SANTANDER','cuenta sintética')`)
    await client.query(`INSERT INTO facturas_recibidas(id,proveedor) VALUES ($1,'Draxton sociedad sintética')`, [D])
    for (const [index, line] of source.lineas.entries()) {
      await client.query(`INSERT INTO facturas_emitidas(id,num_factura,cliente,fecha,total,estado) VALUES ($1,$2,$3,'2026-10-01',$4,'EMITIDA')`,
        [line.facturaEmitidaId, line.numeroFactura, `Draxton sociedad sintética ${index}`, line.nominalCentimos! / 100])
      await client.query(`INSERT INTO documentos_conciliables VALUES ($1,$2,'FACTURA_EMITIDA',$3,true,'2026-10-01')`, [W[index], line.facturaEmitidaId, line.nominalCentimos])
    }
    await insertLiquidation()
    await client.query(`INSERT INTO movimientos_bancarios(id,fecha_operacion,concepto,cuenta_id,importe) VALUES ('credit-synthetic','2026-11-16','TRANSFERENCIA RECIBIDA','depositary-synthetic',98.76)`)

    await t.test('RED→GREEN: ingreso genérico sin números/tercero llega a C11 por FI, cuenta, neto y ventana exactos', async () => {
      const result = await run(A)
      assert.equal(result.propuestas.length, 1, 'El prefiltro debe descubrir el ingreso documental genérico')
      assert.equal(result.propuestas[0].metodo, 'CONFIRMING_DRAXTON')
      assert.equal(result.propuestas[0].confianza, 'ALTA')
      assert.equal(result.propuestas[0].residualCentimos, 0)
      assert.deepEqual(result.propuestas[0].facturaIds, [A, B])
      assert.equal(result.propuestas[0].totalFacturasCentimos, 10000)
      assert.equal(result.propuestas[0].diferencias.reduce((sum: number, row: Row) => sum + row.importeCentimos, 0), -124)
      assert.deepEqual(result.propuestas[0].diferencias.map((row: Row) => row.motivo).sort(), ['COMISION', 'INTERESES', 'IVA_COMISION'])
      assert.equal(result.requiereConfirmacionHumana, true)
      assert.equal(result.noEscrituras, true)
    })
    await t.test('extracto nuevo posterior al 20/11: cada lectura redescubre C11 sin caché ni cobros y un segundo abono bloquea la unicidad', async () => {
      const nextEvidence = { ...source, fechaLiquidacion: '2026-11-22' }
      const nextHash = c11Core.hashConfirmingLiquidationEvidence(nextEvidence)
      await client.query(`UPDATE liquidaciones_confirming_documentales SET fecha_liquidacion='2026-11-22',fuente_hash=$1,fuente_snapshot=$2::jsonb WHERE id=$3`,
        [nextHash, JSON.stringify({ ...snapshot, fechaLiquidacion: '2026-11-22', sourceHash: nextHash }), L])
      await client.query(`DELETE FROM movimientos_bancarios WHERE id='credit-synthetic'`)
      assert.deepEqual((await run(A)).propuestas, [], 'Sin extracto no se inventa el abono')
      await client.query(`INSERT INTO movimientos_bancarios(id,fecha_operacion,concepto,cuenta_id,importe) VALUES ('credit-synthetic','2026-11-23','TRANSFERENCIA RECIBIDA','depositary-synthetic',98.76)`)
      const afterImport = await run(A)
      assert.equal(afterImport.propuestas.length, 1)
      assert.equal(afterImport.propuestas[0].metodo, 'CONFIRMING_DRAXTON')
      assert.equal(afterImport.propuestas[0].confianza, 'ALTA')
      assert.deepEqual(afterImport.propuestas[0].facturaIds, [A, B])
      assert.equal(afterImport.requiereConfirmacionHumana, true)
      assert.equal(afterImport.noEscrituras, true)
      assert.deepEqual((await run(A)).propuestas, afterImport.propuestas, 'La relectura no cambia ni confirma el estado económico')
      assert.deepEqual((await client.query('SELECT estado FROM facturas_emitidas ORDER BY id')).rows.map((row: Row) => row.estado), ['EMITIDA', 'EMITIDA'])
      assert.equal((await client.query('SELECT count(*)::integer AS n FROM vinculos_movimiento_documento')).rows[0].n, 0)
      await client.query(`INSERT INTO movimientos_bancarios(id,fecha_operacion,concepto,cuenta_id,importe) VALUES ('credit-new-twin','2026-11-24','TRANSFERENCIA RECIBIDA','depositary-synthetic',98.76)`)
      noHigh(await run(A))
      await client.query(`DELETE FROM movimientos_bancarios WHERE id='credit-new-twin'`)
      assert.equal((await run(A)).propuestas[0].confianza, 'ALTA', 'Tras retirar el competidor sintético se revalida la unicidad')
      await client.query(`UPDATE liquidaciones_confirming_documentales SET fecha_liquidacion='2026-11-15',fuente_hash=$1,fuente_snapshot=$2::jsonb WHERE id=$3`,
        [source.sourceHash, JSON.stringify(snapshot), L])
      await client.query(`UPDATE movimientos_bancarios SET fecha_operacion='2026-11-16' WHERE id='credit-synthetic'`)
    })
    const resetBank = () => client.query(`UPDATE movimientos_bancarios SET fecha_operacion='2026-11-16',concepto='TRANSFERENCIA RECIBIDA',referencia=NULL,info_adicional=NULL,tercero=NULL,
      cuenta_id='depositary-synthetic',importe=98.76,duplicado_de_id=NULL,factura_id=NULL,factura_emitida_id=NULL,gasto_id=NULL,nomina_id=NULL,entrega_a_cuenta_empleado_id=NULL WHERE id='credit-synthetic'`)
    const removeLiquidation = async (id: string) => {
      await client.query('DELETE FROM documentos_liquidacion_confirming WHERE liquidacion_id=$1', [id])
      await client.query('DELETE FROM lineas_liquidacion_confirming WHERE liquidacion_id=$1', [id])
      await client.query('DELETE FROM liquidaciones_confirming_documentales WHERE id=$1', [id])
    }
    await t.test('descubrimiento exige cuenta, neto exacto sin redondear y ventana 0..4; no admite genéricos sin relación', async () => {
      for (const change of ["cuenta_id='otra-cuenta'", 'importe=98.75', 'importe=98.764', 'importe=0', 'importe=-98.76',
        "fecha_operacion='2026-11-14'", "fecha_operacion='2026-11-20'", "fecha_operacion='2026-09-30'"]) {
        await client.query(`UPDATE movimientos_bancarios SET ${change} WHERE id='credit-synthetic'`)
        assert.deepEqual((await run(A)).propuestas, [], change)
        await resetBank()
      }
      for (const day of ['2026-11-15', '2026-11-19']) {
        await client.query(`UPDATE movimientos_bancarios SET fecha_operacion=$1 WHERE id='credit-synthetic'`, [day])
        assert.equal((await run(A)).propuestas[0].confianza, 'ALTA', day)
      }
      await resetBank()
      await client.query(`INSERT INTO movimientos_bancarios(id,fecha_operacion,concepto,cuenta_id,importe)
        SELECT 'unrelated-'||i,'2026-11-16','TRANSFERENCIA RECIBIDA','otra-cuenta',98.76 FROM generate_series(1,250) i`)
      const before = queries.length
      const result = await run(A)
      assert.equal(result.propuestas.length, 1)
      assert.equal(result.lecturasTruncadas, false, 'Los ingresos no relacionados no consumen el sentinel M8')
      const filter = queries.slice(before).find(query => query.sql.includes('false AS utilizado'))!
      assert.match(filter.sql, /lc\.factura_emitida_id=/)
      assert.match(filter.sql, /m\.importe::text::numeric\*100=l\.neto_bancario_centimos/)
      assert.doesNotMatch(filter.sql, /::bigint=l\.neto_bancario_centimos/)
      await client.query(`DELETE FROM movimientos_bancarios WHERE id LIKE 'unrelated-%'`)
    })
    await t.test('ruta documental no salta duplicados, usos legacy, vínculos activos ni estados B4', async () => {
      for (const change of ["duplicado_de_id='otro'", "factura_id='isp'", "factura_emitida_id='fi'", "gasto_id='gasto'", "nomina_id='nomina'", "entrega_a_cuenta_empleado_id='entrega'"]) {
        await client.query(`UPDATE movimientos_bancarios SET ${change} WHERE id='credit-synthetic'`)
        assert.deepEqual((await run(A)).propuestas, [], change)
        await resetBank()
      }
      for (const state of ['JUSTIFICADO', 'NO_REQUIERE']) {
        await client.query(`INSERT INTO estado_justificacion_movimientos VALUES ('credit-synthetic',2,$1)`, [state])
        assert.deepEqual((await run(A)).propuestas, [], state)
        await client.query('DELETE FROM estado_justificacion_movimientos')
      }
      await client.query(`INSERT INTO vinculos_movimiento_documento VALUES ($1,'credit-synthetic',1,true)`, [W[0]])
      assert.deepEqual((await run(A)).propuestas, [])
      await client.query('DELETE FROM vinculos_movimiento_documento')
    })
    await t.test('latest: no resucita FI de versión antigua; una última versión inválida nunca produce ALTA', async () => {
      const id = uuid(1)
      await insertLiquidation(id, 2)
      await client.query('DELETE FROM lineas_liquidacion_confirming WHERE liquidacion_id=$1 AND factura_emitida_id=$2', [id, A])
      assert.deepEqual((await run(A)).propuestas, [], 'Una línea sólo en v1 no descubre el abono')
      await removeLiquidation(id)
      await insertLiquidation(id, 2)
      await client.query(`UPDATE liquidaciones_confirming_documentales SET estado_documental='REQUIERE_REVISION_DOCUMENTAL' WHERE id=$1`, [id])
      noHigh(await run(A))
      await removeLiquidation(id)
      assert.equal((await run(A)).propuestas[0].confianza, 'ALTA')
    })
    await t.test('C11 conserva documentos/huellas/deducciones inválidos para diagnóstico sin fingir alta', async () => {
      for (const change of ["tipo_documento='AVISO_CESION'", "estado_documental='REQUIERE_REVISION_DOCUMENTAL'", "fuente_hash=repeat('b',64)",
        'intereses_centimos=NULL', 'comision_centimos=NULL', 'iva_comision_centimos=NULL', 'deduccion_total_centimos=123']) {
        await client.query(`UPDATE liquidaciones_confirming_documentales SET ${change} WHERE id=$1`, [L])
        const before = queries.length
        const result = await run(A)
        noHigh(result)
        assert.equal(result.propuestas.length, 1, 'El candidato inválido relacionado no se oculta')
        const filter = queries.slice(before).find(query => query.sql.includes('false AS utilizado'))!
        assert.doesNotMatch(filter.sql, /l\.(?:tipo_documento|estado_documental|fuente_hash|nominal_centimos|intereses_centimos|comision_centimos|iva_comision_centimos)/)
        await client.query(`UPDATE liquidaciones_confirming_documentales SET tipo_documento='LIQUIDACION',estado_documental='CUADRA',fuente_hash=$1,intereses_centimos=100,comision_centimos=20,iva_comision_centimos=4,deduccion_total_centimos=124 WHERE id=$2`, [source.sourceHash, L])
      }
      await client.query('DELETE FROM documentos_liquidacion_confirming WHERE liquidacion_id=$1', [L])
      const missing = await run(A)
      noHigh(missing)
      assert.equal(missing.propuestas.length, 1)
      await removeLiquidation(L)
      await insertLiquidation()
      await client.query('DELETE FROM lineas_liquidacion_confirming WHERE liquidacion_id=$1 AND factura_emitida_id=$2', [L, B])
      noHigh(await run(A))
      await removeLiquidation(L)
      await insertLiquidation()
    })
    await t.test('FI viva y capacidad B4 se revalidan; no se extrae la deducción del residual', async () => {
      for (const change of ["num_factura='OTRO-NUMERO'", 'total=41', "fecha='2026-10-02'", "estado='ANULADA'"]) {
        await client.query(`UPDATE facturas_emitidas SET ${change} WHERE id=$1`, [B])
        noHigh(await run(A))
        await client.query(`UPDATE facturas_emitidas SET num_factura='DRAX26/SYN-1',total=40,fecha='2026-10-01',estado='EMITIDA' WHERE id=$1`, [B])
      }
      await client.query(`INSERT INTO vinculos_movimiento_documento VALUES ($1,'used-elsewhere',1,true)`, [W[1]])
      noHigh(await run(A))
      await client.query('DELETE FROM vinculos_movimiento_documento')
      await client.query('UPDATE documentos_conciliables SET activo=false WHERE id=$1', [W[1]])
      noHigh(await run(A))
      await client.query('UPDATE documentos_conciliables SET activo=true WHERE id=$1', [W[1]])
      await client.query(`INSERT INTO documentos_conciliables VALUES ($1,$2,'FACTURA_EMITIDA',4000,true,'2026-10-01')`, [uuid(2), B])
      await assert.rejects(run(A), { code: 'FUENTE_C11_TRUNCADA' })
      await client.query('DELETE FROM documentos_conciliables WHERE id=$1', [uuid(2)])
    })
    await t.test('unicidad bidireccional: dos ingresos exactos o dos liquidaciones vigentes nunca ALTA', async () => {
      await client.query(`INSERT INTO movimientos_bancarios(id,fecha_operacion,concepto,cuenta_id,importe) VALUES ('credit-twin','2026-11-17','TRANSFERENCIA RECIBIDA','depositary-synthetic',98.76)`)
      noHigh(await run(A))
      await client.query(`DELETE FROM movimientos_bancarios WHERE id='credit-twin'`)
      const id = uuid(3)
      await insertLiquidation(id, 1, 'second-synthetic')
      noHigh(await run(A))
      await removeLiquidation(id)
      assert.equal((await run(A)).propuestas[0].confianza, 'ALTA')
    })
    await t.test('sentinel bancario 201 no entra en los lotes C11 de máximo 100 ni prueba unicidad', async () => {
      await client.query(`DELETE FROM movimientos_bancarios`)
      await client.query(`INSERT INTO movimientos_bancarios(id,fecha_operacion,concepto,cuenta_id,importe)
        SELECT 'credit-'||lpad(i::text,3,'0'),'2026-11-16','TRANSFERENCIA RECIBIDA','depositary-synthetic',98.76 FROM generate_series(0,200) i`)
      const before = queries.length
      const result = await run(A)
      assert.equal(result.lecturasTruncadas, true)
      noHigh(result)
      for (const query of queries.slice(before).filter(query => /WHERE m\.id IN/.test(query.sql))) {
        assert.ok(query.values.length <= 101)
        assert.ok(!query.values.includes('credit-200'))
      }
      await client.query('DELETE FROM movimientos_bancarios')
      await client.query(`INSERT INTO movimientos_bancarios(id,fecha_operacion,concepto,cuenta_id,importe) VALUES ('credit-synthetic','2026-11-16','TRANSFERENCIA RECIBIDA','depositary-synthetic',98.76)`)
    })
    await t.test('universo C11 >5000 falla cerrado, incluso con selección bancaria exacta acotada', async () => {
      await client.query(`INSERT INTO movimientos_bancarios(id,fecha_operacion,concepto,cuenta_id,importe)
        SELECT 'unrelated-'||i,'2026-11-16','TRANSFERENCIA RECIBIDA','otra-cuenta',1 FROM generate_series(1,5001) i`)
      const result = await run(A)
      assert.equal(result.lecturasTruncadas, true)
      noHigh(result)
      await client.query(`DELETE FROM movimientos_bancarios WHERE id LIKE 'unrelated-%'`)
    })
    await t.test('superset literal no oculta co-citas, duplicados inválidos de otro cliente ni Unicode expansivo', async () => {
      const id = uuid(4)
      await client.query(`INSERT INTO facturas_emitidas(id,num_factura,cliente,fecha,total,estado) VALUES ($1,'DRAX26/SYN-1','Cliente distinto','2026-12-01',10,'ANULADA')`, [id])
      await client.query(`UPDATE movimientos_bancarios SET concepto='DRAX26/SYN-0 DRAX26/SYN-1' WHERE id='credit-synthetic'`)
      const duplicate = await run(A)
      noHigh(duplicate)
      assert.ok(duplicate.propuestas[0].razones.includes('REFERENCIA_O_FACTURA_AMBIGUA'))
      await client.query(`UPDATE facturas_emitidas SET num_factura='FAß-Z' WHERE id=$1`, [id])
      await client.query(`UPDATE movimientos_bancarios SET concepto='DRAX26/SYN-0 FASS-Z' WHERE id='credit-synthetic'`)
      const before = queries.length
      await run(A)
      assert.ok(queries.slice(before).some(query => query.sql.includes('COLLATE "C" ~')))
      // The real SQL result must keep this unusable co-cited invoice. No client/date/capacity filter.
      const literal = queries.slice(before).find(query => query.sql.includes('candidate_text'))!
      const returned = await client.query(literal.text, literal.values)
      assert.ok(returned.rows.some((row: Row) => row.id === id))
      await client.query('DELETE FROM facturas_emitidas WHERE id=$1', [id])
      await resetBank()
    })
    await t.test('sentinel documental 201 conserva no ASCII y falla cerrado sin recortar documentos inválidos', async () => {
      await client.query(`INSERT INTO facturas_emitidas(id,num_factura,cliente,fecha,total,estado)
        SELECT 'aaaaaaaa-aaaa-4aaa-8aaa-'||lpad(i::text,12,'0'),'FAß-'||i,'Cliente distinto','2026-12-01',1,'ANULADA' FROM generate_series(100,299) i`)
      const result = await run(A)
      assert.equal(result.lecturasTruncadas, true)
      noHigh(result)
      await client.query(`DELETE FROM facturas_emitidas WHERE id LIKE 'aaaaaaaa-%'`)
    })
    await t.test('tablas opcionales ausentes y diciembre sin evidencia no se crean ni se infieren', async () => {
      await client.query(`DROP TABLE soportes_liquidacion_confirming`)
      assert.deepEqual((await run(A)).propuestas, [])
      await client.query(`DROP TABLE confirming_lineas; DROP TABLE lineas_liquidacion_confirming; DROP TABLE documentos_liquidacion_confirming; DROP TABLE liquidaciones_confirming_documentales`)
      await client.query(`UPDATE movimientos_bancarios SET fecha_operacion='2026-12-15' WHERE id='credit-synthetic'`)
      assert.deepEqual((await run(A)).propuestas, [])
      await client.query(`UPDATE movimientos_bancarios SET concepto='DRAX26/SYN-0',importe=60,tercero='Draxton sociedad sintética 0' WHERE id='credit-synthetic'`)
      const ordinary = await run(A)
      assert.equal(ordinary.propuestas[0].metodo, 'REFERENCIA')
      assert.equal(ordinary.requiereConfirmacionHumana, true)
      assert.equal(ordinary.noEscrituras, true)
    })
    t.diagnostic(`PostgreSQL 16 EMPTY/local: ${transactions} TX RepeatableRead/RO, ${reads} SELECT reales; C11 y matcher reales, socket privado sin TCP`)
  } finally {
    if (client) await client.end()
    if (started) execFileSync(`${bin}/pg_ctl`, ['-D', data, '-m', 'immediate', '-w', 'stop'], { stdio: 'pipe', timeout: 10000 })
    rmSync(root, { recursive: true, force: true })
  }
})
