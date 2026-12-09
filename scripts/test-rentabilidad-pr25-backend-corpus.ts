import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignReconciliationLines, buildReconciliationResponse, canonicalReconciliationSignature, reconciliationInvoiceLines, reconciliationNativeSaleEvidence, reconciliationRuleKey, reconciliationSaleMatchesContract, validateReconciliationMutation } from '../lib/rentabilidad/reconciliation';
import { placeReconciliationZoom } from '../lib/rentabilidad/reconciliation-zoom';
import { sourceHash } from '../lib/rentabilidad/types';
import type { ReconciliationHistory } from '../lib/rentabilidad/reconciliation-types';
const dir='/home/ubuntu/rentabilidad-20261124/privado/';
const audit=JSON.parse(readFileSync(`${dir}20261209-pr25-source-audit-staging-private.json`,'utf8'));
const before=JSON.parse(readFileSync(`${dir}20261209-pr25-native-get-before.json`,'utf8'));
const adapt=(i:any)=>({...i,provider:i.proveedor,number:i.num_factura,date:i.fecha.slice(0,10),concept:i.concepto,state:i.estado,quality:i.calidad,nature:i.naturaleza_documento,copyOfId:i.copia_de_id,identityConflict:i.conflicto_identidad,externalDuplicate:i.duplicado_externo,lineasDetalle:i.lineas_detalle,datosOcrRaw:i.datos_ocr_raw,sourceVersion:i.updated_at,originalFilename:i.archivo_onedrive});
const sales=audit.zoom_sales.map((s:any)=>({id:`factura:${s.id}`,nativeId:s.id,issuedId:s.emitted_id,number:s.numero_documento,series:s.serie_factura,date:s.fecha,clientCode:s.codigo_cliente,clientName:s.nombre_completo,base:s.base,total:s.total,state:s.emitted_state}));
const purchases=audit.invoices.filter((i:any)=>/west.?telco/i.test(i.proveedor)).map(adapt);
const zoomLines=()=>placeReconciliationZoom(purchases.flatMap((i:any)=>reconciliationInvoiceLines(i,'ZOOM')),purchases,sales,[], '2026');
const event=(kind:ReconciliationHistory['kind'],key:string,payload:any):ReconciliationHistory=>({id:'synthetic',kind,key,version:1,hash:sourceHash(payload),actorId:7,createdAt:'2026-12-09T00:00:00Z',reason:'Prueba sintética',payload});
test('corpus real Zoom: casados PR18 observados sin candidatos contractuales ni nuevo ledger',()=>{
 const old=before.reconciliation.find((r:any)=>r.provider==='ZOOM'); assert.equal(old.totals.assignedCents,'0');assert.equal(old.contracts.filter((c:any)=>c.product==='Zoom').length,0);
 const lines=zoomLines(),matched=lines.filter((l:any)=>l.sale);assert(matched.length>=12);assert(matched.every((l:any)=>l.assignment?.target.kind==='native_sale'&&l.assignment.target.saleId===l.sale.id&&l.assignment.version===0));
 const r=buildReconciliationResponse({provider:'ZOOM',year:'2026'},lines,[],[],true,sales);
 assert.equal(r.totals.observedCents,old.totals.observedCents);assert.equal(r.totals.assignedCents,matched.filter((l:any)=>l.assignable).reduce((s:bigint,l:any)=>s+BigInt(l.amountCents),BigInt(0)).toString());assert(BigInt(r.totals.assignedCents)>BigInt(0));assert.equal(r.history.length,0);
 for(const number of ['2026/741','2026/739'])assert.equal(r.lines.find(l=>l.invoice.number===number)?.month,number==='2026/741'?'2026-09':'2026-10');
});
test('corpus Cloud101 noviembre: 15 firmas cliente/descripción exactas, importe e índice no forman firma',()=>{
 const invoice=audit.invoices.find((i:any)=>i.num_factura==='VEN/066384'),rows=reconciliationInvoiceLines(adapt(invoice),'CLOUD_101');assert.equal(rows.length,15);assert(rows.every(l=>l.signature?.reference?.startsWith('cloud101:')));
 const p=JSON.parse(invoice.datos_ocr_raw),modified={...p,lineas:[...p.lineas].reverse().map((l:any)=>({...l,importeNeto:String(Number(l.importeNeto)+1)}))};
 const changed=reconciliationInvoiceLines({...adapt(invoice),base:String(Number(invoice.base)+15),datosOcrRaw:modified},'CLOUD_101');
 assert.deepEqual(rows.map(l=>l.signature).reverse(),changed.map(l=>l.signature));
 const duplicated=rows.filter(l=>rows.filter(m=>sourceHash(m.signature)===sourceHash(l.signature)).length>1);assert.equal(duplicated.length,2);
 const l=duplicated[0],signature=l.signature!,rule={key:reconciliationRuleKey(signature),signature,target:{kind:'internal'},effectiveFrom:'2026-11',effectiveTo:null,active:true};
 const assigned=assignReconciliationLines(rows,[event('rule',rule.key,rule)],[]);assert(assigned.filter(l=>sourceHash(l.signature)===sourceHash(signature)).every(l=>!l.assignment&&l.reasons.includes('RULE_SIGNATURE_AMBIGUOUS')));
});
test('Google extrae único dominio seguro; explícito prima; ambiguo y texto sin dominio no inventan firma',()=>{
 const make=(description:string,domain?:string)=>reconciliationInvoiceLines({id:'synthetic',date:'2026-11-01',base:'10',state:'VALIDADA',quality:'VALIDA',nature:'FACTURA_RECIBIDA',lineasDetalle:[{description,amount:'10',...(domain?{domain}:{})}]},'GOOGLE_WORKSPACE')[0];
 assert.equal(make('Workspace example.org').domain,'example.org');assert.equal(make('Workspace https://example.org admin@example.org').domain,'example.org');assert.equal(make('example.org other.es').domain,null);assert.equal(make('Workspace ejemplo cliente').signature,null);assert.equal(make('vm.host.local').domain,null);assert.equal(make('a.org b.es','EXACT.ORG').domain,'exact.org');
});
test('manual native_sale sóloZoom revalida factura actual y huella inclusiva; no contrato inventado',()=>{
 const line=zoomLines().find((l:any)=>l.sale&&l.assignable)!,sale=line.sale!,target={kind:'native_sale' as const,saleId:sale.id};
 const input={action:'assign',provider:'ZOOM',requestId:'00000000-0000-4000-8000-000000000001',expectedVersion:0,expectedHash:null,reason:'Prueba sintética',month:line.month,lineKey:line.key,sourceHash:line.sourceHash,sourceVersion:line.sourceVersion,target,saleId:sale.id};
 assert.equal(validateReconciliationMutation(input).action,'assign');assert.throws(()=>validateReconciliationMutation({...input,provider:'ACENS'}));assert.throws(()=>validateReconciliationMutation({...input,saleId:'different'}));
 const h=event('assignment',line.key,{sourceHash:line.sourceHash,sourceVersion:line.sourceVersion,amountCents:line.amountCents,target,sale,month:sale.month});
 assert.equal(assignReconciliationLines([line],[h],[],sales.map(reconciliationNativeSaleEvidence))[0].assignment?.stale,false);
 const changed=sales.map((s:any)=>s.id===sale.id?{...s,base:'1'}:s).map(reconciliationNativeSaleEvidence);
 assert.equal(assignReconciliationLines([line],[h],[],changed)[0].assignment?.stale,true);assert.equal(assignReconciliationLines([line],[h],[],[])[0].assignment?.stale,true);
});
test('regla Zoom renueva sólo con nueva venta PR18 exacta de mismo cliente, nunca saleId antiguo',()=>{
 const line=zoomLines().find((l:any)=>l.sale&&l.assignable&&l.signature)!,signature=line.signature!,sale=line.sale!;
 const rule={key:reconciliationRuleKey(signature),signature,target:{kind:'native_sale',saleId:sale.id},nativeClient:{clientCode:sale.clientCode,clientName:sale.clientName},effectiveFrom:'2026-01',effectiveTo:null,active:true};
 const current={...line,sale:{...sale,id:'factura:synthetic-renewal'},assignment:null};
 assert.deepEqual(assignReconciliationLines([current],[event('rule',rule.key,rule)],[])[0].assignment?.target,{kind:'native_sale',saleId:'factura:synthetic-renewal'});
 assert.equal(assignReconciliationLines([{...current,sale:null}],[event('rule',rule.key,rule)],[])[0].assignment,null);
 assert.equal(assignReconciliationLines([{...current,sale:{...current.sale,clientCode:'different'}}],[event('rule',rule.key,rule)],[])[0].assignment,null);
});
test('legacy CRM code y native ISP code permiten exacto nombre final, nunca fuzzy',()=>{
 const c=before.reconciliation[0].contracts[0];assert(reconciliationSaleMatchesContract({clientCode:'ISP-OTHER',clientName:c.clientName},c));assert(!reconciliationSaleMatchesContract({clientCode:'ISP-OTHER',clientName:`${c.clientName} EXTRA`},c));
});
