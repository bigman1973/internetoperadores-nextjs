import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  applySafeBilledContractMatch, matchBilledContract, normalizeBilledMatchingClientCode, normalizeBilledTariff,
  type BilledMatchingContract, type BilledMatchingLine,
} from '../lib/rentabilidad/billed-contract-matching';
import { computeBilledLineIncome, type BilledLineIncomeInput } from '../lib/rentabilidad/billed-line-income';
import { projectBilledIncomeReport, type BilledIncomeProjectionCensus } from '../lib/rentabilidad/billed-income-projection';

// Entirely fictional business identities; no real customers or corpus descriptions.
const CLIENT = 'SYNTHETIC-CLIENT-A';
const line = (patch: Partial<BilledMatchingLine> = {}): BilledMatchingLine => ({
  clientCode: CLIENT, invoiceId: 'SYNTHETIC-INVOICE-A', lineId: 'SYNTHETIC-LINE-A',
  tariff: 'SYNTHETIC NETWORK ADVANCED', unitPrice: '10.62', ...patch,
});
const contract = (patch: Partial<BilledMatchingContract> = {}): BilledMatchingContract => ({
  clientCode: CLIENT, contractCode: 'SYNTHETIC-CONTRACT-A', tariff: 'SYNTHETIC NETWORK ADVANCED',
  unitPrice: '10.62', active: true, ...patch,
});
const sha = (text: string): string => createHash('sha256').update(normalizeBilledTariff(text)).digest('hex');
function frozen<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }
  return value;
}
function notSafe(input: BilledMatchingLine | null | undefined, sources: readonly BilledMatchingContract[] | null | undefined) {
  const result = matchBilledContract(input, sources);
  assert.notEqual(result.classification, 'SEGURO'); assert.equal(result.contractCode, null);
  return result;
}

