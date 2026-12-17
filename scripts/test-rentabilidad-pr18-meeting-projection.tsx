import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildBusinessBlocks, type BusinessBlocksInput, type NativeSale } from '../lib/rentabilidad/bloques';
import { projectMeetingReport } from '../lib/rentabilidad/meeting-report';
import { zoomInvoiceMonthCosts } from '../lib/rentabilidad/meeting-reader';
import { allocateZoomInvoiceMonthCosts, PR18_ZOOM_POLICY, type ZoomPurchaseRow } from '../lib/rentabilidad/pr18-zoom';
import { meetingExpectedInput } from './meeting-production-expectation';

// Finite, offline fixtures only. No env, network, DB, writers or Production connection.
const sales: NativeSale[] = [
  [716,'ZOOM26/1','2026-02-10','SERINZA SOLUTIONS SL','4615.20'],
  [730,'ZOOM26/2','2026-02-17','SUARA SERVEIS, SCCL','5769.00'],
  [735,'ZOOM26/3','2026-02-24','SUPSA SUPERMERCADOS PUJOL, S.L.','2094.30'],
  [2582,'ZOOM26/4','2026-03-03','PARTIT DELS SOCIALISTES DE CATALUNYA','5964.32'],
  [2952,'ZOOM26/5','2026-04-01','SEMICONDUCTORES Y SISTEMAS, S.A','431.71'],
  [2968,'ZOOM26/6','2026-04-15','CRITERIA CAIXA','3032.30'],
  [13892,'ZOOM26/7','2026-05-18','FEDERACIÓ DE COOPERATIVES AGRÀRIES DE CATALUNYA','3985.16'],
  [79892,'ZOOM26/8','2026-09-22','COL·LEGI OFICIAL DE GESTORS ADMINISTRATIUS DE CATALUNYA','5854.27'],
  [87476,'ZOOM26/9','2026-10-19','INSTITUTO BME, SLU','2655.97'],
  [91121,'ZOOM26/10','2026-10-20','INSTITUTO CONFUCIO DE LA UNIVERSIDAD DE ZARAGOZA','149.90'],
].map(([id,number,date,clientName,base]) => ({ id:`factura:${id}`,nativeId:Number(id),issuedId:null,number:String(number),date:String(date),
  clientName:String(clientName),base:String(base),series:'ZOOM',state:'COBRADA',idCliente:null,total:null }));
const purchases: ZoomPurchaseRow[] = [
  ['788be11d-7f24-4bd7-84c3-96dbee2c7c19','2026/122','2026-02-24','1987.20'],
  ['3451f7fe-2c7b-4e5c-bbd2-19bca28ee5bd','2026/131','2026-02-27','1987.20'],
  ['c0e1bf05-7480-448b-9d39-71e0fb30da38','2026/169','2026-03-17','1889.10'],
  ['aa60a7bd-4296-4313-b240-fcbfac26f1fb','2026/297','2026-05-13','404.73'],
  ['4b1a39ba-d248-4237-b5b2-5d6b36f2662f','2026/324','2026-05-29','5324.26'],
  ['f226b6aa-746f-4c85-9388-520dcb964989','2026/353','2026-06-10','2679.52'],
  ['7360f586-2959-4b8c-8cb4-a1e2a6b3e48f','2026/387','2026-06-26','4968.00'],
  ['d18e862e-c58f-489d-9a0b-1997d553b4f3','2026/397','2026-06-29','3591.72'],
  ['09e442ed-e59d-4b2d-bfc8-d4689eccde35','2026/569','2026-09-23','278.27'],
  ['1b88b97c-bc82-47be-b7c8-7eab2386bd44','2026/741','2026-11-30','5309.67'],
  ['e4f8ed69-1340-4203-9a56-72e5ec2070ef','2026/739','2026-11-30','134.91'],
].map(([id,number,date,base],i) => ({ id,number,date,base,provider:'WEST TELCO EUROPA, S.L.',
  state:i < 3 ? 'CONTABILIZADA' : 'PENDIENTE_REVISION',quality:'VALIDA',nature:'FACTURA_RECIBIDA' }));
