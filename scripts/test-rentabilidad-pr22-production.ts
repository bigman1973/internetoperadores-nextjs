import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {NextRequest} from 'next/server';
import {sourceHash} from '../lib/rentabilidad/types';
import {defaultRedComponentesConfig,canonicalRedComponentesConfig} from '../lib/rentabilidad/red-componentes';
import {sealDetailReport} from '../lib/rentabilidad/detail-cache';
import {DETAIL_PRODUCTION_DEPENDENCIES,FAST_PRODUCTION_HEAD_SQL} from '../lib/rentabilidad/detail-cache-production';
import {PRODUCTION_GET_GRAPH} from '../lib/rentabilidad/fast-summary';
import {redComponentesProductionConfigured,redComponentesProductionPayloadSchema,readProductionRedComponentesVersions,readProductionRedComponentesBasis,
  getProductionRedComponentesFromTransaction,simulateProductionRedComponentesFromTransaction,saveProductionRedComponentesFromTransaction} from '../lib/rentabilidad/red-componentes-production';
import {additiveSqlCheck,migrationNameValid} from './areas/check-migrations.mjs';

// SYNTHETIC ONLY. Actual application exports; closed SQL adapter, no Prisma,
// network, environment changes, credentials, database server or copied formulas.
const env={DATABASE_URL:'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/railway',VERCEL_ENV:'production',RENTABILIDAD_ENABLED:'1',RENTABILIDAD_PRODUCTION_READ_ONLY:'1',FINANCE_EXTERNAL_ACTIONS_DISABLED:'1',AREA4_OWNER_USER_ID:'3',NEXTAUTH_SECRET:'synthetic-only-pr22-secret-not-a-credential'.repeat(2)};
const month='2026-11',confirmation='GUARDAR_RED_COMPONENTES';
const execution={method:'ASSISTED_USER_INSTRUCTION',executor:'Manus',requestedAt:'2026-12-08T19:27:47+01:00'} as const;
const config=canonicalRedComponentesConfig({...defaultRedComponentesConfig(),rows:defaultRedComponentesConfig().rows.map(r=>r.tariff==='PERDIU1'?{...r,mb:900}:r)});
const provenance={sourceEnvironment:'STAGING',sourceVersion:3,sourceConfigHash:sourceHash(config),sourceRecordHash:'f'.repeat(64),requestedAt:execution.requestedAt} as const;
function fixture(){
  const state={rows:[] as any[],identity:{db:'railway',usr:'postgres',ro:'on',isolation:'repeatable read',replication:'origin'},lock:true,owner:true,missing:false,disabled:false,revision:'18',watermark:'18',badPin:false,badHash:false,headHash:'a'.repeat(64),writes:0,queries:[] as {sql:string,args:any[]}[],payloadChange:undefined as undefined|((p:any)=>any)};
  const head=()=>({revision:state.revision,id:'11111111-1111-4111-8111-111111111111',version:2,hash:state.headHash});
  const cache=()=>sealDetailReport({period:month,mode:'real',summary:{income:123},products:[{product:'Red propia',income:100,rawIncome:100,sources:[{source:'SYNTHETIC',sourceId:'synthetic',provider:'Templus',status:'ESTIMADO',amount:12.34}]}],clients:[{clientCode:'PRIVATE_SYNTHETIC',contracts:[{contractCode:'PRIVATE_CONTRACT',product:'Red propia',tariff:'PERDIU 1',active:true,income:100,rawIncome:100,cost:0,rawCost:0,estimatedCost:0,rawEstimatedCost:0,costSources:[]}]}]},
    {environment:'PRODUCTION',mode:'real',period:month,head:head(),sourcePin:'c'.repeat(64),preparedAt:'2026-12-08T18:00:00Z'});
  const q=async(sql:string,args:any[]=[])=>{
    state.queries.push({sql,args});assert.match(sql,/\bLIMIT\s+\d+\b/i,'Every query is bounded');
    if(sql.includes('current_database()'))return [{...state.identity}];
    if(sql.includes('FROM public.usuarios_admin'))return state.owner?[{id:3,nombre:'SYNTHETIC OWNER'}]:[];
    if(sql.includes('pg_try_advisory_xact_lock'))return [{locked:state.lock}];
    if(sql.includes('pg_advisory_xact_lock'))return [{locked:''}];
    if(sql.includes('pg_sequence_last_value'))return [{revision:state.watermark}];
    if(sql.includes('FROM public.rentabilidad_red_componentes_versiones'))return state.rows.slice(Number(sql.match(/OFFSET (\d+)/)?.[1]??0),Number(sql.match(/OFFSET (\d+)/)?.[1]??0)+100);
    if(sql.includes("to_regclass('public.rentabilidad_public_detail_reports')")&&sql.includes('AS installed'))return [{installed:!state.disabled}];
    if(sql.includes('to_regclass')&&sql.includes('AS installed'))return [{installed:!state.disabled}];
    if(sql.includes('count(t.oid)'))return [{count:sql.includes('JOIN pg_class')?DETAIL_PRODUCTION_DEPENDENCIES.length:1}];
    if(sql.includes('FROM rentabilidad_production_fast_revisions'))return [head()];
    if(sql.includes('FROM public.rentabilidad_public_detail_reports')){
      if(state.missing)return [];
      let payload=JSON.parse(JSON.stringify(cache()));if(state.payloadChange)payload=state.payloadChange(payload);
      return [{payload,hash:state.badHash?'d'.repeat(64):payload.reportHash,pin:state.badPin?'d'.repeat(64):payload.sourcePin}];
    }
    throw Error('UNEXPECTED_SYNTHETIC_SQL:'+sql);
  };
  const tx={$queryRawUnsafe:(sql:string,...args:any[])=>q(sql,args),$executeRawUnsafe:async(sql:string,...args:any[])=>{
    assert.match(sql,/^INSERT INTO public\.rentabilidad_red_componentes_versiones/);assert.equal(args[1],'network-components:config:v1');
    const row={id:args[0],version:args[2],hash:args[3],payload:JSON.parse(args[4]),actorId:args[5],createdAt:'2026-12-08T18:30:00Z'};
    state.rows.unshift(row);state.writes++;return 1;
  }};
  const read=()=>Object.assign(state.identity,{ro:'on',isolation:'repeatable read'});
  const write=()=>Object.assign(state.identity,{ro:'off',isolation:'serializable'});
  return {state,tx,q,head,cache,read,write};
}
async function promoted(f=fixture()){
  const s=await simulateProductionRedComponentesFromTransaction(f.tx,month,config,3,execution,provenance,env);
  f.write();const saved=await saveProductionRedComponentesFromTransaction(f.tx,month,config,s.simulationToken,confirmation,3,execution,provenance,env);
  return {f,s,saved};
}

