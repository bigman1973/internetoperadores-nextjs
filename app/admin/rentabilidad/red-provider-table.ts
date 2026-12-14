import { contractPresentation, sumNullable } from './contract-selection';
import { array, numeric, type Mode, type Report, type Row } from './view-model';
import { redComponent } from '@/lib/rentabilidad/red-componentes';
import { resolvePublishedContractDetails, resolvePublishedProductSources, type PublishedPeriodModel } from './published-period-model';

export const RED_PROVIDERS = [
  { code: 'TEMPLUS', name: 'Templus', flag: 'templus' },
  { code: 'XOC', name: 'XOC', flag: 'xoc' },
  { code: 'COGENT', name: 'Cogent', flag: 'cogent' },
  { code: 'RIPE', name: 'RIPE', flag: 'ripe' },
  { code: 'DE-CIX', name: 'DE-CIX', flag: null },
] as const;
export type RedProviderCode = typeof RED_PROVIDERS[number]['code'];
export type RedProviderInput =
  | { report: Report; mode?: Mode; reports?: never; model?: never }
  | { reports: readonly Report[]; mode?: Mode; report?: never; model?: never }
  | { model: PublishedPeriodModel; mode?: never; report?: never; reports?: never };
export type RedProviderAmounts = { income: number | null; totalCost: number | null; componentCost: number | null; margin: number | null; marginPct: number | null };
export type RedProviderTerms = { month: string; tariff: string | null; quota: number | null };
export type RedProviderContract = RedProviderAmounts & {
  key: string; contractCode: string; clientCode: string; clientName: string;
  terms: RedProviderTerms[]; months: string[]; pending: boolean; estimated: boolean;
};
export type RedProviderRow = RedProviderAmounts & {
  code: RedProviderCode; name: string; contractCount: number | null; clientCount: number | null;
  contracts: RedProviderContract[]; state: 'PUBLICADO' | 'PENDIENTE' | 'SIN_DATOS'; estimated: boolean;
};
export type RedProviderResidual = {
  key: string; month: string; provider: string; amount: number | null; status: string;
};
export type RedProviderTableModel = {
  annual: boolean; period: string; rows: RedProviderRow[]; residuals: RedProviderResidual[];
  unknownUsageContracts: number; duplicateXocCogent: number;
};
type Source = { code: RedProviderCode | null; amount: number | null; status: string; sourceId: string | null; provider: string | null };
type Observation = {
  key: string; contractCode: string; clientCode: string; clientName: string; month: string;
  income: number | null; totalCost: number | null; terms: RedProviderTerms;
  uses: Partial<Record<RedProviderCode, boolean>>; sources: Source[]; pending: boolean; estimated: boolean;
};
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;
const cents = (value: number) => Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100);
const ratio = (margin: number | null, income: number | null) => margin === null || income === null || income === 0 ? null : Math.round(10000 * margin / income) / 100;
function amounts(income: number | null, totalCost: number | null, componentCost: number | null): RedProviderAmounts {
  const margin = income === null || totalCost === null ? null : (cents(income) - cents(totalCost)) / 100;
  return { income, totalCost, componentCost, margin, marginPct: ratio(margin, income) };
}
/** Exact published component/provider identities, including literal DE-CIX evidence.
 * Never use amount, tariff names, source descriptions, defaults or a live matrix. */
