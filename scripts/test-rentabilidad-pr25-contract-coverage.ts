import assert from 'node:assert/strict';
import test from 'node:test';
import { projectBilledIncomeReport, restoreBilledIncomeProjection, type BilledIncomeProjectionCensus } from '../lib/rentabilidad/billed-income-projection';
import type { BilledLineIncomeInput } from '../lib/rentabilidad/billed-line-income';

// Synthetic/offline fixtures only. Regression labels are NOT real source data.
type Row = Record<string, any>;
type Coverage = NonNullable<BilledIncomeProjectionCensus['contractCoverage']>[number];
const clone = <T>(value: T): T => structuredClone(value);
const json = (value: unknown): string => JSON.stringify(value);
const A = 'SYNTHETIC-A', B = 'SYNTHETIC-B';
const kinds = ['fee', 'consumption', 'credit', 'discount'] as const;
const amounts = ['80', '15', '-5', '-3'];
const key = (code: string, kind: string): string => `SYNTHETIC-REFERENCE/${code}/${kind}`;
const metric = (income: number): Row => ({ income, rawIncome: income, knownIncome: income, incomeRecurring: income, incomeIT: 0, incomeOneOff: 0,
  cost: 2, rawCost: 2, estimatedCost: 0, rawEstimatedCost: 0, margin: income - 2, provisionalMargin: income - 2,
  afterPersonal: income - 3, afterPersonalCents: String((income - 3) * 100), personal: 1, allocatedPersonalCents: '100',
  incomePending: false, pending: false, contractedIncome: 999, forecastIncome: 1000 });
function fixture(codes = [A, B]): Row {
  const contracts = codes.map(contractCode => ({ ...metric(100), contractCode, clientCode: '1', product: 'Synthetic product' }));
  const clients = [{ ...metric(100 * codes.length), clientCode: '1', contracts }];
  const products = [{ ...metric(100 * codes.length + 10), product: 'Synthetic product', unscopedReference: 'retained' }];
  return { mode: 'real', period: '2026-11', clients, contracts: clone(contracts), products,
    monthly: [{ month: '2026-10', products: clone(products), clients: clone(clients) },
      { month: '2026-11', products: clone(products), clients: clone(clients), contracts: clone(contracts), consolidated: metric(9999) }],
    controls: { unrelated: true }, books: metric(9999), personal: [{ synthetic: true }], summary: metric(9999), ledger: metric(9999) };
}
function lines(code: string): BilledLineIncomeInput[] {
  return kinds.map((kind, i) => ({ invoiceId: 'SYNTHETIC-INVOICE', lineId: `${code}/${kind}`, quantity: '1', unitPrice: amounts[i],
    discountKind: 'NONE', explicitNet: amounts[i], netAuthority: 'ISP_DOCUMENT_NET', matchConfidence: 'SEGURO',
    contractCode: code, clientId: 'ISP000001', invoiceDate: '2026-11-03', description: `Synthetic ${kind}`, sourceLocator: `ISP:SYNTHETIC-INVOICE:${code}/${kind}`, contractReferenceKeys: [key(code, kind)] }));
}
function coverage(code: string): Coverage {
  const keys = kinds.map(kind => key(code, kind));
  return { contractCode: code, complete: true, expectedReferenceKeys: keys, coveredReferenceKeys: [...keys] };
}
function census(codes = [A, B]): BilledIncomeProjectionCensus {
  const sourceLines = codes.flatMap(lines);
  return { month: '2026-11', complete: true, sourceHash: 'a'.repeat(64), matchingPolicy: 'SAFE_ONLY_V2', contractCoverage: codes.map(coverage),
    invoices: [{ invoiceId: 'SYNTHETIC-INVOICE', clientCode: 'ISP000001', number: 'SYNTHETIC/1', baseNet: String(sourceLines.reduce((n, line) => n + Number(line.explicitNet), 0)),
      lines: sourceLines, detailExhaustive: true }] };
}
const contract = (report: Row, code = A): Row => report.clients[0].contracts.find((row: Row) => row.contractCode === code);
const controls = (report: Row): Row => report.controls.billedIncome;
function replaceCoverage(source: BilledIncomeProjectionCensus, index: number, entry: Coverage): void {
  source.contractCoverage = source.contractCoverage!.map((current, position) => position === index ? entry : current);
}
function frozen<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }
  return value;
}
function reversible(before: Row, source: BilledIncomeProjectionCensus, result: Row): void {
  assert.equal(json(restoreBilledIncomeProjection(JSON.parse(json(result)))), json(before));
  assert.equal(json(projectBilledIncomeReport(result, source)), json(result));
}
function blocked(before: Row, source: BilledIncomeProjectionCensus, code = A): Row {
  const result = projectBilledIncomeReport(frozen(before), frozen(source));
  assert.deepEqual(contract(result, code), contract(before, code));
  assert.deepEqual(result.contracts.find((row: Row) => row.contractCode === code), before.contracts.find((row: Row) => row.contractCode === code));
  assert.ok(controls(result).blockedContracts.some((row: Row) => row.contractCode === code && row.reasons.includes('CONTRACT_COVERAGE_INCOMPLETE')));
  assert.equal(controls(result).partial, true); assert.equal(controls(result).complete, false);
  if (code !== B && contract(before, B)) assert.equal(contract(result, B).income, 87, 'same-client / same-invoice independent contract must apply');
  reversible(before, source, result);
  return result;
}

