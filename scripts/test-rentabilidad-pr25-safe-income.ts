import assert from 'node:assert/strict';
import test from 'node:test';
import { computeBilledLineIncome, dedupeBilledLineIncome, type BilledLineIncomeInput } from '../lib/rentabilidad/billed-line-income';
import { projectBilledIncomeReport, restoreBilledIncomeProjection, type BilledIncomeProjectionCensus } from '../lib/rentabilidad/billed-income-projection';
import type { Pr25IncomeCensus } from '../lib/rentabilidad/pr25-panel-context';

// Synthetic/offline only. No real clients, provider lookup, DB, HTTP, dotenv,
// secrets, filesystem writes or engine imports. Caller-owned authority is explicit.
type Row = Record<string, any>;
const clone = <T>(v: T): T => structuredClone(v);
const json = (v: unknown): string => JSON.stringify(v);
const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
function freeze<T>(v: T): T {
  if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); }
  return v;
}
function metric(income = 8.1): Row {
  return { income, rawIncome: income, knownIncome: income, cost: 2, rawCost: 2, estimatedCost: 0, rawEstimatedCost: 0,
    incomeRecurring: income, incomeIT: 0, incomeOneOff: 0, margin: income - 2, provisionalMargin: income - 2,
    marginPct: 1, provisionalMarginPct: 1, afterPersonal: income - 3, afterPersonalCents: String(Math.round((income - 3) * 100)),
    afterPersonalMarginPct: 1, allocatedPersonalCents: '100', personal: 1, personalDetails: [{ synthetic: true }],
    contractedIncome: 80, forecastIncome: 90, incomePending: false, pending: false, costSources: [{ synthetic: true, amount: 2 }] };
}
function fixture(month = '2026-11'): Row {
  const a = { ...metric(), contractCode: 'SYNTHETIC-SAFE-A', clientCode: '1', product: 'Synthetic product' };
  const b = { ...metric(5.31), contractCode: 'SYNTHETIC-SAFE-B', clientCode: '1', product: 'Synthetic product' };
  const none = { ...metric(7), contractCode: 'SYNTHETIC-NO-EVIDENCE', clientCode: '1', product: 'Synthetic product' };
  const products = [{ ...metric(30.41), product: 'Synthetic product', sources: [{ synthetic: 'unscoped-reference', amount: 10 }] }];
  const clients = [{ ...metric(20.41), clientCode: '1', contracts: [a, b, none] }];
  const global = { ...metric(1000), id: 'SYNTHETIC_TOTAL' };
  return { mode: 'real', period: month, clients, products, contracts: clone(clients[0].contracts),
    monthly: months.map(m => ({ month: m, products: clone(products), clients: clone(clients), contracts: clone(clients[0].contracts), consolidated: clone(global) })),
    controls: { unrelatedSourceHash: 'report-seal-not-touched', untouched: true }, books: { income: 1000 }, ledger: clone(global),
    summary: { month: clone(global), consolidated: clone(global) }, consolidated: { month: clone(global) }, businessBlocks: { selected: clone(global) },
    TOTAL: clone(global), personal: [{ synthetic: 'allocation-not-touched' }], annualServices: { synthetic: 'outer-policy-not-touched' } };
}
function line(patch: Partial<BilledLineIncomeInput> = {}): BilledLineIncomeInput {
  return { invoiceId: 'SYNTHETIC-INVOICE', lineId: 'SYNTHETIC-LINE-A', quantity: '45', unitPrice: '8.10', discountKind: 'NONE',
    explicitNet: '364.50', netAuthority: 'ISP_DOCUMENT_NET', matchConfidence: 'SEGURO', contractCode: 'SYNTHETIC-SAFE-A',
    invoiceDate: '2026-11-03', ...patch };
}
const second = (patch: Partial<BilledLineIncomeInput> = {}) => line({ lineId: 'SYNTHETIC-LINE-B', quantity: '12', unitPrice: '5.31',
  explicitNet: '63.72', contractCode: 'SYNTHETIC-SAFE-B', ...patch });
