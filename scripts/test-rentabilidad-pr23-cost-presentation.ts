import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { defaultRedComponentesConfig, RED_COMPONENTES_SCHEMA } from '../lib/rentabilidad/red-componentes';
import { decorateRedCostPresentation, redCostPresentation, redPresentationRuleHash } from '../lib/rentabilidad/red-cost-presentation';
import { prepareVictorRedV4 } from '../lib/rentabilidad/red-v4-policy';

const config = defaultRedComponentesConfig('2026-01');
config.rows.find(r => r.tariff === 'INTERCONEXIONDEOPERADORXOC')!.ips = 0;
const contract = (tariff: string, extra: Record<string, any> = {}) => ({ product: 'Red propia', tariff, income: 10, rawIncome: 10, cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, pending: true, pendingCost: true, costSources: [], ...extra });
const report = (rows: any[]) => ({ period: '2026-11', mode: 'real', controls: {redComponentes: {engine: RED_COMPONENTES_SCHEMA, effectiveFrom: config.effectiveFrom, ruleHash: redPresentationRuleHash(config)}}, products: [{product:'Red propia',income:7659.89,cost:845,estimatedCost:2142.53}], clients:[{clientCode:'synthetic',contracts:rows}], monthly:[], businessBlocks:{preserved:true}, contracts:rows });

test('PR23 revisión: consumo cero acreditado distinto de ausencia de reparto configurado', () => {
  assert.equal(redCostPresentation(contract('INTERCONEXIÓN DE OPERADOR XOC'), config).redCostBasis, 'VALIDATED_ZERO');
  for (const tariff of ['AP HOTSPOT','WIFI4EU','MANTENIMIENTO SERVIDOR/DATA','SERVICIOS VARIOS','TARIFA NUEVA NO GUARDADA']) assert.equal(redCostPresentation(contract(tariff),config).redCostBasis,'NO_MATRIX',tariff);
  const unknown = structuredClone(config); unknown.rows.find(r=>r.tariff==='INTERCONEXIONDEOPERADORXOC')!.ips=null;
  assert.equal(redCostPresentation(contract('INTERCONEXIÓN DE OPERADOR XOC'),unknown).redCostBasis,'PENDING');
});

test('PR23 revisión: solo costes conocidos y componentes acreditados; Mb solo acceso', () => {
  assert.deepEqual(redCostPresentation(contract('VOLIBRI 10',{cost:9.02,rawCost:9.02,estimatedCost:13.95,rawEstimatedCost:13.95,costSources:[{component:'COGENT',amount:9.02,status:'REAL'}]}),config),{redCostBasis:'ALLOCATED',redAccess:true});
  for (const tariff of ['PBX','SERVIDOR VIRTUAL','POOL IP /24','SERVICIO HOTSPOT','WIFI4EU']) assert.equal(redCostPresentation(contract(tariff),config).redAccess,false,tariff);
  assert.equal(redCostPresentation(contract('VOLIBRI 10',{costSources:[{provider:'DE-CIX',amount:0}]}),config).redCostBasis,'PENDING');
  assert.equal(redCostPresentation(contract('VOLIBRI 10',{rawCost:null,cost:null,costSources:[{component:'COGENT',amount:0}]}),config).redCostBasis,'PENDING');
});

test('PR23 revisión: decoración no cambia valores, flags, productos, otros contratos ni originales', () => {
  const zero=contract('INTERCONEXIÓN DE OPERADOR XOC'), other={...contract('PBX'),product:'Wildix'}, original=report([zero,other]);
  const before=JSON.stringify(original), decorated=decorateRedCostPresentation(original,config);
  assert.equal(JSON.stringify(original),before);
  assert.equal(decorated.clients[0].contracts[0].redCostBasis,'VALIDATED_ZERO');
  assert.equal(decorated.clients[0].contracts[1],other);
  assert.equal(decorated.products,original.products); assert.equal(decorated.businessBlocks,original.businessBlocks);
  const strip=(r:any)=>{const copy=structuredClone(r);for(const k of [...copy.contracts,...copy.clients.flatMap((c:any)=>c.contracts)]){delete k.redCostBasis;delete k.redAccess;}return copy;};
  assert.deepEqual(strip(decorated),original);
  assert.ok(!JSON.stringify(decorated).includes('templusWeight'));
});

