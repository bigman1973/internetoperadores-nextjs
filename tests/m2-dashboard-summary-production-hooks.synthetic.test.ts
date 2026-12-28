import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import ts from 'typescript'
import { Prisma } from '@prisma/client'

/** Hook wiring only. Every DB, provider, session, commit and notifier boundary is a
 * synthetic double. No SQL, network, import, deployment, live data or global QA. */
const root = resolve(__dirname, '..')
const localRequire = createRequire(resolve(root, 'package.json'))
const BASE = '6efd84fe4769ad7e998b202798ecefc4074af81e'
const secret = 'SYNTHETIC_PRIVATE_FAILURE_NOT_FOR_LOGS'
const paths = {
  bank: 'app/api/admin/finanzas/importar-movimientos/route.ts',
  drive: 'app/api/admin/finanzas/sincronizar-onedrive/route.ts',
  isp: 'app/api/admin/crm/isp/importar/route.ts',
  hub: 'app/api/admin/crm/hubspot/historial/route.ts',
  sync: 'app/api/admin/rentabilidad/sync/route.ts',
  store: 'lib/rentabilidad/store.ts',
  worker: 'lib/finanzas/sync-jobs/worker.ts',
  derived: 'lib/rentabilidad/derived-publication-worker.ts',
}
const source = (file: string) => readFileSync(resolve(root, file), 'utf8')
const mainSource = (file: string) => execFileSync('git', ['show', `${BASE}:${file}`], { cwd: root, encoding: 'utf8' })
const plain = (value: any) => JSON.parse(JSON.stringify(value))
class SyntheticResponse extends Response {
  static json(body: unknown, init?: ResponseInit) {
    return new SyntheticResponse(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...init?.headers } })
  }
}
function evaluate(file: string, imports: Record<string, any>, options: { main?: boolean; env?: Record<string, string>; code?: string; globals?: Record<string, any> } = {}) {
  const module = { exports: {} as any }, loaded: string[] = [], logs: string[] = []
  const code = options.code ?? (options.main ? mainSource(file) : source(file))
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  vm.runInNewContext(js, { module, exports: module.exports, process: { env: options.env ?? { VERCEL_ENV: 'production' } },
    Buffer, Date, Intl, performance, Request, Response, FormData, Blob, URL, TextDecoder, Uint8Array, Error, setTimeout, clearTimeout,
    console: { info: (...args: any[]) => logs.push(args.map(String).join(' ')), error: () => undefined, warn: () => undefined },
    require: (name: string) => {
      loaded.push(name)
      if (!Object.hasOwn(imports, name)) throw Error(`UNEXPECTED_SYNTHETIC_IMPORT:${name}`)
      if (imports[name] instanceof Error) throw imports[name]
      return imports[name]
    }, ...options.globals }, { filename: file })
  return { exports: module.exports, loaded, logs }
}
function namedFunction(file: string, name: string, main = false) {
  const text = main ? mainSource(file) : source(file), ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert(fn, `missing ${name}`)
  return `${fn.getText(ast)}\nmodule.exports = { ${name} };`
}
function boundary(events: string[], check: () => void = () => undefined, fail = false) {
  const notification = { notifyM2DashboardImport: async (reason: string) => {
    check(); events.push(`notify:${reason}`)
    if (fail) throw Error(secret)
    return { state: 'blocked', code: 'M2_AFTER_UNAVAILABLE' }
  } }
  return { 'next/server': { NextResponse: SyntheticResponse },
    '@/lib/m2/dashboard-summary-import': notification,
    '../m2/dashboard-summary-import': notification,
    '../../m2/dashboard-summary-import': notification }
}
const noticeCount = (events: string[]) => events.filter(x => x.startsWith('notify:')).length
function noNotifier(h: { loaded: string[] }) { assert(!h.loaded.some(x => x.endsWith('dashboard-summary-import'))) }
function jsonRequest(body: any) {
  const req: any = new Request('https://synthetic.invalid/import', { method: 'POST', headers: { origin: 'https://synthetic.invalid', 'content-type': 'application/json' }, body: JSON.stringify(body) })
  req.nextUrl = new URL(req.url); return req
}
function fileRequest(fields: Record<string, string>, field: string, name: string) {
  const form = new FormData(); form.set(field, new Blob(['synthetic bounded contents']), name)
  for (const [key, value] of Object.entries(fields)) form.set(key, value)
  const req: any = new Request('https://synthetic.invalid/import', { method: 'POST', headers: { origin: 'https://synthetic.invalid' }, body: form })
  req.nextUrl = new URL(req.url); return req
}
async function responseRecord(response: Response) { return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() } }

