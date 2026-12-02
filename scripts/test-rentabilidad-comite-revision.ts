import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateImputaciones, canonicalImputacionesConfig, imputacionesLinesFromReport, type ImputacionesLine } from '../lib/rentabilidad/imputaciones';
import { buildConsolidatedPersonal } from '../lib/rentabilidad/consolidado-personal';
import { calculateReport } from '../lib/rentabilidad/report';

// Datos exclusivamente ficticios: no BD, HTTP, credenciales ni sesiones.
const config = canonicalImputacionesConfig({ effectiveFrom: '2026-01', revenueWeight: 50, contractsWeight: 50, scope: { telecomIO: true, internetDraxton: true }, people: [{ employeeId: 'FIXTURE', classification: 'CLIENTES', clientsPercentage: 100, monthlyCostCents: null }] });
const costs = [{ employeeId: 'FIXTURE', monthlyCostCents: '1000', costSource: 'AREA5' as const, percentageDraxton: 0 }];
const line = (clientCode: string, block: 'ioTelecom' | 'draxtonGroup', incomeCents: string, contractCount: number): ImputacionesLine => ({ key: `${clientCode}-${block}`, clientCode, block, incomeCents, contributionCents: incomeCents, contractCount, contractsKnown: true });

test('50/50 reparte por facturación y contratos: Internet Draxton recibe sólo su parte', () => {
  const p = calculateImputaciones(config, '2026-10', costs, [line('IO', 'ioTelecom', '10000', 3), line('DRX', 'draxtonGroup', '5000', 1)]);
  assert.deepEqual(p.blockPools, { ioTelecomCents: '708', draxtonGroupCents: '292' });
  assert.equal(BigInt(p.blockPools!.ioTelecomCents!) + BigInt(p.blockPools!.draxtonGroupCents!), BigInt(p.totals.poolCents!));
  assert.equal(p.clients.find(c => c.clientCode === 'DRX')!.allocatedCents, '292');
});

test('cliente mixto conserva imputación única y divide bloques con los mismos pesos', () => {
  const p = calculateImputaciones(config, '2026-10', costs, [line('MIXTO', 'ioTelecom', '10000', 3), line('MIXTO', 'draxtonGroup', '5000', 1)]);
  assert.equal(p.clients.length, 1); assert.equal(p.clients[0].allocatedCents, '1000');
  assert.deepEqual(p.blockPools, { ioTelecomCents: '708', draxtonGroupCents: '292' });
});

test('céntimo residual de clientes se conserva al agregar bloques, sin redondear dos veces', () => {
  const p = calculateImputaciones(config, '2026-10', [{ ...costs[0], monthlyCostCents: '1001' }], [line('A', 'ioTelecom', '100', 1), line('B', 'draxtonGroup', '100', 1), line('C', 'draxtonGroup', '100', 1)]);
  const io = p.clients.filter(c => c.clientCode === 'A').reduce((s,c) => s + BigInt(c.allocatedCents!), BigInt(0));
  const drx = p.clients.filter(c => c.clientCode !== 'A').reduce((s,c) => s + BigInt(c.allocatedCents!), BigInt(0));
  assert.equal(p.blockPools!.ioTelecomCents, io.toString()); assert.equal(p.blockPools!.draxtonGroupCents, drx.toString());
  assert.equal(io + drx, BigInt(1001));
});

test('pesos vigentes distintos de 50/50 no se hardcodean y siguen sumando100', () => {
  const c = { ...config, revenueWeight: 100, contractsWeight: 0 };
  const p = calculateImputaciones(c, '2026-10', costs, [line('IO','ioTelecom','10000',3), line('DRX','draxtonGroup','5000',1)]);
  assert.deepEqual(p.blockPools, { ioTelecomCents: '667', draxtonGroupCents: '333' });
});

test('sin bases acreditadas conserva bolsa conocida pero no inventa reparto cero', () => {
  const p = calculateImputaciones(config,'2026-10',costs,[{ ...line('IO','ioTelecom','10000',1), contractsKnown:false }]);
  assert.equal(p.totals.poolCents,'1000'); assert.deepEqual(p.blockPools,{ioTelecomCents:null,draxtonGroupCents:null});
});

