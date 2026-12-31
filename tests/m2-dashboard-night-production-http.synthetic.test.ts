import assert from 'node:assert/strict'
import test from 'node:test'
import {
  m2DashboardNightRequestAllowed,
  type M2DashboardNightEnvironment,
} from '../lib/m2/dashboard-summary-night-boundary'
import {
  createM2DashboardNightHttpHandler,
  m2DashboardNightTechnicalResult,
  type M2DashboardNightHttpDependencies,
} from '../lib/m2/dashboard-summary-night-http'
import type { M2DashboardSummaryRecalculation } from '../lib/m2/dashboard-summary-producer'

/** Synthetic transport/DTO tests only. Runtime IO is always replaced through the
 * internal dependency seam; no network, SQL, sessions, real environment reads or
 * mutations, engine imports, financial fixtures, retries, build or deployment.
 * These tests do NOT prove native DB authorization, locks, audit durability,
 * exactly-once execution, routing/proxy behavior or real-data equivalence.
 */
const URL_EXACT = 'https://www.internetoperadores.com/api/cron/m2-dashboard-night'
const SECRET = 'synthetic-production-only-secret-0001'
const FALLBACK_SECRET = 'synthetic-stage-fallback-never-use'
const GLOBAL_SECRET = 'synthetic-global-only-secret-0001'
const M18_SECRET = 'synthetic-m18-only-secret-0001'
const PRIVATE = 'SYNTHETIC_PRIVATE_PAYLOAD_OR_EXCEPTION_DO_NOT_EXPOSE'
const FIXED_ISO = '2026-12-28T23:00:01.123Z'
const RUN_ID = 'railway_m2_production_night_2026-12-29'
// Deliberately independent of the implementation's allowlist.
const SOURCES = ['finance', 'clients', 'contracts', 'crm', 'rentabilidad', 'decisions'] as const
const BASE_ENV: M2DashboardNightEnvironment = Object.freeze({
  VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main',
  M2_CRON_SECRET: SECRET,
})
type State = M2DashboardSummaryRecalculation['state']
type NativeArgs = Parameters<Awaited<ReturnType<NonNullable<M2DashboardNightHttpDependencies['loadRuntime']>>>['recalculate']>

function nativeResult(state: State = 'ready'): M2DashboardSummaryRecalculation {
  return {
    state,
    counts: Object.fromEntries(SOURCES.map(source => [source, { ready: state === 'ready' ? 1 : 0, error: 0 }])) as M2DashboardSummaryRecalculation['counts'],
    updatedAt: state === 'ready' ? FIXED_ISO : null,
    equivalence: { checked: state === 'ready' ? 6 : 0, matched: state === 'ready' ? 6 : 0, differences: [] },
    elapsedMs: 17,
  }
}
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))

function request(options: { url?: string; method?: string; headers?: HeadersInit; auth?: string | null } = {}): Request {
  const headers = new Headers(options.headers)
  if (options.auth !== null) headers.set('authorization', options.auth ?? `Bearer ${SECRET}`)
  return new Request(options.url ?? URL_EXACT, { method: options.method ?? 'POST', headers })
}

// Request normally canonicalizes URLs/methods. Override only the exposed raw
// property when specifically testing that the boundary does not normalize it.
function rawRequest(property: 'url' | 'method', value: string): Request {
  return Object.defineProperty(request(), property, { value })
}

function streamRequest(options: {
  chunks?: Uint8Array[]; eof?: boolean; length?: string | null; error?: boolean;
  headers?: HeadersInit; auth?: string | null;
} = {}) {
  let cancellations = 0
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (options.error) { controller.error(new Error(PRIVATE)); return }
      for (const chunk of options.chunks ?? []) controller.enqueue(chunk)
      if (options.eof !== false) controller.close()
    },
    cancel() { cancellations++ },
  })
  const headers = new Headers(options.headers)
  if (options.length !== null) headers.set('content-length', options.length ?? '0')
  if (options.auth !== null) headers.set('authorization', options.auth ?? `Bearer ${SECRET}`)
  const input = new Request(URL_EXACT, {
    method: 'POST', headers, body: stream, duplex: 'half',
  } as RequestInit & { duplex: 'half' })
  return { input, get cancellations() { return cancellations } }
}

function harness(options: {
  env?: M2DashboardNightEnvironment; now?: () => Date; result?: unknown;
  runtimeFailure?: unknown; calculationFailure?: unknown;
  beforeRuntime?: () => void;
} = {}) {
  const calls: string[] = []
  const args: NativeArgs[] = []
  const env = Object.freeze({ ...BASE_ENV, ...options.env })
  const clock = new Date(FIXED_ISO)
  const handler = createM2DashboardNightHttpHandler({
    env,
    now: () => { calls.push('clock'); return options.now ? options.now() : clock },
    loadRuntime: async () => {
      calls.push('runtime')
      options.beforeRuntime?.()
      if (Object.hasOwn(options, 'runtimeFailure')) throw options.runtimeFailure
      return {
        recalculate: async (...actual: NativeArgs) => {
          calls.push('recalculate'); args.push(actual)
          if (Object.hasOwn(options, 'calculationFailure')) throw options.calculationFailure
          return (Object.hasOwn(options, 'result') ? options.result : nativeResult()) as M2DashboardSummaryRecalculation
        },
      }
    },
  })
  return { handler, calls, args, clock, env }
}

