import assert from 'node:assert/strict'
import { File } from 'node:buffer'
import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test, { after, beforeEach } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'
import * as registry from '../lib/area4/section-registry'
import * as requestPolicy from '../lib/area4/request-policy'

/**
 * TANDA 3c: REAL production helper, complete REAL proxy and REAL ISP POST handler.
 * Every module with environment defaults executes in a VM with an isolated env.
 * Session/Prisma are memory-only. No real Prisma, DB, HTTP or provider is loaded.
 *
 * CI LIMITATION: the authorized XLSX contains PII and MUST NOT be committed.
 * CI uses deliberately non-XLSX synthetic bytes. A VM-only crypto adapter maps
 * ONLY that exact byte sequence to the authorized SHA; every other byte sequence
 * uses node:crypto's REAL SHA256. This proves guard/dispatch logic, NOT that the
 * synthetic file is the authorized workbook or that any workbook was imported.
 * Parser/planner/applier are explicit counter mocks, NOT native business proof.
 * Actual owner/auth/audit/receipt functions execute with memory-only I/O, but
 * transactional receipt/native-import acceptance is deliberately outside scope.
 *
 * Optional stronger LOCAL test: TANDA3C_AUTHORIZED_XLSX_FILE is the only host env
 * value read. If present, read only that file, validate its REAL SHA256, and run
 * helper/proxy/handler positives with REAL createHash and the real file bytes.
 * Even this path mocks parser/planner/applier; no data/names/PII are logged.
 * Never reads scheduler.env, dotenv, credentials, or any other secret files.
 */
const API = '/api/admin/crm/isp/importar'
const ORIGIN = 'https://area4.example.test'
const AUTHORIZED_SHA = 'b698aa6fa64d8bab890f01fd6fe8417982d656aef27b5994f2ad327409f4c3f2'
const FILE_LIMIT = 4 * 1024 * 1024
const BODY_LIMIT = FILE_LIMIT + 64 * 1024
const CI_BYTES = Buffer.from('TANDA3C-CI: synthetic bytes, NOT an XLSX and NOT production import evidence.\n')
const OTHER_BYTES = Buffer.from('TANDA3C-CI: different bytes must use REAL SHA256, never the authorization adapter.\n')
const OTHER_SHA = createHash('sha256').update(OTHER_BYTES).digest('hex')
const LOCAL_FILE = process.env.TANDA3C_AUTHORIZED_XLSX_FILE
const PROD: Record<string, string | undefined> = {
  AREA4_OWNER_USER_ID: '3', VERCEL_ENV: 'production', AREA1_IMPORTACIONES_PRODUCCION: '1',
  DATABASE_URL: 'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/railway',
  FINANCE_STAGING_SANDBOX: '0', FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0',
  FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', FINANCE_MODEL_PRODUCTION_ENABLED: '0',
  FINANCE_BACKGROUND_SYNC_ENABLED: '0', FINANCE_ONEDRIVE_SYNC_ENABLED: '0', FINANCE_ISP_SYNC_ENABLED: '0',
  AREA1_VINCULOS_BLOQUE_PRODUCCION: undefined,
}
const STAGE: Record<string, string | undefined> = {
  ...PROD, VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  FINANCE_STAGING_SANDBOX: '1', AREA1_IMPORTACIONES_PRODUCCION: undefined,
  DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@fixture.invalid/io_staging_finanzas',
}
let env: Record<string, string | undefined> = { ...PROD }
let principal: any, token: any, realCrypto = false, easyOnly = false
let dbFailure = false, auditFailure = false
let parserCalls = 0, plannerCalls = 0, applierCalls = 0, sourceCalls = 0, ownerCalls = 0
let lastParsedBytes: Buffer | null = null
const entries: any[] = [], caps: string[] = [], sources: boolean[] = []
const totals = { registered: 0, passed: 0, helperCalls: 0, proxyCalls: 0, handlerCalls: 0,
  originalBodies: 0, mockedParserDispatches: 0, mockedPlannerDispatches: 0, mockedApplierDispatches: 0,
  ciCryptoMappings: 0, realCryptoDigests: 0, forbiddenIoAttempts: 0, unexpectedDependencies: 0,
  localRealHashPositives: 0 }
function forbiddenIo(): never { totals.forbiddenIoAttempts++; throw new Error('EXTERNAL_IO_FORBIDDEN') }

