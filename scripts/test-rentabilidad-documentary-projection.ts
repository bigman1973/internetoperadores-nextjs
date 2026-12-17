import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { projectDocumentaryReport, projectDocumentaryReports, restoreDocumentaryProjection, sealDocumentaryRecomposition, type DocumentaryPlan, type DocumentaryPool } from '../lib/rentabilidad/documentary-projection';

type Row = Record<string, any>;
const opts = { enabled: true, environment: 'STAGING' } as const;
const source = (amount = 100, extra: Row = {}) => ({ source: 'factura:native:linea:0', sourceId: 'native', provider: 'Aire Networks', status: 'REAL', amount, ...extra });
const metric = () => ({ income: 1000, cost: 100, rawCost: 100, knownCost: 100, estimatedCost: 0, rawEstimatedCost: 0, margin: 900, marginPct: 90, personal: 10, afterPersonal: 890, afterPersonalCents: '89000', afterPersonalMarginPct: 89, provisionalMargin: 900, financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE' });
function base(month = '2026-11'): Row {
  const k1 = { contractCode: '1', clientCode: 'C1', product: 'Aire Networks', income: 400, rawIncome: 400, cost: 60, rawCost: 60, estimatedCost: 0, rawEstimatedCost: 0, margin: 340, marginPct: 85, pendingProvider: false, personalCost: 7, costSources: [source(60)] };
  const k2 = { contractCode: '2', clientCode: 'C2', product: 'Telefónica', income: 600, rawIncome: 600, cost: 40, rawCost: 40, estimatedCost: 0, rawEstimatedCost: 0, margin: 560, marginPct: 93.33, personalCost: 3, costSources: [source(40)] };
  const period = () => ({ month, blocks: [{ id: 'IO_TELECOM', ...metric() }, { id: 'DRAXTON', ...metric() }], total: metric() });
  return { period: month, mode: 'real', products: [{ product: 'Aire Networks', ...metric(), sources: [source()] }, { product: 'Telefónica', ...metric(), cost: 0, rawCost: 0, knownCost: 0, sources: [] }],
    clients: [{ clientCode: 'C1', ...metric(), cost: 60, rawCost: 60, contracts: [k1] }, { clientCode: 'C2', ...metric(), cost: 40, rawCost: 40, contracts: [k2] }], contracts: [structuredClone(k1), structuredClone(k2)],
    controls: { sourceHash: 'native-unchanged', structure: { scope: 'four-providers', lines: [] }, reconciliation: { version: 'v5' }, billedIncome: { version: 'v1' } },
    nativeInstallationDocuments: [{ source: 'native-doc', amount: 123 }],
    monthly: [{ month, products: [], consolidated: metric() }, { month: '2026-01', products: [{ product: 'sentinel' }], consolidated: metric() }],
    summary: Object.fromEntries(['month', 'consolidated', 'ioTelecom', 'ytd', 'consolidatedYtd', 'consolidatedAnnual', 'december'].map(k => [k, metric()])),
    consolidated: { month: metric(), ioTelecom: metric(), ytd: metric(), annual: metric(), byMonth: { [month]: metric() } },
    businessBlocks: { months: [period()], selected: period(), ytd: { ...period(), closedThrough: month } } };
}
function pool(extra: Partial<DocumentaryPool> = {}): DocumentaryPool {
  return { key: 'pool', provider: 'Aire Networks', amountCents: 10000, status: 'REAL', source: 'documento:approved', sourceId: 'approved', invoiceNumber: 'FA-1', sourceMonth: '2026-11', description: 'Declaración exacta autorizada', allocations: [{ contractCode: '1', amountCents: 2500 }, { contractCode: '2', amountCents: 5000 }, { structureLabel: 'Estructura grupo LFGD', amountCents: 2500 }], replaceSourceKeys: ['factura:native:linea:0'], ...extra };
}
const plan = (p = pool(), month = '2026-11'): DocumentaryPlan => ({ id: 'test', month, pools: [p], notes: ['source-authorised'], pending: [] });
function error(action: () => unknown, code: string) { assert.throws(action, e => e instanceof Error && e.message === `DOCUMENTARY_${code}`); }

test('disabled and empty calls are strict identity no-ops', () => {
  const b = base(); assert.equal(projectDocumentaryReport(b, [plan()]), b); assert.equal(projectDocumentaryReport(b, [], opts), b);
});
test('whole native pool is removed everywhere and attributed to target products plus structure once', () => {
  const b = base(), before = structuredClone(b), r = projectDocumentaryReport(b, [plan()], opts);
  assert.deepEqual(b, before); assert.equal(r.products[0].cost, 25); assert.equal(r.products[1].cost, 50);
  assert.equal(r.contracts[0].cost, 25); assert.equal(r.contracts[1].cost, 50);
  assert.equal(r.clients[0].cost, 25); assert.equal(r.clients[1].cost, 50);
  assert.equal(r.summary.ioTelecom.cost, 75); assert.equal(r.summary.month.cost, 100);
  assert.equal(r.businessBlocks.selected.blocks[0].cost, 75); assert.equal(r.businessBlocks.selected.total.cost, 100);
  assert.equal(r.controls.documentaryAttribution.byMonth['2026-11'].groupCostDeltaCents, '0');
  assert.equal(r.controls.documentaryStructure.monthly['2026-11'].amountCents, '2500');
  assert.deepEqual(r.controls.structure, b.controls.structure); assert.deepEqual(r.nativeInstallationDocuments, b.nativeInstallationDocuments);
  assert.deepEqual(r.businessBlocks.selected.blocks[1], b.businessBlocks.selected.blocks[1]);
  assert.equal(r.contracts[0].income, b.contracts[0].income); assert.equal(r.contracts[0].personalCost, 7);
});
test('inverse and replay survive JSON roundtrip; changed policy requires explicit restore', () => {
  const b = base(), p = [plan()], r = JSON.parse(JSON.stringify(projectDocumentaryReport(b, p, opts)));
  assert.equal(projectDocumentaryReport(r, p, opts), r); assert.deepEqual(restoreDocumentaryProjection(r), b);
  error(() => projectDocumentaryReport(r, [plan(pool({ description: 'changed' }))], opts), 'POLICY_CHANGED_RESTORE_BASE');
  const restored = restoreDocumentaryProjection(r); assert.equal(projectDocumentaryReport(restored, p, opts).products[0].cost, 25);
});
test('corruption of financial result or inverse fails closed', () => {
  const r = projectDocumentaryReport(base(), [plan()], opts); r.products[0].cost += 1;
  error(() => projectDocumentaryReport(r, [plan()], opts), 'PROJECTION_DRIFT');
  const inverse = projectDocumentaryReport(base(), [plan()], opts); inverse.documentaryProjectionBase.patches[0].present = false;
  error(() => restoreDocumentaryProjection(inverse), 'PROJECTION_DRIFT');
});
test('signed credit keeps negative exact cents and does not become positive', () => {
  const b = base(); b.products[0].cost = b.products[0].rawCost = b.products[0].knownCost = -100; b.products[0].sources = [source(-100)];
  for (const k of [b.contracts[0], b.clients[0].contracts[0]]) { k.cost = k.rawCost = -60; k.costSources = [source(-60)]; }
  for (const k of [b.contracts[1], b.clients[1].contracts[0]]) { k.cost = k.rawCost = -40; k.costSources = [source(-40)]; }
  const p = pool({ amountCents: -10000, allocations: [{ contractCode: '1', amountCents: -6000 }, { structureLabel: 'Estructura', amountCents: -4000 }] });
  const r = projectDocumentaryReport(b, [plan(p)], opts); assert.equal(r.products[0].cost, -60); assert.equal(r.products[1].cost, 0); assert.equal(r.controls.documentaryStructure.lines[0].amountCents, '-4000');
  assert.equal(r.controls.documentaryAttribution.byMonth['2026-11'].groupCostDeltaCents, '0');
});
test('new explicit declaration is a financial change, not false conservation', () => {
  const r = projectDocumentaryReport(base(), [plan(pool({ replaceSourceKeys: [], amountCents: 1000, allocations: [{ contractCode: '1', amountCents: 1000 }] }))], opts);
  assert.equal(r.summary.month.cost, 110); assert.equal(r.controls.documentaryAttribution.pools[0].financialChangeCents, '1000');
  assert.equal(r.controls.documentaryAttribution.pools[0].financialConservation, false); assert.equal(r.controls.documentaryAttribution.pools[0].newDeclaration, true);
});
test('native replacement with changed documentary total exposes signed financial difference', () => {
  const r = projectDocumentaryReport(base(), [plan(pool({ amountCents: 11000, allocations: [{ contractCode: '1', amountCents: 11000 }] }))], opts);
  assert.equal(r.summary.month.cost, 110); assert.equal(r.controls.documentaryAttribution.pools[0].financialChangeCents, '1000');
});
test('partial reservation retains source residual and requires signed guardcaps', () => {
  const b = base(); for (const k of [b.contracts[0], b.clients[0].contracts[0]]) { k.cost = k.rawCost = 10; k.costSources = [source(10)]; }
  for (const k of [b.contracts[1], b.clients[1].contracts[0]]) { k.cost = k.rawCost = 0; k.costSources = []; }
  const p = pool({ amountCents: 1000, replaceSourceKeys: [], reserveFromSource: [{ product: 'Aire Networks', source: 'factura:native:linea:0', sourceId: 'native', amountCents: 1000 }], removeContractSources: [{ contractCode: '1', source: 'factura:native:linea:0', provider: 'Aire Networks', sourceId: 'native' }], allocations: [{ contractCode: '2', amountCents: 1000 }] });
  const r = projectDocumentaryReport(b, [plan(p)], opts); assert.equal(r.products[0].cost, 90); assert.equal(r.products[0].sources[0].amount, 90); assert.equal(r.products[1].cost, 10); assert.equal(r.contracts[0].cost, 0);
  assert.equal(r.summary.month.cost, 100); assert.equal(r.controls.documentaryAttribution.pools[0].financialChangeCents, '0');
  error(() => projectDocumentaryReport(base(), [plan(pool({ amountCents: 11000, replaceSourceKeys: [], reserveFromSource: [{ product: 'Aire Networks', source: 'factura:native:linea:0', sourceId: 'native', amountCents: 11000 }], allocations: [{ structureLabel: 'S', amountCents: 11000 }] }))], opts), 'RESERVATION_EXCEEDS_SOURCE');
});
test('Xfera exact contract removal relocates only its cost to structure and preserves group budget', () => {
  const b = base(), x = source(10, { provider: 'XFERA MÓVILES, S.A.U.', source: 'factura:xfera:linea:0', sourceId: 'xfera' });
  b.products.push({ product: 'Cablemóvil/Xfera', cost: 10, rawCost: 10, estimatedCost: 0, sources: [x] });
  for (const k of [b.contracts[0], b.clients[0].contracts[0]]) { k.cost = k.rawCost = 70; k.costSources.push(x); }
  const p = pool({ replaceSourceKeys: [], amountCents: 0, allocations: [{ structureLabel: 'S', amountCents: 0 }], removeContractSources: [{ contractCode: '1', source: x.source, provider: x.provider, sourceId: x.sourceId }] });
  const r = projectDocumentaryReport(b, [plan(p)], opts); assert.equal(r.contracts[0].cost, 60); assert.equal(r.products[2].cost, 0);
  assert.equal(r.controls.documentaryStructure.monthly['2026-11'].amountCents, '1000'); assert.equal(r.summary.month.cost, 100);
  assert.equal(r.controls.documentaryAttribution.byMonth['2026-11'].groupCostDeltaCents, '0');
});
test('unknown income remains null-margin, never replaced by contracted revenue', () => {
  const b = base(); for (const k of [b.contracts[0], b.clients[0].contracts[0]]) { k.income = k.rawIncome = null; k.contractedIncome = 400; }
  const r = projectDocumentaryReport(b, [plan()], opts); assert.equal(r.contracts[0].income, null); assert.equal(r.contracts[0].margin, null); assert.equal(r.contracts[0].marginPct, null);
});
test('family/absent contracts must be explicitly structure, no fabricated census', () => {
  const p = pool({ allocations: [{ structureLabel: 'Familia sin contrato', amountCents: 10000 }] });
  const r = projectDocumentaryReport(base(), [plan(p)], opts); assert.equal(r.contracts.length, 2); assert.equal(r.controls.documentaryStructure.lines[0].amountCents, '10000');
  error(() => projectDocumentaryReport(base(), [plan(pool({ allocations: [{ contractCode: 'absent', amountCents: 10000 }] }))], opts), 'ABSENT_CONTRACT');
});
test('allocation sum, duplicate target, fractional cents and signed mismatch reject', () => {
  error(() => projectDocumentaryReport(base(), [plan(pool({ allocations: [{ contractCode: '1', amountCents: 9999 }] }))], opts), 'ALLOCATION_SUM');
  error(() => projectDocumentaryReport(base(), [plan(pool({ allocations: [{ contractCode: '1', amountCents: 5000 }, { contractCode: '1', amountCents: 5000 }] }))], opts), 'DUPLICATE_ALLOCATION');
  error(() => projectDocumentaryReport(base(), [plan(pool({ amountCents: 1.5 }))], opts), 'UNSAFE_CENTS');
  error(() => projectDocumentaryReport(base(), [plan(pool({ allocations: [{ contractCode: '1', amountCents: -10000 }] }))], opts), 'ALLOCATION_SIGN');
});
test('generic key shared by providers never removes foreign supplier or guesses an identity', () => {
  const b = base(), foreign = source(5, { provider: 'Other supplier' }); b.products[1].sources = [foreign];
  const r = projectDocumentaryReport(b, [plan()], opts); assert.deepEqual(r.products[1].sources[0], foreign);
  const duplicate = base(); duplicate.products[1].sources = [source()];
  error(() => projectDocumentaryReport(duplicate, [plan()], opts), 'SOURCE_IDENTITY_UNPROVEN');
  error(() => projectDocumentaryReport(base(), [plan(pool({ replaceSourceKeys: ['missing'] }))], opts), 'SOURCE_IDENTITY_UNPROVEN');
});
test('two pools cannot spend same native source; wildcard and false provider retirement reject', () => {
  const p = plan(); p.pools.push(pool({ key: 'second', source: 'documento:second' })); error(() => projectDocumentaryReport(base(), [p], opts), 'SOURCE_CONSUMED_TWICE');
  error(() => projectDocumentaryReport(base(), [plan(pool({ replaceSourceKeys: ['*'] }))], opts), 'POOL_SHAPE');
  error(() => projectDocumentaryReport(base(), [plan(pool({ replaceProviderOnContractCodes: ['1'] }))], opts), 'EXACT_XFERA_SOURCE_REQUIRED');
});
test('Draxton target, contracted basis, annual layer and inconsistent monthly input reject', () => {
  const b = base(); b.contracts[0].product = b.clients[0].contracts[0].product = 'Draxton IT'; error(() => projectDocumentaryReport(b, [plan()], opts), 'PROTECTED_DRAXTON');
  error(() => projectDocumentaryReport({ ...base(), mode: 'contratado' }, [plan()], opts), 'OWN_MONTH_BEFORE_ANNUAL_REQUIRED');
  const annual = base(); annual.controls.annualServices = {}; error(() => projectDocumentaryReport(annual, [plan()], opts), 'OWN_MONTH_BEFORE_ANNUAL_REQUIRED');
  error(() => projectDocumentaryReport(base(), [plan(pool(), '2026-10')], opts), 'PLAN_MONTH_OR_SHAPE');
});
test('own-month batch retains historical source budgets and never reuses December census', () => {
  const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`), bs = months.map(m => base(m));
  const rs = projectDocumentaryReports(bs, r => [plan(pool({ sourceMonth: r.period }), r.period)], opts);
  for (let i = 0; i < rs.length; i++) { const r = rs[i]; assert.equal(r.period, months[i]); assert.equal(r.controls.documentaryStructure.lines[0].month, months[i]); assert.deepEqual(restoreDocumentaryProjection(r), bs[i]); }
  assert.deepEqual(rs[1].monthly[1], bs[1].monthly[1]);
});
test('open-month YTD stays unchanged while own monthly/selected totals change', () => {
  const b = base(); b.businessBlocks.ytd.closedThrough = '2026-10';
  const r = projectDocumentaryReport(b, [plan(pool({ replaceSourceKeys: [], amountCents: 1000, allocations: [{ contractCode: '1', amountCents: 1000 }] }))], opts);
  assert.equal(r.summary.month.cost, 110); assert.equal(r.summary.ytd.cost, 100); assert.equal(r.businessBlocks.ytd.total.cost, 100); assert.equal(r.controls.documentaryStructure.yearly.amountCents, '0');
});

test('two partial pools may reserve disjoint cents, never overdraw the shared exact source', () => {
  const b = base(); for (const k of [...b.contracts, ...b.clients.flatMap((c: Row) => c.contracts)]) { k.cost = k.rawCost = 0; k.costSources = []; }
  const partial = (key: string, n: number) => pool({ key, source: `documento:${key}`, replaceSourceKeys: [], amountCents: n, reserveFromSource: [{ product: 'Aire Networks', source: 'factura:native:linea:0', sourceId: 'native', amountCents: n }], allocations: [{ contractCode: '1', amountCents: n }] });
  const p = plan(partial('part-a', 3000)); p.pools.push(partial('part-b', 4000));
  const r = projectDocumentaryReport(b, [p], opts); assert.equal(r.products[0].cost, 100); assert.equal(r.products[0].sources[0].amount, 30); assert.equal(r.contracts[0].cost, 70); assert.equal(r.summary.month.cost, 100);
  const overdraft = plan(partial('part-a', 6000)); overdraft.pools.push(partial('part-b', 6000));
  error(() => projectDocumentaryReport(b, [overdraft], opts), 'RESERVATION_EXCEEDS_SOURCE');
});
test('partial reservation cannot silently duplicate old full contract attribution', () => {
  const p = pool({ replaceSourceKeys: [], amountCents: 1000, reserveFromSource: [{ product: 'Aire Networks', source: 'factura:native:linea:0', sourceId: 'native', amountCents: 1000 }], allocations: [{ contractCode: '1', amountCents: 1000 }] });
  error(() => projectDocumentaryReport(base(), [plan(p)], opts), 'NATIVE_ATTRIBUTION_EXCEEDS_RESIDUAL');
});
test('same key but conflicting sourceId contract attribution remains untouched', () => {
  const b = base(), unrelated = source(5, { sourceId: 'different-native' });
  for (const k of [b.contracts[1], b.clients[1].contracts[0]]) { k.cost = k.rawCost = 45; k.costSources.push(unrelated); }
  const r = projectDocumentaryReport(b, [plan()], opts); assert.equal(r.contracts[1].cost, 55); assert.deepEqual(r.contracts[1].costSources[0], unrelated);
});
test('estimated budget to REAL changes known/estimate, not group total or income', () => {
  const b = base(); b.products[0].sources = [source(100, { status: 'ESTIMADO' })]; b.products[0].cost = b.products[0].rawCost = b.products[0].knownCost = 0; b.products[0].estimatedCost = b.products[0].rawEstimatedCost = 100;
  for (const k of [...b.contracts, ...b.clients.flatMap((c: Row) => c.contracts)]) { const n = k.cost; k.cost = k.rawCost = 0; k.estimatedCost = k.rawEstimatedCost = n; k.costSources = [source(n, { status: 'ESTIMADO' })]; }
  const r = projectDocumentaryReport(b, [plan()], opts);
  assert.equal(r.products[0].cost, 25); assert.equal(r.products[0].estimatedCost, 0); assert.equal(r.products[1].cost, 50);
  assert.equal(r.summary.month.cost, 100); assert.equal(r.controls.documentaryAttribution.groupKnownDeltaCents, '10000');
  assert.equal(r.controls.documentaryAttribution.knownDeltaCents, '7500'); assert.equal(r.summary.month.income, b.summary.month.income);
});
test('negative EST reversal is explicit signed adjustment and inverse preserves original native source', () => {
  const p = pool({ key: 'reversal', replaceSourceKeys: [], status: 'ESTIMADO', amountCents: -3895, allocations: [{ contractCode: '1', amountCents: -3895 }] });
  const b = base(), r = projectDocumentaryReport(b, [plan(p)], opts); assert.equal(r.products[0].estimatedCost, -38.95); assert.equal(r.summary.month.cost, 61.05);
  assert.deepEqual(r.products[0].sources[0], b.products[0].sources[0]); assert.deepEqual(restoreDocumentaryProjection(r), b);
});
test('aggregate corruption, absence of controls and inconsistent mirror are handled explicitly', () => {
  const r = projectDocumentaryReport(base(), [plan()], opts); r.businessBlocks.ytd.total.cost += 1; error(() => restoreDocumentaryProjection(r), 'PROJECTION_DRIFT');
  const b = base(); delete b.controls; const without = projectDocumentaryReport(b, [plan()], opts); assert.deepEqual(restoreDocumentaryProjection(without), b);
  const mismatch = base(); mismatch.contracts[0].cost = 1; mismatch.contracts[0].rawCost = 1; error(() => projectDocumentaryReport(mismatch, [plan()], opts), 'DUPLICATE_OR_CONTRADICTORY_CONTRACT');
});
test('cents beyond safe integer and per-source reserve amount mismatch reject before financial application', () => {
  error(() => projectDocumentaryReport(base(), [plan(pool({ amountCents: Number.MAX_SAFE_INTEGER + 1 }))], opts), 'UNSAFE_CENTS');
  error(() => projectDocumentaryReport(base(), [plan(pool({ amountCents: 1000, replaceSourceKeys: [], reserveFromSource: [{ product: 'Aire Networks', source: 'factura:native:linea:0', sourceId: 'native', amountCents: 999 }], allocations: [{ contractCode: '1', amountCents: 1000 }] }))], opts), 'RESERVATION_BUDGET');
});

test('existing exact document cannot be added again without consuming its source identity', () => {
  const p = pool({ source: 'factura:native:linea:0', sourceId: 'native', replaceSourceKeys: [] });
  error(() => projectDocumentaryReport(base(), [plan(p)], opts), 'DOCUMENT_ALREADY_PRESENT_REQUIRES_EXACT_REPLACEMENT');
});
test('opposite signed reservation is not a refund authority on a positive native pool', () => {
  const b = base(); for (const k of [...b.contracts, ...b.clients.flatMap((c: Row) => c.contracts)]) { k.cost = k.rawCost = 0; k.costSources = []; }
  const p = pool({ replaceSourceKeys: [], amountCents: -1000, reserveFromSource: [{ product: 'Aire Networks', source: 'factura:native:linea:0', sourceId: 'native', amountCents: -1000 }], allocations: [{ structureLabel: 'S', amountCents: -1000 }] });
  error(() => projectDocumentaryReport(b, [plan(p)], opts), 'RESERVATION_SIGN');
});

test('unknown native product total cannot be silently converted to known zero plus declaration', () => {
  const b = base(); b.products[0].rawCost = b.products[0].cost = null;
  error(() => projectDocumentaryReport(b, [plan()], opts), 'PRODUCT_COST_BASIS_UNKNOWN');
});
test('distinct pool keys cannot masquerade as one documentary provider/source/sourceId identity', () => {
  const p = plan(); p.pools.push(pool({ key: 'different-key', replaceSourceKeys: [] }));
  error(() => projectDocumentaryReport(base(), [p], opts), 'DUPLICATE_DOCUMENTARY_IDENTITY');
});

test('whole-source replay may preserve the exact native identity without false residual over-attribution', () => {
  const b = base(), p = pool({ source: 'factura:native:linea:0', sourceId: 'native', allocations: [{ contractCode: '1', amountCents: 10000 }] });
  const r = projectDocumentaryReport(b, [plan(p)], opts);
  assert.equal(r.products[0].cost, 100); assert.equal(r.products[0].sources.length, 1);
  assert.equal(r.contracts[0].cost, 100); assert.equal(r.contracts[1].cost, 0);
  assert.deepEqual(restoreDocumentaryProjection(r), b);
});
test('explicit partial residual replay removes every old attribution and preserves native residual identity', () => {
  const b = base(); b.contracts[1].product = b.clients[1].contracts[0].product = 'Aire Networks';
  const ref = { product: 'Aire Networks', source: 'factura:native:linea:0', sourceId: 'native', amountCents: 1000 };
  const p = pool({ replaceSourceKeys: [], amountCents: 1000, allocations: [{ structureLabel: 'S', amountCents: 1000 }], reserveFromSource: [ref], removeContractSources: ['1', '2'].map(contractCode => ({ contractCode, source: ref.source, sourceId: ref.sourceId, provider: 'Aire Networks' })), replayResidual: [{ ...ref, amountCents: 9000, allocations: [{ contractCode: '1', amountCents: 5400 }, { contractCode: '2', amountCents: 3600 }] }] });
  const r = projectDocumentaryReport(b, [plan(p)], opts);
  assert.equal(r.products[0].sources[0].amount, 90); assert.equal(r.contracts[0].cost, 54); assert.equal(r.contracts[1].cost, 36);
  assert.equal(r.controls.documentaryAttribution.groupCostDeltaCents, '0'); assert.deepEqual(restoreDocumentaryProjection(r), b);
  const badSum = structuredClone(p); badSum.replayResidual![0].allocations[0].amountCents--;
  error(() => projectDocumentaryReport(b, [plan(badSum)], opts), 'RESIDUAL_REPLAY_SUM');
  const noWithdrawal = structuredClone(p); noWithdrawal.removeContractSources = [];
  error(() => projectDocumentaryReport(b, [plan(noWithdrawal)], opts), 'RESIDUAL_OLD_ATTRIBUTION_NOT_WITHDRAWN');
  const wrongBudget = structuredClone(p); wrongBudget.replayResidual![0].amountCents = 8999;
  error(() => projectDocumentaryReport(b, [plan(wrongBudget)], opts), 'RESIDUAL_REPLAY_BUDGET');
});
test('partial AUTO reservation is scoped by exact provider even when key collides within product', () => {
  const b = base();
  for (const k of [...b.contracts, ...b.clients.flatMap((c: Row) => c.contracts)]) { k.cost = k.rawCost = 0; k.costSources = []; }
  b.products[0].sources = [source(100, { source: 'AUTO_LAST_KNOWN_EXTERNAL' }), source(7, { source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: 'RIPE', sourceId: undefined })];
  const p = pool({ replaceSourceKeys: [], amountCents: 1000, allocations: [{ structureLabel: 'S', amountCents: 1000 }], reserveFromSource: [{ product: 'Aire Networks', source: 'AUTO_LAST_KNOWN_EXTERNAL', amountCents: 1000 }] });
  const r = projectDocumentaryReport(b, [plan(p)], opts);
  assert.deepEqual(r.products[0].sources.find((s: Row) => s.provider === 'RIPE'), b.products[0].sources[1]);
  assert.equal(r.products[0].sources.find((s: Row) => s.provider === 'Aire Networks').amount, 90);
});

function pendingPlan(amountCents = 1000): DocumentaryPlan {
  return { id: 'telefonica-lineas', month: '2026-11', notes: [], pending: ['Destinatario pendiente de verificar'],
    pools: [pool({ key: 'pending-phone', source: 'declaracion:pending-phone', replaceSourceKeys: [], amountCents,
      allocations: [{ pendingLabel: 'Telefónica pendiente verificar — 973000001', pendingProduct: 'Telefónica', amountCents }] })] };
}
test('carrier pending cost remains known in native product, never client or structure', () => {
  const b = base(), before = structuredClone(b), r = projectDocumentaryReport(b, [pendingPlan()], opts);
  assert.deepEqual(b, before); assert.deepEqual(r.clients, b.clients); assert.deepEqual(r.contracts, b.contracts);
  assert.equal(r.products[1].cost, 10); assert.equal(r.products[1].estimatedCost, 0);
  assert.equal(r.summary.month.cost, 110); assert.equal(r.summary.ioTelecom.cost, 110);
  assert.equal(r.controls.documentaryStructure.lines.length, 0);
  assert.equal(r.controls.documentaryAttribution.pendingRecipientCents, '1000');
  assert.equal(r.controls.documentaryAttribution.pools[0].clientAssignedCents, '0');
  assert.equal(r.controls.documentaryAttribution.pools[0].pendingRecipientCents, '1000');
  assert.equal(r.controls.documentaryAttribution.pools[0].structureCents, '0');
  assert.equal(r.products[1].sources[0].recipientPending, true);
  assert.equal(r.controls.documentaryAttribution.pendingLines[0].product, 'Telefónica');
});
test('carrier pending allocation restores and replays after JSON serialization', () => {
  const b = base(), ps = [pendingPlan()], r = JSON.parse(JSON.stringify(projectDocumentaryReport(b, ps, opts)));
  assert.deepEqual(restoreDocumentaryProjection(r), b);
  assert.equal(projectDocumentaryReport(r, ps, opts), r);
  const corrupt = structuredClone(r); corrupt.controls.documentaryAttribution.pendingLines[0].amountCents = '999';
  error(() => restoreDocumentaryProjection(corrupt), 'PROJECTION_DRIFT');
});
test('carrier pending destination has explicit narrow policy, no protected or fabricated product', () => {
  const invalid = (change: (p: DocumentaryPlan) => void, code: string) => {
    const p = pendingPlan(); change(p); error(() => projectDocumentaryReport(base(), [p], opts), code);
  };
  invalid(p => { p.id = 'test'; }, 'PENDING_ALLOCATION_POLICY');
  invalid(p => { p.pools[0].status = 'ESTIMADO'; }, 'PENDING_ALLOCATION_POLICY');
  invalid(p => { p.pools[0].allocations[0].pendingProduct = 'Draxton IT'; }, 'PENDING_ALLOCATION_POLICY');
  invalid(p => { p.pools[0].allocations[0].pendingProduct = 'Missing'; }, 'PENDING_ALLOCATION_POLICY');
  invalid(p => { delete p.pools[0].allocations[0].pendingProduct; }, 'ALLOCATION_TARGET');
  invalid(p => { p.pools[0].allocations[0].contractCode = '1'; }, 'ALLOCATION_TARGET');
  invalid(p => { p.pools[0].allocations[0].structureLabel = 'Structure'; }, 'ALLOCATION_TARGET');
  const october = base('2026-10'), p = pendingPlan(); p.month = '2026-10';
  error(() => projectDocumentaryReport(october, [p], opts), 'PENDING_ALLOCATION_POLICY');
});
test('pending supplier pool still withdraws old source exactly once and preserves unrelated suppliers', () => {
  const b = base(), p = pendingPlan(10000); p.pools[0].replaceSourceKeys = ['factura:native:linea:0'];
  const unrelated = source(7, { provider: 'Other supplier', sourceId: 'other' }); b.products[1].sources.push(unrelated);
  const r = projectDocumentaryReport(b, [p], opts);
  assert.equal(r.products[0].cost, 0); assert.equal(r.products[1].cost, 100);
  assert.equal(r.contracts[0].cost, 0); assert.equal(r.contracts[1].cost, 0);
  assert.equal(r.summary.month.cost, 100); assert.equal(r.controls.documentaryAttribution.groupCostDeltaCents, '0');
  assert.deepEqual(r.products[1].sources[0], unrelated);
  assert.equal(r.controls.documentaryAttribution.pendingRecipientCents, '10000');
  assert.equal(r.controls.documentaryStructure.monthly['2026-11'].amountCents, '0');
});
test('pending allocation retains sum, sign and duplicate validation', () => {
  const p = pendingPlan(); p.pools[0].allocations[0].amountCents = 999;
  error(() => projectDocumentaryReport(base(), [p], opts), 'ALLOCATION_SUM');
  const duplicate = pendingPlan(); duplicate.pools[0].allocations.push({ ...duplicate.pools[0].allocations[0] });
  error(() => projectDocumentaryReport(base(), [duplicate], opts), 'DUPLICATE_ALLOCATION');
  const signed = pendingPlan(); signed.pools[0].allocations[0].amountCents = -1000;
  error(() => projectDocumentaryReport(base(), [signed], opts), 'ALLOCATION_SIGN');
});

// Independent oracle: preserve the pre-optimization serializer and diff order.
function legacyCpuStable(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(legacyCpuStable).join(',')}]`;
  const row = value as Record<string, unknown>;
  return `{${Object.keys(row).filter(key => row[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${legacyCpuStable(row[key])}`).join(',')}}`;
}
const legacyCpuHash = (value: unknown) => createHash('sha256').update(legacyCpuStable(value)).digest('hex');
type CpuPatch = { path: Array<string | number>; present: boolean; value?: unknown; afterHash: string };
function legacyCpuPatches(before: Row, after: Row): CpuPatch[] {
  const patches: CpuPatch[] = [];
  const diff = (left: unknown, right: unknown, path: Array<string | number>, present = true) => {
    if (legacyCpuHash(left) === legacyCpuHash(right)) return;
    if (left && right && typeof left === 'object' && typeof right === 'object' && Array.isArray(left) === Array.isArray(right)
      && (!Array.isArray(left) || left.length === (right as unknown[]).length)) {
      const l = left as Record<string, unknown>, r = right as Record<string, unknown>;
      for (const key of new Set([...Object.keys(l), ...Object.keys(r)])) diff(l[key], r[key], [...path, Array.isArray(left) ? Number(key) : key], Object.prototype.hasOwnProperty.call(l, key));
    } else patches.push({ path, present, ...(present ? { value: structuredClone(left) } : {}), afterHash: legacyCpuHash(right) });
  };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) if (key !== 'documentaryProjectionBase') diff(before[key], after[key], [key], Object.prototype.hasOwnProperty.call(before, key));
  return patches;
}
function assertCpuRecomposition(projected: Row, recomposed: Row) {
  const original = restoreDocumentaryProjection(projected), expected = legacyCpuPatches(original, recomposed);
  const result = sealDocumentaryRecomposition(projected, recomposed);
  assert.equal(JSON.stringify(result.documentaryProjectionBase.patches), JSON.stringify(expected));
  assert.equal(result.documentaryProjectionBase.patchHash, legacyCpuHash(expected));
  assert.deepEqual(JSON.parse(JSON.stringify(restoreDocumentaryProjection(result))), JSON.parse(JSON.stringify(original)));
}
test('CPU recomposition keeps full legacy patches for large JSON containers', () => {
  const b = base(); b.cpuMirror = { rows: Array.from({ length: 2000 }, (_, i) => ({ id: i, nested: { value: i / 100, absent: undefined }, labels: ['A', 'B'] })) };
  const projected = projectDocumentaryReport(b, [plan()], opts), recomposed = structuredClone(projected);
  recomposed.cpuMirror.rows[1999].nested.value = -5.25;
  recomposed.cpuMirror.rows[123].labels[1] = 'C';
  assertCpuRecomposition(projected, recomposed);
});
test('CPU recomposition keeps absent/null, -0 and dense-array legacy semantics', () => {
  const b = base(); b.cpuMirror = { a: undefined, b: null, zero: -0, rows: [{ value: null }, { value: 5 }] };
  const projected = projectDocumentaryReport(b, [plan()], opts), recomposed = structuredClone(projected);
  delete recomposed.cpuMirror.a; recomposed.cpuMirror.zero = 0; recomposed.cpuMirror.rows[0].value = -3;
  recomposed.cpuMirror.newValue = null;
  assertCpuRecomposition(projected, recomposed);
});
test('CPU recomposition retains legacy fallback for sparse arrays and dates', () => {
  const b = base(); b.cpuMirror = { sparse: [, 5], date: new Date('2026-01-01T00:00:00Z') };
  const projected = projectDocumentaryReport(b, [plan()], opts), recomposed = structuredClone(projected);
  recomposed.cpuMirror.sparse[1] = 6; recomposed.cpuMirror.date = new Date('2026-01-01T00:00:00Z');
  assertCpuRecomposition(projected, recomposed);
});
