import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve, join, relative } from 'node:path'
import { Writable } from 'node:stream'
import vm from 'node:vm'

/** Documento sintético propio: página y componentes REALES en VM con imports cerrados.
 * React/ReactDOM nativos en initial SSR; puente async explícito, no Next HTTP/Flight.
 * Únicamente IO/auth/font/dynamic son seams. No SQL, red, browser, efectos de cliente,
 * hidratación, ACL integrada, latencia, CPU Por cliente ni ejecución de otros tests.
 * Los tres originales pre-APPLY se embeben al final: ningún archivo externo en CI.
 * Las filas-placeholder compactas siguen en DOM, hidden y vacías; no contienen
 * detalle ni subgrupos cerrados. El test de mount/lifecycle pertenece a otro agente.
 * Los 21 FAIL ajenos y el mismatch YTD conocido no se ejecutan ni se corrigen aquí.
 */
const REPO = resolve(__dirname, '..')
const DIR = 'app/admin/rentabilidad/'
const PAGE = DIR + 'page.tsx'
const FAST = DIR + 'FastSummaryClient.tsx'
const COMPACT = DIR + 'CompactBusinessSummary.tsx'
const COST = DIR + 'CostReviewPanel.tsx'
const ANNUAL = DIR + 'PublishedPeriodClient.tsx'
const REPORT = 'lib/rentabilidad/report.ts'
const projectRequire = createRequire(join(REPO, 'package.json'))
const ts = projectRequire('typescript') as any
const React = projectRequire('react') as any
const jsx = projectRequire('react/jsx-runtime') as any
const { renderToPipeableStream } = projectRequire('react-dom/server') as any
const source = (file: string) => readFileSync(join(REPO, file), 'utf8')
const normalized = (value: any) => JSON.parse(JSON.stringify(value))
const moduleDefault = (value: any) => ({ __esModule: true, default: value })
const checkpoint = () => new Promise<void>(ok => setImmediate(ok))
const NOW = '2026-12-25T10:00:00.000Z'
class FixedDate extends Date {
  constructor(value?: any) { super(value === undefined ? NOW : value) }
  static now() { return Date.parse(NOW) }
}
function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>(ok => { resolve = ok })
  return { promise, resolve }
}
const compiled = new Map<string, vm.Script>()
function compile(file: string, text: string) {
  const key = file + '\0' + text
  if (!compiled.has(key)) {
    const output = ts.transpileModule(text, { fileName: file, compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    }, reportDiagnostics: true })
    assert.deepEqual((output.diagnostics ?? []).filter((d: any) => d.category === ts.DiagnosticCategory.Error), [], file)
    compiled.set(key, new vm.Script(`(function(require,module,exports){\n${output.outputText}\n})`, { filename: file }))
  }
  return compiled.get(key)!
}
function declarations(file: string, names: string[]) {
  const ast = ts.createSourceFile(file, source(file), ts.ScriptTarget.Latest, true)
  return names.map(name => {
    const statement = ast.statements.find((n: any) => n.name?.text === name || n.declarationList?.declarations.some((d: any) => d.name?.text === name))
    assert.ok(statement, `${file}:${name}`)
    return statement.getText(ast)
  }).join('\n')
}
const ALLOWED = [PAGE, FAST, COMPACT, COST, ANNUAL,
  DIR + 'summary-format.ts', DIR + 'PeriodModeSelector.tsx', DIR + 'published-period-query.ts',
  DIR + 'DerivedPublicationNotice.tsx', DIR + 'InvoiceMissingPanel.tsx',
  'components/io-ui/kit.tsx', 'components/io-ui/fonts.ts',
  'lib/rentabilidad/types.ts', 'lib/rentabilidad/status.ts', 'lib/rentabilidad/isp.ts']
const CSS = [DIR + 'compact-summary.css', 'components/io-ui/io-ui.css']
const OBSERVED = new Set(['FastSummaryClient', 'FastSummaryTables', 'PublishedPeriodClient',
  'CompactBusinessSummary', 'CostReviewPanel', 'InvoiceMissingPanel', 'DerivedPublicationNotice',
  'IoShell', 'TopBar', 'Kpis', 'MetricDetail', 'Material'])
type Presence = { name: string; props: any }

function closedLoader(io: Record<string, any>, options: { original?: boolean; fixedPage?: boolean; env?: Record<string, string> } = {}) {
  const imports: { from: string; target: string; phase: string }[] = []
  const violations: string[] = [], presence: Presence[] = [], cache = new Map<string, any>()
  const dynamicLoads: string[] = [], telemetry: any[] = []
  let phase = 'evaluate'
  const fail = (message: string): never => { violations.push(message); throw Error(message) }
  // No hook replacement: sync observers only call the real function inside React.
  const observers = new WeakMap<Function, Function>(), adapters = new WeakMap<Function, Function>()
  function adapt(type: any): any {
    if (typeof type !== 'function') return type
    if (type.constructor.name === 'AsyncFunction') {
      if (!adapters.has(type)) {
        const promises = new WeakMap<object, Promise<any>>()
        adapters.set(type, function ExplicitAsyncServerAdapter(props: any) {
          if (props == null) return null // React development stack probe, not render.
          let promise = promises.get(props)
          if (!promise) { promise = Promise.resolve(type(props)); promises.set(props, promise) }
          return React.use(promise)
        })
      }
      return adapters.get(type)
    }
    if (!OBSERVED.has(type.name)) return type
    if (!observers.has(type)) observers.set(type, function ObserveReal(props: any) {
      if (props == null) return null
      presence.push({ name: type.name, props })
      return type(props)
    })
    return observers.get(type)
  }
  const fixtureJsx = { ...jsx,
    jsx: (type: any, props: any, key?: any) => jsx.jsx(adapt(type), props, key),
    jsxs: (type: any, props: any, key?: any) => jsx.jsxs(adapt(type), props, key) }
  const context = vm.createContext({ Object, Array, Number, Boolean, String, BigInt, Math,
    JSON, Error, TypeError, Symbol, RegExp, Set, Map, WeakMap, WeakSet, Promise,
    Date: FixedDate, Intl, URL, URLSearchParams, Buffer, structuredClone, AbortController,
    process: { env: { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', ...options.env } },
    fetch: () => fail('FETCH_FORBIDDEN'), setTimeout: () => fail('TIMER_FORBIDDEN'),
    console: { info: (...args: any[]) => telemetry.push(['info', ...args]),
      warn: (...args: any[]) => telemetry.push(['warn', ...args]), error: (...args: any[]) => telemetry.push(['error', ...args]) },
  })
  function canonical(spec: string, from: string) {
    const stem = spec.startsWith('@/') ? spec.slice(2) : relative(REPO, resolve(REPO, from, '..', spec))
    for (const suffix of ['', '.ts', '.tsx']) {
      const candidate = stem + suffix
      if (ALLOWED.includes(candidate) || CSS.includes(candidate) || candidate in io) return candidate
    }
    return fail(`IMPORT_FORBIDDEN:${spec}:from:${from}`)
  }
  function load(file: string): any {
    if (file in io) return io[file]
    if (CSS.includes(file)) return {}
    if (!ALLOWED.includes(file)) return fail(`MODULE_FORBIDDEN:${file}`)
    if (cache.has(file)) return cache.get(file).exports
    const module = { exports: {} as any }; cache.set(file, module)
    let text = options.original && file in ORIGINAL_RUNTIME ? ORIGINAL_RUNTIME[file] : source(file)
    if (options.fixedPage && file === PAGE) text = ORIGINAL_PAGE
    if (file === 'lib/rentabilidad/isp.ts') text = declarations(file, ['ISP_ADVANCED_API_BLOCKER', 'ISP_ADVANCED_API_BLOCKER_LABEL', 'httpsUrl', 'configuredExport', 'contractConfiguration', 'ispAvailability'])
    const requireModule = (spec: string) => {
      const project = spec.startsWith('@/') || spec.startsWith('.')
      const target = project ? canonical(spec, file) : spec
      imports.push({ from: file, target, phase })
      if (target === 'react') return React
      if (target === 'react/jsx-runtime') return fixtureJsx
      if (target === 'node:crypto' || target === 'zod') return projectRequire(target)
      if (target === 'next/font/local') return moduleDefault(() => ({ variable: 'fixture-local-font' }))
      if (target === 'next/dynamic') return moduleDefault((loader: () => Promise<any>) => {
        let promise: Promise<any> | undefined
        return function DynamicOnlyOnMount(props: any) {
          if (props == null) return null
          if (!promise) { dynamicLoads.push(file); promise = Promise.resolve(loader()) }
          const loaded = React.use(promise)
          return React.createElement(adapt(loaded.default ?? loaded), props)
        }
      })
      if (target in io) return io[target]
      if (!project) return fail(`EXTERNAL_FORBIDDEN:${target}:from:${file}`)
      return load(target)
    }
    compile(file, text).runInContext(context)(requireModule, module, module.exports)
    return module.exports
  }
  return { load, imports, presence, violations, dynamicLoads, telemetry,
    phase(value: string) { phase = value },
    assertClosed() { assert.deepEqual(violations, [], 'violations cannot be swallowed by a production catch') } }
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value); for (const item of Object.values(value)) freeze(item)
  }
  return value
}
function summaryFixture() {
  const metric = (id: string, extra = {}) => ({ id, income: -123.4, cost: null, margin: -4,
    marginPct: -12.5, afterPersonal: -7, afterPersonalMarginPct: 15, personal: 0,
    knownCost: 0, estimatedCost: 35, provisional: true, status: 'PENDIENTE', ...extra })
  const period = (annual: boolean) => ({ month: annual ? '2026-10' : '2026-11',
    closedThrough: annual ? '2026-10' : undefined,
    blocks: [metric('IO_TELECOM'), metric('INSTALACIONES_PROYECTOS', {
      installationSubgroups: [metric('INSTALACIONES_DRAXTON', { income: 888.8 })] }), metric('MAYORISTA')],
    unclassified: metric('SIN_CLASIFICAR', { income: null, afterPersonal: null }),
    total: metric('TOTAL', annual ? { income: 9888.8, cost: 1250, margin: -321.4, afterPersonal: null }
      : { income: -1234.4, cost: 0, margin: null, afterPersonal: -77.5 }),
    reconciliation: { overlap: 'UNVERIFIED', ledgerToAnalyticalDifference: null },
    periodState: { state: annual ? 'CERRADO' : 'ABIERTO', asOf: '2026-12-25' },
    excludedOpenMonths: annual ? ['2026-11'] : [] })
  const material = { knownMaterial: 17, fullMaterialCost: null, marginAfterMaterial: null,
    coverage: null, pendingCount: 1, completeCount: 0, outsidePilotDocumentCount: 0,
    blockDocumentCount: 1, materialComplete: false }
  return freeze({ period: '2026-11', revision: '11', projectionHash: 'fixed-projection',
    snapshot: { id: 'fixed-snapshot', version: 1, sourceHash: 'fixed-source' },
    selected: period(false), ytd: period(true), selectedMaterial: material, ytdMaterial: { ...material, knownMaterial: 31 },
    structure: { label: 'STRUCTURE_BODY_NOT_MOUNTED' }, preserved: [null, 0, -17] })
}
function reviewFixture() {
  return freeze({ version: 'fixed-review', sourceLabel: 'HIST_SOURCE_BODY', asOf: '2026-12-06',
    summary: ['HIST_SUMMARY_BODY'], pending: ['HIST_PENDING_BODY'],
    months: [{ month: '2026-10', zoomIncome: null, zoomCostBefore: 0, zoomCostProposed: -17,
      ioAfterBefore: null, ioAfterProposed: 0, consolidatedAfterBefore: -23,
      consolidatedAfterProposed: null, note: 'HIST_MONTH_BODY' }],
    invoices: [{ topic: 'ZOOM', provider: 'HIST_INVOICE_BODY', number: 'HIST-001',
      date: '2026-10-01', client: 'Empresa fixture', base: null, currentBlock: 'IO',
      proposedBlock: 'IO', evidence: 'HIST_EVIDENCE_BODY', state: 'PENDIENTE' }] })
}
type Options = { original?: boolean; fixedPage?: boolean; params?: any; userId?: number;
  env?: Record<string, string>; authGate?: ReturnType<typeof deferred<any>>;
  readerGate?: ReturnType<typeof deferred<void>>; deny?: 'auth' | 'acting';
  miss?: boolean; fail?: 'durable' | 'published' }
