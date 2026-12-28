import { Prisma } from '@prisma/client'
import {
  M2_DASHBOARD_ERROR_CODES, M2_DASHBOARD_SOURCES, M2DashboardSummaryError,
  assertM2DashboardBusinessDay, assertM2DashboardCalculatedAt, assertM2DashboardKey,
  assertM2DashboardPeriod, assertM2DashboardSource, m2DashboardPersonScope,
  type Entry, type M2DashboardSummaryPublishResult, type M2DashboardSummaryReadEntry,
  type M2DashboardSummaryReadOptions, type M2DashboardSummaryReadResult,
} from './dashboard-summary-types'

export * from './dashboard-summary-types'

/** Also accepts a caller's Prisma.TransactionClient: invalidation joins its transaction. */
export interface M2DashboardSummaryDatabase {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>
}
/** A root PrismaClient is required for publication so a package cannot be partly committed. */
export type M2DashboardSummaryPublisher = M2DashboardSummaryDatabase & {
  $transaction<T>(fn: (tx: M2DashboardSummaryDatabase) => Promise<T>, options?: {
    maxWait?: number
    timeout?: number
  }): Promise<T>
}

const MAX_GENERATION = BigInt('9223372036854775807')
const ZERO = BigInt(0)
const MAX_PACKAGE_ENTRIES = 1024
function generation(value: unknown, metadata = false): bigint {
  const code = metadata ? 'M2_INVALID_METADATA' : 'M2_INVALID_GENERATION'
  if (typeof value !== 'bigint' || value < ZERO || value > MAX_GENERATION) {
    throw new M2DashboardSummaryError(code)
  }
  return value
}

/** Reject values JSON.stringify would silently drop/coerce; retain the original JSON values. */
function originalJson(payload: unknown): string {
  const ancestors = new Set<object>()
  function visit(value: unknown): void {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return
    if (typeof value === 'number' && Number.isFinite(value)) return
    if (typeof value !== 'object' || value === null || ancestors.has(value)) {
      throw new M2DashboardSummaryError('M2_PAYLOAD_INVALID')
    }
    const proto = Object.getPrototypeOf(value)
    if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) {
      throw new M2DashboardSummaryError('M2_PAYLOAD_INVALID')
    }
    ancestors.add(value)
    if (Array.isArray(value)) {
      // No sparse slots, custom properties, symbols, getters or non-JSON elements.
      if (Reflect.ownKeys(value).length !== value.length + 1 || Object.keys(value).length !== value.length) {
        throw new M2DashboardSummaryError('M2_PAYLOAD_INVALID')
      }
      for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
        if (!descriptor || !('value' in descriptor)) throw new M2DashboardSummaryError('M2_PAYLOAD_INVALID')
        visit(descriptor.value)
      }
    } else {
      for (const key of Reflect.ownKeys(value)) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key)
        if (typeof key !== 'string' || !descriptor?.enumerable || !('value' in descriptor)) {
          throw new M2DashboardSummaryError('M2_PAYLOAD_INVALID')
        }
        visit(descriptor.value)
      }
    }
    ancestors.delete(value)
  }
  try {
    visit(payload)
    const json = JSON.stringify(payload)
    if (typeof json !== 'string') throw new M2DashboardSummaryError('M2_PAYLOAD_INVALID')
    return json
  } catch {
    // Never propagate a payload/getter/serialization message potentially containing PII.
    throw new M2DashboardSummaryError('M2_PAYLOAD_INVALID')
  }
}

