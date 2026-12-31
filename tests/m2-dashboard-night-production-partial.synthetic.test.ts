import assert from 'node:assert/strict'
import test from 'node:test'
import type { M2DashboardNightEnvironment } from '../lib/m2/dashboard-summary-night-boundary'
import {
  createM2DashboardNightHttpHandler,
  m2DashboardNightPartialSources,
  m2DashboardNightTechnicalResult,
  type M2DashboardNightHttpDependencies,
} from '../lib/m2/dashboard-summary-night-http'
import type { M2DashboardSummaryRecalculation } from '../lib/m2/dashboard-summary-producer'
import type { Source } from '../lib/m2/dashboard-summary-types'

/** Synthetic HTTP/DTO evidence only. Every invocation replaces runtime IO through
 * the internal dependency seam: no network, SQL, native producer import, real
 * process-env mutation, session, retry, deployment or financial fixture.
 * These tests do not establish native publication, authorization, audit durability
 * or exactly-once execution. A partial HTTP completion must keep native state:error.
 */
const URL_PRODUCTION = 'https://www.internetoperadores.com/api/cron/m2-dashboard-night'
const SECRET = 'synthetic-production-partial-secret-0001'
const PRIVATE = 'SYNTHETIC_PRIVATE_PARTIAL_PAYLOAD_DO_NOT_EXPOSE'
const FIXED_ISO = '2026-12-29T23:00:01.123Z'
const RUN_ID = 'railway_m2_production_night_2026-12-30'
// Independent expectations: do not derive assertions from the runtime allowlist.
const SOURCES = ['finance', 'clients', 'contracts', 'crm', 'rentabilidad', 'decisions'] as const
const GLOBALS = ['finance', 'clients', 'contracts', 'rentabilidad', 'decisions'] as const
const ENV: M2DashboardNightEnvironment = Object.freeze({
  VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main',
  M2_CRON_SECRET: SECRET,
})
type Result = M2DashboardSummaryRecalculation
type NativeArgs = Parameters<Awaited<ReturnType<NonNullable<M2DashboardNightHttpDependencies['loadRuntime']>>>['recalculate']>
const clone = <T>(value: T): T => structuredClone(value)

function evidence(options: {
  failedGlobals?: readonly (typeof GLOBALS)[number][]; crmReady?: number; crmError?: number;
  state?: Result['state'];
} = {}): Result {
  const failed = options.failedGlobals ?? ['rentabilidad']
  const crmReady = options.crmReady ?? 7, crmError = options.crmError ?? 0
  const population = crmReady + crmError
  const counts = {} as Result['counts']
  for (const source of GLOBALS) counts[source] = failed.includes(source)
    ? { ready: 0, error: 1 } : { ready: 1, error: 0 }
  counts.crm = { ready: crmReady, error: crmError }
  return {
    state: options.state ?? 'error', counts, updatedAt: FIXED_ISO,
    equivalence: {
      checked: 6 * population,
      matched: (5 - failed.length) * population + crmReady,
      differences: SOURCES.filter(source => counts[source].error > 0),
    },
    elapsedMs: 17,
  }
}

function request(headers: HeadersInit = {}): Request {
  const actual = new Headers(headers)
  if (!actual.has('authorization')) actual.set('authorization', `Bearer ${SECRET}`)
  return new Request(URL_PRODUCTION, { method: 'POST', headers: actual })
}

function harness(result: unknown, env: M2DashboardNightEnvironment = ENV) {
  const calls: string[] = [], args: NativeArgs[] = []
  const clock = new Date(FIXED_ISO)
  const handler = createM2DashboardNightHttpHandler({
    env, now: () => { calls.push('clock'); return clock },
    loadRuntime: async () => {
      calls.push('runtime')
      return { recalculate: async (...actual: NativeArgs) => {
        calls.push('recalculate'); args.push(actual)
        return result as Result
      } }
    },
  })
  return { handler, calls, args, clock }
}