function bankHarness(options: { main?: boolean; partial?: boolean; allFail?: boolean; auditFail?: boolean; blocked?: boolean; denied?: boolean; hookFail?: boolean } = {}) {
  const events: string[] = [], movements = [1, 2].map(id => ({ fechaOperacion: new Date('2026-11-20T00:00:00Z'), fechaValor: null, importe: 1, saldo: null, concepto: `synthetic-${id}`, hashUnico: `hash-${id}` }))
  let writes = 0
  const db = { cuentaBancaria: { findUnique: async () => ({ id: 'account', banco: 'Santander', saldoActual: null, fechaSaldo: null, fechaCorteExtracto: null }), updateMany: async () => ({ count: 0 }) },
    movimientoBancario: { findMany: async () => [], create: async () => { writes++; if (options.allFail || (options.partial && writes === 2)) throw Error(secret); events.push('movement-commit'); return { id: `m-${writes}` } } },
    reglaImputacion: { findMany: async () => [] }, importacionExtracto: { create: async () => { if (options.auditFail) throw Error(secret); events.push('audit-commit'); return { id: 'audit' } } } }
  const h = evaluate(paths.bank, { ...boundary(events, () => assert(events.some(x => x.endsWith('commit'))), options.hookFail),
    'next-auth': { getServerSession: async () => ({ user: { userType: 'admin' } }) }, 'node:crypto': localRequire('node:crypto'), xlsx: {}, '@/lib/prisma': { prisma: db }, '@/lib/auth': { authOptions: {} },
    '@/lib/api-admin-area-read': { checkAdminAreaWrite: async () => options.denied ? SyntheticResponse.json({}, { status: 403 }) : null },
    '@/lib/finanzas/finance-runtime-safety': { assertFinanceRuntimeReady: async () => { if (options.blocked) throw Error('STAGING_ISOLATION_REQUIRED') } },
    '@/lib/finanzas/vivid-statement-validation': {}, '@/lib/finanzas/parsers': { parseSantanderTXT: () => movements, detectarFormato: () => 'santander' },
    '@/lib/finanzas/bank-balance-chain': { fechaCorteExtracto: () => null, detectarSolapesExtracto: () => [], analizarCadenaSaldo: () => ({ estado: 'SIN_SALDO', puedeActualizarSaldo: false, ultimoSaldoConocido: null, fechaUltimoMovimiento: null, avisos: [] }) },
    '@/lib/finanzas/bank-order-by-balance': { derivarOrdenBancarioPorSaldo: () => [] }, '@/lib/finanzas/movement-catalog': {} }, options)
  return { ...h, events, post: () => h.exports.POST(fileRequest({ cuentaId: 'account', banco: 'santander' }, 'archivo', 'synthetic.txt')) }
}
test('bank: 200/207/later 500 retain exact Main DTO and notify once after actual commits', async () => {
  for (const options of [{}, { partial: true }, { auditFail: true }, { partial: true, auditFail: true }, { hookFail: true }]) {
    const h = bankHarness(options), baseline = bankHarness({ ...options, main: true })
    assert.deepEqual(await responseRecord(await h.post()), await responseRecord(await baseline.post()))
    assert.equal(noticeCount(h.events), 1); assert(h.events.at(-1)?.startsWith('notify:')); assert(!h.logs.join('\n').includes(secret))
  }
})
test('bank: fail-closed writer and no commits preserve Main status and never load notifier', async () => {
  for (const options of [{ blocked: true }, { denied: true }, { allFail: true, auditFail: true }]) {
    const h = bankHarness(options), baseline = bankHarness({ ...options, main: true })
    assert.deepEqual(await responseRecord(await h.post()), await responseRecord(await baseline.post()))
    noNotifier(h); assert.equal(noticeCount(h.events), 0)
  }
})

