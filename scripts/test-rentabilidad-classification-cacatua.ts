/** Synthetic unit tests only. Not native financial receipts or before/after evidence. */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  CACATUA_POLICY,
  resolveCacatuaClassification,
  type CacatuaClassificationInput,
  type CacatuaExplicitAnnualWindow,
} from '../lib/rentabilidad/classification-cacatua';

const MONTH = '2026-11';
// Independent exact transcription of authorization items[id=1], not tariff fixtures.
const EXPECTED_AIRE = [
  '389', '414', '768', '818', '847', '856', '960', '992', '1052',
  '1502', '1598', '2069', '2196', '2282', '2294', '2295', '2363',
  '2581', '2615', '2646', '2712', '2755', '2799', '2825', '2826',
  '2906', '3006', '3027', '3071', '3199', '3219', '3291', '3423',
  '3433', '3451', '3563',
];
const EXPECTED_XFERA = ['2038', '2815', '3208', '3862'];
const EXPECTED_PENDING = ['1025'];
const EXPECTED_RED = ['TEMPLUS', 'XOC', 'COGENT', 'RIPE'];
const ALL_AUTHORIZED = [...EXPECTED_AIRE, ...EXPECTED_XFERA, ...EXPECTED_PENDING];
const resolve = (contractCode: string, month = MONTH) =>
  resolveCacatuaClassification({ contractCode, month });

function assertNoOverride(result: ReturnType<typeof resolve>): void {
  assert.equal(result.applies, false);
  assert.equal(Object.hasOwn(result, 'targetProduct'), false);
  assert.deepEqual(result.excludedComponents, []);
  assert.deepEqual(result.labels, []);
  assert.equal(result.costHandling, 'unchanged');
  assert.equal(result.incomeHandling, 'preserve');
  assert.equal(result.financialEvidence, false);
}

function assertDeepFrozen(value: unknown): void {
  if (value === null || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true);
  for (const child of Object.values(value)) assertDeepFrozen(child);
}

function mutable(value: unknown): Record<string, any> {
  // Intentional escape hatch to attempt forbidden runtime mutation in this test.
  return value as Record<string, any>;
}

const FULL_2026: CacatuaExplicitAnnualWindow = Object.freeze({
  kind: 'explicit-annual-window', startMonth: '2026-01', endMonth: '2026-12',
});

test('synthetic: policy has exact disjoint 36/4/1 code registry', () => {
  assert.deepEqual(CACATUA_POLICY.moveToAire, EXPECTED_AIRE);
  assert.deepEqual(CACATUA_POLICY.remainXfera, EXPECTED_XFERA);
  assert.deepEqual(CACATUA_POLICY.remainPending, EXPECTED_PENDING);
  assert.equal(CACATUA_POLICY.moveToAire.length, 36);
  assert.equal(CACATUA_POLICY.remainXfera.length, 4);
  assert.equal(CACATUA_POLICY.remainPending.length, 1);
  assert.equal(new Set(ALL_AUTHORIZED).size, 41);
  assert.equal(CACATUA_POLICY.id, 1);
  assert.equal(CACATUA_POLICY.authorizedMonthlyPeriod, MONTH);
  assert.equal(CACATUA_POLICY.preserveGlobalIncome, true);
  assert.equal(CACATUA_POLICY.mutateNativeAssignments, false);
});

test('synthetic: all 36 Aire codes override sale product and exclude every Red component', () => {
  for (const code of EXPECTED_AIRE) {
    const result = resolve(code);
    assert.equal(result.applies, true, code);
    assert.equal(result.authorizedGroup, 'aire');
    assert.equal(result.scope, 'monthly-2026-11');
    assert.equal(result.targetProduct, 'Aire Networks');
    assert.deepEqual(result.excludedComponents, EXPECTED_RED);
    assert.equal(result.reason, 'AUTHORIZED_EXACT_CODE_TO_AIRE');
    assert.equal(result.costHandling, 'aire-pbx-invoice-link-required');
    assert.equal(result.incomeHandling, 'transfer-between-products-preserve-global');
    assert.ok(result.labels.includes('CACATUA_AIRE'));
    assert.equal(result.financialEvidence, false);
  }
});

