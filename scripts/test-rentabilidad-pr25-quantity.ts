import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BILLED_LINE_INCOME_SCHEMA, BilledLineIncomeError, billedIncomeCentsToSafeNumber,
  billedLineIncomeIdentity, computeBilledLineIncome, dedupeBilledLineIncome, reconcileBilledInvoiceIncome,
  type BilledInvoiceIncomeInput, type BilledLineIncomeInput,
} from '../lib/rentabilidad/billed-line-income';

// Synthetic, generic and offline only. No real clients, files, DB, HTTP, dotenv or application imports.
const line = (overrides: Partial<BilledLineIncomeInput> = {}): BilledLineIncomeInput => ({
  invoiceId: 'SYNTHETIC-INVOICE-A', lineId: 'SOURCE-LINE-1', quantity: '45', unitPrice: '8.10',
  discountKind: 'NONE', ...overrides,
});
const invoice = (overrides: Partial<BilledInvoiceIncomeInput> = {}): BilledInvoiceIncomeInput => ({
  invoiceId: 'SYNTHETIC-INVOICE-A', baseNet: '364.50', lines: [line()], detailExhaustive: true, ...overrides,
});
const known = (input: BilledLineIncomeInput, exact: string, cents: string): void => {
  const result = computeBilledLineIncome(input);
  assert.equal(result.status, 'KNOWN');
  assert.equal(result.netDecimalExact, exact);
  assert.equal(result.netCents, cents);
  assert.equal(result.formulaNetDecimalExact, exact);
  assert.deepEqual(result.reasons, []);
};
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    Object.values(value).forEach(child => freeze(child));
  }
  return value;
}

test('PR25 quantity acceptance: 45 × 8.10 = 364.50, not unit income', () => {
  known(line(), '364.5', '36450');
  assert.equal(BILLED_LINE_INCOME_SCHEMA, 'billed-line-income-20261209-v1');
});

test('16 synthetic licenses on one source line: quantity is applied once', () => {
  known(line({ quantity: '16', description: 'Synthetic license plan' }), '129.6', '12960');
});

test('16 twin synthetic license lines with distinct IDs all survive', () => {
  const lines = Array.from({ length: 16 }, (_, index) => line({ lineId: `LICENSE-${index}`, quantity: '1' }));
  const result = reconcileBilledInvoiceIncome(invoice({ lines, baseNet: '129.60' }));
  assert.equal(result.lines.length, 16);
  assert.equal(result.knownNetCents, '12960');
  assert.equal(result.detailComplete, true);
  assert.equal(result.pendingResidueDecimalExact, '0');
});

test('fractional quantity is exact, not rounded to whole units', () => {
  known(line({ quantity: '0.125', unitPrice: '8.10' }), '1.0125', '101');
});

test('explicit zero quantity stays zero', () => {
  known(line({ quantity: '0' }), '0', '0');
  known(line({ quantity: '-0.000000' }), '0', '0');
});

test('zero quantity still applies the explicit signed whole-line discount', () => {
  known(line({ quantity: '0', discountKind: 'AMOUNT', discountAmount: '0.50' }), '-0.5', '-50');
});

test('monetary discount is euros for the entire line, not per unit', () => {
  known(line({ discountKind: 'AMOUNT', discountAmount: '4.50' }), '360', '36000');
  known(line({ discountKind: 'AMOUNT', discountAmount: '0' }), '364.5', '36450');
});

test('explicit percentage is based on exact quantity × price, not euro subtraction', () => {
  known(line({ discountKind: 'PERCENT', discountPercent: '10' }), '328.05', '32805');
  known(line({ quantity: '3', unitPrice: '0.335', discountKind: 'PERCENT', discountPercent: '10' }), '0.9045', '90');
});

test('fractional percentage retains exact decimal precision', () => {
  known(line({ quantity: '3', unitPrice: '0.333333', discountKind: 'PERCENT', discountPercent: '12.5' }), '0.874999125', '87');
});

test('percentage boundaries zero and 100 are valid', () => {
  known(line({ discountKind: 'PERCENT', discountPercent: '0' }), '364.5', '36450');
  known(line({ discountKind: 'PERCENT', discountPercent: '100' }), '0', '0');
});