test('extractor separa Internet del cliente mixto y excluye externalización y contratos de baja', () => {
  const row = (contractCode: string, product: string, income: number) => ({ contractCode,clientCode:'MIXTO',product,description:product==='Draxton telecomunicaciones'?'Internet fibra':product,income,cost:0 });
  const rows=[row('IO','Aire Networks',100),row('DRX','Draxton telecomunicaciones',50),row('IT','Servicios IT',999)];
  const contracts=rows.map(r=>({...r,endDate:null,active:true}));
  const extracted=imputacionesLinesFromReport({contracts:rows},config,contracts);
  assert.equal(extracted.length,2);assert.equal(extracted.find(l=>l.block==='ioTelecom')!.incomeCents,'10000');
  assert.equal(extracted.find(l=>l.block==='draxtonGroup')!.incomeCents,'5000');
  assert.equal(extracted.reduce((s,l)=>s+l.contractCount,0),2);
  contracts[1].endDate='2026-09-01' as any;
  assert.equal(imputacionesLinesFromReport({contracts:rows},config,contracts).find(l=>l.block==='draxtonGroup')!.contractCount,0);
});

test('cliente mixto conserva neto, contribución e imputación histórica con céntimos positivos y negativos', () => {
  for (const sign of [1,-1]) {
    const rows=[{contractCode:'IO',clientCode:'M',product:'Aire Networks',rawIncome:sign*100.004,rawCost:0},
      {contractCode:'DRX',clientCode:'M',product:'Draxton telecomunicaciones',description:'Internet fibra',rawIncome:sign*50.004,rawCost:0},
      {contractCode:'B',clientCode:'B',product:'Aire Networks',rawIncome:100,rawCost:0}];
    const contracts=rows.map(r=>({...r,endDate:null,active:true}));
    const split=imputacionesLinesFromReport({contracts:rows},config,contracts);
    const canonical=imputacionesLinesFromReport({contracts:rows.map(r=>({...r,product:'Aire Networks'}))},config,contracts.map(r=>({...r,product:'Aire Networks'})));
    for(const field of ['incomeCents','contributionCents'] as const) assert.equal(split.filter(l=>l.clientCode==='M').reduce((s,l)=>s+BigInt(l[field]!),BigInt(0)),BigInt(sign*15001));
    const p=calculateImputaciones(config,'2026-10',costs,split), before=calculateImputaciones(config,'2026-10',costs,canonical);
    assert.deepEqual(p.clients,before.clients);assert.deepEqual(p.totals,before.totals);
    assert.equal(BigInt(p.blockPools!.ioTelecomCents!)+BigInt(p.blockPools!.draxtonGroupCents!),BigInt(p.totals.poolCents!));
  }
});

test('cuotas trimestrales fraccionarias no cambian el reparto por cliente al añadir bloques', () => {
  const rows=[{contractCode:'IO',clientCode:'M',product:'Aire Networks',rawIncome:100/3,rawCost:10/3},
    {contractCode:'DRX',clientCode:'M',product:'Draxton telecomunicaciones',description:'Internet fibra',rawIncome:100/3,rawCost:10/3},
    {contractCode:'B',clientCode:'B',product:'Aire Networks',rawIncome:100/3,rawCost:10/3}];
  const contracts=rows.map(r=>({...r,endDate:null,active:true}));
  const split=imputacionesLinesFromReport({contracts:rows},config,contracts);
  const canonical=imputacionesLinesFromReport({contracts:rows.map(r=>({...r,product:'Aire Networks'}))},config,contracts.map(r=>({...r,product:'Aire Networks'})));
  const highPool=[{...costs[0],monthlyCostCents:'1000000'}];
  const p=calculateImputaciones(config,'2026-10',highPool,split), before=calculateImputaciones(config,'2026-10',highPool,canonical);
  assert.equal(p.totals.incomeCents,'10000');assert.equal(p.totals.contributionCents,'9000');
  assert.deepEqual(p.clients,before.clients);assert.deepEqual(p.totals,before.totals);
  assert.equal(BigInt(p.blockPools!.ioTelecomCents!)+BigInt(p.blockPools!.draxtonGroupCents!),BigInt(1000000));
});

