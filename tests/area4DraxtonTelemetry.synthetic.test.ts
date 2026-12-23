import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { runInThisContext } from 'node:vm'
import ts from 'typescript'

// Synthetic only: no database/client construction, SQL execution, real auth,
// network, private files or writes. These tests are not production measurements.
const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const TELEMETRY = 'lib/area4/draxton-performance-telemetry.ts'
const PREFIX = '/api/admin/clientes/ggcc/draxton/'
const routes = ['actualizaciones', 'guardias', 'organigrama', 'personal-contrato']
const marker = 'area4-performance-v1 '
const PRIVATE = 'SYNTHETIC_SQL_TOKEN_EMAIL_SENTINEL@example.invalid'
type Value = Record<string, any>
function evaluate(source: string, modules: Value, env: Value, globals: Value, logger: Value, performance: Value): Value {
  const exports: Value = {}
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  const execute = runInThisContext(`(function(exports,require,process,globalThis,console,performance){\n${code}\n})`)
  execute(exports, (name: string) => {
    if (Object.prototype.hasOwnProperty.call(modules, name)) return modules[name]
    throw new Error('Uninjected synthetic dependency: ' + name)
  }, { env }, globals, logger, performance)
  return exports
}
function harness(environment = 'production') {
  const env = { VERCEL_ENV: environment }, globals = {}, lines: string[] = []
  let clocks = 0, loggerThrows = false
  const performance = { now: () => ++clocks }
  const logger = { info: (line: string) => {
    if (loggerThrows) throw new Error(PRIVATE)
    assert.equal(typeof line, 'string'); lines.push(line)
  }, error: () => {}, warn: () => {} }
  const chunk = () => evaluate(read(TELEMETRY), { 'node:async_hooks': { AsyncLocalStorage } }, env, globals, logger, performance)
  const telemetry = chunk()
  const client = (module = telemetry) => {
    const middlewares: any[] = []
    const target = { $use: (middleware: any) => middlewares.push(middleware) }
    module.installDraxtonPerformancePrisma(target)
    const call = (action = 'findMany', next: (params: any) => any = async () => [], params: any = { action }) => {
      let calls = 0
      const terminal = (value: any) => { calls++; assert.equal(value, params); return next(value) }
      const outcome = middlewares.length ? middlewares[0](params, terminal) : terminal(params)
      return Promise.resolve(outcome).finally(() => assert.equal(calls, 1))
    }
    return { target, middlewares, call }
  }
  const events = () => lines.map(line => {
    assert.ok(line.startsWith(marker)); return JSON.parse(line.slice(marker.length))
  })
  return { env, globals, telemetry, chunk, client, lines, events, logger, performance,
    clocks: () => clocks, throwLogger: () => { loggerThrows = true } }
}
function request(route = 'actualizaciones', method = 'GET', search = ''): any {
  const url = new URL('https://synthetic.invalid' + PREFIX + route + search)
  return { method, nextUrl: url, url: url.href,
    headers: new Headers(), cookies: { getAll: () => [], get: () => undefined },
    json: () => { throw new Error('No synthetic GET may read a body') },
    clone: () => { throw new Error('Telemetry must never clone a request') },
  }
}
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}
function assertAllowlist(event: Value) {
  assert.deepEqual(Object.keys(event).sort(), [
    'part', 'route', 'phase', 'elapsedMs', 'logicalReads', 'readElapsedMs', 'error',
    'firstSampleInInstance', 'recordedAt', 'phases',
  ].sort())
  assert.ok(routes.includes(event.route)); assert.ok(['proxy', 'handler'].includes(event.part))
  assert.equal(event.phase, 'total'); assert.equal(typeof event.error, 'boolean')
  assert.equal(typeof event.firstSampleInInstance, 'boolean')
  assert.match(event.recordedAt, /^\d{4}-\d\d-\d\dT/)
  const names = event.part === 'proxy' ? ['acting', 'personal_boundary', 'registry', 'high_risk']
    : ['authorize_initial', 'transaction', 'revalidate', 'business', 'response']
  for (const [name, metric] of Object.entries(event.phases) as Array<[string, Value]>) {
    assert.ok(names.includes(name))
    assert.deepEqual(Object.keys(metric).sort(), ['elapsedMs', 'logicalReads', 'readElapsedMs', 'error'].sort())
    for (const field of ['elapsedMs', 'logicalReads', 'readElapsedMs']) assert.ok(Number.isFinite(metric[field]) && metric[field] >= 0)
    assert.equal(typeof metric.error, 'boolean')
  }
  for (const field of ['elapsedMs', 'logicalReads', 'readElapsedMs']) assert.ok(Number.isFinite(event[field]) && event[field] >= 0)
  assert.doesNotMatch(JSON.stringify(event), /cold.?start|requestId|headers|cookies|params|model|stack/i)
}