const legacyContract = { product:'Zoom',contractCode:'legacy',income:999,cost:10,margin:989,marginPct:99,provisionalMargin:989,afterPersonalCents:'98900' };
const otherProduct = { product:'Cloud 101',income:80,cost:50,margin:30,notes:['unchanged'] };
const monthNames = Array.from({length:12},(_,i) => `2026-${String(i+1).padStart(2,'0')}`);
const cents = (values: number[]) => values.reduce((n,v) => n + Math.round(v*100),0);
function fixture(period = '2026-10'): BusinessBlocksInput {
  return {
    report:{ period,mode:'real',products:[{product:'Zoom',income:999,cost:10,margin:989},otherProduct],
      contracts:[legacyContract],clients:[{clientName:'legacy',contracts:[legacyContract],income:999,cost:10,margin:989}],
      alerts:[{key:'existing',type:'EXISTING',title:'Preserve me'}],
      notices:['Zoom: coste y venta en mes de factura; no se asignan compras a clientes por medias, importes o similitud de nombres. Desglose de contrato pendiente de identidad documental.'],
      monthly:monthNames.map(month => ({ month,products:[{product:'Zoom',income:999,cost:10,margin:989},otherProduct],contracts:[legacyContract],clients:[{contracts:[legacyContract],margin:989}] })) },
    sales:structuredClone(sales),purchases:[],links:[],draxtonIds:[],contractsByMonth:{},
    incomeBasis:'INVOICE_LEDGER_PROVISIONAL',zoomInvoiceCostsByMonth:allocateZoomInvoiceMonthCosts(purchases,'2026',sales),
    // Typed namespace only: this pure fixture never opens a database connection.
    source:{ environment:'STAGING',database:'io_staging_finanzas',readOnly:true,bookCount:sales.length,bookDateMax:'2026-10-20',relationshipCount:0 },
  };
}
const zoom = (report: any, month?: string) => (month ? report.monthly.find((m:any) => m.month === month) : report).products.find((p:any) => p.product === 'Zoom');
function project(input = fixture()) {
  const blocks = buildBusinessBlocks(input), before = JSON.stringify({input,blocks});
  const report = projectMeetingReport(input.report,blocks,input);
  assert.equal(JSON.stringify({input,blocks}),before,'projection never mutates report/input/engine');
  return {input,blocks,report};
}

test('proyección PR18: cliente/facturas anidadas, regla nueva, dos compras SERINZA sin repetir ingreso ni /12', () => {
  const {input,report} = project(fixture('2026-02')), row = zoom(report), serinza = row.customerInvoices.find((a:any) => a.sale?.number === 'ZOOM26/1');
  assert.equal(row.periodBasis,PR18_ZOOM_POLICY);
  assert.deepEqual(row.customerInvoices,input.zoomInvoiceCostsByMonth!['2026-02'].customerAllocations);
  assert.equal(serinza.purchases.length,2); assert.equal(serinza.income,4615.2); assert.equal(serinza.cost,3974.4); assert.equal(serinza.margin,640.8);
  assert.equal(row.income,12478.5); assert.equal(row.observedInvoiceCost,10831.5); assert.equal(row.rawCost,5863.5); assert.equal(row.rawEstimatedCost,4968);
  assert.equal(row.margin,1647); assert.equal(row.marginIncome,12478.5); assert.equal(row.excludedMarginIncome,0);
  assert.equal(row.allocationPending,false); assert.equal(row.pending,true); assert.equal(row.status,'ESTIMADO');
  assert.match(row.notes.join(' '),/cliente final exacto o alias explícito/);
  assert.match(row.notes.join(' '),/Coste íntegro en el mes de la venta, sin mensualizar/);
  assert.ok(!Object.hasOwn(report,'customerInvoices'),'no new DTO root');
  assert.deepEqual(report.products.find((p:any) => p.product === 'Cloud 101'),otherProduct);
  row.customerInvoices[0].purchases[0].cost = -999; row.sources[0].amount = -999;
  assert.equal(input.zoomInvoiceCostsByMonth!['2026-02'].customerAllocations![0].purchases[0].cost,1987.2);
  assert.equal(input.zoomInvoiceCostsByMonth!['2026-02'].sources[0].amount,1987.2);
});

