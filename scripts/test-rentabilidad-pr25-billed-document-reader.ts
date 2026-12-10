import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {projectBilledDocuments} from '../lib/area1/isp-billed-document-probe';
import {readBilledDocuments,type BilledDocumentPage,type BilledDocumentCheckpoint} from '../lib/area1/isp-billed-document-reader';
const raw=(i:number)=>({factura:`F26/${i+1}`,fecha:'2026-11-01',base_imponible:'3.00',lineas_facturas:[{cantidad:'2',precio:'1.50',iva:'0.63',importe_remesar:'3.63',descripcion:'Cuota fibra'}]});
const manifest=Array.from({length:14},(_,p)=>projectBilledDocuments(Array.from({length:Math.min(25,346-p*25)},(_,i)=>raw(p*25+i))).billedInvoices).flat();
const page=(p:number,b:1|25):BilledDocumentPage=>{const rows=Array.from({length:Math.min(b,346-p*b)},(_,i)=>raw(p*b+i));const r=projectBilledDocuments(rows);return {http:200,records:r.billedInvoices,received:rows.length,skipped:r.skipped};};
const pause=async(n:number)=>assert([1000,2000,3000].includes(n));
test('resume301 in25 page12/13, closure is known manifest, no terminal claim',async()=>{
 const called:number[]=[];let save:BilledDocumentCheckpoint|undefined;const r=await readBilledDocuments({initial:manifest.slice(0,300),manifest,startDocument:301,pause,read:async(p,b)=>{called.push(p);assert.equal(b,25);return page(p,b);},checkpoint:async s=>{save=structuredClone(s);}});assert.deepEqual(called,[12,13]);assert.equal(r.readInvoices,346);assert.equal(r.manifestComplete,true);assert.equal(r.terminalVerified,false);assert.equal(r.nextDocument,347);assert.equal(save!.nextDocument,347);assert.equal(r.ispWrites,0);
});
test('502 waits twice then succeeds without losing checkpoint',async()=>{
 let calls=0;const waits:number[]=[];const r=await readBilledDocuments({initial:manifest.slice(0,300),manifest,startDocument:301,pause:async ms=>{waits.push(ms);},read:async(p,b)=>{calls++;return calls<3?{http:502,records:[],received:0,skipped:[],code:'ISP_ADVANCED_HTTP_ERROR'}:page(p,b);}});assert.equal(r.readInvoices,346);assert.deepEqual(waits,[1000,2000,3000,1000]);assert.equal(r.retries,2);
});
test('invalid321 is retried individually then skipped;322 onwards continue',async()=>{
 let singles=0;const h=createHash('sha256').update('F26/321').digest('hex');const r=await readBilledDocuments({initial:manifest.slice(0,300),manifest,startDocument:301,pause,read:async(p,b)=>{
  if(b===1){assert.equal(p,320);singles++;return{http:200,records:[],received:1,skipped:[{index:0,code:'BILLED_FIELD_INVALID',invoiceHash:h}]};}
  const r=page(p,b);return p===12?{...r,records:r.records.filter(v=>v.index!==20),skipped:[{index:20,code:'BILLED_FIELD_INVALID',invoiceHash:h}]}:r;
 }});assert.equal(singles,3);assert.equal(r.readInvoices,345);assert.deepEqual(r.skipped,[{document:321,invoice:'F26/321',code:'BILLED_FIELD_INVALID'}]);assert.equal(r.nextDocument,347);assert.equal(r.manifestComplete,true);assert.equal(r.invoices.at(-1)!.cabecera.factura,'F26/346');
});
test('checkpoint311 resumes partial page without adding300 again',async()=>{
 const r=await readBilledDocuments({initial:manifest.slice(0,310),manifest,startDocument:311,pause,read:async(p,b)=>page(p,b)});assert.equal(r.readInvoices,346);assert.equal(r.addedInvoices,36);assert.equal(new Set(r.invoices.map(i=>i.cabecera.factura)).size,346);
});
test('completed checkpoint with prior skip is reusable with no GET',async()=>{
 const r=await readBilledDocuments({initial:manifest.filter((_,i)=>i!==320),previousSkipped:[{document:321,invoice:'F26/321',code:'BILLED_FIELD_INVALID'}],manifest,startDocument:347,pause,read:async()=>{throw Error('NO_GET');}});assert.equal(r.readInvoices,345);assert.equal(r.manifestComplete,true);
});
test('source-change, missing document or wrong skipped identity abort without zero invoice',async()=>{
 await assert.rejects(readBilledDocuments({initial:manifest.slice(0,300),manifest,startDocument:301,pause,read:async()=>({...page(12,25),received:24})}),/BILLED_PAGE_CENSUS_CHANGED/);
 const p=page(12,25);await assert.rejects(readBilledDocuments({initial:manifest.slice(0,300),manifest,startDocument:301,pause,read:async()=>({...p,records:[{...p.records[0],cabecera:{...p.records[0].cabecera,base_imponible:'4.00'}},...p.records.slice(1)]})}),/BILLED_SOURCE_CHANGED/);
 await assert.rejects(readBilledDocuments({initial:manifest.slice(0,300),manifest,startDocument:301,pause,read:async()=>({...p,records:p.records.slice(1),skipped:[{index:0,code:'BILLED_FIELD_INVALID',invoiceHash:'bad'}]})}),/BILLED_SKIP_SOURCE_CHANGED/);
});
