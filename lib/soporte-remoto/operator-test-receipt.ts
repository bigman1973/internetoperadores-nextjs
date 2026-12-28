import {
  parseSupportDownloadCheck, type SupportDownloadCheck, type SupportDownloadResult,
} from './check'
import type { SupportMailState } from './store'

export const SUPPORT_OPERATOR_TEST_SCENARIO = 'STAGE1_FIXED_404' as const
export const SUPPORT_OPERATOR_TEST_FILENAME = 'SAT_IO-ANDROID.apk' as const
export const SUPPORT_OPERATOR_TEST_CONFIRMATION = 'CONFIRMO M18 STAGING TEST: 1 SIMULADO + 5 HEAD REALES + CORREO SAT'

export type SupportOperatorTestCheck = Omit<SupportDownloadCheck, 'schemaVersion' | 'results' | 'ok'> & {
  schemaVersion: 2
  mode: 'TEST'
  scenario: typeof SUPPORT_OPERATOR_TEST_SCENARIO
  filename: typeof SUPPORT_OPERATOR_TEST_FILENAME
  runId: string
  realHeadCount: 5
  syntheticCount: 1
  ok: false
  scenarioPassed: boolean
  results: (SupportDownloadResult & { provenance: 'SYNTHETIC_404' | 'HEAD' })[]
}
export type SupportOperatorTestMailReceipt = {
  schemaVersion: 2
  environment: 'staging'
  mode: 'TEST'
  kind: 'mail'
  scenario: typeof SUPPORT_OPERATOR_TEST_SCENARIO
  filename: typeof SUPPORT_OPERATOR_TEST_FILENAME
  day: string
  runId: string
  checkId: string
  reservationId: string
  phase: 'RESERVATION' | 'RESULT'
  state: SupportMailState
  acceptedHttpStatus: 200 | 202 | null
  at: string
}

export function validSupportOperatorTestRunId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
}
function validDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}
function exactKeys(value: unknown, keys: readonly string[]): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key))
}
function validIdentity(day: string, runId: string): void {
  if (!validDay(day) || !validSupportOperatorTestRunId(runId)) throw new Error('M18_INVALID_TEST_IDENTITY')
}
export function supportOperatorTestCheckId(day: string, runId: string): string {
  validIdentity(day, runId)
  return `m18-check-staging-test-${day}-${runId}`
}
export function supportOperatorTestMailReservationId(day: string): string {
  if (!validDay(day)) throw new Error('M18_INVALID_TEST_DAY')
  return `m18-mail-staging-test-${day}`
}
export function supportOperatorTestMailResultId(day: string, runId: string): string {
  validIdentity(day, runId)
  return `m18-mail-staging-test-${day}-${runId}-result`
}

