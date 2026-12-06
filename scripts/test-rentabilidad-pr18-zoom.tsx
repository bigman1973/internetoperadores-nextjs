import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import type { NativeSale } from '../lib/rentabilidad/bloques';
import { readZoomInvoiceMonthCosts, zoomInvoiceMonthCosts } from '../lib/rentabilidad/meeting-reader';
import { allocateZoomInvoiceMonthCosts, PR18_ZOOM_POLICY, type ZoomPurchaseRow, type ZoomInvoiceCostsByMonth } from '../lib/rentabilidad/pr18-zoom';

// Minimal financial fixtures from the local 20261206-costes-zoom-analysis.json
// census. These are invoice BASE euros, never total-with-VAT or repeated OCR lines.
const salesTuples = [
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
] as const;
const sales: NativeSale[] = salesTuples.map(([id,number,date,clientName,base]) => ({ id:`factura:${id}`,nativeId:id,issuedId:null,number,date,clientName,base,
  series:'ZOOM',state:'COBRADA',idCliente:null,total:null }));
const purchaseTuples = [
  ['788be11d-7f24-4bd7-84c3-96dbee2c7c19','2026/122','2026-02-24','1987.2','SERINZA'],
  ['3451f7fe-2c7b-4e5c-bbd2-19bca28ee5bd','2026/131','2026-02-27','1987.2','SERINZA CEFOL'],
  ['c0e1bf05-7480-448b-9d39-71e0fb30da38','2026/169','2026-03-17','1889.1','SUPSA'],
  ['aa60a7bd-4296-4313-b240-fcbfac26f1fb','2026/297','2026-05-13','404.73','AJ. DE SITGES'],
  ['4b1a39ba-d248-4237-b5b2-5d6b36f2662f','2026/324','2026-05-29','5324.26','PSC'],
  ['f226b6aa-746f-4c85-9388-520dcb964989','2026/353','2026-06-10','2679.52','CRITERIA CAIXA'],
  ['7360f586-2959-4b8c-8cb4-a1e2a6b3e48f','2026/387','2026-06-26','4968','SUARA'],
  ['d18e862e-c58f-489d-9a0b-1997d553b4f3','2026/397','2026-06-29','3591.72','FCAC'],
  ['09e442ed-e59d-4b2d-bfc8-d4689eccde35','2026/569','2026-09-23','278.27','PSC'],
  ['1b88b97c-bc82-47be-b7c8-7eab2386bd44','2026/741','2026-11-30','5309.67','COL·LEGI OFICIAL DE GESTORS'],
  ['e4f8ed69-1340-4203-9a56-72e5ec2070ef','2026/739','2026-11-30','134.91','INST CONFUCIO DE LA UNIV DE ZARAGOZA'],
] as const;
const purchases: ZoomPurchaseRow[] = purchaseTuples.map(([id,number,date,base,customer],i) => ({ id,number,date,base,provider:'WEST TELCO EUROPA, S.L.',
  state:i < 3 ? 'CONTABILIZADA' : 'PENDIENTE_REVISION', quality:'VALIDA',nature:'FACTURA_RECIBIDA',copy_of_id:null,identity_conflict:false,external_duplicate:false,
  original_filename:`WEST TELCO FRA. ${number.replace('/','_')} ${customer}.pdf` }));
const flatten = (output: ZoomInvoiceCostsByMonth) => Object.values(output).flatMap(m => m.customerAllocations);
type CostSources = Record<string,{sources:{sourceId:string;amount:number;status:'REAL'|'ESTIMADO'}[]}>;
const sources = (output: CostSources) => Object.values(output).flatMap(m => m.sources);
const totalCents = (values: number[]) => values.reduce((s,n) => s + Math.round(n*100),0);
const observed = (output: CostSources,month: string) => totalCents(output[month].sources.map(s => s.amount));
const saleRow = (output: ZoomInvoiceCostsByMonth,number: string) => flatten(output).find(r => r.sale?.number === number)!;
const purchaseRow = (patch: Partial<ZoomPurchaseRow> = {}): ZoomPurchaseRow => ({ id:'future',number:'2026/900',date:'2026-12-12',base:'123.45',
  provider:'WEST TELCO EUROPA, S.L.',nature:'FACTURA_RECIBIDA',state:'CONTABILIZADA',quality:'VALIDA',...patch });

