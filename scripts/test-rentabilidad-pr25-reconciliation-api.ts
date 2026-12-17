import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { Prisma } from '@prisma/client';
import * as core from '../lib/rentabilidad/reconciliation';
import * as types from '../lib/rentabilidad/types';
import * as dto from '../lib/rentabilidad/reconciliation-types';
import * as store from '../lib/rentabilidad/store';
import * as zoom from '../lib/rentabilidad/reconciliation-zoom';
import * as destinations from '../lib/rentabilidad/reconciliation-destinations';
import { createHash } from 'node:crypto';
import * as Fast from '../lib/rentabilidad/fast-summary';
import * as Detail from '../lib/rentabilidad/detail-cache';
import * as Runtime from '../lib/rentabilidad/runtime-presentation';
import { BUSINESS_BLOCKS_ENGINE } from '../lib/rentabilidad/bloques';
import { GET_DEPENDENCIES } from '../lib/rentabilidad/detail-cache-stage';
import { assertBusinessBlocksSelect, businessBlocksStageConfigured } from '../lib/rentabilidad/bloques-reader';
import * as policy from '../lib/area4/policy';
const local=createRequire(import.meta.url);
// Closed, synthetic offline doubles only: no real users, sessions, DB or network.
// No dotenv or process.env mutation; these configuration URLs are never connected.
// The durable native gate requires this exact hostname/port, even in the closed VM.
const env={DATABASE_URL:'postgresql://io_staging_finanzas:synthetic@yamanote.proxy.rlwy.net:34880/io_staging_finanzas',FINANCE_STAGING_SANDBOX:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',RENTABILIDAD_ENABLED:'1',AREA4_OWNER_USER_ID:'3'};
const transpile=(file:string)=>ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
function load(file:string,requireFn:(n:string)=>any,e=env,transform=(code:string)=>code){const mod={exports:{} as any};vm.runInNewContext(transform(transpile(file)),{module:mod,exports:mod.exports,require:requireFn,process:{env:e},Buffer,URL,Request,Response,Headers,Date,console:{log(){throw Error('NO_LOGS')},error(){throw Error('NO_LOGS')}}});return mod.exports;}
const reply=(body:any,status=200)=>({body,status,headers:{'Cache-Control':'private, no-store'}});
function routeProbe(role:string|null,patch:any={}){
 let services=0,authCalls=0,sessionReads=0,principalReads=0,bodyReads=0;
 const e={...env,...patch.env},actorId=patch.actorId??3;
 const mocks:any={'next-auth':{getServerSession:async()=>{sessionReads++;return role?{user:{id:String(actorId),userType:'admin',rol:'SUPER_ADMIN'},...(patch.acting?{impersonation:{id:'synthetic'}}:{})}:null}},'next/server':{NextResponse:{json:(body:any,opt:any)=>({...opt,body})}},'next/navigation':{},'@/lib/auth':{authOptions:{}},'@/lib/prisma':{prisma:{usuarioAdmin:{findUnique:async({where,select}:any)=>{principalReads++;assert.equal(where.id,actorId);assert.deepEqual(Object.keys(select).sort(),['activo','id','rol','roles']);return {id:actorId,rol:role,roles:['SUPER_ADMIN'],activo:!patch.inactive}}}}},'@/lib/area4/policy':policy,'./store':{assertRentabilidadConfiguration:()=>store.assertRentabilidadConfiguration(e)}};
 const live=load('lib/area4/live-admin.ts',n=>{if(n==='./policy')return policy;if(n==='./section-registry')return {};if(n in mocks)return mocks[n];throw Error(`UNEXPECTED_LIVE:${n}`);},e);
 const auth=load('lib/rentabilidad/auth.ts',n=>{if(n==='@/lib/area4/live-admin')return live;if(n in mocks)return mocks[n];throw Error(`UNEXPECTED_AUTH:${n}`);},e);
 const route=load('app/api/admin/rentabilidad/reconciliation/route.ts',(n)=>{if(n==='next/server')return {};if(n==='@/lib/rentabilidad/auth')return {...auth,requireRentabilidadAdmin:async()=>{authCalls++;return auth.requireRentabilidadAdmin()}};if(n==='@/lib/rentabilidad/types')return types;if(n==='@/lib/rentabilidad/reconciliation-types')return dto;if(n==='@/lib/rentabilidad/reconciliation-store')return {assertReconciliationRuntime:()=>{store.assertRentabilidadConfiguration(e);if(e.VERCEL_ENV!=='preview'||e.VERCEL_GIT_COMMIT_REF!=='staging'||e.RENTABILIDAD_ENABLED!=='1')throw new types.RentabilidadError('STAGING',404)},getReconciliation:async(_q:any,actor:number)=>{assert.equal(actor,actorId);services++;return {schema:dto.RECONCILIATION_SCHEMA}},mutateReconciliation:async(body:any,actor:number)=>{assert.equal(actor,3);core.validateReconciliationMutation(body);services++;return {ok:true}}};if(n==='../_shared')return {reply,failure:(e:any)=>reply({code:e.code??'INVALID'},e.status??400),readJson:async(req:Request)=>{bodyReads++;if(req.headers.get('origin')!==new URL(req.url).origin)throw new types.RentabilidadError('ORIGIN_NOT_ALLOWED',403);return req.json()}};throw Error(`UNEXPECTED_ROUTE:${n}`);},e);
 const req=(query='?provider=CLOUD_101&month=2026-11',body?:any,headers:any={})=>{const r=new Request(`https://staging.synthetic.invalid/api/admin/rentabilidad/reconciliation${query}`,body?{method:'POST',headers:{origin:'https://staging.synthetic.invalid','content-type':'application/json',...headers},body:JSON.stringify(body)}:{headers});Object.defineProperty(r,'nextUrl',{value:new URL(r.url)});return r;};return {route,req,count:()=>({services,authCalls,sessionReads,principalReads,bodyReads})};
}
const assignment={action:'assign',provider:'CLOUD_101',month:'2026-11',requestId:'00000000-0000-4000-8000-000000000001',expectedVersion:0,expectedHash:null,reason:'Revisión sintética',lineKey:'factura:synthetic:linea:0',sourceHash:'a'.repeat(64),sourceVersion:'v1',target:{kind:'contract',contractCode:'4744'}};
for(const role of ['SUPER_ADMIN','GERENTE','CONTABILIDAD','COMERCIAL','TECNICO','OPERADOR'])test(`GET/POST sólo rol principal vivo ${role}`,async()=>{for(const actorId of [3,7])for(const method of ['GET','POST']){const p=routeProbe(role,{actorId}),r=await p.route[method](p.req(method==='POST'?'':'?provider=CLOUD_101&month=2026-11',method==='POST'?assignment:undefined)),allowed=role==='SUPER_ADMIN'&&(method==='GET'||actorId===3);assert.equal(r.status,allowed?200:403);assert.equal(p.count().services,allowed?1:0);assert.equal(p.count().principalReads,1);assert.equal(p.count().bodyReads,allowed&&method==='POST'?1:0);}});
test('sin sesión 401, impersonation/inactivo403, production/main/DSN/flags404 antes auth',async()=>{for(const [role,patch,status] of [[null,{},401],['SUPER_ADMIN',{acting:true},403],['SUPER_ADMIN',{inactive:true},403],['SUPER_ADMIN',{env:{VERCEL_ENV:'production'}},404],['SUPER_ADMIN',{env:{VERCEL_GIT_COMMIT_REF:'main'}},404],['SUPER_ADMIN',{env:{DATABASE_URL:'postgres://postgres@localhost/railway'}},404],['SUPER_ADMIN',{env:{IO_PRODUCTION_READ_ONLY:'1'}},404],['SUPER_ADMIN',{env:{FINANCE_STAGING_SANDBOX:'0'}},404],['SUPER_ADMIN',{env:{RENTABILIDAD_ENABLED:'0'}},404]] as any[]){for(const method of ['GET','POST']){const p=routeProbe(role,patch),r=await p.route[method](p.req(method==='POST'?'':'?provider=CLOUD_101&year=2026',method==='POST'?assignment:undefined));assert.equal(r.status,status);assert.equal(p.count().services,0);assert.equal(p.count().bodyReads,0);if(status===404){assert.equal(p.count().authCalls,0);assert.equal(p.count().sessionReads,0);assert.equal(p.count().principalReads,0);}}}for(const patch of [{env:{AREA4_OWNER_USER_ID:''}},{env:{AREA4_OWNER_USER_ID:'7'}},{env:{FINANCE_DEPLOYMENT_READ_ONLY:'1'}}]){const p=routeProbe('SUPER_ADMIN',patch);assert.equal((await p.route.GET(p.req())).status,200);assert.equal((await p.route.POST(p.req('',assignment))).status,403);assert.equal(p.count().services,1);assert.equal(p.count().bodyReads,0);}});
test('origen ajeno/ausente y headeractor bloquean POST; GET parámetros dobles o faltantes no llegan a servicio',async()=>{const p=routeProbe('SUPER_ADMIN');for(const origin of ['https://foreign.synthetic.invalid',''])assert.equal((await p.route.POST(p.req('',assignment,{origin}))).status,403);for(const name of ['x-io-acting-session','x-io-impersonation-context','x-io-actor-id','x-io-target-id','x-io-admin-id','x-io-effective-role','x-io-user-id'])for(const method of ['GET','POST']){const q=routeProbe('SUPER_ADMIN');assert.equal((await q.route[method](q.req(method==='POST'?'':undefined,method==='POST'?assignment:undefined,{[name]:'7'}))).status,403);assert.deepEqual(q.count(),{services:0,authCalls:0,sessionReads:0,principalReads:0,bodyReads:0});}for(const query of ['?provider=CLOUD_101','?provider=CLOUD_101&month=2026-11&year=2026','?provider=CLOUD_101&month=2026-11&month=2026-11','?provider=CLOUD_101&year=2026&private=1'])assert.equal((await p.route.GET(p.req(query))).status,400);assert.equal((await p.route.POST(p.req('',{...assignment,amountCents:'1'}))).status,400);assert.equal(p.count().services,0);});
const syntheticInvoice={id:'synthetic',provider:'DATOS101',number:'SYN/1',date:'2026-11-04',base:'60',concept:'Backup',state:'PENDIENTE_REVISION',quality:'VALIDA',nature:'FACTURA_RECIBIDA',sourceVersion:'v1',lineasDetalle:[{descripcion:'Backup',importeNeto:'60',referencia:'RDS4744'}]};
const INSTALLED_SQL="SELECT to_regclass('rentabilidad_derived.publication_jobs') IS NOT NULL AS derived_installed LIMIT 1";
const JOB_SQL=`SELECT phase,superseded,generation::text AS generation,desired_generation::text AS "desiredGeneration"
    FROM rentabilidad_derived.publication_jobs WHERE environment='STAGING' AND graph=$1 AND revision=$2::bigint LIMIT 2`;
const DURABLE_IDENTITY_SQL="SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1";
// TEXT datos_ocr_raw must not be queried as JSONB: native date year OR isolated staging path.
const INVOICE_SQL_HASH='e37e9e65874a314a5f58315aa0777dca8f53e4e5fbcce0452d7e5ed316775b5a';
const sqlHash=(sql:string)=>createHash('sha256').update(sql).digest('hex');
const copy=(value:any)=>JSON.parse(JSON.stringify(value));
const periods=Array.from({length:12},(_,i)=>`2026-${String(i+1).padStart(2,'0')}`);
function backendProbe(patch:any={}){
 const statements:string[]=[],writes:string[]=[],history:any[]=[...(patch.history??[])],transactions:any[]=[],calls:any[]=[],locks:string[]=[];
 const heads=periods.map((period,i)=>({period,id:`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,version:1,hash:'a'.repeat(64),detailHash:'d'.repeat(64),summaryHash:'e'.repeat(64)}));
 const context:any[]=[],events=[{count:'0',hash:'0'.repeat(32)}],annualInvoice=[{hash:'1'.repeat(32)}],annualCharge=[{hash:'2'.repeat(32)}];
 const servedRevision='40',revision=patch.pending?'41':'40';
 const packageHash=types.sourceHash({schema:Runtime.RUNTIME_PRESENTATION_SCHEMA,scope:Runtime.RUNTIME_PRESENTATION_SCOPE,revision:servedRevision,heads,context,events,annualInvoice,annualCharge});
 const query=async(tx:any,sql:string,...args:any[])=>{
  statements.push(sql);calls.push({sql,args:copy(args),readOnly:tx.readOnly,isolation:tx.isolation});
  const bindings=(expected:any[])=>assert.deepEqual(copy(args),expected);
  if(sql===INSTALLED_SQL){bindings([]);return patch.badInstallation?[]:[{derived_installed:!!patch.derivedInstalled}];}
  if(sql==="SELECT current_database() AS db,current_user AS usuario,current_setting('transaction_read_only') AS \"readOnly\" LIMIT 1"){bindings([]);return [{db:patch.wrongDb?'railway':'io_staging_finanzas',usuario:'io_staging_finanzas',readOnly:patch.notReadOnly?'off':tx.readOnly?'on':'off'}];}
  if(sql==="SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro LIMIT 1"){bindings([]);return [{db:patch.wrongDb?'railway':'io_staging_finanzas',usr:'io_staging_finanzas',ro:patch.notReadOnly?'off':tx.readOnly?'on':'off'}];}
  if(sql===DURABLE_IDENTITY_SQL){bindings([]);return [{db:patch.wrongDb?'railway':'io_staging_finanzas',usr:'io_staging_finanzas',ro:tx.readOnly?'on':'off',isolation:tx.isolation,replication:'origin',...(patch.durableIdentity??{})}];}
  if(sql==="SELECT current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1"){bindings([]);return [{ro:tx.readOnly?'on':'off',isolation:tx.isolation,replication:'origin'}];}
  if(sql==="SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1"||sql==="SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE"){bindings([3]);return patch.actorDenied?[]:[{id:3}];}
  if(sql==="SELECT id FROM usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1"){bindings([]);return patch.ownerDenied?[]:[{id:3}];}
  if(sql==="SELECT pg_advisory_xact_lock(hashtextextended('rentabilidad:fast-get-revision:v1',0))::text AS locked LIMIT 1"||sql==="SELECT pg_advisory_xact_lock(hashtextextended('rentabilidad:reconciliation:v1',0))::text AS locked LIMIT 1"){bindings([]);assert(!tx.readOnly);locks.push(sql);return [{locked:''}];}
  if(sql==='SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1'){assert(!tx.readOnly);assert.equal(args.length,1);assert(['rentabilidad:pr25:panel-context','rentabilidad:writer:v1','rentabilidad:derived-jobs:STAGING'].includes(args[0]));locks.push(args[0]);return [{locked:''}];}
  if(sql==="SELECT to_regclass('public.rentabilidad_reconciliation_events') IS NOT NULL AS available LIMIT 1"){bindings([]);return [{available:!patch.tableMissing}];}
  if(sql==="SELECT to_regclass('public.rentabilidad_pr25_panel_context') IS NOT NULL AS available LIMIT 1"){bindings([]);return [{available:false}];}
  if(sql==="SELECT to_regclass('public.rentabilidad_runtime_presentations') IS NOT NULL AS installed LIMIT 1"||sql==="SELECT to_regclass('public.rentabilidad_public_detail_reports') IS NOT NULL AS installed LIMIT 1"){bindings([]);return [{installed:!patch.runtimeMissing}];}
  if(sql===JOB_SQL){bindings([Fast.GET_GRAPH,revision]);assert(!tx.readOnly);assert.equal(locks.at(-1),'rentabilidad:derived-jobs:STAGING');return patch.jobMissing?[]:[{phase:patch.jobPhase??(patch.pending?'DETAIL':'COMPLETED'),superseded:patch.superseded??false,generation:'1',desiredGeneration:patch.generationMismatch?'2':'1'}];}
  if(sql===`SELECT 1 AS locked FROM public.movimientos_bancarios
    WHERE id::text=$1 AND fecha_valor::date=$2::date LIMIT 2 FOR SHARE`){bindings(['13c60ed8-4044-4dee-bc25-c1b96b541a7d','2026-10-27']);assert(!tx.readOnly);return patch.annualChargeMissing?[]:[{locked:1}];}
  for(const provider of [undefined,...dto.PROVIDERS]){
   const ledgerSql=`SELECT id,kind,stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "createdAt",reason,payload FROM public.rentabilidad_reconciliation_events${provider?' WHERE provider=$1':''} ORDER BY created_at,id LIMIT 500 OFFSET 0`;
   if(sql===ledgerSql){if(provider){assert.equal(args.length,1);assert(dto.PROVIDERS.includes(args[0]));}else bindings([]);return history.filter(h=>!provider||h.payload.provider===args[0]);}
  }
  // Fixed SHA-256 snapshots are exact byte comparisons for long native SQL, not
  // patterns generated from the implementation under test. Any changed byte fails.
  switch(sqlHash(sql)){
   case INVOICE_SQL_HASH:bindings(['2026-01-01','2027-01-01']);return patch.invoices??[syntheticInvoice];
   case '2f3f98f5732f005f2ff76db9f060380d05ec21a888da7a9dfb0fcfcdcb10bf29':bindings([]);return [{key:'4744',version:1,payload:{codigoContratoIsp:'4744',codigoCliente:'SYN-C',nombreCliente:'Cliente sintético',proveedor:'Red propia',productoId:'RED_PROPIA',tarifa:'RDS',fechaAlta:'2026-01-01',activo:true}}];
   case '4e3ffcd5b8498c2cc112448185493e4ddc48d722e2220e879bacf4f94a3d1254':bindings([]);return [];
   case '16bbacee9a0e8e06cffb2b5c4d5170883e3645128a4fba07baab990f39ab594e':bindings(['2026-01','2026-12']);return [{contractCode:'4744',month:'2026-11',amountCents:'3000'}];
   case 'efff36fabff309b11c7247fd8a1f5b1b28d5b0b28239242d3d822c26d62f4f1b':bindings(['2026-01-01','2027-01-01']);return patch.nativeSales??[];
   case 'b5a3eee6b3eec34a0f7c2c5a0f972860875d70ba1602acad9f441652027446ea':assert.equal(args.length,2);assert(args.every(a=>periods.includes(a)));assert(args[0]===args[1]||(args[0]==='2026-01'&&args[1]==='2026-12'));return patch.negativeRows??(patch.negative?[{month:'2026-11',clientCode:'SYN-C',clientName:'Cliente sintético',margin:'-2',pending:patch.negativePending??false}]:[]);
   case '2e6b670270a82c40b7ec9de676411c3e437a156c17ef3077b5be5cb649df6397':bindings([]);return [{count:patch.badImmutable?5:6}];
   case '20a6bb4bdcdbfc4769e9480b6eb669cc5e23c13302e1adc10f8a6bd86e5d2c71':bindings([]);return [{count:1}];
   case '4f50c5a26d824f5cd65105eefdb6c892f910f8e93986bb0da34fd305856ac303':bindings([]);return [{installed:true}];
   case 'cae28933ada984e25ba56dd9b89c27505854ee57c752b855a0e0ae85a04751f9':bindings([GET_DEPENDENCIES]);return [{count:GET_DEPENDENCIES.length}];
   case 'a1b86c174fb9d5e68d5482163efcc88f4f7d30a7186bb4064faaba8ac8456066':bindings([]);return [{count:4}];
   case '4c2b50de08f51700216ecc443edd4a0a798731e7ac7efa45d07995acde47cd1b':
   case '7a13c052b1be07596f61f3878e3ed83ecee7c78b8d928e2746c37571d38fd66e':bindings([Fast.GET_GRAPH]);return patch.revisionMissing?[]:[{revision}];
   case 'b9350b83d50c19d4d91cc966a3f49dd6c3766a92711bf8eb6e366dfac1eca363':bindings([Fast.GET_GRAPH]);return patch.revisionMissing?[]:[{revision:!tx.readOnly&&patch.rwRevisionChanged?'42':revision}];
   case 'b6219ac28eb16d0cb04e1806f25ca6375d4dfbbe2acc69a7b1d330cd9fc861e4':bindings([periods,!tx.readOnly&&patch.rwRevisionChanged?'42':revision,Fast.FAST_SCOPE,Detail.detailCacheScope('STAGING'),BUSINESS_BLOCKS_ENGINE,Detail.DETAIL_CACHE_SCHEMA,Detail.DETAIL_CACHE_CONVERSION]);return patch.pending?[]:copy(heads.slice(0,patch.coverageMissing?11:12));
   case 'cc8519e748698011bccc7504c9689656ade4aefd4e3165c2073168823b6eb314':bindings(['2026']);return !tx.readOnly&&patch.sourceChanged?[{version:1,source_hash:'f'.repeat(64)}]:context;
   case '46625b6356d663f28150c918f48f1e67ea4b0c072ef2a9060425b195791af47a':bindings([]);return events;
   case '9d283f3c7dfa2bd55ced4d9bd094e6b3e89cc29b9cfab872b6dc1d33d8318518':bindings(['f1f5324b-5624-469c-8b44-bcc6567766a1','231001','2026-10-08']);return annualInvoice;
   case '1c7f33c2343be26e8b37116649c1b7422997aa319c15e9bf20fd8a868f499b01':bindings(['13c60ed8-4044-4dee-bc25-c1b96b541a7d','2026-10-27']);return annualCharge;
   case '95c3fb86ee67362e8a369bda73e5aa64d017a073f10d7b227fa9cceb46ec299d':bindings([Runtime.RUNTIME_PRESENTATION_SCOPE,Runtime.RUNTIME_PRESENTATION_SCHEMA,periods,revision]);assert(tx.readOnly);return patch.noPackage?[]:[{revision:servedRevision,sourceHash:packageHash}];
   case '7677376c03c1a2b1b1bf810a5468a253485a1fcc24b7d608832b10f8694b379f':bindings([Runtime.RUNTIME_PRESENTATION_SCOPE,Runtime.RUNTIME_PRESENTATION_SCHEMA,servedRevision,packageHash,Detail.detailCacheScope('STAGING'),BUSINESS_BLOCKS_ENGINE,Detail.DETAIL_CACHE_SCHEMA,Detail.DETAIL_CACHE_CONVERSION,Fast.FAST_SCOPE,Fast.FAST_SUMMARY_SCHEMA,periods,Fast.GET_GRAPH,Fast.FAST_SUMMARY_SCHEMA,Fast.FAST_SCOPE]);assert(tx.readOnly);return heads.map(h=>({...h,revision:servedRevision,sourceHash:packageHash,actor:3,runtimeSummaryHash:'b'.repeat(64),runtimeReportHash:'c'.repeat(64),sourcePin:'c'.repeat(64),detailPayloadHash:h.detailHash,detailParityHash:h.detailHash,detailSourcePin:'c'.repeat(64),detailSeal:'b'.repeat(64),summaryProjectionHash:h.summaryHash,nativeDetailValid:true,nativeSummaryValid:true,runtimeMetadataValid:true}));
  }
  throw Error(`UNEXPECTED_QUERY:${sql}`);
 };
 const execute=async(tx:any,sql:any)=>{
  const text=typeof sql==='string'?sql:sql.strings?.join('?')??String(sql);statements.push(text);
  if(text==='SET TRANSACTION READ ONLY'){assert.equal(tx.isolation,'repeatable read');assert(!tx.readOnly);tx.readOnly=true;return 0;}
  const insert=`INSERT INTO public.rentabilidad_reconciliation_events (id,kind,provider,stable_key,version,source_hash,payload,actor_id,reason,request_id)
      VALUES (?,?,?,?,?,?,?::jsonb,?,?,?)`;
  if(text===insert){assert(!tx.readOnly);assert.equal(sql.values.length,10);writes.push(text);const v=sql.values;history.push({id:v[0],kind:v[1],key:v[3],version:v[4],hash:v[5],payload:JSON.parse(v[6]),actorId:v[7],reason:v[8],createdAt:new Date('2026-12-09T00:00:00Z')});return 1;}
  throw Error(`UNEXPECTED_WRITE:${text}`);
 };
 const db={$transaction:async(cb:any,options:any)=>{assert(['RepeatableRead','ReadCommitted'].includes(options.isolationLevel));const tx={readOnly:false,isolation:options.isolationLevel==='RepeatableRead'?'repeatable read':'read committed'};transactions.push(tx);return cb({$queryRawUnsafe:(sql:string,...args:any[])=>query(tx,sql,...args),$executeRaw:(sql:any)=>execute(tx,sql),$executeRawUnsafe:(sql:any)=>execute(tx,sql)});}};
 const imports:string[]=[];
 const pureTypes={...types,sourceHash:(v:any)=>types.sourceHash(JSON.parse(JSON.stringify(v)))};
 const modules=new Map<string,any>(),e={...env,...patch.env};
 const mocks:any={'@prisma/client':{Prisma},'./store':store,'./types':pureTypes,'./reconciliation':core,'./reconciliation-types':dto,'./reconciliation-destinations':destinations,'./reconciliation-zoom':zoom,'./meeting-reader':{readZoomInvoiceMonthCosts:async()=>({})},'../prisma':{prisma:db},'./fast-summary':Fast,'./detail-cache':Detail,'./bloques':{BUSINESS_BLOCKS_ENGINE},'./bloques-reader':{assertBusinessBlocksSelect,businessBlocksStageConfigured},'./detail-cache-stage':{GET_DEPENDENCIES}};
 const realModules=new Set(['./pr25-panel-context','./durable-runtime-read','./runtime-presentation-store','./detail-cache-store','./runtime-presentation','./presentation','./derived-publication-status']);
 function requireFn(n:string):any{imports.push(n);if(n==='../area4/policy')return {...policy,configuredArea4OwnerId:()=>policy.configuredArea4OwnerId(e)};if(n==='zod'||n==='node:crypto')return local(n);if(n in mocks)return mocks[n];if(realModules.has(n)){if(!modules.has(n))modules.set(n,load(`lib/rentabilidad/${n.slice(2)}.ts`,requireFn,e));return modules.get(n);}throw Error(`UNEXPECTED_SERVICE:${n}`);}
 const service=load('lib/rentabilidad/reconciliation-store.ts',requireFn,e,code=>patch.wrongNamespace?code.replaceAll('rentabilidad_derived.publication_jobs','public.rentabilidad_derived_publication_jobs'):code);
 return {service,statements,writes,history,imports,transactions,calls,locks,patch,rejectSql:(sql:string)=>query({readOnly:true,isolation:'repeatable read'},sql),reader:()=>requireFn('./durable-runtime-read'),rwQuery:(sql:string,args:any[]=[])=>query({readOnly:false,isolation:'read committed'},sql,...args)};
}
test('GET READ ONLY + tabla ausente = fuentes reales y empty history; negativo clienteREALsinprivate',async()=>{const p=backendProbe({tableMissing:true,negative:true}),r=await p.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3);assert.equal(r.persistenceAvailable,false);assert.equal(r.lines[0].amountCents,'6000');assert.equal(r.history.length,0);assert(!r.alerts.some((a:any)=>a.type==='CLIENT_NEGATIVE_MARGIN'));const z=await p.service.getReconciliation({provider:'ZOOM',month:'2026-11'},3);assert(z.alerts.some((a:any)=>a.type==='CLIENT_NEGATIVE_MARGIN'&&a.amountCents==='-200'&&a.basis==='real'));assert(p.statements.some(s=>s.includes('SET TRANSACTION READ ONLY')));assert.equal(p.writes.length,0);assert(!p.statements.some(s=>/nominas|empleados|sesiones|scheduler/.test(s)));assert(!JSON.stringify(r).includes('monthlyCostCents'));assert.equal(r.testContextHash??null,null);assert.equal(z.testContextHash??null,null);assert.equal(p.statements.filter(s=>s.includes("to_regclass('public.rentabilidad_pr25_panel_context')")).length,2);assert(!p.statements.some(s=>s.includes('FROM public.rentabilidad_pr25_panel_context')));});
test('write server amount, head version/hash, append-only actor/time/reason, idempotence y replayconflict',async()=>{const p=backendProbe(),line=core.reconciliationInvoiceLines(syntheticInvoice,'CLOUD_101')[0],input={...assignment,sourceHash:line.sourceHash},saved=await p.service.mutateReconciliation(input,3);assert.equal(saved.version,1);assert.equal(p.writes.length,1);assert.equal(p.history[0].payload.amountCents,'6000');assert.equal(p.history[0].payload.state,'REAL');assert.equal(p.history[0].reason,input.reason);assert.equal((await p.service.mutateReconciliation(input,3)).idempotent,true);assert.equal(p.writes.length,1);await assert.rejects(()=>p.service.mutateReconciliation({...input,reason:'otro motivo'},3),(e:any)=>e.code==='RECONCILIATION_IDEMPOTENCY_CONFLICT');await assert.rejects(()=>p.service.mutateReconciliation({...input,requestId:'00000000-0000-4000-8000-000000000002'},3),(e:any)=>e.code==='RECONCILIATION_VERSION_CONFLICT');assert.equal(p.writes.length,1);});
test('mutate perdida rol/DB/schema/solo lectura no fuente/no insert; helper ligero valida txreadonly',async()=>{const line=core.reconciliationInvoiceLines(syntheticInvoice,'CLOUD_101')[0],input={...assignment,sourceHash:line.sourceHash};for(const patch of [{actorDenied:true},{wrongDb:true},{tableMissing:true},{env:{FINANCE_DEPLOYMENT_READ_ONLY:'1'}},{env:{VERCEL_ENV:'production'}}]){const p=backendProbe(patch);await assert.rejects(()=>p.service.mutateReconciliation(input,3));assert.equal(p.writes.length,0);if(patch.env)assert.equal(p.statements.length,0);else assert(!p.statements.some(s=>s.includes('FROM facturas_recibidas')));assert(!p.imports.includes('./pr25-panel-context'));assert(!p.statements.some(s=>s.includes('rentabilidad_pr25_panel_context')));if(patch.env?.VERCEL_ENV==='production'){await assert.rejects(()=>p.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3),(e:any)=>e.code==='RENTABILIDAD_STAGING_REQUIRED');assert.equal(p.statements.length,0);assert(!p.imports.includes('../prisma'));assert(!p.imports.includes('./pr25-panel-context'));}}const q=backendProbe({notReadOnly:true});await assert.rejects(()=>q.service.readReconciliationHistory('2026',3),(e:any)=>e.code==='RECONCILIATION_READ_ONLY_REQUIRED');assert.equal(q.writes.length,0);});
test('target desconocido y sourceHash cambiado no insertan; resolve/reopen no alteran importe',async()=>{const p=backendProbe(),line=core.reconciliationInvoiceLines(syntheticInvoice,'CLOUD_101')[0],input={...assignment,sourceHash:line.sourceHash};await assert.rejects(()=>p.service.mutateReconciliation({...input,target:{kind:'contract',contractCode:'missing'}},3),(e:any)=>e.code==='RECONCILIATION_TARGET_NOT_VALID');await assert.rejects(()=>p.service.mutateReconciliation({...input,sourceHash:'0'.repeat(64)},3),(e:any)=>e.code==='RECONCILIATION_SOURCE_CONFLICT');assert.equal(p.writes.length,0);const before=await p.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3),alert=before.alerts[0],resolve={...assignment,action:'resolve',alertKey:alert.key};delete (resolve as any).lineKey;delete (resolve as any).sourceHash;delete (resolve as any).sourceVersion;delete (resolve as any).target;const saved=await p.service.mutateReconciliation(resolve,3);const after=await p.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3);assert.deepEqual(JSON.parse(JSON.stringify(before.totals)),JSON.parse(JSON.stringify(after.totals)));assert.equal(after.alerts[0].state,'resolved');await p.service.mutateReconciliation({...resolve,action:'reopen',requestId:'00000000-0000-4000-8000-000000000002',expectedVersion:saved.version,expectedHash:saved.hash},3);assert.equal((await p.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3)).alerts[0].state,'open');assert(p.history.every(h=>h.kind==='alert'));});
test('migration aditiva sin source writes/relajar guardas; schemaNULLfail y TRUNCATE bloqueado',()=>{const sql=readFileSync('prisma/migrations/20261209_190000_area3_reconciliation_staging/migration.sql','utf8');assert(!/INSERT INTO|UPDATE\s+(?:facturas|usuarios)|DELETE FROM/i.test(sql));assert.equal((sql.match(/ENABLE ALWAYS TRIGGER/g)??[]).length,2);assert(!/ALTER TABLE (?!public.rentabilidad_reconciliation_events)/.test(sql));assert.match(sql,/current_database\(\)<>'io_staging_finanzas'/);assert.match(sql,/current_user<>'io_staging_finanzas'/);assert.match(sql,/coalesce\(payload->>'schema',''\)/);assert.match(sql,/BEFORE TRUNCATE/);assert.match(sql,/rol::text='SUPER_ADMIN'/);assert.match(sql,/target->'contractCode'/);});

test('Google carga panel persistida separada, replay y native overlap nunca doble suma',async()=>{const p=backendProbe({invoices:[]}),input={provider:'GOOGLE_WORKSPACE',requestId:'00000000-0000-4000-8000-000000000010',expectedVersion:0,expectedHash:null,reason:'Documento sintético revisado',action:'manual_google',invoiceNumber:'G-SYN-1',invoiceDate:'2026-11-04',amount:'10.01',documentReference:'Documento sintético del panel',lines:[{description:'Workspace',amount:'10.01',reference:null,domain:'example.org'}],confirmed:true},saved=await p.service.mutateReconciliation(input,3),view=await p.service.getReconciliation({provider:'GOOGLE_WORKSPACE',month:'2026-11'},3);assert.equal(saved.version,1);assert.equal(view.lines[0].amountCents,'1001');assert.equal(view.lines[0].state,'REAL');assert.equal(view.totals.observedCents,'1001');assert.equal((await p.service.mutateReconciliation(input,3)).idempotent,true);assert.equal(p.writes.length,1);const native={...syntheticInvoice,provider:'Google Ireland',number:'G-SYN-1',base:'10.01',lineasDetalle:[{descripcion:'Workspace',importeNeto:'10.01'}]},overlap=backendProbe({invoices:[native],history:p.history}),both=await overlap.service.getReconciliation({provider:'GOOGLE_WORKSPACE',month:'2026-11'},3);assert.equal(both.lines.length,2);assert.equal(both.totals.observedCents,'1001');assert.equal(both.lines.find((l:any)=>l.invoice.table==='manual_google').assignable,false);const blocked=backendProbe({invoices:[native]});await assert.rejects(()=>blocked.service.mutateReconciliation(input,3),(e:any)=>e.code==='RECONCILIATION_NATIVE_INVOICE_EXISTS');assert.equal(blocked.writes.length,0);});
test('regla editable target válido, firma observada y ambigüedad; versión posterior nunca borra anterior',async()=>{const p=backendProbe(),signature=core.canonicalReconciliationSignature({provider:'CLOUD_101',reference:'RDS4744',domain:null}),input={provider:'CLOUD_101',requestId:'00000000-0000-4000-8000-000000000011',expectedVersion:0,expectedHash:null,reason:'Regla sintética revisada',action:'rule',key:core.reconciliationRuleKey(signature),signature,target:{kind:'contract',contractCode:'4744'},effectiveFrom:'2026-11',effectiveTo:null,active:true},saved=await p.service.mutateReconciliation(input,3),applied=await p.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3);assert.equal(applied.lines[0].assignment.origin,'rule');assert.equal(applied.lines[0].state,'REAL');await p.service.mutateReconciliation({...input,requestId:'00000000-0000-4000-8000-000000000012',expectedVersion:saved.version,expectedHash:saved.hash,effectiveFrom:'2026-12',active:false},3);assert.equal((await p.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3)).lines[0].assignment.origin,'rule');const ambiguous=backendProbe({invoices:[syntheticInvoice,{...syntheticInvoice,id:'another'}]});await assert.rejects(()=>ambiguous.service.mutateReconciliation(input,3),(e:any)=>e.code==='RECONCILIATION_RULE_SIGNATURE_AMBIGUOUS');assert.equal(ambiguous.writes.length,0);});

test('Zoom POST native_sale no exige contrato, casado PR18 observado version0 y huella native stale',async()=>{
 const purchase={...syntheticInvoice,id:'1b88b97c-bc82-47be-b7c8-7eab2386bd44',provider:'WEST TELCO EUROPA, S.L.',number:'2026/741',date:'2026-11-30',base:'100',lineasDetalle:[{description:'Licencia Zoom anual',amount:'100'}]};
 const sale={id:741,number:'ZOOM26/8',series:'ZOOM',date:'2026-09-22',base:'120',total:'120',clientCode:'ISP005000',clientName:'COL·LEGI OFICIAL DE GESTORS ADMINISTRATIUS DE CATALUNYA',idCliente:1,issuedId:null,state:'COBRADA',identityConflict:false};
 const p=backendProbe({invoices:[purchase],nativeSales:[sale]}),before=await p.service.getReconciliation({provider:'ZOOM',year:'2026'},3),line=before.lines[0];assert.equal(line.assignment.target.kind,'native_sale');assert.equal(line.assignment.version,0);assert.equal(before.totals.assignedCents,'10000');assert.equal(p.writes.length,0);
 const input={...assignment,provider:'ZOOM',month:'2026-11',lineKey:line.key,sourceHash:line.sourceHash,sourceVersion:line.sourceVersion,target:{kind:'native_sale',saleId:'factura:741'}};
 const saved=await p.service.mutateReconciliation(input,3);assert.equal(saved.version,1);assert.equal(p.history[0].payload.month,'2026-09');assert.equal(p.history[0].payload.sale.clientCode,'ISP005000');assert.match(p.history[0].payload.sale.sourceHash,/^[a-f0-9]{64}$/);assert(!('amountCents' in p.history[0].payload.sale));assert(!JSON.stringify(p.history).includes('contractCode'));
 const after=await p.service.getReconciliation({provider:'ZOOM',year:'2026'},3);assert.equal(after.lines[0].assignment.stale,false);assert.equal(after.totals.assignedCents,'10000');
 const changed=backendProbe({invoices:[purchase],nativeSales:[{...sale,base:'121'}],history:p.history}),stale=await changed.service.getReconciliation({provider:'ZOOM',year:'2026'},3);assert.equal(stale.lines[0].assignment.stale,true);assert.equal(stale.totals.assignedCents,'0');
 const missing=backendProbe({invoices:[purchase],nativeSales:[]});await assert.rejects(()=>missing.service.mutateReconciliation(input,3),(e:any)=>e.code==='RECONCILIATION_NATIVE_SALE_NOT_VALID');assert.equal(missing.writes.length,0);
});
test('Zoom native_sale rule exige firma y cliente final observados, sin contrato sintético',async()=>{
 const purchase={...syntheticInvoice,id:'1b88b97c-bc82-47be-b7c8-7eab2386bd44',provider:'WEST TELCO EUROPA, S.L.',number:'2026/741',date:'2026-11-30',base:'100',lineasDetalle:[{description:'Licencia Zoom anual',amount:'100'}]};
 const sale={id:741,number:'ZOOM26/8',series:'ZOOM',date:'2026-09-22',base:'120',total:'120',clientCode:'ISP005000',clientName:'COL·LEGI OFICIAL DE GESTORS ADMINISTRATIUS DE CATALUNYA',idCliente:1,issuedId:null,state:'COBRADA',identityConflict:false};
 const p=backendProbe({invoices:[purchase],nativeSales:[sale]}),view=await p.service.getReconciliation({provider:'ZOOM',year:'2026'},3),signature=view.lines[0].signature;
 const input={provider:'ZOOM',requestId:'00000000-0000-4000-8000-000000000090',expectedVersion:0,expectedHash:null,reason:'Regla sintética observada',action:'rule',key:core.reconciliationRuleKey(signature),signature,target:{kind:'native_sale',saleId:'factura:741'},effectiveFrom:'2026-09',effectiveTo:null,active:true};
 await p.service.mutateReconciliation(input,3);assert.deepEqual(JSON.parse(JSON.stringify(p.history[0].payload.nativeClient)),{clientCode:sale.clientCode,clientName:sale.clientName});assert.equal((await p.service.getReconciliation({provider:'ZOOM',year:'2026'},3)).lines[0].assignment.version,1);
 const missing=backendProbe({invoices:[purchase],nativeSales:[sale]});await assert.rejects(()=>missing.service.mutateReconciliation({...input,target:{kind:'native_sale',saleId:'factura:missing'}},3),(e:any)=>e.code==='RECONCILIATION_RULE_NATIVE_SALE_NOT_OBSERVED');
});
test('corpus real: nueve negativos pendientes se rotulan provisionales sólo una vez en Zoom; resolver y reabrir no cambian importes',async()=>{
 const report=JSON.parse(readFileSync('/home/ubuntu/rentabilidad-20261124/privado/20261209-pr25-staging-public-report-before.json','utf8'));
 const negativeRows=report.clients.filter((c:any)=>typeof c.margin==='number'&&Number.isFinite(c.margin)&&c.margin<0).map((c:any)=>({month:'2026-11',clientCode:c.clientCode,clientName:c.clientName,margin:String(c.margin),pending:!!(c.pending||c.incomePending||c.costPending)}));assert.equal(negativeRows.length,9);assert(negativeRows.every((n:any)=>n.pending));
 const p=backendProbe({invoices:[],negativeRows}),views=await Promise.all(dto.PROVIDERS.map(provider=>p.service.getReconciliation({provider,month:'2026-11'},3))),negatives=views.flatMap(r=>r.alerts).filter(a=>a.type==='CLIENT_NEGATIVE_MARGIN');assert.equal(negatives.length,9);assert.equal(new Set(negatives.map(a=>a.key)).size,9);assert(negatives.every(a=>a.provider==='ZOOM'&&a.basis==='provisional'&&a.pending&&a.message.includes('PROVISIONAL')));
 const initial=views[0],alert=negatives[0],input={action:'resolve',provider:'ZOOM',month:'2026-11',alertKey:alert.key,requestId:'00000000-0000-4000-8000-000000000091',expectedVersion:0,expectedHash:null,reason:'Revisión sintética negativa'};
 const saved=await p.service.mutateReconciliation(input,3),resolved=await p.service.getReconciliation({provider:'ZOOM',month:'2026-11'},3);assert.equal(resolved.alerts.find((a:any)=>a.key===alert.key).state,'resolved');assert.deepEqual(initial.totals,resolved.totals);assert.equal(resolved.alerts.find((a:any)=>a.key===alert.key).amountCents,alert.amountCents);
 await p.service.mutateReconciliation({...input,action:'reopen',requestId:'00000000-0000-4000-8000-000000000092',expectedVersion:saved.version,expectedHash:saved.hash},3);assert.equal((await p.service.getReconciliation({provider:'ZOOM',month:'2026-11'},3)).alerts.find((a:any)=>a.key===alert.key).state,'open');assert(p.history.every(h=>h.kind==='alert'));
});

// Root regression: current invoice source and historical publication metadata are non-additive.
test('alta nocturna: conciliación sigue leyendo y marca la publicación anterior pendiente sin alterar importes',async()=>{
 const old=backendProbe(),next=backendProbe({derivedInstalled:true,pending:true});
 const before=await old.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3),after=await next.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3);
 assert.deepEqual(before.totals,after.totals);assert.equal(after.publicationStatus.servedRevision,'40');assert.equal(after.publicationStatus.currentRevision,'41');assert.equal(after.publicationStatus.pending,true);assert.equal(next.writes.length,0);assert(next.statements.some(s=>s.includes('SET TRANSACTION READ ONLY')));
});
test('la lectura actual deja de estar pendiente; una foto nunca publicada no se inventa',async()=>{
 const current=backendProbe({derivedInstalled:true});assert.equal((await current.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3)).publicationStatus.pending,false);
 const missing=backendProbe({derivedInstalled:true,noPackage:true});await assert.rejects(()=>missing.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3),(e:any)=>e.code==='RUNTIME_PRESENTATION_MISSING');assert.equal(missing.writes.length,0);
});
test('una decisión sobre base pendiente no escribe; replay ya confirmado conserva idempotencia',async()=>{
 const p=backendProbe({derivedInstalled:true,pending:true}),line=core.reconciliationInvoiceLines(syntheticInvoice,'CLOUD_101')[0];await assert.rejects(()=>p.service.mutateReconciliation({...assignment,sourceHash:line.sourceHash},3),(e:any)=>e.code==='RECONCILIATION_DERIVED_BASE_PENDING');assert.equal(p.writes.length,0);
});

test('SQL exacto: las cuatro providers GET pendientes usan RR/RO real y no ejecutan WRITE',async()=>{
 for(const provider of dto.PROVIDERS){
  const old=backendProbe(),next=backendProbe({derivedInstalled:true,pending:true});
  const before=await old.service.getReconciliation({provider,month:'2026-11'},3),after=await next.service.getReconciliation({provider,month:'2026-11'},3);
  assert.deepEqual(before.totals,after.totals);assert.equal(after.publicationStatus.pending,true);
  assert.equal(after.publicationStatus.servedRevision,'40');assert.equal(after.publicationStatus.currentRevision,'41');
  assert.equal(next.statements.filter(s=>s===INSTALLED_SQL).length,1);
  assert(next.imports.includes('./durable-runtime-read'));assert(next.statements.includes(DURABLE_IDENTITY_SQL));
  assert(next.transactions.every(t=>t.readOnly&&t.isolation==='repeatable read'));
  assert(next.calls.every(c=>c.readOnly&&c.isolation==='repeatable read'));assert.equal(next.writes.length,0);assert.equal(next.locks.length,0);
 }
});

test('SQL exacto RW: job pending/ERROR/generation/superseded/missing bloquea 409 antes de fuentes e INSERT',async()=>{
 const line=core.reconciliationInvoiceLines(syntheticInvoice,'CLOUD_101')[0],input={...assignment,sourceHash:line.sourceHash};
 for(const patch of [{pending:true},...['DETAIL','SUMMARY','RUNTIME','ERROR'].map(jobPhase=>({jobPhase})),{generationMismatch:true},{superseded:true},{jobMissing:true},{revisionMissing:true},{badInstallation:true},{annualChargeMissing:true}]){
  const p=backendProbe({derivedInstalled:true,...patch});
  await assert.rejects(()=>p.service.mutateReconciliation(input,3),(e:any)=>e.code==='RECONCILIATION_DERIVED_BASE_PENDING'&&e.status===409);
  assert.equal(p.writes.length,0);assert(p.statements.includes(INSTALLED_SQL));
  assert(!p.statements.some(s=>sqlHash(s)===INVOICE_SQL_HASH));assert(!p.imports.includes('./pr25-panel-context'));
  assert(!p.imports.includes('./durable-runtime-read'));assert(!p.statements.includes(DURABLE_IDENTITY_SQL));
 }
});

test('current COMPLETED permite el evento normal: gates RW + lector durable real RR/RO y orden native de fences',async()=>{
 const p=backendProbe({derivedInstalled:true}),line=core.reconciliationInvoiceLines(syntheticInvoice,'CLOUD_101')[0];
 const saved=await p.service.mutateReconciliation({...assignment,sourceHash:line.sourceHash},3);
 assert.equal(saved.idempotent,false);assert.equal(saved.version,1);assert.equal(p.writes.length,1);
 assert.equal(p.history[0].payload.amountCents,'6000');assert.equal(p.history[0].payload.sourceHash,line.sourceHash);
 assert.equal(p.statements.filter(s=>s===INSTALLED_SQL).length,1);assert(p.statements.includes(JOB_SQL));
 assert.deepEqual(p.transactions.map(t=>({readOnly:t.readOnly,isolation:t.isolation})),[{readOnly:false,isolation:'read committed'},{readOnly:true,isolation:'repeatable read'}]);
 assert.deepEqual(p.locks,["SELECT pg_advisory_xact_lock(hashtextextended('rentabilidad:fast-get-revision:v1',0))::text AS locked LIMIT 1","SELECT pg_advisory_xact_lock(hashtextextended('rentabilidad:reconciliation:v1',0))::text AS locked LIMIT 1",'rentabilidad:pr25:panel-context','rentabilidad:writer:v1','rentabilidad:derived-jobs:STAGING']);
 assert(p.calls.filter(c=>c.sql===DURABLE_IDENTITY_SQL).every(c=>c.readOnly&&c.isolation==='repeatable read'));
 const firstSource=p.statements.findIndex(s=>sqlHash(s)===INVOICE_SQL_HASH);
 assert(p.statements.indexOf(JOB_SQL)<p.statements.indexOf(DURABLE_IDENTITY_SQL));assert(p.statements.indexOf(DURABLE_IDENTITY_SQL)<firstSource);
 assert(p.calls.some(c=>!c.readOnly&&sqlHash(c.sql)==='b9350b83d50c19d4d91cc966a3f49dd6c3766a92711bf8eb6e366dfac1eca363'));
});

test('package absent/cobertura incompleta fail closed 409; fuente o revisión diferente en RW jamás acepta metadata RR antigua',async()=>{
 const line=core.reconciliationInvoiceLines(syntheticInvoice,'CLOUD_101')[0],input={...assignment,sourceHash:line.sourceHash};
 for(const patch of [{noPackage:true},{runtimeMissing:true},{badImmutable:true},{coverageMissing:true},{sourceChanged:true},{rwRevisionChanged:true}]){
  const p=backendProbe({derivedInstalled:true,...patch});
  await assert.rejects(()=>p.service.mutateReconciliation(input,3),(e:any)=>e.code==='RECONCILIATION_DERIVED_BASE_PENDING'&&e.status===409);
  assert.equal(p.writes.length,0);assert(p.statements.includes(JOB_SQL));assert(p.statements.includes(DURABLE_IDENTITY_SQL));
  assert(!p.statements.some(s=>sqlHash(s)===INVOICE_SQL_HASH));assert(!p.imports.includes('./pr25-panel-context'));
 }
});

test('replay confirmado sigue idempotente antes de bloquear aunque job/package ahora pendiente; ACL vive se conserva',async()=>{
 const p=backendProbe(),line=core.reconciliationInvoiceLines(syntheticInvoice,'CLOUD_101')[0],input={...assignment,sourceHash:line.sourceHash};
 const saved=await p.service.mutateReconciliation(input,3);p.patch.derivedInstalled=true;p.patch.pending=true;p.patch.noPackage=true;
 const start=p.statements.length,replayed=await p.service.mutateReconciliation(input,3),replayStatements=p.statements.slice(start);
 assert.equal(replayed.idempotent,true);assert.equal(replayed.version,saved.version);assert.equal(replayed.hash,saved.hash);assert.equal(p.writes.length,1);
 assert(replayStatements.includes("SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE"));
 assert(!replayStatements.includes(INSTALLED_SQL));assert(!replayStatements.includes(JOB_SQL));assert(!replayStatements.includes(DURABLE_IDENTITY_SQL));
 assert(!replayStatements.some(s=>sqlHash(s)===INVOICE_SQL_HASH));
 const denied=backendProbe({derivedInstalled:true,pending:true,history:p.history,actorDenied:true});
 await assert.rejects(()=>denied.service.mutateReconciliation(input,3),(e:any)=>e.code==='RENTABILIDAD_SUPERADMIN_REQUIRED');assert.equal(denied.writes.length,0);
});

test('wrongnamespace no detectado: mocks NO unexpected allowed; lector durable RR/RO nunca admite RW',async()=>{
 const p=backendProbe({derivedInstalled:true});
 for(const sql of ["SELECT to_regclass('public.rentabilidad_derived_publication_jobs') IS NOT NULL AS derived_installed LIMIT 1","SELECT to_regclass('public.publication_jobs') IS NOT NULL AS derived_installed LIMIT 1",INSTALLED_SQL.replace(' LIMIT 1',' LIMIT 2'),JOB_SQL.replace('rentabilidad_derived.publication_jobs','public.rentabilidad_derived_publication_jobs')])
  await assert.rejects(()=>p.rejectSql(sql),(e:any)=>String(e.message).startsWith('UNEXPECTED_QUERY:'));
 await assert.rejects(()=>p.reader().readDurableRuntimePackageMetadataFromTransaction(p.rwQuery,'STAGING'),(e:any)=>e.code==='RENTABILIDAD_STAGING_REQUIRED'&&e.status===404);
 assert.equal(p.writes.length,0);assert(!p.statements.includes(JOB_SQL));
 const wrong=backendProbe({derivedInstalled:true,wrongNamespace:true}),line=core.reconciliationInvoiceLines(syntheticInvoice,'CLOUD_101')[0];
 await assert.rejects(()=>wrong.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3),(e:any)=>String(e.message).startsWith('UNEXPECTED_QUERY:'));
 await assert.rejects(()=>wrong.service.mutateReconciliation({...assignment,sourceHash:line.sourceHash},3),(e:any)=>String(e.message).startsWith('UNEXPECTED_QUERY:'));
 assert.equal(wrong.writes.length,0);assert(!wrong.imports.includes('./durable-runtime-read'));
 const reader=readFileSync('lib/rentabilidad/durable-runtime-read.ts','utf8');
 assert.match(reader,/rows\[0\]\.ro !== 'on'/);assert.match(reader,/rows\[0\]\.isolation !== 'repeatable read'/);assert(!/allowRW/.test(reader));
});
