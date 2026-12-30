import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { Prisma } from '@prisma/client'
import * as crypto from 'node:crypto'
import * as matching from '../lib/finanzas/easy-collections-matching'
import * as proposals from '../lib/finanzas/reconciliation-proposals'
import * as amounts from '../lib/finanzas/reconciliation-core'

// Actual singleton middleware, tokenizer, ISP policy and M8 reader. Backend is
// ONLY memory: never .env, corporate DB, browser, real user or confirmation.
const local = createRequire(import.meta.url)
const ID = '11111111-1111-4111-8111-111111111111'
const source = { id: ID, origenSistema: 'ISPGestion', idExterno: '70001', facturaISPId: 1, total: 100 }
const ispSource = { id: 1, ispGestionId: 70001, total: 100 }
const invoice = { id: ID, numero: 'DRAX26/108', cliente: 'Cliente Exacto S.R.L.', fecha: '2026-10-01', vencimiento: null,
  totalDecimal: '100', documentoId: null, objetivo: null, asignado: '0', documentoActivo: null,
  facturaISPId: 1, ispTotalDecimal: '100', anulada: false }
const bank = { id: 'm8-guard-bank', fecha: '2026-11-01', concepto: 'Factura Numero Drax26108', referencia: null,
  infoAdicional: null, tercero: 'Cliente Exacto Srl', cuentaId: 'synthetic-account', importeDecimal: '100', version: 1, utilizado: false }