function assertHeaders(response: Response) {
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/)
  for (const name of ['set-cookie', 'location', 'authorization', 'www-authenticate']) {
    assert.equal(response.headers.has(name), false, `${name} must not be emitted`)
  }
}

async function assertEnvelope(response: Response, status: number, result: Result, warnings?: readonly Source[]) {
  assert.equal(response.status, status)
  assertHeaders(response)
  const body = await response.json()
  assert.deepEqual(body, {
    version: 1, operation: 'm2-dashboard-night', environment: 'production', runId: RUN_ID, result,
    ...(warnings ? { completion: 'partial', warningSources: [...warnings] } : {}),
  })
  assert.deepEqual(Object.keys(body).sort(), [
    'environment', 'operation', 'result', 'runId', 'version',
    ...(warnings ? ['completion', 'warningSources'] : []),
  ].sort())
  assert.deepEqual(Object.keys(body.result).sort(), ['counts', 'elapsedMs', 'equivalence', 'state', 'updatedAt'])
  assert.deepEqual(Object.keys(body.result.counts).sort(), [...SOURCES].sort())
  for (const source of SOURCES) assert.deepEqual(Object.keys(body.result.counts[source]).sort(), ['error', 'ready'])
  assert.deepEqual(Object.keys(body.result.equivalence).sort(), ['checked', 'differences', 'matched'])
  for (const privateValue of [PRIVATE, SECRET]) assert.equal(JSON.stringify(body).includes(privateValue), false)
  if (warnings) {
    assert.equal(body.result.state, 'error', 'partial completion must not promote the original engine state')
    assert.equal(Object.hasOwn(body.result, 'completion'), false)
    assert.equal(Object.hasOwn(body.result, 'warningSources'), false)
  } else {
    assert.equal(Object.hasOwn(body, 'completion'), false)
    assert.equal(Object.hasOwn(body, 'warningSources'), false)
  }
  return body
}

async function assertFailure(response: Response, status = 503, code = 'M2_NIGHT_CALCULATION_FAILED') {
  assert.equal(response.status, status)
  assertHeaders(response)
  assert.deepEqual(await response.json(), { code })
}

const qualifying: [string, () => Result, Source[], number, number][] = [
  ['real population 7: Margen fails, CRM 7 and other globals ready (42/35)',
    () => evidence(), ['rentabilidad'], 42, 35],
  ['multiple global failures (42/28)',
    () => evidence({ failedGlobals: ['rentabilidad', 'finance'] }), ['finance', 'rentabilidad'], 42, 28],
  ['CRM partial subset 6 ready + 1 error (42 checked, 41 matched)',
    () => evidence({ failedGlobals: [], crmReady: 6, crmError: 1 }), ['crm'], 42, 41],
  ['CRM fully failed but five globals saved (42/35)',
    () => evidence({ failedGlobals: [], crmReady: 0, crmError: 7 }), ['crm'], 42, 35],
  ['global and CRM failures coexist (42/34)',
    () => evidence({ crmReady: 6, crmError: 1 }), ['crm', 'rentabilidad'], 42, 34],
  ['only CRM is ready, all five globals failed (42/7)',
    () => evidence({ failedGlobals: GLOBALS }), [...GLOBALS], 42, 7],
  ['one retained match is sufficient, not a percentage threshold (6/1)',
    () => evidence({ failedGlobals: GLOBALS, crmReady: 1 }), [...GLOBALS], 6, 1],
  ['CRM subset with one retained match and five failed globals (42/1)',
    () => evidence({ failedGlobals: GLOBALS, crmReady: 1, crmError: 6 }), [...SOURCES], 42, 1],
  ['differences are a set, but warning order is the independent source order', () => {
    const result = evidence({ failedGlobals: ['decisions', 'finance', 'rentabilidad'], crmReady: 6, crmError: 1 })
    result.equivalence.differences = ['decisions', 'rentabilidad', 'crm', 'finance']
    return result
  }, ['finance', 'crm', 'rentabilidad', 'decisions'], 42, 20],
  ['largest safe checked population is accepted', () => evidence({
    crmReady: Math.floor(Number.MAX_SAFE_INTEGER / 6),
  }), ['rentabilidad'], 6 * Math.floor(Number.MAX_SAFE_INTEGER / 6), 5 * Math.floor(Number.MAX_SAFE_INTEGER / 6)],
]
for (const [label, make, warnings, checked, matched] of qualifying) {
  test(`qualifying source-only partial: ${label}`, async () => {
    const original = make(), before = clone(original)
    assert.equal(original.equivalence.checked, checked)
    assert.equal(original.equivalence.matched, matched)
    const projected = m2DashboardNightTechnicalResult(original)
    assert.deepEqual(projected, before)
    assert.equal(projected.state, 'error')
    assert.deepEqual(m2DashboardNightPartialSources(original), warnings)
    assert.deepEqual(m2DashboardNightPartialSources(projected), warnings)
    const h = harness(original)
    await assertEnvelope(await h.handler(request()), 200, before, warnings)
    assert.deepEqual(original, before, 'classification and HTTP must not mutate or repair native evidence')
    assert.deepEqual(h.calls, ['clock', 'runtime', 'recalculate'])
    assert.equal(h.args.length, 1)
  })
}

