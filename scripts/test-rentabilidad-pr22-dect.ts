import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { applyRedComponentesToReport, applyRedProductAdjustmentsToReport, defaultRedComponentesConfig, redComponentesTariff, redProductForTariff, RED_PRODUCT_ADJUSTMENT_SCHEMA } from '../lib/rentabilidad/red-componentes';

// Offline synthetic DTOs. Optional authorised local corpus is read-only and never logged.
const config = () => defaultRedComponentesConfig();
const round = (n: number) => Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-9) / 100;
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, 'Raw amount parity');
const freeze = <T>(value: T): T => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
const contract = (code: string, rawIncome = 9.975, extra: Record<string, any> = {}): any => ({
  contractCode: code, clientCode: 'fixture-client', clientName: 'Synthetic client', product: 'Red propia', tariff: 'TERMINAL IP DECT.',
  active: true, startDate: '2026-01-01', income: round(rawIncome), rawIncome, contractedIncome: 7, rawContractedIncome: 7,
  contractedIncomePending: false, forecastIncome: 8, incomeIT: 0, incomeOneOff: 0, incomeRecurring: round(rawIncome),
  cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, pending: true, pendingCost: true, margin: round(rawIncome), marginPct: null, costSources: [], ...extra,
});
function fixture(rows = [contract('dect-1')], flat = true): any {
  const red = { product: 'Red propia', contracts: rows.length, income: 7709.75, rawIncome: 7709.748500000008, incomeIT: 10, incomeOneOff: 20, incomeRecurring: 7679.75,
    cost: 2987.53, rawCost: 2987.53, estimatedCost: 737.78, rawEstimatedCost: 737.78, contractedIncome: 500, rawContractedIncome: 500, contractedIncomePending: false,
    forecastIncome: 600, rawForecastIncome: 600, margin: 4722.22, forecastMargin: -3125.31, marginRecurring: 3984.44, marginPct: null, pending: true, status: 'PENDIENTE', sources: [], unallocatedCost: 0, unallocatedEstimatedCost: 0 };
  return { period: '2026-11', mode: 'real', products: [red], ...(flat ? { contracts: rows } : {}),
    clients: [{ clientCode: 'fixture-client', income: 1000, rawIncome: 1000, cost: 100, rawCost: 100, margin: 900, pending: true, contracts: rows }],
    monthly: [{ month: '2026-10', products: [{ ...red }] }, { month: '2026-11', products: [{ ...red }] }],
    summary: { month: { income: 123456.78 }, ytd: { income: 999999 }, ingresoGlobal: 123456.78 },
    businessBlocks: { blocks: Array.from({ length: 5 }, (_, i) => ({ id: i, income: 100 + i })) }, businessBlockMonthlyCosts: [{ value: 123 }],
    consolidated: { value: 'unchanged' }, personal: { value: 'unchanged' }, controls: { sourceHash: 'fixture' },
    nativeInstallationDocuments: [{ amount: 50 }], invoiceSources: [{ id: 'fixture', amount: 49.8617 }], notices: [],
  };
}
const red = (r: any) => r.products.find((p: any) => p.product === 'Red propia');
const uc = (r: any) => r.products.find((p: any) => p.product === 'Comunicaciones unificadas');
const trace = (r: any) => red(r).productAdjustments.find((a: any) => a.schema === RED_PRODUCT_ADJUSTMENT_SCHEMA);

test('exact canonical tariff and origin only; no fuzzy/category/concept inference', () => {
  for (const tariff of ['TERMINAL IP DECT.', ' terminal-ip-dect ', 'Términal IP DECT']) assert.equal(redProductForTariff('Red propia', tariff), 'Comunicaciones unificadas');
  for (const tariff of ['DECT', 'TERMINAL IP DECT PLUS', 'TERMINAL IP DECT 2', 'RED PROPIA DECT', 'PBX', '', null]) assert.equal(redProductForTariff('Red propia', tariff), 'Red propia');
  assert.equal(redProductForTariff('Cloud 101', 'TERMINAL IP DECT.'), 'Cloud 101');
  const r = fixture([contract('other', 20, { tariff: 'PBX', description: 'TERMINAL IP DECT.' }), contract('cloud', 30, { product: 'Cloud 101' })]);
  assert.strictEqual(applyRedProductAdjustmentsToReport(freeze(r)), r);
});

