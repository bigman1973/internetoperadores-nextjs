import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, appendFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { resolve, join, relative } from 'node:path'
import { tmpdir } from 'node:os'
import vm from 'node:vm'
import { Writable } from 'node:stream'

/** WEB11:51:46 — document skeleton/lazy only; no CPU/client derivation or PR65/67
 * history repetition. Actual fresh page/loading/FastSummaryTables/PublishedPeriodClient
 * sources, transpileModule CommonJS and native React DOM streaming. The frozen
 * 214ab481 page oracle is a literal below, never a CI dependency on an external file.
 * Native auth/read IO is doubled; pure month/status/public projection/UI stays real.
 * Dynamic imports record the CommonJS require microtask, NOT real module latency.
 * The explicit control fixture replaces ONLY useState in DeferredSummaryDetails;
 * other components/hooks and all initial SSR use native React. Repeated SSR passes
 * observe render-presence, not client lifecycle effects, Flight or hydration.
 * No SQL, HTTP, endpoint, calculation/cache, browser, environment mutation or timings.
 * Does not import an existing suite, modify PR19 expectations, hashes or baselines.
 */
const REPO = resolve(__dirname, '..')
const DIR = 'app/admin/rentabilidad/'
const PAGE = DIR + 'page.tsx'
const REPORT = 'lib/rentabilidad/report.ts'
const DETAIL = 'lib/rentabilidad/detail-cache-store.ts'
const STRUCTURE = DIR + 'StructureGroupPanel.tsx'
const FAST = DIR + 'FastSummaryClient.tsx'
const projectRequire = createRequire(join(REPO, 'package.json'))
const ts = projectRequire('typescript') as any
const React = projectRequire('react') as any
const jsx = projectRequire('react/jsx-runtime') as any
const { renderToPipeableStream } = projectRequire('react-dom/server') as any
const source = (file: string) => readFileSync(join(REPO, file), 'utf8')
const normalize = (value: any) => JSON.parse(JSON.stringify(value))
const moduleDefault = (value: any) => ({ __esModule: true, default: value })
const NOW = '2026-12-25T10:00:00.000Z'
class FixedDate extends Date {
  constructor(value?: any) { super(value === undefined ? NOW : value) }
  static now() { return Date.parse(NOW) }
}
function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void, reject!: (error: unknown) => void
  let settled = false
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail })
  return { promise, get settled() { return settled },
    resolve(value: T) { settled = true; resolve(value) },
    reject(error: unknown) { settled = true; reject(error) } }
}
const checkpoint = () => new Promise<void>(ok => setImmediate(ok))

// Shared compiled TEST CODE only, never runtime data or request results.
const scripts = new Map<string, vm.Script>()
function compiled(file: string, text: string) {
  const key = file + '\0' + text
  let script = scripts.get(key)
  if (!script) {
    const result = ts.transpileModule(text, { fileName: file, compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    }, reportDiagnostics: true })
    assert.deepEqual((result.diagnostics ?? []).filter((d: any) => d.category === ts.DiagnosticCategory.Error), [], file)
    script = new vm.Script(`(function(require,module,exports){\n${result.outputText}\n})`, { filename: file })
    scripts.set(key, script)
  }
  return script
}
const declarations = new Map<string, string>()
function pure(file: string, names: string[]) {
  const key = file + ':' + names.join(',')
  if (!declarations.has(key)) {
    const ast = ts.createSourceFile(file, source(file), ts.ScriptTarget.Latest, true)
    declarations.set(key, names.map(name => {
      const statement = ast.statements.find((n: any) => n.name?.text === name || n.declarationList?.declarations.some((d: any) => d.name?.text === name))
      assert.ok(statement, `missing real declaration ${file}:${name}`)
      return statement.getText(ast)
    }).join('\n'))
  }
  return declarations.get(key)!
}
function pureReaders() {
  const module = { exports: {} as any }
  const text = [
    pure('lib/rentabilidad/engine.ts', ['shiftMonth']), pure(REPORT, ['MONTH', 'checkedMonth']),
    pure('lib/rentabilidad/presentation.ts', ['compactReportPresentation']),
    pure('lib/rentabilidad/detail-cache.ts', ['DETAIL_CACHE_MAX_BYTES', 'PUBLIC_REPORT_FIELDS', 'PUBLIC_ROOTS', 'PERSON_ID', 'PRIVATE_KEY', 'DANGEROUS_KEY', 'OMIT', 'project', 'assertPublicDetailReport', 'projectPublicDetailReport']),
    pure('lib/rentabilidad/detail-cache-live.ts', ['publicDetailLivePresentation']),
  ].join('\n')
  const ctx = vm.createContext({ Date: FixedDate, Buffer, Object, Array, Number, String, Math, Error, Set, Symbol, JSON })
  compiled('pure-reader-declarations.ts', text).runInContext(ctx)(() => assert.fail('pure reader import'), module, module.exports)
  return module.exports
}

/** Async JSX bridge only; actual page-local server functions still execute.
 * Promise identity is local to a single props object, not a data cache. */
function asyncJsx(react: any, decorate?: (type: any) => any) {
  const adapters = new WeakMap<Function, Function>()
  function adapt(type: any) {
    if (decorate) type = decorate(type)
    if (typeof type !== 'function' || type.constructor.name !== 'AsyncFunction') return type
    let adapter = adapters.get(type)
    if (!adapter) {
      const promises = new WeakMap<object, Promise<any>>()
      adapter = function AsyncServerFixture(props: any) {
        if (props == null) return null // React development stack probe is not a render.
        let promise = promises.get(props)
        if (!promise) { promise = Promise.resolve(type(props)); promises.set(props, promise) }
        return react.use(promise)
      }
      adapters.set(type, adapter)
    }
    return adapter
  }
  return { ...jsx,
    jsx: (type: any, props: any, key?: any) => jsx.jsx(adapt(type), props, key),
    jsxs: (type: any, props: any, key?: any) => jsx.jsxs(adapt(type), props, key) }
}

