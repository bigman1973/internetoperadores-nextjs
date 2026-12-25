import { randomUUID } from 'node:crypto';
import { InvoiceIntakeError, exactInvoiceCents, invoiceHumanCoverageValid, invoicePayloadHash, invoiceStoragePath, type GraphEvidence, type ValidatedInvoice } from './invoice-native-helpers';
import { INVOICE_SCHEMA, INVOICE_PROVIDER_KEYS, type InvoiceProviderKey, type InvoiceMatrixResponse, type InvoiceUploadResponse } from './invoice-native-types';
import { assertInvoiceRuntime, assertInvoiceIdentity, assertInvoiceProviderAuthority, invoiceLiveAccess, type InvoiceQuery } from './invoice-native-permissions';
import { uploadInvoiceToNative, type InvoiceGraphAdapter } from './invoice-native-graph';
import { assertInvoiceNativeInstallation } from './invoice-native-installation';

type Receipt={id:string;state:string;payload_hash:string;invoice_id:string|null;item_id:string|null;drive_id:string|null;authenticated_web_url:string|null;version?:number;replacement_source_version?:string|null};
export interface InvoiceSagaStore {
 reserve(actorId:number,input:ValidatedInvoice,hash:string):Promise<{row:Receipt;fresh:boolean}>;
 checkpoint(actorId:number,row:Receipt,evidence:GraphEvidence,review?:boolean):Promise<void>;
 finalize(actorId:number,input:ValidatedInvoice,hash:string,row:Receipt):Promise<InvoiceUploadResponse>;
}
/** Pure injectable orchestration: tests never import credentials or invoke real Graph. */
export async function runInvoiceSaga(actorId:number,input:ValidatedInvoice,store:InvoiceSagaStore,graph:InvoiceGraphAdapter):Promise<InvoiceUploadResponse> {
 const hash=invoicePayloadHash(actorId,input),r=await store.reserve(actorId,input,hash);
 if(r.row.state==='COMPLETE')return {...await store.finalize(actorId,input,hash,r.row),idempotent:true};
 if(r.row.state==='REVIEW_REQUIRED')throw new InvoiceIntakeError('INVOICE_GRAPH_REVIEW_REQUIRED',409,true,r.row.id);
 if(r.row.state!=='GRAPH_STORED'){
  let evidence:GraphEvidence;
  try {evidence=await graph(input,hash,!r.fresh);}catch(e){
   if(e instanceof InvoiceIntakeError&&e.graphEvidence)try{await store.checkpoint(actorId,r.row,e.graphEvidence,true);}catch{/* durable pending path remains recoverable */}
   throw new InvoiceIntakeError(e instanceof InvoiceIntakeError?e.code:'INVOICE_GRAPH_UNCERTAIN',e instanceof InvoiceIntakeError?e.status:502,true,r.row.id);
  }
  // Separate durable Graph receipt BEFORE source insert. Never redo PUT after failed final commit.
  try {await store.checkpoint(actorId,r.row,evidence);}catch{throw new InvoiceIntakeError('INVOICE_GRAPH_LEDGER_RECOVERY_REQUIRED',503,true,r.row.id);}
 }
 try {return await store.finalize(actorId,input,hash,r.row);}catch(e){
  if(e instanceof InvoiceIntakeError)throw new InvoiceIntakeError(e.code,e.status,true,r.row.id);
  throw new InvoiceIntakeError('INVOICE_FINALIZE_RETRY_REQUIRED',503,true,r.row.id);
 }
}
async function database(){assertInvoiceRuntime();return (await import('../prisma')).prisma;}
const query=(tx:any):InvoiceQuery=>(s,a=[])=>tx.$queryRawUnsafe(s,...a);
async function lock(q:InvoiceQuery,key:string){await q('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked',[key]);}
/** The same environment owns both reservations and native documents. Date never weakens identity. */
export async function assertInvoiceNotDuplicate(q:InvoiceQuery,input:ValidatedInvoice,ownReceiptId:string|null=null):Promise<void>{
 const number=input.invoiceNumber.normalize('NFKC').trim().toUpperCase();
 for(const key of [`rentabilidad:invoice-identity:${input.providerKey}:${number}`,`rentabilidad:invoice-pdf:${input.fileHash}`].sort())await lock(q,key);
 const held=await q(`SELECT id::text,provider_key,file_hash FROM rentabilidad_intake_native.invoice_receipts WHERE ($1::uuid IS NULL OR id<>$1::uuid) AND (file_hash=$2 OR (provider_key=$3 AND upper(btrim(payload->>'invoiceNumber'))=$4)) LIMIT 1`,[ownReceiptId,input.fileHash,input.providerKey,number]);
 if(held.length)throw new InvoiceIntakeError(held[0].file_hash===input.fileHash?'INVOICE_PDF_DUPLICATE':'INVOICE_NUMBER_DUPLICATE',409);
 const native=await q('SELECT id,proveedor FROM public.facturas_recibidas WHERE upper(btrim(num_factura))=$1 LIMIT 100',[number]);
 if(native.length===100||native.some(d=>invoiceProviderKey(d.proveedor)===input.providerKey))throw new InvoiceIntakeError('INVOICE_NATIVE_DUPLICATE_REVIEW',409);
 // Legacy native documents may carry a content hash in metadata or in our exact filename.
 const hashes=await q(`SELECT id FROM public.facturas_recibidas WHERE datos_ocr_raw::text LIKE $1 OR right(archivo_onedrive,69)=$2 OR right(onedrive_ruta_actual,69)=$2 LIMIT 1`,[`%${input.fileHash}%`,`_${input.fileHash}.pdf`]);
 if(hashes.length)throw new InvoiceIntakeError('INVOICE_PDF_DUPLICATE',409);
}
async function audit(tx:any,receiptId:string,actorId:number,action:string,detail:object){await tx.$executeRawUnsafe('INSERT INTO rentabilidad_intake_native.invoice_audit(receipt_id,actor_id,action,detail) VALUES($1::uuid,$2,$3,$4::jsonb)',receiptId,actorId,action,JSON.stringify(detail));}
async function receipt(q:InvoiceQuery,actorId:number,requestId:string):Promise<Receipt|null>{const r=await q('SELECT id::text,state,payload_hash,invoice_id,item_id,drive_id,authenticated_web_url,payload->>\'replacementSourceVersion\' AS replacement_source_version FROM rentabilidad_intake_native.invoice_receipts WHERE actor_id=$1 AND request_id=$2::uuid LIMIT 1 FOR UPDATE',[actorId,requestId]);return r[0]??null;}
async function periodCheck(q:InvoiceQuery,input:ValidatedInvoice,expectedOriginalVersion?:string|null){
 let originalVersion:string|null=null;
 await lock(q,`rentabilidad:invoice-period:${input.providerKey}:${input.serviceMonth}`);
 const latest=await q('SELECT version,invoice_id FROM rentabilidad_intake_native.invoice_periods WHERE provider_key=$1 AND service_month=$2 ORDER BY version DESC LIMIT 1',[input.providerKey,input.serviceMonth]);
 if((latest[0]?.version??0)!==input.expectedVersion)throw new InvoiceIntakeError('INVOICE_VERSION_CONFLICT',409);
 // CAS protects the period; distinct invoices coexist. Replacement is explicit, never automatic.
 if(input.replacementInvoiceId){
  if(!invoiceHumanCoverageValid(input.extraction,input.netAmount))throw new InvoiceIntakeError('INVOICE_REPLACEMENT_HUMAN_COVERAGE_REQUIRED',422);
  const old=await q('SELECT id,proveedor,num_factura,estado::text,updated_at::text FROM public.facturas_recibidas WHERE id=$1 LIMIT 1 FOR UPDATE',[input.replacementInvoiceId]);
  if(old.length!==1||invoiceProviderKey(old[0].proveedor)!==input.providerKey)throw new InvoiceIntakeError('INVOICE_REPLACEMENT_INVALID',409);
  originalVersion=old[0].updated_at;
  if(expectedOriginalVersion&&originalVersion!==expectedOriginalVersion)throw new InvoiceIntakeError('INVOICE_ORIGINAL_VERSION_CONFLICT',409);
  if(input.providerKey==='DACAST'&&old[0].num_factura==='231001'&&input.invoiceNumber!=='231328')throw new InvoiceIntakeError('INVOICE_DACAST_REPLACEMENT_INVALID',409);
 }
 return originalVersion;
}
function completed(row:Receipt,input:ValidatedInvoice,version:number,idempotent:boolean):InvoiceUploadResponse {
 if(!row.invoice_id||!row.authenticated_web_url)throw new InvoiceIntakeError('INVOICE_RECEIPT_INCOMPLETE',409);
 return {ok:true,schema:INVOICE_SCHEMA,requestId:input.requestId,receiptId:row.id,invoiceId:row.invoice_id,providerKey:input.providerKey,serviceMonth:input.serviceMonth,version,status:'PENDIENTE_PUBLICACION',idempotent,authenticatedWebUrl:row.authenticated_web_url};
}
export const nativeInvoiceSagaStore:InvoiceSagaStore={
 async reserve(actorId,input,hash){assertInvoiceRuntime(true);const db=await database();return db.$transaction(async tx=>{
  await assertInvoiceNativeInstallation(tx);const q=query(tx);await invoiceLiveAccess(q,actorId,true);await lock(q,`rentabilidad:invoice-request:${actorId}:${input.requestId}`);
  const old=await receipt(q,actorId,input.requestId);if(old){if(old.payload_hash!==hash)throw new InvoiceIntakeError('INVOICE_REQUEST_ID_REUSED',409);return {row:old,fresh:false};}
  const originalVersion=await periodCheck(q,input);
  await assertInvoiceNotDuplicate(q,input);
  const {bytes,...payload}=input;
  const rows=await q(`INSERT INTO rentabilidad_intake_native.invoice_receipts(actor_id,request_id,payload_hash,file_hash,storage_path,provider_key,service_month,payload,state)
   VALUES($1,$2::uuid,$3,$4,$5,$6,$7,$8::jsonb,'RESERVED') RETURNING id::text,state,payload_hash,invoice_id,item_id,drive_id,authenticated_web_url`,[actorId,input.requestId,hash,input.fileHash,invoiceStoragePath(input,input.fileHash),input.providerKey,input.serviceMonth,JSON.stringify({...payload,replacementSourceVersion:originalVersion})]);
  await audit(tx,rows[0].id,actorId,'RESERVED',{providerKey:input.providerKey,serviceMonth:input.serviceMonth,requestId:input.requestId,fileHash:input.fileHash});
  await tx.$executeRawUnsafe("UPDATE rentabilidad_intake_native.invoice_receipts SET state='GRAPH_PENDING' WHERE id=$1::uuid AND state='RESERVED'",rows[0].id);rows[0].state='GRAPH_PENDING';
  await audit(tx,rows[0].id,actorId,'GRAPH_PENDING',{path:invoiceStoragePath(input,input.fileHash),putAttemptReserved:true});return {row:rows[0],fresh:true};
 },{isolationLevel:'Serializable',timeout:15000});},
 async checkpoint(actorId,row,evidence,review=false){assertInvoiceRuntime(true);const db=await database();await db.$transaction(async tx=>{
  await assertInvoiceNativeInstallation(tx);const q=query(tx);await assertInvoiceIdentity(q);
  // Receipt checkpoint is forensic only, not economic authority: preserve IDs even if ACL was revoked during PUT.
  const rows=await q('SELECT state,drive_id,item_id,authenticated_web_url FROM rentabilidad_intake_native.invoice_receipts WHERE id=$1::uuid AND actor_id=$2 LIMIT 1 FOR UPDATE',[row.id,actorId]);
  if(rows.length!==1)throw new InvoiceIntakeError('INVOICE_RECEIPT_REQUIRED',409);
  const old=rows[0];if(old.item_id&&(old.item_id!==evidence.itemId||old.drive_id!==evidence.driveId||old.authenticated_web_url!==evidence.authenticatedWebUrl))throw new InvoiceIntakeError('INVOICE_GRAPH_EVIDENCE_CONFLICT',409);
  if(old.state==='COMPLETE')return;
  await tx.$executeRawUnsafe('UPDATE rentabilidad_intake_native.invoice_receipts SET state=$1,drive_id=$2,item_id=$3,authenticated_web_url=$4,updated_at=clock_timestamp() WHERE id=$5::uuid',review?'REVIEW_REQUIRED':'GRAPH_STORED',evidence.driveId,evidence.itemId,evidence.authenticatedWebUrl,row.id);
  await audit(tx,row.id,actorId,review?'REVIEW_REQUIRED':'GRAPH_STORED',{driveId:evidence.driveId,itemId:evidence.itemId});
 },{isolationLevel:'Serializable'});},
 async finalize(actorId,input,hash,reserved){assertInvoiceRuntime(true);await assertInvoiceProviderAuthority();const db=await database();return db.$transaction(async tx=>{
  await assertInvoiceNativeInstallation(tx);const q=query(tx);await invoiceLiveAccess(q,actorId,true);
  await lock(q,'rentabilidad:production-fast-summary:revision:v1');await lock(q,'rentabilidad:writer:v1');
  const row=await receipt(q,actorId,input.requestId);if(!row||row.payload_hash!==hash||row.id!==reserved.id)throw new InvoiceIntakeError('INVOICE_RECEIPT_CONFLICT',409);
  if(row.state==='COMPLETE'){const p=await q('SELECT version FROM rentabilidad_intake_native.invoice_periods WHERE receipt_id=$1::uuid LIMIT 1',[row.id]);return completed(row,input,p[0].version,true);}
  if(row.state!=='GRAPH_STORED'||!row.item_id||!row.drive_id||!row.authenticated_web_url)throw new InvoiceIntakeError('INVOICE_GRAPH_RECEIPT_REQUIRED',409);
  await periodCheck(q,input,row.replacement_source_version);
  // Fail closed if existing trigger chain was disabled after migration.
  const chain=await q(`SELECT count(*)::int AS count FROM pg_trigger WHERE tgenabled='A' AND ((tgrelid=to_regclass('public.facturas_recibidas') AND tgname='rentabilidad_production_fast_revision' AND tgfoid=to_regprocedure('public.rentabilidad_production_fast_bump()')) OR (tgrelid=to_regclass('public.rentabilidad_production_fast_revisions') AND tgname='rentabilidad_derived_revision' AND tgfoid=to_regprocedure('rentabilidad_derived.after_revision_insert()'))) LIMIT 1`);
  if(chain[0]?.count!==2)throw new InvoiceIntakeError('INVOICE_PUBLICATION_CHAIN_REQUIRED',503);
  await assertInvoiceNotDuplicate(q,input,row.id);
  const valid=invoiceHumanCoverageValid(input.extraction,input.netAmount);if(!valid)throw new InvoiceIntakeError('INVOICE_NATIVE_HUMAN_COVERAGE_REQUIRED',422);const id=randomUUID();
  // No invented gross amount or VAT: native header explicitly represents the human net-only evidence.
  await tx.facturaRecibida.create({data:{id,proveedor:INVOICE_PROVIDER_LABELS[input.providerKey],numFactura:input.invoiceNumber,fecha:new Date(input.invoiceDate+'T00:00:00Z'),base:Number(input.netAmount),tipoIva:0,importeIva:0,total:Number(input.netAmount),concepto:`Recepción panel · servicio ${input.serviceMonth} · neto EUR verificado por usuario; IVA no extraído`,estado:valid?'VALIDADA':'PENDIENTE_REVISION',calidad:valid?'VALIDA':'REVISAR_LECTURA',naturalezaDocumento:'FACTURA_RECIBIDA',archivoUrl:row.authenticated_web_url,archivoOneDrive:invoiceStoragePath(input,input.fileHash),oneDriveRutaActual:invoiceStoragePath(input,input.fileHash),carpetaOrigen:invoiceStoragePath(input,input.fileHash).split('/').slice(0,-1).join('/'),oneDriveItemId:row.item_id,oneDriveDriveId:row.drive_id,ocrCompletado:false,
   lineasDetalle:valid?JSON.stringify(input.extraction!.lines.map(l=>({descripcion:l.description,importe:l.netAmount,reference:l.reference,domain:l.domain,mesServicio:input.serviceMonth,moneda:'EUR'}))):null,
   datosOcrRaw:JSON.stringify({source:'HUMAN_PANEL_METADATA_NOT_OCR',serviceMonth:input.serviceMonth,currency:'EUR',originalCurrency:input.sourceCurrency,sourceNetAmount:input.sourceNetAmount,exchangeRate:input.exchangeRate,conversionReason:input.conversionReason,humanVerified:valid,extraction:input.extraction??null,netOnly:true,fileHash:input.fileHash})}});
  if(input.replacementInvoiceId){
   // Original stays native. Its RECHAZADA mark is consumed by existing economic eligibility filters.
   const old=await q('SELECT estado::text AS state FROM public.facturas_recibidas WHERE id=$1 LIMIT 1 FOR UPDATE',[input.replacementInvoiceId]);
   await tx.facturaRecibida.update({where:{id:input.replacementInvoiceId},data:{estado:'RECHAZADA'}});
   await audit(tx,row.id,actorId,'REPLACED',{oldInvoiceId:input.replacementInvoiceId,newInvoiceId:id,before:old[0].state,after:'RECHAZADA',reason:input.reason});
  }
  const rev=await q("SELECT v.revision::text AS revision FROM public.rentabilidad_production_fast_revisions v WHERE v.graph='production-business-blocks-publication-pin18-v1' ORDER BY v.revision DESC LIMIT 1");if(!rev[0])throw new InvoiceIntakeError('INVOICE_REVISION_REQUIRED',503);
  const version=input.expectedVersion+1;
  await tx.$executeRawUnsafe(`INSERT INTO rentabilidad_intake_native.invoice_periods(receipt_id,invoice_id,provider_key,service_month,version,net_cents,currency,human_verified,extraction,replacement_invoice_id,revision,actor_id,reason) VALUES($1::uuid,$2,$3,$4,$5,$6::bigint,'EUR',$7,$8::jsonb,$9,$10::bigint,$11,$12)`,row.id,id,input.providerKey,input.serviceMonth,version,exactInvoiceCents(input.netAmount).toString(),valid,JSON.stringify(input.extraction??null),input.replacementInvoiceId??null,rev[0].revision,actorId,input.reason);
  await tx.$executeRawUnsafe("UPDATE rentabilidad_intake_native.invoice_receipts SET state='COMPLETE',invoice_id=$1,revision=$2::bigint,updated_at=clock_timestamp() WHERE id=$3::uuid",id,rev[0].revision,row.id);
  await audit(tx,row.id,actorId,'FINALIZED',{invoiceId:id,serviceMonth:input.serviceMonth,version,revision:rev[0].revision,humanVerified:valid,reason:input.reason});
  return completed({...row,invoice_id:id},input,version,false);
 },{isolationLevel:'Serializable',timeout:20000});}
};
export async function createInvoice(actorId:number,input:ValidatedInvoice){if(!invoiceHumanCoverageValid(input.extraction,input.netAmount))throw new InvoiceIntakeError('INVOICE_NATIVE_HUMAN_COVERAGE_REQUIRED',422);const { withNativeInvoiceUsecase }=await import('./invoice-native-usecases');return withNativeInvoiceUsecase(actorId,input.providerKey,input.serviceMonth,null,()=>runInvoiceSaga(actorId,input,nativeInvoiceSagaStore,uploadInvoiceToNative));}
export const INVOICE_PROVIDER_LABELS:Record<InvoiceProviderKey,string>={GOOGLE_WORKSPACE:'Google Workspace',CLOUD_101:'Cloud 101',ACENS:'Acens',DACAST:'Dacast',TELEFONICA:'Telefónica',MOVISTAR:'Movistar',XFERA:'Xfera',YOIGO:'Yoigo',AIRE:'Aire',WILDIX:'Wildix',STARLINK:'Starlink',NOMINALIA:'Nominalia',SHEETGO:'Sheetgo',ZOOM:'Zoom',COGENT:'Cogent',TEMPLUS:'Templus',XOC:'XOC',RIPE:'RIPE',DE_CIX:'DE-CIX',VAN:'Furgoneta'};
export function invoiceProviderKey(value:string):InvoiceProviderKey|null {
 const n=value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[,.]/g,'').trim().toUpperCase().replace(/\s+/g,' ');
 if(['DACAST INC','DACAST INC AND LTD','DACAST INC AND LIMITED'].includes(n))return 'DACAST';
 const aliases:Record<string,InvoiceProviderKey>={'GOOGLE':'GOOGLE_WORKSPACE','GOOGLE IRELAND LIMITED':'GOOGLE_WORKSPACE','DATOS 101':'CLOUD_101','CLOUD101':'CLOUD_101','ACENS TECHNOLOGIES':'ACENS','TELEFONICA SOLUCIONES':'ACENS','TELEFONICA SOLUCIONES DE INFORMATICA Y COMUNICACIONES DE ESPANA SAU':'ACENS','CLOUD 101 SL':'CLOUD_101','TELEFONICA DE ESPANA':'TELEFONICA','TELEFONICA DE ESPANA SA':'TELEFONICA','TELEFONICA DE ESPANA SAU':'TELEFONICA','TELEFONICA MOVILES ESPANA SA':'MOVISTAR','TELEFONICA MOVILES ESPANA SAU':'MOVISTAR','XFERA MOVILES SAU':'XFERA','COGENT COMMUNICATIONS ESPANA SL':'COGENT','NOMINALIA INTERNET SL':'NOMINALIA','SHEETGO EUROPE SL':'SHEETGO','STARLINK INTERNET SERVICES LIMITED':'STARLINK','WILDIX OU':'WILDIX','AIRE NETWORKS':'AIRE','AIRE NETWORKS DEL MEDITERRANEO SLU':'AIRE','XFERA MOVILES':'XFERA','DE CIX':'DE_CIX','WILDIX BORGES':'WILDIX'};
 if(aliases[n])return aliases[n];
 return INVOICE_PROVIDER_KEYS.find(k=>n===k||n===INVOICE_PROVIDER_LABELS[k].normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase())??null;
}