function driveHarness(options: { main?: boolean; noChange?: boolean; partial?: boolean; rollback?: boolean; incomplete?: boolean; quarantine?: boolean; revision?: boolean; hookFail?: boolean } = {}) {
  const events: string[] = []; let inTx = 0, sequence = 0
  const existing = options.quarantine || options.revision ? [] : [1, 2].map(id => ({ id: `f-${id}`, oneDriveItemId: `item-${id}`, oneDriveDriveId: 'drive', carpetaOrigen: 'old', archivoOneDrive: 'old', oneDriveRutaActual: 'old', estadoCarpeta: 'old', etiquetaMateriales: null }))
  const revisions = options.revision ? [1, 2].map(id => ({ id: `r-${id}`, oneDriveItemId: `item-${id}`, oneDriveDriveId: 'drive', carpetaOrigen: 'old', archivoOneDrive: 'old', oneDriveRutaActual: 'old', estadoCarpeta: 'old' })) : []
  const db: any = { usuarioAdmin: { findUnique: async () => ({ activo: true }) },
    facturaRecibida: { findMany: async () => existing, findUnique: async ({ where }: any) => existing.find(row => row.id === where.id) },
    revisionLecturaFacturaRecibida: { findMany: async () => revisions, findUnique: async ({ where }: any) => revisions.find(row => row.id === where.id) },
    historialUbicacionFacturaRecibida: { create: async () => { assert(inTx > 0) } }, $queryRaw: async () => [],
    $transaction: async (fn: any) => { const own = ++sequence; inTx++
      const write = async () => { assert(inTx > 0); if (options.rollback || (options.partial && own === 2)) throw Error(secret); return { id: `f-${own}` } }
      const tx = { ...db, facturaRecibida: { ...db.facturaRecibida, update: write, create: write }, revisionLecturaFacturaRecibida: { ...db.revisionLecturaFacturaRecibida, update: write, upsert: write } }
      try { const result = await fn(tx); if (options.rollback || (options.partial && own === 2)) throw Error(secret); events.push(`commit-${own}`); return result }
      catch (error) { events.push(`rollback-${own}`); throw error } finally { inTx-- }
    } }
  class KnownError extends Error { code = 'P2002' }
  const folders = { pendiente: { nombre: 'Pendiente' }, materiales: { nombre: 'Materiales' }, confirming_draxton: { nombre: 'Confirming' }, raiz: { nombre: 'Raiz' } }
  const location = (_item: any, key: string) => ({ oneDriveDriveId: 'drive', carpetaOrigen: options.noChange ? 'old' : key, archivoOneDrive: options.noChange ? 'old' : 'new', oneDriveRutaActual: options.noChange ? 'old' : 'new', estadoCarpeta: options.noChange ? 'old' : 'new', etiquetaMateriales: null })
  const h = evaluate(paths.drive, { ...boundary(events, () => { assert.equal(inTx, 0); assert(events.some(x => x.startsWith('commit-'))) }, options.hookFail),
    'next-auth': { getServerSession: async () => ({ user: { id: '3', userType: 'admin' } }) }, '@prisma/client': { Prisma: { PrismaClientKnownRequestError: KnownError } }, '@/lib/prisma': { prisma: db }, '@/lib/auth': { authOptions: {} },
    '@/lib/api-admin-area-read': { checkAdminAreaWrite: async () => null, checkAdminAreaRead: async () => null },
    '@/lib/finanzas/microsoft-graph': { FACTURAS_BASE_PATH: 'base', resolveInvoiceLibrary: async () => ({ driveId: 'drive' }), listFolderContents: async (_drive: string, path: string) => { if (options.incomplete && path.endsWith('Pendiente')) throw Error(secret); return path.endsWith('Pendiente') ? [1, 2].map(id => ({ id: `item-${id}`, name: `synthetic-${id}.pdf` })) : [] }, downloadFile: async () => Buffer.from('synthetic') },
    '@/lib/finanzas/ocr-facturas': { extraerDatosFactura: async () => ({ proveedor: 'synthetic', fecha: '2026-11-20', total: 1 }) },
    '@/lib/finanzas/onedrive-inventory': { INVOICE_FOLDERS: folders, invoiceFile: () => true, invoiceLocation: location, inventoryStatus: () => ({ total: 2, nuevos: 2 }), unavailableFolder: () => ({ error: 'unavailable' }), normalizeInvoiceFolder: (key: string) => key },
    '@/lib/finanzas/invoice-quality': { fechaDocumentoUtc: (value: string) => new Date(value), validarResultadoOcrNuevo: () => ({ ok: false, motivo: 'SYNTHETIC_REVIEW' }) }, '@/lib/finanzas/invoice-quality-db': { auditarCambioB2: async () => undefined } }, options)
  return { ...h, events, post: (body: any = { carpeta: 'pendiente', soloUbicaciones: !options.quarantine }) => h.exports.POST(jsonRequest(body)) }
}
test('OneDrive: native location/revision/quarantine commits precede single hook; 503 and per-document errors retain Main DTO', async () => {
  for (const options of [{}, { partial: true }, { revision: true }, { revision: true, partial: true }, { quarantine: true, partial: true }, { hookFail: true }]) {
    const h = driveHarness(options), baseline = driveHarness({ ...options, main: true })
    assert.deepEqual(await responseRecord(await h.post()), await responseRecord(await baseline.post()))
    assert.equal(noticeCount(h.events), 1); assert(h.events.at(-1)?.startsWith('notify:')); assert(!h.logs.join('\n').includes(secret))
  }
})
test('OneDrive: rollback/no-change/incomplete/confirming preflight never invoke M2', async () => {
  for (const options of [{ rollback: true }, { noChange: true }, { incomplete: true }, { revision: true, rollback: true }]) {
    const h = driveHarness(options), baseline = driveHarness({ ...options, main: true })
    assert.deepEqual(await responseRecord(await h.post()), await responseRecord(await baseline.post()))
    noNotifier(h)
  }
  const h = driveHarness(); assert.equal((await h.post({ carpeta: 'confirming_draxton' })).status, 422); noNotifier(h)
})

