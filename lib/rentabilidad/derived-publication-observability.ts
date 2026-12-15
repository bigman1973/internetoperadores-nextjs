import { randomUUID } from 'node:crypto';

/** No application imports, IO, env reads, timers, polling or financial caches. */
export const DERIVED_PUBLICATION_OBSERVATION_EVENT = 'rentabilidad_derived_publication';
export const DERIVED_PUBLICATION_OBSERVATION_STAGES = Object.freeze(['CLAIM', 'PREPARATION', 'PUBLICATION', 'RESULT'] as const);
export const DERIVED_PUBLICATION_OBSERVATION_PHASES = Object.freeze(['DETAIL', 'SUMMARY', 'RUNTIME', 'UNKNOWN'] as const);
export const DERIVED_PUBLICATION_OBSERVATION_ERROR_CLASSES = Object.freeze([
  'Error', 'TypeError', 'SyntaxError', 'RangeError', 'AbortError', 'TimeoutError', 'AggregateError',
  'PrismaClientKnownRequestError', 'PrismaClientUnknownRequestError',
  'PrismaClientInitializationError', 'PrismaClientValidationError', 'PrismaClientRustPanicError',
  'UnknownError',
] as const);
export const DERIVED_PUBLICATION_OBSERVATION_ERROR_CODES = Object.freeze([
  'DERIVED_BUDGET_EXCEEDED', 'DERIVED_SOURCE_CHANGED', 'DERIVED_CHECKPOINT_INVALID',
  'DETAIL_CACHE_SOURCE_CHANGED', 'FAST_SUMMARY_SOURCE_CHANGED', 'RUNTIME_PRESENTATION_SOURCE_CHANGED',
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ABORT_ERR',
  'P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2028', '57014', '53300', '40001', '40P01',
] as const);

export type DerivedPublicationObservationStage = typeof DERIVED_PUBLICATION_OBSERVATION_STAGES[number];
export type DerivedPublicationObservationPhase = typeof DERIVED_PUBLICATION_OBSERVATION_PHASES[number];
export type DerivedPublicationObservationResult = 'started' | 'ok' | 'failed';
export type DerivedPublicationObservationErrorClass = typeof DERIVED_PUBLICATION_OBSERVATION_ERROR_CLASSES[number];
export type DerivedPublicationObservationErrorCode = typeof DERIVED_PUBLICATION_OBSERVATION_ERROR_CODES[number];

/** Closed scalar allowlist. Null means a sample/classification was unavailable. */
export type DerivedPublicationObservationRecord = Readonly<{
  event: typeof DERIVED_PUBLICATION_OBSERVATION_EVENT;
  correlationId: string | null;
  stage: DerivedPublicationObservationStage;
  phase: DerivedPublicationObservationPhase;
  durationMs: number | null;
  rssBytes: number | null;
  heapUsedBytes: number | null;
  heapTotalBytes: number | null;
  result: DerivedPublicationObservationResult;
  errorClass: DerivedPublicationObservationErrorClass | null;
  errorCode: DerivedPublicationObservationErrorCode | null;
}>;

export type DerivedPublicationObservationOptions = Readonly<{
  /** Monotonic milliseconds; unknown permits testing malformed/throwing samples. */
  now?: () => unknown;
  /** Only rss, heapUsed and heapTotal are ever read from this snapshot. */
  memoryUsage?: () => unknown;
  /** Synchronous, best-effort sink. Omit to perform no logging/IO. */
  sink?: (record: DerivedPublicationObservationRecord) => void;
}>;

export type DerivedPublicationObservationSpan = Readonly<{
  /** Optional phase override lets CLAIM's terminal record use a known safe phase. */
  finish: (phase?: unknown) => DerivedPublicationObservationRecord;
  fail: (error: unknown, phase?: unknown) => DerivedPublicationObservationRecord;
}>;

export type DerivedPublicationObservation = Readonly<{
  correlationId: string | null;
  start: (stage: unknown, phase?: unknown) => DerivedPublicationObservationSpan;
  /** Does not inspect the returned value, including any then getter. */
  observeSync: <T>(stage: unknown, phase: unknown, work: () => T) => T;
  /** Preserves resolved value/rejection identity, not the input Promise identity. */
  observeAsync: <T>(stage: unknown, phase: unknown, work: () => T | PromiseLike<T>) => Promise<T>;
}>;

function field(value: unknown, key: string): unknown {
  try {
    return value !== null && (typeof value === 'object' || typeof value === 'function')
      ? Reflect.get(value, key) : undefined;
  } catch { return undefined; }
}

function invoke(callback: unknown, args: readonly unknown[] = []): unknown {
  try {
    return typeof callback === 'function' ? Reflect.apply(callback, undefined, args) : undefined;
  } catch { return undefined; }
}

function emitToSink(sink: unknown, record: DerivedPublicationObservationRecord): void {
  const returned = invoke(sink, [record]);
  if (returned === undefined || returned === null) return;
  // A mistakenly async sink must not cause an unhandled rejection. Native then
  // validates its receiver; do not inspect arbitrary returned then/getters.
  try { Reflect.apply(Promise.prototype.then, returned, [() => undefined, () => undefined]); }
  catch { /* Non-Promise return values are ignored. Never await logging. */ }
}

function safeStage(value: unknown): DerivedPublicationObservationStage {
  return DERIVED_PUBLICATION_OBSERVATION_STAGES.find(stage => stage === value) ?? 'RESULT';
}

function safePhase(value: unknown): DerivedPublicationObservationPhase {
  return DERIVED_PUBLICATION_OBSERVATION_PHASES.find(phase => phase === value) ?? 'UNKNOWN';
}

