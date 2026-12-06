import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBusinessBlocks, type BusinessBlocksInput, type NativeSale } from '../lib/rentabilidad/bloques';
import { allocateZoomInvoiceMonthCosts, PR18_ZOOM_2026_MATCHES, type ZoomPurchaseRow } from '../lib/rentabilidad/pr18-zoom';
import { pr18ZoomPendingSaleIncome } from '../lib/rentabilidad/pr18-zoom-margin';
import { projectPublicSummary } from '../lib/rentabilidad/fast-summary-projection';
import { amount } from '../app/admin/rentabilidad/view-model';
const r2=(n:number)=>Math.round(n*100)/100;
const sale=(id:number,number:string,date:string,clientName:string,base:string):NativeSale=>({id:`factura:${id}`,nativeId:id,ispId:id+100000,issuedId:null,idCliente:null,number,date,clientName,base,total:r2(Number(base)*1.21).toFixed(2),series:number.startsWith('ZOOM')?'ZOOM':'CLL'});
function fixture(){
 const sales=[sale(1,'ZOOM26/5','2026-04-01','SEMICONDUCTORES Y SISTEMAS, S.A','431.71'),sale(2,'ZOOM26/6','2026-04-15','CRITERIA CAIXA','3000.00'),sale(3,'ZOOM26/9','2026-10-19','INSTITUTO BME, SLU','2655.97'),sale(4,'ZOOM26/10','2026-10-20','INSTITUTO CONFUCIO DE LA UNIVERSIDAD DE ZARAGOZA','250.00'),sale(5,'CLL26/1','2026-04-01','Cliente sintético','1000.00'),sale(6,'CLL26/2','2026-10-01','Cliente sintético','1000.00')];
 const purchase=(number:string,date:string,base:string):ZoomPurchaseRow=>({id:PR18_ZOOM_2026_MATCHES.find(p=>p.purchaseNumber===number)!.purchaseId,number,date,base,provider:'WEST TELCO',state:'PENDIENTE_REVISION',quality:'VALIDA',nature:'FACTURA_RECIBIDA'});
 const zoom=allocateZoomInvoiceMonthCosts([purchase('2026/353','2026-05-01','2679.52'),purchase('2026/739','2026-11-30','134.91')],'2026',sales);
 const input:BusinessBlocksInput={incomeBasis:'INVOICE_LEDGER_PROVISIONAL',report:{period:'2026-10',mode:'real',monthly:['2026-04','2026-10'].map(month=>({month,products:[{product:'Red propia',income:1000,cost:500,estimatedCost:0},{product:'Zoom',income:0,cost:null}],imputaciones:{totals:{poolCents:'10000'},blockPools:{ioTelecomCents:'10000',draxtonGroupCents:'0'}}}))},sales,purchases:[],links:[],contractsByMonth:{},draxtonIds:[],zoomInvoiceCostsByMonth:zoom,source:{environment:'STAGING',database:'io_staging_finanzas',readOnly:true,bookCount:sales.length,bookDateMax:'2026-10-20',relationshipCount:0}};
 return {input,zoom};
}
test('PR18 Zoom: Semiconductores y BME sin coste no son beneficio; ingreso y peso se conservan',()=>{
 const {input}=fixture(),before=JSON.stringify(input),result=buildBusinessBlocks(input);
 assert.equal(JSON.stringify(input),before);
 for(const [month,pending] of [['2026-04',431.71],['2026-10',2655.97]] as const){
  const p=result.months.find(p=>p.month===month)!,io=p.blocks.find(b=>b.id==='IO_TELECOM')!;
  const ledger=r2(input.sales.filter(s=>s.date.startsWith(month)).reduce((sum,s)=>sum+Number(s.base),0));
  assert.equal(p.total.income,ledger);assert.equal(io.income,ledger);
  assert.equal(io.excludedMarginIncome,pending);assert.equal(io.marginIncome,r2(ledger-pending));
  assert.equal(io.margin,r2(io.marginIncome!-io.cost!));assert.equal(p.total.margin,io.margin);
  assert.equal(p.total.excludedMarginIncome,pending);assert.equal(p.total.afterPersonal,r2(io.margin!-100));
  assert.equal(io.weightPct,100);assert.equal(p.reconciliation.additiveIncomeDifference,0);
 }
 assert.equal(result.ytd.total.excludedMarginIncome,r2(431.71+2655.97));
});
test('PR18 Zoom pendiente: identidad, importe y duplicidad no permiten una exclusión arbitraria',()=>{
 const {input,zoom}=fixture();assert.equal(pr18ZoomPendingSaleIncome(zoom,'2026-04',input.sales),431.71);
 const missing=zoom['2026-04'].customerAllocations.find(a=>a.cost===null)!;
 for(const patch of [{income:999},{sale:{...missing.sale!,id:'factura:other'}},{destinationMonth:'2026-05'}]){
  const changed=structuredClone(zoom);Object.assign(changed['2026-04'].customerAllocations.find(a=>a.cost===null)!,patch);
  assert.throws(()=>pr18ZoomPendingSaleIncome(changed,'2026-04',input.sales),/PR18_ZOOM_PENDING/);
 }
 const duplicate=structuredClone(zoom);duplicate['2026-04'].customerAllocations.push(structuredClone(missing));assert.throws(()=>pr18ZoomPendingSaleIncome(duplicate,'2026-04',input.sales),/IDENTITY_INVALID/);
 assert.equal(pr18ZoomPendingSaleIncome(undefined,'2026-04',input.sales),null);
 assert.equal(pr18ZoomPendingSaleIncome({'2026-04':{cost:100,knownCost:100,sources:[],complete:false}},'2026-04',input.sales),null);
});
test('PR18 futura compra BME: al existir el coste se retira solo esa exclusión y se coloca en octubre',()=>{
 const {input}=fixture(),bme:ZoomPurchaseRow={id:'future-bme',provider:'WEST TELCO',number:'2026/999',date:'2026-12-22',base:'2000.00',state:'VALIDADA',quality:'VALIDA',nature:'FACTURA_RECIBIDA',customer_hints:['INSTITUTO BME, SLU']};
 const future=allocateZoomInvoiceMonthCosts([bme],'2026',input.sales);assert.equal(future['2026-10'].cost,2000);assert.equal(future['2026-12'].cost,null);
 assert.equal(pr18ZoomPendingSaleIncome(future,'2026-10',input.sales),250,'solo Confucio queda sin compra en este fixture futuro');
 assert.equal(future['2026-10'].customerAllocations.find(a=>a.sale?.number==='ZOOM26/9')!.margin,655.97);
});
test('PR18 UI: margen null se conserva aunque haya otras compras conocidas, sin coste cero inventado',()=>{
 const product={periodBasis:'ZOOM_CUSTOMER_SALE_MONTH_VICTOR_20261206',income:2905.97,cost:0,rawCost:0,estimatedCost:134.91,rawEstimatedCost:134.91,margin:null,marginPct:null,pending:true};
 assert.equal(amount(product,'margin','real'),null);assert.equal(amount(product,'marginPct','real'),null);assert.equal(amount(product,'costTotal','real'),134.91);
 const blocks=buildBusinessBlocks(fixture().input);
 assert.equal(blocks.selected.total.marginIncome,r2(blocks.selected.total.income!-2655.97));
 // Summary carries only the same public numeric margin basis; no customer source graph.
 const text=JSON.stringify(blocks.selected);assert.doesNotMatch(text,/employeeId|payroll|datosOcrRaw|customer_hints/);
 assert.equal(typeof projectPublicSummary,'function');
});