function census(lines = [line(), second()], baseNet: string | null = '428.22'): BilledIncomeProjectionCensus {
  return { month: '2026-11', complete: true, matchingPolicy: 'SAFE_ONLY_V2', sourceHash: 'a'.repeat(64),
    invoices: [{ invoiceId: 'SYNTHETIC-INVOICE', number: 'SYNTHETIC/1', clientCode: 'ISP000001', baseNet, lines, detailExhaustive: true }] };
}
const contract = (r: Row, code = 'SYNTHETIC-SAFE-A'): Row => r.clients[0].contracts.find((c: Row) => c.contractCode === code);
const controls = (r: Row): Row => r.controls.billedIncome;
function reversible(before: Row, source: BilledIncomeProjectionCensus, result: Row): void {
  assert.equal(json(restoreBilledIncomeProjection(JSON.parse(json(result)))), json(before));
  assert.equal(json(projectBilledIncomeReport(result, source)), json(result));
}

test('synthetic controls 364.50 and 63.72: safe totals replace once; unscoped references and no-evidence contract survive', () => {
  const before = freeze(fixture()), source = freeze(census()), result = projectBilledIncomeReport(before, source);
  assert.equal(contract(result).income, 364.5);
  assert.equal(contract(result, 'SYNTHETIC-SAFE-B').income, 63.72);
  assert.equal(contract(result).billedIncome.quantity, '45');
  assert.equal(contract(result, 'SYNTHETIC-SAFE-B').billedIncome.quantity, '12');
  assert.equal(result.clients[0].income, 435.22); assert.equal(result.products[0].income, 445.22);
  assert.deepEqual(contract(result, 'SYNTHETIC-NO-EVIDENCE'), contract(before, 'SYNTHETIC-NO-EVIDENCE'));
  assert.equal(controls(result).headerNetCents, '42822'); assert.equal(controls(result).linkedNetCents, '42822');
  assert.equal(controls(result).roundingResidualCents, '0'); assert.equal(controls(result).safeOnly, true);
  assert.equal(controls(result).complete, true); assert.equal(controls(result).partial, false);
  assert.equal(controls(result).applied, true); assert.equal(controls(result).appliedContractCount, 2);
  assert.equal(controls(result).appliedLineCount, 2); assert.equal(controls(result).logCount, 0);
  assert.equal(result.products.length, before.products.length); assert.equal(controls(result).residualProductCreated, false);
  reversible(before, source, result);
});

test('document authority accepts UNKNOWN discounts and missing formula without inventing quantity or NONE', () => {
  const input = line({ quantity: null, unitPrice: null, discountKind: 'UNKNOWN', discountAmount: '10' });
  const value = computeBilledLineIncome(input);
  assert.equal(value.status, 'KNOWN'); assert.equal(value.netSource, 'EXPLICIT_NET');
  assert.equal(value.netDecimalExact, '364.5'); assert.equal(value.netCents, '36450');
  assert.equal(value.normalized.quantity, null); assert.equal(value.normalized.unitPrice, null);
  assert.equal(value.normalized.discountKind, 'UNKNOWN'); assert.equal(value.normalized.discountAmount, '10');
  assert.equal(value.formulaNetDecimalExact, null); assert.equal(value.explicitNetValidation, 'NOT_CHECKABLE');
  assert.ok(value.reasons.includes('UNKNOWN_DISCOUNT_KIND'));
  const result = projectBilledIncomeReport(fixture(), census([input], '364.5'));
  assert.equal(contract(result).income, 364.5); assert.ok(!Object.hasOwn(contract(result).billedIncome, 'quantity'));
  assert.equal(contract(result).billedIncome.lines[0].normalized.discountKind, 'UNKNOWN');
  for (const discountKind of ['AMOUNT', 'PERCENT'] as const) {
    assert.equal(computeBilledLineIncome(line({ discountKind })).status, 'KNOWN');
  }
});

test('quantity-price-tax authority uses accredited exact net once and retains units and audit mismatch', () => {
  const input = second({ netAuthority: 'ISP_QUANTITY_PRICE_TAX_CORROBORATED', unitPrice: '5.40' });
  const value = computeBilledLineIncome(input);
  assert.equal(value.status, 'KNOWN'); assert.equal(value.netSource, 'EXPLICIT_NET');
  assert.equal(value.formulaNetDecimalExact, '64.8'); assert.equal(value.netDecimalExact, '63.72');
  assert.equal(value.explicitNetValidation, 'MISMATCH'); assert.ok(value.reasons.includes('EXPLICIT_NET_MISMATCH'));
  assert.equal(value.normalized.quantity, '12'); assert.equal(value.normalized.unitPrice, '5.4');
  assert.equal(contract(projectBilledIncomeReport(fixture(), census([input], '63.72')), 'SYNTHETIC-SAFE-B').income, 63.72);
  assert.equal(computeBilledLineIncome(line({ discountKind: 'NONE', discountAmount: '10' })).status, 'KNOWN');
  assert.equal(computeBilledLineIncome(line({ explicitNet: '0', discountKind: 'UNKNOWN' })).netCents, '0');
});