function streamRoot(promise: Promise<any>, t: TestContext) {
  const shell = deferred<string>(), done = deferred<string>(), chunks: string[] = [], errors: any[] = []
  let ready = false, finished = false
  function Root() { return React.createElement('main', { 'data-document-fixture': true }, React.use(promise)) }
  const destination = new Writable({ write(chunk, _encoding, cb) {
    chunks.push(chunk.toString())
    if (!shell.settled && /Cargando (el informe|el resumen)/.test(chunks.join(''))) shell.resolve(chunks.join(''))
    cb()
  } })
  destination.on('finish', () => { finished = true; done.resolve(chunks.join('')) })
  destination.on('error', error => done.reject(error))
  const pipe = renderToPipeableStream(React.createElement(Root), {
    onShellReady() { ready = true; pipe.pipe(destination) },
    onShellError(error: any) { errors.push(error); done.reject(error) },
    onError(error: any) { errors.push(error) },
  })
  t.after(() => { if (!finished) pipe.abort(); destination.destroy() })
  return { shell, done, chunks, errors, get ready() { return ready } }
}

const PURE_MODULES: Record<string, () => string> = {
  'lib/rentabilidad/isp.ts': () => pure('lib/rentabilidad/isp.ts', ['ISP_ADVANCED_API_BLOCKER', 'ISP_ADVANCED_API_BLOCKER_LABEL', 'httpsUrl', 'configuredExport', 'contractConfiguration', 'ispAvailability']),
}
const PAGE_REAL = [PAGE, DIR + 'published-period-query.ts', 'lib/rentabilidad/types.ts', 'lib/rentabilidad/status.ts', 'lib/rentabilidad/isp.ts']
const UI_REAL = [FAST, DIR + 'PublishedPeriodClient.tsx', STRUCTURE, DIR + 'CompactBusinessSummary.tsx', DIR + 'summary-format.ts', DIR + 'CostReviewPanel.tsx', DIR + 'PeriodModeSelector.tsx', DIR + 'published-period-query.ts', DIR + 'DerivedPublicationNotice.tsx', DIR + 'InvoiceMissingPanel.tsx', DIR + 'error.tsx', DIR + 'loading.tsx', 'components/io-ui/kit.tsx', 'components/io-ui/fonts.ts']

