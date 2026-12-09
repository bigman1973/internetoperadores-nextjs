import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readRedCensusReport, readRedCensusDataset } from '../lib/rentabilidad/red-census-reader';
import { redCensusCutoff, redCensusTermination, VICTOR_RED_CENSUS_DECISION as decision } from '../lib/rentabilidad/red-census-decision';
import { calcular, estadoBase, scopeIndices } from '../lib/subida-precios/calc';
import { generarResultado, csvPrecios } from '../lib/subida-precios/export';
import { applyRedComponentesToReport, defaultRedComponentesConfig } from '../lib/rentabilidad/red-componentes';
import { decorateRedCostPresentation } from '../lib/rentabilidad/red-cost-presentation';

const row = (codigo: string, ingreso = 10, extra = {}) => ({ codigo, clave: codigo, grupo: 0, cliente: 0, tarifa: 'SYNTHETIC', periodicidad: 'M', ingreso, coste: 2.03, costeEstimado: .51, tieneRedpropia: true, componentesRed: { COGENT: { real: 1.52, estimado: .51 } }, ...extra });
function dataset() {
  return { grupos: [{ nombre: 'Red propia', fijoCoste: true, sinPrecio: false, propuesta: 5 }, { nombre: 'Dominios', fijoCoste: false, sinPrecio: false, propuesta: 5 }],
    clientes: [{ id: 'synthetic', nombre: 'SYNTHETIC', cif: null, tipo: 'E', tipoOrigen: 'NIF' }],
    contratos: [row('971', 0), row('5672'), row('5699'), row('310', 0), row('311'), row('66', 0, { coste: 0, costeEstimado: 0, componentesRed: {} }), row('1319', -22.16), row('alive'),
      row('5672', 25, { grupo: 1, clave: 'other-5672' }), row('4745', 20, { tieneRedpropia: false }),
      row('—', 0, { clave: 'sc:red-propia:sin-repartir', sinContrato: true, coste: 3, costeEstimado: 1, componentesRed: { COGENT: { real: 2, estimado: 1 } } })],
    meta: { avisos: [], excluidos: [], calidadCoste: { 'Red propia': { real: 50, estimado: 15 } } } };
}
const cents = (ds: any, field: string) => ds.contratos.filter((r: any) => r.grupo === 0).reduce((n: number, r: any) => n + Math.round(r[field] * 100), 0);

test('bajas sólo desde su corte; enero/octubre no excluyen bajas de noviembre', () => {
  assert.equal(redCensusCutoff('2026-02'), '2026-02-28'); assert.equal(redCensusCutoff('bad'), null);
  for (const month of ['2026-01','2026-02']) assert.equal(redCensusTermination('971', month), undefined);
  assert.equal(redCensusTermination('971','2026-03')?.date,'2026-03-31');
  for (const month of ['2026-01','2026-03','2026-10']) for (const code of ['5672','5699']) assert.equal(redCensusTermination(code,month),undefined);
  for (const month of ['2026-11','2026-12']) for (const code of ['971','5672','5699']) assert.ok(redCensusTermination(code,month));
});

test('dataset posasignación conserva supervivientes, otros productos, componentes y pools céntimo a céntimo', () => {
  const ds: any = dataset(), before = JSON.stringify(ds), next = readRedCensusDataset(ds, '2026-11');
  assert.equal(JSON.stringify(ds),before); assert.equal(next.contratos.find((r: any)=>r.clave==='other-5672'),ds.contratos.find((r: any)=>r.clave==='other-5672'));
  for (const field of ['coste','costeEstimado']) assert.equal(cents(next,field),cents(ds,field));
  for (const code of ['310','311','66','1319','alive','4745']) {
    const old = ds.contratos.find((r: any)=>r.codigo===code), now = next.contratos.find((r: any)=>r.codigo===code);
    assert.equal(now.coste,old.coste); assert.equal(now.costeEstimado,old.costeEstimado); assert.deepEqual(now.componentesRed,old.componentesRed);
  }
  const balance=next.contratos.find((r: any)=>r.sinContrato);
  assert.equal(balance.coste,9.09); assert.equal(balance.costeEstimado,2.53); assert.deepEqual(balance.componentesRed.COGENT,{real:6.56,estimado:2.53});
  assert.equal(next.meta.redCensus.active,5); assert.equal(next.meta.redCensus.pending,2); assert.equal(next.meta.redCensus.noIncome,3); assert.equal(next.meta.redCensus.pendingAndNoIncome,1);
  assert.deepEqual(next.meta.calidadCoste,ds.meta.calidadCoste); assert.equal(readRedCensusDataset(next,'2026-11'),next);
  const st: any={...estadoBase(next),scope:{version:1,category:'Red propia'}};
  assert.ok(scopeIndices(next,st.scope).some(i=>next.contratos[i].codigo==='310'));
  const output=generarResultado(next,st,calcular(next,st)); assert.match(csvPrecios(output),/por verificar en ISP/);
  assert.ok(!output.precios.some(p=>['971','5672','5699'].includes(p.contrato)));
});

