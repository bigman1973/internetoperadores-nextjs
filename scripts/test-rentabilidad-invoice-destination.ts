import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { InvoiceIntakeError } from '../lib/rentabilidad/invoice-helpers';
import { withInvoiceDestinationEndpoint, withInvoiceEndpoint, assertInvoiceProviderAuthority, assertInvoiceRequest, invoiceFailure } from '../lib/rentabilidad/invoice-permissions';
import { area4RegisteredSurface } from '../lib/area4/section-registry';
import type { InvoiceDestination } from '../lib/rentabilidad/invoice-destination';

const SITE='tenant.sharepoint.com,site-guid,web-guid',DRIVE='drive-pinned';
const SITE_URL='https://tenant.sharepoint.com/sites/Finance',LIBRARY=`${SITE_URL}/Documents`;
const FOLDER='STAGING_FINANZAS_NO_CONTABILIZAR/Facturas';
type Options={env?:Record<string,string|undefined>;missing?:boolean;revokeAt?:number;driftAt?:number;mutate?:(body:Record<string,unknown>,ordinal:number)=>void;status?:number};
function probe(options:Options={}){
  const env:Record<string,string|undefined>={NODE_ENV:'production',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',SHAREPOINT_SITE_ID:SITE,SHAREPOINT_DRIVE_ID:DRIVE,...options.env};
  const calls:Array<{url:string;method:string}>=[];
  let authority=0,finance=0,lastAuthority=0,lastFinance=0;
  const code=ts.transpileModule(fs.readFileSync('lib/rentabilidad/invoice-destination.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const mod={exports:{} as {getInvoiceDestination:()=>Promise<InvoiceDestination>}};
  const runtime=()=>{if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='staging')throw new InvoiceIntakeError('INVOICE_STAGING_REQUIRED',404);};
  const fakeFetch=async(value:string,init:RequestInit)=>{
    assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');
    assert(init.signal);assert.equal(new Headers(init.headers).get('authorization'),'Bearer fake-token');
    assert(authority>lastAuthority);assert(finance>lastFinance);lastAuthority=authority;lastFinance=finance;
    const url=new URL(value);assert.equal(url.origin,'https://graph.microsoft.com');
    assert(!/\/(content|copy|children|delta|search)\b/.test(url.pathname));
    calls.push({url:value,method:init.method!});
    if(options.driftAt===calls.length)env.SHAREPOINT_DRIVE_ID='changed-drive';
    let body:Record<string,unknown>;
    const path=decodeURIComponent(url.pathname);
    if(path===`/v1.0/sites/${SITE}`)body={id:SITE,displayName:'Finanzas',webUrl:SITE_URL};
    else if(path===`/v1.0/sites/${SITE}/drives/${DRIVE}`)body={id:DRIVE,name:'Documentos',webUrl:LIBRARY,parentReference:{siteId:SITE}};
    else if(path===`/v1.0/drives/${DRIVE}/root:/${FOLDER}`)body={id:'folder',name:'Facturas',folder:{},parentReference:{driveId:DRIVE},webUrl:`${LIBRARY}/${FOLDER}`};
    else throw Error('Unexpected metadata route');
    options.mutate?.(body,calls.length);
    return new Response(JSON.stringify(body),{status:options.status??(options.missing&&calls.length===3?404:200)});
  };
  vm.runInNewContext(code,{exports:mod.exports,module:mod,process:{env},URL,AbortSignal,fetch:fakeFetch,require:(name:string)=>{
    if(name==='./invoice-helpers')return {InvoiceIntakeError};
    if(name==='./invoice-permissions')return {assertInvoiceRuntime:runtime,assertInvoiceDestinationAuthority:async()=>{authority++;if(options.revokeAt===authority)throw new InvoiceIntakeError('INVOICE_ACCESS_REVOKED',403);return 3;}};
    if(name==='../finanzas/finance-runtime-safety')return {assertFinanceRuntimeReady:async()=>{finance++;}};
    if(name==='../finanzas/microsoft-graph')return {getAccessToken:async()=>{assert(authority>0);assert(finance>0);return 'fake-token';}};
    throw Error(`Unexpected import ${name}`);
  }},{filename:'invoice-destination.ts'});
  assert.equal(calls.length,0,'Import is inert');
  return {read:mod.exports.getInvoiceDestination,calls};
}
const denied=(code:string)=>(error:unknown)=>error instanceof InvoiceIntakeError&&error.code===code;
test('metadata is exactly three GETs, returns effective names and never exposes pins/token',async()=>{
  const p=probe(),r=await p.read();assert.equal(p.calls.length,3);assert.equal(r.site.name,'Finanzas');assert.equal(r.library.name,'Documentos');assert.equal(r.folderExists,true);assert.equal(r.stagingOnly,true);
  assert.equal(r.folderPath,`${FOLDER}/{proveedor}/{año_servicio}/{mes_servicio}`);
  assert(!JSON.stringify(r).includes('fake-token'));assert(!JSON.stringify(r).includes(SITE));assert(!JSON.stringify(r).includes(DRIVE));
});
test('missing staging folder is reported without creating it',async()=>{const p=probe({missing:true});assert.equal((await p.read()).folderExists,false);assert.equal(p.calls.length,3);});
test('missing/conflicting pins reject before token or network',async()=>{
  for(const env of [{SHAREPOINT_SITE_ID:''},{SHAREPOINT_DRIVE_ID:''},{DRIVE_ID:'other-drive'}]){const p=probe({env});await assert.rejects(p.read,denied('INVOICE_B1_PINS_REQUIRED'));assert.equal(p.calls.length,0);}
});
test('Production and other branches fail before network',async()=>{
  for(const env of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'other'}]){const p=probe({env});await assert.rejects(p.read,denied('INVOICE_STAGING_REQUIRED'));assert.equal(p.calls.length,0);}
});
test('revoked authority stops the next GET and changed pins never get reused',async()=>{
  const revoked=probe({revokeAt:3});await assert.rejects(revoked.read,denied('INVOICE_ACCESS_REVOKED'));assert.equal(revoked.calls.length,1);
  const changed=probe({driftAt:1});await assert.rejects(changed.read,denied('INVOICE_DESTINATION_CHANGED'));assert.equal(changed.calls.length,1);
});
test('wrong site/drive, unrelated library, hostile URLs and wrong folder are rejected',async()=>{
  const changes:Array<(body:Record<string,unknown>,ordinal:number)=>void>=[
    (b,n)=>{if(n===1)b.id='wrong';},(b,n)=>{if(n===2)b.id='wrong';},
    (b,n)=>{if(n===1)b.webUrl='https://evil.test/sites/Finance';},
    (b,n)=>{if(n===2)b.webUrl='https://tenant.sharepoint.com/sites/FinanceOther/Documents';},
    (b,n)=>{if(n===2)b.parentReference={siteId:'wrong'};},
    (b,n)=>{if(n===3)b.parentReference={driveId:'wrong'};},
    (b,n)=>{if(n===3)b.webUrl=`${LIBRARY}/Other/Facturas`;},
    (b,n)=>{if(n===3)b.folder=undefined;},
  ];for(const mutate of changes)await assert.rejects(probe({mutate}).read,denied('INVOICE_DESTINATION_INVALID'));
});
test('provider errors are not mistaken for an absent folder',async()=>{await assert.rejects(probe({status:403}).read,denied('INVOICE_DESTINATION_UNAVAILABLE'));});
test('administrative surface is exact, staging-only and read-only',()=>{
  const surface=area4RegisteredSurface('/api/admin/rentabilidad/invoices/destination','api');assert(surface);assert.deepEqual(surface.surface.actions,['V']);assert.deepEqual(surface.surface.availability,{stagingOnly:true});assert.equal(surface.baseline,false);
  assert.equal(area4RegisteredSurface('/api/admin/rentabilidad/invoices/destination/other','api'),null);
});
test('read endpoint rejects mutations, queries, wrong paths and forged actors',async()=>{
  const access={actorId:3,canUpload:true,canManagePermissions:true};
  const url='https://staging.example.test/api/admin/rentabilidad/invoices/destination';
  assert.equal(await withInvoiceDestinationEndpoint(new Request(url),access,async()=>42),42);
  for(const [path,method] of [[url,'POST'],[`${url}?year=2026`,'GET'],[`${url}/other`,'GET']] as const)await assert.rejects(()=>withInvoiceDestinationEndpoint(new Request(path,{method}),access,async()=>42),denied('INVOICE_ENDPOINT_REQUIRED'));
  await assert.rejects(()=>withInvoiceDestinationEndpoint(new Request(url,{headers:{'x-io-actor-id':'3'}}),access,async()=>42),denied('INVOICE_IMPERSONATION_FORBIDDEN'));
  await assert.rejects(()=>withInvoiceEndpoint(new Request(url,{method:'POST',headers:{origin:'https://staging.example.test'}}),access,async()=>42),denied('INVOICE_ENDPOINT_REQUIRED'));
});
test('read scope cannot confer upload or annul authority',async()=>{
  const previous={...process.env};Object.assign(process.env,{DATABASE_URL:'postgresql://io_staging_finanzas:synthetic@127.0.0.1:9/io_staging_finanzas',FINANCE_STAGING_SANDBOX:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',RENTABILIDAD_ENABLED:'1',FINANCE_EXTERNAL_ACTIONS_DISABLED:'1',IO_PRODUCTION_READ_ONLY:'0',FINANCE_DEPLOYMENT_READ_ONLY:'0'});
  try{const access={actorId:3,canUpload:true,canManagePermissions:true};for(const op of ['upload','annul'] as const)await assert.rejects(()=>withInvoiceDestinationEndpoint(new Request('https://staging.example.test/api/admin/rentabilidad/invoices/destination'),access,()=>assertInvoiceProviderAuthority(op)),denied('INVOICE_ENDPOINT_REQUIRED'));}
  finally{for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous);}
});
test('actual proxy delegates exact destination GET to live documentary ACL, not the owner escape hatch',async()=>{
  const proxy=fs.readFileSync('proxy.js','utf8');
  const start=proxy.indexOf("    if (['/admin/rentabilidad/facturas-faltantes'",proxy.indexOf('// Fase 1: invoice delegation'));
  const end=proxy.indexOf('    if (policy.isArea4OwnerOnlyArea',start);assert(start>0&&end>start);
  const gate=proxy.slice(start,end).replace("const invoices = await import('@/lib/rentabilidad/invoice-permissions');",'const invoices = dependencies;');
  const evaluate=new Function('dependencies','privateBoundary','request','pathname','isImpersonating','isApi','principal','prisma',`return (async()=>{${gate}return 'OUTSIDE_DOCUMENTAL_GATE';})()`);
  let accessCalls=0,revoked=false;const dependencies={
    assertInvoiceRuntime(write:boolean){assert.equal(write,false);},
    assertInvoiceRequest, invoiceFailure,
    async invoiceLiveAccess(_query:unknown,actorId:number){accessCalls++;assert.equal(actorId,7);if(revoked)throw new InvoiceIntakeError('INVOICE_ACCESS_DENIED',403);return {canUpload:true,canManagePermissions:false};},
  };
  const run=(path='/api/admin/rentabilidad/invoices/destination',method='GET',headers={},acting=false)=>{
    const request=Object.assign(new Request(`https://staging.example.test${path}`,{method,headers}),{nextUrl:new URL(`https://staging.example.test${path}`)});
    return evaluate(dependencies,(body:unknown,status:number)=>({body,status}),request,request.nextUrl.pathname,acting,true,{id:7,rol:'GESTOR'},{}) as Promise<null|{status:number}|string>;
  };
  assert.equal(await run(),null);assert.equal(accessCalls,1);
  for(const method of ['POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])assert.deepEqual((await run(undefined,method) as {status:number}).status,405);
  assert.equal((await run('/api/admin/rentabilidad/invoices/destination?year=2026') as {status:number}).status,400);assert.equal(accessCalls,1);
  assert.equal(await run('/api/admin/rentabilidad/invoices/destination/other'),'OUTSIDE_DOCUMENTAL_GATE');
  assert.equal((await run(undefined,'GET',{},true) as {status:number}).status,403);
  assert.equal((await run(undefined,'GET',{'next-action':'forged'}) as {status:number}).status,403);
  const forged=await run(undefined,'GET',{'x-io-actor-id':'3'}) as Response;
  assert.equal(forged.status,403);assert.equal((await forged.json()).code,'INVOICE_IMPERSONATION_FORBIDDEN');assert.equal(accessCalls,1);
  revoked=true;const deniedAccess=await run() as Response;
  assert.equal(deniedAccess.status,403);assert.equal((await deniedAccess.json()).code,'INVOICE_ACCESS_DENIED');assert.equal(accessCalls,2);
});