for (const source of GLOBALS) {
  test(`each global source can independently fail: ${source}`, async () => {
    const result = evidence({ failedGlobals: [source] })
    assert.deepEqual(m2DashboardNightPartialSources(result), [source])
    await assertEnvelope(await harness(result).handler(request()), 200, result, [source])
  })
}

test('partial response keeps actor3/night/server clock and one Madrid-day runId, ignoring request metadata', async () => {
  const result = evidence(), h = harness(result)
  const input = request({
    'x-actor-id': '904', 'x-reason': 'manual', 'x-run-id': 'forged', 'x-now': '1970-01-01',
    'x-vercel-cron': '1', 'ce-type': 'com.vercel.schedule.v1beta',
  })
  assert.equal(input.body, null)
  await assertEnvelope(await h.handler(input), 200, result, ['rentabilidad'])
  assert.equal(h.args.length, 1)
  assert.equal(h.args[0].length, 4)
  const [actor, reason, now, runId] = h.args[0]
  assert.equal(actor, 3); assert.equal(reason, 'night'); assert.equal(runId, RUN_ID)
  assert(now instanceof Date); assert.equal(now.toISOString(), FIXED_ISO)
  assert.notEqual(now, h.clock)
  assert.equal(h.clock.toISOString(), FIXED_ISO)
  assert.deepEqual(h.calls, ['clock', 'runtime', 'recalculate'])
})

