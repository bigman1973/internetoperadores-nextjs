import { array, numeric, type Mode, type Report, type Row } from './view-model';
import type { RedCensusSummary } from '@/lib/rentabilidad/red-census-decision';

export const PROPORTIONAL_COST_LABEL = 'coste repartido proporcionalmente, no real';
export const ATTRIBUTION_PRODUCTS = ['Acens', 'Google Workspace', 'Cloud 101', 'Dominios'] as const;
const r2 = (n: number) => Math.sign(n) * Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
const sum = (ns: number[]) => r2(ns.reduce((a, b) => a + b, 0));
const sameMoney = (a: number, b: number) => Math.abs(a - b) < 0.015;
export const hasProportionalCost = (row: Row): boolean => array(row.costSources).some(s => s.method === 'peso en ingreso del producto')
  || array(row.contracts).some(hasProportionalCost);

/** Domain identity only from service fields, NEVER customer names or licence counts.
 * More than one distinct domain fails closed. No fuzzy, substring or suffix match. */
export function serviceDomains(...fields: unknown[]): string[] {
  const domains = fields.filter((v): v is string => typeof v === 'string').flatMap(text =>
    text.toLowerCase().replace(/\S+@\S+/g, '').match(/\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}\b/g) ?? []);
  return [...new Set(domains)].sort();
}
/** An auxiliary service field must itself be a domain, not a name, URL or email.
 * A normal address/site or opaque operator identifier is never domain evidence. */
function explicitDomain(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase().replace(/\.$/, '');
  return /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(text) ? text : null;
}
function contractDomains(row: Row): string[] {
  return serviceDomains(row.description, row.tariff,
    ...[row.domain, row.dominio, row.site, row.directSite, row.operatorLineId].map(explicitDomain));
}
export type DirectCostEvidence = { source: string; domain: string | null; clientCode: string; clientName: string; contractCode: string; amount: number };
export type ProductAttribution = {
  product: string; providerCost: number | null; providerReal: number | null; providerEstimated: number | null;
  proportional: boolean; directCost: number; direct: DirectCostEvidence[];
  residual: number | null; unattributedBalance: number | null; pendingReason: string | null;
  redCensus?: RedCensusSummary;
};

/** Non-additive presentation. Product totals, contract allocations and DTO are never modified.
 * Only REAL supplier invoice pieces already present in product.sources can be explained
 * as direct. Estimated/history references, personal costs and duplicated pieces cannot. */
export function productCostAttribution(report: Report, product: string, mode: Mode = report.mode): ProductAttribution | null {
  if (product === 'Red propia' && report.controls?.redCensus) return { product, redCensus: report.controls.redCensus,
    providerCost: null, providerReal: null, providerEstimated: null, proportional: false, directCost: 0, direct: [],
    residual: null, unattributedBalance: null, pendingReason: null };
  if (mode !== 'real' || !(ATTRIBUTION_PRODUCTS as readonly string[]).includes(product)) return null;
  const p = array(report.products).find(p => p.product === product);
  if (!p) return null;
  const contracts = array(report.clients).flatMap(client => array(client.contracts).filter(k => k.product === product)
    .map(contract => ({ client, contract })));
  const real = numeric(p.rawCost ?? p.cost), estimated = numeric(p.rawEstimatedCost ?? p.estimatedCost);
  const providerCost = real === null || estimated === null ? null : sum([real, estimated]);
  const sources = array(p.sources).filter(s => s.status === 'REAL' && typeof s.source === 'string' && /^factura:[^:]+:linea:\d+$/.test(s.source));
  const sourceCounts = new Map<string, number>();
  for (const s of sources) sourceCounts.set(s.source, (sourceCounts.get(s.source) ?? 0) + 1);
  const direct: DirectCostEvidence[] = [];
  let allIdentified = sources.length > 0;
  for (const source of sources) {
    const amount = numeric(source.amount);
    if (amount === null || sourceCounts.get(source.source) !== 1) { allIdentified = false; continue; }
    const domains = serviceDomains(source.description, explicitDomain(source.domain), explicitDomain(source.dominio));
    const documented = contracts.filter(({ contract }) => array(contract.costSources).some(s => s.source === source.source
      && s.status === 'REAL' && s.method === 'directo documental único' && numeric(s.amount) !== null && sameMoney(numeric(s.amount)!, amount)));
    // Google always requires a domain, including when an old report claims a direct link.
    const matches = product === 'Google Workspace' && domains.length === 1 ? contracts.filter(({ contract }) => {
      const ds = contractDomains(contract);
      return ds.length === 1 && ds[0] === domains[0];
    }) : product === 'Google Workspace' ? [] : documented;
    if (matches.length !== 1) {
      // A unique source domain with no matching service is a documented unassigned
      // piece; missing domains or duplicate contracts are unresolved, not zero.
      if (product !== 'Google Workspace' || domains.length !== 1 || matches.length > 1) allIdentified = false;
      continue;
    }
    const { client, contract } = matches[0];
    const code = String(contract.contractCode ?? '');
    if (!code || contracts.filter(x => String(x.contract.contractCode ?? '') === code).length !== 1) { allIdentified = false; continue; }
    direct.push({ source: source.source, domain: domains.length === 1 ? domains[0] : null,
      clientCode: String(client.clientCode ?? ''), clientName: String(client.clientName ?? 'Cliente sin identificar'), contractCode: code, amount });
  }
  const documentedTotal = sum(sources.map(s => numeric(s.amount) ?? 0));
  const reconciled = real !== null && sources.every(s => numeric(s.amount) !== null && sourceCounts.get(s.source) === 1) && sameMoney(documentedTotal, real);
  // Fail closed globally if documentary pieces do not reconcile with the same
  // supplier total. Do not add a second layer of cost to the report.
  const evidence = reconciled ? direct : [];
  const directCost = sum(evidence.map(d => d.amount));
  const censusComplete = numeric(p.contracts) === contracts.length;
  const domainCensus = product !== 'Google Workspace' || contracts.every(({ contract }) => contractDomains(contract).length === 1);
  const complete = providerCost !== null && estimated === 0 && reconciled && allIdentified && censusComplete && domainCensus && p.pending !== true;
  let pendingReason: string | null = null;
  if (!complete) {
    pendingReason = product === 'Google Workspace'
      ? 'Faltan líneas de factura Google del mes con dominio e importe neto (las licencias no identifican al cliente), y dominio documentado en cada contrato; el casado debe ser único y conciliar con el proveedor.'
      : 'Falta vincular cada línea de factura del mes a un contrato o acreditar que no tiene cliente; el reparto por ingreso no prueba esa relación.';
    if (estimated !== null && estimated !== 0) pendingReason += ' Hay coste estimado, no documentado como real.';
    if (!reconciled) pendingReason += ' Las líneas documentadas disponibles no concilian el coste real del proveedor.';
    if (!censusComplete) pendingReason += ' Falta acreditar el censo completo de contratos del producto.';
  }
  return { product, providerCost, providerReal: real, providerEstimated: estimated,
    proportional: contracts.some(({ contract }) => hasProportionalCost(contract)), directCost, direct: evidence,
    residual: complete ? sum([providerCost!, -directCost]) : null,
    unattributedBalance: providerCost === null ? null : sum([providerCost, -directCost]), pendingReason };
}

