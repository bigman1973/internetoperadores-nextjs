import { randomUUID } from 'node:crypto';
import { InvoiceIntakeError, exactInvoiceCents, invoiceHumanCoverageValid, invoicePayloadHash, invoiceStoragePath, type GraphEvidence, type ValidatedInvoice } from './invoice-helpers';
import { INVOICE_SCHEMA, INVOICE_PROVIDER_KEYS, type InvoiceProviderKey, type InvoiceMatrixResponse, type InvoiceUploadResponse } from './invoice-types';
import { assertInvoiceRuntime, assertInvoiceIdentity, assertInvoiceProviderAuthority, invoiceLiveAccess, type InvoiceQuery } from './invoice-permissions';
import { uploadInvoiceToStaging, type InvoiceGraphAdapter } from './invoice-graph';
import { applyInvoiceMonthlyCosts, type MatrixCostEvidence } from './invoice-monthly-cost-adapter';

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
 const held=await q(`SELECT id::text,provider_key,file_hash FROM rentabilidad_invoice_receipts WHERE ($1::uuid IS NULL OR id<>$1::uuid) AND (file_hash=$2 OR (provider_key=$3 AND upper(btrim(payload->>'invoiceNumber'))=$4)) LIMIT 1`,[ownReceiptId,input.fileHash,input.providerKey,number]);
 if(held.length)throw new InvoiceIntakeError(held[0].file_hash===input.fileHash?'INVOICE_PDF_DUPLICATE':'INVOICE_NUMBER_DUPLICATE',409);
 const native=await q('SELECT id,proveedor FROM facturas_recibidas WHERE upper(btrim(num_factura))=$1 LIMIT 100',[number]);
 if(native.length===100||native.some(d=>invoiceProviderKey(d.proveedor)===input.providerKey))throw new InvoiceIntakeError('INVOICE_NATIVE_DUPLICATE_REVIEW',409);
 // Legacy native documents may carry a content hash in metadata or in our exact filename.
 const hashes=await q(`SELECT id FROM facturas_recibidas WHERE datos_ocr_raw::text LIKE $1 OR right(archivo_onedrive,69)=$2 OR right(onedrive_ruta_actual,69)=$2 LIMIT 1`,[`%${input.fileHash}%`,`_${input.fileHash}.pdf`]);
 if(hashes.length)throw new InvoiceIntakeError('INVOICE_PDF_DUPLICATE',409);
}
async function audit(tx:any,receiptId:string,actorId:number,action:string,detail:object){await tx.$executeRawUnsafe('INSERT INTO rentabilidad_invoice_audit(receipt_id,actor_id,action,detail) VALUES($1::uuid,$2,$3,$4::jsonb)',receiptId,actorId,action,JSON.stringify(detail));}
async function receipt(q:InvoiceQuery,actorId:number,requestId:string):Promise<Receipt|null>{const r=await q('SELECT id::text,state,payload_hash,invoice_id,item_id,drive_id,authenticated_web_url,payload->>\'replacementSourceVersion\' AS replacement_source_version FROM rentabilidad_invoice_receipts WHERE actor_id=$1 AND request_id=$2::uuid LIMIT 1 FOR UPDATE',[actorId,requestId]);return r[0]??null;}
async function periodCheck(q:InvoiceQuery,input:ValidatedInvoice,expectedOriginalVersion?:string|null){
 let originalVersion:string|null=null;
 await lock(q,`rentabilidad:invoice-period:${input.providerKey}:${input.serviceMonth}`);
 const latest=await q('SELECT version,invoice_id FROM rentabilidad_invoice_periods WHERE provider_key=$1 AND service_month=$2 ORDER BY version DESC LIMIT 1',[input.providerKey,input.serviceMonth]);
 if((latest[0]?.version??0)!==input.expectedVersion)throw new InvoiceIntakeError('INVOICE_VERSION_CONFLICT',409);
 // CAS protects the period; distinct invoices coexist. Replacement is explicit, never automatic.
 if(input.replacementInvoiceId){
  if(!invoiceHumanCoverageValid(input.extraction,input.netAmount))throw new InvoiceIntakeError('INVOICE_REPLACEMENT_HUMAN_COVERAGE_REQUIRED',422);
  const old=await q('SELECT id,proveedor,num_factura,estado::text,updated_at::text FROM facturas_recibidas WHERE id=$1 LIMIT 1 FOR UPDATE',[input.replacementInvoiceId]);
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
  const q=query(tx);await invoiceLiveAccess(q,actorId,true);await lock(q,`rentabilidad:invoice-request:${actorId}:${input.requestId}`);
  const old=await receipt(q,actorId,input.requestId);if(old){if(old.payload_hash!==hash)throw new InvoiceIntakeError('INVOICE_REQUEST_ID_REUSED',409);return {row:old,fresh:false};}
  const originalVersion=await periodCheck(q,input);
  await assertInvoiceNotDuplicate(q,input);
  const {bytes,...payload}=input;
  const rows=await q(`INSERT INTO rentabilidad_invoice_receipts(actor_id,request_id,payload_hash,file_hash,storage_path,provider_key,service_month,payload,state)
   VALUES($1,$2::uuid,$3,$4,$5,$6,$7,$8::jsonb,'GRAPH_PENDING') RETURNING id::text,state,payload_hash,invoice_id,item_id,drive_id,authenticated_web_url`,[actorId,input.requestId,hash,input.fileHash,invoiceStoragePath(input,input.fileHash),input.providerKey,input.serviceMonth,JSON.stringify({...payload,replacementSourceVersion:originalVersion})]);
  await audit(tx,rows[0].id,actorId,'RESERVED',{providerKey:input.providerKey,serviceMonth:input.serviceMonth,requestId:input.requestId,fileHash:input.fileHash});
  await audit(tx,rows[0].id,actorId,'GRAPH_PENDING',{path:invoiceStoragePath(input,input.fileHash),putAttemptReserved:true});return {row:rows[0],fresh:true};
 },{isolationLevel:'Serializable',timeout:15000});},
 async checkpoint(actorId,row,evidence,review=false){assertInvoiceRuntime(true);const db=await database();await db.$transaction(async tx=>{
  const q=query(tx);await assertInvoiceIdentity(q);
  // Receipt checkpoint is forensic only, not economic authority: preserve IDs even if ACL was revoked during PUT.
  const rows=await q('SELECT state,drive_id,item_id,authenticated_web_url FROM rentabilidad_invoice_receipts WHERE id=$1::uuid AND actor_id=$2 LIMIT 1 FOR UPDATE',[row.id,actorId]);
  if(rows.length!==1)throw new InvoiceIntakeError('INVOICE_RECEIPT_REQUIRED',409);
  const old=rows[0];if(old.item_id&&(old.item_id!==evidence.itemId||old.drive_id!==evidence.driveId||old.authenticated_web_url!==evidence.authenticatedWebUrl))throw new InvoiceIntakeError('INVOICE_GRAPH_EVIDENCE_CONFLICT',409);
  if(old.state==='COMPLETE')return;
  await tx.$executeRawUnsafe('UPDATE rentabilidad_invoice_receipts SET state=$1,drive_id=$2,item_id=$3,authenticated_web_url=$4,updated_at=clock_timestamp() WHERE id=$5::uuid',review?'REVIEW_REQUIRED':'GRAPH_STORED',evidence.driveId,evidence.itemId,evidence.authenticatedWebUrl,row.id);
  await audit(tx,row.id,actorId,review?'REVIEW_REQUIRED':'GRAPH_STORED',{driveId:evidence.driveId,itemId:evidence.itemId});
 },{isolationLevel:'Serializable'});},
 async finalize(actorId,input,hash,reserved){assertInvoiceRuntime(true);await assertInvoiceProviderAuthority();const db=await database();return db.$transaction(async tx=>{
  const q=query(tx);await invoiceLiveAccess(q,actorId,true);
  await lock(q,'rentabilidad:fast-get-revision:v1');await lock(q,'rentabilidad:writer:v1');
  const row=await receipt(q,actorId,input.requestId);if(!row||row.payload_hash!==hash||row.id!==reserved.id)throw new InvoiceIntakeError('INVOICE_RECEIPT_CONFLICT',409);
  if(row.state==='COMPLETE'){const p=await q('SELECT version FROM rentabilidad_invoice_periods WHERE receipt_id=$1::uuid LIMIT 1',[row.id]);return completed(row,input,p[0].version,true);}
  if(row.state!=='GRAPH_STORED'||!row.item_id||!row.drive_id||!row.authenticated_web_url)throw new InvoiceIntakeError('INVOICE_GRAPH_RECEIPT_REQUIRED',409);
  await periodCheck(q,input,row.replacement_source_version);
  // Fail closed if existing trigger chain was disabled after migration.
  const chain=await q(`SELECT count(*)::int AS count FROM pg_trigger WHERE tgenabled='A' AND ((tgrelid=to_regclass('public.facturas_recibidas') AND tgname='rentabilidad_fast_get_revision' AND tgfoid=to_regprocedure('public.rentabilidad_get_revision_bump()')) OR (tgrelid=to_regclass('public.rentabilidad_get_revisions') AND tgname='rentabilidad_derived_revision' AND tgfoid=to_regprocedure('rentabilidad_derived.after_revision_insert()'))) LIMIT 1`);
  if(chain[0]?.count!==2)throw new InvoiceIntakeError('INVOICE_PUBLICATION_CHAIN_REQUIRED',503);
  await assertInvoiceNotDuplicate(q,input,row.id);
  const valid=invoiceHumanCoverageValid(input.extraction,input.netAmount);const id=randomUUID();
  // No invented gross amount or VAT: native header explicitly represents the human net-only evidence.
  await tx.facturaRecibida.create({data:{id,proveedor:INVOICE_PROVIDER_LABELS[input.providerKey],numFactura:input.invoiceNumber,fecha:new Date(input.invoiceDate+'T00:00:00Z'),base:Number(input.netAmount),tipoIva:0,importeIva:0,total:Number(input.netAmount),concepto:`Recepción panel · servicio ${input.serviceMonth} · neto EUR verificado por usuario; IVA no extraído`,estado:valid?'VALIDADA':'PENDIENTE_REVISION',calidad:valid?'VALIDA':'REVISAR_LECTURA',naturalezaDocumento:'FACTURA_RECIBIDA',archivoUrl:row.authenticated_web_url,archivoOneDrive:invoiceStoragePath(input,input.fileHash),oneDriveRutaActual:invoiceStoragePath(input,input.fileHash),carpetaOrigen:invoiceStoragePath(input,input.fileHash).split('/').slice(0,-1).join('/'),oneDriveItemId:row.item_id,oneDriveDriveId:row.drive_id,ocrCompletado:false,
   lineasDetalle:valid?JSON.stringify(input.extraction!.lines.map(l=>({descripcion:l.description,importe:l.netAmount,reference:l.reference,domain:l.domain,mesServicio:input.serviceMonth,moneda:'EUR'}))):null,
   datosOcrRaw:JSON.stringify({source:'HUMAN_PANEL_METADATA_NOT_OCR',serviceMonth:input.serviceMonth,currency:'EUR',originalCurrency:input.sourceCurrency,sourceNetAmount:input.sourceNetAmount,exchangeRate:input.exchangeRate,conversionReason:input.conversionReason,humanVerified:valid,extraction:input.extraction??null,netOnly:true})}});
  if(input.replacementInvoiceId){
   // Original stays native. Its RECHAZADA mark is consumed by existing economic eligibility filters.
   const old=await q('SELECT estado::text AS state FROM facturas_recibidas WHERE id=$1 LIMIT 1 FOR UPDATE',[input.replacementInvoiceId]);
   await tx.facturaRecibida.update({where:{id:input.replacementInvoiceId},data:{estado:'RECHAZADA'}});
   await audit(tx,row.id,actorId,'REPLACED',{oldInvoiceId:input.replacementInvoiceId,newInvoiceId:id,before:old[0].state,after:'RECHAZADA',reason:input.reason});
  }
  const rev=await q("SELECT v.revision::text AS revision FROM rentabilidad_get_revisions v WHERE v.graph='stage-business-blocks-material-get-v1' ORDER BY v.revision DESC LIMIT 1");if(!rev[0])throw new InvoiceIntakeError('INVOICE_REVISION_REQUIRED',503);
  const version=input.expectedVersion+1;
  await tx.$executeRawUnsafe(`INSERT INTO rentabilidad_invoice_periods(receipt_id,invoice_id,provider_key,service_month,version,net_cents,currency,human_verified,extraction,replacement_invoice_id,revision,actor_id,reason) VALUES($1::uuid,$2,$3,$4,$5,$6::bigint,'EUR',$7,$8::jsonb,$9,$10::bigint,$11,$12)`,row.id,id,input.providerKey,input.serviceMonth,version,exactInvoiceCents(input.netAmount).toString(),valid,JSON.stringify(input.extraction??null),input.replacementInvoiceId??null,rev[0].revision,actorId,input.reason);
  await tx.$executeRawUnsafe("UPDATE rentabilidad_invoice_receipts SET state='COMPLETE',invoice_id=$1,revision=$2::bigint,updated_at=clock_timestamp() WHERE id=$3::uuid",id,rev[0].revision,row.id);
  await audit(tx,row.id,actorId,'FINALIZED',{invoiceId:id,serviceMonth:input.serviceMonth,version,revision:rev[0].revision,humanVerified:valid,reason:input.reason});
  return completed({...row,invoice_id:id},input,version,false);
 },{isolationLevel:'Serializable',timeout:20000});}
};
export async function createInvoice(actorId:number,input:ValidatedInvoice){return runInvoiceSaga(actorId,input,nativeInvoiceSagaStore,uploadInvoiceToStaging);}
export const INVOICE_PROVIDER_LABELS:Record<InvoiceProviderKey,string>={GOOGLE_WORKSPACE:'Google Workspace',CLOUD_101:'Cloud 101',ACENS:'Acens',DACAST:'Dacast',TELEFONICA:'Telefónica',MOVISTAR:'Movistar',XFERA:'Xfera',YOIGO:'Yoigo',AIRE:'Aire',WILDIX:'Wildix',STARLINK:'Starlink',NOMINALIA:'Nominalia',SHEETGO:'Sheetgo',ZOOM:'Zoom',COGENT:'Cogent',TEMPLUS:'Templus',XOC:'XOC',RIPE:'RIPE',DE_CIX:'DE-CIX',VAN:'Furgoneta'};
export function invoiceProviderKey(value:string):InvoiceProviderKey|null {
 const n=value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[,.]/g,'').trim().toUpperCase().replace(/\s+/g,' ');
 if(['DACAST INC','DACAST INC AND LTD','DACAST INC AND LIMITED'].includes(n))return 'DACAST';
 const aliases:Record<string,InvoiceProviderKey>={'GOOGLE':'GOOGLE_WORKSPACE','GOOGLE IRELAND LIMITED':'GOOGLE_WORKSPACE','DATOS 101':'CLOUD_101','CLOUD101':'CLOUD_101','ACENS TECHNOLOGIES':'ACENS','TELEFONICA SOLUCIONES':'ACENS','TELEFONICA SOLUCIONES DE INFORMATICA Y COMUNICACIONES DE ESPANA SAU':'ACENS','CLOUD 101 SL':'CLOUD_101','TELEFONICA DE ESPANA':'TELEFONICA','TELEFONICA DE ESPANA SA':'TELEFONICA','TELEFONICA DE ESPANA SAU':'TELEFONICA','TELEFONICA MOVILES ESPANA SA':'MOVISTAR','TELEFONICA MOVILES ESPANA SAU':'MOVISTAR','XFERA MOVILES SAU':'XFERA','COGENT COMMUNICATIONS ESPANA SL':'COGENT','NOMINALIA INTERNET SL':'NOMINALIA','SHEETGO EUROPE SL':'SHEETGO','STARLINK INTERNET SERVICES LIMITED':'STARLINK','WILDIX OU':'WILDIX','AIRE NETWORKS':'AIRE','AIRE NETWORKS DEL MEDITERRANEO SLU':'AIRE','XFERA MOVILES':'XFERA','DE CIX':'DE_CIX','WILDIX BORGES':'WILDIX'};
 if(aliases[n])return aliases[n];
 return INVOICE_PROVIDER_KEYS.find(k=>n===k||n===INVOICE_PROVIDER_LABELS[k].normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase())??null;
}
/** All queries execute in a RO snapshot. Never calls providers, worker, rebuild or sync. */
export async function getInvoiceMatrix(year:number,actorId:number):Promise<InvoiceMatrixResponse>{
 if(!Number.isInteger(year)||year<2000||year>2099)throw new InvoiceIntakeError('INVOICE_YEAR_INVALID');const db=await database();
 return db.$transaction(async tx=>{
  await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');const q=query(tx);const access=await invoiceLiveAccess(q,actorId);
  const requirements=await q('SELECT DISTINCT ON(provider_key) provider_key,due_months,estimated_cents::text,estimate_basis,id::text,version FROM rentabilidad_invoice_requirements WHERE year=$1 ORDER BY provider_key,version DESC LIMIT 30',[year]);
  const periods=await q(`SELECT p.provider_key,p.service_month,p.version,p.net_cents::text,p.human_verified,p.extraction,p.revision::text,p.currency,f.datos_ocr_raw,f.lineas_detalle,f.concepto,f.id,f.num_factura,f.fecha::date::text AS date,f.estado::text,f.calidad::text,f.copia_de_id,f.conflicto_identidad,f.duplicado_externo,f.naturaleza_documento::text,coalesce(a.graph_web_url,r.authenticated_web_url) AS authenticated_web_url,r.id::text AS receipt_id,a.state AS annulment_state,a.reason AS annulment_reason,a.actor_id AS annulment_actor_id,a.completed_at::text AS annulment_at
   FROM rentabilidad_invoice_periods p JOIN facturas_recibidas f ON f.id=p.invoice_id JOIN rentabilidad_invoice_receipts r ON r.id=p.receipt_id
   LEFT JOIN rentabilidad_invoice_annulments a ON a.receipt_id=r.id
   WHERE p.service_month >= $1 AND p.service_month <= $2 ORDER BY p.provider_key,p.service_month,p.version DESC LIMIT 2401`,[`${year-1}-01`,`${year}-12`]);
  if(periods.length>2400)throw new InvoiceIntakeError('INVOICE_MATRIX_COVERAGE_REQUIRED',409);
  const nativeDocs:NativeInvoiceDocument[]=[];
  for(let offset=0;offset<10000;offset+=500){
   const page=await q(`SELECT f.id,f.proveedor,f.num_factura,f.fecha::date::text AS date,f.concepto,f.base::text,f.estado::text,f.calidad::text,f.copia_de_id,f.conflicto_identidad,f.duplicado_externo,f.naturaleza_documento::text,f.lineas_detalle,f.datos_ocr_raw,f.archivo_url,f.archivo_onedrive AS archivo_one_drive,f.onedrive_ruta_actual AS one_drive_ruta_actual,f.carpeta_origen
     FROM facturas_recibidas f WHERE ((f.fecha >= $1::date AND f.fecha < $2::date) OR f.datos_ocr_raw LIKE '%HUMAN_PANEL_METADATA_NOT_OCR%') AND NOT EXISTS(SELECT 1 FROM rentabilidad_invoice_periods p WHERE p.invoice_id=f.id) ORDER BY f.id LIMIT 500 OFFSET $3`,[`${year-1}-01-01`,`${year+1}-01-01`,offset]);
   nativeDocs.push(...page);if(page.length<500)break;if(offset===9500)throw new InvoiceIntakeError('INVOICE_NATIVE_COVERAGE_REQUIRED',409);
  }
  const current=await q("SELECT v.revision::text AS revision FROM rentabilidad_get_revisions v WHERE v.graph='stage-business-blocks-material-get-v1' ORDER BY v.revision DESC LIMIT 1");
  const publication=current[0]?await q(`SELECT id::text FROM rentabilidad_derived.publication_jobs j WHERE environment='STAGING' AND graph='stage-business-blocks-material-get-v1' AND revision=$1::bigint AND phase='COMPLETED' AND NOT superseded AND generation=desired_generation
    AND (SELECT count(DISTINCT period) FROM rentabilidad_runtime_presentations WHERE revision=j.revision AND period>=$2 AND period<=$3)=12
    AND (SELECT count(DISTINCT period) FROM rentabilidad_public_detail_reports WHERE environment='STAGING' AND mode='real' AND revision=j.revision AND period>=$2 AND period<=$3)=12 LIMIT 1`,[current[0].revision,`${year}-01`,`${year}-12`]):[];
  // A completed job alone never proves that a new document funded the report.
  const financialSources=publication.length?await q(`SELECT DISTINCT d.period,evidence->>'sourceId' AS invoice_id,'DETAIL'::text AS source_kind
    FROM rentabilidad_public_detail_reports d CROSS JOIN LATERAL jsonb_path_query(d.payload->'report'->'products','$[*].sources[*] ? (@.status == "REAL" && @.sourceId != null)') evidence
    WHERE d.environment='STAGING' AND d.mode='real' AND d.revision=$1::bigint AND d.period>=$2 AND d.period<=$3
      AND EXISTS(SELECT 1 FROM rentabilidad_runtime_presentations rp WHERE rp.revision=d.revision AND rp.period=d.period LIMIT 1)
    UNION ALL SELECT DISTINCT r.period,evidence->>'invoiceId' AS invoice_id,'ANNUAL_DACAST'::text AS source_kind
    FROM rentabilidad_runtime_presentations r CROSS JOIN LATERAL jsonb_path_query(r.report->'products','$[*].sources[*] ? (@.status == "REAL" && @.source == "annual-service:dacast:4922:2026-10" && @.amount == 1834.58)') evidence
    WHERE r.revision=$1::bigint AND r.period='2026-10' AND evidence->'invoiceBinding'->>'version'='DACAST_ANNUAL_NATIVE_INVOICE_BINDING_V1'
      AND evidence->'invoiceBinding'->>'evidenceOnly'='true' AND evidence->'invoiceBinding'->>'confirmedCostUnchanged'='true'
      AND evidence->'invoiceBinding'->>'bankReconciliationUnchanged'='true' LIMIT 2401`,[current[0].revision,`${year-1}-01`,`${year}-12`]):[];
  if(financialSources.length>2400)throw new InvoiceIntakeError('INVOICE_FINANCIAL_COVERAGE_REQUIRED',409);
  // Request-local indexes over the same complete, authorized snapshot. Preserve first-match and source order.
  const cellKey=(provider:string,month:string)=>`${provider}:${month}`;
  const ruleByProvider=new Map<string,(typeof requirements)[number]>();
  for(const rule of requirements)if(!ruleByProvider.has(rule.provider_key))ruleByProvider.set(rule.provider_key,rule);
  const periodsByCell=new Map<string,typeof periods>();
  for(const period of periods){
   const cell=cellKey(period.provider_key,period.service_month),bucket=periodsByCell.get(cell)??[];
   bucket.push(period);periodsByCell.set(cell,bucket);
  }
  const documentsByCell=new Map<string,NativeInvoiceDocument[]>(),nativeServiceMonths=new Map<NativeInvoiceDocument,string|null>();
  for(const document of nativeDocs){
   const provider=invoiceProviderKey(document.proveedor);if(provider===null)continue;
   const serviceMonth=nativeInvoiceServiceMonth(document);nativeServiceMonths.set(document,serviceMonth);
   const rule=ruleByProvider.get(provider);
   // Date fallback is display-only, never evidence of service month or financial coverage.
   const displayMonth=serviceMonth??(rule?.due_months.length===12?document.date.slice(0,7):null);
   if(displayMonth===null)continue;
   const cell=cellKey(provider,displayMonth),bucket=documentsByCell.get(cell)??[];
   bucket.push(document);documentsByCell.set(cell,bucket);
  }
  const rows:InvoiceMatrixResponse['rows']=[],costEvidence:MatrixCostEvidence[]=[];
  for(const key of INVOICE_PROVIDER_KEYS)for(let index=0;index<24;index++){
   const month=index%12+1,serviceMonth=`${index<12?year-1:year}-${String(month).padStart(2,'0')}`,rule=ruleByProvider.get(key),ownPeriods=periodsByCell.get(cellKey(key,serviceMonth))??[],p=ownPeriods[0];
   const due=!!rule?.due_months.includes(month);const validPeriods=ownPeriods.filter(p=>p.human_verified===true&&p.calidad==='VALIDA'&&['VALIDADA','CONTABILIZADA'].includes(p.estado)&&!p.copia_de_id&&!p.conflicto_identidad&&!p.duplicado_externo&&p.naturaleza_documento==='FACTURA_RECIBIDA'&&p.currency==='EUR'&&invoiceHumanCoverageValid(p.extraction,centsDecimal(p.net_cents)));const currentPeriods=ownPeriods.filter(p=>p.estado!=='RECHAZADA');const valid=validPeriods.length>0&&validPeriods.length===currentPeriods.length;
   const published=!!publication.length&&currentPeriods.every(p=>BigInt(current[0].revision)>=BigInt(p.revision));
   // Persisted fallback only. The existing monthly engine evaluates REAL history below.
   const estimatedAmountCents:string|null=due?(rule?.estimated_cents??null):null,estimateBasis:string|null=due?(rule?.estimate_basis??null):null;
   const documents=documentsByCell.get(cellKey(key,serviceMonth))??[];
   const currentDocuments=documents.filter(d=>d.estado!=='RECHAZADA');const nativeSafe=currentDocuments.length>0&&currentDocuments.every(nativeInvoiceSafe);
   const nativeCoverage=nativeSafe&&currentDocuments.every(d=>nativeServiceMonths.get(d)===serviceMonth&&nativeInvoiceHumanCoverage(d));
   const coverage=(currentPeriods.length>0||currentDocuments.length>0)&&(!currentPeriods.length||valid)&&(!currentDocuments.length||nativeCoverage);
   const integrated=([...currentPeriods,...currentDocuments].every(d=>financialSources.some(s=>s.period===serviceMonth&&s.invoice_id===d.id&&(key!=='DACAST'||s.source_kind==='ANNUAL_DACAST'))))&&['GOOGLE_WORKSPACE','CLOUD_101','ACENS','ZOOM','DACAST'].includes(key);
   const status=!due&&!p&&!documents.length?'NO_APLICA':!coverage?'ESTIMADO':!published?'PENDIENTE_PUBLICACION':!integrated?'ESTIMADO':'REAL';
   for(const d of currentPeriods){
    const valid=validPeriods.includes(d),metadata=parsedMetadata(d.datos_ocr_raw);
    costEvidence.push(matrixCostEvidence(key,serviceMonth,d.id,d.net_cents,d.currency,d.extraction,metadata,d.lineas_detalle,d.concepto,false,status==='REAL'&&valid));
   }
   for(const d of currentDocuments){
    let amount:string|null=null;try{amount=exactInvoiceCents(d.base).toString();}catch{/* unknown is not zero */}
    const metadata=parsedMetadata(d.datos_ocr_raw);
    costEvidence.push(matrixCostEvidence(key,serviceMonth,d.id,amount,typeof metadata.currency==='string'?metadata.currency:'XXX',metadata.extraction,metadata,d.lineas_detalle,d.concepto,nativeDocumentVola(d),status==='REAL'));
   }
   rows.push({providerKey:key,providerLabel:INVOICE_PROVIDER_LABELS[key],serviceMonth,status,...(p?{origin:'IO' as const}:documents.length?{origin:documents.some(nativeDocumentVola)?'VOLA' as const:'IO' as const}:{}),reinvoiceStatus:documents.some(nativeDocumentVola)?'BILLVOLA_PENDING_REINVOICE':null,version:p?.version??0,estimatedAmountCents,estimateBasis,missing:due&&!currentPeriods.length&&!currentDocuments.length,notice:due&&!currentPeriods.length&&!currentDocuments.length?`Falta factura: ${INVOICE_PROVIDER_LABELS[key]} · ${serviceMonth}`:!coverage&&(ownPeriods.length||documents.length)?`Factura recibida, cobertura pendiente: ${INVOICE_PROVIDER_LABELS[key]} · ${serviceMonth}`:published&&!integrated&&coverage?`Factura recibida, integración documental pendiente: ${INVOICE_PROVIDER_LABELS[key]} · ${serviceMonth}`:'',invoices:[...ownPeriods.map(p=>({id:p.id,number:p.num_factura,date:p.date,imputable:validPeriods.includes(p),version:p.version,authenticatedWebUrl:p.authenticated_web_url,...(p.receipt_id?{receiptId:p.receipt_id,receiptState:p.annulment_state==='COMPLETE'?'ANULADA' as const:p.annulment_state?'ANULACION_PENDIENTE' as const:p.estado==='RECHAZADA'?'ANULADA' as const:'ACTIVA' as const,...(p.annulment_reason?{annulmentReason:p.annulment_reason,annulmentActorId:p.annulment_actor_id,annulmentAt:p.annulment_at??undefined}:{})}:{})})),...documents.map(d=>({id:d.id,number:d.num_factura??'',date:d.date,imputable:nativeInvoiceSafe(d)&&nativeInvoiceHumanCoverage(d)&&nativeServiceMonths.get(d)===serviceMonth,version:0,...(nativeDocumentAuthenticatedUrl(d.archivo_url)?{authenticatedWebUrl:d.archivo_url!}:{})}))]});
  }
  applyInvoiceMonthlyCosts(rows,requirements,costEvidence);
  return {ok:true,schema:INVOICE_SCHEMA,year,canUpload:access.canUpload,canManagePermissions:access.canManagePermissions,rows:rows.filter(r=>r.serviceMonth.startsWith(`${year}-`))};
 },{isolationLevel:'RepeatableRead',timeout:15000});
}
const centsDecimal=(c:string)=>{const n=BigInt(c);return `${n/BigInt(100)}.${(n%BigInt(100)).toString().padStart(2,'0')}`;};

