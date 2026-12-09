import { canonicalRedComponentesConfig } from './red-componentes';
import { sourceHash } from './types';

/** Reviewed staging source and explicit publication instruction. These are not
 * ledger versions: Production preserves its own contiguous append-only chain. */
export const PR23_RED_STAGE_SOURCE = Object.freeze({
  version: 4,
  configJsonSha256: '5c6bb16576a5ddd6e081c8b9302b1050c9f54ec67cc1d742ccc64a08550781bb',
  configSourceHash: '0da86f172ead9187b2e21c4ad88e9341e7033f069f157e28c8d5effee7acb3a5',
  sourceRecordHash: '42b1ba4e2328668828b7cba3cf6070c251775a21c651b0e1f8ced264bab0feb9',
  previousProductionHash: '09fa7b64c43eca77e2ce76cf4b276e9f30583b23a24160b39381dd2978e1b434',
  requestedAt: '2026-12-09T09:49:54+01:00',
  effectiveFrom: '2026-01',
});

/** Only natively validated history is supplied by callers. Repeat the hash/link
 * proof here so pure callers cannot fabricate a staging version from a number. */
export function acceptedProductionRedRecordSourceStageVersion(record: any, history: readonly any[]): 3 | 4 | null {
  try {
    const sorted = [...history].sort((a, b) => b.version - a.version);
    if (!sorted.length || sorted.some((v, i) => v.version !== sorted.length - i
      || v.hash !== sourceHash(v.payload) || v.payload.previousHash !== (sorted[i + 1]?.hash ?? null))) return null;
    if (!sorted.some(v => v.version === record?.version && v.hash === record?.hash)) return null;
    if (record.hash !== sourceHash(record.payload) || record.actorId !== 3 || record.payload.actorId !== 3) return null;
    const p = record.payload;
    if (p.provenance?.sourceEnvironment === 'STAGING' && p.provenance.sourceVersion === 3) return 3;
    const previous = sorted.find(v => v.version === 1);
    if (record.version !== 2 || record.actorId !== 3 || p.actorId !== 3 || Object.hasOwn(p, 'provenance')
      || p.execution?.method !== 'ASSISTED_USER_INSTRUCTION' || p.execution.executor !== 'Manus'
      || p.execution.requestedAt !== PR23_RED_STAGE_SOURCE.requestedAt
      || p.config?.effectiveFrom !== PR23_RED_STAGE_SOURCE.effectiveFrom
      || sourceHash(p.config) !== PR23_RED_STAGE_SOURCE.configSourceHash
      || sourceHash(canonicalRedComponentesConfig(p.config)) !== sourceHash(p.config)
      || previous?.hash !== PR23_RED_STAGE_SOURCE.previousProductionHash
      || p.previousHash !== previous.hash || previous.payload.provenance?.sourceVersion !== 3) return null;
    return 4;
  } catch { return null; }
}

/** Match the effective policy for this month, not the global ledger head. */
export function acceptedProductionRedSourceStageVersion(history: readonly any[], month: string): 3 | 4 | null {
  const selected = history.filter(v => typeof v.payload?.config?.effectiveFrom === 'string' && v.payload.config.effectiveFrom <= month)
    .sort((a, b) => b.payload.config.effectiveFrom.localeCompare(a.payload.config.effectiveFrom) || b.version - a.version)[0];
  return selected ? acceptedProductionRedRecordSourceStageVersion(selected, history) : null;
}