function bytes(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function clockSample(callback: unknown): number | null {
  const value = invoke(callback);
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    && value <= Number.MAX_SAFE_INTEGER ? value : null;
}

function duration(started: number | null, ended: number | null): number | null {
  return started === null || ended === null ? null : Math.max(0, Math.round(ended - started));
}

/** Never reads message, stack, cause, errors, meta or any arbitrary nested object.
 * Exact direct name/code matches only; error strings are never treated as codes.
 * Existing worker sanitization remains independent and must not be replaced. */
export function classifyDerivedPublicationObservationError(error: unknown): Readonly<{
  errorClass: DerivedPublicationObservationErrorClass;
  errorCode: DerivedPublicationObservationErrorCode | null;
}> {
  const name = field(error, 'name');
  const code = field(error, 'code');
  return Object.freeze({
    errorClass: DERIVED_PUBLICATION_OBSERVATION_ERROR_CLASSES.find(value => value === name) ?? 'UnknownError',
    errorCode: DERIVED_PUBLICATION_OBSERVATION_ERROR_CODES.find(value => value === code) ?? null,
  });
}

function opaqueCorrelationId(): string | null {
  // Entropy failure must not become a worker failure; never fall back to a job ID.
  try { return randomUUID(); } catch { return null; }
}

/**
 * Integration points in the current derived-publication-worker.ts (caller only):
 * - Keep its original Date.now() budget start unchanged. Create one observer per
 *   invocation, before claimDerivedPublication; never pass principal/job/lease.
 * - start('RESULT', 'UNKNOWN') covers the invocation. start('CLAIM', 'UNKNOWN')
 *   immediately before claim; finish(lease?.phase) immediately after it. If claim
 *   rejects, fail with that same error and rethrow it without changing semantics.
 * - No lease: finish RESULT with UNKNOWN and return the existing IDLE object.
 *   Do not synthesize a phase, lease, preparation or publication for an idle job.
 * - Wrap the existing preparation calls at DETAIL (prepareDetailCacheYear),
 *   SUMMARY (prepareStageSummary), RUNTIME (prepareStageRuntimePresentations)
 *   with observeAsync('PREPARATION', lease.phase, () => existingCall()).
 * - Wrap the corresponding existing publishDetailCacheYear, publishFastSummaryYear
 *   and publishRuntimePresentations calls with PUBLICATION in the same way.
 *   For attribution of validation failures, manual spans may instead include the
 *   adjacent existing source checks/timeGuard; never move or replace those checks.
 * - Finish RESULT immediately before the existing successful return; fail it with
 *   the original caught error before the existing sanitizedDerivedError/
 *   failDerivedPublication path. Preserve that path and the returned status.
 * - This is a proposed STAGING-only integration: do not edit Production paths,
 *   budget/reserves, Promise.race, its timer, fences, transaction options or guards.
 *   Observation is NOT a timeout, cancellation, sampled peak or budget guard.
 *
 * Each start emits one started record; the caller completes each span once.
 * Durations are per-span milliseconds. Memory is a process-level point sample,
 * not a graph's retained size or a measured RSS/heap peak. No result is logged.
 * Options accept unknown so hostile runtime inputs can be rejected without casts.
 */
export function createDerivedPublicationObservation(options: unknown = {}): DerivedPublicationObservation {
  const suppliedNow = field(options, 'now');
  const suppliedMemory = field(options, 'memoryUsage');
  const now = suppliedNow === undefined ? () => performance.now() : suppliedNow;
  const memoryUsage = suppliedMemory === undefined ? () => process.memoryUsage() : suppliedMemory;
  const sink = field(options, 'sink');
  const correlationId = opaqueCorrelationId();

  function start(stageInput: unknown, phaseInput: unknown = 'UNKNOWN'): DerivedPublicationObservationSpan {
    const stage = safeStage(stageInput);
    const phase = safePhase(phaseInput);
    const started = clockSample(now);

    function emit(result: DerivedPublicationObservationResult, error: unknown, phaseOverride?: unknown): DerivedPublicationObservationRecord {
      const durationMs = result === 'started' ? 0 : duration(started, clockSample(now));
      const memory = invoke(memoryUsage);
      const classified = result === 'failed' ? classifyDerivedPublicationObservationError(error)
        : { errorClass: null, errorCode: null };
      const record: DerivedPublicationObservationRecord = Object.freeze({
        event: DERIVED_PUBLICATION_OBSERVATION_EVENT, correlationId, stage,
        phase: phaseOverride === undefined ? phase : safePhase(phaseOverride),
        durationMs,
        rssBytes: bytes(field(memory, 'rss')),
        heapUsedBytes: bytes(field(memory, 'heapUsed')),
        heapTotalBytes: bytes(field(memory, 'heapTotal')),
        result, errorClass: classified.errorClass, errorCode: classified.errorCode,
      });
      emitToSink(sink, record);
      return record;
    }

    emit('started', undefined);
    return Object.freeze({
      finish: (phaseOverride?: unknown) => emit('ok', undefined, phaseOverride),
      fail: (error: unknown, phaseOverride?: unknown) => emit('failed', error, phaseOverride),
    });
  }

  function observeSync<T>(stage: unknown, phase: unknown, work: () => T): T {
    const span = start(stage, phase);
    let result: T;
    try { result = work(); }
    catch (error) { span.fail(error); throw error; }
    span.finish();
    return result;
  }

  async function observeAsync<T>(stage: unknown, phase: unknown, work: () => T | PromiseLike<T>): Promise<T> {
    const span = start(stage, phase);
    let result: T;
    try { result = await work(); }
    catch (error) { span.fail(error); throw error; }
    span.finish();
    return result;
  }

  return Object.freeze({ correlationId, start, observeSync, observeAsync });
}