function assertResponseHeaders(response: Response) {
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/)
  for (const name of ['set-cookie', 'location', 'authorization', 'www-authenticate']) {
    assert.equal(response.headers.has(name), false, `${name} must not be emitted`)
  }
}
async function assertFailure(response: Response, status: number, code: string) {
  assert.equal(response.status, status)
  assertResponseHeaders(response)
  assert.deepEqual(await response.json(), { code })
}
async function assertEnvelope(response: Response, status: number, result: M2DashboardSummaryRecalculation, runId = RUN_ID) {
  assert.equal(response.status, status)
  assertResponseHeaders(response)
  const body = await response.json()
  assert.deepEqual(body, { version: 1, operation: 'm2-dashboard-night', environment: 'production', runId, result })
  assert.deepEqual(Object.keys(body).sort(), ['environment', 'operation', 'result', 'runId', 'version'])
  assert.deepEqual(Object.keys(body.result).sort(), ['counts', 'elapsedMs', 'equivalence', 'state', 'updatedAt'])
  assert.deepEqual(Object.keys(body.result.counts).sort(), [...SOURCES].sort())
  for (const source of SOURCES) assert.deepEqual(Object.keys(body.result.counts[source]).sort(), ['error', 'ready'])
  assert.deepEqual(Object.keys(body.result.equivalence).sort(), ['checked', 'differences', 'matched'])
  const serialized = JSON.stringify(body)
  for (const forbidden of [SECRET, FALLBACK_SECRET, PRIVATE]) assert.equal(serialized.includes(forbidden), false)
  return body
}

for (const [name, patch] of [
  ['preview', { VERCEL_ENV: 'preview' }],
  ['development', { VERCEL_ENV: 'development' }],
  ['missing deploy environment', { VERCEL_ENV: undefined }],
  ['wrong case deploy environment', { VERCEL_ENV: 'Production' }],
  ['staging branch', { VERCEL_GIT_COMMIT_REF: 'staging' }],
  ['feature branch', { VERCEL_GIT_COMMIT_REF: 'feat/m2-dashboard-night-railway-production-20261231' }],
  ['missing branch', { VERCEL_GIT_COMMIT_REF: undefined }],
  ['wrong case branch', { VERCEL_GIT_COMMIT_REF: 'Main' }],
  ['staging sandbox enabled', { FINANCE_STAGING_SANDBOX: '1' }],
  ['preview target', { VERCEL_TARGET_ENV: 'preview' }],
  ['staging target', { VERCEL_TARGET_ENV: 'staging' }],
  ['development target', { VERCEL_TARGET_ENV: 'development' }],
  ['custom target', { VERCEL_TARGET_ENV: 'synthetic-custom' }],
  ['empty target', { VERCEL_TARGET_ENV: '' }],
  ['wrong case target', { VERCEL_TARGET_ENV: 'Production' }],
  ['finance read-only', { FINANCE_DEPLOYMENT_READ_ONLY: '1' }],
  ['production read-only', { IO_PRODUCTION_READ_ONLY: '1' }],
] as [string, M2DashboardNightEnvironment][]) {
  test(`production guard rejects ${name} before clock/runtime`, async () => {
    const h = harness({ env: patch })
    assert.equal(m2DashboardNightRequestAllowed(request(), h.env), false)
    await assertFailure(await h.handler(request()), 404, 'M2_NIGHT_PRODUCTION_ONLY')
    assert.deepEqual(h.calls, []); assert.deepEqual(h.args, [])
  })
}