function fixture(confirming = false, bankPresent = true) {
  const cache = new Map<string, any>()
  const rawCalls: any[] = [], modelWrites: any[] = []
  let readOnly = false, transactions = 0, confirmingCalls = 0
  const deny = (): never => { throw new Error('M8_FORBIDDEN_DEPENDENCY') }
  class MemoryPrisma {
    middleware: any[] = []
    $use(fn: any) { this.middleware.push(fn) }
    async $disconnect() {}
    async call(params: any): Promise<any> {
      let index = 0
      const next = (p: any): Promise<any> => index < this.middleware.length ? this.middleware[index++](p, next) : Promise.resolve(this.finish(p))
      return next(params)
    }
    finish(p: any) {
      if (p.model) {
        if (p.action === 'findMany') return p.model === 'FacturaEmitida' ? [{ ...source }] : p.model === 'Factura' ? [{ ...ispSource }] : []
        modelWrites.push(p)
        return { ...p.args.data }
      }
      const first = p.args[0]
      const sql = Array.isArray(first) ? first.join('?') : typeof first === 'string' ? first : first.sql
      rawCalls.push(sql)
      if (sql === 'SET TRANSACTION READ ONLY') { assert.equal(readOnly, false); readOnly = true; return 0 }
      assert.equal(readOnly, true)
      assert.match(sql, /^\s*SELECT\b/)
      assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE)\b/)
      if (sql.includes('to_regclass')) return [{ confirming, remittances: false, remittanceMap: false }]
      if (sql.includes('FROM movimientos_bancarios')) return bankPresent ? [{ ...bank }] : []
      if (sql.includes('FROM facturas_emitidas')) return [{ ...invoice }]
      assert.fail(`Unexpected read: ${sql}`)
    }
    $queryRaw(query: any) { return this.call({ action: 'queryRaw', args: [query], runInTransaction: false }) }
    async $transaction(fn: any, settings: any) {
      assert.equal(++transactions, 1)
      assert.equal(settings.isolationLevel, 'RepeatableRead')
      const tx = {
        $executeRaw: (strings: any, ...values: any[]) => this.call({ action: 'executeRaw', args: [strings, ...values], runInTransaction: true }),
        $queryRaw: (query: any) => this.call({ action: 'queryRaw', args: [query], runInTransaction: true }),
      }
      return fn(tx)
    }
  }
  function load(path: string): any {
    const file = resolve(path)
    if (cache.has(file)) return cache.get(file)
    const module = { exports: {} as any }
    cache.set(file, module.exports)
    const notInReader = new Proxy({}, { get: (_target, key) => key === '__esModule' ? true : deny })
    const deps: Record<string, any> = {
      '@prisma/client': { Prisma, PrismaClient: MemoryPrisma }, crypto,
      '@/lib/impersonation-context': { trustedImpersonationContextResolutionFromRequest: async () => ({ status: 'absent' }) },
      '@/lib/impersonation-policy': { impersonationEnabled: () => false, impersonationActorListed: () => false, impersonationRequestAllowed: () => false },
      '@/lib/finanzas/conciliar-runtime': { conciliarRuntimeConfigured: () => null },
      '@/lib/finanzas/conciliar-recovery-lock-sql': { REVIEWED_CONCILIAR_RECOVERY_LOCK_SQL: new Set() },
      '@/lib/finanzas/reconciliation-core': amounts,
      './easy-collections-matching': matching, '@/lib/finanzas/reconciliation-proposals': proposals,
      './remittance-payment-receipts-db': notInReader, './remittance-payment-receipts-core': notInReader,
      './area3-remittance-map-db': notInReader, '@/lib/finanzas/reconciliation-db': notInReader,
      './conciliar-confirming': { readConciliarConfirmingCandidates: async (_tx: any, input: any) => {
        assert.equal(confirming, true); assert.deepEqual(input.movimientoIds, [bank.id]); confirmingCalls++
        return { candidates: [], movimientosTruncados: false }
      } },
    }
    runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, {
      module, exports: module.exports, Date, URL, URLSearchParams, console,
      process: { env: {} }, globalThis: {},
      require(name: string) {
        if (name in deps) return deps[name]
        if (name === '@/lib/prisma') return load('lib/prisma.ts')
        if (name.startsWith('node:')) return local(name)
        if (name.startsWith('.')) return load(resolve(file, '..', name + '.ts'))
        throw new Error(`Unexpected import: ${name}`)
      },
    }, { filename: file })
    cache.set(file, module.exports)
    return module.exports
  }
  const core = load('lib/prisma.ts')
  const db = core.prisma as MemoryPrisma
  return { db, rawCalls, modelWrites, run: () => load('lib/finanzas/reconciliation-proposals-db.ts').readPropuestasFacturaM8(ID),
    confirmingCalls: () => confirmingCalls, sourceSnapshot: () => JSON.stringify([source, ispSource]) }
}
for (const confirming of [false, true]) for (const bankPresent of [false, true]) {
  test(`M8 with installed ISP middleware: confirming=${confirming}, bank=${bankPresent}, only RRRO`, async () => {
    const f = fixture(confirming, bankPresent), before = f.sourceSnapshot()
    const result = await f.run()
    assert.equal(result.noEscrituras, true)
    assert.equal(result.requiereConfirmacionHumana, true)
    assert.equal(result.propuestas.length, bankPresent ? 1 : 0)
    if (bankPresent) {
      assert.equal(result.propuestas[0].confianza, 'ALTA')
      assert.equal(result.propuestas[0].residualCentimos, 0)
      assert.deepEqual(Array.from(result.propuestas[0].facturasAMarcarCobradas), [])
    }
    assert.equal(f.confirmingCalls(), confirming && bankPresent ? 1 : 0)
    assert.equal(f.rawCalls[0], 'SET TRANSACTION READ ONLY')
    assert.equal(f.modelWrites.length, 0)
    assert.equal(f.sourceSnapshot(), before)
  })
}
test('ISP middleware still rejects comments and fiscal source mutations; panel scalar links are separate', async () => {
  const f = fixture(), before = f.sourceSnapshot()
  const blocked = (p: any) => assert.rejects(f.db.call(p), (error: any) => error.code === 'ISP_ORIGEN_NO_EDITABLE')
  await blocked({ action: 'queryRaw', args: [Prisma.sql`SELECT 1 -- comment`], runInTransaction: false })
  await blocked({ action: 'executeRaw', args: [Prisma.sql`UPDATE facturas_emitidas SET total=99 WHERE id=${ID}`], runInTransaction: false })
  await blocked({ model: 'FacturaEmitida', action: 'update', args: { where: { id: ID }, data: { total: 99 } } })
  await blocked({ model: 'Factura', action: 'update', args: { where: { id: 1 }, data: { total: 99 } } })
  await blocked({ model: 'DocumentoConciliable', action: 'create', args: { data: { facturaEmitida: { update: { total: 99 } } } } })
  assert.equal(f.modelWrites.length, 0)
  await f.db.call({ model: 'DocumentoConciliable', action: 'create', args: { data: { id: 'synthetic-doc', facturaEmitidaId: ID, importeObjetivoCentimos: 10000 } } })
  await f.db.call({ model: 'VinculoMovimientoDocumento', action: 'create', args: { data: { documentoConciliableId: 'synthetic-doc', movimientoId: bank.id, importeCentimos: 10000 } } })
  assert.deepEqual(f.modelWrites.map(p => p.model), ['DocumentoConciliable', 'VinculoMovimientoDocumento'])
  assert.equal(f.sourceSnapshot(), before)
  assert.equal(f.rawCalls.length, 0, 'no rejected source write or commented SQL reaches backend')
})
