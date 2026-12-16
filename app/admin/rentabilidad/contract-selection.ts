import { rowTotals, type RowTotals } from './io-model';
import { array, noKnownCost, numeric, type Mode, type Report, type Row } from './view-model';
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
/** UI monthly known subtotal, not a replacement for strict canonical sumNullable. */
export function sumKnownAmounts(values: (number | null)[]): number | null {
  const known = values.filter((v): v is number => v !== null && Number.isFinite(v));
  return known.length ? r2(known.reduce((s, v) => s + v, 0)) : null;
}
/** Monthly cost/knownCost is the real fragment; estimates are added exactly once.
 * Native annual cost is already total and must keep its existing projection. */
function knownRowAmounts(row: Row) {
  const income = numeric(row.income) ?? numeric(row.knownIncome);
  const costReal = numeric(row.rawCost) ?? numeric(row.costReal) ?? numeric(row.cost) ?? numeric(row.knownCost);
  const estimate = numeric(row.rawEstimatedCost) ?? numeric(row.estimatedCost);
  return { income, costReal, estimate };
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

export type RedCostBasis = 'ALLOCATED' | 'VALIDATED_ZERO' | 'NO_MATRIX' | 'PENDING';
const nativeAmounts = (contract: Row) => contract.financialProjection === 'NATIVE_INVOICE_LEDGER_ONCE';
const finiteComponent = (source: Row) => typeof source.component === 'string' && !!source.component.trim() && numeric(source.amount) !== null;
/** Optional public metadata is authoritative. No tariff catalogue or new allocation here. */
export function redCostBasis(contract: Row, mode: Mode): RedCostBasis | null {
  if (mode !== 'real' || contract.product !== 'Red propia') return null;
  // PR25 can assign a documentary provider outside the native Red matrix (4744).
  // That exact real source supersedes only the earlier PENDING presentation flag;
  // no bare zero, partial/estimated cost or NO_MATRIX is accredited here.
  if (!nativeAmounts(contract) && contract.redCostBasis === 'PENDING'
    && contract.costPending !== true && contract.pendingCost !== true && contract.pendingProvider !== true) {
    const t = rowTotals(contract, mode), sources = array(contract.costSources);
    if (t.costReal !== null && t.costReal !== 0 && t.cost === t.costReal && t.costEst === 0 && t.margin !== null
      && sources.some(s => s.reconciliation === true && s.status === 'REAL')
      && sources.every(s => s.status === 'REAL' && numeric(s.amount) !== null)
      && r2(sources.reduce((sum, s) => sum + s.amount, 0)) === r2(t.costReal)) return 'ALLOCATED';
  }
  if (['ALLOCATED', 'VALIDATED_ZERO', 'NO_MATRIX', 'PENDING'].includes(contract.redCostBasis)) return contract.redCostBasis;
  const t = rowTotals(contract, mode);
  if (nativeAmounts(contract)) return t.cost !== null && t.margin !== null ? 'ALLOCATED' : 'PENDING';
  if (t.cost === null || noKnownCost(contract)) return 'PENDING';
  // A bare legacy zero does not prove a matrix or a validated zero.
  return t.cost !== 0 || array(contract.costSources).some(finiteComponent) ? 'ALLOCATED' : 'PENDING';
}
/** Public text supplied by effective metadata; never inferred from a tariff or used in totals. */
export function redCostNote(contract: Row & { redCostNote?: string }, mode: Mode): string | null {
  if (mode !== 'real' || contract.product !== 'Red propia' || typeof contract.redCostNote !== 'string') return null;
  return contract.redCostNote.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ' ').replace(/\s+/g, ' ').trim() || null;
}
export type ContractPresentation = RowTotals & {
  costBasis: RedCostBasis | null; displayedCost: number | null; marginBasis: number | null; noIncome: boolean; redCostNote: string | null;
};
/** Keep monthly/native cents and canonical margins; only the accredited-zero exception supplies a zero. */
export function contractPresentation(contract: Row, mode: Mode): ContractPresentation {
  const native = rowTotals(contract, mode);
  const accountZero = mode === 'real' && contract.accountIncomeDeclaration?.displayIncome === 0 && native.income !== null && r2(native.income) === 0;
  const t = accountZero ? { ...native, income: 0, marginPct: null } : native;
  const accountPending = mode === 'real' && contract.accountCostBasis?.status === 'PENDING_NO_DOCUMENTARY_SOURCE';
  const costBasis = accountPending ? 'PENDING' : redCostBasis(contract, mode), note = redCostNote(contract, mode);
  const basis = mode === 'real' && !nativeAmounts(contract) ? numeric(contract.rawIncome) ?? t.income : numeric(contract.marginIncome) ?? t.income;
  const noIncome = accountZero || costBasis !== null && t.income === 0;
  if (costBasis === 'VALIDATED_ZERO') {
    const margin = nativeAmounts(contract) ? t.margin ?? t.income : basis === null ? null : r2(basis);
    return { ...t, cost: 0, costReal: 0, costEst: 0, estimated: false, margin,
      marginPct: noIncome || basis === null || basis === 0 ? null : nativeAmounts(contract) ? t.marginPct : 100,
      costBasis, displayedCost: 0, marginBasis: basis, noIncome, redCostNote: note };
  }
  const unresolved = costBasis === 'NO_MATRIX' || costBasis === 'PENDING';
  const displayedCost = costBasis === 'NO_MATRIX' || costBasis === 'PENDING' && t.cost === 0
    || mode === 'real' && !nativeAmounts(contract) && t.cost === 0 && noKnownCost(contract) ? null : t.cost;
  return { ...t, margin: unresolved ? null : t.margin, marginPct: unresolved || noIncome ? null : t.marginPct,
    costBasis, displayedCost, marginBasis: unresolved ? null : basis, noIncome, redCostNote: note };
}
export type SelectionPresentation = RowTotals & {
  missingMatrix: number; pendingCosts: number; incomePending: number; knownContracts: number; noIncome: boolean; marginBasis: number | null;
  knownIncome: number | null; knownCost: number | null;
};
/** Monthly presentation only: known income/cost and accredited margin are different scopes.
 * Child metrics, canonical sums, and the native annual projection remain unchanged. */
