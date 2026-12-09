import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRedProviderTable, redProviderCode } from '../app/admin/rentabilidad/red-provider-table';
import { annualModel, component, contract, freeze, report } from './test-rentabilidad-pr25-red-providers-fixtures';

const row = (r: ReturnType<typeof buildRedProviderTable>, code: string) => r.rows.find(p => p.code === code)!;
test('PR25 ingresos y coste total de TODOS los componentes; coste proveedor separado, margen sobre ingreso', () => {
  const dto = freeze(report()), before = JSON.stringify(dto), result = buildRedProviderTable({ report: dto });
  const xoc = row(result, 'XOC'), cogent = row(result, 'COGENT');
  assert.deepEqual([xoc.contractCount, xoc.clientCount, xoc.income, xoc.totalCost, xoc.componentCost, xoc.margin, xoc.marginPct], [3, 1, 200, 175, 55, 25, 12.5]);
  assert.deepEqual([cogent.contractCount, cogent.clientCount, cogent.income, cogent.totalCost, cogent.componentCost, cogent.margin, cogent.marginPct], [2, 1, 200, 160, 110, 40, 20]);
  assert.deepEqual(xoc.contracts.map(k => k.contractCode), ['low', 'high', 'no-income']);
  assert.equal(xoc.contracts[2].margin, -15); assert.equal(xoc.contracts[2].marginPct, null);
  assert.equal(result.duplicateXocCogent, 2); assert.equal(JSON.stringify(dto), before);
});
test('PR25 flags y asignaciones nulas/cero acreditan uso; nunca importe total ni proveedor contrato', () => {
  const dto = report([
    contract('flag-only', 100, 40, { networkTariff: { inOwnNetwork: true, templus: true, xoc: false, cogent: false, ripe: false }, costSources: [] }),
    contract('null-ripe', 100, 40, { costSources: [component('RIPE', null)] }),
    contract('zero-cogent', 100, 40, { costSources: [component('COGENT', 0)] }),
    contract('no-evidence', 100, 40, { provider: 'Templus', tariff: 'VOLIBRI 10', costSources: [] }),
    contract('other', 10000, 100, { product: 'Google Workspace', costSources: [component('TEMPLUS', 100)] }),
  ]);
  const result = buildRedProviderTable({ report: dto });
  assert.equal(row(result, 'TEMPLUS').contractCount, 1); assert.equal(row(result, 'TEMPLUS').componentCost, null);
  assert.equal(row(result, 'RIPE').componentCost, null); assert.equal(row(result, 'RIPE').state, 'PENDIENTE');
  assert.equal(row(result, 'COGENT').componentCost, 0);
  assert.equal(row(result, 'DE-CIX').contractCount, null); assert.equal(row(result, 'DE-CIX').componentCost, null); assert.equal(row(result, 'DE-CIX').state, 'SIN_DATOS');
  assert.equal(redProviderCode({ provider: 'Cogent inventado', amount: 100 }), null);
  assert.equal(redProviderCode({ component: 'XOC', provider: 'Cogent' }), null);
});
test('PR25 faltantes no se transforman en cero; abonos y costes pendientes conservan naturaleza', () => {
  const result = buildRedProviderTable({ report: report([
    contract('null-cost', 100, null), contract('missing-matrix', 100, 0, { redCostBasis: 'NO_MATRIX' }),
    contract('missing-estimate', 100, 0, { rawEstimatedCost: null, estimatedCost: null }),
    contract('credit', -100, -20, { costSources: [component('XOC', -20)] }),
  ]) });
  const xoc = row(result, 'XOC');
  assert.equal(xoc.totalCost, null); assert.equal(xoc.margin, null); assert.equal(xoc.marginPct, null);
  assert.equal(xoc.contracts.find(k => k.contractCode === 'missing-matrix')!.totalCost, null);
  assert.equal(xoc.contracts.find(k => k.contractCode === 'missing-estimate')!.totalCost, null);
  assert.equal(xoc.contracts.find(k => k.contractCode === 'credit')!.margin, -80);
});
test('PR25 rawCost nulo explícito no hereda el coste cero legacy', () => {
  const result = buildRedProviderTable({ report: report([contract('raw-missing', 100, 0, { rawCost: null, costSources: [component('XOC', 0)] })]) });
  assert.equal(row(result, 'XOC').totalCost, null); assert.equal(row(result, 'XOC').margin, null);
});
test('PR25 anual respeta no-uso mensual explícito y mantiene contratos únicos', () => {
  const january = report([contract('same', 100, 70, { networkTariff: { xoc: true }, costSources: [component('XOC', 70)] })]); january.period = '2026-01';
  const february = report([contract('same', 200, 150, { networkTariff: { xoc: false }, costSources: [component('COGENT', 150)] })]); february.period = '2026-02';
  const xoc = row(buildRedProviderTable({ reports: [january, february] }), 'XOC');
  assert.deepEqual([xoc.contractCount, xoc.clientCount, xoc.income, xoc.totalCost, xoc.componentCost], [1, 1, 100, 70, 70]);
});
test('PR25 anual suma tuples mensuales, no métricas agregadas ni cuotas; cuenta contratos/clientes únicos', () => {
  const dto = freeze(annualModel()), before = JSON.stringify(dto), result = buildRedProviderTable({ model: dto });
  const xoc = row(result, 'XOC');
  assert.deepEqual([xoc.contractCount, xoc.clientCount, xoc.income, xoc.totalCost, xoc.componentCost, xoc.margin, xoc.marginPct], [1, 1, 300, 220, 50, 80, 26.67]);
  assert.deepEqual(xoc.contracts[0].terms.map(t => [t.month, t.tariff, t.quota]), [['2026-01', 'Tarifa enero', 70], ['2026-02', 'Tarifa febrero', 80]]);
  assert.equal(result.duplicateXocCogent, 1); assert.equal(JSON.stringify(dto), before);
});
test('PR25 anual de meses publicados usa unión del censo y no multiplica/divide contratos', () => {
  const january = report([contract('same', 100, 70, { costSources: [component('XOC', 20), component('COGENT', 50)] })]); january.period = '2026-01';
  const february = report([contract('same', 200, 150, { costSources: [component('XOC', 30), component('COGENT', 120)] })]); february.period = '2026-02';
  const result = buildRedProviderTable({ reports: freeze([february, january]) });
  assert.deepEqual([row(result, 'XOC').contractCount, row(result, 'XOC').clientCount, row(result, 'XOC').income, row(result, 'XOC').componentCost], [1, 1, 300, 50]);
  assert.equal(result.annual, true);
  assert.throws(() => buildRedProviderTable({ reports: [january, january] }), /MONTH_CENSUS_INVALID/);
});
test('PR25 anual proveedor ausente en otro mes desconocido => componente pendiente, no suma parcial', () => {
  const dto = annualModel(); dto.clients[0].contracts[0].details[1][1] = [[0, 30]];
  const result = buildRedProviderTable({ model: dto });
  assert.equal(row(result, 'COGENT').componentCost, null); assert.equal(row(result, 'COGENT').income, 300); assert.equal(row(result, 'COGENT').state, 'PENDIENTE');
  assert.equal(row(result, 'COGENT').totalCost, 220); assert.equal(row(result, 'COGENT').margin, 80);
});
test('PR25 DE-CIX sólo con evidencia literal; nunca crea componente a partir de coste total', () => {
  const result = buildRedProviderTable({ report: report([contract('literal', 100, 40, { costSources: [{ provider: 'DE-CIX', amount: null, status: 'PENDIENTE' }] })]) });
  const decix = row(result, 'DE-CIX'); assert.equal(decix.contractCount, 1); assert.equal(decix.componentCost, null); assert.equal(decix.state, 'PENDIENTE');
});
test('PR25 sin contrato / puentes se concilian aparte con todo el censo, no cambian coste de contratos', () => {
  const dto = report([contract('own', 100, 20, { costSources: [component('XOC', 20)] }), contract('bridge', 1000, 30, { product: 'Comunicaciones unificadas', costSources: [component('XOC', 30)] })]);
  dto.products[0].sources = [component('XOC', 100), component('RIPE', null)];
  const result = buildRedProviderTable({ report: dto });
  assert.equal(row(result, 'XOC').totalCost, 20); assert.equal(row(result, 'XOC').income, 100);
  assert.equal(result.residuals.find(r => r.provider === 'XOC')!.amount, 50);
  assert.equal(result.residuals.find(r => r.provider === 'RIPE')!.amount, null);
});
test('PR25 evidencia anual inválida falla cerrada, sin convertir referencias rotas en cero', () => {
  const dto = annualModel(); dto.clients[0].contracts[0].details[0][1] = [[999, 10]];
  assert.throws(() => buildRedProviderTable({ model: dto }), /EVIDENCE_INDEX_INVALID/);
});
