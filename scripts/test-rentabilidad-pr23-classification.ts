import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { RED_NETWORK_GROUPS, redNetworkGroup, redNetworkGroupOptions } from '../lib/rentabilidad/red-network-classification';
import { categoryOptions, productCategory, matchesProduct, visibleContracts, selectionTotals } from '../app/admin/rentabilidad/contract-selection';
import { rowTotals } from '../app/admin/rentabilidad/io-model';

const matrix = (group: string, inOwnNetwork = true) => ({ group, inOwnNetwork });
test('Red propia es navegación adicional, no reemplaza INTERNET ni admite proveedores por semejanza', () => {
  assert.equal(productCategory('Red propia'), 'INTERNET');
  assert.deepEqual(categoryOptions(['Red propia', 'Adamo', 'Zoom']), ['COMUNICACIONES UNIFICADAS', 'INTERNET', 'Red propia']);
  assert(matchesProduct('Red propia', { category: 'Red propia' }));
  assert(!matchesProduct('Adamo', { category: 'Red propia' }));
  assert(!matchesProduct('Comunicaciones unificadas', { category: 'Red propia' }));
  const rows = [{ product: 'Adamo' }, { product: 'Red propia' }, { product: 'Comunicaciones unificadas', tariff: 'TERMINAL IP DECT.' }];
  assert.deepEqual(visibleContracts(rows, { category: 'Red propia' }).map(r => r.index), [1]);
  assert.deepEqual(visibleContracts(rows, { category: 'INTERNET' }).map(r => r.index), [0, 1]);
});

test('grupos provienen de matriz vigente; aliases legacy precisos y sin reclasificar DECT ni desconocidos', () => {
  for (const tariff of ['PERDIU 1', 'Perdiu 2', 'PERDIU 6', 'VOLIBRI 10', 'VOLIBRI 20', 'VOLIBRI COMUNITATS'])
    assert.equal(redNetworkGroup(tariff, matrix('Acceso a Internet')), 'Acceso radio residencial');
  for (const tariff of ['TRENCALÒS 12', 'TRENCALOS 24', 'TRENCALOS 30', 'TRENCALOS 80', 'PINGÜÍ DEDICADA 4'])
    assert.equal(redNetworkGroup(tariff, matrix('Acceso a Internet')), 'Acceso dedicado empresa');
  assert.equal(redNetworkGroup('IP FIJA', matrix('Servicios IP')), 'Direccionamiento IP');
  assert.equal(redNetworkGroup('POOL IP /24', matrix('Servicios IP')), 'Direccionamiento IP');
  assert.equal(redNetworkGroup('PBX', matrix('Comunicaciones unificadas')), 'Telefonía IP');
  assert.equal(redNetworkGroup('EXTENSIÓN IP', matrix('Comunicaciones unificadas')), 'Telefonía IP');
  assert.equal(redNetworkGroup('TERMINAL IP DECT.', matrix('Comunicaciones unificadas', false)), null);
  assert.equal(redNetworkGroup('PERDIU 1', null), null);
  assert.equal(redNetworkGroup('PERDIU 999', matrix('Acceso a Internet')), 'Acceso a Internet');
  assert.equal(redNetworkGroup('SERVIDOR VIRTUAL', matrix('Servidores y hosting')), 'Servidores y hosting');
  assert.equal(redNetworkGroup('PERDIU 1', matrix('Grupo explícito futuro')), 'Grupo explícito futuro');
  const raw = matrix('Servicios IP'); const before = JSON.stringify(raw);
  redNetworkGroup('IP FIJA', Object.freeze(raw));
  assert.equal(JSON.stringify(raw), before);
  assert.deepEqual(redNetworkGroupOptions(['Hotspot', 'Otros', null, 'TV online', 'Otros']), [...RED_NETWORK_GROUPS, 'Otros', 'TV online']);
});

const acceptedNovember = process.env.RENTABILIDAD_PR23_ACCEPTED_NOVEMBER;
const acceptedAnnual = process.env.RENTABILIDAD_PR23_ACCEPTED_ANNUAL;
test('corpus PR22 publicado: filtros y subtotales no mutan métricas; margen anual y céntimo abril intactos', {
  skip: !acceptedNovember || !acceptedAnnual,
}, () => {
  const report = JSON.parse(readFileSync(acceptedNovember!, 'utf8'));
  const model = JSON.parse(readFileSync(acceptedAnnual!, 'utf8'));
  const before = JSON.stringify(report), annualBefore = JSON.stringify(model);
  const freeze = (x: any): any => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
  freeze(report); freeze(model);
  const red = report.products.find((p: any) => p.product === 'Red propia');
  assert.equal(rowTotals(red, 'real').income, 7659.89);
  assert.equal(rowTotals(red, 'real').cost, 2987.53);
  assert.equal(rowTotals(red, 'real').margin, 4672.36);
  for (const client of report.clients) {
    const byProduct = visibleContracts(client.contracts, { product: 'Red propia' }).map(r => r.contract);
    const byCategory = visibleContracts(client.contracts, { category: 'Red propia' }).map(r => r.contract);
    assert.deepEqual(byCategory, byProduct);
    assert.deepEqual(selectionTotals(byCategory, 'real'), selectionTotals(byProduct, 'real'));
  }
  const annualRed = model.products.find((p: any) => p.product === 'Red propia');
  assert.equal(annualRed.income, 90650.94); assert.equal(annualRed.cost, 32862.83);
  assert.equal(annualRed.margin, 57788.10); assert.equal(annualRed.marginIncome, 90650.93);
  assert.equal(model.summary.total.income, 1095847.75);
  assert.equal(model.summary.total.margin, 319702.57);
  assert.equal(model.summary.total.afterPersonal, 225238.97);
  assert.equal(model.months.length, 11); assert(!model.months.includes('2026-12'));
  assert.equal(JSON.stringify(report), before); assert.equal(JSON.stringify(model), annualBefore);
});
