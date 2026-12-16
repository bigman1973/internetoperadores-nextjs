import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  POLICY_FAMILIA,
  resolveFamiliaClassification,
  classifyFamiliaExistingContracts,
  extractFamiliaMovistarStructureLines,
  type FamiliaMovistarExistingCostLine,
  type FamiliaMovistarServiceRef,
} from '../lib/rentabilidad/classification-familia';

// All inputs/amounts/references in this suite are SYNTHETIC. These tests are not
// receipt evidence, a financial before/after, nor a real runtime/engine result.
const MONTH = '2026-11';
const EXPECTED_CODES = ['5497', '5499', '5881', '1867', '5363', '5407', '5368'];
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
function line(overrides: Partial<FamiliaMovistarExistingCostLine> = {}): FamiliaMovistarExistingCostLine {
  return {
    lineKey: 'synthetic:receipt:line:1', month: MONTH, provider: 'MOVISTAR', origin: 'existing_reconciliation',
    serviceReference: 'synthetic:service:1', sourceHash: 'a'.repeat(64), sourceVersion: 'synthetic-v1',
    contractCode: null, amountCents: '1234', state: 'REAL', alreadyInStructure: false, ...overrides,
  };
}
function ref(overrides: Partial<FamiliaMovistarServiceRef> = {}): FamiliaMovistarServiceRef {
  return {
    month: MONTH, beneficiary: 'Eugeni', label: 'familia', serviceReference: 'synthetic:service:1',
    lineKey: 'synthetic:receipt:line:1', sourceHash: 'a'.repeat(64), sourceVersion: 'synthetic-v1', ...overrides,
  };
}
function extract(lines: readonly FamiliaMovistarExistingCostLine[], refs: readonly FamiliaMovistarServiceRef[] = [ref()], month = MONTH) {
  return extractFamiliaMovistarStructureLines({ month, lines, authorizedServiceRefs: refs });
}

test('synthetic: registry contains exactly the seven authorized business codes', () => {
  assert.equal(POLICY_FAMILIA.id, 6);
  assert.equal(POLICY_FAMILIA.month, MONTH);
  assert.deepEqual(POLICY_FAMILIA.contracts.map(row => row.contractCode), EXPECTED_CODES);
  assert.equal(new Set(POLICY_FAMILIA.contracts.map(row => row.contractCode)).size, 7);
  assert.deepEqual(POLICY_FAMILIA.uncontractedMobileNames, ['Eugeni', 'Rosa', 'Mar', 'Carla', 'Pere Roselló']);
});

test('synthetic: every exact code receives only its authorized label', () => {
  for (const contractCode of EXPECTED_CODES) {
    const result = resolveFamiliaClassification({ contractCode, month: MONTH });
    assert.equal(result.reason, 'AUTHORIZED_EXACT_CONTRACT');
    assert.equal(result.scope, 'STAGING_MONTHLY_2026_11');
    assert.deepEqual(result.labels, [contractCode === '5368' ? 'familia' : 'a cuenta']);
    assert.equal(result.incomePolicy, 'DISPLAY_ZERO_PRESERVE_NATIVE');
    assert.equal(result.costPolicy, 'RETAIN_KNOWN_KEEP_UNKNOWN');
    assert.deepEqual(result.excludedComponents, []);
    assert.equal(Object.hasOwn(result, 'targetProduct'), false);
  }
});

test('synthetic: no neighbor, name, global alias, whitespace or internal ID matching', () => {
  for (const contractCode of ['5496', '5500', '2831', '5111', '', '05497', '5497 ', ' 5497', '5497.0', '+5497', 'JOEL BENET', 'Rosa', 'Pere Roselló', 'MULTISIM PERE ROSELLÓ', 'familia', '2587', '13', 'toString', '__proto__']) {
    const result = resolveFamiliaClassification({ contractCode, month: MONTH });
    assert.equal(result.reason, 'CONTRACT_NOT_AUTHORIZED', contractCode);
    assert.deepEqual(result.labels, []);
    assert.equal(result.scope, 'NONE');
    assert.equal(result.incomePolicy, 'PRESERVE_NATIVE');
    assert.equal(result.costPolicy, 'PRESERVE_NATIVE');
  }
  for (const contractCode of [5497, null, undefined] as unknown as string[]) {
    assert.equal(resolveFamiliaClassification({ contractCode, month: MONTH }).reason, 'CONTRACT_NOT_AUTHORIZED');
  }
});