test('concurrent roots and concurrent sibling ALS phases do not mix: 5/1 logical attempts', async () => {
  const h = harness(), db = h.client(), gate = deferred(), entered = deferred()
  const a = h.telemetry.runDraxtonPerformanceRoot(request('guardias'), 'handler', async () => {
    await Promise.all([
      h.telemetry.withDraxtonPerformancePhase('authorize_initial', async () => {
        entered.resolve(); await gate.promise
        for (let i = 0; i < 3; i++) await db.call()
      }),
      h.telemetry.withDraxtonPerformancePhase('business', async () => {
        await entered.promise; await db.call(); await db.call()
      }),
    ])
    return 'a'
  })
  await entered.promise
  const b = h.telemetry.runDraxtonPerformanceRoot(request('organigrama'), 'handler', async () => {
    await h.telemetry.withDraxtonPerformancePhase('business', () => db.call())
    return 'b'
  })
  assert.equal(await b, 'b'); gate.resolve(); assert.equal(await a, 'a')
  const events = h.events(), first = events.find(e => e.route === 'guardias')!, second = events.find(e => e.route === 'organigrama')!
  assert.equal(first.logicalReads, 5); assert.equal(second.logicalReads, 1)
  assert.equal(first.phases.authorize_initial.logicalReads, 3); assert.equal(first.phases.business.logicalReads, 2)
  assert.equal(second.phases.business.logicalReads, 1)
  assert.equal(first.firstSampleInInstance, true); assert.equal(second.firstSampleInInstance, false)
  assert.equal(events.length, 2); events.forEach(assertAllowlist)
})

test('failed reads are attempted once; original exception identity and safe error booleans survive', async () => {
  const h = harness(), db = h.client(), error = new Error(PRIVATE)
  await assert.rejects(h.telemetry.runDraxtonPerformanceRoot(request(), 'handler', () =>
    h.telemetry.withDraxtonPerformancePhase('business', () => db.call('findUniqueOrThrow', async () => { throw error }))),
  (caught: unknown) => caught === error)
  const event = h.events()[0]
  assert.equal(event.logicalReads, 1); assert.equal(event.error, true); assert.equal(event.phases.business.error, true)
  assert.equal(event.phases.business.logicalReads, 1); assert.ok(!h.lines.join('').includes(PRIVATE)); assertAllowlist(event)
})

test('throwing logger changes neither return object nor sync/async original exceptions', async () => {
  const h = harness(), returned = {}, error = new Error(PRIVATE)
  h.throwLogger()
  assert.equal(await h.telemetry.runDraxtonPerformanceRoot(request(), 'handler', () => returned), returned)
  await assert.rejects(h.telemetry.runDraxtonPerformanceRoot(request(), 'handler', () => { throw error }), (caught: unknown) => caught === error)
  await assert.rejects(h.telemetry.runDraxtonPerformanceRoot(request(), 'handler', async () => { throw error }), (caught: unknown) => caught === error)
  assert.deepEqual(h.lines, [])
})

