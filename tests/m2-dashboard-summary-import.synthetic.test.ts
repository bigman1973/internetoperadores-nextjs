import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import ts from 'typescript'
import { Prisma } from '@prisma/client'
import * as policy from '../lib/area4/policy'
import { m2DashboardStagingEnabled } from '../lib/m2/dashboard-summary-access'

/** Wiring tests only: all DB, provider, session and Next after IO is mocked. No SQL,
 * login, import, deployment or real-data equivalence is performed or claimed. */
const root = resolve(__dirname, '..')
const projectRequire = createRequire(resolve(root, 'package.json'))
const source = (file: string) => readFileSync(resolve(root, file), 'utf8')
const copy = (value: any) => JSON.parse(JSON.stringify(value))
const stageEnv = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', AREA4_OWNER_USER_ID: '3' }
const privateFailure = 'SYNTHETIC_PRIVATE_FAILURE_MUST_NOT_BE_LOGGED'
const paths = {
  notifier: 'lib/m2/dashboard-summary-import.ts', producer: 'lib/m2/dashboard-summary-producer.ts',
  bank: 'app/api/admin/finanzas/importar-movimientos/route.ts', drive: 'app/api/admin/finanzas/sincronizar-onedrive/route.ts',
  isp: 'app/api/admin/crm/isp/importar/route.ts', hub: 'app/api/admin/crm/hubspot/historial/route.ts',
  store: 'lib/rentabilidad/store.ts', sync: 'app/api/admin/rentabilidad/sync/route.ts',
  worker: 'lib/finanzas/sync-jobs/worker.ts', durable: 'lib/rentabilidad/runtime-presentation-stage-producer.ts',
}

