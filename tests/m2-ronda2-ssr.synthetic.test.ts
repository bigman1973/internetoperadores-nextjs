import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { join, resolve, relative } from 'node:path'
import vm from 'node:vm'
import { Writable } from 'node:stream'

/**
 * M2 r2 — real candidate source wiring and offline SSR streaming checks.
 * BASE109fea is embedded byte-for-byte at the end, pinned by SHA-256 (no git,
 * rebaseline, runtime edit, SQL, network, browser, build or environment mutation).
 * Final WEB22:27 scope: THREE runtime proposals, rentabilidad's reader retained
 * INSIDE the page closure. No RentabilidadContent module is accepted or loaded.
 * Candidate entry points are ALWAYS read freshly from the exact mapped paths.
 * Common pure dependencies are real current-repository TS modules. No model,
 * selector, LIVE-principal resolver, owner policy, registry or evaluator mock.
 * Native auth/data/render IO only is doubled, with explicit unexpected-import
 * failures checked OUTSIDE the model's original deliberate source-error catch.
 * React DOM SSR is real. The JSX fixture bridges async RSC functions through
 * React.use(promise); it is not Next Flight, browser hydration, TTFB or latency.
 * No real report engine/DB is exercised: rentabilidad compares the complete
 * final component props and ordered native IO calls, not database correctness.
 * Run later, from an authorized parent, using the repo's tsx --test executable.
 */
const REPO = resolve(process.cwd())
const PROPOSED = REPO
const projectRequire = createRequire(join(REPO, 'package.json'))
const ts = projectRequire('typescript') as any
const React = projectRequire('react') as any
const realJsx = projectRequire('react/jsx-runtime') as any
const { renderToPipeableStream } = projectRequire('react-dom/server') as any
const FIXED_NOW = '2026-11-25T11:00:00.000Z'
const PIN = {
  'app/admin/page.tsx': 'a39147f7bb63b82f41e6a7ec0c077e50ca09869dcfd286b175d64b7ceaf438dc',
  'lib/area4/dashboard-server.ts': 'fd01bc632022a59a4aac13f9502ba41599cbd3d3c68b318bdd0208b3a4849734',
  'app/admin/rentabilidad/page.tsx': '83586ca10db1096b8d0dc3a0bb317d42caf61fe4eb951d08a87be7a2d2dbae19',
} as const
const PROPOSAL_FILES = [
  'app/admin/page.tsx', 'lib/area4/dashboard-server.ts',
  'app/admin/rentabilidad/page.tsx',
] as const
const PROPOSAL_PATHS = {
  'app/admin/page.tsx': join(PROPOSED, 'app/admin/page.tsx'),
  'lib/area4/dashboard-server.ts': join(PROPOSED, 'lib/area4/dashboard-server.ts'),
  'app/admin/rentabilidad/page.tsx': join(REPO, 'app/admin/rentabilidad/page.tsx'),
} as const
const normalize = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const clone = <T>(value: T): T => structuredClone(value)
class FixedDate extends Date {
  constructor(value?: any) { super(value === undefined ? FIXED_NOW : value) }
  static now() { return Date.parse(FIXED_NOW) }
}
function deferred<T>() {
  let resolvePromise!: (value: T | PromiseLike<T>) => void
  let rejectPromise!: (error: unknown) => void
  let settled = false
  const promise = new Promise<T>((ok, fail) => { resolvePromise = ok; rejectPromise = fail })
  return { promise, get settled() { return settled },
    resolve(value: T) { settled = true; resolvePromise(value) },
    reject(error: unknown) { settled = true; rejectPromise(error) } }
}
const checkpoint = () => new Promise<void>(ok => setImmediate(ok))
const jsModule = (value: unknown) => ({ __esModule: true, default: value })

/** No async component's body is replaced: bridge calls the actual VM function.
 * Promise identity survives renderer retry; IO is NOT memoized across requests. */
function jsxFixture() {
  const adapters = new WeakMap<Function, Function>()
  function adapt(type: any): any {
    if (typeof type !== 'function' || type.constructor.name !== 'AsyncFunction') return type
    let adapter = adapters.get(type)
    if (!adapter) {
      const results = new WeakMap<object, Promise<any>>()
      adapter = function AsyncRscFixture(props: object) {
        // React's development stack probe may call a function without props.
        // This is not a render and must not invoke the real async RSC body.
        if (props == null) return null
        let result = results.get(props)
        if (!result) { result = Promise.resolve(type(props)); results.set(props, result!) }
        return React.use(result)
      }
      adapters.set(type, adapter)
    }
    return adapter
  }
  return { ...realJsx,
    jsx: (type: any, props: any, key?: any) => realJsx.jsx(adapt(type), props, key),
    jsxs: (type: any, props: any, key?: any) => realJsx.jsxs(adapt(type), props, key) }
}
function clientFixture(name: string) {
  function NativeClientIoFixture(props: any) {
    return React.createElement('div', { 'data-r2-client': name }, JSON.stringify(props))
  }
  Object.defineProperty(NativeClientIoFixture, 'name', { value: name })
  return jsModule(NativeClientIoFixture)
}

/** Stream a root promise WITHOUT a root Suspense. Thus only the page's own real
 * Suspense can produce its fallback; pending auth/context cannot borrow a shell. */
function streamRoot(pagePromise: Promise<any>, t: TestContext) {
  const firstChunk = deferred<string>(), fallback = deferred<string>(), done = deferred<string>()
  const errors: unknown[] = [], events: string[] = [], chunks: string[] = []
  let shellReady = false, finished = false
  function Root() {
    const page = React.use(pagePromise)
    return React.createElement('main', { 'data-r2-stream-fixture': 'document' }, page)
  }
  const destination = new Writable({ write(chunk, _encoding, callback) {
    const text = chunk.toString(); chunks.push(text); events.push('chunk')
    if (!firstChunk.settled) firstChunk.resolve(text)
    const soFar = chunks.join('')
    if (!fallback.settled && /Cargando el (panel|informe)/.test(soFar)) fallback.resolve(soFar)
    callback()
  } })
  destination.on('finish', () => { finished = true; done.resolve(chunks.join('')) })
  destination.on('error', error => done.reject(error))
  const pipe = renderToPipeableStream(React.createElement(Root), {
    onShellReady() { shellReady = true; events.push('shell-ready'); pipe.pipe(destination) },
    onAllReady() { events.push('all-ready') },
    onShellError(error: unknown) { errors.push(error); done.reject(error) },
    onError(error: unknown) { errors.push(error) },
  })
  // Cleanup is not a tested latency threshold; unresolved work is always aborted.
  t.after(() => { if (!finished) pipe.abort(); destination.destroy() })
  return { firstChunk, fallback, done, events, errors, chunks,
    get shellReady() { return shellReady }, html: () => chunks.join('') }
}

/** Closed module loader: all non-IO TS sources execute in a fresh VM per request.
 * Overlay lookup identifies modules by canonical REPO path, never guessed names.
 * There is no fallback to native require for project code and no hidden fetch. */