test('only production EXACT four GET paths: HEAD/POST/other paths/descendants and label injection remain no-op', async () => {
  for (const environment of ['production', 'preview', 'development', '']) {
    const h = harness(environment), db = h.client()
    for (const method of ['HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS']) for (const route of routes) {
      let calls = 0
      const req = request(route, method)
      Object.defineProperty(req, 'body', { get: () => { throw new Error('BODY_EXTRACTED') } })
      await h.telemetry.runDraxtonPerformanceRoot(req, 'handler', () => {
        calls++; return h.telemetry.withDraxtonPerformancePhase('business', () => db.call())
      })
      assert.equal(calls, 1)
    }
    for (const route of ['other', 'actualizaciones/child', 'guardias/', 'Actualizaciones', 'toString', 'actualizaciones-' + PRIVATE]) {
      let calls = 0
      await h.telemetry.runDraxtonPerformanceRoot(request(route), 'proxy', () => { calls++; return 'exact' })
      assert.equal(calls, 1)
    }
    if (environment !== 'production') for (const route of routes) {
      await h.telemetry.runDraxtonPerformanceRoot(request(route), 'handler', () => db.call())
    }
    assert.equal(h.clocks(), 0); assert.deepEqual(h.lines, [])
  }
  const h = harness(), db = h.client()
  for (const route of routes) {
    const req = request(route, 'GET', '?route=' + PRIVATE + '&phase=business&requestId=' + PRIVATE)
    Object.defineProperty(req.nextUrl, 'searchParams', { get: () => { throw new Error('QUERY_EXTRACTED') } })
    Object.defineProperty(req, 'headers', { get: () => { throw new Error('HEADERS_EXTRACTED') } })
    assert.equal(await h.telemetry.runDraxtonPerformanceRoot(req, 'handler', async () => { await db.call(); return route }), route)
  }
  assert.deepEqual(h.events().map(e => e.route), routes); h.events().forEach(assertAllowlist)
  assert.ok(!h.lines.join('').includes(PRIVATE))
})

test('global Symbol singleton across chunks; idempotent per-client installation and distinct clients share request context', async () => {
  const h = harness(), other = h.chunk(), a = h.client(), b = h.client(other)
  other.installDraxtonPerformancePrisma(a.target); h.telemetry.installDraxtonPerformancePrisma(a.target)
  assert.equal(a.middlewares.length, 1); assert.equal(b.middlewares.length, 1)
  const flag = Symbol.for('internetoperadores.area4.draxton.performance.prisma.v1')
  assert.equal((a.target as any)[flag], true); assert.equal(Object.getOwnPropertyDescriptor(a.target, flag)!.enumerable, false)
  await h.telemetry.runDraxtonPerformanceRoot(request(), 'handler', () => other.withDraxtonPerformancePhase('business', async () => {
    await a.call(); await b.call(); await a.call()
  }))
  assert.equal(h.events()[0].logicalReads, 3); assert.equal(h.events()[0].phases.business.logicalReads, 3)
  const clocks = h.clocks(); await b.call(); assert.equal(h.clocks(), clocks); assert.equal(h.lines.length, 1)
  await other.runDraxtonPerformanceRoot(request(), 'handler', () => b.call())
  assert.equal(h.events()[1].firstSampleInInstance, false)
  const preview = harness('preview'), p = preview.client(); assert.equal(p.middlewares.length, 0)
})

test('middleware never inspects model/args/SQL/results; mutations are not counted as reads and next receives exact params', async () => {
  const h = harness(), db = h.client(), returned = { token: PRIVATE, email: PRIVATE }
  const readActions = ['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy', 'queryRaw', 'queryRawUnsafe', '$queryRaw', '$queryRawUnsafe', 'rawRead']
  await h.telemetry.runDraxtonPerformanceRoot(request(), 'handler', async () => {
    for (const action of readActions) {
      const params = { action }
      for (const field of ['args', 'model', 'sql']) Object.defineProperty(params, field, { get: () => { throw new Error(PRIVATE) } })
      assert.equal(await db.call(action, async () => returned, params), returned)
    }
    for (const action of ['create', 'createMany', 'update', 'upsert', 'delete', 'executeRaw', '$executeRaw', 'unknown']) {
      // Middleware classification only; terminal does NOT perform a write.
      assert.equal(await db.call(action, async () => returned, { action, args: { sql: PRIVATE, token: PRIVATE } }), returned)
    }
  })
  assert.equal(h.events()[0].logicalReads, readActions.length); assert.ok(!h.lines.join('').includes(PRIVATE))
  assertAllowlist(h.events()[0])
  const before = h.clocks(), opaque = new Proxy({}, { get: () => { throw new Error('UNSCOPED_PARAMS_INSPECTED') } })
  await db.call('opaque', async () => returned, opaque); assert.equal(h.clocks(), before)
})