for (const patch of [
  {}, { VERCEL_TARGET_ENV: 'production' }, { VERCEL_TARGET_ENV: undefined },
  { FINANCE_STAGING_SANDBOX: undefined }, { FINANCE_STAGING_SANDBOX: '0' },
  { FINANCE_STAGING_SANDBOX: 'true' }, { FINANCE_STAGING_SANDBOX: '' },
  { FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0' },
]) {
  test(`explicit production with non-readonly flags accepts: ${JSON.stringify(patch)}`, async () => {
    const h = harness({ env: patch })
    assert.equal(m2DashboardNightRequestAllowed(request(), h.env), true)
    await assertEnvelope(await h.handler(request()), 200, nativeResult())
    assert.deepEqual(h.calls, ['clock', 'runtime', 'recalculate'])
  })
}

test('an empty explicit env never inherits authority from the real process env', async () => {
  let loads = 0
  const handler = createM2DashboardNightHttpHandler({
    env: {}, now: () => { throw new Error('CLOCK_MUST_NOT_RUN') },
    loadRuntime: async () => { loads++; throw new Error('RUNTIME_MUST_NOT_RUN') },
  })
  assert.equal(m2DashboardNightRequestAllowed(request(), {}), false)
  await assertFailure(await handler(request()), 404, 'M2_NIGHT_PRODUCTION_ONLY')
  assert.equal(loads, 0)
})

for (const method of ['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'post', ' POST', 'POST ']) {
  test(`exact method guard rejects ${JSON.stringify(method)} before runtime`, async () => {
    const h = harness(), input = rawRequest('method', method)
    assert.equal(m2DashboardNightRequestAllowed(input, h.env), false)
    await assertFailure(await h.handler(input), 404, 'M2_NIGHT_PRODUCTION_ONLY')
    assert.deepEqual(h.calls, [])
  })
}

for (const url of [
  'http://www.internetoperadores.com/api/cron/m2-dashboard-night',
  'https://internetoperadores.com/api/cron/m2-dashboard-night',
  'https://staging.internetoperadores.com/api/cron/m2-dashboard-night',
  'https://www.internetoperadores.com/api/cron/m2-dashboard',
  'https://www.internetoperadores.com/api/cron/cron-diario',
  'https://preview.synthetic.invalid/api/cron/m2-dashboard-night',
  'https://www.internetoperadores.com.evil.invalid/api/cron/m2-dashboard-night',
  'https://www.internetoperadores.com:444/api/cron/m2-dashboard-night',
  'https://WWW.internetoperadores.com/api/cron/m2-dashboard-night',
  'https://www.internetoperadores.com:443/api/cron/m2-dashboard-night',
  'https://www.internetoperadores.com/api/cron/m2-dashboard-night/',
  'https://www.internetoperadores.com/api/cron/M2-dashboard-night',
  'https://www.internetoperadores.com/api/cron/%6d2-dashboard-night',
  'https://www.internetoperadores.com/api/cron/./m2-dashboard-night',
  'https://www.internetoperadores.com/api/cron/other/../m2-dashboard-night',
  'https://www.internetoperadores.com//api/cron/m2-dashboard-night',
  `${URL_EXACT}?`, `${URL_EXACT}?actorId=3`, `${URL_EXACT}?runId=forged&now=1970-01-01`,
  `${URL_EXACT}#private`, `${URL_EXACT}#`,
  'https://synthetic@www.internetoperadores.com/api/cron/m2-dashboard-night',
  'https://synthetic:password@www.internetoperadores.com/api/cron/m2-dashboard-night',
  `${URL_EXACT}\n`, ` ${URL_EXACT}`, 'not a URL', '',
]) {
  test(`raw URL must be exactly the single Production endpoint: ${JSON.stringify(url)}`, async () => {
    const h = harness(), input = rawRequest('url', url)
    assert.equal(m2DashboardNightRequestAllowed(input, h.env), false)
    await assertFailure(await h.handler(input), 404, 'M2_NIGHT_PRODUCTION_ONLY')
    assert.deepEqual(h.calls, [])
  })
}

for (const url of [`${URL_EXACT}?`, `${URL_EXACT}?x=`, `${URL_EXACT}?actorId=3&reason=night`]) {
  test(`real Request query is rejected, including a bare question mark: ${url}`, async () => {
    const h = harness(), input = request({ url })
    await assertFailure(await h.handler(input), 404, 'M2_NIGHT_PRODUCTION_ONLY')
    assert.deepEqual(h.calls, [])
  })
}

for (const header of ['cookie', 'x-io-acting-session', 'x-io-impersonation-context', 'next-action', 'content-type', 'transfer-encoding']) {
  for (const value of ['', 'synthetic-value']) {
    test(`prohibited header is denied by presence, not truthiness: ${header}/${JSON.stringify(value)}`, async () => {
      const h = harness(), input = request({ headers: { [header]: value } })
      assert.equal(m2DashboardNightRequestAllowed(input, h.env), false)
      await assertFailure(await h.handler(input), 404, 'M2_NIGHT_PRODUCTION_ONLY')
      assert.deepEqual(h.calls, [])
    })
  }
}

test('header guard is case-insensitive and precedes authentication/body consumption', async () => {
  const h = harness(), s = streamRequest({ eof: false, auth: null, headers: { 'NeXt-AcTiOn': 'synthetic' } })
  await assertFailure(await h.handler(s.input), 404, 'M2_NIGHT_PRODUCTION_ONLY')
  assert.deepEqual(h.calls, []); assert.equal(s.input.bodyUsed, false); assert.equal(s.cancellations, 0)
  await s.input.body!.cancel()
})

for (const length of ['', ' ', '1', '-1', '-0', '+0', '0.0', '0e0', '0x0', '0,0', '0, 0', '00 0', 'NaN']) {
  test(`content-length must unambiguously declare zero: ${JSON.stringify(length)}`, async () => {
    const h = harness(), input = request({ headers: { 'content-length': length } })
    assert.equal(m2DashboardNightRequestAllowed(input, h.env), false)
    await assertFailure(await h.handler(input), 404, 'M2_NIGHT_PRODUCTION_ONLY')
    assert.deepEqual(h.calls, [])
  })
}

for (const length of [undefined, '0', '00', '000']) {
  test(`null-body POST accepts absent or zero length: ${String(length)}`, async () => {
    const h = harness(), input = request({ headers: length === undefined ? {} : { 'content-length': length } })
    assert.equal(input.body, null)
    assert.equal(m2DashboardNightRequestAllowed(input, h.env), true)
    await assertEnvelope(await h.handler(input), 200, nativeResult())
    assert.equal(h.args.length, 1)
  })
}

test('a stream, even already EOF, requires explicit content-length zero', async () => {
  const h = harness(), s = streamRequest({ length: null })
  assert.equal(m2DashboardNightRequestAllowed(s.input, h.env), false)
  await assertFailure(await h.handler(s.input), 404, 'M2_NIGHT_PRODUCTION_ONLY')
  assert.deepEqual(h.calls, []); assert.equal(s.input.bodyUsed, false)
})

test('zero-length stream reaches actual EOF before runtime is loaded', async () => {
  let closed = false
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start(value) { controller = value } })
  const input = new Request(URL_EXACT, {
    method: 'POST', headers: { authorization: `Bearer ${SECRET}`, 'content-length': '0' }, body, duplex: 'half',
  } as RequestInit & { duplex: 'half' })
  let runtimeObservedEOF = false
  const h = harness({ beforeRuntime: () => { runtimeObservedEOF = closed } })
  const pending = h.handler(input)
  await Promise.resolve(); await Promise.resolve()
  assert.deepEqual(h.calls, []); assert.equal(input.bodyUsed, true)
  closed = true; controller.close()
  await assertEnvelope(await pending, 200, nativeResult())
  assert.equal(runtimeObservedEOF, true)
})