function createVm(kind: 'base' | 'proposed', io: Record<string, any>, env: Record<string, string | undefined>, trace: any[]) {
  const cache = new Map<string, any>(), violations: string[] = []
  const jsx = jsxFixture()
  // IO assertions/unknown errors must survive the ORIGINAL model's catch. Only
  // declared synthetic failures and navigation outcomes are intentionally allowed.
  const visited = new WeakSet<object>()
  function observeIo(value: any, path: string) {
    if (!value || typeof value !== 'object' || visited.has(value)) return
    visited.add(value)
    for (const key of Object.keys(value)) {
      if (typeof value[key] !== 'function') { observeIo(value[key], `${path}.${key}`); continue }
      const native = value[key]
      const record = (error: any): never => {
        if (!String(error?.message).startsWith('SYNTHETIC_') && !['REDIRECT', 'NOT_FOUND'].includes(error?.code)) {
          violations.push(`UNEXPECTED_IO_ERROR:${path}.${key}:${error?.name}:${error?.message}`)
        }
        throw error
      }
      const observed = function (this: any, ...args: any[]) {
        let result: any
        try { result = native.apply(this, args) } catch (error) { return record(error) }
        return result && typeof result.then === 'function' ? result.catch(record) : result
      }
      Object.defineProperty(observed, 'name', { value: native.name })
      value[key] = observed
    }
  }
  observeIo(io, 'io')
  const context = vm.createContext({
    Object, Array, Number, Boolean, String, BigInt, Math, JSON, Error, TypeError,
    RegExp, Set, Map, WeakMap, WeakSet, Promise, Date: FixedDate, Intl, URL,
    URLSearchParams, Buffer, structuredClone, process: { env: { ...env } },
    console: { info: (...args: any[]) => trace.push(['console.info', ...args]),
      warn: (...args: any[]) => trace.push(['console.warn', ...args]),
      error: (...args: any[]) => trace.push(['console.error', ...args]) },
  })
  function fail(message: string): never { violations.push(message); throw new Error(message) }
  function canonical(spec: string, from: string) {
    const stem = spec.startsWith('@/') ? join(REPO, spec.slice(2)) : resolve(from, '..', spec)
    for (const suffix of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
      const file = stem + suffix
      const rel = relative(REPO, file)
      if (rel in io || rel in BASE || PROPOSAL_FILES.includes(rel as any) || existsSync(file)) return file
    }
    return fail(`UNRESOLVED_PROJECT_IMPORT:${spec}:from:${relative(REPO, from)}`)
  }
  function load(file: string): any {
    const rel = relative(REPO, file)
    if (rel === 'app/admin/rentabilidad/RentabilidadContent.tsx') return fail(`PROHIBITED_OLD_CONTENT_MODULE:${rel}`)
    if (rel in io) return io[rel]
    if (cache.has(file)) return cache.get(file).exports
    if (!file.startsWith(REPO + '/')) return fail(`OUT_OF_SCOPE_MODULE:${file}`)
    let source: string
    if (kind === 'base' && rel in BASE) source = BASE[rel as keyof typeof BASE]
    else if (kind === 'proposed' && PROPOSAL_FILES.includes(rel as any)) source = readFileSync(PROPOSAL_PATHS[rel as keyof typeof PROPOSAL_PATHS], 'utf8')
    else if (rel === 'lib/rentabilidad/isp.ts') source = pureDeclarations(rel, [
      'ISP_ADVANCED_API_BLOCKER', 'ISP_ADVANCED_API_BLOCKER_LABEL', 'httpsUrl',
      'configuredExport', 'contractConfiguration', 'ispAvailability',
    ])
    else source = readFileSync(file, 'utf8')
    const module = { exports: {} as any }; cache.set(file, module)
    const requireModule = (spec: string) => {
      if (spec === 'react') return React
      if (spec === 'react/jsx-runtime') return jsx
      if (spec in io) return io[spec]
      if (spec === 'zod' || spec === 'node:crypto' || spec === 'crypto') return projectRequire(spec)
      if (spec.startsWith('@/') || spec.startsWith('.')) return load(canonical(spec, file))
      return fail(`UNEXPECTED_EXTERNAL_IMPORT:${spec}:from:${rel}`)
    }
    const compiled = ts.transpileModule(source, { fileName: file, compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText
    const wrapper = vm.runInContext(`(function(require,module,exports){\n${compiled}\n})`, context, { filename: file })
    wrapper(requireModule, module, module.exports)
    return module.exports
  }
  return { load: (rel: string) => load(join(REPO, rel)), violations,
    assertClosed() { assert.deepEqual(violations, [], 'unexpected imports must not disappear inside native catch') } }
}

/** Keep pure ISP status real without loading its unrelated import/store graph.
 * Exact current source declarations, no invented environment/availability model. */
function pureDeclarations(rel: string, names: string[]) {
  const text = readFileSync(join(REPO, rel), 'utf8')
  const ast = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)
  return names.map(name => {
    const statement = ast.statements.find((node: any) => node.name?.text === name ||
      node.declarationList?.declarations.some((d: any) => d.name?.text === name))
    assert.ok(statement, `real pure declaration ${rel}:${name} must exist`)
    return statement.getText(ast)
  }).join('\n')
}

/** Exact source slicing, not a hand-reimplemented checkedMonth: the real pure
 * MONTH/checkedMonth/shiftMonth declarations execute, while getReport is IO. */
function pureMonthReader() {
  const read = (rel: string) => {
    const text = readFileSync(join(REPO, rel), 'utf8')
    return { text, ast: ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true) }
  }
  const report = read('lib/rentabilidad/report.ts'), engine = read('lib/rentabilidad/engine.ts')
  function declaration(unit: any, name: string) {
    const node = unit.ast.statements.find((statement: any) =>
      statement.name?.text === name || statement.declarationList?.declarations.some((d: any) => d.name?.text === name))
    assert.ok(node, `real pure declaration ${name} not found`)
    return node.getText(unit.ast)
  }
  const source = [declaration(engine, 'shiftMonth'), declaration(report, 'MONTH'), declaration(report, 'checkedMonth')].join('\n')
  const module = { exports: {} as any }
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
  vm.runInNewContext(code, { module, exports: module.exports, Date: FixedDate, Number, Error, Object, Math })
  return module.exports.checkedMonth as (month?: string) => string
}

/** Public-detail sanitization is business/presentation logic, NOT an IO mock.
 * Execute its exact declarations plus its exact pure dependencies in a VM. */
function purePublicDetailReader() {
  const source = [
    pureDeclarations('lib/rentabilidad/presentation.ts', ['compactReportPresentation']),
    pureDeclarations('lib/rentabilidad/detail-cache.ts', ['DETAIL_CACHE_MAX_BYTES', 'PUBLIC_REPORT_FIELDS',
      'PUBLIC_ROOTS', 'PERSON_ID', 'PRIVATE_KEY', 'DANGEROUS_KEY', 'OMIT', 'project',
      'assertPublicDetailReport', 'projectPublicDetailReport']),
    pureDeclarations('lib/rentabilidad/detail-cache-live.ts', ['publicDetailLivePresentation']),
  ].join('\n')
  const module = { exports: {} as any }
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
  vm.runInNewContext(code, { module, exports: module.exports, Object, Array, JSON, Number, Symbol, Set, Buffer, Error })
  return module.exports.publicDetailLivePresentation as (live: any) => any
}

function navigationIo() {
  return {
    redirect(path: string): never { throw Object.assign(new Error(`REDIRECT:${path}`), { code: 'REDIRECT', path }) },
    notFound(): never { throw Object.assign(new Error('NOT_FOUND'), { code: 'NOT_FOUND' }) },
  }
}
const ownerPrincipal = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] as string[] }
const employeePrincipal = { id: 904, activo: true, rol: 'GERENTE', roles: [] as string[] }
const durableTotal = { id: 'TOTAL', income: 200, cost: 80, knownCost: 60, estimatedCost: 20,
  margin: 120, marginPct: 60.123456, afterPersonal: 101, status: 'ESTIMADO', provisional: true }