test('synthetic: valid months outside November do not retroactively activate', () => {
  for (const year of ['2025', '2026', '2027']) {
    for (let number = 1; number <= 12; number++) {
      const month = `${year}-${String(number).padStart(2, '0')}`;
      if (month === MONTH) continue;
      const result = resolveFamiliaClassification({ contractCode: '5497', month });
      assert.equal(result.reason, 'OUTSIDE_AUTHORIZED_MONTH', month);
      assert.deepEqual(result.labels, []);
      assert.equal(result.scope, 'NONE');
      assert.deepEqual(classifyFamiliaExistingContracts({ month, contractCodes: EXPECTED_CODES }).records, []);
    }
  }
});

test('synthetic: malformed months fail closed including annual year-only input', () => {
  for (const month of ['', '2026', '2026-00', '2026-13', '2026-1', '2026-011', '2026-11-01', '2026-11 ', ' 2026-11', '1999-11', '2100-11', null, undefined] as unknown as string[]) {
    assert.equal(resolveFamiliaClassification({ contractCode: '5497', month }).reason, 'INVALID_MONTH');
    assert.deepEqual(classifyFamiliaExistingContracts({ month, contractCodes: EXPECTED_CODES }).records, []);
    assert.deepEqual(extractFamiliaMovistarStructureLines({ month, lines: [line()], authorizedServiceRefs: [ref()] }).fragments, []);
  }
  for (const month of ['2026-11\n', '2026-11\r', '2026-11\r\n', '2026-11\t']) {
    assert.equal(resolveFamiliaClassification({ contractCode: '5497', month }).reason, 'INVALID_MONTH');
  }
});

test('synthetic: registry and all resolver outputs are deeply frozen', () => {
  assert.ok(Object.isFrozen(POLICY_FAMILIA));
  assert.ok(Object.isFrozen(POLICY_FAMILIA.contracts));
  assert.ok(Object.isFrozen(POLICY_FAMILIA.contracts[0]));
  assert.ok(Object.isFrozen(POLICY_FAMILIA.uncontractedMobileNames));
  const result = resolveFamiliaClassification(deepFreeze({ contractCode: '5497', month: MONTH }));
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.labels));
  assert.ok(Object.isFrozen(result.excludedComponents));
  assert.throws(() => (POLICY_FAMILIA.contracts as unknown as unknown[]).push({ contractCode: '2831' }));
  assert.throws(() => (result.labels as unknown as string[]).push('familia'));
  assert.deepEqual(resolveFamiliaClassification({ contractCode: '5497', month: MONTH }), result);
});

test('synthetic: absent 5407/5368 are only missing from supplied input, never created', () => {
  const input = deepFreeze({ month: MONTH, contractCodes: ['5363', '1867', '5497', '5499', '5881', '2831'] });
  const before = JSON.stringify(input);
  const result = classifyFamiliaExistingContracts(input);
  assert.deepEqual(result.records.map(row => row.contractCode), EXPECTED_CODES.slice(0, 5));
  assert.deepEqual(result.missingInSuppliedInput, ['5407', '5368']);
  assert.deepEqual(result.duplicateAuthorizedCodes, []);
  assert.equal(JSON.stringify(input), before);
  assert.equal(Object.hasOwn(result, 'missingInIsp'), false);
  assert.ok(Object.isFrozen(result.records));
  assert.ok(Object.isFrozen(result.records[0]));
  assert.ok(Object.isFrozen(result.missingInSuppliedInput));
});

test('synthetic: exact existing 5407/5368 can classify without name or role validation', () => {
  const result = classifyFamiliaExistingContracts({ month: MONTH, contractCodes: EXPECTED_CODES });
  assert.equal(result.records.length, 7);
  assert.deepEqual(result.missingInSuppliedInput, []);
  assert.deepEqual(result.records.find(row => row.contractCode === '5368')?.classification.labels, ['familia']);
});