test('Production configuration is exact, never accepts staging database under Production flags',()=>{
  assert.equal(redComponentesProductionConfigured(env),true);
  for(const patch of [{VERCEL_ENV:'preview'},{RENTABILIDAD_ENABLED:'0'},{RENTABILIDAD_PRODUCTION_READ_ONLY:'0'},{FINANCE_STAGING_SANDBOX:'1'},{FINANCE_EXTERNAL_ACTIONS_DISABLED:'0'},{AREA4_OWNER_USER_ID:'4'},
    ...['postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/io_staging_finanzas','postgresql://io_staging_finanzas:synthetic@yamanote.proxy.rlwy.net:34880/railway','postgresql://postgres:synthetic@localhost:34880/railway','postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:5432/railway'].map(DATABASE_URL=>({DATABASE_URL}))])assert.equal(redComponentesProductionConfigured({...env,...patch}),false,JSON.stringify(patch));
});
test('FromTransaction guards invalid environment, actor and readonly before touching adapter',async()=>{
  for(const patch of [{FINANCE_DEPLOYMENT_READ_ONLY:'1'},{IO_PRODUCTION_READ_ONLY:'1'},{DATABASE_URL:env.DATABASE_URL.replace('railway','io_staging_finanzas')}]){
    const f=fixture();await assert.rejects(()=>saveProductionRedComponentesFromTransaction(f.tx,month,config,'a'.repeat(64),confirmation,3,execution,provenance,{...env,...patch}));assert.equal(f.state.queries.length,0);assert.equal(f.state.writes,0);
  }
  const f=fixture();await assert.rejects(()=>getProductionRedComponentesFromTransaction(f.tx,month,4,env));assert.equal(f.state.queries.length,0);
});
test('SQL database/user/RO/isolation/replication proof and active owner cannot be faked by environment',async()=>{
  for(const patch of [{db:'io_staging_finanzas'},{usr:'io_staging_finanzas'},{ro:'off'},{isolation:'serializable'},{replication:'replica'}]){
    const f=fixture();Object.assign(f.state.identity,patch);await assert.rejects(()=>getProductionRedComponentesFromTransaction(f.tx,month,3,env),/DATABASE_IDENTITY/);assert.equal(f.state.writes,0);
  }
  const f=fixture();f.state.owner=false;await assert.rejects(()=>getProductionRedComponentesFromTransaction(f.tx,month,3,env),/SUPERADMIN/);
});
test('basis uses current head and sealed REAL detail in same q, with no source graph/annual rebuild',async()=>{
  const f=fixture();assert.doesNotThrow(()=>f.cache());
  const {detailCacheInstalled}=await import('../lib/rentabilidad/detail-cache-store');
  assert.equal(await detailCacheInstalled(f.tx,'PRODUCTION'),true);
  const b=await readProductionRedComponentesBasis(f.q,month);assert.deepEqual(b.head,f.head());assert.equal(b.reportHash,sourceHash(b.report));assert.equal(b.report.mode,'real');assert.equal(f.state.writes,0);
  assert(!f.state.queries.some(({sql})=>/rentabilidad_snapshots|FROM rentabilidad_versiones|UPDATE |DELETE |INSERT |nominas|latestannual/i.test(sql)));
  for(const change of [(s:any)=>s.missing=true,(s:any)=>s.disabled=true,(s:any)=>s.badHash=true,(s:any)=>s.badPin=true,(s:any)=>s.payloadChange=(p:any)=>({...p,head:{...p.head,revision:'6'}}),(s:any)=>s.payloadChange=(p:any)=>({...p,report:{...p.report,secret:'private'}})]){
    const f=fixture();change(f.state);await assert.rejects(()=>readProductionRedComponentesBasis(f.q,month),/SNAPSHOT_PENDING/);assert.equal(f.state.writes,0);
  }
});
test('GET head0 retains 30 defaults; promoted head1 returns actual Stage3 matrix and private-safe simulation',async()=>{
  const f=fixture(),initial=await getProductionRedComponentesFromTransaction(f.tx,month,3,env);assert.equal(initial.headVersion,0);assert.equal(initial.currentConfig.rows.length,30);assert.equal(initial.sourceStageVersion,null);assert.equal(f.state.writes,0);
  await promoted(f);f.read();const actual=await getProductionRedComponentesFromTransaction(f.tx,month,3,env);
  assert.equal(actual.headVersion,1);assert.equal(actual.sourceStageVersion,3);assert.equal(actual.environment,'PRODUCTION');assert.deepEqual(actual.currentConfig,config);assert.equal(actual.history[0].version,1);assert.equal(actual.history[0].sourceStageVersion,3);
  assert.equal(actual.simulation.totals.unallocatedCents,'0');assert.doesNotMatch(JSON.stringify(actual.simulation),/PRIVATE_SYNTHETIC|PRIVATE_CONTRACT|clientCode|contractCode/);
});
test('promotion is config-only Production1/sourceStage3, canonical hash and previousHash; exact replay inserts once',async()=>{
  const {f,s,saved}=await promoted();assert.equal(saved.version,1);assert.equal(f.state.writes,1);assert.equal(f.state.revision,'18');
  const [row]=await readProductionRedComponentesVersions(f.q);assert.equal(row.hash,sourceHash(row.payload));assert.equal(row.payload.previousHash,null);assert.deepEqual(row.payload.provenance,provenance);assert.equal(row.payload.requestHash.length,64);
  const replay=await saveProductionRedComponentesFromTransaction(f.tx,month,config,s.simulationToken,confirmation,3,execution,provenance,env);assert.equal(replay.version,1);assert.equal(f.state.writes,1);
  assert.deepEqual(f.state.queries.filter(c=>c.sql.includes('pg_try_advisory_xact_lock')).slice(0,2).map(c=>c.args[0]),['rentabilidad:production-fast-summary:revision:v1','rentabilidad:red-componentes:production:v1']);
});
test('busy financial fence conflicts immediately as first query, no identity/source/owner read or retry',async()=>{
  const f=fixture();f.write();f.state.lock=false;
  await assert.rejects(()=>saveProductionRedComponentesFromTransaction(f.tx,month,config,'a'.repeat(64),confirmation,3,execution,provenance,env),/TOKEN_CONFLICT/);
  assert.equal(f.state.queries.length,1);assert.match(f.state.queries[0].sql,/pg_try_advisory_xact_lock/);assert.equal(f.state.writes,0);
});
test('CAS binds financial revision, publication head, base report hash, own head, secret and config',async()=>{
  for(const mutate of [(f:any)=>{f.state.revision='19';f.state.watermark='19';},(f:any)=>f.state.headHash='b'.repeat(64),(f:any)=>f.state.watermark='19']){
    const f=fixture(),s=await simulateProductionRedComponentesFromTransaction(f.tx,month,config,3,execution,provenance,env);mutate(f);f.write();
    await assert.rejects(()=>saveProductionRedComponentesFromTransaction(f.tx,month,config,s.simulationToken,confirmation,3,execution,provenance,env),/TOKEN_CONFLICT/);assert.equal(f.state.writes,0);
  }
  const f=fixture(),s=await simulateProductionRedComponentesFromTransaction(f.tx,month,config,3,execution,provenance,env);f.write();
  await assert.rejects(()=>saveProductionRedComponentesFromTransaction(f.tx,month,config,s.simulationToken,confirmation,3,execution,provenance,{...env,NEXTAUTH_SECRET:'x'.repeat(64)}),/TOKEN_CONFLICT/);assert.equal(f.state.writes,0);
  await promoted(fixture());
});
test('panel followup is contiguous Production2 with previous hash, old tokens cannot authorize changed requests',async()=>{
  const {f,s}=await promoted();f.read();
  const next=canonicalRedComponentesConfig({...config,effectiveFrom:'2026-02'}),n=await simulateProductionRedComponentesFromTransaction(f.tx,month,next,3,undefined,undefined,env);f.write();
  await assert.rejects(()=>saveProductionRedComponentesFromTransaction(f.tx,month,next,s.simulationToken,confirmation,3,undefined,undefined,env),/TOKEN_CONFLICT/);
  const saved=await saveProductionRedComponentesFromTransaction(f.tx,month,next,n.simulationToken,confirmation,3,undefined,undefined,env);assert.equal(saved.version,2);
  const rows=await readProductionRedComponentesVersions(f.q);assert.equal(rows[0].payload.previousHash,rows[1].hash);assert.equal(rows[0].payload.provenance,undefined);
});
test('history rejects corrupt hash, gap, previousHash, actor, unknown scope and noncanonical persisted config',async()=>{
  const {f}=await promoted(),original=JSON.stringify(f.state.rows);
  for(const mutate of [(r:any)=>r.hash='0'.repeat(64),(r:any)=>r.version=3,(r:any)=>{r.payload.previousHash='b'.repeat(64);r.hash=sourceHash(r.payload);},(r:any)=>r.actorId=4,(r:any)=>{r.payload.environment='STAGING';r.hash=sourceHash(r.payload);},(r:any)=>{r.payload.secret='x';r.hash=sourceHash(r.payload);},(r:any)=>{r.payload.config.rows.reverse();r.hash=sourceHash(r.payload);}]){
    f.state.rows=JSON.parse(original);mutate(f.state.rows[0]);await assert.rejects(()=>readProductionRedComponentesVersions(f.q),/HISTORY_INVALID/);
  }
});
test('provenance and assisted execution strong schema; stage HMAC is neither imported nor checked',async()=>{
  for(const p of [{...provenance,sourceVersion:2},{...provenance,sourceConfigHash:'a'.repeat(64)},{...provenance,sourceRecordHash:'invalid'},{...provenance,requestedAt:'2026-12-08T18:27:47+01:00'},{...provenance,simulationToken:'x'}]){
    const f=fixture();await assert.rejects(()=>simulateProductionRedComponentesFromTransaction(f.tx,month,config,3,execution,p as any,env),/PROVENANCE_INVALID/);assert.equal(f.state.queries.length,0);
  }
  const f=fixture();await assert.rejects(()=>simulateProductionRedComponentesFromTransaction(f.tx,month,config,3,undefined,provenance,env),/PROVENANCE_INVALID/);
});
test('DDL review is additive and confined; immutable ALWAYS row+statement triggers, scope and serial contiguity',()=>{
  const name='20261208_184000_area3_red_componentes_versiones',sql=readFileSync(`prisma/migrations/${name}/migration.sql`,'utf8');
  assert.equal(migrationNameValid(name),true);assert.equal(additiveSqlCheck(sql,name),true);
  assert.match(sql,/NEW.version::bigint<>coalesce\(previous_version,0\)::bigint\+1/);assert.match(sql,/NEW.payload->'previousHash'/);
  assert.match(sql,/BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rentabilidad_red_componentes_versiones/);
  assert.equal((sql.match(/ENABLE ALWAYS TRIGGER/g)??[]).length,2);
  assert.doesNotMatch(sql,/ALTER TABLE public\.(?!rentabilidad_red_componentes_versiones)|INSERT INTO public\.(?!rentabilidad_red_componentes_versiones)|UPDATE public\.|DELETE FROM|DISABLE TRIGGER|set_config|SECURITY DEFINER/);
  const rollback=readFileSync('scripts/rollback/20261208-pr22-red-componentes.sql','utf8');assert.match(rollback,/rentabilidad.red_rollback_export_hashes_verified/);assert.match(rollback,/\\copy/);assert.match(rollback,/microseconds/);assert.doesNotMatch(rollback,/DROP TABLE.*(?:CASCADE|rentabilidad_versiones;)/);
});

