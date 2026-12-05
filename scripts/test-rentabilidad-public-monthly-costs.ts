import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { projectBusinessMonthlyCosts } from '../lib/rentabilidad/bloques-public-costs';
const hash='a'.repeat(64);
const monthly=(extra:any={})=>({externalCost:200,knownExternalCost:200,state:'ESTIMADO',sourceHash:hash,basis:[],commercialCommission:{externalAmount:50,internetAmount:5,contractedAmount:55,contracts:6,state:'ESTIMADO'},...extra});
test('agregado mensual cerrado: coste directo incluido; Internet y bolsa compartida no duplicados',()=>{
  const r=projectBusinessMonthlyCosts({'2026-11':monthly()} as any)['2026-11'];
  assert.equal(r.cost,205);assert.equal(r.knownCost,0);assert.equal(r.state,'ESTIMADO');assert.equal(r.complete,true);
  assert.equal(r.includesInternetDraxton,false);assert.equal(r.includesCommercialCommission,true);assert.equal(r.includesSharedPersonalPool,false);
});
test('ausencia de coste no se convierte en cero',()=>{
  const r=projectBusinessMonthlyCosts({'2026-11':monthly({externalCost:null,knownExternalCost:0})} as any)['2026-11'];
  assert.equal(r.cost,null);assert.equal(r.complete,false);assert.equal(r.state,'PENDIENTE');
});
test('sin claves privadas, personas, nóminas ni comisión como segundo coste',()=>{
  const input:any={'2026-11':monthly({employeeId:'SYNTHETIC_PRIVATE_PERSON',salary:1234,staff:[{monthlyCost:1234}],basis:['SYNTHETIC_PRIVATE_BASIS']})};
  const before=JSON.stringify(input),r=projectBusinessMonthlyCosts(input);
  assert.doesNotMatch(JSON.stringify(r),/SYNTHETIC_PRIVATE|employee|salary|staff|commercialCommission|basis/);assert.equal(JSON.stringify(input),before);
  assert.deepEqual(Object.keys(r['2026-11']).sort(),['complete','cost','includesCommercialCommission','includesInternetDraxton','includesSharedPersonalPool','knownCost','sourceHash','state'].sort());
});
test('rechaza meses y huellas inválidos, conserva el cero sólo cuando el módulo lo calcula explícitamente',()=>{
  const r=projectBusinessMonthlyCosts({'2026-99':monthly(),'2026-10':monthly({sourceHash:'bad'}),'2026-11':monthly({externalCost:0,commercialCommission:{state:'ESTIMADO',externalAmount:0,internetAmount:0}})} as any);
  assert.deepEqual(Object.keys(r),['2026-11']);assert.equal(r['2026-11'].cost,0);assert.equal(r['2026-11'].complete,true);
});
test('lector usa libro único y la proyección pública; report no expone el contexto privado',()=>{
  const reader=readFileSync('lib/rentabilidad/bloques-reader.ts','utf8'),report=readFileSync('lib/rentabilidad/report.ts','utf8');
  assert.match(reader,/incomeBasis: 'INVOICE_LEDGER_PROVISIONAL'/);assert.match(reader,/draxtonMonthlyCostsByMonth/);
  assert.match(report,/toBusinessBlocksPublicDTO\(businessBlocks\)/);
  assert.match(reader,/validateProductionBlocksPublicYear\(options\.publicYear\)/);
  assert.match(reader,/envelope\.batch\.businessBlocksPublicYear/);
  assert.doesNotMatch(report,/businessBlockMonthlyCosts = projectBusinessMonthlyCosts\(extra\.draxtonCostsByMonth,/);
  assert.doesNotMatch(reader,/import\(['"]\.\/(?:production-source-read|private-read|instalaciones-material)/);
  assert.doesNotMatch(reader,/FROM\s+(?:empleados|nominas)\b/i);
});
test('comisión Internet presente en fuente canónica no se vuelve a sumar',()=>{
  const r=projectBusinessMonthlyCosts({'2026-11':monthly()} as any,{'2026-11':[{product:'Draxton telecomunicaciones',sources:[{provider:'Empresa Consultora',source:'SYNTHETIC_COMMISSION',amount:5,status:'ESTIMADO'}]}]});
  assert.equal(r['2026-11'].cost,200);
});
test('comisión sin cobertura o fuente duplicada no acredita agregado completo',()=>{
  const invalid=projectBusinessMonthlyCosts({'2026-11':monthly({commercialCommission:{state:'PENDIENTE'}})} as any);
  assert.equal(invalid['2026-11'].cost,null);assert.equal(invalid['2026-11'].complete,false);
  const source={provider:'Empresa Consultora',source:'SYNTHETIC_COMMISSION',amount:5,status:'ESTIMADO'};
  const dup=projectBusinessMonthlyCosts({'2026-11':monthly()} as any,{'2026-11':[{product:'Draxton telecomunicaciones',sources:[source,source]}]});
  assert.equal(dup['2026-11'].cost,null);
});