function durableFixture(revision = '7', percentage = 60.123456) {
  return { publicationStatus: { servedRevision: revision, currentRevision: revision, sourceHash: `synthetic-${revision}`, pending: false },
    payload: { period: '2026-11', revision, selected: { month: '2026-11', total: { ...durableTotal, marginPct: percentage },
      blocks: [{ id: 'SYNTHETIC_PRODUCT', marginPct: 1, income: 100, cost: 99 }] },
      ytd: { total: { ...durableTotal, marginPct: 25 } } } }
}
const crmFixture = {
  kpis: { leadsAbiertos: 4, leadsSinContactar: 2, reunionesSemana: 1, ganadosMes: 1,
    ganadosImporte: 55, ponderado: 55, clientesActivos: 9999, clientesConFicha: 9999, tareasVencidas: 1 },
  reunionesHoy: [{ id: 'fake-meeting', hora: '09:30', quien: 'Cliente sintético', que: 'Reunión guardada', contactoId: 'fake-contact' }],
  tareas: [{ id: 'fake-task', grupo: 'HOY', titulo: 'Tarea sintética', detalle: 'Ficha sintética', contactoId: 'fake-contact' }],
  pipelines: [{ id: 'fake-pipe', nombre: 'Pipeline sintético', total: 1, etapas: [{ nombre: 'Propuesta', n: 1 }], valor: 123, ganados: 1 }],
  base: { empresas: 9999, particulares: 9999, partners: 9999 }, brevoListasIO: 9999,
}
type DashboardOptions = {
  staging?: boolean; principal?: any; selectedPrincipal?: any; impersonation?: boolean;
  authGate?: ReturnType<typeof deferred<any>>; liveGate?: ReturnType<typeof deferred<any>>;
  directoryGate?: ReturnType<typeof deferred<any>>; permissionGate?: ReturnType<typeof deferred<any>>;
  adoptionGate?: ReturnType<typeof deferred<any>>; profileGate?: ReturnType<typeof deferred<any>>;
  readerGate?: ReturnType<typeof deferred<void>>; permissionFailure?: boolean;
  sourceFailure?: boolean; nativeDenied?: boolean; durableMissing?: boolean;
}
function dashboardHarness(kind: 'base' | 'proposed', options: DashboardOptions = {}) {
  const trace: any[] = [], entered = deferred<void>()
  const principal = options.principal === undefined ? clone(ownerPrincipal) : options.principal
  const selectedPrincipal = options.selectedPrincipal === undefined ? clone(employeePrincipal) : options.selectedPrincipal
  const session: any = { user: { id: String(principal?.id ?? 3), name: 'Usuario sintético', userType: 'admin' },
    ...(options.impersonation ? { impersonation: { actorId: 3 } } : {}) }
  const state = { durable: durableFixture(), clients: { total: 22, empresas: 11, particulares: 11 } }
  async function dataReader(name: string, args: any[], value: () => any) {
    trace.push([name, ...normalize(args)])
    if (!entered.settled) entered.resolve()
    if (options.readerGate) await options.readerGate.promise
    if (options.sourceFailure) throw new Error(`SYNTHETIC_SOURCE_FAILURE:${name}`)
    return value()
  }
  const directory = [{ id: 904, nombre: 'Persona sintética', rol: 'GERENTE', roles: [], perfilAsignado: 'Gerente', permisos: [] }]
  const prisma: any = {
    usuarioAdmin: {
      async findUnique(input: any) {
        const { id } = input.where
        if (input.select.id) {
          trace.push(['live-principal', id, input])
          if (id === Number(session.user.id) && options.liveGate) return options.liveGate.promise
          return id === Number(session.user.id) ? principal : selectedPrincipal
        }
        if (input.select.permisosArea4Vivos) {
          trace.push(['adoption', id, input])
          return options.adoptionGate ? options.adoptionGate.promise : { permisosArea4Vivos: true }
        }
        if (input.select.perfilAsignado) {
          trace.push(['profile', id, input])
          return options.profileGate ? options.profileGate.promise : { perfilAsignado: id === 3 ? null : 'Gerente' }
        }
        throw new Error(`UNEXPECTED_USER_QUERY:${JSON.stringify(input)}`)
      },
      async findMany(input: any) { trace.push(['directory', input]); return options.directoryGate ? options.directoryGate.promise : clone(directory) },
    },
    permisoUsuario: { async findMany(input: any) {
      trace.push(['permissions', input])
      if (options.permissionFailure) throw new Error('SYNTHETIC_PERMISSION_IO_FAILURE')
      if (options.permissionGate) return options.permissionGate.promise
      return ['admin', 'admin.facturacion', 'admin.finanzas', 'admin.clientes', 'admin.contratos', 'admin.tarifas',
        'admin.crm', 'admin.crm.contactos', 'admin.crm.pipelines', 'admin.leads'].map(codigo =>
        ({ area: { codigo }, lectura: true, escritura: false, confirmar: false, exportar: false }))
    } },
    tarifa: { count: (input: any) => dataReader('tarifas', [input], () => 44) },
    $queryRaw: (strings: TemplateStringsArray, ...values: any[]) => {
      const query = strings.join('?').replace(/\s+/g, ' ').trim()
      assert.match(query, /LIMIT 1$/)
      if (query.includes('FROM clientes_web')) return dataReader('clients', [query, values], () => [clone(state.clients)])
      if (query.includes('FROM contratos_servicio')) return dataReader('contracts', [query, values], () => [{ total: 33 }])
      throw new Error(`UNEXPECTED_RAW_QUERY:${query}`)
    },
    async $transaction(callback: any, settings: any) {
      trace.push(['finance-transaction', settings])
      assert.deepEqual(normalize(settings), { isolationLevel: 'RepeatableRead', timeout: 60000, maxWait: 10000 })
      return callback(prisma)
    },
  }
  let loader: ReturnType<typeof createVm>
  const io: Record<string, any> = {
    'next/navigation': navigationIo(),
    'next/server': { NextResponse: { json: (value: any, init: any) => ({ value, init }) } },
    'next-auth': { getServerSession: async () => { throw new Error('UNEXPECTED_SESSION_IO') } },
    'lib/auth.ts': { authOptions: {} },
    'lib/prisma.ts': jsModule(prisma),
    'lib/middleware/auth.ts': { requireAuth: async (kind: string) => {
      assert.equal(kind, 'admin'); trace.push(['auth', kind]); return options.authGate ? options.authGate.promise : session
    } },
    'lib/area4/surface-access.ts': { readArea4SurfacePermissionSeedWithFallback: async (_db: any, id: number) => { trace.push(['surface-seed', id]); return [] } },
    'lib/api-admin-area-read.ts': { checkAdminAreaRead: async (code: string, fallback: any[], nativeSession: any) => {
      assert.equal(nativeSession, session); trace.push(['native-finance-guard', code, fallback]); return options.nativeDenied ? { denied: true } : null
    } },
    'lib/permisos.ts': { verificarPermisoServer: async (id: number, code: string, role: string) => {
      trace.push(['selected-finance-guard', id, code, role]); return { lectura: !options.nativeDenied }
    } },
    'lib/finanzas/finance-runtime-safety.ts': { assertFinanceRuntimeReady: async (tx: any) => { assert.equal(tx, prisma); trace.push(['finance-ready']) } },
    'lib/finanzas/bank-invoicing-db.ts': { readBankInvoicingPopulation: async (tx: any, input: any) => {
      assert.equal(tx, prisma); assert.equal(input.enabled, true)
      return dataReader('finance-population', [], () => loader.load('lib/finanzas/bank-invoicing-core.ts').calculateBankInvoicing({
        invoices: [{ id: 'fake-current', sourceTotalText: '100.00', b2Economic: true, numFactura: null,
          cliente: null, fechaVencimientoISO: null, facturaISPId: null, fechaISO: '2026-11-10' }],
      }))
    } },
    'lib/area1-crm-resumen.ts': { cargarResumenCrm: (vista: any, now: Date) => {
      assert.equal(now.toISOString(), FIXED_NOW)
      assert.equal(vista.alcance, 'MIO')
      for (const key of ['avisosMargen', 'importesMargen', 'consentimiento', 'limpieza', 'importarIsp', 'vinculosIsp', 'pipelinesPorComercial', 'verComo']) assert.equal(vista.puede[key], false)
      return dataReader('crm', [vista, now.toISOString()], () => clone(crmFixture))
    } },
    'lib/area4/dashboard-decisions.ts': { readDashboardDecisions: (id: number, now: Date, canRead: any) => {
      assert.equal(id, 3); assert.equal(now.toISOString(), FIXED_NOW)
      assert.equal(canRead('facturacion', '/admin/facturacion'), true)
      return dataReader('decisions', [id, now.toISOString()], () => [{ badge: '1', title: 'Decisión sintética', detail: 'Fuente retenida', href: '/admin/facturacion', action: 'Revisar' }])
    } },
    'lib/rentabilidad/auth.ts': { requireRentabilidadAdmin: async () => {
      trace.push(['rentabilidad-live-auth'])
      return { userId: 3, session: { user: session.user }, principal: clone(ownerPrincipal) }
    } },
    'lib/rentabilidad/durable-runtime-read.ts': { readDurableRuntimePresentation: (period: string, view: string) =>
      dataReader('durable', [period, view], () => options.durableMissing ? null : clone(state.durable)) },
    'components/admin/DashboardClient.tsx': clientFixture('DashboardClient'),
    'components/admin/estado-panel/DashboardStatusClient.tsx': clientFixture('DashboardStatusClient'),
  }
  loader = createVm(kind, io, { AREA4_OWNER_USER_ID: '3', VERCEL_ENV: options.staging === false ? 'production' : 'preview', VERCEL_GIT_COMMIT_REF: 'staging' }, trace)
  return { loader, trace, entered, state, session,
    page: (params: any = Promise.resolve({})) => loader.load('app/admin/page.tsx').default({ searchParams: params }),
    server: () => loader.load('lib/area4/dashboard-server.ts'),
    assertClosed: () => loader.assertClosed() }
}

function readerCalls(trace: any[]) {
  return trace.filter(([name]) => ['finance-population', 'clients', 'contracts', 'tarifas', 'crm', 'decisions', 'durable'].includes(name))
}
function assertNoReader(trace: any[]) { assert.deepEqual(readerCalls(trace), []) }
function finalComponent(element: any): { component: string; props: any } {
  assert.ok(element && React.isValidElement(element), 'must return a real JSX element, not swallowed error/undefined')
  assert.notEqual(element.type, React.Suspense, 'this helper requires the final full component')
  return { component: element.type.name, props: normalize(element.props) }
}

// The BASE declarations are below: node:test callbacks run after module evaluation.
test('BASE109fea exact literal bytes are pinned; only the THREE final fresh proposal paths are used', () => {
  for (const [path, expected] of Object.entries(PIN)) assert.equal(createHash('sha256').update(BASE[path as keyof typeof BASE]).digest('hex'), expected, path)
  assert.equal(PROPOSAL_FILES.length, 3)
  for (const path of PROPOSAL_FILES) assert.ok(readFileSync(PROPOSAL_PATHS[path], 'utf8').length > 0, `sourcepathvalue:${PROPOSAL_PATHS[path]}`)
})

test('dashboard Stage: real source/model readers retained; own fallback reaches SSR before their explicit release', async t => {
  const gate = deferred<void>(), h = dashboardHarness('proposed', { readerGate: gate })
  const page = await h.page()
  assert.equal(page.type, React.Suspense)
  assertNoReader(h.trace)
  const stream = streamRoot(Promise.resolve(page), t)
  await h.entered.promise
  const shell = await stream.fallback.promise
  assert.match(shell, /Cargando el panel/)
  assert.match(shell, /aria-busy="true"/)
  assert.equal(gate.settled, false)
  assert.equal(stream.done.settled, false)
  assert.doesNotMatch(shell, /data-r2-client|Cliente sintético|60\.123456/)
  gate.resolve()
  const full = await stream.done.promise
  assert.match(full, /data-r2-client="DashboardStatusClient"/)
  assert.deepEqual(stream.errors, [])
  assert.ok(readerCalls(h.trace).length > 0, 'real native readers actually ran')
  h.assertClosed()
})

test('dashboard BASE/control: the same retained reader prevents any shell until the full original page resolves', async t => {
  const gate = deferred<void>(), h = dashboardHarness('base', { readerGate: gate })
  const stream = streamRoot(h.page(), t)
  await h.entered.promise; await checkpoint()
  assert.equal(stream.shellReady, false); assert.equal(stream.firstChunk.settled, false)
  gate.resolve()
  const full = await stream.done.promise
  assert.doesNotMatch(full, /Cargando el panel/)
  assert.match(full, /data-r2-client="DashboardStatusClient"/)
  assert.deepEqual(stream.errors, []); h.assertClosed()
})

for (const blocked of ['auth', 'searchParams', 'live', 'directory', 'permissions', 'adoption', 'profile'] as const) {
  test(`dashboard Stage: pending ${blocked} cannot emit a shell or start model/data IO`, async t => {
    const gate = deferred<any>(), options: DashboardOptions = {}
    if (blocked === 'auth') options.authGate = gate
    if (blocked === 'live') options.liveGate = gate
    if (blocked === 'directory') options.directoryGate = gate
    if (blocked === 'permissions') options.permissionGate = gate
    if (blocked === 'adoption') options.adoptionGate = gate
    if (blocked === 'profile') options.profileGate = gate
    const h = dashboardHarness('proposed', options)
    const stream = streamRoot(h.page(blocked === 'searchParams' ? gate.promise : Promise.resolve({})), t)
    await checkpoint()
    assertNoReader(h.trace); assert.equal(stream.shellReady, false); assert.equal(stream.firstChunk.settled, false)
    const reached = { auth: 'auth', searchParams: 'auth', live: 'live-principal', directory: 'directory',
      permissions: 'permissions', adoption: 'adoption', profile: 'profile' }[blocked]
    assert.ok(h.trace.some(([name]) => name === reached), `blocked native frontier actually reached: ${blocked}`)
    if (blocked === 'auth') assert.deepEqual(h.trace, [['auth', 'admin']])
    if (blocked === 'searchParams') assert.deepEqual(h.trace, [['auth', 'admin']])
    gate.resolve(blocked === 'auth' ? h.session : blocked === 'live' ? clone(ownerPrincipal) :
      blocked === 'directory' || blocked === 'permissions' ? [] : blocked === 'adoption' ? { permisosArea4Vivos: true } :
      blocked === 'profile' ? { perfilAsignado: null } : {})
    const full = await stream.done.promise
    assert.match(full, /data-r2-client="DashboardStatusClient"/)
    assert.deepEqual(stream.errors, []); h.assertClosed()
  })
}

