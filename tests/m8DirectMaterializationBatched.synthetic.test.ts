import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { Prisma } from '@prisma/client'
import * as crypto from 'node:crypto'
import * as matching from '../lib/finanzas/easy-collections-matching'
import * as proposals from '../lib/finanzas/reconciliation-proposals'
import * as amounts from '../lib/finanzas/reconciliation-core'
import * as easyCore from '../lib/finanzas/easy-collections-core'
import * as nativeCore from '../lib/finanzas/conciliar-core'
import * as nativeContract from '../lib/finanzas/conciliar-contract'
import * as nativeRefs from '../lib/finanzas/conciliar-issued-reference-core'
import * as reservations from '../lib/finanzas/conciliar-collection-reservation'

// Actual COMPLETE source modules and singleton ISP middleware. Backend is ONLY
// memory: no .env, external DB, local PostgreSQL, HTTP, user, build or B4 apply.
const local = createRequire(import.meta.url)
type Row = Record<string, any>
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const G = '33333333-3333-4333-8333-333333333333'
const OLD = '44444444-4444-4444-8444-444444444444'
const P = '55555555-5555-4555-8555-555555555555'
const invoice = (extra: Row = {}): Row => ({ id: A, numero: 'DRAX26/108', cliente: 'Cliente Sintético SL', fecha: '2026-10-01', vencimiento: '2026-11-01',
  totalDecimal: '100', documentoId: null, objetivo: null, asignado: '0', documentoActivo: null, facturaISPId: 1, ispTotalDecimal: '100', anulada: false, ...extra })
const bank = (extra: Row = {}): Row => ({ id: 'bank-synthetic', fecha: '2026-11-01', concepto: 'Factura Numero Drax26108', referencia: null,
  infoAdicional: null, tercero: 'Cliente Sintético SL', cuentaId: 'account-synthetic', importeDecimal: '100', version: 7, utilizado: false,
  estado: 'SIN_DOCUMENTO', duplicado: false, activeLink: false, ...extra })
const bankText = (row: Row) => [row.concepto, row.referencia ?? '', row.infoAdicional ?? ''].join('\n')
const eligible = (row: Row) => !row.utilizado && row.estado === 'SIN_DOCUMENTO' && !row.duplicado && !row.activeLink && Number(row.importeDecimal) > 0
  && !['factura_id', 'factura_emitida_id', 'gasto_id', 'nomina_id', 'entrega_a_cuenta_empleado_id'].some(key => row[key])
const normalized = (value: string) => proposals.normalizarReferenciaLiteral(value)
const referenced = (text: string, number: string) => normalized(text).includes(normalized(number)) || matching.m8ReferencePrefilter(text).includes(matching.m8ReferencePrefilter(number))
function denied(label: string): never { throw new Error(`MEMORY_FORBIDDEN:${label}`) }
const unavailable = new Proxy({}, { get: (_target, key) => key === '__esModule' ? true : () => denied(String(key)) })
type PageKind = 'banks' | 'references' | 'conflicts'
type Options = { invoices?: Row[]; banks?: Row[]; current?: string | null; stored?: Row[]; ready?: boolean; forceReferences?: Row[]; forceInvoiceUniverse?: Row[]; race?: boolean;
  page?: (kind: PageKind, number: number, rows: Row[], cursor: string | null) => Row[] }
