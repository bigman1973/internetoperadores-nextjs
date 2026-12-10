import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalReconciliationTarget, assertReconciliationSharedTarget, splitReconciliationTarget } from '../lib/rentabilidad/reconciliation-destinations';
import { applyReconciliationOverlay, buildReconciliationResponse, reconciliationRuleKey, validateReconciliationMutation } from '../lib/rentabilidad/reconciliation';
import { projectReconciliationReport } from '../lib/rentabilidad/reconciliation-report';
import { buildStructureReport } from '../lib/rentabilidad/structure-report';
import { targetSchema } from '../lib/rentabilidad/reconciliation-types';
import { sourceHash } from '../lib/rentabilidad/types';
import type { ReconciliationContract, ReconciliationHistory, ReconciliationLine, ReconciliationResponse, ReconciliationSharedTarget } from '../lib/rentabilidad/reconciliation-types';

const month='2026-11', hash='a'.repeat(64);
const recipient=(client:string,contractCode=`K-${client}`)=>({clientCodes:[client],contractCode,provenanceContractCodes:[]});
const shared:ReconciliationSharedTarget={kind:'shared',recipients:[recipient('B'),recipient('A')]};
const candidate=(code:string,clientCode:string,product='Cloud 101'):ReconciliationContract=>({contractCode:code,clientCode,clientName:`Synthetic ${clientCode}`,product,provider:null,tariff:'',description:'Synthetic',startDate:null,endDate:null,activeMonths:[month],sales:[{month,amountCents:'10000'}]});
const candidates=[candidate('K-A','A'),candidate('K-B','B','Red propia'),candidate('K-A-other','A')];
function line(key='factura:SYN:linea:0',amount='10001',target:NonNullable<ReconciliationLine['assignment']>['target']=shared):ReconciliationLine {
 return {key,provider:'CLOUD_101',month,amountCents:amount,invoiceDate:month+'-01',invoice:{table:'facturas_recibidas',id:'SYN',number:'SYNTHETIC',detailOrigin:'native',index:0},description:'Synthetic only',reference:'SYN-REF',domain:null,state:'REAL',nativeState:'VALIDADA',reasons:[],sourceHash:hash,sourceVersion:'v1',assignable:true,signature:{provider:'CLOUD_101',reference:'syn-ref',domain:null},assignment:{lineKey:key,sourceHash:hash,sourceVersion:'v1',amountCents:amount,target,origin:'rule',version:0,hash:null}};
}
const event=(l:ReconciliationLine,target=shared,version=1):ReconciliationHistory=>({id:'synthetic-event',kind:'assignment',key:l.key,version,hash:sourceHash(target),actorId:7,createdAt:'2026-12-10T00:00:00Z',reason:'Synthetic reason',payload:{lineKey:l.key,sourceHash:l.sourceHash,sourceVersion:l.sourceVersion,amountCents:l.amountCents,target,month}});
const view=(lines=[line()],contracts=candidates):ReconciliationResponse=>buildReconciliationResponse({provider:'CLOUD_101',month},lines,contracts,[],true);
const metric=(cost:number)=>({income:500,cost,knownCost:cost,estimatedCost:0,margin:500-cost,marginPct:80});
function report(cost=100.01):any {
 const source={source:'factura:SYN:cabecera',sourceId:'SYN',provider:'Cloud 101',amount:cost,status:'REAL'};
 const product=(product:string,value:number)=>({product,...metric(value),rawIncome:500,rawCost:value,rawEstimatedCost:0,sources:product==='Cloud 101'?[source]:[]});
 const contract=(c:ReconciliationContract)=>({contractCode:c.contractCode,clientCode:c.clientCode,product:c.product,...metric(c.contractCode==='K-A'?cost:0),rawIncome:500,rawCost:c.contractCode==='K-A'?cost:0,rawEstimatedCost:0,costSources:c.contractCode==='K-A'?[source]:[]});
 const clients=['A','B'].map(clientCode=>({clientCode,...metric(clientCode==='A'?cost:0),contracts:candidates.filter(c=>c.clientCode===clientCode).map(contract)}));
 const period={month,blocks:[{id:'IO_TELECOM',...metric(cost)}],total:metric(cost)};
 return {mode:'real',period:month,products:[product('Cloud 101',cost),product('Red propia',0)],clients,monthly:[{month,products:[product('Cloud 101',cost),product('Red propia',0)]}],businessBlocks:{selected:structuredClone(period),months:[structuredClone(period)],ytd:{...structuredClone(period),closedThrough:month}},controls:{}};
}
const mutation=(target:unknown=shared)=>({action:'assign',provider:'CLOUD_101',month,lineKey:'syn',sourceHash:hash,sourceVersion:'v1',requestId:'00000000-0000-4000-8000-000000000111',expectedVersion:0,expectedHash:null,reason:'Synthetic validation',target});