test('prepareDashboard returns only request-local canStream/read after all LIVE/context gates; read is fresh on every call', async () => {
  const h = dashboardHarness('proposed'), server = h.server()
  const prepared = await server.prepareDashboardForSession(h.session, new FixedDate())
  assert.deepEqual(Object.keys(prepared).sort(), ['canStream', 'read'])
  assert.equal(prepared.canStream, true); assert.equal(typeof prepared.read, 'function')
  assertNoReader(h.trace)
  for (const required of ['live-principal', 'directory', 'permissions', 'adoption', 'profile']) assert.ok(h.trace.some(([name]) => name === required), required)
  const first = normalize(await prepared.read()), before = readerCalls(h.trace).length
  h.state.clients = { total: 87, empresas: 50, particulares: 37 }
  h.state.durable = durableFixture('8', -12.3456)
  const second = normalize(await prepared.read())
  assert.equal(readerCalls(h.trace).length, before * 2, 'no reader cache or model replay across closure calls')
  assert.equal(first.kpis.find((k: any) => k.id === 'clientes').value, '22')
  assert.equal(second.kpis.find((k: any) => k.id === 'clientes').value, '87')
  assert.match(first.kpis.find((k: any) => k.id === 'facturado-anio').value, /^100\s€$/)
  assert.equal(first.columns.flat().find((b: any) => b.id === 'facturado').state, 'ready')
  assert.equal(first.columns.flat().find((b: any) => b.id === 'facturado').points.at(-1).value, 100)
  assert.equal(first.columns.flat().find((b: any) => b.id === 'margen').points[0].value, 60.123456)
  assert.equal(second.columns.flat().find((b: any) => b.id === 'margen').points[0].value, -12.3456)
  assert.equal(h.trace.filter(([name]) => name === 'rentabilidad-live-auth').length, 2)
  h.assertClosed()
})

for (const scenario of [
  { name: 'owner', options: {}, selector: undefined },
  { name: 'non-Stage owner', options: { staging: false }, selector: undefined },
  { name: 'acting', options: { principal: employeePrincipal, impersonation: true }, selector: undefined },
  { name: 'person-preview', options: {}, selector: '904' },
  { name: 'lost-owner-authority', options: { principal: { ...ownerPrincipal, rol: 'GERENTE' } }, selector: undefined },
  { name: 'nonowner', options: { principal: employeePrincipal }, selector: undefined },
  { name: 'permission IO failure', options: { principal: employeePrincipal, permissionFailure: true }, selector: undefined },
  { name: 'unavailable sources', options: { sourceFailure: true }, selector: undefined },
  { name: 'native finance denied', options: { nativeDenied: true }, selector: undefined },
  { name: 'durable missing', options: { durableMissing: true }, selector: undefined },
] as { name: string; options: DashboardOptions; selector: unknown }[]) {
  test(`dashboard full BASE == proposed compatibility == prepared.read, fixed now: ${scenario.name}`, async () => {
    const base = dashboardHarness('base', scenario.options), candidate = dashboardHarness('proposed', scenario.options), split = dashboardHarness('proposed', scenario.options)
    const oldModel = normalize(await base.server().readDashboardForSession(base.session, new FixedDate(), scenario.selector))
    const newModel = normalize(await candidate.server().readDashboardForSession(candidate.session, new FixedDate(), scenario.selector))
    const prepared = await split.server().prepareDashboardForSession(split.session, new FixedDate(), scenario.selector)
    assertNoReader(split.trace)
    const eligible = !scenario.options.impersonation && scenario.selector === undefined &&
      (scenario.options.principal === undefined || scenario.options.principal?.id === 3 && scenario.options.principal?.rol === 'SUPER_ADMIN')
    assert.equal(prepared.canStream, eligible, 'real principal/context determines eligibility, not Stage or a guessed final model')
    const splitModel = normalize(await prepared.read())
    assert.deepEqual(newModel, oldModel, 'complete model, including all rows/links/points/notices/people')
    assert.deepEqual(splitModel, oldModel)
    assert.deepEqual(normalize(candidate.trace), normalize(base.trace), 'all native calls, guards, paths, args and ordering')
    assert.deepEqual(normalize(split.trace), normalize(base.trace))
    if (scenario.name === 'person-preview') {
      assert.equal(newModel.previewingPerson, true)
      assert.ok(newModel.kpis.every((k: any) => !('href' in k)))
      assert.ok(newModel.columns.flat().every((b: any) => !('href' in b) && (b.rows ?? []).every((r: any) => !('href' in r) && !('action' in r))))
    }
    if (scenario.name === 'unavailable sources') {
      assert.ok(newModel.kpis.every((k: any) => k.value === 'sin dato'), 'source failures are unknown, never fabricated zero')
      assert.ok(newModel.columns.flat().filter((b: any) => b.chart).every((b: any) => b.state === 'unavailable'))
      assert.ok(readerCalls(candidate.trace).length > 0, 'failure scenario is not vacuous')
    }
    if (scenario.name === 'permission IO failure') assertNoReader(candidate.trace)
    base.assertClosed(); candidate.assertClosed(); split.assertClosed()
  })
}

for (const scenario of [
  { name: 'non-Stage', options: { staging: false }, params: {} },
  { name: 'acting', options: { principal: employeePrincipal, impersonation: true }, params: {} },
  { name: 'person-preview', options: {}, params: { dashboardPersona: '904' } },
  { name: 'lost-owner-authority', options: { principal: { ...ownerPrincipal, rol: 'GERENTE' } }, params: {} },
] as { name: string; options: DashboardOptions; params: any }[]) {
  test(`dashboard ${scenario.name}: retained original await, no Suspense, original DashboardClient`, async t => {
    const gate = deferred<void>(), h = dashboardHarness('proposed', { ...scenario.options, readerGate: gate })
    const pagePromise = h.page(Promise.resolve(scenario.params)), stream = streamRoot(pagePromise, t)
    await h.entered.promise; await checkpoint()
    assert.equal(stream.shellReady, false); assert.equal(stream.firstChunk.settled, false)
    gate.resolve()
    const result = finalComponent(await pagePromise)
    assert.equal(result.component, 'DashboardClient')
    const full = await stream.done.promise
    assert.doesNotMatch(full, /Cargando el panel/)
    assert.deepEqual(stream.errors, []); h.assertClosed()
  })
}

for (const [name, options, selector, path] of [
  ['inactive LIVE', { principal: { ...ownerPrincipal, activo: false } }, undefined, '/login'],
  ['missing LIVE', { principal: null }, undefined, '/login'],
  ['invalid selector string', {}, 'invalid', '/admin'],
  ['invalid selector array', {}, ['904'], '/admin'],
  ['nonowner selector', { principal: employeePrincipal }, '904', '/admin'],
  ['acting selector', { principal: employeePrincipal, impersonation: true }, '904', '/admin'],
  ['missing person', {}, '905', '/admin'],
  ['selected LIVE lost', { selectedPrincipal: { ...employeePrincipal, activo: false } }, '904', '/admin'],
  ['selected became SUPER_ADMIN', { selectedPrincipal: { ...employeePrincipal, rol: 'SUPER_ADMIN' } }, '904', '/admin'],
] as [string, DashboardOptions, unknown, string][]) {
  test(`dashboard ${name}: redirect is before any fallback/model reader, BASE and future alike`, async () => {
    for (const kind of ['base', 'proposed'] as const) {
      const h = dashboardHarness(kind, options)
      await assert.rejects(h.page(Promise.resolve({ dashboardPersona: selector })), (error: any) => error.code === 'REDIRECT' && error.path === path)
      assertNoReader(h.trace)
      if (name.includes('invalid selector') || name === 'nonowner selector' || name === 'acting selector') assert.equal(h.trace.some(([event]) => event === 'directory'), false)
      h.assertClosed()
    }
  })
}

test('five exact original M3 final gates are retained inside DashboardReady; full truth table is fail-closed', () => {
  const getCondition = (source: string) => {
    const ast = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const conditions: string[] = []
    const walk = (node: any) => {
      if (ts.isIfStatement(node) && node.expression.getText(ast).includes('model.owner')) conditions.push(node.expression.getText(ast))
      ts.forEachChild(node, walk)
    }
    walk(ast); assert.equal(conditions.length, 1); return conditions[0]
  }
  const original = getCondition(BASE['app/admin/page.tsx'])
  const future = getCondition(readFileSync(join(PROPOSED, 'app/admin/page.tsx'), 'utf8'))
  assert.equal(future, original)
  for (let bits = 0; bits < 32; bits++) {
    const flags = Array.from({ length: 5 }, (_, index) => Boolean(bits & (1 << index)))
    const model = { owner: flags[1], role: flags[2] ? 'superadmin' : 'gerente', acting: !flags[3], previewingPerson: !flags[4] }
    const result = vm.runInNewContext(`Boolean(${future})`, { model, Boolean, panelStatusStagingEnabled: () => flags[0] })
    assert.equal(result, flags.every(Boolean), `gate vector ${bits}`)
  }
})