const nonqualifying: [string, (result: Result) => void][] = [
  ['no publication timestamp', result => { result.updatedAt = null }],
  ['checked is not 6 * population', result => { result.equivalence.checked = 41 }],
  ['checked overstates population', result => { result.equivalence.checked = 48 }],
  ['false matched: one unrelated readback mismatch', result => { result.equivalence.matched = 34 }],
  ['false matched: extra claimed match', result => { result.equivalence.matched = 36 }],
  ['false matched: equal checked despite a failed source', result => { result.equivalence.matched = 42 }],
  ['zero matched despite otherwise plausible source errors', result => { result.equivalence.matched = 0 }],
  ['duplicate differences', result => { result.equivalence.differences = ['rentabilidad', 'rentabilidad'] }],
  ['omitted failed source from differences', result => { result.equivalence.differences = [] }],
  ['extra unrelated difference', result => { result.equivalence.differences = ['rentabilidad', 'finance'] }],
  ['same size but wrong difference set', result => { result.equivalence.differences = ['finance'] }],
  ['all sources failed: checked 42 / matched 0', result => {
    Object.assign(result, evidence({ failedGlobals: GLOBALS, crmReady: 0, crmError: 7 }))
  }],
  ['all ready but state error: no source warning', result => {
    Object.assign(result, evidence({ failedGlobals: [] }))
  }],
  ['empty CRM population', result => {
    Object.assign(result, evidence({ crmReady: 0, crmError: 0 }))
  }],
  ['changed CRM population invalidates old checked evidence', result => { result.counts.crm.error = 1 }],
  ['CRM population sum is unsafe although both counters are individually safe', result => {
    result.counts.crm = { ready: Number.MAX_SAFE_INTEGER, error: 1 }
  }],
]
for (const source of GLOBALS) {
  nonqualifying.push(
    [`${source} omitted global outcome (ready+error=0)`, result => { result.counts[source] = { ready: 0, error: 0 } }],
    [`${source} duplicate ready outcome (ready+error=2)`, result => { result.counts[source] = { ready: 2, error: 0 } }],
    [`${source} duplicate failed outcome (ready+error=2)`, result => { result.counts[source] = { ready: 0, error: 2 } }],
    [`${source} simultaneous ready and error`, result => { result.counts[source] = { ready: 1, error: 1 } }],
  )
}
for (const [label, mutate] of nonqualifying) {
  test(`nonqualifying native error remains legacy HTTP 503: ${label}`, async () => {
    const result = evidence(); mutate(result)
    const before = clone(result)
    assert.deepEqual(m2DashboardNightTechnicalResult(result), before, 'valid technical DTO is not silently repaired')
    assert.equal(m2DashboardNightPartialSources(result), null)
    await assertEnvelope(await harness(result).handler(request()), 503, before)
    assert.deepEqual(result, before)
  })
}

for (const [state, status] of [['busy', 409], ['forbidden', 403], ['pending', 503]] as const) {
  for (const partialEvidence of [true, false]) {
    test(`state ${state} never qualifies even with ${partialEvidence ? 'partial' : 'fully matched'} plausible counts`, async () => {
      const result = evidence({ state, ...(partialEvidence ? {} : { failedGlobals: [] }) })
      const before = clone(result)
      assert.equal(m2DashboardNightPartialSources(result), null)
      assert.deepEqual(m2DashboardNightTechnicalResult(result), before)
      await assertEnvelope(await harness(result).handler(request()), status, before)
      assert.deepEqual(result, before)
    })
  }
}

test('ready with plausible fully matched population 7 keeps legacy HTTP 200 without warnings', async () => {
  const result = evidence({ state: 'ready', failedGlobals: [] })
  assert.equal(result.equivalence.checked, 42); assert.equal(result.equivalence.matched, 42)
  assert.equal(m2DashboardNightPartialSources(result), null)
  await assertEnvelope(await harness(result).handler(request()), 200, result)
})

test('ready carrying source errors is malformed, never reclassified as partial', async () => {
  const result = evidence({ state: 'ready' })
  assert.equal(m2DashboardNightPartialSources(result), null)
  assert.throws(() => m2DashboardNightTechnicalResult(result), /M2_NIGHT_RESULT_INVALID/)
  await assertFailure(await harness(result).handler(request()))
})