function documentHarness(options: Options = {}) {
  const trace: any[] = [], entered = deferred<void>()
  const summary = summaryFixture(), review = reviewFixture()
  const publicationStatus = freeze({ pending: true, servedRevision: '11', currentRevision: '12', sourceHash: 'fixed-source' })
  const failure = Object.assign(Error(`SYNTHETIC_${options.fail ?? options.deny ?? 'IO'}`), { code: `SYNTHETIC_${options.fail ?? options.deny ?? 'IO'}` })
  let enteredOnce = false
  const nativeRead = async (name: string, args: any[], result: any) => {
    trace.push([name, ...args])
    if (!enteredOnce) { enteredOnce = true; entered.resolve(undefined) }
    if (options.readerGate) await options.readerGate.promise
    if (options.fail === name) throw failure
    return result
  }
  const forbidden = (name: string) => (...args: any[]) => {
    trace.push([name, ...args]); assert.fail(`${name} must not run in the summary document`)
  }
  const pureModule = { exports: {} as any }
  const pureContext = vm.createContext({ Date: FixedDate, Error, Number, String, Math })
  compile('own-checked-month.ts', declarations('lib/rentabilidad/engine.ts', ['shiftMonth']) + '\n' + declarations(REPORT, ['MONTH', 'checkedMonth']))
    .runInContext(pureContext)(() => assert.fail('pure imports forbidden'), pureModule, pureModule.exports)
  const io = {
    'next/navigation': { notFound() { throw Object.assign(Error('NOT_FOUND'), { code: 'NOT_FOUND' }) } },
    'lib/rentabilidad/auth.ts': { async requireRentabilidadPage() {
      trace.push(['auth']); if (options.deny) throw failure
      return options.authGate ? options.authGate.promise : { userId: options.userId ?? 3 }
    } },
    [REPORT]: { checkedMonth(value?: string) { const period = pureModule.exports.checkedMonth(value); trace.push(['checkedMonth', value ?? null, period]); return period }, getRentabilidadReport: forbidden('legacy') },
    'lib/rentabilidad/detail-cache-store.ts': { detailCacheEnvironment() { trace.push(['cache-env', 'STAGING']); return 'STAGING' }, readDetailCache: forbidden('detail-cache') },
    'lib/rentabilidad/cost-review.ts': { getStagingCostReview: () => nativeRead('cost-review', [], review) },
    'lib/rentabilidad/durable-runtime-read.ts': { readDurableRuntimePresentation: (period: string, view: string) => nativeRead('durable', [period, view], options.miss ? null : { payload: summary, publicationStatus }) },
    'lib/rentabilidad/published-period-read.ts': { readPublishedPeriodSummaryWithStatus: (year: string) => nativeRead('published', [year], { summary, publicationStatus }) },
    'lib/rentabilidad/fast-summary-store.ts': { readFastSummary: forbidden('fast') },
    [DIR + 'RentabilidadClient.tsx']: moduleDefault(function LegacyClientForbidden() { return forbidden('legacy-client')() }),
  }
  const loader = closedLoader(io, options), pageModule = loader.load(PAGE)
  return { loader, trace, entered, summary, review, publicationStatus, failure, pageModule,
    page(params = Promise.resolve(options.params ?? { month: '2026-11' })) {
      loader.phase('page'); return pageModule.default({ searchParams: params }) as Promise<any>
    } }
}
function streamDocument(promise: Promise<any>, t: TestContext) {
  const done = deferred<string>(), shell = deferred<string>(), chunks: string[] = [], errors: any[] = []
  let ready = false, finished = false
  function Root() { return React.createElement('div', { 'data-own-document': true }, React.use(promise)) }
  const destination = new Writable({ write(chunk, _encoding, cb) {
    chunks.push(chunk.toString())
    if (/Cargando el informe/.test(chunks.join(''))) shell.resolve(chunks.join(''))
    cb()
  } })
  destination.on('finish', () => { finished = true; done.resolve(chunks.join('')) })
  const stream = renderToPipeableStream(React.createElement(Root), {
    onShellReady() { ready = true; stream.pipe(destination) },
    onShellError(error: any) { errors.push(error); done.resolve(chunks.join('')) },
    onError(error: any) { errors.push(error) },
  })
  t.after(() => { if (!finished) stream.abort(); destination.destroy() })
  return { done, shell, chunks, errors, get ready() { return ready } }
}
const mounted = (h: ReturnType<typeof documentHarness>, name: string) => h.loader.presence.filter(p => p.name === name)
function single(h: ReturnType<typeof documentHarness>, name: string) {
  const values = mounted(h, name); assert.equal(values.length, 1, `${name} mounted once in native initial SSR`); return values[0].props
}
const readNames = new Set(['cost-review', 'durable', 'published', 'legacy', 'fast', 'detail-cache', 'legacy-client'])
const reads = (h: ReturnType<typeof documentHarness>) => h.trace.filter(([name]) => readNames.has(name))
function compactTable(html: string, label: string) {
  const start = html.indexOf(`<table aria-label="${label}"`)
  assert.notEqual(start, -1, `complete real compact table ${label}`)
  const end = html.indexOf('</table>', start); assert.notEqual(end, -1)
  return html.slice(start, end + '</table>'.length)
}
function rootRows(table: string) {
  return (table.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? []).filter(row => row.includes('compact-summary-row') && !row.includes('data-summary-subgroup='))
    .map(row => row.replace(/\s(?:id|aria-controls)="[^"]*"/g, ''))
}
function kpiMarkup(html: string) {
  const start = html.indexOf('<div class="kpis">'), end = html.indexOf('</header>', start)
  assert.notEqual(start, -1); assert.notEqual(end, -1)
  return html.slice(start, end)
}
function assertClosedDocument(h: ReturnType<typeof documentHarness>, html: string, annual: boolean) {
  h.loader.assertClosed()
  assert.deepEqual(h.loader.dynamicLoads, [], 'declarations are not dynamic mount/import')
  assert.equal(mounted(h, 'MetricDetail').length, 0)
  assert.equal(mounted(h, 'Material').length, 0)
  assert.doesNotMatch(html, /STRUCTURE_BODY_NOT_MOUNTED|HIST_(?:SOURCE|SUMMARY|PENDING|MONTH|INVOICE|EVIDENCE)_BODY/)
  assert.doesNotMatch(html, /ARCHIVO HISTÓRICO · NO VIGENTE|Comparativa mensual de propuesta no aplicada|Inventario de facturas de la propuesta/)
  assert.doesNotMatch(html, /data-summary-subgroup=|data-installation-subgroup=|Peso dentro del bloque|Coste conocido|Personal agregado/)
  assert.match(html, /Provisional · incluye estimaciones/)
  assert.match(html, /Hay datos pendientes de actualizar/)
  assert.match(html, /Incluye costes pendientes y estimados\. La falta de datos no significa cero\./)
  assert.match(html, /data-personal-scope/)
  const label = annual ? 'Acumulado enero–2026-10' : 'Mes seleccionado'
  const table = compactTable(html, label), roots = rootRows(table)
  assert.equal(roots.length, 5)
  assert.equal((table.match(/data-summary-detail=/g) ?? []).length, 5, 'existing empty placeholders preserved')
  for (const row of table.match(/<tr\b[^>]*data-summary-detail="[^"]*"[^>]*>[\s\S]*?<\/tr>/g) ?? []) {
    assert.match(row, /hidden=""/)
    assert.match(row, /<td colspan="7"><\/td>/i, 'closed detail cell has no body')
  }
  assert.equal((html.match(/<div class="kpi"/g) ?? []).length, 4)
  assert.match(roots[0], /data-summary-field="income">−123 €/)
  assert.match(roots[0], /data-summary-field="cost">pendiente/)
  assert.match(roots[0], /summary-pct--bad"[^>]*data-summary-field="marginPct">−12,5 %/)
  assert.match(roots[0], /summary-pct--low"[^>]*data-summary-field="afterPersonalMarginPct">15,0 %/)
  assert.equal((html.match(/<table aria-label="(?:Mes seleccionado|Acumulado enero–2026-10)"/g) ?? []).length, 1)
  assert.doesNotMatch(html, new RegExp(`<table aria-label="${annual ? 'Mes seleccionado' : 'Acumulado enero–2026-10'}"`))
  const props = single(h, 'CompactBusinessSummary'), period = annual ? h.summary.ytd : h.summary.selected
  assert.equal(props.deferDetails, true)
  assert.strictEqual(props.rows[0].metric, period.blocks[0])
  assert.strictEqual(props.rows[3].metric, period.unclassified)
  assert.strictEqual(props.rows[4].metric, period.total)
  const notice = single(h, 'DerivedPublicationNotice')
  assert.strictEqual(notice.publicationStatus, h.publicationStatus)
  const readOnly = single(h, annual ? 'PublishedPeriodClient' : 'FastSummaryClient').publicationReadOnly
  assert.equal(notice.readOnly, readOnly)
  if (readOnly) { assert.match(html, /Solo lectura/); assert.match(html, /<button[^>]*disabled=""[^>]*>Actualizar<\/button>/) }
  else assert.match(html, /<button type="button" class="btn">Actualizar<\/button>/)
  if (annual) {
    assert.match(html, /Rentabilidad · Año/); assert.match(html, /mes abierto, fuera del acumulado/)
    assert.equal(mounted(h, 'InvoiceMissingPanel').length, 0, 'unchanged annual consumer has no invoice mount')
    assert.equal(mounted(h, 'CostReviewPanel').length, 0)
  } else {
    assert.match(html, /Mes abierto\./); assert.match(html, /Ver acumulado del año/)
    assert.match(html, /Archivo de revisión PR17 · superado por PR18/)
    const cost = single(h, 'CostReviewPanel'); assert.strictEqual(cost.review, h.review); assert.equal(cost.deferBody, true)
    const invoice = single(h, 'InvoiceMissingPanel'); assert.equal(invoice.period, h.summary.period); assert.equal(invoice.compact, true)
    assert.equal(invoice.initialData, undefined)
    assert.match(html, /Mes del servicio: Nov 2026\./)
    assert.match(html, /class="invoice-table invoice-compact"/)
    assert.doesNotMatch(html, /Consultando facturas;|No hay facturas pendientes en este periodo/)
  }
}

// Causal documento completo: misma página/readers, originales UI vs candidato UI.
for (const annual of [false, true]) test(`native real page ${annual ? 'anual' : 'mensual'}: full summary, 4 KPI, raíces/signos/pendientes, closed bodies, exact DTO/read traces vs original`, { timeout: 10000 }, async t => {
  const options = { params: annual ? { period: '2026' } : { month: '2026-11' }, userId: 9 }
  const next = documentHarness(options), original = documentHarness({ ...options, original: true, fixedPage: true })
  const before = JSON.stringify([next.summary, next.review, next.publicationStatus])
  const page = await next.page(); assert.equal(page.type, React.Suspense); assert.deepEqual(next.trace, [['auth']])
  next.loader.phase('document-render'); original.loader.phase('document-render')
  const currentStream = streamDocument(Promise.resolve(page), t), oldStream = streamDocument(original.page(), t)
  const [html, oldHtml] = await Promise.all([currentStream.done.promise, oldStream.done.promise])
  assert.deepEqual(currentStream.errors, []); assert.deepEqual(oldStream.errors, [])
  assertClosedDocument(next, html, annual)
  original.loader.assertClosed()
  assert.deepEqual(next.trace, original.trace, 'every reader argument and order, not merely names')
  assert.deepEqual(next.loader.telemetry, original.loader.telemetry)
  assert.deepEqual(next.trace, annual ? [['auth'], ['published', '2026']] : [
    ['auth'], ['cost-review'], ['checkedMonth', '2026-11', '2026-11'], ['cache-env', 'STAGING'], ['durable', '2026-11', 'summary']])
  const consumer = annual ? 'PublishedPeriodClient' : 'FastSummaryClient'
  assert.deepEqual(normalized(single(next, consumer)), normalized(single(original, consumer)), 'entire page-to-client DTO unchanged')
  assert.strictEqual(single(next, consumer).initialSummary, next.summary)
  assert.strictEqual(single(next, consumer).publicationStatus, next.publicationStatus)
  assert.equal(kpiMarkup(html), kpiMarkup(oldHtml), 'all four real KPI markup unchanged')
  const values = single(next, 'Kpis').items.map((item: any) => [item.label, item.value])
  assert.deepEqual(normalized(values), annual ? [['Facturación', '9.889 €'], ['Coste', '1.250 €'], ['Margen', '−321 €'], ['Después de personal', 'pendiente']]
    : [['Facturación', '−1.234 €'], ['Coste', '0 €'], ['Margen', 'pendiente'], ['Después de personal', '−78 €']])
  const label = annual ? 'Acumulado enero–2026-10' : 'Mes seleccionado'
  assert.deepEqual(rootRows(compactTable(html, label)), rootRows(compactTable(oldHtml, label)), 'all visible root values and signs unchanged')
  assert.ok(mounted(original, 'MetricDetail').length > 0, 'original really mounts closed detail bodies')
  assert.match(oldHtml, /data-summary-subgroup=/)
  if (!annual) { assert.match(oldHtml, /HIST_INVOICE_BODY/); assert.match(oldHtml, /ARCHIVO HISTÓRICO · NO VIGENTE/) }
  assert.equal(JSON.stringify([next.summary, next.review, next.publicationStatus]), before)
})

test('monthly owner: publication status/reference and enabled update remain; InvoiceMissing is REAL with same period/compact, no SSR effect', { timeout: 10000 }, async t => {
  const h = documentHarness(), stream = streamDocument(h.page(), t), html = await stream.done.promise
  assert.deepEqual(stream.errors, []); assertClosedDocument(h, html, false)
  assert.equal(single(h, 'DerivedPublicationNotice').readOnly, false)
  assert.equal(single(h, 'FastSummaryClient').publicationReadOnly, false)
  // Zero forbidden-fetch violations is only initial SSR, NOT removal of its HTTP effect.
  assert.ok(h.loader.imports.some(i => i.target === DIR + 'InvoiceMissingPanel.tsx'))
  assert.ok(h.loader.imports.some(i => i.target === 'components/io-ui/kit.tsx'))
})

for (const frontier of ['auth', 'params'] as const) test(`native page waits ${frontier} before readers/client data/document shell`, { timeout: 10000 }, async t => {
  const gate = deferred<any>(), h = documentHarness(frontier === 'auth' ? { authGate: gate } : {})
  const page = h.page(frontier === 'params' ? gate.promise : Promise.resolve({ period: '2026' }))
  const stream = streamDocument(page, t)
  await checkpoint()
  assert.deepEqual(h.trace, [['auth']]); assert.deepEqual(reads(h), [])
  assert.deepEqual(h.loader.presence, []); assert.deepEqual(stream.chunks, []); assert.equal(stream.ready, false)
  assert.equal(h.loader.imports.some(i => i.target === REPORT), false)
  gate.resolve(frontier === 'auth' ? { userId: 3 } : { period: '2026' })
  const html = await stream.done.promise
  assert.match(html, /Rentabilidad · Año/); assert.deepEqual(stream.errors, []); h.loader.assertClosed()
})
for (const deny of ['auth', 'acting'] as const) test(`native page ${deny} auth seam throws exact error: no readers or client data`, async () => {
  const h = documentHarness({ deny })
  await assert.rejects(h.page(), error => error === h.failure)
  assert.deepEqual(h.trace, [['auth']]); assert.deepEqual(reads(h), [])
  assert.deepEqual(h.loader.presence, [])
  assert.equal(h.loader.imports.some(i => i.target === REPORT), false); h.loader.assertClosed()
})
test('malformed/duplicate/mixed annual period rejected by REAL parser before any readers or client data', async () => {
  for (const params of [{ period: '2026-11' }, { period: ['2025', '2026'] }, { period: '2026', month: '2026-11' }]) {
    const h = documentHarness({ params })
    await assert.rejects(h.page(), (error: any) => error.code === 'NOT_FOUND')
    assert.deepEqual(h.trace, [['auth']]); assert.deepEqual(h.loader.presence, [])
    assert.equal(h.loader.imports.some(i => i.target === REPORT), false); h.loader.assertClosed()
  }
})

for (const miss of [true, false]) test(`durable ${miss ? 'MISS 503' : 'error identity'} propagates through native stream; neutral fallback, no legacy/rebuild or client data`, { timeout: 10000 }, async t => {
  const gate = deferred<void>(), options: Options = { miss, fail: miss ? undefined : 'durable', readerGate: gate }
  const h = documentHarness(options), stream = streamDocument(h.page(), t)
  await h.entered.promise
  const shell = await stream.shell.promise
  assert.match(shell, /Cargando el informe/); assert.match(shell, /aria-busy="true"/)
  assert.deepEqual(h.loader.presence, []); assert.deepEqual(stream.errors, [])
  gate.resolve(undefined)
  const html = await stream.done.promise
  assert.deepEqual(h.loader.presence, []); assert.equal(stream.errors.length, 1)
  assert.doesNotMatch(html, /Resumen de rentabilidad|fixed-source|HIST_INVOICE_BODY/)
  if (miss) { assert.equal(stream.errors[0].code, 'RUNTIME_PRESENTATION_MISSING'); assert.equal(stream.errors[0].status, 503); assert.equal(stream.errors[0].name, 'RentabilidadError') }
  else assert.strictEqual(stream.errors[0], h.failure)
  const fixed = documentHarness({ ...options, readerGate: undefined, fixedPage: true, env: { VERCEL_GIT_COMMIT_REF: 'other-preview' } })
  await assert.rejects(fixed.page(), (error: any) => error.code === stream.errors[0].code && error.status === stream.errors[0].status && error.message === stream.errors[0].message)
  assert.deepEqual(h.trace, fixed.trace)
  assert.deepEqual(reads(h), [['cost-review'], ['durable', '2026-11', 'summary']])
  h.loader.assertClosed(); fixed.loader.assertClosed()
})
test('published reader error propagates untouched, no monthly readers or client data', { timeout: 10000 }, async t => {
  const h = documentHarness({ params: { period: '2026' }, fail: 'published' }), stream = streamDocument(h.page(), t)
  await stream.done.promise
  assert.equal(stream.errors.length, 1); assert.strictEqual(stream.errors[0], h.failure)
  assert.deepEqual(h.trace, [['auth'], ['published', '2026']]); assert.deepEqual(h.loader.presence, [])
  h.loader.assertClosed()
})

// Fixed page oracle independent of source read: route/auth/params/readers were not changed.
const ORIGINAL_PAGE = `import { Suspense, type ReactNode } from 'react';
import { requireRentabilidadPage } from '@/lib/rentabilidad/auth';
import { INITIAL_PRODUCTS } from '@/lib/rentabilidad/types';
import { rentabilidadAutomationStatus } from '@/lib/rentabilidad/status';
import RentabilidadClient from './RentabilidadClient';
import FastSummaryClient from './FastSummaryClient';
import { getStagingCostReview } from '@/lib/rentabilidad/cost-review';
import { notFound } from 'next/navigation';
import { parsePublishedPeriodQuery } from './published-period-query';
import PublishedPeriodClient from './PublishedPeriodClient';
import { RentabilidadError } from '@/lib/rentabilidad/types';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export default async function RentabilidadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const started = Date.now();
  const auth = await requireRentabilidadPage();
  const publicationReadOnly = auth.userId !== 3 || process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1';
  const accessMs = Date.now() - started;
  const params = await searchParams;
  let year: string | undefined;
  if (params.period !== undefined) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
    try { year = parsePublishedPeriodQuery(query); } catch { notFound(); }
  }
  const read = () => readRentabilidadContent({ params, year, publicationReadOnly, started, accessMs });
  if (process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'staging') {
    return <Suspense fallback={<section aria-busy="true"><h1>Rentabilidad</h1><p role="status">Cargando el informe…</p></section>}>
      <RentabilidadReady read={read} />
    </Suspense>;
  }
  return read();
}
async function RentabilidadReady({ read }: { read: () => Promise<ReactNode> }) { return read(); }
async function readRentabilidadContent({ params, year, publicationReadOnly, started, accessMs }: {
  params: Record<string, string | string[] | undefined>; year?: string; publicationReadOnly: boolean; started: number; accessMs: number;
}) {
  if (year !== undefined) {
    const { readPublishedPeriodSummaryWithStatus } = await import('@/lib/rentabilidad/published-period-read');
    const { summary, publicationStatus } = await readPublishedPeriodSummaryWithStatus(year);
    return <PublishedPeriodClient initialSummary={summary} publicationStatus={publicationStatus} publicationReadOnly={publicationReadOnly} />;
  }
  const { getRentabilidadReport, checkedMonth } = await import('@/lib/rentabilidad/report');
  const { detailCacheEnvironment, readDetailCache } = await import('@/lib/rentabilidad/detail-cache-store');
  const costReview = await getStagingCostReview();
  const month = typeof params.month === 'string' && /^20\\d{2}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;
  const mode = params.mode === 'contratado' ? 'contratado' : 'real';
  if (mode === 'real') {
    const period = checkedMonth(month);
    if (detailCacheEnvironment() && /^2026-/.test(period)) {
      const { readDurableRuntimePresentation } = await import('@/lib/rentabilidad/durable-runtime-read');
      const presentation = await readDurableRuntimePresentation(period, 'summary');
      if (!presentation) throw new RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503);
      console.info('[rentabilidad-runtime]', JSON.stringify({ phase: 'ssr-summary-hit', period, accessMs, elapsedMs: Date.now() - started, bytes: Buffer.byteLength(JSON.stringify(presentation.payload)) }));
      return <FastSummaryClient initialSummary={presentation.payload} publicationStatus={presentation.publicationStatus} publicationReadOnly={publicationReadOnly} costReview={costReview} />;
    }
    const { readFastSummary } = await import('@/lib/rentabilidad/fast-summary-store');
    const summary = await readFastSummary(checkedMonth(month));
    if (summary) return <FastSummaryClient initialSummary={summary} costReview={costReview} />;
    if (detailCacheEnvironment() === 'STAGING') {
      const cached = await readDetailCache(checkedMonth(month), 'real');
      if (!cached) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);
      const { readDetailLivePresentation, publicDetailLivePresentation } = await import('@/lib/rentabilidad/detail-cache-live');
      const live = publicDetailLivePresentation(await readDetailLivePresentation());
      const initialReport = { ...cached.report, ...live, productCatalog: cached.report.productCatalog ?? INITIAL_PRODUCTS };
      const { readReconciliationReport } = await import('@/lib/rentabilidad/reconciliation-report');
      const { readRedCostPresentation } = await import('@/lib/rentabilidad/red-cost-presentation-reader');
      const { readAnnualServicesRuntime } = await import('@/lib/rentabilidad/annual-services-store');
      return <RentabilidadClient initialReport={await readAnnualServicesRuntime(await readRedCostPresentation(await readReconciliationReport(initialReport)))} costReview={costReview} />;
    }
  }
  const report = await getRentabilidadReport(month, mode);
  const initialReport = { ...report, productCatalog: report.productCatalog ?? INITIAL_PRODUCTS, syncStatus: report.syncStatus ?? rentabilidadAutomationStatus(report.runs ?? []) };
  const { readReconciliationReport } = await import('@/lib/rentabilidad/reconciliation-report');
  const { readRedCostPresentation } = await import('@/lib/rentabilidad/red-cost-presentation-reader');
  const { readAnnualServicesRuntime } = await import('@/lib/rentabilidad/annual-services-store');
  return <RentabilidadClient initialReport={await readAnnualServicesRuntime(await readRedCostPresentation(await readReconciliationReport(initialReport)))} costReview={costReview} />;
}
`

// Owner-captured original three runtimes; literals only, no external runtime dependency.
const ORIGINAL_RUNTIME: Record<string, string> = {
  "app/admin/rentabilidad/CompactBusinessSummary.tsx": "'use client';\nimport { Fragment, useId, useState, type ReactNode } from 'react';\nimport './compact-summary.css';\n\n/** Presentación exclusivamente: los importes y porcentajes ya vienen calculados en el DTO. */\nexport const COMPACT_SUMMARY_COLUMNS = [\n  ['income', 'Facturación'],\n  ['cost', 'Coste'],\n  ['margin', 'Margen'],\n  ['marginPct', 'Margen %'],\n  ['afterPersonal', 'Después de personal'],\n  ['afterPersonalMarginPct', 'Después de personal %'],\n] as const;\nexport type CompactSummaryField = (typeof COMPACT_SUMMARY_COLUMNS)[number][0];\nexport const PERSONAL_SCOPE_NOTE = 'Personal imputado: David (91 %) y Esteve. Técnicos de Draxton incluidos en el coste de Draxton. Estructura (Lorena y dirección) no incluida.';\n\nexport interface CompactSummaryRow<Metric> {\n  id: string;\n  label: string;\n  metric?: Metric | null;\n  detail?: ReactNode;\n  subgroups?: CompactSummaryRow<Metric>[];\n  total?: boolean;\n  onSelect?: () => void;\n}\n\n/** Sin fetch, motores, sumas, ratios ni sustitución de null por cero.\n * Los adaptadores conservan la validación y el formato de su DTO, sin un shape numérico impuesto.\n * Detalle y subgrupos quedan ocultos también en SSR hasta una acción explícita de React.\n */\nexport default function CompactBusinessSummary<Metric>({ rows, label, value, classForValue, zero, personalNote = true }: {\n  rows: CompactSummaryRow<Metric>[];\n  label: string;\n  value: (metric: Metric | null | undefined, field: CompactSummaryField) => ReactNode;\n  classForValue?: (metric: Metric | null | undefined, field: CompactSummaryField) => string | undefined;\n  zero?: (metric: Metric | null | undefined) => boolean;\n  personalNote?: boolean;\n}) {\n  const instanceId = useId();\n  const [expanded, setExpanded] = useState<Record<string, boolean>>({});\n  const toggle = (id: string) => setExpanded(current => ({ ...current, [id]: !current[id] }));\n  let visibleIndex = 0;\n  function renderRow(row: CompactSummaryRow<Metric>, parent?: CompactSummaryRow<Metric>, parentVisible = true, parentKey = '', root = row, depth = 0): ReactNode {\n    const rowKey = parentKey ? `${parentKey}/${row.id}` : row.id;\n    const open = expanded[rowKey] === true;\n    const visible = parentVisible && (!parent || expanded[parentKey] === true);\n    const rowId = `${instanceId}-${rowKey}-row`;\n    const detailId = `${instanceId}-${rowKey}-detail`;\n    const hasDetail = !!row.detail;\n    const hasSubgroups = !!row.subgroups?.length;\n    const controls = [hasDetail ? detailId : '', ...(row.subgroups ?? []).map(child => `${instanceId}-${rowKey}/${child.id}-row`)].filter(Boolean).join(' ');\n    const stripe = visible && visibleIndex++ % 2 === 1;\n    const classes = ['compact-summary-row', row.total ? 'tot compact-summary-total' : '', parent ? 'sub compact-summary-subgroup' : '', stripe ? 'compact-summary-stripe' : '', zero?.(row.metric) === true ? 'compact-summary-zero' : ''].filter(Boolean).join(' ');\n    return <Fragment key={rowKey}>\n      <tr id={rowId} className={classes} hidden={visible ? undefined : true}\n        data-business-block={parent || row.total ? undefined : row.id}\n        data-summary-subgroup={parent ? row.id : undefined}\n        data-summary-parent={parent?.id}\n        data-installation-subgroup={parent && /^inst/i.test(root.id) ? row.id : undefined}>\n        <th scope=\"row\" style={{ paddingLeft: parent ? 12 + 16 * depth : undefined }}>\n          <span className=\"compact-summary-label\">\n            {row.onSelect ? <button type=\"button\" className=\"lnk\" title={`Filtrar documentos de ${row.label}`} onClick={row.onSelect}>{row.label}</button> : <span>{row.label}</span>}\n            {(hasDetail || hasSubgroups) && <button type=\"button\" className=\"compact-summary-toggle\" title={`${open ? 'Ocultar' : 'Ver'} detalle de ${row.label}`} aria-expanded={open} aria-controls={controls} aria-label={`Ver detalle de ${row.label}`} onClick={() => toggle(rowKey)}>\n              <svg width=\"14\" height=\"14\" viewBox=\"0 0 16 16\" fill=\"none\" aria-hidden=\"true\" focusable=\"false\"><path d={open ? 'm4 10 4-4 4 4' : 'm4 6 4 4 4-4'} stroke=\"currentColor\" strokeWidth=\"1.5\" strokeLinecap=\"round\" strokeLinejoin=\"round\" /></svg>\n            </button>}\n          </span>\n        </th>\n        {COMPACT_SUMMARY_COLUMNS.map(([field]) => <td className={['n', classForValue?.(row.metric, field)].filter(Boolean).join(' ')} key={field} data-summary-field={field}>{value(row.metric, field)}</td>)}\n      </tr>\n      {hasDetail && <tr id={detailId} className=\"compact-summary-detail\" hidden={!visible || !open} data-summary-detail={row.id}><td colSpan={COMPACT_SUMMARY_COLUMNS.length + 1}>{row.detail}</td></tr>}\n      {row.subgroups?.map(subgroup => renderRow(subgroup, row, visible, rowKey, root, depth + 1))}\n    </Fragment>;\n  }\n  return <>\n    <div className=\"tablewrap compact-summary\"><table aria-label={label}>\n      <colgroup><col className=\"compact-summary-col-label\" />{COMPACT_SUMMARY_COLUMNS.map(([field]) => <col key={field} className={/Pct$/.test(field) ? 'compact-summary-col-percent' : 'compact-summary-col-money'} />)}</colgroup>\n      <thead><tr><th scope=\"col\">Bloque</th>{COMPACT_SUMMARY_COLUMNS.map(([field, heading]) => <th scope=\"col\" className=\"n\" key={field}>{heading}</th>)}</tr></thead>\n      <tbody>{rows.map(row => renderRow(row))}</tbody>\n    </table></div>\n    {personalNote && <p className=\"small muted\" role=\"note\" data-personal-scope>{PERSONAL_SCOPE_NOTE}</p>}\n  </>;\n}\n",
  "app/admin/rentabilidad/FastSummaryClient.tsx": "'use client';\nimport { useEffect, useRef, useState, type ReactNode } from 'react';\nimport dynamic from 'next/dynamic';\nimport { IoShell, Kpis, Note, TopBar, monthLabel } from '@/components/io-ui/kit';\nimport type { FastSummary, FastMaterial } from '@/lib/rentabilidad/fast-summary';\nimport type { CostReview } from '@/lib/rentabilidad/cost-review';\nimport CostReviewPanel, { CostReviewLink } from './CostReviewPanel';\nimport CompactBusinessSummary, { COMPACT_SUMMARY_COLUMNS, type CompactSummaryRow } from './CompactBusinessSummary';\nimport { summaryValue, summaryMetricClass, summaryZeroMetric } from './summary-format';\nimport PeriodModeSelector from './PeriodModeSelector';\nimport DerivedPublicationNotice from './DerivedPublicationNotice';\nimport InvoiceMissingPanel from './InvoiceMissingPanel';\nimport type { DerivedPublicationStatus } from '@/lib/rentabilidad/derived-publication-status';\n\nexport const SUMMARY_PLAIN_UI_STYLES = `.io-ui .summary-plain-kpis .kpis{grid-template-columns:repeat(4,minmax(0,1fr))}.io-ui .summary-plain-intro{padding-block:10px;margin-block:0}.io-ui .summary-plain-kpis .kpi .s{white-space:normal}@media(max-width:760px){.io-ui .summary-plain-kpis .kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.io-ui .summary-plain-kpis .kpi .v{font-size:20px}}`;\n\nconst StructureGroupPanel = dynamic(() => import('./StructureGroupPanel'), { loading: () => <p role=\"status\">Cargando costes de estructura…</p> });\n\nfunction DeferredSummaryDetails({ title, children }: { title: string; children: ReactNode }) {\n  const [open, setOpen] = useState(false);\n  return <details className=\"fold\" onToggle={event => setOpen(event.currentTarget.open)}>\n    <summary>{title}</summary>{open && <div className=\"foldbody\">{children}</div>}\n  </details>;\n}\n\nconst LegacyClient = dynamic(() => import('./RentabilidadClient'), { loading: () => <p role=\"status\">Cargando el detalle…</p> });\nconst labels: Record<string, string> = {\n  IO_TELECOM: 'IO telecom', DRAXTON_RECURRENTE: 'Draxton recurrente',\n  INSTALACIONES_PROYECTOS: 'Instalaciones y proyectos', IT_EXTERNO: 'IT fuera de Draxton',\n  MAYORISTA: 'Mayorista', SIN_CLASIFICAR: 'Sin clasificar', TOTAL: 'Total · incluye sin clasificar',\n  PUENTE_CONCILIACION: 'Ajuste de conciliación', INSTALACIONES_DRAXTON: 'Instalaciones Draxton',\n  INSTALACIONES_RESTO: 'Instalaciones resto de clientes',\n};\nconst detailFields = [\n  ...COMPACT_SUMMARY_COLUMNS,\n  ['weightPct', 'Peso %'], ['weightInBlockPct', 'Peso dentro del bloque %'],\n  ['knownCost', 'Coste conocido'], ['estimatedCost', 'Coste estimado · no documentado'],\n  ['marginIncome', 'Ingreso usado en margen'], ['excludedMarginIncome', 'Ingreso excluido del margen'],\n  ['personal', 'Personal agregado'],\n] as const;\nconst format = (v: unknown, field = '') => summaryValue(v, field, 2);\nconst compactFormat = (v: unknown, field = '') => summaryValue(v, field);\ntype SummaryMetric = FastSummary['selected']['total'] & { summaryCostPart?: boolean };\nfunction status(row: SummaryMetric) {\n  if (row.provisional) return row.cost === null ? 'Pendiente: falta confirmar el coste' : 'Estimado: hay costes pendientes';\n  if (row.status === 'OBSERVADO_NO_CONSOLIDABLE') return 'Pendiente de conciliar';\n  if (row.status === 'ESTIMADO') return 'Estimado: falta confirmar el coste';\n  if (row.status === 'PENDIENTE') return 'Pendiente: faltan datos';\n  if (row.income === null || row.cost === null || row.margin === null) return 'Pendiente: faltan datos';\n  if (row.personal === null || row.afterPersonal === null) return 'Pendiente: falta el coste de personal';\n  return 'Real: importes confirmados';\n}\nfunction Material({ value }: { value: FastMaterial | null }) {\n  if (!value) return <p className=\"small\">Material pendiente de confirmar. La falta de datos no significa coste cero.</p>;\n  return <div className=\"small\" aria-label=\"Material agregado\"><b>Material · se muestra aparte, no se suma de nuevo al coste</b>\n    <p>Conocido {format(value.knownMaterial)} · coste completo {format(value.fullMaterialCost)} · margen tras material sin personal {format(value.marginAfterMaterial)} · cobertura {format(value.coverage, 'weightPct')}</p>\n    <p>{value.pendingCount} pendientes · {value.completeCount} completos · {value.outsidePilotDocumentCount} documentos fuera del alcance revisado · {value.blockDocumentCount} documentos del bloque. {value.materialComplete ? 'Material confirmado en este grupo.' : 'Material incompleto: no representa el resultado de la empresa.'}</p>\n  </div>;\n}\nfunction MetricDetail({ row }: { row: SummaryMetric }) {\n  return <div className=\"small\">\n    <p><span className=\"pill mod\">{status(row)}</span>{row.costStatus && <> · {row.costStatus === 'MANUAL' ? 'Coste revisado manualmente' : row.costStatus === 'DOCUMENTAL' ? 'Coste documentado' : row.costStatus === 'ESTIMADO' ? 'Coste estimado, no documentado' : 'Coste pendiente'}</>}</p>\n    <dl>{detailFields.map(([field, label]) => <div key={field}><dt>{label}</dt><dd>{format(row[field], field)}{field === 'personal' && row.personalEstimated && ' · Personal estimado'}{field === 'knownCost' && row.costCoverageComplete === false && ' · parcial · no es coste completo'}</dd></div>)}</dl>\n    {row.excludedMarginBlocks?.map(block => <p key={block.id}>{labels[block.id]}: {format(block.income)} excluido del margen · coste pendiente</p>)}\n    {row.draxtonTelecomSubgroups?.map(subgroup => <p key={subgroup.id}>{subgroup.label}: {format(subgroup.income)} · incluido en el bloque, no adicional</p>)}\n  </div>;\n}\nfunction summaryRow(row: SummaryMetric): CompactSummaryRow<SummaryMetric> {\n  const wholesaleParts: CompactSummaryRow<SummaryMetric>[] | undefined = row.id === 'MAYORISTA' ? ([\n    ['MAYORISTA_CONOCIDO', 'Coste documentado / manual', 'knownCost'],\n    ['MAYORISTA_ESTIMADO', 'Coste estimado (92 %)', 'estimatedCost'],\n  ] as const).map(([id, label, field]) => ({\n    id, label, metric: { ...row, summaryCostPart: true, income: null, cost: row[field], margin: null, marginPct: null, personal: null, afterPersonal: null, afterPersonalMarginPct: null },\n    detail: <p className=\"small\">{label}: {format(row[field])}. Importe incluido en Mayorista, no adicional. No se reparte por proveedor sin evidencia; las demás columnas no aplican a una parte del coste.</p>,\n  })) : undefined;\n  return {\n    id: row.id, label: labels[row.id] ?? 'Otros ingresos y costes', metric: row, total: row.id === 'TOTAL',\n    detail: <><MetricDetail row={row} />{row.installationSubgroups?.length ? <p className=\"small muted\">Instalaciones Draxton + Instalaciones resto de clientes = Instalaciones y proyectos. Los subgrupos están incluidos en el bloque; no se suman otra vez al consolidado.</p> : null}</>,\n    subgroups: row.installationSubgroups?.map(summaryRow) ?? wholesaleParts,\n  };\n}\n/** API preservada: una única proyección pública, tanto mes como acumulado. */\nexport function FastSummaryTables({ summary, annualOnly = false }: { summary: FastSummary; annualOnly?: boolean }) {\n  return <>{([\n    ['Mes seleccionado', summary.selected, summary.selectedMaterial],\n    [`Acumulado enero–${summary.ytd.closedThrough ?? summary.period}`, summary.ytd, summary.ytdMaterial],\n  ] as const).filter((_, index) => !annualOnly || index === 1).map(([title, period, material], index) => {\n    const content = <section className=\"panel\" key={title}>\n    <h2>{title}</h2>\n    {period.periodState?.state === 'ABIERTO' && <p role=\"status\"><strong>Mes abierto.</strong> Margen y resultado pendientes; los costes disponibles no indican una pérdida definitiva.</p>}\n    <CompactBusinessSummary<SummaryMetric> label={title} rows={[...period.blocks, period.unclassified, period.total].map(summaryRow)} value={(row, field) => row?.summaryCostPart && field !== 'cost' ? '—' : compactFormat(row?.[field], field)} classForValue={summaryMetricClass} zero={summaryZeroMetric} />\n    <p className=\"small\">Incluye costes pendientes y estimados. La falta de datos no significa cero.</p>\n    <DeferredSummaryDetails title=\"Ver material y conciliación\">\n      <Material value={material} />\n      <p className=\"small\">Conciliación fiscal pendiente. {period.reconciliation.overlap === 'VERIFIED_DISJOINT' ? 'Se ha comprobado que no hay ingresos duplicados entre los grupos.' : 'Falta comprobar si hay ingresos duplicados entre los grupos.'} Diferencia con el libro de facturas: {format(period.reconciliation.ledgerToAnalyticalDifference)}. Los ingresos con coste pendiente se muestran, pero no se incluyen en el margen. La falta de datos no significa cero.</p>\n      <p className=\"small\">El margen y su porcentaje usan sólo los ingresos con coste confirmado, no toda la facturación. Se mantienen los importes negativos, los grupos incluidos y el personal estimado. No es cierre fiscal ni beneficio definitivo.</p>\n      {period.periodState && <p className=\"small\">{period.periodState.state === 'ABIERTO' ? 'Mes abierto' : 'Acumulado de meses cerrados'} · datos a {period.periodState.asOf}.</p>}\n      {period.bridge && <><h3>Ajuste de conciliación · no se suma al total</h3><MetricDetail row={period.bridge} /><dl>{COMPACT_SUMMARY_COLUMNS.map(([field, label]) => <div key={field}><dt>{label}</dt><dd>{format(period.bridge?.[field], field)}</dd></div>)}</dl></>}\n    </DeferredSummaryDetails>\n    {summary.structure && <DeferredSummaryDetails title=\"Ver costes de estructura\"><StructureGroupPanel report={summary.structure} period={period.month ?? summary.period} annual={annualOnly} /></DeferredSummaryDetails>}\n  </section>;\n    return !annualOnly && index === 1 ? <DeferredSummaryDetails key={title} title=\"Ver acumulado del año\">{content}</DeferredSummaryDetails> : content;\n  })}</>;\n}\n/** The first SSR contains only this public DTO. No legacy fetch until an explicit view/action/hash. */\nexport default function FastSummaryClient({ initialSummary, costReview, publicationStatus, publicationReadOnly = false }: { initialSummary: FastSummary; costReview?: CostReview | null; publicationStatus?: DerivedPublicationStatus; publicationReadOnly?: boolean }) {\n  const [legacyView, setLegacyView] = useState<any>('resumen');\n  const [legacy, setLegacy] = useState<any>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');\n  const period = initialSummary.period;\n  const pending = useRef<Promise<void> | null>(null), loaded = useRef<any>(null), desiredView = useRef<string | null>('resumen');\n  function showSummary() {\n    desiredView.current = null; setLegacy(null); setLegacyView('resumen');\n    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#resumen`);\n  }\n  async function open(view: string) {\n    desiredView.current = view; setLegacyView(view); setError('');\n    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${view}`);\n    if (loaded.current) { setLegacy(loaded.current); return; }\n    if (pending.current) return pending.current;\n    setBusy(true);\n    pending.current = (async () => {\n      try {\n        const response = await fetch(`/api/admin/rentabilidad?${new URLSearchParams({ month: period, mode: 'real' })}`, { cache: 'no-store', credentials: 'same-origin' });\n        const data = await response.json(); if (!response.ok) throw Error('No se pudo cargar el detalle. Comprueba el acceso y vuelve a intentarlo.');\n        loaded.current = data;\n        if (desiredView.current !== null) { setLegacyView(desiredView.current); setLegacy(data); }\n      } catch (e) { setError((e as Error).message); } finally { pending.current = null; setBusy(false); }\n    })();\n    return pending.current;\n  }\n  useEffect(() => { const hash = window.location.hash.slice(1); if (['productos', 'clientes', 'meses', 'alertas', 'excel', 'imputaciones', 'draxton', 'reglas', 'estado'].includes(hash)) void open(hash); }, []);\n  if (legacy) return <LegacyClient initialReport={legacy} initialView={legacyView} costReview={costReview} publicationReadOnly={publicationReadOnly} />;\n  const total = initialSummary.selected.total;\n  return <IoShell>\n    <style>{SUMMARY_PLAIN_UI_STYLES}</style>\n    <TopBar eyebrow=\"Rentabilidad\" controls={<>\n      <label>Mes <input type=\"month\" aria-label=\"Mes del resumen\" defaultValue={period} min={`${period.slice(0, 4)}-01`} max={`${period.slice(0, 4)}-12`} onChange={e => { if (/^20\\d{2}-(0[1-9]|1[0-2])$/.test(e.target.value)) window.location.assign(`/admin/rentabilidad?${new URLSearchParams({ month: e.target.value, mode: 'real' })}`); }} /></label>\n      <PeriodModeSelector month={period} />\n      <a className=\"btn\" href={`/admin/rentabilidad?month=${period}&mode=contratado`}>Contratado</a>\n      <button type=\"button\" className=\"btn\" onClick={() => void open('resumen')}>Acciones del mes</button>\n    </>} tabs={<nav className=\"tabs\" aria-label=\"Vistas\">\n      <a href=\"#resumen\" aria-current={legacyView === 'resumen' ? 'page' : undefined} onClick={e => { e.preventDefault(); showSummary(); }}>Resumen</a>\n      {[\n        ['productos', 'Por producto'], ['clientes', 'Por cliente'], ['meses', 'Mes a mes'],\n        ['alertas', 'Alertas'], ['excel', 'Comparar con Excel'], ['imputaciones', 'Reglas de imputación'],\n        ['draxton', 'Draxton (grupo)'], ['estado', 'Estado'],\n      ].map(([view, label]) => <a key={view} href={`#${view}`} aria-current={legacyView === view ? 'page' : undefined} onClick={e => { e.preventDefault(); void open(view); }}>{label}</a>)}\n      <a href={`/admin/rentabilidad/conciliacion?month=${period}`}>Conciliación por proveedor</a>\n      {costReview && <CostReviewLink />}\n    </nav>}>\n      <p className=\"wrap summary-plain-intro\">Consulta los ingresos, costes y resultados del mes. Elige un mes y abre una fila para ver su detalle.</p>\n      <div className=\"summary-plain-kpis\"><Kpis items={[\n        { label: 'Facturación', value: compactFormat(total.income), sub: `${monthLabel(period)} · incluye sin clasificar` },\n        { label: 'Coste', value: compactFormat(total.cost), sub: 'Mes seleccionado' },\n        { label: 'Margen', value: compactFormat(total.margin), sub: 'Antes de personal' },\n        { label: 'Después de personal', value: compactFormat(total.afterPersonal), sub: 'Mes seleccionado' },\n      ]} /></div>\n    </TopBar>\n    <main className=\"wrap\"><section className=\"view\" aria-label=\"Resumen de rentabilidad\">\n      {costReview && <CostReviewPanel review={costReview} />}\n      <DerivedPublicationNotice publicationStatus={publicationStatus} readOnly={publicationReadOnly} />\n      <InvoiceMissingPanel period={period} compact />\n      {busy && <Note><span role=\"status\">Cargando el detalle. El resumen sigue disponible.</span></Note>}{error && <Note tone=\"bad\"><span role=\"alert\">No se pudo cargar el detalle.</span> <button type=\"button\" className=\"btn\" onClick={() => void open(legacyView)}>Volver a intentar</button></Note>}\n      <div className=\"row\" style={{ justifyContent: 'space-between' }}><h1>Rentabilidad · {monthLabel(period)}</h1><span className=\"pill mod\">Provisional · incluye estimaciones</span></div>\n      <FastSummaryTables summary={initialSummary} />\n      <details className=\"fold\"><summary>Ver documentos y origen de los datos</summary><div className=\"foldbody\">\n        <p className=\"small\">El detalle muestra los documentos que respaldan estas cifras, según tus permisos.</p>\n        <button type=\"button\" className=\"btn\" onClick={() => void open('resumen')}>Abrir documentos y detalle</button>\n      </div></details>\n    </section></main>\n  </IoShell>;\n}\n",
  "app/admin/rentabilidad/CostReviewPanel.tsx": "'use client';\nimport { useEffect, useRef, useState } from 'react';\nimport type { CostReview } from '@/lib/rentabilidad/cost-review';\n\nconst HASH = '#revision-costes';\nconst PAGE_SIZE = 25;\nconst topicLabels = { ZOOM: 'Zoom / Westelco', TELEFONICA: 'Telefónica · sede / línea', CLASIFICACION: 'Clasificación · residual / IT' } as const;\nconst money = (value: number | null) => value === null || !Number.isFinite(value) ? 'pendiente' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 }).format(value);\nconst monthColumns = [\n  ['zoomIncome', 'Ingreso Zoom · PR17'], ['zoomCostBefore', 'Coste Zoom · PR17'], ['zoomCostProposed', 'Fuentes Zoom colocadas · hipótesis, no coste total'],\n  ['ioAfterBefore', 'IO después de personal · PR17'], ['ioAfterProposed', 'IO después de personal · hipótesis Zoom'],\n  ['consolidatedAfterBefore', 'Consolidado después de personal · PR17'], ['consolidatedAfterProposed', 'Consolidado después de personal · hipótesis Zoom'],\n] as const;\n\n/** Semicolon CSV, quoted and formula-safe. null remains pending, never zero. */\nexport function costReviewCsv(review: CostReview): string {\n  const cell = (value: string | number | null): string => {\n    const raw = value === null ? 'pendiente' : String(value);\n    const safe = typeof value === 'string' && /^[\\s\\uFEFF]*[=+\\-@]/.test(raw) ? `'${raw}` : raw;\n    return `\"${safe.replace(/\"/g, '\"\"')}\"`;\n  };\n  const rows: Array<Array<string | number | null>> = [\n    ['Archivo de revisión previa PR17', 'SUPERADO_POR_DECISION_VICTOR_PR18_20261206_1800'], ['Estado histórico', 'PROPUESTA_NO_APLICADA'], ['Versión', review.version], ['Fuente', review.sourceLabel], ['Corte', review.asOf],\n    ['Comparativa contra PR17 publicado; propuesta no guardada; diciembre abierto y costes pendientes preservados'],\n    ...review.summary.map(line => ['Resumen', line]), [],\n    ['Mes', ...monthColumns.map(([, label]) => label), 'Nota'],\n    ...review.months.map(row => [row.month, ...monthColumns.map(([key]) => row[key]), row.note]), [],\n    ['Tema', 'Proveedor', 'Factura', 'Fecha', 'Cliente / sede empresarial', 'Base EUR', 'Bloque actual', 'Bloque propuesto', 'Evidencia', 'Estado de evidencia'],\n    ...review.invoices.map(row => [row.topic, row.provider, row.number, row.date, row.client, row.base, row.currentBlock, row.proposedBlock, row.evidence, row.state]), [],\n    ...review.pending.map(line => ['Pendiente', line]),\n  ];\n  return '\\uFEFF' + rows.map(row => row.map(cell).join(';')).join('\\r\\n') + '\\r\\n';\n}\n\nfunction openReviewAnchor() {\n  const panel = document.getElementById('revision-costes');\n  if (panel instanceof HTMLDetailsElement) panel.open = true;\n}\n\n/** Native anchor, including repeated clicks on the same hash. No view/fetch. */\nexport function CostReviewLink() {\n  return <a href={HASH} onClick={openReviewAnchor}>Revisión de costes</a>;\n}\n\nexport default function CostReviewPanel({ review }: { review: CostReview }) {\n  const panel = useRef<HTMLDetailsElement>(null);\n  const [topic, setTopic] = useState<'TODOS' | CostReview['invoices'][number]['topic']>('TODOS');\n  const [page, setPage] = useState(0);\n  useEffect(() => {\n    const readHash = () => {\n      if (window.location.hash !== HASH || !panel.current) return;\n      panel.current.open = true;\n      panel.current.scrollIntoView({ block: 'start' });\n    };\n    readHash();\n    window.addEventListener('hashchange', readHash);\n    return () => window.removeEventListener('hashchange', readHash);\n  }, [review.version]);\n  const invoices = review.invoices.filter(row => topic === 'TODOS' || row.topic === topic);\n  const visible = invoices.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);\n  function download() {\n    const url = URL.createObjectURL(new Blob([costReviewCsv(review)], { type: 'text/csv;charset=utf-8' }));\n    const link = document.createElement('a');\n    link.href = url;\n    link.download = 'archivo-revision-pr17-superada-por-pr18.csv';\n    document.body.appendChild(link);\n    link.click();\n    link.remove();\n    setTimeout(() => URL.revokeObjectURL(url), 1000);\n  }\n  return <details id=\"revision-costes\" className=\"panel\" ref={panel}>\n    <summary><strong>Archivo de revisión PR17 · superado por PR18</strong></summary>\n    <p role=\"note\"><strong>ARCHIVO HISTÓRICO · NO VIGENTE.</strong> La decisión de Víctor del 06/12 a las 18:00 sustituye esta propuesta. PR18 casa Zoom por cliente final sin exigir cuenta, licencia ni período; los abonos de Telefónica se quedan en IO y se descartan los escenarios A y B. Abril e IT 5125 se corrigen en el informe PR18.</p>\n    <p className=\"small\">Fuente: {review.sourceLabel} · corte: {review.asOf} · versión: {review.version}.</p>\n    <p>Se conserva únicamente la evidencia y la hipótesis de la revisión anterior a esa decisión. Sus estados pendientes y sus simulaciones no describen PR18. No guarda, aplica ni recalcula cambios. Consulta el resumen vigente y Por producto · Zoom para las cifras actuales.</p>\n    <ul>{review.summary.map((line, index) => <li key={index}>{line}</li>)}</ul>\n    <p className=\"small\">Archivo anterior: Zoom / Westelco proponía casar el coste con su venta, sin mensualizar. Residual de abril e IT de enero–febrero estaban pendientes. Estas limitaciones y la propuesta Telefónica quedaron superadas por la decisión indicada.</p>\n    <h2>Comparativa histórica · hipótesis anterior a la aprobación PR18</h2>\n    <p><strong>Hipótesis histórica, no resultado PR18.</strong> Esta tabla no incluye el mapa completo confirmado después por Víctor ni las correcciones de clasificación. Personal y estimaciones estaban congelados. El cero en «fuentes colocadas» no certificaba coste total ni margen Zoom; no debe utilizarse como comparativa vigente.</p>\n    <div className=\"tablewrap\"><table aria-label=\"Comparativa mensual de propuesta no aplicada\">\n      <thead><tr><th scope=\"col\">Mes</th>{monthColumns.map(([key, label]) => <th scope=\"col\" className=\"n\" key={key}>{label}</th>)}<th scope=\"col\">Nota / pendientes</th></tr></thead>\n      <tbody>{review.months.map(row => <tr key={row.month}><th scope=\"row\">{row.month}</th>{monthColumns.map(([key]) => <td className=\"n\" key={key}>{money(row[key])}</td>)}<td style={{ whiteSpace: 'normal', minWidth: 220 }}>{row.note}</td></tr>)}</tbody>\n    </table></div>\n    <h2>Inventario de facturas · evidencia y propuesta</h2>\n    <p className=\"small\">ACREDITADO describe la evidencia de la fila; no significa que se haya aplicado el cambio. Sólo referencias empresariales mínimas, sin OCR ni datos de líneas personales.</p>\n    <label>Tema <select value={topic} onChange={event => { setTopic(event.target.value as typeof topic); setPage(0); }}>\n      <option value=\"TODOS\">Todos</option>{Object.entries(topicLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}\n    </select></label>\n    <div className=\"tablewrap\"><table aria-label=\"Inventario de facturas de la propuesta\">\n      <thead><tr>{['Tema', 'Proveedor', 'Factura', 'Fecha', 'Cliente / sede empresarial', 'Base EUR', 'Bloque actual', 'Bloque propuesto · no aplicado', 'Evidencia', 'Estado de evidencia'].map(label => <th scope=\"col\" key={label}>{label}</th>)}</tr></thead>\n      <tbody>{visible.map((row, index) => <tr key={`${row.topic}-${row.number}-${index}`}>\n        <td>{topicLabels[row.topic]}</td><td>{row.provider}</td><th scope=\"row\">{row.number}</th><td>{row.date}</td><td>{row.client}</td><td className=\"n\">{money(row.base)}</td>\n        <td>{row.currentBlock}</td><td>{row.proposedBlock}</td><td style={{ whiteSpace: 'normal', minWidth: 240 }}>{row.evidence}</td><td>{row.state}</td>\n      </tr>)}{visible.length === 0 && <tr><td colSpan={10}>Sin facturas en este tema.</td></tr>}</tbody>\n    </table></div>\n    <div className=\"row\"><span className=\"small\">{invoices.length} facturas · página {page + 1} de {Math.max(1, Math.ceil(invoices.length / PAGE_SIZE))}</span>\n      <button type=\"button\" disabled={page === 0} onClick={() => setPage(current => current - 1)}>Anterior</button>\n      <button type=\"button\" disabled={(page + 1) * PAGE_SIZE >= invoices.length} onClick={() => setPage(current => current + 1)}>Siguiente</button>\n    </div>\n    <h2>Pendientes registrados en la revisión anterior</h2>\n    <ul>{review.pending.map((line, index) => <li key={index}>{line}</li>)}</ul>\n    <button type=\"button\" onClick={download}>Exportar CSV · propuesta no aplicada</button>\n    <p className=\"small\">Descarga local de la comparativa, todas las facturas y pendientes, sin filtrar; no envía datos ni guarda cambios.</p>\n  </details>;\n}\n"
}