test('synthetic: empty input yields diagnostics only, not new records/costs', () => {
  const result = classifyFamiliaExistingContracts({ month: MONTH, contractCodes: [] });
  assert.deepEqual(result.records, []);
  assert.deepEqual(result.missingInSuppliedInput, EXPECTED_CODES);
  assert.equal(Object.hasOwn(result, 'totals'), false);
});

test('synthetic: duplicates are diagnosed and do not classify twice', () => {
  const result = classifyFamiliaExistingContracts({ month: MONTH, contractCodes: ['5497', '5497', '5368', '5368', '2831', '2831'] });
  assert.deepEqual(result.records, []);
  assert.deepEqual(result.duplicateAuthorizedCodes, ['5497', '5368']);
  assert.deepEqual(result.missingInSuppliedInput, ['5499', '5881', '1867', '5363', '5407']);
});

test('synthetic: classification does not overwrite native income/cost/coverage metadata', () => {
  const existing = deepFreeze({ contractCode: '1867', month: MONTH, rawIncome: 0.0015, cost: 524, knownCost: 524, estimatedCost: 1430, pendingCost: true, costSources: ['synthetic:receipt:line:1'], coverage: 'AMBIGUOUS' });
  const before = JSON.stringify(existing);
  const metadata = resolveFamiliaClassification(existing);
  assert.equal(metadata.incomePolicy, 'DISPLAY_ZERO_PRESERVE_NATIVE');
  assert.equal(metadata.costPolicy, 'RETAIN_KNOWN_KEEP_UNKNOWN');
  assert.equal(JSON.stringify(existing), before);
  for (const key of ['income', 'rawIncome', 'cost', 'knownCost', 'estimatedCost', 'margin', 'total', 'clientId', 'personId', 'roles']) assert.equal(Object.hasOwn(metadata, key), false);
});

test('synthetic: no cost is inferred from zero placeholders or missing costs', () => {
  for (const contractCode of ['5497', '5499', '5881', '5363']) {
    for (const cost of [undefined, null, 0]) {
      const existing = deepFreeze({ contractCode, month: MONTH, cost, hasCost: false, pendingCost: true, costSources: [] });
      const result = resolveFamiliaClassification(existing);
      assert.equal(result.costPolicy, 'RETAIN_KNOWN_KEEP_UNKNOWN');
      assert.equal(Object.hasOwn(result, 'cost'), false);
      assert.equal(Object.hasOwn(result, 'hasCost'), false);
      assert.equal(existing.hasCost, false);
      assert.equal(existing.pendingCost, true);
    }
  }
});

test('synthetic: exact existing Movistar reference preserves source amount without totals', () => {
  const input = deepFreeze({ month: MONTH, lines: [line()], authorizedServiceRefs: [ref()] });
  const before = JSON.stringify(input);
  const result = extractFamiliaMovistarStructureLines(input);
  assert.equal(result.fragments.length, 1);
  const fragment = result.fragments[0];
  assert.equal(fragment.lineKey, input.lines[0].lineKey);
  assert.equal(fragment.serviceReference, input.lines[0].serviceReference);
  assert.equal(fragment.sourceHash, input.lines[0].sourceHash);
  assert.equal(fragment.sourceVersion, input.lines[0].sourceVersion);
  assert.equal(fragment.amountCents, '1234');
  assert.equal(fragment.state, 'REAL');
  assert.equal(fragment.costKnown, true);
  assert.equal(fragment.target, 'structure');
  assert.equal(fragment.nonAdditive, true);
  assert.equal(fragment.alreadyInStructure, false);
  assert.deepEqual(fragment.labels, ['familia']);
  assert.deepEqual(result.rejected, []);
  assert.equal(result.unresolvedAuthorizations, 0);
  assert.equal(JSON.stringify(input), before);
  assert.equal(Object.hasOwn(result, 'totalCents'), false);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.fragments));
  assert.ok(Object.isFrozen(fragment));
  assert.ok(Object.isFrozen(fragment.labels));
});

test('synthetic: zero, credit and null remain exactly source values, not estimates or REAL promotions', () => {
  for (const amountCents of ['0', '-234', '0005', null]) {
    for (const state of ['REAL', 'ESTIMADO', 'PENDIENTE'] as const) {
      const fragment = extract([line({ amountCents, state })]).fragments[0];
      assert.equal(fragment.amountCents, amountCents);
      assert.equal(fragment.state, state);
      assert.equal(fragment.costKnown, amountCents !== null && state === 'REAL');
    }
  }
});