test('mapa explícito Víctor: 9 compras a 8 ventas; 2 excepciones; diez ventas una sola vez', () => {
  const before = JSON.stringify({purchases,sales});
  const output = zoomInvoiceMonthCosts(purchases,'2026',sales);
  assert.equal(JSON.stringify({purchases,sales}),before,'pure input');
  const expected = new Map([['2026/122','ZOOM26/1'],['2026/131','ZOOM26/1'],['2026/387','ZOOM26/2'],['2026/169','ZOOM26/3'],
    ['2026/324','ZOOM26/4'],['2026/353','ZOOM26/6'],['2026/397','ZOOM26/7'],['2026/741','ZOOM26/8'],['2026/739','ZOOM26/10']]);
  for (const [purchase,number] of expected) {
    const row = flatten(output).find(r => r.purchases.some(p => p.number === purchase))!;
    assert.equal(row.sale?.number,number,purchase); assert.equal(row.destinationMonth,sales.find(s => s.number === number)!.date.slice(0,7));
    assert.equal(row.matchStatus,'MATCHED_EXPLICIT');
  }
  assert.equal(flatten(output).filter(r => r.sale).length,10);
  assert.equal(new Set(flatten(output).filter(r => r.sale).map(r => r.sale!.id)).size,10);
  assert.equal(output['2026-02'].policy,PR18_ZOOM_POLICY);
});

test('dos compras SERINZA → una venta e ingreso/margen sin duplicación ni mensualización', () => {
  const output = allocateZoomInvoiceMonthCosts(purchases,'2026',sales), row = saleRow(output,'ZOOM26/1');
  assert.equal(row.purchases.length,2); assert.equal(row.income,4615.2); assert.equal(row.cost,3974.4); assert.equal(row.margin,640.8);
  assert.equal(row.status,'REAL'); assert.deepEqual(row.originalMonths,['2026-02']);
  const oldOCR = purchases.map(p => p.number === '2026/122' ? {...p,customer_hints:['Ayuntamiento de Salamanca']}
    : p.number === '2026/131' ? {...p,customer_hints:['INTERNET OPERADORES / GRUPO UNDANET']} : p);
  const confirmed = saleRow(allocateZoomInvoiceMonthCosts(oldOCR,'2026',sales),'ZOOM26/1');
  assert.equal(confirmed.cost,3974.4); assert.equal(confirmed.matchStatus,'MATCHED_EXPLICIT');
  assert.equal(confirmed.purchases.length,2,'explicit authorization outranks legacy OCR customer labels');
  assert.equal(output['2026-02'].knownCost,5863.5);
  assert.equal(totalCents(flatten(output).filter(r => r.sale).map(r => r.income!)),totalCents(sales.map(s => Number(s.base))));
});

test('conservación anual 28554.58 y deltas exactos contra mes compra; meses vaciados null, no falso 0', () => {
  const before = zoomInvoiceMonthCosts(purchases,'2026'), after = zoomInvoiceMonthCosts(purchases,'2026',sales);
  const deltas = Object.fromEntries(Object.keys(after).map(month => [month,observed(after,month)-observed(before,month)]));
  assert.deepEqual(deltas,{
    '2026-01':0,'2026-02':685710,'2026-03':343516,'2026-04':267952,'2026-05':-173254,'2026-06':-1123924,
    '2026-07':0,'2026-08':0,'2026-09':530967,'2026-10':13491,'2026-11':-544458,'2026-12':0,
  });
  assert.equal(Object.values(deltas).reduce((s,n)=>s+n,0),0);
  assert.equal(totalCents(sources(after).map(s => s.amount)),2855458);
  assert.equal(totalCents(sources(before).map(s => s.amount)),2855458);
  assert.equal(sources(after).length,11); assert.equal(new Set(sources(after).map(s => s.sourceId)).size,11);
  assert.equal(flatten(after).flatMap(r=>r.purchases).length,11);
  for (const month of ['2026-01','2026-06','2026-07','2026-08','2026-11','2026-12']) {
    assert.equal(after[month].cost,null); assert.equal(after[month].complete,false);
  }
  assert.equal(after['2026-05'].cost,3996.45); assert.equal(after['2026-09'].cost,5587.94);
});