test('negative or >100 percentage is invalid and pending', () => {
  for (const discountPercent of ['-0.01', '100.000001']) {
    const result = computeBilledLineIncome(line({ discountKind: 'PERCENT', discountPercent }));
    assert.equal(result.status, 'PENDING');
    assert.equal(result.netDecimalExact, null);
    assert.ok(result.reasons.includes('INVALID_DISCOUNT_PERCENT'));
  }
});

test('unknown discount semantics never defaults to zero or euros', () => {
  const result = computeBilledLineIncome(line({ discountKind: 'UNKNOWN', discountAmount: '10' }));
  assert.equal(result.status, 'PENDING');
  assert.equal(result.netDecimalExact, null);
  assert.ok(result.reasons.includes('UNKNOWN_DISCOUNT_KIND'));
});

test('omitted or unrecognized discount kind remains pending at the runtime boundary', () => {
  for (const discountKind of [undefined, 'EUROS_MAYBE']) {
    const result = computeBilledLineIncome(line({ discountKind: discountKind as any }));
    assert.equal(result.normalized.discountKind, 'UNKNOWN');
    assert.equal(result.status, 'PENDING');
    assert.equal(result.netCents, null);
  }
});

test('missing amount/percentage does not become a zero discount', () => {
  for (const discountKind of ['AMOUNT', 'PERCENT'] as const) {
    const result = computeBilledLineIncome(line({ discountKind }));
    assert.equal(result.status, 'PENDING');
    assert.equal(result.netDecimalExact, null);
    assert.ok(result.reasons.includes(discountKind === 'AMOUNT' ? 'MISSING_DISCOUNT_AMOUNT' : 'MISSING_DISCOUNT_PERCENT'));
  }
});

test('contradictory explicit discount fields conflict instead of inventing semantics', () => {
  for (const input of [
    line({ discountKind: 'NONE', discountAmount: '1' }),
    line({ discountKind: 'AMOUNT', discountAmount: '1', discountPercent: '10' }),
    line({ discountKind: 'PERCENT', discountPercent: '10', discountAmount: '1' }),
  ]) {
    const result = computeBilledLineIncome(input);
    assert.equal(result.status, 'CONFLICT');
    assert.equal(result.netCents, null);
    assert.ok(result.reasons.includes('DISCOUNT_KIND_CONFLICT'));
  }
});

test('credit quantity retains negative sign without absolute-value conversion', () => {
  known(line({ quantity: '-45' }), '-364.5', '-36450');
});

test('credit unit price retains negative sign', () => {
  known(line({ unitPrice: '-8.10' }), '-364.5', '-36450');
});

test('credit amount discount uses its supplied signed algebra, no inferred correction', () => {
  known(line({ quantity: '-45', discountKind: 'AMOUNT', discountAmount: '-4.50' }), '-360', '-36000');
  known(line({ quantity: '-45', discountKind: 'AMOUNT', discountAmount: '4.50' }), '-369', '-36900');
});

test('credit percentage reduces negative gross magnitude by the explicit percent', () => {
  known(line({ quantity: '-45', discountKind: 'PERCENT', discountPercent: '10' }), '-328.05', '-32805');
});

test('two negative factors are multiplied without invoice-sign inference', () => {
  known(line({ quantity: '-2', unitPrice: '-8.10' }), '16.2', '1620');
});

test('null, omitted and empty quantity never mean one', () => {
  for (const quantity of [null, undefined, '']) {
    const result = computeBilledLineIncome(line({ quantity }));
    assert.equal(result.status, 'PENDING');
    assert.equal(result.netDecimalExact, null);
    assert.equal(result.normalized.quantity, quantity === undefined ? null : quantity);
    assert.ok(result.reasons.includes(quantity === '' ? 'INVALID_QUANTITY' : 'MISSING_QUANTITY'));
  }
});

test('missing unit price remains unknown, including zero quantity', () => {
  for (const quantity of ['45', '0']) {
    const result = computeBilledLineIncome(line({ quantity, unitPrice: null }));
    assert.equal(result.status, 'PENDING');
    assert.equal(result.netCents, null);
    assert.ok(result.reasons.includes('MISSING_UNIT_PRICE'));
  }
});

