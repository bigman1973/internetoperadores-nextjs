import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPlan } from '../lib/rentabilidad/documentary-nominalia-domains';

type Row = Record<string, any>;
const P = 'NOMINALIA INTERNET, S.L.';
const renewals = [
  { id: '8004e3ab-a8c6-4eb5-8eab-cc4f3f51c985', date: '2026-09-11' },
  { id: '13fbecac-93ff-42cf-8656-39e7f46c0ba0', date: '2026-09-16' },
];
const tests: Array<{ name: string; run: () => void }> = [];
function test(name: string, run: () => void): void { tests.push({ name, run }); }
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function source(id: string, date: string, amount: number, month?: string): Row {
  return { source: `${month ? `estimacion:${month}:` : ''}factura:${id}:linea:0`, sourceId: id, sourceDate: date, amount, status: month ? 'ESTIMADO' : 'REAL', provider: P };
}
function contract(contractCode: string, clientCode: string, income: number, allocations: number[]): Row {
  return { contractCode, clientCode, product: 'Dominios', provider: 'Nominalia', rawIncome: income,
    description: contractCode === '5111' ? 'JOELBENET.COM' : 'SYNTHETIC',
    costSources: renewals.map((r, i) => ({ ...source(r.id, r.date, allocations[i], '2026-11') })) };
}
function november(): Row {
  // SYNTHETIC census/subset. Deliberate old allocation on zero income: reverse exactly, do not reweight.
  return { period: '2026-11', products: [{ product: 'Dominios', sources: renewals.map(r => source(r.id, r.date, 38.95, '2026-11')) }],
    contracts: [contract('5830', 'VALL COMPANYS', 0, [0.01, 0.01]), contract('5111', '2506', 1, [19.47, 19.47]), contract('5313', '22', 1, [19.47, 19.47])] };
}
function purchase(month: string, id: string, date: string, amount: number): Row {
  return { period: month, products: [{ product: 'Dominios', sources: [source(id, date, amount)] }], contracts: [] };
}