/** TEST no es un LIVE con campos opcionales: versión, etiquetas y procedencia son obligatorias y exactas. */
export function parseSupportOperatorTestCheck(value: unknown): SupportOperatorTestCheck | null {
  try {
    const row = typeof value === 'string' ? JSON.parse(value) : value
    if (!exactKeys(row, ['schemaVersion', 'environment', 'mode', 'scenario', 'filename', 'runId', 'day',
      'startedAt', 'completedAt', 'results', 'ok', 'scenarioPassed', 'realHeadCount', 'syntheticCount'])
      || row.schemaVersion !== 2 || row.environment !== 'staging' || row.mode !== 'TEST'
      || row.scenario !== SUPPORT_OPERATOR_TEST_SCENARIO || row.filename !== SUPPORT_OPERATOR_TEST_FILENAME
      || !validSupportOperatorTestRunId(row.runId) || row.realHeadCount !== 5 || row.syntheticCount !== 1
      || row.ok !== false || typeof row.scenarioPassed !== 'boolean' || !Array.isArray(row.results)) return null
    const bare: SupportDownloadResult[] = []
    for (const item of row.results) {
      if (!exactKeys(item, ['filename', 'bytes', 'sha256', 'httpStatus', 'observedBytes', 'code', 'provenance'])) return null
      const synthetic = item.filename === SUPPORT_OPERATOR_TEST_FILENAME
      if (item.provenance !== (synthetic ? 'SYNTHETIC_404' : 'HEAD')
        || (synthetic && (item.httpStatus !== 404 || item.observedBytes !== null || item.code !== 'HTTP_STATUS'))) return null
      bare.push({ filename: item.filename, bytes: item.bytes, sha256: item.sha256,
        httpStatus: item.httpStatus, observedBytes: item.observedBytes, code: item.code })
    }
    // Reutiliza la validación causal HTTP/tamaños/manifiesto LIVE sólo con su forma exacta, nunca devuelve ese LIVE.
    const base = parseSupportDownloadCheck({ schemaVersion: 1, environment: row.environment, day: row.day,
      startedAt: row.startedAt, completedAt: row.completedAt, results: bare, ok: false })
    if (!base || row.scenarioPassed !== base.results.filter(item => item.filename !== SUPPORT_OPERATOR_TEST_FILENAME)
      .every(item => item.code === 'OK')) return null
    return {
      ...base, schemaVersion: 2, mode: 'TEST', scenario: SUPPORT_OPERATOR_TEST_SCENARIO,
      filename: SUPPORT_OPERATOR_TEST_FILENAME, runId: row.runId, realHeadCount: 5, syntheticCount: 1,
      ok: false, scenarioPassed: row.scenarioPassed,
      results: base.results.map(item => ({ ...item,
        provenance: item.filename === SUPPORT_OPERATOR_TEST_FILENAME ? 'SYNTHETIC_404' : 'HEAD' })),
    }
  } catch { return null }
}

/** Conserva el discriminante TEST; un recibo mixto o con campos desconocidos no se normaliza a LIVE. */
export function parseSupportDownloadReceipt(value: unknown): SupportDownloadCheck | SupportOperatorTestCheck | null {
  return parseSupportOperatorTestCheck(value) ?? parseSupportDownloadCheck(value)
}

/** Valida también el ID de la fila, no sólo el JSON. Ningún ID arbitrario ni namespace LIVE acredita un TEST. */
export function parseSupportOperatorTestMailReceipt(value: unknown, id: string): SupportOperatorTestMailReceipt | null {
  try {
    const row = typeof value === 'string' ? JSON.parse(value) : value
    if (!exactKeys(row, ['schemaVersion', 'environment', 'mode', 'kind', 'scenario', 'filename', 'day', 'runId',
      'checkId', 'reservationId', 'phase', 'state', 'acceptedHttpStatus', 'at'])
      || row.schemaVersion !== 2 || row.environment !== 'staging' || row.mode !== 'TEST' || row.kind !== 'mail'
      || row.scenario !== SUPPORT_OPERATOR_TEST_SCENARIO || row.filename !== SUPPORT_OPERATOR_TEST_FILENAME
      || !validDay(row.day) || !validSupportOperatorTestRunId(row.runId)
      || row.checkId !== supportOperatorTestCheckId(row.day, row.runId)
      || row.reservationId !== supportOperatorTestMailReservationId(row.day)
      || typeof row.at !== 'string' || !Number.isFinite(Date.parse(row.at)) || new Date(row.at).toISOString() !== row.at) return null
    if (row.phase === 'RESERVATION') {
      if (id !== row.reservationId || row.state !== 'UNCERTAIN' || row.acceptedHttpStatus !== null) return null
    } else if (row.phase === 'RESULT') {
      if (id !== supportOperatorTestMailResultId(row.day, row.runId)) return null
      if (row.state === 'SENT' ? row.acceptedHttpStatus !== 200 && row.acceptedHttpStatus !== 202
        : (row.state !== 'FAILED' && row.state !== 'UNCERTAIN') || row.acceptedHttpStatus !== null) return null
    } else return null
    return { ...row } as SupportOperatorTestMailReceipt
  } catch { return null }
}