class AuditError extends Error {}
class UnauditedError extends Error {}
function ispHarness(options: { main?: boolean; fail?: boolean; denied?: boolean; production?: boolean; hookFail?: boolean } = {}) {
  const events: string[] = []; let inTx = false
  const result = { importacionId: 'synthetic', propuestasNuevas: 1, propuestasObsoletas: 0, recibo: { resultado: 'EXITO' } }
  const h = evaluate(paths.isp, { ...boundary(events, () => { assert.equal(inTx, false); assert(events.includes('commit')) }, options.hookFail),
    '@/lib/area1-puertas-produccion': { importacionesCrmCerradas: () => false }, '@/lib/prisma': { __esModule: true, default: {} },
    '@/lib/crm-isp-auth': { autorizarSuperadminIsp: async () => ({ actor: { id: 3, email: 'synthetic' } }) },
    '@/lib/crm-isp-import-core': { ErrorFicheroIsp: class extends Error {}, leerFicheroIsp: () => ({ hash: 'expected', bytes: 8 }) },
    '@/lib/crm-isp-import': { obtenerBajas: async () => ({}), planificarImportacion: async () => ({ resumen: {} }), aplicarImportacion: async (_db: any, _plan: any, _input: any, callback: any) => { inTx = true; events.push('inside-tx'); await callback({}, result); inTx = false; if (options.fail) { events.push('rollback'); throw Error(secret) } events.push('commit'); return result } },
    '@/lib/area1-import-recibo': { ErrorImportacionNoAuditada: UnauditedError, propietarioImportacion: async () => options.denied ? { ok: false, response: SyntheticResponse.json({ error: 'denied' }, { status: 403 }) } : { ok: true, actorId: 3 }, aplicarIspConRecibo: async (_db: any, _plan: any, _actor: any, apply: any) => apply(async () => { assert(inTx); events.push('receipt-in-tx') }) },
    '@/lib/area4/crm-isp-production-import': { area4IspProductionImportEnabled: () => false, area4IspProductionImportOriginAllowed: () => true } }, { ...options, env: { VERCEL_ENV: options.production ? 'production' : 'preview' } })
  return { ...h, events, post: (fields: Record<string, string> = {}) => h.exports.POST(fileRequest({ modo: 'aplicar', consultarBrevo: '0', confirmacion: 'APLICAR', hashEsperado: 'expected', ...fields }, 'fichero', 'synthetic.xlsx')) }
}
test('ISP: single hook follows native transaction and receipt, keeping exact Main DTO on notifier failure', async () => {
  for (const options of [{}, { hookFail: true }]) {
    const h = ispHarness(options), baseline = ispHarness({ ...options, main: true })
    assert.deepEqual(await responseRecord(await h.post()), await responseRecord(await baseline.post()))
    assert.deepEqual(h.events.slice(0, 3), ['inside-tx', 'receipt-in-tx', 'commit']); assert.equal(noticeCount(h.events), 1)
  }
})
test('ISP: Production opt-in, owner/hash/confirmation/simulation and rollback contracts remain hook-free', async () => {
  for (const item of [{ options: { production: true }, fields: {} }, { options: { denied: true }, fields: {} }, { options: { fail: true }, fields: {} }, { options: {}, fields: { modo: 'simular' } }, { options: {}, fields: { confirmacion: '' } }, { options: {}, fields: { hashEsperado: 'changed' } }]) {
    const h = ispHarness(item.options), baseline = ispHarness({ ...item.options, main: true })
    assert.deepEqual(await responseRecord(await h.post(item.fields)), await responseRecord(await baseline.post(item.fields))); noNotifier(h)
  }
})

