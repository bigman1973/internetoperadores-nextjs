import assert from 'node:assert/strict';
import test from 'node:test';
import { projectBilledIncomeReport, restoreBilledIncomeProjection, normalizeBilledIncomeClientCode, type BilledIncomeProjectionCensus } from '../lib/rentabilidad/billed-income-projection';
import type { BilledLineIncomeInput } from '../lib/rentabilidad/billed-line-income';

type Row = Record<string, any>;
const clone = <T>(v: T): T => structuredClone(v);
const metric = (income = 8.1, cost: number | null = 2): Row => ({ income, rawIncome: income, knownIncome: income, cost, rawCost: cost, estimatedCost: 0, rawEstimatedCost: 0, incomeRecurring: income, incomeOneOff: 0, incomeIT: 0, margin: cost === null ? null : income - cost, marginPct: 1, provisionalMargin: cost === null ? null : income - cost, provisionalMarginPct: 1, afterPersonal: cost === null ? null : income - cost - 1, afterPersonalCents: cost === null ? null : String(Math.round((income - cost - 1) * 100)), afterPersonalMarginPct: 1, allocatedPersonalCents: '100', personal: 1, personalDetails: [{ synthetic: true, contribution: 4 }], contractedIncome: 80, forecastIncome: 90, pending: false, incomePending: false, pendingCost: false });
function fixture(): Row {
  const contract = { ...metric(), contractCode: '3981', clientCode: '1', product: 'Synthetic product', costSources: [{ source: 'synthetic-only', amount: 2 }], reconciliationBase: { values: { arbitrary: true }, absent: [] } };
  const products = [{ ...metric(18.1), product: 'Synthetic product', sources: [{ source: 'retained-reference', amount: 10 }] }];
  const clients = [{ ...metric(), clientCode: '1', contracts: [contract] }], global = { ...metric(1000), id: 'TOTAL' };
  return { mode: 'real', period: '2026-11', products, clients, contracts: [clone(contract)], monthly: [{ month: '2026-10', products: clone(products), consolidated: clone(global) }, { month: '2026-11', products: clone(products), consolidated: clone(global) }], controls: { sourceHash: 'sealed-report-unrelated', untouched: true }, summary: { month: clone(global), consolidated: clone(global) }, consolidated: { month: clone(global) }, businessBlocks: { selected: clone(global) }, books: { income: 1000 }, ledger: clone(global), TOTAL: clone(global), personal: [{ synthetic: 'individual-untouched' }] };
}
const line = (changes: Partial<BilledLineIncomeInput> = {}): BilledLineIncomeInput => ({ invoiceId: 'SYNTHETIC-INVOICE', lineId: 'SOURCE-1', quantity: '45', unitPrice: '8.10', discountKind: 'NONE', contractCode: '3981', invoiceDate: '2026-11-03', ...changes });
const census = (lines = [line()], baseNet = '364.50'): BilledIncomeProjectionCensus => ({ month: '2026-11', complete: true, sourceHash: 'a'.repeat(64), invoices: [{ invoiceId: 'SYNTHETIC-INVOICE', number: 'SYNTHETIC/1', clientCode: 'ISP000001', baseNet, lines, detailExhaustive: true }] });
const contract = (r: Row) => r.clients[0].contracts[0];
const controls = (r: Row) => r.controls.billedIncome;
function frozen<T>(v: T): T { if (v && typeof v === 'object') { Object.values(v).forEach(frozen); Object.freeze(v); } return v; }