const invalidValues: [string, unknown][] = [
  ['negative', -1], ['fraction', 0.5], ['NaN', NaN], ['Infinity', Infinity],
  ['unsafe integer', Number.MAX_SAFE_INTEGER + 1], ['numeric string', '1'],
  ['undefined', undefined], ['null', null], ['boolean', true], ['BigInt', BigInt(999)],
]
const malformed: [string, () => unknown][] = [
  ['null result', () => null], ['missing result', () => undefined], ['private primitive', () => PRIVATE],
  ['unknown native state partial remains invalid', () => ({ ...evidence(), state: 'partial' })],
  ['unknown native state', () => ({ ...evidence(), state: 'published' })],
  ['unknown difference source', () => {
    const result = evidence() as any; result.equivalence.differences = ['rentabilidad', 'users']; return result
  }],
  ['private difference', () => {
    const result = evidence() as any; result.equivalence.differences = [PRIVATE]; return result
  }],
  ['differences not an array', () => {
    const result = evidence() as any; result.equivalence.differences = 'rentabilidad'; return result
  }],
  ['missing counts', () => ({ ...evidence(), counts: undefined })],
  ['missing equivalence', () => ({ ...evidence(), equivalence: undefined })],
  ['matched exceeds checked', () => {
    const result = evidence(); result.equivalence.matched = 43; return result
  }],
  ['checked multiplication exceeds safe integer', () => evidence({
    crmReady: Math.floor(Number.MAX_SAFE_INTEGER / 6) + 1,
  })],
]
for (const source of SOURCES) {
  malformed.push([`omitted counts source ${source}`, () => {
    const result = evidence() as any; delete result.counts[source]; return result
  }])
  for (const field of ['ready', 'error'] as const) {
    for (const [label, value] of invalidValues) malformed.push([`invalid ${source}.${field}: ${label}`, () => {
      const result = evidence() as any; result.counts[source][field] = value; return result
    }])
  }
}
for (const field of ['checked', 'matched'] as const) {
  for (const [label, value] of invalidValues) malformed.push([`invalid equivalence.${field}: ${label}`, () => {
    const result = evidence() as any; result.equivalence[field] = value; return result
  }])
}
for (const [label, value] of invalidValues) malformed.push([`invalid elapsedMs: ${label}`, () => ({ ...evidence(), elapsedMs: value })])
for (const value of [undefined, '', '2026-12-30', 'not-a-date', '2026-02-30T00:00:00.000Z',
  '2026-12-30T00:00:00Z', '2026-12-30T01:00:00.000+01:00']) {
  malformed.push([`invalid publication timestamp: ${String(value)}`, () => ({ ...evidence(), updatedAt: value })])
}
for (const [label, make] of malformed) {
  test(`malformed result has only technical HTTP 503 code: ${label}`, async () => {
    const result = make()
    assert.throws(() => m2DashboardNightTechnicalResult(result))
    const h = harness(result)
    await assertFailure(await h.handler(request()))
    assert.deepEqual(h.calls, ['clock', 'runtime', 'recalculate'])
    assert.equal(h.args.length, 1)
  })
}

test('source-only partial projector is detached, strips adversarial extras and does not serialize private payloads', async () => {
  const expected = evidence({ failedGlobals: ['finance', 'rentabilidad'], crmReady: 6, crmError: 1 })
  const result: any = clone(expected)
  Object.assign(result, {
    payload: PRIVATE, raw: PRIVATE, secret: SECRET, generation: BigInt(999),
    actorId: 904, reason: 'manual', runId: 'forged', environment: 'staging',
    toJSON() { throw new Error('RAW_RESULT_MUST_NOT_BE_SERIALIZED') },
  })
  // Extra metadata is never authority, and must not even be read by the projector.
  for (const key of ['completion', 'warningSources']) Object.defineProperty(result, key, {
    enumerable: true, get() { throw new Error(`UNTRUSTED_${key}_MUST_NOT_BE_READ`) },
  })
  for (const source of SOURCES) {
    Object.assign(result.counts[source], {
      raw: PRIVATE, secret: SECRET, scopeKey: 'person:904', userId: PRIVATE,
      completion: 'ready', warningSources: ['users'], generation: BigInt(999),
      toJSON() { throw new Error('RAW_COUNTER_MUST_NOT_BE_SERIALIZED') },
    })
    Object.freeze(result.counts[source])
  }
  result.counts.privateSource = { raw: PRIVATE, generation: BigInt(999) }
  Object.assign(result.equivalence, {
    raw: PRIVATE, sql: PRIVATE, completion: 'ready', warningSources: ['users'],
    toJSON() { throw new Error('RAW_EQUIVALENCE_MUST_NOT_BE_SERIALIZED') },
  })
  Object.freeze(result.equivalence.differences); Object.freeze(result.equivalence)
  Object.freeze(result.counts); Object.freeze(result)
  const dto = m2DashboardNightTechnicalResult(result)
  assert.deepEqual(dto, expected); assert.notEqual(dto, result)
  assert.notEqual(dto.counts, result.counts); assert.notEqual(dto.equivalence, result.equivalence)
  assert.notEqual(dto.equivalence.differences, result.equivalence.differences)
  for (const source of SOURCES) assert.notEqual(dto.counts[source], result.counts[source])
  assert.deepEqual(m2DashboardNightPartialSources(dto), ['finance', 'crm', 'rentabilidad'])
  assert.deepEqual(m2DashboardNightPartialSources(result), ['finance', 'crm', 'rentabilidad'])
  await assertEnvelope(await harness(result).handler(request()), 200, expected, ['finance', 'crm', 'rentabilidad'])
  dto.counts.crm.ready = 999; dto.equivalence.differences.push('clients')
  assert.equal(result.counts.crm.ready, 6)
  assert.deepEqual(result.equivalence.differences, expected.equivalence.differences)
  assert.equal(result.payload, PRIVATE); assert.equal(result.generation, BigInt(999))
})

