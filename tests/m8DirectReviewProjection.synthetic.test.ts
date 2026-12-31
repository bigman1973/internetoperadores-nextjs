import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve, dirname } from 'node:path'
import ts from 'typescript'
import { Prisma } from '@prisma/client'
import { decorateConciliarDirectReviewRows } from '../lib/finanzas/conciliar-direct-review'
import type { ConciliarDirectReviewSource } from '../lib/finanzas/conciliar-direct-proposals'
import type { RebuildRow } from '../lib/finanzas/conciliar-db'
import * as core from '../lib/finanzas/conciliar-core'
import * as contract from '../lib/finanzas/conciliar-contract'
import * as references from '../lib/finanzas/conciliar-issued-reference-core'
import * as reservations from '../lib/finanzas/conciliar-collection-reservation'
import * as easyAuto from '../lib/finanzas/easy-auto-core'
import * as provider from '../lib/finanzas/conciliar-proveedor-asignacion'

const FI = '11111111-1111-4111-8111-111111111111'
const MOVEMENT = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'
const nativeMovement = (extra = {}) => ({ id: MOVEMENT, fecha: '2026-11-01', concepto: 'DRAX26/96', tercero: 'Cliente Sintético SL',
  importeCentimos: 10005, cuentaId: OTHER, banco: 'Banco sintético', cuenta: null, versionB4: 7, ...extra })
const review = (extra: Record<string, unknown> = {}): ConciliarDirectReviewSource => ({ kind: 'M8_DIRECTA_REVISION', code: 'M8_RESIDUAL_SIN_PUENTE_NATIVO',
  facturaEmitidaId: FI, movimientoId: MOVEMENT, fechaBanco: '2026-11-01', fechaFactura: '2026-10-01', numeroFactura: 'DRAX26/96',
  cliente: 'Cliente Sintético SL', importeBancoCentimos: 10005, importeFacturaCentimos: 10000,
  capacidadPendienteCentimos: 10000, residualCentimos: 5, seleccionable: false, ...extra } as ConciliarDirectReviewSource)

/** Whole, unchanged TS modules in the same realm. Only finite persistence and
 * unrelated source readers are fixtures; collection constructor, raw readers,
 * pure decorator, documentary guard, G7 and seal snapshot are production code.
 * No PrismaClient construction, .env, HTTP, real DB or financial write is allowed. */