export function redProviderCode(source: Row): RedProviderCode | null {
  const known = redComponent({ component: source.component, provider: source.provider });
  if (known) return known;
  const component = text(source.component)?.toUpperCase(), provider = text(source.provider)?.toUpperCase();
  if ([component, provider].some(v => v === 'DE-CIX' || v === 'DECIX')) {
    if (component && !['DE-CIX', 'DECIX'].includes(component) || provider && redComponent(provider)) return null;
    return 'DE-CIX';
  }
  return null;
}
function source(row: Row): Source {
  return { code: redProviderCode(row), amount: numeric(row.amount), status: text(row.status) ?? 'PENDIENTE',
    sourceId: text(row.sourceId ?? row.source), provider: text(row.provider) };
}
/** Public financial sources only; never forward personnel methods or source graphs. */
function financialSources(value: unknown): Source[] {
  return array(value).filter(s => !/^GGCC:/i.test(String(s.source ?? s.sourceId ?? ''))
    && !/personal|n[oó]mina/i.test(String(s.method ?? ''))).map(source);
}
function flags(contract: Row, sources: Source[]): Observation['uses'] {
  const uses: Observation['uses'] = {};
  const matrix = contract.networkTariff;
  for (const provider of RED_PROVIDERS) {
    if (provider.flag && matrix && typeof matrix[provider.flag] === 'boolean') uses[provider.code] = matrix[provider.flag];
    // Even a zero or null assignment is evidence of use. A positive total is not.
    if (sources.some(s => s.code === provider.code)) uses[provider.code] = true;
  }
  return uses;
}
function monthlyObservations(report: Report, mode: Mode): Observation[] {
  return array(report.clients).flatMap((client, ci) => array(client.contracts).filter(k => k.product === 'Red propia').map((k, ki) => {
    const clientCode = text(client.clientCode) ?? `sin-codigo-cliente-${ci}`;
    const contractCode = text(k.contractCode) ?? `sin-codigo-contrato-${ki}`;
    const t = contractPresentation(k, mode), sources = financialSources(k.costSources);
    // The generic legacy formatter defaults missing estimates to zero. Here an
    // explicitly missing published cost/estimate is unknown, not a new zero.
    const native = k.financialProjection === 'NATIVE_INVOICE_LEDGER_ONCE';
    const missingAmount = numeric(k.rawCost ?? k.cost) === null || mode === 'real' && !native
      && (('rawCost' in k && numeric(k.rawCost) === null) || ('rawEstimatedCost' in k && numeric(k.rawEstimatedCost) === null) || ('estimatedCost' in k && numeric(k.estimatedCost) === null));
    const totalCost = missingAmount ? null : t.displayedCost;
    return { key: JSON.stringify([clientCode, contractCode]), contractCode, clientCode, clientName: text(client.clientName) ?? 'Cliente sin nombre',
      month: report.period, income: t.income, totalCost,
      terms: { month: report.period, tariff: text(k.tariff), quota: k.contractedIncomePending === true ? null : numeric(k.rawContractedIncome ?? k.contractedIncome) },
      uses: flags(k, sources), sources, pending: t.costBasis === 'PENDING' || t.costBasis === 'NO_MATRIX' || totalCost === null || t.income === null,
      estimated: t.estimated };
  }));
}
function annualObservations(model: PublishedPeriodModel): Observation[] {
  return model.clients.flatMap(client => client.contracts.filter(k => k.product === 'Red propia').flatMap(k => {
    const details = resolvePublishedContractDetails(model, k);
    return k.monthly.map((m, i) => {
      const d = details[i], sources = d.components.map(source);
      return { key: JSON.stringify([client.clientCode, k.contractCode]), contractCode: k.contractCode, clientCode: client.clientCode, clientName: client.clientName,
        month: m[0], income: m[1], totalCost: k.costInDraxtonGroup ? null : m[4],
        terms: { month: m[0], tariff: d.tariff, quota: d.contractedIncome }, uses: flags({}, sources), sources,
        pending: m[7] || m[1] === null || m[4] === null || k.costInDraxtonGroup,
        estimated: m[3] !== null && m[3] !== 0 };
    });
  }));
}
function componentCost(observations: Observation[], provider: RedProviderCode): number | null {
  const values: (number | null)[] = [];
  for (const row of observations) {
    const sources = row.sources.filter(s => s.code === provider);
    if (sources.length) values.push(sumNullable(sources.map(s => s.amount)));
    // A confirmed non-user month is outside this component's scope. Otherwise
    // absent evidence leaves the annual component incomplete, never zero.
    else if (row.uses[provider] !== false) values.push(null);
  }
  return sumNullable(values);
}
function contractRow(observations: Observation[], provider: RedProviderCode): RedProviderContract {
  const first = observations[0], component = componentCost(observations, provider);
  return { key: first.key, contractCode: first.contractCode, clientCode: first.clientCode, clientName: first.clientName,
    terms: observations.map(o => o.terms), months: observations.map(o => o.month),
    ...amounts(sumNullable(observations.map(o => o.income)), sumNullable(observations.map(o => o.totalCost)), component),
    pending: component === null || observations.some(o => o.pending || o.sources.some(s => s.code === provider && (s.amount === null || !['REAL', 'ESTIMADO'].includes(s.status)))),
    estimated: observations.some(o => o.estimated || o.sources.some(s => s.code === provider && s.status === 'ESTIMADO')) };
}
export function sortRedProviderContracts(rows: readonly RedProviderContract[]): RedProviderContract[] {
  return [...rows].sort((a, b) => a.marginPct === null ? b.marginPct === null ? a.key.localeCompare(b.key) : 1
    : b.marginPct === null ? -1 : a.marginPct - b.marginPct || a.key.localeCompare(b.key));
}
/** Source balances sit OUTSIDE contract numbers. Reconcile against all products,
 * including existing cross-product bridges, without assigning any new cost. */
