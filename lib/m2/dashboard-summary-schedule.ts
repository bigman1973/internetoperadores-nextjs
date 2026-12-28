import { handleSchedule, type ScheduleMetadata } from '@vercel/schedules'
import type { M2DashboardSummaryRecalculation } from './dashboard-summary-producer'

/** DESIGN ONLY: no root api/ file or vercel.json trigger is installed while the team's
 * Schedules Beta entitlement and this Next build's private output remain unverified.
 * A source filename is NOT a verified output identifier. Never expose this as a public
 * route: handleSchedule parses CloudEvents; it does not authenticate callers.
 *
 * After those gates, a private entrypoint may export:
 *   export const POST = createM2DashboardNightHandler()
 * and declare ONLY experimentalTriggers: [{ type: 'schedule/v1beta' }]. Add the schedule
 * separately after verifying the actual .func output, not by assuming api/ is built by Next.
 * No path target, CRON_SECRET, proxy exception, new service, or legacy cron change.
 * New static Preview schedules start inactive; no SDK management method is called here.
 */
export const M2_DASHBOARD_NIGHT_DESIGN = Object.freeze({
  name: 'm2-dashboard-night', namespace: 'default', schedule: '0 0 * * *',
  timezone: 'Europe/Madrid', branch: 'staging', trigger: 'schedule/v1beta',
  sourceCandidate: 'api/m2-dashboard-night.ts',
  readiness: 'blocked-unverified-team-and-next-private-output',
} as const)

const SOURCES = ['finance', 'clients', 'contracts', 'rentabilidad', 'decisions', 'crm'] as const
const STATES = ['ready', 'error', 'pending', 'busy', 'forbidden'] as const
const TOKEN = /^[A-Za-z0-9_-]{1,128}$/

export interface M2DashboardNightRuntime {
  recalculate(actorId: number, reason: 'night', now: Date, executionId: string): Promise<M2DashboardSummaryRecalculation>
}
export interface M2DashboardNightDependencies {
  /** Internal test seams only. Never take these from request headers, body or query. */
  env?: Record<string, string | undefined>
  now?: () => Date
  loadRuntime?: () => Promise<M2DashboardNightRuntime>
}
export type M2DashboardNightOutcome =
  | { state: 'completed'; code: 'M2_NIGHT_COMPLETED'; executionId: string; result: M2DashboardSummaryRecalculation }
  | { state: 'blocked'; code: 'M2_NIGHT_STAGE_ONLY' | 'M2_NIGHT_METADATA_INVALID' | 'M2_NIGHT_RUNTIME_BLOCKED'
      | 'M2_NIGHT_RESULT_INVALID' | 'M2_NIGHT_CALCULATION_FAILED' }

function validMetadata(metadata: ScheduleMetadata): boolean {
  return Boolean(metadata && metadata.name === M2_DASHBOARD_NIGHT_DESIGN.name
    && metadata.namespace === 'default' && metadata.source === 'static'
    && metadata.expression === M2_DASHBOARD_NIGHT_DESIGN.schedule
    && typeof metadata.executionId === 'string' && TOKEN.test(metadata.executionId)
    && typeof metadata.scheduleId === 'string' && TOKEN.test(metadata.scheduleId)
    && metadata.scheduledAt instanceof Date && Number.isFinite(metadata.scheduledAt.getTime()))
}

function technicalResult(result: M2DashboardSummaryRecalculation): M2DashboardSummaryRecalculation {
  const integer = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0
  if (!result || !STATES.includes(result.state) || !integer(result.elapsedMs)
    || !(result.updatedAt === null || (typeof result.updatedAt === 'string'
      && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(result.updatedAt)
      && Number.isFinite(Date.parse(result.updatedAt))))
    || !result.equivalence || !integer(result.equivalence.checked) || !integer(result.equivalence.matched)
    || result.equivalence.matched > result.equivalence.checked
    || !Array.isArray(result.equivalence.differences)
    || !result.equivalence.differences.every(source => SOURCES.includes(source))) {
    throw new Error('M2_NIGHT_RESULT_INVALID')
  }
  const counts = {} as M2DashboardSummaryRecalculation['counts']
  for (const source of SOURCES) {
    const count = result.counts?.[source]
    if (!count || !integer(count.ready) || !integer(count.error)) throw new Error('M2_NIGHT_RESULT_INVALID')
    counts[source] = { ready: count.ready, error: count.error }
  }
  // Explicit allowlist: never serialize a native reader payload, auth, names, SQL or raw errors.
  return { state: result.state, counts, updatedAt: result.updatedAt,
    equivalence: { checked: result.equivalence.checked, matched: result.equivalence.matched,
      differences: [...result.equivalence.differences] }, elapsedMs: result.elapsedMs }
}