function candidateTexts(sql: string, values: any[]): string[] {
  const clause = /\bVALUES\s+((?:\(\?\)\s*,\s*)*\(\?\))/.exec(sql)
  if (!clause) return []
  const start = (sql.slice(0, clause.index).match(/\?/g) ?? []).length
  return values.slice(start, start + (clause[1].match(/\?/g) ?? []).length)
}
function fixture(options: Options = {}) {
  const invoices = options.invoices ?? [invoice()]
  const banks = options.banks ?? [bank()]
  const stored = structuredClone(options.stored ?? [])
  let current = options.current === undefined ? G : options.current
  let selected: Row | undefined
  let transactions = 0, activeTx = 0, proposalAttempts = 0
  const controls = { failProposalAttempt: 0, failCommitAttempt: 0, generationOnWrite: null as string | null,
    sourceOnWrite: null as (() => void) | null, onNativeRead: null as ((id: string) => void) | null,
    onFinalConflict: null as ((rows: Row[]) => void) | null,
    onCommit: null as ((record: Row, result: any) => void) | null }
  const txCalls: Row[] = []
  const rawCalls: Row[] = [], modelWrites: Row[] = [], insertCalls: Row[] = []
  const pageCalls: Row[] = [], nativeReads: string[] = []
  const snapshots = () => JSON.stringify([invoices, banks])
  const cache = new Map<string, any>()
  function keysetPage(kind: PageKind, query: Row, rows: Row[]): Row[] {
    assert.ok([200, 2].includes(query.values.at(-1)), `${kind}: physical LIMIT must be 200`)
    assert.doesNotMatch(query.sql, /\bOFFSET\b/)
    assert.match(query.sql, kind === 'conflicts' ? /ORDER BY p.id LIMIT \?/ : /ORDER BY (?:m|fe).id COLLATE "C" LIMIT \?/)
    const seek = /AND (?:(?:m|fe)\.id COLLATE "C">\? COLLATE "C"|p\.id>CAST\(\? AS uuid\))/.exec(query.sql)
    const index = seek ? (query.sql.slice(0, seek.index).match(/\?/g) ?? []).length : -1
    const cursor = index < 0 ? null : query.values[index]
    const sorted = [...rows].sort((a, b) => Buffer.compare(Buffer.from(a.id), Buffer.from(b.id)))
    const result = sorted.filter(row => cursor === null || Buffer.compare(Buffer.from(row.id), Buffer.from(cursor)) > 0).slice(0, query.values.at(-1))
    const number = pageCalls.filter(call => call.kind === kind).length + 1
    pageCalls.push({ kind, number, cursor, ids: result.map(row => row.id), query })
    return options.page ? options.page(kind, number, result, cursor) : result
  }
  class MemoryPrisma {
    middleware: any[] = []
    $use(fn: any) { this.middleware.push(fn) }
    async $disconnect() {}
    async call(params: Row): Promise<any> {
      let index = 0
      const next = (p: Row): Promise<any> => index < this.middleware.length ? this.middleware[index++](p, next) : Promise.resolve(this.finish(p))
      return next(params)
    }
    finish(p: Row) {
      if (p.model) {
        if (p.action === 'findMany') return p.model === 'FacturaEmitida' ? invoices.map(row => ({ id: row.id, origenSistema: 'ISPGestion', idExterno: '70001', facturaISPId: row.facturaISPId, total: Number(row.totalDecimal) }))
          : p.model === 'Factura' ? [{ id: 1, ispGestionId: 70001, total: 100 }] : []
        modelWrites.push(p)
        denied(`MODEL_WRITE:${p.model}:${p.action}`)
      }
      const first = p.args[0]
      const query = Array.isArray(first) ? { sql: first.join('?'), values: p.args.slice(1) } : first
      const sql = query.sql as string, values = query.values as any[]
      query.txId = activeTx
      rawCalls.push(query)
      if (sql === 'SET TRANSACTION READ ONLY') return 0
      assert.doesNotMatch(sql, /--|\/\*|\b(?:DELETE|CREATE|ALTER|DROP|TRUNCATE)\b/i)
      if (/^\s*INSERT\b/.test(sql)) {
        insertCalls.push(query)
        assert.match(sql, /^\s*INSERT INTO modo_facil_(?:propuestas|generaciones)_cobro/)
        if (sql.includes('INSERT INTO modo_facil_generaciones_cobro')) {
          assert.equal(current, null)
          current = values[0]
          return [{ id: current }]
        }
        proposalAttempts++
        if (proposalAttempts === controls.failProposalAttempt) throw Object.assign(new Error('MEMORY_P2028'), { code: 'P2028' })
        assert.match(sql, /ON CONFLICT \(generacion_id,movimiento_id\) DO NOTHING/)
        const [id, generacionId, movimientoId, importeMovimientoCentimos, metodo, nivel, estadoPropuesto, lineas, composicion, explicacion, fingerprint] = values
        assert.equal(generacionId, current)
        if (options.race || stored.some(row => row.generacionId === current && row.movimientoId === movimientoId)) return []
        stored.push({ id, propuestaId: id, generacionId, movimientoId, movimientoParId: null, importeMovimientoCentimos,
          metodo, nivel, estadoPropuesto, motivoNoRequiere: null, lineas: JSON.parse(lineas), composicion: JSON.parse(composicion), explicacion, fingerprint })
        return [{ id }]
      }
      assert.match(sql, /^\s*(?:SELECT|WITH bloques)\b/)
      if (sql.includes('to_regclass')) return sql.includes('AS ready') ? [{ ready: options.ready ?? true }] : [{ remittances: true, remittanceMap: false, confirming: false }]
      assert.match(sql, /\bLIMIT\s+(?:\?|\d+)/)
      if (sql.includes('FROM modo_facil_generaciones_cobro') && !sql.includes('FROM movimientos_bancarios') && !sql.includes('FROM modo_facil_propuestas_cobro')) return current ? [{ id: current, creadaAt: '2026-11-01T00:00:00.000Z', fuente: 'MEMORY_CURRENT' }] : []
      if (sql.includes('WITH bloques')) return []
      if (sql.includes('SELECT fe.id,fe.num_factura AS "numFactura" FROM facturas_emitidas fe')) {
        assert.match(sql, /fe.estado::text<>'ANULADA'/)
        assert.doesNotMatch(sql, /FROM movimientos_bancarios/)
        const texts = candidateTexts(sql, values)
        assert.ok(texts.length > 0 && texts.length <= 200, 'discovery text scope is physically bounded too')
        return keysetPage('references', query, options.forceReferences ?? invoices.filter(row => !row.anulada && row.numero && (/[^ -~]/u.test(row.numero)
          || texts.some(text => referenced(text, row.numero)))).map(row => ({ id: row.id, numFactura: row.numero })))
      }
      if (sql.includes('FROM facturas_emitidas fe')) {
        if (/LIMIT 2\s*$/.test(sql)) {
          controls.onNativeRead?.(values[0])
          nativeReads.push(values[0]); selected = invoices.find(row => values.includes(row.id)); return selected ? [selected] : []
        }
        if (sql.includes('candidate_text')) {
          assert.equal(values.at(-1), 201, 'unchanged native co-citation sentinel')
          const texts = candidateTexts(sql, values)
          return options.forceInvoiceUniverse ?? invoices.filter(row => row.id === selected?.id
            || row.numero && (/[^ -~]/u.test(row.numero) || texts.some(text => referenced(text, row.numero)))).sort((a, b) => a.id.localeCompare(b.id)).slice(0, 201)
        }
        if (sql.includes('WHERE fe.id IN')) return invoices.filter(row => values.includes(row.id))
        return selected ? [selected] : []
      }
      if (sql.includes('FROM movimientos_bancarios m')) {
        for (const guard of ["='SIN_DOCUMENTO'", 'm.duplicado_de_id IS NULL', 'm.importe>0', 'm.factura_id IS NULL', 'm.factura_emitida_id IS NULL',
          'm.gasto_id IS NULL', 'm.nomina_id IS NULL', 'm.entrega_a_cuenta_empleado_id IS NULL', 'NOT EXISTS (SELECT 1 FROM vinculos_movimiento_documento']) assert.ok(sql.includes(guard), guard)
        if (sql.includes('SELECT m.id,m.concepto')) return keysetPage('banks', query, banks.filter(eligible))
        assert.equal(values.at(-1), 201)
        return banks.filter(row => eligible(row) && row.fecha >= selected!.fecha
          && (referenced(bankText(row), selected!.numero) || matching.m8PartyKey(row.tercero ?? '') === matching.m8PartyKey(selected!.cliente ?? ''))).slice(0, 201)
      }
      if (sql.includes('FROM modo_facil_propuestas_cobro p')) {
        if (sql.includes('AS "importePropuesto"')) return stored.filter(row => row.generacionId === current && (values.includes(row.propuestaId) || !sql.includes('p.id IN'))).map(row => {
          const m = banks.find(item => item.id === row.movimientoId)!
          return { ...row, importePropuesto: row.importeMovimientoCentimos, fecha: m.fecha, banco: 'Banco sintético', cuentaAlias: null, concepto: m.concepto,
            importeBanco: Number(m.importeDecimal) * 100, cuentaId: m.cuentaId, estadoB4: m.estado, versionB4: m.version, referenciaBanco: m.referencia, infoAdicional: m.infoAdicional }
        })
        if (sql.includes("p.metodo IN ('REMESA_VENCIMIENTO'")) return stored.filter(row => row.generacionId === current && values.includes(row.movimientoId) && /^REMESA_/.test(row.metodo)).slice(0, 201)
        // Do not let the keyset cursor count as a movement/invoice claim.
        const claimStart = sql.indexOf('AND (')
        const claimValues = values.slice((sql.slice(0, claimStart).match(/\?/g) ?? []).length, -1)
        if (values.at(-1) === 2 && controls.onFinalConflict) {
          const inject = controls.onFinalConflict; controls.onFinalConflict = null; inject(stored)
        }
        return keysetPage('conflicts', query, stored.filter(row => row.generacionId === current && (claimValues.includes(row.movimientoId) || claimValues.includes(row.movimientoParId)
          || Array.isArray(row.composicion) && row.composicion.some((entry: Row) => claimValues.includes(entry.facturaEmitidaId.toLowerCase())))))
      }
      if (sql.includes('SELECT id::text AS "propuestaId",composicion FROM modo_facil_propuestas_cobro')) return stored.filter(row => values.includes(row.propuestaId)).map(row => ({ propuestaId: row.propuestaId, composicion: row.composicion }))
      if (sql.includes('FROM modo_facil_propuestas_cobro')) return stored.slice(0, 1)
      assert.fail(`Unexpected memory query: ${sql}`)
    }
    $queryRaw(query: any) { return this.call({ action: 'queryRaw', args: [query], runInTransaction: false }) }
    async $transaction(fn: any, settings: Row) {
      const id = ++transactions
      assert.equal(settings.isolationLevel, 'Serializable')
      assert.ok(Number.isInteger(settings.timeout) && settings.timeout > 0 && settings.timeout <= 30000)
      const before = structuredClone(stored), beforeCurrent = current
      const record: Row = { id, committed: false, queries: [] }
      txCalls.push(record)
      activeTx = id
      let closed = false
      const tx = { $queryRaw: (query: any) => {
        assert.equal(closed, false, 'a closed transaction cannot be used')
        record.queries.push(query)
        if (/FOR UPDATE/.test(query.sql) && nativeReads.length > 0) {
          if (controls.generationOnWrite) { current = controls.generationOnWrite; controls.generationOnWrite = null }
          if (controls.sourceOnWrite) { const mutate = controls.sourceOnWrite; controls.sourceOnWrite = null; mutate() }
        }
        return this.call({ action: 'queryRaw', args: [query], runInTransaction: true })
      } }
      record.tx = tx
      try {
        const result = await fn(tx)
        controls.onCommit?.(record, result)
        if (proposalAttempts > 0 && proposalAttempts === controls.failCommitAttempt && record.queries.some((q: Row) => /^\s*INSERT INTO modo_facil_propuestas_cobro/.test(q.sql))) {
          throw Object.assign(new Error('MEMORY_COMMIT_P2028'), { code: 'P2028' })
        }
        record.committed = true
        return result
      } catch (error) {
        stored.splice(0, stored.length, ...before)
        current = beforeCurrent
        record.error = error
        throw error
      } finally { closed = true; activeTx = 0 }
    }
  }
  function load(path: string): any {
    const file = resolve(path)
    if (cache.has(file)) return cache.get(file)
    const module = { exports: {} as Row }
    cache.set(file, module.exports)
    const deps: Row = {
      '@prisma/client': { Prisma, PrismaClient: MemoryPrisma }, crypto, 'node:crypto': crypto,
      '@/lib/impersonation-context': { trustedImpersonationContextResolutionFromRequest: async () => ({ status: 'absent' }) },
      '@/lib/impersonation-policy': { impersonationEnabled: () => false, impersonationActorListed: () => false, impersonationRequestAllowed: () => false },
      '@/lib/finanzas/conciliar-runtime': { conciliarRuntimeConfigured: () => null },
      '@/lib/finanzas/conciliar-recovery-lock-sql': { REVIEWED_CONCILIAR_RECOVERY_LOCK_SQL: new Set() },
      '@/lib/finanzas/reconciliation-core': amounts, './easy-collections-matching': matching,
      '@/lib/finanzas/reconciliation-proposals': proposals, './reconciliation-proposals': proposals,
      './easy-collections-core': easyCore, '@/lib/finanzas/easy-collections-core': easyCore,
      './conciliar-core': nativeCore, './conciliar-contract': nativeContract, './conciliar-issued-reference-core': nativeRefs,
      './conciliar-collection-reservation': reservations,
      './remittance-payment-receipts-db': unavailable, '@/lib/finanzas/remittance-payment-receipts-db': unavailable,
      './remittance-payment-receipts-core': unavailable, '@/lib/finanzas/remittance-payment-receipts-core': unavailable,
      './area3-remittance-map-db': unavailable, './conciliar-confirming': unavailable,
      '@/lib/finanzas/reconciliation-db': unavailable, '@/lib/finanzas/prototype-staging': unavailable,
      '@/lib/finanzas/reconciliation-auth': unavailable, '@/lib/permisos': unavailable,
    }
    const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
    // Same realm as the real native parser: its plain-object prototype check
    // must stay enabled. Process/global singleton state remains fixture-local.
    new Function('require', 'module', 'exports', 'process', 'globalThis', code)(
        (name: string) => {
          if (name in deps) return deps[name]
          if (name === '@/lib/prisma') return load('lib/prisma.ts')
          if (name === '@/lib/finanzas/easy-collections-preview') return load('lib/finanzas/easy-collections-preview.ts')
          if (name.startsWith('node:')) return local(name)
          if (['./conciliar-precheck-visual', './conciliar-projection-read', './conciliar-errors', './easy-collections-preview', './reconciliation-proposals-db'].includes(name)) return load(resolve(file, '..', name + '.ts'))
          // G7 has many other authorities, none invoked by the direct branch.
          if (file.endsWith('/conciliar-db.ts') || file.endsWith('/conciliar-projection-read.ts')) return unavailable
          if (name.startsWith('.')) return load(resolve(file, '..', name + '.ts'))
          throw new Error(`Unexpected import: ${file}: ${name}`)
        }, module, module.exports,
        { env: file.endsWith('/easy-collections-preview.ts') ? { NEXTAUTH_SECRET: 'memory-only-native-preview-secret-32' } : {} }, {})
    cache.set(file, module.exports)
    return module.exports
  }
  const prismaModule = load('lib/prisma.ts'), db = prismaModule.prisma as MemoryPrisma
  const adapter = load('lib/finanzas/conciliar-direct-proposals.ts')
  const reader = load('lib/finanzas/reconciliation-proposals-db.ts')
  const settings = { isolationLevel: 'Serializable', maxWait: 10000, timeout: 30000 }
  const runTx = <T,>(callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => db.$transaction(callback, settings)
  return { stored, rawCalls, insertCalls, modelWrites, pageCalls, nativeReads, snapshots, adapter, db, txCalls, controls, runTx,
    current: () => current, transactions: () => transactions,
    run: (actorId = 1) => adapter.materializeConciliarDirectProposalsBatched(actorId, runTx),
    readReviews: (ids: readonly string[]) => adapter.readConciliarDirectReviewSourcesBatched(ids, runTx),
    classify: (query: Row) => prismaModule.classifyPrisma5RawSqlStatement([query]),
  }
}
const syntheticId = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`
function exactUniverse(count: number) {
  const invoices = Array.from({ length: count }, (_, n) => invoice({ id: syntheticId(n), numero: `SYN26/${String(n).padStart(6, '0')}`, cliente: `Cliente ${n} SL` }))
  const banks = invoices.map((row, n) => bank({ id: `bank-${String(n).padStart(6, '0')}`, concepto: row.numero, tercero: row.cliente }))
  return { invoices, banks }
}
function exactStored(fi: Row, movement: Row, n: number): Row {
  const input = { v: 1 as const, movimientoId: movement.id, movimientoParId: null, importeMovimientoCentimos: 10000,
    metodo: 'REF_FACTURA' as const, nivel: 'EXACTA' as const, estadoPropuesto: 'JUSTIFICADO' as const, motivoNoRequiere: null,
    lineas: [{ tipo: 'DOCUMENTO' as const, tipoDocumento: 'FACTURA_EMITIDA' as const, sourceId: fi.id, importeCentimos: 10000 }] }
  return { id: syntheticId(n), propuestaId: syntheticId(n), generacionId: G, ...input, fingerprint: easyCore.easyCollectionFingerprint(input),
    composicion: [{ facturaEmitidaId: fi.id, numFactura: fi.numero, cliente: fi.cliente, importeCentimos: 10000, vencimiento: fi.vencimiento }] }
}
function writeTransactions(f: ReturnType<typeof fixture>) {
  return f.txCalls.filter(tx => tx.queries.some((q: Row) => /^\s*INSERT INTO modo_facil_propuestas_cobro/.test(q.sql)))
}
function retrySerialization(f: ReturnType<typeof fixture>) {
  return async <T,>(callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => {
    try { return await f.runTx(callback) }
    catch (error) {
      if ((error as { code?: string }).code !== 'P2034') throw error
      return f.runTx(callback)
    }
  }
}
function assertShortRealTransactions(f: ReturnType<typeof fixture>) {
  assert.equal(new Set(f.txCalls.map(tx => tx.tx)).size, f.txCalls.length, 'each callback receives a distinct real transaction object')
  assert.ok(f.rawCalls.every(query => query.txId > 0), 'no root-client query or transaction proxy')
  for (const tx of f.txCalls) {
    const reads = tx.queries.filter((q: Row) => q.sql.includes('FROM facturas_emitidas fe') && /LIMIT 2\s*$/.test(q.sql))
    assert.ok(reads.length <= 1, 'at most ONE expensive native FI reader per transaction')
  }
  for (const tx of writeTransactions(f)) {
    const inserts = tx.queries.filter((q: Row) => /^\s*INSERT INTO modo_facil_propuestas_cobro/.test(q.sql))
    assert.equal(inserts.length, 1, 'costly batches contain one proposal, below the 50 ceiling')
    const before = tx.queries.slice(0, tx.queries.indexOf(inserts[0]))
    assert.ok(before.some((q: Row) => /FOR UPDATE/.test(q.sql)), 'current generation locked in the write transaction')
    assert.ok(before.some((q: Row) => q.sql.includes('FROM facturas_emitidas fe') && /LIMIT 2\s*$/.test(q.sql)), 'native source read in the SAME write transaction')
    assert.ok(before.some((q: Row) => q.sql.includes('candidate_text') && q.sql.includes('FROM facturas_emitidas fe')), 'full native co-citation read before insert')
    assert.ok(before.some((q: Row) => q.sql.includes('FROM modo_facil_propuestas_cobro p') && q.values.at(-1) === 2)
      || before.some((q: Row) => /^\s*INSERT INTO modo_facil_generaciones_cobro/.test(q.sql)), 'exact existing claims rechecked before insert')
    for (const q of tx.queries) assert.equal(q.txId, tx.id)
  }
  assert.equal(f.modelWrites.length, 0)
  assert.ok(f.insertCalls.every(q => /^\s*INSERT INTO modo_facil_(?:propuestas|generaciones)_cobro/.test(q.sql)))
}

test('batched API uses distinct transactions; native FI/co-citation and write share the SAME real tx', async () => {
  const f = fixture(exactUniverse(3)), before = f.snapshots(), stats = await f.run()
  assert.equal(stats.referencesRead, 3); assert.equal(stats.m8Reads, 6)
  assert.equal(stats.inserted, 3); assert.equal(stats.generationId, G)
  assert.equal(stats.generationCreated, false); assert.equal(stats.conflicts, 0)
  assert.deepEqual(stats.reviewSources, []); assert.equal(f.snapshots(), before)
  assert.equal(writeTransactions(f).length, 3)
  assertShortRealTransactions(f)
  const first = f.rawCalls.findIndex(q => /^\s*INSERT/.test(q.sql))
  const discoveryReads = f.rawCalls.slice(0, first).filter(q => q.sql.includes('FROM facturas_emitidas fe') && /LIMIT 2\s*$/.test(q.sql))
  assert.equal(new Set(discoveryReads.map(q => q.values[0])).size, 3, 'entire native discovery finished before any insert')
  const saved = JSON.stringify(f.stored), again = await f.run()
  assert.equal(again.inserted, 0); assert.equal(again.existing, 3); assert.equal(again.m8Reads, 3)
  assert.equal(JSON.stringify(f.stored), saved)
})

test('P2028 on a later batch propagates without retry; prior commits survive and relaunch is duplicate-free', async () => {
  const f = fixture(exactUniverse(4))
  f.controls.failProposalAttempt = 2
  await assert.rejects(f.run(), { code: 'P2028' })
  assert.equal(f.stored.length, 1); assert.equal(writeTransactions(f).length, 2, 'no automatic P2028 retry')
  assert.equal(writeTransactions(f)[0].committed, true); assert.equal(writeTransactions(f)[1].committed, false)
  const first = JSON.stringify(f.stored[0]), stats = await f.run()
  assert.equal(stats.inserted, 3); assert.equal(stats.existing, 1); assert.equal(f.stored.length, 4)
  assert.equal(new Set(f.stored.map(row => row.fingerprint)).size, 4)
  assert.equal(JSON.stringify(f.stored[0]), first, 'committed proposal never overwritten')
  assertShortRealTransactions(f)
})

test('commit failure after insert rolls the batch back; counters and first generation are not leaked', async () => {
  const f = fixture({ ...exactUniverse(2), current: null })
  f.controls.failCommitAttempt = 1
  await assert.rejects(f.run(), { code: 'P2028' })
  assert.equal(f.current(), null); assert.equal(f.stored.length, 0); assert.equal(writeTransactions(f).length, 1)
  const stats = await f.run()
  assert.equal(stats.generationCreated, true); assert.equal(stats.inserted, 2); assert.equal(stats.existing, 0)
  assert.equal(f.stored.length, 2); assert.equal(new Set(f.stored.map(row => row.generacionId)).size, 1)
  assertShortRealTransactions(f)
})

test('251 references are exhausted by keyset, globally deduplicated across text scopes, then written in short batches', async () => {
  const universe = exactUniverse(251)
  universe.banks.push(bank({ id: 'zz-all-early', concepto: universe.invoices.map(fi => fi.numero).join(' '), tercero: 'Otro SL', fecha: '2026-09-01' }))
  const f = fixture(universe), stats = await f.run()
  assert.equal(stats.referencesRead, 251); assert.equal(stats.inserted, 251); assert.equal(stats.conflicts, 0)
  assert.equal(stats.m8Reads, 502)
  const pages = f.pageCalls.filter(p => p.kind === 'references')
  assert.ok(pages.some(p => p.cursor === universe.invoices[199].id && p.ids.includes(universe.invoices[250].id)))
  assert.ok(pages.filter(p => p.cursor !== null && p.ids.length === 0).length >= 2)
  const ids = pages.flatMap(p => p.ids)
  assert.ok(ids.filter(id => id === universe.invoices[0].id).length > 1, 'actual duplicate discovery across scopes')
  assert.equal(f.nativeReads.filter(id => id === universe.invoices[0].id).length, 2, 'once in global discovery, once in write tx')
  assert.equal(writeTransactions(f).length, 251)
  assertShortRealTransactions(f)
})

test('a conflict beyond the first 200 existing claims is found globally BEFORE any write and preserves sources', async () => {
  const universe = exactUniverse(2)
  const stored = Array.from({ length: 201 }, (_, n) => exactStored(universe.invoices[0], universe.banks[0], n))
  stored.push({ ...exactStored(universe.invoices[1], universe.banks[1], 999), movimientoId: 'another-bank', fingerprint: 'a'.repeat(64) })
  const f = fixture({ ...universe, stored }), before = JSON.stringify(f.stored), stats = await f.run()
  assert.equal(stats.inserted, 0); assert.equal(stats.existing, 1); assert.equal(stats.conflicts, 1)
  assert.ok(stats.blockers.includes('M8_CONFLICTO_PRESERVADO'))
  assert.equal(f.insertCalls.length, 0); assert.equal(JSON.stringify(f.stored), before)
  assert.deepEqual(f.pageCalls.filter(p => p.kind === 'conflicts').map(p => p.ids.length), [200, 2, 0])
})

test('co-cited FI on opposite discovery pages retains full native sibling evidence, never first-page uniqueness', async () => {
  const universe = exactUniverse(201), left = universe.invoices[0], right = universe.invoices[200]
  universe.banks[0].concepto = `${left.numero} ${right.numero}`; universe.banks.splice(200, 1)
  const f = fixture(universe), stats = await f.run()
  assert.equal(stats.referencesRead, 201); assert.equal(stats.inserted, 199)
  assert.ok(f.stored.every(row => ![left.id, right.id].includes(row.composicion[0].facturaEmitidaId)))
  assertShortRealTransactions(f)
})

test('native universe 201 sentinel blocks the entire population before ANY generation/proposal insert', async () => {
  for (const options of [
    { banks: Array.from({ length: 201 }, (_, n) => bank({ id: `bank-${String(n).padStart(6, '0')}` })) },
    { forceInvoiceUniverse: Array.from({ length: 201 }, (_, n) => invoice({ id: n === 0 ? A : syntheticId(n) })) },
  ]) {
    const f = fixture({ ...options, current: null })
    await assert.rejects(f.run(), { code: 'M8_UNIVERSO_TRUNCADO' })
    assert.equal(f.insertCalls.length, 0); assert.equal(f.current(), null)
  }
})

test('residual remains a source-only review without UUID/fingerprint, confirmation token or derived EXACTA', async () => {
  const f = fixture({ banks: [bank({ importeDecimal: '100.05' })] }), stats = await f.run()
  assert.equal(stats.inserted, 0); assert.equal(stats.reviews, 1); assert.equal(stats.reviewSources.length, 1)
  assert.equal(stats.reviewSources[0].residualCentimos, 5); assert.equal(stats.reviewSources[0].seleccionable, false)
  assert.equal(Object.hasOwn(stats.reviewSources[0], 'propuestaId'), false)
  assert.equal(Object.hasOwn(stats.reviewSources[0], 'fingerprint'), false); assert.equal(f.insertCalls.length, 0)
})

test('generation changes after discovery fail closed without silently switching generations', async () => {
  const f = fixture(exactUniverse(2))
  f.controls.generationOnWrite = OLD
  await assert.rejects(f.run(), { code: 'M8_GENERACION_ACTUAL_CAMBIADA' })
  assert.equal(f.insertCalls.length, 0)
})

test('source changes after discovery are re-read in final tx and abort without a stale insert', async () => {
  const universe = exactUniverse(2), f = fixture(universe)
  f.controls.sourceOnWrite = () => { universe.banks[0].importeDecimal = '100.01' }
  await assert.rejects(f.run(), { code: 'M8_FUENTE_CAMBIADA' })
  assert.equal(f.insertCalls.length, 0)
})

for (const kind of ['banks', 'references', 'conflicts'] as const) {
  test(`batched ${kind}: repeated keyset fails closed before any write`, async () => {
    const stored = kind === 'conflicts' ? [exactStored(invoice(), bank(), 1)] : []
    let first: Row | undefined
    const f = fixture({ stored, page: (type, _n, rows, cursor) => {
      if (type !== kind) return rows
      if (cursor === null) { first = rows[0]; return rows }
      return first ? [first] : rows
    } })
    await assert.rejects(f.run(), { code: `M8_${kind === 'banks' ? 'BANCOS' : kind === 'references' ? 'REFERENCIAS' : 'CONFLICTOS'}_PAGINACION_DUPLICADA` })
    assert.equal(f.insertCalls.length, 0)
  })
}

test('batched templates keep the actual singleton SQL classifier, no ACL grants or maintenance exceptions', async () => {
  for (const current of [G, null]) {
    const f = fixture({ current }); await f.run()
    const ownQueries = f.rawCalls.filter(q => q.sql.includes('AS ready LIMIT 1')
      || q.sql.includes('SELECT id::text AS id FROM modo_facil_generaciones_cobro')
      || q.sql.includes('SELECT m.id,m.concepto,m.referencia')
      || q.sql.includes('SELECT fe.id,fe.num_factura AS "numFactura" FROM facturas_emitidas fe')
      || q.sql.includes('SELECT p.id::text AS id,p.movimiento_id')
      || q.sql.includes('SELECT id::text AS id FROM modo_facil_propuestas_cobro ORDER BY id LIMIT 1')
      || /^\s*INSERT INTO modo_facil_/.test(q.sql))
    for (const q of ownQueries) assert.notEqual(f.classify(q), 'unknown', q.sql)
  }
  const f = fixture()
  await assert.rejects(f.run(0), { code: 'VALIDATION_ERROR' })
  assert.equal(f.transactions(), 0); assert.equal(f.rawCalls.length, 0)
})

for (const changedComposition of [false, true]) {
  test(`final tx rechecks a newly appeared ${changedComposition ? 'conflicting composition' : 'identical fingerprint/composition'} without overwrite`, async () => {
    const universe = exactUniverse(1), f = fixture(universe)
    const row = exactStored(universe.invoices[0], universe.banks[0], 99)
    if (changedComposition) row.composicion[0].cliente = 'No es el cliente actual'
    f.controls.onFinalConflict = rows => rows.push(row)
    const stats = await f.run()
    assert.equal(stats.inserted, 0)
    assert.equal(stats.existing, changedComposition ? 0 : 1)
    assert.equal(stats.conflicts, changedComposition ? 1 : 0)
    assert.equal(f.stored.length, 1)
    assert.deepEqual(f.stored[0], row)
    assert.equal(f.insertCalls.length, 0, 'new claim handled before INSERT in the final tx')
  })
}

test('global candidate claims from different FI transactions cannot pick a winner by read/batch order', async () => {
  const universe = exactUniverse(2), [left, right] = universe.invoices
  const movement = universe.banks[0]
  universe.banks = [movement, bank({ id: 'zz-early-discovery', concepto: `${left.numero} ${right.numero}`, tercero: 'Otro SL', fecha: '2026-09-01' })]
  const f = fixture(universe)
  f.controls.onNativeRead = id => {
    if (id === right.id) { movement.concepto = right.numero; movement.tercero = right.cliente }
  }
  const stats = await f.run()
  assert.equal(stats.referencesRead, 2); assert.equal(stats.m8Reads, 2)
  assert.equal(stats.inserted, 0); assert.equal(stats.conflicts, 2)
  assert.ok(stats.blockers.includes('M8_CONFLICTO_PRESERVADO'))
  assert.equal(f.insertCalls.length, 0, 'ALL FI claims reconciled globally before any write')
  assertShortRealTransactions(f)
})

test('ON CONFLICT insert race is preserved, not retried or marked as a successful proposal', async () => {
  const f = fixture({ race: true }), stats = await f.run()
  assert.equal(stats.inserted, 0); assert.equal(stats.conflicts, 1)
  assert.equal(f.stored.length, 0)
  assert.equal(writeTransactions(f).length, 1)
  assert.ok(stats.blockers.includes('M8_CONFLICTO_PRESERVADO'))
})


test('P2034 after a residual discovery callback rolls back its diagnostics, sources and m8Reads before an exact retry', async () => {
  const movement = bank({ importeDecimal: '100.05' }), f = fixture({ banks: [movement] })
  let rolledBack: any
  f.controls.onCommit = (_record, result) => {
    if (!result?.stats?.reviewSources.length || rolledBack) return
    rolledBack = result
    assert.equal(result.stats.m8Reads, 1)
    assert.equal(result.stats.diagnostics[0].code, 'M8_RESIDUAL_SIN_PUENTE_NATIVO')
    movement.importeDecimal = '100'
    throw Object.assign(new Error('MEMORY_COMMIT_P2034'), { code: 'P2034' })
  }
  const stats = await f.adapter.materializeConciliarDirectProposalsBatched(1, retrySerialization(f))
  assert.ok(rolledBack, 'the first callback returned a residual before its commit failed')
  assert.equal(stats.referencesRead, 1); assert.equal(stats.m8Reads, 2, 'only committed discovery and write recheck are counted')
  assert.equal(f.nativeReads.length, 3, 'the physical failed attempt really ran')
  assert.equal(stats.inserted, 1); assert.equal(stats.reviews, 0); assert.equal(stats.conflicts, 0)
  assert.deepEqual(stats.diagnostics, []); assert.deepEqual(stats.reviewSources, []); assert.deepEqual(stats.blockers, [])
  assert.equal(f.txCalls.filter(tx => tx.error?.code === 'P2034').length, 1)
  assertShortRealTransactions(f)
})

test('P2034 discovery retry preserves earlier committed residuals exactly and never adds the rolled-back sibling', async () => {
  const universe = exactUniverse(2), [left, right] = universe.invoices
  universe.banks[0].importeDecimal = '100.03'; universe.banks[1].importeDecimal = '100.05'
  const f = fixture(universe)
  let failed = false
  f.controls.onCommit = (_record, result) => {
    if (failed || !result?.stats?.reviewSources.some((source: Row) => source.facturaEmitidaId === right.id)) return
    failed = true
    universe.banks[1].importeDecimal = '100'
    throw Object.assign(new Error('MEMORY_COMMIT_P2034'), { code: 'P2034' })
  }
  const stats = await f.adapter.materializeConciliarDirectProposalsBatched(1, retrySerialization(f))
  assert.equal(failed, true); assert.equal(stats.referencesRead, 2); assert.equal(stats.m8Reads, 3)
  assert.equal(stats.inserted, 1); assert.equal(stats.reviews, 1)
  assert.deepEqual(stats.diagnostics, [{ facturaEmitidaId: left.id, movimientoId: universe.banks[0].id,
    code: 'M8_RESIDUAL_SIN_PUENTE_NATIVO', residualCentimos: 3 }])
  assert.equal(stats.reviewSources.length, 1); assert.equal(stats.reviewSources[0].facturaEmitidaId, left.id)
  assert.equal(stats.reviewSources[0].residualCentimos, 3); assert.deepEqual(stats.blockers, [])
  assertShortRealTransactions(f)
})

test('initial generation callback publishes its stats only after a successful P2034 retry commit', async () => {
  const f = fixture({ banks: [] })
  let failed = false, first: any
  f.controls.onCommit = (record, result) => {
    if (failed || !record.queries.some((q: Row) => q.sql.includes('AS ready LIMIT 1'))) return
    failed = true; first = result
    assert.equal(result.generationId, G)
    // The executor owns commit; even a rejected result must not be the global stats.
    result.blockers.push('ROLLED_BACK_INITIAL'); result.m8Reads = 99
    throw Object.assign(new Error('MEMORY_COMMIT_P2034'), { code: 'P2034' })
  }
  const stats = await f.adapter.materializeConciliarDirectProposalsBatched(1, retrySerialization(f))
  assert.equal(failed, true); assert.notEqual(stats, first)
  assert.equal(stats.generationId, G); assert.equal(stats.m8Reads, 0); assert.deepEqual(stats.blockers, [])
  assert.deepEqual(stats.diagnostics, []); assert.deepEqual(stats.reviewSources, [])
})

for (const change of ['capacity', 'reference', 'customer', 'residual', 'dates'] as const) {
  test(`fresh residual review reader replaces the old ${change} from current native sources`, async () => {
    const fi = invoice(), movement = bank({ importeDecimal: '100.05' }), f = fixture({ invoices: [fi], banks: [movement] })
    const old = (await f.run()).reviewSources[0], saved = structuredClone(old)
    const expected: Row = { ...old }
    if (change === 'capacity') {
      fi.asignado = '2500'; expected.capacidadPendienteCentimos = 7500; expected.residualCentimos = 2505
    } else if (change === 'reference') {
      fi.numero = 'DRAX26/109'; movement.concepto = 'Factura DRAX26/109'; expected.numeroFactura = fi.numero
    } else if (change === 'customer') {
      fi.cliente = 'Cliente actual SL'; movement.tercero = fi.cliente; expected.cliente = fi.cliente
    } else if (change === 'residual') {
      movement.importeDecimal = '100.09'; expected.importeBancoCentimos = 10009; expected.residualCentimos = 9
    } else {
      fi.fecha = '2026-10-15'; movement.fecha = '2026-11-15'; expected.fechaFactura = fi.fecha; expected.fechaBanco = movement.fecha
    }
    const beforeTx = f.txCalls.length, beforeRaw = f.rawCalls.length
    const sources = await f.readReviews([old.facturaEmitidaId])
    assert.deepEqual(sources, [expected]); assert.deepEqual(old, saved, 'old materialization result stays untouched')
    assert.equal(f.txCalls.length - beforeTx, 1)
    const freshQueries = f.rawCalls.slice(beforeRaw)
    assert.equal(freshQueries.filter(q => q.sql.includes('FROM facturas_emitidas fe') && /LIMIT 2\s*$/.test(q.sql)).length, 1)
    assert.ok(freshQueries.every(q => !/^\s*INSERT\b/.test(q.sql)))
    assert.ok(freshQueries.every(q => !q.sql.includes('SELECT m.id,m.concepto') && !q.sql.includes('SELECT fe.id,fe.num_factura AS "numFactura" FROM facturas_emitidas fe')
      && !/FOR UPDATE/.test(q.sql)), 'helper does not rerun discovery or materialization generation locks')
    assert.equal(sources[0].seleccionable, false)
    for (const key of ['propuestaId', 'fingerprint', 'estadoPropuesto', 'lineas']) assert.equal(Object.hasOwn(sources[0], key), false)
    assert.equal(f.insertCalls.length, 0); assertShortRealTransactions(f)
  })
}

for (const change of ['exact', 'invoice-404', 'bank-disappeared', 'bank-reference', 'invoice-reference', 'capacity-exhausted'] as const) {
  test(`fresh residual review reader discards the old source after ${change}, never confirms it`, async () => {
    const fi = invoice(), movement = bank({ importeDecimal: '100.05' }), invoices = [fi], banks = [movement]
    const f = fixture({ invoices, banks }), stats = await f.run(), old = structuredClone(stats.reviewSources)
    assert.equal(old.length, 1)
    if (change === 'exact') movement.importeDecimal = '100'
    else if (change === 'invoice-404') invoices.splice(0)
    else if (change === 'bank-disappeared') banks.splice(0)
    else if (change === 'bank-reference') movement.concepto = 'Transferencia sin referencia'
    else if (change === 'invoice-reference') fi.numero = 'DISTINTA26/999'
    else fi.asignado = '10000'
    const before = f.nativeReads.length
    assert.deepEqual(await f.readReviews([A]), [])
    assert.equal(f.nativeReads.length - before, 1, 'one fresh native reader, including native 404')
    assert.deepEqual(stats.reviewSources, old); assert.equal(f.insertCalls.length, 0); assert.equal(f.stored.length, 0)
    assertShortRealTransactions(f)
  })
}

test('fresh residual reader P2034 replay never returns a source from a rolled-back callback', async () => {
  const movement = bank({ importeDecimal: '100.05' }), f = fixture({ banks: [movement] })
  let first: any
  f.controls.onCommit = (_record, result) => {
    if (first || !Array.isArray(result) || !result.length) return
    first = structuredClone(result)
    movement.importeDecimal = '100'
    throw Object.assign(new Error('MEMORY_COMMIT_P2034'), { code: 'P2034' })
  }
  const sources = await f.adapter.readConciliarDirectReviewSourcesBatched([A], retrySerialization(f))
  assert.equal(first[0].residualCentimos, 5); assert.deepEqual(sources, [])
  assert.equal(f.nativeReads.length, 2); assert.equal(f.txCalls[0].committed, false); assert.equal(f.txCalls[1].committed, true)
  assert.equal(f.insertCalls.length, 0); assertShortRealTransactions(f)
})

test('fresh residual reader returns only the changed source from the committed P2034 retry', async () => {
  const fi = invoice(), movement = bank({ importeDecimal: '100.05' }), f = fixture({ invoices: [fi], banks: [movement] })
  let failed = false
  f.controls.onCommit = (_record, result) => {
    if (failed || !Array.isArray(result) || !result.length) return
    failed = true; fi.asignado = '2500'; fi.cliente = 'Cliente nuevo SL'; movement.tercero = fi.cliente
    movement.importeDecimal = '100.09'
    throw Object.assign(new Error('MEMORY_COMMIT_P2034'), { code: 'P2034' })
  }
  const sources = await f.adapter.readConciliarDirectReviewSourcesBatched([A], retrySerialization(f))
  assert.equal(sources.length, 1); assert.equal(sources[0].cliente, fi.cliente)
  assert.equal(sources[0].capacidadPendienteCentimos, 7500); assert.equal(sources[0].residualCentimos, 2509)
  assert.equal(sources[0].importeBancoCentimos, 10009); assert.equal(sources[0].seleccionable, false)
  assert.equal(f.nativeReads.length, 2); assert.equal(f.insertCalls.length, 0)
})

test('fresh residual reader propagates P2028 commit failures without internal or executor P2028 retries', async () => {
  const f = fixture({ banks: [bank({ importeDecimal: '100.05' })] })
  f.controls.onCommit = () => { throw Object.assign(new Error('MEMORY_COMMIT_P2028'), { code: 'P2028' }) }
  await assert.rejects(f.adapter.readConciliarDirectReviewSourcesBatched([A], retrySerialization(f)), { code: 'P2028' })
  assert.equal(f.nativeReads.length, 1); assert.equal(f.txCalls.length, 1); assert.equal(f.txCalls[0].committed, false)
  assert.equal(f.insertCalls.length, 0)
})

test('fresh residual reader validates all IDs and the 500 input ceiling before opening transactions', async () => {
  const f = fixture()
  for (const ids of [[A, 'not-a-uuid'], [''], [' ' + A], [null], [1], new Array(1), Array.from({ length: 501 }, () => A), null]) {
    await assert.rejects(f.readReviews(ids as any), { code: 'VALIDATION_ERROR', status: 400 })
  }
  assert.equal(f.txCalls.length, 0); assert.equal(f.rawCalls.length, 0)
  assert.deepEqual(await f.readReviews([]), []); assert.equal(f.txCalls.length, 0)
})

test('fresh residual reader deduplicates unique FI IDs case-insensitively and accepts exactly 500 inputs', async () => {
  const universe = exactUniverse(2)
  universe.banks[0].importeDecimal = '100.03'; universe.banks[1].importeDecimal = '100.05'
  const f = fixture(universe), [left, right] = universe.invoices
  const sources = await f.readReviews(Array.from({ length: 500 }, (_, n) => n % 2 ? left.id.toUpperCase() : right.id))
  assert.equal(sources.length, 2); assert.equal(f.txCalls.length, 2)
  assert.deepEqual(new Set(f.nativeReads), new Set([left.id, right.id]))
  assert.deepEqual(sources.map((source: Row) => source.residualCentimos).sort((a: number, b: number) => a - b), [3, 5])
  assert.equal(f.insertCalls.length, 0); assertShortRealTransactions(f)
})

// The discovery backend above remains a SQL substring/compact superset, NOT the
// native boundary predicate. These cases must really reach SQL discovery and
// then be removed before readPropuestasFacturaM8Tx (including its native SQL).
for (const [numero, concepto] of [
  ['1', 'Transferencia código 26108'],
  ['20', 'IBAN ES9121000418450200051332'],
  ['1', 'Factura 1'],
  ['20', 'Factura 20'],
  ['123456', 'Código X123456Y'],
  ['SER26/108', 'Código XSER26/108Y'],
  ['ÅB26/108', 'Código XÅB26/108Y'],
  ['ÅB26/108', 'Transferencia sin referencia'],
] as const) {
  test(`native literal preselection prunes ${numero} in ${concepto} without ANY M8 read`, async () => {
    const fi = invoice({ numero }), movement = bank({ concepto })
    assert.equal(matching.literal(bankText(movement), numero), false)
    const native = matching.proposeM8Collections({ facturaId: A,
      facturas: [{ id: A, numero, cliente: fi.cliente, fecha: fi.fecha, vencimiento: fi.vencimiento,
        objetivoCentimos: 10000, asignadoCentimos: 0, stale: false }],
      movimientos: [{ ...movement, importeCentimos: 10000 }] })
    assert.ok(native.every(row => row.metodo !== 'REFERENCIA'), 'native negative stays negative; no changed baseline')
    const f = fixture({ invoices: [fi], banks: [movement], current: null }), stats = await f.run()
    assert.equal(stats.referencesRead, 1, 'count the actual discovered SQL superset ID, not the filtered population')
    assert.ok(f.pageCalls.some(page => page.kind === 'references' && page.ids.includes(A)))
    assert.equal(stats.m8Reads, 0); assert.deepEqual(f.nativeReads, [])
    assert.equal(stats.inserted, 0); assert.equal(f.insertCalls.length, 0); assert.equal(f.current(), null)
    assert.ok(f.rawCalls.every(q => !/LIMIT 2\s*$/.test(q.sql)), 'no costly native FI reader was entered')
  })
}

for (const [numero, text, field] of [
  ['123456', 'Factura (123456).', 'concepto'],
  ['SER26/108', '(SER26/108)', 'referencia'],
  ['SER 26/108', 'SER 2 6 / 1 0 8', 'infoAdicional'],
  ['SER-26/108', 'SER - 26 / 108', 'concepto'],
  ['DRAX26/108', 'Factura DRAX26/108', 'concepto'],
  ['DRAX26/108', 'Factura Numero Drax26108', 'referencia'],
  ['DRAX26108', 'Factura DRAX26 / 108', 'infoAdicional'],
  ['ÅB26/108', 'Factura (A\u030AB26 / 108)', 'concepto'],
  ['ＳＥＲ２６／１０８', 'Factura SER26/108', 'concepto'],
  ['ΐ26/108', 'Factura (ΐ26/108)', 'concepto'],
] as const) {
  test(`native positive ${numero} in ${field} survives unchanged literal/compact preselection`, async () => {
    const fi = invoice({ numero }), movement = bank({ concepto: 'Transferencia', [field]: text })
    assert.equal(matching.literal(bankText(movement), numero), true)
    const f = fixture({ invoices: [fi], banks: [movement] }), stats = await f.run()
    assert.equal(stats.referencesRead, 1)
    assert.ok(f.nativeReads.includes(A), 'native authority must actually be called for every literal positive')
    assert.ok(stats.m8Reads >= 1)
    assert.equal(stats.inserted, 1, 'full native authority, not the preselector, validates the same positive')
    assertShortRealTransactions(f)
  })
}

for (const kind of ['co-citation', 'duplicate-number', 'same-FI-two-banks'] as const) {
  test(`preselection preserves native global blocking for ${kind}`, async () => {
    const left = invoice(), right = invoice({ id: B, numero: kind === 'duplicate-number' ? left.numero : 'DRAX26/109' })
    const movement = bank({ concepto: kind === 'co-citation' ? `${left.numero} ${right.numero}` : left.numero })
    const options = kind === 'same-FI-two-banks'
      ? { invoices: [left], banks: [movement, bank({ id: 'bank-synthetic-two', concepto: left.numero })] }
      : { invoices: [left, right], banks: [movement] }
    const f = fixture(options), stats = await f.run()
    assert.equal(stats.referencesRead, options.invoices.length)
    assert.equal(stats.m8Reads, options.invoices.length, 'all referenced FI get their full native read before global resolution')
    assert.deepEqual(new Set(f.nativeReads), new Set(options.invoices.map(fi => fi.id)))
    assert.equal(stats.inserted, 0); assert.equal(f.insertCalls.length, 0)
    assert.ok(stats.reviews > 0, 'native ambiguity/co-citation remains visible rather than a selected winner')
    assertShortRealTransactions(f)
  })
}

test('missing discovery numFactura fails closed, never substitutes an invented fixture reference', async () => {
  const f = fixture({ forceReferences: [{ id: A }] })
  await assert.rejects(f.run(), { code: 'M8_REFERENCIAS_INVALIDAS' })
  assert.deepEqual(f.nativeReads, []); assert.equal(f.insertCalls.length, 0)
})

test('mixed SQL superset keeps its global reference count but only the native-valid FI is read and rechecked', async () => {
  const valid = invoice({ id: P, numero: '123456' })
  const invoices = [invoice({ numero: '1' }), invoice({ id: B, numero: '20' }), valid]
  const movement = bank({ concepto: 'Factura (123456). IBAN ES9121000418450200051332' })
  const f = fixture({ invoices, banks: [movement] }), stats = await f.run()
  assert.equal(stats.referencesRead, 3, 'all three IDs really match SQL substring discovery')
  assert.equal(stats.m8Reads, 2, 'one native discovery plus the unchanged native write-transaction recheck')
  assert.deepEqual(f.nativeReads, [P, P])
  assert.equal(stats.inserted, 1); assert.equal(stats.conflicts, 0)
  assert.equal(f.stored[0].composicion[0].facturaEmitidaId, P)
  assert.ok(f.rawCalls.some(q => q.sql.includes('candidate_text') && q.sql.includes('FROM facturas_emitidas fe')
    && q.values.at(-1) === 201), 'full native sibling universe still read; never a preselected singleton replacement')
  assertShortRealTransactions(f)
})