interface NativeInvoiceDocument {id:string;proveedor:string;num_factura:string|null;date:string;concepto?:string|null;base:string;estado:string;calidad:string;copia_de_id:string|null;conflicto_identidad:boolean;duplicado_externo:boolean;naturaleza_documento:string;lineas_detalle:string|null;datos_ocr_raw:string|null;archivo_url:string|null;archivo_one_drive?:string|null;one_drive_ruta_actual?:string|null;carpeta_origen?:string|null}
function parsedMetadata(s:string|null):Record<string,unknown>{try{const v=JSON.parse(s??'{}');return v&&typeof v==='object'&&!Array.isArray(v)?v:{};}catch{return {};}}
/** Exact historical annual declarations are display links, NEVER coverage proof. */
export function nativeInvoiceServiceMonth(d:Pick<NativeInvoiceDocument,'id'|'datos_ocr_raw'|'lineas_detalle'>):string|null {
 const metadata=parsedMetadata(d.datos_ocr_raw);if(typeof metadata.serviceMonth==='string'&&/^20\d{2}-(0[1-9]|1[0-2])$/.test(metadata.serviceMonth))return metadata.serviceMonth;
 try{const lines=JSON.parse(d.lineas_detalle??'[]');if(Array.isArray(lines)&&lines.length){const months=[...new Set(lines.map(l=>l.mesServicio))];if(months.length===1&&typeof months[0]==='string'&&/^20\d{2}-(0[1-9]|1[0-2])$/.test(months[0]))return months[0];}}catch{}
 const declared:Record<string,string>={'f1f5324b-5624-469c-8b44-bcc6567766a1':'2026-10','6580952b-c711-48f4-adc3-bf2886850207':'2026-07','26284fff-b453-49ff-956b-2f6bb29f62e1':'2026-07'};return declared[d.id]??null;
}
function nativeInvoiceSafe(d:NativeInvoiceDocument):boolean{return d.calidad==='VALIDA'&&['VALIDADA','CONTABILIZADA'].includes(d.estado)&&!d.copia_de_id&&!d.conflicto_identidad&&!d.duplicado_externo&&d.naturaleza_documento==='FACTURA_RECIBIDA'&&!(invoiceProviderKey(d.proveedor)==='DACAST'&&d.num_factura==='231001');}
function nativeInvoiceHumanCoverage(d:NativeInvoiceDocument):boolean{const m=parsedMetadata(d.datos_ocr_raw);return m.source==='HUMAN_PANEL_METADATA_NOT_OCR'&&m.humanVerified===true&&m.netOnly===true&&m.currency==='EUR'&&invoiceHumanCoverageValid(m.extraction,d.base);}