test('all three server defaults have weight 5; other approved defaults unchanged', () => {
  for (const tariff of ['SERVIDOR VIRTUAL', 'SERVIDOR RDS', 'RDS', 'SERVIDOR APP BBDD', 'APP BBDD']) assert.equal(redComponentesTariff(config(), tariff)?.templusWeight, 5);
  for (const tariff of ['FIREWALL VIRTUALIZADO', 'ROUTER CONEXIONADO CON VPS CLOUD', 'SERVICIOS IO BACKUP', 'SERVICIOS VPN / MACROLAN']) assert.equal(redComponentesTariff(config(), tariff)?.templusWeight, 1);
  assert.equal(redComponentesTariff(config(), 'EXTENSION IP')?.templusWeight, 0);
  assert.equal(redComponentesTariff(config(), 'IP FIJA')?.templusWeight, .2);
  assert.equal(redComponentesTariff(config(), 'TERMINAL IP DECT.')?.inOwnNetwork, false);
});

test('raw aggregate moves 49.8617 -> 49.86, not rounded contract sum 49.87 or signed quota', () => {
  const rows = [7.7567, 11.08, 12.19, 7.755, 11.08].map((n, i) => contract(`dect-${i}`, n));
  near(rows.reduce((s, r) => s + r.income, 0), 49.87);
  const r = freeze(fixture(rows)), before = JSON.stringify(r), p = applyRedComponentesToReport(r, config());
  assert.equal(red(p).income, 7659.89); assert.equal(uc(p).income, 49.86);
  near(red(p).rawIncome, red(r).rawIncome - 49.8617); near(uc(p).rawIncome, 49.8617);
  assert.equal(trace(p).billedIncome, 49.86); near(trace(p).rawBilledIncome, 49.8617);
  assert.equal(trace(p).contractedIncome, 35); assert.equal(trace(p).forecastIncome, 40);
  assert.equal(uc(p).contractedIncome, 35); assert.equal(uc(p).forecastIncome, 40);
  assert.equal(uc(p).incomeRecurring, 49.86); assert.equal(uc(p).incomeIT, 0); assert.equal(uc(p).incomeOneOff, 0);
  assert.equal(red(p).incomeRecurring, 7629.89);
  assert.equal(red(p).contracts, 0); assert.equal(uc(p).contracts, 5);
  assert.equal(trace(p).contracts, 5); assert.deepEqual(trace(p).incomeDeltas.map((d: any) => d.amount), [-49.86, 49.86]);
  near(p.products.reduce((s: number, x: any) => s + (x.rawIncome ?? 0), 0), red(r).rawIncome);
  assert.equal(p.products.reduce((s: number, x: any) => s + x.income, 0), red(r).income);
  assert.equal(uc(p).cost, null); assert.equal(uc(p).margin, null); assert.equal(uc(p).marginPct, null); assert.equal(uc(p).pendingCost, true);
  assert.equal(p.productAdjustments, undefined); assert.equal(p.controls.productAdjustments.length, 1);
  assert.equal(p.controls.productAdjustments[0].income, 49.86); near(p.controls.productAdjustments[0].rawIncome, 49.8617);
  assert.deepEqual(Object.keys(p.controls.productAdjustments[0]).sort(), ['fromProduct', 'income', 'rawIncome', 'reason', 'tariff', 'toProduct']);
  assert.deepEqual(uc(p).productAdjustments, red(p).productAdjustments);
  assert.doesNotMatch(JSON.stringify(trace(p)), /fixture-client|clientName|dect-0|contractCode|sourceId|costSources/);
  for (const key of ['summary', 'businessBlocks', 'businessBlockMonthlyCosts', 'consolidated', 'personal', 'nativeInstallationDocuments', 'invoiceSources']) assert.strictEqual(p[key], r[key]);
  assert.strictEqual(red(p).sources, red(r).sources); assert.equal(red(p).cost, red(r).cost);
  assert.equal(p.clients[0].income, r.clients[0].income); assert.equal(p.clients[0].margin, r.clients[0].margin);
  assert.strictEqual(p.clients[0].contracts[0], p.contracts[0]);
  assert.equal(p.contracts[0].income, rows[0].income); assert.equal(p.contracts[0].rawIncome, rows[0].rawIncome);
  assert.equal(p.contracts[0].pendingCost, true); assert.equal(p.contracts[0].product, 'Comunicaciones unificadas');
  assert.strictEqual(p.monthly[0], r.monthly[0]);
  assert.equal(p.monthly[1].products.find((x: any) => x.product === 'Red propia').income, red(p).income);
  assert.deepEqual(applyRedComponentesToReport(p, config()), p); assert.equal(JSON.stringify(r), before);
});