test('inclusive transaction totals are not additive with children; sync response identity is preserved', async () => {
  const h = harness(), db = h.client(), response = {}, calls: string[] = []
  await h.telemetry.runDraxtonPerformanceRoot(request(), 'handler', async () => {
    await h.telemetry.withDraxtonPerformancePhase('authorize_initial', () => db.call())
    await h.telemetry.withDraxtonPerformancePhase('transaction', async () => {
      await h.telemetry.withDraxtonPerformancePhase('revalidate', async () => { calls.push('revalidate'); await db.call(); await db.call() })
      await h.telemetry.withDraxtonPerformancePhase('business', async () => { calls.push('business'); await db.call() })
    })
    const result = h.telemetry.withDraxtonPerformancePhaseSync('response', () => { calls.push('response'); return response })
    assert.equal(result, response); assert.equal((result as any).then, undefined)
  })
  const event = h.events()[0]
  assert.deepEqual(calls, ['revalidate', 'business', 'response'])
  assert.equal(event.logicalReads, 4); assert.equal(event.phases.transaction.logicalReads, 3)
  assert.equal(event.phases.revalidate.logicalReads, 2); assert.equal(event.phases.business.logicalReads, 1)
  // retainedPhaseTotal intentionally excludes the inclusive parent's children.
  const retainedPhaseTotal = event.phases.authorize_initial.logicalReads + event.phases.transaction.logicalReads
  assert.equal(retainedPhaseTotal, event.logicalReads)
  assert.ok(event.phases.transaction.elapsedMs >= event.phases.revalidate.elapsedMs + event.phases.business.elapsedMs)
  assert.equal(event.phases.response.logicalReads, 0)
})

test('nested roots are disjoint; disabled roots and unapproved phase labels never inherit observation', async () => {
  const h = harness(), db = h.client(), error = new Error(PRIVATE)
  await h.telemetry.runDraxtonPerformanceRoot(request(), 'handler', async () => {
    await db.call()
    const before = h.clocks()
    let disabledCalls = 0
    await h.telemetry.runDraxtonPerformanceRoot(request('other'), 'handler', () => {
      disabledCalls++; return h.telemetry.withDraxtonPerformancePhase('business', () => db.call())
    })
    assert.equal(disabledCalls, 1); assert.equal(h.clocks(), before)
    let phaseCalls = 0
    assert.equal(h.telemetry.withDraxtonPerformancePhaseSync(PRIVATE, () => { phaseCalls++; return 'unlabelled' }), 'unlabelled')
    assert.equal(phaseCalls, 1); assert.equal(h.clocks(), before)
    await h.telemetry.runDraxtonPerformanceRoot(request('organigrama'), 'handler', () => db.call())
    await db.call()
  })
  const inner = h.events().find(e => e.route === 'organigrama')!, outer = h.events().find(e => e.route === 'actualizaciones')!
  assert.equal(inner.logicalReads, 1); assert.equal(outer.logicalReads, 2)
  assert.deepEqual(outer.phases, {}); assert.ok(!h.lines.join('').includes(PRIVATE))
  await assert.rejects(h.telemetry.runDraxtonPerformanceRoot(request(), 'handler', () =>
    h.telemetry.withDraxtonPerformancePhaseSync('response', () => { throw error })), (caught: unknown) => caught === error)
  const failure = h.events()[2]
  assert.equal(failure.error, true); assert.equal(failure.phases.response.error, true)
  assert.equal(failure.logicalReads, 0); assert.ok(!h.lines.join('').includes(PRIVATE))
})

