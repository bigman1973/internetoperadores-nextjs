import type { DetailPrincipal } from './detail-cache';
import type { DerivedTx } from './derived-publication-jobs';
import type { PreparedProductionRuntimePresentations } from './runtime-presentation-production';

type NativeRuntimeRow = PreparedProductionRuntimePresentations['rows'][number];
type ValidRuntimeRow = NativeRuntimeRow & { period: string; hash: string };
/** Preserve the full native package; only narrow fields after explicit validation. */
export type ProductionRuntimePrepared = Omit<PreparedProductionRuntimePresentations, 'rows'> & { rows: ValidRuntimeRow[] };
export interface ProductionRuntimeAdapter {
  readonly PRODUCTION_RUNTIME_FENCES: readonly string[];
  prepareProductionRuntimePresentations(principal: DetailPrincipal): Promise<ProductionRuntimePrepared>;
  readProductionRuntimeSource(query: (sql: string, args?: unknown[]) => Promise<unknown[]>): Promise<PreparedProductionRuntimePresentations['source']>;
  publishProductionRuntimePresentationsFromTransaction(
    tx: DerivedTx, prepared: ProductionRuntimePrepared, principal: DetailPrincipal,
  ): Promise<unknown>;
}

function hasExplicitRuntimePeriod(row: NativeRuntimeRow): row is ValidRuntimeRow {
  return typeof row.period === 'string' && /^2026-(0[1-9]|1[0-2])$/.test(row.period)
    && typeof row.hash === 'string' && /^[a-f0-9]{64}$/.test(row.hash);
}
/** Same native coverage/seal validation and publisher. Missing period is rejected,
 * not guessed from another row or silently inserted into the sealed document. */
export async function loadProductionRuntimeAdapter(): Promise<ProductionRuntimeAdapter> {
  const native = await import('./runtime-presentation-production');
  return {
    PRODUCTION_RUNTIME_FENCES: native.PRODUCTION_RUNTIME_FENCES,
    readProductionRuntimeSource: native.readProductionRuntimeSource,
    publishProductionRuntimePresentationsFromTransaction: native.publishProductionRuntimePresentationsFromTransaction,
    async prepareProductionRuntimePresentations(principal) {
      // Native prepare already validates coverage and every seal before returning.
      const prepared = await native.prepareProductionRuntimePresentations(principal);
      const rows = prepared.rows.map(row => {
        if (!hasExplicitRuntimePeriod(row)) throw Error('RUNTIME_PRESENTATION_COVERAGE_REQUIRED');
        return row;
      });
      return { ...prepared, rows };
    },
  };
}
