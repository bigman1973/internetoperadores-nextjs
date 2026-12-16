import assert from 'node:assert/strict';
import test from 'node:test';
import { projectDocumentaryReport as nativeProject, restoreDocumentaryProjection, type DocumentaryPlan } from '../lib/rentabilidad/documentary-projection';
const source = (provider: string, key: string, amount: number) => ({ provider, source: key, amount, status: 'ESTIMADO' });
function fixture() {
  const tel = source('Telefónica de España', 'estimacion:2026-11:telefonica', 10);
  const xoc = source('XOC (circuitos)', 'AUTO_LAST_KNOWN_EXTERNAL', 20);
  const contract = (code: string, client: string, sources: ReturnType<typeof source>[]) => ({ contractCode: code, clientCode: client, product: 'Telefónica', income: 100, cost: 0, estimatedCost: sources.reduce((n,s)=>n+s.amount,0), pendingCost: false, costSources: sources });
  return { period: '2026-11', mode: 'real', products: [
    { product: 'Telefónica', income: 200, cost: 0, estimatedCost: 10, sources: [tel] },
    { product: 'Red propia', income: 100, cost: 0, estimatedCost: 20, sources: [xoc] },
  ], clients: [
    { clientCode: '2509', income: 100, cost: 0, estimatedCost: 7, contracts: [contract('5022','2509',[{...tel,amount:3},{...xoc,amount:4}])] },
    { clientCode: 'other', income: 100, cost: 0, estimatedCost: 23, contracts: [contract('8000','other',[{...tel,amount:7},{...xoc,amount:16}])] },
  ] };
}
function plan(): DocumentaryPlan {
  return { id: 'telefonica-5022', month: '2026-11', notes: [], pending: [], pools: [{ key:'declaration:5022', provider:'Telefónica de España', source:'declaration:5022', status:'REAL', amountCents:6172,
    description:'Declaración explícita de Víctor: sólo coste 5022', allocations:[{contractCode:'5022',amountCents:6172}], replaceSourceKeys:[],
    replaceContractEstimates:[{contractCode:'5022',provider:'Telefónica de España',source:'estimacion:2026-11:telefonica',product:'Telefónica'},{contractCode:'5022',provider:'XOC (circuitos)',source:'AUTO_LAST_KNOWN_EXTERNAL',product:'Red propia'}] }] };
}
const opts = {enabled:true,environment:'STAGING'} as const;
type Report = ReturnType<typeof fixture> & { controls?: { documentaryAttribution: { groupCostDeltaCents: string; pools: Array<{ nativeBudgetCents: string }> } } };
function projectDocumentaryReport(report: Report, plans: DocumentaryPlan[], options: typeof opts): Report {
  return nativeProject(report, plans, options);
}
test('5022 replaces only exact signed estimated contract shares, retaining other customers and providers',()=>{
 const b=fixture(),r=projectDocumentaryReport(b,[plan()],opts),k=r.clients[0].contracts[0];
 assert.equal(k.cost,61.72);assert.equal(k.estimatedCost,0);assert.equal(k.costSources.length,1);
 assert.equal(r.products[0].estimatedCost,7);assert.equal(r.products[1].estimatedCost,16);
 assert.deepEqual(r.clients[1],b.clients[1]);
 assert(r.controls);
 assert.equal(r.controls.documentaryAttribution.groupCostDeltaCents,'5472');
 assert.equal(r.controls.documentaryAttribution.pools[0].nativeBudgetCents,'700');
 assert.deepEqual(restoreDocumentaryProjection(r),b);
 assert.equal(projectDocumentaryReport(r,[plan()],opts),r);
});
test('5022 already excluded from network with no estimate receives exactly 61.72 once',()=>{
 const b=fixture();b.clients[0].contracts[0].costSources=[];b.clients[0].contracts[0].estimatedCost=0;b.clients[0].estimatedCost=0;
 const p=plan();p.pools[0].replaceContractEstimates=[];const r=projectDocumentaryReport(b,[p],opts);
 assert(r.controls);
 assert.equal(r.clients[0].contracts[0].cost,61.72);assert.equal(r.controls.documentaryAttribution.groupCostDeltaCents,'6172');
 assert.deepEqual(r.products[1],b.products[1]);assert.deepEqual(restoreDocumentaryProjection(r),b);
});
test('scope cannot remove another contract, wrong month, wrong amount or REAL source',()=>{
 for(const mutate of [
  (p:DocumentaryPlan)=>{p.pools[0].replaceContractEstimates![0].contractCode='8000';},
  (p:DocumentaryPlan)=>{p.pools[0].amountCents=259213;p.pools[0].allocations[0].amountCents=259213;},
  (p:DocumentaryPlan)=>{p.id='other';},
 ]){const p=plan();mutate(p);assert.throws(()=>projectDocumentaryReport(fixture(),[p],opts),/CONTRACT_ESTIMATE/);}
 const b=fixture();Object.assign(b.clients[0].contracts[0].costSources[0],{status:'REAL'});assert.throws(()=>projectDocumentaryReport(b,[plan()],opts),/CONTRACT_ESTIMATE_SOURCE/);
});
test('exact source collision, absent source, wrong client and duplicate consumption reject before returning a projection',()=>{
 for(const mutate of [
  (b:ReturnType<typeof fixture>)=>{b.products[0].sources.push({...b.products[0].sources[0]});},
  (b:ReturnType<typeof fixture>)=>{b.products[0].sources=[];},
  (b:ReturnType<typeof fixture>)=>{b.clients[0].clientCode='bad';b.clients[0].contracts[0].clientCode='bad';},
 ]){const b=fixture();mutate(b);assert.throws(()=>projectDocumentaryReport(b,[plan()],opts),/SOURCE_IDENTITY_UNPROVEN|CONTRACT_ESTIMATE_TARGET/);}
 const p=plan();p.pools[0].replaceContractEstimates!.push({...p.pools[0].replaceContractEstimates![0]});assert.throws(()=>projectDocumentaryReport(fixture(),[p],opts),/CONTRACT_ESTIMATE_SOURCE/);
});
test('empty replacement list still requires exact client/product identity and source budget cannot be exceeded',()=>{
 const b=fixture();b.clients[0].contracts[0].costSources=[];b.clients[0].contracts[0].estimatedCost=0;b.clients[0].contracts[0].clientCode='other';b.clients[0].clientCode='other';
 const p=plan();p.pools[0].replaceContractEstimates=[];
 assert.throws(()=>projectDocumentaryReport(b,[p],opts),/DUPLICATE_OR_INVALID_CLIENT|CONTRACT_ESTIMATE_TARGET/);
 const over=fixture();over.products[0].sources[0].amount=2;
 assert.throws(()=>projectDocumentaryReport(over,[plan()],opts),/RESERVATION_EXCEEDS_SOURCE/);
});
test('signed credit shares are withdrawn exactly, preserving every other contract budget',()=>{
 const b=fixture(),k=b.clients[0].contracts[0],other=b.clients[1].contracts[0];
 k.costSources[0].amount=-3;k.costSources[1].amount=-4;k.estimatedCost=-7;b.clients[0].estimatedCost=-7;
 b.products[0].sources[0].amount=-10;b.products[0].estimatedCost=-10;
 b.products[1].sources[0].amount=-20;b.products[1].estimatedCost=-20;
 other.costSources[0].amount=-7;other.costSources[1].amount=-16;other.estimatedCost=-23;b.clients[1].estimatedCost=-23;
 const r=projectDocumentaryReport(b,[plan()],opts);assert(r.controls);
 assert.equal(r.clients[0].contracts[0].cost,61.72);assert.equal(r.clients[0].contracts[0].estimatedCost,0);
 assert.equal(r.controls.documentaryAttribution.groupCostDeltaCents,'6872');
 assert.equal(r.products[0].estimatedCost,-7);assert.equal(r.products[1].estimatedCost,-16);assert.deepEqual(r.clients[1],b.clients[1]);
 assert.deepEqual(restoreDocumentaryProjection(r),b);
});