export function selectionPresentation(contracts: Row[], mode: Mode): SelectionPresentation {
  const legacy = selectionTotals(contracts, mode);
  // A provider's principal already consumes the budget once. Its explicit
  // provenance contributes income to this subtotal, not another cost allocation.
  // Keep child pending/matrix state and every canonical metric unchanged.
  const covered = contracts.map(k => mode === 'real' && rowTotals(k, mode).cost === 0
    && contracts.some(main => String(main.contractCode) !== String(k.contractCode)
      && array(main.costSources).some(s => s.reconciliation === true && s.status === 'REAL'
        && [...array(s.provenance), ...array(s.shares)].some(p => String(p.contractCode) === String(main.contractCode)
          && Array.isArray(p.provenanceContractCodes) && p.provenanceContractCodes.includes(String(k.contractCode))))));
  const rows = contracts.map((k, i) => {
    const t = contractPresentation(k, mode);
    if (!covered[i] || t.cost !== 0 || t.costEst !== 0) return t;
    const basis = numeric(k.rawIncome) ?? t.income;
    return { ...t, marginBasis: basis, margin: basis === null ? null : r2(basis) };
  });
  const missingMatrix = rows.filter(t => t.costBasis === 'NO_MATRIX').length;
  const pendingCosts = rows.filter(t => t.costBasis === 'PENDING').length;
  const included = rows.filter((t, i) => t.costBasis !== 'NO_MATRIX' && t.costBasis !== 'PENDING'
    || covered[i] && t.cost === 0 && t.costEst === 0);
  const hasRed = rows.some(t => t.costBasis !== null);
  // Do not round raw denominator fragments before summing; annual rows use their native base.
  const basis = !included.length ? 0 : included.some(t => t.marginBasis === null) ? null : included.reduce((s, t) => s + t.marginBasis!, 0);
  const margin = included.length ? sumNullable(included.map(t => t.margin)) : missingMatrix ? 0 : null;
  const includedIncome = sumNullable(included.map(t => t.income));
  const noIncome = hasRed && legacy.income === 0;
  const historical = { ...legacy,
    ...(hasRed ? { cost: sumNullable(rows.map(t => t.cost)), costReal: sumNullable(rows.map(t => t.costReal)),
      costEst: r2(rows.reduce((s, t) => s + t.costEst, 0)), estimated: rows.some(t => t.estimated || t.costEst !== 0),
      margin, marginPct: noIncome || includedIncome === 0 || margin === null || !basis ? null : r2(100 * margin / basis) } : {}),
    missingMatrix, pendingCosts, incomePending: 0, knownContracts: included.length, noIncome, marginBasis: basis,
    knownIncome: legacy.income, knownCost: legacy.costReal };
  // PR25e is monthly only. Do not reinterpret signed or native annual metrics.
  if (mode !== 'real' || contracts.some(nativeAmounts)) return historical;
  const amounts = contracts.map(knownRowAmounts);
  const income = sumKnownAmounts(amounts.map(t => t.income));
  const costReal = sumKnownAmounts(amounts.map(t => t.costReal));
  const costEst = r2(amounts.reduce((s, t) => s + (t.estimate ?? 0), 0));
  const cost = sumKnownAmounts(amounts.map(t => t.costReal === null && !t.estimate ? null : (t.costReal ?? 0) + (t.estimate ?? 0)));
  const unknownIncome = contracts.map((k, i) => k.incomePending === true || rows[i].income === null);
  const pending = rows.map((t, i) => t.costBasis !== 'NO_MATRIX' && (t.costBasis === 'PENDING'
    || t.cost === null || t.costBasis === null && (contracts[i].costPending === true || contracts[i].pendingCost === true || noKnownCost(contracts[i]))));
  const eligible = rows.filter((t, i) => !unknownIncome[i] && t.margin !== null && t.marginBasis !== null
    && (t.costBasis !== 'NO_MATRIX' && t.costBasis !== 'PENDING' || covered[i] && t.cost === 0 && t.costEst === 0));
  // Legacy costPending may coexist with an accredited (real + estimated) margin.
  // Keep the warning, but only missing canonical metrics / Red basis exclude it.
  // Sum canonical margins, never total known income minus total known cost.
  // Keep raw denominator precision and the PR23 all-NO_MATRIX empty-margin convention.
  const marginBasis = eligible.reduce((s, t) => s + t.marginBasis!, 0);
  const partialMargin = eligible.length ? sumNullable(eligible.map(t => t.margin)) : missingMatrix ? 0 : null;
  const noMonthlyIncome = hasRed && income === 0;
  return { income, knownIncome: income, cost, costReal, knownCost: costReal, costEst,
    margin: partialMargin, marginBasis,
    marginPct: noMonthlyIncome || partialMargin === null || !marginBasis ? null : r2(100 * partialMargin / marginBasis),
    quality: costReal !== null && cost !== null && cost > 0 ? r2(100 * costReal / cost) : null,
    estimated: rows.some(t => t.estimated) || amounts.some(t => t.estimate !== null && t.estimate !== 0),
    missingMatrix, pendingCosts: pending.filter(Boolean).length, incomePending: unknownIncome.filter(Boolean).length,
    knownContracts: eligible.length, noIncome: noMonthlyIncome };
}
/** An unfiltered client keeps its aggregate (including non-contractual income).
 * Only when absent do current contracts supply known fragments. Margin always uses accreditation. */
