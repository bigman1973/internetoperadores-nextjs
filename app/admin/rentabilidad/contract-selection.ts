import { rowTotals, type RowTotals } from './io-model';
import { array, numeric, type Mode, type Report, type Row } from './view-model';
import type { Dataset, Resultado } from '@/lib/subida-precios/calc';

/** Catálogo de navegación explícito. No clasifica tarifas ni cambia productos/ingresos. */
export const PRODUCT_CATEGORIES: Readonly<Record<string, string>> = Object.freeze({
  'Red propia': 'INTERNET', 'Starlink': 'INTERNET', 'Adamo': 'INTERNET', 'Hotspot': 'INTERNET', 'Hotspot (Xfera)': 'INTERNET',
  'Wildix': 'COMUNICACIONES UNIFICADAS', 'Wildix Borges': 'COMUNICACIONES UNIFICADAS',
  'Comunicaciones unificadas': 'COMUNICACIONES UNIFICADAS',
  'Zoom': 'COMUNICACIONES UNIFICADAS', 'Zoom (West Telco)': 'COMUNICACIONES UNIFICADAS',
  'Google Workspace': 'BACKUP Y CLOUD', 'Cloud 101': 'BACKUP Y CLOUD', 'Sheetgo': 'BACKUP Y CLOUD',
  'Acens': 'HOSTING', 'Dacast': 'HOSTING', 'Dominios': 'HOSTING', 'Dominios (Nominalia)': 'HOSTING',
});
export const NO_CATEGORY = 'Sin categoría de catálogo';
export function productCategory(product: string, catalog: Row[] = []): string {
  const entry = catalog.find(p => [p.key, p.nombre, p.name, p.product].includes(product));
  const category = entry?.categoria ?? entry?.category;
  const official = ['INTERNET','TELEFONÍA MÓVIL','TELEFONÍA FIJA','HOSTING','BACKUP Y CLOUD','COMUNICACIONES UNIFICADAS','EQUIPOS Y HARDWARE'];
  return typeof category === 'string' && official.includes(category.trim().toUpperCase()) ? category.trim().toUpperCase() : PRODUCT_CATEGORIES[product] ?? NO_CATEGORY;
}
export function categoryOptions(products: string[], catalog: Row[] = []): string[] {
  return [...new Set([...products.map(p => productCategory(p, catalog)), ...(products.includes('Red propia') ? ['Red propia'] : [])])].sort((a, b) => a.localeCompare(b, 'es'));
}
export type ContractSelection = { product?: string; category?: string };
export function matchesProduct(product: string, selection: ContractSelection, catalog: Row[] = []): boolean {
  return (!selection.product || product === selection.product) && (!selection.category || (selection.category === 'Red propia' ? product === 'Red propia' : productCategory(product, catalog) === selection.category));
}
/** Guarda el índice original para no desalinear contratos, resultados ni overrides. */
export function visibleContracts(contracts: Row[], selection: ContractSelection = {}, catalog: Row[] = []) {
  return contracts.map((contract, index) => ({ contract, index })).filter(({ contract }) => matchesProduct(String(contract.product ?? ''), selection, catalog));
}
const r2 = (n: number) => Math.sign(n) * Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
export function sumNullable(values: (number | null)[]): number | null {
  return !values.length || values.some(v => v === null) ? null : r2(values.reduce<number>((s, v) => s + v!, 0));
}
/** Agrega los importes canónicos de cada fila; una ausencia no se transforma en cero. */
export function selectionTotals(contracts: Row[], mode: Mode): RowTotals {
  const totals = contracts.map(k => rowTotals(k, mode));
  const income = sumNullable(totals.map(t => t.income)), cost = sumNullable(totals.map(t => t.cost));
  const margin = sumNullable(totals.map(t => t.margin));
  const basis = sumNullable(contracts.map((k, i) => mode === 'real' ? numeric(k.rawIncome) ?? totals[i].income : totals[i].income));
  const costReal = sumNullable(totals.map(t => t.costReal)), costEst = r2(totals.reduce((s, t) => s + t.costEst, 0));
  return { income, cost, costReal, costEst, margin, marginPct: margin !== null && basis ? r2(100 * margin / basis) : null,
    quality: mode === 'real' && costReal !== null && cost !== null && cost > 0 ? r2(100 * costReal / cost) : null,
    estimated: totals.some(t => t.estimated || t.costEst !== 0) };
}