test('SQL nested JSONB allowlists extract the object before subtraction; no text-to-json precedence trap',()=>{
  const sql=readFileSync('prisma/migrations/20261208_184000_area3_red_componentes_versiones/migration.sql','utf8');
  // PostgreSQL binds - before ->. Without the inner parentheses, the RHS is
  // 'totals'::jsonb - text[] / 'components'::jsonb - text[] (SQLSTATE 22P02),
  // caught by payload_valid as false even for a fully valid native payload.
  assert.ok(sql.includes("((s->'totals') - ARRAY['incomeCents','costCents','allocatedCents','unallocatedCents','marginCents'])<>'{}'::jsonb"));
  assert.ok(sql.includes("((r->'components') - ARRAY['TEMPLUS','XOC','COGENT','RIPE'])<>'{}'::jsonb"));
  assert.doesNotMatch(sql,/\(\s*\w+\s*->\s*'[^']+'\s*-\s*ARRAY\[/);
  assert.match(sql,/EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false/);
});
test('33-row native payload preserves explicit unknowns, XOC zero, review, DECT and strict parameter bounds',async()=>{
  const base=defaultRedComponentesConfig();
  const approved=canonicalRedComponentesConfig({...base,rows:[
    ...base.rows.map(r=>r.tariff==='INTERCONEXIONDEOPERADORXOC'?{...r,ips:0}:r),
    {tariff:'VOLIBRI20',group:'Acceso radio residencial',category:'INTERNET',inOwnNetwork:true,review:false,templus:true,xoc:true,cogent:true,ripe:true,mb:20,ips:0,templusWeight:1,xocCircuits:1},
    {tariff:'POOLIP29',group:'Direccionamiento IP',category:'INTERNET',inOwnNetwork:true,review:false,templus:true,xoc:false,cogent:false,ripe:true,mb:null,ips:8,templusWeight:0.2,xocCircuits:null},
    {tariff:'PACKHOSTINGBASICOCLIENTES',group:'Servidores y hosting',category:'HOSTING',inOwnNetwork:true,review:true,templus:true,xoc:false,cogent:false,ripe:false,mb:null,ips:null,templusWeight:1,xocCircuits:null},
  ]});
  const origin={...provenance,sourceConfigHash:sourceHash(approved)},f=fixture();
  const s=await simulateProductionRedComponentesFromTransaction(f.tx,month,approved,3,execution,origin,env);f.write();
  await saveProductionRedComponentesFromTransaction(f.tx,month,approved,s.simulationToken,confirmation,3,execution,origin,env);
  const payload=f.state.rows[0].payload;
  assert.equal(redComponentesProductionPayloadSchema.safeParse(payload).success,true);
  assert.equal(payload.config.rows.length,33);assert.deepEqual(payload.config,approved);
  assert.equal(payload.config.rows.find((r:any)=>r.tariff==='INTERCONEXIONDEOPERADORXOC').ips,0);
  const hosting=payload.config.rows.find((r:any)=>r.tariff==='PACKHOSTINGBASICOCLIENTES');
  assert.equal(hosting.review,true);assert.equal(hosting.mb,null);assert.equal(hosting.ips,null);assert.equal(hosting.xocCircuits,null);
  const dect=payload.config.rows.find((r:any)=>r.tariff==='TERMINALIPDECT');
  assert.equal(dect.inOwnNetwork,false);for(const k of ['templus','xoc','cogent','ripe'])assert.equal(dect[k],false);
  // Explicit null is valid cents, not an absent key or a waiver of the nested
  // allowlists whose SQL extraction/subtraction precedence caused the rejection.
  const nullable=structuredClone(payload);nullable.simulation.totals.marginCents=null;nullable.simulation.tariffs[0].components.RIPE=null;
  assert.equal(redComponentesProductionPayloadSchema.safeParse(nullable).success,true);
  for(const mutate of [(p:any)=>p.simulation.totals.extra=null,(p:any)=>p.simulation.tariffs[0].components.extra=null,
    (p:any)=>delete p.simulation.totals.marginCents,(p:any)=>delete p.simulation.tariffs[0].components.RIPE,
    (p:any)=>p.simulation.totals=null,(p:any)=>p.simulation.tariffs[0].components=null]){
    const p=structuredClone(payload);mutate(p);assert.equal(redComponentesProductionPayloadSchema.safeParse(p).success,false);
  }
  for(const k of ['mb','ips','templusWeight','xocCircuits']){
    const max={mb:1000000,ips:16777216,templusWeight:1000000,xocCircuits:100000}[k]!;
    for(const value of [null,0,max]){const p=structuredClone(payload);p.config.rows[0][k]=value;assert.equal(redComponentesProductionPayloadSchema.safeParse(p).success,true,`${k}:${value}`);}
    for(const value of [-1,max+1,'0','null',true,{},[],NaN,Infinity]){
      const p=structuredClone(payload);p.config.rows[0][k]=value;assert.equal(redComponentesProductionPayloadSchema.safeParse(p).success,false,`${k}:${String(value)}`);
    }
    const p=structuredClone(payload);delete p.config.rows[0][k];assert.equal(redComponentesProductionPayloadSchema.safeParse(p).success,false,`missing:${k}`);
  }
  for(const mutate of [(p:any)=>p.config.rows.reverse(),(p:any)=>p.config.rows.splice(1,0,p.config.rows[0]),(p:any)=>p.config.rows[0].tariff='RDS',(p:any)=>p.config.rows[0].group=' padded ']){
    const p=structuredClone(payload);mutate(p);f.state.rows[0]={...f.state.rows[0],payload:p,hash:sourceHash(p)};
    await assert.rejects(()=>readProductionRedComponentesVersions(f.q),/HISTORY_INVALID/);
  }
});
test('SQL financial graph equals native PRODUCTION_GET_GRAPH; both heads sort numeric table revision, not text alias',async()=>{
  const sql=readFileSync('prisma/migrations/20261208_184000_area3_red_componentes_versiones/migration.sql','utf8');
  assert.equal(sql.match(/WHERE r\.graph='([^']+)'/)![1],PRODUCTION_GET_GRAPH);
  assert.ok(sql.includes('(r->>\'tariff\') COLLATE "C" <= previous_tariff COLLATE "C"'));
  assert.match(sql,/WHERE r\.graph='[^']+' ORDER BY r\.revision DESC LIMIT 1/);
  assert.match(FAST_PRODUCTION_HEAD_SQL,/WHERE r\.graph=\$1 ORDER BY r\.revision DESC LIMIT 1/);
  assert.doesNotMatch(sql,/ORDER BY revision DESC/);
  const f=fixture();await readProductionRedComponentesBasis(f.q,month);
  const call=f.state.queries.find(c=>c.sql===FAST_PRODUCTION_HEAD_SQL)!;assert.deepEqual(call.args,[PRODUCTION_GET_GRAPH]);
  // Preserve all downstream fences; selecting the correct graph is not permission
  // to drop sequence watermark, publication identity or sealed REAL basis checks.
  for(const field of ['revision','id','version','hash'])assert.ok(sql.includes(`NEW.payload->'basis'->'head'->>'${field}' IS DISTINCT FROM financial_head.${field}`));
  assert.match(sql,/financial_watermark IS DISTINCT FROM financial_head\.revision/);
  assert.match(sql,/report_hash=NEW\.payload->'basis'->>'reportHash' AND source_pin=NEW\.payload->'basis'->>'sourcePin'/);
});

function proxyHarness(patch:Record<string,string>={},options:{actor?:number,impersonating?:boolean,denied?:string}={}){
  const source=readFileSync('proxy.js','utf8'),start=source.indexOf('async function area4RegisteredAdminApiBoundary(request)'),end=source.indexOf('export async function proxy(request)');
  const code=ts.transpileModule(source.slice(start,end)+'\nexports.boundary=area4RegisteredAdminApiBoundary;',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const m={exports:{} as any},capabilities:string[]=[];
  vm.runInNewContext(code,{module:m,exports:m.exports,process:{env:{...env,...patch}},console:{error(){}},configuredSessionCookieName:()=> 'synthetic-cookie',
    privateBoundary:(body:any,status=403)=>new Response(JSON.stringify(body),{status}),area4JsonCommand:async(req:Request,max:number)=>{assert.equal(max,65536);const body=await req.json();return {action:body.action,body};},
    require(name:string){
      if(name.endsWith('/section-registry'))return {area4RegisteredSurfaceArea:()=> 'admin.finanzas.analitica_costes',area4RegisteredSurface:()=>({surface:{},baseline:false})};
      if(name==='next-auth/jwt')return {getToken:async()=>({userType:'admin',id:options.actor??3,...(options.impersonating?{impersonation:{actorId:3}}:{})})};
      if(name.endsWith('/prisma'))return {default:{usuarioAdmin:{findUnique:async()=>({id:options.actor??3,activo:true,rol:'SUPER_ADMIN'})}}};
      if(name.endsWith('/policy'))return {isArea4Owner:(p:any)=>p.id===3,evaluateArea4Capability:({capability}:any)=>{capabilities.push(capability);return capability!==options.denied;}};
      if(name.endsWith('/request-policy'))return {area4CanReadOwnPermissionSnapshot:()=>false};
      if(name.endsWith('/red-componentes-production'))return {redComponentesProductionConfigured};
      throw Error('NO_REAL_PROXY_DEPENDENCY:'+name);
    }});
  return {boundary:m.exports.boundary,capabilities};
}
test('real proxy boundary VM: exact Production API GET=V, SIMULAR=V/E, GUARDAR=V/E/C; permission denies dominate',async()=>{
  const url='https://production.synthetic.invalid/api/admin/rentabilidad/red-componentes';
  for(const action of [null,'SIMULAR','GUARDAR']){
    const h=proxyHarness(),req=new NextRequest(url,{method:action?'POST':'GET',headers:action?{'content-type':'application/json',origin:new URL(url).origin,'sec-fetch-site':'same-origin'}:{},...(action?{body:JSON.stringify({action})}:{})});
    assert.equal(await h.boundary(req),null);assert.deepEqual(h.capabilities,action==='GUARDAR'?['lectura','escritura','confirmar']:action?['lectura','escritura']:['lectura']);
  }
  const h=proxyHarness({}, {denied:'confirmar'}),r=await h.boundary(new NextRequest(url,{method:'POST',headers:{origin:new URL(url).origin,'sec-fetch-site':'same-origin'},body:JSON.stringify({action:'GUARDAR'})}));assert.equal(r.status,403);
});
test('real proxy boundary VM: wrong DSN, actor, acting, global RO and identity headers stay denied',async()=>{
  const url='https://production.synthetic.invalid/api/admin/rentabilidad/red-componentes';
  for(const change of [{patch:{DATABASE_URL:env.DATABASE_URL.replace('/railway','/io_staging_finanzas')}},{patch:{IO_PRODUCTION_READ_ONLY:'1'}},{patch:{FINANCE_DEPLOYMENT_READ_ONLY:'1'}},{options:{actor:4}},{options:{impersonating:true}},{headers:{'x-io-user-id':'3'}}]){
    const h=proxyHarness((change as any).patch,(change as any).options),r=await h.boundary(new NextRequest(url,{method:'POST',headers:{origin:new URL(url).origin,'sec-fetch-site':'same-origin',...(change as any).headers},body:JSON.stringify({action:'GUARDAR'})}));assert.ok([403,404].includes(r.status));assert.equal(h.capabilities.length,0);
  }
});