type ImportEvent = { from: string; target: string; phase: string }
function closedLoader(options: { base?: boolean; io?: Record<string, any>; env?: Record<string, string | undefined>; allowed: string[]; react?: any; jsx?: any; extra?: Record<string, any>; trace?: any[] }) {
  const imports: ImportEvent[] = [], violations: string[] = [], cache = new Map<string, any>()
  let phase = 'evaluate'
  const fail = (message: string): never => {
    violations.push(message)
    appendFileSync(join(tmpdir(), 'm2-rentabilidad-document-lazy-violations.log'), message + '\n')
    throw Error(message)
  }
  const io = options.io ?? {}, trace = options.trace ?? []
  const context = vm.createContext({
    Object, Array, Number, Boolean, String, BigInt, Math, JSON, Error, TypeError, Symbol,
    RegExp, Set, Map, WeakMap, WeakSet, Promise, Date: FixedDate, Intl, URL, URLSearchParams,
    Buffer, structuredClone, AbortController,
    process: { env: { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', ...options.env } },
    fetch: () => fail('NETWORK_FORBIDDEN'), setTimeout: () => fail('TIMER_FORBIDDEN'),
    console: { info: (...args: any[]) => trace.push(['console.info', ...args]),
      warn: (...args: any[]) => trace.push(['console.warn', ...args]), error: (...args: any[]) => trace.push(['console.error', ...args]) },
  })
  function canonical(spec: string, from: string) {
    const stem = spec.startsWith('@/') ? spec.slice(2) : relative(REPO, resolve(REPO, from, '..', spec))
    for (const suffix of ['', '.ts', '.tsx']) {
      const candidate = stem + suffix
      if (options.allowed.includes(candidate) || candidate in io || candidate.endsWith('.css')) return candidate
    }
    return fail(`UNEXPECTED_PROJECT_IMPORT:${spec}:from:${from}`)
  }
  function load(file: string): any {
    if (file in io) return io[file]
    if (file.endsWith('.css')) return {}
    if (!options.allowed.includes(file)) return fail(`UNEXPECTED_MODULE:${file}`)
    if (cache.has(file)) return cache.get(file).exports
    const text = options.base && file === PAGE ? ORIGINAL_PAGE_214AB481 : PURE_MODULES[file]?.() ?? source(file)
    const module = { exports: {} as any }; cache.set(file, module)
    const requireModule = (spec: string) => {
      const target = spec.startsWith('@/') || spec.startsWith('.') ? canonical(spec, file) : spec
      imports.push({ from: file, target, phase })
      if (target === 'react') return options.react ?? React
      if (target === 'react/jsx-runtime') return options.jsx ?? asyncJsx(React)
      if (options.extra && target in options.extra) return options.extra[target]
      if (target in io) return io[target]
      if (target === 'zod' || target === 'node:crypto') return projectRequire(target)
      if (target === 'next/font/local') return moduleDefault(() => ({ variable: 'fixture-local-font' }))
      if (target.startsWith('next/') || !spec.startsWith('@/') && !spec.startsWith('.')) return fail(`UNEXPECTED_EXTERNAL_IMPORT:${target}:from:${file}`)
      return load(target)
    }
    compiled(file, text).runInContext(context)(requireModule, module, module.exports)
    return module.exports
  }
  return { load, imports, violations, setPhase(next: string) { phase = next },
    assertClosed() {
      // Independent of ANY production catch; durable/cache error cannot swallow it.
      assert.deepEqual(violations, [], 'unexpected import/network violations outside production catch')
    } }
}

const reportFixture = { period: '2025-10', mode: 'real', products: [{ id: 'fixture-product', income: null, cost: 0 }], runs: [], totals: { income: null, cost: 0, margin: -17 }, preserved: [null, 0, -17, { nested: 'unchanged' }] }
const statusFixture = { pending: true, servedRevision: '11', currentRevision: '12', sourceHash: 'fixture-source' }
const fastFixture = { period: '2025-10', revision: '11', selected: { total: { income: null, cost: 0 } }, preserved: [null, 0, -17] }
type RentOptions = { params?: any; env?: Record<string, string | undefined>; authGate?: ReturnType<typeof deferred<any>>; readerGate?: ReturnType<typeof deferred<void>>; cacheEnv?: string | null; durableMiss?: boolean; fast?: any; cached?: any; fail?: string; userId?: number }
function rentHarness(base = false, options: RentOptions = {}) {
  const trace: any[] = [], entered = deferred<void>(), clients: { name: string; props: any }[] = []
  const realPure = pureReaders()
  const state = { summary: { ...fastFixture, period: '2026-11' }, report: structuredClone(reportFixture) }
  const costReview = { revision: 'fixture-review', rows: [{ amount: null, zero: 0 }] }
  function failNative(name: string): never { throw Object.assign(Error(`SYNTHETIC_IO:${name}`), { code: `SYNTHETIC_IO:${name}` }) }
  async function read(name: string, args: any[], result: () => any) {
    trace.push([name, ...normalize(args)])
    if (!entered.settled) entered.resolve(undefined)
    if (options.readerGate) await options.readerGate.promise
    if (options.fail === name) failNative(name)
    return result()
  }
  const transform = (name: string, report: any) => read(name, [report], () => ({ ...report, nativeOrder: [...(report.nativeOrder ?? []), name], [name]: { pending: null, zero: 0 } }))
  const client = (name: string) => moduleDefault(function ClientIo(props: any) {
    clients.push({ name, props })
    return React.createElement('div', { 'data-report-client': name }, JSON.stringify(props))
  })
  const io = {
    'next/navigation': { notFound() { throw Object.assign(Error('NOT_FOUND'), { code: 'NOT_FOUND' }) } },
    'lib/rentabilidad/auth.ts': { async requireRentabilidadPage() { trace.push(['auth']); if (options.fail === 'auth') failNative('auth'); return options.authGate ? options.authGate.promise : { userId: options.userId ?? 3 } } },
    [REPORT]: { checkedMonth(month?: string) { const result = realPure.checkedMonth(month); trace.push(['checkedMonth', month ?? null, result]); return result }, getRentabilidadReport: (month: any, mode: string) => read('legacy', [month ?? null, mode], () => state.report) },
    [DETAIL]: { detailCacheEnvironment() { trace.push(['cache-env', options.cacheEnv ?? null]); return options.cacheEnv ?? null }, readDetailCache: (period: string, mode: string) => read('detail-cache', [period, mode], () => options.cached ?? null) },
    'lib/rentabilidad/cost-review.ts': { getStagingCostReview: () => read('cost-review', [], () => costReview) },
    'lib/rentabilidad/published-period-read.ts': { readPublishedPeriodSummaryWithStatus: (year: string) => read('published', [year], () => ({ summary: { ...state.summary, year }, publicationStatus: statusFixture })) },
    'lib/rentabilidad/durable-runtime-read.ts': { readDurableRuntimePresentation: (period: string, view: string) => read('durable', [period, view], () => options.durableMiss ? null : { payload: state.summary, publicationStatus: statusFixture }) },
    'lib/rentabilidad/fast-summary-store.ts': { readFastSummary: (period: string) => read('fast', [period], () => options.fast ?? null) },
    'lib/rentabilidad/detail-cache-live.ts': { readDetailLivePresentation: () => read('detail-live', [], () => ({ readOnly: false, runs: [{ id: 'fixture-run', rawOcr: 'PRIVATE_FIXTURE', zero: 0 }], ruleHistory: [{ key: 'fixture-rule', secret: 'PRIVATE_FIXTURE', version: 2 }], externalCostHistory: [], resolvedExceptions: [] })), publicDetailLivePresentation(value: any) { trace.push(['detail-public', value]); return realPure.publicDetailLivePresentation(value) } },
    'lib/rentabilidad/reconciliation-report.ts': { readReconciliationReport: (report: any) => transform('reconciliation', report) },
    'lib/rentabilidad/red-cost-presentation-reader.ts': { readRedCostPresentation: (report: any) => transform('red-cost', report) },
    'lib/rentabilidad/annual-services-store.ts': { readAnnualServicesRuntime: (report: any) => transform('annual', report) },
    [DIR + 'RentabilidadClient.tsx']: client('RentabilidadClient'),
    [FAST]: client('FastSummaryClient'),
    [DIR + 'PublishedPeriodClient.tsx']: client('PublishedPeriodClient'),
  }
  const loader = closedLoader({ base, io, env: options.env, allowed: PAGE_REAL, trace, jsx: asyncJsx(React) })
  const pageFn = loader.load(PAGE).default
  loader.setPhase('page')
  return { loader, trace, entered, clients, state, costReview,
    page: (params = Promise.resolve(options.params ?? { month: '2026-11' })) => pageFn({ searchParams: params }) }
}
const noHeavy = (loader: ReturnType<typeof closedLoader>) => assert.deepEqual(loader.imports.filter(i => [REPORT, DETAIL].includes(i.target)), [])
const readers = (trace: any[]) => trace.filter(([name]) => ['cost-review', 'published', 'durable', 'fast', 'detail-cache', 'detail-live', 'detail-public', 'legacy', 'reconciliation', 'red-cost', 'annual'].includes(name))
function clientPayload(html: string) {
  const match = html.match(/<div data-report-client="[^"]+">[\s\S]*?<\/div>/)
  assert.ok(match, 'complete final client subtree, not a partial DTO marker')
  return match[0]
}

// Native initial SSR; the optional fixture intercepts ONLY DeferredSummaryDetails.useState.
function uiHarness(controlled = false) {
  const state = new Map<string, boolean>(), toggles = new Map<string, (event: any) => void>()
  const ids = new WeakMap<object, number>(), frames = new WeakMap<Function, Function>()
  let nextId = 0, active: { key: string; hooks: number } | null = null
  let presence: { name: string; props: any; type: any }[] = []
  const dynamicDeclarations: any[] = [], dynamicLoads: any[] = []
  function identity(value: object) { if (!ids.has(value)) ids.set(value, ++nextId); return ids.get(value) }
  function detailsKey(props: any) {
    if (props.title === 'Ver costes de estructura') return `${props.title}:${props.children.props.period}:${props.children.props.annual}`
    if (props.title === 'Ver material y conciliación') return `${props.title}:${identity(React.Children.toArray(props.children)[0].props.value)}`
    return props.title
  }
  const facade = { ...React, useState(initial: any) {
    if (!active) return React.useState(initial)
    const key = active.key; active.hooks++
    if (!state.has(key)) { assert.equal(initial, false); state.set(key, false) }
    return [state.get(key), (next: any) => state.set(key, typeof next === 'function' ? next(state.get(key)) : next)]
  } }
  function decorate(type: any): any {
    if (typeof type !== 'function') return type
    if (controlled && type.name === 'DeferredSummaryDetails') {
      if (!frames.has(type)) frames.set(type, function ControlledDeferred(props: any) {
        if (props == null) return null
        const key = detailsKey(props), frame = { key, hooks: 0 }
        assert.equal(active, null); active = frame
        let element: any
        try { element = type(props) } finally { active = null }
        assert.equal(frame.hooks, 1, 'only the one real DeferredSummaryDetails useState is controlled')
        assert.equal(element.type, 'details'); toggles.set(key, element.props.onToggle)
        return element
      })
      return frames.get(type)
    }
    if (!['FastSummaryTables', 'Material', 'CompactBusinessSummary', 'StructureGroupPanel', 'DerivedPublicationNotice'].includes(type.name)) return type
    if (!frames.has(type)) frames.set(type, function ObserveRealComponent(props: any) {
      if (props == null) return null
      presence.push({ name: type.name, props, type })
      return type(props)
    })
    return frames.get(type)
  }
  const fixtureJsx = asyncJsx(React, decorate)
  function dynamic(loader: () => Promise<any>, options: any) {
    const entry = { loader, options }; dynamicDeclarations.push(entry)
    let promise: Promise<any> | undefined
    // No invocation, import recording, simulated delay or marker at DECLARATION.
    return function DynamicOnMount(props: any) {
      if (props == null) return null
      if (!promise) { dynamicLoads.push(entry); promise = Promise.resolve(loader()) }
      const loaded = React.use(promise)
      const Component = decorate(loaded.default ?? loaded)
      return React.createElement(Component, props)
    }
  }
  const loader = closedLoader({ allowed: UI_REAL, react: controlled ? facade : React, jsx: fixtureJsx,
    extra: { 'next/dynamic': moduleDefault(dynamic) } })
  const fast = loader.load(FAST), annual = loader.load(DIR + 'PublishedPeriodClient.tsx').default
  async function render(element: any, t: TestContext) {
    presence = []; toggles.clear(); loader.setPhase('render')
    const stream = streamRoot(Promise.resolve(element), t), html = await stream.done.promise
    assert.deepEqual(stream.errors, []); loader.assertClosed()
    return { html, presence: [...presence] }
  }
  return { fast, annual, loader, render, dynamicDeclarations, dynamicLoads,
    toggle(key: string, open: boolean) { const handler = toggles.get(key); assert.ok(handler, `mounted real details ${key}; available: ${[...toggles.keys()]}`); handler({ currentTarget: { open } }) },
    keys: () => [...toggles.keys()] }
}
function summaryFixture() {
  const metric = (id: string, extra = {}) => ({ id, income: -123.4, cost: null, margin: null, marginPct: null, personal: 0, afterPersonal: null, afterPersonalMarginPct: null, knownCost: 0, estimatedCost: 0, provisional: true, status: 'PENDIENTE', ...extra })
  const period = (month: string, annual: boolean) => ({ month, closedThrough: annual ? '2026-10' : undefined, blocks: [metric('IO_TELECOM')], unclassified: metric('SIN_CLASIFICAR'), total: metric('TOTAL'), reconciliation: { overlap: 'UNVERIFIED', ledgerToAnalyticalDifference: null }, periodState: { state: annual ? 'CERRADO' : 'ABIERTO', asOf: '2026-12-25' }, excludedOpenMonths: annual ? ['2026-11'] : [] })
  const amounts = { knownCents: '0', estimatedCents: '3500', pendingCents: null, pending: true, unknownLines: 1 }
  const material = (knownMaterial: number) => ({ knownMaterial, fullMaterialCost: null, marginAfterMaterial: null, coverage: null, pendingCount: 1, completeCount: 0, outsidePilotDocumentCount: 0, blockDocumentCount: 1, materialComplete: false })
  return { period: '2026-11', revision: '11', projectionHash: 'fixture-projection', snapshot: { id: 'fixture-snapshot', version: 1, sourceHash: 'fixture-source' }, selected: period('2026-11', false), ytd: period('2026-10', true), selectedMaterial: material(17), ytdMaterial: material(31), structure: { label: 'Estructura fixture no duplicada', closedThrough: '2026-10', controls: { noClientProductAllocation: true }, monthly: { '2026-11': amounts, '2026-10': amounts }, yearly: amounts, lines: [{ key: 'fixture-line', month: '2026-10', provider: 'Proveedor fixture', description: 'Línea publicada intacta', state: 'PENDIENTE', amountCents: null, invoiceNumber: null }] } }
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const child of Object.values(value)) freeze(child) }
  return value
}
const count = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].length
const mounted = (pass: any, name: string) => pass.presence.filter((p: any) => p.name === name)

