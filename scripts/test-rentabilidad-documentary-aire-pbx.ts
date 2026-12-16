/** Synthetic tests are not receipts. Optional --capture performs item-only readonly checks. */
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  AIRE_PBX_MOVED_CODES,
  AIRE_PBX_NATIVE_GROUPS,
  buildPlan,
} from '../lib/rentabilidad/documentary-aire-pbx';

const PBX_ID = 'fa4911a9-c817-4292-b727-0894797e72f1';
const PBX = `factura:${PBX_ID}:linea:0`;
const X1 = 'factura:10aa06e0-9d97-455c-883e-7e946e150b06:linea:0';
const X2 = 'factura:990b8736-ffd5-45e7-84a7-d9e10bb8f01f:linea:0';
const XE = 'estimacion:2026-11:xfera:referencia';
const AUTO = 'AUTO_LAST_KNOWN_EXTERNAL';
type Row = Record<string, any>;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const contractRows = (report: Row): Row[] => report.clients.flatMap((client: Row) => client.contracts);
const get = (report: Row, code: string): Row => contractRows(report).find(row => row.contractCode === code)!;
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
function source(key: string, amount: number, provider: string, status = 'REAL'): Row {
  return { source: key, amount, provider, status, ...(key.startsWith('factura:') ? { sourceId: key.split(':')[1] } : {}) };
}
function fixture(): Row {
  const native = Object.entries(AIRE_PBX_NATIVE_GROUPS).flatMap(([tariff, codes]) => codes.map(contractCode => ({
    contractCode, tariff, product: 'Aire Networks', provider: 'Aire Networks', income: 10, costSources: [],
  })));
  const moved = AIRE_PBX_MOVED_CODES.map(contractCode => ({
    contractCode, tariff: contractCode === '2755' ? 'CACATUA EMPRESA (Cablemóvil)' : 'CACATUA (Cablemóvil)',
    product: 'Aire Networks', provider: 'Cablemóvil', income: 10, costSources: [],
  }));
  const rows: Row[] = [...native, ...moved, { contractCode: '9000', product: 'Aire Networks', provider: 'Aire Networks', tariff: 'CANARIO 40', income: 1000, costSources: [] },
    { contractCode: '2815', product: 'Cablemóvil/Xfera', provider: 'Cablemóvil', tariff: 'CACATUA (Cablemóvil)', income: 10, costSources: [] },
    { contractCode: '3208', product: 'Cablemóvil/Xfera', provider: 'Cablemóvil', tariff: 'CACATUA + BONO 100MIN MOVIL EUROPA', income: 30, costSources: [] }];
  rows.find(row => row.contractCode === '9000')!.costSources = [source(PBX, 184.03, 'Aire Networks')];
  const specs = [[X1, 406.53, 'XFERA MÓVILES, S.A.U.', 'REAL'], [X2, 80.88, 'XFERA MÓVILES, S.A.U.', 'REAL'], [XE, 1788, 'Xfera', 'ESTIMADO']] as const;
  for (const [key, amount, provider, status] of specs) {
    rows.find(row => row.contractCode === '389')!.costSources.push(source(key, 1, provider, status));
    rows.find(row => row.contractCode === '2815')!.costSources.push(source(key, 10, provider, status));
    rows.find(row => row.contractCode === '3208')!.costSources.push(source(key, Math.round((amount - 11) * 100) / 100, provider, status));
  }
  return {
    period: '2026-11', clients: [{ contracts: rows }],
    products: [
      { product: 'Aire Networks', sources: [source(PBX, 184.03, 'Aire Networks'), source('estimacion:2026-11:aire networks:referencia', 3027.83, 'Aire Networks', 'ESTIMADO')] },
      { product: 'Cablemóvil/Xfera', sources: specs.map(([key, amount, provider, status]) => source(key, amount, provider, status)) },
    ],
    nativeSourceData: { purchaseDescriptors: [{ id: PBX_ID, number: 'FA 2026/0101531', provider: 'Aire Networks', date: '2026-11-05', base: '184.03', detailOrigin: 'ocr_projection' }] },
  };
}

