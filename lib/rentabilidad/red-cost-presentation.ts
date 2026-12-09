import { canonicalRedComponentesConfig, RED_COMPONENT_WEIGHT_BASIS, RED_COMPONENTES_SCHEMA, NETWORK_COMPONENTS, redComponent, redComponentesTariff, type RedComponentesConfig } from './red-componentes';

/** Public presentation metadata only. No allocation, financial arithmetic or IO. */
export type RedCostBasis = 'ALLOCATED' | 'VALIDATED_ZERO' | 'NO_MATRIX' | 'PENDING';
const number = (v: unknown): number | null => v === null || v === undefined || v === '' || typeof v === 'boolean' || !Number.isFinite(Number(v)) ? null : Number(v);
export function redCostPresentation(contract: Record<string, any>, config: RedComponentesConfig, savedVersion = 0): { redCostBasis: RedCostBasis; redAccess: boolean; redCostNote?: string } {
  const row = redComponentesTariff(config, contract.tariff ?? contract.tarifa);
  const enabled = row ? NETWORK_COMPONENTS.filter(component => row[component.toLowerCase() as 'templus' | 'xoc' | 'cogent' | 'ripe']) : [];
  const real = number(Object.hasOwn(contract, 'rawCost') ? contract.rawCost : contract.cost);
  const estimated = number(Object.hasOwn(contract, 'rawEstimatedCost') ? contract.rawEstimatedCost : contract.estimatedCost);
  const knownAmounts = real !== null && estimated !== null;
  const redAccess = !!row && (['Acceso a Internet', 'Acceso radio residencial', 'Acceso dedicado empresa'].includes(row.group)
    || row.cogent && row.mb !== null && row.mb > 0) && row.tariff !== 'INTERCONEXIONDEOPERADORXOC';
  // No-component rows are unknown by default. This explicit, saved v4 zero is
  // Víctor's WIFI4EU decision; a v3/default/future matrix never proves it.
  const wifiZero = savedVersion >= 4 && config.effectiveFrom === '2026-01' && row?.tariff === 'WIFI4EU'
    && row.inOwnNetwork && !row.review && !enabled.length
    && NETWORK_COMPONENTS.every(component => row[RED_COMPONENT_WEIGHT_BASIS[component]] === 0);
  if (wifiZero) return { redCostBasis: knownAmounts && real === 0 && estimated === 0 ? 'VALIDATED_ZERO' : 'PENDING', redAccess: false, redCostNote: 'solo coste de personal' };
  if (!row || !row.inOwnNetwork || !enabled.length) return { redCostBasis: 'NO_MATRIX', redAccess,
    ...(row?.review ? { redCostNote: 'pendiente revisar' } : {}) };
  const fragments = Array.isArray(contract.costSources) ? contract.costSources : [];
  const allocated = fragments.some((s: Record<string, any>) => redComponent(s) !== null && number(s.amount) !== null);
  if (knownAmounts && allocated) return { redCostBasis: 'ALLOCATED', redAccess };
  const zeroConsumption = enabled.every(component => row[RED_COMPONENT_WEIGHT_BASIS[component]] === 0);
  if (knownAmounts && real === 0 && estimated === 0 && zeroConsumption) return { redCostBasis: 'VALIDATED_ZERO', redAccess };
  return { redCostBasis: 'PENDING', redAccess };
}
export function redPresentationRuleHash(raw: RedComponentesConfig): string {
  const canonical = JSON.stringify(canonicalRedComponentesConfig(raw)); let fingerprint = 2166136261;
  for (let i = 0; i < canonical.length; i++) fingerprint = Math.imul(fingerprint ^ canonical.charCodeAt(i), 16777619);
  return `fnv1a32:${(fingerprint >>> 0).toString(16).padStart(8, '0')}`;
}
/** Bind metadata to the matrix that produced the sealed report. No future policy
 * may change the meaning of an old financial picture. Numbers and pending flags stay intact. */
export function decorateRedCostPresentation<T extends Record<string, any>>(report: T, raw: RedComponentesConfig, savedVersion = 0): T {
  if (report.mode !== 'real' || report.controls?.redComponentes?.engine !== RED_COMPONENTES_SCHEMA) return report;
  const config = canonicalRedComponentesConfig(raw), control = report.controls.redComponentes;
  if (control.effectiveFrom !== config.effectiveFrom || control.ruleHash !== redPresentationRuleHash(config)) return report;
  const decorate = (contract: Record<string, any>) => contract.product === 'Red propia' ? { ...contract, ...redCostPresentation(contract, config, savedVersion) } : contract;
  return { ...report, ...(Array.isArray(report.clients) ? { clients: report.clients.map((client: Record<string, any>) => ({ ...client, contracts: Array.isArray(client.contracts) ? client.contracts.map(decorate) : client.contracts })) } : {}),
    ...(Array.isArray(report.contracts) ? { contracts: report.contracts.map(decorate) } : {}) };
}
