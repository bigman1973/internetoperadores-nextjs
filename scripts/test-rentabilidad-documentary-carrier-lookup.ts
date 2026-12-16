import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateCarrierLookup, CARRIER_DECLARATION_HASH, type CarrierLookupEvidence } from '../lib/rentabilidad/documentary-carrier-lookup';
import { STAGING_CARRIER_LOOKUP } from '../lib/rentabilidad/documentary-carrier-staging-evidence';
import { TELEFONICA_REAL_LINES, XFERA_FIBRE_LINES, CARRIER_TOTALS } from '../lib/rentabilidad/documentary-carrier-declarations';

/** Synthetic lookup fixtures only; never evidence of real ISP matches. */
const fixture = (): CarrierLookupEvidence => ({ schema: 'ISP_PHONE_LOOKUP_20261216_V1', month: '2026-11', declarationHash: CARRIER_DECLARATION_HASH,
  readOnly: true, provenance: 'ISP_EXPORT', capturedAt: '2026-12-16T17:00:00Z', complete: true,
  lookups: [{ phone: '973280500', field: 'telefono_contrato', status: 'MATCHED', matches: [{ contractCode: '5022', telefonoContrato: '973280500' }], locator: 'synthetic-test:row-1' }] });

test('literal declarations preserve counts, exact cents and all eight subcent amounts', () => {
  assert.equal(XFERA_FIBRE_LINES.length, 108); assert.equal(TELEFONICA_REAL_LINES.length, 121);
  assert.equal(XFERA_FIBRE_LINES.reduce((s, r) => s + r.amountCents, 0), 259288);
  assert.equal(TELEFONICA_REAL_LINES.reduce((s, r) => s + r.amountCents, 0), 259213);
  assert.equal(new Set(TELEFONICA_REAL_LINES.map(r => r.phone)).size, 121);
  assert.equal(TELEFONICA_REAL_LINES.filter(r => r.decimal.split('.')[1]?.length > 2).length, 8);
  assert.equal(CARRIER_TOTALS.cableProviders, 329877);
});
test('a complete unique literal phone match is accepted without names or prices', () => {
  const f = fixture(); assert.equal(validateCarrierLookup(f).get('973280500')?.matches[0].contractCode, '5022');
});
test('the deployed capability receipt is explicitly unavailable and never a negative census', () => {
  const map = validateCarrierLookup(STAGING_CARRIER_LOOKUP);
  assert.equal(STAGING_CARRIER_LOOKUP.complete, false);
  assert.ok(map.size >= 121); assert.ok([...map.values()].every(r => r.status === 'UNAVAILABLE' && r.matches.length === 0));
});
test('incomplete access cannot be relabeled MATCHED or NOT_FOUND', () => {
  const matched = fixture(); matched.complete = false; assert.throws(() => validateCarrierLookup(matched), /COVERAGE/);
  const missing = fixture(); missing.complete = false; missing.lookups = [{ ...missing.lookups[0], status: 'NOT_FOUND', matches: [] }];
  assert.throws(() => validateCarrierLookup(missing), /COVERAGE/);
});
test('distinct phones may refer to the same contract; duplicate phones are rejected', () => {
  const f = fixture(); f.lookups = [...f.lookups, { ...f.lookups[0], phone: '973500477', matches: [{ contractCode: '5022', telefonoContrato: '973500477' }] }];
  assert.equal(validateCarrierLookup(f).size, 2);
  f.lookups = [...f.lookups, f.lookups[0]]; assert.throws(() => validateCarrierLookup(f), /ROW_INVALID/);
});
test('unknown field, wrong month/declaration, source phone mismatch and duplicate candidates fail closed', () => {
  const wrongMonth = fixture(); Object.assign(wrongMonth, { month: '2026-10' }); assert.throws(() => validateCarrierLookup(wrongMonth), /HEADER/);
  const wrongHash = fixture(); wrongHash.declarationHash = '0'.repeat(64); assert.throws(() => validateCarrierLookup(wrongHash), /HEADER/);
  const wrongField = fixture(); Object.assign(wrongField.lookups[0], { field: 'telefono1' }); assert.throws(() => validateCarrierLookup(wrongField), /ROW/);
  const wrongPhone = fixture(); wrongPhone.lookups = [{ ...wrongPhone.lookups[0], matches: [{ contractCode: '5022', telefonoContrato: '973500477' }] }]; assert.throws(() => validateCarrierLookup(wrongPhone), /MATCH/);
  const duplicate = fixture(); duplicate.lookups = [{ ...duplicate.lookups[0], status: 'AMBIGUOUS', matches: [duplicate.lookups[0].matches[0], duplicate.lookups[0].matches[0]] }]; assert.throws(() => validateCarrierLookup(duplicate), /MATCH/);
});
test('real ambiguity remains an ambiguity; UNAVAILABLE cannot contain a candidate', () => {
  const f = fixture(); f.lookups = [{ ...f.lookups[0], status: 'AMBIGUOUS', matches: [...f.lookups[0].matches, { contractCode: '7001', telefonoContrato: '973280500' }] }];
  assert.equal(validateCarrierLookup(f).get('973280500')?.status, 'AMBIGUOUS');
  f.lookups = [{ ...f.lookups[0], status: 'UNAVAILABLE' }]; assert.throws(() => validateCarrierLookup(f), /COVERAGE/);
});
