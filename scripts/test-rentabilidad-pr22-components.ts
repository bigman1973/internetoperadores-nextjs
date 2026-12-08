import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { allocate, imputeInvoices } from '../lib/rentabilidad/engine';
import { calculateReport, economicSourceHash } from '../lib/rentabilidad/report';
import { sourceHash } from '../lib/rentabilidad/types';
import { NETWORK_COMPONENTS, canonicalRedComponentesConfig, defaultRedComponentesConfig, effectiveRedComponentesConfig, redComponentesConfigSchema, redComponentesTariff, redComponent, allocateRedComponent, applyRedComponentesToReport, redDirectCandidates, redOperatorLineIdentity } from '../lib/rentabilidad/red-componentes';
const config = () => defaultRedComponentesConfig();
const candidate = (key: string, tariff: string, active = true) => ({ key, contractCode: key, clientCode: key, clientName: `Cliente ${key}`, tariff, active, product: 'Red propia', startDate: '2026-01-01', income: 100, rawIncome: 100, cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, margin: 100, costSources: [] as any[] });
const cost = (provider: string, amount = 100, extra: any = {}) => ({ source: `synthetic:${provider}`, sourceId: 'fixture', provider, amount, status: 'REAL', payer: 'IO', allocation: 'MB', ...extra });
const sum = (rows: Array<{amount:number}>) => rows.reduce((s, r) => s + Math.round(r.amount * 100), 0);
function fixture(sources: any[], contracts = [candidate('1', 'PERDIU 1'), candidate('2', 'TRENCALOS 12')]): any {
  return { period: '2026-10', mode: 'real', products: [{ product: 'Red propia', income: 200, rawIncome: 200, cost: sources.filter(s => s.status === 'REAL').reduce((t, s) => t + s.amount, 0), estimatedCost: sources.filter(s => s.status !== 'REAL').reduce((t, s) => t + s.amount, 0), unallocatedCost: 0, unallocatedEstimatedCost: 0, sources }], contracts, clients: contracts.map(c => ({ clientCode: c.clientCode, income: 100, rawIncome: 100, cost: c.cost, rawCost: c.rawCost, estimatedCost: c.estimatedCost, rawEstimatedCost: c.rawEstimatedCost, margin: 100-c.cost, contracts: [c] })), summary: { month: { income: 200, cost: 130, margin: 70 }, ytd: { income: 1500 } }, personal: { amount: 123 }, controls: { sourceHash: 'canonical' } };
}
function freeze<T>(v: T): T { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } return v; }
const projection = (r: any) => r.products.find((p: any) => p.product === 'Red propia').redComponentes;

