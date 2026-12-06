import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installationEstimateCost as cost, validateSaleCostCoverage, effectiveInstallationRule, VICTOR_INSTALLATION_PROPOSAL, pendingInstallationMargins, type InstallationRuleVersion } from '../lib/rentabilidad/instalaciones-estimacion';
import { buildBusinessBlocks, type BusinessBlocksInput, type NativeSale } from '../lib/rentabilidad/bloques';
import { prepareProductionFastSummary } from '../lib/rentabilidad/fast-summary';
const rule:InstallationRuleVersion={...VICTOR_INSTALLATION_PROPOSAL,installationMargins:{...VICTOR_INSTALLATION_PROPOSAL.installationMargins},version:1,actorId:7,createdAt:'2026-12-05T16:45:23.000Z'};
const coverage=(coveredBaseCents:number)=>({coveredBaseCents,evidence:'Factura venta línea 1; todos los costes de esta parte revisados',scope:'ALL_COSTS_OF_SALE_SLICE' as const});
const sale=(id:number,base='100',patch:Partial<NativeSale>={}):NativeSale=>({id:`factura:${id}`,nativeId:id,issuedId:`e${id}`,number:`INST26/${id}`,series:'INST',date:'2026-11-05',clientName:'Cliente sintético',idCliente:100,base,total:null,...patch});
function fixture(patch:Partial<BusinessBlocksInput>={}) {
  return buildBusinessBlocks({incomeBasis:'INVOICE_LEDGER_PROVISIONAL',report:{period:'2026-11',mode:'real',monthly:Array.from({length:12},(_,i)=>({month:`2026-${String(i+1).padStart(2,'0')}`,products:[],imputaciones:{totals:{poolCents:'100'},blockPools:{ioTelecomCents:'100',draxtonGroupCents:'0'}}}))},sales:[sale(1),sale(2,'200',{idCliente:900})],purchases:[],links:[],draxtonIds:[],contractsByMonth:{},draxtonCompanies:[{id:'synthetic',idCliente:900,name:'Sociedad sintética'}],installationRulesByMonth:{'2026-11':rule},source:{environment:'STAGING',database:'io_staging_finanzas',readOnly:true,bookCount:2,bookDateMax:'2026-11-05',relationshipCount:0},...patch});
}
const inst=(b:ReturnType<typeof fixture>)=>b.selected.blocks.find(r=>r.id==='INSTALACIONES_PROYECTOS')!;
test('pending default and authorization proposal not auto-active; effective version by month',()=>{
  assert.deepEqual(pendingInstallationMargins(),{INSTALACIONES_DRAXTON:null,INSTALACIONES_RESTO:null});
  assert.equal(cost({baseCents:10000,marginPct:null}).costCents,null);
  assert.equal(effectiveInstallationRule([],'2026-11'),null);
  assert.equal(effectiveInstallationRule([rule],'2025-12'),null);
  assert.equal(effectiveInstallationRule([rule],'2026-01')?.version,1);
  const future={...rule,effectiveFrom:'2026-12',version:2,installationMargins:{INSTALACIONES_DRAXTON:10,INSTALACIONES_RESTO:15}};
  assert.equal(effectiveInstallationRule([future,rule],'2026-11')?.version,1);
  assert.equal(effectiveInstallationRule([rule,future],'2026-12')?.version,2);
  assert.equal(inst(fixture({installationRulesByMonth:{}})).cost,null);
});
test('8 percent authorized is 92 percent cost with exact HALF_UP cents; 0 only explicit',()=>{
  assert.equal(cost({baseCents:10000,marginPct:8}).costCents,9200);
  assert.equal(cost({baseCents:7,marginPct:50}).costCents,4);
  assert.equal(cost({baseCents:10000,marginPct:0}).costCents,10000);
  assert.equal(cost({baseCents:10000,marginPct:100}).costCents,0);
  for(const base of [null,0,-100,1.1])assert.equal(cost({baseCents:base,marginPct:8}).costCents,null);
});
test('manual replaces only accredited sale slice; full manual no extra92 or material declaration inference',()=>{
  const partial=cost({baseCents:10000,marginPct:8,manualCostCents:1500,manualAllocationCount:1,coverage:coverage(4000)});
  assert.equal(partial.costCents,7020);assert.equal(partial.estimatedCostCents,5520);assert.equal(partial.remainingBaseCents,6000);assert.match(partial.label,/MANUAL \(Víctor\).*ESTIMADO \(margen 8 %\)/);
  const full=cost({baseCents:10000,marginPct:null,manualCostCents:1500,manualAllocationCount:1,coverage:coverage(10000)});
  assert.equal(full.costCents,1500);assert.equal(full.estimatedCostCents,0);assert.equal(full.costStatus,'MANUAL');
  assert.equal(cost({baseCents:10000,marginPct:8,manualCostCents:1500,manualAllocationCount:1}).costCents,null);
  assert.equal(cost({baseCents:10000,marginPct:8,manualCostCents:1500,manualAllocationCount:1,coverage:coverage(4000),blocked:true}).costCents,null);
});
test('coverage validator rejects overcoverage, strings, invented fields and no allocation',()=>{
  for(const c of [coverage(10001),coverage(0),{...coverage(10),coveredBaseCents:'10'},{...coverage(10),ratio:1},{...coverage(10),scope:'MATERIAL_ONLY'},{...coverage(10),evidence:'ok'}])assert.throws(()=>validateSaleCostCoverage(c,10000,1));
  assert.throws(()=>validateSaleCostCoverage(coverage(10),10000,0));
});
test('both subgroups enter consolidated once; personal unchanged; native and fast summary exact',()=>{
  const b=fixture(),i=inst(b);assert.equal(i.income,300);assert.equal(i.cost,276);assert.equal(i.margin,24);assert.equal(i.estimatedCost,276);
  assert.deepEqual(i.installationSubgroups?.map(g=>[g.id,g.cost,g.margin]),[['INSTALACIONES_DRAXTON',184,16],['INSTALACIONES_RESTO',92,8]]);
  assert.equal(b.selected.total.cost,276);assert.equal(b.selected.total.margin,24);assert.equal(b.selected.total.marginIncome,300);assert.equal(b.selected.total.personal,1);assert.equal(b.selected.total.afterPersonal,23);
  const fast=prepareProductionFastSummary(b,{id:'00000000-0000-4000-8000-000000000001',version:1,sourceHash:'a'.repeat(64)},'1','2026-12-05T17:00:00.000Z');
  assert.equal(fast.selected.blocks[2].cost,276);assert.match(fast.selected.blocks[2].costLabel!,/margen 8 %/);assert.equal(fast.selected.total.margin,24);
});
test('partial manual and fully manual no double cost; stale/unknown coverage excluded but other subgroup participates',()=>{
  const manual={valid:true,costCents:1500,count:1,coverage:coverage(4000),hash:'a'.repeat(64),version:1};
  let b=fixture({installationManualBySale:{'factura:1':manual}});assert.equal(b.documents[0].cost,70.2);assert.equal(inst(b).cost,254.2);assert.equal(b.selected.total.margin,45.8);
  b=fixture({installationManualBySale:{'factura:1':{...manual,coverage:coverage(10000)}}});assert.equal(b.documents[0].cost,15);assert.equal(b.documents[0].costStatus,'MANUAL');assert.equal(b.documents[0].status,'REAL');assert.equal(inst(b).cost,199);
  for(const patch of [{...manual,coverage:undefined},{...manual,valid:false}]) {
    const sanitized=JSON.parse(JSON.stringify(patch));b=fixture({installationManualBySale:{'factura:1':sanitized}});
    assert.equal(b.documents[0].cost,null);assert.equal(inst(b).cost,184);assert.equal(inst(b).margin,16);assert.equal(inst(b).excludedMarginIncome,100);assert.equal(b.selected.total.marginIncome,200);assert.equal(b.selected.total.excludedMarginIncome,100);
    assert.equal(inst(b).installationSubgroups?.find(g=>g.id==='INSTALACIONES_RESTO')?.cost,null);
  }
});
test('native purchase links without sale coverage remain blocked, not full manual nor extra92; mayorista unchanged',()=>{
  const p={id:'p1',provider:'Synthetic',base:'10',state:'VALIDADA',quality:'VALIDA',nature:'FACTURA_RECIBIDA'};
  const b=fixture({sales:[sale(1),sale(2,'200',{idCliente:1969})],purchases:[p],links:[{id:'link',purchaseId:'p1',issuedId:'e1',percentage:100}]});
  assert.equal(b.documents[0].cost,null);assert.equal(b.documents[0].knownCost,10);assert.equal(b.documents[1].cost,184);assert.equal(b.documents[1].block,'MAYORISTA');
});
test('YTD sums actual monthly rounded cents; changing margins effective month does not rewrite prior months',()=>{
  const changed={...rule,version:2,effectiveFrom:'2026-11',installationMargins:{INSTALACIONES_DRAXTON:20,INSTALACIONES_RESTO:20}};
  const b=fixture({sales:[sale(1,'0.07',{date:'2026-10-05'}),sale(2,'0.07')],installationRulesByMonth:{'2026-10':rule,'2026-11':changed}});
  assert.equal(b.documents[0].cost,0.06);assert.equal(b.documents[1].cost,0.06);assert.equal(b.ytd.blocks[2].cost,0.12);assert.equal(b.ytd.blocks[2].margin,0.02);
});
test('new rules use exclusive installations ledger; additive forward leaves generic ledger/guards intact',()=>{
  const s=readFileSync('lib/rentabilidad/instalaciones-estimacion-store.ts','utf8');assert.match(s,/if\(mode==='STAGING'\)/);assert.match(s,/INSERT INTO rentabilidad_instalaciones_versiones/);assert.match(readFileSync('lib/rentabilidad/instalaciones-estimacion-read.ts','utf8'),/stable_key=\$1/);assert.doesNotMatch(s,/INSERT INTO rentabilidad_versiones_privadas|UPDATE |DELETE |migrate|fetch\(/);
  const migration=readFileSync('prisma/migrations/20261206_113400_area3_instalaciones_versiones/migration.sql','utf8');assert.match(migration,/CREATE TABLE public\.rentabilidad_instalaciones_versiones/);
  const newGuardEnables=[...migration.matchAll(/ALTER TABLE public\.rentabilidad_instalaciones_versiones\s+ENABLE ALWAYS TRIGGER rentabilidad_instalaciones_versiones_(append_only|no_truncate);/g)];assert.equal(newGuardEnables.length,2);
  assert.doesNotMatch(migration.replace(/ALTER TABLE public\.rentabilidad_instalaciones_versiones\s+ENABLE ALWAYS TRIGGER rentabilidad_instalaciones_versiones_(append_only|no_truncate);/g,''),/\bDROP\b|ALTER TABLE|CREATE OR REPLACE|DISABLE TRIGGER/);
});