test('synthetic: four retained codes stay Cablemóvil/Xfera with no individual cost', () => {
  for (const code of EXPECTED_XFERA) {
    const result = resolve(code);
    assert.equal(result.applies, true);
    assert.equal(result.authorizedGroup, 'retained-xfera');
    assert.equal(result.targetProduct, 'Cablemóvil/Xfera');
    assert.equal(result.reason, 'AUTHORIZED_EXACT_CODE_RETAINED_XFERA');
    assert.deepEqual(result.excludedComponents, []);
    assert.equal(result.costHandling, 'joint-xfera-declaration-only');
    assert.equal(result.incomeHandling, 'preserve');
    assert.equal(result.financialEvidence, false);
    assert.equal(Object.hasOwn(result, 'cost'), false);
    assert.equal(Object.hasOwn(result, 'amount'), false);
    assert.equal(Object.hasOwn(result, 'totalCents'), false);
  }
});

test('synthetic: 1025 remains pending without a product override', () => {
  const result = resolve('1025');
  assert.equal(result.applies, true);
  assert.equal(result.authorizedGroup, 'pending');
  assert.equal(Object.hasOwn(result, 'targetProduct'), false);
  assert.deepEqual(result.excludedComponents, []);
  assert.deepEqual(result.labels, ['CACATUA_CLASIFICACION_PENDIENTE']);
  assert.equal(result.reason, 'AUTHORIZED_EXACT_CODE_REMAINS_PENDING');
  assert.equal(result.costHandling, 'preserve-pending');
  assert.equal(result.incomeHandling, 'preserve');
});

test('synthetic: unrelated Cacatúa 826 and other authorized items are nonmembers', () => {
  for (const code of ['826', '2844', '3538', '5022', '4744', '5398', '5497', '4922', '2975', '5225']) {
    const result = resolve(code);
    assertNoOverride(result);
    assert.equal(result.authorizedGroup, null);
    assert.equal(result.reason, 'UNLISTED_CONTRACT_CODE');
  }
});

test('synthetic: exact codes only, no trim/coercion/name/phone/UUID/substring aliases', () => {
  for (const code of [
    '', '389 ', ' 389', '389\n', '0389', '+389', '389.0', '389e0',
    'CACATUA', 'Cacatúa', 'CACATUA (Cablemóvil)', 'CACATUA EMPRESA',
    'Aire Networks', 'Cablemóvil/Xfera', '973623216', 'STE',
    'prefix389', '389suffix', '389,414',
    '8270e0f0-7b12-4d60-bb60-1391fdf6fbba',
  ]) {
    assertNoOverride(resolve(code));
    assert.equal(resolve(code).reason, 'UNLISTED_CONTRACT_CODE');
  }
  assertNoOverride(resolve(389 as unknown as string));
  assertNoOverride(resolve(null as unknown as string));
});

test('synthetic: numeric census from 0 to 6000 cannot broaden the allowlist', () => {
  const authorized = new Set(ALL_AUTHORIZED);
  for (let number = 0; number <= 6000; number += 1) {
    const code = String(number);
    assert.equal(resolve(code).applies, authorized.has(code), code);
    if (!authorized.has(code)) assertNoOverride(resolve(code));
  }
});

test('synthetic: legacy product/provider/tariff cannot suppress Aire or include a nonmember', () => {
  const legacy = Object.freeze({
    contractCode: '389', month: MONTH,
    product: 'Cablemóvil/Xfera', provider: 'Cablemóvil', tariff: 'CACATUA (Cablemóvil)',
    income: null,
  });
  const result = resolveCacatuaClassification(legacy);
  assert.equal(result.targetProduct, 'Aire Networks');
  assert.deepEqual(result.excludedComponents, EXPECTED_RED);
  assert.equal(legacy.product, 'Cablemóvil/Xfera');
  assert.equal(legacy.income, null);
  assertNoOverride(resolveCacatuaClassification({ ...legacy, contractCode: '826' }));
});

test('synthetic: every other month of 2026 is inactive without an explicit annual window', () => {
  for (let number = 1; number <= 12; number += 1) {
    const month = `2026-${String(number).padStart(2, '0')}`;
    for (const code of ALL_AUTHORIZED) {
      const result = resolve(code, month);
      if (month === MONTH) {
        assert.equal(result.applies, true);
      } else {
        assertNoOverride(result);
        assert.equal(result.scope, 'outside-authorized-window');
        assert.equal(result.reason, 'OUTSIDE_AUTHORIZED_WINDOW');
        assert.notEqual(result.authorizedGroup, null);
      }
    }
  }
});

test('synthetic: valid past/future months do not activate retroactively', () => {
  for (const month of ['0001-01', '2025-11', '2027-11', '2027-01', '9999-12']) {
    for (const code of ALL_AUTHORIZED) {
      const result = resolve(code, month);
      assertNoOverride(result);
      assert.equal(result.scope, 'outside-authorized-window');
    }
  }
});