test('reader público filtra flat/nested una vez y lleva asignación ya existente a NoContrato sin tocar pool/bloques', () => {
  const old=dataset().contratos.filter((r: any)=>!r.sinContrato).map(r=>({contractCode:r.codigo,product:r.grupo===0?'Red propia':'Dominios', income:r.ingreso,rawIncome:r.ingreso,cost:r.coste-r.costeEstimado,rawCost:r.coste-r.costeEstimado,estimatedCost:r.costeEstimado,rawEstimatedCost:r.costeEstimado,tieneRedpropia:r.tieneRedpropia,costSources:[{component:'COGENT',source:'synthetic',amount:r.coste-r.costeEstimado,status:'REAL'}],pending:true}));
  const report: any={period:'2026-11',mode:'real',contracts:old,clients:[{clientCode:'synthetic',contracts:old}],products:[{product:'Red propia',cost:50,estimatedCost:15,income:90,sources:[{source:'synthetic',amount:50}],unallocatedCost:2,unallocatedEstimatedCost:1},{product:'Dominios',income:25,cost:2}],summary:{untouched:true},businessBlocks:{untouched:true},monthly:[],controls:{}};
  const before=JSON.stringify(report), next=readRedCensusReport(report);
  assert.equal(JSON.stringify(report),before); assert.equal(next.products[0].cost,50); assert.equal(next.products[0].estimatedCost,15); assert.equal(next.products[0].income,90);
  assert.equal(next.products[0].unallocatedCost,6.56); assert.equal(next.products[0].unallocatedEstimatedCost,2.53);
  assert.equal(next.products[1],report.products[1]); assert.equal(next.summary,report.summary); assert.equal(next.businessBlocks,report.businessBlocks);
  assert.equal(next.contracts.filter((r: any)=>r.contractCode==='5672').length,1); assert.equal(next.contracts.find((r: any)=>r.contractCode==='5672').product,'Dominios');
  assert.equal(next.controls.redCensus.active,5); assert.equal(next.controls.redCensus.transferredToNoContrato.rows.length,3);
  assert.ok(next.contracts.find((r: any)=>r.contractCode==='310').redCensusPending); assert.equal(readRedCensusReport(next),next);
  assert.ok(!JSON.stringify(next.controls.redCensus).includes('SYNTHETIC'));
});

test('historical dataset retains november terminations and does not backdate seven pending flags', () => {
  const ds: any=dataset(), next=readRedCensusDataset(ds,'2026-10');
  for (const code of ['5672','5699']) assert.ok(next.contratos.some((r: any)=>r.codigo===code&&r.grupo===0));
  assert.equal(next.meta.redCensus.pending,0); assert.equal(next.meta.redCensus.excluded,1); assert.equal(next.meta.redCensus.cutoff,'2026-10-31');
});

const localCensus='../privado/20261209-pr23-censo-resultados.json';
test('regresión factual NOV2026 anonimizada: 194 − 3 = 191 / 7 / 12, no gate 181, MANT4745 fuera de matriz', {skip:!existsSync(localCensus)}, () => {
  const raw=readFileSync(localCensus);
  assert.equal(createHash('sha256').update(raw).digest('hex'),decision.sourceSha256);
  const factual=JSON.parse(raw.toString()), base:any=dataset();
  base.contratos=factual.rows.filter((r:any)=>r.en_Production_194).map((r:any)=>row(r.numero_contrato,r.ingreso_mensual_DTO));
  base.contratos.push(row('4745',234.02,{tieneRedpropia:false}),row('—',0,{clave:'sc:red-propia:sin-repartir',sinContrato:true}));
  const next=readRedCensusDataset(base,'2026-11'), summary=next.meta.redCensus;
  assert.deepEqual([summary.active,summary.pending,summary.noIncome,summary.excluded],[191,7,12,3]);
  assert.equal(summary.pendingAndNoIncome,0); assert.equal(next.contratos.filter((r:any)=>r.grupo===0&&!r.sinContrato&&r.tieneRedpropia!==false&&r.ingreso===0).length,11);
  assert.equal(next.contratos.find((r:any)=>r.codigo==='1319').ingreso,-22.16);
  assert.equal(factual.summary.positiveIncomeProduction,181); assert.ok(next.contratos.some((r:any)=>r.codigo==='4229'));
});