test('explicit-only net remains known while missing quantity stays pending', () => {
  const result = computeBilledLineIncome(line({ quantity: null, explicitNet: '364.50' }));
  assert.equal(result.status, 'PENDING');
  assert.equal(result.normalized.quantity, null);
  assert.equal(result.netDecimalExact, '364.5');
  assert.equal(result.netCents, '36450');
  assert.equal(result.netSource, 'EXPLICIT_NET');
  assert.equal(result.explicitNetValidation, 'NOT_CHECKABLE');
  assert.equal(result.formulaNetDecimalExact, null);
  const reconciled = reconcileBilledInvoiceIncome(invoice({ lines: [line({ quantity: null, explicitNet: '364.50' })] }));
  assert.equal(reconciled.knownNetCents, '36450');
  assert.equal(reconciled.pendingResidueCents, '0');
  assert.equal(reconciled.detailComplete, false);
  assert.ok(reconciled.reasons.includes('PENDING_LINES'));
});

test('accredited explicit net can be summed with absent formula or discount knowledge', () => {
  const result = computeBilledLineIncome(line({ quantity: null, unitPrice: null, discountKind: 'UNKNOWN', explicitNet: '-12.345678' }));
  assert.equal(result.status, 'PENDING');
  assert.equal(result.netDecimalExact, '-12.345678');
  assert.equal(result.netCents, '-1235');
  assert.equal(result.explicitNetValidation, 'NOT_CHECKABLE');
});

test('valid accredited explicit net stays calculable even if malformed formula inputs need repair', () => {
  const result = computeBilledLineIncome(line({ quantity: 'INVALID', explicitNet: '364.5' }));
  assert.equal(result.status, 'PENDING');
  assert.equal(result.netCents, '36450');
  assert.equal(result.explicitNetValidation, 'NOT_CHECKABLE');
  assert.ok(result.reasons.includes('INVALID_QUANTITY'));
});

test('explicit net is strictly validated against the exact available formula', () => {
  const result = computeBilledLineIncome(line({ explicitNet: '0364.500000' }));
  assert.equal(result.status, 'KNOWN');
  assert.equal(result.netSource, 'FORMULA');
  assert.equal(result.explicitNetValidation, 'MATCH');
  assert.equal(result.netDecimalExact, '364.5');
});

test('explicit/formula disagreement blocks the usable net even if cents round equally', () => {
  for (const explicitNet of ['400', '364.500001']) {
    const result = computeBilledLineIncome(line({ explicitNet }));
    assert.equal(result.status, 'CONFLICT');
    assert.equal(result.netDecimalExact, null);
    assert.equal(result.netCents, null);
    assert.equal(result.formulaNetDecimalExact, '364.5');
    assert.equal(result.explicitNetValidation, 'MISMATCH');
  }
});

test('invalid explicit net is not silently replaced with an otherwise valid formula', () => {
  const result = computeBilledLineIncome(line({ explicitNet: 'INVALID' }));
  assert.equal(result.status, 'PENDING');
  assert.equal(result.netCents, null);
  assert.equal(result.formulaNetDecimalExact, '364.5');
  assert.equal(result.explicitNetValidation, 'INVALID');
});

test('six-place quantity and price retain their twelve-place exact product', () => {
  known(line({ quantity: '1.234567', unitPrice: '8.123456' }), '10.028950703552', '1003');
});

test('round HALF_UP at cents only once after multiplication', () => {
  known(line({ quantity: '3', unitPrice: '0.333333' }), '0.999999', '100');
  known(line({ quantity: '3', unitPrice: '0.005' }), '0.015', '2');
});

test('discount is subtracted before any cent rounding', () => {
  known(line({ quantity: '3', unitPrice: '0.005', discountKind: 'AMOUNT', discountAmount: '0.005' }), '0.01', '1');
});

test('positive and negative cent ties round away from zero, nearby values do not', () => {
  for (const [unitPrice, cents] of [['1.004999', '100'], ['1.005000', '101'], ['-1.004999', '-100'], ['-1.005000', '-101']]) {
    const result = computeBilledLineIncome(line({ quantity: '1', unitPrice }));
    assert.equal(result.netCents, cents);
  }
});

test('locale separators, exponent notation, NaN and monetary JS numbers are rejected', () => {
  for (const unitPrice of ['8,10', '1e3', 'NaN', 'Infinity', '+8.10', 8.1 as any]) {
    const result = computeBilledLineIncome(line({ unitPrice }));
    assert.equal(result.status, 'PENDING');
    assert.equal(result.netCents, null);
  assert.ok(result.reasons.includes('INVALID_UNIT_PRICE'));
  }
});