// Exact documented ISP contract → GGCC/order tuples observed in report.comparison.
// These are service identities, not customer-name heuristics. No staff amounts used.
const GROUP_IT: Record<string, readonly [string, string]> = {
  '5348': ['8d5e4790-cf71-4047-a286-9b0d6e6e8cef', 'PC25-00599'],
  '5349': ['e8f10f14-e196-4725-9986-b9fb0eac8c71', 'PC25-00600'],
  '5350': ['4471373a-39be-49ea-b002-e21e0264203f', 'PC25-00601'],
  '5508': ['7ea7ef83-9839-4541-94b5-341faba47f99', 'PCL26-00039'],
  '5631': ['e74dea48-8b81-490c-87a6-63fd366ad311', 'PCB26-00799'],
};
const TELECOM_CLIENT: Record<string, string> = { '5757': '6004', '5759': '6003', '5760': '6003', '5761': '6003', '5763': '6005' };
const clientId = (v: unknown) => /^\d+$/.test(String(v ?? '')) ? String(Number(v)) : String(v ?? '');
export function contractCostInDraxtonGroup(report: Report, contract: Row, mode: Mode = report.mode): boolean {
  if (mode !== 'real') return false;
  const summary = report.summary?.draxtonGroup;
  const selected = report.businessBlocks?.selected;
  const block = Array.isArray(selected?.blocks) ? selected.blocks.find((b: Row) => b.id === 'DRAXTON_RECURRENTE') : selected?.blocks?.DRAXTON_RECURRENTE;
  if (![summary?.cost, summary?.knownCost, block?.cost, block?.knownCost].some(v => numeric(v) !== null && numeric(v) !== 0)) return false;
  const code = String(contract.contractCode ?? '');
  const identity = GROUP_IT[code];
  if (contract.product === 'Servicios IT' && identity && contract.ggccId === identity[0]
    && array(report.comparison).some(c => c.contractId === identity[0] && c.contractCode === identity[1])) return true;
  if (contract.product === 'Servicios IT' && code === '5125') return true; // PR18 exact order PCB24-04755, even without GGCC.
  return contract.product === 'Draxton telecomunicaciones' && !!TELECOM_CLIENT[code]
    && clientId(contract.clientCode) === TELECOM_CLIENT[code]
    && array(report.comparison).some(c => c.contractId === 'a3764dad-2b78-4444-aed7-375e8fe1fc73' && c.contractCode === 'DRX-TELCO 2026');
}
export const clientCostInDraxtonGroup = (report: Report, client: Row, mode: Mode = report.mode): boolean =>
  array(client.contracts).some(k => contractCostInDraxtonGroup(report, k, mode));
