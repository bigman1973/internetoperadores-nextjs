import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { sourceHash } from '../lib/rentabilidad/types';
import { productionCarrierPolicyDigest, PRODUCTION_CARRIER_RULES, CARRIER_CACATUA_MOVED_CODES } from '../lib/rentabilidad/production-carrier-policy';
import { buildProductionCarrierPlans, projectProductionCarrierDocumentaryReports } from '../lib/rentabilidad/production-carrier-documentary';
import { projectDocumentaryReport, restoreDocumentaryProjection, sealDocumentaryRecomposition } from '../lib/rentabilidad/documentary-projection';
import { projectClassifier } from '../lib/rentabilidad/classification-projection';
import { defaultRedComponentesConfig } from '../lib/rentabilidad/red-componentes';
import { XFERA_FIBRE_LINES, TELEFONICA_REAL_LINES } from '../lib/rentabilidad/documentary-carrier-declarations';
import { compactRuntimeReport } from '../lib/rentabilidad/runtime-presentation';
// SYNTHETIC ONLY: no Stage fixture, ISP assertion, environment, database or network.
type Row = Record<string, any>;
const BASE = '846c3de6a6905156e3602ac1ecd8594aaeaf683e';
const native = (code: string, product: string, extras: Row = {}): Row => ({ contractCode: code, codigoContratoIsp: code, clientCode: `synthetic-${code}`, clientName: `Synthetic ${code}`, product, provider: product === 'Cablemóvil/Xfera' ? 'Cablemóvil' : 'IO', tariff: product === 'Cablemóvil/Xfera' ? 'CM- FIBRA 300' : 'T-INFINITO 2024', active: true, income: 10, rawIncome: 10, incomePending: false, contractedIncome: 20, rawContractedIncome: 20, contractedIncomePending: false, cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, costSources: [], ...extras });
const metric = (): Row => ({ income: 10000, rawIncome: 10000, cost: 5000, rawCost: 5000, knownCost: 500, estimatedCost: 4500, rawEstimatedCost: 4500, margin: 5000, provisionalMargin: 9500, afterPersonal: 4800, personal: 200 });
const VOLA = 'Xfera, Yoigo y Xtra pagados por Vola';
function reclaimTotal(lines: readonly { amountCents: number }[] | undefined): number {
  let total = 0;
  for (const line of lines ?? []) total += line.amountCents;
  return total;
}
function november(): Row {
  const contracts = new Map<string, Row>();
  for (const line of XFERA_FIBRE_LINES) if (!line.declaredCode.includes('?') && !['5368','5407','5971'].includes(line.declaredCode)) contracts.set(line.declaredCode, native(line.declaredCode, 'Cablemóvil/Xfera'));
  for (const code of ['2038','2815','3208','3862']) contracts.set(code, native(code, 'Cablemóvil/Xfera', { tariff: 'CACATUA (Cablemóvil)' }));
  for (const [code, client] of [['5497','2587'],['5499','2587'],['5881','2587'],['5363','13']]) contracts.set(code, native(code, 'Cablemóvil/Xfera', { clientCode: client, rawIncome: 0, income: 0, rawContractedIncome: 0, contractedIncome: 0, accountLabel: 'a cuenta' }));
  contracts.set('99001', native('99001', 'Cablemóvil/Xfera', { tariff: 'CM- 30' }));
  contracts.set('99002', native('99002', 'Telefónica'));
  const xferaSources = [
    { source: 'estimacion:2026-11:xfera:referencia', provider: 'Xfera', payer: 'IO', status: 'ESTIMADO', amount: 1788 },
    { source: 'factura:10aa06e0-9d97-455c-883e-7e946e150b06:linea:0', sourceId: '10aa06e0-9d97-455c-883e-7e946e150b06', provider: 'XFERA MÓVILES, S.A.U.', payer: 'IO', status: 'REAL', amount: 406.53 },
    { source: 'factura:990b8736-ffd5-45e7-84a7-d9e10bb8f01f:linea:0', sourceId: '990b8736-ffd5-45e7-84a7-d9e10bb8f01f', provider: 'XFERA MÓVILES, S.A.U.', payer: 'IO', status: 'REAL', amount: 80.88 },
    { source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: VOLA, payer: 'Vola', status: 'ESTIMADO', amount: 293 },
  ];
  const telefonicaSources = [
    { source: 'estimacion:2026-11:factura:7f1190af-718a-452f-a487-c2633c4d3874:linea:0', sourceId: '7f1190af-718a-452f-a487-c2633c4d3874', provider: 'Telefónica de España', payer: 'IO', status: 'ESTIMADO', amount: 168.05 },
    { source: 'estimacion:2026-11:factura:8fd5449b-6bd8-47b6-869c-0d0c8f0f54b9:linea:0', sourceId: '8fd5449b-6bd8-47b6-869c-0d0c8f0f54b9', provider: 'Telefónica de España', payer: 'IO', status: 'ESTIMADO', amount: 24.40 },
    { source: 'estimacion:2026-11:telefonica de espana:referencia', provider: 'Telefónica de España', payer: 'IO', status: 'ESTIMADO', amount: 175.10 },
    { source: 'estimacion:2026-11:factura:3a4c0b36-74be-438b-a183-a6a840ba33cb:linea:0', sourceId: '3a4c0b36-74be-438b-a183-a6a840ba33cb', provider: 'Telefónica Móviles España, S.A.', payer: 'IO', status: 'ESTIMADO', amount: 21 },
    { source: 'estimacion:2026-11:telefonica moviles:referencia', provider: 'Telefónica Móviles', payer: 'IO', status: 'ESTIMADO', amount: 685.04 },
  ];
  for (const [code, sources] of [['99001',xferaSources],['99002',telefonicaSources]] as const) {
    const row = contracts.get(code)!; row.costSources = structuredClone(sources);
    row.cost = row.rawCost = sources.filter(s => s.status === 'REAL').reduce((n,s) => n+s.amount,0);
    row.estimatedCost = row.rawEstimatedCost = sources.filter(s => s.status === 'ESTIMADO').reduce((n,s) => n+s.amount,0);
  }
  const clients = [...contracts.values()].reduce<Row[]>((all,row) => {
    let client = all.find(c => c.clientCode === row.clientCode);
    if (!client) { client = { clientCode: row.clientCode, clientName: row.clientName, ...metric(), contracts: [] }; all.push(client); }
    client.contracts.push(structuredClone(row)); return all;
  },[]);
  return { period: '2026-11', mode: 'real', contracts: [...contracts.values()], clients,
    products: [{ product: 'Cablemóvil/Xfera', ...metric(), cost: 487.41, rawCost: 487.41, estimatedCost: 2081, rawEstimatedCost: 2081, sources: xferaSources }, { product: 'Telefónica', ...metric(), cost: 0, rawCost: 0, estimatedCost: 1073.59, rawEstimatedCost: 1073.59, sources: telefonicaSources }, { product: 'Dominios', ...metric(), sources: [{source:'SYNTHETIC_DOMAINS',provider:'Other',status:'REAL',amount:11}] }],
    externalCosts: [{ key: 'external-proposal:xfera yoigo y xtra pagados por vola:cablemovil xfera:vola:2026-11', month:'2026-11',product:'Cablemóvil/Xfera',...xferaSources[3] }],
    controls: {}, summary: { month: metric(), ytd: metric() }, consolidated: {month:metric(),ytd:metric()}, businessBlocks: { months:[], selected:{blocks:[{id:'IO_TELECOM',...metric()}],total:metric()}, ytd:{closedThrough:'2026-11',blocks:[{id:'IO_TELECOM',...metric()}],total:metric()} }, monthly: [] };
}
test('native guards, requester, adapter, worker and financial engines remain byte-identical', () => {
  for (const file of ['derived-publication-jobs.ts','derived-publication-worker.ts','production-runtime-adapter.ts','detail-cache-store.ts','fast-summary-production.ts','red-componentes.ts','types.ts']) assert.equal(readFileSync(`lib/rentabilidad/${file}`,'utf8'),execFileSync('git',['show',`${BASE}:lib/rentabilidad/${file}`],{encoding:'utf8'}),file);
  const now=readFileSync('lib/rentabilidad/runtime-presentation-production.ts','utf8'), old=execFileSync('git',['show',`${BASE}:lib/rentabilidad/runtime-presentation-production.ts`],{encoding:'utf8'});
  assert.equal(now.slice(now.indexOf('/** ReadCommitted is intentional:')),old.slice(old.indexOf('/** ReadCommitted is intentional:')));
  assert.equal(now.slice(now.indexOf('function writeGuard'),now.indexOf('/** Lightweight pin:')),old.slice(old.indexOf('function writeGuard'),old.indexOf('/** Lightweight pin:')));
});
test('policy digest is canonical independent input, sensitive to declarations and rules',()=>{
  assert.match(productionCarrierPolicyDigest(),/^[a-f0-9]{64}$/);
  assert.notEqual(productionCarrierPolicyDigest(),sourceHash({version:'OTHER'}));
  const before=productionCarrierPolicyDigest(); const line=XFERA_FIBRE_LINES[0]; const amount=line.amountCents;
  Reflect.set(line,'amountCents',amount+1); try {assert.notEqual(productionCarrierPolicyDigest(),before);} finally {Reflect.set(line,'amountCents',amount);}
  assert.equal(CARRIER_CACATUA_MOVED_CODES.length,36); assert.equal(PRODUCTION_CARRIER_RULES.length,41);
  assert(!PRODUCTION_CARRIER_RULES.some(r=>['1867','5398','5399','5354','5457','5429'].includes(r.contractCode)));
});
test('only two exact-source plans; 121 declarations, recipient-pending and six reclaim records',()=>{
  const report=november(),before=structuredClone(report),plans=buildProductionCarrierPlans(report);
  assert.deepEqual(plans.map(p=>p.id),['xfera-lineas','telefonica-lineas']); assert.deepEqual(report,before);
  assert.equal(plans[0].pools.reduce((n,p)=>n+p.amountCents,0),329877);
  assert.equal(plans[1].pools.reduce((n,p)=>n+p.amountCents,0),259213);
  assert.equal(plans[0].pools.flatMap(p=>p.replaceSourceKeys).length,4); assert.equal(plans[1].pools.flatMap(p=>p.replaceSourceKeys).length,5);
  assert.equal(plans[0].cancelledLines?.length,3); assert.equal(reclaimTotal(plans[0].cancelledLines),5833);
  assert.equal(plans[1].cancelledLines?.length,3); assert.equal(reclaimTotal(plans[1].cancelledLines),4500);
  assert.equal(plans[1].pendingLines?.length,118); assert.equal(TELEFONICA_REAL_LINES.length,121);
  const corrupt=november();corrupt.products[1].sources[0].amount+=0.01;assert.throws(()=>buildProductionCarrierPlans(corrupt),/SOURCE_PENDING/);
});
test('11 own months keep financial parity; mirrors use November delta once; domains unchanged',()=>{
  const nov=november(); const reports=Array.from({length:12},(_,i)=>{const month=`2026-${String(i+1).padStart(2,'0')}`; if(month==='2026-11')return nov; return {...structuredClone(nov),period:month,contracts:[],clients:[],products:structuredClone(nov.products).map(p=>({...p,sources:[]})),externalCosts:[],controls:{},monthly:[]};});
  reports.forEach(report=>{report.businessBlocks.months=reports.map(own=>({month:own.period,blocks:[{id:'IO_TELECOM',...metric()}],total:metric()}));report.monthly=reports.map(own=>({month:own.period,products:structuredClone(own.products),consolidated:metric()}));});
  const projected=projectProductionCarrierDocumentaryReports(reports);
  for(let i=0;i<12;i++){assert.deepEqual(projected[i].products.find((p:Row)=>p.product==='Dominios'),reports[i].products.find((p:Row)=>p.product==='Dominios'));if(i!==10){assert.deepEqual(projected[i].products,reports[i].products);assert.deepEqual(projected[i].summary.month,reports[i].summary.month);}}
  assert.equal(projected[10].controls.documentaryAttribution.groupCostDeltaCents,'224890');
  assert.equal(projected[11].monthly[10].consolidated.cost,reports[11].monthly[10].consolidated.cost+2248.90);
  assert.equal(projected[11].monthly[0].consolidated.cost,reports[11].monthly[0].consolidated.cost);
  const output=compactRuntimeReport(projected[10]);assert(!JSON.stringify(output).includes('documentaryProjectionBase'));assert(!JSON.stringify(output).includes('classificationProjectionBase'));
});
test('classifier refuses unrelated policies and signed/overlaid bases without relaxing guards',()=>{
  const report=november();assert.throws(()=>projectClassifier(report,[{contractCode:'1867',accountLabel:'a cuenta',reason:'not authorized',version:1}],defaultRedComponentesConfig(),{enabled:true,environment:'PRODUCTION',basis:'NATIVE_MONTHLY_BEFORE_RECONCILIATION'}),/CARRIER_ONLY_POLICY/);
  assert.throws(()=>projectClassifier({...report,mode:'contratado'},PRODUCTION_CARRIER_RULES,defaultRedComponentesConfig(),{enabled:true,environment:'PRODUCTION',basis:'NATIVE_MONTHLY_BEFORE_RECONCILIATION'}),/NATIVE_MONTHLY_BASE_REQUIRED/);
});