/** component es metadato opcional nuevo; las fuentes legacy conservan su proveedor literal. */
export type CostComponent = 'TEMPLUS' | 'XOC' | 'COGENT' | 'RIPE';
export type CostSource = Row & { component?: CostComponent };
export function costProvider(source: CostSource): string {
  return typeof source.provider === 'string' && source.provider.trim() ? source.provider : source.component || 'Proveedor sin identificar';
}
export const costSources = (contract: Row, provider = ''): CostSource[] => array(contract.costSources).filter(s => !provider || costProvider(s) === provider);
export const sourceTotal = (sources: CostSource[]) => sumNullable(sources.map(s => numeric(s.amount)));
export function productClients(report: Report, product: string, mode: Mode, provider = '') {
  return array(report.clients).map((client, index) => {
    const contracts = visibleContracts(array(client.contracts), { product }).map(x => x.contract)
      .filter(k => mode !== 'real' || !provider || costSources(k, provider).length > 0);
    return { client, code: String(client.clientCode ?? `sin-codigo-${index}`), name: String(client.clientName ?? 'Sin nombre'), contracts,
      totals: selectionTotals(contracts, mode), sources: mode === 'real' ? contracts.flatMap(k => costSources(k, provider)) : [] };
  }).filter(c => c.contracts.length).sort((a, b) => (b.totals.income ?? -Infinity) - (a.totals.income ?? -Infinity));
}
const sourceKey = (s: CostSource): string | null => {
  const id = s.source ?? s.sourceId;
  return id == null || id === '' ? null : JSON.stringify([id, costProvider(s), s.status ?? '']);
};
/** Saldo por fuente, no un segundo reparto. Nulos/abonos/estimados mantienen su naturaleza. */
export function unallocatedSources(product: Row, contracts: Row[], provider = '') {
  const assigned = contracts.flatMap(k => costSources(k));
  const groups = new Map<string, CostSource[]>();
  array(product.sources).forEach((source, i) => {
    const key = sourceKey(source) === null ? `sin-localizador-${i}` : JSON.stringify([sourceKey(source), source.component ?? '']);
    groups.set(key, [...(groups.get(key) ?? []), source]);
  });
  return [...groups.entries()].map(([key, sources]) => {
    const source = sources[0], identity = sourceKey(source);
    const sameIdentity = identity === null ? [] : assigned.filter(s => sourceKey(s) === identity);
    const allocations = sameIdentity.filter(s => !source.component || !s.component || s.component === source.component);
    const total = sourceTotal(sources), allocated = allocations.length ? sourceTotal(allocations) : 0;
    const ambiguousComponent = [...groups.values()].filter(g => sourceKey(g[0]) === identity).length > 1
      && sameIdentity.some(s => !s.component);
    const unknownIdentity = identity === null || ambiguousComponent || assigned.some(s => sourceKey(s) === null && costProvider(s) === costProvider(source));
    return { key, source, total, allocated: unknownIdentity ? null : allocated,
      residual: unknownIdentity || total === null || allocated === null ? null : r2(total - allocated) };
  }).filter(r => !provider || costProvider(r.source) === provider);
}

export function simulatorContractIndices(ds: Dataset, indices: number[], selection: ContractSelection = {}): number[] {
  return indices.filter(index => matchesProduct(ds.grupos[ds.contratos[index].grupo].nombre, selection));
}
/** Usa resultados del dataset completo: iE/cE mantienen el riesgo de bajas canónico. */
export function simulatorSelectionTotals(ds: Dataset, res: Resultado, indices: number[]) {
  return indices.reduce((s, index) => {
    const k = ds.contratos[index], x = res.con[index];
    return { i0: s.i0 + k.ingreso, c0: s.c0 + k.coste, i1: s.i1 + x.iE, c1: s.c1 + x.cE, dI: s.dI + x.dI, n: s.n + 1 };
  }, { i0: 0, c0: 0, i1: 0, c1: 0, dI: 0, n: 0 });
}
