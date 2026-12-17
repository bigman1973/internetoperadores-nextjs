import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Panel, { invoiceEstimateLabel, invoiceMissingMessage } from '../app/admin/rentabilidad/InvoiceMissingPanel';
import { reconciliationInvoiceLines } from '../lib/rentabilidad/reconciliation';
import type { InvoiceMatrixResponse, InvoiceMatrixRow } from '../lib/rentabilidad/invoice-types';
// Offline only: no database, provider calls, credentials, users or sessions.
const row: InvoiceMatrixRow = {providerKey:'GOOGLE_WORKSPACE',providerLabel:'Google Workspace',serviceMonth:'2026-11',status:'ESTIMADO',version:0,estimatedAmountCents:'107447',estimateBasis:'ULTIMA_CUOTA_CONOCIDA_SERVICIO_ANTERIOR',missing:true,notice:'',invoices:[]};
const data: InvoiceMatrixResponse = {ok:true,schema:'rentabilidad-invoice-intake-v1',year:2026,canUpload:true,canManagePermissions:false,rows:[row]};
test('exact cents and missing notice never certify an estimated invoice',()=>{assert.equal(invoiceEstimateLabel('107447'),'1074,47 €');assert.equal(invoiceEstimateLabel(null),'Sin cuota conocida · revisar regla');assert.equal(invoiceEstimateLabel('0'),'0,00 €');assert.equal(invoiceMissingMessage(row),'Falta factura: Google Workspace · 2026-11');});
test('monthly compact initial state is immediately readable and has upload + matrix link',()=>{const html=renderToStaticMarkup(<Panel period="2026-11" compact initialData={data}/>);assert.match(html,/Falta factura: Google Workspace/);assert.match(html,/Adjuntar factura/);assert.match(html,/Ver todos los proveedores y meses/);assert.match(html,/Importe orientativo/);assert.doesNotMatch(html,/Cargando informe/);});
test('number year matches full twelve-month matrix; December remains open',()=>{const html=renderToStaticMarkup(<Panel initialData={data}/>);assert.match(html,/Google Workspace/);assert.match(html,/Dic · abierto/);assert.equal((html.match(/<th>/g)??[]).length,14);assert.doesNotMatch(html,/Autorizar o revocar/);});
test('owner-only existing-user permission management includes revocation',()=>{const html=renderToStaticMarkup(<Panel initialData={{...data,canManagePermissions:true}}/>);assert.match(html,/Autorizar o revocar/);assert.match(html,/desmarcar para revocar/);assert.match(html,/No crea usuarios ni sesiones/);});
test('compact view never silently loses more than six pending cells',()=>{const html=renderToStaticMarkup(<Panel compact initialData={{...data,rows:Array.from({length:8},(_,i)=>({...row,serviceMonth:`2026-${String(i+1).padStart(2,'0')}`}))}}/>);assert.match(html,/Ver los 8 avisos del filtro/);assert.equal((html.match(/Adjuntar factura/g)??[]).length,6);});
test('without upload authority the buttons are disabled',()=>{const html=renderToStaticMarkup(<Panel compact initialData={{...data,canUpload:false}}/>);assert.match(html,/disabled=""[^>]*>Adjuntar factura/);assert.match(html,/autorización de Víctor/);});
const native={id:'SYNTH-invoice',date:'2027-01-03',base:'100.00',state:'VALIDADA',quality:'VALIDA',nature:'FACTURA_RECIBIDA',lineasDetalle:JSON.stringify([{descripcion:'Servicio',importe:'100.00',reference:'servicio-exacto'}])};
test('audited human service month is independent from fiscal emission date',()=>{const lines=reconciliationInvoiceLines({...native,datosOcrRaw:JSON.stringify({source:'HUMAN_PANEL_METADATA_NOT_OCR',currency:'EUR',serviceMonth:'2026-11',humanVerified:true,netOnly:true})},'GOOGLE_WORKSPACE');assert.equal(lines[0].month,'2026-11');assert.equal(lines[0].invoiceDate,'2027-01-03');assert.equal(lines[0].state,'REAL');assert.equal(lines[0].amountCents,'10000');});
test('ordinary/malformed OCR cannot change service month or make incomplete amounts REAL',()=>{for(const datosOcrRaw of ['{malformed',JSON.stringify({source:'OCR',currency:'EUR',serviceMonth:'2026-11'}),JSON.stringify({source:'HUMAN_PANEL_METADATA_NOT_OCR',currency:'EUR',serviceMonth:'2026-13'})]) assert.equal(reconciliationInvoiceLines({...native,datosOcrRaw},'GOOGLE_WORKSPACE')[0].month,'2027-01');assert.equal(reconciliationInvoiceLines({...native,base:'101.00'},'GOOGLE_WORKSPACE')[0].state,'PENDIENTE');});
test('client keeps one request key across ambiguous retries, sends strict fields and matrix CAS',()=>{const s=fs.readFileSync(new URL('../app/admin/rentabilidad/InvoiceMissingPanel.tsx',import.meta.url),'utf8');assert.match(s,/retry\.current \?\?= \{ signature, requestId: crypto\.randomUUID\(\) \}/);assert.match(s,/form\.set\('requestId', retry\.current\.requestId\)/);assert.match(s,/String\(selected\.version\)/);assert.match(s,/form\.delete\('confirmed'\)/);assert.match(s,/humanVerified: true, currency: 'EUR'/);assert.match(s,/allowed: grantAllowed, reason: grantReason, expectedVersion/);assert.doesNotMatch(s,/active: true/);});
test('central proxy authorizes only exact invoice surfaces and retains live native ACL',()=>{const s=fs.readFileSync(new URL('../proxy.js',import.meta.url),'utf8');const start=s.indexOf('// Fase 1: invoice delegation'),end=s.indexOf('if (policy.isArea4OwnerOnlyArea',start);assert(start>0&&end>start);const gate=s.slice(start,end);for(const p of ['/admin/rentabilidad/facturas-faltantes','/api/admin/rentabilidad/invoices','/api/admin/rentabilidad/invoices/permissions']) assert(gate.includes(p));assert.match(gate,/assertInvoiceRuntime\(write\)/);assert.match(gate,/invoiceLiveAccess/);assert.match(gate,/canManagePermissions/);assert.match(gate,/isImpersonating/);assert.doesNotMatch(gate,/pathname\.startsWith/);});
test('native SQL reads TEXT metadata safely and retains exact supplier restriction',()=>{
  const s=fs.readFileSync(new URL('../lib/rentabilidad/reconciliation-store.ts',import.meta.url),'utf8');
  assert.match(s,/coalesce\(archivo_onedrive,''\) LIKE 'STAGING_FINANZAS_NO_CONTABILIZAR\/Facturas\/%'/);
  assert.doesNotMatch(s,/jsonb_typeof\(datos_ocr_raw\)/);
  assert.ok(s.includes("AND (lower(proveedor) ~ '(west[[:space:]]*telco|westelco|datos[[:space:]]*101|cloud[[:space:]]*101|acens|telef[oó]nica[[:space:]]+soluciones|google)' OR btrim(lower(proveedor))='zoom')"));
});
test('another selection cannot abandon an uncertain receipt or regenerate its request key',()=>{
  const s=fs.readFileSync(new URL('../app/admin/rentabilidad/InvoiceMissingPanel.tsx',import.meta.url),'utf8');
  const body=s.match(/function choose\(row: InvoiceMissingRow\) \{([\s\S]*?)\n  \}\n  async function upload/)?.[1];assert(body);
  const choose=new Function('row','busy','lock','retry','setSelected','setReplacement','setError',body);
  for(const mode of ['busy','locked','uncertain']){
    const receipt={signature:'same-pdf-and-fields',requestId:'same-request'};const retry={current:mode==='uncertain'?receipt:null};let selections=0,replacements=0,message='';
    choose(row,mode==='busy',{current:mode==='locked'},retry,()=>selections++,()=>replacements++,(x:string)=>{message=x;});
    assert.equal(selections,0);assert.equal(replacements,0);assert.match(message,/subida no confirmada/);assert.equal(retry.current,mode==='uncertain'?receipt:null);
  }
  assert.equal((s.match(/disabled=\{!data\?\.canUpload \|\| busy \|\| retry\.current !== null\}/g)??[]).length,2);
  let selections=0;choose(row,false,{current:false},{current:null},()=>selections++,()=>{},()=>{});assert.equal(selections,1);
});
test('recoverable failure does not claim that a reserved PDF is already stored',()=>{
  const s=fs.readFileSync(new URL('../lib/rentabilidad/invoice-permissions.ts',import.meta.url),'utf8');
  assert.match(s,/Se conserva la reserva de la operación/);assert.match(s,/almacenamiento del PDF puede no estar confirmado/);
  assert.doesNotMatch(s,/El archivo se conserva en la reserva/);
});