function preparePackage(entries: readonly Entry[]) {
  if (!Array.isArray(entries) || !entries.length || entries.length > MAX_PACKAGE_ENTRIES) {
    throw new M2DashboardSummaryError('M2_INVALID_PACKAGE')
  }
  const seen = new Set<string>()
  return entries.map(entry => {
    assertM2DashboardKey(entry)
    assertM2DashboardCalculatedAt(entry.calculatedAt)
    const key = JSON.stringify([entry.source, entry.scopeKey, entry.period, entry.businessDay])
    if (seen.has(key)) throw new M2DashboardSummaryError('M2_INVALID_PACKAGE')
    seen.add(key)
    let payloadJson: string | null
    if (entry.state === 'ready') {
      if (entry.payload === null || entry.errorCode !== null) throw new M2DashboardSummaryError('M2_INVALID_ENTRY')
      payloadJson = originalJson(entry.payload)
    } else if (entry.state === 'error') {
      if (entry.payload !== null || !(M2_DASHBOARD_ERROR_CODES as readonly unknown[]).includes(entry.errorCode)) {
        throw new M2DashboardSummaryError('M2_INVALID_ENTRY')
      }
      payloadJson = null
    } else {
      throw new M2DashboardSummaryError('M2_INVALID_ENTRY')
    }
    // Copy technical fields before awaiting: callers cannot mutate a package during the lock wait.
    return { source: entry.source, scopeKey: entry.scopeKey, period: entry.period,
      businessDay: entry.businessDay, state: entry.state, calculatedAt: entry.calculatedAt,
      errorCode: entry.errorCode, payloadJson }
  })
}

interface ReadRow {
  control_generation: bigint
  source: string | null
  scope_key: string | null
  period: string | null
  business_day: string | null
  state: string | null
  payload: unknown
  calculated_at: Date | string | null
  generation: bigint | null
  error_code: string | null
}
function missingEntries(options: M2DashboardSummaryReadOptions, personScope: string): M2DashboardSummaryReadEntry[] {
  return M2_DASHBOARD_SOURCES.map(source => ({
    source, scopeKey: source === 'crm' ? personScope as `person:${string}` : 'global',
    period: options.period, businessDay: options.businessDay, state: 'missing', payload: null,
    calculatedAt: null, generation: null, errorCode: null,
  }))
}
function resultTimestamp(value: Date | string | null): string {
  try {
    const iso = value instanceof Date ? value.toISOString() : value
    assertM2DashboardCalculatedAt(iso)
    return iso
  } catch { throw new M2DashboardSummaryError('M2_INVALID_RESULT') }
}

/**
 * Call ONLY after live authentication/authorization; this helper does not authorize anyone.
 * ONE SELECT, ONE table (self-join), current generation only, no source reader or fallback.
 * CRM is scoped to the caller's effective userId; every other source is global.
 * A missing/invalidated row stays missing and is never replaced with zero or another day/person.
 */