test('complete coverage sums fee + consumption + credit + discount, with exact inverses and unchanged outer surfaces', () => {
  const before = frozen(fixture()), source = frozen(census()), result = projectBilledIncomeReport(before, source);
  for (const code of [A, B]) {
    assert.equal(contract(result, code).income, 87); assert.equal(contract(result, code).billedIncome.lines.length, 4);
    assert.equal(contract(result, code).billedIncome.originalIncomeCents, '10000');
    assert.equal(contract(result, code).billedIncome.deltaCents, '-1300');
  }
  assert.equal(result.clients[0].income, 174); assert.equal(result.products[0].income, 184);
  assert.equal(result.monthly[1].products[0].income, 184); assert.equal(controls(result).appliedContractCount, 2);
  assert.equal(controls(result).complete, true); assert.equal(controls(result).blockedContractCount, 0);
  for (const surface of ['books', 'personal', 'summary', 'ledger']) assert.deepEqual(result[surface], before[surface]);
  assert.deepEqual(result.monthly[0], before.monthly[0]); reversible(before, source, result);
});

test('every missing fee, consumption, credit or discount blocks that contract; a safe line never certifies total completeness', () => {
  for (const missing of kinds) {
    const source = census();
    source.invoices[0].lines = source.invoices[0].lines!.filter(line => !line.contractReferenceKeys!.includes(key(A, missing)));
    // Forged complete:true + claimed coverage cannot replace actual evidence.
    blocked(fixture(), source);
  }
  const source = census();
  source.invoices[0].lines = source.invoices[0].lines!.filter(line => line.contractCode !== A || line.contractReferenceKeys!.includes(key(A, 'fee')));
  replaceCoverage(source, 0, { ...coverage(A), complete: false, coveredReferenceKeys: [key(A, 'fee')] });
  blocked(fixture(), source);
});

test('unlinked/no-candidate reference line blocks its owner even if another safe line covers that same reference', () => {
  for (const net of ['-1', null]) {
    const source = census();
    const orphan: BilledLineIncomeInput = { ...lines(A)[2], lineId: 'SYNTHETIC-ORPHAN', contractCode: null, candidateContractCodes: [],
      matchConfidence: 'DUDOSO', explicitNet: net, quantity: null, unitPrice: null, discountKind: 'UNKNOWN' };
    source.invoices[0].lines = [...source.invoices[0].lines!, orphan];
    const result = blocked(fixture(), source);
    assert.ok(controls(result).unallocated.some((row: Row) => row.reason === 'CONTRACT_COVERAGE_INCOMPLETE'));
  }
});

test('nonexhaustive sets, missing metadata, duplicate keys/records, empty arrays and malformed metadata fail closed selectively', () => {
  const mutations: ((source: BilledIncomeProjectionCensus) => void)[] = [
    source => { replaceCoverage(source, 0, { ...coverage(A), complete: false }); },
    source => { replaceCoverage(source, 0, { ...coverage(A), coveredReferenceKeys: [key(A, 'fee')] }); },
    source => { replaceCoverage(source, 0, { ...coverage(A), expectedReferenceKeys: [key(A, 'fee')] }); },
    source => { replaceCoverage(source, 0, { ...coverage(A), expectedReferenceKeys: [...coverage(A).expectedReferenceKeys, key(A, 'fee')] }); },
    source => { replaceCoverage(source, 0, { ...coverage(A), coveredReferenceKeys: [...coverage(A).coveredReferenceKeys, key(A, 'fee')] }); },
    source => { source.contractCoverage = [...source.contractCoverage!, coverage(A)]; },
    source => { source.contractCoverage = [source.contractCoverage![1]]; },
    source => { replaceCoverage(source, 0, { ...coverage(A), expectedReferenceKeys: [], coveredReferenceKeys: [] }); },
    source => { replaceCoverage(source, 0, { ...coverage(A), complete: 'true' as any }); },
    source => { replaceCoverage(source, 0, { ...coverage(A), contractCode: ` ${A} ` }); },
    source => { replaceCoverage(source, 0, { ...coverage(A), expectedReferenceKeys: null as any }); },
    source => { replaceCoverage(source, 0, { ...coverage(A), coveredReferenceKeys: [''] }); },
    source => { replaceCoverage(source, 0, { ...coverage(A), expectedReferenceKeys: [42] as any }); },
    source => { replaceCoverage(source, 0, null as any); },
  ];
  for (const mutate of mutations) { const source = census(); mutate(source); blocked(fixture(), source); }
  for (const metadata of [[], null, {}, 'bad']) {
    const before = fixture(), source = census(); source.contractCoverage = metadata as any;
    const result = projectBilledIncomeReport(before, source);
    assert.deepEqual(result.clients, before.clients); assert.deepEqual(result.products, before.products);
    assert.equal(controls(result).applied, false); assert.equal(controls(result).blockedContractCount, 2);
    reversible(before, source, result);
  }
});