// Undo ONLY the reviewed observation edits, verify the pre-patch hash, then use
// the verified real baseline body for differential VM tests (not a copied policy).
function original(path: string): string {
  let source = read(path)
  if (path === 'proxy.js') {
    source = source.replace("import { runDraxtonPerformanceRoot, withDraxtonPerformancePhase } from './lib/area4/draxton-performance-telemetry';\n", '')
      .replace("  return runDraxtonPerformanceRoot(request, 'proxy', async () => {\n", '')
      .replace("withDraxtonPerformancePhase('acting', () => impersonationBoundary(request))", 'impersonationBoundary(request)')
      .replace("withDraxtonPerformancePhase('personal_boundary', () => draxtonPersonalPageBoundary(request, actingBoundary.draxtonScope))", 'draxtonPersonalPageBoundary(request, actingBoundary.draxtonScope)')
      .replace("withDraxtonPerformancePhase('registry', () => area4RegisteredAdminApiBoundary(request))", 'area4RegisteredAdminApiBoundary(request)')
      .replace("withDraxtonPerformancePhase('high_risk', () => highRiskApiBoundary(request))", 'highRiskApiBoundary(request)')
      .replace('  });\n}\n\n// Configurar qué rutas proteger', '}\n\n// Configurar qué rutas proteger')
  } else if (path === 'lib/prisma.ts') {
    source = source.replace("import { installDraxtonPerformancePrisma } from './area4/draxton-performance-telemetry'\n", '')
      .replace('installDraxtonPerformancePrisma(prisma)\n', '')
  } else {
    source = source.replace("import { runDraxtonPerformanceRoot, withDraxtonPerformancePhase, withDraxtonPerformancePhaseSync } from './draxton-performance-telemetry'\n", '')
      .replace("  return runDraxtonPerformanceRoot(request, 'handler', async () => {\n", '')
      .replace("withDraxtonPerformancePhase('authorize_initial', () => authorizeDraxtonOperationalRequest(database, request, capability))", 'authorizeDraxtonOperationalRequest(database, request, capability)')
      .replace("await withDraxtonPerformancePhase('transaction', () => database.$transaction", 'await database.$transaction')
      .replace("await withDraxtonPerformancePhase('revalidate', () => revalidateDraxtonOperationalScope(tx, request, initial.scope, capability))", 'await revalidateDraxtonOperationalScope(tx, request, initial.scope, capability)')
      .replace("withDraxtonPerformancePhase('business', () => readDraxtonOperational(tx, kind, contractId))", 'readDraxtonOperational(tx, kind, contractId)')
      .replace("}, { isolationLevel: 'Serializable' }))", "}, { isolationLevel: 'Serializable' })")
      .replace("withDraxtonPerformancePhaseSync('response', () => NextResponse.json(result, { headers: draxtonOperationalHeaders }))", 'NextResponse.json(result, { headers: draxtonOperationalHeaders })')
      .replace('  })\n}\nexport function draxtonCanonicalOwnEmail', '}\nexport function draxtonCanonicalOwnEmail')
  }
  const hashes: Value = {
    'proxy.js': '32aa6d431aec158c0fb73a82991ad417fbebfcfe36305b4b7b5b5195ddb34b8b',
    'lib/prisma.ts': '2ebe78881bff6e6bed258647c438eb6064c1b079a362ad2c1db319444028243a',
    'lib/area4/draxton-operational.ts': 'bdff4d087be6558e5faa25db43c027d383294a59adcf427725c1779ac16b199c',
  }
  assert.equal(createHash('sha256').update(source).digest('hex'), hashes[path], 'Only exact observational edits may be removed')
  return source
}
const responseFactory = {
  json: (body: unknown, options: Value = {}) => ({ body, status: options.status ?? 200, headers: options.headers }),
  next: (options: Value) => ({ status: 200, forwarded: [...options.request.headers.entries()] }),
}

test('source integrity: all original proxy/auth/guard/business/POST code reconstructs byte-for-byte', () => {
  for (const path of ['proxy.js', 'lib/prisma.ts', 'lib/area4/draxton-operational.ts']) original(path)
  const source = read(TELEMETRY)
  assert.doesNotMatch(source, /headers\.|cookies\.|searchParams|\.args\b|\.model\b|error\.message|error\.stack|randomUUID|Server-Timing/)
})