class SyntheticResponse extends Response {
  static json(body: any, init?: ResponseInit) {
    return new SyntheticResponse(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...init?.headers } })
  }
}
function evaluate(code: string, file: string, imports: Record<string, any>, env: Record<string, string | undefined> = stageEnv, extra: Record<string, any> = {}) {
  const module = { exports: {} as any }, loaded: string[] = [], logs: string[] = []
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  vm.runInNewContext(js, { module, exports: module.exports, process: { env }, Buffer, Date, Intl, performance,
    Request, Response, FormData, Blob, URL, TextDecoder, Uint8Array, Error, setTimeout, clearTimeout,
    console: { info: (...args: any[]) => logs.push(args.map(String).join(' ')), error: () => undefined, warn: () => undefined },
    require: (name: string) => {
      loaded.push(name)
      if (!Object.hasOwn(imports, name)) throw Error(`UNEXPECTED_SYNTHETIC_IMPORT:${name}`)
      if (imports[name] instanceof Error) throw imports[name]
      return imports[name]
    }, ...extra }, { filename: file })
  return { exports: module.exports, loaded, logs }
}
function declaredFunction(file: string, name: string) {
  const text = source(file), ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert(fn, `missing function ${name}`)
  return fn.getText(ast)
}
function baseImports(enabled = true, notify?: (label: string) => Promise<any>) {
  const calls: string[] = []
  const notification = notify ?? (async (label: string) => { calls.push(`notify:${label}`); return { state: 'scheduled', code: 'M2_IMPORT_SCHEDULED' } })
  return { calls, imports: {
    'next/server': { NextResponse: SyntheticResponse },
    '@/lib/m2/dashboard-summary-access': { m2DashboardStagingEnabled: () => enabled },
    '../m2/dashboard-summary-access': { m2DashboardStagingEnabled: () => enabled },
    '../../m2/dashboard-summary-access': { m2DashboardStagingEnabled: () => enabled },
    '@/lib/m2/dashboard-summary-import': { notifyM2DashboardImport: notification },
    '../m2/dashboard-summary-import': { notifyM2DashboardImport: notification },
    '../../m2/dashboard-summary-import': { notifyM2DashboardImport: notification },
  } as Record<string, any> }
}
const notificationCount = (calls: string[]) => calls.filter(call => call.startsWith('notify:')).length
function noHeavyImport(h: { loaded: string[] }) {
  assert(!h.loaded.some(name => name.endsWith('dashboard-summary-import') || name.endsWith('dashboard-summary-producer') || name.endsWith('dashboard-summary-store')))
}
function requestJson(body: any, origin = 'https://synthetic.example') {
  const req: any = new Request('https://synthetic.example/import', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  req.nextUrl = new URL(req.url)
  return req
}
function requestFile(fields: Record<string, string>, field: string, name: string) {
  const form = new FormData()
  form.set(field, new Blob(['synthetic bounded contents']), name)
  for (const [key, value] of Object.entries(fields)) form.set(key, value)
  const req: any = new Request('https://synthetic.example/import', { method: 'POST', headers: { origin: 'https://synthetic.example' }, body: form })
  req.nextUrl = new URL(req.url)
  return req
}

function notifierHarness(options: { stage?: boolean; authorized?: boolean; invalidateFailure?: boolean; afterUnavailable?: boolean; motorFailure?: boolean; env?: Record<string, string | undefined> } = {}) {
  const calls: string[] = [], callbacks: Array<() => Promise<void>> = []
  let motorDone = false, finishMotor!: () => void
  const db = {}, motorBarrier = new Promise<void>(resolve => { finishMotor = resolve })
  const h = evaluate(source(paths.notifier), paths.notifier, {
    './dashboard-summary-producer': {
      assertM2DashboardSummaryStage: () => { calls.push('stage'); if (options.stage === false) throw Error(privateFailure) },
      authorizeM2DashboardSummaryService: async (actorId: number, supplied: unknown) => {
        calls.push('authorize'); assert.equal(actorId, 3); assert.equal(supplied, db)
        if (options.authorized === false) throw Error(privateFailure)
      },
      recalculateM2DashboardSummary: async (actorId: number, reason: string) => {
        calls.push('motor'); assert.equal(actorId, 3); assert.equal(reason, 'import')
        await motorBarrier
        if (options.motorFailure) throw Error(privateFailure)
        motorDone = true
        return { state: 'ready', counts: { finance: { ready: 1, error: 0 } } }
      },
    },
    './dashboard-summary-store': { invalidateM2DashboardSummary: async (supplied: unknown) => {
      calls.push('invalidate'); assert.equal(supplied, db)
      if (options.invalidateFailure) throw Error(privateFailure)
      return BigInt(1)
    } },
    '../prisma': { prisma: db },
    'next/server': { after: (callback: () => Promise<void>) => {
      calls.push('after'); if (options.afterUnavailable) throw Error(privateFailure)
      callbacks.push(callback)
    } },
  }, { ...stageEnv, ...options.env })
  return { ...h, calls, callbacks, finishMotor, motorDone: () => motorDone }
}
test('notifier uses internal actor 3 without artificial env; Stage -> await authorization -> invalidation -> after; motor awaited', async () => {
  for (const actorEnv of [undefined, '904', 'not-an-id']) {
    const h = notifierHarness({ env: { RENTABILIDAD_SYSTEM_ACTOR_ID: actorEnv } })
    const result = await h.exports.notifyM2DashboardImport('private-source-label')
    assert.deepEqual(copy(result), { state: 'scheduled', code: 'M2_IMPORT_SCHEDULED' })
    assert.deepEqual(h.calls, ['stage', 'authorize', 'invalidate', 'after'])
    assert.equal(h.callbacks.length, 1)
    let callbackDone = false
    const pending = h.callbacks[0]().then(() => { callbackDone = true })
    await Promise.resolve(); assert.equal(callbackDone, false); assert.equal(h.motorDone(), false)
    h.finishMotor(); await pending
    assert.equal(h.motorDone(), true); assert.equal(callbackDone, true)
    assert(!h.logs.join('\n').includes('private-source-label'))
  }
})
test('notifier authorization failure and non-Stage never invalidate or schedule; non-Stage does not load Prisma', async () => {
  for (const options of [{ stage: false }, { authorized: false }, { invalidateFailure: true }]) {
    const h = notifierHarness(options), result = await h.exports.notifyM2DashboardImport('synthetic')
    assert.equal(result.state, 'error'); assert.equal(h.callbacks.length, 0)
    if (options.stage === false) { assert.deepEqual(h.calls, ['stage']); assert(!h.loaded.includes('../prisma')) }
    if (options.authorized === false) assert.deepEqual(h.calls, ['stage', 'authorize'])
    assert(!h.logs.join('\n').includes(privateFailure))
  }
})
test('outside Next request remains explicitly blocked after invalidation, never detached, retried or false scheduled', async () => {
  const h = notifierHarness({ afterUnavailable: true }), result = await h.exports.notifyM2DashboardImport('synthetic')
  assert.deepEqual(copy(result), { state: 'blocked', code: 'M2_AFTER_UNAVAILABLE' })
  assert.deepEqual(h.calls, ['stage', 'authorize', 'invalidate', 'after']); assert.equal(h.callbacks.length, 0)
  assert(!h.calls.includes('motor')); assert(!h.logs.join('\n').includes(privateFailure))
})
test('invalid labels fail before runtime IO; callback failure does not throw into the import or disclose cause', async () => {
  for (const label of ['', 'x'.repeat(129), null]) {
    const h = notifierHarness(), result = await h.exports.notifyM2DashboardImport(label)
    assert.deepEqual(copy(result), { state: 'blocked', code: 'M2_IMPORT_BLOCKED' })
    assert.deepEqual(h.calls, ['stage']); assert(!h.loaded.includes('../prisma'))
  }
  const h = notifierHarness({ motorFailure: true })
  await h.exports.notifyM2DashboardImport('synthetic'); h.finishMotor(); await h.callbacks[0]()
  assert(h.logs.some(log => log.includes('M2_IMPORT_SUMMARY_FAILED')))
  assert(!h.logs.join('\n').includes(privateFailure))
})

test('real service authorization checks actual Stage DB/role, live SUPER_ADMIN and real configured owner, with no session or ACL', async () => {
  for (const bad of ['none', 'stage', 'actor', 'db', 'db-role', 'inactive', 'role', 'owner', 'owner-invalid']) {
    const env = { ...stageEnv, ...(bad === 'stage' ? { VERCEL_ENV: 'production' } : {}),
      ...(bad === 'owner' ? { AREA4_OWNER_USER_ID: '904' } : {}), ...(bad === 'owner-invalid' ? { AREA4_OWNER_USER_ID: 'invalid' } : {}) }
    const sql: string[] = []
    const db = { $queryRaw: async (query: Prisma.Sql) => {
      sql.push(query.text)
      if (query.text.includes('current_database()')) return [{ db: bad === 'db' ? 'not-stage' : 'io_staging_finanzas', usr: bad === 'db-role' ? 'not-stage-role' : 'io_staging_finanzas' }]
      return [{ id: 3, activo: bad !== 'inactive', rol: bad === 'role' ? 'GERENTE' : 'SUPER_ADMIN' }]
    } }
    const h = evaluate(source(paths.producer), paths.producer, {
      '@prisma/client': { Prisma }, '../area4/policy': { ...policy, isArea4Owner: (actor: any) => policy.isArea4Owner(actor, env) },
      '../area4/section-registry': {}, './dashboard-summary-access': { m2DashboardStagingEnabled: () => m2DashboardStagingEnabled(env) },
      './dashboard-summary-store': {}, './dashboard-summary-types': {},
    }, env)
    const result = h.exports.authorizeM2DashboardSummaryService(bad === 'actor' ? 904 : 3, db)
    if (bad === 'none') assert.equal((await result).id, 3)
    else await assert.rejects(result, /M2_SERVICE_FORBIDDEN/)
    if (bad === 'stage' || bad === 'actor') assert.equal(sql.length, 0)
    for (const text of sql) assert.match(text.trim(), /LIMIT 1$/)
    assert(!h.loaded.some(name => /auth|session|live-admin/.test(name)))
  }
})

function bankHarness(options: { stage?: boolean; allFail?: boolean; partial?: boolean; auditFail?: boolean; blocked?: boolean; hookFail?: boolean } = {}) {
  const b = baseImports(options.stage !== false), commits: string[] = []
  const movements = [1, 2].map(id => ({ fechaOperacion: new Date('2026-11-20T00:00:00Z'), fechaValor: null,
    importe: 1, saldo: null, concepto: `synthetic-${id}`, hashUnico: `hash-${id}` }))
  let writes = 0
  const db = {
    cuentaBancaria: { findUnique: async () => ({ id: 'account', banco: 'Santander', saldoActual: null, fechaSaldo: null, fechaCorteExtracto: null }), updateMany: async () => ({ count: 0 }) },
    movimientoBancario: { findMany: async () => [], create: async () => {
      writes++; if (options.allFail || (options.partial && writes === 2)) throw Error(privateFailure)
      commits.push('movement-commit'); return { id: `m-${writes}` }
    } }, reglaImputacion: { findMany: async () => [] }, importacionExtracto: { create: async () => {
      if (options.auditFail) throw Error(privateFailure)
      commits.push('audit-commit'); return { id: 'audit' }
    } },
  }
  const h = evaluate(source(paths.bank), paths.bank, { ...b.imports,
    ...(options.hookFail ? { '@/lib/m2/dashboard-summary-import': Error(privateFailure) } : {}),
    'next-auth': { getServerSession: async () => ({ user: { userType: 'admin' } }) },
    'node:crypto': projectRequire('node:crypto'), xlsx: {}, '@/lib/prisma': { prisma: db }, '@/lib/auth': { authOptions: {} },
    '@/lib/api-admin-area-read': { checkAdminAreaWrite: async () => null },
    '@/lib/finanzas/finance-runtime-safety': { assertFinanceRuntimeReady: async () => { if (options.blocked) throw Error('STAGING_ISOLATION_REQUIRED') } },
    '@/lib/finanzas/vivid-statement-validation': {},
    '@/lib/finanzas/parsers': { parseSantanderTXT: () => movements, detectarFormato: () => 'santander' },
    '@/lib/finanzas/bank-balance-chain': { fechaCorteExtracto: () => null, detectarSolapesExtracto: () => [], analizarCadenaSaldo: () => ({ estado: 'SIN_SALDO', puedeActualizarSaldo: false, ultimoSaldoConocido: null, fechaUltimoMovimiento: null, avisos: [] }) },
    '@/lib/finanzas/bank-order-by-balance': { derivarOrdenBancarioPorSaldo: () => [] }, '@/lib/finanzas/movement-catalog': {},
  })
  return { ...h, calls: b.calls, commits, post: () => h.exports.POST(requestFile({ cuentaId: 'account', banco: 'santander' }, 'archivo', 'synthetic.txt')) }
}
test('bank partial 207 retains original DTO and notifies once after confirmed movements and audit', async () => {
  const h = bankHarness({ partial: true }), response = await h.post(), body = await response.json()
  assert.equal(response.status, 207); assert.equal(body.success, false)
  assert.equal(body.resumen.insertados, 1); assert.equal(body.resumen.errores, 1); assert.equal(body.resumen.reglasAplicadas, 0)
  assert.equal(body.errores.length, 1); assert.equal(body.fechaCorteExtracto, null)
  assert.deepEqual(h.commits, ['movement-commit', 'audit-commit']); assert.equal(notificationCount(h.calls), 1)
  assert(!Object.hasOwn(body, 'scheduled')); assert(!Object.hasOwn(body, 'm2'))
})
test('bank later failure after source commit still notifies while preserving 500, isolation block never notifies', async () => {
  const partial = bankHarness({ auditFail: true }), response = await partial.post()
  assert.equal(response.status, 500); assert.deepEqual(await response.json(), { error: 'No se pudo importar el extracto' })
  assert.equal(notificationCount(partial.calls), 1)
  const rollback = bankHarness({ allFail: true, auditFail: true })
  assert.equal((await rollback.post()).status, 500); assert.equal(notificationCount(rollback.calls), 0)
  noHeavyImport(rollback)
  const blocked = bankHarness({ blocked: true })
  assert.equal((await blocked.post()).status, 503); assert.equal(blocked.commits.length, 0); noHeavyImport(blocked)
})
test('bank non-Stage does not import M2 motor/store; notifier loading error never changes original success', async () => {
  const live = bankHarness({ stage: false }), response = await live.post()
  assert.equal(response.status, 200); assert.equal((await response.json()).success, true); noHeavyImport(live)
  const hook = bankHarness({ hookFail: true }), original = await hook.post()
  assert.equal(original.status, 200); assert.equal((await original.json()).success, true)
  assert(!hook.logs.join('\n').includes(privateFailure))
})

function driveHarness(options: { stage?: boolean; noChange?: boolean; partial?: boolean; firstRollback?: boolean; legacy?: boolean; incomplete?: boolean; quarantine?: boolean } = {}) {
  const b = baseImports(options.stage !== false), events: string[] = []
  let inTx = 0, txNumber = 0
  const existing = options.quarantine ? [] : [1, 2].map(id => ({ id: `f-${id}`, oneDriveItemId: `item-${id}`, oneDriveDriveId: options.legacy ? null : 'drive', carpetaOrigen: 'old', archivoOneDrive: 'old', oneDriveRutaActual: 'old', estadoCarpeta: 'old', etiquetaMateriales: null }))
  const db: any = {
    usuarioAdmin: { findUnique: async () => ({ activo: true }) },
    facturaRecibida: { findMany: async () => existing, findUnique: async ({ where }: any) => existing.find(row => row.id === where.id),
      update: async () => { assert(inTx); if (options.firstRollback || (options.partial && txNumber === 2)) throw Error(privateFailure) },
      create: async () => { assert(inTx); if (options.partial && txNumber === 2) throw Error(privateFailure); return { id: `f-${txNumber}` } },
    },
    revisionLecturaFacturaRecibida: { findMany: async () => [], upsert: async () => { assert(inTx); events.push('quarantine-write'); if (options.partial && txNumber === 2) throw Error(privateFailure) } },
    historialUbicacionFacturaRecibida: { create: async () => { assert(inTx) } },
    $queryRaw: async (query: TemplateStringsArray) => query.join('?').includes('current_database()') ? [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas' }] : [],
    $transaction: async (fn: any) => { inTx++; const ownTx = ++txNumber
      const tx = { ...db, facturaRecibida: { ...db.facturaRecibida, update: async () => {
        assert(inTx > 0); if (options.firstRollback || (options.partial && ownTx === 2)) throw Error(privateFailure)
      } } }
      try { const r = await fn(tx); events.push(`commit-${ownTx}`); return r }
      catch (e) { events.push(`rollback-${ownTx}`); throw e }
      finally { inTx-- }
    },
  }
  const notify = async (label: string) => { assert.equal(inTx, 0); events.push('notify'); b.calls.push(`notify:${label}`) }
  b.imports['@/lib/m2/dashboard-summary-import'] = { notifyM2DashboardImport: notify }
  class KnownRequestError extends Error { code = 'P2002' }
  const folders = { pendiente: { nombre: 'Pendiente' }, materiales: { nombre: 'Materiales' }, confirming_draxton: { nombre: 'Confirming' }, raiz: { nombre: 'Raiz' } }
  const location = (_item: any, key: string) => options.noChange ? { oneDriveDriveId: 'drive', carpetaOrigen: 'old', archivoOneDrive: 'old', oneDriveRutaActual: 'old', estadoCarpeta: 'old', etiquetaMateriales: null } : { oneDriveDriveId: 'drive', carpetaOrigen: key, archivoOneDrive: 'new', oneDriveRutaActual: 'new', estadoCarpeta: 'new', etiquetaMateriales: null }
  const h = evaluate(source(paths.drive), paths.drive, { ...b.imports,
    'next-auth': { getServerSession: async () => ({ user: { id: '3', userType: 'admin' } }) },
    '@prisma/client': { Prisma: { PrismaClientKnownRequestError: KnownRequestError } }, '@/lib/prisma': { prisma: db }, '@/lib/auth': { authOptions: {} },
    '@/lib/api-admin-area-read': { checkAdminAreaWrite: async () => null, checkAdminAreaRead: async () => null },
    '@/lib/finanzas/microsoft-graph': { FACTURAS_BASE_PATH: 'base', resolveInvoiceLibrary: async () => ({ driveId: 'drive' }),
      listFolderContents: async (_drive: string, path: string) => {
        if (options.incomplete && path.endsWith('Pendiente')) throw Error(privateFailure)
        return path.endsWith('Pendiente') ? [1, 2].map(id => ({ id: `item-${id}`, name: `synthetic-${id}.pdf` })) : []
      }, downloadFile: async () => Buffer.from('synthetic-document') },
    '@/lib/finanzas/ocr-facturas': { extraerDatosFactura: async () => ({ proveedor: 'synthetic', fecha: '2026-11-20', total: 1 }) },
    '@/lib/finanzas/onedrive-inventory': { INVOICE_FOLDERS: folders, invoiceFile: () => true,
      invoiceLocation: location, inventoryStatus: () => ({ total: 2, nuevos: 2 }), unavailableFolder: () => ({ error: 'unavailable' }), normalizeInvoiceFolder: (key: string) => key },
    '@/lib/finanzas/invoice-quality': { fechaDocumentoUtc: (value: string) => new Date(value), validarResultadoOcrNuevo: () => ({ ok: false, motivo: 'SYNTHETIC_REVIEW' }) },
    '@/lib/finanzas/invoice-quality-db': { auditarCambioB2: async () => undefined },
  }, { ...stageEnv, FINANCE_STAGING_SANDBOX: '1' })
  return { ...h, calls: b.calls, events, post: (body: any = { carpeta: 'pendiente', soloUbicaciones: !options.quarantine }) => h.exports.POST(requestJson(body)) }
}
test('OneDrive protected partial 503 notifies once after first location commit, not after rollback', async () => {
  const h = driveHarness({ partial: true }), response = await h.post()
  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), { error: 'No se completó la actualización. Los cambios confirmados conservan historial; reintenta para continuar sin duplicarlos.' })
  assert.deepEqual(h.events.slice(0, 2).sort(), ['commit-1', 'rollback-2']); assert.equal(h.events.at(-1), 'notify'); assert.equal(notificationCount(h.calls), 1)
})
test('OneDrive quarantine commits also invalidate once while original per-document errors and DTO survive', async () => {
  const h = driveHarness({ quarantine: true, partial: true }), response = await h.post(), body = await response.json()
  assert.equal(response.status, 200); assert.equal(body.procesados, 1); assert.equal(body.errores, 1)
  assert.equal(body.resultados[0].estado, 'cuarentena_revisar_lectura'); assert.equal(body.resultados[1].estado, 'error')
  assert.equal(notificationCount(h.calls), 1); assert.equal(h.events.at(-1), 'notify')
})
test('OneDrive preflight protections, no changes, all rollbacks and non-Stage do not load M2', async () => {
  for (const options of [{ legacy: true }, { incomplete: true }, { firstRollback: true }, { stage: false }]) {
    const h = driveHarness(options), response = await h.post()
    if (options.legacy) assert.equal(response.status, 409)
    if (options.incomplete || options.firstRollback) assert.equal(response.status, 503)
    if (options.stage === false) assert.equal(response.status, 200)
    assert.equal(notificationCount(h.calls), 0); noHeavyImport(h)
  }
  const noChange = driveHarness({ noChange: true })
  await noChange.post(); assert.equal(notificationCount(noChange.calls), 0); noHeavyImport(noChange)
  const confirming = driveHarness(), denied = await confirming.post({ carpeta: 'confirming_draxton' })
  assert.equal(denied.status, 422); noHeavyImport(confirming)
})

