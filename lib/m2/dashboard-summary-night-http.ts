import { timingSafeEqual } from 'node:crypto'
import { m2DashboardNightRequestAllowed, type M2DashboardNightEnvironment } from './dashboard-summary-night-boundary'
import { m2DashboardMadridCalendar, M2_DASHBOARD_SOURCES } from './dashboard-summary-types'
import type { M2DashboardSummaryRecalculation } from './dashboard-summary-producer'

export interface M2DashboardNightHttpDependencies {
  /** Internal test seams, never request-provided authority or runtime configuration. */
  env?: M2DashboardNightEnvironment
  now?: () => Date
  loadRuntime?: () => Promise<{
    recalculate(actorId: number, reason: 'night' | 'manual', now: Date, runId: string): Promise<M2DashboardSummaryRecalculation>
  }>
}
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const fail = (code: string, status: number) => Response.json({ code }, { status, headers })

function authenticated(request: Request, env: M2DashboardNightEnvironment): boolean {
  // Existing private Stage transport credential, reviewed separately from the
  // native actor3 authorization. Never read a Production CRON_SECRET fallback.
  const secret = env.RENTABILIDAD_STAGING_CRON_SECRET
  if (!secret || secret.length < 16 || /[\r\n]/.test(secret)) return false
  const actual = Buffer.from(request.headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return actual.byteLength === expected.byteLength && timingSafeEqual(actual, expected)
}

async function emptyPost(request: Request): Promise<boolean> {
  if (request.body === null) return true
  const reader = request.body.getReader()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const first = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('M2_BODY_TIMEOUT')), 1000) }),
    ])
    return first.done === true
  } catch { return false }
  finally {
    if (timer !== undefined) clearTimeout(timer)
    void reader.cancel().catch(() => {})
  }
}

/** Allowlist only. A valid typed engine is not permission to serialize its extras. */
export function m2DashboardNightTechnicalResult(value: unknown): M2DashboardSummaryRecalculation {
  if (!value || typeof value !== 'object') throw new Error('M2_NIGHT_RESULT_INVALID')
  const original = value as M2DashboardSummaryRecalculation
  const integer = (number: unknown): number is number => Number.isSafeInteger(number) && (number as number) >= 0
  if (!['ready', 'busy', 'pending', 'forbidden', 'error'].includes(original.state)
    || !integer(original.elapsedMs) || !original.equivalence
    || !integer(original.equivalence.checked) || !integer(original.equivalence.matched)
    || original.equivalence.matched > original.equivalence.checked
    || !Array.isArray(original.equivalence.differences)
    || !original.equivalence.differences.every(source => M2_DASHBOARD_SOURCES.includes(source))
    || !(original.updatedAt === null || (typeof original.updatedAt === 'string'
      && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(original.updatedAt)
      && new Date(original.updatedAt).toISOString() === original.updatedAt))) throw new Error('M2_NIGHT_RESULT_INVALID')
  const counts = {} as M2DashboardSummaryRecalculation['counts']
  for (const source of M2_DASHBOARD_SOURCES) {
    const counter = original.counts?.[source]
    if (!counter || !integer(counter.ready) || !integer(counter.error)) throw new Error('M2_NIGHT_RESULT_INVALID')
    counts[source] = { ready: counter.ready, error: counter.error }
  }
  // A transport success cannot turn a partial/error native result into green.
  if (original.state === 'ready' && (original.updatedAt === null || original.equivalence.checked === 0
    || original.equivalence.checked !== original.equivalence.matched || original.equivalence.differences.length
    || M2_DASHBOARD_SOURCES.some(source => counts[source].error !== 0 || counts[source].ready === 0))) {
    throw new Error('M2_NIGHT_RESULT_INVALID')
  }
  return { state: original.state, counts, updatedAt: original.updatedAt,
    equivalence: { checked: original.equivalence.checked, matched: original.equivalence.matched,
      differences: [...original.equivalence.differences] }, elapsedMs: original.elapsedMs }
}

/** A source warning is not full equivalence. The unchanged producer sets updatedAt
 * only after publication, complete per-user readback and live generation/owner checks.
 * Its outer failures clear updatedAt and matched. Verify every successful comparison
 * is accounted for before accepting a completed partial, including mixed CRM scopes. */
