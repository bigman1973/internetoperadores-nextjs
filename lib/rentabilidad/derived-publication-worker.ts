import { sourceHash } from './types';
import { prepareDetailCacheYear, publishDetailCacheYear, readPublishedDetailReports } from './detail-cache-store';
import { prepareFastSummary } from './fast-summary';
import { publishFastSummaryYear } from './fast-summary-store';
import { detailCacheScope, DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION, type DetailPrincipal } from './detail-cache';
import { BUSINESS_BLOCKS_ENGINE } from './bloques';
import { assertDerivedTransaction, claimDerivedPublication, derivedDatabase, failDerivedPublication,
  guardDerivedPublication, sanitizedDerivedError, type DerivedPublicationLease, type DerivedTx } from './derived-publication-jobs';
import { loadProductionRuntimeAdapter } from './production-runtime-adapter';
import { createDerivedPublicationObservation, type DerivedPublicationObservationSpan,
  type DerivedPublicationObservationStage } from './derived-publication-observability';

export type DerivedWorkerStatus = { status: 'IDLE' | 'PENDING' | 'COMPLETED' | 'ERROR' | 'SUPERSEDED';
  pending: boolean; revision?: string; phase?: string; error?: string };
const periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const BUDGET_MS = 215_000;
const PUBLICATION_MARGIN_MS = 5_000;
// Native timeout + maxWait, not one DETAIL-sized reservation for every phase.
// RUNTIME uses the bounded transaction below in Production, native 60s in Stage.
// Stage DETAIL publication is capped at 60s; the overall worker/lease bounds stay unchanged.
const PUBLICATION_RESERVE_MS = { DETAIL: { STAGING: 60_000 + 15_000, PRODUCTION: 120_000 + 15_000 },
  SUMMARY: { STAGING: 30_000 + 15_000, PRODUCTION: 90_000 + 15_000 }, RUNTIME: 60_000 + 15_000 };
/** Only durable, exact prefixes can resume. Keep the original annual pin and
 * all twelve hashes: an unpublished month's source change also aborts resume. */
function stageDetailOffset(checkpoint: Record<string, any>, detail: {
  sourcePin: string; hashes: { period: string; hash: string }[];
}) {
  const object = (value: any) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const validHashes = (hashes: any) => Array.isArray(hashes) && hashes.length === 12
    && Array.from(hashes).every((r, i) => object(r) && Object.keys(r).length === 2
      && r.period === periods[i] && typeof r.hash === 'string' && /^[a-f0-9]{64}$/.test(r.hash));
  if (!/^[a-f0-9]{64}$/.test(detail.sourcePin) || !validHashes(detail.hashes)) throw Error('DETAIL_CACHE_SOURCE_CHANGED');
  if (!object(checkpoint) || Object.keys(checkpoint).some(k => k !== 'detail')) throw Error('DERIVED_CHECKPOINT_INVALID');
  if (!Object.prototype.hasOwnProperty.call(checkpoint, 'detail')) return 0;
  const expected = checkpoint.detail;
  if (!object(expected) || Object.keys(expected).some(k => !['sourcePin', 'hashes', 'publishedPeriods'].includes(k))
    || typeof expected.sourcePin !== 'string' || !/^[a-f0-9]{64}$/.test(expected.sourcePin)
    || !validHashes(expected.hashes)) throw Error('DERIVED_CHECKPOINT_INVALID');
  let offset = 0;
  if (Object.prototype.hasOwnProperty.call(expected, 'publishedPeriods')) {
    const prefix = expected.publishedPeriods;
    if (!Array.isArray(prefix) || ![3, 6, 9].includes(prefix.length)
      || Array.from(prefix).some((period, i) => period !== periods[i])) throw Error('DERIVED_CHECKPOINT_INVALID');
    offset = prefix.length;
  }
  if (expected.sourcePin !== detail.sourcePin
    || expected.hashes.some((r: { hash: string }, i: number) => r.hash !== detail.hashes[i].hash)) throw Error('DETAIL_CACHE_SOURCE_CHANGED');
  return offset;
}
/** Preparation uses twelve committed REAL DETAIL reports, not another annual
 * business graph. Heads/hashes are verified against the committed DETAIL checkpoint. */
