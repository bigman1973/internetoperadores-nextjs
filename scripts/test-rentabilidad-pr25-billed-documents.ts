import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';
import { createHash } from 'node:crypto';
import { projectBilledDocuments, normalizeIspBilledMatchText } from '../lib/area1/isp-billed-document-probe';
const original = (Module as any)._load;
let api: typeof import('../lib/area1/isp-advanced-client'), probe: typeof import('../lib/area1/isp-advanced-probe');
try { (Module as any)._load = function(id:string,parent:unknown,main:boolean) { return id==='server-only'?{}:original.call(this,id,parent,main); }; api=require('../lib/area1/isp-advanced-client'); probe=require('../lib/area1/isp-advanced-probe'); } finally { (Module as any)._load=original; }
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',FINANCE_STAGING_SANDBOX:'1',DATABASE_URL:'postgresql://io_staging_finanzas:fixture@127.0.0.1:9/io_staging_finanzas',ISPGESTION_ADVANCED_STAGING_READ_ENABLED:'1',ISPGESTION_ADVANCED_USER:'fixture',ISPGESTION_ADVANCED_PASSWORD:'fixture',ISPGESTION_CF_ACCESS_CLIENT_ID:'fixture',ISPGESTION_CF_ACCESS_CLIENT_SECRET:'fixture',RENTABILIDAD_STAGING_CRON_SECRET:'fixture'};
const row=(n=1)=>({factura:`F26/${n}`,fecha:'2026-11-01',base_imponible:'63.72',lineas_facturas:[{cantidad:'6',precio:'10.62',importe_remesar:'77.10',iva:'13.3812',descripcion:'Nombre privado - Cuota LICENCIA OFFICE 365 de Noviembre',id_articulo:'ART1'}]});
const req=(extra='')=>new Request('https://staging.fixture.invalid/api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=libro&operacion=facturas_avanzadas&periodo=2026-11&pagina=12&campos=billed-match-v2'+extra,{headers:{authorization:'Bearer fixture'}});
test('v2 isolates only invalid document, keeps valid sibling and original ordinal',()=>{
 const r=projectBilledDocuments([row(1),{...row(2),lineas_facturas:[{precio:'NOT_DECIMAL'}]},row(3)]);
 assert.equal(r.processedDocuments,3);assert.deepEqual(r.billedInvoices.map(i=>i.cabecera.factura),['F26/1','F26/3']);assert.deepEqual(r.billedInvoices.map(i=>i.index),[0,2]);assert.equal(r.skipped[0].index,1);assert.equal(r.skipped[0].code,'BILLED_FIELD_INVALID');assert.match(r.skipped[0].invoiceHash!,/^[a-f0-9]{64}$/);
});
test('private descriptions never leave; exact tariff ngram remains usable',()=>{
 const r=projectBilledDocuments([row()]);const h=createHash('sha256').update(normalizeIspBilledMatchText('LICENCIA OFFICE 365')).digest('hex');assert(r.billedInvoices[0].matchHints[0].descriptionMatchHashes.includes(h));assert.equal(r.billedInvoices[0].matchHints[0].articleCode,'ART1');assert.doesNotMatch(JSON.stringify(r),/Nombre privado/);assert.equal(r.billedInvoices[0].lineas_facturas![0].cantidad,'6');assert.equal(r.billedInvoices[0].lineas_facturas![0].precio,'10.62');
});
test('v2 structural/accessor errors remain fatal, no arbitrary field values',()=>{
 assert.throws(()=>projectBilledDocuments([Object.defineProperty(row(),'factura',{get:()=>{throw Error('EXECUTED');}})]));assert.throws(()=>projectBilledDocuments([{...row(),lineas_facturas:{bad:true}}]));assert.throws(()=>projectBilledDocuments(Array.from({length:26},()=>row())));assert.doesNotMatch(JSON.stringify(projectBilledDocuments([{...row(),secret:'PRIVATE_SECRET'}])),/PRIVATE_SECRET/);
});
test('v2 gate allows only fixed 1/10/25, service GET, no arbitrary fields',()=>{
 for(const n of [1,10,25])assert.equal(probe.probeRequestGate(req('&mostrar='+n),env),null);
 for(const extra of ['', '&mostrar=20','&mostrar=26','&mostrar=25&mostrar=25','&mostrar=25&campos_detalle=total_linea','&mostrar=25&filtrar=id'])assert.equal(probe.probeRequestGate(req(extra),env)?.status,400);
 assert.equal(probe.probeRequestGate(req('&mostrar=25'),{...env,VERCEL_ENV:'production'})?.status,404);
});
test('v2 client enforces GET/headers/closed fields and no nested retry',async()=>{
 let calls=0;const c=api.createIspAdvancedClient({env,fetch:(async(u,init)=>{calls++;const url=new URL(String(u));assert.equal(url.origin,'https://isp.internetpanel.net');assert.equal(url.pathname,'/api/facturas_avanzadas/');assert.equal(url.searchParams.get('mostrar'),'25');assert.equal(url.searchParams.get('campos_detalle'),'precio_costo');assert.equal(init?.method,'GET');assert.equal(init?.body,undefined);assert.equal(init?.credentials,'omit');return Response.json([row()]);}) as typeof fetch});
 const r=await c.readBookPage('facturas_avanzadas',{pagina:12,periodo:'2026-11',campos:'billed-match-v2',mostrar:25});assert.equal(r.records.length,1);assert.equal(calls,1);
 const denied=api.createIspAdvancedClient({env,fetch:(async()=>{throw Error('NO_FETCH');}) as typeof fetch});await assert.rejects(async()=>denied.readBookPage('facturas_avanzadas',{pagina:12,periodo:'2026-11',campos:'billed-match-v2'}));
 const failed=api.createIspAdvancedClient({env,fetch:(async()=>{calls++;return new Response('PRIVATE_BODY',{status:502});}) as typeof fetch});await assert.rejects(failed.readBookPage('facturas_avanzadas',{pagina:12,periodo:'2026-11',campos:'billed-match-v2',mostrar:25}),(e:unknown)=>e instanceof api.IspAdvancedError&&e.responseEvidence?.http===502&&!JSON.stringify(e).includes('PRIVATE_BODY'));assert.equal(calls,2);
});
test('v2 probe returns skipped document metadata plus valid siblings, zero writes',async()=>{
 const never=async()=>{throw Error('NO_SIDE_EFFECT');};const r=await probe.runIspAdvancedProbe(req('&mostrar=25'),never,env,never as typeof fetch,undefined,async()=>({records:[row(1),{...row(2),lineas_facturas:[{precio:'BAD'}]},row(3)],envelope:'ARRAY'}));assert.equal(r.status,200);const b=r.body as any;assert.equal(b.recibidos,3);assert.equal(b.skipped.length,1);assert.equal(b.billedInvoices.length,2);assert.equal(b.escriturasISP,0);assert.equal(b.importaciones,0);assert.equal(b.recalculos,0);assert.doesNotMatch(JSON.stringify(b),/Nombre privado/);
});