test('PR23 revisión: matriz futura/distinta y contratado no cambian la semántica de la foto', () => {
  const original=report([contract('INTERCONEXIÓN DE OPERADOR XOC')]);
  const later=structuredClone(config);later.effectiveFrom='2026-12';assert.equal(decorateRedCostPresentation(original,later),original);
  const mismatch=structuredClone(config);mismatch.rows.find(r=>r.tariff==='INTERCONEXIONDEOPERADORXOC')!.ips=1;assert.equal(decorateRedCostPresentation(original,mismatch),original);
  const signed={...original,mode:'contratado'};assert.equal(decorateRedCostPresentation(signed,config),signed);
});

test('PR23 revisión: decoración en la proyección Production existente, sin segundo lector ni escritura', () => {
  const source=fs.readFileSync(new URL('../lib/rentabilidad/red-componentes-production-projection.ts',import.meta.url),'utf8');
  assert.match(source,/acceptedProductionRedSourceStageVersion\(versions, context.period\)/);assert.match(source,/decorateRedCostPresentation\(allocated, config, sourceStageVersion \?\? 0\)/);
  assert.match(source,/versions \?\? await readProductionRedComponentesVersions\(q\)/);
  assert.doesNotMatch(source,/readRedCostPresentation|prisma\.\$transaction|fetch\(|publishDetail|\.create\(|\.update\(|INSERT INTO|FINANCE_DEPLOYMENT_READ_ONLY\s*=/);
});

test('PR23 v4: cuatro filas acordadas, resto inmutable e Interconexión cero conservada', () => {
  const before = JSON.stringify(config), v4 = prepareVictorRedV4(config);
  assert.equal(JSON.stringify(config), before);
  assert.equal(v4.effectiveFrom, '2026-01');assert.equal(v4.rows.length, config.rows.length);
  const changed = v4.rows.filter(r => JSON.stringify(r) !== JSON.stringify(config.rows.find(old => old.tariff === r.tariff)));
  assert.deepEqual(changed.map(r => r.tariff), ['APHOTSPOT','MANTENIMIENTOSERVIDORDATA','SERVICIOSVARIOS','WIFI4EU']);
  const ste = v4.rows.find(r => r.tariff === 'SERVICIOSVARIOS')!;
  assert.equal(ste.mb, 1000);assert.equal(ste.templusWeight, 1);assert.equal(ste.templus, true);assert.equal(ste.cogent, true);assert.equal(ste.xoc, false);assert.equal(ste.ripe, false);
  const ap = v4.rows.find(r => r.tariff === 'APHOTSPOT')!;
  assert.equal(ap.templusWeight, .2);assert.equal(ap.templus, true);assert.equal(ap.cogent || ap.xoc || ap.ripe, false);
  const maintenance = v4.rows.find(r => r.tariff === 'MANTENIMIENTOSERVIDORDATA')!;
  assert.equal(maintenance.inOwnNetwork, false);assert.equal(maintenance.review, true);
  assert.equal(redCostPresentation(contract('SERVICIOS VARIOS'), v4, 4).redAccess, true);
  assert.equal(redCostPresentation(contract('AP HOTSPOT'), v4, 4).redAccess, false);
});

test('PR23 v4: WIFI4EU cero solo con versión guardada y nota de personal; revisión no falsa gratuidad', () => {
  const v4 = prepareVictorRedV4(config), wifi = contract('WIFI4EU');
  assert.equal(redCostPresentation(wifi, v4, 3).redCostBasis, 'NO_MATRIX');
  assert.deepEqual(redCostPresentation(wifi, v4, 4), {redCostBasis:'VALIDATED_ZERO',redAccess:false,redCostNote:'solo coste de personal'});
  assert.equal(redCostPresentation(contract('WIFI4EU',{cost:1,rawCost:1}), v4, 4).redCostBasis, 'PENDING');
  assert.equal(redCostPresentation(contract('WIFI4EU',{cost:null,rawCost:null}), v4, 4).redCostBasis, 'PENDING');
  assert.deepEqual(redCostPresentation(contract('MANTENIMIENTO SERVIDOR/DATA'), v4, 4), {redCostBasis:'NO_MATRIX',redAccess:false,redCostNote:'pendiente revisar'});
  for (const tariff of ['WIFI4EU', 'INTERCONEXIÓN DE OPERADOR XOC']) {
    assert.equal(redCostPresentation(contract(tariff,{rawCost:null,cost:0}),v4,4).redCostBasis,'PENDING');
    assert.equal(redCostPresentation(contract(tariff,{rawEstimatedCost:null,estimatedCost:0}),v4,4).redCostBasis,'PENDING');
  }
  const original = report([wifi]);
  assert.equal(decorateRedCostPresentation(original, v4, 4), original, 'La matriz distinta no reinterpreta la foto v3');
});