test('authority must be valid and explicitNet must be valid decimal text; no numeric/gross/raw alias fallback', () => {
  for (const netAuthority of [undefined, 'UNTRUSTED', null] as any[]) {
    const value = computeBilledLineIncome(line({ quantity: null, netAuthority }));
    assert.equal(value.status, 'PENDING');
  }
  for (const explicitNet of ['1e3', '364,50', 'NaN', 364.5, null, undefined] as any[]) {
    const input = line({ explicitNet, discountKind: 'UNKNOWN' });
    assert.notEqual(computeBilledLineIncome(input).status, 'KNOWN');
    assert.deepEqual(contract(projectBilledIncomeReport(fixture(), census([input], '364.5'))), contract(fixture()));
  }
  const aliases = computeBilledLineIncome({ ...line({ explicitNet: null, quantity: null }), importe_remesar: '441.045', amount: '364.5' } as any);
  assert.equal(aliases.netDecimalExact, null);
});

test('absent opt-in preserves exact legacy normalized content and contentKey bytes', () => {
  const legacy: BilledLineIncomeInput = { invoiceId: 'SYNTHETIC-LEGACY', lineId: 'LINE', quantity: '045.000', unitPrice: '08.100', discountKind: 'NONE' };
  const normalized = { invoiceId: 'SYNTHETIC-LEGACY', lineId: 'LINE', quantity: '45', unitPrice: '8.1', discountKind: 'NONE',
    discountAmount: null, discountPercent: null, explicitNet: null, invoiceDate: null, contractCode: null, clientId: null, productId: null,
    description: null, sourceLocator: null };
  const value = computeBilledLineIncome(legacy);
  assert.equal(json(value.normalized), json(normalized));
  assert.equal(value.contentKey, json({ normalized, invalidDecimalInputs: [], unsupportedDiscountKind: null }));
  assert.equal(computeBilledLineIncome({ ...legacy, netAuthority: undefined, matchConfidence: undefined, candidateContractCodes: undefined }).contentKey, value.contentKey);
  const authoritative = computeBilledLineIncome({ ...legacy, explicitNet: '364.50', netAuthority: 'ISP_DOCUMENT_NET' });
  assert.equal(authoritative.normalized.netAuthority, 'ISP_DOCUMENT_NET'); assert.notEqual(authoritative.contentKey, value.contentKey);
  const a = line({ candidateContractCodes: [' Z ', 'A', 'A'] }), b = line({ candidateContractCodes: ['A', 'Z'] });
  assert.equal(computeBilledLineIncome(a).contentKey, computeBilledLineIncome(b).contentKey);
  assert.equal(dedupeBilledLineIncome([a, b]).duplicateCount, 1);
});

test('PROBABLE/DUDOSO candidate overlap blocks partial replacement of that safe contract only', () => {
  for (const matchConfidence of ['PROBABLE', 'DUDOSO'] as const) {
    const before = fixture();
    const uncertain = line({ lineId: 'SYNTHETIC-AMBIGUOUS', contractCode: null, quantity: null, unitPrice: null,
      discountKind: 'UNKNOWN', explicitNet: null, matchConfidence, candidateContractCodes: ['SYNTHETIC-SAFE-A'] });
    const source = census([line(), second(), uncertain]);
    const result = projectBilledIncomeReport(before, source);
    assert.deepEqual(contract(result), contract(before)); assert.equal(contract(result, 'SYNTHETIC-SAFE-B').income, 63.72);
    assert.equal(controls(result).partial, true); assert.equal(controls(result).complete, false);
    assert.equal(controls(result).censusComplete, true); assert.equal(controls(result).detailValid, false);
    assert.equal(controls(result).appliedContractCount, 1); assert.equal(controls(result).appliedLineCount, 1);
    assert.equal(controls(result).skippedLineCount, 2); assert.equal(controls(result).blockedContractCount, 1);
    assert.ok(controls(result).logCount >= 2);
    assert.ok(controls(result).unallocated.some((u: Row) => u.reason === 'CONTRACT_AMBIGUOUS_CANDIDATE'));
    reversible(before, source, result);
  }
});