test('invalid JS number and valid string with equal lexemes conflict deterministically', () => {
  const valid = line({ quantity: '1', unitPrice: '8.1' });
  const invalid = line({ quantity: '1', unitPrice: 8.1 as any });
  const a = dedupeBilledLineIncome([valid, invalid]);
  const b = dedupeBilledLineIncome([invalid, valid]);
  assert.deepEqual(a, b);
  assert.equal(a.conflicts.length, 1);
  assert.equal(a.lines[0].status, 'CONFLICT');
  assert.equal(a.lines[0].netCents, null);
});

test('raw VAT collection/generic amount aliases are never treated as normalized explicit net', () => {
  const result = computeBilledLineIncome({ ...line({ quantity: null }), importe_remesar: '441.045', amount: '364.5', importe: '364.5' } as any);
  assert.equal(result.status, 'PENDING');
  assert.equal(result.netCents, null);
  assert.equal(result.normalized.explicitNet, null);
});

test('stable identity excludes amount and is collision-safe across invoice/line delimiters', () => {
  assert.equal(computeBilledLineIncome(line()).identityKey, computeBilledLineIncome(line({ quantity: '16' })).identityKey);
  assert.notEqual(billedLineIncomeIdentity('A:B', 'C'), billedLineIncomeIdentity('A', 'B:C'));
  assert.notEqual(billedLineIncomeIdentity('A', '1'), billedLineIncomeIdentity('B', '1'));
  assert.equal(billedLineIncomeIdentity(' A ', ' 1 '), billedLineIncomeIdentity('A', '1'));
});

test('missing invoice/line identity is rejected, never synthesized from content or amount', () => {
  for (const [input, code] of [[line({ invoiceId: '' }), 'INVALID_INVOICE_ID'], [line({ lineId: ' ' }), 'INVALID_LINE_ID']] as const) {
    assert.throws(() => computeBilledLineIncome(input), (error: unknown) => error instanceof BilledLineIncomeError && error.code === code);
  }
});

test('identical repeat is idempotent and normalized decimal lexemes dedupe', () => {
  const result = dedupeBilledLineIncome([line(), line(), line({ quantity: '045.000000', unitPrice: '08.100000' })]);
  assert.equal(result.lines.length, 1);
  assert.equal(result.duplicateCount, 2);
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.lines[0].netCents, '36450');
  const repeated = reconcileBilledInvoiceIncome(invoice({ lines: [line(), line(), line()] }));
  assert.equal(repeated.knownNetCents, '36450');
  assert.equal(repeated.detailComplete, true);
});

test('different content for the same stable identity is a conflict, never first-wins', () => {
  const a = line(), b = line({ quantity: '16' });
  const result = dedupeBilledLineIncome([a, b, a]);
  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].status, 'CONFLICT');
  assert.equal(result.lines[0].netCents, null);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].contentKeys.length, 2);
  assert.equal(result.duplicateCount, 1);
  assert.deepEqual(result, dedupeBilledLineIncome([b, a, a]));
  const reconciled = reconcileBilledInvoiceIncome(invoice({ lines: [a, b] }));
  assert.equal(reconciled.detailComplete, false);
  assert.equal(reconciled.knownNetCents, '0');
  assert.equal(reconciled.pendingResidueCents, '36450');
});

test('same net but different formula/source attribution still conflicts', () => {
  for (const variant of [line({ quantity: '90', unitPrice: '4.05' }), line({ productId: 'SYNTHETIC-PRODUCT' }), line({ sourceLocator: 'SYNTHETIC-OTHER-SOURCE' })]) {
    const result = dedupeBilledLineIncome([line(), variant]);
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.lines[0].netCents, null);
  }
});

test('two equal lines with different IDs survive without concept/amount dedupe', () => {
  const result = reconcileBilledInvoiceIncome(invoice({ lines: [line(), line({ lineId: 'SOURCE-LINE-2' })], baseNet: '729.00' }));
  assert.equal(result.lines.length, 2);
  assert.equal(result.knownNetCents, '72900');
  assert.equal(result.detailComplete, true);
});

test('invoice reconciliation conserves contracted and unlinked lines without inventing a contract', () => {
  const result = reconcileBilledInvoiceIncome(invoice({ baseNet: '385.00', lines: [
    line({ contractCode: 'SYNTHETIC-CONTRACT' }),
    line({ lineId: 'UNLINKED-LINE', quantity: '2', unitPrice: '10.25', contractCode: null, clientId: 'SYNTHETIC-CLIENT' }),
  ] }));
  assert.equal(result.detailComplete, true);
  assert.equal(result.knownNetCents, '38500');
  assert.equal(result.pendingResidueCents, '0');
  assert.equal(result.lines.find(item => item.normalized.lineId === 'UNLINKED-LINE')!.normalized.contractCode, null);
});