test('synthetic: all authorized mobile names require exact source references and expose no person data', () => {
  for (const beneficiary of POLICY_FAMILIA.uncontractedMobileNames) {
    for (const label of ['familia', 'a cuenta'] as const) {
      const fragment = extract([line()], [ref({ beneficiary, label })]).fragments[0];
      assert.deepEqual(fragment.labels, [label]);
      for (const key of ['beneficiary', 'name', 'clientId', 'personId', 'userId', 'roles', 'contractCode']) assert.equal(Object.hasOwn(fragment, key), false);
    }
  }
});

test('synthetic: no inferred service refs, price links or coincidental MULTISIM names', () => {
  const withDescription = { ...line(), description: 'MULTISIM PERE ROSELLÓ', name: 'Rosa', price: 12.34 };
  assert.deepEqual(extract([withDescription], []).fragments, []);
  assert.equal(extract([withDescription], []).rejected[0].reason, 'NO_EXACT_AUTHORIZED_SERVICE_REF');
  for (const beneficiary of ['Pere', 'Pere Roselló ', 'Rosa Mª Roselló', 'ROSA', 'ELISA MARIA ROSELLÓ PELAY', 'SEBASTIÁN RIBES ESTRELLA', '__proto__']) {
    assert.deepEqual(extract([withDescription], [ref({ beneficiary })]).fragments, []);
  }
});

test('synthetic: a contract-linked MULTISIM line from another client never enters uncontracted structure', () => {
  const result = extract([line({ contractCode: '2831' })], [ref({ beneficiary: 'Pere Roselló' })]);
  assert.deepEqual(result.fragments, []);
  assert.equal(result.rejected[0].reason, 'EXISTING_CONTRACT_NOT_ELIGIBLE');
  assert.equal(result.unresolvedAuthorizations, 1);
  for (const contractCode of EXPECTED_CODES) assert.deepEqual(extract([line({ contractCode })]).fragments, []);
});

test('synthetic: provider is exact MOVISTAR, no Telefónica/global aliases', () => {
  for (const provider of ['Telefónica', 'TELEFONICA', 'Movistar', 'movistar', 'MOVISTAR ', 'GOOGLE_WORKSPACE', 'MULTISIM PERE ROSELLÓ']) {
    const result = extract([line({ provider })]);
    assert.deepEqual(result.fragments, []);
    assert.equal(result.rejected[0].reason, 'INVALID_SOURCE_LINE');
  }
});

test('synthetic: exact full source identity is required, not equal price/name or partial reference', () => {
  for (const overrides of [
    { serviceReference: 'synthetic:service:10' }, { serviceReference: ' synthetic:service:1' },
    { lineKey: 'synthetic:receipt:line:2' }, { sourceHash: 'b'.repeat(64) },
    { sourceVersion: 'synthetic-v2' }, { month: '2026-10' },
  ]) {
    const result = extract([line()], [ref(overrides)]);
    assert.deepEqual(result.fragments, []);
    assert.equal(result.unresolvedAuthorizations, 1);
  }
});

test('synthetic: invalid/missing cost source identity or decimal/NaN amount fails closed', () => {
  for (const overrides of [
    { lineKey: '' }, { serviceReference: null }, { serviceReference: '' }, { sourceHash: '' },
    { sourceHash: 'a'.repeat(64) + '\n' }, { amountCents: '0\n' }, { amountCents: '-3\r\n' },
    { sourceVersion: '' }, { amountCents: '12.34' }, { amountCents: 'NaN' }, { amountCents: ' 0' },
    { month: '2026-10' }, { origin: 'synthetic_new_contract' }, { state: 'DECLARED' }, { alreadyInStructure: null },
  ] as unknown as Partial<FamiliaMovistarExistingCostLine>[]) {
    const result = extract([line(overrides)]);
    assert.deepEqual(result.fragments, []);
    assert.equal(result.rejected[0].reason, 'INVALID_SOURCE_LINE');
  }
});

test('synthetic: duplicate line identities fail closed, never double-count a source', () => {
  const result = extract([line(), line()]);
  assert.deepEqual(result.fragments, []);
  assert.deepEqual(result.rejected.map(row => row.reason), ['DUPLICATE_SOURCE_LINE', 'DUPLICATE_SOURCE_LINE']);
  assert.equal(result.unresolvedAuthorizations, 1);
});