for (const [name, chunks] of [
  ['hidden byte', [new Uint8Array([120])]],
  ['hidden JSON', [new TextEncoder().encode('{"actorId":904,"runId":"forged"}')]],
  ['empty chunk is not EOF', [new Uint8Array(0)]],
  ['empty first chunk followed by hidden data', [new Uint8Array(0), new Uint8Array([1])]],
] as [string, Uint8Array[]][]) {
  test(`content-length 0 does not authorize non-EOF stream: ${name}`, async () => {
    const h = harness(), s = streamRequest({ chunks })
    assert.equal(m2DashboardNightRequestAllowed(s.input, h.env), true)
    await assertFailure(await h.handler(s.input), 400, 'M2_NIGHT_EMPTY_POST_REQUIRED')
    assert.deepEqual(h.calls, []); assert.equal(s.input.bodyUsed, true)
  })
}

test('stream read error fails closed without runtime or raw exception', async () => {
  const h = harness(), s = streamRequest({ error: true })
  await assertFailure(await h.handler(s.input), 400, 'M2_NIGHT_EMPTY_POST_REQUIRED')
  assert.deepEqual(h.calls, [])
})

test('stalled body has a bounded wait and is cancelled before any runtime work', { timeout: 10_000 }, async () => {
  const h = harness(), s = streamRequest({ eof: false })
  await assertFailure(await h.handler(s.input), 400, 'M2_NIGHT_EMPTY_POST_REQUIRED')
  assert.deepEqual(h.calls, []); assert.equal(s.input.bodyUsed, true); assert.equal(s.cancellations, 1)
})

for (const [name, env, auth] of [
  ['missing Authorization', {}, null],
  ['empty Authorization', {}, ''],
  ['wrong token, same length', {}, `Bearer ${SECRET.slice(0, -1)}2`],
  ['wrong token, shorter', {}, 'Bearer wrong'],
  ['wrong token, longer', {}, `Bearer ${SECRET}extra`],
  ['Basic is not Bearer', {}, `Basic ${SECRET}`],
  ['lowercase scheme is not the exact credential', {}, `bearer ${SECRET}`],
  ['double scheme space', {}, `Bearer  ${SECRET}`],
  ['token without scheme', {}, SECRET],
  ['combined duplicate credentials', {}, `Bearer ${SECRET}, Bearer ${SECRET}`],
  ['missing Production secret', { M2_CRON_SECRET: undefined }, `Bearer ${SECRET}`],
  ['empty Production secret', { M2_CRON_SECRET: '' }, `Bearer ${SECRET}`],
  ['Production secret too short', { M2_CRON_SECRET: 'short' }, 'Bearer short'],
  ['Production secret 15 characters', { M2_CRON_SECRET: '123456789012345' }, 'Bearer 123456789012345'],
  ['Production secret CR', { M2_CRON_SECRET: `${SECRET}\r` }, `Bearer ${SECRET}`],
  ['Production secret LF', { M2_CRON_SECRET: `${SECRET}\n` }, `Bearer ${SECRET}`],
  ['CRON_SECRET alone is never a fallback, even with the same token', { M2_CRON_SECRET: undefined, CRON_SECRET: SECRET }, `Bearer ${SECRET}`],
  ['global token cannot replace a valid M2 secret', { CRON_SECRET: GLOBAL_SECRET }, `Bearer ${GLOBAL_SECRET}`],
  ['M18 secret in global CRON_SECRET alone never authenticates M2', { M2_CRON_SECRET: undefined, CRON_SECRET: M18_SECRET }, `Bearer ${M18_SECRET}`],
  ['M18 token cannot replace a valid M2 secret', { CRON_SECRET: M18_SECRET }, `Bearer ${M18_SECRET}`],
  ['RENTABILIDAD_STAGING_CRON_SECRET alone is never a fallback', { M2_CRON_SECRET: undefined, RENTABILIDAD_STAGING_CRON_SECRET: FALLBACK_SECRET }, `Bearer ${FALLBACK_SECRET}`],
  ['RENTABILIDAD_STAGING_CRON_SECRET cannot replace the configured Production secret', { RENTABILIDAD_STAGING_CRON_SECRET: FALLBACK_SECRET }, `Bearer ${FALLBACK_SECRET}`],
] as [string, M2DashboardNightEnvironment, string | null][]) {
  test(`authentication rejects ${name} before clock/runtime`, async () => {
    const h = harness({ env })
    await assertFailure(await h.handler(request({ auth })), 401, 'M2_NIGHT_UNAUTHORIZED')
    assert.deepEqual(h.calls, []); assert.deepEqual(h.args, [])
  })
}

