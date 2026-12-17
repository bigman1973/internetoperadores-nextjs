import { sourceHash } from './types';
import { BUSINESS_BLOCKS_ENGINE } from './bloques';
import { DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION, detailCacheScope } from './detail-cache';
import { FAST_SUMMARY_SCHEMA, FAST_SCOPE, GET_GRAPH } from './fast-summary';
import { RUNTIME_PRESENTATION_SCHEMA, RUNTIME_PRESENTATION_SCOPE } from './runtime-presentation';
import {
  RUNTIME_SELECTION_SCHEMA, RUNTIME_SELECTION_EVENT_SCHEMA, RUNTIME_SELECTION_CODEC,
  runtimeSelectionManifestSchema, runtimeSelectionCommandSchema, runtimeSelectionEventSchema, selectionCurrentSourceSchema,
  type RuntimeSelectionManifest, type RuntimeSelectionCodec, type RuntimeSelectionNativeMonth,
  type RuntimeSelectionCommand, type RuntimeSelectionEvent, type RuntimeSelectionCurrentSource, type RuntimeSelectionResult,
} from './runtime-selection-types';

export const RUNTIME_SELECTION_PERIODS = Object.freeze(Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`));
export const STAGING_RUNTIME_SELECTION_CODEC: RuntimeSelectionCodec = Object.freeze({
  id: RUNTIME_SELECTION_CODEC, runtimeSchema: RUNTIME_PRESENTATION_SCHEMA, runtimeScope: RUNTIME_PRESENTATION_SCOPE,
  graph: GET_GRAPH, engine: BUSINESS_BLOCKS_ENGINE, detailSchema: DETAIL_CACHE_SCHEMA,
  detailConversion: DETAIL_CACHE_CONVERSION, detailScope: detailCacheScope('STAGING'),
  summarySchema: FAST_SUMMARY_SCHEMA, summaryScope: FAST_SCOPE,
});
export function runtimeSelectionScope(environment: 'STAGING' | 'PRODUCTION', year = '2026'): string {
  return sourceHash({ schema: RUNTIME_SELECTION_SCHEMA, environment, year, audience: 'SUPER_ADMIN', mode: 'real' });
}
export function selectionFail(code: string): never { throw Error(`RUNTIME_SELECTION_${code}`); }
function frozen<T>(value: T): T {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) frozen(child); Object.freeze(value); }
  return value;
}
export function validateRuntimeSelectionManifest(raw: unknown, codec?: RuntimeSelectionCodec): RuntimeSelectionManifest {
  const p = runtimeSelectionManifestSchema.parse(raw), { digest, ...body } = p;
  if (digest !== sourceHash(body)) selectionFail('DIGEST_INVALID');
  if (p.scope !== runtimeSelectionScope(p.environment, p.year) || p.codec.runtimeScope === p.scope) selectionFail('SCOPE_INVALID');
  if (p.months.some((m, i) => m.period !== RUNTIME_SELECTION_PERIODS[i])) selectionFail('COVERAGE_REQUIRED');
  if (codec && sourceHash(p.codec) !== sourceHash(codec)) selectionFail('CODEC_INCOMPATIBLE');
  if (p.environment === 'STAGING' && codec && codec !== STAGING_RUNTIME_SELECTION_CODEC
    && sourceHash(codec) !== sourceHash(STAGING_RUNTIME_SELECTION_CODEC)) selectionFail('CODEC_INCOMPATIBLE');
  return frozen({ ...p, codec: p.codec, months: p.months });
}
/** Digest contains original hashes only. No prepared_at/activation clock/source relabeling. */
export function sealRuntimeSelectionManifest(body: Omit<RuntimeSelectionManifest, 'digest'>): RuntimeSelectionManifest {
  return validateRuntimeSelectionManifest({ ...body, digest: sourceHash(body) });
}
/** Verify ORIGINAL native DETAIL/SUMMARY identities; never latest snapshots and never equate overlay hashes to base hashes. */
export function validateRuntimeSelectionNative(p: RuntimeSelectionManifest, rows: readonly RuntimeSelectionNativeMonth[]): void {
  validateRuntimeSelectionManifest(p);
  if (rows.length !== 12) selectionFail('NATIVE_COVERAGE_REQUIRED');
  for (let i = 0; i < 12; i++) {
    const r = rows[i], m = p.months[i];
    const month = { period: r.period, id: r.id, version: r.version, hash: r.hash, detailHash: r.detailHash,
      summaryHash: r.summaryHash, runtimeSummaryHash: r.runtimeSummaryHash, runtimeReportHash: r.runtimeReportHash };
    if (sourceHash(month) !== sourceHash(m) || r.revision !== p.revision || r.sourceHash !== p.sourceHash
      || r.actor !== 3 || r.sourcePin !== p.sourcePin || r.detailPayloadHash !== m.detailHash
      || r.detailParityHash !== m.detailHash || r.detailSourcePin !== p.sourcePin || r.summaryProjectionHash !== m.summaryHash
      || !/^[a-f0-9]{64}$/.test(r.detailSeal) || r.nativeDetailValid !== true || r.nativeSummaryValid !== true
      || r.runtimeMetadataValid !== true) selectionFail('NATIVE_HASH_INVALID');
  }
}
export function validateRuntimeSelectionEvent(raw: unknown): RuntimeSelectionEvent {
  const e = runtimeSelectionEventSchema.parse(raw), { hash, ...body } = e;
  if (hash !== sourceHash(body)) selectionFail('EVENT_HASH_INVALID');
  const request: RuntimeSelectionCommand = { requestId: e.requestId, action: e.action, manifestDigest: e.manifestDigest,
    scope: e.scope, expectedVersion: (BigInt(e.version) - BigInt(1)).toString(), expectedEventHash: e.previousHash,
    expectedCurrent: e.observedCurrent, actorId: e.actorId, reason: e.reason };
  if (sourceHash(request) !== e.requestHash) selectionFail('REQUEST_HASH_INVALID');
  return frozen(e);
}
export function validateRuntimeSelectionChain(raw: readonly unknown[], scope: string): readonly RuntimeSelectionEvent[] {
  const chain: RuntimeSelectionEvent[] = [], requests = new Set<string>();
  for (const value of raw) {
    const e = validateRuntimeSelectionEvent(value), previous = chain.at(-1);
    if (e.scope !== scope || e.version !== String(chain.length + 1) || e.previousHash !== (previous?.hash ?? null)
      || requests.has(e.requestId)) selectionFail('CHAIN_INVALID');
    requests.add(e.requestId); chain.push(e);
  }
  return Object.freeze(chain);
}
/** A duplicate receipt is returned unchanged, even after later activations. It NEVER moves the head again. */
export function appendRuntimeSelectionEvent(input: {
  command: RuntimeSelectionCommand; manifest: RuntimeSelectionManifest; events: readonly RuntimeSelectionEvent[];
  current: RuntimeSelectionCurrentSource; native: readonly RuntimeSelectionNativeMonth[]; createdAt: string;
  codec?: RuntimeSelectionCodec;
}): { event: RuntimeSelectionEvent; duplicate: boolean } {
  const c = runtimeSelectionCommandSchema.parse(input.command), chain = validateRuntimeSelectionChain(input.events, c.scope);
  const duplicate = chain.find(e => e.requestId === c.requestId);
  if (duplicate) {
    if (duplicate.requestHash !== sourceHash(c)) selectionFail('IDEMPOTENCY_CONFLICT');
    return { event: duplicate, duplicate: true };
  }
  const previous = chain.at(-1);
  if (c.expectedVersion !== String(chain.length) || c.expectedEventHash !== (previous?.hash ?? null)) selectionFail('CAS_CONFLICT');
  const current = selectionCurrentSourceSchema.parse(input.current);
  if (sourceHash(current) !== sourceHash(c.expectedCurrent)) selectionFail('SOURCE_CHANGED');
  const p = validateRuntimeSelectionManifest(input.manifest, input.codec ?? STAGING_RUNTIME_SELECTION_CODEC);
  if (p.environment !== 'STAGING' || p.scope !== c.scope || p.digest !== c.manifestDigest
    || BigInt(p.revision) > BigInt(current.revision)) selectionFail('TARGET_INVALID');
  validateRuntimeSelectionNative(p, input.native);
  if (c.action === 'ACTIVATE' && (current.sourceHash === null || p.revision !== current.revision || p.sourceHash !== current.sourceHash)) selectionFail('SOURCE_CHANGED');
  if (c.action === 'ROLLBACK' && !chain.some(e => e.manifestDigest === p.digest)) selectionFail('ROLLBACK_TARGET_REQUIRED');
  const body = { schema: RUNTIME_SELECTION_EVENT_SCHEMA, scope: c.scope, version: String(chain.length + 1), previousHash: previous?.hash ?? null,
    requestId: c.requestId, requestHash: sourceHash(c), action: c.action, manifestDigest: p.digest,
    observedCurrent: current, actorId: c.actorId, reason: c.reason, createdAt: input.createdAt };
  return { event: validateRuntimeSelectionEvent({ ...body, hash: sourceHash(body) }), duplicate: false };
}
/** Last VALID event, not max revision/prepared_at. A corrupt suffix cannot introduce a new branch.
 * Compatibility/native failures fall back by whole manifest. Identity/SQL errors belong outside this pure function. */
export function selectRuntimeSelection(input: {
  events: readonly unknown[]; manifests: readonly unknown[]; scope: string; current: RuntimeSelectionCurrentSource;
  codec?: RuntimeSelectionCodec; native: (p: RuntimeSelectionManifest) => readonly RuntimeSelectionNativeMonth[];
}): RuntimeSelectionResult | null {
  const current = selectionCurrentSourceSchema.parse(input.current), valid: RuntimeSelectionEvent[] = [];
  let degraded = false;
  const requests = new Set<string>();
  for (const raw of input.events) {
    try {
      const e = validateRuntimeSelectionEvent(raw);
      if (e.scope !== input.scope || e.version !== String(valid.length + 1) || e.previousHash !== (valid.at(-1)?.hash ?? null)
        || requests.has(e.requestId)) selectionFail('CHAIN_INVALID');
      requests.add(e.requestId); valid.push(e);
    } catch { degraded = true; break; }
  }
  const headVersion = valid.at(-1)?.version ?? '0';
  for (const e of valid.toReversed()) {
    const raw = input.manifests.find(p => !!p && typeof p === 'object' && (p as any).digest === e.manifestDigest);
    if (!raw) { degraded = true; continue; }
    let p: RuntimeSelectionManifest;
    try {
      p = validateRuntimeSelectionManifest(raw, input.codec ?? STAGING_RUNTIME_SELECTION_CODEC);
      if (p.environment !== 'STAGING' || p.scope !== input.scope || BigInt(p.revision) > BigInt(current.revision)) selectionFail('TARGET_INVALID');
      validateRuntimeSelectionNative(p, input.native(p));
    } catch { degraded = true; continue; }
    const pending = p.revision !== current.revision || p.sourceHash !== current.sourceHash;
    return { manifest: p, event: e, status: { servedRevision: p.revision, currentRevision: current.revision,
      sourceHash: p.sourceHash, currentSourceHash: current.sourceHash, pending, degraded,
      ...(degraded ? { phase: 'SELECTOR_DEGRADED' as const } : pending ? { phase: current.sourceHash === null
        ? 'CURRENT_NATIVE_BASE_PENDING' as const : 'DERIVED_PUBLICATION_PENDING' as const } : {}),
      selectedVersion: e.version, headVersion, manifestDigest: p.digest, action: e.action } };
  }
  return null;
}