test('synthetic: malformed service authorizations and beneficiary-only bindings never extract', () => {
  for (const overrides of [
    { lineKey: '' }, { serviceReference: '' }, { sourceHash: '' },
    { sourceHash: 'a'.repeat(64) + '\n' }, { sourceVersion: '' }, { label: 'other' },
  ] as unknown as Partial<FamiliaMovistarServiceRef>[]) {
    const result = extract([line()], [ref(overrides)]);
    assert.deepEqual(result.fragments, []);
    assert.equal(result.unresolvedAuthorizations, 1);
  }
});

test('synthetic: conflicting or duplicate authorizations fail closed', () => {
  for (const refs of [[ref(), ref()], [ref(), ref({ beneficiary: 'Rosa', label: 'a cuenta' })]]) {
    const result = extract([line()], refs);
    assert.deepEqual(result.fragments, []);
    assert.equal(result.rejected[0].reason, 'AMBIGUOUS_AUTHORIZED_SERVICE_REF');
    assert.equal(result.unresolvedAuthorizations, 2);
  }
});

test('synthetic: independent exact existing service lines can be classified without financial aggregation', () => {
  const second = line({ lineKey: 'synthetic:receipt:line:2', serviceReference: 'synthetic:service:2', amountCents: '-1234' });
  const secondRef = ref({ lineKey: second.lineKey, serviceReference: second.serviceReference!, beneficiary: 'Rosa', label: 'a cuenta' });
  const result = extract([line(), second], [ref(), secondRef]);
  assert.deepEqual(result.fragments.map(row => row.amountCents), ['1234', '-1234']);
  assert.deepEqual(result.fragments.map(row => row.labels), [['familia'], ['a cuenta']]);
  assert.equal(result.unresolvedAuthorizations, 0);
  assert.equal(Object.hasOwn(result, 'totals'), false);
});

test('synthetic: already-in-structure source stays explicitly non-additive', () => {
  const fragment = extract([line({ alreadyInStructure: true })]).fragments[0];
  assert.equal(fragment.alreadyInStructure, true);
  assert.equal(fragment.nonAdditive, true);
  assert.equal(fragment.amountCents, '1234');
});

test('synthetic: empty evidence produces no mobile lines, contracts or financial amounts', () => {
  const result = extract([], []);
  assert.deepEqual(result.fragments, []);
  assert.deepEqual(result.rejected, []);
  assert.equal(result.unresolvedAuthorizations, 0);
  const missing = extract([], [ref()]);
  assert.deepEqual(missing.fragments, []);
  assert.equal(missing.unresolvedAuthorizations, 1);
});

test('synthetic: Movistar outside November/annual view stays disabled', () => {
  for (const month of ['2026-01', '2026-10', '2026-12', '2027-11', '2026']) {
    const result = extract([line({ month })], [ref({ month })], month);
    assert.equal(result.scope, 'NONE');
    assert.deepEqual(result.fragments, []);
    assert.equal(result.unresolvedAuthorizations, 1);
  }
});

test('synthetic: extraction is deterministic and serialization-safe without mutation', () => {
  const input = deepFreeze({ month: MONTH, lines: [line({ amountCents: null, state: 'PENDIENTE' })], authorizedServiceRefs: [ref()] });
  const first = extractFamiliaMovistarStructureLines(input);
  assert.deepEqual(extractFamiliaMovistarStructureLines(input), first);
  assert.deepEqual(extractFamiliaMovistarStructureLines(JSON.parse(JSON.stringify(input))), first);
  assert.throws(() => (first.fragments as unknown as unknown[]).push(line()));
});

test('synthetic: pure module contains no IO imports, global aliases, mutation services or price matching', () => {
  const source = readFileSync(new URL('../lib/rentabilidad/classification-familia.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^\s*import\s/m);
  assert.doesNotMatch(source, /\b(?:fetch|process|require|readFileSync|writeFileSync|prisma|executeSql|session)\s*[.(]/);
  assert.doesNotMatch(source, /\.toLowerCase\(|\.normalize\(|\.includes\(line\.description|\.price\b/);
});