async function prepareStageSummary(principal: DetailPrincipal, lease: DerivedPublicationLease) {
  const reports: any[] = await readPublishedDetailReports([...periods], lease.revision);
  const db = await derivedDatabase(principal);
  const stored = await db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    await assertDerivedTransaction(tx, principal, true);
    return tx.$queryRawUnsafe<any[]>(`SELECT period,head_id AS id,head_version AS version,head_hash AS hash,report_hash AS "reportHash",source_pin AS pin
      FROM public.rentabilidad_public_detail_reports WHERE environment='STAGING' AND mode='real'
        AND scope_hash=$1 AND revision=$2::bigint AND engine=$3 AND schema_version=$4 AND conversion_version=$5
      ORDER BY period LIMIT 12`, detailCacheScope('STAGING'), lease.revision, BUSINESS_BLOCKS_ENGINE, DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION);
  }, { isolationLevel: 'RepeatableRead', timeout: 30_000, maxWait: 5_000 });
  const expected = lease.checkpoint.detail;
  if (!expected || stored.length !== 12 || stored.some((r, i) => r.period !== periods[i] || r.pin !== expected.sourcePin
    || r.reportHash !== expected.hashes[i]?.hash || sourceHash(reports[i]) !== r.reportHash)) throw Error('DETAIL_CACHE_SOURCE_CHANGED');
  const preparedAt = new Date().toISOString();
  return reports.map((report, i) => prepareFastSummary(report.businessBlocks,
    { id: stored[i].id, version: stored[i].version, sourceHash: stored[i].hash }, lease.revision, preparedAt));
}
/** Return under 250s. Native preparations are RR/RO; if a fixed native SQL timeout
 * exceeds this budget its SELECT may finish later, but it cannot reach a publisher.
 * No after(), source replay, in-memory financial cache, scheduler or provider API. */