test('unrelated doubtful lines with unknown net do not block either independent SEGURO control', () => {
  const uncertain = line({ lineId: 'SYNTHETIC-UNRELATED', matchConfidence: 'DUDOSO', contractCode: null,
    candidateContractCodes: ['SYNTHETIC-OTHER-CANDIDATE'], quantity: null, unitPrice: null, explicitNet: null, discountKind: 'UNKNOWN' });
  const result = projectBilledIncomeReport(fixture(), census([line(), second(), uncertain], '450'));
  assert.equal(contract(result).income, 364.5); assert.equal(contract(result, 'SYNTHETIC-SAFE-B').income, 63.72);
  assert.equal(controls(result).partial, true); assert.equal(controls(result).blockedContractCount, 0);
  assert.equal(controls(result).headerNetCents, '45000'); assert.equal(controls(result).roundingResidualCents, '2178');
  assert.equal(controls(result).documentResiduals[0].unallocatedDecimalExact, '21.78');
  assert.equal(result.products.length, 1);
});

test('SAFE_ONLY_V2 requires SEGURO and accredited authority, not a known formula alone', () => {
  for (const patch of [{ matchConfidence: undefined }, { matchConfidence: 'PROBABLE' }, { matchConfidence: 'DUDOSO' },
    { netAuthority: undefined }, { netAuthority: 'UNTRUSTED' }, { explicitNet: null }]) {
    const before = fixture(), result = projectBilledIncomeReport(before, census([line(patch as any), second()]));
    assert.deepEqual(contract(result), contract(before)); assert.equal(contract(result, 'SYNTHETIC-SAFE-B').income, 63.72);
    assert.equal(controls(result).partial, true);
  }
});

test('complete 346-document census is independent of missing/nonexhaustive detail and absent header net', () => {
  const source = census();
  source.invoices = [...source.invoices, ...Array.from({ length: 344 }, (_, i) => ({ invoiceId: `SYNTHETIC-EMPTY-${i}`, baseNet: '0',
    lines: [], detailExhaustive: true })), { invoiceId: 'SYNTHETIC-MISSING-DETAIL', baseNet: '1', lines: null, detailExhaustive: false }];
  const before = fixture(), result = projectBilledIncomeReport(before, source);
  assert.equal(controls(result).censusCount, 346); assert.equal(controls(result).censusComplete, true);
  assert.equal(controls(result).detailValid, false); assert.equal(controls(result).partial, true);
  assert.equal(controls(result).detailValidInvoiceCount, 345); assert.equal(controls(result).detailInvalidInvoiceCount, 1);
  assert.equal(contract(result).income, 364.5); assert.equal(controls(result).headerNetCents, '42922');
  reversible(before, source, result);
  for (const patch of [{ detailExhaustive: false }, { baseNet: null }, { baseNet: 'INVALID' }]) {
    const other = census(); Object.assign(other.invoices[0], patch);
    const projected = projectBilledIncomeReport(fixture(), other);
    assert.equal(contract(projected).income, 364.5); assert.equal(contract(projected, 'SYNTHETIC-SAFE-B').income, 63.72);
    assert.equal(controls(projected).partial, true);
    if (patch.baseNet !== undefined) { assert.equal(controls(projected).headerNetCents, null); assert.equal(controls(projected).roundingResidualCents, null); }
  }
});

test('client equality, valid existing contract code, and conflicting attribution block only implicated contracts', () => {
  for (const patch of [{ clientId: 'ISP000002' }, { contractCode: null }, { contractCode: 'SYNTHETIC-UNKNOWN-CODE' }, { invoiceDate: '2026-10-31' }]) {
    const before = fixture(), result = projectBilledIncomeReport(before, census([line(patch), second()]));
    assert.deepEqual(contract(result), contract(before)); assert.equal(contract(result, 'SYNTHETIC-SAFE-B').income, 63.72);
    assert.equal(controls(result).partial, true);
  }
  const before = fixture(), source = census(); source.invoices[0].clientCode = null;
  const result = projectBilledIncomeReport(before, source);
  assert.deepEqual(result.clients, before.clients); assert.equal(controls(result).applied, false);
  assert.ok(controls(result).unallocated.every((u: Row) => u.reason === 'CLIENT_IDENTITY_MISSING'));
  const conflict = census([line(), line({ explicitNet: '365' }), second()]);
  const blocked = projectBilledIncomeReport(fixture(), conflict);
  assert.equal(contract(blocked).income, 8.1); assert.equal(contract(blocked, 'SYNTHETIC-SAFE-B').income, 63.72);
});