// ----- Rentabilidad: same complete client props and ordered native-reader traces -----
type RentOptions = {
  params?: any; env?: Record<string, string | undefined>; userId?: number;
  cacheEnv?: string | null; durable?: any; fast?: any; cached?: any; report?: any;
  authGate?: ReturnType<typeof deferred<any>>; readerGate?: ReturnType<typeof deferred<void>>;
  fail?: string;
}
const completeReport = {
  period: '2025-10', mode: 'real', products: [{ id: 'CUSTOM', income: null, cost: 0, estimatedCost: 7 }],
  contracts: [{ id: 'synthetic-contract', client: 'synthetic-client', amount: null }],
  runs: [], totals: { income: null, cost: 0, marginPct: null },
  unknownFieldRetained: { revision: 'synthetic-r9', nested: [null, 0, 'kept'] },
}
function rentHarness(kind: 'base' | 'proposed', options: RentOptions = {}) {
  const trace: any[] = [], entered = deferred<void>()
  const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', ...options.env }
  const checkedMonth = pureMonthReader()
  const publicDetailLivePresentation = purePublicDetailReader()
  const costReview = { enabled: true, revision: 'cost-synthetic', rows: [{ id: 'cost-row', cost: null }] }
  async function read(name: string, args: any[], result: () => any) {
    trace.push([name, ...normalize(args)])
    if (!entered.settled) entered.resolve()
    if (options.readerGate) await options.readerGate.promise
    if (options.fail === name) throw Object.assign(new Error(`SYNTHETIC_IO_FAILURE:${name}`), { code: `SYNTHETIC_IO_FAILURE:${name}` })
    return clone(result())
  }
  function transform(name: string, report: any) {
    return read(name, [report], () => ({ ...report, r2NativeOrder: [...(report.r2NativeOrder ?? []), name],
      [name]: { native: true, value: null, preservedZero: 0 } }))
  }
  const io: Record<string, any> = {
    'next/navigation': navigationIo(),
    'lib/rentabilidad/auth.ts': { requireRentabilidadPage: async () => {
      trace.push(['auth']); return options.authGate ? options.authGate.promise : { userId: options.userId ?? 3 }
    } },
    'lib/rentabilidad/report.ts': {
      checkedMonth: (month?: string) => { const result = checkedMonth(month); trace.push(['checkedMonth', month ?? null, result]); return result },
      getRentabilidadReport: (month: any, mode: string) => read('legacy-report', [month ?? null, mode], () => options.report ?? completeReport),
    },
    'lib/rentabilidad/cost-review.ts': { getStagingCostReview: () => read('cost-review', [], () => costReview) },
    'lib/rentabilidad/published-period-read.ts': { readPublishedPeriodSummaryWithStatus: (year: string) => read('published', [year], () => ({
      summary: { year, totals: { income: null, cost: 0 }, months: [{ month: `${year}-01`, revision: 'published-r4' }], preserved: [null, 0, 'published'] },
      publicationStatus: { pending: false, servedRevision: '4', currentRevision: '4', sourceHash: 'published-hash' },
    })) },
    'lib/rentabilidad/durable-runtime-read.ts': { readDurableRuntimePresentation: (period: string, view: string) =>
      read('durable', [period, view], () => options.durable === undefined ? { ...durableFixture(), payload: { ...durableFixture().payload, period } } : options.durable) },
    'lib/rentabilidad/fast-summary-store.ts': { readFastSummary: (period: string) => read('fast', [period], () => options.fast ?? null) },
    'lib/rentabilidad/detail-cache-store.ts': {
      detailCacheEnvironment: () => { trace.push(['cache-environment', options.cacheEnv ?? null]); return options.cacheEnv ?? null },
      readDetailCache: (period: string, mode: string) => read('detail-cache', [period, mode], () => options.cached ?? null),
    },
    'lib/rentabilidad/detail-cache-live.ts': {
      readDetailLivePresentation: () => read('detail-live', [], () => ({ readOnly: false,
        runs: [{ id: 'live-run', status: 'ready', retainedNull: null, retainedZero: 0, rawOcr: 'private-fixture-never-public' }],
        syncStatus: { scheduler: { provider: 'MANUAL_ONLY' } },
        ruleHistory: [{ key: 'live-rule', version: 2, secret: 'private-fixture-never-public' }],
        externalCostHistory: [], resolvedExceptions: [],
      })),
      publicDetailLivePresentation: (live: any) => { trace.push(['detail-public', live]); return publicDetailLivePresentation(live) },
    },
    'lib/rentabilidad/reconciliation-report.ts': { readReconciliationReport: (report: any) => transform('reconciliation', report) },
    'lib/rentabilidad/red-cost-presentation-reader.ts': { readRedCostPresentation: (report: any) => transform('red-cost', report) },
    'lib/rentabilidad/annual-services-store.ts': { readAnnualServicesRuntime: (report: any) => transform('annual-services', report) },
    'app/admin/rentabilidad/RentabilidadClient.tsx': clientFixture('RentabilidadClient'),
    'app/admin/rentabilidad/FastSummaryClient.tsx': clientFixture('FastSummaryClient'),
    'app/admin/rentabilidad/PublishedPeriodClient.tsx': clientFixture('PublishedPeriodClient'),
  }
  const loader = createVm(kind, io, env, trace)
  return { loader, trace, entered, costReview,
    page: (params: any = Promise.resolve(options.params ?? {})) => loader.load('app/admin/rentabilidad/page.tsx').default({ searchParams: params }),
    assertClosed: () => loader.assertClosed() }
}
function rentReaderNames(trace: any[]) {
  return trace.filter(([name]) => ['auth', 'published', 'cost-review', 'durable', 'fast', 'detail-cache', 'detail-live', 'detail-public',
    'legacy-report', 'reconciliation', 'red-cost', 'annual-services'].includes(name)).map(([name]) => name)
}
async function outcome(fn: () => Promise<any>) {
  try { return { ok: true as const, value: finalComponent(await fn()) } }
  catch (error: any) {
    // This is an asserted outcome, not a pass-on-error helper. Every caller checks
    // the exact successful component or exact expected error code AND traces.
    return { ok: false as const, error: { name: error.name, message: error.message, code: error.code, status: error.status } }
  }
}
const fastFixture = { period: '2025-10', revision: 'fast-r2', selected: { total: { income: null, cost: 0 } }, unknown: [null, 0, 'fast'] }
const reportWithCatalog = { ...completeReport, productCatalog: [{ id: 'OWN_CATALOG', label: 'Catálogo intacto' }], syncStatus: { state: 'kept-original' } }
const rentCases: { name: string; options: RentOptions; component?: string; error?: string; readers: string[] }[] = [
  { name: 'published valid', options: { params: { period: '2026' } }, component: 'PublishedPeriodClient', readers: ['auth', 'published'] },
  { name: 'published valid singleton array', options: { params: { period: ['2025'] } }, component: 'PublishedPeriodClient', readers: ['auth', 'published'] },
  ...[
    ['invalid year', { period: '2026-11' }], ['duplicate array', { period: ['2025', '2026'] }],
    ['empty array', { period: [] }], ['empty string', { period: '' }],
    ['mixed month', { period: '2026', month: '2026-11' }], ['mixed mode', { period: '2026', mode: 'contratado' }],
    ['unexpected key', { period: '2026', unknown: 'x' }],
  ].map(([name, params]) => ({ name: `published ${name}`, options: { params }, error: 'NOT_FOUND', readers: ['auth'] })),
  { name: 'durable2026 STAGING hit', options: { params: { month: '2026-11' }, cacheEnv: 'STAGING' }, component: 'FastSummaryClient', readers: ['auth', 'cost-review', 'durable'] },
  { name: 'durable2026 alternate cache env hit', options: { params: { month: '2026-11' }, cacheEnv: 'PRODUCTION' }, component: 'FastSummaryClient', readers: ['auth', 'cost-review', 'durable'] },
  { name: 'durable2026 miss503', options: { params: { month: '2026-11' }, cacheEnv: 'STAGING', durable: null }, error: 'RUNTIME_PRESENTATION_MISSING', readers: ['auth', 'cost-review', 'durable'] },
  { name: 'fast-summary hit no cache', options: { params: { month: '2025-10' }, fast: fastFixture }, component: 'FastSummaryClient', readers: ['auth', 'cost-review', 'fast'] },
  { name: 'fast-summary STAGING hit', options: { params: { month: '2025-10' }, cacheEnv: 'STAGING', fast: fastFixture }, component: 'FastSummaryClient', readers: ['auth', 'cost-review', 'fast'] },
  { name: 'STAGING detail hit no rebuild', options: { params: { month: '2025-10' }, cacheEnv: 'STAGING', cached: { report: completeReport, revision: 'sealed-r8' } }, component: 'RentabilidadClient', readers: ['auth', 'cost-review', 'fast', 'detail-cache', 'detail-live', 'detail-public', 'reconciliation', 'red-cost', 'annual-services'] },
  { name: 'STAGING detail with own catalog', options: { params: { month: '2025-10' }, cacheEnv: 'STAGING', cached: { report: reportWithCatalog } }, component: 'RentabilidadClient', readers: ['auth', 'cost-review', 'fast', 'detail-cache', 'detail-live', 'detail-public', 'reconciliation', 'red-cost', 'annual-services'] },
  { name: 'STAGING detail miss503 no rebuild', options: { params: { month: '2025-10' }, cacheEnv: 'STAGING' }, error: 'RECONCILIATION_SEALED_BASE_MISSING', readers: ['auth', 'cost-review', 'fast', 'detail-cache'] },
  { name: 'legacy real', options: { params: { month: '2025-10' } }, component: 'RentabilidadClient', readers: ['auth', 'cost-review', 'fast', 'legacy-report', 'reconciliation', 'red-cost', 'annual-services'] },
  { name: 'legacy preserves catalog and sync status', options: { params: { month: '2025-10' }, report: reportWithCatalog }, component: 'RentabilidadClient', readers: ['auth', 'cost-review', 'fast', 'legacy-report', 'reconciliation', 'red-cost', 'annual-services'] },
  { name: 'contratado bypasses caches', options: { params: { month: '2026-11', mode: 'contratado' }, cacheEnv: 'STAGING' }, component: 'RentabilidadClient', readers: ['auth', 'cost-review', 'legacy-report', 'reconciliation', 'red-cost', 'annual-services'] },
  { name: 'invalid month ignored original default', options: { params: { month: '2026-13' }, fast: fastFixture }, component: 'FastSummaryClient', readers: ['auth', 'cost-review', 'fast'] },
  { name: 'array month/mode original normalization', options: { params: { month: ['2026-11'], mode: ['contratado'] }, fast: fastFixture }, component: 'FastSummaryClient', readers: ['auth', 'cost-review', 'fast'] },
  { name: 'missing month fixed original fallback', options: { params: {}, fast: fastFixture }, component: 'FastSummaryClient', readers: ['auth', 'cost-review', 'fast'] },
]

