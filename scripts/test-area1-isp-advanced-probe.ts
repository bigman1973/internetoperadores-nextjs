import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'
const local=createRequire(import.meta.url), file=path.resolve('lib/area1/isp-advanced-probe.ts')
const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
const module={exports:{} as any}
vm.runInNewContext(compiled,{module,exports:module.exports,require:(name:string)=>name==='server-only'?{}:local(name),URL,Request,Response,Headers,Buffer,AbortSignal,TextDecoder,process:{env:{}},setTimeout,clearTimeout})
const {probeRequestGate,projectProbeRecords,runIspAdvancedProbe}=module.exports
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',FINANCE_STAGING_SANDBOX:'1',ISPGESTION_ADVANCED_STAGING_READ_ENABLED:'1',DATABASE_URL:'postgresql://io_staging_finanzas:fixture@127.0.0.1:9/io_staging_finanzas',RENTABILIDAD_STAGING_CRON_SECRET:'FIXTURE_NOT_REAL',ISPGESTION_CF_ACCESS_CLIENT_ID:'FIXTURE_ID',ISPGESTION_CF_ACCESS_CLIENT_SECRET:'FIXTURE_SECRET'}
const base='https://staging.fixture.invalid/api/cron/rentabilidad-daily'
const request=(query='diagnostico=isp-avanzada',headers:Record<string,string>={})=>new Request(`${base}?${query}`,{headers:{authorization:'Bearer FIXTURE_NOT_REAL',...headers}})
let passed=0
const test=(name:string,fn:()=>void)=>{fn();passed++;console.log('PASS',name)}
async function main(){
 test('guardia válida de servicio solo staging',()=>assert.equal(probeRequestGate(request(),env),null))
 for(const patch of [{VERCEL_ENV:'production'},{VERCEL_ENV:'development'},{VERCEL_GIT_COMMIT_REF:'main'},{FINANCE_STAGING_SANDBOX:'0'},{ISPGESTION_ADVANCED_STAGING_READ_ENABLED:'0'},{DATABASE_URL:'postgresql://postgres:fixture@127.0.0.1:9/railway'}])test('niega entorno '+JSON.stringify(patch),()=>assert.equal(probeRequestGate(request(),{...env,...patch}).status,404))
 test('sin Bearer',()=>assert.equal(probeRequestGate(new Request(`${base}?diagnostico=isp-avanzada`),env).status,401))
 test('Bearer falso',()=>assert.equal(probeRequestGate(request(undefined,{authorization:'Bearer WRONG'}),env).status,401))
 for(const header of ['cookie','x-io-acting-session','x-io-impersonation-context'])test('sin sesión/actuación '+header,()=>assert.equal(probeRequestGate(request(undefined,{[header]:'fixture'}),env).status,403))
 for(const query of ['diagnostico=otro','diagnostico=isp-avanzada&modo=sync','diagnostico=isp-avanzada&modo=lectura&operacion=borrar_cliente','diagnostico=isp-avanzada&url=https://other.invalid','diagnostico=isp-avanzada&pagina=3','diagnostico=isp-avanzada&pagina=1&pagina=2'])test('rechaza entrada '+query,()=>assert.equal(probeRequestGate(request(query),env).status,400))
 test('limita a tres filas y no expone PII ni objetos anidados',()=>{const rows=Array.from({length:5},()=>({id:7,codigo:'000014',nombre:'PII',email:'PII',NIF:'PII',iban:'PII',total:'7.00',nested:{PII:'PII'}}));const projected=projectProbeRecords(rows);assert.equal(projected.length,3);assert.equal(JSON.stringify(projected).includes('PII'),false)})
 let reads=0,network=0
 const read=async(operation:string,params:any)=>{reads++;assert.equal(operation,'facturacion');assert.deepEqual(JSON.parse(JSON.stringify(params)),{mostrar:3,pagina:1});return {records:[{id:2,importe:'9.50',nombre:'NO_OUTPUT'}]}}
 const r=await runIspAdvancedProbe(request('diagnostico=isp-avanzada&modo=lectura&operacion=facturacion'),read,env,async()=>{network++;throw Error('NO_NETWORK')})
 test('lectura de cuotas sin inventar fecha_fin',()=>{assert.equal(r.status,200);assert.equal(reads,1);assert.equal(network,0);assert.equal(JSON.stringify(r).includes('NO_OUTPUT'),false);assert.equal(r.body.importaciones,0);assert.equal(r.body.recalculos,0)})
 const before=reads;await runIspAdvancedProbe(request(),read,{...env,VERCEL_ENV:'production'},async()=>{network++;throw Error('NO_NETWORK')})
 test('Production no llama reader ni fetch',()=>{assert.equal(reads,before);assert.equal(network,0)})
 const seen:any[]=[]
 const fetcher=async(url:string,options:any)=>{seen.push({url,...options});const u=new URL(url);const auth=!!options.headers['CF-Access-Client-Id'];if(!auth)return new Response('DENIED',{status:403});if(options.method!=='GET')return new Response('',{status:405});if(u.pathname!=='/healthz')return new Response('',{status:403});return Response.json({estado:'PUENTE_LOCAL_OK',isp_verificado:false})}
 const bridge=await runIspAdvancedProbe(request(),read,env,fetcher)
 test('siete pruebas inofensivas del puente sin Basic ni mutaciones ISP',()=>{assert.equal(bridge.body.pruebas.length,7);assert.equal(bridge.body.pruebas.every((x:any)=>x.ok),true);assert.equal(seen.length,7);assert.equal(seen.some(x=>Object.keys(x.headers).includes('Authorization')),false);assert.equal(seen.filter(x=>x.method!=='GET').every(x=>new URL(x.url).pathname==='/healthz'),true);assert.equal(bridge.body.whitelistVpsCompletaAcreditada,false)})
 const route=fs.readFileSync('app/api/cron/rentabilidad-daily/route.ts','utf8')
 test('rama diagnóstica retorna antes del diario y conserva Bearer, tenant y actor vivos',()=>{const start=route.indexOf("if (request.nextUrl.searchParams.has('diagnostico'))");const daily=route.indexOf('await runRentabilidadDaily(actorId)');assert.ok(start>route.indexOf('timingSafeEqual(Buffer.from(actual)'));assert.ok(daily>start);const branch=route.slice(start,daily);assert.ok(branch.includes('SELECT current_database()'));assert.ok(branch.includes('activo:true,rol:true'));assert.ok(branch.includes('actor.id!==actorId'));assert.ok(branch.includes('return NextResponse.json(result.body'));assert.equal(/appendRun|importInitial|synchronizeRentabilidad|confirmarBloque/.test(branch),false)})
 console.log(`ISP_ADVANCED_PROBE_PASS ${passed}/${passed}; pruebas sin HTTP/BD reales`)
}
main().catch(error=>{console.error(error instanceof Error?error.message:'FAILED');process.exitCode=1})