test('Semiconductores/Criteria y BME/Confucio: ingreso pendiente nunca se convierte en margen agregado', () => {
  for (const [month,pendingSale,coveredSale,income,coveredIncome,coveredMargin,excluded] of [
    ['2026-04','ZOOM26/5','ZOOM26/6',3464.01,3032.3,352.78,431.71],
    ['2026-10','ZOOM26/9','ZOOM26/10',2805.87,149.9,14.99,2655.97],
  ] as const) {
    const {report,blocks} = project(fixture(month)), row = zoom(report), pending = row.customerInvoices.find((a:any) => a.sale?.number === pendingSale);
    assert.equal(pending.cost,null); assert.equal(pending.margin,null); assert.equal(pending.status,'PENDIENTE');
    assert.deepEqual(pending.purchases,[]); assert.ok(pending.alerts.includes('ZOOM_SALE_COST_PENDING'));
    assert.equal(row.income,income); assert.equal(row.marginIncome,coveredIncome); assert.equal(row.excludedMarginIncome,excluded);
    assert.equal(row.margin,coveredMargin); assert.equal(row.provisionalMargin,coveredMargin);
    assert.equal(row.marginPct,Math.round(10000*coveredMargin/coveredIncome)/100);
    assert.notEqual(row.margin,Math.round(100*(row.income-row.observedInvoiceCost))/100,'not full income minus partial cost');
    assert.equal(row.costPending,true); assert.equal(row.allocationPending,true); assert.equal(row.pending,true); assert.equal(row.status,'PENDIENTE');
    assert.ok(row.customerInvoices.some((a:any) => a.sale?.number === coveredSale && a.margin === coveredMargin));
    assert.equal(report.summary.consolidated.margin,blocks.selected.total.margin,'engine consolidation is passed through, not redefined');
    const alert = report.alerts.find((a:any) => a.code === 'ZOOM_SALE_COST_PENDING');
    assert.equal(alert.type,'ZOOM_COSTE_VENTA_PENDIENTE'); assert.equal(alert.sale.number,pendingSale); assert.match(alert.title,/coste y margen pendientes/);
  }
});

test('Sitges y Rooms sin venta: permanecen mes compra con alertas; margen producto solo de venta casada', () => {
  for (const [month,number,cost,code,type,margin] of [
    ['2026-05','2026/297',404.73,'ZOOM_SITGES_NO_SALE','ZOOM_COMPRA_SIN_VENTA',393.44],
    ['2026-09','2026/569',278.27,'ZOOM_ROOMS_EXPANSION_NO_SALE','ZOOM_AMPLIACION_SIN_VENTA',544.6],
  ] as const) {
    const {report} = project(fixture(month)), row = zoom(report), unmatched = row.customerInvoices.find((a:any) => a.purchases.some((p:any) => p.number === number));
    assert.equal(unmatched.sale,null); assert.equal(unmatched.destinationMonth,month); assert.equal(unmatched.cost,cost); assert.equal(unmatched.margin,null);
    assert.equal(unmatched.purchases[0].originalMonth,month); assert.equal(row.margin,margin); assert.equal(row.allocationPending,true);
    assert.ok(row.alerts.includes(code));
    const alert = report.alerts.find((a:any) => a.code === code);
    assert.equal(alert.type,type); assert.equal(alert.month,month); assert.match(alert.title,/mes de compra/);
  }
});