class SyntheticAuditError extends Error {}
class SyntheticUnauditedError extends Error {}
function ispHarness(options: { stage?: boolean; fail?: boolean; denied?: boolean } = {}) {
  const b = baseImports(options.stage !== false), events: string[] = []
  let inTx = false
  const result = { importacionId: 'synthetic', propuestasNuevas: 1, propuestasObsoletas: 0, recibo: { resultado: 'EXITO' } }
  b.imports['@/lib/m2/dashboard-summary-import'] = { notifyM2DashboardImport: async () => { assert.equal(inTx, false); events.push('notify'); b.calls.push('notify:isp') } }
  const h = evaluate(source(paths.isp), paths.isp, { ...b.imports,
    '@/lib/area1-puertas-produccion': { importacionesCrmCerradas: () => false }, '@/lib/prisma': { __esModule: true, default: {} },
    '@/lib/crm-isp-auth': { autorizarSuperadminIsp: async () => ({ actor: { id: 3, email: 'synthetic' } }) },
    '@/lib/crm-isp-import-core': { ErrorFicheroIsp: class extends Error {}, leerFicheroIsp: () => ({ hash: 'expected', bytes: 8 }) },
    '@/lib/crm-isp-import': { obtenerBajas: async () => ({}), planificarImportacion: async () => ({ resumen: {} }), aplicarImportacion: async (_db: any, _plan: any, _input: any, callback: any) => {
      inTx = true; events.push('inside-tx'); await callback({}, result); inTx = false
      if (options.fail) { events.push('rollback'); throw Error(privateFailure) }
      events.push('commit'); return result
    } },
    '@/lib/area1-import-recibo': { ErrorImportacionNoAuditada: SyntheticUnauditedError, propietarioImportacion: async () => options.denied ? { ok: false, response: SyntheticResponse.json({ error: 'denied' }, { status: 403 }) } : { ok: true, actorId: 3 },
      aplicarIspConRecibo: async (_db: any, _plan: any, _actor: any, apply: any) => apply(async () => { assert(inTx); events.push('receipt-inside-tx') }) },
  })
  return { ...h, calls: b.calls, events, post: (fields: Record<string, string> = {}) => h.exports.POST(requestFile({ modo: 'aplicar', consultarBrevo: '0', confirmacion: 'APLICAR', hashEsperado: 'expected', ...fields }, 'fichero', 'synthetic.xlsx')) }
}
test('ISP hook is strictly after aplicarIspConRecibo commit; its original receipt/hash DTO is intact', async () => {
  const h = ispHarness(), response = await h.post(), body = await response.json()
  assert.equal(response.status, 200); assert.equal(body.hash, 'expected'); assert.deepEqual(body.recibo, { resultado: 'EXITO' })
  assert.deepEqual(h.events, ['inside-tx', 'receipt-inside-tx', 'commit', 'notify'])
  assert.equal(notificationCount(h.calls), 1)
})
test('ISP simulation, confirmation/hash guards, rollback, owner deny and non-Stage never load M2 motor/store', async () => {
  for (const item of [
    { options: {}, fields: { modo: 'simular' }, status: 200 }, { options: {}, fields: { confirmacion: '' }, status: 400 },
    { options: {}, fields: { hashEsperado: 'changed' }, status: 409 }, { options: { fail: true }, fields: {}, status: 500 },
    { options: { denied: true }, fields: {}, status: 403 }, { options: { stage: false }, fields: {}, status: 200 },
  ]) {
    const h = ispHarness(item.options), response = await h.post(item.fields)
    assert.equal(response.status, item.status); assert.equal(notificationCount(h.calls), 0); noHeavyImport(h)
  }
})