test('censo sólo en Subida tras ambos repartos; saldo fuera del ámbito de grupo y Rentabilidad sin reader de censo', () => {
  const data=readFileSync('lib/subida-precios/data.ts','utf8');
  assert.match(data,/PERIODO_DEFECTO = \{ desde: '2026-01', hasta: '2026-10' \}/);
  const finalReader=data.lastIndexOf('return readRedCensusDataset({');
  for (const allocation of ['network = asignarRedPropiaPeriodo(monthly','network = allocateProductionSubidaNetwork(sealed.evidence']) {
    assert.ok(data.indexOf(allocation)>=0); assert.ok(finalReader>data.indexOf(allocation));
  }
  assert.match(data,/const quitar = grupos\[k.grupo\].nombre !== 'Red propia'/);
  const ds:any=dataset();
  ds.contratos=ds.contratos.map((r:any)=>r.sinContrato ? r : {...r,redNetworkGroup:'Acceso a Internet'});
  const next=readRedCensusDataset(ds,'2026-11');
  const scope={version:1 as const,category:'Red propia',networkGroup:'Acceso a Internet'};
  const selected=scopeIndices(next,scope).map(i=>next.contratos[i]);
  assert.ok(selected.some((r:any)=>r.codigo==='310'&&r.ingreso===0));
  assert.ok(selected.some((r:any)=>r.codigo==='66'&&r.coste===0));
  assert.ok(!selected.some((r:any)=>r.sinContrato||['971','5672','5699'].includes(r.codigo)));
  const output=generarResultado(next,{...estadoBase(next),scope},calcular(next,{...estadoBase(next),scope}));
  assert.ok(!output.precios.some(r=>r.contrato==='—'));
  const prod=readFileSync('lib/rentabilidad/red-componentes-production-projection.ts','utf8');
  const stage=readFileSync('lib/rentabilidad/red-cost-presentation-reader.ts','utf8');
  const presentation=readFileSync('lib/rentabilidad/red-cost-presentation.ts','utf8');
  for (const consumer of [prod,stage,presentation]) assert.doesNotMatch(consumer,/readRedCensus|red-census-(?:reader|decision)/);
  assert.match(prod,/const allocated = applyRedComponentesToReport\(/);
  assert.match(prod,/decorateRedCostPresentation\(allocated, config/);
  assert.match(stage,/return decorateRedCostPresentation\(report, config, savedVersion\)/);
  const helper=readFileSync('lib/rentabilidad/red-census-reader.ts','utf8'); assert.doesNotMatch(helper,/fetch\(|prisma|applyRedComponentesToReport|asignarRedPropiaPeriodo|\.create\(|INSERT INTO/);
  assert.deepEqual([...helper.matchAll(/from ['"]([^'"]+)['"]/g)].map(m=>m[1]),['./red-census-decision']);
  const policy=readFileSync('lib/rentabilidad/red-census-decision.ts','utf8'); assert.doesNotMatch(policy,/\bimport\b|\brequire\s*\(|fetch\(|prisma|engine/i);
});

test('pipeline puro real de Rentabilidad conserva bajas, componentes, cero acreditado y saldo sin aplicar censo', () => {
  const config=defaultRedComponentesConfig();
  config.rows=config.rows.map(r=>r.tariff==='WIFI4EU'?{...r,review:false,mb:0,ips:0,templusWeight:0,xocCircuits:0}:r);
  const contracts=['971','5672','5699','310','66'].map(contractCode=>({contractCode,product:'Red propia',tariff:contractCode==='66'?'WIFI4EU':'PERDIU 1',active:true,income:contractCode==='310'?0:10,rawIncome:contractCode==='310'?0:10,cost:0,rawCost:0,estimatedCost:0,rawEstimatedCost:0}));
  const report:any={period:'2026-11',mode:'real',contracts,clients:[{clientCode:'synthetic',contracts}],products:[{product:'Red propia',income:40,cost:23,rawCost:23,estimatedCost:0,rawEstimatedCost:0,sources:[{source:'synthetic',provider:'Templus',amount:20,status:'REAL',payer:'Vola'},{source:'synthetic',provider:'RIPE',amount:3,status:'REAL',payer:'Vola'}]}],monthly:[],summary:{untouched:true},businessBlocks:{untouched:true},controls:{}};
  const before=JSON.stringify(report), allocated=applyRedComponentesToReport(report,config);
  const snapshot=JSON.stringify(allocated), presented=decorateRedCostPresentation(allocated,config,4);
  assert.equal(JSON.stringify(report),before); assert.equal(JSON.stringify(allocated),snapshot);
  for (const code of ['971','5672','5699','310','66']) {
    const old=allocated.contracts.find((r:any)=>r.contractCode===code), now=presented.contracts.find((r:any)=>r.contractCode===code);
    assert.ok(old&&now);
    for (const field of ['income','rawIncome','cost','rawCost','estimatedCost','rawEstimatedCost','costSources']) assert.deepEqual(now[field],old[field]);
  }
  const zero=presented.contracts.find((r:any)=>r.contractCode==='66'); assert.equal(zero.cost,0); assert.equal(zero.estimatedCost,0); assert.equal(zero.redCostBasis,'VALIDATED_ZERO');
  assert.ok(allocated.products[0].redComponentes.unallocatedReal>0);
  assert.deepEqual(presented.products,allocated.products); assert.deepEqual(presented.summary,allocated.summary); assert.deepEqual(presented.businessBlocks,allocated.businessBlocks);
  assert.equal(presented.controls.redCensus,undefined);
});