function operationalRig(instrumented: boolean, options: { denied?: boolean; nullAuth?: boolean; failRevalidate?: boolean; failRead?: boolean; failResponse?: boolean } = {}) {
  const h = harness(), db = h.client(), events: string[] = []
  let authorizations = 0, bodyReads = 0, writes = 0
  const scope = { valid: true, userId: 1, revision: 'synthetic', email: '' }
  const initialDenied = responseFactory.json({ error: 'synthetic' }, { status: 403 })
  const authorize = async () => {
    events.push(authorizations++ ? 'revalidate' : 'authorize_initial')
    // Synthetic read-only session/global callbacks: both clients share ALS.
    for (let i = 0; i < 5; i++) await db.call('queryRaw')
    if (options.nullAuth) return null
    if (options.denied || options.failRevalidate && authorizations === 2) return { ok: false, response: initialDenied }
    return { ok: true, scope, session: {} }
  }
  const business = async (name: string, value: unknown, action = 'findMany') => {
    events.push(name); return db.call(action, async () => {
      if (options.failRead) throw new Error(PRIVATE)
      return value
    })
  }
  const database: any = {
    contratoDraxton: { findUnique: () => business('contract', { id: 'synthetic-contract' }, 'findUnique') },
    guardiaConfig: { findUnique: () => business('config', { id: 'synthetic-config', contratoId: 'synthetic-contract', observaciones: null }, 'findUnique') },
    guardiaTecnico: { findMany: () => business('technicians', []) },
    guardiaAsignacion: { findMany: () => business('assignments', []) },
    guardiaIncidencia: { findMany: () => business('incidents', []) },
    actualizacionPlanificada: { findMany: () => business('planning', []), create: () => { writes++; throw new Error('WRITE_FORBIDDEN') } },
    organigramaDraxton: { findMany: () => business('organization', []) },
    personalContratoDraxton: { findMany: () => business('personnel', []) },
    $transaction: async (callback: any, options: any) => {
      assert.deepEqual(options, { isolationLevel: 'Serializable' }); events.push('transaction:start')
      try { return await callback(database) } finally { events.push('transaction:end') }
    },
  }
  const next = { ...responseFactory, json: (body: unknown, opts: Value) => {
    events.push('response')
    if (options.failResponse && !(body as any).error) throw new Error(PRIVATE)
    return responseFactory.json(body, opts)
  } }
  const source = instrumented ? read('lib/area4/draxton-operational.ts') : original('lib/area4/draxton-operational.ts')
  const service = evaluate(source, {
    'next/server': { NextResponse: next },
    './draxton-performance-telemetry': h.telemetry,
    './draxton-page-server': { authorizeDraxtonOperationalRequest: authorize }, './draxton-page-contract': {},
  }, h.env, h.globals, h.logger, h.performance)
  const invoke = (kind = 'actualizaciones', method = 'GET', search = '') => {
    const req = request(kind === 'personal' ? 'personal-contrato' : kind, method, search)
    req.json = () => { bodyReads++; throw new Error('BODY_FORBIDDEN') }
    return service.handleDraxtonOperationalRequest(database, req, kind, '00000000-0000-4000-8000-000000000001')
  }
  return { ...h, events, invoke, counts: () => ({ bodyReads, writes }), initialDenied }
}

test('real handler VM differential: statuses, order, denial, query DENY, error response and Serializable remain original', async () => {
  for (const kind of ['actualizaciones', 'guardias', 'organigrama', 'personal']) {
    const old = operationalRig(false), next = operationalRig(true)
    assert.deepEqual(await next.invoke(kind), await old.invoke(kind)); assert.deepEqual(next.events, old.events)
  }
})

