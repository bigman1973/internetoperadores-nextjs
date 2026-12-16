import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {
  projectClassifier, restoreClassificationProjection, CLASSIFICATION_PROJECTION_SCHEMA,
  type ClassificationPolicyEntry, type ClassificationProjectionOptions,
} from '../lib/rentabilidad/classification-projection';
import { NETWORK_COMPONENTS, allocateRedComponent, applyRedComponentesToReport, defaultRedComponentesConfig } from '../lib/rentabilidad/red-componentes';
const opts: ClassificationProjectionOptions = { enabled: true, environment: 'STAGING', basis: 'NATIVE_MONTHLY_BEFORE_RECONCILIATION' };
const config = defaultRedComponentesConfig();
const rule = (contractCode: string, extra: Partial<ClassificationPolicyEntry> = {}): ClassificationPolicyEntry => ({ contractCode, reason: 'Autorización sintética por código exacto', version: 1, ...extra });
const row = (contractCode: string, product = 'Red propia', tariff = 'TRENCALOS 12', income = 10): any => ({
  contractCode, clientCode: `client-${contractCode}`, clientName: `Cliente sintético ${contractCode}`, product, provider: product === 'Red propia' ? 'IO' : 'Cablemóvil', tariff,
  active: true, startDate: null, endDate: null, datesPending: true, operatorLineId: `line-${contractCode}`, income, rawIncome: income,
  contractedIncome: income + 1, rawContractedIncome: income + 1, contractedIncomePending: false,
  forecastIncome: income + 2, rawForecastIncome: income + 2, incomeIT: 0, incomeOneOff: 0, incomeRecurring: income,
  cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, costSources: [], contractedCost: null, contractedCostPending: true,
  margin: income, marginPct: 100, forecastMargin: income + 2, pending: false, pendingCost: false,
});
const source = (provider: string, amount = 10, extra: any = {}): any => ({ source: `synthetic:${provider}`, sourceId: 'source-1', provider, amount, status: 'REAL', payer: 'IO', allocation: 'MB', ...extra });
function fixture(rows = [row('1'), row('2')], sources: any[] = []): any {
  const products = [...new Set(rows.map(r => r.product))].map(product => {
    const children = rows.filter(r => r.product === product), pool = product === 'Red propia' ? sources : [];
    const sum = (f: string) => children.reduce((s, r) => s + r[f], 0);
    return { product, contracts: children.length, income: sum('income'), rawIncome: sum('rawIncome'), contractedIncome: sum('contractedIncome'), rawContractedIncome: sum('rawContractedIncome'),
      contractedIncomePending: false, forecastIncome: sum('forecastIncome'), rawForecastIncome: sum('rawForecastIncome'), incomeIT: 0, incomeOneOff: 0, incomeRecurring: sum('income'),
      cost: pool.filter(s => s.status === 'REAL').reduce((s, p) => s + p.amount, 0), rawCost: pool.filter(s => s.status === 'REAL').reduce((s, p) => s + p.amount, 0),
      estimatedCost: pool.filter(s => s.status !== 'REAL').reduce((s, p) => s + p.amount, 0), rawEstimatedCost: pool.filter(s => s.status !== 'REAL').reduce((s, p) => s + p.amount, 0),
      margin: sum('income'), marginRecurring: sum('income'), forecastMargin: sum('forecastIncome'), marginPct: 100, pending: false, sources: pool, unallocatedCost: 0, unallocatedEstimatedCost: 0 };
  });
  const clients = rows.map(r => ({ clientCode: r.clientCode, income: r.income, rawIncome: r.rawIncome, cost: r.cost, rawCost: r.rawCost,
    estimatedCost: r.estimatedCost, rawEstimatedCost: r.rawEstimatedCost, contractedIncome: r.contractedIncome, rawContractedIncome: r.rawContractedIncome,
    forecastIncome: r.forecastIncome, contractsCount: 1, contracts: [r], margin: r.margin, marginPct: 100, pending: false }));
  return { period: '2026-11', mode: 'real', products, contracts: rows, clients,
    monthly: [{ month: '2026-10', products: structuredClone(products), privateOwnMonth: true }, { month: '2026-11', products, contracts: rows, clients, ownMetadata: 'keep' }],
    summary: { month: { income: 200, cost: 100 }, ytd: { income: 2000 }, december: { income: 300 } },
    personal: { anonymousPool: 123 }, consolidated: { total: 400 }, imputaciones: { poolCents: '10000', weights: [1, 2] },
    businessBlocks: { blocks: Array.from({ length: 5 }, (_, i) => ({ id: i, income: 100 + i })) },
    businessBlockMonthlyCosts: { original: true }, invoices: [{ id: 'synthetic-invoice', amount: 123 }], externalCosts: [{ amount: 42 }],
    controls: { sourceHash: 'native-original' } };
}
function freeze<T>(value: T): T { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
const project = (base: any, rules: ClassificationPolicyEntry[], red = config) => projectClassifier(base, rules, red, opts);
const product = (report: any, name: string) => report.products.find((p: any) => p.product === name);
const projection = (report: any) => product(report, 'Red propia').redComponentes;
const moneySum = (rows: any[], field: string) => rows.reduce((s, r) => s + Math.round((r[field] ?? 0) * 100), 0);
function invariants(base: any, after: any) {
  for (const key of ['summary', 'businessBlocks', 'personal', 'consolidated', 'imputaciones', 'businessBlockMonthlyCosts', 'invoices', 'externalCosts']) assert.deepEqual(after[key], base[key], key);
  for (const p of base.products) for (const field of ['cost', 'rawCost', 'estimatedCost', 'rawEstimatedCost', 'sources']) assert.deepEqual(product(after, p.product)[field], p[field], `${p.product}.${field}`);
  assert.equal(moneySum(after.products, 'income'), moneySum(base.products, 'income'));
}

test('absent or disabled opts is byte-identical, same object, without policy/config validation', () => {
  const base = freeze(fixture());
  assert.strictEqual(projectClassifier(base, [rule('bad')]), base);
  assert.strictEqual(projectClassifier(base, [rule('1')], config, { ...opts, enabled: false } as any), base);
  assert.strictEqual(projectClassifier(base, [], config, opts), base);
});
test('moves actual income/contracted/forecast only; original costs and provider are never Aire', () => {
  const a = row('389', 'Cablemóvil/Xfera', 'CACATUA', 12.3843), b = row('818', 'Cablemóvil/Xfera', 'CACATUA', -6), c = row('826', 'Cablemóvil/Xfera', 'CACATUA', 5);
  const legacy = source('Xfera', 7, { method: 'peso en ingreso del producto' }); a.costSources = [legacy]; a.cost = a.rawCost = 7;
  const base = fixture([a, b, c]); product(base, 'Cablemóvil/Xfera').sources = [source('Xfera', 7)]; product(base, 'Cablemóvil/Xfera').cost = product(base, 'Cablemóvil/Xfera').rawCost = 7;
  // Native display is rounded, raw precision is retained independently.
  for (const p of base.products) { p.income = Math.round(p.rawIncome * 100) / 100; p.contractedIncome = Math.round(p.rawContractedIncome * 100) / 100; p.forecastIncome = Math.round(p.rawForecastIncome * 100) / 100; }
  const before = JSON.stringify(base), after = project(freeze(base), [rule('389', { targetProduct: 'Aire Networks', excludeComponents: [...NETWORK_COMPONENTS] }), rule('818', { targetProduct: 'Aire Networks', excludeComponents: [...NETWORK_COMPONENTS] })]);
  invariants(base, after); assert.equal(JSON.stringify(base), before);
  const aire = product(after, 'Aire Networks'); assert.equal(aire.income, 6.38); assert.equal(aire.rawIncome, 6.3843); assert.equal(aire.cost, null); assert.deepEqual(aire.sources, []); assert.equal(aire.providerCostPending, true);
  assert.equal(after.contracts[0].product, 'Aire Networks'); assert.equal(after.contracts[0].provider, 'Cablemóvil'); assert.deepEqual(after.contracts[0].costSources, [legacy]); assert.equal(after.contracts[0].cost, 7);
  assert.equal(after.contracts[0].classificationCostBasis.sourceProduct, 'Cablemóvil/Xfera'); assert.equal(after.contracts[0].marginPct, null);
  assert.deepEqual(after.contracts[2], c); assert.deepEqual(after.monthly[0], base.monthly[0]); assert.equal(after.monthly[1].ownMetadata, 'keep');
  assert.strictEqual(after.clients[0].contracts[0], after.contracts[0]); assert.strictEqual(after.monthly[1].contracts[0], after.contracts[0]);
  assert.equal(after.controls.classificationAdjustment.products.length, 2); assert.equal(after.controls.classificationAdjustment.schema, CLASSIFICATION_PROJECTION_SCHEMA);
});
test('5022 gets Telefónica (never unificadas); flags exclude all Red components but keep dates', () => {
  const base = fixture([row('5022'), row('2')], [source('Cogent', 13)]);
  const after = project(base, [rule('5022', { targetProduct: 'Telefónica', excludeComponents: [...NETWORK_COMPONENTS] })]);
  invariants(base, after); assert.equal(after.contracts[0].product, 'Telefónica'); assert.equal(after.contracts[0].costSources.length, 0); assert.equal(after.contracts[1].cost, 13);
  assert.equal(after.contracts[0].networkTariff.inOwnNetwork, false); assert.equal(after.contracts[0].networkTariff.cogent, false);
  for (const field of ['active', 'startDate', 'endDate', 'datesPending', 'operatorLineId', 'clientCode']) assert.deepEqual(after.contracts[0][field], base.contracts[0][field]);
  assert.equal(after.products.some((p: any) => p.product === 'Comunicaciones unificadas'), false);
});
test('six Datos101 exclusions only affect Templus; native engine retains exact source pools and other components', () => {
  const codes = ['4744', '4501', '4502', '4503', '4504', '4968'];
  const rows = [...codes.map(code => row(code)), row('7777')];
  rows[0].costSources = [source('Cloud 101', 4, { method: 'directo documental único', allocation: 'DIRECT', source: 'other-provider' })]; rows[0].cost = rows[0].rawCost = 4;
  const sources = [source('Templus', 10.01), source('Cogent', 7), source('RIPE', 1.01, { status: 'ESTIMADO' })];
  const base = fixture(rows, sources), after = project(base, codes.map(code => rule(code, { excludeComponents: ['TEMPLUS'] })));
  invariants(base, after);
  for (const code of codes) {
    const r = after.contracts.find((r: any) => r.contractCode === code); assert.equal(r.product, 'Red propia'); assert.equal(r.componentUsage.TEMPLUS, false);
    assert.equal(r.componentUsage.COGENT, undefined); assert.equal(r.networkTariff.templus, false); assert.equal(r.networkTariff.cogent, true);
    assert.equal(r.costSources.some((s: any) => s.provider === 'Templus'), false); assert.ok(r.costSources.some((s: any) => s.provider === 'Cogent'));
  }
  assert.deepEqual(after.contracts[0].costSources.find((s: any) => s.provider === 'Cloud 101'), rows[0].costSources[0]);
  assert.equal(after.contracts[6].costSources.find((s: any) => s.provider === 'Templus').amount, 10.01);
  for (const part of projection(after).sourceParts) { assert.equal(Math.round(part.amount * 100), Math.round(part.allocated * 100) + Math.round(part.unallocated * 100)); assert.equal(moneySum(part.allocations, 'amount'), Math.round(part.allocated * 100)); }
});
test('explicit false precedes unmapped denominator; absent field has byte-exact old allocator behaviour', () => {
  const a = { ...row('1'), key: '1' }, unknown = { ...row('2', 'Red propia', 'UNKNOWN'), key: '2' };
  assert.deepEqual(allocateRedComponent(source('Templus', 10), [a, unknown], config), []);
  assert.deepEqual(allocateRedComponent(source('Templus', 10), [a, { ...unknown, componentUsage: { TEMPLUS: false } }], config), [{ key: '1', amount: 10 }]);
  assert.deepEqual(allocateRedComponent(source('Cogent', 10), [a, { ...unknown, componentUsage: { TEMPLUS: false } }], config), []);
  assert.equal(JSON.stringify(allocateRedComponent(source('Templus', 10), [a, { ...a, key: '3' }], config)), '[{"key":"1","amount":5},{"key":"3","amount":5}]');
  assert.deepEqual(allocateRedComponent(source('Templus'), [a, { ...a, key: '3', componentUsage: {} }], config), allocateRedComponent(source('Templus'), [a, { ...a, key: '3' }], config));
});
test('manual exclusion contradicting documentary direct targeting rejects rather than discards invoice', () => {
  const base = fixture([row('1'), row('2')], [source('Templus', 10, { directContract: '1', allocation: 'DIRECT' })]);
  assert.throws(() => project(base, [rule('1', { excludeComponents: ['TEMPLUS'] })]), /DIRECT_COMPONENT_EXCLUSION_CONTRADICTION/);
  const line = fixture([row('1'), row('2')], [source('Cogent', 10, { lineId: 'line-1', allocation: 'DIRECT' })]);
  assert.throws(() => project(line, [rule('1', { excludeComponents: ['COGENT'] })]), /DIRECT_COMPONENT_EXCLUSION_CONTRADICTION/);
  assert.equal(base.invoices.length, 1); assert.equal(base.products[0].sources[0].amount, 10);
});
test('all excluded: pool remains explicit unallocated, not a new source or fabricated zero provider cost', () => {
  const base = fixture([row('1')], [source('Templus', -10.01, { status: 'ESTIMADO' })]);
  const after = project(base, [rule('1', { excludeComponents: [...NETWORK_COMPONENTS], targetProduct: 'Aire Networks' })]);
  invariants(base, after); assert.equal(projection(after).unallocatedEstimated, -10.01); assert.equal(product(after, 'Aire Networks').cost, null);
});
test('Bajas: only explicit November row exclusion with exact known billed zero, count/forecast adjusted, ledger preserved', () => {
  const a = row('5398', 'Cablemóvil/Xfera', 'CM FIBRA', 0), b = row('2', 'Cablemóvil/Xfera', 'CM FIBRA', 10);
  a.contractedIncome = a.rawContractedIncome = 0; a.forecastIncome = a.rawForecastIncome = 27.4876;
  const base = fixture([a, b]); product(base, 'Cablemóvil/Xfera').forecastIncome = 39.49;
  const after = project(base, [rule('5398', { excludeFromMonth: '2026-11' })]);
  invariants(base, after); assert.equal(after.contracts.length, 1); assert.equal(after.clients[0].contracts.length, 0); assert.equal(product(after, 'Cablemóvil/Xfera').contracts, 1);
  assert.equal(product(after, 'Cablemóvil/Xfera').forecastIncome, 12); assert.equal(after.clients[0].forecastIncome, 0); assert.deepEqual(after.monthly[0], base.monthly[0]);
  for (const income of [1, 0.0015, -1, null]) { const bad = fixture([row('5398')]); bad.contracts[0].income = bad.contracts[0].rawIncome = income; assert.throws(() => project(bad, [rule('5398', { excludeFromMonth: '2026-11' })]), /EXCLUSION_BILLED/); }
  for (const cost of [1, -1, null]) { const bad = fixture([row('5398', 'Red propia', 'TRENCALOS 12', 0)]); bad.contracts[0].cost = bad.contracts[0].rawCost = cost; assert.throws(() => project(bad, [rule('5398', { excludeFromMonth: '2026-11' })]), /EXCLUSION_COST/); }
  const october = fixture([a, b]); october.period = '2026-10'; const unchanged = project(october, [rule('5398', { excludeFromMonth: '2026-11' })]); assert.equal(unchanged.contracts.length, 2);
});
test('family declaration does not mutate billed raw 0.0015 or any positive observed income, costs or sources', () => {
  for (const income of [0, 0.0015, 1, null]) {
    const a = row('1867', 'Red propia', 'TRENCALOS 12', 0); a.income = income === null ? null : Math.round(income * 100) / 100; a.rawIncome = income;
    a.cost = a.rawCost = 5.24; a.costSources = [source('Cogent', 5.24)];
    const base = fixture([a]), after = project(base, [rule('1867', { accountLabel: 'a cuenta' }), rule('5407', { accountLabel: 'familia' })]);
    assert.equal(after.contracts[0].rawIncome, income); assert.equal(after.contracts[0].accountIncomeDeclaration.displayIncome, 0); assert.equal(after.contracts[0].accountLabel, 'a cuenta');
    assert.deepEqual(after.contracts[0].costSources, a.costSources); assert.equal(after.contracts[0].cost, 5.24); assert.deepEqual(after.controls.classificationAdjustment.missingInProjectedMonth, ['5407']);
    invariants(base, after); assert.equal(after.contracts.length, 1);
  }
});
test('identity, allowlist validation and finite native numbers fail closed; no price/date/provider fields allowed', () => {
  const base = fixture();
  for (const rules of [[rule('1'), rule('1')], [rule('01x')], [rule('1', { targetProduct: 'Aire inventado' as any })], [rule('1', { excludeComponents: ['TEMPLUS', 'TEMPLUS'] })], [{ ...rule('1'), price: 10 } as any], [{ ...rule('1'), sourceId: 'invented' } as any], [{ ...rule('1'), startDate: '2026-01-01' } as any]]) assert.throws(() => project(base, rules), /CLASSIFICATION_/);
  for (const expected of [{ expectedClientCode: 'other' }, { expectedProduct: 'other' }, { expectedTariff: 'TRENCALOS 120' }]) assert.throws(() => project(base, [rule('1', expected)]), /POLICY_IDENTITY_MISMATCH/);
  const conflicting = structuredClone(base); conflicting.clients[0].contracts[0].clientCode = 'other'; assert.throws(() => project(conflicting, [rule('1')]), /CLIENT_IDENTITY|CONTRADICTORY/);
  const duplicate = fixture(); duplicate.contracts.push(duplicate.contracts[0]); assert.throws(() => project(duplicate, [rule('1')]), /DUPLICATE_NATIVE_CONTRACT/);
  for (const value of [NaN, Infinity, '10', false]) { const bad = fixture(); bad.contracts[0].rawIncome = value; assert.throws(() => project(bad, [rule('1', { targetProduct: 'Aire Networks' })]), /INVALID_NATIVE_NUMBER/); }
});
test('native basis only, explicit staging; reject compact/reconciled/signed inputs and future Red configuration', () => {
  assert.throws(() => projectClassifier(fixture(), [rule('1')], config, { ...opts, environment: 'PRODUCTION' } as any), /UNAUTHORISED_BASIS/);
  for (const change of [{ mode: 'contratado' }, { controls: { reconciliation: {} } }, { controls: { billedIncome: {} } }, { controls: { runtimePresentation: {} } }]) assert.throws(() => project({ ...fixture(), ...change }, [rule('1')]), /NATIVE_MONTHLY_BASE_REQUIRED/);
  assert.throws(() => project(fixture(), [rule('1')], { ...config, effectiveFrom: '2026-12' }), /FUTURE_RED_CONFIG/);
});
test('null observed amounts stay unknown, explicit raw null never falls back to displayed number', () => {
  const a = row('1'); a.rawIncome = null; a.rawContractedIncome = null;
  const base = fixture([a]), after = project(base, [rule('1', { targetProduct: 'Aire Networks' })]);
  assert.equal(product(after, 'Aire Networks').income, null); assert.equal(product(after, 'Red propia').income, null);
  assert.equal(after.controls.classificationAdjustment.products[0].rawIncome, null); assert.equal(after.contracts[0].rawIncome, null); assert.equal(product(after, 'Aire Networks').contractedIncomePending, true);
});
test('idempotence after JSON roundtrip, exact restore, changed policy/config and financial drift rejected', () => {
  const base = fixture(), rules = [rule('1', { targetProduct: 'Aire Networks', excludeComponents: [...NETWORK_COMPONENTS] })];
  const first = project(base, rules), roundtrip = JSON.parse(JSON.stringify(first));
  assert.strictEqual(project(first, rules), first); assert.deepEqual(project(roundtrip, rules), roundtrip); assert.deepEqual(restoreClassificationProjection(roundtrip), base);
  assert.throws(() => project(first, [rule('1', { targetProduct: 'Telefónica' })]), /POLICY_CHANGED_RESTORE_NATIVE_BASE/);
  assert.throws(() => project(first, rules, { ...config, effectiveFrom: '2026-02' }), /POLICY_CHANGED_RESTORE_NATIVE_BASE/);
  const drift = structuredClone(first); drift.summary.month.income++; assert.throws(() => project(drift, rules), /PROJECTION_DRIFT/);
  const preimage = structuredClone(first); preimage.classificationProjectionBase.roots.products[0].income++; assert.throws(() => restoreClassificationProjection(preimage), /PROJECTION_DRIFT/);
  assert.deepEqual(project(restoreClassificationProjection(first), rules), first);
});
test('core is browser-safe, module-independent, without Prisma, server-only, network or environment access', () => {
  const text = fs.readFileSync(new URL('../lib/rentabilidad/classification-projection.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /from ['"](?:node:|.*prisma|.*server-only|.*classification-(?:cacatua|ip-aire|5022|datos101|bajas|familia|anuales))|process\.env|fetch\(/);
  assert.equal(typeof applyRedComponentesToReport, 'function');
});

test('two source products converging on Aire retain total cents instead of rounding the combined target twice', () => {
  const a = row('1', 'Red propia', 'TRENCALOS 12', 0.004), b = row('2', 'Cablemóvil/Xfera', 'CACATUA', 0.004);
  const base = fixture([a, b]);
  for (const p of base.products) for (const field of ['income', 'contractedIncome', 'forecastIncome']) p[field] = Math.round(p[field] * 100) / 100;
  const after = project(base, [rule('1', { targetProduct: 'Aire Networks' }), rule('2', { targetProduct: 'Aire Networks' })]);
  invariants(base, after); assert.equal(product(after, 'Aire Networks').rawIncome, 0.008); assert.equal(product(after, 'Aire Networks').income, 0);
  assert.equal(after.controls.classificationAdjustment.products.reduce((s: number, p: any) => s + Math.round(p.income * 100), 0), 0);
});
test('direct Cogent invoice survives income transfer when only Templus is excluded; cost provider never renamed', () => {
  const base = fixture([row('1'), row('2')], [source('Cogent', 10, { directContract: '1', allocation: 'DIRECT' })]);
  const after = project(base, [rule('1', { targetProduct: 'Telefónica', excludeComponents: ['TEMPLUS'] })]);
  invariants(base, after); assert.equal(after.contracts[0].product, 'Telefónica'); assert.equal(after.contracts[0].cost, 10);
  assert.equal(after.contracts[0].costSources[0].provider, 'Cogent'); assert.equal(after.contracts[0].costSources[0].method, 'directo documental único');
  assert.equal(projection(after).sourceParts[0].allocated, 10); assert.equal(projection(after).sourceParts[0].unallocated, 0);
  assert.equal(product(after, 'Telefónica').cost, null); assert.equal(after.contracts[0].providerCostPending, true);
});
test('current monthly own metadata is retained; inconsistent product financial basis or census rejects', () => {
  const base = fixture(); base.monthly[1].products[0].monthlyOwnMetadata = 'own-month';
  const after = project(base, [rule('1', { targetProduct: 'Aire Networks' })]);
  assert.equal(after.monthly[1].products[0].monthlyOwnMetadata, 'own-month');
  const bad = structuredClone(fixture()); bad.monthly[1].products = structuredClone(bad.monthly[1].products); bad.monthly[1].products[0].rawIncome++;
  assert.throws(() => project(bad, [rule('1', { targetProduct: 'Aire Networks' })]), /MONTHLY_PRODUCT_BASE_MISMATCH/);
  const mismatch = structuredClone(fixture()); mismatch.monthly[1].contracts = [row('999')]; mismatch.monthly[1].clients = [];
  assert.throws(() => project(mismatch, [rule('1')]), /MONTHLY_CENSUS_MISMATCH/);
});
test('nested-only native report projects once without inventing flat list or another month census', () => {
  const base = fixture(); delete base.contracts; delete base.monthly[1].contracts;
  const after = project(base, [rule('1', { targetProduct: 'Aire Networks' })]);
  assert.equal('contracts' in after, false); assert.equal(after.clients[0].contracts[0].product, 'Aire Networks');
  assert.deepEqual(restoreClassificationProjection(JSON.parse(JSON.stringify(after))), base); invariants(base, after);
});
test('declared family zero without sources remains pending, no validated-zero or payment invented', () => {
  const base = fixture([row('5497', 'Cablemóvil/Xfera', 'CM FIBRA', 0)]);
  const after = project(base, [rule('5497', { accountLabel: 'a cuenta' })]);
  assert.equal(after.contracts[0].cost, 0); assert.equal(after.contracts[0].pendingCost, true); assert.equal(after.contracts[0].marginPct, null);
  assert.equal(after.contracts[0].accountCostBasis.status, 'PENDING_NO_DOCUMENTARY_SOURCE'); assert.equal(after.clients[0].pendingCost, true);
  invariants(base, after);
});
test('legacy native report without componentUsage stays byte-exact through native allocator on replay', () => {
  const base = fixture([row('1'), row('2')], [source('Templus', 10)]);
  const expected = applyRedComponentesToReport(base, config);
  const after = applyRedComponentesToReport(structuredClone(base), config);
  assert.equal(JSON.stringify(after), JSON.stringify(expected));
  assert.equal(after.contracts.some((r: any) => Object.hasOwn(r, 'componentUsage')), false);
  assert.deepEqual(applyRedComponentesToReport(JSON.parse(JSON.stringify(after)), config), after);
});

test('JSON roundtrip retains verified commitments for optional undefined native metadata', () => {
  const base = fixture(); base.optionalNativeMetadata = undefined; base.contracts[0].optionalDateSource = undefined; base.nativeArray = [undefined];
  const rules = [rule('1', { targetProduct: 'Aire Networks', expectedClientCode: undefined })];
  const first = project(base, rules), roundtrip = JSON.parse(JSON.stringify(first));
  assert.strictEqual(project(roundtrip, rules), roundtrip);
  assert.deepEqual(JSON.parse(JSON.stringify(restoreClassificationProjection(roundtrip))), JSON.parse(JSON.stringify(base)));
});
test('signed raw decimal aggregation rounds half away from zero, not each contract row', () => {
  const a = row('1', 'Cablemóvil/Xfera', 'CACATUA', -0.004), b = row('2', 'Cablemóvil/Xfera', 'CACATUA', -0.001), keep = row('3', 'Cablemóvil/Xfera', 'CACATUA', 1);
  const base = fixture([a, b, keep]); product(base, 'Cablemóvil/Xfera').income = 1; product(base, 'Cablemóvil/Xfera').incomeRecurring = 1;
  const after = project(base, [rule('1', { targetProduct: 'Aire Networks' }), rule('2', { targetProduct: 'Aire Networks' })]);
  assert.equal(product(after, 'Aire Networks').rawIncome, -0.005); assert.equal(product(after, 'Aire Networks').income, -0.01);
  assert.equal(product(after, 'Cablemóvil/Xfera').income, 1.01); invariants(base, after);
});