function hubHarness(options: { stage?: boolean; mode?: 'partial' | 'audit-fail' | 'precommit-fail'; denied?: boolean } = {}) {
  const b = baseImports(options.stage !== false), events: string[] = []
  const receipt = { journalId: 'committed-journal', resultado: 'PARCIAL', conteos: { actividades: { creados: 1 } } }
  const h = evaluate(source(paths.hub), paths.hub, { ...b.imports,
    'next-auth': { getServerSession: async () => ({ user: { id: '3', userType: 'admin', role: 'SUPER_ADMIN' } }) },
    '@/lib/area1-puertas-produccion': { importacionesCrmCerradas: () => false }, '@/lib/auth': { authOptions: {} },
    '@/lib/area1-import-recibo': { ErrorAuditoriaImportacion: SyntheticAuditError, ErrorImportacionNoAuditada: SyntheticUnauditedError,
      propietarioImportacion: async () => options.denied ? { ok: false, response: SyntheticResponse.json({ error: 'denied' }, { status: 403 }) } : { ok: true, actorId: 3 },
      registrarReciboImportacion: async (_db: any, input: any) => { events.push('original-registrar'); assert.equal(input.despues, receipt); if (options.mode === 'audit-fail') throw new SyntheticAuditError() },
    },
    '@/lib/area1-hubspot-historial': { ejecutarHistorialHubspot: async (mode: string, _who: any, _request: any, audit: any) => {
      events.push(`native:${mode}`)
      if (mode === 'simular') { assert.equal(audit, undefined); return { modo: mode, resumen: {} } }
      assert.equal(audit.actorId, 3)
      if (options.mode === 'precommit-fail') throw Error('original protected failure')
      events.push('native-commit')
      if (audit.registrar) await audit.registrar({}, { actorId: 3, origen: 'crm.hubspot.historial', despues: receipt })
      else assert.equal(options.stage, false)
      if (options.mode === 'partial') throw Error('original protected failure')
      return { modo: mode, importados: { actividades: 1 }, recibo: receipt }
    } },
  })
  return { ...h, calls: b.calls, events, post: (confirmar = true) => h.exports.POST(requestJson({ confirmar })) }
}
test('HubSpot original historial captures confirmed partial receipt without changing its error/status or swallowing audit', async () => {
  const partial = hubHarness({ mode: 'partial' }), response = await partial.post()
  assert.equal(response.status, 500); assert.deepEqual(await response.json(), { error: 'original protected failure' })
  assert.deepEqual(partial.events, ['native:importar', 'native-commit', 'original-registrar']); assert.equal(notificationCount(partial.calls), 1)
  const audit = hubHarness({ mode: 'audit-fail' }), failed = await audit.post()
  assert.equal(failed.status, 500); assert.equal((await failed.json()).auditoria, 'NO_REGISTRADA')
  assert.equal(notificationCount(audit.calls), 1); assert(audit.events.includes('original-registrar'))
})
test('HubSpot simulation, precommit errors, confirmation, owner deny and non-Stage remain hook-free', async () => {
  const simulate = hubHarness(); assert.equal((await simulate.exports.GET()).status, 200); noHeavyImport(simulate)
  for (const options of [{ mode: 'precommit-fail' as const }, { denied: true }, { stage: false }]) {
    const h = hubHarness(options), response = await h.post()
    assert.equal(response.status, options.mode ? 500 : options.denied ? 403 : 200)
    assert.equal(notificationCount(h.calls), 0); noHeavyImport(h)
  }
  const confirmation = hubHarness(); assert.equal((await confirmation.post(false)).status, 400); noHeavyImport(confirmation)
})

