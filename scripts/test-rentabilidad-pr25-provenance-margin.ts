import assert from 'node:assert/strict';
import test from 'node:test';
import { selectionPresentation } from '../app/admin/rentabilidad/contract-selection';
const row=(code:string,income:number)=>({contractCode:code,product:'Red propia',income,rawIncome:income,cost:0,rawCost:0,estimatedCost:0,rawEstimatedCost:0,pending:true,costSources:[] as any[]});
function fixture(){
 const rows=[row('4501',26.32),row('4502',152.63),row('4503',409.27),row('4504',42.1)];
 Object.assign(rows[2],{cost:643.67,rawCost:643.67,pending:false,costSources:[{provider:'Cloud 101',amount:643.67,status:'REAL',reconciliation:true,provenance:[{contractCode:'4503',provenanceContractCodes:['4501','4502','4503','4504']}]}]});
 return rows;
}
test('principal consumes cost once, all explicit provenance income included in partial client margin',()=>{
 const rows=fixture(),before=JSON.stringify(rows),r=selectionPresentation(rows,'real');
 assert.equal(r.income,630.32);assert.equal(r.cost,643.67);assert.equal(r.margin,-13.35);assert.equal(r.marginPct,-2.12);assert.equal(r.pendingCosts,3);
 assert.equal(JSON.stringify(rows),before);
});
test('bare zero without provenance still excluded; not every pending contract is accredited',()=>{
 const rows=fixture();rows[2].costSources=[];const r=selectionPresentation(rows,'real');
 assert.equal(r.margin,-234.4);assert.equal(r.marginPct,-57.27);assert.equal(r.pendingCosts,3);
});
test('unrelated principal or non-real source cannot accredit provenance income',()=>{
 for(const patch of [{contractCode:'OTHER'}, {status:'ESTIMADO'}, {reconciliation:false}]){
  const rows=fixture();const s=rows[2].costSources[0];Object.assign(patch.contractCode?s.provenance[0]:s,patch);const r=selectionPresentation(rows,'real');assert.equal(r.margin,-234.4);
 }
});
test('estimated or unknown provenance cost is not replaced with a zero',()=>{
 const rows=fixture();Object.assign(rows[0],{estimatedCost:2,rawEstimatedCost:2});const r=selectionPresentation(rows,'real');
 assert.equal(r.cost,645.67);assert.equal(r.margin,-15.35);
});