for (const state of ['error', 'ready', 'busy', 'forbidden', 'pending'] as const) {
  test(`forged completion/warning extras cannot grant partial status or leak: ${state}`, async () => {
    const expected = evidence({ state, failedGlobals: [] })
    if (state === 'error') expected.updatedAt = null
    const result: any = clone(expected)
    Object.assign(result, { completion: 'partial', warningSources: ['rentabilidad', PRIVATE], payload: PRIVATE })
    Object.assign(result.counts.crm, { completion: 'partial', warningSources: ['finance'], secret: SECRET })
    Object.assign(result.equivalence, { completion: 'partial', warningSources: ['decisions'], raw: PRIVATE })
    assert.deepEqual(m2DashboardNightTechnicalResult(result), expected)
    assert.equal(m2DashboardNightPartialSources(result), null)
    const status = state === 'ready' ? 200 : state === 'busy' ? 409 : state === 'forbidden' ? 403 : 503
    await assertEnvelope(await harness(result).handler(request()), status, expected)
    assert.equal(result.completion, 'partial')
    assert.deepEqual(result.warningSources, ['rentabilidad', PRIVATE])
  })
}

test('returned warning array cannot mutate native differences or future classification', () => {
  const result = evidence({ failedGlobals: ['finance', 'rentabilidad'] })
  const before = clone(result)
  const warnings = m2DashboardNightPartialSources(result)
  assert(warnings)
  assert.notEqual(warnings, result.equivalence.differences)
  warnings.push('clients')
  assert.deepEqual(result, before)
  assert.deepEqual(m2DashboardNightPartialSources(result), ['finance', 'rentabilidad'])
})