function fixture(movement = nativeMovement()) {
  const local = createRequire(import.meta.url), cache = new Map<string, any>()
  const events: string[] = [], writes: string[] = [], inserted: any[] = []
  const denied = (name: string): never => { throw new Error(`FORBIDDEN_DEPENDENCY:${name}`) }
  const unavailable = new Proxy({}, { get: (_target, key) => key === '__esModule' ? true : () => denied(String(key)) })
  const tx: any = {
    async $queryRaw(query: Prisma.Sql) {
      const sql = query.sql
      assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE\s+\w+\s+SET|DELETE|CREATE|ALTER|DROP|TRUNCATE)\b/i)
      if (sql.includes('SELECT singleton FROM estado_proyeccion_conciliar')) return [{ singleton: true }]
      if (sql.includes('pg_advisory_xact_lock')) return [{ locked: '' }]
      if (sql.includes('transaction_isolation')) return [{ isolation: 'serializable' }]
      if (sql.includes('AS movements,')) return [{ movements: BigInt(1), proposals: BigInt(0), received: BigInt(0), payroll: BigInt(0) }]
      if (sql.includes('m.concepto,m.referencia,m.info_adicional,m.tercero,')) { events.push('native-movement'); return [movement] }
      if (sql.includes('FROM modo_facil_propuestas_cobro') || sql.includes('FROM facturas_recibidas')
        || sql.includes('FROM nominas') || sql.includes('FROM adjuntos_pendientes_b5')
        || sql.includes('FROM vinculos_movimiento_documento') || sql.includes('AS "importeText"')
        || sql.includes('FROM conciliar_proyecciones') || sql.includes('SELECT id,banco,alias FROM cuentas_bancarias')
        || sql.includes('SELECT m.id,b4_importe_bancario_centimos')) return []
      return denied(sql)
    },
    async $executeRaw(query: Prisma.Sql) {
      const sql = query.sql
      assert.doesNotMatch(sql, /\b(?:INSERT INTO|UPDATE|DELETE FROM)\s+(?!conciliar_proyecciones\b|estado_proyeccion_conciliar\b|area3_conciliar_projection_changes\b)[a-z_]+/i)
      assert.match(sql, /^\s*(?:INSERT INTO conciliar_proyecciones|DELETE FROM conciliar_proyecciones|UPDATE conciliar_proyecciones|UPDATE estado_proyeccion_conciliar|DELETE FROM area3_conciliar_projection_changes|WITH requested AS)\b/)
      writes.push(sql); events.push('projection-write')
      if (sql.includes('INSERT INTO conciliar_proyecciones')) inserted.push(...JSON.parse(query.values[0] as string))
      return 1
    },
    estadoJustificacionMovimientoB4: {
      async findMany() { events.push('seal-snapshot'); assert.equal(writes.length, 0); return [{ movimientoId: movement.id, estado: 'SIN_DOCUMENTO', version: 7 }] },
    },
  }
  const emptyConfirming = { candidates: [], documentosBloqueados: [], warningCodes: [], modo: 'LIMITADO', movimientosLeidos: 0, movimientosTruncados: false, noEscrituras: true }
  const deps: Record<string, any> = {
    '@prisma/client': { Prisma }, '@/lib/prisma': unavailable,
    './conciliar-core': core, './conciliar-contract': contract, './conciliar-issued-reference-core': references,
    './conciliar-collection-reservation': reservations, './conciliar-direct-review': { decorateConciliarDirectReviewRows },
    './easy-auto-core': easyAuto, '@/lib/finanzas/easy-auto-core': easyAuto,
    './conciliar-proveedor-asignacion': provider,
    '@/lib/finanzas/conciliar-bank-invoicing-db': { readConciliarBankInvoicingSources: async () => null },
    '@/lib/finanzas/invoice-economic-filter': { facturaEconomicaSQL: () => Prisma.sql`true` },
    '@/lib/finanzas/conciliar-confirming': { readConciliarConfirmingCandidates: async () => emptyConfirming },
    './conciliar-confirming': { readConciliarConfirmingCandidates: async () => emptyConfirming },
    './conciliar-own-account-proof-db': { readManualOwnAccountProofTx: async () => ({ proof: { accountIds: new Set(), source: 'DECLARACION_MANUAL_AUDITADA_V1' } }) },
    './area3-remittance-map-db': { readArea3RemittanceMapPreflightsTx: async () => new Map() },
    './archivo-fuente-controlada': { bibliotecaFinancieraConfigurada: () => null },
  }
  const realModules = new Set(['conciliar-db', 'conciliar-projection-read', 'conciliar-precheck', 'conciliar-precheck-visual',
    'conciliar-precheck-kinds', 'conciliar-seal-read-snapshot', 'conciliar-document-source-guard', 'conciliar-errors',
    'conciliar-human-own-transfer', 'conciliar-transfer-classifier', 'conciliar-own-account-proof-core'])
  function load(filePath: string): any {
    const file = resolve(filePath)
    if (cache.has(file)) return cache.get(file)
    const module = { exports: {} as any }; cache.set(file, module.exports)
    const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
    new Function('require', 'module', 'exports', code)((name: string) => {
      if (name in deps) return deps[name]
      if (name.startsWith('node:')) return local(name)
      if (name.startsWith('.') && realModules.has(name.slice(2))) return load(resolve(dirname(file), `${name}.ts`))
      return unavailable
    }, module, module.exports)
    return module.exports
  }
  const db = load('lib/finanzas/conciliar-db.ts'), precheck = load('lib/finanzas/conciliar-precheck.ts')
  return { db, precheck, tx, events, writes, inserted,
    native: (): RebuildRow => db.collectionProjectionForMovement(movement, undefined, new Map(), ['DRAX26/96']),
    rebuild: (sources?: readonly ConciliarDirectReviewSource[], complete = true, affected?: { movementIds: string[] }) => db.rebuildConciliarProjectionTx(tx, 41, affected, complete, sources),
  }
}