test('sin compra no hay falso cero ni margen; fuentes y alertas no desaparecen al vaciar junio/noviembre', () => {
  const input = fixture('2026-10'); input.zoomInvoiceCostsByMonth = allocateZoomInvoiceMonthCosts([],'2026',sales);
  const {report} = project(input), row = zoom(report);
  assert.equal(row.observedInvoiceCost,null); assert.equal(row.cost,null); assert.equal(row.rawCost,null); assert.equal(row.estimatedCost,null);
  assert.equal(row.margin,null); assert.equal(row.marginPct,null); assert.equal(row.provisionalMargin,null); assert.equal(row.marginIncome,null);
  assert.equal(row.excludedMarginIncome,2805.87); assert.equal(row.customerInvoices.length,2);
  assert.equal(report.alerts.filter((a:any) => a.code === 'ZOOM_SALE_COST_PENDING').length,2,'one alert per missing sale');
  assert.ok(report.alerts.some((a:any) => a.type === 'ZOOM_COBERTURA_COSTE_DESCONOCIDA'));
  for (const month of ['2026-06','2026-11']) {
    const selected = project(fixture(month)).report, empty = zoom(selected);
    assert.equal(empty.observedInvoiceCost,null); assert.equal(empty.rawCost,null); assert.equal(empty.rawEstimatedCost,null);
    assert.equal(empty.margin,null); assert.deepEqual(empty.customerInvoices,[]); assert.deepEqual(empty.sources,[]);
  }
});

test('compra futura exacta/alias diciembre va íntegra a octubre y no se recalcula al presentar', () => {
  const input = fixture('2026-10');
  // Synthetic invoice ONLY, not a known BME amount.
  input.zoomInvoiceCostsByMonth = allocateZoomInvoiceMonthCosts([...purchases,{id:'synthetic-future',number:'2026/900',date:'2026-12-12',base:'123.45',
    provider:'WEST TELCO',state:'CONTABILIZADA',quality:'VALIDA',nature:'FACTURA_RECIBIDA',customer_hints:['BME']}],'2026',sales);
  const {report} = project(input), row = zoom(report), bme = row.customerInvoices.find((a:any) => a.sale?.number === 'ZOOM26/9');
  assert.equal(bme.cost,123.45); assert.equal(bme.margin,2532.52); assert.equal(bme.matchStatus,'MATCHED_EXACT_CUSTOMER');
  assert.deepEqual(bme.originalMonths,['2026-12']); assert.equal(bme.destinationMonth,'2026-10');
  assert.equal(bme.purchases[0].originalMonth,'2026-12'); assert.equal(bme.purchases[0].destinationMonth,'2026-10');
  assert.equal(zoom(report,'2026-12').observedInvoiceCost,null); assert.equal(row.margin,2547.51); assert.equal(row.excludedMarginIncome,0);
});

test('contratos legacy de raíz, cliente y mensual son referencia explícita y conservan coste/margen nulos', () => {
  const {report} = project();
  const contracts = [report.contracts[0],report.clients[0].contracts[0],...report.monthly.flatMap((m:any) => [m.contracts[0],m.clients[0].contracts[0]])];
  for (const row of contracts) {
    assert.equal(row.cost,null); assert.equal(row.margin,null); assert.equal(row.provisionalMargin,null); assert.equal(row.afterPersonalCents,null);
    assert.equal(row.referenceOnly,true); assert.equal(row.coverageReason,'ZOOM_CONTRACT_INVOICE_IDENTITY_NOT_RECONCILED');
    assert.match(row.notes.join(' '),/Referencia legacy de contrato/); assert.match(row.notes.join(' '),/no acredita una relación con este contrato/);
  }
  assert.ok(report.notices.some((n:string) => n.includes('cliente final exacto o alias explícito')));
  assert.ok(!report.notices.some((n:string) => n.startsWith('Zoom: coste y venta en mes de factura;')));
});