function initialHarness(options: { stage?: boolean; failBatch?: number; readFail?: boolean; exceptionsPartial?: boolean; callback?: () => void } = {}) {
  const b = baseImports(options.stage !== false), events: string[] = []
  let batches = 0
  const empty = (hash: string) => ({ leidas: 0, insertadas: 0, actualizadas: 0, sinCambios: 0, rechazadas: 0, errores: [], sourceHash: hash, byCollection: {} })
  const code = declaredFunction(paths.store, 'importInitial') + '\nmodule.exports = { importInitial };'
  const h = evaluate(code, paths.store, b.imports, stageEnv, {
    m2DashboardStagingEnabled: () => options.stage !== false,
    actorSchema: { parse: (id: number) => assert.equal(id, 3) }, assertRentabilidadConfiguration: () => undefined,
    normalizeInitialPayload: (raw: any) => raw, sourceHash: () => 'source-hash', emptyReport: empty,
    INITIAL_PRODUCTS: [], INITIAL_TARIFF_RULES: [],
    prepareVersion: (kind: string, row: any) => ({ kind, ...row }), prepareLine: (row: any) => row, prepareRule: (row: any) => row,
    transaction: async (_actor: number, operation: any) => {
      batches++; events.push(`tx-${batches}`); await operation({})
      if (options.failBatch === batches) { events.push(`rollback-${batches}`); throw Error(privateFailure) }
      events.push(`commit-${batches}`)
    },
    applyVersions: async (_tx: any, rows: any[], _actor: number, report: any) => { report.insertadas += rows.length },
    applyLines: async (_tx: any, rows: any[], _actor: number, report: any) => { report.insertadas += rows.length },
    readInputs: async () => { if (options.readFail) throw Error(privateFailure); return { contracts: [], rules: [] } },
    ensureExceptions: async (_alerts: any, _actor: number, onCommitted: any) => { if (options.exceptionsPartial) { events.push('exception-commit'); onCommitted(); throw Error(privateFailure) } return empty('hash') },
    contractReviewAlerts: () => [], appendRun: async () => { events.push('run-commit'); return { id: 'run' } },
    RentabilidadError: class extends Error {},
  })
  return { ...h, calls: b.calls, events, run: (count = 501) => h.exports.importInitial({ source: 'SYNTHETIC', products: [], rules: [], lines: Array.from({ length: count }, (_, id) => ({ key: id })) }, 3, options.callback) }
}
test('importInitial coalesces 3 bounded committed batches into one notifier; DTO and counters remain native', async () => {
  const h = initialHarness(), result = await h.run()
  assert.equal(result.leidas, 501); assert.equal(result.insertadas, 501); assert.equal(result.rechazadas, 0)
  assert.deepEqual(h.events, ['tx-1', 'commit-1', 'tx-2', 'commit-2', 'tx-3', 'commit-3', 'run-commit'])
  assert.equal(notificationCount(h.calls), 1); assert(!Object.hasOwn(result, 'scheduled'))
})
test('importInitial later rollback/read failure/exception partial preserve the original throw and notify only real committed batches', async () => {
  for (const options of [{ failBatch: 2 }, { readFail: true }, { exceptionsPartial: true }]) {
    const h = initialHarness(options); await assert.rejects(h.run(options.exceptionsPartial ? 0 : 501), /SYNTHETIC_PRIVATE_FAILURE/)
    assert.equal(notificationCount(h.calls), 1); assert(!h.logs.join('\n').includes(privateFailure))
  }
  const first = initialHarness({ failBatch: 1 }); await assert.rejects(first.run(), /SYNTHETIC_PRIVATE_FAILURE/)
  assert.equal(notificationCount(first.calls), 0); noHeavyImport(first)
})
test('importInitial request-owned commit signal avoids nested after; non-Stage imports remain hook-free', async () => {
  let signals = 0
  const owned = initialHarness({ callback: () => { signals++ } }); await owned.run()
  assert.equal(signals, 1); assert.equal(notificationCount(owned.calls), 0); noHeavyImport(owned)
  const callbackFail = initialHarness({ callback: () => { throw Error(privateFailure) } })
  assert.equal((await callbackFail.run()).insertadas, 501); assert(!callbackFail.logs.join('\n').includes(privateFailure))
  const live = initialHarness({ stage: false }); await live.run(); noHeavyImport(live)
})