// Streaming updates are accumulated for exact-byte equality, not an unrestricted
// fake hash. The actual Hash handles ALL other inputs/algorithms/encodings.
function isolatedCreateHash(algorithm: string, options?: any): any {
  if (realCrypto) return createHash(algorithm, options)
  const actual = createHash(algorithm, options), chunks: Buffer[] = []
  const adapter: any = {
    update(data: any, encoding?: BufferEncoding) {
      chunks.push(typeof data === 'string' ? Buffer.from(data, encoding) : Buffer.from(data))
      actual.update(data, encoding)
      return adapter
    },
    digest(encoding?: import('node:crypto').BinaryToTextEncoding) {
      if (algorithm === 'sha256' && Buffer.concat(chunks).equals(CI_BYTES)) {
        totals.ciCryptoMappings++
        const mapped = Buffer.from(AUTHORIZED_SHA, 'hex')
        return encoding ? mapped.toString(encoding) : mapped
      }
      totals.realCryptoDigests++
      return encoding ? actual.digest(encoding) : actual.digest()
    },
  }
  return adapter
}
const db: any = {
  usuarioAdmin: { findUnique: async ({ where }: any) => {
    if (dbFailure) throw new Error('SYNTHETIC_DB_FAILURE')
    return principal && where.id === principal.id ? { ...principal, permisosArea4Vivos: false, permisos: [] } : null
  } },
  auditoriaPermisosArea4: { create: async ({ data }: any) => {
    if (auditFailure) throw new Error('SYNTHETIC_AUDIT_FAILURE')
    entries.push(structuredClone(data)); return data
  } },
  $transaction: async (fn: any) => fn(db), // memory callback, NOT transaction acceptance
}
const shared: Record<string, any> = {
  'next/server': { NextRequest, NextResponse },
  'next-auth/jwt': { getToken: async () => token },
  'next-auth': { getServerSession: async () => token ? { user: { ...token }, impersonation: token.impersonation } : null },
  '@/lib/auth': { authOptions: {} }, '@/lib/prisma': { default: db },
  '@/lib/area4/section-registry': registry, './section-registry': registry,
  '@/lib/area4/request-policy': requestPolicy,
  './lib/finanzas/conciliar-runtime': { conciliarRuntimeConfigured: () => null },
  '@/lib/finanzas/easy-access-profile': { isEasyOnlyFinanceUser: async () => easyOnly },
  // No session cookie is supplied: the full proxy's real no-cookie fast path
  // strips forged server headers. Its Area4 boundary still receives token and
  // rejects ALL present acting claims independently. No acting ledger is faked.
  '@/lib/impersonation': { readImpersonationClaims: () => null },
  'node:crypto': { createHash: isolatedCreateHash, timingSafeEqual },
  '@/lib/brevo-config': { getBrevoApiKey: forbiddenIo },
  '@/lib/brevo-fetch': { brevoFetch: forbiddenIo },
}
function resolve(name: string) {
  if (!Object.hasOwn(shared, name)) {
    totals.unexpectedDependencies++
    throw new Error(`UNEXPECTED_VM_DEPENDENCY ${name}`)
  }
  return shared[name]
}
function load(file: string, extra = ''): any {
  const module: any = { exports: {} }
  const source = readFileSync(file, 'utf8') + extra
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText
  // CommonJS transpilation maps dynamic import() to require(): the explicit map
  // above also covers the handler's dynamic production helper and owner imports.
  vm.runInNewContext(code, {
    module, exports: module.exports, require: resolve,
    process: { get env() { return env } }, console: { error() {}, info() {}, warn() {} },
    Headers, URL, URLSearchParams, performance, TextDecoder, TextEncoder,
    Request, Response, FormData, Blob, File, ReadableStream, Buffer, Uint8Array,
    ArrayBuffer, JSON, atob, Date, Set, Map, fetch: forbiddenIo,
  }, { filename: file })
  return module.exports
}
shared['../finanzas/finance-environment'] = load('lib/finanzas/finance-environment.ts')
shared['./area4/draxton-page-contract'] = load('lib/area4/draxton-page-contract.ts')
shared['../impersonation-policy'] = shared['@/lib/impersonation-policy'] = load('lib/impersonation-policy.ts')
shared['../impuestos/auth-permisos'] = load('lib/impuestos/auth-permisos.ts')
const policy = load('lib/area4/policy.ts')
shared['./policy'] = shared['@/lib/area4/policy'] = { ...policy,
  evaluateArea4Capability(input: any) { caps.push(input.capability); return policy.evaluateArea4Capability(input) },
}
shared['./lib/admin-render-surface'] = load('lib/admin-render-surface.ts')
shared['./lib/high-risk-api-policy'] = load('lib/high-risk-api-policy.ts')
shared['./lib/altas/contrato-access'] = load('lib/altas/contrato-access.ts')
shared['./lib/m365-legacy-policy'] = load('lib/m365-legacy-policy.ts')
shared['./lib/area1-m365'] = load('lib/area1-m365.ts')
shared['./lib/finanzas/m9-stage-boundary'] = load('lib/finanzas/m9-stage-boundary.ts')
shared['@/lib/finanzas/easy-access-core'] = load('lib/finanzas/easy-access-core.ts')
// The full proxy imports M16's REAL pure boundary. Keep its exact dependencies
// explicit, with the same isolated env and forbidden-I/O traps; no boundary stub.
shared['@/lib/asistente/text'] = load('lib/asistente/text.ts')
shared['../asistente/guard'] = load('lib/asistente/guard.ts')
shared['./core'] = load('lib/m16/core.ts')
const m16Boundary = shared['./lib/m16/boundary'] = load('lib/m16/boundary.ts')
const staging = shared['./crm-staging-import'] = shared['@/lib/area4/crm-staging-import'] = load('lib/area4/crm-staging-import.ts')
const production = shared['@/lib/area4/crm-isp-production-import'] = load('lib/area4/crm-isp-production-import.ts')
shared['@/lib/area1-puertas-produccion'] = load('lib/area1-puertas-produccion.ts')
shared['@/lib/area4/audit'] = load('lib/area4/audit.ts')
shared['@/lib/area4/live-admin'] = load('lib/area4/live-admin.ts')
const receipt = shared['@/lib/area1-import-recibo'] = load('lib/area1-import-recibo.ts')
const actualOwner = receipt.propietarioImportacion
receipt.propietarioImportacion = (...args: any[]) => { ownerCalls++; return actualOwner(...args) }
shared['@/lib/crm-isp-auth'] = load('lib/crm-isp-auth.ts')
class MockErrorFicheroIsp extends Error {}
shared['@/lib/crm-isp-import-core'] = {
  ErrorFicheroIsp: MockErrorFicheroIsp,
  leerFicheroIsp(buffer: Buffer) {
    parserCalls++; totals.mockedParserDispatches++; lastParsedBytes = Buffer.from(buffer)
    return { hash: isolatedCreateHash('sha256').update(buffer).digest('hex'), bytes: buffer.length }
  },
}
shared['@/lib/crm-isp-import'] = {
  async obtenerBajas(database: any, { consultarBrevo }: any) {
    assert.equal(database, db)
    sourceCalls++; sources.push(consultarBrevo)
    if (env.VERCEL_ENV === 'production') assert.equal(consultarBrevo, false, 'producción nunca despacha Brevo')
    return { mockOnly: true }
  },
  async planificarImportacion(database: any, datos: any, fuente: any) {
    assert.equal(database, db); assert.equal(fuente.mockOnly, true)
    plannerCalls++; totals.mockedPlannerDispatches++
    return { hash: datos.hash, clientes: [], contratos: [], facturacion: [],
      ausentes: { clientes: [], contratos: [] }, resumen: { syntheticDispatchOnly: true } }
  },
  async aplicarImportacion(database: any, plan: any, metadata: any, dentroTx: any) {
    assert.equal(database, db); assert.equal(metadata.actorId, 3)
    assert.equal(metadata.bytes, lastParsedBytes!.length)
    assert.equal(plan.hash, isolatedCreateHash('sha256').update(lastParsedBytes!).digest('hex'))
    applierCalls++; totals.mockedApplierDispatches++
    const applied = { importacionId: 'MEMORY_MOCK_NOT_A_REAL_IMPORT', propuestasNuevas: 0, propuestasObsoletas: 0 }
    await dentroTx(db, applied)
    return applied
  },
}
const handler = load('app/api/admin/crm/isp/importar/route.ts')
const proxy = load('proxy.js', '\nmodule.exports.boundary = area4RegisteredAdminApiBoundary;')
// M365 has its OWN unchanged native 404 gate, not the ISP proxy exception.
shared['@/lib/area1-m365'] = load('lib/area1-m365.ts')
shared['openai'] = { default: forbiddenIo }
shared['@/lib/permisos'] = { verificarPermisoServer: forbiddenIo }
shared['@/lib/area1-m365-borrador'] = { cargarContextoBorrador: forbiddenIo, generarBorrador: forbiddenIo, limpiarPeticion: forbiddenIo }
const m365Draft = load('app/api/admin/crm/contactos/[id]/m365/borrador/route.ts')