// ----- Page document/load frontier, not real import/HTTP latency -----
test('214ab481 page literal is fixed independently of candidate; current route remains force-dynamic/no revalidate', () => {
  assert.equal(createHash('sha256').update(ORIGINAL_PAGE_214AB481).digest('hex'), 'd07887e44b378e2a1c4361b8516b3249197c5841f23eaef085ad453c3975d20c')
  const h = rentHarness(); assert.equal(h.loader.load(PAGE).dynamic, 'force-dynamic'); assert.equal(h.loader.load(PAGE).revalidate, 0)
  noHeavy(h.loader); h.loader.assertClosed()
})
for (const frontier of ['auth', 'params'] as const) test(`real page: unresolved ${frontier} has no report/detail import, reader, boundary or stream shell`, async t => {
  const gate = deferred<any>(), h = rentHarness(false, frontier === 'auth' ? { authGate: gate } : {})
  const result = h.page(frontier === 'params' ? gate.promise : Promise.resolve({ period: '2026' }))
  const stream = streamRoot(result, t)
  await checkpoint(); noHeavy(h.loader)
  assert.deepEqual(h.trace, [['auth']]); assert.equal(stream.ready, false); assert.deepEqual(stream.chunks, [])
  gate.resolve(frontier === 'auth' ? { userId: 3 } : { period: '2026' })
  const page = await result; assert.equal(page.type, React.Suspense)
  const html = await stream.done.promise; assert.match(html, /data-report-client="PublishedPeriodClient"/)
  noHeavy(h.loader); assert.deepEqual(stream.errors, []); h.loader.assertClosed()
})
test('real page returns its boundary before heavy imports; actual CommonJS dynamic require starts on microtask only when reader runs', async t => {
  const gate = deferred<void>(), h = rentHarness(false, { cacheEnv: 'STAGING', readerGate: gate })
  const page = await h.page(); assert.equal(page.type, React.Suspense); noHeavy(h.loader); assert.deepEqual(h.trace, [['auth']])
  h.loader.setPhase('boundary-render')
  const stream = streamRoot(Promise.resolve(page), t)
  await h.entered.promise
  const shell = await stream.shell.promise
  assert.match(shell, /aria-busy="true"/); assert.doesNotMatch(shell, /data-report-client|fixture-source/)
  assert.equal(gate.settled, false); assert.equal(stream.done.settled, false)
  assert.deepEqual(h.loader.imports.filter(i => [REPORT, DETAIL].includes(i.target)).map(i => [i.target, i.phase]), [[REPORT, 'boundary-render'], [DETAIL, 'boundary-render']])
  gate.resolve(undefined)
  const html = await stream.done.promise; assert.match(html, /data-report-client="FastSummaryClient"/)
  assert.strictEqual(h.clients.at(-1)!.props.initialSummary, h.state.summary)
  assert.strictEqual(h.clients.at(-1)!.props.publicationStatus, statusFixture)
  assert.strictEqual(h.clients.at(-1)!.props.costReview, h.costReview)
  assert.deepEqual(stream.errors, []); h.loader.assertClosed()
})
test('CommonJS import observation is a microtask, without an artificial import gate', async () => {
  const h = rentHarness(false, { cacheEnv: 'STAGING' }), page = await h.page()
  h.loader.setPhase('reader-called')
  const result = page.props.children.props.read()
  noHeavy(h.loader) // require in transpiled Promise.resolve().then(...) has not run.
  h.loader.setPhase('microtask')
  await result
  assert.deepEqual(h.loader.imports.filter(i => [REPORT, DETAIL].includes(i.target)).map(i => i.phase), ['microtask', 'microtask'])
  h.loader.assertClosed()
})
for (const denied of ['auth', 'period'] as const) test(`real page ${denied} rejection starts neither imports nor content`, async () => {
  const h = rentHarness(false, denied === 'auth' ? { fail: 'auth' } : { params: { period: ['2025', '2026'] } })
  await assert.rejects(h.page(), (e: any) => e.code === (denied === 'auth' ? 'SYNTHETIC_IO:auth' : 'NOT_FOUND'))
  noHeavy(h.loader); assert.deepEqual(h.trace, [['auth']]); h.loader.assertClosed()
})