function syncHarness(options: { stage?: boolean; approved?: boolean; partial?: boolean; rebuildFail?: boolean } = {}) {
  const b = baseImports(options.stage !== false), events: string[] = []
  class RentabilityError extends Error { constructor(public code: string, public status: number) { super(code) } }
  const h = evaluate(source(paths.sync), paths.sync, { ...b.imports,
    zod: { z: { object: () => ({ strict: () => ({ parse: (body: any) => body }) }) } },
    '@/lib/rentabilidad/auth': { requireRentabilidadAdmin: async () => ({ userId: 3 }) },
    '@/lib/rentabilidad/isp': { ispAvailability: () => ({ lines: true }), readConfiguredLineExport: async () => ({ payload: {}, sourceHash: 'hash' }) },
    '@/lib/rentabilidad/store': { importInitial: async (_raw: any, _actor: number, onCommitted: any) => {
      events.push('source-commit'); onCommitted()
      if (options.partial) throw new RentabilityError('ORIGINAL_PARTIAL', 503)
      return { rechazadas: 0, insertadas: 1 }
    }, appendRun: async () => { events.push('run-commit'); return { id: 'run' } } },
    '@/lib/rentabilidad/report': { rebuildRentabilidadReport: async () => { events.push('rebuild'); if (options.rebuildFail) throw Error(privateFailure) } },
    '@/lib/rentabilidad/types': { monthSchema: {}, RentabilidadError: RentabilityError },
    '../_shared': { readJson: (req: Request) => req.json(), reply: (body: any, status = 200) => SyntheticResponse.json(body, { status }), failure: (e: any) => SyntheticResponse.json({ error: e.code || 'ORIGINAL_ERROR' }, { status: e.status || 500 }) },
  }, { ...stageEnv, RENTABILIDAD_SYNC_APPROVED: options.approved === false ? '0' : '1' })
  return { ...h, calls: b.calls, events, post: () => h.exports.POST(requestJson({ month: '2026-11' })) }
}
test('rentabilidad sync owns single postcommit notifier after later report work, without changing scheduled false', async () => {
  const h = syncHarness(), response = await h.post(), body = await response.json()
  assert.equal(response.status, 200); assert.equal(body.ok, true); assert.equal(body.scheduled, false)
  assert.deepEqual(h.events, ['source-commit', 'run-commit', 'rebuild']); assert.equal(notificationCount(h.calls), 1)
  for (const options of [{ partial: true }, { rebuildFail: true }]) {
    const failed = syncHarness(options), result = await failed.post()
    assert.equal(result.status, 503); assert.equal(notificationCount(failed.calls), 1)
    assert.equal((await result.json()).error, options.partial ? 'ORIGINAL_PARTIAL' : 'ISP_EXPORT_FAILED')
  }
})
test('rentabilidad sync approval guard is unchanged and no M2 hook follows a blocked attempt; non-Stage no heavy module', async () => {
  const blocked = syncHarness({ approved: false }), response = await blocked.post(), body = await response.json()
  assert.equal(response.status, 503); assert.equal(body.reason, 'SYNC_EXPLICIT_APPROVAL_REQUIRED')
  assert.deepEqual(blocked.events, ['run-commit']); noHeavyImport(blocked)
  const live = syncHarness({ stage: false }); await live.post(); noHeavyImport(live)
})

