import { randomUUID } from 'node:crypto';

/** This module performs no HTTP, DB, env, scheduler or application imports. */
export const DAILY_CORRELATION_HEADER = 'x-rentabilidad-correlation-id';
export const DAILY_SERVER_PHASES = ['received', 'guard', 'auth', 'actor', 'diagnostic', 'daily', 'response'] as const;
export type DailyServerPhase = typeof DAILY_SERVER_PHASES[number];
export type DailyObservationResult = 'started' | 'ok' | 'blocked' | 'rejected' | 'failed';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ERROR_CLASSES = new Set([
  'Error', 'TypeError', 'SyntaxError', 'RangeError', 'AbortError', 'TimeoutError', 'AggregateError',
  'RentabilidadError', 'IspAdvancedError', 'PrismaClientKnownRequestError',
  'PrismaClientUnknownRequestError', 'PrismaClientInitializationError',
  'PrismaClientValidationError', 'PrismaClientRustPanicError',
]);
const CAUSE_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN',
  'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH', 'ABORT_ERR', 'ERR_ABORTED',
  'ERR_INVALID_HTTP_TOKEN', 'ERR_INVALID_CHAR', 'ERR_HTTP_INVALID_HEADER_VALUE',
  'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_ABORTED', 'UND_ERR_DESTROYED',
  'UND_ERR_HEADERS_OVERFLOW', 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH',
  'P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2028',
  '57014', '53300', '40001', '40P01',
]);
export const DAILY_OBSERVATION_CODES = [
  'RENTABILIDAD_DAILY_START', 'RENTABILIDAD_DAILY_OK', 'RENTABILIDAD_DAILY_SOURCE_BLOCKED',
  'RENTABILIDAD_DAILY_FAILED', 'RENTABILIDAD_DISABLED', 'RENTABILIDAD_STAGING_REQUIRED',
  'RENTABILIDAD_SUPERADMIN_REQUIRED', 'CRON_UNAUTHORIZED', 'SYSTEM_ACTOR_REQUIRED',
  'ISP_ADVANCED_DIAGNOSTIC_FAILED', 'ISP_ADVANCED_GUARD_FAILED', 'STAGING_REQUIRED',
  'SYNC_EXPLICIT_APPROVAL_REQUIRED', 'ISP_SOURCE_READ_FAILED', 'ISP_ORIGEN_NO_EDITABLE',
] as const;
export type DailyObservationCode = typeof DAILY_OBSERVATION_CODES[number];
const CODES = new Set<string>(DAILY_OBSERVATION_CODES);
const RESULTS = new Set<string>(['started', 'ok', 'blocked', 'rejected', 'failed']);

function field(value: unknown, key: string): unknown {
  try {
    return value !== null && (typeof value === 'object' || typeof value === 'function')
      ? (value as Record<string, unknown>)[key] : undefined;
  } catch { return undefined; }
}

/** Accept only one exact UUID v4, not whitespace, arrays, comma-joined IDs or arbitrary request IDs. */
export function dailyCorrelationId(header?: unknown): string {
  return typeof header === 'string' && header.length === 36 && UUID_V4.test(header) ? header.toLowerCase() : randomUUID();
}

/** Never reads error.message/stack or serializes error, headers, cause or meta. */
export function classifyDailyError(error: unknown): { errorClass: string; causeCode: string | null } {
  const name = field(error, 'name');
  const direct = field(error, 'code');
  const nested = field(field(error, 'cause'), 'code');
  return {
    errorClass: typeof name === 'string' && ERROR_CLASSES.has(name) ? name : 'UnknownError',
    causeCode: typeof direct === 'string' && CAUSE_CODES.has(direct) ? direct
      : typeof nested === 'string' && CAUSE_CODES.has(nested) ? nested : null,
  };
}

export type DailyDiagnostic = Readonly<{
  event: 'rentabilidad_daily';
  side: 'server';
  correlationId: string;
  phase: DailyServerPhase;
  durationMs: number;
  result: DailyObservationResult;
  code: DailyObservationCode;
  errorClass: string | null;
  causeCode: string | null;
  httpStatus: number | null;
}>;

type EventOptions = {
  result: DailyObservationResult;
  code: DailyObservationCode;
  error?: unknown;
  httpStatus?: number;
};

/**
 * Route integration (the caller controls whether/how records are emitted):
 *   const o = createDailyObservation(request.headers.get(DAILY_CORRELATION_HEADER));
 *   const headers = { 'Cache-Control': 'private, no-store', ...o.headers };
 *   console.info(JSON.stringify(o.mark('received')));
 *   o.mark('guard'); // mark updates o.phase even when the record is not emitted.
 *   // Before each operation: guard, auth, actor, diagnostic, daily, response.
 *   console.info(JSON.stringify(o.finish('ok', 200)));
 *   // In catch, BEFORE changing phase to response:
 *   console.error(JSON.stringify(o.fail(error, 'RENTABILIDAD_DAILY_FAILED', 500)));
 *
 * mark/finish/fail/event return only allowlisted scalar fields. No automatic log,
 * raw request/response/error, application result, database metadata or free text.
 */
export function createDailyObservation(correlationHeader?: unknown) {
  const correlationId = dailyCorrelationId(correlationHeader);
  const started = performance.now();
  let phase: DailyServerPhase = 'received';
  const headers = Object.freeze({ [DAILY_CORRELATION_HEADER]: correlationId });

  function event(options: EventOptions): DailyDiagnostic {
    // Runtime validation matters even when the caller bypasses TypeScript.
    const input = options !== null && typeof options === 'object' ? options : {} as EventOptions;
    const rawResult = field(input, 'result');
    const rawCode = field(input, 'code');
    const rawStatus = field(input, 'httpStatus');
    const error = field(input, 'error');
    const result = typeof rawResult === 'string' && RESULTS.has(rawResult) ? rawResult as DailyObservationResult : 'failed';
    const code = typeof rawCode === 'string' && CODES.has(rawCode) ? rawCode as DailyObservationCode : 'RENTABILIDAD_DAILY_FAILED';
    return Object.freeze({
      event: 'rentabilidad_daily', side: 'server', correlationId, phase,
      durationMs: Math.max(0, Math.round(performance.now() - started)), result, code,
      ...(error === undefined ? { errorClass: null, causeCode: null } : classifyDailyError(error)),
      httpStatus: typeof rawStatus === 'number' && Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599 ? rawStatus : null,
    });
  }

  return Object.freeze({
    correlationId,
    headers,
    get phase() { return phase; },
    mark(nextPhase: DailyServerPhase): DailyDiagnostic {
      phase = DAILY_SERVER_PHASES.includes(nextPhase) ? nextPhase : 'received';
      return event({ result: 'started', code: 'RENTABILIDAD_DAILY_START' });
    },
    event,
    finish(result: 'ok' | 'blocked' = 'ok', httpStatus = 200): DailyDiagnostic {
      const safeResult = result === 'ok' ? 'ok' : 'blocked';
      return event({ result: safeResult, code: safeResult === 'ok' ? 'RENTABILIDAD_DAILY_OK' : 'RENTABILIDAD_DAILY_SOURCE_BLOCKED', httpStatus });
    },
    fail(error: unknown, code: DailyObservationCode = 'RENTABILIDAD_DAILY_FAILED', httpStatus = 500): DailyDiagnostic {
      return event({ result: 'failed', code, error, httpStatus });
    },
  });
}