const branches: { name: string; options: RentOptions; component: string; expected: string[] }[] = [
  { name: 'durable HIT', options: { cacheEnv: 'STAGING' }, component: 'FastSummaryClient', expected: ['cost-review', 'durable'] },
  { name: 'published year', options: { params: { period: '2026' } }, component: 'PublishedPeriodClient', expected: ['published'] },
  { name: 'contratado', options: { params: { month: '2026-11', mode: 'contratado' }, cacheEnv: 'STAGING' }, component: 'RentabilidadClient', expected: ['cost-review', 'legacy', 'reconciliation', 'red-cost', 'annual'] },
  { name: 'legacy', options: { params: { month: '2025-10' } }, component: 'RentabilidadClient', expected: ['cost-review', 'fast', 'legacy', 'reconciliation', 'red-cost', 'annual'] },
  { name: 'fast compatibility', options: { params: { month: '2025-10' }, fast: fastFixture }, component: 'FastSummaryClient', expected: ['cost-review', 'fast'] },
  { name: 'sealed detail', options: { params: { month: '2025-10' }, cacheEnv: 'STAGING', cached: { report: reportFixture } }, component: 'RentabilidadClient', expected: ['cost-review', 'fast', 'detail-cache', 'detail-live', 'detail-public', 'reconciliation', 'red-cost', 'annual'] },
]
for (const branch of branches) test(`real stream vs original214: ${branch.name}, complete DTO/ordered native trace/telemetry intact`, async t => {
  const base = rentHarness(true, branch.options), current = rentHarness(false, branch.options)
  const before = await current.page(); assert.equal(before.type, React.Suspense); noHeavy(current.loader)
  const candidateStream = streamRoot(Promise.resolve(before), t), originalStream = streamRoot(base.page(), t)
  const [html, originalHtml] = await Promise.all([candidateStream.done.promise, originalStream.done.promise])
  assert.equal(clientPayload(html), clientPayload(originalHtml))
  assert.deepEqual(current.trace, base.trace, 'EVERY native IO arg/order, environment probe, public projection and telemetry')
  assert.deepEqual(readers(current.trace).map(([name]) => name), branch.expected)
  assert.equal(current.clients.at(-1)!.name, branch.component)
  const props = current.clients.at(-1)!.props
  if (branch.component === 'RentabilidadClient') {
    assert.deepEqual(normalize(props.initialReport.nativeOrder), ['reconciliation', 'red-cost', 'annual'])
    assert.deepEqual(normalize(props.initialReport.preserved), reportFixture.preserved)
    assert.equal(props.initialReport.totals.income, null); assert.equal(props.initialReport.totals.cost, 0)
    assert.doesNotMatch(JSON.stringify(props), /PRIVATE_FIXTURE/)
  }
  if (branch.name === 'published year') noHeavy(current.loader)
  assert.deepEqual(candidateStream.errors, []); assert.deepEqual(originalStream.errors, [])
  current.loader.assertClosed(); base.loader.assertClosed()
})
for (const scenario of [
  { name: 'durable MISS', options: { cacheEnv: 'STAGING', durableMiss: true }, code: 'RUNTIME_PRESENTATION_MISSING', status: 503 },
  { name: 'durable error', options: { cacheEnv: 'STAGING', fail: 'durable' }, code: 'SYNTHETIC_IO:durable', status: undefined },
] as const) test(`${scenario.name}: fallback streams, exact error observable, no hidden zero, legacy or rebuild`, async t => {
  const gate = deferred<void>()
  const h = rentHarness(false, { ...scenario.options, readerGate: gate }), stream = streamRoot(h.page(), t)
  await h.entered.promise
  const shell = await stream.shell.promise
  assert.match(shell, /Cargando el informe/); assert.equal(gate.settled, false)
  assert.equal(stream.done.settled, false); assert.deepEqual(stream.errors, [])
  gate.resolve(undefined)
  const html = await stream.done.promise
  assert.match(html, /Cargando el informe/); assert.doesNotMatch(html, /data-report-client=/)
  assert.equal(stream.errors.length, 1)
  const error = stream.errors[0]; assert.equal(error.code, scenario.code); assert.equal(error.status, scenario.status)
  const base = rentHarness(true, { ...scenario.options, env: { VERCEL_GIT_COMMIT_REF: 'not-staging' } })
  await assert.rejects(base.page(), (old: any) => old.code === error.code && old.name === error.name && old.message === error.message && old.status === error.status)
  assert.deepEqual(h.trace, base.trace)
  assert.deepEqual(readers(h.trace).map(([name]) => name), ['cost-review', 'durable'])
  h.loader.assertClosed(); base.loader.assertClosed()
})
test('outside staging the original await and exact complete DTO/trace remain, with no page fallback', async t => {
  const options = { cacheEnv: 'STAGING', env: { VERCEL_GIT_COMMIT_REF: 'another-preview' } }
  const base = rentHarness(true, options), current = rentHarness(false, options)
  const old = streamRoot(base.page(), t), next = streamRoot(current.page(), t)
  assert.equal(await next.done.promise, await old.done.promise)
  assert.doesNotMatch(await next.done.promise, /Cargando el informe/)
  assert.deepEqual(current.trace, base.trace); current.loader.assertClosed(); base.loader.assertClosed()
})
test('loading.tsx is the real neutral server markup: closed loader rejects a client-kit dependency', async t => {
  const loader = closedLoader({ allowed: [DIR + 'loading.tsx'] }), Loading = loader.load(DIR + 'loading.tsx').default
  const stream = streamRoot(Promise.resolve(React.createElement(Loading)), t), html = await stream.done.promise
  assert.match(html, /Rentabilidad/); assert.match(html, /role="status"/); assert.match(html, /aria-busy="true"/)
  assert.match(html, /Cargando el resumen de ingresos, costes y resultados/)
  assert.doesNotMatch(html, /<table|<button|<a\b|data-report-client|pendiente €|0 €/)
  assert.deepEqual(loader.imports.map(i => i.target), ['react/jsx-runtime'])
  assert.deepEqual(stream.errors, []); loader.assertClosed()
})
test('error.tsx real output exposes one retry button wired to the exact reset function, no data fetch', async t => {
  const loader = closedLoader({ allowed: UI_REAL }), ErrorUi = loader.load(DIR + 'error.tsx').default
  let calls = 0; const reset = () => { calls++ }, tree = ErrorUi({ reset })
  const buttons: any[] = []
  function walk(node: any) { React.Children.forEach(node, (child: any) => { if (React.isValidElement(child)) { if (child.type === 'button') buttons.push(child); walk(child.props.children) } }) }
  walk(tree); assert.equal(buttons.length, 1); assert.strictEqual(buttons[0].props.onClick, reset)
  const stream = streamRoot(Promise.resolve(tree), t), html = await stream.done.promise
  assert.equal(calls, 0); assert.equal(count(html, /<button\b/g), 1)
  assert.match(html, /role="alert"/); assert.match(html, /Tus datos no han cambiado/)
  buttons[0].props.onClick(); assert.equal(calls, 1)
  assert.deepEqual(stream.errors, []); loader.assertClosed()
})