test('real public DTO without root contracts changes nested contracts once and stays idempotent', () => {
  const r = freeze(fixture([contract('dect-1')], false)), p = applyRedComponentesToReport(r, config());
  assert.equal(p.contracts, undefined); assert.equal(p.clients[0].contracts[0].product, 'Comunicaciones unificadas');
  assert.equal(trace(p).contracts, 1); assert.equal(uc(p).income, 9.98);
  assert.deepEqual(applyRedComponentesToReport(p, config()), p);
});

test('existing target product gets only observed transfer; unrelated product, costs and sources unchanged', () => {
  const r = fixture(); r.products.push({ ...red(r), product: 'Comunicaciones unificadas', contracts: 2, income: 100, rawIncome: 100, cost: null, rawCost: null, margin: null, marginPct: null, incomeRecurring: 100 });
  r.products.push({ product: 'Other fixture', income: 99, cost: 5 });
  const p = applyRedProductAdjustmentsToReport(freeze(r));
  assert.equal(uc(p).income, 109.98); assert.equal(uc(p).contracts, 3); assert.equal(uc(p).cost, null); assert.equal(uc(p).margin, null);
  assert.strictEqual(uc(p).sources, uc(r).sources); assert.strictEqual(p.products[2], r.products[2]);
});

test('zero, credit and inactive-but-billed DECT never use contracted quota as billed income', () => {
  for (const amount of [0, -10.005, 10.005]) {
    const r = fixture([contract('dect-1', amount, { active: false, endDate: '2026-10-01', contractedIncome: 800, rawContractedIncome: 800 })]);
    const p = applyRedComponentesToReport(freeze(r), config());
    assert.equal(uc(p).income, round(amount)); near(uc(p).rawIncome, amount);
    assert.equal(trace(p).billedIncome, round(amount)); assert.equal(trace(p).contractedIncome, 800);
    assert.deepEqual(applyRedComponentesToReport(p, config()), p);
  }
});

test('explicit unknown raw income remains unknown; signed/forecast unknown stays separate', () => {
  for (const extra of [{ income: null, rawIncome: null }, { income: 25, rawIncome: null }, { income: 25, rawIncome: undefined }, { income: 0, rawIncome: 0, incomePending: true }]) {
    const r = fixture([contract('pending', 25, extra)]), p = applyRedComponentesToReport(freeze(r), config());
    assert.equal(red(p).income, null); assert.equal(red(p).rawIncome, null); assert.equal(uc(p).income, null);
    assert.equal(trace(p).billedIncome, null); assert.equal(trace(p).rawBilledIncome, null); assert.equal(trace(p).status, 'PENDIENTE');
    assert.equal(uc(p).contractedIncome, 7); assert.equal(uc(p).forecastIncome, 8); assert.deepEqual(p.summary, r.summary);
    assert.deepEqual(applyRedComponentesToReport(p, config()), p);
  }
  const p = applyRedProductAdjustmentsToReport(fixture([contract('signed-pending', 25, { contractedIncome: null, rawContractedIncome: null, contractedIncomePending: true, forecastIncome: null })]));
  assert.equal(uc(p).income, 25); assert.equal(uc(p).contractedIncome, null); assert.equal(uc(p).contractedIncomePending, true); assert.equal(uc(p).forecastIncome, null);
  const targetUnknown = fixture(); targetUnknown.products.push({ product: 'Comunicaciones unificadas', income: null, rawIncome: null, cost: null, margin: null });
  assert.equal(uc(applyRedProductAdjustmentsToReport(targetUnknown)).income, null);
});

test('signed mode must be projected from real snapshot first, never call signed quotas billed', () => {
  const r = freeze({ ...fixture(), mode: 'contratado' });
  assert.strictEqual(applyRedProductAdjustmentsToReport(r), r);
});

