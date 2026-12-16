import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allocateByCurrentIncome, buildPlan } from '../lib/rentabilidad/documentary-xfera-familia';

type Row = Record<string, any>;
const DECLARATION = 'declaracion:victor:2026-11:xfera-familia:CC260000006034';
const PROVIDER = 'Xfera, Yoigo y Xtra pagados por Vola';
const CODES = ['5363', '5368', '5407', '5497', '5499', '5881'];
function contract(contractCode: string): Row {
  return { contractCode, codigoContratoIsp: contractCode, clientCode: contractCode === '5363' ? '13' : '2587',
    product: 'Cablemóvil/Xfera', provider: 'Cablemóvil', active: true, income: 0, rawIncome: 0,
    contractedIncome: 0, rawContractedIncome: 0, cost: 0, estimatedCost: 0, costSources: [] };
}
function fixture(): Row {
  return { period: '2026-11', contracts: ['5363', '5497', '5499', '5881'].map(contract),
    products: [{ product: 'Cablemóvil/Xfera', sources: [
      { source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: PROVIDER, payer: 'Vola', status: 'ESTIMADO', amount: 293 },
      { source: 'estimacion:2026-11:xfera:referencia', provider: 'Xfera', payer: 'IO', status: 'ESTIMADO', amount: 1788 },
      { source: 'factura:10aa06e0-9d97-455c-883e-7e946e150b06:linea:0', status: 'REAL', amount: 406.53 },
      { source: 'factura:990b8736-ffd5-45e7-84a7-d9e10bb8f01f:linea:0', status: 'REAL', amount: 80.88 },
    ] }], invoiceEvidence: [] };
}
function freeze(value: any): any {
  if (value !== null && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }
let tests = 0;
function test(name: string, fn: () => void): void { fn(); tests++; console.log(`OK ${name}`); }

test('pureza, inmutabilidad profunda y declaración sin factura inventada', () => {
  const report = freeze(fixture()), before = JSON.stringify(report), plan = buildPlan(report);
  assert.equal(JSON.stringify(report), before);
  assert.deepEqual(buildPlan(report), plan);
  assert.equal(plan.id, 'xfera-familia');
  assert.equal(plan.pools.length, 1);
  const pool = plan.pools[0];
  assert.equal(pool.amountCents, 15940);
  assert.equal(pool.status, 'ESTIMADO');
  assert.equal(pool.source, DECLARATION);
  assert.equal(pool.sourceId, undefined);
  assert.equal(pool.invoiceNumber, undefined);
  assert.equal(pool.sourceMonth, '2026-09');
  assert.deepEqual(pool.replaceSourceKeys, []);
  assert.equal(pool.replaceProviderOnContractCodes, undefined);
  assert(plan.pending.some(line => line.startsWith('PARTITION_REQUIRED:')));
  assert(plan.notes.some(line => line.includes('no encontrada')));
  assert(plan.notes.some(line => line.includes('3948c')));
  pool.allocations[0].amountCents = 1;
  assert.equal(JSON.stringify(report), before);
  assert.equal(buildPlan(report).pools[0].amountCents, 15940);
});

test('costes directos exactos; ausentes 5368/5407 a estructura sin contratos nuevos', () => {
  const report = fixture(), plan = buildPlan(report), pool = plan.pools[0];
  assert.deepEqual(pool.allocations, [
    { contractCode: '5363', amountCents: 2478 },
    { structureLabel: 'familia', amountCents: 3305 },
    { structureLabel: 'a cuenta', amountCents: 2478 },
    { contractCode: '5497', amountCents: 3305 },
    { contractCode: '5499', amountCents: 2727 },
    { contractCode: '5881', amountCents: 1647 },
  ]);
  assert.equal(pool.allocations.reduce((sum, row) => sum + row.amountCents, 0), pool.amountCents);
  assert.equal(report.contracts.length, 4);
  assert(!pool.allocations.some(row => ['2038', '2815', '3208', '3862'].includes(row.contractCode ?? '')));
  assert(!pool.allocations.some(row => row.amountCents === 6647));
});

test('si 5368/5407 existen sólo se usan sus códigos exactos del censo', () => {
  const report = fixture(); report.contracts.push(contract('5368'), contract('5407'));
  const pool = buildPlan(report).pools[0];
  assert.equal(pool.allocations.filter(row => row.contractCode).length, 6);
  assert.equal(pool.allocations.filter(row => row.structureLabel).length, 0);
});

test('falta de contrato obligatorio, cliente contradictorio y ausencia de fuzzy fallan cerrados', () => {
  for (const mutate of [
    (r: Row) => { r.contracts = r.contracts.filter((x: Row) => x.contractCode !== '5497'); },
    (r: Row) => { r.contracts.find((x: Row) => x.contractCode === '5497').clientCode = '999'; },
    (r: Row) => { const row = r.contracts.find((x: Row) => x.contractCode === '5497'); row.contractCode = ' 5497'; delete row.codigoContratoIsp; },
    (r: Row) => { r.contracts[0].active = false; },
    (r: Row) => { r.contracts[0].provider = 'Xfera'; },
    (r: Row) => { r.contracts[0].accountLabel = 'familia'; },
  ]) {
    const report = fixture(); mutate(report); const plan = buildPlan(report);
    assert.equal(plan.pools.length, 0); assert(plan.pending.length > 0);
  }
});

test('duplicados, alias contradictorios y censo espejo contradictorio rechazados', () => {
  let report = fixture(); report.contracts.push(clone(report.contracts[0]));
  assert.throws(() => buildPlan(report), /DUPLICATE_CONTRACT/);
  report = fixture(); report.contracts[0].codigoContratoIsp = '5499';
  assert.throws(() => buildPlan(report), /INVALID_CONTRACT_CODE/);
  report = fixture(); report.clients = [{ clientCode: '13', contracts: [clone(report.contracts[0])] }];
  assert.doesNotThrow(() => buildPlan(report));
  report.clients[0].contracts[0].provider = 'Otro';
  assert.throws(() => buildPlan(report), /CONTRADICTORY_CENSUS/);
  assert.throws(() => buildPlan({ period: '2026-11', products: [] }), /MONTHLY_CENSUS_REQUIRED/);
});

test('sustitución pendiente concreta, nunca proveedor wildcard ni borrar 293 EUR completos', () => {
  const report = fixture(), before = clone(report);
  let plan = buildPlan(report);
  assert(plan.pending.join(' ').includes('amountCents=29300'));
  assert(plan.pending.join(' ').includes('15940c'));
  assert.deepEqual(report, before);
  report.products[0].sources[0].amount = 159.40;
  plan = buildPlan(report);
  assert(plan.pending.some(line => line.startsWith('EXACT_REPLACEMENT_REQUIRED:')));
  assert.deepEqual(plan.pools[0].replaceSourceKeys, []);
  report.products[0].sources[0].amount = -293;
  assert(buildPlan(report).pending.some(line => line.startsWith('EXACT_REPLACEMENT_REQUIRED:')));
  report.products[0].sources.push({ source: DECLARATION, status: 'ESTIMADO', amount: 159.4 });
  assert.equal(buildPlan(report).pools.length, 0);
  assert(buildPlan(report).pending.some(line => line.startsWith('DECLARATION_ALREADY_PRESENT:')));
});

test('documentos septiembre nunca se duplican como REAL en noviembre', () => {
  for (const docs of [[], [{ number: 'CC260000006034 ', id: 'wrong' }],
    [{ number: 'CC260000006034', id: 'historic', date: '2026-09-01', base: 2000 }]]) {
    const report = fixture(); report.invoiceEvidence = docs;
    const plan = buildPlan(freeze(report)), pool = plan.pools[0];
    assert.equal(pool.status, 'ESTIMADO'); assert.equal(pool.sourceId, undefined);
    assert.equal(pool.invoiceNumber, undefined); assert(!pool.source.startsWith('factura:'));
    assert.equal(plan.notes.some(line => line.includes('presente en los documentos')), docs.some(d => d.number === 'CC260000006034'));
  }
});

test('otro mes noop, mes inválido o contradictorio falla', () => {
  for (const period of ['2026-09', '2026-12', '2025-11']) {
    const report = freeze({ period }); const plan = buildPlan(report);
    assert.deepEqual(plan.pools, []); assert.deepEqual(plan.pending, []); assert.equal(plan.month, period);
  }
  for (const period of ['', '2026-13', '2026-1', undefined]) assert.throws(() => buildPlan({ period }), /INVALID_MONTH/);
  assert.throws(() => buildPlan({ ...fixture(), month: '2026-10' }), /CONTRADICTORY_MONTH/);
});

const weight = (code: string, income: number | null, extras: Row = {}): Row => ({
  contractCode: code, active: true, rawContractedIncome: income, income: 999999, forecastIncome: 999999, ...extras,
});
test('largest remainder exacto y desempate estable por código, incluido signo negativo', () => {
  const rows = freeze([weight('30', 1), weight('10', 1), weight('20', 1)]);
  assert.deepEqual(allocateByCurrentIncome(2, rows), [
    { contractCode: '10', amountCents: 1 }, { contractCode: '20', amountCents: 1 }, { contractCode: '30', amountCents: 0 },
  ]);
  assert.deepEqual(allocateByCurrentIncome(-2, rows), [
    { contractCode: '10', amountCents: -1 }, { contractCode: '20', amountCents: -1 }, { contractCode: '30', amountCents: 0 },
  ]);
  assert.deepEqual(allocateByCurrentIncome(2, [...rows].reverse()), allocateByCurrentIncome(2, rows));
});

test('pesos sólo ingreso vigente positivo, sin sustitución por facturado/previsión', () => {
  const rows = [weight('1', -9), weight('2', 0), weight('3', null), weight('4', 7, { active: false }),
    weight('5', 8, { contractedIncomePending: true }), weight('6', 0.01), weight('7', 0.02)];
  assert.deepEqual(allocateByCurrentIncome(7, rows), [{ contractCode: '6', amountCents: 2 }, { contractCode: '7', amountCents: 5 }]);
  assert.throws(() => allocateByCurrentIncome(1, [weight('1', 0)]), /NO_POSITIVE_CURRENT_INCOME/);
  assert.throws(() => allocateByCurrentIncome(1, [weight('1', null, { contractedIncome: 10 })]), /NO_POSITIVE_CURRENT_INCOME/);
  assert.deepEqual(allocateByCurrentIncome(1, [{ contractCode: '1', active: true, contractedIncome: 0.001 }]), [{ contractCode: '1', amountCents: 1 }]);
});

test('conservación exacta céntimos, decimales, exponente y límites de enteros seguros', () => {
  const rows = freeze([weight('5497', 0.0003), weight('5499', 13.7603), weight('5881', 1e-7)]);
  for (const cents of [-15940, -101, -1, 0, 1, 101, 15940, Number.MAX_SAFE_INTEGER]) {
    const result = allocateByCurrentIncome(cents, rows);
    assert.equal(result.reduce((sum, row) => sum + BigInt(row.amountCents), BigInt(0)), BigInt(cents));
    assert(result.every(row => Number.isSafeInteger(row.amountCents)));
  }
  for (const cents of [NaN, Infinity, 0.1, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => allocateByCurrentIncome(cents, rows), /INVALID_CENTS/);
  assert.throws(() => allocateByCurrentIncome(1, [weight('1', NaN)]), /INVALID_CURRENT_INCOME/);
  assert.throws(() => allocateByCurrentIncome(1, [weight('1', 1), weight('1', 2)]), /DUPLICATE_CONTRACT/);
});

// Explicit opt-in local read only. Only this item's monthly census/pool/documents are selected.
if (process.argv.includes('--capture')) {
  test('captura readonly noviembre: cuatro contratos y dos destinos estructura', () => {
    const capture = JSON.parse(readFileSync('/home/ubuntu/rentabilidad-20261124/privado/20261216-stage-classification-motor-inputs.json', 'utf8'));
    const base = capture.bases.find((row: Row) => row.period === '2026-11');
    const report = { period: base.period,
      contracts: base.clients.flatMap((client: Row) => client.contracts.filter((row: Row) => CODES.includes(row.contractCode))),
      products: base.products.filter((row: Row) => row.product === 'Cablemóvil/Xfera'),
      invoiceEvidence: capture.nativeSourceData.invoiceEvidence.filter((row: Row) => row.number === 'CC260000006034'),
    };
    const before = JSON.stringify(report), plan = buildPlan(freeze(report));
    assert.equal(JSON.stringify(report), before); assert.equal(plan.pools.length, 1);
    assert.equal(plan.pools[0].amountCents, 15940);
    assert.deepEqual(report.contracts.map((row: Row) => row.contractCode).sort(), ['5363', '5497', '5499', '5881']);
    assert.equal(plan.pools[0].allocations.filter(row => row.structureLabel).length, 2);
    assert.equal(report.invoiceEvidence.length, 0);
    assert(plan.pending.some(line => line.startsWith('PARTITION_REQUIRED:')));
  });
}
console.log(`PASS documentary-xfera-familia: ${tests} pruebas`);