export function m2DashboardNightPartialSources(result: M2DashboardSummaryRecalculation) {
  if (result.state !== 'error' || result.updatedAt === null) return null
  const population = result.counts.crm.ready + result.counts.crm.error
  if (!Number.isSafeInteger(population) || population <= 0) return null
  const globals = M2_DASHBOARD_SOURCES.filter(source => source !== 'crm')
  if (globals.some(source => result.counts[source].ready + result.counts[source].error !== 1)) return null
  const checked = population * M2_DASHBOARD_SOURCES.length
  const matched = globals.reduce((sum, source) => sum + result.counts[source].ready * population, result.counts.crm.ready)
  const warnings = M2_DASHBOARD_SOURCES.filter(source => result.counts[source].error > 0)
  const differences = result.equivalence.differences
  if (!Number.isSafeInteger(checked) || !Number.isSafeInteger(matched) || matched <= 0
    || result.equivalence.checked !== checked || result.equivalence.matched !== matched
    || !warnings.length || new Set(differences).size !== differences.length
    || differences.length !== warnings.length || warnings.some(source => !differences.includes(source))) return null
  return warnings
}

async function loadRuntime() {
  const producer = await import('./dashboard-summary-producer')
  producer.assertM2DashboardSummaryStage()
  return { recalculate: producer.recalculateM2DashboardSummary }
}

/** No CloudEvents or invented Vercel metadata. The server fixes actor/reason/time
 * and one runId per Madrid day. The unchanged native engine owns lock, live DB/role
 * and owner checks, revision/CAS, publication, readback and its durable audit receipt.
 * No retry, financial writer, second receipt store or session fabrication here.
 * Engine publication and audit are separate transactions: a timeout/crash is NOT
 * exactly-once/rollback proof, and does not authorize retrying an uncertain outcome. */
export function createM2DashboardNightHttpHandler(dependencies: M2DashboardNightHttpDependencies = {}) {
  return async function handleM2DashboardNight(request: Request): Promise<Response> {
    const env = dependencies.env ?? process.env
    if (!m2DashboardNightRequestAllowed(request, env)) return fail('M2_NIGHT_STAGE_ONLY', 404)
    if (!authenticated(request, env)) return fail('M2_NIGHT_UNAUTHORIZED', 401)
    const invocation = request.headers.get('x-m2-night-invocation')
    if (invocation !== null && invocation !== 'manual-fresh-2026-12-30-margin-v1') {
      return fail('M2_NIGHT_INVOCATION_INVALID', 400)
    }
    const manualFresh = invocation !== null
    if (!await emptyPost(request)) return fail('M2_NIGHT_EMPTY_POST_REQUIRED', 400)
    try {
      const now = new Date((dependencies.now?.() ?? new Date()).getTime())
      const { businessDay } = m2DashboardMadridCalendar(now)
      if (manualFresh && businessDay !== '2026-12-30') return fail('M2_NIGHT_MANUAL_FRESH_EXPIRED', 400)
      const runId = manualFresh ? 'railway_m2_staging_night_manual_2026-12-30_margin_v1'
        : `railway_m2_staging_night_${businessDay}`
      const manualMetadata = manualFresh ? { requestedAt: now.toISOString(), invocation: 'manual-fresh' } : {}
      const runtime = await (dependencies.loadRuntime ?? loadRuntime)()
      const result = m2DashboardNightTechnicalResult(await runtime.recalculate(3, manualFresh ? 'manual' : 'night', now, runId))
      // A stable manual id intentionally delegates redelivery to the native receipt.
      // An old publication is not fresh: do not expose it, reset it or retry it.
      if (manualFresh && result.updatedAt !== null && result.updatedAt !== manualMetadata.requestedAt) {
        return fail('M2_NIGHT_FRESH_RESULT_MISMATCH', 503)
      }
      const warningSources = m2DashboardNightPartialSources(result)
      if (warningSources) {
        // Successful completion of a partial publication, NOT a ready result.
        // Keep the native error/counts/equivalence and its audit receipt unchanged.
        return Response.json({ version: 1, operation: 'm2-dashboard-night', environment: 'staging', runId,
          result, ...manualMetadata, completion: 'partial', warningSources }, { status: 200, headers })
      }
      const status = result.state === 'ready' ? 200 : result.state === 'busy' ? 409
        : result.state === 'forbidden' ? 403 : 503
      return Response.json({ version: 1, operation: 'm2-dashboard-night', environment: 'staging', runId, result,
        ...manualMetadata }, { status, headers })
    } catch {
      // Neither API responses nor logs expose raw errors, payloads or secrets.
      return fail('M2_NIGHT_CALCULATION_FAILED', 503)
    }
  }
}