test('prior income entirely unknown stays null, never zero; knownIncome fallback is still an observed prior', () => {
  const before = fixture();
  for (const row of [contract(before), before.contracts[0]]) Object.assign(row, { income: null, rawIncome: null, knownIncome: null, incomePending: true, pending: true });
  const source = census(), result = projectBilledIncomeReport(before, source);
  assert.deepEqual(contract(result), contract(before)); assert.equal(contract(result, 'SYNTHETIC-SAFE-B').income, 63.72);
  assert.equal(controls(result).unallocated[0].reason, 'PREVIOUS_INCOME_UNKNOWN');
  assert.equal(controls(result).partial, true); reversible(before, source, result);
  const observed = fixture();
  for (const row of [contract(observed), observed.contracts[0]]) Object.assign(row, { income: null, rawIncome: null, knownIncome: 8.1, incomePending: true, pending: true });
  const known = projectBilledIncomeReport(observed, source);
  assert.equal(contract(known).income, 364.5); assert.equal(contract(known).incomePending, false);
  assert.equal(contract(known).billedIncome.originalIncomeCents, '810'); reversible(observed, source, known);
});

test('round exact net once per contract; retain signed document residuals without distributing header discounts', () => {
  const before = fixture(), source = census([line({ explicitNet: '0.005', quantity: null, unitPrice: null, discountKind: 'UNKNOWN' }),
    line({ lineId: 'SYNTHETIC-TWIN', explicitNet: '0.005', quantity: null, unitPrice: null, discountKind: 'UNKNOWN' }),
    second({ explicitNet: '0.005', quantity: null, unitPrice: null, discountKind: 'UNKNOWN' })], '0.015');
  const result = projectBilledIncomeReport(before, source);
  assert.equal(contract(result).income, 0.01); assert.equal(contract(result, 'SYNTHETIC-SAFE-B').income, 0.01);
  assert.equal(controls(result).linkedNetCents, '2'); assert.equal(controls(result).headerNetCents, '2');
  assert.equal(controls(result).roundingResidualCents, '0'); assert.equal(controls(result).documentResiduals[0].roundingUnallocatedCents, '0');
  const discounted = projectBilledIncomeReport(before, census([line(), second()], '420.00'));
  assert.equal(contract(discounted).income, 364.5); assert.equal(contract(discounted, 'SYNTHETIC-SAFE-B').income, 63.72);
  assert.equal(controls(discounted).roundingResidualCents, '-822');
  assert.equal(controls(discounted).documentResiduals[0].unallocatedDecimalExact, '-8.22');
  assert.equal(controls(discounted).partial, true);
  const negative = projectBilledIncomeReport(before, census([line({ explicitNet: '-364.50', quantity: '-45' })], '-364.50'));
  assert.equal(contract(negative).income, -364.5);
});