test('3981 synthetic quantity 45 replaces unit income once; deltas preserve unscoped references', () => {
  const before = frozen(fixture()), source = frozen(census()), r = projectBilledIncomeReport(before, source);
  assert.equal(contract(r).income, 364.5); assert.equal(contract(r).billedIncome.quantity, '45');
  assert.equal(contract(r).billedIncome.originalIncomeCents, '810'); assert.equal(contract(r).billedIncome.deltaCents, '35640');
  assert.equal(r.products[0].income, 374.5); assert.equal(r.clients[0].income, 364.5); assert.equal(r.contracts[0].income, 364.5);
  assert.equal(r.monthly[1].products[0].income, 374.5); assert.deepEqual(r.monthly[0], before.monthly[0]);
  assert.equal(controls(r).linkedNetCents, '36450'); assert.equal(controls(r).headerNetCents, '36450'); assert.equal(controls(r).productResidualCents, '-1000');
  assert.equal(controls(r).roundingResidualCents, '0'); assert.equal(controls(r).differences.length, 1);
  assert.deepEqual(projectBilledIncomeReport(r, source), r); assert.deepEqual(restoreBilledIncomeProjection(r), before);
  assert.deepEqual(restoreBilledIncomeProjection(JSON.parse(JSON.stringify(r))), before);
});
test('all global books, total, blocks, consolidated, personal and forecast surfaces are unchanged', () => {
  const before = fixture(), r = projectBilledIncomeReport(before, census());
  for (const k of ['summary', 'consolidated', 'businessBlocks', 'books', 'ledger', 'TOTAL', 'personal']) assert.deepEqual(r[k], before[k]);
  for (const k of ['personal', 'allocatedPersonalCents', 'personalDetails', 'costSources', 'reconciliationBase', 'contractedIncome', 'forecastIncome', 'cost', 'rawCost', 'estimatedCost']) assert.deepEqual(contract(r)[k], contract(before)[k]);
  assert.equal(contract(r).margin, 362.5); assert.equal(contract(r).afterPersonal, 361.5); assert.equal(contract(r).afterPersonalCents, '36150');
  assert.equal(contract(r).marginPct, 99.45); assert.equal(contract(r).afterPersonalMarginPct, 99.18);
});
test('identical source duplicate is idempotent; distinct equal-value line identities survive', () => {
  const a = line(), r = projectBilledIncomeReport(fixture(), census([a, clone(a)]));
  assert.equal(contract(r).income, 364.5); assert.equal(controls(r).duplicateLineCount, 1); assert.equal(contract(r).billedIncome.lines.length, 1);
  const s = census(); s.invoices = [...s.invoices, clone(s.invoices[0])];
  assert.equal(controls(projectBilledIncomeReport(fixture(), s)).duplicateInvoiceCount, 1);
  const twins = projectBilledIncomeReport(fixture(), census([line({ quantity: '1' }), line({ lineId: 'SOURCE-2', quantity: '1' })], '16.20'));
  assert.equal(contract(twins).income, 16.2); assert.equal(contract(twins).billedIncome.lines.length, 2);
});
test('credits and signed amount/percentage discounts replace, never append or infer signs', () => {
  for (const [l, base, expected] of [[line({ discountKind: 'AMOUNT', discountAmount: '4.50' }), '360.00', 360], [line({ discountKind: 'PERCENT', discountPercent: '10' }), '328.05', 328.05], [line({ quantity: '-45', discountKind: 'AMOUNT', discountAmount: '-4.50' }), '-360', -360]] as const) {
    const r = projectBilledIncomeReport(fixture(), census([l], base)); assert.equal(contract(r).income, expected); assert.deepEqual(projectBilledIncomeReport(r, census([l], base)), r);
  }
});
test('missing/invalid quantities, prices, discount semantics, explicit mismatch and detail/base fail closed', () => {
  for (const patch of [{ quantity: null }, { quantity: '' }, { unitPrice: null }, { quantity: 'invalid' }, { discountKind: 'UNKNOWN' }, { explicitNet: '364.5001' }, { quantity: 45 }]) {
    const before = fixture(); assert.strictEqual(projectBilledIncomeReport(before, census([line(patch as any)])), before);
  }
  for (const patch of [{ lines: null }, { detailExhaustive: false }, { baseNet: '364.5001' }, { baseNet: null }, { lines: [line({ invoiceId: 'OTHER' })] }, { lines: [line(), line({ unitPrice: '9' })] }]) {
    const before = fixture(), s = census(); Object.assign(s.invoices[0], patch); assert.strictEqual(projectBilledIncomeReport(before, s), before);
  }
});
test('incomplete, invalid month/hash, foreign date, duplicate header conflict and contracted mode are no-ops', () => {
  for (const patch of [{ complete: false }, { month: '2026-10' }, { sourceHash: 'bad' }, { sourceHash: '' }, { month: '2026-13' }]) { const before = fixture(); assert.strictEqual(projectBilledIncomeReport(before, { ...census(), ...patch }), before); }
  const previous = projectBilledIncomeReport(fixture(), census()); assert.strictEqual(projectBilledIncomeReport(previous, { ...census(), complete: false }), previous);
  const a = fixture(); a.mode = 'contratado'; assert.strictEqual(projectBilledIncomeReport(a, census()), a);
  const b = fixture(); assert.strictEqual(projectBilledIncomeReport(b, census([line({ invoiceDate: '2026-10-31' })])), b);
  const c = fixture(), s = census(); s.invoices = [...s.invoices, { ...clone(s.invoices[0]), clientCode: '2' }]; assert.strictEqual(projectBilledIncomeReport(c, s), c);
});
test('unlinked/unknown/inconsistent contracts remain explicit without fictitious rows or partial replacement', () => {
  for (const patch of [{ contractCode: null }, { contractCode: 'UNKNOWN' }, { clientId: 'ISP000002' }]) {
    const before = fixture(), r = projectBilledIncomeReport(before, census([line(patch)]));
    assert.deepEqual(contract(r), contract(before)); assert.equal(r.products.length, before.products.length);
    assert.equal(controls(r).unlinkedNetCents, '36450'); assert.equal(controls(r).unallocated.length, 1); assert.equal(controls(r).residualProductCreated, false);
  }
  const r = projectBilledIncomeReport(fixture(), census([line({ quantity: '1' }), line({ lineId: 'SOURCE-2', quantity: '1', clientId: '2' })], '16.20'));
  assert.equal(contract(r).income, 8.1); assert.equal(controls(r).unallocated.length, 2); assert.equal(controls(r).linkedNetCents, '0');
});
test('non-billed contract reference and Zoom/native annual product are not reimputed', () => {
  const before = fixture(), zoom = { ...metric(500), product: 'Zoom', contractCode: 'SYNTHETIC-ZOOM', clientCode: '1' };
  before.clients[0].contracts.push(zoom); before.contracts.push(clone(zoom)); before.products.push({ ...metric(750), product: 'Zoom', periodBasis: 'INVOICE_MONTH_ZOOM_VICTOR_20261206' });
  const empty = projectBilledIncomeReport(before, { ...census(), invoices: [] }); assert.deepEqual(empty.clients, before.clients); assert.deepEqual(empty.products, before.products);
  const s = census([line({ contractCode: 'SYNTHETIC-ZOOM', productId: 'ZOOM' })]), r = projectBilledIncomeReport(before, s);
  assert.deepEqual(r.clients, before.clients); assert.deepEqual(r.products, before.products); assert.equal(controls(r).policyExcludedNetCents, '36450');
});
test('unknown cost/pending stays null, zero income percentages null, no unknown-as-zero profit', () => {
  for (const patch of [{ cost: null, rawCost: null }, { pendingCost: true }, { personalPending: true }]) {
    const before = fixture(); Object.assign(contract(before), patch); Object.assign(before.contracts[0], patch);
    const r = projectBilledIncomeReport(before, census()); assert.equal(contract(r).income, 364.5); assert.equal(contract(r).margin, null); assert.equal(contract(r).marginPct, null); assert.equal(contract(r).afterPersonalCents, null);
  }
  const zero = projectBilledIncomeReport(fixture(), census([line({ quantity: '0' })], '0')); assert.equal(contract(zero).income, 0); assert.equal(contract(zero).marginPct, null);
  const before = fixture(); before.products[0].income = before.products[0].rawIncome = null; before.monthly[1].products[0].income = before.monthly[1].products[0].rawIncome = null;
  const r = projectBilledIncomeReport(before, census()); assert.equal(contract(r).income, 364.5); assert.equal(r.products[0].income, null); assert.equal(r.products[0].margin, null);
});
test('subcent formula exact sums round once per contract, keep header rounding residual explicit', () => {
  const r = projectBilledIncomeReport(fixture(), census([line({ quantity: '1', unitPrice: '0.005' }), line({ lineId: 'SOURCE-2', quantity: '1', unitPrice: '0.005' })], '0.010'));
  assert.equal(contract(r).income, 0.01); assert.equal(contract(r).billedIncome.netCents, '1'); assert.equal(controls(r).roundingResidualCents, '0');
});
test('changing a valid source replaces from restored base, not prior totals; unique identity normalization', () => {
  const before = fixture(), first = projectBilledIncomeReport(before, census()), s = census([line({ quantity: '16' })], '129.60'); s.sourceHash = 'b'.repeat(64);
  const next = projectBilledIncomeReport(first, s); assert.equal(contract(next).income, 129.6); assert.equal(contract(next).billedIncome.originalIncomeCents, '810'); assert.deepEqual(restoreBilledIncomeProjection(next), before);
  assert.equal(normalizeBilledIncomeClientCode('ISP000001'), '1'); assert.equal(normalizeBilledIncomeClientCode('000001'), '1'); assert.equal(normalizeBilledIncomeClientCode('SYNTHETIC-01'), 'SYNTHETIC-01');
});
test('known one-off nature is retained at contract, product, client and month, not reclassified recurring', () => {
  const before = fixture();
  for (const row of [contract(before), before.contracts[0], before.clients[0], before.products[0], before.monthly[1].products[0]]) { row.incomeOneOff = 8.1; row.incomeRecurring = row === before.products[0] || row === before.monthly[1].products[0] ? 10 : 0; }
  const r = projectBilledIncomeReport(before, census());
  assert.equal(contract(r).incomeOneOff, 364.5); assert.equal(contract(r).incomeRecurring, 0); assert.equal(r.clients[0].incomeOneOff, 364.5);
  assert.equal(r.products[0].incomeOneOff, 364.5); assert.equal(r.products[0].incomeRecurring, 10); assert.equal(r.monthly[1].products[0].incomeOneOff, 364.5);
  assert.deepEqual(restoreBilledIncomeProjection(r), before);
});
test('differences above 500 cents only, sorted by descending absolute delta; invoice order deterministic', () => {
  const before = fixture(), extra = { ...metric(100), contractCode: 'SYNTHETIC-SECOND', clientCode: '1', product: 'Synthetic product' };
  before.clients[0].contracts.push(extra); before.contracts.push(clone(extra));
  const s = census([line({ quantity: '1', unitPrice: '13.10' }), line({ lineId: 'SECOND', quantity: '1', unitPrice: '0', contractCode: extra.contractCode })], '13.10');
  const r = projectBilledIncomeReport(before, s); assert.equal(controls(r).differences.length, 1); assert.equal(controls(r).differences[0].contractCode, extra.contractCode);
  const z = census(); z.invoices = [...z.invoices, { ...z.invoices[0], invoiceId: 'ANOTHER', lines: [line({ invoiceId: 'ANOTHER', quantity: '1', unitPrice: '1' })], baseNet: '1' }];
  assert.deepEqual(projectBilledIncomeReport(fixture(), z), projectBilledIncomeReport(fixture(), { ...z, invoices: [...z.invoices].reverse() }));
});
test('shared in-memory selected month/root mirrors remain reversible and preserve omitted source fields', () => {
  const before = fixture(); before.contracts[0] = contract(before); before.monthly[1].products = before.products;
  const r = projectBilledIncomeReport(before, census()); assert.equal(contract(r).income, 364.5); assert.equal(r.contracts[0].income, 364.5);
  assert.deepEqual(restoreBilledIncomeProjection(r), before);
  const compact = fixture(); delete compact.monthly[1].products[0].sources;
  const next = projectBilledIncomeReport(compact, census()); assert.equal(next.monthly[1].products[0].income, 374.5); assert.ok(!Object.prototype.hasOwnProperty.call(next.monthly[1].products[0], 'sources'));
});
test('linked subcents across distinct contracts expose rounding residue, no residual product added', () => {
  const before = fixture(), extra = { ...metric(0), contractCode: 'SYNTHETIC-SUBCENT', clientCode: '1', product: 'Synthetic product' };
  before.clients[0].contracts.push(extra); before.contracts.push(clone(extra));
  const r = projectBilledIncomeReport(before, census([line({ quantity: '1', unitPrice: '0.005' }), line({ lineId: 'SECOND', quantity: '1', unitPrice: '0.005', contractCode: extra.contractCode })], '0.01'));
  assert.equal(controls(r).linkedNetCents, '2'); assert.equal(controls(r).headerNetCents, '1'); assert.equal(controls(r).roundingResidualCents, '-1'); assert.equal(r.products.length, 1);
});