test('BME pendiente sin importe inventado; futura compra diciembre con cliente exacto va octubre', () => {
  const baseline = allocateZoomInvoiceMonthCosts(purchases,'2026',sales), pending = saleRow(baseline,'ZOOM26/9');
  assert.equal(pending.cost,null); assert.equal(pending.margin,null); assert.equal(pending.status,'PENDIENTE');
  assert.deepEqual(pending.alerts,['ZOOM_SALE_COST_PENDING']);
  for (const hint of ['BME','INSTITUTO BME, SLU','Cliente: BME']) {
    // 123.45 is explicitly a SYNTHETIC test invoice, not an amount asserted for BME.
    const future = purchaseRow({customer_hints:[hint]});
    const result = allocateZoomInvoiceMonthCosts([...purchases,future],'2026',sales), row = saleRow(result,'ZOOM26/9');
    assert.equal(row.cost,123.45); assert.equal(row.margin,2532.52); assert.deepEqual(row.originalMonths,['2026-12']);
    assert.equal(row.destinationMonth,'2026-10'); assert.equal(row.matchStatus,'MATCHED_EXACT_CUSTOMER');
    assert.equal(row.purchases[0].originalMonth,'2026-12'); assert.equal(row.purchases[0].destinationMonth,'2026-10');
    assert.equal(result['2026-12'].cost,null); assert.equal(observed(result,'2026-10')-observed(baseline,'2026-10'),12345);
    assert.equal(totalCents(sources(result).map(s => s.amount)),2855458+12345);
  }
});

test('Rooms /569 y Sitges /297 siguen mes compra con alerta; Semiconductores no obtiene coste ajeno', () => {
  const result = allocateZoomInvoiceMonthCosts(purchases,'2026',sales);
  const sitges = flatten(result).find(r => r.purchases.some(p => p.number === '2026/297'))!;
  const rooms = flatten(result).find(r => r.purchases.some(p => p.number === '2026/569'))!;
  assert.equal(sitges.sale,null); assert.equal(sitges.destinationMonth,'2026-05'); assert.equal(sitges.cost,404.73);
  assert.ok(sitges.alerts.includes('ZOOM_SITGES_NO_SALE'));
  assert.equal(rooms.sale,null); assert.equal(rooms.destinationMonth,'2026-09'); assert.equal(rooms.cost,278.27);
  assert.ok(rooms.alerts.includes('ZOOM_ROOMS_EXPANSION_NO_SALE'));
  assert.equal(saleRow(result,'ZOOM26/4').cost,5324.26);
  const semi = saleRow(result,'ZOOM26/5'); assert.equal(semi.cost,null); assert.equal(semi.margin,null); assert.equal(semi.status,'PENDIENTE');
  assert.equal(result['2026-04'].complete,false,'Criteria cannot close missing Semiconductores');
  assert.equal(result['2026-10'].complete,false,'Confucio cannot close missing BME');
});