test('factual totals/global monthly/personal and protected Zoom/licence policies are not modified', () => {
  const before = fixture();
  const protectedRows: Row[] = [
    { ...metric(500), contractCode: 'SYNTHETIC-ZOOM', clientCode: '1', product: 'Zoom' },
    { ...metric(700), contractCode: 'SYNTHETIC-LICENCE', clientCode: '1', product: 'Synthetic annual licence', serviceIncomeExcluded: true,
      periodBasis: 'SYNTHETIC_OUTER_POLICY', saleMonth: '2026-10', noMonthlySpread: true },
  ];
  for (const row of protectedRows) { before.clients[0].contracts.push(row); before.contracts.push(clone(row)); before.products.push({ ...metric(row.income), product: row.product }); }
  for (const m of before.monthly) { m.products = clone(before.products); m.clients = clone(before.clients); m.contracts = clone(before.contracts); }
  const source = census([line(), second(), line({ lineId: 'SYNTHETIC-ZOOM-LINE', contractCode: 'SYNTHETIC-ZOOM', productId: 'ZOOM', explicitNet: '600' }),
    line({ lineId: 'SYNTHETIC-LICENCE-LINE', contractCode: 'SYNTHETIC-LICENCE', explicitNet: '800' })], '1828.22');
  const result = projectBilledIncomeReport(before, source);
  for (const key of ['books', 'ledger', 'summary', 'consolidated', 'businessBlocks', 'TOTAL', 'personal', 'annualServices']) assert.deepEqual(result[key], before[key]);
  for (const m of result.monthly) {
    assert.deepEqual(m.consolidated, before.monthly.find((old: Row) => old.month === m.month).consolidated);
    if (m.month !== source.month) assert.deepEqual(m, before.monthly.find((old: Row) => old.month === m.month));
  }
  for (const key of ['personal', 'allocatedPersonalCents', 'personalDetails', 'costSources', 'cost', 'rawCost', 'estimatedCost', 'contractedIncome', 'forecastIncome']) assert.deepEqual(contract(result)[key], contract(before)[key]);
  for (const row of protectedRows) {
    assert.deepEqual(contract(result, row.contractCode), row);
    assert.deepEqual(result.products.find((p: Row) => p.product === row.product), before.products.find((p: Row) => p.product === row.product));
  }
  assert.equal(controls(result).policyExcludedLineCount, 2); assert.equal(controls(result).policyExcludedNetCents, '140000');
  assert.equal(controls(result).personalUnchanged, true); assert.equal(controls(result).ledgerIncomeUnchanged, true);
  assert.equal(controls(result).partial, true); reversible(before, source, result);
});

test('legacy remains atomic fail-closed without SAFE_ONLY_V2; invalid census remains identity no-op even after projection', () => {
  for (const patch of [{ quantity: null }, { discountKind: 'UNKNOWN' }, { explicitNet: '365' }]) {
    const before = fixture(), legacy = census([line({ netAuthority: undefined, matchConfidence: undefined, ...patch } as any)], '364.5');
    delete legacy.matchingPolicy;
    assert.strictEqual(projectBilledIncomeReport(before, legacy), before);
  }
  const partial = census([line(), line({ lineId: 'SYNTHETIC-UNKNOWN', quantity: null, explicitNet: null, netAuthority: undefined })], '400');
  delete partial.matchingPolicy; const before = fixture(); assert.strictEqual(projectBilledIncomeReport(before, partial), before);
  const projected = projectBilledIncomeReport(before, census());
  for (const patch of [{ complete: false }, { sourceHash: 'bad' }, { month: '2026-13' }, { month: '2026-10' }]) {
    assert.strictEqual(projectBilledIncomeReport(projected, { ...census(), ...patch }), projected);
  }
});

test('duplicate exact lines/invoices and input order are idempotent; changing source restores original baseline', () => {
  const a = line(), b = second(), source = census([b, a, clone(a)]);
  source.invoices = [...source.invoices, clone(source.invoices[0])];
  const before = fixture(), result = projectBilledIncomeReport(before, source);
  assert.equal(controls(result).duplicateInvoiceCount, 1); assert.equal(controls(result).duplicateLineCount, 1);
  assert.equal(contract(result).income, 364.5); reversible(before, source, result);
  assert.equal(json(projectBilledIncomeReport(before, { ...source, invoices: [...source.invoices].reverse().map(i => ({ ...i, lines: [...i.lines!].reverse() })) })), json(result));
  const changed = census([line({ quantity: '16', explicitNet: '129.60' }), second()], '193.32'); changed.sourceHash = 'b'.repeat(64);
  const next = projectBilledIncomeReport(result, changed);
  assert.equal(contract(next).income, 129.6); assert.equal(contract(next).billedIncome.originalIncomeCents, '810');
  reversible(before, changed, next);
});

test('all 12 own-month projections restore exact JSON and replay identically, with no changes to other months', () => {
  for (const month of months) {
    const before = fixture(month), source = census([line({ invoiceDate: `${month}-03` }), second({ invoiceDate: `${month}-03` })]); source.month = month;
    const original = json(before), result = projectBilledIncomeReport(freeze(before), freeze(source));
    assert.equal(contract(result).income, 364.5); assert.equal(contract(result, 'SYNTHETIC-SAFE-B').income, 63.72);
    assert.equal(result.monthly.find((m: Row) => m.month === month).products[0].income, 445.22);
    for (const m of result.monthly) if (m.month !== month) assert.deepEqual(m, before.monthly.find((old: Row) => old.month === m.month));
    reversible(before, source, result); assert.equal(json(before), original);
  }
});