test('dos parámetros legacy compatibles y salida sin Zoom espurio; contratado no se modifica', () => {
  const input = fixture('2026-11'); input.zoomInvoiceCostsByMonth = zoomInvoiceMonthCosts(purchases,'2026');
  const {report} = project(input), row = zoom(report);
  assert.equal(row.periodBasis,'INVOICE_MONTH_ZOOM_VICTOR_20261206'); assert.equal(row.observedInvoiceCost,5444.58);
  assert.equal(row.rawCost,0); assert.equal(row.rawEstimatedCost,5444.58); assert.deepEqual(row.customerInvoices,[]);
  assert.deepEqual(row.alerts,[]); assert.equal(row.allocationPending,true);
  assert.equal(input.zoomInvoiceCostsByMonth!['2026-06'].cost,11239.24);
  const blocks = buildBusinessBlocks(input); input.report.mode = 'contratado'; assert.equal(projectMeetingReport(input.report,blocks,input),input.report);
  const empty = fixture('2026-01'); empty.sales = []; empty.report.products = []; empty.report.monthly = [{month:'2026-01',products:[]}]; empty.zoomInvoiceCostsByMonth = {};
  const projected = project(empty).report; assert.deepEqual(projected.products,[]); assert.deepEqual(projected.monthly[0].products,[]);
});

test('ambos lectores pasan el censo de ventas a la misma regla, sin llamar lectores reales', () => {
  for (const file of ['bloques-reader.ts','production-bloques-reader.ts']) {
    const source = readFileSync(resolve(process.cwd(),'lib/rentabilidad',file),'utf8');
    const call = file === 'bloques-reader.ts'
      ? /readZoomInvoiceMonthCosts\(query, period\.slice\(0, 4\), sales, humanInvoices\)/
      : /readZoomInvoiceMonthCosts\(query, period\.slice\(0, 4\), sales\)/;
    assert.match(source,call,file);
    if (file === 'bloques-reader.ts') assert.match(source,/await readHumanInvoiceMaterial\(query, period\.slice\(0, 4\)\)/);
    else assert.doesNotMatch(source,/readHumanInvoiceMaterial|humanInvoices/);
    assert.doesNotMatch(source,/readZoomInvoiceMonthCosts\(query, period\.slice\(0, 4\)\)/,file);
  }
});

const privateDir = resolve(process.cwd(),'../privado');
const capturedPath = resolve(privateDir,'20261206-meeting-production-input-ro.json');
const sourcesPath = resolve(privateDir,'20261206-meeting-policy-sources-ro.json');
test('copia LOCAL JSON aceptada: conservación 28554.58, 11 compras/10 ventas únicas y golden Zoom nuevo frente a legacy',
  {skip:!existsSync(capturedPath) || !existsSync(sourcesPath)}, () => {
    const captured = JSON.parse(readFileSync(capturedPath,'utf8')), sources = JSON.parse(readFileSync(sourcesPath,'utf8'));
    const input = meetingExpectedInput(captured,sources);
    input.zoomInvoiceCostsByMonth = allocateZoomInvoiceMonthCosts(sources.westelco,'2026',input.sales);
    const {report,blocks} = project(input);
    const all = report.monthly.flatMap((m:any) => zoom(report,m.month)?.customerInvoices ?? []);
    assert.equal(all.filter((a:any) => a.sale).length,10); assert.equal(new Set(all.filter((a:any) => a.sale).map((a:any) => a.sale.id)).size,10);
    const invoices = all.flatMap((a:any) => a.purchases);
    assert.equal(invoices.length,11); assert.equal(new Set(invoices.map((p:any) => p.sourceId)).size,11); assert.equal(cents(invoices.map((p:any) => p.cost)),2855458);
    assert.deepEqual(monthNames.map(month => zoom(report,month)?.observedInvoiceCost ?? null),
      [null,10831.5,5324.26,2679.52,3996.45,null,null,null,5587.94,134.91,null,null]);
    assert.equal(zoom(report,'2026-04').margin,352.78); assert.equal(zoom(report,'2026-10').margin,14.99);
    assert.equal(report.summary.ytd.margin,blocks.ytd.total.margin,'no invented consolidated oracle');
  });
