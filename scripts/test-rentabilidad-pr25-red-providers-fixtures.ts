import type { Report, Row } from '../app/admin/rentabilidad/view-model';
import type { PublishedPeriodModel, PublishedContract, PublishedMonthAmounts } from '../app/admin/rentabilidad/published-period-model';
export const component = (code: string, amount: number | null, extra: Row = {}): Row => ({ component: code, provider: code === 'COGENT' ? 'Cogent' : code === 'TEMPLUS' ? 'Templus' : code, amount, status: 'REAL', source: `factura:SYNTHETIC-${code}`, ...extra });
export const contract = (code: string, income: number | null, cost: number | null, extra: Row = {}): Row => ({
  contractCode: code, clientCode: 'SYNTHETIC-A', product: 'Red propia', tariff: `Tarifa ${code}`, income, rawIncome: income, cost, rawCost: cost,
  estimatedCost: 0, contractedIncome: 99.99, redCostBasis: 'ALLOCATED', costSources: [component('XOC', cost)], ...extra,
});
export function report(contracts: Row[] = [
  contract('low', 100, 120, { costSources: [component('XOC', 30), component('COGENT', 80), component('RIPE', 10)] }),
  contract('high', 100, 40, { costSources: [component('XOC', 10), component('COGENT', 30)] }),
  contract('no-income', 0, 15, { costSources: [component('XOC', 15)] }),
]): Report {
  return { period: '2026-11', mode: 'real', products: [{ product: 'Red propia', cost: 9999, income: 9999, sources: [] }],
    clients: [{ clientCode: 'SYNTHETIC-A', clientName: 'Cliente sintético A', income: 9999, cost: 9999, contracts }],
    monthly: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], notices: [], snapshots: [] };
}
export function annualModel(): PublishedPeriodModel {
  const tuples: PublishedMonthAmounts[] = [['2026-01', 100, 70, 0, 70, 30, 100, false], ['2026-02', 200, 150, 0, 150, 50, 200, false]];
  const k: PublishedContract = { contractCode: 'same', product: 'Red propia', monthly: tuples, details: [[0, [[0, 20], [1, 50]]], [1, [[0, 30], [1, 120]]]],
    income: 99999, costReal: 99999, costEstimated: 0, cost: 99999, margin: 99999, marginIncome: 99999, marginPct: 99999, pending: false,
    estimated: false, accountMonths: null, licenseMonths: null, proportionalCost: false, costInDraxtonGroup: false };
  return { version: 'published-period-20261207-v2', year: '2026', from: '2026-01', through: '2026-02', months: ['2026-01', '2026-02'], excludedOpenMonths: [],
    evidence: { sources: [{ component: 'XOC', provider: 'XOC', status: 'REAL', sourceId: 'factura:SYNTHETIC-XOC' }, { component: 'COGENT', provider: 'Cogent', status: 'REAL', sourceId: 'factura:SYNTHETIC-COGENT' }],
      terms: [{ tariff: 'Tarifa enero', provider: 'No clasificar proveedor contrato', speedMbps: 10, contractedIncome: 70 }, { tariff: 'Tarifa febrero', provider: 'No clasificar proveedor contrato', speedMbps: 20, contractedIncome: 80 }] },
    clients: [{ clientCode: 'SYNTHETIC-A', clientName: 'Cliente sintético A', contractCount: 1, monthly: tuples, contracts: [k], income: 99999, costReal: 99999, costEstimated: 0, cost: 99999, margin: 99999, marginIncome: 99999, marginPct: 99999, estimated: false, pending: false }],
    products: [], monthly: [], zoom: [], summary: {} as any, draxton: {} as any };
}
export function freeze<T>(value: T): T { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