function residuals(products: { month: string; sources: Source[] }[], assigned: { month: string; sources: Source[] }[]): RedProviderResidual[] {
  const identity = (month: string, s: Source) => s.sourceId === null ? null : JSON.stringify([month, s.code, s.provider, s.status, s.sourceId]);
  const allocations = new Map<string, Source[]>(), unknownScopes = new Set<string>();
  const scope = (month: string, s: Source) => JSON.stringify([month, s.code, s.provider]);
  for (const a of assigned) for (const s of a.sources) {
    const key = identity(a.month, s);
    if (key === null) unknownScopes.add(scope(a.month, s));
    else allocations.set(key, [...(allocations.get(key) ?? []), s]);
  }
  const groups = new Map<string, { month: string; sources: Source[] }>();
  for (const p of products) for (const s of p.sources) {
    const key = identity(p.month, s) ?? `anonymous-${groups.size}`;
    const group = groups.get(key) ?? { month: p.month, sources: [] }; group.sources.push(s); groups.set(key, group);
  }
  return [...groups].flatMap(([key, group]) => {
    const s = group.sources[0], id = identity(group.month, s), total = sumNullable(group.sources.map(s => s.amount));
    const matched = id === null ? [] : allocations.get(id) ?? [];
    const allocated = id === null || unknownScopes.has(scope(group.month, s)) ? null : matched.length ? sumNullable(matched.map(s => s.amount)) : 0;
    const amount = total === null || allocated === null ? null : (cents(total) - cents(allocated)) / 100;
    return amount === 0 ? [] : [{ key, month: group.month, provider: RED_PROVIDERS.find(p => p.code === s.code)?.name ?? 'Proveedor sin identificar', amount, status: s.status }];
  });
}
export function buildRedProviderTable(input: RedProviderInput): RedProviderTableModel {
  const reports = input.model ? [] : input.report ? [input.report] : [...input.reports];
  if (reports.some(r => !/^20\d{2}-(0[1-9]|1[0-2])$/.test(r.period)) || new Set(reports.map(r => r.period)).size !== reports.length
    || new Set(reports.map(r => r.period.slice(0, 4))).size > 1)
    throw Error('RED_PROVIDERS_MONTH_CENSUS_INVALID');
  reports.sort((a, b) => a.period.localeCompare(b.period));
  const annual = !!input.model || !input.report;
  const observations = input.model ? annualObservations(input.model) : reports.flatMap(r => monthlyObservations(r, input.mode ?? r.mode));
  const groups = new Map<string, Observation[]>(), seen = new Set<string>();
  for (const row of observations) {
    const id = JSON.stringify([row.key, row.month]);
    if (seen.has(id)) throw Error('RED_PROVIDERS_CONTRACT_MONTH_DUPLICATE');
    seen.add(id); groups.set(row.key, [...(groups.get(row.key) ?? []), row]);
  }
  const rows = RED_PROVIDERS.map(provider => {
    const cohorts = [...groups.values()].filter(g => g.some(o => o.uses[provider.code] === true));
    // Explicit monthly non-use is outside this provider's scope. Unknown months
    // remain incomplete rather than being silently treated as non-users/zeros.
    const contracts = sortRedProviderContracts(cohorts.map(g => contractRow(g.filter(o => o.uses[provider.code] !== false), provider.code)));
    const confirmed = observations.length > 0 && observations.every(o => typeof o.uses[provider.code] === 'boolean');
    return { code: provider.code, name: provider.name, contracts,
      contractCount: contracts.length || confirmed ? contracts.length : null,
      clientCount: contracts.length || confirmed ? new Set(contracts.map(k => k.clientCode)).size : null,
      ...amounts(sumNullable(contracts.map(k => k.income)), sumNullable(contracts.map(k => k.totalCost)), sumNullable(contracts.map(k => k.componentCost))),
      state: !contracts.length ? 'SIN_DATOS' : contracts.some(k => k.pending) ? 'PENDIENTE' : 'PUBLICADO',
      estimated: contracts.some(k => k.estimated) } as RedProviderRow;
  });
  const products = input.model ? input.model.products.filter(p => p.product === 'Red propia').map(p => resolvePublishedProductSources(input.model!, p))
    .flat().map(s => ({ month: s.month, sources: [source(s)] }))
    : reports.map(r => ({ month: r.period, sources: array(r.products).filter(p => p.product === 'Red propia').flatMap(p => financialSources(p.sources)) }));
  const assigned = input.model ? input.model.clients.flatMap(c => c.contracts.flatMap(k => resolvePublishedContractDetails(input.model!, k).map(d => ({ month: d.month, sources: d.components.map(source) }))))
    : reports.flatMap(r => array(r.clients).flatMap(c => array(c.contracts).map(k => ({ month: r.period, sources: financialSources(k.costSources) }))));
  return { annual, period: input.model ? input.model.year : annual ? reports[0]?.period.slice(0, 4) ?? '' : reports[0]?.period ?? '', rows,
    residuals: residuals(products, assigned), unknownUsageContracts: [...groups.values()].filter(g => g.some(o => RED_PROVIDERS.some(p => p.flag && typeof o.uses[p.code] !== 'boolean'))).length,
    duplicateXocCogent: [...groups.values()].filter(g => g.some(o => o.uses.XOC === true) && g.some(o => o.uses.COGENT === true)).length };
}