export function clientPresentation(client: Row, mode: Mode): SelectionPresentation {
  const contracts = array(client.contracts), selection = selectionPresentation(contracts, mode);
  if (mode !== 'real' || contracts.some(nativeAmounts)) return { ...selection, ...rowTotals(client, mode) };
  const amounts = knownRowAmounts(client);
  const income = amounts.income ?? selection.income;
  const costReal = amounts.costReal ?? selection.costReal;
  const costEst = r2(amounts.estimate ?? selection.costEst);
  const cost = costReal === null && costEst === 0 ? null : r2((costReal ?? 0) + costEst);
  return { ...selection, income, knownIncome: income, cost, costReal, knownCost: costReal, costEst,
    quality: costReal !== null && cost !== null && cost > 0 ? r2(100 * costReal / cost) : null,
    estimated: selection.estimated || costEst !== 0,
    incomePending: Math.max(selection.incomePending, client.incomePending === true || numeric(client.income) === null && income === null ? 1 : 0),
    noIncome: contracts.some(k => k.product === 'Red propia') && income === 0 };
}
/** Mb belongs to an access contract, not a service's reused speed field. Metadata supports future tariffs. */
export function contractMbps(contract: Row): number | null {
  const speed = numeric(contract.speedMbps);
  if (contract.product !== 'Red propia') return speed;
  if (typeof contract.redAccess === 'boolean') return contract.redAccess ? speed : null;
  if (/hotspot|wifi4eu|mantenim|servidor|server|servvarios|pbx|pool/i.test(String(contract.tariff ?? ''))) return null;
  // Older access DTOs had only speedMbps; explicit redAccess supersedes that legacy field.
  return speed;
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