function assertConserved(plan: ReturnType<typeof buildPlan>): void {
  for (const pool of plan.pools) {
    assert.equal(pool.allocations.reduce((sum, row) => sum + row.amountCents, 0), pool.amountCents, pool.key);
    assert.ok(pool.allocations.every(row => Number.isSafeInteger(row.amountCents) && row.amountCents >= 0));
    assert.ok(pool.replaceSourceKeys.length === 1 && !pool.replaceSourceKeys.includes(AUTO));
    assert.equal(pool.replaceProviderOnContractCodes, undefined);
  }
}

test('pure: exact 36+111 census, PBX fixed only, integer largest remainder and input immutability', () => {
  const report = deepFreeze(fixture());
  const before = JSON.stringify(report);
  const plan = buildPlan(report);
  assert.equal(JSON.stringify(report), before);
  assert.equal(plan.id, 'aire-pbx');
  assert.deepEqual(plan.pending, []);
  assert.equal(plan.pools.length, 4);
  assertConserved(plan);
  const pbx = plan.pools[0];
  assert.equal(pbx.source, PBX);
  assert.equal(pbx.sourceId, PBX_ID);
  assert.equal(pbx.invoiceNumber, 'FA 2026/0101531');
  assert.equal(pbx.amountCents, 18403);
  assert.equal(pbx.status, 'REAL');
  assert.equal(pbx.allocations.length, 147);
  assert.ok(!pbx.allocations.some(row => ['9000', '2815', '3208'].includes(row.contractCode!)));
  // Equal weights: independent expected largest-remainder tie in lexical code order.
  const codes = [...AIRE_PBX_MOVED_CODES, ...Object.values(AIRE_PBX_NATIVE_GROUPS).flat()].sort();
  const quotient = Math.floor(18403 / codes.length);
  const remainder = 18403 % codes.length;
  assert.deepEqual(pbx.allocations, codes.map((contractCode, i) => ({ contractCode, amountCents: quotient + (i < remainder ? 1 : 0) })));
});

test('pure: current income weights exclude zero/negative; no forecast or zero-cost invention', () => {
  const report = fixture();
  get(report, '414').income = 0;
  get(report, '3997').income = -10;
  get(report, '4076').income = 20;
  get(report, '414').forecastIncome = 99999;
  get(report, '3997').contractedIncome = 99999;
  const plan = buildPlan(report);
  assertConserved(plan);
  const allocations = plan.pools[0].allocations;
  assert.equal(allocations.length, 145);
  assert.ok(!allocations.some(row => ['414', '3997'].includes(row.contractCode!)));
  const a = allocations.find(row => row.contractCode === '4076')!.amountCents;
  const b = allocations.find(row => row.contractCode === '4251')!.amountCents;
  assert.ok(Math.abs(a - 2 * b) <= 1);
  assert.equal('cost' in plan, false);
  assert.ok(!JSON.stringify(plan).includes('vatBasis'));
});

test('pure: source replay preserves budget/status and only redistributes released moved portions', () => {
  const report = fixture();
  const plan = buildPlan(report);
  const moved = new Set(AIRE_PBX_MOVED_CODES);
  assertConserved(plan);
  for (const key of [X1, X2, XE]) {
    const pool = plan.pools.find(row => row.source === key)!;
    assert.ok(pool.allocations.every(row => !moved.has(row.contractCode!)));
    assert.equal(pool.allocations.find(row => row.contractCode === '2815')!.amountCents, 1025);
    const original = get(report, '3208').costSources.find((row: Row) => row.source === key).amount;
    assert.equal(pool.allocations.find(row => row.contractCode === '3208')!.amountCents, Math.round(original * 100) + 75);
    assert.equal(pool.status, key === XE ? 'ESTIMADO' : 'REAL');
  }
  assert.ok(!plan.pools.some(row => row.source === 'estimacion:2026-11:aire networks:referencia'));
});

test('pure: residual goes to structure when remaining source clients have no positive income', () => {
  const report = fixture();
  get(report, '2815').income = 0;
  get(report, '3208').income = -1;
  const plan = buildPlan(report);
  assertConserved(plan);
  for (const pool of plan.pools.slice(1)) {
    const structure = pool.allocations.filter(row => row.structureLabel);
    assert.equal(structure.length, 1);
    assert.equal(structure[0].amountCents, 100);
    assert.ok(structure[0].structureLabel!.includes(pool.source));
  }
});