test('product adjustment requires DECT outside own network and a configuration already in force', () => {
  const r = freeze(fixture()), future = { ...config(), effectiveFrom: '2026-12' };
  assert.strictEqual(applyRedProductAdjustmentsToReport(r, future), r);
  const own = { ...config(), rows: config().rows.map(row => row.tariff === 'TERMINALIPDECT' ? { ...row, inOwnNetwork: true } : row) };
  assert.strictEqual(applyRedProductAdjustmentsToReport(r, own), r);
  assert.equal(uc(applyRedComponentesToReport(r, own)), undefined);
});

test('contradictory duplicate identities fail rather than double count or hide an amount', () => {
  const r = fixture(); r.clients[0].contracts = [{ ...r.contracts[0], rawIncome: 123 }];
  assert.throws(() => applyRedProductAdjustmentsToReport(freeze(r)), /contradictorio/);
  const missing = fixture([contract('', 1)]); assert.throws(() => applyRedProductAdjustmentsToReport(missing), /ausente/);
});

test('component pool excludes DECT; documentary direct DECT remains stable across replay', () => {
  const source = { source: 'synthetic:templus', sourceId: 'fixture', provider: 'Templus', amount: 10, status: 'REAL', payer: 'IO' };
  const r = fixture([contract('dect'), contract('red', 100, { tariff: 'PERDIU 1' })]); red(r).sources = [source];
  const p = applyRedComponentesToReport(freeze(r), config());
  assert.equal(p.contracts[0].cost, 0); assert.equal(p.contracts[1].cost, 10); assert.equal(red(p).redComponentes.allocatedReal, 10);
  assert.deepEqual(applyRedComponentesToReport(p, config()), p);
  const direct = fixture([contract('dect')]); red(direct).sources = [{ ...source, directContract: 'dect' }];
  const projected = applyRedComponentesToReport(freeze(direct), config());
  assert.equal(projected.contracts[0].cost, 10); assert.equal(red(projected).redComponentes.allocatedReal, 10);
  assert.deepEqual(applyRedComponentesToReport(projected, config()), projected);
});

test('pending network source without a known amount fails closed rather than becoming zero', () => {
  for (const amount of [null, undefined, '', NaN]) {
    const r = fixture(); red(r).sources = [{ source: 'synthetic:pending', provider: 'RIPE', status: 'PENDIENTE', amount }];
    assert.throws(() => applyRedComponentesToReport(r, config()), /Importe de fuente de red ausente/);
  }
});

const capture = '/home/ubuntu/rentabilidad-20261124/privado/20261208-pr22-native-prepare.json';
test('authorised read-only public monthly DTO corpus: exact transfer, no globals/blocks/sources mutation, replay parity', { skip: !fs.existsSync(capture) }, () => {
  const payload = JSON.parse(fs.readFileSync(capture, 'utf8'));
  const rows = payload.details.real.rows;
  assert.equal(rows.length, 12);
  for (const row of rows) {
    const r = freeze(row.report), p = applyRedComponentesToReport(r, config());
    assert.equal(p.contracts, undefined); assert.strictEqual(p.summary, r.summary); assert.strictEqual(p.businessBlocks, r.businessBlocks);
    assert.strictEqual(p.businessBlockMonthlyCosts, r.businessBlockMonthlyCosts); assert.strictEqual(p.consolidated, r.consolidated);
    assert.strictEqual(red(p).sources, red(r).sources); assert.equal(red(p).cost, red(r).cost); assert.equal(red(p).estimatedCost, red(r).estimatedCost);
    assert.deepEqual(applyRedComponentesToReport(p, config()), p);
    const moved = r.clients.flatMap((c: any) => c.contracts).filter((c: any) => redProductForTariff(c.product, c.tariff) !== c.product);
    if (!moved.length) continue;
    const raw = moved.reduce((s: number, c: any) => s + c.rawIncome, 0);
    near(trace(p).rawBilledIncome, raw); assert.equal(trace(p).billedIncome, round(raw)); assert.equal(trace(p).contracts, moved.length);
    near(p.products.reduce((s: number, x: any) => s + (x.rawIncome ?? 0), 0), r.products.reduce((s: number, x: any) => s + (x.rawIncome ?? 0), 0));
    assert.equal(p.clients.flatMap((c: any) => c.contracts).filter((c: any) => c.productAdjustment?.schema === RED_PRODUCT_ADJUSTMENT_SCHEMA).length, moved.length);
    if (r.period === '2026-11') { near(raw, 49.8617); assert.equal(red(p).income, 7659.89); assert.equal(uc(p).income, 49.86); }
  }
});