test('synthetic: malformed months are safe no-ops', () => {
  for (const month of [
    '', '2026', '2026-1', '2026-00', '2026-13', '2026-11-01', '2026-11T00:00:00Z',
    '2026-11 ', ' 2026-11', '2026-11\n', '2026-11\r', '0000-11',
    '20x6-11', '２０２６-１１', '-2026-11', '10000-11', null, undefined, 202611,
  ]) {
    const result = resolve('389', month as string);
    // Calling the helper with undefined would use its default argument.
    const actual = month === undefined
      ? resolveCacatuaClassification({ contractCode: '389', month: undefined as unknown as string })
      : result;
    assertNoOverride(actual);
    assert.equal(actual.scope, 'invalid-month');
    assert.equal(actual.reason, 'INVALID_MONTH');
  }
});

test('synthetic: explicit full annual window enables all 2026 months, not adjacent years', () => {
  for (let number = 1; number <= 12; number += 1) {
    const month = `2026-${String(number).padStart(2, '0')}`;
    for (const code of ALL_AUTHORIZED) {
      const result = resolveCacatuaClassification({ contractCode: code, month, annualWindow: FULL_2026 });
      assert.equal(result.applies, true);
      assert.equal(result.scope, month === MONTH ? 'monthly-2026-11' : 'explicit-annual-window');
    }
    assertNoOverride(resolveCacatuaClassification({ contractCode: '826', month, annualWindow: FULL_2026 }));
  }
  for (const month of ['2025-12', '2027-01']) {
    assertNoOverride(resolveCacatuaClassification({ contractCode: '389', month, annualWindow: FULL_2026 }));
  }
});

test('synthetic: explicit partial annual window has inclusive boundaries', () => {
  const window: CacatuaExplicitAnnualWindow = {
    kind: 'explicit-annual-window', startMonth: '2026-03', endMonth: '2026-07',
  };
  for (const month of ['2026-03', '2026-04', '2026-07']) {
    assert.equal(resolveCacatuaClassification({ contractCode: '389', month, annualWindow: window }).applies, true);
  }
  for (const month of ['2026-02', '2026-08']) {
    assertNoOverride(resolveCacatuaClassification({ contractCode: '389', month, annualWindow: window }));
  }
  // November remains the independently authorized monthly baseline.
  assert.equal(resolveCacatuaClassification({ contractCode: '389', month: MONTH, annualWindow: window }).applies, true);
});

test('synthetic: invalid explicit annual authorization never enables classification', () => {
  for (const annualWindow of [
    null, {}, { startMonth: '2026-01', endMonth: '2026-12' },
    { kind: 'inferred', startMonth: '2026-01', endMonth: '2026-12' },
    { kind: 'explicit-annual-window', startMonth: '2025-12', endMonth: '2026-12' },
    { kind: 'explicit-annual-window', startMonth: '2026-12', endMonth: '2026-01' },
    { kind: 'explicit-annual-window', startMonth: '2026-00', endMonth: '2026-12' },
    { kind: 'explicit-annual-window', startMonth: '2026-01', endMonth: '2026-13' },
    { kind: 'explicit-annual-window', startMonth: '2026-01\n', endMonth: '2026-12' },
  ]) {
    for (const month of ['2026-01', MONTH]) {
      const result = resolveCacatuaClassification({
        contractCode: '389', month,
        annualWindow: annualWindow as CacatuaExplicitAnnualWindow,
      });
      assertNoOverride(result);
      assert.equal(result.scope, 'invalid-annual-window');
      assert.equal(result.reason, 'INVALID_ANNUAL_WINDOW');
    }
  }
});

test('synthetic: joint EUR 39.48 monthly declaration is once, nonadditive and unallocated', () => {
  const group = CACATUA_POLICY.retainedXferaMonthlyDeclaration;
  assert.deepEqual(group.contractCodes, EXPECTED_XFERA);
  assert.equal(group.totalCents, 3948);
  assert.equal(group.currency, 'EUR');
  assert.equal(group.cadence, 'monthly');
  assert.equal(group.payer, 'Vola');
  assert.equal(group.basis, 'joint-business-declaration');
  assert.equal(group.additive, false);
  assert.equal(group.perContractAmount, null);
  assert.equal(group.financialEvidence, false);
  const text = JSON.stringify({ policy: CACATUA_POLICY, decisions: EXPECTED_XFERA.map(code => resolve(code)) });
  assert.equal(text.match(/3948/g)?.length, 1);
  assert.equal(text.includes('987'), false);
  assert.equal(text.includes('9.87'), false);
});

