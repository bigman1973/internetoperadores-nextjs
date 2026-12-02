import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {createRequire} from 'node:module'
const local=createRequire(import.meta.url)
const transpile=(file:string)=>ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
const probeModule={exports:{} as any}
vm.runInNewContext(transpile('lib/area1/isp-advanced-probe.ts'),{module:probeModule,exports:probeModule.exports,require:(n:string)=>n==='server-only'?{}:local(n),URL,Request,Response,Headers,Buffer,process:{env:{}},setTimeout,clearTimeout})
const baseEnv={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',FINANCE_STAGING_SANDBOX:'1',DATABASE_URL:'postgresql://io_staging_finanzas:fixture@127.0.0.1:9/io_staging_finanzas',ISPGESTION_ADVANCED_STAGING_READ_ENABLED:'1',RENTABILIDAD_STAGING_CRON_SECRET:'fixture',RENTABILIDAD_SYSTEM_ACTOR_ID:'3'}
let count=0
async function run(name:string,patch:any,expected:number){
 const env={...baseEnv,...patch.env};let provider=0,daily=0,queries=0
 const mod={exports:{} as any};const prisma={$queryRaw:async()=>{queries++;return patch.tenant??[{db:'io_staging_finanzas',usuario:'io_staging_finanzas'}]},usuarioAdmin:{findUnique:async()=>patch.actor??{id:3,activo:true,rol:'SUPER_ADMIN'}}}
 vm.runInNewContext(transpile('app/api/cron/rentabilidad-daily/route.ts'),{module:mod,exports:mod.exports,require:(n:string)=>{
  if(n==='next/server')return {NextResponse:{json:(body:any,options:any)=>({body,...options})}}
  if(n==='node:crypto')return local(n)
  if(n==='@/lib/rentabilidad/automation')return {assertAutomationEnabled(){},runRentabilidadDaily(){daily++;throw Error('NO_DAILY')}}
  if(n==='@/lib/area1/isp-advanced-probe')return {probeRequestGate:(r:Request)=>probeModule.exports.probeRequestGate(r,env),runIspAdvancedProbe(){throw Error('NO_PROVIDER')}}
  if(n==='@/lib/prisma')return {default:prisma}
  if(n==='@prisma/client')return {Prisma:{sql(){return 'FIXTURE_SELECT'}}}
  if(n==='@/lib/area1/isp-advanced-client')return {createIspAdvancedClient(){provider++;throw Error('NO_PROVIDER')}}
  throw Error('UNEXPECTED_IMPORT')
 },process:{env},Buffer,URL,Request,fetch:()=>{throw Error('NO_NETWORK')}})
 const req=new Request('https://staging.fixture.invalid/api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=libro&operacion=facturas_avanzadas&pagina=0&periodo=2026-10',{headers:{authorization:'Bearer fixture',...patch.headers}});Object.defineProperty(req,'nextUrl',{value:new URL(req.url)})
 const result=await mod.exports.GET(req);assert.equal(result.status,expected,name);assert.equal(provider,0,name);assert.equal(daily,0,name);assert.equal(result.headers['Cache-Control'],'private, no-store');if(patch.noDB)assert.equal(queries,0,name);console.log('PASS',name);count++
}
async function main(){
 await run('sin Bearer', {headers:{authorization:''},noDB:true},401)
 await run('Bearer incorrecto',{headers:{authorization:'Bearer other'},noDB:true},401)
 await run('cookie rechazada',{headers:{cookie:'fixture'},noDB:true},403)
 await run('actuación rechazada',{headers:{'x-io-acting-session':'fixture'},noDB:true},403)
 await run('Production rechazada antes de BD',{env:{VERCEL_ENV:'production'},noDB:true},404)
 await run('rama main rechazada',{env:{VERCEL_GIT_COMMIT_REF:'main'},noDB:true},404)
 await run('tenant runtime distinto',{tenant:[{db:'railway',usuario:'postgres'}]},404)
 await run('usuario BD distinto',{tenant:[{db:'io_staging_finanzas',usuario:'postgres'}]},404)
 await run('actor inactivo',{actor:{id:3,activo:false,rol:'SUPER_ADMIN'}},403)
 await run('actor Gerente',{actor:{id:3,activo:true,rol:'GERENTE'}},403)
 await run('actor distinto',{actor:{id:4,activo:true,rol:'SUPER_ADMIN'}},403)
 console.log(`ISP_LIBRO_RUTA_PASS ${count}/${count}; cero proveedor, diario y sesiones reales`)
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