test('claimed keys must be evidenced, canonical and owned by the matching contract; missing/extra reference keys are not coverage', () => {
  for (const references of [null, [], [''], ['SYNTHETIC-FORGED-REFERENCE'], [` ${key(A, 'fee')} `], [key(A, 'fee'), key(A, 'fee')], [42], 'bad']) {
    const source = census(); source.invoices[0].lines = source.invoices[0].lines!.map(line => line.lineId === `${A}/fee` ? { ...line, contractReferenceKeys: references as any } : line);
    blocked(fixture(), source);
  }
  const source = census();
  replaceCoverage(source, 0, { ...coverage(A), expectedReferenceKeys: [...coverage(A).expectedReferenceKeys, 'SYNTHETIC-ABSENT'],
    coveredReferenceKeys: [...coverage(A).coveredReferenceKeys, 'SYNTHETIC-ABSENT'] });
  blocked(fixture(), source);
});

test('unknown contract coverage is audited, not a batch veto, but conflicting reference ownership blocks all claimants', () => {
  const source = census(); source.contractCoverage = [...source.contractCoverage!, coverage('SYNTHETIC-UNKNOWN')];
  const before = fixture(), result = projectBilledIncomeReport(before, source);
  assert.equal(contract(result).income, 87); assert.equal(contract(result, B).income, 87);
  assert.equal(controls(result).blockedContractCount, 0); assert.equal(controls(result).partial, true);
  assert.ok(controls(result).log.some((row: Row) => row.unknownContract && row.contractCode === 'SYNTHETIC-UNKNOWN'));
  reversible(before, source, result);
  const conflicting = census(); conflicting.contractCoverage = [...conflicting.contractCoverage!, { ...coverage(A), contractCode: 'SYNTHETIC-UNKNOWN' }];
  blocked(fixture(), conflicting);
  const shared = census(); replaceCoverage(shared, 1, { ...coverage(B), expectedReferenceKeys: [...coverage(B).expectedReferenceKeys, key(A, 'fee')],
    coveredReferenceKeys: [...coverage(B).coveredReferenceKeys, key(A, 'fee')] });
  const allBlocked = projectBilledIncomeReport(fixture(), shared);
  assert.equal(controls(allBlocked).blockedContractCount, 2); assert.equal(controls(allBlocked).applied, false);
});

test('covered reference cannot hide identity, confidence, authority, date, duplicate attribution or invoice conflict', () => {
  const mutations: ((source: BilledIncomeProjectionCensus) => void)[] = [
    source => { (source.invoices[0].lines![0] as Row).clientId = 'ISP000002'; },
    source => { (source.invoices[0].lines![0] as Row).contractCode = 'SYNTHETIC-UNKNOWN'; },
    source => { (source.invoices[0].lines![0] as Row).matchConfidence = 'PROBABLE'; },
    source => { (source.invoices[0].lines![0] as Row).netAuthority = undefined; },
    source => { (source.invoices[0].lines![0] as Row).explicitNet = null; },
    source => { (source.invoices[0].lines![0] as Row).invoiceDate = '2026-10-31'; },
    source => { (source.invoices[0].lines![0] as Row).invoiceId = 'SYNTHETIC-WRONG-INVOICE'; },
    source => { source.invoices[0].lines = [...source.invoices[0].lines!, { ...lines(A)[0], explicitNet: '81' }]; },
    source => { source.invoices[0].lines = [...source.invoices[0].lines!, { ...lines(A)[0], contractCode: null, candidateContractCodes: [] }]; },
    source => { source.invoices = [...source.invoices, { ...source.invoices[0], invoiceId: '', lines: [{ ...lines(A)[0], invoiceId: '' }] }]; },
  ];
  for (const mutate of mutations) { const source = census(); mutate(source); blocked(fixture(), source); }
  const source = census();
  const onlyA = { ...source.invoices[0], lines: lines(A), baseNet: '87' };
  source.invoices = [onlyA, { ...clone(onlyA), clientCode: '2' },
    { ...source.invoices[0], invoiceId: 'SYNTHETIC-INDEPENDENT', lines: lines(B).map(line => ({ ...line, invoiceId: 'SYNTHETIC-INDEPENDENT' })), baseNet: '87' }];
  blocked(fixture(), source);
});