test('full carrier classifier moves 5022 and Cacatua, removes native Red allocations but restores activity and dates',()=>{
  const config=defaultRedComponentesConfig();
  const report=november();
  const costSource={source:'SYNTHETIC_RED_COMPONENT',provider:'Cogent',status:'REAL',amount:10,component:'COGENT',payer:'IO'};
  const a=native('5022','Red propia',{clientCode:'2509',clientName:'HOTEL MONT ROMIES, S.L.',tariff:'TRENCALOS 30',cost:5,rawCost:5,costSources:[{...costSource,amount:5}],startDate:'2026-01-01'});
  const b=native('389','Cablemóvil/Xfera',{tariff:'TRENCALOS 30',cost:5,rawCost:5,costSources:[{...costSource,amount:5}],startDate:'2026-01-01'});
  report.contracts.push(a,b);report.clients.push({clientCode:a.clientCode,clientName:a.clientName,...metric(),contracts:[structuredClone(a)]},{clientCode:b.clientCode,clientName:b.clientName,...metric(),contracts:[structuredClone(b)]});
  report.products.push({product:'Red propia',...metric(),cost:10,rawCost:10,estimatedCost:0,rawEstimatedCost:0,sources:[costSource]});
  report.products.find((p:Row)=>p.product==='Cablemóvil/Xfera').contracts=report.contracts.filter((k:Row)=>k.product==='Cablemóvil/Xfera').length;
  report.products.find((p:Row)=>p.product==='Red propia').contracts=1;
  report.products.find((p:Row)=>p.product==='Telefónica').contracts=1;
  const before=structuredClone(report);const projected=projectClassifier(report,PRODUCTION_CARRIER_RULES,config,{enabled:true,environment:'PRODUCTION',basis:'NATIVE_MONTHLY_BEFORE_RECONCILIATION'});
  assert.deepEqual(report,before);
  assert.equal(projected.contracts.find((k:Row)=>k.contractCode==='5022').product,'Telefónica');
  assert.equal(projected.contracts.find((k:Row)=>k.contractCode==='389').product,'Aire Networks');
  for(const code of ['5022','389']){const row=projected.contracts.find((k:Row)=>k.contractCode===code);assert.equal(row.active,true);assert.equal(row.startDate,'2026-01-01');assert(!row.costSources.some((source:Row)=>source.source==='SYNTHETIC_RED_COMPONENT'));}
  for(let i=0;i<before.products.length;i++)assert.deepEqual(projected.products[i].sources,before.products[i].sources);
});

