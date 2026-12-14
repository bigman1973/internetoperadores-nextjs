import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContractIncomeCoverage, contractCoverageReferenceKey as key, type ContractCoverageReference } from '../lib/rentabilidad/billed-contract-coverage';
const month = '2026-11';
const ref = (contractCode: string, locator: string, clientCode = '1'): ContractCoverageReference => ({ month, contractCode, clientCode, key: key('SYNTHETIC', month, locator) });
test('complete service includes quota, usage, bonus and discount, irrespective of sign or quantity', () => {
  const references = ['quota', 'usage', 'bonus', 'discount'].map(id => ref('c1', id));
  const value = buildContractIncomeCoverage(month, references, references.map(r => ({ clientCode: '1', contractCode: 'c1', classification: 'SEGURO' as const, referenceKeys: [r.key] })));
  assert.equal(value[0].complete, true); assert.equal(value[0].coveredReferenceKeys.length, 4);
});
test('missing discount makes only its own contract incomplete', () => {
  const a = ref('a', 'quota'), discount = ref('a', 'discount'), b = ref('b', 'full');
  const value = buildContractIncomeCoverage(month, [a, discount, b], [a, b].map(r => ({ clientCode: '1', contractCode: r.contractCode, classification: 'SEGURO' as const, referenceKeys: [r.key] })));
  assert.equal(value.find(r => r.contractCode === 'a')?.complete, false);
  assert.equal(value.find(r => r.contractCode === 'b')?.complete, true);
});
test('price-only PROBABLE cannot provide coverage or authorize a link', () => {
  const r = ref('a', 'quota'); const value = buildContractIncomeCoverage(month, [r], [{ clientCode: '1', contractCode: 'a', classification: 'PROBABLE', referenceKeys: [r.key] }]);
  assert.equal(value[0].complete, false); assert.deepEqual(value[0].coveredReferenceKeys, []);
});
test('DUDOSO without candidates still leaves its attributable source reference missing', () => {
  const r = ref('a', 'quota'); const value = buildContractIncomeCoverage(month, [r], [{ clientCode: '1', contractCode: null, classification: 'DUDOSO', referenceKeys: [] }]);
  assert.equal(value[0].complete, false);
});
test('observed reference from a different contract or customer is rejected', () => {
  const r = ref('a', 'quota');
  for (const [clientCode, contractCode] of [['2', 'a'], ['1', 'b']]) assert.throws(() => buildContractIncomeCoverage(month, [r], [{ clientCode, contractCode, classification: 'SEGURO', referenceKeys: [r.key] }]), /OBSERVATION_CONFLICT/);
});
test('conflicting customer of a contract or source key is rejected', () => {
  const r = ref('a', 'quota');
  assert.throws(() => buildContractIncomeCoverage(month, [r, { ...r, clientCode: '2' }], []), /REFERENCE_CONFLICT/);
  assert.throws(() => buildContractIncomeCoverage(month, [r, ref('a', 'other', '2')], []), /CLIENT_CONFLICT/);
});
test('duplicate identical observations cannot inflate coverage and output is order independent', () => {
  const references = [ref('b', 'b'), ref('a', 'a')];
  const observations = references.map(r => ({ clientCode: '1', contractCode: r.contractCode, classification: 'SEGURO' as const, referenceKeys: [r.key, r.key] }));
  assert.deepEqual(buildContractIncomeCoverage(month, references, observations), buildContractIncomeCoverage(month, references.toReversed(), observations.toReversed()));
  assert.equal(buildContractIncomeCoverage(month, references, observations)[0].coveredReferenceKeys.length, 1);
});
test('reference keys are opaque and invalid month, prose locator or unknown keys are rejected', () => {
  const r = ref('a', 'quota'); assert.match(r.key, /^[a-f0-9]{64}$/);
  assert.throws(() => key('SYNTHETIC', month, 'private prose / url'), /LOCATOR_INVALID/);
  assert.throws(() => buildContractIncomeCoverage('2026-13', [r], []), /INPUT_INVALID/);
  assert.throws(() => buildContractIncomeCoverage(month, [r], [{ clientCode: '1', contractCode: 'a', classification: 'SEGURO', referenceKeys: [key('SYNTHETIC', month, 'unknown')] }]), /OBSERVATION_CONFLICT/);
});
test('coverage metadata participates in content identity while absent legacy fields stay absent', async () => {
  const { computeBilledLineIncome, dedupeBilledLineIncome } = await import('../lib/rentabilidad/billed-line-income');
  const line = { invoiceId: 'SYN-1', lineId: 'ordinal:0', quantity: '1', unitPrice: '10', discountKind: 'NONE' as const };
  const legacy = computeBilledLineIncome(line);
  assert.equal(Object.hasOwn(legacy.normalized, 'contractReferenceKeys'), false);
  const refs = [key('SYNTHETIC', month, 'quota')], withRef = { ...line, contractReferenceKeys: refs };
  const normalized = computeBilledLineIncome(withRef);
  assert.notEqual(normalized.contentKey, legacy.contentKey);
  assert.deepEqual(normalized.normalized.contractReferenceKeys, refs);
  assert.notEqual(normalized.normalized.contractReferenceKeys, refs);
  const duplicate = dedupeBilledLineIncome([withRef, { ...withRef, contractReferenceKeys: [...refs, ...refs] }]);
  assert.equal(duplicate.conflicts.length, 1);
});