function hubHarness(options: { main?: boolean; mode?: 'partial' | 'audit-fail' | 'precommit-fail'; production?: boolean; hookFail?: boolean } = {}) {
  const events: string[] = [], receipt = { journalId: 'committed-journal', resultado: 'PARCIAL', conteos: { actividades: { creados: 1 } } }
  const registrar = async (_db: any, input: any) => { events.push('original-registrar'); assert.equal(input.despues, receipt); if (options.mode === 'audit-fail') throw new AuditError() }
  const h = evaluate(paths.hub, { ...boundary(events, () => assert(events.includes('native-commit')), options.hookFail),
    'next-auth': { getServerSession: async () => ({ user: { id: '3', userType: 'admin', role: 'SUPER_ADMIN' } }) }, '@/lib/area1-puertas-produccion': { importacionesCrmCerradas: () => false }, '@/lib/auth': { authOptions: {} },
    '@/lib/area1-import-recibo': { ErrorAuditoriaImportacion: AuditError, ErrorImportacionNoAuditada: UnauditedError, propietarioImportacion: async () => ({ ok: true, actorId: 3 }), registrarReciboImportacion: registrar },
    '@/lib/area1-hubspot-historial': { ejecutarHistorialHubspot: async (mode: string, _who: any, _request: any, audit: any) => { events.push(`native:${mode}`); if (mode === 'simular') return { modo: mode, resumen: {} }; assert.equal(audit.actorId, 3); if (options.mode === 'precommit-fail') throw Error('original failure'); events.push('native-commit'); await (audit.registrar ?? registrar)({}, { actorId: 3, despues: receipt }); if (options.mode === 'partial') throw Error('original failure'); return { modo: mode, importados: { actividades: 1 }, recibo: receipt } } } }, { ...options, env: { VERCEL_ENV: options.production ? 'production' : 'preview' } })
  return { ...h, events, post: () => h.exports.POST(jsonRequest({ confirmar: true })) }
}
test('HubSpot: final/partial/audit-failed receipts coalesce single hook without changing original errors or DTO', async () => {
  for (const options of [{}, { mode: 'partial' as const }, { mode: 'audit-fail' as const }, { hookFail: true }]) {
    const h = hubHarness(options), baseline = hubHarness({ ...options, main: true })
    assert.deepEqual(await responseRecord(await h.post()), await responseRecord(await baseline.post()))
    assert.equal(noticeCount(h.events), 1); assert(h.events.includes('original-registrar')); assert(!h.logs.join('\n').includes(secret))
  }
})
test('HubSpot: Production remains blocked for GET/POST, simulation and precommit errors do not notify', async () => {
  const production = hubHarness({ production: true }); assert.equal((await production.post()).status, 404); assert.equal((await production.exports.GET()).status, 404); assert.deepEqual(production.events, []); noNotifier(production)
  const precommit = hubHarness({ mode: 'precommit-fail' }); assert.equal((await precommit.post()).status, 500); noNotifier(precommit)
  const simulation = hubHarness(); assert.equal((await simulation.exports.GET()).status, 200); noNotifier(simulation)
})