function nativeDocumentAuthenticatedUrl(value:string|null):boolean {if(!value)return false;try{const u=new URL(value);return u.protocol==='https:'&&u.hostname.endsWith('.sharepoint.com')&&!u.search&&!u.hash&&!u.username&&!u.password;}catch{return false;}}

function nativeDocumentVola(d:NativeInvoiceDocument):boolean {return [d.archivo_one_drive,d.one_drive_ruta_actual,d.carpeta_origen].some(p=>typeof p==='string'&&/(?:^|[\\/])vola(?:[\\/]|$)/i.test(p));}

/** Provider-level persisted rules cover only the native IO net-EUR total.
 * Explicit components, other currencies and VOLA never inherit that budget. */
function matrixCostEvidence(provider:string,serviceMonth:string,id:string,amountCents:string|null,currency:string,extraction:unknown,metadata:Record<string,unknown>,detail:string|null,concept:string|null|undefined,vola:boolean,real:boolean):MatrixCostEvidence {
 let component=typeof metadata.component==='string'&&metadata.component.trim()?metadata.component:'INVOICE_TOTAL';
 let nativeLines:Record<string,any>[]=[];try{const parsed=JSON.parse(detail??'[]');if(Array.isArray(parsed))nativeLines=parsed.filter(l=>l&&typeof l==='object');}catch{}
 const explicitComponents=[...new Set(nativeLines.map(l=>l.component).filter(c=>typeof c==='string'&&c.trim()))];
 if(explicitComponents.length)component=explicitComponents.length===1?explicitComponents[0]:'MIXED_COMPONENTS';
 const annualZoom=provider==='ZOOM'&&(
  metadata.annualZoom===true||metadata.periodicityMonths===12||/annual|anual/i.test(component)||/\bannual\b|\banual\b/i.test(concept??'')
  ||nativeLines.some(l=>l.annualZoom===true||l.periodicityMonths===12||/annual|anual/i.test(String(l.component??''))||/\bannual\b|\banual\b/i.test(String(l.descripcion??l.description??'')))
 );
 if(annualZoom)component='annualZoom';
 const extractionLines=extraction&&typeof extraction==='object'&&Array.isArray((extraction as any).lines)?(extraction as any).lines:[];
 const lines=extractionLines.map((line:any)=>{let amountCents:string|null=null;try{amountCents=exactInvoiceCents(line.netAmount).toString();}catch{}return {amountCents};});
 const source=vola?'facturas_recibidas:VOLA':typeof metadata.costSource==='string'&&metadata.costSource.trim()?metadata.costSource:'facturas_recibidas:IO';
 return {provider,source,component,currency:/^[A-Z]{3}$/.test(currency??'')?currency:'XXX',id,serviceMonth,amountCents,real,lines};
}