// ----- Actual UI consumers: native React initial closed SSR -----
for (const consumer of ['monthly tables', 'FastSummaryClient', 'PublishedPeriodClient'] as const) test(`${consumer}: native initial SSR mounts neither hidden material/structure nor monthly accumulated table`, async t => {
  const h = uiHarness(), summary = freeze(summaryFixture()), before = JSON.stringify(summary)
  assert.ok(h.dynamicDeclarations.length >= 2); assert.equal(h.dynamicLoads.length, 0)
  const element = consumer === 'monthly tables' ? React.createElement(h.fast.FastSummaryTables, { summary }) : consumer === 'FastSummaryClient' ? React.createElement(h.fast.default, { initialSummary: summary, publicationStatus: statusFixture, publicationReadOnly: true }) : React.createElement(h.annual, { initialSummary: summary, publicationStatus: statusFixture, publicationReadOnly: true })
  const pass = await h.render(element, t)
  assert.equal(mounted(pass, 'CompactBusinessSummary').length, 1)
  const table = mounted(pass, 'CompactBusinessSummary')[0]
  const period = consumer === 'PublishedPeriodClient' ? summary.ytd : summary.selected
  assert.strictEqual(table.props.rows[0].metric, period.blocks[0])
  assert.strictEqual(table.props.rows[1].metric, period.unclassified)
  assert.strictEqual(table.props.rows[2].metric, period.total)
  assert.equal(mounted(pass, 'Material').length, 0); assert.equal(mounted(pass, 'StructureGroupPanel').length, 0)
  assert.equal(h.dynamicLoads.length, 0); assert.equal(h.loader.imports.some(i => i.target === STRUCTURE), false)
  assert.doesNotMatch(pass.html, /aria-label="Material agregado"|Estructura fixture no duplicada|Conciliación fiscal pendiente/)
  const tableLabel = consumer === 'PublishedPeriodClient' ? 'Acumulado enero–2026-10' : 'Mes seleccionado'
  assert.match(pass.html, new RegExp(`<table aria-label="${tableLabel}"`))
  assert.equal(count(pass.html, /<table aria-label="(?:Mes seleccionado|Acumulado enero–2026-10)"/g), 1)
  if (consumer === 'PublishedPeriodClient') { assert.doesNotMatch(pass.html, /<table aria-label="Mes seleccionado"/); assert.match(pass.html, /Rentabilidad · Año/); assert.match(pass.html, /mes abierto, fuera del acumulado/) }
  else { assert.doesNotMatch(pass.html, /<table aria-label="Acumulado enero–2026-10"/); assert.match(pass.html, /Ver acumulado del año/); assert.match(pass.html, /Mes abierto\./) }
  assert.match(pass.html, /pendiente/); assert.match(pass.html, /La falta de datos no significa cero/)
  assert.match(pass.html, /−123/)
  if (consumer !== 'monthly tables') {
    assert.match(pass.html, /Hay datos pendientes de actualizar/); assert.match(pass.html, /Solo lectura/)
    const notice = mounted(pass, 'DerivedPublicationNotice')[0]
    assert.strictEqual(notice.props.publicationStatus, statusFixture); assert.equal(notice.props.readOnly, true)
  }
  assert.equal(JSON.stringify(summary), before)
})
for (const annual of [false, true]) test(`real DeferredSummaryDetails only-useState fixture: ${annual ? 'annual consumer' : 'monthly tables'} open/close/remount retains exact DTO references and pending notices`, async t => {
  const h = uiHarness(true), summary = freeze(summaryFixture()), before = JSON.stringify(summary)
  const root = () => annual ? React.createElement(h.annual, { initialSummary: summary, publicationStatus: statusFixture, publicationReadOnly: true }) : React.createElement(h.fast.FastSummaryTables, { summary })
  let pass = await h.render(root(), t)
  const selectedTable = mounted(pass, 'CompactBusinessSummary')[0]
  const materialKey = h.keys().find(k => k.startsWith('Ver material y conciliación:'))!
  const structureKey = h.keys().find(k => k.startsWith('Ver costes de estructura:'))!
  assert.ok(materialKey); assert.ok(structureKey); assert.equal(h.dynamicLoads.length, 0)
  h.toggle(materialKey, true); pass = await h.render(root(), t)
  assert.equal(mounted(pass, 'Material').length, 1)
  assert.strictEqual(mounted(pass, 'Material')[0].props.value, annual ? summary.ytdMaterial : summary.selectedMaterial)
  assert.match(pass.html, /Material incompleto: no representa el resultado/); assert.match(pass.html, /Conciliación fiscal pendiente/)
  assert.strictEqual(mounted(pass, 'CompactBusinessSummary')[0].type, selectedTable.type)
  h.toggle(materialKey, false); pass = await h.render(root(), t)
  assert.equal(mounted(pass, 'Material').length, 0); assert.doesNotMatch(pass.html, /aria-label="Material agregado"/)
  h.toggle(structureKey, true); pass = await h.render(root(), t)
  assert.equal(h.dynamicLoads.length, 1, 'actual dynamic loader was invoked on mount, never declaration')
  const panel = mounted(pass, 'StructureGroupPanel')[0]; assert.ok(panel)
  assert.strictEqual(panel.props.report, summary.structure); assert.equal(panel.props.period, annual ? '2026-10' : '2026-11'); assert.equal(panel.props.annual, annual)
  assert.match(pass.html, /Pendiente · no es cero/); assert.match(pass.html, /Estructura fixture no duplicada/)
  if (annual) assert.match(pass.html, /Línea publicada intacta/)
  h.toggle(structureKey, false); pass = await h.render(root(), t)
  assert.equal(mounted(pass, 'StructureGroupPanel').length, 0); assert.doesNotMatch(pass.html, /Estructura fixture no duplicada/)
  h.toggle(structureKey, true); pass = await h.render(root(), t)
  assert.strictEqual(mounted(pass, 'StructureGroupPanel')[0].type, panel.type)
  assert.strictEqual(mounted(pass, 'StructureGroupPanel')[0].props.report, summary.structure)
  assert.equal(h.dynamicLoads.length, 1, 'fixture module promise reused; this is not a production cache claim')
  if (!annual) {
    h.toggle('Ver acumulado del año', true); pass = await h.render(root(), t)
    assert.equal(mounted(pass, 'CompactBusinessSummary').length, 2)
    assert.match(pass.html, /<table aria-label="Acumulado enero–2026-10"/)
    h.toggle('Ver acumulado del año', false); pass = await h.render(root(), t)
    assert.equal(mounted(pass, 'CompactBusinessSummary').length, 1)
    assert.doesNotMatch(pass.html, /<table aria-label="Acumulado enero–2026-10"/)
  } else {
    const notice = mounted(pass, 'DerivedPublicationNotice')[0]
    assert.strictEqual(notice.props.publicationStatus, statusFixture); assert.equal(notice.props.readOnly, true)
    assert.match(pass.html, /Hay datos pendientes de actualizar/); assert.match(pass.html, /<table aria-label="Acumulado enero–2026-10"/)
  }
  assert.equal(JSON.stringify(summary), before)
  h.loader.assertClosed()
})