function reset() {
  env = { ...PROD }; principal = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [], email: 'synthetic-owner@fixture.invalid' }
  token = { id: '3', userType: 'admin', role: 'SUPER_ADMIN' }
  realCrypto = false; easyOnly = false; dbFailure = false; auditFailure = false
  parserCalls = 0; plannerCalls = 0; applierCalls = 0; sourceCalls = 0; ownerCalls = 0; lastParsedBytes = null
  entries.length = 0; caps.length = 0; sources.length = 0
}
beforeEach(reset)
function check(name: string, fn: () => void | Promise<void>) {
  totals.registered++
  test(name, async () => { await fn(); totals.passed++ })
}
after(() => {
  assert.equal(totals.forbiddenIoAttempts, 0)
  assert.equal(totals.unexpectedDependencies, 0)
  console.log(JSON.stringify({ ...totals, actualHelper: true, actualFullProxy: true, actualHandler: true,
    actualM16Boundary: true,
    actualOwnerAndAuth: true, memoryOnly: true, realEnvModified: false,
    networkRequests: 0, databaseConnections: 0, realDatabaseWrites: 0,
    nativeParserExecuted: false, nativePlannerExecuted: false, nativeApplierExecuted: false,
    importSuccessClaimed: false, productionOpened: false,
    ciLimitation: 'ONLY_EXACT_SYNTHETIC_BYTES_MAP_TO_AUTHORIZED_SHA_NOT_AN_XLSX_IMPORT',
    localRealHashTest: LOCAL_FILE ? 'REQUESTED_SEE_TEST_RESULT' : 'SKIPPED_ENV_NOT_SET',
    receiptAndTransactionAcceptance: 'OUT_OF_SCOPE_PARENT_TESTS' }))
})

type Field = readonly [string, string]
type Wire = { bytes: Buffer; type: string }
function multipart(fields: readonly Field[], options: { file?: Buffer; filename?: string; files?: number; omitFile?: boolean; fileField?: boolean } = {}): Wire {
  const boundary = 'tanda3c-memory-boundary', parts: Buffer[] = []
  if (!options.omitFile) for (let i = 0; i < (options.files ?? 1); i++) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="fichero"${options.fileField ? '' : `; filename="${options.filename ?? 'synthetic.xlsx'}"`}\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`))
    parts.push(options.file ?? CI_BYTES, Buffer.from('\r\n'))
  }
  for (const [name, value] of fields) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`))
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { bytes: Buffer.concat(parts), type: `multipart/form-data; boundary=${boundary}` }
}
function sim(file: Buffer = CI_BYTES, explicitMode = true) {
  return multipart([...(explicitMode ? [['modo', 'simular'] as Field] : []), ['consultarBrevo', '0']], { file })
}
function apply(file: Buffer = CI_BYTES, hash = AUTHORIZED_SHA) {
  return multipart([['modo', 'aplicar'], ['consultarBrevo', '0'], ['confirmacion', 'APLICAR'], ['hashEsperado', hash]], { file })
}
function json(body: any): Wire { return { bytes: Buffer.from(JSON.stringify(body)), type: 'application/json' } }
function request(wire?: Wire, options: { path?: string; url?: string; rawUrl?: string; method?: string; headers?: Record<string, string>; omitHeaders?: string[] } = {}) {
  const req = new NextRequest(options.url ?? `${ORIGIN}${options.path ?? API}`, {
    method: options.method ?? 'POST', headers: { origin: ORIGIN, 'sec-fetch-site': 'same-origin',
      ...(wire ? { 'content-type': wire.type } : {}), ...options.headers },
    ...(wire ? { body: new Uint8Array(wire.bytes) } : {}),
  })
  for (const name of options.omitHeaders ?? []) req.headers.delete(name)
  // Fetch/Next normalize dot segments before exposing .url. Preserve the raw
  // transport string explicitly to exercise the real pre-normalization guard.
  if (options.rawUrl) Object.defineProperty(req, 'url', { value: options.rawUrl })
  return req
}
async function bounded<T = any>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('UNCONSUMED_CLONE_TIMEOUT')), 5000)
    })])
  } finally { if (timer) clearTimeout(timer) }
}
async function intact(req: Request, wire?: Wire) {
  assert.equal(req.bodyUsed, false, 'helper/proxy no consumen el cuerpo original')
  if (wire) {
    assert.equal(Buffer.from(await bounded(req.clone().arrayBuffer())).equals(wire.bytes), true,
      'el original sigue íntegro y legible tras el helper/proxy')
    assert.equal(req.bodyUsed, false, 'la prueba tampoco consume el original: el handler aún puede leerlo')
    totals.originalBodies++
  }
}
async function read(req: NextRequest, wire?: Wire) {
  totals.helperCalls++
  const result = await bounded(production.readArea4IspProductionImportCommand(req))
  await intact(req, wire); return result
}
async function boundary(req: NextRequest, wire?: Wire, full = true) {
  totals.proxyCalls++
  const response = await bounded<NextResponse | null>(full ? proxy.proxy(req) : proxy.boundary(req))
  await intact(req, wire); return response
}
async function native(req: NextRequest) { totals.handlerCalls++; return bounded<Response>(handler.POST(req)) }
function continues(response: NextResponse | null) {
  assert.ok(response); assert.equal(response.headers.get('x-middleware-next'), '1', 'continuación, NO éxito de importación')
}
function denied(response: Response | null, status: number) {
  assert.ok(response); assert.equal(response.status, status)
  assert.notEqual(response.headers.get('x-middleware-next'), '1')
}
function zeroDispatch() {
  assert.equal(parserCalls, 0, 'rechazo antes del parser mock')
  assert.equal(sourceCalls, 0, 'rechazo antes de bajas/Brevo mock')
  assert.equal(plannerCalls, 0); assert.equal(applierCalls, 0)
}
async function rejectEnvelope(wire: Wire, status: number, options: Parameters<typeof request>[1] = {}) {
  const req = request(wire, options)
  assert.equal((await read(req, wire)).errorStatus, status)
  denied(await boundary(req, wire), status)
  denied(await native(req), status)
  zeroDispatch(); assert.equal(entries.length, 0, 'rechazo sin intento ni recibo de resultado')
}
async function positive(file: Buffer, mode: 'simular' | 'aplicar', defaultMode = false) {
  const wire = mode === 'aplicar' ? apply(file) : sim(file, !defaultMode)
  const req = request(wire)
  assert.equal(production.area4IspProductionImportEnabled(), true)
  assert.equal(production.area4IspProductionImportSurface(req), true)
  assert.equal(production.area4IspProductionImportOriginAllowed(req), true)
  const command = await read(req, wire)
  assert.equal(command.errorStatus, undefined); assert.deepEqual(JSON.parse(JSON.stringify(command.body)), { modo: mode })
  continues(await boundary(req, wire))
  assert.deepEqual(caps, mode === 'aplicar' ? ['lectura', 'escritura', 'confirmar'] : ['lectura'])
  zeroDispatch() // actual proxy never imports or dispatches the native handler itself
  assert.equal(entries.length, mode === 'aplicar' ? 1 : 0)
  const response = await native(req)
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.modo, mode); assert.equal(body.hash, AUTHORIZED_SHA)
  assert.equal(req.bodyUsed, true, 'solo el handler consume el original')
  assert.equal(lastParsedBytes?.equals(file), true, 'bytes idénticos en parser mock; no se imprimen bytes/PII incluso al fallar')
  assert.equal(parserCalls, 1); assert.equal(sourceCalls, 1); assert.equal(plannerCalls, 1)
  assert.deepEqual(sources, [false]); assert.equal(applierCalls, mode === 'aplicar' ? 1 : 0)
  assert.equal(ownerCalls, mode === 'aplicar' ? 2 : 1, 'owner vivo se revalida antes del negocio en ambos modos')
  // No real import is asserted: 200 only proves dispatch against in-memory mocks.
  assert.equal(totals.forbiddenIoAttempts, 0)
}