test('ámbito explícito scope de Internet Draxton prevalece y acompaña al contador de contratos', () => {
  const row={contractCode:'DRX',clientCode:'M',product:'Aire Networks',scope:'INTERNET_DRAXTON_EUROPA',rawIncome:100,rawCost:0};
  const lines=imputacionesLinesFromReport({contracts:[row]},config,[{contractCode:'DRX',clientCode:'M',product:'Aire Networks',endDate:null,active:true}]);
  assert.equal(lines.length,1);assert.equal(lines[0].block,'draxtonGroup');assert.equal(lines[0].contractCount,1);
});

test('bajas, inactivos y altas futuras sin factura no crean clientes fantasma con ingreso null', () => {
  const observed={contractCode:'IO',clientCode:'IO',product:'Aire Networks',income:100,cost:0};
  const contracts=[{...observed,endDate:null,active:true,startDate:'2026-01-01'},
    {...observed,contractCode:'BAJA',clientCode:'OLD',endDate:'2026-09-01',active:true},
    {...observed,contractCode:'INACTIVO',clientCode:'INACTIVE',endDate:null,active:false},
    {...observed,contractCode:'FUTURO',clientCode:'FUTURE',endDate:null,active:true,startDate:'2026-12-01'}];
  const lines=imputacionesLinesFromReport({month:'2026-10',contracts:[observed]},config,contracts);
  assert.equal(lines.length,1);assert.equal(lines[0].contractCount,1);assert.equal(lines[0].incomeCents,'10000');
  const p=calculateImputaciones(config,'2026-10',costs,lines);
  assert.deepEqual(p.blockPools,{ioTelecomCents:'1000',draxtonGroupCents:'0'});
});

test('rawIncome null explícito no usa ingreso mostrado como base de pesos', () => {
  const row={contractCode:'IO',clientCode:'IO',product:'Aire Networks',rawIncome:null,income:100,cost:0,endDate:null,active:true};
  const lines=imputacionesLinesFromReport({contracts:[row]},config,[row]);
  assert.equal(lines[0].incomeCents,null);
  assert.deepEqual(calculateImputaciones(config,'2026-10',costs,lines).blockPools,{ioTelecomCents:null,draxtonGroupCents:null});
});

test('peso cero no exige acreditar el eje desactivado al agrupar bloques', () => {
  const revenueOnly=calculateImputaciones({...config,revenueWeight:100,contractsWeight:0},'2026-10',costs,[{...line('IO','ioTelecom','10000',0),contractsKnown:false}]);
  assert.deepEqual(revenueOnly.blockPools,{ioTelecomCents:'1000',draxtonGroupCents:'0'});
  const contractsOnly=calculateImputaciones({...config,revenueWeight:0,contractsWeight:100},'2026-10',costs,[{...line('IO','ioTelecom','0',1),incomeCents:null}]);
  assert.deepEqual(contractsOnly.blockPools,{ioTelecomCents:'1000',draxtonGroupCents:'0'});
});

function extra() { return { imputacionesByMonth:{'2026-10':{config,costs,fingerprint:'fixture'},'2026-11':{config,costs,fingerprint:'fixture'}}, draxtonCostsByMonth:{'2026-10':{externalCost:40,state:'ESTIMADO',basis:[],sourceHash:'fixture'},'2026-11':{externalCost:40,state:'ESTIMADO',basis:[],sourceHash:'fixture'}} }; }
function input(baseAmount=0, sourceMonth='2026-11') { return { contracts:[{contractCode:'IO',clientCode:'IO',clientName:'IO ficticio',product:'Servicios IO sin coste de proveedor',provider:'IO',tariff:'SERVICIO GENERAL',startDate:'2026-01-01',endDate:null,active:true,price:100,periodMonths:1},{contractCode:'DRX',clientCode:'DRX',clientName:'DRAXTON ficticio',product:'Servicios IT',provider:'IO',tariff:'MANTENIMIENTO INFORMÁTICO GENERAL',startDate:'2026-01-01',endDate:null,active:true,price:99999,periodMonths:1}],lines:[{contractCode:'IO',clientCode:'IO',date:'2026-11-01',month:'2026-11',concept:'Cuota',baseAmount:100},{contractCode:'DRX',clientCode:'DRX',date:'2026-10-30',month:sourceMonth,concept:'Cuota',baseAmount}],costs:[],rules:[],references:[],decisions:[] }; }