test('real handler VM logical business counts and retainedPhaseTotal are inclusive without duplicated child reads', async () => {
  for (const kind of ['actualizaciones', 'guardias', 'organigrama', 'personal']) {
    const h = operationalRig(true)
    const result = await h.invoke(kind)
    assert.equal(result.status, 200)
    const event = JSON.parse(h.lines[0].slice(marker.length)), business = kind === 'guardias' ? 5 : 1
    assert.equal(event.phases.authorize_initial.logicalReads, 5); assert.equal(event.phases.revalidate.logicalReads, 5)
    assert.equal(event.phases.business.logicalReads, business)
    assert.equal(event.phases.transaction.logicalReads, 5 + business)
    const retainedPhaseTotal = event.phases.authorize_initial.logicalReads + event.phases.transaction.logicalReads
    assert.equal(retainedPhaseTotal, event.logicalReads)
    assert.equal(h.events[0], 'authorize_initial'); assert.ok(h.events.indexOf('revalidate') < h.events.indexOf(kind === 'guardias' ? 'contract' : kind === 'organigrama' ? 'organization' : kind === 'personal' ? 'personnel' : 'planning'))
    assert.deepEqual(h.counts(), { bodyReads: 0, writes: 0 }); assertAllowlist(event)
  }
  for (const options of [{ denied: true }, { nullAuth: true }, { failRevalidate: true }, { failRead: true }, { failResponse: true }]) {
    const old = operationalRig(false, options), next = operationalRig(true, options)
    assert.deepEqual(await next.invoke(), await old.invoke()); assert.deepEqual(next.events, old.events)
    assert.deepEqual(next.counts(), { bodyReads: 0, writes: 0 })
    assert.ok(!next.lines.join('').includes(PRIVATE))
  }
  for (const method of ['GET', 'HEAD', 'POST']) {
    const old = operationalRig(false), next = operationalRig(true)
    const suffix = '?route=' + PRIVATE
    assert.deepEqual(await next.invoke('actualizaciones', method, suffix), await old.invoke('actualizaciones', method, suffix))
    assert.equal(next.counts().bodyReads, 0); assert.equal(next.counts().writes, 0)
    assert.equal(next.lines.length, method === 'GET' ? 1 : 0)
    assert.ok(!next.lines.join('').includes(PRIVATE))
  }
})

function proxyRig(instrumented: boolean, allowed: boolean) {
  const h = harness(), db = h.client(), events: string[] = []
  const modules: Value = {
    'next/server': { NextResponse: responseFactory },
    './lib/area4/draxton-performance-telemetry': h.telemetry,
    './lib/admin-render-surface': { ADMIN_RENDER_SURFACE_HEADER: 'synthetic-render', adminRenderSurface: () => 'synthetic' },
    './lib/finanzas/conciliar-runtime': { conciliarRuntimeConfigured: () => null },
    './lib/high-risk-api-policy': { highRiskApiRequirement: () => { events.push('high_risk'); return null } },
    './lib/altas/contrato-access': {}, './lib/m365-legacy-policy': {},
    'next-auth/jwt': { getToken: async () => { events.push('session'); return allowed ? { id: '1', userType: 'admin' } : null } },
    '@/lib/prisma': { __esModule: true, default: { usuarioAdmin: { findUnique: async () => {
      events.push('registry:read'); return db.call('findUnique', async () => ({ id: 1, activo: true, rol: 'VISOR', roles: [], permisosArea4Vivos: false }))
    } } } },
    '@/lib/area4/section-registry': { area4RegisteredSurfaceArea: () => 'synthetic', area4RegisteredSurface: () => ({ baseline: true, surface: {} }) },
    '@/lib/area4/policy': { isArea4OwnerOnlyArea: () => false, isArea4Owner: () => false, area4FinanceModuleAllows: () => true },
    '@/lib/area4/request-policy': { area4CanReadOwnPermissionSnapshot: () => false, area4RequestCapabilities: () => [] },
  }
  const service = evaluate(instrumented ? read('proxy.js') : original('proxy.js'), modules, h.env, h.globals, h.logger, h.performance)
  return { ...h, order: events, invoke: (method = 'GET') => {
    const req = request('actualizaciones', method)
    req.headers.set('x-io-impersonation-context', PRIVATE)
    return service.proxy(req)
  } }
}

test('real proxy VM differential keeps four phase call order, header stripping, statuses, ordinary methods and original return', async () => {
  for (const allowed of [true, false]) for (const method of ['GET', 'HEAD', 'POST']) {
    const old = proxyRig(false, allowed), next = proxyRig(true, allowed)
    assert.deepEqual(await next.invoke(method), await old.invoke(method)); assert.deepEqual(next.order, old.order)
    assert.equal(next.lines.length, method === 'GET' ? 1 : 0)
    if (method === 'GET') {
      const event = next.events()[0]; assertAllowlist(event)
      assert.deepEqual(Object.keys(event.phases), allowed ? ['acting', 'personal_boundary', 'registry', 'high_risk'] : ['acting', 'personal_boundary', 'registry'])
      assert.equal(event.logicalReads, allowed ? 2 : 0)
      assert.equal(event.phases.registry.logicalReads, allowed ? 2 : 0)
      assert.ok(!next.lines[0].includes(PRIVATE))
    }
  }
})