test('valid M2 credential is used without even reading global or Stage secrets', async () => {
  const env = new Proxy({ ...BASE_ENV }, {
    get(target, property) {
      assert.notEqual(property, 'CRON_SECRET', 'Global/M18 credential must never be consulted')
      assert.notEqual(property, 'RENTABILIDAD_STAGING_CRON_SECRET', 'Stage credential must never be consulted')
      return Reflect.get(target, property)
    },
  })
  let calls = 0
  const handler = createM2DashboardNightHttpHandler({
    env, now: () => new Date(FIXED_ISO),
    loadRuntime: async () => ({ recalculate: async () => { calls++; return nativeResult() } }),
  })
  await assertEnvelope(await handler(request()), 200, nativeResult())
  assert.equal(calls, 1)
})

test('valid M2 secret accepts a different global secret without changing it', async () => {
  const h = harness({ env: { CRON_SECRET: GLOBAL_SECRET, RENTABILIDAD_STAGING_CRON_SECRET: FALLBACK_SECRET } })
  await assertEnvelope(await h.handler(request()), 200, nativeResult())
  assert.deepEqual(h.calls, ['clock', 'runtime', 'recalculate'])
  assert.equal(h.args.length, 1)
  assert.equal(h.env.CRON_SECRET, GLOBAL_SECRET)
})

test('minimum accepted 16-character Production secret is still Production-only', async () => {
  const secret = '1234567890123456'
  const h = harness({ env: { M2_CRON_SECRET: secret, RENTABILIDAD_STAGING_CRON_SECRET: FALLBACK_SECRET } })
  await assertEnvelope(await h.handler(request({ auth: `Bearer ${secret}` })), 200, nativeResult())
  assert.equal(h.args.length, 1)
})

test('authentication failure never consumes a stalled stream', async () => {
  const h = harness(), s = streamRequest({ eof: false, auth: null })
  await assertFailure(await h.handler(s.input), 401, 'M2_NIGHT_UNAUTHORIZED')
  assert.deepEqual(h.calls, []); assert.equal(s.input.bodyUsed, false); assert.equal(s.cancellations, 0)
  await s.input.body!.cancel()
})

test('browser/provider metadata alone grants no authority', async () => {
  const h = harness()
  await assertFailure(await h.handler(request({ auth: null, headers: {
    'x-vercel-cron': '1', 'ce-type': 'com.vercel.schedule.v1beta',
    'x-user-id': '3', 'x-user-role': 'SUPER_ADMIN',
  } })), 401, 'M2_NIGHT_UNAUTHORIZED')
  assert.deepEqual(h.calls, [])
})

for (const [state, status] of [['ready', 200], ['busy', 409], ['forbidden', 403], ['pending', 503], ['error', 503]] as [State, number][]) {
  test(`native ${state} maps to HTTP ${status}, with no retry or invented fields`, async () => {
    const result = nativeResult(state), h = harness({ result })
    await assertEnvelope(await h.handler(request()), status, result)
    assert.deepEqual(h.calls, ['clock', 'runtime', 'recalculate']); assert.equal(h.args.length, 1)
    assert.deepEqual(result, nativeResult(state), 'transport must not rewrite the engine result')
  })
}

for (const [label, iso, day] of [
  ['winter before midnight', '2026-12-28T22:59:59.999Z', '2026-12-28'],
  ['winter midnight', '2026-12-28T23:00:00.000Z', '2026-12-29'],
  ['summer before midnight', '2026-07-27T21:59:59.999Z', '2026-07-27'],
  ['summer midnight', '2026-07-27T22:00:00.000Z', '2026-07-28'],
  ['spring transition day begins', '2026-03-28T23:00:00.000Z', '2026-03-29'],
  ['after spring transition', '2026-03-29T22:00:00.000Z', '2026-03-30'],
  ['autumn transition day begins', '2026-10-24T22:00:00.000Z', '2026-10-25'],
  ['after autumn transition', '2026-10-25T23:00:00.000Z', '2026-10-26'],
  ['year boundary', '2026-12-31T23:00:00.000Z', '2027-01-01'],
]) {
  test(`callback fixes actor3/night/serverNow/Madrid day: ${label}`, async () => {
    const clock = new Date(iso), h = harness({ now: () => clock })
    const runId = `railway_m2_production_night_${day}`
    await assertEnvelope(await h.handler(request({ headers: {
      'x-actor-id': '904', 'x-reason': 'manual', 'x-run-id': 'forged', 'x-now': '1970-01-01',
    } })), 200, nativeResult(), runId)
    assert.equal(h.args.length, 1); assert.equal(h.args[0].length, 4)
    const [actor, reason, actualNow, actualRunId] = h.args[0]
    assert.equal(actor, 3); assert.equal(reason, 'night'); assert.equal(actualRunId, runId)
    assert(actualNow instanceof Date); assert.equal(actualNow.toISOString(), iso)
    assert.notEqual(actualNow, clock, 'server clock must be copied before awaits')
    assert.equal(clock.toISOString(), iso)
    assert.deepEqual(h.calls, ['clock', 'runtime', 'recalculate'])
  })
}

test('clock is snapshotted before runtime awaits, not read again after loading', async () => {
  const clock = new Date(FIXED_ISO)
  const h = harness({ now: () => clock, beforeRuntime: () => { clock.setUTCFullYear(2000) } })
  await assertEnvelope(await h.handler(request()), 200, nativeResult())
  assert.equal(h.args[0][2].toISOString(), FIXED_ISO)
  assert.equal(h.calls.filter(call => call === 'clock').length, 1)
})