export async function runDerivedPublicationWorker(principal: DetailPrincipal): Promise<DerivedWorkerStatus> {
  const started = Date.now();
  const observation = createDerivedPublicationObservation({ sink: (record: unknown) => console.info(JSON.stringify(record)) });
  const resultSpan = observation.start('RESULT');
  const claimSpan = observation.start('CLAIM');
  let claimed: DerivedPublicationLease | null;
  try { claimed = await claimDerivedPublication(principal); claimSpan.finish(claimed?.phase); }
  catch (error) { claimSpan.fail(error); resultSpan.fail(error); throw error; }
  if (!claimed) { resultSpan.finish(); return { status: 'IDLE', pending: false }; }
  const lease = claimed;
  let activeSpan: DerivedPublicationObservationSpan | undefined;
  const startStage = (stage: DerivedPublicationObservationStage) => {
    activeSpan?.finish(); activeSpan = observation.start(stage, lease.phase);
  };
  const finishStage = () => { activeSpan?.finish(); activeSpan = undefined; };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const publicationReserve = lease.phase === 'SUMMARY' ? PUBLICATION_RESERVE_MS.SUMMARY[lease.environment]
    : lease.phase === 'DETAIL' ? PUBLICATION_RESERVE_MS.DETAIL[lease.environment] : PUBLICATION_RESERVE_MS.RUNTIME;
  const preparationBudget = BUDGET_MS - publicationReserve - PUBLICATION_MARGIN_MS;
  const timeGuard = (publishing = false) => {
    // RUNTIME preparation may take 125-130s (previous measurement 95.7s).
    // Claim/preparation are included; native publication retains its full bound.
    if (timedOut || Date.now() - started >= (publishing ? BUDGET_MS - PUBLICATION_MARGIN_MS : preparationBudget)) throw Error('DERIVED_BUDGET_EXCEEDED');
  };
  const fence = (next: 'DETAIL' | 'SUMMARY' | 'RUNTIME' | 'COMPLETED', checkpoint: Record<string, any>) => async (tx: DerivedTx) => {
    timeGuard(true);
    await guardDerivedPublication(tx, principal, lease, next, checkpoint);
    // Fence may await locks: check again BEFORE first INSERT. A Promise that
    // lost the outer timeout race must never resume publication.
    timeGuard(true);
  };
  const phase = async () => {
    if (lease.phase === 'DETAIL') {
      if (lease.environment === 'STAGING') startStage('PREPARATION');
      const detail = await prepareDetailCacheYear('2026', principal, 'real');
      timeGuard();
      if (detail.revision !== lease.revision || detail.environment !== lease.environment) throw Error('DETAIL_CACHE_SOURCE_CHANGED');
      if (lease.environment === 'STAGING') {
        const original = { sourcePin: detail.sourcePin, hashes: detail.rows.map(r => ({ period: r.period, hash: r.reportHash })) };
        const offset = stageDetailOffset(lease.checkpoint, original);
        const next = offset + 3 === 12 ? 'SUMMARY' : 'DETAIL';
        const checkpoint = { detail: { ...(lease.checkpoint.detail ?? original), publishedPeriods: periods.slice(0, offset + 3) } };
        // Prepare the same twelve REAL reports; the native publisher still CASes
        // every head/pin before inserting only this chunk in the fence's SAME TX.
        startStage('PUBLICATION');
        await publishDetailCacheYear(detail, principal, fence(next, checkpoint), { offset });
        finishStage();
        return next;
      }
      const checkpoint = { detail: { sourcePin: detail.sourcePin,
        ...(lease.environment === 'PRODUCTION' ? { fastSourcePin: detail.pins.fastSourcePin } : {}),
        hashes: detail.rows.map(r => ({ period: r.period, hash: r.reportHash })) } };
      await publishDetailCacheYear(detail, principal, fence('SUMMARY', checkpoint));
      return 'SUMMARY';
    }
    if (lease.phase === 'SUMMARY') {
      if (lease.environment === 'STAGING') {
        startStage('PREPARATION');
        const summaries = await prepareStageSummary(principal, lease); timeGuard();
        const checkpoint = { ...lease.checkpoint, summary: { hashes: summaries.map(r => ({ period: r.period, hash: r.projectionHash })) } };
        startStage('PUBLICATION');
        await publishFastSummaryYear(summaries, principal.actorId, fence('RUNTIME', checkpoint));
      } else {
        const native = await import('./fast-summary-production');
        const summary = await native.prepareProductionFastSummaryYear('2026', principal); timeGuard();
        if (summary.revision !== lease.revision || summary.sourcePin !== lease.checkpoint.detail?.fastSourcePin) throw Error('FAST_SUMMARY_SOURCE_CHANGED');
        const checkpoint = { ...lease.checkpoint, summary: { sourcePin: summary.sourcePin,
          hashes: summary.rows.map(r => ({ period: r.period, hash: r.projectionHash })) } };
        await native.publishProductionFastSummaryYear(summary, principal, fence('RUNTIME', checkpoint));
      }
      finishStage();
      return 'RUNTIME';
    }
    if (lease.environment === 'STAGING') {
      startStage('PREPARATION');
      const { prepareStageRuntimePresentations } = await import('./runtime-presentation-stage-producer');
      const { publishRuntimePresentations } = await import('./runtime-presentation-store');
      const rows = await prepareStageRuntimePresentations(principal); timeGuard();
      if (rows.some(r => r.revision !== lease.revision)) throw Error('RUNTIME_PRESENTATION_SOURCE_CHANGED');
      startStage('PUBLICATION');
      await publishRuntimePresentations(rows, principal.actorId, fence('COMPLETED', {
        ...lease.checkpoint, runtime: { sourceHash: rows[0].sourceHash, hashes: rows.map(r => ({ period: r.period, hash: r.hash })) },
      }));
      // Only the successful final commit notifies M2; failures never alter this worker's DTO.
      const { m2DashboardStagingEnabled } = await import('../m2/dashboard-summary-access');
      if (m2DashboardStagingEnabled()) {
        try {
          const { afterFinalCommitStageRuntimePresentation } = await import('./runtime-presentation-stage-producer');
          await afterFinalCommitStageRuntimePresentation();
        } catch { console.info('[m2-dashboard-import]', JSON.stringify({ code: 'M2_DURABLE_NOTIFY_FAILED' })); }
      }
    } else {
      const native = await loadProductionRuntimeAdapter();
      const prepared = await native.prepareProductionRuntimePresentations(principal); timeGuard();
      if (prepared.source.revision !== lease.revision) throw Error('RUNTIME_PRESENTATION_SOURCE_CHANGED');
      const db = await derivedDatabase(principal);
      timeGuard();
      await db.$transaction(async tx => {
        // Match existing native lock order BEFORE the durable row lock. No wrapper
        // transaction/authorization detached from publication, no module editing.
        for (const lock of native.PRODUCTION_RUNTIME_FENCES) await tx.$queryRawUnsafe(
          'SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1', lock);
        const current = await native.readProductionRuntimeSource((sql, args = []) => tx.$queryRawUnsafe(sql, ...args));
        if (sourceHash(current) !== sourceHash(prepared.source)) throw Error('RUNTIME_PRESENTATION_SOURCE_CHANGED');
        await fence('COMPLETED', { ...lease.checkpoint, runtime: { sourceHash: prepared.source.sourceHash,
          hashes: prepared.rows.map(r => ({ period: r.period, hash: r.hash })) } })(tx);
        await native.publishProductionRuntimePresentationsFromTransaction(tx, prepared, principal);
      }, { isolationLevel: 'ReadCommitted', timeout: 60_000, maxWait: 15_000 });
    }
    finishStage();
    return 'COMPLETED';
  };
  try {
    const next = await Promise.race([phase(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { timedOut = true; reject(Error('DERIVED_BUDGET_EXCEEDED')); }, Math.max(1, BUDGET_MS - (Date.now() - started)));
    })]);
    resultSpan.finish(lease.phase);
    return { status: next === 'COMPLETED' ? 'COMPLETED' : 'PENDING', pending: next !== 'COMPLETED', revision: lease.revision, phase: next };
  } catch (error) {
    activeSpan?.fail(error); activeSpan = undefined; resultSpan.fail(error, lease.phase);
    if (timer) clearTimeout(timer);
    const safe = sanitizedDerivedError(error);
    // An already-entered publication owns the job row and commits/rolls back its
    // checkpoint atomically. Failure CAS cannot undo a completed successor.
    await failDerivedPublication(principal, lease, error);
    return { status: safe === 'DERIVED_SOURCE_CHANGED' ? 'SUPERSEDED' : 'ERROR', pending: true,
      revision: lease.revision, phase: lease.phase, error: safe };
  } finally { if (timer) clearTimeout(timer); }
}
