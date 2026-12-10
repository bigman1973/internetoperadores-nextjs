import test from 'node:test';
import assert from 'node:assert/strict';
import { reconciliationSharedShares, type ReconciliationSharedTarget } from '../lib/rentabilidad/reconciliation-types';
import { splitReconciliationTarget } from '../lib/rentabilidad/reconciliation-destinations';
const target: ReconciliationSharedTarget = {kind:'shared',recipients:[{clientCodes:['C'],contractCode:'K-C',provenanceContractCodes:[]},{groupKey:'G',groupName:'Synthetic group',clientCodes:['B','A'],contractCode:'K-A',provenanceContractCodes:['K-B']}]};
test('browser preview equals authoritative server for signed cents, zeros and deterministic residue',()=>{
  for(let n=-200;n<=200;n++)assert.deepEqual(reconciliationSharedShares(String(n),target),splitReconciliationTarget(target,String(n)));
  assert.deepEqual(reconciliationSharedShares('15329',{...target,recipients:[...target.recipients].reverse()}),splitReconciliationTarget(target,'15329'));
});
test('browser math accepts only strict shared targets and exact integer cents',()=>{
  for(const cents of ['1.00','bad','Infinity',''])assert.throws(()=>reconciliationSharedShares(cents,target));
  assert.throws(()=>reconciliationSharedShares('1',{kind:'shared',recipients:[]}));
  assert.throws(()=>reconciliationSharedShares('1',{kind:'shared',recipients:[target.recipients[0],target.recipients[0]]}));
});