test('pending line leaves signed residual instead of forcing a balancing detail', () => {
  const result = reconcileBilledInvoiceIncome(invoice({ baseNet: '400', lines: [line(), line({ lineId: 'UNKNOWN-LINE', quantity: null })] }));
  assert.equal(result.detailComplete, false);
  assert.equal(result.knownNetDecimalExact, '364.5');
  assert.equal(result.pendingResidueDecimalExact, '35.5');
  assert.equal(result.baseNetCents, '40000');
  assert.equal(BigInt(result.knownNetCents) + BigInt(result.pendingResidueCents!), BigInt(result.baseNetCents!));
});

test('bad base never completes detail, even when difference rounds to zero cents', () => {
  for (const [baseNet, residue] of [['364', '-0.5'], ['364.500001', '0.000001']]) {
    const result = reconcileBilledInvoiceIncome(invoice({ baseNet }));
    assert.equal(result.detailComplete, false);
    assert.equal(result.pendingResidueDecimalExact, residue);
    assert.ok(result.reasons.includes('DETAIL_BASE_MISMATCH'));
  }
});

test('missing or invalid base has unknown residual but retains calculable known net', () => {
  for (const baseNet of [null, 'UNKNOWN', 364.5 as any]) {
    const result = reconcileBilledInvoiceIncome(invoice({ baseNet }));
    assert.equal(result.status, 'PENDING');
    assert.equal(result.baseNetDecimalExact, null);
    assert.equal(result.pendingResidueDecimalExact, null);
    assert.equal(result.pendingResidueCents, null);
    assert.equal(result.knownNetCents, '36450');
  }
});

test('absent/nonexhaustive detail stays pending, including a coincidentally matching subtotal', () => {
  const absent = reconcileBilledInvoiceIncome(invoice({ lines: null }));
  assert.equal(absent.knownNetCents, '0');
  assert.equal(absent.pendingResidueCents, '36450');
  assert.ok(absent.reasons.includes('MISSING_DETAIL'));
  for (const detailExhaustive of [false, undefined]) {
    const result = reconcileBilledInvoiceIncome(invoice({ detailExhaustive }));
    assert.equal(result.knownNetCents, '36450');
    assert.equal(result.pendingResidueCents, '0');
    assert.equal(result.detailComplete, false);
    assert.ok(result.reasons.includes('DETAIL_NOT_EXHAUSTIVE'));
  }
});

test('explicit exhaustive empty detail can only complete an exact zero base', () => {
  assert.equal(reconcileBilledInvoiceIncome(invoice({ baseNet: '0', lines: [] })).detailComplete, true);
  assert.equal(reconcileBilledInvoiceIncome(invoice({ baseNet: '1', lines: [] })).detailComplete, false);
});

test('a line from another invoice is rejected, not added to canonical invoice income', () => {
  const result = reconcileBilledInvoiceIncome(invoice({ lines: [line(), line({ invoiceId: 'SYNTHETIC-INVOICE-B' })] }));
  assert.equal(result.knownNetCents, '36450');
  assert.equal(result.lines.length, 1);
  assert.equal(result.rejectedLineKeys.length, 1);
  assert.equal(result.detailComplete, false);
  assert.ok(result.reasons.includes('LINE_INVOICE_MISMATCH'));
});

test('separate invoices/months keep the same source line ID distinct', () => {
  const a = line({ invoiceDate: '2026-11-01' });
  const b = line({ invoiceId: 'SYNTHETIC-INVOICE-B', invoiceDate: '2026-12-01', quantity: '16' });
  const result = dedupeBilledLineIncome([a, b]);
  assert.equal(result.lines.length, 2);
  assert.equal(result.conflicts.length, 0);
  assert.equal(reconcileBilledInvoiceIncome(invoice({ lines: [a] })).knownNetCents, '36450');
  assert.equal(reconcileBilledInvoiceIncome(invoice({ invoiceId: b.invoiceId, baseNet: '129.60', lines: [b] })).knownNetCents, '12960');
});