test('business client-code formatting strips ISP/zeroes only; never coerces native IDs', () => {
  for (const source of [' ISP000000042 ', 'isp000042', '000042', '42']) assert.equal(normalizeBilledMatchingClientCode(source), '42');
  assert.equal(normalizeBilledMatchingClientCode('SYNTHETIC-CLIENT-0042'), 'SYNTHETIC-CLIENT-0042');
  assert.equal(normalizeBilledMatchingClientCode(42), '');
  assert.equal(normalizeBilledMatchingClientCode({ toString() { throw Error('must not stringify'); } }), '');
  const result = matchBilledContract(line({ clientCode: 'isp000042' }), [contract({ clientCode: '000042' })]);
  assert.equal(result.classification, 'SEGURO'); assert.equal(result.clientCode, '42');
});
test('shared tariff normalizer is NFKD, uppercase and non-alphanumeric whitespace', () => {
  assert.equal(normalizeBilledTariff('  Buzón — GÓOGLE\tWorkspace!  '), 'BUZON GOOGLE WORKSPACE');
  assert.equal(normalizeBilledTariff(null), ''); assert.equal(normalizeBilledTariff(10), '');
});
test('unique exact tariff in correct client is safe; candidate codes are business codes', () => {
  const result = matchBilledContract(line(), [contract()]);
  assert.equal(result.classification, 'SEGURO'); assert.equal(result.contractCode, 'SYNTHETIC-CONTRACT-A');
  assert.ok(result.candidates[0].evidence.includes('TARIFF_EXACT'));
  assert.equal(result.candidates[0].priceComparison, 'EXACT');
});
test('exact article + correct business client suffices without a tariff or price', () => {
  const result = matchBilledContract(line({ tariff: null, articleCode: ' syn-art-01 ', unitPrice: null }),
    [contract({ tariff: null, articleCode: 'SYN-ART-01', unitPrice: null })]);
  assert.equal(result.classification, 'SEGURO'); assert.deepEqual(result.candidates[0].evidence, ['ARTICLE_EXACT']);
  notSafe(line({ tariff: null, articleCode: 'SYN-ART-01' }), [contract({ clientCode: 'SYNTHETIC-CLIENT-B', articleCode: 'SYN-ART-01' })]);
});
test('a different business client is never eligible even with same tariff, price and article', () => {
  const result = notSafe(line({ articleCode: 'SYN-ART' }), [contract({ clientCode: 'SYNTHETIC-CLIENT-B', articleCode: 'SYN-ART' })]);
  assert.deepEqual(result.candidateContractCodes, []); assert.ok(result.reasons.includes('NO_CLIENT_CONTRACTS'));
});
test('two client business codes with identical names are never merged; names/internal IDs ignored', () => {
  const a = { ...contract(), clientName: 'SYNTHETIC SAME NAME', id: 7001, clientId: 7002 };
  const b = { ...contract({ clientCode: 'SYNTHETIC-CLIENT-B', contractCode: 'SYNTHETIC-CONTRACT-B' }), clientName: 'SYNTHETIC SAME NAME', id: 7003 };
  assert.equal(matchBilledContract(line(), [b, a]).contractCode, a.contractCode);
  assert.equal(matchBilledContract(line({ clientCode: b.clientCode }), [a, b]).contractCode, b.contractCode);
  notSafe({ ...line({ clientCode: null }), clientId: 7002, clientName: a.clientName } as BilledMatchingLine, [a, b]);
});
test('explicit Google alias unit price 10.62 and quantity 6 safely links without treating 63.72 as unit price', () => {
  const input = frozen({ ...line({ tariff: 'BUZON GOOGLE WORKSPACE' }), quantity: '6', discountKind: 'NONE' as const, contractCode: null });
  const sources = frozen([contract({ tariff: 'LICENCIA GOOGLE WORKSPACE INDIVIDUAL' })]);
  const result = matchBilledContract(input, sources);
  assert.equal(result.classification, 'SEGURO'); assert.ok(result.candidates[0].evidence.includes('TARIFF_ALIAS'));
  const applied = applySafeBilledContractMatch(input, sources);
  assert.notStrictEqual(applied, input); assert.equal(applied.unitPrice, '10.62'); assert.equal(applied.quantity, '6');
  assert.equal(computeBilledLineIncome(applied as BilledLineIncomeInput).netDecimalExact, '63.72');
  assert.equal(input.contractCode, null);
});
test('only the authorized exact Google and Microsoft aliases work bidirectionally', () => {
  for (const [a, b] of [['BUZON GOOGLE WORKSPACE', 'LICENCIA GOOGLE WORKSPACE INDIVIDUAL'], ['BUZON MICROSOFT OFFICE 365', 'LICENCIA MICROSOFT OFFICE 365']]) {
    assert.equal(matchBilledContract(line({ tariff: a }), [contract({ tariff: b })]).classification, 'SEGURO');
    assert.equal(matchBilledContract(line({ tariff: b }), [contract({ tariff: a })]).classification, 'SEGURO');
  }
  notSafe(line({ tariff: 'BUZON GOOGLE WORKSPACE' }), [contract({ tariff: 'LICENCIA GOOGLE WORKSPACE BUSINESS' })]);
  notSafe(line({ tariff: 'BUZON MICROSOFT OFFICE 365' }), [contract({ tariff: 'LICENCIA MICROSOFT OFFICE 365 PREMIUM' })]);
});
test('full billed tariff or authorized alias with recognized month suffix is exact evidence', () => {
  for (const description of [
    'SYNTHETIC NETWORK ADVANCED noviembre 2026', 'Cuota de SYNTHETIC NETWORK ADVANCED - 2026-11',
    'Facturación SYNTHETIC NETWORK ADVANCED (11/2026)', 'ABONO SYNTHETIC NETWORK ADVANCED MES DE NOVIEMBRE DE 2026',
    'SYNTHETIC NETWORK ADVANCED NOVEMBER 2026',
  ]) {
    const result = matchBilledContract(line({ tariff: null, description }), [contract()]);
    assert.equal(result.classification, 'SEGURO', description); assert.ok(result.candidates[0].evidence.includes('DESCRIPTION_EXACT'));
  }
  const result = matchBilledContract(line({ tariff: null, description: 'BUZÓN GOOGLE WORKSPACE - NOVIEMBRE 2026' }),
    [contract({ tariff: 'LICENCIA GOOGLE WORKSPACE INDIVIDUAL' })]);
  assert.equal(result.classification, 'SEGURO'); assert.ok(result.candidates[0].evidence.includes('DESCRIPTION_ALIAS'));
});
test('arbitrary extra prose or unrecognized month cannot be promoted by price to safe', () => {
  for (const description of ['AJUSTE EXTRA SYNTHETIC NETWORK ADVANCED NOVIEMBRE 2026', 'SYNTHETIC NETWORK ADVANCED OTRO SERVICIO', 'SYNTHETIC NETWORK ADVANCED 2026-13']) {
    notSafe(line({ tariff: null, description }), [contract()]);
  }
});
test('description hashes prove only exact normalized full tariff or authorized aliases', () => {
  const result = matchBilledContract(line({ tariff: null, description: null, descriptionMatchHashes: [sha('BUZÓN GOOGLE WORKSPACE'), 'invalid', sha('CUOTA')] }),
    [contract({ tariff: 'LICENCIA GOOGLE WORKSPACE INDIVIDUAL' })]);
  assert.equal(result.classification, 'SEGURO'); assert.ok(result.candidates[0].evidence.includes('DESCRIPTION_HASH_ALIAS'));
  const direct = matchBilledContract(line({ tariff: null, descriptionMatchHashes: [sha('synthetic network advanced').toUpperCase()] }), [contract()]);
  assert.equal(direct.classification, 'SEGURO'); assert.ok(direct.candidates[0].evidence.includes('DESCRIPTION_HASH_EXACT'));
});
test('hash of full description, unrelated tariff/client/NIF or partial common words is not equivalent evidence', () => {
  for (const descriptionMatchHashes of [[sha('SYNTHETIC NETWORK ADVANCED NOVIEMBRE 2026')], [sha('SYNTHETIC NETWORK')], [sha('INTERNET')], [sha(CLIENT)], ['f'.repeat(64)], []]) {
    notSafe(line({ tariff: null, descriptionMatchHashes }), [contract()]);
  }
  notSafe(line({ tariff: null, descriptionMatchHashes: [sha('SYNTHETIC NETWORK ADVANCED')] }), [contract({ clientCode: 'SYNTHETIC-CLIENT-B' })]);
  notSafe(line({ tariff: null, descriptionMatchHashes: [sha('CUOTA MENSUAL INTERNET')] }), [contract({ tariff: 'CUOTA MENSUAL INTERNET' })]);
});
test('common words and generic descriptions never constitute safe description evidence', () => {
  for (const tariff of ['INTERNET', 'SERVICIO', 'LICENCIA', 'CUOTA MENSUAL INTERNET', 'OFFICE 365']) {
    const result = notSafe(line({ tariff: null, description: tariff }), [contract({ tariff })]);
    assert.ok(!result.candidates.some(row => row.evidence.some(e => e.startsWith('DESCRIPTION'))));
  }
  notSafe(line({ tariff: null, description: 'SERVICIO INTERNET MENSUAL' }), [contract({ tariff: 'SYNTHETIC NETWORK ADVANCED' })]);
});
test('multiple exact candidates are resolved only by a unique exact signed decimal unit price', () => {
  const sources = [contract(), contract({ contractCode: 'SYNTHETIC-CONTRACT-B', unitPrice: '12.00' })];
  const result = matchBilledContract(line({ unitPrice: '00010.6200' }), sources);
  assert.equal(result.classification, 'SEGURO'); assert.equal(result.contractCode, 'SYNTHETIC-CONTRACT-A');
  assert.ok(result.reasons.includes('PRICE_DISAMBIGUATED')); assert.equal(result.candidates.length, 2);
  notSafe(line({ unitPrice: null }), sources); notSafe(line({ unitPrice: '99' }), sources);
  notSafe(line(), [sources[0], { ...sources[1], unitPrice: '10.62000' }]);
});
test('unknown price/activity or conflicting duplicate candidate cannot be excluded to force a price winner', () => {
  for (const patch of [{ unitPrice: null }, { unitPrice: 'invalid' }, { active: null }]) {
    notSafe(line(), [contract(), contract({ contractCode: 'SYNTHETIC-CONTRACT-B', ...patch })]);
  }
  notSafe(line(), [contract(), contract({ unitPrice: '12' })]);
});
test('subcent decimals are compared exactly, never rounded to equal cents', () => {
  const sources = [contract({ unitPrice: '10.6201' }), contract({ contractCode: 'SYNTHETIC-CONTRACT-B', unitPrice: '10.6202' })];
  assert.equal(matchBilledContract(line({ unitPrice: '10.620200' }), sources).contractCode, 'SYNTHETIC-CONTRACT-B');
  notSafe(line({ unitPrice: '10.62' }), sources);
  const huge = '123456789012345678901234567890.12345678901234567890';
  assert.equal(matchBilledContract(line({ unitPrice: huge }), [contract({ unitPrice: huge })]).classification, 'SEGURO');
});
test('price-only is review-only and never safe; fuzzy plus price is also review-only', () => {
  const priceOnly = notSafe(line({ tariff: null }), [contract()]);
  assert.equal(priceOnly.classification, 'PROBABLE'); assert.ok(priceOnly.reasons.includes('PRICE_ONLY'));
  const fuzzy = notSafe(line({ tariff: null, description: 'AJUSTE SYNTHETIC NETWORK ADVANCED' }), [contract()]);
  assert.equal(fuzzy.classification, 'PROBABLE'); assert.ok(fuzzy.reasons.includes('FUZZY_ONLY'));
  const ambiguous = notSafe(line({ tariff: null }), [contract(), contract({ contractCode: 'SYNTHETIC-CONTRACT-B' })]);
  assert.equal(ambiguous.classification, 'DUDOSO');
});
test('contradictory explicit article/tariff and decimal prices fail closed', () => {
  const articleConflict = notSafe(line({ articleCode: 'SYN-OTHER' }), [contract({ articleCode: 'SYN-ART' })]);
  assert.ok(articleConflict.reasons.includes('IDENTITY_EVIDENCE_CONFLICT'));
  notSafe(line({ articleCode: 'SYN-ART', tariff: 'SYNTHETIC OTHER PLAN' }), [contract({ articleCode: 'SYN-ART' })]);
  const mismatch = notSafe(line({ unitPrice: '11' }), [contract()]); assert.ok(mismatch.reasons.includes('UNIT_PRICE_CONFLICT'));
  for (const unitPrice of ['10,62', '1e1', '+10.62', '10.62 EUR', '', '10.6201', 10.62 as unknown as string]) notSafe(line({ unitPrice }), [contract()]);
});
test('signed credits preserve quantity, price, discount and net; never infer sign or abs price', () => {
  const sources = [contract(), contract({ contractCode: 'SYNTHETIC-CONTRACT-B', unitPrice: '-10.62' })];
  const credit = { ...line(), quantity: '-6', discountKind: 'NONE' as const, description: 'ABONO', contractCode: null };
  const applied = applySafeBilledContractMatch(credit, sources);
  assert.equal(applied.contractCode, 'SYNTHETIC-CONTRACT-A'); assert.equal(applied.quantity, '-6'); assert.equal(applied.unitPrice, '10.62');
  assert.equal(computeBilledLineIncome(applied as BilledLineIncomeInput).netDecimalExact, '-63.72');
  assert.equal(matchBilledContract(line({ unitPrice: '-10.62', description: 'FACTURA' }), sources).contractCode, 'SYNTHETIC-CONTRACT-B');
  notSafe(line({ unitPrice: '-10.62', description: 'ABONO' }), [contract()]);
});
test('inactive excluded, unknown activity remains non-safe and no assumed default active', () => {
  assert.equal(matchBilledContract(line(), [contract(), contract({ contractCode: 'SYNTHETIC-CONTRACT-B', active: false })]).classification, 'SEGURO');
  notSafe(line(), [contract({ active: false })]);
  const unknown = notSafe(line(), [contract({ active: undefined })]); assert.ok(unknown.reasons.includes('ACTIVITY_UNKNOWN'));
});
test('nulls, missing identities and absent contracts are deterministic non-safe results', () => {
  for (const input of [null, undefined, line({ clientCode: null }), line({ invoiceId: null }), line({ lineId: '' })]) notSafe(input, [contract()]);
  notSafe(line(), null); notSafe(line(), undefined); notSafe(line(), []);
  notSafe(line({ tariff: null, description: null, articleCode: null, unitPrice: null }), [contract()]);
});
test('identical business contract duplicates dedupe; conflicting variants block safe independent of order', () => {
  const a = contract(), duplicate = contract({ unitPrice: '0010.62000' });
  assert.equal(matchBilledContract(line(), [a, duplicate]).classification, 'SEGURO');
  const conflict = contract({ articleCode: 'SYN-ART' });
  const result = notSafe(line(), [a, conflict]); assert.ok(result.reasons.includes('CONTRACT_CODE_CONFLICT'));
  assert.deepEqual(result, matchBilledContract(line(), [conflict, a]));
});
test('frozen inputs remain untouched and candidate/reason order is deterministic', () => {
  const input = frozen(line()), sources = frozen([contract({ contractCode: 'SYNTHETIC-Z', unitPrice: '15' }), contract({ contractCode: 'SYNTHETIC-A' }), contract({ contractCode: 'SYNTHETIC-M', unitPrice: '20' })]);
  const before = JSON.stringify([input, sources]), result = matchBilledContract(input, sources);
  assert.deepEqual(result, matchBilledContract(input, [...sources].reverse()));
  assert.deepEqual(result.candidateContractCodes, ['SYNTHETIC-A', 'SYNTHETIC-M', 'SYNTHETIC-Z']);
  assert.equal(JSON.stringify([input, sources]), before);
});
test('getters never run; inherited identifying fields cannot supply safe evidence', () => {
  let calls = 0;
  const getterLine = { ...line() }; Object.defineProperty(getterLine, 'tariff', { get() { calls++; throw Error('no getter'); } });
  notSafe(getterLine, [contract()]);
  const getterContract = { ...contract() }; Object.defineProperty(getterContract, 'tariff', { get() { calls++; throw Error('no getter'); } });
  notSafe(line(), [getterContract]);
  const inherited = Object.create({ tariff: 'SYNTHETIC NETWORK ADVANCED' }); Object.assign(inherited, line({ tariff: undefined })); delete inherited.tariff;
  notSafe(inherited, [contract()]);
  const inheritedContract = Object.create({ clientCode: CLIENT }); Object.assign(inheritedContract, contract()); delete inheritedContract.clientCode;
  notSafe(line(), [inheritedContract]);
  const hashes: string[] = []; Object.defineProperty(hashes, '0', { get() { calls++; throw Error('no hash getter'); } });
  notSafe(line({ tariff: null, descriptionMatchHashes: hashes }), [contract()]);
  assert.equal(calls, 0);
});
test('application recomputes safe match, never overwrites links or copies getters; non-safe is same object', () => {
  const sources = [contract()];
  const probable = line({ tariff: null }); assert.strictEqual(applySafeBilledContractMatch(probable, sources), probable);
  const linked = { ...line(), contractCode: 'SYNTHETIC-EXISTING' }; assert.strictEqual(applySafeBilledContractMatch(linked, sources), linked);
  const existingGetter = { ...line() }; Object.defineProperty(existingGetter, 'contractCode', { get() { throw Error('no'); } });
  assert.strictEqual(applySafeBilledContractMatch(existingGetter, sources), existingGetter);
  const extraGetter = { ...line() }; Object.defineProperty(extraGetter, 'quantity', { get() { throw Error('no'); } });
  assert.strictEqual(applySafeBilledContractMatch(extraGetter, sources), extraGetter);
  const input = frozen({ ...line(), contractCode: null });
  const applied = applySafeBilledContractMatch(input, sources); assert.equal(applied.contractCode, contract().contractCode);
  assert.strictEqual(applySafeBilledContractMatch(applied, sources), applied);
});
test('safe application feeds existing projection with quantity 6; controls and income reflect 63.72 once', () => {
  const input = { ...line({ tariff: 'BUZON GOOGLE WORKSPACE' }), quantity: '6', discountKind: 'NONE' as const, contractCode: null };
  const sourceContract = contract({ tariff: 'LICENCIA GOOGLE WORKSPACE INDIVIDUAL' });
  const linked = applySafeBilledContractMatch(input, [sourceContract]);
  const reportContract = { ...sourceContract, product: 'Synthetic product', income: 10.62, rawIncome: 10.62, cost: 2 };
  const report = { mode: 'real', period: '2026-11', clients: [{ clientCode: CLIENT, income: 10.62, contracts: [reportContract] }], products: [{ product: 'Synthetic product', income: 10.62 }], controls: {} as Record<string, any> };
  const census: BilledIncomeProjectionCensus = { month: '2026-11', complete: true, sourceHash: 'a'.repeat(64), invoices: [{ invoiceId: input.invoiceId!, clientCode: CLIENT, baseNet: '63.72', detailExhaustive: true, lines: [linked as BilledLineIncomeInput] }] };
  const result = projectBilledIncomeReport(report, census);
  assert.equal(result.clients[0].contracts[0].income, 63.72); assert.equal(result.clients[0].income, 63.72);
  assert.equal(result.products[0].income, 63.72); assert.equal(result.controls.billedIncome.linkedNetCents, '6372');
  assert.deepEqual(projectBilledIncomeReport(result, census), result);
  assert.equal(reportContract.income, 10.62);
});