test('puro, entrada congelada y repetición determinista; forma sin impuestos ni executor', () => {
  const report = freeze(november()), before = JSON.stringify(report), a = buildPlan(report), b = buildPlan(report);
  assert.equal(JSON.stringify(report), before); assert.deepEqual(a, b); assert.equal(a.id, 'nominalia-domains');
  assert.equal(a.pending.length, 0); assert.equal(a.pools.length, 3);
  assert.equal(JSON.stringify(a).includes('replaceProviderOnContractCodes'), false);
  for (const pool of a.pools) assert.equal(pool.allocations.reduce((s, x) => s + x.amountCents, 0), pool.amountCents);
});
test('dos EST se anulan en céntimos exactos; no se convierten en REAL ni se borran dos veces', () => {
  const plan = buildPlan(november());
  assert.deepEqual(plan.pools.map(p => p.amountCents), [-3895, -3895, 1675]);
  for (const p of plan.pools.slice(0, 2)) {
    assert.equal(p.status, 'ESTIMADO'); assert.deepEqual(p.replaceSourceKeys, []);
    assert.deepEqual(p.allocations.map(a => a.contractCode), ['5111', '5313', '5830']);
    assert.deepEqual(p.allocations.map(a => a.amountCents), [-1947, -1947, -1]);
    assert.equal(p.sourceMonth, '2026-09');
  }
  assert.deepEqual(plan.pools[2].allocations, [{ structureLabel: 'estructura a cuenta Joel', amountCents: 1675 }]);
  assert.equal(plan.pools[2].sourceId, undefined); assert.equal(plan.pools[2].status, 'ESTIMADO');
  assert.match(plan.pools[2].description, /factura exacta no encontrada/);
});
test('orden de censo no altera céntimos ni aprovecha ingresos no positivos', () => {
  const a = november(), b = november(); b.contracts.reverse(); b.contracts[0].rawIncome = -900;
  assert.deepEqual(buildPlan(a).pools, buildPlan(b).pools);
});
test('meses fuera del alcance son noop, septiembre conserva compra una vez, no 24 meses inventados', () => {
  for (const month of ['2026-01', '2026-02', '2026-04', '2026-06', '2026-08', '2026-09', '2026-10', '2026-12', '2027-03', '2027-11']) {
    const p = buildPlan({ period: month }); assert.deepEqual(p.pools, []); assert.deepEqual(p.pending, []);
  }
  assert.match(buildPlan({ period: '2026-09' }).notes.join(' '), /una sola vez/);
  for (const month of ['', '2026-13', '2026-00', '2026-3', '2026-11\n', '2026-11-01', null]) assert.throws(() => buildPlan({ period: month }), /INVALID_MONTH/);
  assert.throws(() => buildPlan({ period: '2026-11', month: '2026-10' }), /CONTRADICTORY_MONTH/);
});
test('marzo y julio: consumir exclusivamente fuente completa REAL, no sumar otra compra', () => {
  for (const [month, id, date, amount, invoice] of [
    ['2026-03', '7f5e3601-6ee0-4e74-abfb-38cd4d4bb740', '2026-03-18', 2.9, '7226025039'],
    ['2026-07', 'd2f32d73-e212-4e9e-8eb9-d0f7a1f7530b', '2026-07-22', 90.45, '7226060214'],
  ] as const) {
    const p = buildPlan(purchase(month, id, date, amount)); assert.deepEqual(p.pending, []); assert.equal(p.pools.length, 1);
    const pool = p.pools[0]; assert.equal(pool.amountCents, Math.round(amount * 100)); assert.equal(pool.status, 'REAL');
    assert.equal(pool.invoiceNumber, invoice); assert.equal(pool.sourceId, id);
    assert.deepEqual(pool.replaceSourceKeys, [`factura:${id}:linea:0`]);
    assert.deepEqual(pool.allocations, [{ structureLabel: 'estructura grupo', amountCents: Math.round(amount * 100) }]);
  }
});
test('mayo requiere partición documental de fuentes mixtas y preserva residual', () => {
  const report = purchase('2026-05', '46a5f203-4899-4bb3-8b9d-77913847ae1b', '2026-05-06', 38.95);
  report.products[0].sources.push(source('7e291c56-18ab-4949-94cd-a47a6db74c10', '2026-05-25', 86.3));
  const p = buildPlan(report); assert.deepEqual(p.pools.map(x => x.amountCents), [1245, 2920]);
  assert.equal(p.pending.length, 2); assert.match(p.pending[0], /PARTITION_REQUIRED.*residual=2650c/);
  assert.match(p.pending[1], /PARTITION_REQUIRED.*residual=5710c/);
  for (const pool of p.pools) { assert.equal(pool.status, 'ESTIMADO'); assert.equal(pool.sourceId, undefined); assert.deepEqual(pool.replaceSourceKeys, []); }
});
test('sin fuente no inventa invoice o sourceId: declaración y pending explícitos', () => {
  const p = buildPlan({ period: '2026-07', products: [], contracts: [] });
  assert.match(p.pending[0], /EXACT_SOURCE_REQUIRED/); assert.equal(p.pools[0].status, 'ESTIMADO');
  assert.equal(p.pools[0].sourceId, undefined); assert.deepEqual(p.pools[0].replaceSourceKeys, []);
  assert.match(p.pools[0].source, /^DECLARACION_DOCUMENTADA_VICTOR:/);
});
test('fuentes con importe negativo, NaN, fracción de céntimo o identidad falsa fallan cerrado', () => {
  for (const amount of [-90.45, NaN, Infinity, 90.451, 0, 90.44]) assert.throws(() => buildPlan(purchase('2026-07', 'd2f32d73-e212-4e9e-8eb9-d0f7a1f7530b', '2026-07-22', amount)), /AMOUNT/);
  for (const [field, value] of [['status', 'ESTIMADO'], ['provider', 'Nicalia'], ['sourceId', 'invented'], ['sourceDate', '2026-07-23']] as const) {
    const r = purchase('2026-07', 'd2f32d73-e212-4e9e-8eb9-d0f7a1f7530b', '2026-07-22', 90.45); r.products[0].sources[0][field] = value;
    assert.throws(() => buildPlan(r), /SOURCE_IDENTITY/);
  }
});
test('censo exacto sin fuzzy, alias, proveedor, duplicados y contenedores contradictorios', () => {
  for (const [field, value] of [['contractCode', '05111'], ['clientCode', '2507'], ['provider', 'Nicalia'], ['codigoContratoIsp', '5112']] as const) {
    const r = november(); r.contracts[1][field] = value; assert.throws(() => buildPlan(r));
  }
  const duplicate = november(); duplicate.contracts.push(duplicate.contracts[0]); assert.throws(() => buildPlan(duplicate), /DUPLICATE/);
  const mismatch = november(); mismatch.clients = []; assert.throws(() => buildPlan(mismatch), /CONTRADICTORY/);
});
test('asignaciones negativas o ajenas fallan, faltantes quedan pending, no se fabrican ceros', () => {
  const negative = november(); negative.contracts[0].costSources[0].amount = -0.01;
  assert.throws(() => buildPlan(negative), /CONTRACT_SOURCE_MISMATCH/);
  const absent = november(); absent.contracts.pop(); const p = buildPlan(absent);
  assert.equal(p.pending.filter(x => x.startsWith('EXACT_EST_ALLOCATIONS_REQUIRED')).length, 2);
  assert.equal(p.pools.length, 1); assert.ok(p.pools.every(x => x.amountCents !== 0));
});
test('EST ya ausente noop; declaración Joel ya presente no se añade', () => {
  const r = november(); r.products[0].sources = [];
  const first = buildPlan(r); assert.equal(first.pools.length, 1);
  r.products[0].sources.push({ ...first.pools[0], amount: 16.75 });
  const p = buildPlan(r); assert.deepEqual(p.pools, []); assert.match(p.notes.join(' '), /ALREADY_PRESENT/);
});
test('importe o estado previo divergente se rechaza, y factura negativa no se infiere', () => {
  const r = november(), p = buildPlan(r);
  r.products[0].sources.push({ ...p.pools[2], amount: 16.74 }); assert.throws(() => buildPlan(r), /PRIOR_PLAN_DRIFT/);
  const s = november(); s.products[0].sources[0].status = 'REAL'; assert.throws(() => buildPlan(s), /SOURCE_IDENTITY/);
});
test('documento adjunto no se inventa ni eleva la declaración Joel a REAL', () => {
  const r = november();
  r.invoiceEvidence = [{ id: 'SYNTHETIC-JOEL-DOC', number: '7226095655', date: '2026-11-30', base: 16.75, provider: P }];
  const p = buildPlan(freeze(r));
  assert.match(p.pending.join(' '), /JOEL_NATIVE_MATCH_REVIEW/);
  assert.match(p.pools[2].description, /documento exacto adjunto/);
  assert.equal(p.pools[2].status, 'ESTIMADO'); assert.equal(p.pools[2].sourceId, undefined);
  const contradictory = november();
  contradictory.invoiceEvidence = [{ ...r.invoiceEvidence[0], base: 18 }];
  assert.throws(() => buildPlan(contradictory), /DOCUMENT_IDENTITY_OR_AMOUNT_MISMATCH/);
});
test('documento de compra contradice fuente por número o id: fallo cerrado, sin reinterpretar importe', () => {
  const r = purchase('2026-07', 'd2f32d73-e212-4e9e-8eb9-d0f7a1f7530b', '2026-07-22', 90.45);
  r.nativeSourceData = { invoiceEvidence: [{ id: 'd2f32d73-e212-4e9e-8eb9-d0f7a1f7530b', number: 'OTHER-NUMBER', date: '2026-07-22', base: 90.45, provider: P }] };
  assert.throws(() => buildPlan(r), /DOCUMENT_IDENTITY_OR_AMOUNT_MISMATCH/);
});