test('redelivery delegates exactly once per request with a stable Madrid-day runId; transport does not deduplicate', async () => {
  const h = harness()
  await assertEnvelope(await h.handler(request()), 200, nativeResult())
  await assertEnvelope(await h.handler(request()), 200, nativeResult())
  assert.equal(h.args.length, 2)
  assert.deepEqual(h.args.map(args => args[3]), [RUN_ID, RUN_ID])
  assert.deepEqual(h.calls, ['clock', 'runtime', 'recalculate', 'clock', 'runtime', 'recalculate'])
})

for (const [name, failure] of [
  ['Error', new Error(`${PRIVATE}:${SECRET}:${FALLBACK_SECRET}`)],
  ['raw object', { payload: PRIVATE, secret: SECRET }],
  ['string', PRIVATE],
] as [string, unknown][]) {
  test(`runtime load failure (${name}) returns only a technical code and never retries`, async () => {
    const h = harness({ runtimeFailure: failure })
    await assertFailure(await h.handler(request()), 503, 'M2_NIGHT_CALCULATION_FAILED')
    assert.deepEqual(h.calls, ['clock', 'runtime']); assert.deepEqual(h.args, [])
  })
  test(`engine rejection (${name}) returns only a technical code and never retries`, async () => {
    const h = harness({ calculationFailure: failure })
    await assertFailure(await h.handler(request()), 503, 'M2_NIGHT_CALCULATION_FAILED')
    assert.deepEqual(h.calls, ['clock', 'runtime', 'recalculate']); assert.equal(h.args.length, 1)
  })
}

for (const [name, now] of [
  ['invalid Date', () => new Date('invalid')],
  ['throwing clock', () => { throw new Error(PRIVATE) }],
  ['non-Date clock', () => '2026-12-29' as unknown as Date],
] as [string, () => Date][]) {
  test(`invalid clock (${name}) fails before loading runtime`, async () => {
    const h = harness({ now })
    await assertFailure(await h.handler(request()), 503, 'M2_NIGHT_CALCULATION_FAILED')
    assert.deepEqual(h.calls, ['clock']); assert.deepEqual(h.args, [])
  })
}

const inconsistentReady: [string, (result: M2DashboardSummaryRecalculation) => void][] = [
  ['missing updatedAt', result => { result.updatedAt = null }],
  ['zero checks', result => { result.equivalence.checked = 0; result.equivalence.matched = 0 }],
  ['unmatched check', result => { result.equivalence.matched = 5 }],
  ['differences even when all checks matched', result => { result.equivalence.differences = ['finance'] }],
  ...SOURCES.flatMap(source => [
    [`${source} has an error`, (result: M2DashboardSummaryRecalculation) => { result.counts[source].error = 1 }],
    [`${source} has no ready entries`, (result: M2DashboardSummaryRecalculation) => { result.counts[source].ready = 0 }],
  ] as [string, (result: M2DashboardSummaryRecalculation) => void][]),
]
for (const [name, mutate] of inconsistentReady) {
  test(`inconsistent ready is rejected, never green: ${name}`, async () => {
    const result = nativeResult(); mutate(result)
    assert.throws(() => m2DashboardNightTechnicalResult(result))
    const h = harness({ result })
    await assertFailure(await h.handler(request()), 503, 'M2_NIGHT_CALCULATION_FAILED')
    assert.equal(h.args.length, 1)
  })
}

const invalidTechnical: [string, () => unknown][] = [
  ['null', () => null], ['undefined', () => undefined], ['primitive', () => PRIVATE],
  ['empty object', () => ({})], ['array', () => []],
  ...['partial', 'READY', '', 'published'].map(state => [`unknown state ${state}`, () => ({ ...nativeResult(), state })] as [string, () => unknown]),
  ...[-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1', null].map(elapsedMs => [
    `invalid elapsedMs ${String(elapsedMs)}`, () => ({ ...nativeResult(), elapsedMs }),
  ] as [string, () => unknown]),
  ['missing counts', () => ({ ...nativeResult(), counts: undefined })],
  ['null counts', () => ({ ...nativeResult(), counts: null })],
  ['missing source', () => { const value: any = nativeResult(); delete value.counts.crm; return value }],
  ['null counter', () => { const value: any = nativeResult(); value.counts.clients = null; return value }],
  ['missing equivalence', () => ({ ...nativeResult(), equivalence: null })],
  ['matched greater than checked', () => ({ ...nativeResult(), equivalence: { checked: 6, matched: 7, differences: [] } })],
  ['differences is not an array', () => ({ ...nativeResult(), equivalence: { checked: 6, matched: 6, differences: 'finance' } })],
  ['private difference is not a source', () => ({ ...nativeResult(), equivalence: { checked: 6, matched: 6, differences: [PRIVATE] } })],
  ['unknown difference source', () => ({ ...nativeResult(), equivalence: { checked: 6, matched: 6, differences: ['users'] } })],
  ...[undefined, 0, '', 'not-a-date', '2026-12-28', '2026-12-28T23:00:01Z',
    '2026-12-29T00:00:01.123+01:00', '2026-02-30T00:00:00.000Z', '2026-99-99T99:99:99.999Z'].map(updatedAt => [
    `noncanonical updatedAt ${String(updatedAt)}`, () => ({ ...nativeResult(), updatedAt }),
  ] as [string, () => unknown]),
]
for (const source of SOURCES) {
  for (const field of ['ready', 'error'] as const) {
    for (const value of [-1, 0.25, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1', undefined]) {
      invalidTechnical.push([`invalid ${source}.${field} ${String(value)}`, () => {
        const result: any = nativeResult(); result.counts[source][field] = value; return result
      }])
    }
  }
}
for (const field of ['checked', 'matched'] as const) {
  for (const value of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '6', undefined]) {
    invalidTechnical.push([`invalid equivalence.${field} ${String(value)}`, () => {
      const result: any = nativeResult(); result.equivalence[field] = value; return result
    }])
  }
}
for (const [name, make] of invalidTechnical) {
  test(`malformed technical DTO fails closed: ${name}`, async () => {
    const value = make()
    assert.throws(() => m2DashboardNightTechnicalResult(value))
    const h = harness({ result: value })
    await assertFailure(await h.handler(request()), 503, 'M2_NIGHT_CALCULATION_FAILED')
    assert.deepEqual(h.calls, ['clock', 'runtime', 'recalculate']); assert.equal(h.args.length, 1)
  })
}