function assertNoAuthority(item: RebuildRow) {
  assert.deepEqual(item.source, { kind: 'COBRO_PROPUESTA', movimientoId: MOVEMENT, versionB4: 7 })
  assert.equal(item.row.propuesta, null); assert.equal(item.row.seleccionable, false)
  assert.equal(item.row.documento?.href, null); assert.equal(item.row.linksMovimiento, undefined)
  assert.equal(item.row.accionHumana, undefined)
  assert.doesNotMatch(JSON.stringify(item.source), /factura|propuestaId|proposal|fingerprint|g7|capability|lineas/i)
  assert.doesNotMatch(JSON.stringify(item.row), /DIFERENCIA|DIFFERENCE|REDONDEO|\/api\/|\/admin\//)
}

test('/96 decorates the REAL native generic row with nominal document and current +5 residual, not a proposal', () => {
  const native = fixture().native(), source = review(), before = JSON.stringify([native, source])
  assert.equal(native.row.color, 'ROJO'); assert.equal(native.row.documento, null)
  const [result] = decorateConciliarDirectReviewRows([native], [source])
  assert.equal(result.row.id, native.row.id); assert.equal(result.row.color, 'AMBAR')
  assert.deepEqual(result.row.documento, { referencia: 'DRAX26/96', tercero: 'Cliente Sintético SL', importeCentimos: 10000, fecha: '2026-10-01', href: null })
  assert.equal(result.row.diferenciaCentimos, 5); assert.match(result.row.motivo, /\+5 céntimos.*capacidad pendiente actual/)
  assert.match(result.row.detail!, /DRAX26\/96.*Cliente Sintético SL.*10000/)
  assertNoAuthority(result); assert.equal(result.source, native.source)
  assert.notEqual(result.sourceFingerprint, native.sourceFingerprint)
  assert.equal(JSON.stringify([native, source]), before)
  assert.deepEqual(decorateConciliarDirectReviewRows([native], [source]), [result])
})

test('/96 with bank SLU versus nominal FI SL remains a client/document review, never an exact identity assertion', () => {
  const native = fixture(nativeMovement({ tercero: 'Cliente Sintético SLU' })).native()
  const [result] = decorateConciliarDirectReviewRows([native], [review()])
  assert.equal(result.row.color, 'AMBAR'); assert.equal(result.row.documento!.tercero, 'Cliente Sintético SL')
  assert.match(result.row.motivo, /Revisa el cliente y el documento/)
  assert.doesNotMatch(result.row.motivo, /cliente.*(?:exacto|coincide)|identidad.*(?:exacta|comprobada)/i)
  assertNoAuthority(result)
})

test('partial assignment uses remaining capacity for residual but retains the nominal FI amount', () => {
  const native = fixture(nativeMovement({ importeCentimos: 8005 })).native()
  const [result] = decorateConciliarDirectReviewRows([native], [review({ importeBancoCentimos: 8005, capacidadPendienteCentimos: 8000 })])
  assert.equal(result.row.documento!.importeCentimos, 10000); assert.equal(result.row.diferenciaCentimos, 5)
  assert.match(result.row.detail!, /8000 céntimos/)
  const negative = fixture(nativeMovement({ importeCentimos: 9995 })).native()
  const [under] = decorateConciliarDirectReviewRows([negative], [review({ importeBancoCentimos: 9995, residualCentimos: -5 })])
  assert.equal(under.row.diferenciaCentimos, -5); assert.match(under.row.motivo, /-5 céntimos/)
})

for (const extra of [
  { kind: 'COBRO_PROPUESTA' }, { code: 'RESIDUAL' }, { seleccionable: true }, { facturaEmitidaId: 'not-uuid' }, { movimientoId: 'not-uuid' },
  { fechaBanco: '2026-02-30' }, { fechaFactura: '2026-02-30' }, { fechaFactura: '2026-12-01' }, { fechaBanco: new Date() },
  { numeroFactura: '' }, { numeroFactura: 'x'.repeat(241) }, { cliente: '\nCliente' }, { cliente: null },
  { importeBancoCentimos: '10005' }, { importeFacturaCentimos: 10000.1 }, { capacidadPendienteCentimos: BigInt(10000) },
  { importeBancoCentimos: NaN }, { importeFacturaCentimos: Infinity }, { capacidadPendienteCentimos: -0 },
  { importeBancoCentimos: 2_147_483_648 }, { importeFacturaCentimos: 0 }, { capacidadPendienteCentimos: 0 },
  { capacidadPendienteCentimos: 10001 }, { residualCentimos: 0 }, { residualCentimos: 6 }, { residualCentimos: -0 },
  { proposalUUID: OTHER }, { fingerprint: 'a'.repeat(64) }, { capability: true }, { lineas: [] },
]) test(`strict internal source rejects ${Object.keys(extra).join(',')}=${String(Object.values(extra)[0])}`, () => {
  const native = fixture().native()
  assert.equal(decorateConciliarDirectReviewRows([native], [review(extra)])[0], native)
})

test('closed source rejects missing, inherited, symbolic, hidden and accessor properties without executing getters', () => {
  const native = fixture().native(), missing: any = review(); delete missing.code
  const symbolic = { ...review(), [Symbol('capability')]: true }
  const hidden = { ...review() }; Object.defineProperty(hidden, 'token', { value: 'secret' })
  let called = false
  const accessor = { ...review() }; Object.defineProperty(accessor, 'cliente', { enumerable: true, get: () => { called = true; return 'Client' } })
  for (const source of [null, missing, Object.create(review()), symbolic, hidden, accessor, new Date()]) {
    assert.equal(decorateConciliarDirectReviewRows([native], [source as ConciliarDirectReviewSource])[0], native)
  }
  assert.equal(called, false)
  assert.equal(decorateConciliarDirectReviewRows([native], [Object.assign(Object.create(null), review())])[0].row.color, 'AMBAR')
})

test('unique FI/movement review is mandatory: duplicates, mixed invalid batches and excessive inputs fail closed', () => {
  const native = fixture().native()
  for (const sources of [[review(), review()], [review(), review({ facturaEmitidaId: OTHER })],
    [review(), review({ movimientoId: OTHER })], [review(), review({ capacidadPendienteCentimos: 0 })], Array(501).fill(review())]) {
    assert.equal(decorateConciliarDirectReviewRows([native], sources)[0], native)
  }
  assert.equal(decorateConciliarDirectReviewRows([native], null as any)[0], native)
  assert.equal(decorateConciliarDirectReviewRows([native])[0], native)
  assert.equal(decorateConciliarDirectReviewRows([native], [])[0], native)
})

for (const override of [
  { importeCentimos: 10006 }, { pendienteCentimos: 10004 }, { fecha: '2026-11-02' }, { movimientoId: OTHER },
  { seleccionable: true }, { color: 'VERDE' }, { propuesta: OTHER }, { accionHumana: { kind: 'CONFIRMAR_PAREJA_PROPIA', pairId: 'x' } },
  { documento: { referencia: 'existing' } }, { linksMovimiento: [{ id: OTHER, href: '/existing', etiqueta: 'Existing' }] },
]) test(`native row conflict preserves the original: ${Object.keys(override).join(',')}`, () => {
  const row = fixture().native(), current = { ...row, row: { ...row.row, ...override } } as RebuildRow
  assert.equal(decorateConciliarDirectReviewRows([current], [review()])[0], current)
})

for (const extra of [{ propuestaId: OTHER }, { proposalFingerprint: 'a'.repeat(64) }, { facturaEmitidaId: FI }, { g7Precheck: 'stamp' },
  { remesaId: 1 }, { documentoConciliableId: OTHER }, { versionB4: 0 }, { movimientoId: OTHER }, { kind: 'COBRO_CONFIRMING' }]) {
  test(`existing source authority is never replaced or embellished: ${Object.keys(extra).join(',')}`, () => {
    const row = fixture().native(), current = { ...row, source: { ...row.source, ...extra } } as RebuildRow
    assert.equal(decorateConciliarDirectReviewRows([current], [review()])[0], current)
  })
}

test('non-collection rows, missing movements and conflicting current bank rows never receive a review', () => {
  const row = fixture().native()
  for (const tab of ['EMITIDAS', 'PAGOS', 'RECIBIDAS'] as const) {
    const current = { ...row, tab }; assert.equal(decorateConciliarDirectReviewRows([current], [review()])[0], current)
  }
  assert.deepEqual(decorateConciliarDirectReviewRows([], [review()]), [])
  const conflict = { ...row, row: { ...row.row, id: OTHER } }
  assert.deepEqual(decorateConciliarDirectReviewRows([row, conflict], [review()]), [row, conflict])
})

test('REAL manual rebuild decorates before documentary/G7 seals and persists only a generic non-selectable review', async () => {
  const h = fixture(); const result = await h.rebuild([review()])
  assert.equal(result.rows, 1); assert.equal(result.emitted, 0)
  assert.equal(h.inserted.length, 1)
  const stored = h.inserted[0]
  assert.equal(stored.color, 'AMBAR'); assert.equal(stored.seleccionable, false); assert.equal(stored.propuesta, null)
  assert.equal(stored.documento.referencia, 'DRAX26/96'); assert.equal(stored.diferenciaCentimos, 5)
  assert.deepEqual(stored.source, { kind: 'COBRO_PROPUESTA', movimientoId: MOVEMENT, versionB4: 7 })
  assert.ok(h.events.indexOf('seal-snapshot') > h.events.indexOf('native-movement'))
  assert.ok(h.events.indexOf('seal-snapshot') < h.events.indexOf('projection-write'))
  const [presented] = decorateConciliarDirectReviewRows([h.native()], [review()])
  const guarded = await h.db.applyConciliarDocumentSourceGuardToRebuildRowsTx(h.tx, [presented])
  const sealed = await h.db.sealConciliarProjectionRowsTx({ ...h.tx, estadoJustificacionMovimientoB4: { findMany: async () => [] } }, guarded)
  assertNoAuthority(sealed[0]); assert.equal(sealed[0].row.color, 'AMBAR')
  const precheck = await h.precheck.precheckConciliarRowTx(h.tx, { ...sealed[0].row, source: sealed[0].source })
  assert.equal(precheck.confirmable, false); assert.equal(precheck.code, 'REVISION_REQUERIDA')
  await assert.rejects(h.db.assertLiveCollectionProjectionForActionTx(h.tx, { ...sealed[0].row, source: sealed[0].source }), (error: any) => error.code === 'DECISION_CAMBIADA')
})

test('legacy/default and affected rebuilds ignore presentation inputs and keep native classification unchanged', async () => {
  for (const mode of ['default', 'incomplete', 'affected'] as const) {
    const h = fixture()
    if (mode === 'default') await h.db.rebuildConciliarProjectionTx(h.tx, 41)
    if (mode === 'incomplete') await h.rebuild([review()], false)
    if (mode === 'affected') await h.rebuild([review()], true, { movementIds: [MOVEMENT] })
    assert.equal(h.inserted[0].color, 'ROJO'); assert.equal(h.inserted[0].documento, null)
    assert.equal(h.inserted[0].seleccionable, false); assert.equal(h.inserted[0].diferenciaCentimos, 0)
  }
})