check('CI fixture: adaptación SHA exclusiva, otros bytes/hashEsperado calculados con SHA256 REAL', () => {
  assert.notEqual(createHash('sha256').update(CI_BYTES).digest('hex'), AUTHORIZED_SHA)
  assert.notEqual(OTHER_SHA, AUTHORIZED_SHA)
  assert.equal(isolatedCreateHash('sha256').update(CI_BYTES).digest('hex'), AUTHORIZED_SHA)
  assert.equal(isolatedCreateHash('sha256').update(OTHER_BYTES).digest('hex'), OTHER_SHA)
  assert.equal(isolatedCreateHash('sha256').update(CI_BYTES).update('extra').digest('hex'), createHash('sha256').update(CI_BYTES).update('extra').digest('hex'))
  assert.equal(isolatedCreateHash('sha512').update(CI_BYTES).digest('hex'), createHash('sha512').update(CI_BYTES).digest('hex'))
  assert.equal(production.AREA4_ISP_PRODUCTION_IMPORT_SHA256, AUTHORIZED_SHA)
  assert.equal(production.AREA4_ISP_PRODUCTION_IMPORT_API, API)
  assert.equal(production.AREA4_ISP_PRODUCTION_IMPORT_BYTES, BODY_LIMIT)
})
for (const mode of ['simular', 'aplicar'] as const) check(`CI positivo ${mode}: helper REAL + proxy COMPLETO + handler REAL, I/O memory-only`, () => positive(CI_BYTES, mode))
check('CI positivo modo omitido conserva simular, pero exige Brevo=0', () => positive(CI_BYTES, 'simular', true))
check('SHA distinto REAL calculado de otros bytes: simular y aplicar rechazados aunque hashEsperado sea autorizado', async () => {
  await rejectEnvelope(sim(OTHER_BYTES), 403)
  await rejectEnvelope(apply(OTHER_BYTES), 403)
  await rejectEnvelope(apply(OTHER_BYTES, OTHER_SHA), 403)
})
check('bytes autorizados CI pero hashEsperado distinto REAL: helper/proxy/handler 403 sin dispatch', () => rejectEnvelope(apply(CI_BYTES, OTHER_SHA), 403))