test('config strict, canonical aliases and 30 documented tariffs', () => {
  const c = config(); assert.equal(c.rows.length, 30); assert.deepEqual(NETWORK_COMPONENTS, ['TEMPLUS', 'XOC', 'COGENT', 'RIPE']);
  for (const t of ['AP HOTSPOT', 'SERVICIO HOTSPOT', 'PBX', 'SERVICIOS VPN / MACROLAN', 'TERMINAL IP DECT.', 'SERVIDOR VIRTUAL', 'MANTENIMIENTO SERVIDOR/DATA', 'INTERCONEXIÓN DE OPERADOR XOC', 'POOL IP /24', 'SERVICIOS VARIOS', 'PLATAFORMA TV ONLINE', 'FIREWALL VIRTUALIZADO', 'SERVIDOR APP BBDD', 'SERVIDOR RDS', 'ROUTER CONEXIONADO CON VPS CLOUD', 'IP FIJA', 'TRENCALOS 12', 'PERDIU 6', 'VOLA HOTSPOT BÁSICO', 'SERVICIOS IO BACKUP', 'TRENCALOS 80', 'TRENCALOS 30', 'TRENCALOS 24', 'WIFI4EU', 'PERDIU 1', 'EXTENSIÓN IP', 'VOLIBRI 10', 'PINGÜÍ DEDICADA 4', 'PERDIU 2', 'VOLIBRI COMUNITATS']) assert.ok(redComponentesTariff(c, t), t);
  assert.equal(redComponentesTariff(c, 'RDS')?.tariff, 'SERVIDORRDS');
  assert.equal(redComponentesTariff(c, 'APP BBDD')?.templusWeight, 5);
  assert.equal(redComponentesTariff(c, 'SERVIDOR VIRTUAL')?.templusWeight, 5);
  assert.equal(redComponentesTariff(c, 'SERVIDOR RDS')?.templusWeight, 5);
  assert.equal(redComponentesTariff(c, 'VOLIBRI 100'), null);
  assert.equal(redComponentesTariff(c, 'TERMINAL IP DECT.')?.inOwnNetwork, false);
  assert.equal(redComponentesTariff(c, 'SERVIDOR RDS')?.category, 'HOSTING');
  assert.deepEqual(canonicalRedComponentesConfig({ ...c, rows: [...c.rows].reverse() }), c);
});
test('reject duplicates including aliases, unknown keys, oversized and non-finite parameters', () => {
  const c = config();
  for (const change of [{ ...c, unexpected: true }, { ...c, effectiveFrom: '2026-13' }, { ...c, rows: [...c.rows, { ...c.rows[0], tariff: ` ${c.rows[0].tariff.toLowerCase()} ` }] }, { ...c, rows: Array.from({length:201}, (_,i)=>({...c.rows[0],tariff:`T${i}`})) }]) assert.equal(redComponentesConfigSchema.safeParse(change).success, false);
  for (const value of [-1, NaN, Infinity, 1e20, '1']) assert.equal(redComponentesConfigSchema.safeParse({ ...c, rows: [{ ...c.rows[0], mb: value }] }).success, false);
  assert.equal(redComponentesConfigSchema.safeParse({...c,rows:[{...c.rows[0],mb:0}]}).success,true);
});
test('exact component aliases, unknown suppliers and conflicts', () => {
  for (const [name, expected] of [['Templus (housing)','TEMPLUS'], ['XOC (circuitos)','XOC'], ['RIPE (IPs)','RIPE'], ['Cogent Communications España S.L.','COGENT']] as const) assert.equal(redComponent({provider:name}),expected);
  for (const name of ['DE-CIX', 'Cogent inventado', 'Templus-extra']) assert.equal(redComponent({provider:name}),null);
  assert.equal(redComponent({component:'XOC',provider:'Cogent'}),null);
});
test('independent denominators Templus weight, XOC analytical circuits, Cogent Mb, RIPE IPs', () => {
  const rows=[candidate('1','PERDIU 1'),candidate('2','TRENCALOS 12')];
  assert.deepEqual(allocateRedComponent(cost('Templus'),rows,config()),[{key:'1',amount:50},{key:'2',amount:50}]);
  assert.deepEqual(allocateRedComponent(cost('XOC'),rows,config()),[{key:'1',amount:50},{key:'2',amount:50}]);
  assert.deepEqual(allocateRedComponent(cost('Cogent',13),rows,config()),[{key:'1',amount:1},{key:'2',amount:12}]);
  assert.deepEqual(allocateRedComponent(cost('RIPE'),rows,config()),[{key:'2',amount:100}]);
});
test('zero is explicit; null/unknown eligible blocks the whole affected pool, no redistribution', () => {
  const rows=[candidate('1','IP FIJA'),candidate('2','INTERCONEXIÓN DE OPERADOR XOC')];
  assert.deepEqual(allocateRedComponent(cost('RIPE'),rows,config()),[]);
  assert.deepEqual(allocateRedComponent(cost('Templus'),rows,config()),[{key:'1',amount:100}]);
  assert.deepEqual(allocateRedComponent(cost('XOC'),rows,config()),[]);
  assert.deepEqual(allocateRedComponent(cost('Cogent'),[candidate('1','DESCONOCIDA')],config()),[]);
  assert.deepEqual(allocateRedComponent(cost('Templus'),[candidate('1','EXTENSIÓN IP')],config()),[]);
  assert.deepEqual(allocateRedComponent(cost('RIPE'),[candidate('1','PERDIU 1')],config()),[]);
});
test('v2 zero IPs for Interconexion XOC assigns every RIPE cent only to validated IPs', () => {
  const v1=config(),v2=canonicalRedComponentesConfig({...v1,rows:v1.rows.map(r=>r.tariff==='INTERCONEXIONDEOPERADORXOC'?{...r,ips:0}:r)});
  const rows=[candidate('ip','IP FIJA'),candidate('pool','POOL IP /24'),candidate('trencalos','TRENCALOS 12'),candidate('pingui','PINGÜÍ DEDICADA 4'),candidate('xoc','INTERCONEXIÓN DE OPERADOR XOC'),candidate('perdiu','PERDIU 1')];
  assert.equal(redComponentesTariff(v1,'INTERCONEXIÓN DE OPERADOR XOC')?.ips,null);
  assert.equal(redComponentesTariff(v2,'INTERCONEXIÓN DE OPERADOR XOC')?.ips,0);
  const actual=allocateRedComponent(cost('RIPE',150.15,{status:'ESTIMADO'}),rows,v2);
  assert.deepEqual(actual,allocate(150.15,[{key:'ip',weight:1},{key:'pool',weight:256},{key:'trencalos',weight:1},{key:'pingui',weight:1}]));
  assert.equal(sum(actual),15015);assert.ok(actual.every(r=>!['xoc','perdiu'].includes(r.key)));
});
test('v2 supersedes v1 from January without mutating the earlier unknown IPs', () => {
  const v1=config(),v2=canonicalRedComponentesConfig({...v1,rows:v1.rows.map(r=>r.tariff==='INTERCONEXIONDEOPERADORXOC'?{...r,ips:0}:r)});
  const refs=[{kind:'network_components_config',version:1,config:v1},{kind:'network_components_config',version:2,config:v2}];
  for(const month of ['2026-01','2026-09','2026-11'])assert.deepEqual(effectiveRedComponentesConfig(refs,month),v2);
  assert.equal(redComponentesTariff(v1,'INTERCONEXIÓN DE OPERADOR XOC')?.ips,null);
});
test('v2 leaves unvalidated historical tariffs and their affected pools explicitly unknown', () => {
  const v1=config(),v2=canonicalRedComponentesConfig({...v1,rows:v1.rows.map(r=>r.tariff==='INTERCONEXIONDEOPERADORXOC'?{...r,ips:0}:r)});
  for(const tariff of ['PACK HOSTING BASICO -CLIENTES-','POOL IP /29','VOLIBRI 20']){
    assert.equal(redComponentesTariff(v2,tariff),null);
    assert.deepEqual(allocateRedComponent(cost('RIPE',150.15),[candidate('known','IP FIJA'),candidate('unknown',tariff)],v2),[]);
  }
});
test('active only, exact cents/negative signs and same allocator legacy tie convention', () => {
  const rows=[candidate('b','PERDIU 1'),candidate('a','PERDIU 1'),candidate('c','PERDIU 1',false)];
  for (const amount of [0,0.01,1.005,-1.005,100.01,-100.01,999999.99]) {
    const actual=allocateRedComponent(cost('Templus',amount),rows,config());
    assert.deepEqual(actual,allocate(amount,[{key:'a',weight:1},{key:'b',weight:1}]));
    assert.equal(sum(actual),sum(allocate(amount,[{key:'a',weight:1}])));
  }
});
test('latest effective version monthly; future edit does not erase historical policy; volatile metadata immaterial', () => {
  const c=config(), revised={...config(),effectiveFrom:'2026-11',rows:config().rows.map(r=>({...r,templusWeight:8}))};
  const refs=[{kind:'network_components_config',key:'any',config:c,version:1},{kind:'network_components_config',config:revised,version:2}];
  assert.deepEqual(effectiveRedComponentesConfig(refs,'2026-10'),c);
  assert.deepEqual(effectiveRedComponentesConfig(refs,'2026-11'),revised);
  assert.deepEqual(effectiveRedComponentesConfig([{kind:'reference',version:1,payload:refs[0]}],'2026-01'),c);
  const retrospective={...c,effectiveFrom:'2026-02'};
  const timeline=[...refs,{kind:'network_components_config',config:retrospective,version:3}];
  assert.deepEqual(effectiveRedComponentesConfig(timeline,'2026-10'),retrospective);
  assert.deepEqual(effectiveRedComponentesConfig(timeline,'2026-11'),revised);
  const sameDate={...revised,rows:revised.rows.map(r=>({...r,templusWeight:9}))};
  assert.deepEqual(effectiveRedComponentesConfig([...timeline,{kind:'network_components_config',config:sameDate,version:4}],'2026-11'),sameDate);
  const invalid={...refs[0],config:{...c,schema:'bad'}}; assert.throws(()=>effectiveRedComponentesConfig([invalid],'2026-01'));
});
test('direct documentary identity all supplied constraints, aliases and conflicting aliases', () => {
  const row={...candidate('1','PERDIU 1'),identificadorLineaOperador:'circuito-1',description:'Norte',clientCif:'CIF-1'};
  assert.equal(redDirectCandidates({...cost('XOC'),directContract:'1',operatorIdentifier:'circuito-1',directClient:'Cliente 1',clientIdentity:'CIF-1',directSite:'Norte'},[row]).length,1);
  for (const change of [{lineId:'otro'},{clientIdentity:'otro'},{directSite:'Sur'},{directContract:'2'},{operatorLineId:'circuito-1',identificadorLineaOperador:'contradiccion'}]) assert.equal(redDirectCandidates({...cost('XOC'),directContract:'1',lineId:'circuito-1',...change},[row]).length,0);
  assert.equal(redOperatorLineIdentity({lineId:'1',operatorIdentifier:'2'}).conflict,true);
});
test('adapter pure, idempotent, preserves economics and unknown DE-CIX, updates both lists once', () => {
  const a=candidate('1','PERDIU 1'),b=candidate('2','TRENCALOS 12');
  const cogent=cost('Cogent',13),decix=cost('DE-CIX',7),templus=cost('Templus',10,{status:'ESTIMADO',payer:'Vola'});
  a.cost=20;a.rawCost=20;a.costSources=[{...cogent,amount:13},{...decix,amount:7}];a.estimatedCost=10;a.rawEstimatedCost=10;a.costSources.push(templus);
  const r=freeze(fixture([cogent,decix,templus],[a,b]));const p=applyRedComponentesToReport(r,config());
  assert.deepEqual(p.summary,r.summary);assert.deepEqual(p.personal,r.personal);assert.equal(p.products[0].cost,r.products[0].cost);assert.equal(p.products[0].income,r.products[0].income);
  assert.equal(p.contracts[0].cost,8);assert.equal(p.contracts[1].cost,12);assert.equal(p.contracts[0].estimatedCost,5);assert.equal(p.contracts[1].estimatedCost,5);
  assert.equal(p.clients[0].cost,8);assert.equal(p.clients[1].cost,12);assert.strictEqual(p.clients[0].contracts[0],p.contracts[0]);
  assert.deepEqual(p.contracts[0].costSources.find((s:any)=>s.provider==='DE-CIX'),a.costSources[1]);
  assert.equal(projection(p).real,13);assert.equal(projection(p).estimated,10);assert.equal(p.redComponentes,undefined);assert.ok(p.controls.redComponentes.ruleHash);
  assert.deepEqual(applyRedComponentesToReport(p,config()),p);
});
test('shared external source IDs remain separate by component, preserve estimated and unallocated RIPE', () => {
  const sources=['Templus (housing)','XOC (circuitos)','RIPE (IPs)','DE-CIX'].map(provider=>cost(provider,10,{source:'AUTO_LAST_KNOWN_EXTERNAL',sourceId:undefined,payer:'Vola',status:'ESTIMADO'}));
  const a=candidate('1','TRENCALOS 12'),b=candidate('2','INTERCONEXIÓN DE OPERADOR XOC');
  a.costSources=sources.map(s=>({...s,amount:10}));a.estimatedCost=40;a.rawEstimatedCost=40;
  const p=applyRedComponentesToReport(fixture(sources,[a,b]),config());
  assert.equal(projection(p).sourceParts.length,3);assert.equal(projection(p).unallocatedEstimated,10);assert.equal(p.products[0].unallocatedEstimatedCost,10);
  assert.equal(p.contracts.reduce((s:number,c:any)=>s+c.estimatedCost,0),30);assert.equal(p.products[0].estimatedCost,40);
  assert.ok(p.contracts[0].costSources.some((s:any)=>s.provider==='DE-CIX'&&s.amount===10));
});
test('adapter inactive billed contract excluded from pools, direct documentary outranks eligibility', () => {
  const rows=[candidate('1','PERDIU 1'),candidate('2','TRENCALOS 12',false)]; (rows[1] as any).endDate='2026-09-30';
  const pooled=applyRedComponentesToReport(fixture([cost('Cogent',10)],rows),config());assert.equal(pooled.contracts[0].cost,10);assert.equal(pooled.contracts[1].cost,0);
  const direct=applyRedComponentesToReport(fixture([cost('Cogent',10,{directContract:'2'})],rows),config());assert.equal(direct.contracts[0].cost,0);assert.equal(direct.contracts[1].cost,10);
  const conflict=applyRedComponentesToReport(fixture([cost('Cogent',10,{directContract:'2',lineId:'unknown'})],rows),config());assert.equal(projection(conflict).unallocatedReal,10);
});
test('PR21 base hash unchanged; effective overlay config identity ignores version/audit/future metadata', () => {
  const input:any={contracts:[],lines:[],costs:[],references:[]};const baseline=economicSourceHash(input,{});
  const policyHash=()=>sourceHash(effectiveRedComponentesConfig(input.references,'2026-10'));
  input.references=[{kind:'network_components_config',version:1,config:config(),actorId:5}];
  const effectiveHash=policyHash();assert.equal(economicSourceHash(input,{}),baseline);
  input.references[0].version=18;input.references[0].actorId=7;assert.equal(policyHash(),effectiveHash);
  input.references.push({kind:'network_components_config',version:19,config:{...config(),effectiveFrom:'2027-01'}});assert.equal(policyHash(),effectiveHash);
  input.references[0].config=canonicalRedComponentesConfig({...config(),rows:config().rows.map(r=>r.tariff==='PERDIU1'?{...r,templusWeight:2}:r)});
  assert.notEqual(policyHash(),effectiveHash);assert.equal(economicSourceHash(input,{}),baseline);
  // Production derivedSourceHash additionally commits the sealed base and history head;
  // its opt-in/config contract is exercised through the real Production overlay suite.
});
test('explicit pure overlay applies exact component policy over PR21, preserving income/pools and negative signs', () => {
  for(const sign of [1,-1]){
    const input:any={contracts:[{...candidate('1','PERDIU 1'),provider:'IO',speedMbps:1},{...candidate('2','TRENCALOS 12'),provider:'IO',speedMbps:12}],lines:[],costs:[{...cost('Templus',sign*10),product:'Red propia',month:'2026-10'}],rules:[],references:[]};
    const legacy=freeze(calculateReport(input,'2026-10')),before=JSON.stringify(legacy),overlay=applyRedComponentesToReport(legacy,config());
    assert.deepEqual(legacy.contracts.map((r:any)=>r.cost),[sign*0.77,sign*9.23]);assert.deepEqual(overlay.contracts.map((r:any)=>r.cost),[sign*5,sign*5]);
    const baseProduct=legacy.products.find((p:any)=>p.product==='Red propia'),product=overlay.products.find((p:any)=>p.product==='Red propia');
    for(const field of ['income','rawIncome','cost','rawCost','estimatedCost','rawEstimatedCost'])assert.equal(product[field],baseProduct[field]);
    assert.deepEqual(product.sources,baseProduct.sources);assert.deepEqual(overlay.summary,legacy.summary);assert.equal(overlay.summary.month.income,legacy.summary.month.income);
    assert.deepEqual(overlay.contracts.map((r:any)=>r.income),legacy.contracts.map((r:any)=>r.income));
    assert.deepEqual(projection(overlay).sourceParts[0].allocations,[{key:'1',amount:sign*5},{key:'2',amount:sign*5}]);
    assert.equal(projection(overlay).sourceParts[0].unallocated,0);
    for(const row of overlay.contracts){assert.equal(row.costSources[0].component,'TEMPLUS');assert.equal(row.costSources[0].weightBasis,'templusWeight');}
    assert.equal(JSON.stringify(legacy),before);assert.deepEqual(calculateReport(input,'2026-10').contracts,legacy.contracts);
  }
});
test('documentary circuit aliases and directLineId constrain the pure overlay; PR21 invoice mapping stays unchanged', () => {
  const rule={kind:'COSTE',provider:'XOC',product:'Red propia',allocation:'MB',period:'MONTH'};
  const inv:any={id:'synthetic-circuit',provider:'XOC',number:'synthetic',date:'2026-10-01',base:10,lineasDetalle:[{descripcion:'Circuito',identificadorLineaOperador:'linea-1',importeNeto:10}]};
  assert.equal(imputeInvoices([inv],[rule]).costs[0].lineId,null);
  const rows=[{...candidate('1','PERDIU 1'),operatorLineId:'linea-1'},{...candidate('2','TRENCALOS 12'),operatorLineId:'linea-2'}];
  for(const amount of [10,-10])for(const alias of ['identificadorLineaOperador','operatorIdentifier','directLineId']){
    // A cache-only overlay consumes documentary fields already present in its DTO;
    // it must not pretend PR21 imputeInvoices has a Stage-only third argument.
    const source=cost('XOC',amount,{[alias]:'linea-1'}),base=freeze(fixture([source],rows));
    assert.deepEqual(redOperatorLineIdentity(source),{value:'linea-1',conflict:false});assert.deepEqual(redDirectCandidates(source,rows),[rows[0]]);
    const actual=applyRedComponentesToReport(base,config());
    assert.deepEqual(actual.contracts.map((r:any)=>r.cost),[amount,0]);assert.equal(actual.contracts[0].costSources[0][alias],'linea-1');
    assert.equal(actual.contracts[0].costSources[0].weightBasis,'documentaryIdentity');assert.equal(projection(actual).unallocatedReal,0);
    assert.equal(actual.products[0].cost,amount);assert.deepEqual(actual.summary,base.summary);
    for(const patch of [{lineId:'otra'},{operatorLineIdConflict:true},{directContract:'2'}]){
      const conflicting={...source,...patch};assert.deepEqual(redDirectCandidates(conflicting,rows),[]);
      if('lineId' in patch||'operatorLineIdConflict' in patch)assert.equal(redOperatorLineIdentity(conflicting).conflict,true);
      const pending=applyRedComponentesToReport(fixture([conflicting],rows),config());
      assert.deepEqual(pending.contracts.map((r:any)=>r.cost),[0,0]);assert.equal(projection(pending).unallocatedReal,amount);assert.equal(pending.products[0].cost,amount);
    }
  }
});
test('core has no server/runtime imports',()=>{
  const text=fs.readFileSync(new URL('../lib/rentabilidad/red-componentes.ts',import.meta.url),'utf8');
  assert.doesNotMatch(text,/from ['"](?:node:|.*prisma|.*engine)|process\.env|fetch\(/);
});

const localCapture='/home/ubuntu/rentabilidad-20261124/privado/20261208-pr22-stage-source.json';
test('authorised LOCAL capture: 200 real contracts, exact provider identity and pool parity (no DB)',{skip:!fs.existsSync(localCapture)},()=>{
  const capture=JSON.parse(fs.readFileSync(localCapture,'utf8'));
  assert.equal(capture.contracts.length,200);
  const grouped=new Map<string,any>();
  for(const row of capture.contracts){
    assert.ok(redComponentesTariff(config(),row.tariff),'Every captured tariff must have an exact policy row');
    let c=grouped.get(row.clientCode);if(!c){c={clientCode:row.clientCode,contracts:[],income:0,cost:0,estimatedCost:0};grouped.set(row.clientCode,c);}
    c.contracts.push(row);c.income+=row.income;c.cost+=row.cost;c.estimatedCost+=row.estimatedCost;
  }
  const report=freeze({period:capture.period,mode:'real',products:[capture.red],contracts:capture.contracts,clients:[...grouped.values()],summary:{month:{income:capture.red.income,cost:capture.red.cost,estimatedCost:capture.red.estimatedCost}},businessBlocks:{blocks:Array.from({length:5},(_,i)=>({id:`synthetic-${i}`,income:100+i}))}});
  const projected=applyRedComponentesToReport(report,config());
  assert.strictEqual(projected.summary,report.summary);assert.strictEqual(projected.businessBlocks,report.businessBlocks);
  assert.equal(projected.products[0].income,7659.89);assert.equal(projected.products[0].cost,report.products[0].cost);assert.equal(projected.products[0].estimatedCost,report.products[0].estimatedCost);
  const target=projected.products.find((row:any)=>row.product==='Comunicaciones unificadas');assert.ok(target);assert.equal(target.income,49.86);
  assert.equal(projected.products.reduce((total:number,row:any)=>total+row.income,0),report.products[0].income);
  assert.ok(Math.abs(projected.products.reduce((total:number,row:any)=>total+row.rawIncome,0)-report.products[0].rawIncome)<1e-8);
  const adjustment=(projected as any).controls.productAdjustments;assert.equal(adjustment.length,1);assert.equal(adjustment[0].tariff,'TERMINALIPDECT');
  assert.equal(adjustment[0].fromProduct,'Red propia');assert.equal(adjustment[0].toProduct,'Comunicaciones unificadas');assert.equal(adjustment[0].income,49.86);assert.ok(Math.abs(adjustment[0].rawIncome-49.8617)<1e-8);
  const productTrace=projected.products[0].productAdjustments[0];assert.equal(productTrace.contracts,5);assert.deepEqual(productTrace.incomeDeltas.map((d:any)=>d.amount),[-49.86,49.86]);
  assert.deepEqual(projected.products[0].sources,report.products[0].sources);
  for(let i=0;i<report.clients.length;i++){assert.equal(projected.clients[i].income,report.clients[i].income);assert.equal(projected.clients[i].contracts.length,report.clients[i].contracts.length);}
  const p=projection(projected);assert.equal(p.sourceParts.length,4);assert.equal(p.config,undefined);assert.equal(p.rows,undefined);
  for(const part of p.sourceParts) assert.equal(Math.round(part.amount*100),Math.round(part.allocated*100)+Math.round(part.unallocated*100));
  const categories=new Set(['INTERNET','TELEFONÍA MÓVIL','TELEFONÍA FIJA','HOSTING','BACKUP Y CLOUD','COMUNICACIONES UNIFICADAS','EQUIPOS Y HARDWARE']);
  assert.ok(config().rows.every(r=>categories.has(r.category)));
  assert.ok(p.sourceParts.some((s:any)=>s.component==='RIPE'&&s.unallocated!==0));
  assert.equal(projected.products[0].unallocatedEstimatedCost,p.unallocatedEstimated);
  assert.deepEqual(applyRedComponentesToReport(projected,config()),projected);
  const beforeDecix=capture.contracts.flatMap((r:any)=>r.costSources??[]).filter((s:any)=>/DE.CIX/i.test(s.provider));
  const afterDecix=projected.contracts.flatMap((r:any)=>r.costSources??[]).filter((s:any)=>/DE.CIX/i.test(s.provider));
  assert.deepEqual(afterDecix,beforeDecix);
  const v2=canonicalRedComponentesConfig({...config(),rows:config().rows.map(r=>r.tariff==='INTERCONEXIONDEOPERADORXOC'?{...r,ips:0}:r)});
  const projectedV2=applyRedComponentesToReport(projected,v2),v2Parts=projection(projectedV2).sourceParts;
  assert.ok(v2Parts.every((s:any)=>s.unallocated===0));assert.equal(v2Parts.find((s:any)=>s.component==='RIPE').allocated,150.15);
  assert.strictEqual(projectedV2.summary,projected.summary);assert.strictEqual(projectedV2.businessBlocks,projected.businessBlocks);
  assert.equal(projectedV2.products[0].cost,projected.products[0].cost);assert.equal(projectedV2.products[0].estimatedCost,projected.products[0].estimatedCost);
  assert.deepEqual(applyRedComponentesToReport(projectedV2,v2),projectedV2);
});