test('pure: shared AUTO source is pending with concrete identity, never global/provider deletion', () => {
  const report = fixture();
  get(report, '389').costSources.push(source(AUTO, 0.95, 'Xfera, Yoigo y Xtra pagados por Vola', 'ESTIMADO'));
  get(report, '9000').costSources.push(source(AUTO, 1000, 'Templus (housing)', 'ESTIMADO'));
  const plan = buildPlan(report);
  assertConserved(plan);
  assert.equal(plan.pending.length, 1);
  assert.match(plan.pending[0], /SCOPED_SOURCE_SPLIT_REQUIRED/);
  assert.match(plan.pending[0], /external-proposal:xfera yoigo y xtra pagados por vola:cablemovil xfera:vola:2026-11/);
  assert.match(plan.pending[0], /moved portions=95 cents/);
  assert.ok(!plan.pools.some(row => row.replaceSourceKeys.includes(AUTO)));
});

test('pure: another month/malformed period is nonfinancial no-op', () => {
  for (const period of ['2026-10', '2026-12', '2027-11', '2026-11 ', '2026-11-01', null, 202611]) {
    const report = fixture(); report.period = period;
    const plan = buildPlan(report);
    assert.deepEqual(plan.pools, []);
    assert.match(plan.pending.join(), /OUTSIDE_AUTHORIZED_MONTH/);
  }
});

test('pure: exact code census rejects missing/duplicate/coerced/changed tariff without fuzzy aliases', () => {
  const edits: Array<(report: Row) => void> = [
    report => { get(report, '389').contractCode = ' 389'; },
    report => { get(report, '389').contractCode = 389; },
    report => { report.clients[0].contracts = contractRows(report).filter(row => row.contractCode !== '414'); },
    report => { report.clients[0].contracts.push(clone(get(report, '389'))); },
    report => { get(report, '3997').tariff = 'cacatua (aire)'; },
    report => { get(report, '3997').provider = 'aire'; },
    report => { report.clients[0].contracts.push({ contractCode: '9999', product: 'Aire Networks', tariff: 'NINFA', income: 10, costSources: [] }); },
  ];
  for (const edit of edits) {
    const report = fixture(); edit(report);
    const plan = buildPlan(report);
    assert.deepEqual(plan.pools, []);
    assert.match(plan.pending.join(), /VALIDATION_FAILED/);
  }
});

test('pure: missing exact PBX source records Víctor declaration, not a fabricated invoice', () => {
  const report = fixture();
  report.products[0].sources = report.products[0].sources.filter((row: Row) => row.source !== PBX);
  const plan = buildPlan(report);
  assert.ok(!plan.pools.some(row => row.source === PBX));
  assert.match(plan.pending.join(), /PBX_EXACT_SOURCE_REQUIRED/);
  assert.match(plan.pending.join(), /declaration by Víctor/);
  assert.match(plan.pending.join(), /Do not invent a sourceId/);
});

test('pure: exact source amount/document mismatch or negative cost fails closed', () => {
  const edits: Array<(report: Row) => void> = [
    report => { report.products[0].sources[0].amount = 184; },
    report => { report.products[0].sources[0].sourceId = 'invented'; },
    report => { report.products[0].sources.push(clone(report.products[0].sources[0])); },
    report => { get(report, '9000').costSources[0].amount = -184.03; },
    report => { report.nativeSourceData.purchaseDescriptors[0].number = 'FA 2026/0101532'; },
    report => { report.nativeSourceData.purchaseDescriptors[0].base = '200'; },
    report => { report.nativeSourceData.purchaseDescriptors.push(clone(report.nativeSourceData.purchaseDescriptors[0])); },
  ];
  for (const edit of edits) {
    const report = fixture(); edit(report);
    const plan = buildPlan(report);
    assert.deepEqual(plan.pools, []);
    assert.match(plan.pending.join(), /VALIDATION_FAILED/);
  }
});

test('pure: invalid income/no positive income do not certify zero financial costs', () => {
  for (const value of [null, undefined, NaN, Infinity, '10', 10.001, Number.MAX_SAFE_INTEGER]) {
    const report = fixture(); get(report, '414').income = value;
    const plan = buildPlan(report);
    assert.deepEqual(plan.pools, []);
    assert.match(plan.pending.join(), /VALIDATION_FAILED/);
  }
  const report = fixture();
  for (const row of contractRows(report)) row.income = 0;
  const plan = buildPlan(report);
  assert.deepEqual(plan.pools, []);
  assert.match(plan.pending.join(), /NO_POSITIVE_INCOME/);
});