// Fixed literal page captured before APPLY5runtime, pinned above. Do not rebaseline.
const ORIGINAL_PAGE_214AB481 = "import { Suspense, type ReactNode } from 'react';\nimport { requireRentabilidadPage } from '@/lib/rentabilidad/auth';\nimport { getRentabilidadReport } from '@/lib/rentabilidad/report';\nimport { INITIAL_PRODUCTS } from '@/lib/rentabilidad/types';\nimport { rentabilidadAutomationStatus } from '@/lib/rentabilidad/status';\nimport RentabilidadClient from './RentabilidadClient';\nimport FastSummaryClient from './FastSummaryClient';\nimport { checkedMonth } from '@/lib/rentabilidad/report';\nimport { getStagingCostReview } from '@/lib/rentabilidad/cost-review';\nimport { notFound } from 'next/navigation';\nimport { parsePublishedPeriodQuery } from './published-period-query';\nimport PublishedPeriodClient from './PublishedPeriodClient';\nimport { detailCacheEnvironment, readDetailCache } from '@/lib/rentabilidad/detail-cache-store';\nimport { RentabilidadError } from '@/lib/rentabilidad/types';\nexport const dynamic = 'force-dynamic';\nexport const revalidate = 0;\nexport default async function RentabilidadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {\n  const started = Date.now();\n  const auth = await requireRentabilidadPage();\n  const publicationReadOnly = auth.userId !== 3 || process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1';\n  const accessMs = Date.now() - started;\n  const params = await searchParams;\n  let year: string | undefined;\n  if (params.period !== undefined) {\n    const query = new URLSearchParams();\n    for (const [key, value] of Object.entries(params)) for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);\n    try { year = parsePublishedPeriodQuery(query); } catch { notFound(); }\n  }\n  const read = () => readRentabilidadContent({ params, year, publicationReadOnly, started, accessMs });\n  if (process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'staging') {\n    return <Suspense fallback={<section aria-busy=\"true\"><h1>Rentabilidad</h1><p role=\"status\">Cargando el informe…</p></section>}>\n      <RentabilidadReady read={read} />\n    </Suspense>;\n  }\n  return read();\n}\n\nasync function RentabilidadReady({ read }: { read: () => Promise<ReactNode> }) {\n  return read();\n}\n\n/** Same native readers, local server request; not a client authority or cache. */\nasync function readRentabilidadContent({ params, year, publicationReadOnly, started, accessMs }: {\n  params: Record<string, string | string[] | undefined>;\n  year?: string;\n  publicationReadOnly: boolean;\n  started: number;\n  accessMs: number;\n}) {\n  if (year !== undefined) {\n    const { readPublishedPeriodSummaryWithStatus } = await import('@/lib/rentabilidad/published-period-read');\n    const { summary, publicationStatus } = await readPublishedPeriodSummaryWithStatus(year);\n    return <PublishedPeriodClient initialSummary={summary} publicationStatus={publicationStatus} publicationReadOnly={publicationReadOnly} />;\n  }\n  const costReview = await getStagingCostReview();\n  const month = typeof params.month === 'string' && /^20\\d{2}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;\n  const mode = params.mode === 'contratado' ? 'contratado' : 'real';\n  if (mode === 'real') {\n    const period = checkedMonth(month);\n    if (detailCacheEnvironment() && /^2026-/.test(period)) {\n      const { readDurableRuntimePresentation } = await import('@/lib/rentabilidad/durable-runtime-read');\n      const presentation = await readDurableRuntimePresentation(period, 'summary');\n      if (!presentation) throw new RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503);\n      console.info('[rentabilidad-runtime]', JSON.stringify({ phase: 'ssr-summary-hit', period, accessMs, elapsedMs: Date.now() - started, bytes: Buffer.byteLength(JSON.stringify(presentation.payload)) }));\n      return <FastSummaryClient initialSummary={presentation.payload} publicationStatus={presentation.publicationStatus} publicationReadOnly={publicationReadOnly} costReview={costReview} />;\n    }\n    const { readFastSummary } = await import('@/lib/rentabilidad/fast-summary-store');\n    const summary = await readFastSummary(checkedMonth(month));\n    if (summary) return <FastSummaryClient initialSummary={summary} costReview={costReview} />;\n    // PR25 needs a current sealed base. A MISS cannot become valid by scanning\n    // legacy sources, and GET must never publish/rebuild a missing revision.\n    if (detailCacheEnvironment() === 'STAGING') {\n      const cached = await readDetailCache(checkedMonth(month), 'real');\n      if (!cached) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);\n      const { readDetailLivePresentation, publicDetailLivePresentation } = await import('@/lib/rentabilidad/detail-cache-live');\n      const live = publicDetailLivePresentation(await readDetailLivePresentation());\n      const initialReport = { ...cached.report, ...live, productCatalog: cached.report.productCatalog ?? INITIAL_PRODUCTS };\n      const { readReconciliationReport } = await import('@/lib/rentabilidad/reconciliation-report');\n      const { readRedCostPresentation } = await import('@/lib/rentabilidad/red-cost-presentation-reader');\n      const { readAnnualServicesRuntime } = await import('@/lib/rentabilidad/annual-services-store');\n      return <RentabilidadClient initialReport={await readAnnualServicesRuntime(await readRedCostPresentation(await readReconciliationReport(initialReport)))} costReview={costReview} />;\n    }\n  }\n  const report = await getRentabilidadReport(month, mode);\n  const initialReport = { ...report, productCatalog: report.productCatalog ?? INITIAL_PRODUCTS,\n    syncStatus: report.syncStatus ?? rentabilidadAutomationStatus(report.runs ?? []),\n  };\n  const { readReconciliationReport } = await import('@/lib/rentabilidad/reconciliation-report');\n  const { readRedCostPresentation } = await import('@/lib/rentabilidad/red-cost-presentation-reader');\n  const { readAnnualServicesRuntime } = await import('@/lib/rentabilidad/annual-services-store');\n  return <RentabilidadClient initialReport={await readAnnualServicesRuntime(await readRedCostPresentation(await readReconciliationReport(initialReport)))} costReview={costReview} />;\n}\n"