test('knownIncome is the observed prior when pending income and rawIncome are null; mirrors restore exactly', () => {
  const before = fixture();
  for (const row of [contract(before), before.contracts[0]]) Object.assign(row, { income: null, rawIncome: null, knownIncome: 8.1, incomePending: true, pending: true });
  const result = projectBilledIncomeReport(before, census());
  assert.equal(contract(result).income, 364.5); assert.equal(contract(result).knownIncome, 364.5);
  assert.equal(contract(result).incomePending, false); assert.equal(contract(result).pending, false);
  assert.equal(contract(result).margin, 362.5); assert.equal(contract(result).billedIncome.originalIncomeCents, '810');
  assert.equal(result.products[0].income, 374.5); assert.equal(result.contracts[0].income, 364.5);
  assert.deepEqual(restoreBilledIncomeProjection(result), before); assert.deepEqual(projectBilledIncomeReport(result, census()), result);
  for (const key of ['summary', 'consolidated', 'businessBlocks', 'books', 'ledger', 'TOTAL', 'personal']) assert.deepEqual(result[key], before[key]);
});
test('no numeric prior remains unallocated, not zero, without aborting a different known contract', () => {
  const before = fixture(), unknown = { ...metric(), contractCode: 'SYNTHETIC-UNKNOWN-PRIOR', clientCode: '1', product: 'Synthetic product', income: null, rawIncome: null, knownIncome: null, incomePending: true, pending: true };
  before.clients[0].contracts.push(unknown); before.contracts.push(clone(unknown));
  const result = projectBilledIncomeReport(before, census([line(), line({ lineId: 'UNKNOWN-PRIOR-LINE', contractCode: unknown.contractCode, quantity: '1' })], '372.60'));
  assert.equal(contract(result).income, 364.5); assert.deepEqual(result.clients[0].contracts[1], unknown);
  assert.equal(controls(result).unlinkedNetCents, '810'); assert.equal(controls(result).unallocated[0].reason, 'PREVIOUS_INCOME_UNKNOWN');
  assert.equal(controls(result).roundingResidualCents, '0'); assert.deepEqual(restoreBilledIncomeProjection(result), before);
});
test('partial products keep null total but update the known contribution and preserve monthly null mirrors', () => {
  const before = fixture();
  for (const row of [before.products[0], before.monthly[1].products[0]]) Object.assign(row, { income: null, rawIncome: null, incomePending: true, pending: true });
  const result = projectBilledIncomeReport(before, census());
  assert.equal(contract(result).income, 364.5); assert.equal(result.products[0].income, null); assert.equal(result.products[0].knownIncome, 374.5);
  assert.equal(result.monthly[1].products[0].income, null); assert.equal(result.monthly[1].products[0].knownIncome, 374.5);
  assert.equal(result.products[0].margin, null); assert.deepEqual(restoreBilledIncomeProjection(result), before);
});