for (const state of ['pending', 'error', 'busy', 'forbidden'] as const) {
  test(`partial technical evidence is preserved for native ${state}, not promoted to ready`, async () => {
    const result = nativeResult(state)
    result.counts.finance = { ready: 2, error: 1 }; result.counts.crm = { ready: 0, error: 3 }
    result.updatedAt = FIXED_ISO
    result.equivalence = { checked: 6, matched: 4, differences: ['finance', 'crm'] }
    result.elapsedMs = 0
    assert.deepEqual(m2DashboardNightTechnicalResult(result), result)
    const h = harness({ result })
    await assertEnvelope(await h.handler(request()), state === 'busy' ? 409 : state === 'forbidden' ? 403 : 503, result)
    assert.equal(h.args.length, 1)
  })
}

test('allowlisted technical DTO is detached, strips private extras at every level, and never serializes raw input', async () => {
  const expected = nativeResult(), result: any = clone(expected)
  Object.assign(result, {
    payload: PRIVATE, raw: PRIVATE, error: PRIVATE, secret: SECRET, RENTABILIDAD_STAGING_CRON_SECRET: FALLBACK_SECRET,
    actorId: 904, reason: 'manual', runId: 'forged', environment: 'staging',
    scopeKey: 'person:904', userId: 'private-user', generation: BigInt(999),
    toJSON() { throw new Error('RAW_ENGINE_RESULT_MUST_NOT_BE_SERIALIZED') },
  })
  for (const source of SOURCES) Object.assign(result.counts[source], {
    payload: PRIVATE, userId: PRIVATE, secret: SECRET, scopeKey: 'person:904',
    toJSON() { throw new Error('RAW_COUNTER_MUST_NOT_BE_SERIALIZED') },
  })
  result.counts.privateSource = { payload: PRIVATE }
  Object.assign(result.equivalence, { raw: PRIVATE, sql: PRIVATE,
    toJSON() { throw new Error('RAW_EQUIVALENCE_MUST_NOT_BE_SERIALIZED') } })
  const dto = m2DashboardNightTechnicalResult(result)
  assert.deepEqual(dto, expected); assert.notEqual(dto, result)
  assert.notEqual(dto.counts, result.counts); assert.notEqual(dto.equivalence, result.equivalence)
  assert.notEqual(dto.equivalence.differences, result.equivalence.differences)
  for (const source of SOURCES) assert.notEqual(dto.counts[source], result.counts[source])
  const h = harness({ result })
  await assertEnvelope(await h.handler(request()), 200, expected)
  assert.equal(result.payload, PRIVATE); assert.equal(result.counts.crm.scopeKey, 'person:904')
  dto.counts.finance.ready = 999; dto.equivalence.differences.push('finance')
  assert.equal(result.counts.finance.ready, 1); assert.deepEqual(result.equivalence.differences, [])
})

test('HTTP response does not expose private native fields or user/global scope details for error results', async () => {
  const expected = nativeResult('error'), result: any = clone(expected)
  result.raw = PRIVATE; result.secrets = [SECRET, FALLBACK_SECRET]
  result.counts.crm.scopeKey = 'person:904'; result.counts.finance.scopeKey = 'global'
  result.equivalence.payload = { userId: PRIVATE }
  await assertEnvelope(await harness({ result }).handler(request()), 503, expected)
})

test('success and failure paths emit no logs containing raw payloads, errors or credentials', async t => {
  const logs: unknown[][] = []
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    t.mock.method(console, method, (...args: unknown[]) => { logs.push(args) })
  }
  const privateResult = Object.assign(nativeResult(), { raw: PRIVATE, secret: SECRET })
  await assertEnvelope(await harness({ result: privateResult }).handler(request()), 200, nativeResult())
  await assertFailure(await harness({ runtimeFailure: new Error(`${PRIVATE}:${SECRET}`) }).handler(request()), 503, 'M2_NIGHT_CALCULATION_FAILED')
  await assertFailure(await harness({ calculationFailure: { raw: PRIVATE } }).handler(request()), 503, 'M2_NIGHT_CALCULATION_FAILED')
  await assertFailure(await harness({ result: { raw: PRIVATE } }).handler(request()), 503, 'M2_NIGHT_CALCULATION_FAILED')
  await assertFailure(await harness().handler(request({ auth: `Bearer ${FALLBACK_SECRET}` })), 401, 'M2_NIGHT_UNAUTHORIZED')
  await assertFailure(await harness({ env: { VERCEL_ENV: 'preview' } }).handler(request()), 404, 'M2_NIGHT_PRODUCTION_ONLY')
  assert.deepEqual(logs, [], 'the HTTP transport must not log raw errors, requests, credentials or engine results')
})