const invalidEnvironments: [string, Record<string, string | undefined>][] = [
  ['flag0', { AREA1_IMPORTACIONES_PRODUCCION: '0' }], ['flag ausente', { AREA1_IMPORTACIONES_PRODUCCION: undefined }],
  ['flag true', { AREA1_IMPORTACIONES_PRODUCCION: 'true' }], ['flag espacios', { AREA1_IMPORTACIONES_PRODUCCION: ' 1' }],
  ['flag sufijo', { AREA1_IMPORTACIONES_PRODUCCION: '1 ' }], ['runtime preview no staging', { VERCEL_ENV: 'preview' }],
  ['runtime development', { VERCEL_ENV: 'development' }], ['runtime ausente', { VERCEL_ENV: undefined }],
  ['sandbox1', { FINANCE_STAGING_SANDBOX: '1' }], ['readonly financiero', { FINANCE_DEPLOYMENT_READ_ONLY: '1' }],
  ['readonly IO', { IO_PRODUCTION_READ_ONLY: '1' }], ['DSN ausente', { DATABASE_URL: undefined }],
  ['DSN malformado', { DATABASE_URL: 'not-a-url' }],
  ['DSN host incorrecto', { DATABASE_URL: 'postgresql://postgres:synthetic@other.invalid:34880/railway' }],
  ['DSN puerto incorrecto', { DATABASE_URL: 'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34881/railway' }],
  ['DSN puerto ausente', { DATABASE_URL: 'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net/railway' }],
  ['DSN user incorrecto', { DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@yamanote.proxy.rlwy.net:34880/railway' }],
  ['DSN db incorrecta', { DATABASE_URL: 'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/other' }],
  ['DSN db sufijo slash', { DATABASE_URL: 'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/railway/' }],
  ['DSN db codificada', { DATABASE_URL: 'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/%72ailway' }],
  ['DSN protocolo incorrecto', { DATABASE_URL: 'https://postgres:synthetic@yamanote.proxy.rlwy.net:34880/railway' }],
  ['DSN username encoding inválido', { DATABASE_URL: 'postgresql://%ZZ:synthetic@yamanote.proxy.rlwy.net:34880/railway' }],
]
for (const [label, changes] of invalidEnvironments) check(`entorno cerrado ${label}: enabled/helper, proxy completo y guardia directa Production`, async () => {
  env = { ...PROD, ...changes }
  assert.equal(production.area4IspProductionImportEnabled(), false)
  for (const wire of [sim(), apply()]) {
    const req = request(wire)
    denied(await boundary(req, wire), 403)
    denied(await boundary(req, wire, false), 403) // a preceding fence cannot mask a central owner escape
    if (env.VERCEL_ENV === 'production') {
      const generalGate = shared['@/lib/area1-puertas-produccion'].importacionesCrmCerradas()
      denied(await native(req), generalGate ? 404 : 403)
    }
  }
  // Preview/dev handler has its historical native contract, NOT a production
  // exception. Only helper/proxy must close it here; Stage regression below.
  zeroDispatch(); assert.equal(entries.length, 0)
})
check('flags sandbox/readonly no literal1, DSN postgres y flags externos no ensanchan ni cierran esta carga local', async () => {
  env = { ...PROD, FINANCE_STAGING_SANDBOX: undefined, FINANCE_DEPLOYMENT_READ_ONLY: undefined,
    IO_PRODUCTION_READ_ONLY: undefined, DATABASE_URL: PROD.DATABASE_URL!.replace('postgresql:', 'postgres:'),
    FINANCE_BACKGROUND_SYNC_ENABLED: '1', FINANCE_ONEDRIVE_SYNC_ENABLED: '1', FINANCE_ISP_SYNC_ENABLED: '1' }
  await positive(CI_BYTES, 'simular')
})

const identities: [string, () => void, number][] = [
  ['sin sesión', () => { token = null }, 401], ['sesión no admin', () => { token.userType = 'empleado' }, 401],
  ['id JWT inválido', () => { token.id = 'bad' }, 401], ['id JWT0', () => { token.id = '0' }, 401],
  ['id JWT fraccionario', () => { token.id = '3.5' }, 401], ['sin fila viva', () => { principal = null }, 401],
  ['cuenta inactiva', () => { principal.activo = false }, 401],
  ['rol GERENTE vivo pese JWT SA', () => { principal.rol = 'GERENTE' }, 403],
  ['rol VISOR vivo', () => { principal.rol = 'VISOR' }, 403],
  ['SA secundario no primario', () => { principal.rol = 'VISOR'; principal.roles = ['SUPER_ADMIN'] }, 403],
  ['SUPER_ADMIN id4 no propietario3', () => { principal.id = 4; token.id = '4' }, 403],
  ['owner configurado distinto', () => { env.AREA4_OWNER_USER_ID = '4' }, 403],
  ['owner sin configurar', () => { env.AREA4_OWNER_USER_ID = undefined }, 403],
  ['owner inválido', () => { env.AREA4_OWNER_USER_ID = '-3' }, 403],
  ['acting claim objeto', () => { token.impersonation = { actorId: '3', targetId: '3' } }, 403],
  ['acting claim vacío', () => { token.impersonation = {} }, 403],
]
for (const [label, change, status] of identities) check(`identidad ${label}: proxy y handler usan propietario vivo antes del parser`, async () => {
  change()
  for (const wire of [sim(), apply()]) {
    const req = request(wire); denied(await boundary(req, wire), status); denied(await native(req), status)
  }
  zeroDispatch(); assert.equal(entries.length, 0)
})
for (const claim of [false, 0, '']) check(`acting claim presente malformed ${JSON.stringify(claim)} nunca es autoridad Production`, async () => {
  token.impersonation = claim
  const wire = sim(), req = request(wire)
  denied(await boundary(req, wire), 403)
  denied(await native(req), 403)
  zeroDispatch(); assert.equal(entries.length, 0)
})

const origins: [string, Parameters<typeof request>[1]][] = [
  ['Origin faltante', { omitHeaders: ['origin'] }], ['Origin vacío', { headers: { origin: '' } }],
  ['Origin null', { headers: { origin: 'null' } }], ['otro origen', { headers: { origin: 'https://other.example.test' } }],
  ['host hermano same-site', { headers: { origin: 'https://sibling.example.test', 'sec-fetch-site': 'same-site' } }],
  ['puerto distinto', { headers: { origin: `${ORIGIN}:444` } }], ['Origin slash', { headers: { origin: `${ORIGIN}/` } }],
  ['Origin uppercase', { headers: { origin: 'HTTPS://area4.example.test' } }],
  ['Origin lista', { headers: { origin: `${ORIGIN}, ${ORIGIN}` } }],
  ['HTTP mismo host', { url: `http://area4.example.test${API}`, headers: { origin: 'http://area4.example.test' } }],
  ['sec-fetch cross-site', { headers: { 'sec-fetch-site': 'cross-site' } }],
  ['sec-fetch same-site', { headers: { 'sec-fetch-site': 'same-site' } }],
  ['sec-fetch none', { headers: { 'sec-fetch-site': 'none' } }],
  ['sec-fetch vacío', { headers: { 'sec-fetch-site': '' } }],
]
for (const [label, options] of origins) check(`CSRF ${label}: helper origen + proxy + handler rechazan`, async () => {
  for (const wire of [sim(), apply()]) {
    const req = request(wire, options)
    assert.equal(production.area4IspProductionImportOriginAllowed(req), false)
    denied(await boundary(req, wire), 403); denied(await native(req), 403)
  }
  zeroDispatch(); assert.equal(entries.length, 0)
})
check('CSRF exacto no trim de cabeceras raw; sec-fetch ausente conserva el contrato staging anterior', async () => {
  for (const [name, values] of [['origin', [` ${ORIGIN}`, `${ORIGIN} `]], ['sec-fetch-site', [' same-origin', 'same-origin ']]] as const) {
    for (const raw of values) {
      const wire = sim(), req = request(wire), get = req.headers.get.bind(req.headers)
      req.headers.get = (key: string) => key.toLowerCase() === name ? raw : get(key)
      assert.equal(production.area4IspProductionImportOriginAllowed(req), false)
      denied(await boundary(req, wire), 403); denied(await native(req), 403)
    }
  }
  zeroDispatch()
  const wire = sim(), req = request(wire, { omitHeaders: ['sec-fetch-site'] })
  assert.equal(production.area4IspProductionImportOriginAllowed(req), true, 'decoder anterior acepta sec-fetch ausente; Origin HTTPS sigue obligatorio')
  continues(await boundary(req, wire)); assert.equal((await native(req)).status, 200)
})

for (const suffix of ['?action=simular', '?modo=aplicar', '?foo=1', '?consultarBrevo=0', '?hashEsperado=' + AUTHORIZED_SHA, '#fragment']) {
  check(`selector ${suffix.split('=')[0]} no admite excepción Production`, async () => {
    const wire = sim(), req = request(wire, { path: API + suffix })
    assert.equal(production.area4IspProductionImportSurface(req), false)
    assert.equal(production.area4IspProductionImportOriginAllowed(req), false)
    denied(await boundary(req, wire), 403); denied(await native(req), 403)
    zeroDispatch(); assert.equal(entries.length, 0)
  })
}
check('next-action presente incluso vacío: helper/proxy/handler no autorizan Server Actions', async () => {
  for (const action of ['forged', '']) {
    const wire = apply(), req = request(wire, { headers: { 'next-action': action } })
    assert.equal(production.area4IspProductionImportSurface(req), false)
    denied(await boundary(req, wire), 403); denied(await native(req), 403)
  }
  zeroDispatch(); assert.equal(entries.length, 0)
})
const variants = [API + '/', API + '/vecina', API.replace('/isp/', '/ISP/'), API.replace('importar', '%69mportar'),
  API.replace('/isp/', '//isp/'), '/api/admin/crm/isp/./importar', '/api/admin/crm/isp/x/../importar',
  '/api/admin/crm/isp/%2e/importar', '/api/admin/crm/isp/x/%2e%2e/importar']
for (const path of variants) check(`variante raw ${path} no hereda carga Production`, async () => {
  const wire = sim(), req = request(wire, { path, rawUrl: `${ORIGIN}${path}` })
  assert.equal(production.area4IspProductionImportSurface(req), false)
  assert.equal(production.area4IspProductionImportOriginAllowed(req), false)
  denied(await boundary(req, wire), 403)
  // Direct invocation also proves the real handler's path guard, not router 404.
  denied(await native(req), 403); zeroDispatch(); assert.equal(entries.length, 0)
})
check('solo POST exacto: ningún GET/HEAD/OPTIONS/PUT/PATCH/DELETE/post adquiere contrato de helper', () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE', 'post']) {
    const req = { url: `${ORIGIN}${API}`, method, headers: new Headers() } as Request
    assert.equal(production.area4IspProductionImportSurface(req), false)
    assert.equal(production.area4IspProductionImportOriginAllowed(req), false)
  }
  // GET has an existing history handler; wrong write methods are router 405,
  // not proof of import dispatch. Only exported POST is invoked by this suite.
})
check('HubSpot y bloque no abierto: flag importación ISP no concede excepción a contratos vecinos', async () => {
  for (const [path, wire] of [['/api/admin/crm/hubspot/historial', json({ confirmar: true })],
    ['/api/admin/crm/isp/vinculos/bloque', json({ confirmacion: 'CONFIRMAR_BLOQUE', hashEsperado: AUTHORIZED_SHA })]] as const) {
    const req = request(wire, { path })
    assert.equal(production.area4IspProductionImportSurface(req), false)
    denied(await boundary(req, wire), 403)
  }
  zeroDispatch(); assert.equal(entries.length, 0)
})
check('HubSpot historial GET/HEAD Production404 con flag ISP1, antes de cualquier handler/proveedor', async () => {
  for (const method of ['GET', 'HEAD']) {
    const req = request(undefined, { path: '/api/admin/crm/hubspot/historial', method, omitHeaders: ['origin'] })
    assert.equal(production.area4IspProductionImportSurface(req), false)
    denied(await boundary(req), 404)
  }
  zeroDispatch(); assert.equal(entries.length, 0)
})
check('vínculos manuales producción NO se abren al activar solo la carga ISP autorizada', async () => {
  const wire = json({ accion: 'CONFIRMAR', ids: ['synthetic-vinculo'] })
  const req = request(wire, { path: '/api/admin/crm/isp/vinculos' })
  assert.equal(production.area4IspProductionImportSurface(req), false)
  denied(await boundary(req, wire), 403)
  zeroDispatch(); assert.equal(entries.length, 0)
})
check('externos mail/sync siguen cerrados con todas las flags de sync a1', async () => {
  env = { ...PROD, FINANCE_BACKGROUND_SYNC_ENABLED: '1', FINANCE_ISP_SYNC_ENABLED: '1', FINANCE_ONEDRIVE_SYNC_ENABLED: '1' }
  for (const path of ['/api/admin/crm/mail', '/api/admin/crm/enviar-correo', '/api/admin/crm/sync',
    '/api/admin/crm/sincronizar']) {
    const wire = json({ confirmar: true }), response = await boundary(request(wire, { path }), wire)
    assert.ok(response); assert.notEqual(response.headers.get('x-middleware-next'), '1', path)
    assert.ok(response.status >= 400)
  }
  zeroDispatch(); assert.equal(entries.length, 0)
})
check('M365 no hereda excepción ISP: gate y handler REAL vecino404 antes de OpenAI/proveedores', async () => {
  const req = request(undefined, { path: '/api/admin/crm/contactos/synthetic/m365/borrador', method: 'GET' })
  assert.equal(production.area4IspProductionImportSurface(req), false)
  assert.equal(shared['@/lib/area1-m365'].m365Habilitado(), false)
  await boundary(req) // continuation can exist; native M365 gate owns its 404
  denied(await bounded<Response>(m365Draft.GET(req, { params: Promise.resolve({ id: 'synthetic' }) })), 404)
  zeroDispatch(); assert.equal(entries.length, 0); assert.equal(totals.forbiddenIoAttempts, 0)
})