test('pure: unrelated source on moved contract is untouched, exact Xfera mismatch stays pending', () => {
  const report = fixture();
  get(report, '389').costSources.push(source('some-other-exact-source', 50, 'Another provider'));
  report.products[1].sources[0].amount += 1;
  const plan = buildPlan(report);
  assert.ok(plan.pools.some(row => row.source === PBX));
  assert.ok(!plan.pools.some(row => row.source === X1));
  assert.ok(!plan.pools.some(row => row.source === 'some-other-exact-source'));
  assert.match(plan.pending.join(), /XFERA_PENDING:factura:10aa/);
});

test('pure: deterministic traversal order and already-released Xfera no-op', () => {
  const report = fixture();
  const first = buildPlan(report);
  report.clients[0].contracts.reverse(); report.products.reverse();
  assert.deepEqual(buildPlan(report), first);
  for (const pool of first.pools.filter(row => row.source !== PBX)) {
    for (const row of contractRows(report)) row.costSources = row.costSources.filter((s: Row) => s.source !== pool.source);
    for (const allocation of pool.allocations) get(report, allocation.contractCode!).costSources.push(source(pool.source, allocation.amountCents / 100, pool.provider, pool.status));
  }
  const next = buildPlan(report);
  assert.equal(next.pools.length, 1); // PBX is a replacement, not additive; no second released residual.
  assert.equal(next.pools[0].source, PBX);
});

const captureIndex = process.argv.indexOf('--capture');
if (captureIndex !== -1) {
  test('readonly capture: only Aire PBX census, document and source budgets; optional final motor', () => {
    const file = process.argv[captureIndex + 1];
    assert.ok(file, '--capture requires a path');
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const report = raw.bases.find((row: Row) => row.period === '2026-11');
    assert.ok(report, 'own November DETAIL required');
    const before = JSON.stringify(report);
    const input = { ...report, nativeSourceData: { purchaseDescriptors: raw.nativeSourceData.purchaseDescriptors } };
    const plan = buildPlan(input);
    assert.equal(JSON.stringify(report), before);
    assertConserved(plan);
    assert.equal(plan.pools.length, 4);
    assert.equal(plan.pools[0].allocations.length, 132);
    assert.match(plan.notes.join(), /147 contracts = 36 moved \+ 111 native Aire; 132 positive-income recipients; weight income cents=176840/);
    assert.ok(!plan.pools[0].allocations.some(row => row.contractCode === '414' || row.contractCode === '4491'));
    assert.equal(plan.pending.length, 1);
    assert.match(plan.pending[0], /moved portions=3216 cents/);
    assert.ok(plan.notes.includes(`Xfera released:${X1}=4464 cents; budget preserved=40653; status=REAL.`));
    assert.ok(plan.notes.includes(`Xfera released:${X2}=891 cents; budget preserved=8088; status=REAL.`));
    assert.ok(plan.notes.includes(`Xfera released:${XE}=19638 cents; budget preserved=178800; status=ESTIMADO.`));
    const motorIndex = process.argv.indexOf('--motor');
    if (motorIndex !== -1) {
      const motor = JSON.parse(readFileSync(process.argv[motorIndex + 1], 'utf8'));
      const after = motor.results.after;
      const focus = new Map(after.novemberContracts.filter((row: Row) => AIRE_PBX_MOVED_CODES.includes(row.contractCode)).map((row: Row) => [row.contractCode, row]));
      assert.equal(focus.size, 36);
      const finalNovemberProducts = after.rows.find((row: Row) => row.period === '2026-11').financial.products;
      const finalInput = { ...input, products: finalNovemberProducts, clients: report.clients.map((client: Row) => ({ ...client, contracts: client.contracts.map((row: Row) => focus.get(row.contractCode) ?? row) })) };
      const finalPlan = buildPlan(finalInput);
      assert.deepEqual(finalPlan, plan);
    }
    console.log('AIRE_PBX_CAPTURE', JSON.stringify({ id: plan.id, census: 147, positiveRecipients: 132, incomeWeightCents: 176840,
      pools: plan.pools.map(pool => ({ source: pool.source, amountCents: pool.amountCents, status: pool.status, allocations: pool.allocations.length })),
      pending: plan.pending }));
  });
}