// Optional local-only capture audit: read JSON and select this item before any inspection.
// Invocation: tsx scripts/test-rentabilidad-documentary-nominalia-domains.ts --capture <file> --motor <file>
const captureAt = process.argv.indexOf('--capture');
if (captureAt >= 0) test('captura readonly real: doce bases/censo y 24 observaciones (no 24 meses)', () => {
  const input = JSON.parse(readFileSync(process.argv[captureAt + 1], 'utf8'));
  assert.equal(input.bases.length, 12);
  const invoiceNumbers = ['7226025039', '7226039577', '7226045659', '7226060214', '7226072129', '7226073777', '7226095655'];
  const documents = [...input.nativeSourceData.invoiceEvidence, ...input.nativeSourceData.purchaseDescriptors].filter((d: Row) => invoiceNumbers.includes(d.number));
  assert.deepEqual(documents, []); // Exact documents absent; source observations remain independent.
  const selected: Row[] = input.bases.map((b: Row) => ({ period: b.period,
    products: b.products.filter((p: Row) => p.product === 'Dominios'),
    clients: b.clients.map((c: Row) => ({ clientCode: c.clientCode, contracts: c.contracts.filter((k: Row) => k.product === 'Dominios') })).filter((c: Row) => c.contracts.length) }));
  const plans = selected.map(report => buildPlan(freeze(report)));
  assert.equal(plans[2].pools[0].amountCents, 290); assert.equal(plans[4].pending.length, 2);
  assert.equal(plans[6].pools[0].amountCents, 9045); assert.deepEqual(plans[8].pools, []);
  assert.deepEqual(plans[10].pools.map(p => p.amountCents), [-3895, -3895, 1675]);
  assert.equal(plans[10].pending.length, 0);
  const reversals = plans[10].pools.filter(p => p.amountCents < 0);
  for (const reversal of reversals) {
    assert.equal(reversal.allocations.length, 13); assert.equal(reversal.allocations.find(a => a.contractCode === '5830')?.amountCents, -479);
  }
  const motorAt = process.argv.indexOf('--motor');
  if (motorAt >= 0) {
    const motor = JSON.parse(readFileSync(process.argv[motorAt + 1], 'utf8'));
    const rows = motor.results.after.rows;
    assert.equal(rows.length, 12);
    for (let i = 0; i < 12; i++) {
      const final = rows[i].financial.products.filter((p: Row) => p.product === 'Dominios');
      assert.equal(final.length, 1);
      assert.deepEqual(final[0].sources.map((s: Row) => [s.source, s.amount, s.status]), selected[i].products[0].sources.map((s: Row) => [s.source, s.amount, s.status]));
    }
  }
  console.log('CAPTURE_ITEM_ONLY', JSON.stringify(plans.filter(p => p.pools.length).map(p => ({ month: p.month, pools: p.pools.map(x => ({ key: x.key, cents: x.amountCents, status: x.status, replace: x.replaceSourceKeys })), pending: p.pending }))));
});

let failed = 0;
for (const t of tests) {
  try { t.run(); console.log(`PASS ${t.name}`); }
  catch (error) { failed++; console.error(`FAIL ${t.name}`, error); }
}
console.log(`nominalia-domains: ${tests.length - failed}/${tests.length} passed`);
if (failed) process.exitCode = 1;