async function familiesTest(){
 const seen:any[]=[]
 const result=await runIspAdvancedProbe(request('diagnostico=isp-avanzada&modo=familias'),async()=>{throw Error('NO_DATA_READER')},env,async(url:string,options:any)=>{seen.push({url,...options});return new Response('DENIED_BY_ISP_NO_BASIC',{status:200})})
 assert.equal(result.body.pruebas.length,12);assert.equal(result.body.pruebas.every((r:any)=>r.ok),true);assert.equal(result.body.familiasPositivasComprobadas,true)
 assert.equal(new Set(seen.map(r=>new URL(r.url).pathname)).size,12);assert.equal(seen.every(r=>r.method==='GET'&&!r.body&&!Object.keys(r.headers).some(k=>k.toLowerCase()==='authorization')),true)
 assert.equal(JSON.stringify(result).includes('DENIED_BY_ISP_NO_BASIC'),false)
 const projected=projectProbeRecords([{ID:3,CODIGO:'000014',Base_imponible:'3.00',EMAIL:'PII',CIF:'PII',NOMBRE:'PII'}]);assert.equal(projected[0].CODIGO,'000014');assert.equal(projected[0].Base_imponible,'3.00');assert.equal(JSON.stringify(projected).includes('PII'),false)
 console.log('ISP_ADVANCED_FAMILIES_PASS 2/2; doce rutas fijas sin Basic, sin BD ni HTTP reales')
}
familiesTest().catch(error=>{console.error(error instanceof Error?error.message:'FAILED');process.exitCode=1})
