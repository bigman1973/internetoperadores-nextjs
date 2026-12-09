import assert from 'node:assert/strict';
import test from 'node:test';
import { allocateRedComponent, applyRedComponentesToReport, defaultRedComponentesConfig } from '../lib/rentabilidad/red-componentes';
import { prepareVictorRedV4 } from '../lib/rentabilidad/red-v4-policy';

const before = defaultRedComponentesConfig('2026-01');
before.rows.find(r => r.tariff === 'INTERCONEXIONDEOPERADORXOC')!.ips = 0;
const v4 = prepareVictorRedV4(before);
const row = (key: string, tariff: string, product = 'Red propia') => ({ key, contractCode:key, clientCode:key, clientName:key, tariff, product, active:true, startDate:'2026-01-01', income:10, rawIncome:10, cost:0, rawCost:0, estimatedCost:0, rawEstimatedCost:0, margin:10, forecastMargin:10, costSources:[] });
const source = (provider:string, amount:number, status='REAL') => ({source:`synthetic:${provider}`,sourceId:'fixture',provider,amount,status,payer:'IO',allocation:'MB'});
const sum = (rows:{amount:number}[]) => rows.reduce((s,r) => s+Math.round(r.amount*100),0);

test('PR23 v4: Cogent incluye STE 1000 Mb y excluye homónimos fuera de Red propia', () => {
  const candidates = [row('ste','SERVICIOS VARIOS'),row('radio','VOLIBRI 10'),row('external','SERVICIOS VARIOS','Telefónica')];
  const allocated = allocateRedComponent(source('Cogent',845), candidates, v4);
  assert.deepEqual(allocated.map(r=>r.key).sort(), ['radio','ste']);assert.equal(sum(allocated),84500);
  assert.ok(Math.abs(allocated.find(r=>r.key==='ste')!.amount - 845*1000/1010) <= .01);
  assert.deepEqual(allocateRedComponent(source('Cogent',845),candidates,before),[{key:'radio',amount:845}]);
  assert.deepEqual(allocateRedComponent(source('XOC',737.78),candidates,v4),[{key:'radio',amount:737.78}]);
});

test('PR23 v4: Templus admite AP 0,2, conserva puente PBX anterior y no carga homónimos externos', () => {
  const candidates = [row('ste','SERVICIOS VARIOS'),row('ap','AP HOTSPOT'),row('external','SERVICIOS VARIOS','Cloud 101'),row('external-ap','AP HOTSPOT','Hotspot (Xfera)'),row('bridge','PBX','Wildix')];
  const allocated = allocateRedComponent(source('Templus',1254.60,'ESTIMADO'),candidates,v4);
  assert.deepEqual(allocated.map(r=>r.key).sort(),['ap','bridge','ste']);assert.equal(sum(allocated),125460);
  assert.ok(allocated.find(r=>r.key==='ap')!.amount>0);assert.ok(allocated.find(r=>r.key==='bridge')!.amount>0);
  assert.deepEqual(allocateRedComponent(source('Templus',1254.60,'ESTIMADO'),candidates,before),[{key:'bridge',amount:1254.60}]);
});

test('PR23 v4: proyección conserva proveedores, ingresos, bloques y fuentes e idempotencia', () => {
  const contracts = [row('ste','SERVICIOS VARIOS'),row('radio','VOLIBRI 10'),row('ap','AP HOTSPOT'),row('external','SERVICIOS VARIOS','Telefónica')];
  const sources = [source('Cogent',845),source('Templus',1254.60,'ESTIMADO'),source('XOC',737.78,'ESTIMADO')];
  const report:any={period:'2026-11',mode:'real',contracts,clients:contracts.map(c=>({clientCode:c.clientCode,clientName:c.clientName,income:10,cost:0,estimatedCost:0,margin:10,contracts:[c]})),products:[{product:'Red propia',income:30,rawIncome:30,cost:845,estimatedCost:1992.38,sources},{product:'Telefónica',income:10,cost:25,estimatedCost:0,sources:[]}],summary:{preserved:true},businessBlocks:{preserved:true}};
  const original=JSON.stringify(report), projected=applyRedComponentesToReport(report,v4);
  assert.equal(JSON.stringify(report),original);assert.deepEqual(projected.summary,report.summary);assert.deepEqual(projected.businessBlocks,report.businessBlocks);
  assert.deepEqual(projected.products[1],report.products[1]);assert.equal(projected.products[0].income,30);assert.equal(projected.products[0].cost,845);assert.equal(projected.products[0].estimatedCost,1992.38);
  assert.deepEqual(projected.contracts.find((c:any)=>c.contractCode==='external'),contracts[3]);
  const parts=projected.products[0].redComponentes.sourceParts;assert.ok(parts.every((p:any)=>p.unallocated===0));
  assert.deepEqual(applyRedComponentesToReport(projected,v4),projected);
});
