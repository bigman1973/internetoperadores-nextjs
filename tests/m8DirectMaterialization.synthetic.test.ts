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
type Options = { invoices?: Row[]; banks?: Row[]; current?: string | null; stored?: Row[]; ready?: boolean; forceReferences?: Row[]; forceInvoiceUniverse?: Row[]; race?: boolean }
function fixture(options: Options = {}) {
  const invoices = options.invoices ?? [invoice()]
  const banks = options.banks ?? [bank()]
  const stored = structuredClone(options.stored ?? [])
  let current = options.current === undefined ? G : options.current
  let selected: Row | undefined
  let transactions = 0
  const rawCalls: Row[] = [], modelWrites: Row[] = [], insertCalls: Row[] = []
  const snapshots = () => JSON.stringify([invoices, banks])
  const cache = new Map<string, any>()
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
      if (sql.includes('SELECT fe.id FROM facturas_emitidas fe')) {
        assert.equal(values.at(-1), 501)
        assert.match(sql, /fe.estado::text<>'ANULADA'/)
        assert.doesNotMatch(sql, /FROM movimientos_bancarios/)
        return options.forceReferences ?? invoices.filter(row => !row.anulada && row.numero && (/[\u0080-\uffff]/u.test(row.numero)
          || banks.filter(eligible).some(m => referenced(bankText(m), row.numero)))).map(row => ({ id: row.id })).slice(0, 501)
      }
      if (sql.includes('FROM facturas_emitidas fe')) {
        if (/LIMIT 2\s*$/.test(sql)) { selected = invoices.find(row => values.includes(row.id)); return selected ? [selected] : [] }
        if (sql.includes('candidate_text')) return options.forceInvoiceUniverse ?? invoices.filter(row => row.id === selected?.id
          || row.numero && (/[\u0080-\uffff]/u.test(row.numero) || banks.some(m => referenced(bankText(m), row.numero)))).slice(0, 201)
        if (sql.includes('WHERE fe.id IN')) return invoices.filter(row => values.includes(row.id))
        return selected ? [selected] : []
      }
      if (sql.includes('FROM movimientos_bancarios m')) {
        for (const guard of ["='SIN_DOCUMENTO'", 'm.duplicado_de_id IS NULL', 'm.importe>0', 'm.factura_id IS NULL', 'm.factura_emitida_id IS NULL',
          'm.gasto_id IS NULL', 'm.nomina_id IS NULL', 'm.entrega_a_cuenta_empleado_id IS NULL', 'NOT EXISTS (SELECT 1 FROM vinculos_movimiento_documento']) assert.ok(sql.includes(guard), guard)
        if (sql.includes('SELECT m.id,m.concepto')) return banks.filter(eligible).slice(0, 501)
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
        assert.equal(values.at(-1), 1001)
        return stored.filter(row => row.generacionId === current && (values.includes(row.movimientoId) || values.includes(row.movimientoParId)
          || row.composicion.some((entry: Row) => values.includes(entry.facturaEmitidaId)))).slice(0, 1001)
      }
      if (sql.includes('SELECT id::text AS "propuestaId",composicion FROM modo_facil_propuestas_cobro')) return stored.filter(row => values.includes(row.propuestaId)).map(row => ({ propuestaId: row.propuestaId, composicion: row.composicion }))
      if (sql.includes('FROM modo_facil_propuestas_cobro')) return stored.slice(0, 1)
      assert.fail(`Unexpected memory query: ${sql}`)
    }
    $queryRaw(query: any) { return this.call({ action: 'queryRaw', args: [query], runInTransaction: false }) }
    async $transaction(fn: any, settings: Row) {
      transactions++
      assert.ok(['Serializable', 'RepeatableRead'].includes(settings.isolationLevel))
      const tx = { $queryRaw: (query: any) => this.call({ action: 'queryRaw', args: [query], runInTransaction: true }),
        $executeRaw: (strings: any, ...values: any[]) => this.call({ action: 'executeRaw', args: [strings, ...values], runInTransaction: true }) }
      return fn(tx)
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
  const settings = { isolationLevel: 'Serializable', maxWait: 10000, timeout: 45000 }
  return { stored, rawCalls, insertCalls, modelWrites, snapshots, adapter, db,
    current: () => current, transactions: () => transactions,
    run: (actorId = 1) => db.$transaction((tx: any) => adapter.materializeConciliarDirectProposalsTx(tx, actorId), settings),
    read: () => db.$transaction((tx: any) => reader.readPropuestasFacturaM8Tx(tx, A), settings),
    readPublic: () => reader.readPropuestasFacturaM8(A),
    native: () => load('lib/finanzas/conciliar-db.ts'),
    preview: () => db.$transaction((tx: any) => load('lib/finanzas/easy-collections-db.ts').readEasyCollectionsPreviewTx(tx, { nivel: 'EXACTA', limit: 25, offset: 0 }, 1), settings),
    preflight: (selection: Row) => db.$transaction((tx: any) => load('lib/finanzas/easy-collections-db.ts').preflightEasyCollectionSelectionTx(tx, selection), settings),
    verifyPreview: (token: string, selected: Row[]) => load('lib/finanzas/easy-collections-preview.ts').verifyEasyCollectionsPreview(token, 1, selected),
    classify: (query: Row) => prismaModule.classifyPrisma5RawSqlStatement([query]),
  }
}
function g7(f: ReturnType<typeof fixture>, row: Row, m = bank()) {
  return f.native().collectionProjectionForMovement({ ...m, importeCentimos: Number(m.importeDecimal) * 100, versionB4: m.version, banco: 'Banco sintético', cuenta: null },
    { ...row, importeCentimos: row.importeMovimientoCentimos }, new Map([[A, '2026-10-01']]), ['DRAX26/108', 'DRAX26/96'])
}