/** Intake listing is not a financial projection and never reports REAL. Native
 * reader/publication remains the sole authority for consumed financial sources. */
export async function getInvoiceMatrix(year:number,actorId:number):Promise<InvoiceMatrixResponse>{
 if(!Number.isInteger(year)||year<2000||year>2099)throw new InvoiceIntakeError('INVOICE_YEAR_INVALID');
 const db=await database();return db.$transaction(async tx=>{
  await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');const q=query(tx),access=await invoiceLiveAccess(q,actorId);
  const periods=await q(`SELECT p.provider_key,p.service_month,p.version,p.invoice_id,f.num_factura AS number,f.fecha::date::text AS date,r.id::text AS receipt_id,
    coalesce(a.graph_web_url,r.authenticated_web_url) AS web_url,a.state AS annulment_state
    FROM rentabilidad_intake_native.invoice_periods p JOIN public.facturas_recibidas f ON f.id=p.invoice_id
    JOIN rentabilidad_intake_native.invoice_receipts r ON r.id=p.receipt_id LEFT JOIN rentabilidad_intake_native.invoice_annulments a ON a.receipt_id=r.id
    WHERE p.service_month>=$1 AND p.service_month<=$2 ORDER BY p.provider_key,p.service_month,p.version DESC LIMIT 2401`,[`${year}-01`,`${year}-12`]);
  if(periods.length>2400)throw new InvoiceIntakeError('INVOICE_MATRIX_COVERAGE_REQUIRED',409);
  const periodsByCell=new Map<string,typeof periods>();
  for(const p of periods){
   const key=`${p.provider_key}:${p.service_month}`,bucket=periodsByCell.get(key)??[];
   bucket.push(p);periodsByCell.set(key,bucket);
  }
  const rows:InvoiceMatrixResponse['rows']=[];
  for(const providerKey of INVOICE_PROVIDER_KEYS)for(let m=1;m<=12;m++){
   const serviceMonth=`${year}-${String(m).padStart(2,'0')}`,own=periodsByCell.get(`${providerKey}:${serviceMonth}`)??[];
   rows.push({providerKey,providerLabel:INVOICE_PROVIDER_LABELS[providerKey],serviceMonth,status:own.length?'PENDIENTE_PUBLICACION':'ESTIMADO',version:own[0]?.version??0,
    estimatedAmountCents:null,estimateBasis:null,missing:!own.length,notice:own.length?'Recepción documental; consultar publicación financiera nativa':'Requisitos/cobertura pendientes',
    invoices:own.map(p=>({id:p.invoice_id,number:p.number,date:p.date,imputable:false,version:p.version,receiptId:p.receipt_id,authenticatedWebUrl:p.web_url,
      receiptState:p.annulment_state==='COMPLETE'?'ANULADA':p.annulment_state?'ANULACION_PENDIENTE':'ACTIVA'}))});
  }
  return {ok:true,schema:INVOICE_SCHEMA,year,canUpload:access.canUpload,canManagePermissions:access.canManagePermissions,rows};
 },{isolationLevel:'RepeatableRead',timeout:15000});
}
