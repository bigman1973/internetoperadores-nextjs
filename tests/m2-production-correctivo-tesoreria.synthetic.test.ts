import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as core from '../lib/tesoreria/core'
import * as returnsModule from '../lib/tesoreria/returns'
import { derivarOrdenBancarioPorSaldo } from '../lib/finanzas/bank-order-by-balance'

const path = 'lib/tesoreria/db.ts'
const baseline = execFileSync('git', ['show', `ba477695cfab985a9e171e57f59e4dd031f99cca:${path}`], { encoding: 'utf8' })
const candidate = readFileSync(path, 'utf8')
const pattern = /const BALANCES_SQL = `([\s\S]*?)`/
const oldSql = baseline.match(pattern)![1], newSql = candidate.match(pattern)![1]
const plain = (v: any) => JSON.parse(JSON.stringify(v))
const at = (day: string) => new Date(`${day}T12:00:00.000Z`)
function harness(source: string, options: { fail?: string; tooMany?: boolean } = {}) {
  const calls: any[] = []
  let guard = 0
  const balances = options.tooMany ? Array.from({ length: 25001 }, (_, i) => ({ id: `b${i}`, cuentaId: 'a', fechaOperacion: at('2026-12-23'), importe: 1, saldo: i })) : [{ id: 'last-a', cuentaId: 'a', fechaOperacion: at('2026-12-23'), importe: 1, saldo: 10 }]
  const tx: any = {
    $executeRaw: async (parts: any) => { calls.push(['execute', parts.join('')]); return 0 },
    $queryRawUnsafe: async (sql: string) => {
      calls.push(['query', sql === oldSql || sql === newSql ? 'BALANCES_QUERY' : sql])
      if (options.fail === 'balances' && (sql === oldSql || sql === newSql)) throw Error('SYNTHETIC_SQL_FAILURE')
      return sql === oldSql || sql === newSql ? balances : []
    },
  }
  for (const name of ['cuentaBancaria', 'facturaEmitida', 'entidadFiscal', 'facturaRecibida', 'nomina', 'documentoAAPP', 'pagoFraccionado', 'remesa', 'devolucionRemesa', 'factura']) tx[name] = { findMany: async (query: any) => {
    calls.push([name, plain(query)])
    return name === 'cuentaBancaria' ? [{ id: 'a', banco: 'SINTETICO', alias: null, iban: 'SYNTHETIC0001', activa: true, fechaCorteExtracto: at('2026-12-24') }, { id: 'b', banco: 'SINTETICO', alias: null, iban: 'SYNTHETIC0002', activa: false, fechaCorteExtracto: null }] : []
  } }
  const prisma = { $transaction: async (fn: any, opts: any) => { calls.push(['transaction', plain(opts)]); try { const result = await fn(tx); calls.push(['commit']); return result } catch (e) { calls.push(['rollback']); throw e } } }
  const runtime = async (db?: any) => { guard++; calls.push(['runtime', db === tx ? 'SAME_TX' : 'BEFORE']); if (options.fail === `guard-${guard}`) throw Error('SYNTHETIC_GUARD_FAILURE') }
  const mocks: Record<string, any> = {
    '@prisma/client': { Prisma: { TransactionIsolationLevel: { RepeatableRead: 'RepeatableRead' } } },
    '@/lib/prisma': { __esModule: true, default: prisma },
    '@/lib/finanzas/finance-runtime-safety': { assertFinanceRuntimeReady: runtime },
    '@/lib/finanzas/bank-invoicing-db': { readBankInvoicingPopulation: async (db: any, opts: any) => { assert.equal(db, tx); assert.equal(opts.enabled, true); calls.push(['population']); await opts.assertIsolatedStaging(); return { invoices: [] } } },
    '@/lib/finanzas/paid-invoices-collection-db': { readPaidInvoiceCollectionEvidence: async (db: any) => { assert.equal(db, tx); calls.push(['evidence']); return [] } },
    '@/lib/finanzas/paid-invoices-report': { buildPaidInvoicesReport: () => ({ items: [], pendingItems: [], reviewItems: [], returnedItems: [], diagnostics: [] }) },
    '@/lib/finanzas/invoice-economic-filter': { facturaEconomicaWhere: { synthetic: true } },
    '@/lib/finanzas/bank-order-by-balance': { derivarOrdenBancarioPorSaldo },
    './core': core,
    './returns': returnsModule,
  }
  const mod = { exports: {} as any }
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText
  vm.compileFunction(code, ['module', 'exports', 'require', 'Date'], { filename: path })(mod, mod.exports, (name: string) => { if (!(name in mocks)) throw Error(`UNEXPECTED_IMPORT:${name}`); return mocks[name] }, Date)
  return { calls, read: () => mod.exports.readTreasurySnapshot(new Date('2026-12-24T12:00:00.000Z')) }
}
test('M2 Tesorería: fuera de BALANCES_SQL todos los bytes del lector permanecen idénticos', () => {
  assert.equal(candidate.replace(pattern, 'BALANCES_SQL_REVIEWED'), baseline.replace(pattern, 'BALANCES_SQL_REVIEWED'))
})
test('M2 Tesorería: proyección, orden, límite y filtros completos; saldo nullable fuera de agregado', () => {
  assert.match(newSql, /GROUP BY x\.cuenta_id/)
  assert.match(newSql, /MAX\(x\.fecha_operacion::date\)/)
  assert.match(newSql, /WHERE x\.duplicado_de_id IS NULL AND x\.saldo IS NOT NULL/)
  assert.match(newSql, /ON d\.cuenta_id=m\.cuenta_id AND m\.fecha_operacion::date=d\.day/)
  assert.match(newSql, /WHERE m\.duplicado_de_id IS NULL\s+ORDER BY m\.cuenta_id,m\.fecha_operacion,m\.id LIMIT 25001$/)
  assert.equal((newSql.match(/LIMIT/g) ?? []).length, 1)
  assert.doesNotMatch(newSql, /m\.saldo IS NOT NULL|DISTINCT|MATERIALIZED|CURRENT_DATE|\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\b/i)
})
test('M2 Tesorería: snapshot completo y traza intactos excepto el SELECT revisado', async () => {
  const old = harness(baseline), current = harness(candidate)
  const a = plain(await old.read()), b = plain(await current.read())
  assert.deepEqual(b, a); assert.deepEqual(current.calls, old.calls)
  assert.equal(b.saldoConocidoCentimos, 1000); assert.equal(b.cuentasSinSaldo, 1)
  assert.equal(current.calls[0][0], 'runtime'); assert.equal(current.calls[1][0], 'transaction')
  assert.equal(current.calls[2][0], 'execute'); assert.equal(current.calls[3][0], 'runtime')
  assert.deepEqual(current.calls[1][1], { isolationLevel: 'RepeatableRead', maxWait: 10000, timeout: 60000 })
})
test('M2 Tesorería: fallos de guardas, consulta y exceso 25001 conservan rechazo, sin éxito parcial', async () => {
  for (const options of [{ fail: 'guard-1' }, { fail: 'guard-2' }, { fail: 'guard-3' }, { fail: 'balances' }, { tooMany: true }]) {
    const old = harness(baseline, options), current = harness(candidate, options)
    const outcome = async (h: ReturnType<typeof harness>) => { try { return { value: plain(await h.read()) } } catch (e: any) { return { error: e.message } } }
    assert.deepEqual(await outcome(current), await outcome(old)); assert.deepEqual(current.calls, old.calls)
    assert(!current.calls.some(c => c[0] === 'commit'))
  }
})