const empty = (hash: string) => ({ leidas: 0, insertadas: 0, actualizadas: 0, sinCambios: 0, rechazadas: 0, errores: [], sourceHash: hash, byCollection: {} })
function initialHarness(options: { main?: boolean; failBatch?: number; readFail?: boolean; exceptionPartial?: boolean; runFail?: boolean; callback?: () => void; hookFail?: boolean } = {}) {
  const events: string[] = []; let batches = 0, inTx = false
  const h = evaluate(paths.store, boundary(events, () => { assert.equal(inTx, false); assert(events.some(x => x.includes('commit'))) }, options.hookFail), { code: namedFunction(paths.store, 'importInitial', options.main), globals: {
    actorSchema: { parse: (id: number) => assert.equal(id, 3) }, assertRentabilidadConfiguration: () => undefined, normalizeInitialPayload: (raw: any) => raw, sourceHash: () => 'hash', emptyReport: empty,
    INITIAL_PRODUCTS: [], INITIAL_TARIFF_RULES: [], prepareVersion: (kind: string, row: any) => ({ kind, ...row }), prepareLine: (row: any) => row, prepareRule: (row: any) => row,
    transaction: async (_actor: number, operation: any) => { const own = ++batches; inTx = true; try { await operation({}); if (options.failBatch === own) { events.push(`rollback-${own}`); throw Error(secret) } events.push(`commit-${own}`) } finally { inTx = false } },
    applyVersions: async (_tx: any, rows: any[], _actor: number, report: any) => { report.insertadas += rows.length }, applyLines: async (_tx: any, rows: any[], _actor: number, report: any) => { report.insertadas += rows.length },
    readInputs: async () => { if (options.readFail) throw Error(secret); return { contracts: [], rules: [] } }, ensureExceptions: async (_alerts: any, _actor: number, onCommitted: any) => { if (options.exceptionPartial) { events.push('exception-commit'); onCommitted?.(); throw Error(secret) } return empty('hash') },
    contractReviewAlerts: () => [], appendRun: async () => { if (options.runFail) throw Error(secret); events.push('run-commit'); return { id: 'run' } }, RentabilidadError: class extends Error {},
  } })
  return { ...h, events, run: (count = 501) => h.exports.importInitial({ source: 'SYNTHETIC', products: [], rules: [], lines: Array.from({ length: count }, (_, id) => ({ key: id })) }, 3, options.callback) }
}
test('importInitial: 3 committed bounded batches give one notification and exact native counters', async () => {
  const h = initialHarness(), baseline = initialHarness({ main: true }); assert.deepEqual(plain(await h.run()), plain(await baseline.run())); assert.equal(noticeCount(h.events), 1); assert.equal(h.events.at(-2), 'run-commit')
})
test('importInitial: later rollback/read/run failure and partial exceptions retain original throw with one notification', async () => {
  for (const options of [{ failBatch: 2 }, { readFail: true }, { runFail: true }, { exceptionPartial: true }]) {
    const h = initialHarness(options); await assert.rejects(h.run(options.exceptionPartial ? 0 : 501), /SYNTHETIC_PRIVATE_FAILURE/); assert.equal(noticeCount(h.events), 1); assert(!h.logs.join('\n').includes(secret))
  }
  const h = initialHarness({ failBatch: 1 }); await assert.rejects(h.run(), /SYNTHETIC_PRIVATE_FAILURE/); noNotifier(h)
})
test('importInitial: request-owned signal avoids duplicate notifier; signal/hook failures do not change report', async () => {
  let signals = 0; const h = initialHarness({ callback: () => { signals++ } }); assert.equal((await h.run()).insertadas, 501); assert.equal(signals, 1); noNotifier(h)
  for (const options of [{ callback: () => { throw Error(secret) } }, { hookFail: true }]) { const h = initialHarness(options); assert.equal((await h.run()).insertadas, 501); assert(!h.logs.join('\n').includes(secret)) }
})
test('actual ensureExceptions: signal only after committed changed batch, not rollback or per-row notifier', async () => {
  const events: string[] = []; let batch = 0
  const h = evaluate(paths.store, {}, { code: namedFunction(paths.store, 'ensureExceptions'), globals: {
    Prisma, RentabilidadError: class extends Error {}, sourceHash: () => 'hash', safePayload: (row: any) => row, keySchema: { parse: (key: string) => key }, prepareVersion: (kind: string, payload: any) => ({ kind, key: payload.key, payload }), emptyReport: empty,
    transaction: async (_actor: number, operation: any) => { const own = ++batch; await operation({ $queryRaw: async () => [] }); if (own === 2) { events.push('rollback-2'); throw Error(secret) } events.push(`commit-${own}`) },
    applyVersions: async (_tx: any, rows: any[], _actor: number, report: any) => { report.insertadas += rows.length },
  } })
  await assert.rejects(h.exports.ensureExceptions(Array.from({ length: 251 }, (_, id) => ({ key: `synthetic-${id}` })), 3, () => events.push('signal')), /SYNTHETIC_PRIVATE_FAILURE/)
  assert.deepEqual(events, ['commit-1', 'signal', 'rollback-2']); assert.deepEqual(h.loaded, [])
})
test('store: original production writer/read-only guards are untouched and production importInitial fails before loading DB', async () => {
  for (const name of ['assertRentabilidadConfiguration', 'assertRentabilidadReadConfiguration', 'assertRentabilidadReadIdentity']) assert.equal(namedFunction(paths.store, name), namedFunction(paths.store, name, true))
  const h = evaluate(paths.store, { '@prisma/client': { Prisma }, 'node:crypto': localRequire('node:crypto'), zod: localRequire('zod'), './types': localRequire(resolve(root, 'lib/rentabilidad/types.ts')) })
  await assert.rejects(h.exports.importInitial({}, 3), /RENTABILIDAD_STAGING_REQUIRED/); assert(!h.loaded.includes('../prisma')); noNotifier(h)
})