const invalidEnvelopes: [string, Wire, number][] = [
  ['Brevo1 simular', multipart([['modo', 'simular'], ['consultarBrevo', '1']]), 403],
  ['Brevo ausente simular', multipart([['modo', 'simular']]), 403],
  ['Brevo1 aplicar', multipart([['modo', 'aplicar'], ['consultarBrevo', '1'], ['confirmacion', 'APLICAR'], ['hashEsperado', AUTHORIZED_SHA]]), 403],
  ['Brevo ausente aplicar', multipart([['modo', 'aplicar'], ['confirmacion', 'APLICAR'], ['hashEsperado', AUTHORIZED_SHA]]), 403],
  ['Brevo true', multipart([['consultarBrevo', 'true']]), 400],
  ['Brevo vacío', multipart([['consultarBrevo', '']]), 400],
  ['Brevo espacios', multipart([['consultarBrevo', ' 0']]), 400],
  ['fichero duplicado', multipart([['consultarBrevo', '0']], { files: 2 }), 400],
  ['modo duplicado', multipart([['modo', 'simular'], ['modo', 'simular'], ['consultarBrevo', '0']]), 400],
  ['Brevo duplicado mismo valor', multipart([['consultarBrevo', '0'], ['consultarBrevo', '0']]), 400],
  ['Brevo duplicado último0', multipart([['consultarBrevo', '1'], ['consultarBrevo', '0']]), 400],
  ['confirmacion duplicada', multipart([['modo', 'aplicar'], ['consultarBrevo', '0'], ['confirmacion', 'APLICAR'], ['confirmacion', 'APLICAR'], ['hashEsperado', AUTHORIZED_SHA]]), 400],
  ['hashEsperado duplicado', multipart([['modo', 'aplicar'], ['consultarBrevo', '0'], ['confirmacion', 'APLICAR'], ['hashEsperado', OTHER_SHA], ['hashEsperado', AUTHORIZED_SHA]]), 400],
  ['campo extra', multipart([['consultarBrevo', '0'], ['actorId', '3']]), 400],
  ['action selector', multipart([['consultarBrevo', '0'], ['action', 'simular']]), 400],
  ['sin fichero', multipart([['consultarBrevo', '0']], { omitFile: true }), 400],
  ['fichero textual no File', multipart([['consultarBrevo', '0']], { fileField: true }), 400],
  ['extensión csv', multipart([['consultarBrevo', '0']], { filename: 'synthetic.csv' }), 400],
  ['modo desconocido', multipart([['consultarBrevo', '0'], ['modo', 'unknown']]), 400],
  ['modo vacío', multipart([['consultarBrevo', '0'], ['modo', '']]), 400],
  ['modo uppercase', multipart([['consultarBrevo', '0'], ['modo', 'SIMULAR']]), 400],
  ['simular con confirmación', multipart([['consultarBrevo', '0'], ['confirmacion', 'APLICAR']]), 400],
  ['simular con hash', multipart([['consultarBrevo', '0'], ['hashEsperado', AUTHORIZED_SHA]]), 400],
  ['aplicar sin confirmación', multipart([['modo', 'aplicar'], ['consultarBrevo', '0'], ['hashEsperado', AUTHORIZED_SHA]]), 400],
  ['aplicar sin hash', multipart([['modo', 'aplicar'], ['consultarBrevo', '0'], ['confirmacion', 'APLICAR']]), 400],
  ['confirmacion minúscula', multipart([['modo', 'aplicar'], ['consultarBrevo', '0'], ['confirmacion', 'aplicar'], ['hashEsperado', AUTHORIZED_SHA]]), 400],
  ['confirmacion espacios', multipart([['modo', 'aplicar'], ['consultarBrevo', '0'], ['confirmacion', ' APLICAR'], ['hashEsperado', AUTHORIZED_SHA]]), 400],
  ['hash uppercase', apply(CI_BYTES, AUTHORIZED_SHA.toUpperCase()), 400],
  ['hash longitud63', apply(CI_BYTES, AUTHORIZED_SHA.slice(1)), 400],
  ['hash no hex', apply(CI_BYTES, 'g'.repeat(64)), 400],
  ['tipo JSON', json({ modo: 'simular', consultarBrevo: '0' }), 415],
  ['tipo text/plain', { bytes: CI_BYTES, type: 'text/plain' }, 415],
  ['multipart inválido', { bytes: Buffer.from('not multipart'), type: 'multipart/form-data; boundary=broken' }, 400],
]
for (const [label, wire, status] of invalidEnvelopes) check(`envelope ${label}: helper/proxy/handler ${status}, cero dispatch`, () => rejectEnvelope(wire, status))
check('filesize >4MiB y bodylimit físico >4MiB+64KiB sin Content-Length, original intacto y sin atasco clone', async () => {
  await rejectEnvelope(multipart([['consultarBrevo', '0']], { file: Buffer.alloc(FILE_LIMIT + 1, 65) }), 413)
  const excessive = multipart([['consultarBrevo', '0'], ['modo', 'x'.repeat(BODY_LIMIT)]])
  assert.ok(excessive.bytes.length > BODY_LIMIT)
  await rejectEnvelope(excessive, 413)
})
check('4MiB exactos pasan límite del decoder anterior pero SHA REAL no autorizado deniega producción', async () => {
  const bytes = Buffer.alloc(FILE_LIMIT, 65), wire = sim(bytes), req = request(wire)
  assert.notEqual(createHash('sha256').update(bytes).digest('hex'), AUTHORIZED_SHA)
  const old = await bounded(staging.readArea4IspStagingCommand(req, BODY_LIMIT))
  assert.equal(old.errorStatus, undefined); await intact(req, wire)
  await rejectEnvelope(wire, 403)
})
check('bodylimit exacto físico: envelope válido en staging, SHA real ajeno sigue rechazado en producción', async () => {
  let base = sim(Buffer.alloc(FILE_LIMIT, 65))
  if ((BODY_LIMIT - base.bytes.length) % 2) base = sim(Buffer.alloc(FILE_LIMIT - 1, 65))
  const padding = BODY_LIMIT - base.bytes.length
  assert.ok(padding > 0)
  // CRLF epilogue is valid multipart transport; arbitrary spaces are rejected
  // by the real FormData decoder independently of the byte limit.
  const exact: Wire = { bytes: Buffer.concat([base.bytes, Buffer.from('\r\n'.repeat(padding / 2))]), type: base.type }
  assert.equal(exact.bytes.length, BODY_LIMIT)
  const req = request(exact)
  const old = await bounded(staging.readArea4IspStagingCommand(req, BODY_LIMIT))
  assert.equal(old.errorStatus, undefined); await intact(req, exact)
  await rejectEnvelope(exact, 403)
  await rejectEnvelope({ ...exact, bytes: Buffer.concat([exact.bytes, Buffer.from(' ')]) }, 413)
})
check('Content-Length inválido/superior no evita límites ni consume original; infradeclarado tampoco', async () => {
  for (const value of ['bad', '-1', '1.5']) await rejectEnvelope(sim(), 400, { headers: { 'content-length': value } })
  await rejectEnvelope(sim(), 413, { headers: { 'content-length': String(BODY_LIMIT + 1) } })
  const big = multipart([['consultarBrevo', '0'], ['modo', 'x'.repeat(BODY_LIMIT)]])
  await rejectEnvelope(big, 413, { headers: { 'content-length': '1' } })
})
check('lector production acota stream por bytes reales sin cancelar tee esperando al original', async () => {
  const wire = multipart([['consultarBrevo', '0'], ['modo', 'x'.repeat(BODY_LIMIT)]])
  const req = new Request(`${ORIGIN}${API}`, { method: 'POST', headers: { 'content-type': wire.type },
    body: new ReadableStream({ start(controller) {
      for (let i = 0; i < wire.bytes.length; i += 8192) controller.enqueue(new Uint8Array(wire.bytes.subarray(i, i + 8192)))
      controller.close()
    } }), duplex: 'half' } as any)
  totals.helperCalls++
  assert.equal((await bounded(production.readArea4IspProductionImportCommand(req))).errorStatus, 413)
  await intact(req, wire); zeroDispatch()
})
check('fallo de identidad DB o audit de INTENTO no despacha handler, parser, negocio ni proveedores', async () => {
  dbFailure = true
  for (const wire of [sim(), apply()]) denied(await boundary(request(wire), wire), 503)
  dbFailure = false; auditFailure = true
  const wire = apply(); denied(await boundary(request(wire), wire), 503)
  zeroDispatch(); assert.equal(entries.length, 0)
  const simulation = sim(); continues(await boundary(request(simulation), simulation))
})
check('perfil mínimo vivo no adquiere excepción owner: fence completo precede dispatch', async () => {
  env.FINANCE_MODEL_PRODUCTION_ENABLED = '1'; easyOnly = true
  const wire = sim(); denied(await boundary(request(wire), wire), 403)
  zeroDispatch(); assert.equal(entries.length, 0)
})