async function loadRuntime(): Promise<M2DashboardNightRuntime> {
  const producer = await import('./dashboard-summary-producer')
  producer.assertM2DashboardSummaryStage()
  return { recalculate: producer.recalculateM2DashboardSummary }
}

/** Engine contract: pass the UNMODIFIED executionId as its fourth argument (runId).
 * The engine exclusively owns durable idempotency through dashboard-summary-audit.ts:
 * readM2DashboardExecutionReceipt BEFORE sources and appendM2DashboardExecutionReceipt
 * AFTER technical result, both under its SAME producer advisory lock. SyncLog PK is the
 * audit's SHA256(runId)-derived UUID; this wrapper does not create/read/update receipts.
 * A duplicate returns the prior technical DTO. The engine must retain Stage+DB/role+active
 * actor3 SUPER_ADMIN+isArea4Owner authorization before receipt/source IO and its existing
 * nonblocking lock (busy once, no retry). No temporal/day dedup or polling is claimed.
 * Manual/import do not depend on this wrapper. A crash before the engine receipt commits
 * is not exactly-once proof; this callback does not invent a separate claim or recovery lease.
 */
export async function executeM2DashboardNight(
  metadata: ScheduleMetadata, dependencies: M2DashboardNightDependencies = {},
): Promise<M2DashboardNightOutcome> {
  const env = dependencies.env ?? process.env
  // Night is STRICTLY the staging Preview branch, even if the manual engine accepts its feature branch.
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging') {
    return { state: 'blocked', code: 'M2_NIGHT_STAGE_ONLY' }
  }
  if (!validMetadata(metadata)) return { state: 'blocked', code: 'M2_NIGHT_METADATA_INVALID' }
  // Copy before awaits. Manual provider invocation needn't fall at midnight; use execution now.
  const executionId = metadata.executionId
  let now: Date
  try {
    now = new Date((dependencies.now?.() ?? new Date()).getTime())
    if (!Number.isFinite(now.getTime())) throw new Error()
  } catch { return { state: 'blocked', code: 'M2_NIGHT_METADATA_INVALID' } }
  let runtime: M2DashboardNightRuntime
  try { runtime = await (dependencies.loadRuntime ?? loadRuntime)() }
  catch { return { state: 'blocked', code: 'M2_NIGHT_RUNTIME_BLOCKED' } }
  let original: M2DashboardSummaryRecalculation
  try { original = await runtime.recalculate(3, 'night', now, executionId) }
  catch { return { state: 'blocked', code: 'M2_NIGHT_CALCULATION_FAILED' } }
  try {
    return { state: 'completed', code: 'M2_NIGHT_COMPLETED', executionId, result: technicalResult(original) }
  } catch { return { state: 'blocked', code: 'M2_NIGHT_RESULT_INVALID' } }
}

/** Encapsulated SDK callback only; not exported as POST from any deployed API route. */
export function createM2DashboardNightHandler(dependencies: M2DashboardNightDependencies = {}) {
  return handleSchedule(async metadata => {
    const outcome = await executeM2DashboardNight(metadata, dependencies)
    console.info('[m2-dashboard-night]', JSON.stringify(outcome))
    // Provider marks failures as failed, with no function retry. Busy is acknowledged once.
    if (outcome.state === 'blocked') throw new Error(outcome.code)
    if (outcome.state === 'completed' && !['ready', 'busy'].includes(outcome.result.state)) {
      throw new Error('M2_NIGHT_RESULT_NOT_READY')
    }
  })
}