function syncHarness(options: { main?: boolean; partial?: boolean; rebuildFail?: boolean; approved?: boolean; denied?: boolean; hookFail?: boolean } = {}) {
  const events: string[] = []
  class RentabilityError extends Error { constructor(public code: string, public status: number) { super(code) } }
  const h = evaluate(paths.sync, { ...boundary(events, () => assert(events.includes('source-commit')), options.hookFail), zod: { z: { object: () => ({ strict: () => ({ parse: (body: any) => body }) }) } },
    '@/lib/rentabilidad/auth': { requireRentabilidadAdmin: async (input: any) => { assert.deepEqual(plain(input), { write: true }); return options.denied ? { error: SyntheticResponse.json({ error: 'native readonly' }, { status: 403 }) } : { userId: 3 } } },
    '@/lib/rentabilidad/isp': { ispAvailability: () => ({ lines: true }), readConfiguredLineExport: async () => ({ payload: {}, sourceHash: 'hash' }) },
    '@/lib/rentabilidad/store': { importInitial: async (_raw: any, _actor: number, onCommitted: any) => { events.push('source-commit'); onCommitted?.(); if (options.partial) throw new RentabilityError('ORIGINAL_PARTIAL', 503); return { rechazadas: 0, insertadas: 1 } }, appendRun: async () => { events.push('run-commit'); return { id: 'run' } } },
    '@/lib/rentabilidad/report': { rebuildRentabilidadReport: async () => { events.push('rebuild'); if (options.rebuildFail) throw Error(secret) } }, '@/lib/rentabilidad/types': { monthSchema: {}, RentabilidadError: RentabilityError },
    '../_shared': { readJson: (req: Request) => req.json(), reply: (body: any, status = 200) => SyntheticResponse.json(body, { status }), failure: (e: any) => SyntheticResponse.json({ error: e.code || 'ORIGINAL_ERROR' }, { status: e.status || 500 }) } }, { ...options, env: { VERCEL_ENV: 'production', RENTABILIDAD_SYNC_APPROVED: options.approved === false ? '0' : '1' }, globals: {
      Date: class extends Date { constructor() { super('2026-11-20T00:00:00.000Z') } },
    } })
  return { ...h, events, post: () => h.exports.POST(jsonRequest({ month: '2026-11' })) }
}
test('sync: owner signal yields one notifier after later commits/report, preserving Main scheduled false and 503 errors', async () => {
  for (const options of [{}, { partial: true }, { rebuildFail: true }, { hookFail: true }]) {
    const h = syncHarness(options), baseline = syncHarness({ ...options, main: true }); assert.deepEqual(await responseRecord(await h.post()), await responseRecord(await baseline.post())); assert.equal(noticeCount(h.events), 1); assert(h.events.at(-1)?.startsWith('notify:'))
  }
})
test('sync: write:true authorization and approval denial never trigger M2 or open the native writer', async () => {
  for (const options of [{ denied: true }, { approved: false }]) { const h = syncHarness(options), baseline = syncHarness({ ...options, main: true }); assert.deepEqual(await responseRecord(await h.post()), await responseRecord(await baseline.post())); noNotifier(h) }
})