test('context v1 structural types remain compatible with extra opt-in income evidence for caller context v2', () => {
  const contextV1: Pr25IncomeCensus = { month: '2026-11', complete: true, sourceHash: 'a'.repeat(64), invoices: [...census().invoices].map(i => ({ ...i, clientCode: '1', number: 'SYNTHETIC/1' })) };
  const contextV2 = { ...contextV1, matchingPolicy: 'SAFE_ONLY_V2' as const };
  const stillV1: Pr25IncomeCensus = contextV2;
  const compatible: BilledIncomeProjectionCensus = contextV2;
  assert.equal(stillV1.month, compatible.month);
  assert.equal(contract(projectBilledIncomeReport(fixture(), compatible)).income, 364.5);
});


test('conflicting or invalid document does not abort a different independent safe document', () => {
  const before = fixture(), source = census([line()], '364.5');
  source.invoices = [...source.invoices, { ...clone(source.invoices[0]), baseNet: '365', lines: [line({ explicitNet: '365' })] },
    { invoiceId: 'SYNTHETIC-INDEPENDENT-DOC', clientCode: '1', baseNet: '63.72', detailExhaustive: true,
      lines: [second({ invoiceId: 'SYNTHETIC-INDEPENDENT-DOC' })] }];
  const result = projectBilledIncomeReport(before, source);
  assert.deepEqual(contract(result), contract(before)); assert.equal(contract(result, 'SYNTHETIC-SAFE-B').income, 63.72);
  assert.equal(controls(result).conflictingInvoiceCount, 1); assert.equal(controls(result).partial, true);
  assert.equal(controls(result).headerNetCents, null); reversible(before, source, result);
  const invalid = census([second()], '63.72');
  invalid.invoices = [...invalid.invoices, { invoiceId: '', baseNet: '1', lines: [line({ invoiceId: '' })], detailExhaustive: true }];
  const independent = projectBilledIncomeReport(before, invalid);
  assert.equal(contract(independent, 'SYNTHETIC-SAFE-B').income, 63.72);
  assert.equal(controls(independent).invalidInvoiceCount, 1); assert.equal(controls(independent).partial, true);
  reversible(before, invalid, independent);
});

test('all doubtful input is audit-only with applied false; wrong invoice attribution blocks its candidate', () => {
  const before = fixture(), source = census([line({ matchConfidence: 'DUDOSO' }), second({ matchConfidence: 'PROBABLE' })]);
  const result = projectBilledIncomeReport(before, source);
  assert.deepEqual(result.clients, before.clients); assert.deepEqual(result.products, before.products);
  assert.equal(controls(result).applied, false); assert.equal(controls(result).appliedLineCount, 0);
  assert.equal(controls(result).skippedLineCount, 2); assert.equal(controls(result).partial, true); reversible(before, source, result);
  const mismatched = census([line(), second(), line({ invoiceId: 'SYNTHETIC-WRONG-INVOICE', lineId: 'SYNTHETIC-WRONG-ATTRIBUTION' })]);
  const validOther = projectBilledIncomeReport(before, mismatched);
  assert.deepEqual(contract(validOther), contract(before)); assert.equal(contract(validOther, 'SYNTHETIC-SAFE-B').income, 63.72);
  assert.ok(controls(validOther).log.some((entry: Row) => entry.reason === 'LINE_INVOICE_MISMATCH'));
  reversible(before, mismatched, validOther);
});

test('shared root/month references and partial known product totals remain exact and reversible', () => {
  const before = fixture(); before.contracts[0] = contract(before);
  before.monthly[10].products = before.products;
  const source = census(), result = projectBilledIncomeReport(before, source);
  assert.equal(contract(result).income, 364.5); assert.equal(result.contracts[0].income, 364.5);
  assert.equal(result.monthly[10].products[0].income, 445.22); reversible(before, source, result);
  const partial = fixture();
  for (const row of [partial.products[0], partial.monthly[10].products[0]]) Object.assign(row, { income: null, rawIncome: null, incomePending: true, pending: true });
  const known = projectBilledIncomeReport(partial, source);
  assert.equal(known.products[0].income, null); assert.equal(known.products[0].knownIncome, 445.22);
  assert.equal(known.products[0].margin, null); assert.equal(known.monthly[10].products[0].knownIncome, 445.22);
  reversible(partial, source, known);
});
