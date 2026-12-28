import { sourceHash } from './types';
import { prepareDetailCacheYear, publishDetailCacheYear } from './detail-cache-store';
import type { DetailPrincipal } from './detail-cache';
import { assertDerivedTransaction, claimDerivedPublication, derivedDatabase, failDerivedPublication,
  derivedPublicationConfiguration, guardDerivedPublication, sanitizedDerivedError, type DerivedPublicationLease, type DerivedTx } from './derived-publication-jobs';
import { loadProductionRuntimeAdapter } from './production-runtime-adapter';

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
/** Return under 250s. Native preparations are RR/RO; if a fixed native SQL timeout
 * exceeds this budget its SELECT may finish later, but it cannot reach a publisher.
 * No after(), source replay, in-memory financial cache, scheduler or provider API. */
export async function runDerivedPublicationWorker(principal: DetailPrincipal): Promise<DerivedWorkerStatus> {
  const started = Date.now();
  // The live gate is synchronous and DB-free. Claim can supersede old jobs and
  // mutate attempts/lease, so reject non-Production before entering it at all.
  if (derivedPublicationConfiguration(principal).environment !== 'PRODUCTION') throw Error('DERIVED_ENVIRONMENT_REQUIRED');
  const lease = await claimDerivedPublication(principal);
  if (!lease) return { status: 'IDLE', pending: false };
  if (lease.environment !== 'PRODUCTION') throw Error('DERIVED_ENVIRONMENT_REQUIRED');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let m2Committed = false;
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
      const detail = await prepareDetailCacheYear('2026', principal, 'real');
      timeGuard();
      if (detail.revision !== lease.revision || detail.environment !== lease.environment) throw Error('DETAIL_CACHE_SOURCE_CHANGED');
      const checkpoint = { detail: { sourcePin: detail.sourcePin,
        ...(lease.environment === 'PRODUCTION' ? { fastSourcePin: detail.pins.fastSourcePin } : {}),
        hashes: detail.rows.map(r => ({ period: r.period, hash: r.reportHash })) } };
      await publishDetailCacheYear(detail, principal, fence('SUMMARY', checkpoint));
      return 'SUMMARY';
    }
    if (lease.phase === 'SUMMARY') {
        const native = await import('./fast-summary-production');
        const summary = await native.prepareProductionFastSummaryYear('2026', principal); timeGuard();
        if (summary.revision !== lease.revision || summary.sourcePin !== lease.checkpoint.detail?.fastSourcePin) throw Error('FAST_SUMMARY_SOURCE_CHANGED');
        const checkpoint = { ...lease.checkpoint, summary: { sourcePin: summary.sourcePin,
          hashes: summary.rows.map(r => ({ period: r.period, hash: r.projectionHash })) } };
        await native.publishProductionFastSummaryYear(summary, principal, fence('RUNTIME', checkpoint));
      return 'RUNTIME';
    }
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
      m2Committed = true;
    return 'COMPLETED';
  };
  try {
    const next = await Promise.race([phase(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { timedOut = true; reject(Error('DERIVED_BUDGET_EXCEEDED')); }, Math.max(1, BUDGET_MS - (Date.now() - started)));
    })]);
    return { status: next === 'COMPLETED' ? 'COMPLETED' : 'PENDING', pending: next !== 'COMPLETED', revision: lease.revision, phase: next };
  } catch (error) {
    if (timer) clearTimeout(timer);
    const safe = sanitizedDerivedError(error);
    // An already-entered publication owns the job row and commits/rolls back its
    // checkpoint atomically. Failure CAS cannot undo a completed successor.
    await failDerivedPublication(principal, lease, error);
    return { status: safe === 'DERIVED_SOURCE_CHANGED' ? 'SUPERSEDED' : 'ERROR', pending: true,
      revision: lease.revision, phase: lease.phase, error: safe };
  } finally {
    if (timer) clearTimeout(timer);
    // Fuera del presupuesto/publicador nativo, sólo tras el commit final real de Main.
    if (m2Committed) {
      try {
        const { notifyM2DashboardImport } = await import('../m2/dashboard-summary-import');
        await notifyM2DashboardImport('rentabilidad-runtime-publication');
      } catch { console.info('[m2-dashboard-import]', JSON.stringify({ code: 'M2_DURABLE_NOTIFY_FAILED' })); }
    }
  }
}
