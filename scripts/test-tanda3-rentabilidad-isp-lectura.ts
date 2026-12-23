#!/usr/bin/env node
/**
 * Regresión OFFLINE: synchronizeRentabilidad + readInputs + singleton/$use reales.
 * Ejecutar desde repo:
 * env -i PATH="$PATH" HOME=/home/ubuntu node_modules/.bin/tsx scripts/test-tanda3-rentabilidad-isp-lectura.ts
 *
 * Fuentes DECLARADAS SINTÉTICAS, no captura ni comprobación del ISP remoto/staging.
 * Se conserva el PrismaClient generado, serialización, $transaction, cliente itx,
 * wrappers ALS y ambos guards reales. Únicamente se reproduce el transporte final
 * _requestHandler.request y el protocolo start/commit/rollback de _engine.transaction.
 * Nunca se invoca un motor. Constructor: URL .invalid explícita y carga dotenv anulada.
 * No sesión del propietario: la resolución de petición devuelve status absent.
 * No sustituye store/readInputs/ISP/guards, ni cambia aprobación, re-acreditación,
 * fallback o equivalencias ID/código. Los casos negativos quitan flags de la COPIA
 * sintética para comprobar que la política real sigue cerrada.
 *
 * Límites: append e importPayload son sinks en memoria explícitos: NO validan
 * persistencia, merge/idempotencia, append SQL ni rebuild. NO se ejecuta daily,
 * rebuild, proponer costes, cierre, Azure, SQL, TCP ni HTTP real. rows del resultado
 * es el conteo del sink, NO filas insertadas. No explica ni reproduce alerts895.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { createContext, runInContext } from 'node:vm'
import { AsyncLocalStorage } from 'node:async_hooks'

const root = resolve(dirname(new URL(import.meta.url).pathname), '..')
const local = createRequire(resolve(root, 'package.json'))
const ts = local('typescript')
assert.ok(!process.env.DATABASE_URL && !process.env.FINANCE_STAGING_SANDBOX && !process.env.ISPGESTION_API_USER && !process.env.ISPGESTION_API_HASH, 'Ejecutar con env -i; nunca usar env real')
const inheritedEnvironment = JSON.stringify(process.env)
// El index generado llama warnEnvConflicts ANTES del constructor. Impedir incluso
// esa búsqueda de .env, sin leer contenido ni parchear el cliente o sus guards.
const nativeFs = local('node:fs')
const originalExists = nativeFs.existsSync, originalRead = nativeFs.readFileSync
let dotenvSuppressed = 0
const envFile = (path: any) => /(?:^|[/\\])\.env(?:\.[^/\\]+)?$/.test(String(path))
nativeFs.existsSync = (path: any) => { if (envFile(path)) { dotenvSuppressed++; return false }; return originalExists(path) }
nativeFs.readFileSync = (path: any, ...args: any[]) => { assert.ok(!envFile(path), 'NUNCA leer dotenv'); return originalRead(path, ...args) }
let Prisma: any, PrismaClient: any
try { ({ Prisma, PrismaClient } = local('@prisma/client')) }
finally { nativeFs.existsSync = originalExists; nativeFs.readFileSync = originalRead }
assert.equal(JSON.stringify(process.env), inheritedEnvironment)
const syntheticEnv: Record<string, string> = {
  DATABASE_URL: 'postgresql://io_staging_finanzas:OFFLINE_SYNTHETIC@db.fixture.invalid/io_staging_finanzas',
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', RENTABILIDAD_ENABLED: '1',
  RENTABILIDAD_SYNC_APPROVED: '1', RENTABILIDAD_ISP_ADVANCED_REACCREDITED: '1',
  ISPGESTION_API_URL: 'https://isp.fixture.invalid/api/',
  ISPGESTION_API_USER: 'OFFLINE_SYNTHETIC', ISPGESTION_API_HASH: 'OFFLINE_SYNTHETIC',
}
const actorId = 17 // Sintético; NO identificador ni sesión del propietario.
const sourceFiles = new Set([
  'lib/prisma.ts', 'lib/isp-origen-server.ts', 'lib/isp-origen-policy.ts',
  'lib/impersonation-policy.ts', 'lib/finanzas/conciliar-runtime.ts',
  'lib/finanzas/finance-environment.ts', 'lib/finanzas/conciliar-recovery-lock-sql.ts',
  'lib/finanzas/invoice-economic-filter.ts', 'lib/rentabilidad/automation.ts',
  'lib/rentabilidad/store.ts', 'lib/rentabilidad/isp.ts', 'lib/rentabilidad/types.ts',
  'lib/rentabilidad/importers.ts', 'lib/rentabilidad/engine.ts',
  'lib/rentabilidad/report.ts', 'lib/rentabilidad/defaults.ts',
  'lib/rentabilidad/presentation.ts', 'lib/rentabilidad/status.ts',
])
const forbidden = { network: 0, engine: 0, files: 0, unreviewed: 0 }
const deny = (kind: keyof typeof forbidden) => { forbidden[kind]++; throw new Error(`OFFLINE_FORBIDDEN_${kind.toUpperCase()}`) }
// Defensa en profundidad: además de la lista cerrada de imports y replay HTTP.
const restorers: Array<() => void> = []
function prohibit(target: any, name: string, kind: keyof typeof forbidden) {
  const original = target[name]
  if (typeof original !== 'function') return
  target[name] = () => deny(kind)
  restorers.push(() => { target[name] = original })
}
for (const [id, names] of [
  ['node:net', ['connect', 'createConnection', 'createServer']],
  ['node:tls', ['connect', 'createServer']],
  ['node:http', ['request', 'get', 'createServer']],
  ['node:https', ['request', 'get', 'createServer']],
  ['node:dgram', ['createSocket']],
  ['node:child_process', ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']],
] as const) for (const name of names) prohibit(local(id), name, 'network')
prohibit(globalThis, 'fetch', 'network')

function plain(value: any): any { return JSON.parse(JSON.stringify(value)) }
function raw(args: any): { sql: string; values: any[] } {
  assert.ok(Array.isArray(args))
  if (typeof args[0] === 'string') return { sql: args[0], values: args.slice(1) }
  if (Array.isArray(args[0])) return { sql: args[0].join('?'), values: args.slice(1) }
  assert.ok(args.length === 1 && Array.isArray(args[0]?.strings))
  return { sql: args[0].strings.join('?'), values: args[0].values }
}
const isolatedSql = Prisma.sql`SELECT current_database() AS db, current_user AS usuario LIMIT 1`
const versionsSql = (offset: number) => Prisma.sql`
        SELECT kind, stable_key AS key, version, source_hash AS "sourceHash", payload, created_at AS "observedAt"
        FROM (SELECT DISTINCT ON (kind, stable_key) kind, stable_key, version, source_hash, payload, created_at
          FROM rentabilidad_versiones ORDER BY kind, stable_key, version DESC) latest
        ORDER BY kind, stable_key LIMIT 500 OFFSET ${offset}`
const pageSql = (table: string, offset = 0) => Prisma.sql`SELECT id, payload FROM ${Prisma.raw(table)} ORDER BY created_at ASC, id ASC LIMIT 500 OFFSET ${offset}`
const actorShareSql = Prisma.sql`SELECT id FROM usuarios_admin WHERE id = ${actorId} AND activo = true AND rol::text = 'SUPER_ADMIN' LIMIT 1 FOR SHARE`
const protectedSelect = Prisma.sql`SELECT id, nombre FROM area1_isp_clientes WHERE id = ${'source-client-17'} LIMIT 1`
const protectedShare = Prisma.sql`SELECT id, nombre FROM area1_isp_clientes WHERE id = ${'source-client-17'} LIMIT 1 FOR SHARE`
const remoteRows = [
  { id: 7, clienteid: 321, titulo: 'Contrato SINTÉTICO A', tarifa: 'TARIFA-SINTETICA', precio: '5.5372', fechainicio: '2026-10-01' },
  { id: 12, clienteid: 322, titulo: 'Contrato SINTÉTICO B', precio: '10.00', fecha_baja: '2026-11-25' },
]
function fixtureVersions() {
  const rows = [
    ['contract', '0007', { codigoContratoIsp: '0007', ispGestionContratoId: 7, ispIdentityVerified: true, source: 'SYNTHETIC_ACCREDITATION' }],
    ['contract', 'C-0012', { codigoContratoIsp: 'C-0012', ispGestionContratoId: 12, ispIdentityVerified: true, source: 'SYNTHETIC_ACCREDITATION' }],
    ['contract', '0099', { codigoContratoIsp: '0099', ispGestionContratoId: 99, ispIdentityVerified: false, source: 'SYNTHETIC_UNVERIFIED' }],
    ['cost', 'cost-fixture', { month: '2026-11', amount: '12.34', source: 'SYNTHETIC_COST' }],
    ['product', 'product-fixture', { nombre: 'Producto SINTÉTICO' }],
    ['tariffRule', 'rule-fixture', { type: 'tariffRule', pattern: 'SYNTHETIC' }],
    ['decision', 'decision-fixture', { estado: 'RESUELTA' }],
    ['reference', 'reference-fixture', { referenceOnly: true, amount: '20.00', source: 'SYNTHETIC_REFERENCE' }],
  ]
  return rows.map(([kind, key, payload]) => ({ kind, key, payload, version: 2, sourceHash: `synthetic-${key}`, observedAt: new Date('2026-11-28T03:03:00Z') }))
}
function harness(options: { env?: Record<string, string>; verified?: boolean; conflicting?: boolean; httpStatus?: number } = {}) {
  const env = { ...(options.env ?? syntheticEnv) }
  const cache = new Map<string, any>(), clients: any[] = [], transport: any[] = [], observed: any[] = []
  const control: string[] = [], httpCalls: any[] = [], receipts: any[] = [], imports: any[] = []
  const pool: Array<{ model?: string; action: string; args: any; result: any; used: boolean }> = []
  const versions = fixtureVersions()
  if (options.verified === false) for (const row of versions) if (row.kind === 'contract') (row.payload as any).ispIdentityVerified = false
  if (options.conflicting) versions.push({ ...versions[0], key: 'OTHER', payload: { ...versions[0].payload as any, codigoContratoIsp: 'OTHER' } })
  function expectedRaw(sql: any, result: any) { pool.push({ action: 'queryRaw', args: sql, result, used: false }) }
  function expectInputs() {
    expectedRaw(isolatedSql, [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas' }])
    expectedRaw(versionsSql(0), versions)
    expectedRaw(pageSql('rentabilidad_lineas'), [{ id: 'synthetic-line-17', payload: { codigoContratoIsp: '0007', concepto: 'Cuota SINTÉTICA', importeBaseExacto: '5.5372', mesServicio: '2026-11' } }])
    expectedRaw(pageSql('rentabilidad_ejecuciones'), [{ id: 'synthetic-run-17', payload: { process: 'SYNTHETIC_PREVIOUS_RUN', rows: 1 } }])
  }
  const context = createContext({
    Date, Intl, URL, URLSearchParams, AbortController, AbortSignal, Buffer, Response, console,
    process: { env }, setTimeout: () => deny('unreviewed'), clearTimeout: () => deny('unreviewed'),
    fetch: async (url: URL, init: any) => {
      assert.equal(url.href, 'https://isp.fixture.invalid/api/contratos_todos?mostrar=500&pagina=1')
      assert.equal(init.method, 'GET'); assert.equal(init.redirect, 'error')
      assert.deepEqual(Object.keys(init.headers), ['Authorization'])
      assert.equal(init.headers.Authorization, `Basic ${Buffer.from('OFFLINE_SYNTHETIC:OFFLINE_SYNTHETIC').toString('base64')}`)
      assert.ok(init.signal instanceof AbortSignal)
      assert.ok(!init.body, 'Sin escritura ni proxy POST')
      httpCalls.push({ endpoint: 'contratos_todos', method: init.method, pagina: 1, mostrar: 500 })
      return new Response(JSON.stringify(remoteRows), { status: options.httpStatus ?? 200, headers: { 'content-type': 'application/json' } })
    },
  })
  // Una sola realm para fuentes reales: safePayload conserva su comprobación real
  // Object.getPrototypeOf(value) === Object.prototype (sin relajar ese guard).
  const inRealm = (value: any) => runInContext(`JSON.parse(${JSON.stringify(JSON.stringify(value))})`, context)
  const OfflinePrisma = new Proxy(PrismaClient, { construct(target, args) {
    const provided = args[0] ?? {}
    const client: any = Reflect.construct(target, [{ ...provided,
      datasourceUrl: env.DATABASE_URL,
      __internal: { configOverride: (config: any) => ({ ...config,
        relativeEnvPaths: { rootEnvPath: null, schemaEnvPath: null }, injectableEdgeEnv: {},
      }) },
    }])
    assert.deepEqual(client._engineConfig.env, {})
    for (const method of ['start', 'stop', 'request', 'requestBatch']) client._engine[method] = () => deny('engine')
    client.$connect = () => deny('engine')
    // El método Prisma real _transactionWithCallback sigue construyendo el itx.
    // Sólo estas respuestas del protocolo local evitan invocar motor/SQL.
    client._engine.transaction = async (phase: string, _trace: any, data: any) => {
      assert.ok(['start', 'commit', 'rollback'].includes(phase))
      if (phase === 'start') {
        assert.equal(data.isolationLevel, Prisma.TransactionIsolationLevel.RepeatableRead)
        assert.equal(data.timeout, 60_000)
        control.push(phase); return { id: `synthetic-itx-${control.length}` }
      }
      assert.ok(data.id.startsWith('synthetic-itx-')); control.push(phase); return {}
    }
    // Etapa MÁS tardía que _executeRequest: conserva serialización Prisma real.
    client._requestHandler.request = async (p: any) => {
      assert.ok(p.modelName ? p.action === 'findMany' : p.action === 'queryRaw', 'Sólo SELECT autorizados después del guard')
      const entry = pool.find(e => !e.used && e.action === p.action && (e.model ?? undefined) === p.modelName &&
        (e.model ? JSON.stringify(e.args) === JSON.stringify(p.args) : e.args.text === p.args.query && JSON.stringify(e.args.values) === p.args.parameters.values))
      assert.ok(entry, `Transporte sin fixture exacto: ${p.modelName ?? 'RAW'}.${p.action}: ${JSON.stringify(p.args)}`)
      assert.ok(p.protocolQuery, 'Serialización del cliente generado real')
      if (!entry.model && /rentabilidad_|current_database/.test(entry.args.text)) assert.equal(p.transaction?.kind, 'itx')
      entry.used = true; transport.push({ model: p.modelName ?? null, action: p.action, sql: entry.model ? null : p.args.query })
      return inRealm(entry.result)
    }
    clients.push(client); return client
  } })
  const mocks: Record<string, any> = {
    '@prisma/client': { Prisma, PrismaClient: OfflinePrisma },
    'node:async_hooks': { AsyncLocalStorage },
    '@/lib/impersonation-context': { trustedImpersonationContextResolutionFromRequest: async () => ({ status: 'absent' }) },
    'node:fs/promises': { readFile: () => deny('files') },
  }
  function load(relative: string): any {
    assert.ok(sourceFiles.has(relative), `Fuente fuera de lista cerrada: ${relative}`)
    if (cache.has(relative)) return cache.get(relative)
    const filename = resolve(root, relative), module = { exports: {} as any }
    cache.set(relative, module.exports)
    // CommonJS también encamina import('../prisma') al MISMO singleton/cache.
    const code = ts.transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    const factory = runInContext(`(function(module,exports,require){${code}\n})`, context, { filename: `${relative}:offline-synthetic`, timeout: 5000 })
    factory(module, module.exports, (id: string) => {
      // Observational dependency only; all original IO and policy assertions remain unchanged.
      if (['./lib/area4/draxton-performance-telemetry', './area4/draxton-performance-telemetry', './draxton-performance-telemetry'].includes(id)) return { runDraxtonPerformanceRoot: (_request, _part, callback) => callback(), withDraxtonPerformancePhase: (_phase, callback) => callback(), withDraxtonPerformancePhaseSync: (_phase, callback) => callback(), installDraxtonPerformancePrisma: () => {} }

      if (Object.hasOwn(mocks, id)) return mocks[id]
      if (['node:crypto', 'node:path', 'zod', 'xlsx'].includes(id)) return local(id)
      const target = id.startsWith('@/') ? resolve(root, id.slice(2)) : id.startsWith('.') ? resolve(dirname(filename), id) : ''
      assert.ok(target.startsWith(`${root}/`), `Import fuera de lista cerrada: ${id}`)
      return load(`${target.endsWith('.ts') ? target : `${target}.ts`}`.slice(root.length + 1))
    })
    cache.set(relative, module.exports); return module.exports
  }
  const singleton = load('lib/prisma.ts'), client = singleton.prisma
  assert.equal(clients.length, 1)
  assert.equal(load('lib/prisma.ts').prisma, client)
  assert.ok(client instanceof PrismaClient)
  const state = client[Symbol.for('internetoperadores.impersonation.prisma.guard-state.v1')]
  assert.equal(state.middlewareInstalled, true); assert.equal(state.transactionWrapperInstalled, true)
  // Observador POSTERIOR a ambos guards: no reemplaza ni fabrica sus decisiones.
  client.$use(async (p: any, next: any) => {
    observed.push({ model: p.model ?? null, action: p.action, kind: p.model ? null : singleton.classifyPrisma5RawSqlStatement(p.args), raw: p.model ? null : raw(p.args) })
    if (p.runInTransaction) assert.ok(singleton.currentImpersonationTransactionClient())
    return next(p)
  })
  const store = load('lib/rentabilidad/store.ts'), isp = load('lib/rentabilidad/isp.ts'), automation = load('lib/rentabilidad/automation.ts')
  const append = async (row: any) => { receipts.push(plain(row)); return {} as any }
  const importPayload = async (payload: any, actor: number) => {
    assert.equal(actor, actorId); imports.push(plain(payload))
    const n = (payload.contracts?.length ?? 0) + (payload.lines?.length ?? 0)
    return { leidas: n, insertadas: 0, actualizadas: 0, sinCambios: n, rechazadas: 0, errores: [], sourceHash: load('lib/rentabilidad/types.ts').sourceHash(payload), byCollection: {} }
  }
  // Sin readInputs/contracts/lines inyectados: usa las implementaciones reales.
  const sync = () => automation.synchronizeRentabilidad(actorId, { append, importPayload })
  const done = () => {
    assert.ok(pool.every(e => e.used), 'Consumir exactamente todos los SELECT sintéticos declarados')
    assert.equal(observed.length, transport.length)
    assert.equal(control.filter(p => p === 'start').length, control.filter(p => p !== 'start').length)
    assert.deepEqual(forbidden, { network: 0, engine: 0, files: 0, unreviewed: 0 })
  }
  return { client, singleton, store, isp, automation, env, versions, expectedRaw, expectInputs, pool, transport, observed, control, httpCalls, receipts, imports, sync, done }
}
let passed = 0, readTransport = 0, localHttp = 0, txControls = 0, guardRejects = 0
async function test(name: string, fn: (h: ReturnType<typeof harness>) => Promise<void>, options: Parameters<typeof harness>[0] = {}) {
  const h = harness(options)
  await fn(h); h.done()
  readTransport += h.transport.length; localHttp += h.httpCalls.length; txControls += h.control.length
  console.log(`PASS ${++passed}: ${name} · SELECT=${h.transport.length} HTTP-local=${h.httpCalls.length} tx-control-local=${h.control.length}`)
}
function guardError(error: any) {
  return error.name === 'IspOrigenNoEditableError' && error.code === 'ISP_ORIGEN_NO_EDITABLE' && error.status === 409 && error.message === error.code
}
async function rejectBeforeTransport(h: ReturnType<typeof harness>, operation: () => Promise<any>) {
  const before = [h.transport.length, h.observed.length, h.httpCalls.length, h.control.length]
  await assert.rejects(operation, guardError); guardRejects++
  assert.deepEqual([h.transport.length, h.observed.length, h.httpCalls.length, h.control.length], before)
}
async function main() {
  assert.ok(!process.env.DATABASE_URL && !process.env.FINANCE_STAGING_SANDBOX && !process.env.ISPGESTION_API_USER && !process.env.ISPGESTION_API_HASH, 'Ejecutar con env -i; nunca usar env real')
  await test('findMany sobre identidad ISP protegida conserva SELECT/payload', async h => {
    const args = { where: { id: 'source-client-17' }, select: { id: true, ispClienteId: true, nombre: true }, take: 1 }
    const row = { id: 'source-client-17', ispClienteId: '321', nombre: 'Cliente SINTÉTICO ISP' }
    h.pool.push({ model: 'IspClienteArea1', action: 'findMany', args, result: [row], used: false })
    assert.deepEqual(plain(await h.client.ispClienteArea1.findMany(args)), [row])
  })
  await test('SELECT/FOR SHARE pasan guard real con formas Prisma.Sql, tag y unsafe', async h => {
    const result = [{ id: 'source-client-17', nombre: 'Cliente SINTÉTICO ISP' }]
    h.expectedRaw(protectedSelect, result); h.expectedRaw(protectedShare, result); h.expectedRaw(protectedShare, result); h.expectedRaw(actorShareSql, [{ id: actorId }])
    assert.deepEqual(plain(await h.client.$queryRaw(protectedSelect)), result)
    assert.deepEqual(plain(await h.client.$queryRaw`SELECT id, nombre FROM area1_isp_clientes WHERE id = ${'source-client-17'} LIMIT 1 FOR SHARE`), result)
    assert.deepEqual(plain(await h.client.$queryRawUnsafe(protectedShare.text, ...protectedShare.values)), result)
    assert.deepEqual(plain(await h.client.$queryRaw(actorShareSql)), [{ id: actorId }])
    assert.deepEqual(h.observed.map(p => p.kind), ['read_only', 'row_lock', 'row_lock', 'row_lock'])
  })
  await test('readInputs REAL: identidad aislada, RepeatableRead, cuatro SELECT y fuentes no vacías', async h => {
    h.expectInputs(); const inputs = await h.store.readInputs()
    assert.equal(inputs.contracts.length, 3); assert.equal(inputs.lines.length, 1); assert.equal(inputs.runs.length, 1)
    for (const key of ['costs', 'rules', 'products', 'decisions', 'references']) assert.equal(inputs[key].length, 1)
    assert.equal(inputs.contracts[0].codigoContratoIsp, '0007'); assert.equal(inputs.contracts[1].codigoContratoIsp, 'C-0012')
    assert.equal(inputs.contracts[0].version, 2); assert.equal(inputs.contracts[2].ispIdentityVerified, false)
    assert.equal(inputs.lines[0]._id, 'synthetic-line-17')
    assert.deepEqual(h.control, ['start', 'commit']); assert.ok(h.observed.every(p => p.kind === 'read_only'))
  })
  await test('sync REAL por defecto: readInputs real → mapping acreditado → GET ISP local → payload remoto', async h => {
    h.expectInputs(); const result = await h.sync()
    assert.equal(result.estado, 'PARCIAL'); assert.equal(result.rows, 2)
    assert.equal(result.availability.sources.contracts.estado, 'DISPONIBLE')
    assert.equal(result.availability.sources.lines.estado, 'BLOQUEADO')
    assert.deepEqual(plain(result.missingFields), ['CONTRACT_PERIODICITY_NOT_SUPPLIED', 'CONTRACT_PROVIDER_NOT_SUPPLIED'])
    assert.equal(h.httpCalls.length, 1); assert.equal(h.imports.length, 1); assert.equal(h.receipts.length, 1)
    const payload = h.imports[0]
    assert.equal(payload.source, 'ISP_REMOTE_SYNC'); assert.equal(payload.contracts.length, 2)
    const [a, b] = payload.contracts
    assert.equal(a.codigoContratoIsp, '0007'); assert.equal(a.ispGestionContratoId, 7); assert.equal(a.clienteIdIsp, '321')
    assert.equal(b.codigoContratoIsp, 'C-0012'); assert.equal(b.ispGestionContratoId, 12)
    assert.equal(a.precioPeriodo, '5.5372'); assert.equal(a.precioFuenteLexema, '5.5372'); assert.equal(a.fechaAlta, '2026-10-01')
    assert.deepEqual(a.sourceLocator, { endpoint: 'contratos_todos', id: '7' }); assert.equal(a.source, 'ISP_READ')
    assert.equal(b.estado, 'BAJA'); assert.equal(b.fechaBaja, '2026-11-25')
    for (const row of payload.contracts) for (const field of ['proveedor', 'provider', 'periodicidadMeses', 'activo', 'ispIdentityVerified']) assert.ok(!Object.hasOwn(row, field), `No inventar ${field}`)
    for (const key of ['lines', 'costs', 'references', 'products', 'rules']) assert.deepEqual(payload[key], [])
    assert.equal(result.inserted, 0, 'Sink en memoria: ninguna inserción declarada')
  })
  await test('updateMany protegidas bloqueadas ANTES de transporte/GET', async h => {
    for (const [delegate, data] of [
      ['ispClienteArea1', { nombre: 'NO_APLICAR' }], ['ispContratoArea1', { tarifa: 'NO_APLICAR' }],
      ['contratoServicio', { precio: '999' }], ['factura', { total: '999' }],
    ] as const) await rejectBeforeTransport(h, () => h.client[delegate].updateMany({ where: {}, data }))
  })
  await test('raw UPDATE/directo/CTE protegidos bloqueados ANTES de transporte/GET', async h => {
    await rejectBeforeTransport(h, () => h.client.$executeRaw(Prisma.sql`UPDATE area1_isp_clientes SET nombre=${'NO_APLICAR'} WHERE id=${'source-client-17'}`))
    await rejectBeforeTransport(h, () => h.client.$queryRawUnsafe('UPDATE contratos_servicio SET precio=$1 WHERE isp_gestion_contrato_id=$2 RETURNING id', '999', 7))
    await rejectBeforeTransport(h, () => h.client.$queryRaw(Prisma.sql`WITH w AS (UPDATE area1_isp_contratos SET tarifa=${'NO_APLICAR'} RETURNING id) SELECT id FROM w FOR SHARE`))
  })
  await test('no re-acreditado: BLOQUEADO contractual != error guard; fetch/SELECT/import=0', async h => {
    const result = await h.sync()
    assert.equal(result.estado, 'BLOQUEADO'); assert.equal(result.rows, 0)
    assert.equal(result.reason, 'ISP_ADVANCED_API_NOT_CONTRACTED')
    assert.equal(result.availability.sources.contracts.configured, false)
    const transport = h.isp.createIspReadTransport(h.env)
    await assert.rejects(() => transport('contratos_todos', 'GET', { mostrar: 500, pagina: 1 }), (error: any) =>
      error.name === 'RentabilidadError' && error.code === 'ISP_ADVANCED_API_NOT_CONTRACTED' && error.status === 503 && !guardError(error))
    await rejectBeforeTransport(h, () => h.client.ispClienteArea1.updateMany({ where: {}, data: { nombre: 'NO_APLICAR' } }))
    assert.equal(h.httpCalls.length, 0); assert.equal(h.transport.length, 0); assert.equal(h.imports.length, 0)
    assert.equal(h.receipts.length, 1)
  }, { env: Object.fromEntries(Object.entries(syntheticEnv).filter(([key]) => key !== 'RENTABILIDAD_ISP_ADVANCED_REACCREDITED')) })
  await test('no aprobado: bloqueo explícito anterior a readInputs/GET/import', async h => {
    const result = await h.sync()
    assert.equal(result.estado, 'BLOQUEADO'); assert.equal(result.reason, 'SYNC_EXPLICIT_APPROVAL_REQUIRED'); assert.equal(result.rows, 0)
    assert.equal(h.transport.length, 0); assert.equal(h.httpCalls.length, 0); assert.equal(h.imports.length, 0); assert.equal(h.receipts.length, 1)
  }, { env: Object.fromEntries(Object.entries(syntheticEnv).filter(([key]) => key !== 'RENTABILIDAD_SYNC_APPROVED')) })
  await test('mapping no acreditado: GET permitido no permite fallback Number(id)=código', async h => {
    h.expectInputs(); const result = await h.sync()
    assert.equal(result.estado, 'ERROR'); assert.equal(result.reason, 'ISP_SOURCE_READ_FAILED'); assert.equal(result.rows, 0)
    assert.equal(result.availability.sources.contracts.reason, 'ISP_CONTRACT_CODE_UNVERIFIED')
    assert.equal(h.httpCalls.length, 1); assert.equal(h.imports.length, 0)
  }, { verified: false })
  await test('mapping conflictivo: ERROR identidad antes de fetch, sin remap automático', async h => {
    h.expectInputs(); const result = await h.sync()
    assert.equal(result.estado, 'ERROR'); assert.equal(result.rows, 0)
    assert.equal(result.availability.sources.contracts.reason, 'ISP_CONTRACT_IDENTITY_CONFLICT')
    assert.equal(h.httpCalls.length, 0); assert.equal(h.imports.length, 0)
  }, { conflicting: true })
  await test('403 HTTP SINTÉTICO: ERROR acceso distinto del bloqueo contractual y del guard', async h => {
    h.expectInputs(); const result = await h.sync()
    assert.equal(result.estado, 'ERROR'); assert.equal(result.rows, 0)
    assert.equal(result.availability.sources.contracts.reason, 'ISP_ACCESS_FORBIDDEN')
    assert.equal(h.httpCalls.length, 1); assert.equal(h.imports.length, 0)
  }, { httpStatus: 403 })
  assert.equal(JSON.stringify(process.env), inheritedEnvironment, 'No cargar dotenv ni mutar env del proceso')
  assert.deepEqual(forbidden, { network: 0, engine: 0, files: 0, unreviewed: 0 })
  console.log(`PASS ${passed} casos · SELECT-replay=${readTransport} · HTTP-local=${localHttp} · tx-control-local=${txControls} · rechazos-guard=${guardRejects}`)
  console.log(`Búsquedas dotenv suprimidas ANTES de importar Prisma=${dotenvSuppressed}; contenido dotenv leído=0`)
  console.log('EFECTOS REALES: TCP/HTTP/SQL/motor/Azure/BD/sesiones/daily/import/append/rebuild=0. Fuentes exclusivamente SINTÉTICAS; no prueba ISP remoto real.')
}
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => { for (const restore of restorers.reverse()) restore() })
