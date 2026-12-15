import type { DetailPrincipal } from './detail-cache';
import type { DerivedTx } from './derived-publication-jobs';

/** Structural boundary only: no PR25 Production DTO/schema implementation is
 * supplied by Staging. The release implementation returns the FULL native module
 * unchanged, including its richer source, rows, validators and other exports.
 * Method signatures deliberately allow that richer native prepared package;
 * consumers pass the exact object back, never rebuild or truncate it. */
export interface ProductionRuntimePrepared {
  source: { revision: string; sourceHash: string };
  rows: { period: string; hash: string }[];
}
export interface ProductionRuntimeAdapter {
  readonly PRODUCTION_RUNTIME_FENCES: readonly string[];
  prepareProductionRuntimePresentations(principal: DetailPrincipal): Promise<ProductionRuntimePrepared>;
  readProductionRuntimeSource(query: (sql: string, args?: unknown[]) => Promise<any[]>): Promise<ProductionRuntimePrepared['source']>;
  publishProductionRuntimePresentationsFromTransaction(
    tx: DerivedTx, prepared: ProductionRuntimePrepared, principal: DetailPrincipal,
  ): Promise<unknown>;
}

/** Staging has no released Production PR25 module. Fail closed even if a previous
 * untracked copy happens to be present. Only the protected release worktree may
 * replace this body with `return import('./runtime-presentation-production')`.
 * Do not select by env, copy native modules, fabricate exports or catch/fallback. */
export async function loadProductionRuntimeAdapter(): Promise<ProductionRuntimeAdapter> {
  throw Error('DERIVED_PRODUCTION_NOT_CONFIGURED');
}