test('noviembre sin facturación Draxton queda abierto, no añade cuota ni publica pérdida', () => {
  const data=input(); data.lines=data.lines.filter(l=>l.contractCode!=='DRX');
  const r=calculateReport(data,'2026-11','real',extra());
  for(const m of [r.summary.consolidated,r.summary.draxtonGroup,r.consolidated.ytd,r.consolidated.annual]) {
    assert.equal(m.billingPending,true);assert.equal(m.billingMessage,'Mes abierto: falta facturación de Draxton');
    for(const key of ['margin','marginPct','provisionalMargin','provisionalMarginPct','afterPersonal','afterPersonalProvisional','afterPersonalMarginPct','afterPersonalProvisionalMarginPct']) assert.equal(m[key],null,key);
  }
  assert.equal(r.summary.consolidated.income,100);assert.equal(r.summary.draxtonGroup.income,0);
  assert.equal(r.summary.draxtonGroup.knownCost,40);assert.equal(r.summary.consolidated.personalPool,10);
  assert.equal(r.summary.ioTelecom.personalPool,null);assert.equal(r.summary.draxtonGroup.personalPool,null);
});

test('documento cero o abono no se confunde con ausencia y conserva pérdida acreditada', () => {
  for(const amount of [0,-5]) {
    const r=calculateReport(input(amount),'2026-11','real',extra());
    assert.equal(r.summary.draxtonGroup.billingPending,false);assert.equal(r.summary.draxtonGroup.income,amount);
    assert.equal(r.summary.draxtonGroup.provisionalMargin,amount-40);
    assert.equal(r.summary.consolidated.income,100+amount);
  }
});

test('fecha emisión octubre con mesServicio noviembre mantiene ingreso en devengo noviembre', () => {
  const data=input(50);delete (data.lines[1] as any).month;(data.lines[1] as any).mesServicio='2026-11';
  const r=calculateReport(data,'2026-11','real',extra());
  assert.equal(r.summary.draxtonGroup.income,50);assert.equal(r.summary.draxtonGroup.billingPending,false);
  assert.equal(r.consolidated.byMonth['2026-10'].income,0);assert.equal(r.consolidated.byMonth['2026-10'].billingPending,true);
});

test('periodo de tres meses acredita cobertura de noviembre sin mover ni duplicar documentos', () => {
  const data=input(90,'2026-10');(data.lines[1] as any).periodicityMonths=3;
  const r=calculateReport(data,'2026-11','real',extra());
  assert.equal(r.summary.draxtonGroup.income,30);assert.equal(r.summary.draxtonGroup.billingPending,false);
});

test('reparto de bloques ausente o inconsistente no resta toda la bolsa ni inventa ceros por fila', () => {
  const metric={product:'Servicios IO sin coste de proveedor',income:100,cost:0,pending:false};
  for(const blocks of [undefined,{ioTelecomCents:'999',draxtonGroupCents:'2'}]) {
    const r=buildConsolidatedPersonal({period:'2026-10',mode:'real',monthly:[{month:'2026-10',products:[metric],imputaciones:{totals:{poolCents:'1000'},blockPools:blocks}}]},extra())!;
    assert.equal(r.month.personalPool,10);assert.equal(r.ioTelecom.personalPool,null);assert.equal(r.draxtonGroup.personalPool,null);
    assert.equal(r.ioTelecom.afterPersonal,null);assert.equal(r.draxtonGroup.afterPersonal,null);
  }
});
