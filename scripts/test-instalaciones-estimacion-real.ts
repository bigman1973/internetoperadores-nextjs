import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildBusinessBlocks, type NativeSale } from '../lib/rentabilidad/bloques';
import { VICTOR_INSTALLATION_PROPOSAL, type InstallationRuleVersion } from '../lib/rentabilidad/instalaciones-estimacion';
import { prepareFastSummary } from '../lib/rentabilidad/fast-summary';
import { buildInstallationMaterialPilot } from '../lib/rentabilidad/instalaciones-material-core';
const path=process.env.INSTALLATION_ESTIMATE_REAL_CORPUS;
test('REAL OFFLINE: existing native sales corpus, 12 rounded monthly costs, subgroup and fast-native parity; no current DB claims',{skip:!path},()=>{
  const captured=JSON.parse(readFileSync(path!,'utf8')),source=captured.source;
  assert.equal(captured.readOnly,true);assert.equal(captured.sourceWrites,0);assert.equal(source.decisions.length,0);
  assert.equal(source.sales.length,4315);
  const sales:NativeSale[]=source.sales.map((s:any)=>({id:s.saleId,nativeId:s.nativeId,issuedId:s.issuedId,number:s.number,series:s.series,date:s.date,clientName:s.clientName,idCliente:s.idCliente,total:null,base:(s.baseCents/100).toFixed(2),identityConflict:s.identityConflict}));
  const rule:InstallationRuleVersion={...VICTOR_INSTALLATION_PROPOSAL,installationMargins:{...VICTOR_INSTALLATION_PROPOSAL.installationMargins},version:1,actorId:7,createdAt:'2026-12-05T16:45:23.000Z'};
  // Explicit offline scenario of the captured sale census. This does NOT contain
  // the complete current native links/company/project corpus and is not Stage signoff.
  const b=buildBusinessBlocks({incomeBasis:'INVOICE_LEDGER_PROVISIONAL',report:{period:'2026-12',mode:'real',monthly:Array.from({length:12},(_,i)=>({month:`2026-${String(i+1).padStart(2,'0')}`,products:[]}))},sales,purchases:[],links:[],contractsByMonth:{},draxtonIds:[],installationRulesByMonth:Object.fromEntries(Array.from({length:12},(_,i)=>[`2026-${String(i+1).padStart(2,'0')}`,rule])),source:{environment:'STAGING',database:'io_staging_finanzas',readOnly:true,bookCount:sales.length,bookDateMax:source.bookDateMax,relationshipCount:0}});
  const eligible=b.documents.filter(d=>d.block==='INSTALACIONES_PROYECTOS'&&d.income!==null&&d.income>0);
  assert.ok(eligible.length>=100);
  for(const d of eligible){const base=BigInt(Math.round(d.income!*100)),expected=Number((base*BigInt(9200)+BigInt(5000))/BigInt(10000));assert.equal(Math.round(d.cost!*100),expected);assert.equal(d.costStatus,'ESTIMADO');assert.match(d.costLabel!,/margen 8 %/);}
  const c=(v:number|null)=>v===null?0:Math.round(v*100);
  const monthly=b.months.map(m=>m.blocks[2]);assert.equal(c(b.ytd.blocks[2].cost),monthly.reduce((s,m)=>s+c(m.cost),0));assert.equal(c(b.ytd.blocks[2].margin),monthly.reduce((s,m)=>s+c(m.margin),0));
  for(const m of b.months){const i=m.blocks[2],groups=i.installationSubgroups!;assert.equal(c(i.income),groups.reduce((s,g)=>s+c(g.income),0));assert.equal(c(i.cost),groups.reduce((s,g)=>s+c(g.cost),0));
    const fast=prepareFastSummary({...b,period:m.month!,selected:m},{id:'00000000-0000-4000-8000-000000000001',version:1,sourceHash:'a'.repeat(64)},'1','2026-12-05T17:00:00.000Z');assert.equal(fast.selected.blocks[2].cost,i.cost);assert.equal(fast.selected.total.margin,m.total.margin);assert.equal(fast.ytd.blocks[2].cost,b.ytd.blocks[2].cost);
  }
  const pilot=buildInstallationMaterialPilot(source);assert.equal(pilot.pilot15.length,15);assert.ok(pilot.pilot15.every(r=>r.costCents===null));
});