test('single client one recipient keeps all cost on principal and other contracts as provenance',()=>{
 const target:ReconciliationSharedTarget={kind:'shared',recipients:[{...recipient('A'),provenanceContractCodes:['K-A-other','K-A']}]};
 assertReconciliationSharedTarget(target,candidates,month);
 const result=applyReconciliationOverlay({pools:[{key:'p',month,provider:'CLOUD_101',amountCents:'10001',proportional:[]}],assignments:[{poolKey:'p',lineKey:'source',amountCents:'10001',state:'REAL',target}]});
 assert.equal(result.contracts.length,1); assert.equal(result.contracts[0].contractCode,'K-A');assert.equal(result.contracts[0].realCents,'10001');
 assert.equal(splitReconciliationTarget(target,'10001')[0].provenanceContractCodes.join(','),'K-A,K-A-other');
});
test('equal split deterministic signed residual independent of input order and Number precision',()=>{
 for(const amount of ['10001','-10001','0','9007199254740993123']) {
  const shares=splitReconciliationTarget(shared,amount),reverse=splitReconciliationTarget({...shared,recipients:[...shared.recipients].reverse()},amount);
  assert.deepEqual(shares,reverse);assert.equal(shares.reduce((sum,r)=>sum+BigInt(r.amountCents),BigInt(0)).toString(),amount);
 }
 assert.deepEqual(splitReconciliationTarget(shared,'10001').map(r=>r.amountCents),['5001','5000']);
 assert.deepEqual(splitReconciliationTarget(shared,'-10001').map(r=>r.residualCents),['-1','0']);
});
test('six logical recipients conserve 15329 including one explicit low share',()=>{
 const target:ReconciliationSharedTarget={kind:'shared',recipients:['F','B','E','A','D','C'].map(c=>recipient(c))};
 const shares=splitReconciliationTarget(target,'15329');assert.deepEqual(shares.map(s=>s.amountCents),['2555','2555','2555','2555','2555','2554']);
 assert.equal(shares[5].logicalKey,'client:F');
});
test('explicit group weighs once and namespace cannot collide with a client key',()=>{
 const target:ReconciliationSharedTarget={kind:'shared',recipients:[{clientCodes:['A','B'],contractCode:'K-A',provenanceContractCodes:['K-B'],groupKey:'C',groupName:'Synthetic group'},recipient('C')]};
 assert.deepEqual(splitReconciliationTarget(target,'101').map(r=>[r.logicalKey,r.amountCents]),[['client:C','51'],['group:C','50']]);
});
test('group with three known members and only principal provenance is valid',()=>{
 const target:ReconciliationSharedTarget={kind:'shared',recipients:[{clientCodes:['A','B','C'],contractCode:'K-A',provenanceContractCodes:['K-A'],groupKey:'synthetic-group'}]};
 assertReconciliationSharedTarget(target,[...candidates,candidate('K-C','C')],month);
 assert.throws(()=>assertReconciliationSharedTarget(target,candidates,month),/GROUP_MEMBER_NOT_VALID/);
});
for(const [name,recipients] of [
 ['duplicate clients',[recipient('A'),recipient('A','K-A-other')]],
 ['duplicate membership',[{...recipient('A'),groupKey:'g'}, {...recipient('A','K-A-other'),groupKey:'h'}]],
 ['duplicate group',[{...recipient('A'),groupKey:'g'}, {...recipient('B'),groupKey:'g'}]],
 ['duplicate provenance',[{...recipient('A'),provenanceContractCodes:['K-A-other','K-A-other']}]],
 ['duplicate contract',[recipient('A'),recipient('B','K-A')]],
 ['implicit group',[{...recipient('A'),clientCodes:['A','B']}]],
 ['group name without key',[{...recipient('A'),groupName:'Synthetic'}]],
 ['no recipients',[]],
] as const) test(`strict target rejects ${name}`,()=>assert.equal(targetSchema.safeParse({kind:'shared',recipients}).success,false));
test('reject unknown inactive mismatched principal and provenance candidates',()=>{
 for(const target of [ {...shared,recipients:[recipient('A','missing')]}, {...shared,recipients:[recipient('A','K-B')]}, {...shared,recipients:[{...recipient('A'),provenanceContractCodes:['K-B']}] }])assert.throws(()=>assertReconciliationSharedTarget(target,candidates,month));
 assert.throws(()=>assertReconciliationSharedTarget(shared,candidates,'2026-12'));
});
test('assign and rule use existing strict mutation without client amount or actor fields',()=>{
 assert.equal(validateReconciliationMutation(mutation()).action,'assign');
 for(const patch of [{amountCents:'1'},{actorId:7}])assert.throws(()=>validateReconciliationMutation({...mutation(),...patch}));
});
test('rule schema accepts shared with observed exact signature and expected-head fields',()=>{
 const signature={provider:'CLOUD_101' as const,reference:'syn-ref',domain:null};
 const {lineKey,month:omit,sourceHash:omit2,sourceVersion,...base}=mutation();
 assert.equal(validateReconciliationMutation({...base,action:'rule',signature,key:reconciliationRuleKey(signature),effectiveFrom:month,effectiveTo:null,active:true}).action,'rule');
 for(const patch of [{amountCents:'1'},{actorId:7},{expectedHash:hash}])assert.throws(()=>validateReconciliationMutation({...mutation(),...patch}));
 assert.throws(()=>validateReconciliationMutation({...mutation(),provider:'ZOOM'}),/SHARED_NATIVE/);
});
test('default context assignments stay version zero and do not manufacture audit events',()=>{
 const response=view();assert.equal(response.history.length,0);assert.equal(response.lines[0].assignment?.version,0);assert.equal(response.lines[0].assignment?.hash,null);
 assert.equal(response.lines.length,1);assert.equal(response.totals.assignedCents,'10001');assert.equal(response.logicalDestinations?.length,2);
});
test('source changes and changed candidate membership make shared pending structure',()=>{
 const l=line(),h=event(l);const stale=buildReconciliationResponse({provider:'CLOUD_101',month},[{...l,sourceVersion:'v2'}],candidates,[h],true);
 assert.equal(stale.lines[0].assignment?.stale,true);assert.equal(stale.totals.assignedCents,'0');assert.equal(stale.totals.structureCents,'10001');
 assert.equal(view([l],candidates.filter(c=>c.clientCode!=='B')).totals.assignedCents,'0');
});
test('shared contract price alerts compare only that principal share never whole line',()=>{
 const response=view([line()],candidates.map(c=>({...c,sales:[{month,amountCents:c.contractCode==='K-A'?'5000':'10000'}]})));
 assert.equal(response.alerts.filter(a=>a.type==='PRICE_BELOW_COST').length,1);assert.equal(response.alerts.find(a=>a.type==='PRICE_BELOW_COST')?.amountCents,'-1');
});
test('structure excludes shared source once, including negative credits',()=>{
 for(const amount of ['10001','-10001']){const s=buildStructureReport([view([line(undefined,amount)])],'2026');assert.equal(s.yearly.amountCents,'0');assert.equal(s.yearly.clientAssignedCents,amount);assert.equal(s.yearly.groupCostReconciliation.differenceCents,'0');}
});
test('sourcebudget original line counts once and split does not bypass duplicate or overflow rejection',()=>{
 const pools=[{key:'p',month,provider:'CLOUD_101' as const,amountCents:'10001',proportional:[]}],a={poolKey:'p',lineKey:'source',amountCents:'10001',state:'REAL' as const,target:shared};
 const next=applyReconciliationOverlay({pools,assignments:[a]});assert.equal(next.pools[0].coveredCents,'10001');assert.equal(next.contracts.length,2);
 assert.throws(()=>applyReconciliationOverlay({pools,assignments:[a,a]}),/DUPLICATE_LINE/);assert.throws(()=>applyReconciliationOverlay({pools,assignments:[{...a,amountCents:'10002'}]}),/POOL_BUDGET/);
});
test('financial transfer by principal product preserves source total, clients and provenance',()=>{
 const base=report(),before=JSON.stringify(base),r=view(),next=projectReconciliationReport(base,[r]);
 assert.equal(JSON.stringify(base),before);assert.equal(next.products[0].cost,50.01);assert.equal(next.products[1].cost,50);
 assert.equal(next.products[0].sources.length,1);assert.equal(next.products[1].sources.length,1);
 assert.equal(next.clients[0].cost,50.01);assert.equal(next.clients[1].cost,50);assert.equal(next.clients[0].contracts[1].cost,0);
 assert.equal(next.clients[1].contracts[0].costSources[0].shares[0].logicalKey,'client:B');
 assert.equal(next.businessBlocks.selected.total.cost,100.01);assert.equal(next.controls.structure.yearly.amountCents,'0');assert.equal(next.controls.structure.yearly.groupCostReconciliation.differenceCents,'0');
 assert.deepEqual(projectReconciliationReport(JSON.parse(JSON.stringify(next)),[r]),next);assert.deepEqual(projectReconciliationReport(next,[]),base);
});
test('two principal shares same product produce one source row for original line',()=>{
 const base=report();base.products[1].product='Other';base.clients[1].contracts[0].product='Cloud 101';
 const r=view([line()],candidates.map(c=>({...c,product:'Cloud 101'}))),next=projectReconciliationReport(base,[r]);
 assert.equal(next.products[0].sources.length,1);assert.equal(next.products[0].sources[0].amount,100.01);assert.equal(next.products[0].sources[0].shares.length,2);
});
test('group presentation does not append clients and warns no sum with members',()=>{
 const base=report(),r=view();r.groups=[{key:'g',name:'Synthetic group',clientCodes:['A','B']}];
 const next=projectReconciliationReport(base,[r]);assert.equal(next.clients.length,2);assert.equal(next.controls.grouping.groups.length,1);assert.equal(next.controls.grouping.groups[0].cost,100.01);
 assert.equal(next.controls.grouping.noSumWithMembers,true);assert.equal(next.controls.grouping.nonAdditive,true);assert.deepEqual(next.controls.grouping.ungroupedClientCodes,[]);
});
test('explicit Google test_context documents substitute estimate once; signed credits conserved',()=>{
 const base=report(20);base.products=[{product:'Google Workspace',income:500,cost:0,rawCost:0,knownCost:0,estimatedCost:20,rawEstimatedCost:20,sources:[{source:'estimate',provider:'Google Workspace',amount:20,status:'ESTIMADO'}]},{product:'Red propia',...metric(0),sources:[]}];
 base.clients[0].contracts.forEach((c:any)=>{c.product='Google Workspace';c.cost=c.rawCost=0;c.estimatedCost=20;c.costSources=[{source:'estimate',provider:'Google Workspace',amount:20,status:'ESTIMADO'}];});
 const l=line(undefined,'10001');l.provider='GOOGLE_WORKSPACE';l.invoice={...l.invoice,table:'test_context',id:'TEST-G',number:null};l.nativeState='VICTOR_STAGING_TEST_DOCUMENT';l.testContext={schema:'PR25_PANEL_CONTEXT_V1',declaredBy:'Víctor',authorizedAt:'2026-12-10T21:07:00Z',sourceLineKeys:[]};
 const credit={...l,key:'google-credit',amountCents:'-1',assignment:{...l.assignment!,lineKey:'google-credit',amountCents:'-1'},invoice:{...l.invoice,index:1}};
 const r=buildReconciliationResponse({provider:'GOOGLE_WORKSPACE',month},[l,credit],candidates.map(c=>({...c,product:c.contractCode==='K-B'?'Red propia':'Google Workspace'})),[],true);
 const next=projectReconciliationReport(base,[r]);assert.equal(next.products[0].estimatedCost,0);assert.equal(next.products[0].cost,50);assert.equal(next.products[1].cost,50);assert.equal(next.controls.structure.yearly.amountCents,'0');
 assert.equal(next.products[0].sources[0].testContext.schema,'PR25_PANEL_CONTEXT_V1');assert.equal(next.businessBlocks.selected.total.cost,100);
});
