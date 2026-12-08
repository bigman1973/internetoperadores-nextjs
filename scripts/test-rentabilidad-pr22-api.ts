import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {NextRequest} from 'next/server';
import {z} from 'zod';
import {monthSchema,RentabilidadError} from '../lib/rentabilidad/types';
import {defaultRedComponentesConfig,redComponentesConfigSchema} from '../lib/rentabilidad/red-componentes';
const config=defaultRedComponentesConfig(),url='https://staging.internetoperadores.com/api/admin/rentabilidad/red-componentes';
const transpile=(text:string)=>ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function harness({production=false,nativeProduction=false,unauthorized=false}:{production?:boolean;nativeProduction?:boolean;unauthorized?:boolean}={}){
  const calls={auth:0,simulate:0,save:0,read:0};
  const m={exports:{} as any};
  const sharedSource=readFileSync('app/api/admin/rentabilidad/_shared.ts','utf8');
  const jsonCode=sharedSource.slice(sharedSource.indexOf('export async function readJson('),sharedSource.indexOf('const commonRule ='));
  const j={exports:{} as any};vm.runInNewContext(transpile(jsonCode),{module:j,exports:j.exports,RentabilidadError,Buffer,URL});
  const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
  vm.runInNewContext(transpile(readFileSync('app/api/admin/rentabilidad/red-componentes/route.ts','utf8')),{module:m,exports:m.exports,Buffer,require(name:string){
    if(name==='zod')return {z};if(name.endsWith('/types'))return {monthSchema,RentabilidadError};
    if(name.endsWith('/auth'))return {requireRentabilidadAdmin:async()=>{calls.auth++;return unauthorized?{error:reply({error:'unauthorized'},401)}:{userId:4};}};
    if(name.endsWith('/red-componentes'))return {redComponentesConfigSchema};
    if(name.endsWith('/red-componentes-production'))return {redComponentesProductionConfigured:()=>nativeProduction,requireProductionRedComponentesAdmin:async()=>{calls.auth++;return unauthorized?{error:reply({error:'unauthorized'},401)}:{userId:3};}};
    if(name.endsWith('/red-componentes-store'))return {assertRedComponentesRuntime(){if(production)throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED',404);},getRedComponentesConfig:async()=>{calls.read++;return {};},simulateRedComponentes:async()=>{calls.simulate++;return {simulationToken:'a'.repeat(64)};},saveRedComponentes:async()=>{calls.save++;return {saved:true};}};
    if(name==='../_shared')return {reply,readJson:j.exports.readJson,failure:(e:any)=>reply({code:e.code},e instanceof RentabilidadError?e.status:e instanceof z.ZodError||e instanceof SyntaxError?400:500)};
    throw Error('NO_NETWORK_OR_DATABASE_IMPORT:'+name);
  }});
  return {api:m.exports,calls};
}
function request(body:unknown,headers:Record<string,string>={}){return new NextRequest(url,{method:'POST',headers:{origin:new URL(url).origin,'content-type':'application/json',...headers},body:JSON.stringify(body)});}
test('API Production y cabeceras falsas se rechazan antes de sesión o almacén',async()=>{
  const p=harness({production:true});assert.equal((await p.api.POST(request({}))).status,404);assert.equal(p.calls.auth,0);
  for(const header of ['x-io-actor-id','x-io-target-id','x-io-acting-session','x-io-impersonation-context']){const h=harness();assert.equal((await h.api.POST(request({},{[header]:'3'}))).status,403);assert.equal(h.calls.auth,0);}
});
test('API mantiene misma origen, JSON y límite real de 65536 bytes antes de simular',async()=>{
  for(const headers of [{origin:'https://other.invalid'},{'content-type':'text/plain'},{'content-length':'65537'}]){const h=harness(),r=await h.api.POST(request({action:'SIMULAR',month:'2026-11',config},headers));assert.ok([403,415,413].includes(r.status));assert.equal(h.calls.simulate,0);}
});
test('API strict rechaza campos extra, mes inválido, config incompleta y confirmación inválida',async()=>{
  for(const body of [{action:'SIMULAR',month:'2026-11',config,actorId:3},{action:'SIMULAR',month:'2026-13',config},{action:'SIMULAR',month:'2026-11',config:{}},{action:'GUARDAR',month:'2026-11',config,simulationToken:'a'.repeat(64),confirmation:'APLICAR'}]){const h=harness();assert.equal((await h.api.POST(request(body))).status,400);assert.equal(h.calls.simulate+h.calls.save,0);}
});
test('API no consulta datos sin autorización y rechaza parámetros GET duplicados o ajenos',async()=>{
  const h=harness({unauthorized:true});assert.equal((await h.api.GET(new NextRequest(url+'?month=2026-11'))).status,401);assert.equal(h.calls.read,0);
  for(const query of ['?month=2026-11&month=2026-12','?month=2026-11&actorId=3']){const h=harness();assert.equal((await h.api.GET(new NextRequest(url+query))).status,400);assert.equal(h.calls.read,0);}
});
test('API SIMULAR válida llama exactamente una vez, nunca guarda ni prepara cachés',async()=>{const h=harness();assert.equal((await h.api.POST(request({action:'SIMULAR',month:'2026-11',config}))).status,200);assert.equal(h.calls.simulate,1);assert.equal(h.calls.save,0);});

test('Production exacta guarda y refresca solo GET, sin importación de preparadores ni motor',async()=>{
  const h=harness({nativeProduction:true}),r=await h.api.POST(request({action:'GUARDAR',month:'2026-11',config,simulationToken:'a'.repeat(64),confirmation:'GUARDAR_RED_COMPONENTES'},{'sec-fetch-site':'same-origin'}));
  assert.equal(r.status,200);assert.equal(h.calls.save,1);assert.equal(h.calls.read,1);assert.equal(h.calls.auth,1);
  assert.equal((await r.json()).pendingRecalculation,false);
});
test('Production exige HTTPS, origen propio, fetch-site y sin headers de identidad antes de auth',async()=>{
  for(const headers of [{},{'sec-fetch-site':'cross-site'},{'sec-fetch-site':'same-origin',origin:'https://evil.invalid'},{'sec-fetch-site':'same-origin','next-action':'x'},{'sec-fetch-site':'same-origin','x-io-user-id':'3'}]){
    const h=harness({nativeProduction:true});assert.equal((await h.api.POST(request({action:'SIMULAR',month:'2026-11',config},headers))).status,403);assert.equal(h.calls.auth,0);
  }
  const h=harness({nativeProduction:true});assert.equal((await h.api.GET(new NextRequest('http://synthetic.invalid/api/admin/rentabilidad/red-componentes?month=2026-11'))).status,403);assert.equal(h.calls.auth,0);
});
test('La procedencia de promoción nunca entra por HTTP y SIMULAR Production no escribe',async()=>{
  const h=harness({nativeProduction:true});assert.equal((await h.api.POST(request({action:'SIMULAR',month:'2026-11',config},{'sec-fetch-site':'same-origin'}))).status,200);assert.equal(h.calls.save+h.calls.read,0);
  for(const extra of [{provenance:{sourceVersion:3}},{execution:{method:'ASSISTED_USER_INSTRUCTION'}}]){
    const h=harness({nativeProduction:true});assert.equal((await h.api.POST(request({action:'SIMULAR',month:'2026-11',config,...extra},{'sec-fetch-site':'same-origin'}))).status,400);assert.equal(h.calls.simulate,0);
  }
});