export async function readM2DashboardSummary(
  db: M2DashboardSummaryDatabase,
  options: M2DashboardSummaryReadOptions,
): Promise<M2DashboardSummaryReadResult> {
  if (!options || typeof options !== 'object') throw new M2DashboardSummaryError('M2_INVALID_KEY')
  assertM2DashboardPeriod(options.period)
  assertM2DashboardBusinessDay(options.businessDay)
  const personScope = m2DashboardPersonScope(options.userId)
  // Snapshot the validated key, so mutation of options while awaiting cannot alter isolation.
  const period = options.period, businessDay = options.businessDay
  const sources = options.sources === undefined ? undefined : [...new Set(options.sources)]
  sources?.forEach(source => assertM2DashboardSource(source))
  if (sources?.length === 0) return { state: 'missing', period, businessDay, generation: null,
    entries: missingEntries({ period, businessDay, userId: options.userId }, personScope), updatedAt: null }
  const sourceFilter = sources ? Prisma.sql`e.source IN (${Prisma.join(sources)})` : Prisma.sql`TRUE`
  const rows = await db.$queryRaw<ReadRow[]>(Prisma.sql`
    SELECT c.generation AS control_generation,
      e.source, e.scope_key, e.period, e.business_day::text AS business_day,
      e.state, e.payload, e.calculated_at, e.generation, e.error_code
    FROM public.m2_dashboard_resumen AS c
    LEFT JOIN public.m2_dashboard_resumen AS e
      ON e.period = ${period} AND e.business_day = ${businessDay}::date
      AND e.generation = c.generation
      AND (
        (e.source = 'crm' AND e.scope_key = ${personScope})
        OR (e.source IN ('finance', 'clients', 'contracts', 'rentabilidad', 'decisions') AND e.scope_key = 'global')
      )
      AND ${sourceFilter}
    WHERE c.source = 'control' AND c.scope_key = 'control' AND c.period = 'control'
      AND c.business_day = DATE '1970-01-01'
    ORDER BY e.source
    LIMIT 6
  `)
  const entries = missingEntries({ period, businessDay, userId: options.userId }, personScope)
  if (!rows.length) return { state: 'missing', period, businessDay, generation: null, entries, updatedAt: null }
  const currentGeneration = generation(rows[0].control_generation, true)
  const found = new Set<string>()
  for (const row of rows) {
    if (generation(row.control_generation, true) !== currentGeneration) throw new M2DashboardSummaryError('M2_INVALID_METADATA')
    const index = M2_DASHBOARD_SOURCES.findIndex(source => source === row.source)
    // Defense in depth on the SQL boundary: never expose unknown sources, stale rows or other scopes.
    if (index < 0 || row.period !== period || row.business_day !== businessDay
      || (sources !== undefined && !sources.includes(M2_DASHBOARD_SOURCES[index]))
      || row.scope_key !== entries[index].scopeKey || row.generation !== currentGeneration) continue
    if (found.has(row.source!)) throw new M2DashboardSummaryError('M2_INVALID_RESULT')
    found.add(row.source!)
    if (row.state !== 'ready' && row.state !== 'error') throw new M2DashboardSummaryError('M2_INVALID_RESULT')
    if ((row.state === 'ready' && (row.payload === null || row.payload === undefined || row.error_code !== null))
      || (row.state === 'error' && (row.payload !== null || !(M2_DASHBOARD_ERROR_CODES as readonly unknown[]).includes(row.error_code)))) {
      throw new M2DashboardSummaryError('M2_INVALID_RESULT')
    }
    entries[index] = {
      ...entries[index], state: row.state, payload: row.payload,
      calculatedAt: resultTimestamp(row.calculated_at), generation: currentGeneration,
      errorCode: row.error_code as Entry['errorCode'],
    }
  }
  const incomplete = entries.some(entry => entry.state === 'missing')
  const state = incomplete ? 'missing' : entries.some(entry => entry.state === 'error') ? 'error' : 'ready'
  const updatedAt = incomplete ? null : entries.map(entry => entry.calculatedAt!).sort()[0]
  return { state, period, businessDay, generation: currentGeneration, entries, updatedAt }
}

/** Read initialized technical metadata. A missing control row is an error, not generation zero. */
export async function getM2DashboardGeneration(db: M2DashboardSummaryDatabase): Promise<bigint> {
  const rows = await db.$queryRaw<{ generation: bigint }[]>(Prisma.sql`
    SELECT generation FROM public.m2_dashboard_resumen
    WHERE source = 'control' AND scope_key = 'control' AND period = 'control'
      AND business_day = DATE '1970-01-01'
    LIMIT 1
  `)
  if (rows.length !== 1) throw new M2DashboardSummaryError('M2_NOT_INITIALIZED')
  return generation(rows[0].generation, true)
}

/**
 * Increment only technical metadata. Pass the import's tx to invalidate atomically with its changes.
 * Old result rows remain intact but immediately cease to match the read generation.
 */
export async function invalidateM2DashboardSummary(db: M2DashboardSummaryDatabase): Promise<bigint> {
  const rows = await db.$queryRaw<{ generation: bigint }[]>(Prisma.sql`
    UPDATE public.m2_dashboard_resumen
    SET generation = generation + 1, calculated_at = CURRENT_TIMESTAMP
    WHERE source = 'control' AND scope_key = 'control' AND period = 'control'
      AND business_day = DATE '1970-01-01'
    RETURNING generation
  `)
  if (rows.length !== 1) throw new M2DashboardSummaryError('M2_NOT_INITIALIZED')
  return generation(rows[0].generation, true)
}

/**
 * Producer contract: get generation BEFORE reading sources; calculate OUTSIDE this transaction;
 * publish with that expected generation. Caller controls import/night/manual SUPER_ADMIN triggers
 * and live privileges. This module neither schedules work nor stores permission snapshots.
 *
 * The short control-row lock serializes publications with each other and invalidations; it is NOT
 * a distributed lock around source calculations. The optional withM2SummaryLock coordinator
 * below uses a transaction-scoped advisory lock, never a session lock on pooled connections.
 * The entire supplied package is validated first, then upserted in ONE statement and ONE transaction.
 * Packages may contain global entries and/or multiple CRM scopes; missing sources are not fabricated.
 */