test('synthetic: no PBX amount, fabricated invoices, prices or financial totals in decisions', () => {
  assert.equal(CACATUA_POLICY.airePbxCost.amount, null);
  assert.equal(CACATUA_POLICY.airePbxCost.financialEvidence, false);
  for (const code of [...ALL_AUTHORIZED, '826']) {
    const result = resolve(code);
    assert.equal(result.financialEvidence, false);
    for (const key of [
      'cost', 'rawCost', 'knownCost', 'margin', 'income', 'rawIncome', 'price',
      'total', 'totalCents', 'sourceId', 'invoiceId', 'invoice', 'url', 'invoiceUrl',
    ]) assert.equal(Object.hasOwn(result, key), false, key);
  }
  assert.equal(Object.hasOwn(CACATUA_POLICY.retainedXferaMonthlyDeclaration, 'sourceId'), false);
});

test('synthetic: zero or unknown income does not certify zero cost for 414/2038', () => {
  for (const contractCode of ['414', '2038']) {
    for (const income of [0, null]) {
      const input = Object.freeze({ contractCode, month: MONTH, income, pending: true });
      const result = resolveCacatuaClassification(input);
      assert.equal(result.financialEvidence, false);
      assert.equal(Object.hasOwn(result, 'cost'), false);
      assert.equal(Object.hasOwn(result, 'margin'), false);
      assert.equal(input.income, income);
      assert.equal(input.pending, true);
    }
  }
});

test('synthetic: policy and all decision branches are deeply immutable', () => {
  assertDeepFrozen(CACATUA_POLICY);
  const decisions = [
    ...ALL_AUTHORIZED.map(code => resolve(code)), resolve('826'),
    resolve('389', '2026-01'), resolve('389', 'bad-month'),
    resolveCacatuaClassification({ contractCode: '389', month: MONTH, annualWindow: {} as CacatuaExplicitAnnualWindow }),
  ];
  for (const result of decisions) {
    assertDeepFrozen(result);
    assert.equal(Reflect.set(mutable(result), 'targetProduct', 'Other'), false);
    assert.equal(Reflect.set(mutable(result.labels), '0', 'BROKEN'), false);
    assert.equal(Reflect.set(mutable(result.excludedComponents), '0', 'BROKEN'), false);
  }
  assert.throws(() => mutable(CACATUA_POLICY.moveToAire).push('826'), TypeError);
  assert.equal(Reflect.set(mutable(CACATUA_POLICY.retainedXferaMonthlyDeclaration), 'totalCents', 987), false);
  assertNoOverride(resolve('826'));
  assert.deepEqual(resolve('389').excludedComponents, EXPECTED_RED);
});

test('synthetic: immutable input, deterministic repeats and serialization round-trip', () => {
  const input: CacatuaClassificationInput = Object.freeze({
    contractCode: '389', month: '2026-01', annualWindow: FULL_2026,
  });
  const before = JSON.stringify(input);
  const expected = resolveCacatuaClassification(input);
  for (let iteration = 0; iteration < 10; iteration += 1) {
    assert.deepEqual(resolveCacatuaClassification(input), expected);
    assert.deepEqual(resolveCacatuaClassification(JSON.parse(before)), expected);
    assert.equal(JSON.stringify(input), before);
  }
  assert.equal(expected.scope, 'explicit-annual-window');
});

test('synthetic: contract and annual-window traversal order cannot assign a price', () => {
  const direct = ALL_AUTHORIZED.map(code => resolve(code));
  const reversed = [...ALL_AUTHORIZED].reverse().map(code => resolve(code)).reverse();
  assert.deepEqual(reversed, direct);
  const totalBefore = CACATUA_POLICY.retainedXferaMonthlyDeclaration.totalCents;
  for (const code of [...EXPECTED_XFERA].reverse()) {
    for (const month of ['2026-12', '2026-01', MONTH]) {
      const result = resolveCacatuaClassification({ contractCode: code, month, annualWindow: FULL_2026 });
      assert.equal(Object.hasOwn(result, 'totalCents'), false);
      assert.equal(Object.hasOwn(result, 'price'), false);
    }
  }
  assert.equal(CACATUA_POLICY.retainedXferaMonthlyDeclaration.totalCents, totalBefore);
});
