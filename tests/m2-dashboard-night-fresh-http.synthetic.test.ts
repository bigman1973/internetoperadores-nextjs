import assert from 'node:assert/strict'
import test from 'node:test'
import { createM2DashboardNightHttpHandler, type M2DashboardNightHttpDependencies } from '../lib/m2/dashboard-summary-night-http'
import type { M2DashboardNightEnvironment } from '../lib/m2/dashboard-summary-night-boundary'
import type { M2DashboardSummaryRecalculation } from '../lib/m2/dashboard-summary-producer'

// Synthetic only: runtime always injected; no native producer, IO, retries or live credentials.
const ENDPOINT = 'https://staging.internetoperadores.com/api/cron/m2-dashboard-night'
const SECRET = 'synthetic-fresh-stage-secret-0001'
const PRIVATE = 'PRIVATE_FRESH_NATIVE_MARKER'
const SELECTOR = 'manual-fresh-2026-12-30-margin-v1'
const RUN_ID = 'railway_m2_staging_night_manual_2026-12-30_margin_v1'
const NOW = '2026-12-30T15:01:02.123Z'
const SOURCES = ['finance', 'clients', 'contracts', 'crm', 'rentabilidad', 'decisions'] as const
const ENV: M2DashboardNightEnvironment = Object.freeze({
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  RENTABILIDAD_STAGING_CRON_SECRET: SECRET,
})
type Result = M2DashboardSummaryRecalculation
type Args = Parameters<Awaited<ReturnType<NonNullable<M2DashboardNightHttpDependencies['loadRuntime']>>>['recalculate']>
function evidence(state: Result['state'] = 'ready', updatedAt: string | null = NOW): Result {
  const ready = state === 'ready'
  return { state, counts: Object.fromEntries(SOURCES.map(source => [source, { ready: ready ? 1 : 0, error: 0 }])) as Result['counts'],
    updatedAt, equivalence: { checked: ready ? 6 : 0, matched: ready ? 6 : 0, differences: [] }, elapsedMs: 17 }
}
function partial(): Result {
  const result = evidence('error')
  for (const source of SOURCES) result.counts[source] = source === 'crm' ? { ready: 7, error: 0 }
    : source === 'rentabilidad' ? { ready: 0, error: 1 } : { ready: 1, error: 0 }
  result.equivalence = { checked: 42, matched: 35, differences: ['rentabilidad'] }
  return result
}
function request(options: { selector?: string | null; auth?: string | null; headers?: HeadersInit; url?: string; method?: string } = {}) {
  const headers = new Headers(options.headers)
  if (options.selector !== null) headers.set('X-M2-Night-Invocation', options.selector ?? SELECTOR)
  if (options.auth !== null) headers.set('authorization', options.auth ?? `Bearer ${SECRET}`)
  return new Request(options.url ?? ENDPOINT, { method: options.method ?? 'POST', headers })
}
function stream(options: { chunks?: Uint8Array[]; eof?: boolean; selector?: string; auth?: string | null } = {}) {
  let cancelCount = 0
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start(value) {
    controller = value
    for (const chunk of options.chunks ?? []) value.enqueue(chunk)
    if (options.eof !== false) value.close()
  }, cancel() { cancelCount++ } })
  const headers = new Headers({ 'content-length': '0', 'X-M2-Night-Invocation': options.selector ?? SELECTOR })
  if (options.auth !== null) headers.set('authorization', options.auth ?? `Bearer ${SECRET}`)
  const input = new Request(ENDPOINT, { method: 'POST', headers, body, duplex: 'half' } as RequestInit & { duplex: 'half' })
  return { input, controller, get cancelCount() { return cancelCount } }
}
function harness(options: { env?: M2DashboardNightEnvironment; result?: unknown; now?: () => Date; beforeRuntime?: () => void;
  loadFailure?: unknown; nativeFailure?: unknown } = {}) {
  const events: string[] = [], args: Args[] = [], clock = new Date(NOW)
  const handler = createM2DashboardNightHttpHandler({ env: Object.freeze({ ...ENV, ...options.env }),
    now: () => { events.push('clock'); return options.now ? options.now() : clock },
    loadRuntime: async () => {
      events.push('runtime'); options.beforeRuntime?.()
      if (Object.hasOwn(options, 'loadFailure')) throw options.loadFailure
      return { recalculate: async (...actual: Args) => {
        events.push('recalculate'); args.push(actual)
        if (Object.hasOwn(options, 'nativeFailure')) throw options.nativeFailure
        return (Object.hasOwn(options, 'result') ? options.result : evidence()) as Result
      } }
    },
  })
  return { handler, events, args, clock }
}
async function body(response: Response, status: number) {
  assert.equal(response.status, status)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  for (const name of ['set-cookie', 'location', 'authorization', 'www-authenticate']) assert.equal(response.headers.has(name), false)
  const dto = await response.json()
  for (const value of [SECRET, PRIVATE]) assert.equal(JSON.stringify(dto).includes(value), false)
  return dto
}
async function failure(response: Response, status: number, code: string) {
  assert.deepEqual(await body(response, status), { code })
}
async function envelope(response: Response, status: number, result: Result, options: { requestedAt?: string; partial?: boolean; dailyDay?: string } = {}) {
  const dto = await body(response, status)
  assert.deepEqual(dto, { version: 1, operation: 'm2-dashboard-night', environment: 'staging',
    runId: options.dailyDay ? `railway_m2_staging_night_${options.dailyDay}` : RUN_ID, result,
    ...(!options.dailyDay ? { requestedAt: options.requestedAt ?? NOW, invocation: 'manual-fresh' } : {}),
    ...(options.partial ? { completion: 'partial', warningSources: ['rentabilidad'] } : {}),
  })
  assert.deepEqual(Object.keys(dto.result).sort(), ['counts', 'elapsedMs', 'equivalence', 'state', 'updatedAt'])
  for (const source of SOURCES) assert.deepEqual(Object.keys(dto.result.counts[source]).sort(), ['error', 'ready'])
  return dto
}