test('futuras: nombre archivo entero y campos Cliente/Referencia exactos; nunca fuzzy, importe ni período', () => {
  const variants: Partial<ZoomPurchaseRow>[] = [
    {original_filename:'WEST TELCO EUROPA FRA. 2026_900 BME.pdf'},
    {original_filename:'BME.pdf'},
    {lines:[{Cliente:'INSTITUTO BME, SLU',descripcion:'annual service with no licence/account/period'}]},
    {lines:[{Referencia:'BME'}]},
    {customer_hints:['BME'],state:'PENDIENTE_REVISION'},
  ];
  for (const patch of variants) assert.equal(saleRow(allocateZoomInvoiceMonthCosts([purchaseRow(patch)],'2026',sales),'ZOOM26/9').cost,123.45);
  for (const patch of [
    {customer_hints:['INSTITUTO BME SLU RENOVACION']}, {original_filename:'WEST TELCO FRA. 2026_900 REFERENTE A BME Y OTROS.pdf'},
    {lines:[{descripcion:'Cliente: BME'}]}, {base:'2655.97'},
  ]) {
    const result = allocateZoomInvoiceMonthCosts([purchaseRow(patch)],'2026',sales);
    assert.equal(saleRow(result,'ZOOM26/9').cost,null); assert.equal(result['2026-12'].sources.length,1);
  }
  const otherSale = {...sales[0],id:'factura:9000',nativeId:9000,number:'ZOOM26/90',clientName:'CLIENTE NUEVO EXACTO SL'};
  const exact = allocateZoomInvoiceMonthCosts([purchaseRow({customer_hints:['CLIENTE NUEVO EXACTO SL']})],'2026',[otherSale]);
  assert.equal(saleRow(exact,'ZOOM26/90').cost,123.45,'a new exact legal name needs no guessed alias');
});

test('varias ventas/renovaciones o clientes → pendiente mes compra; mapa explícito resuelve renovación', () => {
  const renewal = {...sales[8],id:'factura:100001',nativeId:100001,number:'ZOOM26/11',date:'2026-12-05'};
  const output = allocateZoomInvoiceMonthCosts([purchaseRow({customer_hints:['BME']})],'2026',[...sales,renewal]);
  const pending = output['2026-12'].customerAllocations.find(r => !r.sale)!;
  assert.equal(pending.destinationMonth,'2026-12'); assert.equal(pending.sale,null); assert.ok(pending.alerts.includes('ZOOM_AMBIGUOUS_RENEWAL_SALES'));
  assert.equal(saleRow(output,'ZOOM26/9').cost,null); assert.equal(saleRow(output,'ZOOM26/11').cost,null);
  const ambiguous = allocateZoomInvoiceMonthCosts([purchaseRow({customer_hints:['BME','SUARA']})],'2026',sales);
  assert.ok(ambiguous['2026-12'].alerts.includes('ZOOM_AMBIGUOUS_CUSTOMER'));
  const extraSuara = {...sales[1],id:'factura:100002',nativeId:100002,number:'ZOOM26/12',date:'2026-12-06'};
  const explicit = allocateZoomInvoiceMonthCosts(purchases,'2026',[...sales,extraSuara]);
  assert.equal(saleRow(explicit,'ZOOM26/2').cost,4968); assert.equal(saleRow(explicit,'ZOOM26/12').cost,null);
});

test('rechaza IDs/facturas duplicados y espejos repetidos; líneas nativas/OCR nunca son otras compras', () => {
  assert.throws(()=>allocateZoomInvoiceMonthCosts([purchases[0],purchases[0]],'2026',sales),/DUPLICATE_NATIVE_INVOICE/);
  assert.throws(()=>allocateZoomInvoiceMonthCosts([purchases[0],{...purchases[0],id:'other',provider:'WESTELCO'}],'2026',sales),/DUPLICATE_NATIVE_INVOICE/);
  assert.throws(()=>zoomInvoiceMonthCosts([{id:'z'},{id:'z'}] as ZoomPurchaseRow[],'2026'),/DUPLICATE_NATIVE_INVOICE/);
  for (const patch of [{id:'different',nativeId:716},{id:'different',nativeId:123,number:'ZOOM26/1'}]) {
    assert.throws(()=>allocateZoomInvoiceMonthCosts(purchases,'2026',[...sales,{...sales[0],...patch}]),/DUPLICATE_NATIVE_SALE/);
  }
  const withLines = purchases.map(p=>({...p,lines:[{Cliente:'BME',importeNeto:p.base},{Cliente:'BME',importeNeto:p.base}]}));
  assert.equal(totalCents(sources(allocateZoomInvoiceMonthCosts(withLines,'2026',sales)).map(s=>s.amount)),2855458);
});