export async function publishM2DashboardSummary(
  db: M2DashboardSummaryPublisher,
  entries: readonly Entry[],
  expectedGeneration: bigint,
): Promise<M2DashboardSummaryPublishResult> {
  generation(expectedGeneration)
  const prepared = preparePackage(entries)
  return db.$transaction(async tx => {
    const control = await tx.$queryRaw<{ generation: bigint }[]>(Prisma.sql`
      SELECT generation FROM public.m2_dashboard_resumen
      WHERE source = 'control' AND scope_key = 'control' AND period = 'control'
        AND business_day = DATE '1970-01-01'
      LIMIT 1
      FOR UPDATE
    `)
    if (control.length !== 1) throw new M2DashboardSummaryError('M2_NOT_INITIALIZED')
    const currentGeneration = generation(control[0].generation, true)
    if (currentGeneration !== expectedGeneration) throw new M2DashboardSummaryError('M2_SOURCE_CHANGED')
    const values = prepared.map(entry => Prisma.sql`(
      ${entry.source}, ${entry.scopeKey}, ${entry.period}, ${entry.businessDay}::date,
      ${entry.state}, ${entry.payloadJson}::jsonb, ${entry.calculatedAt}::timestamptz,
      ${expectedGeneration}, ${entry.errorCode}
    )`)
    const written = await tx.$queryRaw<{ source: string; scope_key: string; period: string; business_day: string }[]>(Prisma.sql`
      INSERT INTO public.m2_dashboard_resumen
        (source, scope_key, period, business_day, state, payload, calculated_at, generation, error_code)
      VALUES ${Prisma.join(values)}
      ON CONFLICT (source, scope_key, period, business_day) DO UPDATE SET
        state = EXCLUDED.state, payload = EXCLUDED.payload,
        calculated_at = EXCLUDED.calculated_at, generation = EXCLUDED.generation,
        error_code = EXCLUDED.error_code
      RETURNING source, scope_key, period, business_day::text AS business_day
    `)
    const writtenKeys = new Set(written.map(row => JSON.stringify([row.source, row.scope_key, row.period, row.business_day])))
    if (written.length !== prepared.length || writtenKeys.size !== prepared.length
      || prepared.some(entry => !writtenKeys.has(JSON.stringify([entry.source, entry.scopeKey, entry.period, entry.businessDay])))) {
      // Throw inside the transaction: even an unexpected/incomplete RETURNING cannot commit a partial package.
      throw new M2DashboardSummaryError('M2_PUBLICATION_FAILED')
    }
    return { generation: currentGeneration, publishedCount: prepared.length }
  })
}

export type M2DashboardSummaryLockResult<T> =
  | { status: 'busy' }
  | { status: 'completed'; result: T }

/**
 * Optional cross-process producer single-flight: no retries, busy if another job holds the lock.
 * The coordinator transaction holds ONLY an advisory lock (no control-row or source-table locks).
 * run receives NO tx: it MUST use an external/root PrismaClient to calculate and publish. Never
 * query sources or call publish through the coordinator tx. Publication uses its own short tx.
 * Acquisition errors or a run failure propagate; PostgreSQL releases the xact lock automatically.
 * The caller should finish within the 300-second coordinator budget; timeout is not cancellation
 * of arbitrary external work, so producers must bound their own work and use generation checks.
 */
export async function withM2SummaryLock<T>(
  db: M2DashboardSummaryPublisher,
  run: () => Promise<T>,
): Promise<M2DashboardSummaryLockResult<T>> {
  return db.$transaction(async tx => {
    const rows = await tx.$queryRaw<{ acquired: boolean }[]>(Prisma.sql`
      SELECT pg_try_advisory_xact_lock(hashtextextended('m2:dashboard-summary:refresh:v1', 0)) AS acquired
      LIMIT 1
    `)
    if (rows.length !== 1 || typeof rows[0].acquired !== 'boolean') {
      throw new M2DashboardSummaryError('M2_INVALID_METADATA')
    }
    if (!rows[0].acquired) return { status: 'busy' as const }
    return { status: 'completed' as const, result: await run() }
  }, { maxWait: 10_000, timeout: 300_000 })
}
