import assert from 'node:assert/strict';
import test from 'node:test';
import {
  POLICY_DATOS101,
  resolveDatos101Classification,
  type Datos101ClassificationInput,
  type Datos101ClassificationReason,
  type Datos101ClassificationResult,
} from '../lib/rentabilidad/classification-datos101';

// All fixtures here are SYNTHETIC. No receipts, native invoices, financial
// before/after evidence, live assignments, or integrated motor results are used.
const EXACT_CODES = ['4744', '4501', '4502', '4503', '4504', '4968'];

function resolveRuntime(value: unknown): Datos101ClassificationResult {
  return resolveDatos101Classification(value as Datos101ClassificationInput);
}

function assertNoOverride(
  result: Datos101ClassificationResult,
  reason: Datos101ClassificationReason,
): void {
  assert.equal(result.reason, reason);
  assert.equal(result.scope, 'NONE');
  assert.deepEqual(result.excludedComponents, []);
  assert.deepEqual(result.labels, []);
  assert.equal(Object.hasOwn(result, 'targetProduct'), false);
  assert.equal(result.policyVersion, POLICY_DATOS101.version);
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

test('synthetic: typed policy has only the exact six codes and November staging scope', () => {
  assert.equal(POLICY_DATOS101.itemId, 4);
  assert.equal(POLICY_DATOS101.version, 'DATOS101_TEMPLUS_2026_11_V1');
  assert.equal(POLICY_DATOS101.scope, 'STAGING_MONTHLY');
  assert.deepEqual(POLICY_DATOS101.contractCodes, EXACT_CODES);
  assert.equal(new Set(POLICY_DATOS101.contractCodes).size, 6);
  assert.deepEqual(POLICY_DATOS101.months, ['2026-11']);
  assert.deepEqual(POLICY_DATOS101.excludedComponents, ['TEMPLUS']);
  assert.deepEqual(POLICY_DATOS101.labels, ['Datos 101']);
  assert.equal(POLICY_DATOS101.preservedContractProduct, 'Red propia');
  assert.equal(POLICY_DATOS101.preservedContractProvider, 'IO');
  assert.equal(POLICY_DATOS101.preservedCostSourceProvider, 'Cloud 101');
});

test('synthetic: each authorized code excludes only TEMPLUS and never targets a product', () => {
  for (const contractCode of EXACT_CODES) {
    const result = resolveDatos101Classification({ contractCode, month: '2026-11' });
    assert.equal(result.reason, 'AUTHORIZED_TEMPLUS_EXCLUSION');
    assert.equal(result.scope, 'STAGING_MONTHLY');
    assert.deepEqual(result.excludedComponents, ['TEMPLUS']);
    assert.deepEqual(result.labels, ['Datos 101']);
    assert.equal(Object.hasOwn(result, 'targetProduct'), false);
    assert.deepEqual(Object.keys(result).sort(), [
      'excludedComponents', 'labels', 'policyVersion', 'reason', 'scope',
    ]);
    for (const component of ['XOC', 'COGENT', 'RIPE', 'CLOUD_101']) {
      assert.equal(result.excludedComponents.some((entry) => entry === component), false);
    }
  }
});

test('synthetic: exact allowlist rejects every other canonical code from 1 to 10000', () => {
  const allowed = new Set(EXACT_CODES);
  for (let code = 1; code <= 10000; code += 1) {
    const contractCode = String(code);
    const result = resolveDatos101Classification({ contractCode, month: '2026-11' });
    if (!allowed.has(contractCode)) assertNoOverride(result, 'CONTRACT_NOT_AUTHORIZED');
    else assert.equal(result.reason, 'AUTHORIZED_TEMPLUS_EXCLUSION');
  }
  assertNoOverride(
    resolveDatos101Classification({ contractCode: '99999999999999999999', month: '2026-11' }),
    'CONTRACT_NOT_AUTHORIZED',
  );
});

test('synthetic: 4745 provenance and shared tariff/name/provider/price never extend eligibility', () => {
  const extraFields = deepFreeze({
    contractCode: '4745',
    month: '2026-11',
    provider: 'IO',
    product: 'Red propia',
    tariff: 'SYNTHETIC_SHARED_TARIFF',
    clientName: 'SYNTHETIC_SHARED_CUSTOMER',
    incomeCents: '100000',
    provenanceContractCodes: ['4744', '4745'],
    costSources: [{ provider: 'Cloud 101', provenanceContractCodes: ['4744', '4745'] }],
    labels: ['Datos 101'],
  });
  assertNoOverride(resolveDatos101Classification(extraFields), 'CONTRACT_NOT_AUTHORIZED');
  assertNoOverride(
    resolveRuntime({ ...extraFields, contractCode: '9876' }),
    'CONTRACT_NOT_AUTHORIZED',
  );
  const authorizedWithIrrelevantFields = { ...extraFields, contractCode: '4744' };
  assert.deepEqual(
    resolveDatos101Classification(authorizedWithIrrelevantFields),
    resolveDatos101Classification({ contractCode: '4744', month: '2026-11' }),
  );
});

test('synthetic: all valid months outside November 2026 remain no override, including annual replay', () => {
  for (const contractCode of EXACT_CODES) {
    for (const year of [2025, 2026, 2027]) {
      for (let monthNumber = 1; monthNumber <= 12; monthNumber += 1) {
        const month = `${year}-${String(monthNumber).padStart(2, '0')}`;
        const result = resolveDatos101Classification({ contractCode, month });
        if (month === '2026-11') assert.equal(result.reason, 'AUTHORIZED_TEMPLUS_EXCLUSION');
        else assertNoOverride(result, 'MONTH_NOT_AUTHORIZED');
      }
    }
  }
  for (const month of ['0001-01', '9999-12']) {
    assertNoOverride(
      resolveDatos101Classification({ contractCode: '4744', month }),
      'MONTH_NOT_AUTHORIZED',
    );
  }
});

test('synthetic: malformed months fail closed without normalization or current-date fallback', () => {
  for (const month of [
    '', '2026', '2026-1', '2026-00', '2026-13', '2026-011', '26-11',
    '2026-11-01', '2026-11T00:00:00Z', ' 2026-11', '2026-11 ', '2026-11\n',
    '0000-11', '２０２６-１１', '2026/11', null, undefined, 202611, {}, [],
  ]) {
    assertNoOverride(resolveRuntime({ contractCode: '4744', month }), 'INVALID_MONTH');
  }
});

test('synthetic: noncanonical commercial identities and internal IDs fail closed', () => {
  for (const contractCode of [
    '', ' ', '0', '04744', '4744 ', ' 4744', '4744\n', '+4744', '-4744',
    '4744.0', '4.744e3', '4744/4745', 'contract:4744', '４７４４',
    'synthetic-internal-id', null, undefined, 4744, {}, ['4744'],
  ]) {
    assertNoOverride(resolveRuntime({ contractCode, month: '2026-11' }), 'INVALID_CONTRACT_CODE');
  }
  assertNoOverride(resolveRuntime({ id: '4744', month: '2026-11' }), 'INVALID_CONTRACT_CODE');
});

test('synthetic: missing, null and non-object runtime inputs have explicit no-override reasons', () => {
  for (const value of [undefined, null, '4744', 4744, false, [], () => undefined]) {
    assertNoOverride(resolveRuntime(value), 'INVALID_INPUT');
  }
  assertNoOverride(resolveRuntime({}), 'INVALID_CONTRACT_CODE');
  assertNoOverride(resolveRuntime({ contractCode: '4744' }), 'INVALID_MONTH');
  assertNoOverride(
    resolveRuntime({ contractCode: '4745', month: '2026-13' }),
    'INVALID_MONTH',
  );
});

test('synthetic: frozen input stays identical and calls/JSON round trips are deterministic', () => {
  for (const contractCode of ['4744', '4745', '4501', 'unknown']) {
    const input = Object.freeze({ contractCode, month: '2026-11' });
    const original = JSON.stringify(input);
    const result = resolveDatos101Classification(input);
    assert.deepEqual(result, resolveDatos101Classification(input));
    assert.deepEqual(result, resolveDatos101Classification(JSON.parse(original)));
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
    assert.equal(JSON.stringify(input), original);
  }
});

test('synthetic: policy, all nested arrays and authorized/unknown results are immutable', () => {
  assert.equal(Object.isFrozen(POLICY_DATOS101), true);
  for (const array of [
    POLICY_DATOS101.contractCodes, POLICY_DATOS101.months,
    POLICY_DATOS101.excludedComponents, POLICY_DATOS101.labels,
  ]) {
    assert.equal(Object.isFrozen(array), true);
    assert.equal(Reflect.set(array, '0', 'SYNTHETIC_MUTATION'), false);
    assert.throws(() => (array as string[]).push('SYNTHETIC_MUTATION'), TypeError);
  }
  assert.equal(Reflect.set(POLICY_DATOS101, 'scope', 'PRODUCTION'), false);
  for (const contractCode of ['4744', '4745', 'unknown']) {
    const result = resolveDatos101Classification({ contractCode, month: '2026-11' });
    assert.equal(Object.isFrozen(result), true);
    assert.equal(Object.isFrozen(result.excludedComponents), true);
    assert.equal(Object.isFrozen(result.labels), true);
    assert.equal(Reflect.set(result, 'targetProduct', 'Cloud 101'), false);
    assert.throws(() => (result.excludedComponents as string[]).push('RIPE'), TypeError);
    assert.throws(() => (result.labels as string[]).push('GLOBAL_ALIAS'), TypeError);
  }
  assert.deepEqual(POLICY_DATOS101.contractCodes, EXACT_CODES);
  assert.deepEqual(resolveDatos101Classification({ contractCode: '4744', month: '2026-11' }).labels, ['Datos 101']);
});

test('synthetic: eligibility-only adapter preserves five sources, principal/provenance and all money', () => {
  // This adapter demonstrates the structural contract only. It is NOT the
  // allocator, pre-snapshot composition, or an integrated financial test.
  const source = (key: string, codes: string[], amountCents: string) => ({
    source: `synthetic:${key}`,
    sourceId: 'synthetic-source-only',
    provider: 'Cloud 101',
    status: 'SYNTHETIC_DECLARATION',
    method: 'synthetic principal/provenance',
    amountCents,
    provenanceContractCodes: codes,
    shares: [{ amountCents, residualCents: '0', provenanceContractCodes: codes }],
    provenance: [{ provenanceContractCodes: codes }],
    testContext: { schema: 'SYNTHETIC_ONLY', sourceLineKeys: [`synthetic-line:${key}`] },
  });
  const fixture = deepFreeze([
    {
      contractCode: '4744', provider: 'IO', product: 'Red propia', knownCostCents: '50000',
      legacyTemplusAllocationCents: '13098',
      networkTariff: { templus: true, xoc: true, cogent: true, ripe: true },
      costSources: [source('principal', ['4744', '4745'], '50000')],
    },
    {
      contractCode: '4501', provider: 'IO', product: 'Red propia', knownCostCents: '0',
      networkTariff: { templus: true }, costSources: [],
    },
    {
      contractCode: '4502', provider: 'IO', product: 'Red propia', knownCostCents: '0',
      networkTariff: { templus: true }, costSources: [],
    },
    {
      contractCode: '4503', provider: 'IO', product: 'Red propia', knownCostCents: '50000',
      networkTariff: { templus: true },
      costSources: [source('group', ['4501', '4502', '4503', '4504'], '40000'), source('shared-a', ['4503'], '10000')],
    },
    {
      contractCode: '4504', provider: 'IO', product: 'Red propia', knownCostCents: '0',
      networkTariff: { templus: true }, costSources: [],
    },
    {
      contractCode: '4968', provider: 'IO', product: 'Red propia', knownCostCents: '50000',
      networkTariff: { templus: true },
      costSources: [source('backup', ['4968'], '40000'), source('shared-b', ['4968'], '10000')],
    },
  ]);
  const original = JSON.stringify(fixture);
  const classified = fixture.map((contract) => ({
    contract,
    classification: resolveDatos101Classification({ contractCode: contract.contractCode, month: '2026-11' }),
  }));
  assert.equal(classified.flatMap(({ contract }) => contract.costSources).length, 5);
  for (let index = 0; index < fixture.length; index += 1) {
    assert.strictEqual(classified[index].contract, fixture[index]);
    assert.strictEqual(classified[index].contract.costSources, fixture[index].costSources);
    assert.equal(classified[index].contract.product, 'Red propia');
    assert.equal(classified[index].contract.provider, 'IO');
    assert.equal(classified[index].contract.networkTariff.templus, true);
    assert.deepEqual(classified[index].classification.excludedComponents, ['TEMPLUS']);
    assert.equal(Object.hasOwn(classified[index].classification, 'knownCostCents'), false);
    assert.equal(Object.hasOwn(classified[index].classification, 'costSources'), false);
    assert.equal(Object.hasOwn(classified[index].classification, 'coverage'), false);
  }
  assert.equal(classified[0].contract.knownCostCents, '50000');
  assert.equal(classified[0].contract.legacyTemplusAllocationCents, '13098');
  assert.deepEqual(classified[0].contract.costSources[0].provenanceContractCodes, ['4744', '4745']);
  assertNoOverride(
    resolveDatos101Classification({ contractCode: '4745', month: '2026-11' }),
    'CONTRACT_NOT_AUTHORIZED',
  );
  assert.equal(JSON.stringify(fixture), original);
});

test('synthetic: an exclusion is distinct from unknown use and does not change a global alias', () => {
  const excluded = resolveDatos101Classification({ contractCode: '4744', month: '2026-11' });
  const unknown = resolveDatos101Classification({ contractCode: '4745', month: '2026-11' });
  const historical = resolveDatos101Classification({ contractCode: '4744', month: '2026-10' });
  const existingGlobalAliases = Object.freeze({ Datos101: 'CLOUD_101', Templus: 'TEMPLUS' });
  const untouched = JSON.stringify(existingGlobalAliases);
  assert.deepEqual(excluded.excludedComponents, ['TEMPLUS']);
  assert.deepEqual(unknown.excludedComponents, []);
  assert.deepEqual(historical.excludedComponents, []);
  assert.equal(JSON.stringify(existingGlobalAliases), untouched);
  for (const result of [excluded, unknown, historical]) {
    assert.equal(Object.hasOwn(result, 'provider'), false);
    assert.equal(Object.hasOwn(result, 'costProvider'), false);
    assert.equal(Object.hasOwn(result, 'componentUsage'), false);
  }
});