test('no factura, importe ausente/inválido, conflicto, no West Telco o venta no nativa no generan falso cero', () => {
  const empty = allocateZoomInvoiceMonthCosts([],'2026',sales);
  for (const month of Object.values(empty)) {assert.equal(month.cost,null);assert.equal(month.knownCost,0);assert.equal(month.complete,false);}
  for (const patch of [{base:null},{base:''},{base:'NaN'},{base:'12.345'},{base:true as any},{nature:'PRESUPUESTO'},{state:'RECHAZADA'},
    {copy_of_id:'copied'},{identity_conflict:true},{external_duplicate:true},{provider:'WEST TELCO IMPOSTOR'}]) {
    const result = allocateZoomInvoiceMonthCosts([purchaseRow({...patch,customer_hints:['BME']})],'2026',sales);
    assert.equal(result['2026-12'].cost,null); assert.equal(result['2026-10'].cost,null);
    assert.equal(saleRow(result,'ZOOM26/9').margin,null);
    assert.equal(flatten(result).find(r=>!r.sale)!.matchStatus,'INVALID_PURCHASE');
  }
  for (const patch of [{nativeId:null},{identityConflict:true},{state:'BORRADOR'},{series:'OTRA'}]) {
    const result = allocateZoomInvoiceMonthCosts([purchaseRow({customer_hints:['BME']})],'2026',[{...sales[8],...patch}]);
    assert.equal(result['2026-10'].cost,null); assert.equal(result['2026-12'].cost,123.45);
  }
  assert.throws(()=>allocateZoomInvoiceMonthCosts([],'2026; DROP',sales),/YEAR_INVALID/);
});

test('calidad contable no se convierte en REAL por casado; ingreso desconocido tampoco produce margen', () => {
  const result = allocateZoomInvoiceMonthCosts(purchases,'2026',sales);
  assert.equal(saleRow(result,'ZOOM26/2').status,'ESTIMADO');
  assert.equal(result['2026-02'].cost,10831.5); assert.equal(result['2026-02'].knownCost,5863.5); assert.equal(result['2026-02'].complete,false);
  const unknown = allocateZoomInvoiceMonthCosts([purchaseRow({customer_hints:['BME']})],'2026',[{...sales[8],base:null}]);
  assert.equal(saleRow(unknown,'ZOOM26/9').cost,123.45); assert.equal(saleRow(unknown,'ZOOM26/9').margin,null); assert.equal(unknown['2026-10'].complete,false);
  const credit = allocateZoomInvoiceMonthCosts([purchaseRow({base:'-12.34',customer_hints:['BME']})],'2026',sales);
  assert.equal(saleRow(credit,'ZOOM26/9').cost,-12.34); assert.equal(totalCents(sources(credit).map(s=>s.amount)),-1234);
});

test('privacidad: sólo cliente acreditado, facturas e importes; no filename, hints, descripciones ni raw OCR', () => {
  const privatePurchase = {...purchaseRow({customer_hints:['BME','PRIVATE-EMAIL@example.invalid'],original_filename:'SECRET-CREDENTIAL.pdf',
    lines:[{Cliente:'BME',descripcion:'PRIVATE-RAW-OCR',password:'SECRET-CREDENTIAL'}]}),datos_ocr_raw:'PRIVATE-RAW-OCR',email:'PRIVATE-EMAIL@example.invalid'};
  const text = JSON.stringify(allocateZoomInvoiceMonthCosts([privatePurchase],'2026',sales));
  assert.doesNotMatch(text,/PRIVATE-|SECRET-CREDENTIAL|datos_ocr_raw|original_filename|customer_hints|descripcion|password|@/);
});