test('credit invoice reconciles negative base and residual algebraically', () => {
  const result = reconcileBilledInvoiceIncome(invoice({ baseNet: '-400', lines: [line({ quantity: '-45' })] }));
  assert.equal(result.knownNetCents, '-36450');
  assert.equal(result.pendingResidueCents, '-3550');
  assert.equal(result.pendingResidueDecimalExact, '-35.5');
  assert.equal(result.detailComplete, false);
  assert.equal(reconcileBilledInvoiceIncome(invoice({ baseNet: '-364.50', lines: [line({ quantity: '-45' })] })).detailComplete, true);
});

test('invoice exact sum is rounded once, never the sum of individually rounded cents', () => {
  const lines = [line({ quantity: '1', unitPrice: '0.005' }), line({ lineId: 'SOURCE-LINE-2', quantity: '1', unitPrice: '0.005' })];
  const result = reconcileBilledInvoiceIncome(invoice({ baseNet: '0.01', lines }));
  assert.deepEqual(result.lines.map(item => item.netCents), ['1', '1']);
  assert.equal(result.knownNetDecimalExact, '0.01');
  assert.equal(result.knownNetCents, '1');
  assert.equal(result.pendingResidueCents, '0');
  assert.equal(result.detailComplete, true);
});

test('cent residual balances rounded base and known sum while exact residual stays exact', () => {
  const result = reconcileBilledInvoiceIncome(invoice({ baseNet: '0.006', lines: [line({ quantity: '1', unitPrice: '0.004' })] }));
  assert.equal(result.baseNetCents, '1');
  assert.equal(result.knownNetCents, '0');
  assert.equal(result.pendingResidueDecimalExact, '0.002');
  assert.equal(result.pendingResidueCents, '1');
  assert.equal(result.detailComplete, false);
});

test('computed products with 80 decimal places remain usable in invoice sums', () => {
  const unit = `0.${'0'.repeat(39)}1`;
  const exact = `0.${'0'.repeat(79)}1`;
  const result = reconcileBilledInvoiceIncome(invoice({ baseNet: '0', lines: [line({ quantity: unit, unitPrice: unit })] }));
  assert.equal(result.lines[0].netDecimalExact, exact);
  assert.equal(result.knownNetDecimalExact, exact);
  assert.equal(result.pendingResidueDecimalExact, `-${exact}`);
  assert.equal(result.knownNetCents, '0');
  assert.equal(result.detailComplete, false);
});

test('large exact money is retained as text; JS number boundary never loses safe integer cents', () => {
  known(line({ quantity: '1', unitPrice: '90071992547409.92' }), '90071992547409.92', '9007199254740992');
  assert.equal(billedIncomeCentsToSafeNumber('9007199254740991'), Number.MAX_SAFE_INTEGER);
  assert.equal(billedIncomeCentsToSafeNumber('-9007199254740991'), -Number.MAX_SAFE_INTEGER);
  assert.equal(billedIncomeCentsToSafeNumber('9007199254740992'), null);
  assert.equal(billedIncomeCentsToSafeNumber('-9007199254740992'), null);
  assert.equal(billedIncomeCentsToSafeNumber(null), null);
  assert.equal(billedIncomeCentsToSafeNumber('36450'), 36450);
  assert.throws(() => billedIncomeCentsToSafeNumber('364.50'), BilledLineIncomeError);
});

test('frozen inputs are never mutated; replay and input order are deterministic', () => {
  const inputs = freeze([line(), line({ lineId: 'SOURCE-LINE-2', quantity: '16' })]);
  const original = JSON.stringify(inputs);
  const first = dedupeBilledLineIncome(inputs);
  const second = dedupeBilledLineIncome(inputs);
  assert.deepEqual(first, second);
  assert.deepEqual(first, dedupeBilledLineIncome([...inputs].reverse()));
  const header = freeze(invoice({ baseNet: '494.10', lines: inputs }));
  assert.deepEqual(reconcileBilledInvoiceIncome(header), reconcileBilledInvoiceIncome(header));
  assert.equal(reconcileBilledInvoiceIncome(header).detailComplete, true);
  assert.equal(JSON.stringify(inputs), original);
  first.lines[0].normalized.description = 'Changed output only';
  first.lines[0].reasons.push('UNKNOWN_DISCOUNT_KIND');
  assert.equal(JSON.stringify(inputs), original);
  assert.deepEqual(dedupeBilledLineIncome(inputs), second);
});