test('several distinct safe lines can cover one reference; exact duplicates and reordered evidence remain deterministic', () => {
  const source = census();
  source.invoices[0].lines = [...source.invoices[0].lines!, { ...lines(A)[0], lineId: 'SYNTHETIC-FEE-SPLIT', explicitNet: '1', unitPrice: '1' }, clone(lines(A)[0])];
  source.invoices[0].baseNet = '175';
  source.invoices = [...source.invoices, clone(source.invoices[0])];
  const before = fixture(), result = projectBilledIncomeReport(before, source);
  assert.equal(contract(result).income, 88); assert.equal(contract(result).billedIncome.lines.length, 5);
  assert.equal(controls(result).duplicateLineCount, 1); assert.equal(controls(result).duplicateInvoiceCount, 1);
  assert.equal(controls(result).blockedContractCount, 0); reversible(before, source, result);
  const reversed = clone(source); reversed.contractCoverage = [...reversed.contractCoverage!].reverse().map(entry => ({ ...entry,
    expectedReferenceKeys: [...entry.expectedReferenceKeys].reverse(), coveredReferenceKeys: [...entry.coveredReferenceKeys].reverse() }));
  reversed.invoices = [...reversed.invoices].reverse().map(invoice => ({ ...invoice, lines: [...invoice.lines!].reverse() }));
  assert.equal(json(projectBilledIncomeReport(before, reversed)), json(result));
});

test('new incomplete coverage restores original baseline after an older projection, and later completion replaces once', () => {
  const before = fixture(), old = census(); delete old.contractCoverage;
  const previous = projectBilledIncomeReport(before, old); assert.equal(contract(previous).income, 87);
  const incomplete = census(); replaceCoverage(incomplete, 0, { ...coverage(A), complete: false });
  const next = projectBilledIncomeReport(previous, incomplete);
  assert.deepEqual(contract(next), contract(before)); assert.equal(contract(next, B).income, 87);
  assert.equal(next.clients[0].income, 187); assert.equal(next.products[0].income, 197);
  reversible(before, incomplete, next);
  const complete = census(); complete.sourceHash = 'b'.repeat(64);
  const restored = projectBilledIncomeReport(next, complete); assert.equal(contract(restored).income, 87);
  assert.equal(contract(restored).billedIncome.originalIncomeCents, '10000'); reversible(before, complete, restored);
});

test('many-to-many references are independent of invoice sourceLocator and cover several references per accepted line', () => {
  const before = fixture(), source = census();
  const aKeys = coverage(A).expectedReferenceKeys;
  source.invoices[0].lines = source.invoices[0].lines!.map(line => line.contractCode === A
    ? { ...line, sourceLocator: null, contractReferenceKeys: [...aKeys] } : line);
  const result = projectBilledIncomeReport(before, source);
  assert.equal(contract(result).income, 87); assert.equal(contract(result, B).income, 87);
  assert.equal(controls(result).blockedContractCount, 0); assert.equal(controls(result).complete, true);
  reversible(before, source, result);
  const forged = clone(source);
  forged.invoices[0].lines = forged.invoices[0].lines!.map(line => line.contractCode === A
    ? { ...line, sourceLocator: key(A, 'fee'), contractReferenceKeys: undefined } : line);
  blocked(fixture(), forged);
});