// SQL integration is opt-in, hard-pinned localhost/port/database/user and READ ONLY.
// The only relation is an inline synthetic CTE: no table access, DDL, users or real data.
const sqlEnabled = process.env.M2_TREASURY_SQL_LOCAL === '1'
function localSelect(body: string) {
  const input = `BEGIN TRANSACTION READ ONLY; SET LOCAL statement_timeout='15s';\nSELECT json_build_object('db',current_database(),'user',current_user,'address',host(inet_server_addr()),'ro',current_setting('transaction_read_only'));\n${body}\nROLLBACK;\n`
  const env: NodeJS.ProcessEnv = { ...process.env, PGOPTIONS: '-c default_transaction_read_only=on', PGSERVICEFILE: '/dev/null', PGPASSFILE: '/dev/null' }
  delete env.PGSERVICE
  const output = execFileSync('psql', ['-X', '-q', '-w', '-h', '127.0.0.1', '-p', '55472', '-U', 'ubuntu', '-d', 'm2_build', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], { input, encoding: 'utf8', env, timeout: 20000 }).trim().split('\n').filter(Boolean)
  assert.deepEqual(JSON.parse(output[0]), { db: 'm2_build', user: 'ubuntu', address: '127.0.0.1', ro: 'on' })
  return output.slice(1).map(line => JSON.parse(line))
}
type Movement = { id: string; account: string | null; day: string | null; amount: number; balance: number | null; duplicate: string | null }
const quote = (v: string | null) => v === null ? 'NULL' : `'${v.replaceAll("'", "''")}'`
function relation(rows: Movement[]) {
  if (!rows.length) return 'SELECT NULL::text AS id,NULL::text AS cuenta_id,NULL::timestamp AS fecha_operacion,NULL::double precision AS importe,NULL::double precision AS saldo,NULL::text AS duplicado_de_id WHERE false'
  return `SELECT * FROM (VALUES ${rows.map(r => `(${quote(r.id)},${quote(r.account)},${quote(r.day)}::timestamp,${r.amount}::double precision,${r.balance ?? 'NULL'}::double precision,${quote(r.duplicate)})`).join(',')}) v(id,cuenta_id,fecha_operacion,importe,saldo,duplicado_de_id)`
}
function sqlPair(rows: Movement[], zone: string) {
  const query = (sql: string) => `WITH movimientos_bancarios AS (${relation(rows)}) SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r."cuentaId",r."fechaOperacion",r.id),'[]'::jsonb) FROM (${sql}) r;`
  const result = localSelect(`SET LOCAL TIME ZONE '${zone}';\n${query(oldSql)}\n${query(newSql)}`)
  assert.deepEqual(result[1], result[0], 'Mismas filas SQL completas, multiplicidad, tipos y orden')
  return result[1]
}
const movement = (id: string, patch: Partial<Movement> = {}): Movement => ({ id, account: 'a', day: '2026-12-23 12:00:00', amount: 1, balance: 10, duplicate: null, ...patch })
test('M2 Tesorería SQL local real: vacío, nulls, duplicados, ties y último DÍA completo', { skip: !sqlEnabled && 'Opt-in local no habilitado; cero conexiones' }, () => {
  assert.deepEqual(sqlPair([], 'UTC'), [])
  const rows = [movement('a1'), movement('a2', { day: '2026-12-23 18:00:00', balance: null }), movement('a0', { day: '2026-12-20 12:00:00', balance: -10 }), movement('future-null', { day: '2027-01-01 12:00:00', balance: null }), movement('future-duplicate', { day: '2027-01-02 12:00:00', duplicate: 'a1' }), movement('dup-same-day', { duplicate: 'a1' }), movement('b1', { account: 'b', balance: 0 }), movement('b2', { account: 'b', balance: null, amount: -5 }), movement('c-null', { account: 'c', balance: null }), movement('null-account', { account: null }), movement('null-date', { account: 'd', day: null })]
  const result = sqlPair(rows, 'UTC')
  assert.deepEqual(result.map((r: any) => r.id), ['a1', 'a2', 'b1', 'b2'])
})
test('M2 Tesorería SQL local real: fechas y zonas de sesión, sin interpretar días en JS', { skip: !sqlEnabled && 'Opt-in local no habilitado; cero conexiones' }, () => {
  const rows = [movement('before', { day: '2026-10-24 23:59:59' }), movement('after', { day: '2026-10-25 00:00:00' }), movement('same-date-null', { day: '2026-10-25 23:59:59', balance: null })]
  for (const zone of ['UTC', 'Europe/Madrid', 'America/Los_Angeles']) sqlPair(rows, zone)
})
test('M2 Tesorería SQL local real: 200 filas sintéticas intercaladas y múltiples cuentas', { skip: !sqlEnabled && 'Opt-in local no habilitado; cero conexiones' }, () => {
  const rows = Array.from({ length: 200 }, (_, i) => movement(`s-${String(i).padStart(3, '0')}`, { account: `account-${i % 7}`, day: `2026-12-${String(1 + (i % 24)).padStart(2, '0')} 12:00:00`, balance: i % 4 === 0 ? null : i % 3 === 0 ? -i : i, duplicate: i % 11 === 0 ? 'synthetic-duplicate' : null }))
  sqlPair(rows, 'Europe/Madrid')
})
test('M2 Tesorería SQL local real: sentinel global 25001 permanece sin límites por cuenta', { skip: !sqlEnabled && 'Opt-in local no habilitado; cero conexiones' }, () => {
  const seeded = "SELECT 'synthetic-'||lpad(g::text,5,'0') AS id,'a'::text AS cuenta_id,timestamp '2026-12-23 12:00:00' AS fecha_operacion,1::double precision AS importe,g::double precision AS saldo,NULL::text AS duplicado_de_id FROM generate_series(1,25002) g"
  const [count] = localSelect(`WITH movimientos_bancarios AS (${seeded}) SELECT count(*)::int FROM (${newSql}) r;`)
  assert.equal(count, 25001)
})