const roundMoney = (n: number): number => Math.round(n * 100) / 100;
function yearReports(): Row[] {
  const nov = november();
  const reports = Array.from({ length: 12 }, (_, i) => {
    const period = `2026-${String(i + 1).padStart(2, '0')}`;
    const r = period === '2026-11' ? nov : { ...structuredClone(nov), period, contracts: [], clients: [], externalCosts: [], controls: {}, products: nov.products.map((p: Row) => ({ ...structuredClone(p), sources: [] })) };
    for (const p of r.products) {
      p.forecastIncome = p.rawForecastIncome = 12000 + i;
      p.forecastMargin = roundMoney(p.forecastIncome - p.rawCost - p.rawEstimatedCost);
    }
    r.serviceDevengo = { operations: [{ key: `SYNTHETIC_SERVICE_${period}`, serviceMonth: period, invoiceMonth: '2026-11', amount: 17 }], products: r.products.map((p: Row) => ({ product: p.product, income: p.income, rawIncome: p.rawIncome, cost: p.cost, rawCost: p.rawCost, knownCost: p.rawCost, estimatedCost: p.estimatedCost, rawEstimatedCost: p.rawEstimatedCost, margin: roundMoney(p.income - p.rawCost - p.rawEstimatedCost), forecastIncome: p.forecastIncome, forecastMargin: p.forecastMargin, provisionalMargin: roundMoney(p.income - p.rawCost), afterPersonal: roundMoney(p.income - p.rawCost - p.rawEstimatedCost - 200), afterPersonalCents: String(Math.round((p.income - p.rawCost - p.rawEstimatedCost - 200) * 100)), marginPct: null })) };
    r.businessBlocks.ytd.closedThrough = period;
    r.summary.consolidatedYtd = metric(); r.summary.consolidatedAnnual = metric(); r.summary.december = metric();
    r.consolidated.annual = metric();
    return r;
  });
  for (const r of reports) {
    r.businessBlocks.months = reports.map(other => ({ month: other.period, blocks: [{ id: 'IO_TELECOM', ...metric() }], total: { ...metric(), financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE' } }));
    r.businessBlocks.selected = structuredClone(r.businessBlocks.months.find((b: Row) => b.month === r.period));
    r.monthly = reports.map(other => ({ month: other.period, products: structuredClone(other.products), clients: structuredClone(other.clients), contracts: structuredClone(other.contracts), serviceDevengo: structuredClone(other.serviceDevengo), consolidated: metric() }));
    r.consolidated.byMonth = Object.fromEntries(reports.map(other => [other.period, metric()]));
  }
  return reports;
}
test('entire 12-report batch is exact on second pass, including financial values and inverse', () => {
  const reports = yearReports(), before = structuredClone(reports);
  const projected = projectProductionCarrierDocumentaryReports(reports);
  assert.deepEqual(reports, before);
  assert.deepEqual(projectProductionCarrierDocumentaryReports(structuredClone(projected)), projected);
  for (let i = 0; i < 12; i++) {
    assert(projected[i].documentaryProjectionBase, reports[i].period);
    assert.deepEqual(restoreDocumentaryProjection(projected[i]), before[i], reports[i].period);
  }
  // The caller's ordering is not part of the own-month financial basis.
  assert.deepEqual(projectProductionCarrierDocumentaryReports([...projected].reverse()), [...projected].reverse());
});
test('native forecastMargin follows REAL plus EST delta without changing forecast income or null', () => {
  const reports = yearReports();
  reports[10].products[2].forecastMargin = null;
  const report = reports[10], plans = buildProductionCarrierPlans(report);
  const projected = projectDocumentaryReport(report, plans, { enabled: true, environment: 'PRODUCTION', basis: 'OWN_MONTH_AFTER_RECONCILIATION_AND_BILLED_BEFORE_ANNUAL' });
  for (const p of projected.products) {
    const original = report.products.find((b: Row) => b.product === p.product);
    assert.equal(p.forecastIncome, original.forecastIncome);
    assert.equal(p.rawForecastIncome, original.rawForecastIncome);
    assert.equal(p.forecastMargin, original.forecastMargin === null ? null : roundMoney(p.forecastIncome - p.rawCost - p.rawEstimatedCost));
  }
  assert.deepEqual(projectDocumentaryReport(projected, plans, { enabled: true, environment: 'PRODUCTION' }), projected);
  assert.deepEqual(restoreDocumentaryProjection(projected), report);
});
test('service products store REAL and EST separately, TOTAL margins; native ledger cost stays TOTAL', () => {
  const reports = yearReports(), projected = projectProductionCarrierDocumentaryReports(reports);
  const deltas = projected[10].controls.documentaryAttribution.productDeltas;
  assert(deltas.some((d: Row) => Number(d.knownDeltaCents) > 0 && Number(d.estimatedDeltaCents) < 0));
  for (let i = 0; i < 12; i++) {
    assert.deepEqual(projected[i].serviceDevengo.operations, reports[i].serviceDevengo.operations);
    for (const p of projected[i].serviceDevengo.products) {
      const original = reports[i].serviceDevengo.products.find((b: Row) => b.product === p.product);
      const d = i === 10 ? deltas.find((d: Row) => d.product === p.product) : undefined;
      const known = Number(d?.knownDeltaCents ?? 0) / 100, estimate = Number(d?.estimatedDeltaCents ?? 0) / 100, total = known + estimate;
      for (const key of ['cost', 'rawCost', 'knownCost']) assert.equal(p[key], roundMoney(original[key] + known), `${reports[i].period}/${p.product}/${key}`);
      for (const key of ['estimatedCost', 'rawEstimatedCost']) assert.equal(p[key], roundMoney(original[key] + estimate));
      for (const key of ['margin', 'forecastMargin', 'afterPersonal']) assert.equal(p[key], roundMoney(original[key] - total));
      assert.equal(p.provisionalMargin, roundMoney(original.provisionalMargin - known));
      assert.equal(p.marginPct, null);
      assert.equal(p.afterPersonalCents, String(BigInt(original.afterPersonalCents) - BigInt(d?.costDeltaCents ?? 0)));
    }
    for (let m = 0; m < 12; m++) assert.deepEqual(projected[i].monthly[m].serviceDevengo, projected[m].serviceDevengo);
  }
  const ledger = projected[10].businessBlocks.selected.total, d = projected[10].controls.documentaryAttribution;
  assert.equal(ledger.cost, roundMoney(reports[10].businessBlocks.selected.total.cost + Number(d.groupCostDeltaCents) / 100));
  assert.equal(ledger.estimatedCost, roundMoney(reports[10].businessBlocks.selected.total.estimatedCost + (Number(d.groupCostDeltaCents) - Number(d.groupKnownDeltaCents)) / 100));
});
test('11 own months retain all own financial mirrors and domains remain unchanged everywhere', () => {
  const reports = yearReports(), projected = projectProductionCarrierDocumentaryReports(reports);
  for (let i = 0; i < 12; i++) {
    const r = projected[i], original = reports[i];
    const domain = (ps: Row[]) => ps.find(p => p.product === 'Dominios');
    assert.deepEqual(domain(r.products), domain(original.products));
    assert.deepEqual(domain(r.serviceDevengo.products), domain(original.serviceDevengo.products));
    for (let m = 0; m < 12; m++) {
      assert.deepEqual(domain(r.monthly[m].products), domain(reports[m].products));
      if (m !== 10) assert.deepEqual(r.monthly[m].consolidated, original.monthly[m].consolidated);
    }
    if (i === 10) continue;
    for (const key of ['products', 'clients', 'contracts', 'externalCosts', 'serviceDevengo']) assert.deepEqual(r[key], original[key], `${r.period}/${key}`);
    assert.deepEqual(r.summary.month, original.summary.month);
    assert.deepEqual(r.summary.december, original.summary.december);
    assert.deepEqual(r.consolidated.month, original.consolidated.month);
    assert.deepEqual(r.consolidated.byMonth[r.period], original.consolidated.byMonth[r.period]);
    assert.deepEqual(r.businessBlocks.selected, original.businessBlocks.selected);
  }
});
test('all outer seals reject financial, mirror, service and inverse drift without weakening guards', () => {
  const projected = projectProductionCarrierDocumentaryReports(yearReports());
  for (const i of [0, 10, 11]) {
    for (const mutate of [
      (r: Row) => { r.summary.month.cost += 0.01; },
      (r: Row) => { r.monthly[10].consolidated.cost += 0.01; },
      (r: Row) => { r.monthly[10].serviceDevengo.products[0].cost += 0.01; },
      (r: Row) => { r.documentaryProjectionBase.patches[0].afterHash = 'tampered'; },
    ]) {
      const r = structuredClone(projected[i]); mutate(r);
      assert.throws(() => restoreDocumentaryProjection(r), /PROJECTION_DRIFT/);
      const batch = structuredClone(projected); batch[i] = r;
      assert.throws(() => projectProductionCarrierDocumentaryReports(batch), /PROJECTION_DRIFT/);
    }
    const output = JSON.stringify(compactRuntimeReport(projected[i]));
    for (const privateKey of ['documentaryProjectionBase', 'classificationProjectionBase', 'afterHash', 'patchHash']) assert(!output.includes(privateKey), privateKey);
  }
});
test('general pure seal restores month-only reports and private preimages without losing presence', () => {
  const original: Row = { month: '2026-01', products: [], controls: { native: { presentUndefined: undefined } } };
  const recomposed: Row = { ...structuredClone(original), controls: { native: {}, addedUndefined: undefined, documentaryStructure: { lines: [] } } };
  const sealed = sealDocumentaryRecomposition(original, recomposed);
  assert.deepEqual(restoreDocumentaryProjection(sealed), original);
  assert.deepEqual(sealDocumentaryRecomposition(sealed, structuredClone(sealed)), sealed);
  assert.throws(() => sealDocumentaryRecomposition(original, { ...recomposed, month: '2026-02' }), /RECOMPOSITION_BASIS/);
});