function workerHarness(options: { main?: boolean; applied?: number; failAfter?: number; cancel?: boolean; releaseFail?: boolean; hookFail?: boolean } = {}) {
  const events: string[] = []; let item = 0, applies = 0, inTx = false, releaseAttempted = false
  const job: any = { id: 'job', source: 'ISP', actorId: 3, phase: 'PROCESSING', status: 'RUNNING', checkpoint: {} }
  const repository: any = { claimNextJob: async () => ({ job }), claimNextItem: async () => item < (options.applied ?? 3) ? { item: { id: `item-${++item}`, item: { tipo: 'ISP_FACTURA' } } } : null,
    applyClaimedItem: async (input: any) => { if (options.failAfter === applies) throw Error(secret); inTx = true; await input.apply({}, {}, 3); inTx = false; applies++; events.push(`commit-${applies}`); return { kind: 'applied', outcome: 'REVISAR' } },
    getJob: async () => options.cancel && applies > 0 ? { ...job, cancelRequestedAt: new Date() } : job, finalizeIfDone: async () => job, finalizeCancellation: async () => { events.push('cancel-commit'); return job },
    recordWorkerFailure: async () => { events.push('original-failure-record') }, releaseJob: async () => { events.push('release'); releaseAttempted = true; if (options.releaseFail) throw Error('ORIGINAL_RELEASE_FAILED') } }
  const h = evaluate(paths.worker, { ...boundary(events, () => { assert.equal(inTx, false); assert.equal(releaseAttempted, true); assert(applies > 0) }, options.hookFail),
    'node:crypto': localRequire('node:crypto'), './repository': { safeError: () => 'ORIGINAL_SAFE_ERROR', systemClock: { now: () => new Date('2026-11-20T00:00:00Z') } }, './isp-sync-errors': { syncFailureDetail: () => null }, './providers/isp/isp-issued-invoice-provider': { ispItemSourceHash: () => 'hash' } }, options)
  const worker = new h.exports.FinanceSyncWorker({ repository, providerFactory: () => ({ prepare: async () => ({}), apply: async () => { assert(inTx); return 'REVISAR' } }) })
  return { ...h, events, run: () => worker.run({ budgetMs: 1000, itemLimit: 10 }) }
}
test('finance worker: multiple committed apply results notify once after successful release, preserving Main WorkerResult', async () => {
  for (const options of [{}, { cancel: true }, { hookFail: true }]) {
    const h = workerHarness(options), baseline = workerHarness({ ...options, main: true }); assert.deepEqual(plain(await h.run()), plain(await baseline.run())); assert.equal(noticeCount(h.events), 1); assert.equal(h.events.at(-2), 'release')
  }
})
test('finance worker: partial error preserves throw and notifies; zero commits also skip notification when release fails', async () => {
  const partial = workerHarness({ failAfter: 1 }); await assert.rejects(partial.run(), /SYNTHETIC_PRIVATE_FAILURE/); assert.deepEqual(partial.events, ['commit-1', 'original-failure-record', 'release', 'notify:finance-sync-worker'])
  const none = workerHarness({ applied: 0 }); assert.equal((await none.run()).appliedItems, 0); noNotifier(none)
  const release = workerHarness({ applied: 0, releaseFail: true }); await assert.rejects(release.run(), { message: 'ORIGINAL_RELEASE_FAILED' }); noNotifier(release); assert.equal(noticeCount(release.events), 0)
})

test('finance worker: three commits survive failed release with one M2 notification and the exact original Main error', async () => {
  for (const options of [{ releaseFail: true }, { releaseFail: true, hookFail: true }]) {
    const h = workerHarness(options), baseline = workerHarness({ ...options, main: true })
    await assert.rejects(baseline.run(), { message: 'ORIGINAL_RELEASE_FAILED' })
    await assert.rejects(h.run(), { message: 'ORIGINAL_RELEASE_FAILED' })
    assert.deepEqual(h.events, ['commit-1', 'commit-2', 'commit-3', 'release', 'notify:finance-sync-worker'])
    assert.equal(noticeCount(h.events), 1); assert(!h.logs.join('\n').includes(secret))
  }
})

test('all hooks are dynamic and do not import M2 source writers, change Main guards or add Stage producers', () => {
  for (const file of Object.values(paths)) { const text = source(file); assert.match(text, /await import\(['"].*dashboard-summary-import['"]\)/); assert(!/from ['"].*dashboard-summary-(?:producer|store|import)['"]/.test(text)); assert(!text.includes('runtime-presentation-stage-producer')); assert(!text.includes('m2DashboardStagingEnabled')) }
  assert.equal(namedFunction(paths.hub, 'POST').split('const body =')[0], namedFunction(paths.hub, 'POST', true).split('const body =')[0])
  assert.equal(namedFunction(paths.isp, 'GET'), namedFunction(paths.isp, 'GET', true))
  assert.equal(namedFunction(paths.bank, 'GET'), namedFunction(paths.bank, 'GET', true))
  assert.equal(namedFunction(paths.drive, 'GET'), namedFunction(paths.drive, 'GET', true))
})