for (const scenario of rentCases) {
  test(`rentabilidad FULL props + complete ordered traces BASE == future: ${scenario.name}`, async () => {
    // Production-like VM only: no parent/global process.env changes. This reaches
    // the actual page-local future reader closure and full component, no Suspense.
    const options = { ...scenario.options, env: { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' } }
    const base = rentHarness('base', options), future = rentHarness('proposed', options)
    const old = await outcome(base.page), next = await outcome(future.page)
    assert.deepEqual(next, old, 'component identity + EVERY public prop or exact error')
    assert.deepEqual(future.trace, base.trace, 'reader args/order, transforms, environment probes and telemetry unchanged')
    assert.deepEqual(rentReaderNames(future.trace), scenario.readers)
    if (scenario.error) {
      assert.equal(next.ok, false)
      if (!next.ok) {
        assert.equal(next.error.code, scenario.error)
        if (scenario.error !== 'NOT_FOUND') { assert.equal(next.error.name, 'RentabilidadError'); assert.equal(next.error.status, 503) }
      }
    } else {
      assert.equal(next.ok, true)
      if (next.ok) {
        assert.equal(next.value.component, scenario.component)
        if (scenario.component === 'RentabilidadClient') {
          assert.deepEqual(next.value.props.initialReport.r2NativeOrder, ['reconciliation', 'red-cost', 'annual-services'])
          assert.deepEqual(next.value.props.initialReport.unknownFieldRetained, completeReport.unknownFieldRetained)
          assert.equal(next.value.props.initialReport.totals.income, null)
          assert.equal(next.value.props.initialReport.totals.cost, 0)
          assert.deepEqual(next.value.props.costReview, future.costReview)
          assert.doesNotMatch(JSON.stringify(next.value.props), /private-fixture-never-public/)
        }
        if (scenario.name.includes('fast-summary')) assert.equal('publicationReadOnly' in next.value.props, false, 'original fast branch must not gain a publication prop')
      }
    }
    if (scenario.name.includes('no rebuild')) assert.equal(future.trace.some(([name]) => name === 'legacy-report'), false)
    base.assertClosed(); future.assertClosed()
  })
}

for (const branch of [
  { name: 'published', params: { period: '2026' }, cacheEnv: undefined },
  { name: 'durable', params: { month: '2026-11' }, cacheEnv: 'STAGING' },
]) {
  for (const fixture of [
    { userId: 3, env: {}, expected: false }, { userId: 904, env: {}, expected: true },
    { userId: 3, env: { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, expected: true },
    { userId: 3, env: { IO_PRODUCTION_READ_ONLY: '1' }, expected: true },
    { userId: 3, env: { FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0' }, expected: false },
    { userId: 3, env: { FINANCE_DEPLOYMENT_READ_ONLY: 'true', IO_PRODUCTION_READ_ONLY: 'true' }, expected: false },
  ]) {
    test(`publicationReadOnly exact original flags/user: ${branch.name} ${JSON.stringify(fixture)}`, async () => {
      const options: RentOptions = { ...branch, userId: fixture.userId,
        env: { ...fixture.env, VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' } }
      const base = rentHarness('base', options), future = rentHarness('proposed', options)
      const old = finalComponent(await base.page()), next = finalComponent(await future.page())
      assert.deepEqual(next, old); assert.equal(next.props.publicationReadOnly, fixture.expected)
      assert.deepEqual(future.trace, base.trace); base.assertClosed(); future.assertClosed()
    })
  }
}

for (const branch of [
  { name: 'published', params: { period: '2026' }, cacheEnv: undefined, fast: undefined, cached: undefined, expected: 'PublishedPeriodClient' },
  { name: 'durable2026', params: { month: '2026-11' }, cacheEnv: 'STAGING', fast: undefined, cached: undefined, expected: 'FastSummaryClient' },
  { name: 'fast', params: { month: '2025-10' }, cacheEnv: undefined, fast: fastFixture, cached: undefined, expected: 'FastSummaryClient' },
  { name: 'STAGING detail', params: { month: '2025-10' }, cacheEnv: 'STAGING', fast: undefined, cached: { report: completeReport }, expected: 'RentabilidadClient' },
  { name: 'legacy', params: { month: '2025-10' }, cacheEnv: undefined, fast: undefined, cached: undefined, expected: 'RentabilidadClient' },
  { name: 'contratado', params: { month: '2026-11', mode: 'contratado' }, cacheEnv: 'STAGING', fast: undefined, cached: undefined, expected: 'RentabilidadClient' },
]) {
  test(`rentabilidad Stage ${branch.name}: own fallback before retained report IO, same FULL props/traces after release`, async t => {
    const gate = deferred<void>(), future = rentHarness('proposed', { ...branch, readerGate: gate })
    const page = await future.page()
    assert.equal(page.type, React.Suspense)
    assert.deepEqual(future.trace, [['auth']], 'page-local reader closure is deferred until the real boundary renders')
    const stream = streamRoot(Promise.resolve(page), t)
    await future.entered.promise
    const shell = await stream.fallback.promise
    assert.match(shell, /Cargando el informe/); assert.match(shell, /aria-busy="true"/)
    assert.equal(gate.settled, false); assert.equal(stream.done.settled, false)
    assert.doesNotMatch(shell, /data-r2-client|synthetic-r9|60\.123456/)
    gate.resolve()
    const html = await stream.done.promise
    assert.match(html, new RegExp(`data-r2-client="${branch.expected}"`))
    assert.deepEqual(stream.errors, [])
    const base = rentHarness('base', branch), originalElement = await base.page()
    const old = finalComponent(originalElement)
    assert.equal(old.component, branch.expected)
    // Render the FULL BASE component with the same real React DOM fixture, and
    // compare the exact client subtree (not only a marker or subset of props).
    const baseStream = streamRoot(Promise.resolve(originalElement), t)
    const baseHtml = await baseStream.done.promise
    const clientSubtree = (markup: string) => {
      const match = markup.match(/<div data-r2-client="[^"]+">[\s\S]*?<\/div>/)
      assert.ok(match, 'full final client subtree must be present'); return match[0]
    }
    assert.equal(clientSubtree(html), clientSubtree(baseHtml))
    assert.deepEqual(future.trace, base.trace)
    assert.deepEqual(baseStream.errors, []); base.assertClosed(); future.assertClosed()
  })
}

for (const scenario of [
  { name: 'durable2026 miss503', options: { params: { month: '2026-11' }, cacheEnv: 'STAGING', durable: null }, code: 'RUNTIME_PRESENTATION_MISSING', status: 503 },
  { name: 'STAGING sealed miss503', options: { params: { month: '2025-10' }, cacheEnv: 'STAGING' }, code: 'RECONCILIATION_SEALED_BASE_MISSING', status: 503 },
  { name: 'native durable error', options: { params: { month: '2026-11' }, cacheEnv: 'STAGING', fail: 'durable' }, code: 'SYNTHETIC_IO_FAILURE:durable', status: undefined },
] as { name: string; options: RentOptions; code: string; status: number | undefined }[]) {
  test(`rentabilidad Stage ${scenario.name}: fallback can stream but original error remains observable, no rebuild/client/fake zero`, async t => {
    const gate = deferred<void>(), future = rentHarness('proposed', { ...scenario.options, readerGate: gate })
    const page = await future.page()
    assert.equal(page.type, React.Suspense)
    assert.deepEqual(future.trace, [['auth']])
    const stream = streamRoot(Promise.resolve(page), t)
    await future.entered.promise
    const shell = await stream.fallback.promise
    assert.match(shell, /Cargando el informe/)
    assert.equal(gate.settled, false); assert.equal(stream.done.settled, false)
    gate.resolve()
    const html = await stream.done.promise
    assert.doesNotMatch(html, /data-r2-client=/)
    assert.equal(stream.errors.length, 1, 'the exact original 503/native error must not disappear into a fake report')
    const error = stream.errors[0] as any
    assert.equal(error.code, scenario.code); assert.equal(error.status, scenario.status)
    const base = rentHarness('base', scenario.options), old = await outcome(base.page)
    assert.equal(old.ok, false)
    if (!old.ok) assert.deepEqual({ name: error.name, message: error.message, code: error.code, status: error.status }, old.error)
    assert.deepEqual(future.trace, base.trace)
    assert.equal(future.trace.some(([name]) => name === 'legacy-report'), false, 'MISS/error cannot activate legacy scan or rebuild')
    base.assertClosed(); future.assertClosed()
  })
}

for (const blocked of ['auth', 'searchParams'] as const) {
  test(`rentabilidad Stage: pending ${blocked} emits NO shell and starts no content reader`, async t => {
    const gate = deferred<any>(), h = rentHarness('proposed', blocked === 'auth' ? { authGate: gate } : {})
    const stream = streamRoot(h.page(blocked === 'searchParams' ? gate.promise : Promise.resolve({ period: '2026' })), t)
    await checkpoint()
    assert.equal(stream.shellReady, false); assert.equal(stream.firstChunk.settled, false)
    assert.deepEqual(h.trace, [['auth']])
    gate.resolve(blocked === 'auth' ? { userId: 3 } : { period: '2026' })
    const full = await stream.done.promise
    assert.match(full, /data-r2-client="PublishedPeriodClient"/)
    assert.deepEqual(stream.errors, []); h.assertClosed()
  })
}

test('rentabilidad Stage auth denied and invalid period fail before creating any fallback/content reader', async () => {
  const authGate = deferred<any>(), auth = rentHarness('proposed', { authGate })
  const pending = auth.page(Promise.resolve({ period: '2026' }))
  authGate.reject(Object.assign(new Error('SYNTHETIC_AUTH_DENIED'), { code: 'SYNTHETIC_AUTH_DENIED' }))
  await assert.rejects(pending, (error: any) => error.code === 'SYNTHETIC_AUTH_DENIED')
  assert.deepEqual(auth.trace, [['auth']]); auth.assertClosed()
  for (const params of [{ period: 'bad' }, { period: ['2025', '2026'] }, { period: '2026', month: '2026-11' }]) {
    const h = rentHarness('proposed')
    await assert.rejects(h.page(Promise.resolve(params)), (error: any) => error.code === 'NOT_FOUND')
    assert.deepEqual(h.trace, [['auth']]); h.assertClosed()
  }
})

for (const env of [
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' },
  { VERCEL_ENV: 'development', VERCEL_GIT_COMMIT_REF: 'staging' },
  { VERCEL_ENV: undefined, VERCEL_GIT_COMMIT_REF: undefined },
]) {
  test(`rentabilidad non-Stage ${JSON.stringify(env)} awaits retained original full content with NO Suspense`, async t => {
    const gate = deferred<void>(), h = rentHarness('proposed', { env, params: { period: '2026' }, readerGate: gate })
    const page = h.page(), stream = streamRoot(page, t)
    await h.entered.promise; await checkpoint()
    assert.equal(stream.shellReady, false); assert.equal(stream.firstChunk.settled, false)
    gate.resolve()
    assert.equal(finalComponent(await page).component, 'PublishedPeriodClient')
    const html = await stream.done.promise
    assert.doesNotMatch(html, /Cargando el informe/)
    assert.deepEqual(stream.errors, []); h.assertClosed()
  })
}

for (const [name, options, expectedReaders] of [
  ['published', { params: { period: '2026' }, fail: 'published' }, ['auth', 'published']],
  ['cost-review', { params: { month: '2025-10' }, fail: 'cost-review' }, ['auth', 'cost-review']],
  ['durable', { params: { month: '2026-11' }, cacheEnv: 'STAGING', fail: 'durable' }, ['auth', 'cost-review', 'durable']],
  ['fast', { params: { month: '2025-10' }, fail: 'fast' }, ['auth', 'cost-review', 'fast']],
  ['detail-cache', { params: { month: '2025-10' }, cacheEnv: 'STAGING', fail: 'detail-cache' }, ['auth', 'cost-review', 'fast', 'detail-cache']],
  ['detail-live', { params: { month: '2025-10' }, cacheEnv: 'STAGING', cached: { report: completeReport }, fail: 'detail-live' }, ['auth', 'cost-review', 'fast', 'detail-cache', 'detail-live']],
  ['legacy-report', { params: { month: '2025-10' }, fail: 'legacy-report' }, ['auth', 'cost-review', 'fast', 'legacy-report']],
  ['reconciliation', { params: { month: '2025-10' }, fail: 'reconciliation' }, ['auth', 'cost-review', 'fast', 'legacy-report', 'reconciliation']],
  ['red-cost', { params: { month: '2025-10' }, fail: 'red-cost' }, ['auth', 'cost-review', 'fast', 'legacy-report', 'reconciliation', 'red-cost']],
  ['annual-services', { params: { month: '2025-10' }, fail: 'annual-services' }, ['auth', 'cost-review', 'fast', 'legacy-report', 'reconciliation', 'red-cost', 'annual-services']],
] as [string, RentOptions, string[]][]) {
  test(`rentabilidad ${name} native IO failure propagates unchanged; never swallowed, zero-filled or rebuilt`, async () => {
    const config = { ...options, env: { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' } }
    const base = rentHarness('base', config), future = rentHarness('proposed', config)
    const old = await outcome(base.page), next = await outcome(future.page)
    assert.equal(next.ok, false)
    if (!next.ok) assert.equal(next.error.code, `SYNTHETIC_IO_FAILURE:${name}`)
    assert.deepEqual(next, old); assert.deepEqual(future.trace, base.trace)
    assert.deepEqual(rentReaderNames(future.trace), expectedReaders)
    base.assertClosed(); future.assertClosed()
  })
}

// Frozen literal BASE109fea sources are appended below, never regenerated at test runtime.
const BASE = {
  "app/admin/page.tsx": "export const dynamic = 'force-dynamic'\nexport const revalidate = 0\nimport { requireAuth } from '@/lib/middleware/auth'\nimport { readDashboardForSession } from '@/lib/area4/dashboard-server'\nimport DashboardClient from '@/components/admin/DashboardClient'\nimport DashboardStatusClient from '@/components/admin/estado-panel/DashboardStatusClient'\nimport { panelStatusStagingEnabled } from '@/lib/estado-panel/access'\nexport default async function AdminDashboard({ searchParams }: { searchParams: Promise<{ dashboardPersona?: string | string[] }> }) {\n  const session = await requireAuth('admin')\n  const params = await searchParams\n  const model = await readDashboardForSession(session, new Date(), params.dashboardPersona)\n  if (panelStatusStagingEnabled() && model.owner && model.role === 'superadmin' && !model.acting && !model.previewingPerson) {\n    return <DashboardStatusClient model={model} />\n  }\n  return <DashboardClient model={model} />\n}\n",
  "lib/area4/dashboard-server.ts": "import prisma from '@/lib/prisma'\nimport type { Session } from 'next-auth'\nimport { redirect } from 'next/navigation'\nimport { readAdminPermissionsSsrWithFallback } from '@/lib/admin-permissions-ssr'\nimport { hasAccess } from '@/components/admin/sidebar-access-evaluator'\nimport { checkAdminAreaRead } from '@/lib/api-admin-area-read'\nimport { isArea4Owner } from './policy'\nimport { resolveLiveAdminPrincipal, readLiveArea4Adoption } from './live-admin'\nimport { readArea4SurfacePermissionSeedWithFallback } from './surface-access'\nimport { area4SurfaceSeedAllows } from './surface-access-contract'\nimport { dashboardRole, loadDashboardModel, type DashboardFinance, type DashboardReaders } from './dashboard-model'\nimport { AREA4_DRAXTON_TECHNICAL_MENU, area4SectionByKey } from './section-registry'\nimport { protectedPersonReason } from './approved-roles'\nimport { parseDashboardPerson, selectDashboardPerson } from './dashboard-person-preview'\nimport type { DashboardPerson } from './dashboard-contract'\n/** One authenticated SSR response. No persistent caches, HTTP/Graph, sync or writes. */\nexport async function readDashboardForSession(session: Session, now = new Date(), personSelector?: unknown) {\n  const viewerId = Number(session.user.id)\n  const viewer = await resolveLiveAdminPrincipal(prisma, viewerId)\n  if (!viewer) redirect('/login')\n  const acting = Boolean(session.impersonation)\n  const realOwner = !acting && isArea4Owner(viewer)\n  let personId: number | null = null\n  try { personId = parseDashboardPerson(personSelector) } catch { redirect('/admin') }\n  // Rechazar antes de leer el directorio o cualquier dato de la otra persona.\n  if (personId !== null && (!realOwner || acting)) redirect('/admin')\n  const people: DashboardPerson[] = realOwner ? (await prisma.usuarioAdmin.findMany({\n    where: { activo: true }, orderBy: { nombre: 'asc' }, take: 100,\n    select: { id: true, nombre: true, rol: true, roles: true, perfilAsignado: true,\n      permisos: { where: { lectura: true }, select: { area: { select: { codigo: true } } } } },\n  })).filter(p => !protectedPersonReason({ id: p.id, name: p.nombre }, viewerId) && p.rol !== 'SUPER_ADMIN').map(p => ({\n    id: p.id, name: p.nombre,\n    role: dashboardRole({ principal: { ...p, activo: true }, profile: p.perfilAsignado, owner: false },\n      AREA4_DRAXTON_TECHNICAL_MENU.some(m => p.permisos.some(g => g.area.codigo === area4SectionByKey(m.section)?.areaCode))),\n  })) : []\n  let selected: DashboardPerson | null = null\n  try { selected = selectDashboardPerson(realOwner, acting, viewerId, personId, people) } catch { redirect('/admin') }\n  const userId = selected?.id ?? viewerId\n  const principal = selected ? await resolveLiveAdminPrincipal(prisma, userId) : viewer\n  if (!principal || (selected && principal.rol === 'SUPER_ADMIN')) redirect('/admin')\n  const name = selected?.name ?? session.user.name ?? 'Usuario'\n  const owner = realOwner && !selected\n  const previewing = acting || Boolean(selected)\n  const [permissions, adopted, surfaces, profile] = await Promise.all([\n    readAdminPermissionsSsrWithFallback(prisma, userId), readLiveArea4Adoption(prisma, userId),\n    owner ? Promise.resolve([]) : readArea4SurfacePermissionSeedWithFallback(prisma, userId),\n    prisma.usuarioAdmin.findUnique({ where: { id: userId }, select: { perfilAsignado: true } }),\n  ])\n  const canRead = (sectionKey: string, sourcePath: string) => (owner || permissions !== null) && hasAccess({ section: sectionKey, effectiveRole: principal.rol, isSuperAdmin: principal.rol === 'SUPER_ADMIN', isArea4Owner: owner, isViewingAs: false, isViewingAsUser: previewing, viewAsRole: null, userRoles: [...(principal.roles || [])], viewingUser: previewing ? { id: principal.id, nombre: name, email: '', rol: principal.rol, roles: [...(principal.roles || [])] } : null, permisosGranulares: permissions || [], tienePermisosGranulares: adopted || (permissions?.length || 0) > 0, permissionsAdopted: adopted, surfacePermissions: surfaces }) && (owner || area4SurfaceSeedAllows(surfaces, sourcePath))\n  const year = Number(now.toLocaleDateString('en-GB', { year: 'numeric', timeZone: 'Europe/Madrid' }))\n  const monthNumber = Number(now.toLocaleDateString('en-GB', { month: '2-digit', timeZone: 'Europe/Madrid' }))\n  const readers: DashboardReaders = {\n    finance: async (): Promise<DashboardFinance> => {\n      // Native source guard is retained in addition to registry V.\n      if (selected) {\n        const { verificarPermisoServer } = await import('@/lib/permisos')\n        if (!(await verificarPermisoServer(principal.id, 'admin.facturacion', principal.rol)).lectura) throw new Error('DASHBOARD_SOURCE_DENIED')\n      } else if (await checkAdminAreaRead('admin.facturacion', [], session)) throw new Error('DASHBOARD_SOURCE_DENIED')\n      const { assertFinanceRuntimeReady } = await import('@/lib/finanzas/finance-runtime-safety')\n      const { readBankInvoicingPopulation } = await import('@/lib/finanzas/bank-invoicing-db')\n      const { projectDashboardFinance } = await import('./dashboard-native-projection')\n      const result = await prisma.$transaction(async tx => {\n        await assertFinanceRuntimeReady(tx)\n        return readBankInvoicingPopulation(tx, { enabled: true, assertIsolatedStaging: async () => {} })\n      }, { isolationLevel: 'RepeatableRead', timeout: 60000, maxWait: 10000 })\n      const today = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Madrid' }).format(now)\n      return projectDashboardFinance(result, year, monthNumber, today, canRead('conciliacion', '/admin/finanzas/conciliar'))\n    },\n    clients: async () => {\n      const rows = await prisma.$queryRaw<Array<{ total: number; empresas: number; particulares: number }>>`\n        SELECT COUNT(DISTINCT c.id)::int AS total,\n          COUNT(DISTINCT c.id) FILTER (WHERE c.persona_fisica = false)::int AS empresas,\n          COUNT(DISTINCT c.id) FILTER (WHERE c.persona_fisica = true)::int AS particulares\n        FROM clientes_web c INNER JOIN contratos_servicio cs ON cs.cliente_id = c.cliente_id_isp\n        WHERE c.activo = true AND cs.activo = true LIMIT 1`\n      if (rows.length !== 1) throw new Error('DASHBOARD_CLIENTS_UNKNOWN')\n      return rows[0]\n    },\n    contracts: async () => {\n      const [rows, tarifas] = await Promise.all([\n        prisma.$queryRaw<Array<{ total: number }>>`SELECT COUNT(*)::int AS total FROM contratos_servicio WHERE activo = true LIMIT 1`,\n        canRead('tarifas', '/admin/tarifas') ? prisma.tarifa.count({ where: { activa: true } }) : Promise.resolve(null),\n      ])\n      if (rows.length !== 1) throw new Error('DASHBOARD_CONTRACTS_UNKNOWN')\n      return { total: rows[0].total, tarifas }\n    },\n    crm: async () => {\n      const { resolverVista } = await import('@/lib/area1-crm-resumen-vista')\n      const { cargarResumenCrm } = await import('@/lib/area1-crm-resumen')\n      const vista = resolverVista({ id: principal.id, nombre: name, rol: principal.rol, roles: [...(principal.roles || [])] }, { alcance: 'mio', verComo: null })\n      // Summary extras belong to different sources and are not needed here.\n      vista.puede = { ...vista.puede, avisosMargen: false, importesMargen: false, consentimiento: false, limpieza: false, importarIsp: false, vinculosIsp: false, pipelinesPorComercial: false, verComo: false }\n      return cargarResumenCrm(vista, now)\n    },\n    decisions: async () => {\n      if (!owner || acting || selected) throw new Error('DASHBOARD_OWNER_REQUIRED')\n      const { readDashboardDecisions } = await import('./dashboard-decisions')\n      return readDashboardDecisions(viewerId, now, canRead)\n    },\n    rentabilidad: async () => [], // Legacy callback is never consumed by the model.\n    durableRentabilidad: async () => {\n      if (!owner || previewing) throw new Error('DASHBOARD_OWNER_REQUIRED')\n      const { readDashboardRentabilidad } = await import('./dashboard-readers')\n      return readDashboardRentabilidad({ principal, name, profile: profile?.perfilAsignado, owner, acting: previewing, now, canRead })\n    },\n  }\n  const model = await loadDashboardModel({ principal, name, profile: profile?.perfilAsignado, owner, acting, now, canRead }, readers)\n  return { ...model, owner: realOwner, viewerId, previewingPerson: Boolean(selected), people: realOwner ? people : undefined,\n    notice: selected ? `Vista de ${name}, de solo lectura. Usa sus permisos y su ámbito de datos; no cambia el menú, la sesión ni «Actuar como».` : model.notice,\n    kpis: selected ? model.kpis.map(({ href, ...k }) => k) : model.kpis,\n    columns: selected ? model.columns.map(c => c.map(({ href, ...b }) => ({ ...b, rows: b.rows?.map(({ href, action, ...r }) => r) }))) : model.columns,\n  }\n}\n",
  "app/admin/rentabilidad/page.tsx": "import { requireRentabilidadPage } from '@/lib/rentabilidad/auth';\nimport { getRentabilidadReport } from '@/lib/rentabilidad/report';\nimport { INITIAL_PRODUCTS } from '@/lib/rentabilidad/types';\nimport { rentabilidadAutomationStatus } from '@/lib/rentabilidad/status';\nimport RentabilidadClient from './RentabilidadClient';\nimport FastSummaryClient from './FastSummaryClient';\nimport { readFastSummary } from '@/lib/rentabilidad/fast-summary-store';\nimport { checkedMonth } from '@/lib/rentabilidad/report';\nimport { getStagingCostReview } from '@/lib/rentabilidad/cost-review';\nimport { notFound } from 'next/navigation';\nimport { parsePublishedPeriodQuery } from './published-period-query';\nimport PublishedPeriodClient from './PublishedPeriodClient';\nimport { readRedCostPresentation } from '@/lib/rentabilidad/red-cost-presentation-reader';\nimport { readReconciliationReport } from '@/lib/rentabilidad/reconciliation-report';\nimport { readAnnualServicesRuntime } from '@/lib/rentabilidad/annual-services-store';\nimport { detailCacheEnvironment, readDetailCache } from '@/lib/rentabilidad/detail-cache-store';\nimport { readDetailLivePresentation, publicDetailLivePresentation } from '@/lib/rentabilidad/detail-cache-live';\nimport { RentabilidadError } from '@/lib/rentabilidad/types';\nexport const dynamic = 'force-dynamic';\nexport const revalidate = 0;\nexport default async function RentabilidadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {\n  const started = Date.now();\n  const auth = await requireRentabilidadPage();\n  const publicationReadOnly = auth.userId !== 3 || process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1';\n  const accessMs = Date.now() - started;\n  const params = await searchParams;\n  if (params.period !== undefined) {\n    const query = new URLSearchParams();\n    for (const [key, value] of Object.entries(params)) for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);\n    let year: string;\n    try { year = parsePublishedPeriodQuery(query); } catch { notFound(); }\n    const { readPublishedPeriodSummaryWithStatus } = await import('@/lib/rentabilidad/published-period-read');\n    const { summary, publicationStatus } = await readPublishedPeriodSummaryWithStatus(year);\n    return <PublishedPeriodClient initialSummary={summary} publicationStatus={publicationStatus} publicationReadOnly={publicationReadOnly} />;\n  }\n  const costReview = await getStagingCostReview();\n  const month = typeof params.month === 'string' && /^20\\d{2}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;\n  const mode = params.mode === 'contratado' ? 'contratado' : 'real';\n  if (mode === 'real') {\n    const period = checkedMonth(month);\n    if (detailCacheEnvironment() && /^2026-/.test(period)) {\n      const { readDurableRuntimePresentation } = await import('@/lib/rentabilidad/durable-runtime-read');\n      const presentation = await readDurableRuntimePresentation(period, 'summary');\n      if (!presentation) throw new RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503);\n      console.info('[rentabilidad-runtime]', JSON.stringify({ phase: 'ssr-summary-hit', period, accessMs, elapsedMs: Date.now() - started, bytes: Buffer.byteLength(JSON.stringify(presentation.payload)) }));\n      return <FastSummaryClient initialSummary={presentation.payload} publicationStatus={presentation.publicationStatus} publicationReadOnly={publicationReadOnly} costReview={costReview} />;\n    }\n    const summary = await readFastSummary(checkedMonth(month));\n    if (summary) return <FastSummaryClient initialSummary={summary} costReview={costReview} />;\n    // PR25 needs a current sealed base. A MISS cannot become valid by scanning\n    // legacy sources, and GET must never publish/rebuild a missing revision.\n    if (detailCacheEnvironment() === 'STAGING') {\n      const cached = await readDetailCache(checkedMonth(month), 'real');\n      if (!cached) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);\n      const live = publicDetailLivePresentation(await readDetailLivePresentation());\n      const initialReport = { ...cached.report, ...live, productCatalog: cached.report.productCatalog ?? INITIAL_PRODUCTS };\n      return <RentabilidadClient initialReport={await readAnnualServicesRuntime(await readRedCostPresentation(await readReconciliationReport(initialReport)))} costReview={costReview} />;\n    }\n  }\n  const report = await getRentabilidadReport(month, mode);\n  const initialReport = { ...report, productCatalog: report.productCatalog ?? INITIAL_PRODUCTS,\n    syncStatus: report.syncStatus ?? rentabilidadAutomationStatus(report.runs ?? []),\n  };\n  return <RentabilidadClient initialReport={await readAnnualServicesRuntime(await readRedCostPresentation(await readReconciliationReport(initialReport)))} costReview={costReview} />;\n}\n"
} as const
