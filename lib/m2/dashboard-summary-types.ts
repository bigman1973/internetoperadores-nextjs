/** Storage contracts only: never a cached authority, permission or live-source reader. */
export const M2_DASHBOARD_SOURCES = [
  'finance', 'clients', 'contracts', 'crm', 'rentabilidad', 'decisions',
] as const
export type Source = (typeof M2_DASHBOARD_SOURCES)[number]
export type M2DashboardSummarySource = Source
export type M2DashboardSummaryScopeKey = 'global' | `person:${string}`
export type M2DashboardSummaryUserId = string | number

/** Finite technical codes. Never persist an exception message, identifier or PII here. */
export const M2_DASHBOARD_ERROR_CODES = [
  'M2_SOURCE_ERROR', 'M2_SOURCE_UNAVAILABLE', 'M2_SOURCE_TIMEOUT',
  'M2_SOURCE_CHANGED', 'M2_CALCULATION_FAILED', 'M2_PAYLOAD_INVALID',
] as const
export type M2DashboardSummaryErrorCode = (typeof M2_DASHBOARD_ERROR_CODES)[number]
export type M2DashboardSummaryStoreErrorCode = M2DashboardSummaryErrorCode
  | 'M2_INVALID_KEY' | 'M2_INVALID_ENTRY' | 'M2_INVALID_GENERATION'
  | 'M2_INVALID_PACKAGE' | 'M2_NOT_INITIALIZED' | 'M2_INVALID_METADATA'
  | 'M2_INVALID_RESULT' | 'M2_PUBLICATION_FAILED'

export class M2DashboardSummaryError extends Error {
  constructor(public readonly code: M2DashboardSummaryStoreErrorCode) {
    super(code)
    this.name = 'M2DashboardSummaryError'
  }
}

export interface M2DashboardSummaryKey {
  source: Source
  scopeKey: M2DashboardSummaryScopeKey
  /** Strict YYYY-MM; independent of the day on which it is calculated. */
  period: string
  /** Strict YYYY-MM-DD, normally the Europe/Madrid business day. */
  businessDay: string
}

/** Payload is the original, already-calculated JSON result, without remapping. */
export interface Entry extends M2DashboardSummaryKey {
  state: 'ready' | 'error'
  payload: unknown
  /** Canonical UTC ISO timestamp, e.g. new Date().toISOString(). */
  calculatedAt: string
  errorCode: M2DashboardSummaryErrorCode | null
}
export type M2DashboardSummaryEntry = Entry
export interface M2DashboardSummaryStoredEntry extends Entry {
  generation: bigint
}
export interface M2DashboardSummaryMissingEntry extends M2DashboardSummaryKey {
  state: 'missing'
  payload: null
  calculatedAt: null
  generation: null
  errorCode: null
}
export type M2DashboardSummaryReadEntry = M2DashboardSummaryStoredEntry | M2DashboardSummaryMissingEntry
export interface M2DashboardSummaryReadOptions {
  period: string
  businessDay: string
  /** Effective identity obtained by the caller from live authorization, not the browser. */
  userId: M2DashboardSummaryUserId
  /** Optional current V/native-authorized sources; denied sources are not selected at all. */
  sources?: readonly Source[]
}
export interface M2DashboardSummaryReadResult {
  state: 'ready' | 'error' | 'missing'
  period: string
  businessDay: string
  /** Null means the technical control row is missing; never infer generation zero. */
  generation: bigint | null
  /** Exactly six entries in M2_DASHBOARD_SOURCES order, including missing states. */
  entries: M2DashboardSummaryReadEntry[]
  /** Oldest calculatedAt, only when all six entries of the current generation exist. */
  updatedAt: string | null
}
export interface M2DashboardSummaryPublishResult {
  generation: bigint
  publishedCount: number
}

export function assertM2DashboardSource(value: unknown): asserts value is Source {
  if (typeof value !== 'string' || !(M2_DASHBOARD_SOURCES as readonly string[]).includes(value)) {
    throw new M2DashboardSummaryError('M2_INVALID_KEY')
  }
}
export function assertM2DashboardPeriod(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw new M2DashboardSummaryError('M2_INVALID_KEY')
  }
}
export function assertM2DashboardBusinessDay(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(value)) {
    throw new M2DashboardSummaryError('M2_INVALID_KEY')
  }
  const date = new Date(`${value}T00:00:00.000Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new M2DashboardSummaryError('M2_INVALID_KEY')
  }
}
export function assertM2DashboardCalculatedAt(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/.test(value)) {
    throw new M2DashboardSummaryError('M2_INVALID_ENTRY')
  }
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
    throw new M2DashboardSummaryError('M2_INVALID_ENTRY')
  }
}

/** Numeric IDs, cuid/UUID or bounded technical tokens; no colon, whitespace or SQL syntax. */
export function m2DashboardPersonScope(userId: M2DashboardSummaryUserId): `person:${string}` {
  let id: string
  if (typeof userId === 'number') {
    if (!Number.isSafeInteger(userId) || userId <= 0) throw new M2DashboardSummaryError('M2_INVALID_KEY')
    id = String(userId)
  } else if (typeof userId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(userId)) {
    id = userId
    if (/^[0-9]+$/.test(id) && (!Number.isSafeInteger(Number(id)) || Number(id) <= 0 || String(Number(id)) !== id)) {
      throw new M2DashboardSummaryError('M2_INVALID_KEY')
    }
  } else {
    throw new M2DashboardSummaryError('M2_INVALID_KEY')
  }
  return `person:${id}`
}
export function m2DashboardScopeKey(source: Source, userId: M2DashboardSummaryUserId): M2DashboardSummaryScopeKey {
  assertM2DashboardSource(source)
  return source === 'crm' ? m2DashboardPersonScope(userId) : 'global'
}
export function assertM2DashboardKey(value: M2DashboardSummaryKey): void {
  if (!value || typeof value !== 'object') throw new M2DashboardSummaryError('M2_INVALID_KEY')
  assertM2DashboardSource(value.source)
  assertM2DashboardPeriod(value.period)
  assertM2DashboardBusinessDay(value.businessDay)
  if (value.source === 'crm') {
    if (typeof value.scopeKey !== 'string' || !value.scopeKey.startsWith('person:')
      || m2DashboardPersonScope(value.scopeKey.slice(7)) !== value.scopeKey) {
      throw new M2DashboardSummaryError('M2_INVALID_KEY')
    }
  } else if (value.scopeKey !== 'global') {
    throw new M2DashboardSummaryError('M2_INVALID_KEY')
  }
}

/** UTC instant -> Madrid calendar; explicit time zone, independent of host TZ/DST. */
export function m2DashboardMadridCalendar(now: Date = new Date()): { period: string; businessDay: string } {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new M2DashboardSummaryError('M2_INVALID_KEY')
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now)
  const part = (type: string) => parts.find(item => item.type === type)?.value
  const businessDay = `${part('year')}-${part('month')}-${part('day')}`
  assertM2DashboardBusinessDay(businessDay)
  return { period: businessDay.slice(0, 7), businessDay }
}