function workerHarness(options: { stage?: boolean; failAfter?: number; applied?: number; outcome?: string; cancelAfter?: number; releaseFail?: boolean; afterUnavailable?: boolean } = {}) {
  const b = baseImports(options.stage !== false), events: string[] = []
  let item = 0, applies = 0, inTx = false
  const job: any = { id: 'job', source: 'ISP', actorId: 3, phase: 'PROCESSING', status: 'RUNNING', checkpoint: {} }
  const repository: any = {
    claimNextJob: async () => ({ job }), claimNextItem: async () => item < (options.applied ?? 3) ? { item: { id: `item-${++item}`, item: { tipo: 'ISP_FACTURA' } } } : null,
    applyClaimedItem: async (input: any) => {
      if (options.failAfter === applies) throw Error(privateFailure)
      inTx = true; await input.apply({}, {}, 3); inTx = false; applies++; events.push(`commit-${applies}`)
      return { kind: 'applied', outcome: options.outcome ?? 'NUEVA' }
    },
    getJob: async () => options.cancelAfter && applies >= options.cancelAfter ? { ...job, cancelRequestedAt: new Date() } : job,
    finalizeIfDone: async () => job, finalizeCancellation: async () => { events.push('cancel-commit'); return job },
    recordWorkerFailure: async () => { events.push('original-failure-record') },
    releaseJob: async () => { events.push('release'); if (options.releaseFail) throw Error('ORIGINAL_RELEASE_FAILED') },
  }
  b.imports['../../m2/dashboard-summary-import'] = { notifyM2DashboardImport: async () => {
    assert.equal(inTx, false); events.push('notify'); b.calls.push('notify:worker')
    return options.afterUnavailable ? { state: 'blocked', code: 'M2_AFTER_UNAVAILABLE' } : { state: 'scheduled', code: 'M2_IMPORT_SCHEDULED' }
  } }
  const h = evaluate(source(paths.worker), paths.worker, { ...b.imports,
    'node:crypto': projectRequire('node:crypto'), './repository': { safeError: () => 'ORIGINAL_SAFE_ERROR', systemClock: { now: () => new Date('2026-11-20T00:00:00Z') } },
    './isp-sync-errors': { syncFailureDetail: () => null }, './providers/isp/isp-issued-invoice-provider': { ispItemSourceHash: () => 'hash' },
  })
  const worker = new h.exports.FinanceSyncWorker({ repository, providerFactory: () => ({ prepare: async () => ({}), apply: async () => { assert(inTx); return options.outcome ?? 'NUEVA' } }) })
  return { ...h, calls: b.calls, events, run: () => worker.run({ budgetMs: 1000, itemLimit: 10 }) }
}
test('worker coalesces multiple real applied transactions to one notification after lease release, preserving WorkerResult', async () => {
  const h = workerHarness(), result = await h.run()
  assert.equal(result.appliedItems, 3); assert.equal(result.finalized, true); assert.equal(result.cancelled, false)
  assert.deepEqual(h.events, ['commit-1', 'commit-2', 'commit-3', 'release', 'notify']); assert.equal(notificationCount(h.calls), 1)
  assert(!Object.hasOwn(result, 'scheduled')); assert(!Object.hasOwn(result, 'summary'))
})
test('worker partial error, cancellation, review commit and release failure retain original outcomes with one final notifier', async () => {
  const partial = workerHarness({ failAfter: 1 }); await assert.rejects(partial.run(), /SYNTHETIC_PRIVATE_FAILURE/)
  assert.deepEqual(partial.events, ['commit-1', 'original-failure-record', 'release', 'notify'])
  const cancelled = workerHarness({ cancelAfter: 1 }); assert.equal((await cancelled.run()).cancelled, true)
  assert.equal(notificationCount(cancelled.calls), 1)
  const review = workerHarness({ outcome: 'REVISAR' }); assert.equal((await review.run()).appliedItems, 3)
  assert.equal(notificationCount(review.calls), 1)
  const release = workerHarness({ releaseFail: true }); await assert.rejects(release.run(), /ORIGINAL_RELEASE_FAILED/)
  assert.equal(notificationCount(release.calls), 1); assert.equal(release.events.at(-1), 'notify')
})
test('worker no commits or non-Stage do not load M2; blocked after never alters the original result', async () => {
  const none = workerHarness({ applied: 0 }); assert.equal((await none.run()).appliedItems, 0); noHeavyImport(none)
  const live = workerHarness({ stage: false }); assert.equal((await live.run()).appliedItems, 3); noHeavyImport(live)
  const outside = workerHarness({ afterUnavailable: true }); assert.equal((await outside.run()).finalized, true)
  assert.equal(notificationCount(outside.calls), 1)
})

