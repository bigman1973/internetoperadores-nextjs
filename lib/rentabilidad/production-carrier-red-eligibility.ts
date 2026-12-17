import { applyRedComponentesToReport, NETWORK_COMPONENTS, type RedComponentesConfig } from './red-componentes';
import { isDeepStrictEqual } from 'node:util';
type Row = Record<string, unknown>;
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter((row): row is Row => !!row && typeof row === 'object' && !Array.isArray(row)) : [];
const activity = ['active', 'activo', 'startDate', 'fechaAlta', 'fechaInicio', 'endDate', 'fechaBaja', 'fechaFin'] as const;
/** All-four-component, exact-code eligibility overlay. The original engine remains
 * byte-identical. Activity masking exists only in the private allocator input and
 * is restored before return; no lifecycle decision is emitted or persisted. Direct
 * documentary contradictions are rejected by projectClassifier before this call. */
export function applyProductionCarrierRedEligibility<T extends Row>(report: T, config: RedComponentesConfig): T {
  const excluded = new Map<string, Row>();
  for (const row of [...rows(report.contracts), ...rows(report.clients).flatMap(client => rows(client.contracts))]) {
    const usage = row.componentUsage;
    if (!usage || typeof usage !== 'object' || Array.isArray(usage)) continue;
    const flags = Object.fromEntries(Object.entries(usage));
    if (!NETWORK_COMPONENTS.some(component => flags[component] === false)) continue;
    if (!NETWORK_COMPONENTS.every(component => flags[component] === false)) throw Error('PRODUCTION_CARRIER_PARTIAL_RED_EXCLUSION_FORBIDDEN');
    const code = row.contractCode;
    if (typeof code !== 'string' || !/^\d+$/.test(code)) throw Error('PRODUCTION_CARRIER_RED_CODE_REQUIRED');
    excluded.set(code, row);
  }
  if (!excluded.size) return report;
  const mask = (row: Row): Row => {
    if (!excluded.has(String(row.contractCode))) return row;
    const masked: Row = { ...row, active: false, activo: false };
    for (const key of activity.slice(2)) delete masked[key];
    return masked;
  };
  const input = { ...report,
    ...(Array.isArray(report.contracts) ? { contracts: rows(report.contracts).map(mask) } : {}),
    ...(Array.isArray(report.clients) ? { clients: rows(report.clients).map(client => ({ ...client, contracts: rows(client.contracts).map(mask) })) } : {}),
  };
  const allocated = applyRedComponentesToReport(input, config);
  const restore = (row: Row): Row => {
    const original = excluded.get(String(row.contractCode));
    if (!original) return row;
    const restored = { ...row };
    for (const key of activity) {
      if (Object.hasOwn(original, key)) restored[key] = original[key];
      else delete restored[key];
    }
    return restored;
  };
  const result = { ...allocated,
    ...(Array.isArray(report.contracts) ? { contracts: rows(allocated.contracts).map(restore) } : {}),
    ...(Array.isArray(report.clients) ? { clients: rows(allocated.clients).map(client => ({ ...client, contracts: rows(client.contracts).map(restore) })) } : {}),
  };
  const beforePools = rows(report.products).map(product => ({ product: product.product, cost: product.cost, rawCost: product.rawCost, estimatedCost: product.estimatedCost, rawEstimatedCost: product.rawEstimatedCost, sources: product.sources }));
  const afterPools = rows(result.products).map(product => ({ product: product.product, cost: product.cost, rawCost: product.rawCost, estimatedCost: product.estimatedCost, rawEstimatedCost: product.rawEstimatedCost, sources: product.sources }));
  if (!isDeepStrictEqual(beforePools, afterPools)) throw Error('PRODUCTION_CARRIER_RED_SOURCE_POOL_CHANGED');
  return Object.assign(structuredClone(report), result);
}