test('11 symbolic regression labels retain baseline while 22 independent complete deltas keep applying in the same invoice/client', () => {
  const incomplete = ['5475', '5474', '5445', '1725', '4308', '3845', '4973', '4307', '4944', '5260', '4999'];
  const complete = Array.from({ length: 22 }, (_, i) => `SYNTHETIC-COMPLETE-${i}`);
  const codes = [...incomplete, ...complete], before = fixture(codes), source = census(codes);
  source.invoices[0].lines = source.invoices[0].lines!.filter(line => !incomplete.includes(line.contractCode!) || line.contractReferenceKeys!.includes(key(line.contractCode!, 'fee')));
  // complete:true remains deliberately forged: the missing keys must be detected.
  const result = projectBilledIncomeReport(frozen(before), frozen(source));
  for (const code of incomplete) {
    assert.deepEqual(contract(result, code), contract(before, code));
    assert.ok(controls(result).blockedContracts.some((row: Row) => row.contractCode === code && row.reasons.includes('CONTRACT_COVERAGE_INCOMPLETE')));
  }
  for (const code of complete) { assert.equal(contract(result, code).income, 87); assert.equal(contract(result, code).billedIncome.deltaCents, '-1300'); }
  assert.equal(controls(result).appliedContractCount, 22); assert.equal(controls(result).blockedContractCount, 11);
  assert.equal(result.clients[0].income, incomplete.length * 100 + complete.length * 87);
  assert.equal(result.products[0].income, incomplete.length * 100 + complete.length * 87 + 10);
  reversible(before, source, result);
});

test('empty arrays are not coverage even for a zero-valued line, but nonempty zero evidence is complete', () => {
  const source = census();
  source.invoices[0].lines = source.invoices[0].lines!.filter(line => line.contractCode !== A);
  source.invoices[0].lines = [...source.invoices[0].lines!, { ...lines(A)[0], explicitNet: '0', unitPrice: '0' }];
  replaceCoverage(source, 0, { contractCode: A, complete: true, expectedReferenceKeys: [key(A, 'fee')], coveredReferenceKeys: [key(A, 'fee')] });
  source.invoices[0].baseNet = '87';
  const before = fixture(), result = projectBilledIncomeReport(before, source);
  assert.equal(contract(result).income, 0); assert.equal(controls(result).blockedContractCount, 0); reversible(before, source, result);
  const empty = clone(source); replaceCoverage(empty, 0, { contractCode: A, complete: true, expectedReferenceKeys: [], coveredReferenceKeys: [] });
  blocked(fixture(), empty);
});

test('no-evidence contracts without coverage are untouched and do not mark complete independent projections partial', () => {
  const before = fixture([A, B, 'SYNTHETIC-NO-EVIDENCE']), source = census();
  const result = projectBilledIncomeReport(before, source);
  assert.equal(contract(result).income, 87); assert.equal(contract(result, B).income, 87);
  assert.deepEqual(contract(result, 'SYNTHETIC-NO-EVIDENCE'), contract(before, 'SYNTHETIC-NO-EVIDENCE'));
  assert.equal(controls(result).blockedContractCount, 0); assert.equal(controls(result).complete, true);
  reversible(before, source, result);
});

test('opaque SHA-256 reference keys are corroborated exactly like synthetic keys', () => {
  const before = fixture(), source = census();
  const keys = new Map([A, B].flatMap((code, i) => kinds.map((kind, j) => [key(code, kind), `${i + 1}${j + 1}`.padEnd(64, 'a')] as const)));
  source.contractCoverage = source.contractCoverage!.map(entry => ({ ...entry,
    expectedReferenceKeys: entry.expectedReferenceKeys.map(key => keys.get(key)!), coveredReferenceKeys: entry.coveredReferenceKeys.map(key => keys.get(key)!) }));
  source.invoices[0].lines = source.invoices[0].lines!.map(line => ({ ...line, contractReferenceKeys: line.contractReferenceKeys!.map(key => keys.get(key)!) }));
  const result = projectBilledIncomeReport(before, source);
  assert.equal(contract(result).income, 87); assert.equal(contract(result, B).income, 87);
  assert.equal(controls(result).complete, true); reversible(before, source, result);
});

test('invalid duplicate invoice cannot reuse a valid line identity to hide a conflicting source customer', () => {
  const source = census();
  source.invoices = [...source.invoices, { ...source.invoices[0], clientCode: '2', lines: [clone(lines(A)[0]), { ...lines(A)[1], lineId: '' }] }];
  blocked(fixture(), source);
});

test('legacy and older SAFE_ONLY_V2 censuses without coverage keep their previous behavior', () => {
  const source = census(); delete source.contractCoverage;
  const before = fixture(), safe = projectBilledIncomeReport(before, source);
  assert.equal(contract(safe).income, 87); assert.equal(controls(safe).complete, true); reversible(before, source, safe);
  const legacy = census(); delete legacy.matchingPolicy;
  // Coverage is a SAFE_ONLY_V2 opt-in, not a change to the legacy atomic policy.
  legacy.contractCoverage = [];
  const result = projectBilledIncomeReport(before, legacy);
  assert.equal(contract(result).income, 87); assert.equal(controls(result).matchingPolicy, undefined); reversible(before, legacy, result);
});