test('durable hook is a publisher-owned after-final-commit contract, never called from prepare or per-month composition', async () => {
  const preparation = declaredFunction(paths.durable, 'prepareStageRuntimePresentations')
  assert(!preparation.includes('notifyM2DashboardImport')); assert(!preparation.includes('afterFinalCommitStageRuntimePresentation'))
  const b = baseImports(), events: string[] = []
  const code = declaredFunction(paths.durable, 'afterFinalCommitStageRuntimePresentation') + '\nmodule.exports = { afterFinalCommitStageRuntimePresentation };'
  const h = evaluate(code, paths.durable, b.imports, stageEnv, { m2DashboardStagingEnabled: () => true })
  // Simulated publisher ownership, not an assertion that the out-of-scope publisher is wired.
  await Promise.resolve().then(() => events.push('final-commit'))
  assert.equal((await h.exports.afterFinalCommitStageRuntimePresentation()).state, 'scheduled')
  assert.equal(notificationCount(b.calls), 1); assert.deepEqual(events, ['final-commit'])
  const off = evaluate(code, paths.durable, b.imports, stageEnv, { m2DashboardStagingEnabled: () => false })
  assert.equal(await off.exports.afterFinalCommitStageRuntimePresentation(), null); noHeavyImport(off)
})

test('all source hooks use a light Stage gate and dynamic notifier; source transactions/GETs never import the M2 store', () => {
  for (const file of [paths.bank, paths.drive, paths.isp, paths.hub, paths.store, paths.sync, paths.worker, paths.durable]) {
    const text = source(file)
    assert.match(text, /m2DashboardStagingEnabled/)
    assert.match(text, /await import\(['"].*dashboard-summary-import['"]\)/)
    assert(!/from ['"].*dashboard-summary-(?:producer|store|import)['"]/.test(text), file)
    assert(!text.includes('invalidateM2DashboardSummary'), file)
  }
  const notifier = source(paths.notifier)
  assert(!notifier.includes('RENTABILIDAD_SYSTEM_ACTOR_ID'))
  assert.match(notifier, /const actorId = 3/)
})

test('actual ensureExceptions signals only confirmed batches, never the rolled-back batch or a notifier per row', async () => {
  const events: string[] = []
  let batch = 0
  const code = declaredFunction(paths.store, 'ensureExceptions') + '\nmodule.exports = { ensureExceptions };'
  const h = evaluate(code, paths.store, {}, stageEnv, {
    Prisma, RentabilidadError: class extends Error {}, sourceHash: () => 'hash', safePayload: (row: any) => row,
    keySchema: { parse: (key: string) => key }, prepareVersion: (kind: string, payload: any) => ({ kind, key: payload.key, payload }),
    emptyReport: () => ({ leidas: 0, insertadas: 0, actualizadas: 0, sinCambios: 0, rechazadas: 0, errores: [] }),
    transaction: async (_actor: number, operation: any) => {
      const own = ++batch; events.push(`tx-${own}`)
      await operation({ $queryRaw: async () => [] })
      if (own === 2) { events.push('rollback-2'); throw Error(privateFailure) }
      events.push(`commit-${own}`)
    },
    applyVersions: async (_tx: any, rows: any[], _actor: number, report: any) => { report.insertadas += rows.length },
  })
  const alerts = Array.from({ length: 251 }, (_, index) => ({ key: `synthetic-${index}` }))
  await assert.rejects(h.exports.ensureExceptions(alerts, 3, () => events.push('postcommit-signal')), /SYNTHETIC_PRIVATE_FAILURE/)
  assert.deepEqual(events, ['tx-1', 'commit-1', 'postcommit-signal', 'tx-2', 'rollback-2'])
  assert.deepEqual(h.loaded, [])
})

test('durable helper invoked inside an outer after honestly reports inner-after unavailability after invalidation', async () => {
  const n = notifierHarness({ afterUnavailable: true })
  const code = declaredFunction(paths.durable, 'afterFinalCommitStageRuntimePresentation') + '\nmodule.exports = { afterFinalCommitStageRuntimePresentation };'
  const h = evaluate(code, paths.durable, { '../m2/dashboard-summary-import': n.exports }, stageEnv,
    { m2DashboardStagingEnabled: () => true })
  const outerAfterCallback = async () => {
    // This is an IO double for the publisher's callback after its final commit.
    return await h.exports.afterFinalCommitStageRuntimePresentation()
  }
  assert.deepEqual(copy(await outerAfterCallback()), { state: 'blocked', code: 'M2_AFTER_UNAVAILABLE' })
  assert.deepEqual(n.calls, ['stage', 'authorize', 'invalidate', 'after'])
  assert.equal(n.callbacks.length, 0); assert(!n.calls.includes('motor'))
  assert(![...n.logs, ...h.logs].join('\n').includes(privateFailure))
})