test('M8 tx helper keeps native sources internal; public wrapper retains one RR/RO and exact public shape', async () => {
  const f = fixture(), before = f.snapshots()
  const internal = await f.read()
  assert.equal(internal.propuestas[0].confianza, 'ALTA')
  assert.equal(internal.fuentesM8.movimientos.length, 1)
  const count = f.transactions()
  const publicResult = await f.readPublic()
  assert.equal(f.transactions(), count + 1)
  assert.equal(publicResult.noEscrituras, true)
  assert.equal(Object.hasOwn(publicResult, 'fuentesM8'), false)
  assert.equal(f.insertCalls.length, 0)
  assert.equal(f.snapshots(), before)
})
test('one exact compact reference inserts a REAL native UUID/fingerprint/composition; G7, preview and confirmation preflight agree independently', async () => {
  const f = fixture(), before = f.snapshots(), stats = await f.run()
  assert.equal(stats.inserted, 1)
  assert.equal(stats.generationId, G)
  assert.equal(stats.generationCreated, false)
  assert.equal(stats.reviews, 0)
  const row = f.stored[0]
  assert.match(row.propuestaId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  assert.equal(row.metodo, 'REF_FACTURA')
  assert.equal(row.nivel, 'EXACTA')
  assert.equal(easyCore.parseEasyCollectionLines(row.lineas, 10000, 'JUSTIFICADO', null).length, 1)
  assert.equal(row.fingerprint, easyCore.easyCollectionFingerprint({ v: 1, movimientoId: row.movimientoId, movimientoParId: null,
    importeMovimientoCentimos: 10000, metodo: 'REF_FACTURA', nivel: 'EXACTA', estadoPropuesto: 'JUSTIFICADO', motivoNoRequiere: null, lineas: row.lineas }))
  assert.equal(row.composicion.length, 1)
  assert.equal(row.composicion[0].facturaEmitidaId, A)
  assert.equal(g7(f, row).row.color, 'VERDE')
  const preview = await f.preview()
  assert.equal(preview.items.length, 1)
  assert.equal(preview.items[0].seleccionable, true)
  const selection = { propuestaId: row.propuestaId, movimientoId: row.movimientoId, fingerprint: row.fingerprint }
  assert.equal(f.verifyPreview(preview.previewToken, [selection]), true)
  const checked = await f.preflight(selection)
  assert.equal(checked.fingerprint, row.fingerprint)
  assert.equal(f.modelWrites.length, 0)
  assert.equal(f.snapshots(), before)
  assert.equal(f.insertCalls.length, 1, 'no generation, B4 wrapper, confirmation, FI/ISP or audit write')
  for (const query of f.rawCalls.filter(query => query.sql.includes('SELECT fe.id FROM facturas_emitidas fe') || /^\s*INSERT/.test(query.sql))) assert.notEqual(f.classify(query), 'unknown', query.sql)
})
test('idempotent append preserves the native proposal and does not mint another generation', async () => {
  const f = fixture()
  await f.run()
  const before = JSON.stringify(f.stored)
  const stats = await f.run()
  assert.equal(stats.inserted, 0)
  assert.equal(stats.existing, 1)
  assert.equal(stats.conflicts, 0)
  assert.equal(JSON.stringify(f.stored), before)
  assert.equal(f.current(), G)
})
test('/96 residual 5 cents stays a review/non-green; native cannot close it without inventing a difference', async () => {
  const m = bank({ concepto: 'DRAX26/96', importeDecimal: '100.05' })
  const f = fixture({ invoices: [invoice({ numero: 'DRAX26/96' })], banks: [m] })
  const stats = await f.run()
  assert.equal(stats.inserted, 0)
  assert.equal(stats.reviews, 1)
  assert.equal(stats.diagnostics[0].code, 'M8_RESIDUAL_SIN_PUENTE_NATIVO')
  assert.equal(stats.diagnostics[0].residualCentimos, 5)
  assert.equal(f.insertCalls.length, 0)
  assert.equal(stats.reviewSources.length, 1)
  assert.equal(stats.reviewSources[0].facturaEmitidaId, A)
  assert.equal(stats.reviewSources[0].capacidadPendienteCentimos, 10000)
  assert.equal(stats.reviewSources[0].residualCentimos, 5)
  assert.equal(stats.reviewSources[0].seleccionable, false)
  assert.equal(Object.hasOwn(stats.reviewSources[0], 'propuestaId'), false)
  assert.equal(Object.hasOwn(stats.reviewSources[0], 'fingerprint'), false)
  const nativeRow = g7(f, { propuestaId: P, movimientoId: m.id, fingerprint: 'a'.repeat(64), metodo: 'REF_FACTURA', nivel: 'REVISAR', estadoPropuesto: 'JUSTIFICADO',
    importeMovimientoCentimos: 10005, lineas: [{ tipo: 'DOCUMENTO', tipoDocumento: 'FACTURA_EMITIDA', sourceId: A, importeCentimos: 10000 }],
    composicion: [{ facturaEmitidaId: A, numFactura: 'DRAX26/96', cliente: m.tercero, importeCentimos: 10000 }], explicacion: 'Revisión sintética del residual' }, m)
  assert.equal(nativeRow.row.color, 'AMBAR')
  assert.equal(nativeRow.row.seleccionable, false)
  assert.equal(nativeRow.row.diferenciaCentimos, 5)
  assert.throws(() => easyCore.parseEasyCollectionLines([{ tipo: 'DOCUMENTO', tipoDocumento: 'FACTURA_EMITIDA', sourceId: A, importeCentimos: 10000 }], 10005, 'JUSTIFICADO', null))
})
test('residual and different client spelling remain source-only review without exact identity or a confirmation token', async () => {
  const f = fixture({ invoices: [invoice({ numero: 'DRAX26/96', cliente: 'Cliente Sintético SLU' })], banks: [bank({ concepto: 'DRAX26/96', tercero: 'Cliente Sintético SL', importeDecimal: '100.05' })] })
  const stats = await f.run()
  assert.equal(stats.inserted, 0); assert.equal(f.insertCalls.length, 0)
  assert.equal(stats.reviewSources.length, 1); assert.equal(stats.reviewSources[0].residualCentimos, 5)
  assert.equal(stats.reviewSources[0].seleccionable, false)
  assert.equal(Object.hasOwn(stats.reviewSources[0], 'propuestaId'), false)
  assert.equal(Object.hasOwn(stats.reviewSources[0], 'fingerprint'), false)
})
for (const residual of ['100.01', '100.02', '99.95']) test(`residual ${residual} is never converted into REDONDEO or a native EXACTA`, async () => {
  const f = fixture({ banks: [bank({ concepto: 'DRAX26/108', importeDecimal: residual })] }), stats = await f.run()
  assert.equal(stats.inserted, 0)
  assert.equal(stats.reviews, 1)
  assert.equal(stats.diagnostics[0].code, 'M8_RESIDUAL_SIN_PUENTE_NATIVO')
  assert.equal(f.insertCalls.length, 0)
})
const conflict = (extra: Row = {}): Row => ({ id: P, propuestaId: P, generacionId: G, movimientoId: 'bank-synthetic', movimientoParId: null,
  fingerprint: 'a'.repeat(64), importeMovimientoCentimos: 10000, metodo: 'REMESA_UNION', nivel: 'EXACTA', estadoPropuesto: 'JUSTIFICADO', motivoNoRequiere: null,
  lineas: [{ tipo: 'DOCUMENTO', tipoDocumento: 'REMESA', sourceId: '12', importeCentimos: 10000 }],
  composicion: [{ facturaEmitidaId: A, numFactura: 'DRAX26/108', cliente: 'Cliente Sintético SL', importeCentimos: 10000 }], explicacion: 'Fuente antigua preservada', ...extra })
for (const extra of [{ metodo: 'REF_FACTURA_PARCIAL' }, { movimientoId: 'another-bank' }, { movimientoId: 'another-bank', movimientoParId: 'bank-synthetic' }]) {
  test(`preserve existing proposal/claim without overwriting it: ${JSON.stringify(extra)}`, async () => {
    const f = fixture({ stored: [conflict(extra)] }), before = JSON.stringify(f.stored), stats = await f.run()
    assert.equal(stats.inserted, 0)
    assert.equal(stats.conflicts, 1)
    assert.ok(stats.blockers.includes('M8_CONFLICTO_PRESERVADO'))
    assert.equal(JSON.stringify(f.stored), before)
    assert.equal(f.current(), G)
    assert.equal(f.insertCalls.length, 0)
  })
}
test('unrelated current remittance and all older proposals survive while eligible direct FI is appended', async () => {
  const rows = [conflict({ movimientoId: 'remittance-bank', composicion: [{ facturaEmitidaId: B, importeCentimos: 10000 }] }), conflict({ generacionId: OLD })]
  const f = fixture({ stored: rows }), before = JSON.stringify(f.stored), stats = await f.run()
  assert.equal(stats.inserted, 1)
  assert.equal(stats.generationCreated, false)
  assert.equal(JSON.stringify(f.stored.slice(0, 2)), before)
})
test('no current generation only creates a first generation after complete reads; does not hide old sources', async () => {
  const f = fixture({ current: null }), stats = await f.run()
  assert.equal(stats.inserted, 1)
  assert.equal(stats.generationCreated, true)
  assert.equal(f.insertCalls.length, 2)
  const firstInsert = f.rawCalls.findIndex(row => /^\s*INSERT/.test(row.sql))
  assert.ok(firstInsert > 3)
  const legacy = fixture({ current: null, stored: [conflict({ generacionId: OLD })] })
  await assert.rejects(legacy.run(), { code: 'M8_PROPUESTAS_SIN_GENERACION_ACTUAL' })
  assert.equal(legacy.insertCalls.length, 0)
})
for (const change of [
  { invoices: [invoice({ ispTotalDecimal: '101' })] }, { invoices: [invoice({ facturaISPId: 1, ispTotalDecimal: null })] },
  { invoices: [invoice({ documentoId: 'doc', objetivo: 9999, documentoActivo: true })] },
  { invoices: [invoice({ documentoId: 'doc', objetivo: 10000, documentoActivo: false })] },
  { invoices: [invoice({ totalDecimal: '100.001' })] }, { invoices: [invoice({ fecha: '2026-02-30' })] },
  { banks: [bank({ tercero: 'Otro Cliente SL' })] }, { banks: [bank({ tercero: null })] },
  { banks: [bank({ fecha: '2026-09-30' })] }, { banks: [bank({ fecha: '2026-02-30' })] },
  { banks: [bank({ duplicado: true })] }, { banks: [bank({ activeLink: true })] }, { banks: [bank({ estado: 'JUSTIFICADO' })] },
  { banks: [bank({ factura_id: 'legacy-fi' })] }, { banks: [bank({ version: 0 })] },
]) test(`current FI/ISP/date/client/state/capacity guard never yields a derived confirmation: ${JSON.stringify(change)}`, async () => {
  const f = fixture(change), before = f.snapshots(), stats = await f.run()
  assert.equal(stats.inserted, 0)
  assert.equal(f.insertCalls.length, 0)
  assert.equal(f.modelWrites.length, 0)
  assert.equal(f.snapshots(), before)
})
test('current partial B4 capacity is exact native allocation, not legacy importeCobrado', async () => {
  const f = fixture({ invoices: [invoice({ documentoId: 'doc', documentoActivo: true, objetivo: 10000, asignado: '4000' })], banks: [bank({ concepto: 'DRAX26/108', importeDecimal: '60' })] })
  const stats = await f.run()
  assert.equal(stats.inserted, 1)
  assert.equal(f.stored[0].lineas[0].importeCentimos, 6000)
  assert.equal(f.stored[0].composicion[0].importeCentimos, 6000)
})
test('explicit bank commission is not smuggled into the direct one-FI/no-difference bridge', async () => {
  const f = fixture({ banks: [bank({ concepto: 'DRAX26/108 COMISION -1.00', importeDecimal: '99' })] }), stats = await f.run()
  assert.equal(stats.inserted, 0)
  assert.equal(stats.diagnostics[0].code, 'M8_DIFERENCIAS_NO_ADMITIDAS_EN_PUENTE_DIRECTO')
})
test('two bank claims, co-cited invoices and even anulada duplicate cannot be selected by order', async () => {
  for (const options of [
    { banks: [bank(), bank({ id: 'second-bank' })] },
    { invoices: [invoice(), invoice({ id: B, numero: 'DRAX26/109', totalDecimal: '50', ispTotalDecimal: '50' })], banks: [bank({ concepto: 'DRAX26/108 DRAX26/109', importeDecimal: '150' })] },
    { invoices: [invoice(), invoice({ id: B, anulada: true })] },
  ]) {
    const f = fixture(options), stats = await f.run()
    assert.equal(stats.inserted, 0)
    assert.equal(f.insertCalls.length, 0)
  }
})
test('501 banks, 501 references or 201 M8 universe sentinel abort ALL materialization before an insert', async () => {
  const f = fixture({ banks: Array.from({ length: 501 }, (_, n) => bank({ id: `bank-${n}` })) })
  await assert.rejects(f.run(), { code: 'M8_BANCO_REFERENCIADO_SUPERA_LIMITE_500' })
  assert.equal(f.insertCalls.length, 0)
  const references = fixture({ forceReferences: Array.from({ length: 501 }, () => ({ id: A })) })
  await assert.rejects(references.run(), { code: 'M8_REFERENCIAS_SUPERAN_LIMITE_500' })
  assert.equal(references.insertCalls.length, 0)
  const universe = fixture({ forceInvoiceUniverse: Array.from({ length: 201 }, (_, n) => invoice({ id: n === 0 ? A : `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}` })) })
  await assert.rejects(universe.run(), { code: 'M8_UNIVERSO_TRUNCADO' })
  assert.equal(universe.insertCalls.length, 0)
})
test('unknown/missing native runtime, malformed identity and conflict races fail closed; no new grants or sources', async () => {
  const missing = fixture({ ready: false })
  await assert.rejects(missing.run(), { code: 'M8_TABLAS_NATIVAS_AUSENTES' })
  assert.equal(missing.insertCalls.length, 0)
  const invalid = fixture({ forceReferences: [{ id: 'bad' }] })
  await assert.rejects(invalid.run(), { code: 'M8_REFERENCIAS_INVALIDAS' })
  const race = fixture({ race: true }), stats = await race.run()
  assert.equal(stats.inserted, 0)
  assert.equal(stats.conflicts, 1)
  assert.equal(race.stored.length, 0)
  const actor = fixture()
  await assert.rejects(actor.run(0), { code: 'VALIDATION_ERROR' })
  assert.equal(actor.rawCalls.length, 0)
})
test('native preflight rejects changed bank amount, state and fingerprint after preparation; no actual confirmation', async () => {
  const banks = [bank()], f = fixture({ banks })
  await f.run()
  const row = f.stored[0], selection = { propuestaId: row.propuestaId, movimientoId: row.movimientoId, fingerprint: row.fingerprint }
  banks[0].importeDecimal = '100.01'
  await assert.rejects(f.preflight(selection), { code: 'SELECCION_CAMBIADA' })
  banks[0].importeDecimal = '100'
  banks[0].estado = 'JUSTIFICADO'
  await assert.rejects(f.preflight(selection), { code: 'SELECCION_CAMBIADA' })
  banks[0].estado = 'SIN_DOCUMENTO'
  await assert.rejects(f.preflight({ ...selection, fingerprint: '0'.repeat(64) }), { code: 'SELECCION_CAMBIADA' })
  assert.equal(f.modelWrites.length, 0)
  assert.equal(f.insertCalls.length, 1)
})

test('every expanded adapter SQL template is accepted by the ACTUAL singleton classifier without maintenance exceptions', async () => {
  for (const current of [G, null]) {
    const f = fixture({ current })
    await f.run()
    const ownQueries = f.rawCalls.filter(query => query.sql.includes('AS ready LIMIT 1')
      || query.sql.includes('SELECT id::text AS id FROM modo_facil_generaciones_cobro')
      || query.sql.includes('SELECT m.id,m.concepto,m.referencia')
      || query.sql.includes('SELECT fe.id FROM facturas_emitidas fe')
      || query.sql.includes('SELECT p.id::text AS id,p.movimiento_id')
      || query.sql.includes('SELECT id::text AS id FROM modo_facil_propuestas_cobro ORDER BY id LIMIT 1')
      || /^\s*INSERT INTO modo_facil_/.test(query.sql))
    assert.equal(ownQueries.length, current ? 6 : 7)
    for (const query of ownQueries) {
      assert.notEqual(f.classify(query), 'unknown', query.sql)
      assert.equal(f.classify(query), /^\s*INSERT/.test(query.sql) ? 'mutating' : /FOR UPDATE/.test(query.sql) ? 'row_lock' : 'read_only')
    }
  }
})
test('M8 punctuation presentation ALTA is never an invented native G7 client validation or forced green', async () => {
  const m = bank({ tercero: 'Cliente Sintético S.L.' })
  const f = fixture({ banks: [m] })
  assert.equal((await f.read()).propuestas[0].confianza, 'ALTA')
  assert.equal((await f.run()).inserted, 1)
  const native = g7(f, f.stored[0], m)
  assert.equal(native.row.color, 'AMBAR', 'without the real registered-client proof G7 keeps review')
  assert.equal(native.row.seleccionable, false)
  assert.equal(f.modelWrites.length, 0)
})