for (const secret of [undefined, '', 'short', '123456789012345', `${SECRET}\r`, `${SECRET}\n`]) {
  test(`invalid M2 secret never reads or falls back to global/Stage credentials: ${JSON.stringify(secret)}`, async () => {
    const env = new Proxy({ ...BASE_ENV, M2_CRON_SECRET: secret, CRON_SECRET: SECRET, RENTABILIDAD_STAGING_CRON_SECRET: FALLBACK_SECRET }, {
      get(target, property) {
        assert.notEqual(property, 'CRON_SECRET', 'Global/M18 credential must never be consulted')
        assert.notEqual(property, 'RENTABILIDAD_STAGING_CRON_SECRET', 'Stage credential must never be consulted')
        return Reflect.get(target, property)
      },
    })
    let loads = 0
    const handler = createM2DashboardNightHttpHandler({
      env, now: () => { throw new Error('CLOCK_MUST_NOT_RUN') },
      loadRuntime: async () => { loads++; throw new Error('RUNTIME_MUST_NOT_RUN') },
    })
    await assertFailure(await handler(request()), 401, 'M2_NIGHT_UNAUTHORIZED')
    assert.equal(loads, 0)
  })
}

for (const selector of [
  '', ' ', 'manual', 'night', 'manual-fresh', 'manual-fresh-2026-12-30-margin-v1',
  'MANUAL-FRESH-2026-12-30-MARGIN-V1', 'manual-fresh-2026-12-30-margin-V1',
  'manual-fresh-2026-12-31-margin-v1', 'manual-fresh-2027-01-01-margin-v1',
  'manual-fresh-2026-12-30-margin-v1, manual-fresh-2026-12-30-margin-v1',
  'manual-fresh-2026-12-30-margin-v1,', 'synthetic-unknown',
]) {
  test(`any invocation header is denied by presence before body/clock/runtime: ${JSON.stringify(selector)}`, async () => {
    const h = harness(), s = streamRequest({ eof: false, headers: { 'X-M2-Night-Invocation': selector } })
    await assertFailure(await h.handler(s.input), 400, 'M2_NIGHT_INVOCATION_INVALID')
    assert.deepEqual(h.calls, []); assert.deepEqual(h.args, [])
    assert.equal(s.input.bodyUsed, false); assert.equal(s.cancellations, 0)
    await s.input.body!.cancel()
  })
}

test('duplicate invocation headers cannot grant manual authority', async () => {
  const input = request({ headers: { 'x-m2-night-invocation': 'manual-fresh-2026-12-30-margin-v1' } })
  input.headers.append('X-M2-Night-Invocation', 'manual-fresh-2026-12-30-margin-v1')
  const h = harness()
  await assertFailure(await h.handler(input), 400, 'M2_NIGHT_INVOCATION_INVALID')
  assert.deepEqual(h.calls, []); assert.deepEqual(h.args, [])
})

for (const iso of ['2026-12-29T22:59:59.999Z', '2026-12-30T15:01:02.123Z',
  '2026-12-30T23:00:00.000Z', '2027-01-01T12:00:00.000Z']) {
  test(`manual selector is always invalid, not a date-expiring capability: ${iso}`, async () => {
    const h = harness({ now: () => new Date(iso) })
    await assertFailure(await h.handler(request({ headers: {
      'x-m2-night-invocation': 'manual-fresh-2026-12-30-margin-v1',
    } })), 400, 'M2_NIGHT_INVOCATION_INVALID')
    assert.deepEqual(h.calls, []); assert.deepEqual(h.args, [])
  })
}

test('authentication still precedes invocation rejection and consumes no body', async () => {
  const h = harness(), s = streamRequest({ eof: false, auth: null, headers: { 'x-m2-night-invocation': '' } })
  await assertFailure(await h.handler(s.input), 401, 'M2_NIGHT_UNAUTHORIZED')
  assert.deepEqual(h.calls, []); assert.equal(s.input.bodyUsed, false); assert.equal(s.cancellations, 0)
  await s.input.body!.cancel()
})

test('same Madrid day does not renew run ids or add manual freshness metadata', async () => {
  let clock = new Date('2026-12-30T15:01:02.123Z')
  const h = harness({ now: () => clock })
  const runId = 'railway_m2_production_night_2026-12-30'
  await assertEnvelope(await h.handler(request()), 200, nativeResult(), runId)
  clock = new Date('2026-12-30T22:59:59.999Z')
  await assertEnvelope(await h.handler(request()), 200, nativeResult(), runId)
  assert.deepEqual(h.args.map(args => args[3]), [runId, runId])
  assert.deepEqual(h.args.map(args => args[1]), ['night', 'night'])
  assert.equal(h.args.length, 2, 'one native call per request, with no transport retry or receipt reset')
})