test('lector opcional compatible, paginado, SQL de identidad mínimo y cierre del censo', async () => {
  const calls: {sql:string;args:unknown[]|undefined}[] = [];
  const query = async (sql:string,args?:unknown[]) => {calls.push({sql,args});return purchases;};
  const legacy = await readZoomInvoiceMonthCosts(query,'2026');
  assert.equal(legacy['2026-06'].cost,11239.24); assert.equal(legacy['2026-10'].cost,null);
  const output = await readZoomInvoiceMonthCosts(query,'2026',sales);
  assert.equal(output['2026-06'].cost,null); assert.equal(output['2026-02'].cost,10831.5);
  assert.doesNotMatch(calls[0].sql,/datos_ocr_raw|lineas_detalle|customer_hints|original_filename/);
  assert.deepEqual(Object.keys(legacy['2026-02']).sort(),['complete','cost','knownCost','sources']);
  assert.match(calls[1].sql,/customer_hints/); assert.match(calls[1].sql,/original_filename/);
  assert.match(calls[1].sql,/LIMIT 100/); assert.match(calls[1].sql,/LIMIT 500 OFFSET 0/);
  assert.doesNotMatch(calls[1].sql,/SELECT \*|AS datos_ocr_raw|SELECT datos_ocr_raw/i);
  assert.deepEqual(calls[0].args,['2026-01-01','2027-01-01']);
  const firstPage = Array.from({length:500},(_,i)=>purchaseRow({id:`page${i}`,number:`2026/${1000+i}`,base:'1',customer_hints:['BME']}));
  const offsets:string[] = [];
  const paged = await readZoomInvoiceMonthCosts(async sql=>{offsets.push(sql.match(/OFFSET \d+$/)![0]);return offsets.length===1 ? firstPage : [];},'2026',sales);
  assert.deepEqual(offsets,['OFFSET 0','OFFSET 500']); assert.equal(paged['2026-10'].cost,500); assert.equal(paged['2026-10'].sources.length,500);
  await assert.rejects(readZoomInvoiceMonthCosts(async()=>{throw Error('must not query');},'not-year',sales),/YEAR_INVALID/);
});

test('SQL real SOLO socket PostgreSQL LOCAL railway, READ ONLY: censo 11 y conservación 28554.58', {skip:!process.argv.includes('--local-db')}, async () => {
  const output = await readZoomInvoiceMonthCosts(async (sql,args) => {
    assert.deepEqual(args,['2026-01-01','2027-01-01']);
    const rendered = sql.replace(/\$1\b/g,"'2026-01-01'").replace(/\$2\b/g,"'2027-01-01'");
    const command = `BEGIN READ ONLY; SELECT coalesce(json_agg(q),'[]'::json) FROM (${rendered}) q LIMIT 1; ROLLBACK;`;
    const response = execFileSync('sudo',['-u','postgres','psql','-X','-P','pager=off','-d','railway','-Atq','-v','ON_ERROR_STOP=1','-c',command],{encoding:'utf8'});
    return JSON.parse(response.trim());
  },'2026',sales);
  assert.equal(sources(output).length,11); assert.equal(totalCents(sources(output).map(s=>s.amount)),2855458);
  for (const [number,cost] of [['ZOOM26/1',3974.4],['ZOOM26/2',4968],['ZOOM26/3',1889.1],['ZOOM26/4',5324.26],['ZOOM26/6',2679.52],
    ['ZOOM26/7',3591.72],['ZOOM26/8',5309.67],['ZOOM26/10',134.91]] as const) assert.equal(saleRow(output,number).cost,cost);
  assert.doesNotMatch(JSON.stringify(output),/original_filename|customer_hints|datos_ocr_raw|@/);
});

test('SQL de identidad Zoom respeta léxico raw vigente: basename con chr(92), sin backslash ni escrituras', async () => {
  let captured = '';
  await readZoomInvoiceMonthCosts(async (sql,args) => {
    captured = sql;
    assert.deepEqual(args,['2026-01-01','2027-01-01']);
    assert.equal(sql.includes('\\'),false,'la guarda SQL rechaza backslash incluso dentro de literales');
    assert.match(sql,/regexp_replace\(replace\(coalesce\(nullif\(archivo_onedrive/);
    assert.match(sql,/chr\(92\)/);
    assert.doesNotMatch(sql,/\b(?:INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE)\b/i);
    return [];
  },'2026',sales);
  assert.ok(captured.includes('AS original_filename'));
});