for (const [label, env] of [
  ['production', { VERCEL_ENV: 'production' }], ['development', { VERCEL_ENV: 'development' }],
  ['missing environment', { VERCEL_ENV: undefined }], ['case environment', { VERCEL_ENV: 'Preview' }],
  ['main', { VERCEL_GIT_COMMIT_REF: 'main' }], ['feature', { VERCEL_GIT_COMMIT_REF: 'feature/fresh' }],
  ['missing branch', { VERCEL_GIT_COMMIT_REF: undefined }], ['case branch', { VERCEL_GIT_COMMIT_REF: 'Staging' }],
  ['missing sandbox', { FINANCE_STAGING_SANDBOX: undefined }], ['sandbox off', { FINANCE_STAGING_SANDBOX: '0' }],
  ['sandbox truthy', { FINANCE_STAGING_SANDBOX: 'true' }], ['finance read-only', { FINANCE_DEPLOYMENT_READ_ONLY: '1' }],
  ['IO read-only', { IO_PRODUCTION_READ_ONLY: '1' }],
] as [string, M2DashboardNightEnvironment][]) test(`manual Stage guard: ${label}`, async () => {
  const h = harness({ env })
  await failure(await h.handler(request({ selector: 'invalid', auth: null })), 404, 'M2_NIGHT_STAGE_ONLY')
  assert.deepEqual(h.events, []); assert.deepEqual(h.args, [])
})
for (const [label, auth, env] of [
  ['missing', null, {}], ['empty', '', {}], ['same length wrong', `Bearer ${SECRET.slice(0, -1)}2`, {}],
  ['short', 'Bearer wrong', {}], ['long', `Bearer ${SECRET}extra`, {}], ['Basic', `Basic ${SECRET}`, {}],
  ['scheme case', `bearer ${SECRET}`, {}], ['double space', `Bearer  ${SECRET}`, {}], ['no scheme', SECRET, {}],
  ['duplicate', `Bearer ${SECRET}, Bearer ${SECRET}`, {}],
  ['secret missing', `Bearer ${SECRET}`, { RENTABILIDAD_STAGING_CRON_SECRET: undefined }],
  ['secret empty', `Bearer ${SECRET}`, { RENTABILIDAD_STAGING_CRON_SECRET: '' }],
  ['secret short', 'Bearer short', { RENTABILIDAD_STAGING_CRON_SECRET: 'short' }],
  ['secret 15', 'Bearer 123456789012345', { RENTABILIDAD_STAGING_CRON_SECRET: '123456789012345' }],
  ['secret CR', `Bearer ${SECRET}`, { RENTABILIDAD_STAGING_CRON_SECRET: `${SECRET}\r` }],
  ['secret LF', `Bearer ${SECRET}`, { RENTABILIDAD_STAGING_CRON_SECRET: `${SECRET}\n` }],
  ['no production fallback', `Bearer ${SECRET}`, { RENTABILIDAD_STAGING_CRON_SECRET: undefined, CRON_SECRET: SECRET }],
] as [string, string | null, M2DashboardNightEnvironment][]) test(`manual auth before selector: ${label}`, async () => {
  const h = harness({ env })
  await failure(await h.handler(request({ auth, selector: 'invalid' })), 401, 'M2_NIGHT_UNAUTHORIZED')
  assert.deepEqual(h.events, []); assert.deepEqual(h.args, [])
})
for (const selector of ['', 'manual', 'MANUAL-FRESH-2026-12-30-MARGIN-V1', 'manual-fresh-2026-12-30-margin-V1',
  `${SELECTOR}, ${SELECTOR}`, `${SELECTOR},`, 'manual-fresh-2026-12-31-margin-v1']) test(`invalid selector exact: ${JSON.stringify(selector)}`, async () => {
  const h = harness(), s = stream({ eof: false, selector })
  await failure(await h.handler(s.input), 400, 'M2_NIGHT_INVOCATION_INVALID')
  assert.deepEqual(h.events, []); assert.equal(s.input.bodyUsed, false)
  await s.input.body!.cancel()
})
test('duplicate selector headers are invalid, not manual authority', async () => {
  const input = request(); input.headers.append('X-M2-Night-Invocation', SELECTOR)
  const h = harness()
  await failure(await h.handler(input), 400, 'M2_NIGHT_INVOCATION_INVALID'); assert.deepEqual(h.events, [])
})
for (const headers of [{ cookie: '' }, { cookie: 'synthetic=1' }, { 'content-type': 'application/json' },
  { 'transfer-encoding': 'chunked' }, { 'next-action': 'x' }, { 'x-io-acting-session': 'x' }, { 'x-io-impersonation-context': 'x' }]) {
  test(`manual unchanged header boundary: ${Object.keys(headers)[0]}`, async () => {
    const h = harness()
    await failure(await h.handler(request({ headers })), 404, 'M2_NIGHT_STAGE_ONLY'); assert.deepEqual(h.events, [])
  })
}
for (const url of [`${ENDPOINT}?`, `${ENDPOINT}?x=`, `${ENDPOINT}?runId=forged`, `${ENDPOINT}/`, ENDPOINT.replace('staging.', '')]) {
  test(`manual URL boundary: ${url}`, async () => {
    const h = harness()
    await failure(await h.handler(request({ url })), 404, 'M2_NIGHT_STAGE_ONLY'); assert.deepEqual(h.events, [])
  })
}
for (const method of ['GET', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']) test(`manual method boundary: ${method}`, async () => {
  const h = harness()
  await failure(await h.handler(request({ method })), 404, 'M2_NIGHT_STAGE_ONLY'); assert.deepEqual(h.events, [])
})
for (const chunks of [[Uint8Array.of(1)], [new TextEncoder().encode('{}')], [new Uint8Array()], [new Uint8Array(), Uint8Array.of(1)]]) {
  test(`manual requires actual EOF, not declared zero (${chunks.map(c => c.length)})`, async () => {
    const h = harness(), s = stream({ chunks })
    await failure(await h.handler(s.input), 400, 'M2_NIGHT_EMPTY_POST_REQUIRED'); assert.deepEqual(h.events, [])
  })
}
test('manual EOF is awaited before clock/runtime, then clock read once and copied', async () => {
  const s = stream({ eof: false }), h = harness()
  const pending = h.handler(s.input)
  await Promise.resolve(); await Promise.resolve()
  assert.deepEqual(h.events, []); assert.equal(s.input.bodyUsed, true)
  s.controller.close()
  await envelope(await pending, 200, evidence())
  assert.deepEqual(h.events, ['clock', 'runtime', 'recalculate'])
  assert.equal(h.args.length, 1); assert.equal(h.args[0].length, 4)
  assert.deepEqual([h.args[0][0], h.args[0][1], h.args[0][3]], [3, 'manual', RUN_ID])
  assert.equal(h.args[0][2].toISOString(), NOW); assert.notEqual(h.args[0][2], h.clock)
})
test('stalled manual body is bounded and never reads clock', { timeout: 5000 }, async () => {
  const s = stream({ eof: false }), h = harness()
  await failure(await h.handler(s.input), 400, 'M2_NIGHT_EMPTY_POST_REQUIRED')
  assert.deepEqual(h.events, []); assert.equal(s.cancelCount, 1)
})
for (const iso of ['2026-12-29T22:59:59.999Z', '2026-12-30T23:00:00.000Z', '2027-01-01T12:00:00.000Z']) {
  test(`manual expiration before runtime: ${iso}`, async () => {
    const h = harness({ now: () => new Date(iso) })
    await failure(await h.handler(request()), 400, 'M2_NIGHT_MANUAL_FRESH_EXPIRED')
    assert.deepEqual(h.events, ['clock']); assert.deepEqual(h.args, [])
  })
}
for (const iso of ['2026-12-29T23:00:00.000Z', '2026-12-30T22:59:59.999Z']) test(`Madrid manual day edge: ${iso}`, async () => {
  const result = evidence('ready', iso), h = harness({ now: () => new Date(iso), result })
  await envelope(await h.handler(request()), 200, result, { requestedAt: iso })
  assert.equal(h.args[0][3], RUN_ID)
})
for (const [state, status] of [['ready', 200], ['busy', 409], ['forbidden', 403], ['pending', 503], ['error', 503]] as const) {
  test(`manual genuine ${state}: status and engine elapsed unchanged`, async () => {
    const result = evidence(state, state === 'ready' ? NOW : null), h = harness({ result })
    await envelope(await h.handler(request()), status, result)
    assert.deepEqual(h.events, ['clock', 'runtime', 'recalculate']); assert.equal(h.args.length, 1)
  })
}
test('manual genuine partial retains error 35/42, Margen warning, fresh timestamp and elapsed', async () => {
  const result = partial(), before = structuredClone(result), h = harness({ result })
  const dto = await envelope(await h.handler(request()), 200, result, { partial: true })
  assert.equal(dto.result.state, 'error'); assert.deepEqual(dto.result.equivalence, { checked: 42, matched: 35, differences: ['rentabilidad'] })
  assert.deepEqual(result, before); assert.equal(h.args.length, 1)
})
for (const state of ['ready', 'busy', 'forbidden', 'pending', 'error'] as const) test(`manual rejects nonnull stale updatedAt for ${state}`, async () => {
  const h = harness({ result: evidence(state, '2026-12-30T03:47:00.000Z') })
  await failure(await h.handler(request()), 503, 'M2_NIGHT_FRESH_RESULT_MISMATCH')
  assert.equal(h.args.length, 1); assert.deepEqual(h.events, ['clock', 'runtime', 'recalculate'])
})
test('manual partial stale native replay is red, no raw result or retry', async () => {
  const result = partial(); result.updatedAt = '2026-12-30T03:47:00.000Z'
  const h = harness({ result })
  await failure(await h.handler(request()), 503, 'M2_NIGHT_FRESH_RESULT_MISMATCH'); assert.equal(h.args.length, 1)
})
test('fixed manual id delegates native previous result on redelivery; no transport reset/dedup', async () => {
  let clock = new Date(NOW)
  const h = harness({ now: () => clock, result: partial() })
  await envelope(await h.handler(request()), 200, partial(), { partial: true })
  clock = new Date('2026-12-30T15:02:02.123Z')
  await failure(await h.handler(request()), 503, 'M2_NIGHT_FRESH_RESULT_MISMATCH')
  assert.deepEqual(h.args.map(args => args[3]), [RUN_ID, RUN_ID]); assert.equal(h.args.length, 2)
})
test('snapshot timestamp cannot be changed while runtime loads; caller metadata ignored', async () => {
  const clock = new Date(NOW), h = harness({ now: () => clock, beforeRuntime: () => clock.setUTCFullYear(2000) })
  await envelope(await h.handler(request({ headers: { 'x-run-id': 'forged', 'x-now': '1970-01-01', 'x-reason': 'night', 'x-actor-id': '904' } })), 200, evidence())
  assert.equal(h.args[0][2].toISOString(), NOW); assert.equal(h.args[0][1], 'manual'); assert.equal(h.events.filter(e => e === 'clock').length, 1)
})
for (const [label, value] of [['invalid', () => new Date('invalid')], ['throw', () => { throw new Error(PRIVATE) }],
  ['non Date', () => '2026-12-30' as unknown as Date]] as [string, () => Date][]) test(`manual clock fails closed: ${label}`, async () => {
  const h = harness({ now: value })
  await failure(await h.handler(request()), 503, 'M2_NIGHT_CALCULATION_FAILED'); assert.deepEqual(h.events, ['clock'])
})
for (const field of ['loadFailure', 'nativeFailure'] as const) for (const thrown of [new Error(`${SECRET}:${PRIVATE}`), { secret: SECRET, payload: PRIVATE }, PRIVATE]) {
  test(`manual sanitized ${field}: ${typeof thrown}`, async () => {
    const h = harness({ [field]: thrown })
    await failure(await h.handler(request()), 503, 'M2_NIGHT_CALCULATION_FAILED')
    assert.equal(h.events.filter(e => e === 'runtime').length, 1); assert.equal(h.args.length, field === 'nativeFailure' ? 1 : 0)
  })
}
for (const mutate of [(r: Result) => { r.updatedAt = null }, (r: Result) => { r.equivalence.matched = 5 },
  (r: Result) => { r.counts.rentabilidad = { ready: 0, error: 1 } }]) test('manual inconsistent ready remains invalid, never partial green', async () => {
  const result = evidence(); mutate(result)
  await failure(await harness({ result }).handler(request()), 503, 'M2_NIGHT_CALCULATION_FAILED')
})
test('manual partial proof is not loosened for unrelated readback mismatch', async () => {
  const result = partial(); result.equivalence.matched = 34
  await envelope(await harness({ result }).handler(request()), 503, result)
})
test('manual strips technical extras at every level without serializing raw native object', async () => {
  const expected = partial(), result = structuredClone(expected) as any
  Object.assign(result, { secret: SECRET, raw: PRIVATE, generation: BigInt(99), invocation: 'fake', requestedAt: 'fake',
    toJSON() { throw new Error(PRIVATE) } })
  result.counts.extra = { raw: PRIVATE }
  for (const source of SOURCES) Object.assign(result.counts[source], { secret: SECRET, raw: PRIVATE, toJSON() { throw new Error(PRIVATE) } })
  Object.assign(result.equivalence, { raw: PRIVATE, toJSON() { throw new Error(PRIVATE) } })
  await envelope(await harness({ result }).handler(request()), 200, expected, { partial: true })
})
for (const [iso, day] of [[NOW, '2026-12-30'], ['2026-12-30T23:00:00.000Z', '2026-12-31'],
  ['2026-12-28T23:00:00.000Z', '2026-12-29']]) test(`selector absent preserves daily even on manual day: ${day}`, async () => {
  const result = partial(), h = harness({ now: () => new Date(iso), result })
  await envelope(await h.handler(request({ selector: null })), 200, result, { dailyDay: day, partial: true })
  assert.equal(h.args[0][1], 'night'); assert.equal(h.args[0][3], `railway_m2_staging_night_${day}`)
})
test('all manual success/failure paths log nothing', async t => {
  const logs: unknown[][] = []
  for (const name of ['log', 'warn', 'error', 'info', 'debug', 'trace'] as const) t.mock.method(console, name, (...args: unknown[]) => { logs.push(args) })
  await envelope(await harness().handler(request()), 200, evidence())
  await failure(await harness({ nativeFailure: new Error(SECRET) }).handler(request()), 503, 'M2_NIGHT_CALCULATION_FAILED')
  await failure(await harness({ result: evidence('ready', '2026-12-30T03:47:00.000Z') }).handler(request()), 503, 'M2_NIGHT_FRESH_RESULT_MISMATCH')
  assert.deepEqual(logs, [])
})