for (const [label, patch, status, code] of [
  ['preview is not Production', { VERCEL_ENV: 'preview' }, 404, 'M2_NIGHT_PRODUCTION_ONLY'],
  ['wrong branch', { VERCEL_GIT_COMMIT_REF: 'staging' }, 404, 'M2_NIGHT_PRODUCTION_ONLY'],
  ['sandbox enabled', { FINANCE_STAGING_SANDBOX: '1' }, 404, 'M2_NIGHT_PRODUCTION_ONLY'],
  ['wrong target', { VERCEL_TARGET_ENV: 'preview' }, 404, 'M2_NIGHT_PRODUCTION_ONLY'],
  ['empty target', { VERCEL_TARGET_ENV: '' }, 404, 'M2_NIGHT_PRODUCTION_ONLY'],
  ['read-only finance', { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, 404, 'M2_NIGHT_PRODUCTION_ONLY'],
  ['read-only Production', { IO_PRODUCTION_READ_ONLY: '1' }, 404, 'M2_NIGHT_PRODUCTION_ONLY'],
  ['secret absent', { M2_CRON_SECRET: undefined }, 401, 'M2_NIGHT_UNAUTHORIZED'],
  ['short secret', { M2_CRON_SECRET: '123456789012345' }, 401, 'M2_NIGHT_UNAUTHORIZED'],
] as [string, M2DashboardNightEnvironment, number, string][]) {
  test(`qualifying fixture does not bypass unchanged guard/auth: ${label}`, async () => {
    const h = harness(evidence(), Object.freeze({ ...ENV, ...patch }))
    await assertFailure(await h.handler(request()), status, code)
    assert.deepEqual(h.calls, []); assert.deepEqual(h.args, [])
  })
}

test('wrong Bearer never reaches qualifying runtime evidence', async () => {
  const h = harness(evidence())
  await assertFailure(await h.handler(request({ authorization: 'Bearer wrong-synthetic-secret' })), 401, 'M2_NIGHT_UNAUTHORIZED')
  assert.deepEqual(h.calls, []); assert.deepEqual(h.args, [])
})

test('minimum 16-character Production secret accepts the same partial contract through the internal env seam', async () => {
  const secret = '1234567890123456', result = evidence()
  const h = harness(result, Object.freeze({ ...ENV, M2_CRON_SECRET: secret }))
  await assertEnvelope(await h.handler(request({ authorization: `Bearer ${secret}` })), 200, result, ['rentabilidad'])
  assert.equal(h.args.length, 1)
})

test('Margen ready=1/error=1 is not a single global outcome and cannot complete partial', async () => {
  const result = evidence()
  result.counts.rentabilidad = { ready: 1, error: 1 }
  const before = clone(result)
  assert.deepEqual(m2DashboardNightTechnicalResult(result), before)
  assert.equal(m2DashboardNightPartialSources(result), null)
  const h = harness(result)
  const body = await assertEnvelope(await h.handler(request()), 503, before)
  assert.equal(body.result.state, 'error')
  assert.equal(Object.hasOwn(body, 'completion'), false)
  assert.equal(Object.hasOwn(body, 'warningSources'), false)
  assert.deepEqual(result, before)
  assert.equal(h.args.length, 1)
})

test('Margen ready=1/error=1 can never authorize global ready either', async () => {
  const result = evidence({ state: 'ready', failedGlobals: [] })
  result.counts.rentabilidad = { ready: 1, error: 1 }
  const before = clone(result)
  assert.equal(m2DashboardNightPartialSources(result), null)
  assert.throws(() => m2DashboardNightTechnicalResult(result), /M2_NIGHT_RESULT_INVALID/)
  const h = harness(result)
  await assertFailure(await h.handler(request()))
  assert.deepEqual(result, before)
  assert.equal(h.args.length, 1)
})

for (const selector of ['', 'manual', 'manual-fresh-2026-12-30-margin-v1',
  'manual-fresh-2026-12-31-margin-v1', 'synthetic-unknown']) {
  test(`qualifying partial evidence grants no invocation-header exception: ${JSON.stringify(selector)}`, async () => {
    const h = harness(evidence())
    await assertFailure(await h.handler(request({ 'x-m2-night-invocation': selector })), 400, 'M2_NIGHT_INVOCATION_INVALID')
    assert.deepEqual(h.calls, []); assert.deepEqual(h.args, [])
  })
}

test('native partial metadata cannot fabricate manual freshness in the Production envelope', async () => {
  const expected = evidence(), result: any = clone(expected)
  for (const key of ['requestedAt', 'invocation']) Object.defineProperty(result, key, {
    enumerable: true, get() { throw new Error(`UNTRUSTED_${key}_MUST_NOT_BE_READ`) },
  })
  assert.deepEqual(m2DashboardNightTechnicalResult(result), expected)
  await assertEnvelope(await harness(result).handler(request()), 200, expected, ['rentabilidad'])
})
