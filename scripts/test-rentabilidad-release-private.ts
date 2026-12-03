import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {Prisma} from '@prisma/client';
import * as types from '../lib/rentabilidad/types';
import * as store from '../lib/rentabilidad/store';
import * as guards from '../lib/rentabilidad/private-read';
import {canonicalRentabilidadSources} from '../lib/rentabilidad/production-source-read';
import {calculateDraxtonMonthlyCost} from '../lib/rentabilidad/draxton-coste-mensual';
import {validateProductionAnalyticalPayload,mergeProductionAnalyticalSnapshots,PRODUCTION_ANALYTICAL_SCHEMA,assertPublicAnalyticalPayload} from '../lib/rentabilidad/production-publication-read';
const production={DATABASE_URL:'postgresql://postgres:fixture@127.0.0.1:1/railway',VERCEL_ENV:'production',RENTABILIDAD_ENABLED:'1',RENTABILIDAD_PRODUCTION_READ_ONLY:'1'};
const staging={DATABASE_URL:'postgresql://io_staging_finanzas:fixture@127.0.0.1:1/io_staging_finanzas',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',FINANCE_STAGING_SANDBOX:'1',RENTABILIDAD_ENABLED:'1'};
function load(file:string,imports:Record<string,any>,env:any=production){const module={exports:{} as any};vm.runInNewContext(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText,{module,exports:module.exports,require:(name:string)=>{assert(name in imports,`unexpected import ${name}`);return imports[name]},process:{env},URL,Headers,Buffer});return module.exports;}
test('production flags exactos y railway/postgres; nunca staging sandbox1 ni DSN ambiguo',()=>{
 assert.equal(guards.assertPrivateReadEnvironment(production),'production-read-only');
 assert.equal(guards.assertPrivateReadEnvironment(staging),'staging');
 for(const patch of [{RENTABILIDAD_PRODUCTION_READ_ONLY:'0'},{RENTABILIDAD_ENABLED:'0'},{FINANCE_STAGING_SANDBOX:'1'},{DATABASE_URL:'postgresql://postgres@127.0.0.1:1/other'},{DATABASE_URL:'postgresql://other@127.0.0.1:1/railway'},{VERCEL_ENV:'preview'}])assert.throws(()=>guards.assertPrivateReadEnvironment({...production,...patch}));
 for(const flag of ['0','1',undefined])assert.throws(()=>store.assertRentabilidadConfiguration({...production,IO_PRODUCTION_READ_ONLY:flag}));
});
test('fence SELECT limitado rechaza todas formas de escritura/función/unsafe sin aceptar inyección',()=>{
 guards.assertPrivateSelect('SELECT id,payload FROM rentabilidad_snapshots WHERE month=$1 LIMIT 1');
 for(const sql of ['POST','SELECT 1','WITH a AS (DELETE FROM x RETURNING id) SELECT id FROM a LIMIT 1','SELECT pg_advisory_xact_lock(1) LIMIT 1','SELECT set_config($1,$2,true) LIMIT 1','SELECT nextval($1) LIMIT 1','SELECT * INTO x FROM y LIMIT 1','SELECT id FROM x LIMIT 1 FOR UPDATE','SELECT 1 LIMIT 1; DELETE FROM x','SELECT 1 LIMIT 1 --x','UPDATE x SET id=1','SET TRANSACTION READ WRITE'])assert.throws(()=>guards.assertPrivateSelect(sql));
});
test('headers de actuar como/identidad no se aceptan en nuevas lecturas',()=>{
 for(const h of ['x-io-acting-session','x-io-impersonation-context','x-io-actor-id','x-io-target-id','x-io-admin-id','x-io-effective-role','x-io-user-id'])assert.throws(()=>guards.assertPrivateRequestHeaders(new Headers({[h]:'fixture'})));
 guards.assertPrivateRequestHeaders(new Headers());
});
function txProbe(patch:any={}){
 const statements:string[]=[];let ops=0;
 const query=async(sql:any)=>{const s=sql.strings.join('?');statements.push(s);if(s.includes('current_database'))return [{db:patch.db??'railway',usuario:patch.user??'postgres'}];if(s.includes('transaction_read_only'))return [{readonly:patch.readonly??'on'}];if(s.includes('FROM usuarios_admin'))return patch.denied?[]:[{id:7}];ops++;return [{id:1}];};
 const tx={$queryRaw:query,$executeRaw:async(sql:any)=>{const s=sql.strings.join('?');assert.equal(s,'SET TRANSACTION READ ONLY');statements.push(s);return 0},$queryRawUnsafe:()=>{throw Error('unsafe')}};
 const db={$transaction:async(fn:Function,options:any)=>{assert.equal(options.isolationLevel,'RepeatableRead');return fn(tx)}};
 const module=load('lib/rentabilidad/private-read.ts',{'@prisma/client':{Prisma},'./types':types,'./store':{...store,assertRentabilidadReadConfiguration:()=>store.assertRentabilidadReadConfiguration(production),assertRentabilidadReadIdentity:async(t:any)=>{const rows=await t.$queryRaw(Prisma.sql`SELECT current_database() AS db,current_user AS usuario LIMIT 1`);if(rows[0].db!=='railway'||rows[0].usuario!=='postgres')throw new types.RentabilidadError('IDENTITY',404);return 'production-read-only'}},'../prisma':{prisma:db}});
 return {module,statements,ops:()=>ops};
}
test('transaction RO + identity + SA vivo ocurren antes de datos; capability sin writers',async()=>{
 const p=txProbe();await p.module.withPrivateRentabilidadRead(7,async(tx:any)=>{assert.equal(tx.$executeRaw,undefined);assert.equal(tx.$queryRawUnsafe,undefined);await tx.$queryRaw(Prisma.sql`SELECT id FROM rentabilidad_snapshots LIMIT 1`);await assert.rejects(async()=>tx.$queryRaw(Prisma.sql`DELETE FROM rentabilidad_snapshots`));});
 assert.equal(p.ops(),1);assert.equal(p.statements[0],'SET TRANSACTION READ ONLY');assert(p.statements[2].includes('transaction_read_only'));assert(p.statements[3].includes("rol::text='SUPER_ADMIN'"));
 for(const patch of [{db:'other'},{user:'other'},{readonly:'off'},{denied:true}]){const q=txProbe(patch);await assert.rejects(q.module.withPrivateRentabilidadRead(7,async(tx:any)=>tx.$queryRaw(Prisma.sql`SELECT id FROM rentabilidad_snapshots LIMIT 1`)));assert.equal(q.ops(),0);}
});
const photo=(patch:any={})=>{const payload={period:'2026-10',mode:'real',generatedAt:'2026-12-03T10:00:00.000Z',summary:{consolidated:{personalPool:100,afterPersonal:200}},products:[],sourcePrivate:{draxtonPersonalHash:'a'.repeat(64)}};const {generatedAt,...semantic}=payload;return {id:'11111111-1111-4111-8111-111111111111',month:'2026-10',kind:'PROYECCION',version:3,sourceHash:types.sourceHash({month:'2026-10',kind:'PROYECCION',semantic}),payload,createdAt:'2026-12-03T10:00:00.000Z',...patch};};
test('envelope público limita schema/meses/hash y costes privados; rollback prioritario aunque versión antigua',()=>{
 const raw={schema:PRODUCTION_ANALYTICAL_SCHEMA,references:[],snapshots:[photo()],batch:{key:'fixture'}};assert.equal(validateProductionAnalyticalPayload(raw).snapshots.length,1);
 for(const patch of [{schema:'other'},{snapshots:[photo({month:'2026-12'})]},{snapshots:[photo(),photo()]},{snapshots:[photo({sourceHash:'b'.repeat(64)})]}])assert.throws(()=>validateProductionAnalyticalPayload({...raw,...patch}));
 for(const field of ['employeeId','monthlyCostCents','currentConfig','payroll','imputacionesByMonth'])assert.throws(()=>assertPublicAnalyticalPayload({summary:{[field]:'PRIVATE'}}));
 const old=[{...photo(),version:99},{...photo({month:'2026-11'}),version:4}],rollback=photo({version:1});assert.equal(mergeProductionAnalyticalSnapshots(old,[rollback])[0].version,1);assert.equal(mergeProductionAnalyticalSnapshots(old,[rollback]).length,2);
});
test('main auth guard y writers intactos; nuevos GET/SSR no recalculan y no montan plazas',()=>{
 const auth=readFileSync('lib/rentabilidad/auth.ts','utf8');assert.match(auth,/session.impersonation/);assert.match(auth,/admin.rol !== 'SUPER_ADMIN'/);assert.match(auth,/options.write/);
 for(const route of ['imputaciones','draxton-comision']){const s=readFileSync(`app/api/admin/rentabilidad/${route}/route.ts`,'utf8'),get=s.slice(s.indexOf('export async function GET'),s.indexOf('export async function POST')>0?s.indexOf('export async function POST'):undefined);assert(!/simulateImputaciones|saveImputaciones|rebuildRentabilidadReport/.test(get));}
 const post=readFileSync('app/api/admin/rentabilidad/imputaciones/route.ts','utf8');assert.match(post,/requireRentabilidadAdmin\(\{write:true\}\)/);
 const report=readFileSync('lib/rentabilidad/report.ts','utf8');assert(!report.slice(report.indexOf('export async function getRentabilidadReport')).includes('prepareRentabilidadSources'));assert.match(report,/readOnly=assertRentabilidadReadConfiguration/);
 for(const f of ['DraxtonGrupo','EscenarioPlantilla'])assert(!readFileSync(`app/admin/rentabilidad/${f}.tsx`,'utf8').includes('/plazas'));
});

test('fuentes nativas Date y Decimal se normalizan antes de coste/hash igual que JSON serializado',()=>{
 const raw=[{id:'fixture-contract',estado:'Activo',tipo:'EXTERNALIZACION',fechaInicio:new Date('2026-01-01T00:00:00Z'),fechaFin:null,contratosProveedor:[{id:'fixture-supplier',estado:'Activo',proveedor:'Empresa Consultora',importeMensual:new Prisma.Decimal('12.34'),fechaInicio:new Date('2026-01-01T00:00:00Z')}],personalAsignado:[]}];
 const canonical=canonicalRentabilidadSources(raw),serialized=JSON.parse(JSON.stringify(raw));
 assert.equal(typeof canonical[0].fechaInicio,'string');assert.deepEqual(calculateDraxtonMonthlyCost(canonical,'2026-10',[],[]),calculateDraxtonMonthlyCost(serialized,'2026-10',[],[]));assert.equal(calculateDraxtonMonthlyCost(canonical,'2026-10',[],[]).externalCost,12.34);
});