check('M16 módulo REAL: sólo POST JSON exacto, origen canónico y sin actuación; IA Production siempre off', () => {
  env = { ...PROD, VERCEL_GIT_COMMIT_REF: 'main', PANEL_AI_ENABLED: '1', PANEL_AI_API_KEY: 'synthetic', PANEL_AI_MODEL: 'synthetic' }
  const url = 'https://www.internetoperadores.com/api/admin/preguntale-al-panel'
  const question = (options: Parameters<typeof request>[1] = {}) => request(json({ pregunta: '¿Qué vence en enero?' }), {
    url, ...options, headers: { origin: 'https://www.internetoperadores.com', ...options.headers },
  })
  assert.equal(m16Boundary.m16QuestionPostAllowed(question(), env), true)
  assert.equal(shared['./core'].m16IaEnabled(env), false)
  for (const options of [
    { url: `${url}/auditoria` }, { url: `${url}?x=1` }, { url: url.replace('https:', 'http:') },
    { url: url.replace('www.internetoperadores.com', 'other.example.test'), headers: { origin: 'https://other.example.test' } },
    { headers: { origin: 'https://other.example.test' } }, { headers: { 'sec-fetch-site': 'cross-site' } },
    { headers: { 'content-type': 'multipart/form-data' } }, { headers: { 'next-action': 'synthetic' } },
    { headers: { 'x-io-acting-session': 'synthetic' } }, { omitHeaders: ['origin'] },
  ]) assert.equal(m16Boundary.m16QuestionPostAllowed(question(options), env), false)
  assert.equal(m16Boundary.m16QuestionPostAllowed(request(undefined, { url, method: 'GET' }), env), false)
  zeroDispatch(); assert.equal(entries.length, 0)
})
check('M16 módulo REAL conserva cierres nativos de entorno y sólo permite Stage aislado', () => {
  env = { ...PROD, VERCEL_GIT_COMMIT_REF: 'main' }
  const q = request(json({ pregunta: 'fixture' }), { url: 'https://www.internetoperadores.com/api/admin/preguntale-al-panel', headers: { origin: 'https://www.internetoperadores.com' } })
  for (const patch of [
    { VERCEL_GIT_COMMIT_REF: 'other' }, { VERCEL_ENV: 'preview' }, { VERCEL_TARGET_ENV: 'custom' },
    { FINANCE_STAGING_SANDBOX: '1' }, { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, { IO_PRODUCTION_READ_ONLY: '1' },
    { DATABASE_URL: STAGE.DATABASE_URL }, { DATABASE_URL: 'postgresql://postgres:synthetic@other.invalid:34880/railway' },
  ]) assert.equal(m16Boundary.m16QuestionPostAllowed(q, { ...env, ...patch }), false)
  env = { ...STAGE }
  const stageQ = request(json({ pregunta: 'fixture' }), { path: '/api/admin/preguntale-al-panel' })
  assert.equal(m16Boundary.m16QuestionPostAllowed(stageQ, env), true)
  assert.equal(m16Boundary.m16QuestionPostAllowed(stageQ, { ...env, FINANCE_DEPLOYMENT_READ_ONLY: '1' }), false)
  zeroDispatch(); assert.equal(entries.length, 0)
})
check('proxy REAL M16 registrado mantiene owner vivo y readonly global; continuar no equivale a respuesta de negocio', async () => {
  env = { ...PROD, VERCEL_GIT_COMMIT_REF: 'main' }
  const q = () => request(json({ pregunta: 'fixture' }), { url: 'https://www.internetoperadores.com/api/admin/preguntale-al-panel', headers: { origin: 'https://www.internetoperadores.com' } })
  continues(await boundary(q()))
  env.FINANCE_DEPLOYMENT_READ_ONLY = '1'; denied(await boundary(q()), 403)
  env.FINANCE_DEPLOYMENT_READ_ONLY = '0'
  principal = { ...principal, id: 8 }; token = { ...token, id: '8' }; denied(await boundary(q()), 403)
  principal = { ...principal, id: 3 }; token = { ...token, id: '3', impersonation: { synthetic: true } }; denied(await boundary(q()), 403)
  token = { id: '3', userType: 'admin' }; dbFailure = true; denied(await boundary(q()), 503)
  zeroDispatch(); assert.equal(entries.length, 0)
})

check('staging contrato anterior intacto: SHA cualquiera REAL, Brevo1 o faltante, helper nuevo off, proxy y handler nativos permitidos', async () => {
  env = { ...STAGE }
  assert.equal(staging.area4CrmStagingImportEnabled(), true)
  assert.equal(production.area4IspProductionImportEnabled(), false)
  assert.equal(staging.area4CrmStagingImportContract(API, 'POST'), 'isp-multipart-v1')
  assert.equal(staging.area4CrmStagingImportContract('/api/admin/crm/hubspot/historial', 'POST'), 'hubspot-confirm-v1')
  for (const fields of [[['modo', 'simular'], ['consultarBrevo', '1']], [['modo', 'simular']]] as Field[][]) {
    const wire = multipart(fields, { file: OTHER_BYTES }), req = request(wire)
    const old = await bounded(staging.readArea4IspStagingCommand(req, BODY_LIMIT))
    assert.equal(old.errorStatus, undefined); await intact(req, wire)
    continues(await boundary(req, wire))
    const result = await native(req); assert.equal(result.status, 200)
    assert.equal((await result.json()).hash, OTHER_SHA)
  }
  assert.deepEqual(sources, [true, true], 'solo dispatch mock del contrato antiguo; no llamada Brevo real')
  assert.equal(applierCalls, 0); assert.equal(entries.length, 0)
})
check('staging aplicar conserva SHA cualquiera y Brevo marcado, sin adoptar hash de Production', async () => {
  env = { ...STAGE }
  const wire = multipart([['modo', 'aplicar'], ['consultarBrevo', '1'], ['confirmacion', 'APLICAR'], ['hashEsperado', OTHER_SHA]], { file: OTHER_BYTES })
  const req = request(wire), old = await bounded(staging.readArea4IspStagingCommand(req, BODY_LIMIT))
  assert.equal(old.errorStatus, undefined); await intact(req, wire)
  continues(await boundary(req, wire)); const result = await native(req)
  assert.equal(result.status, 200); assert.equal((await result.json()).hash, OTHER_SHA)
  assert.equal(applierCalls, 1); assert.deepEqual(sources, [true])
  assert.equal(totals.forbiddenIoAttempts, 0)
})

// This test is NOT silently replaced by the CI adapter: supplying a wrong file
// fails REAL SHA validation. Nothing from the workbook is parsed or printed.
test('LOCAL adicional: XLSX autorizado + SHA REAL + helper/proxy/handler positivos con createHash REAL',
  { skip: LOCAL_FILE ? false : 'TANDA3C_AUTHORIZED_XLSX_FILE ausente; CI usa fixture sintética explícita' }, async () => {
    let file: Buffer
    try { file = readFileSync(LOCAL_FILE!) } catch { throw new Error('AUTHORIZED_LOCAL_FILE_UNREADABLE_NO_CONTENT_LOGGED') }
    assert.equal(createHash('sha256').update(file).digest('hex'), AUTHORIZED_SHA, 'SHA REAL del archivo local debe ser exactamente el autorizado')
    assert.ok(file.length > 0 && file.length <= FILE_LIMIT)
    for (const mode of ['simular', 'aplicar'] as const) {
      reset(); realCrypto = true
      await positive(file, mode)
      totals.localRealHashPositives++
    }
  })
