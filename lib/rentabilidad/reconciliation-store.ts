import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { assertRentabilidadConfiguration } from './store';
import { actorSchema, moneyToCents as importCents, RentabilidadError, sourceHash } from './types';
import { assertReconciliationHead, buildReconciliationResponse, exactReconciliationText, manualGoogleLines, reconciliationContractCandidates, reconciliationInvoiceLines, reconciliationLatest, reconciliationManualKey, reconciliationMonths, reconciliationNativeSaleEvidence, reconciliationProvider, reconciliationReplay, reconciliationSaleMatchesContract, validateReconciliationMutation } from './reconciliation';
import { RECONCILIATION_SCHEMA, reconciliationQuerySchema, reconciliationRefreshSchema } from './reconciliation-types';
import { placeReconciliationZoom } from './reconciliation-zoom';
import { readZoomInvoiceMonthCosts } from './meeting-reader';
import type { NativeSale } from './bloques';
import { detailPrincipalSchema, type DetailPrincipal } from './detail-cache';
import { reconciliationSharedTargetValid } from './reconciliation-destinations';
import type { ReconciliationCommandResult, ReconciliationContract, ReconciliationHistory, ReconciliationMutationResult, ReconciliationPresentation, ReconciliationProvider, ReconciliationQuery, ReconciliationResponse } from './reconciliation-types';
import type { DurableRuntimePackageMetadata } from './durable-runtime-read';

export type ReconciliationReadQuery = (sql:string,args?:unknown[])=>Promise<any[]>;
type Tx = Prisma.TransactionClient;
const TABLE = 'public.rentabilidad_reconciliation_events';
/** Only this native command may append reconciliation events. No generic writer is relaxed. */
export function assertReconciliationRuntime(env: Record<string,string|undefined> = process.env): 'STAGING' | 'PRODUCTION' {
  if (env.VERCEL_ENV === 'production') {
    let valid = false;
    try {
      const u = new URL(env.DATABASE_URL ?? '');
      valid = ['postgres:', 'postgresql:'].includes(u.protocol) && u.hostname === 'yamanote.proxy.rlwy.net' && u.port === '34880'
        && u.pathname === '/railway' && decodeURIComponent(u.username) === 'postgres';
    } catch { /* Never propagate a DSN or credential. */ }
    if (!valid || env.RENTABILIDAD_ENABLED !== '1' || env.RENTABILIDAD_PRODUCTION_READ_ONLY !== '1'
      || env.FINANCE_EXTERNAL_ACTIONS_DISABLED !== '1' || env.FINANCE_STAGING_SANDBOX === '1' || env.AREA4_OWNER_USER_ID !== '3')
      throw new RentabilidadError('RECONCILIATION_PRODUCTION_REQUIRED',404);
    return 'PRODUCTION';
  }
  assertRentabilidadConfiguration(env);
  if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='staging'||env.RENTABILIDAD_ENABLED!=='1')throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED',404);
  return 'STAGING';
}
export function assertReconciliationWritable(env:Record<string,string|undefined> = process.env) {
  if(env.FINANCE_DEPLOYMENT_READ_ONLY==='1'||env.IO_PRODUCTION_READ_ONLY==='1')throw new RentabilidadError('RENTABILIDAD_READ_ONLY',403);
  assertReconciliationRuntime(env);
}
function assertCommandPrincipal(actorId:number,principal?:DetailPrincipal) {
  if(assertReconciliationRuntime()!=='PRODUCTION')return;
  if(!principal)throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
  const p=detailPrincipalSchema.parse(principal);
  if(p.actorId!==actorId)throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
  if(p.globalReadOnly)throw new RentabilidadError('RENTABILIDAD_READ_ONLY',403);
}
/** Called on EVERY read/write, even cache/ledger hits. Never trusts a session role cache. */
async function assertReader(query: ReconciliationReadQuery, actorId:number, lock=false) {
  actorSchema.parse(actorId);const environment=assertReconciliationRuntime();
  if(environment==='PRODUCTION'&&actorId!==3)throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
  const identity=await query("SELECT current_database() AS db,current_user AS usuario,current_setting('transaction_read_only') AS \"readOnly\",current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication,current_setting('port') AS port LIMIT 1");
  const database=environment==='PRODUCTION'?'railway':'io_staging_finanzas',user=environment==='PRODUCTION'?'postgres':database;
  if(identity.length!==1||identity[0].db!==database||identity[0].usuario!==user||identity[0].replication!=='origin'||identity[0].port!=='5432')throw new RentabilidadError('RECONCILIATION_IDENTITY_REQUIRED',404);
  if(identity[0].readOnly!==(lock?'off':'on')||identity[0].isolation!==(lock?'read committed':'repeatable read'))throw new RentabilidadError('RECONCILIATION_TRANSACTION_REQUIRED',403);
  const actor=await query(`SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1${lock?' FOR SHARE':''}`,[actorId]);
  if(actor.length!==1||actor[0].id!==actorId)throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
}
async function readLedger(query:ReconciliationReadQuery,provider?:ReconciliationProvider):Promise<{available:boolean;history:ReconciliationHistory[]}> {
  const tables=await query("SELECT to_regclass('public.rentabilidad_reconciliation_events') IS NOT NULL AS available LIMIT 1");
  if(!tables[0]?.available)return {available:false,history:[]};
  const history:ReconciliationHistory[]=[];
  for(let offset=0;offset<100000;offset+=500){
    const rows=await query(`SELECT id,kind,stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "createdAt",reason,payload FROM ${TABLE}${provider?' WHERE provider=$1':''} ORDER BY created_at,id LIMIT 500 OFFSET ${offset}`,provider?[provider]:[]);
    for(const row of rows){if(sourceHash(row.payload)!==row.hash)throw new RentabilidadError('RECONCILIATION_HISTORY_HASH_CONFLICT',409);history.push({...row,createdAt:new Date(row.createdAt).toISOString()});}
    if(rows.length<500)return {available:true,history};
  }
  throw new RentabilidadError('RECONCILIATION_HISTORY_COVERAGE_PENDING',409);
}
/** Parent report loader: invoke inside its staging READ ONLY snapshot; missing namespace = empty.
 * Signature: readReconciliation(query, actorId, provider?). No source/totals writer is invoked. */
export async function readReconciliation(query:ReconciliationReadQuery,actorId:number,provider?:ReconciliationProvider) {
  await assertReader(query,actorId);return readLedger(query,provider);
}
async function pages(query:ReconciliationReadQuery,sql:string,args:unknown[]=[]):Promise<any[]> {
  const all:any[]=[];for(let offset=0;offset<100000;offset+=500){const page=await query(`${sql} LIMIT 500 OFFSET ${offset}`,args);all.push(...page);if(page.length<500)return all;}throw new RentabilidadError('RECONCILIATION_SOURCE_COVERAGE_PENDING',409);
}
/** Same caller-owned snapshot; no annual graph/rebuild and no final runtime feeds back as a base. */
async function readProductionBases(query:ReconciliationReadQuery,months:string[],publishedReports?:readonly Record<string,any>[],selected?:DurableRuntimePackageMetadata) {
  if(months.some(month=>!month.startsWith('2026-')))throw new RentabilidadError('RECONCILIATION_PRODUCTION_YEAR_REQUIRED',409);
  const { FAST_PRODUCTION_HEAD_SQL, productionFastSummaryInstalled }=await import('./detail-cache-production');
  const { PRODUCTION_GET_GRAPH }=await import('./fast-summary');
  const { BUSINESS_BLOCKS_ENGINE }=await import('./bloques');
  const { detailHeadSchema, detailCacheScope, DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION, validateDetailCacheRow, assertDetailCacheContext }=await import('./detail-cache');
  const tx={$queryRawUnsafe:(sql:string,...args:any[])=>query(sql,args)};
  if(!await productionFastSummaryInstalled(tx))throw new RentabilidadError('RECONCILIATION_PRODUCTION_BASE_MISSING',503);
  // GET uses the ORIGINAL global publication of one complete durable package.
  // Preparation (publishedReports) and RW mutation never use this historical path.
  if(selected&&(publishedReports||selected.environment!=='PRODUCTION'||!selected.publication))throw new RentabilidadError('RECONCILIATION_PRODUCTION_BASE_MISMATCH',409);
  const heads=selected?[{revision:selected.servedRevision,...selected.publication}]:await query(FAST_PRODUCTION_HEAD_SQL,[PRODUCTION_GET_GRAPH]);
  if(heads.length!==1)throw new RentabilidadError('RECONCILIATION_PRODUCTION_BASE_MISSING',503);
  const head=detailHeadSchema.parse(heads[0]);
  const stored=await query(`SELECT period,payload,report_hash AS hash FROM public.rentabilidad_public_detail_reports
    WHERE environment='PRODUCTION' AND mode='real' AND scope_hash=$1 AND revision=$2::bigint
      AND period=ANY($3::text[]) AND head_id=$4::uuid AND head_version=$5 AND head_hash=$6
      AND engine=$7 AND schema_version=$8 AND conversion_version=$9 ORDER BY period LIMIT 12`,
    [detailCacheScope('PRODUCTION'),head.revision,months,head.id,head.version,head.hash,BUSINESS_BLOCKS_ENGINE,DETAIL_CACHE_SCHEMA,DETAIL_CACHE_CONVERSION]);
  if(stored.length!==months.length||new Set(stored.map(r=>r.period)).size!==months.length)throw new RentabilidadError('RECONCILIATION_PRODUCTION_BASE_MISSING',503);
  const reports=stored.map(row=>{
    if(!months.includes(row.period))throw new RentabilidadError('RECONCILIATION_PRODUCTION_BASE_MISMATCH',409);
    const sealed=validateDetailCacheRow(row.payload);
    assertDetailCacheContext(sealed,{environment:'PRODUCTION',period:row.period,mode:'real',head});
    if(selected){
      const own=selected.heads.find(h=>h.period===row.period),snapshot=sealed.report.snapshot as any;
      if(!own||sealed.reportHash!==own.detailHash||sealed.sourcePin!==selected.sourcePin
        ||snapshot?.id!==own.id||snapshot?.version!==own.version||snapshot?.sourceHash!==own.hash)
        throw new RentabilidadError('RECONCILIATION_PRODUCTION_BASE_MISMATCH',409);
    }
    if(sealed.reportHash!==row.hash||(sealed.report.controls as any)?.runtimePresentation||(sealed.report.controls as any)?.reconciliation)
      throw new RentabilidadError('RECONCILIATION_PRODUCTION_BASE_MISMATCH',409);
    return sealed.report as Record<string,any>;
  });
  const candidates=new Map<string,ReconciliationContract>();
  const negatives:Array<{month:string;clientCode:string;clientName:string;margin:string;pending:boolean}>=[];
  const inputs=publishedReports?reports.map(base=>{
    const own=publishedReports.filter(r=>r.period===base.period);
    if(own.length!==1||own[0].mode!=='real'||sourceHash(own[0].snapshot)!==sourceHash(base.snapshot)
      ||own[0].controls?.reconciliation||own[0].controls?.runtimePresentation)throw new RentabilidadError('RECONCILIATION_PRODUCTION_BASE_MISMATCH',409);
    return own[0];
  }):reports;
  for(const report of inputs){
    for(const client of report.clients??[]){
      const value=Object.hasOwn(client,'rawMargin')?client.rawMargin:client.margin;
      if(typeof value==='number'&&Number.isFinite(value)&&value<0)negatives.push({month:report.period,clientCode:client.clientCode,clientName:client.clientName,margin:String(value),pending:!!(client.pending||client.incomePending||client.costPending)});
      for(const k of client.contracts??[]){
        const code=String(k.contractCode??''),clientCode=String(k.clientCode??client.clientCode??'');
        if(!code||!clientCode.trim())continue;
        const own:ReconciliationContract={contractCode:code,clientCode,clientName:String(k.clientName??client.clientName??''),provider:k.provider??null,product:String(k.product??''),tariff:String(k.tariff??''),description:String(k.description??''),startDate:k.startDate??null,endDate:k.endDate??null,activeMonths:[],sales:[]};
        const old=candidates.get(code);
        if(old&&old.clientCode!==own.clientCode)throw new RentabilidadError('RECONCILIATION_PRODUCTION_CONTRACT_CONFLICT',409);
        const candidate=old??own;
        if(candidate.activeMonths.includes(report.period))throw new RentabilidadError('RECONCILIATION_PRODUCTION_CONTRACT_CONFLICT',409);
        candidate.activeMonths.push(report.period);
        const income=Object.hasOwn(k,'rawIncome')?k.rawIncome:k.income;
        if(typeof income==='number'&&Number.isFinite(income))candidate.sales.push({month:report.period,amountCents:importCents(String(income))});
        candidates.set(code,candidate);
      }
    }
  }
  return {candidates:[...candidates.values()].sort((a,b)=>a.contractCode.localeCompare(b.contractCode)),negatives,
    source:{environment:'PRODUCTION' as const,revision:head.revision,publication:{id:head.id,version:head.version,hash:head.hash},bases:reports.map(report=>({period:report.period,reportHash:sourceHash(report)}))}};
}
async function readSources(query:ReconciliationReadQuery,q:ReconciliationQuery,history:ReconciliationHistory[],available:boolean,writerActorId?:number,publishedReports?:readonly Record<string,any>[],selected?:DurableRuntimePackageMetadata):Promise<ReconciliationResponse> {
  const months=reconciliationMonths(q),year=q.year??q.month!.slice(0,4);
  const environment=assertReconciliationRuntime();
  const allMonths=Array.from({length:12},(_,i)=>`${year}-${String(i+1).padStart(2,'0')}`);
  const production=environment==='PRODUCTION'?await readProductionBases(query,q.provider==='ZOOM'?allMonths:months,publishedReports,selected):null;
  // One native purchase namespace, never header+detail, OCR+native or emitted mirrors twice.
  const invoices=await pages(query,`SELECT id,proveedor AS provider,num_factura AS number,fecha::date::text AS date,base::text AS base,concepto AS concept,
    estado::text AS state,calidad::text AS quality,copia_de_id AS "copyOfId",conflicto_identidad AS "identityConflict",duplicado_externo AS "externalDuplicate",
    naturaleza_documento::text AS nature,version_calidad AS "qualityVersion",version_naturaleza_documento AS "natureVersion",updated_at::text AS "sourceVersion",
    (coalesce(carpeta_origen,'') ILIKE '%3. Confirming Draxton 2026%' OR coalesce(archivo_onedrive,'') ILIKE '%3. Confirming Draxton 2026%' OR coalesce(onedrive_ruta_actual,'') ILIKE '%3. Confirming Draxton 2026%' OR EXISTS(SELECT 1 FROM historial_ubicaciones_facturas_recibidas h WHERE h.factura_id=facturas_recibidas.id AND (h.anterior::text ILIKE '%3. Confirming Draxton 2026%' OR h.actual::text ILIKE '%3. Confirming Draxton 2026%'))) AS "confirmingSupport",
    (nullif(archivo_url,'') IS NOT NULL AND nullif(onedrive_item_id,'') IS NOT NULL AND nullif(onedrive_drive_id,'') IS NOT NULL) AS "hasPdf",
    lineas_detalle AS "lineasDetalle",datos_ocr_raw AS "datosOcrRaw"
    FROM facturas_recibidas WHERE ((fecha>=$1::date AND fecha<$2::date) OR (datos_ocr_raw LIKE '%HUMAN_PANEL_METADATA_NOT_OCR%' AND lower(proveedor) ~ '(google|cloud[[:space:]]*101|datos[[:space:]]*101|acens)'))
      AND lower(proveedor) ~ '(west[[:space:]]*telco|westelco|datos[[:space:]]*101|cloud[[:space:]]*101|acens|telef[oó]nica[[:space:]]+soluciones|google)'
    ORDER BY id`,[`${year}-01-01`,`${Number(year)+1}-01-01`]);
  const rows=invoices.filter(i=>reconciliationProvider(i.provider)===q.provider);
  let lines=rows.flatMap(i=>reconciliationInvoiceLines(i,q.provider));
  const manualKeys=[...new Set(history.filter(h=>h.kind==='manual_google').map(h=>h.key))];
  if(q.provider==='GOOGLE_WORKSPACE')for(const key of manualKeys){const entry=reconciliationLatest(history,'manual_google',key)!;const overlap=rows.some(i=>i.number&&reconciliationManualKey(i.number)===key);lines.push(...manualGoogleLines(entry).filter(l=>l.invoiceDate.startsWith(`${year}-`)).map(l=>overlap?{...l,assignable:false,nonAdditive:true,state:'PENDIENTE' as const,reasons:[...l.reasons,'MANUAL_NATIVE_INVOICE_OVERLAP_REVIEW']}:l));}
  let candidates=production?.candidates??[];
  if(!production){
    const versions=await pages(query,"SELECT stable_key AS key,version,payload FROM rentabilidad_versiones WHERE kind='contract' ORDER BY stable_key,version");
    const rules=await pages(query,"SELECT stable_key AS key,version,payload FROM (SELECT DISTINCT ON(stable_key) stable_key,version,payload FROM rentabilidad_versiones WHERE kind='tariffRule' ORDER BY stable_key,version DESC) rules ORDER BY stable_key");
    const sales=await pages(query,'SELECT codigo_contrato_isp AS "contractCode",mes_servicio AS month,importe_base_centimos::text AS "amountCents" FROM rentabilidad_lineas WHERE mes_servicio>=$1 AND mes_servicio<=$2 ORDER BY id',[`${year}-01`,`${year}-12`]);
    candidates=reconciliationContractCandidates(versions,sales,q.provider==='ZOOM'?allMonths:months,rules.map(r=>({...r.payload,key:r.key,version:r.version})));
  }
  const nativeRows=q.provider==='ZOOM'?await pages(query,`SELECT f.id,f.numero_documento AS number,f.serie_factura AS series,f.fecha::date::text AS date,f.base::text AS base,f.total::text AS total,f.codigo_cliente AS "clientCode",f.nombre_completo AS "clientName",f.id_cliente AS "idCliente",e.id AS "issuedId",e.estado::text AS state,
      ((e.id IS NOT NULL AND ${nativeMirrorConflict('e')}) OR EXISTS(SELECT 1 FROM facturas_emitidas m WHERE m.factura_isp_id IS NULL AND (m.id_externo=f.isp_gestion_id::text OR (m.num_factura=f.numero_documento AND coalesce(m.serie,'')=f.serie_factura AND m.fecha::date=f.fecha AND ${sameInvoiceCustomer('m')})) AND ${nativeMirrorConflict('m')})) AS "identityConflict"
    FROM facturas f LEFT JOIN facturas_emitidas e ON e.factura_isp_id=f.id WHERE f.fecha>=$1::date AND f.fecha<$2::date AND f.serie_factura='ZOOM' ORDER BY f.id`,[`${year}-01-01`,`${Number(year)+1}-01-01`]):[];
  const nativeZoom:NativeSale[]=nativeRows.map(s=>({...s,id:`factura:${s.id}`,nativeId:Number(s.id),issuedId:s.issuedId??null}));
  if(q.provider==='ZOOM'){
    // The existing reader projects private filenames/customer hints locally and never returns OCR.
    const captured:any[]=[];await readZoomInvoiceMonthCosts(async(sql,args)=>{const page=await query(sql,args);captured.push(...page);return page;},year,nativeZoom);
    const enriched=rows.map(i=>{const p=captured.find(p=>p.id===i.id);return {...i,originalFilename:p?.original_filename,customerHints:p?.customer_hints};});
    lines=placeReconciliationZoom(lines,enriched,nativeZoom,candidates,year);
  }
  // Staging test context remains isolated. Production income is applied only by its
  // runtime producer; never merge test lines, assignments or groups into this source census.
  let context: any = null;
  if(environment==='STAGING'){
    const { readPr25PanelContext, mergePr25PanelLines } = await import('./pr25-panel-context');
    context=await readPr25PanelContext(query,year,writerActorId===undefined?undefined:{writerActorId});
    lines=mergePr25PanelLines(lines,context,q.provider);
  }
  const result=buildReconciliationResponse(q,lines,candidates,history,available,nativeZoom);
  if(context){result.testContextHash=sourceHash(context);result.groups=context.groups;result.notes.push('Datos de prueba staging declarados por Víctor: no son facturas nuevas, ni decisiones auditadas de un usuario, ni una sesión autenticada.');}
  if(production){
    result.productionSource=production.source;
    if(q.year==='2026'){
      const { validatePr25CompanyGroups }=await import('./company-groups-pr25');
      result.groups=validatePr25CompanyGroups(candidates);
    }
  }
  result.nativeSales=nativeZoom.filter(s=>!s.identityConflict&&!['ANULADA','BORRADOR','RECHAZADA','CANCELADA'].includes(s.state??'')).map(s=>({...reconciliationNativeSaleEvidence(s),clientName:s.clientName,amountCents:s.base==null?null:importCents(s.base)}));
  // Client margins are global, not four provider-local alerts. ZOOM is their sole channel.
  const negatives=q.provider==='ZOOM'?(production?production.negatives.filter(n=>months.includes(n.month)):await pages(query,`SELECT s.month,c->>'clientCode' AS "clientCode",c->>'clientName' AS "clientName",c->>'margin' AS margin,
      (coalesce(c->>'pending','false')='true' OR coalesce(c->>'incomePending','false')='true' OR coalesce(c->>'costPending','false')='true') AS pending
    FROM (SELECT DISTINCT ON(month) month,payload FROM rentabilidad_snapshots WHERE month>=$1 AND month<=$2 AND coalesce(payload->>'mode','real')='real' ORDER BY month,(kind='PROYECCION') DESC,version DESC,created_at DESC,id DESC) s
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(s.payload->'clients','[]'::jsonb)) c
    WHERE CASE WHEN jsonb_typeof(c->'margin')='number' THEN (c->>'margin')::numeric<0 ELSE false END
    ORDER BY s.month,c->>'clientCode'`,[months[0],months[months.length-1]])):[];
  for(const n of negatives){const key=`client-negative:${n.month}:${n.clientCode}`,h=reconciliationLatest(history,'alert',key),p=h?.payload as any,pending=n.pending===true;result.alerts.push({key,type:'CLIENT_NEGATIVE_MARGIN',provider:'ZOOM',month:n.month,clientCode:n.clientCode,amountCents:importCents(n.margin),basis:pending?'provisional':'real',pending,message:`Cliente ${n.clientName??n.clientCode}: margen ${pending?'PROVISIONAL negativo (base numérica observada; ingresos o costes pendientes)':'REAL negativo'} en la última foto.`,state:p?.state??'open',reason:h?.reason??null,version:h?.version??0,hash:h?.hash??null});}
  return result;
}
async function database(){assertReconciliationRuntime();return (await import('../prisma')).prisma;}
function adapter(tx:Tx):ReconciliationReadQuery{return (sql,args=[])=>tx.$queryRawUnsafe(sql,...args);}
// Identical formatting-only customer and mirror constraints to the native book reader.
function sameInvoiceCustomer(a:string) {
  const nif=(f:string)=>`regexp_replace(upper(coalesce(${f},'')),'[^A-Z0-9]','','g')`,name=(f:string)=>`btrim(regexp_replace(upper(coalesce(${f},'')),'[[:space:]]+',' ','g'))`;
  return `((${nif(`${a}.cif`)}<>'' AND ${nif('f.nif_cif')}<>'' AND ${nif(`${a}.cif`)}=${nif('f.nif_cif')}) OR ((${nif(`${a}.cif`)}='' OR ${nif('f.nif_cif')}='') AND ${name(`${a}.cliente`)}<>'' AND ${name(`${a}.cliente`)}=${name('f.nombre_completo')}))`;
}
function nativeMirrorConflict(a:string){return `(${a}.num_factura<>f.numero_documento OR ${a}.fecha::date<>f.fecha OR ${a}.base::numeric<>f.base OR round(${a}.total::numeric,2)<>f.total OR (${a}.serie IS NOT NULL AND ${a}.serie<>f.serie_factura) OR NOT ${sameInvoiceCustomer(a)})`;}
/** Lightweight gate before reading provider source lines. Always guarded and read-only. */
export async function readReconciliationHistory(year:string,actorId:number) {
  if(!/^20\d{2}$/.test(year))throw new RentabilidadError('RECONCILIATION_YEAR_INVALID');
  const db=await database();return db.$transaction(async tx=>{await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);const query=adapter(tx);await assertReader(query,actorId);return readLedger(query);},{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:60000,maxWait:15000});
}
export function hasActiveFinancialReconciliation(history:ReconciliationHistory[]) {
  return history.some(h=>h.kind==='assignment'||h.kind==='manual_google'||h.kind==='rule'&&(h.payload as any).active===true);
}
export const getReconciliationResponse = getReconciliation;
/** Public service: getReconciliation({provider,month}|{provider,year}, liveUserId). */
export async function getReconciliation(raw:ReconciliationQuery,actorId:number):Promise<ReconciliationResponse> {
  const q=reconciliationQuerySchema.parse(raw),db=await database();
  return db.$transaction(async tx=>{
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    const query=adapter(tx);await assertReader(query,actorId);
    let selected:DurableRuntimePackageMetadata|undefined;
    if(assertReconciliationRuntime()==='PRODUCTION'){
      const {readDurableRuntimePackageMetadataFromTransaction}=await import('./durable-runtime-read');
      selected=await readDurableRuntimePackageMetadataFromTransaction(query,'PRODUCTION')??undefined;
      if(!selected)throw new RentabilidadError('RUNTIME_PRESENTATION_MISSING',503);
    }
    const ledger=await readLedger(query,q.provider);
    const result=await readSources(query,q,ledger.history,ledger.available,undefined,undefined,selected);
    if(selected){
      result.publicationStatus=selected.publicationStatus;
      result.runtimePackage=selected;
      if(selected.publicationStatus.pending)result.notes.push('Fuentes de proveedor y decisiones actuales; base de contratos publicada pendiente de actualizar. No se han reconstruido derivados desde esta lectura.');
    }
    return result;
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:60000,maxWait:15000});
}
/** Runtime preparation caller owns RR/RO and before/after/CAS pins. No new transaction,
 * no context fixture and no source writer. Four providers even with an empty ledger. */
export async function readProductionReconciliationResponsesFromTransaction(query:ReconciliationReadQuery,year:string,actorId:number,reports:readonly Record<string,any>[]) {
  if(year!=='2026'||assertReconciliationRuntime()!=='PRODUCTION'||reports.length!==12
    ||new Set(reports.map(r=>r.period)).size!==12)throw new RentabilidadError('RECONCILIATION_PRODUCTION_BASE_MISSING',503);
  await assertReader(query,actorId);
  const ledger=await readLedger(query),responses:ReconciliationResponse[]=[];
  for(const provider of ['ZOOM','CLOUD_101','ACENS','GOOGLE_WORKSPACE'] as const)
    responses.push(await readSources(query,{provider,year},ledger.history.filter(h=>h.payload.provider===provider),ledger.available,undefined,reports));
  if(new Set(responses.map(r=>sourceHash(r.productionSource))).size!==1)throw new RentabilidadError('RECONCILIATION_REVISION_CHANGED',409);
  return responses;
}
/** Called only from the explicit authorized POST after COMMIT (also on replay).
 * No exception text, DSN, SQL or private payload is exposed in a pending response. */
async function refreshPresentation(actorId:number,principal?:DetailPrincipal):Promise<ReconciliationPresentation> {
  try {
    if(assertReconciliationRuntime()!=='PRODUCTION')return {complete:false,error:'RECONCILIATION_STAGING_REFRESH_NOT_SUPPORTED'};
    assertReconciliationWritable();
    assertCommandPrincipal(actorId,principal);
    const { refreshProductionRuntimePresentations }=await import('./runtime-presentation-production');
    const result=await refreshProductionRuntimePresentations(actorId,principal);
    if(result?.complete!==true||typeof result.revision!=='string'||!/^[1-9]\d*$/.test(result.revision)
      ||typeof result.sourceHash!=='string'||!/^[a-f0-9]{64}$/.test(result.sourceHash))
      return {complete:false,error:'RECONCILIATION_PRESENTATION_PENDING'};
    return {complete:true,revision:result.revision,sourceHash:result.sourceHash};
  } catch(error) {
    const code=(error as any)?.code;
    return {complete:false,error:typeof code==='string'&&/^(?:RECONCILIATION|RUNTIME|PR25|RENTABILIDAD)_[A-Z0-9_]{1,100}$/.test(code)?code:'RECONCILIATION_PRESENTATION_REFRESH_FAILED'};
  }
}
/** Explicit recovery does not append or replay an event. Same server actor and write gates. */
export async function refreshReconciliationPresentation(raw:unknown,actorId:number,principal?:DetailPrincipal):Promise<Extract<ReconciliationCommandResult,{action:'refresh'}>> {
  assertReconciliationWritable();assertCommandPrincipal(actorId,principal);const input=reconciliationRefreshSchema.parse(raw),db=await database();
  if(assertReconciliationRuntime()!=='PRODUCTION')throw new RentabilidadError('RECONCILIATION_PRODUCTION_REQUIRED',404);
  await db.$transaction(async tx=>{
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    await assertReader(adapter(tx),actorId);
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:15000,maxWait:10000});
  return {ok:true,action:'refresh',decisionSaved:false,requestId:input.requestId,presentation:await refreshPresentation(actorId,principal)};
}
/** The new durable gate never passes an RW query to the RR/RO reader. Native
 * fences precede the dispatcher lock; confirmed replays remain above this gate. */
async function assertProductionDerivedBaseCurrent(db:Awaited<ReturnType<typeof database>>,query:ReconciliationReadQuery) {
  const pending=()=>new RentabilidadError('RECONCILIATION_DERIVED_BASE_PENDING',409);
  const installed=await query("SELECT to_regclass('rentabilidad_derived.publication_jobs') IS NOT NULL AS derived_installed LIMIT 1");
  if(installed.length!==1||installed[0].derived_installed!==true)throw pending();
  const identity=await query("SELECT current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1");
  if(identity.length!==1||identity[0].ro!=='off'||identity[0].isolation!=='read committed'||identity[0].replication!=='origin')throw new RentabilidadError('RUNTIME_PRESENTATION_PRODUCTION_IDENTITY_REQUIRED',403);
  const {readProductionRuntimeSource,PRODUCTION_RUNTIME_FENCES}=await import('./runtime-presentation-production');
  for(const lock of [...PRODUCTION_RUNTIME_FENCES,'rentabilidad:derived-jobs:PRODUCTION'])
    await query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1',[lock]);
  const {PRODUCTION_GET_GRAPH}=await import('./fast-summary');
  const revisions=await query('SELECT v.revision::text AS revision FROM public.rentabilidad_production_fast_revisions v WHERE v.graph=$1 ORDER BY v.revision DESC LIMIT 1',[PRODUCTION_GET_GRAPH]);
  if(revisions.length!==1||!/^[1-9]\d*$/.test(revisions[0].revision))throw pending();
  const revision:string=revisions[0].revision;
  const jobs=await query(`SELECT phase,superseded,generation::text AS generation,desired_generation::text AS "desiredGeneration"
    FROM rentabilidad_derived.publication_jobs WHERE environment='PRODUCTION' AND graph=$1 AND revision=$2::bigint LIMIT 2`,[PRODUCTION_GET_GRAPH,revision]);
  if(jobs.length!==1||jobs[0].phase!=='COMPLETED'||jobs[0].superseded!==false||!/^[1-9]\d*$/.test(jobs[0].generation)
    ||jobs[0].generation!==jobs[0].desiredGeneration)throw pending();
  // Same native annual evidence predicate, not a fixture UUID or bank amount.
  // Existing matching rows remain stable through the decision INSERT/commit.
  const annualRows=await query(`SELECT id::text FROM public.movimientos_bancarios
    WHERE fecha_valor>=$1::date AND fecha_valor<$2::date AND lower(tercero) LIKE '%dacast%'
    ORDER BY id LIMIT 1001 FOR SHARE`,['2026-01-01','2027-01-01']);
  if(annualRows.length>1000)throw pending();
  const {readDurableRuntimePackageMetadataFromTransaction}=await import('./durable-runtime-read');
  let selected;
  try {
    selected=await db.$transaction(async tx=>{
      await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
      return readDurableRuntimePackageMetadataFromTransaction(adapter(tx),'PRODUCTION');
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:30000,maxWait:5000});
  } catch(error) {
    if(['RUNTIME_PRESENTATION_MISSING','RECONCILIATION_SEALED_BASE_MISSING'].includes((error as any)?.code))throw pending();
    throw error;
  }
  if(!selected||selected.publicationStatus.pending||selected.servedRevision!==revision||selected.currentRevision!==revision)throw pending();
  let source;
  try {source=await readProductionRuntimeSource(query);} catch(error) {
    if(['RUNTIME_PRESENTATION_MISSING','RECONCILIATION_SEALED_BASE_MISSING'].includes((error as any)?.code))throw pending();
    throw error;
  }
  if(source.revision!==revision||source.sourceHash!==selected.sourceHash||source.sourceHash!==selected.currentSourceHash
    ||sourceHash(source.publication)!==sourceHash(selected.publication)
    ||sourceHash(source.heads)!==sourceHash(selected.heads.map(({period,id,version,hash,detailHash,summaryHash})=>({period,id,version,hash,detailHash,summaryHash}))))throw pending();
}
export async function mutateReconciliation(raw:unknown,actorId:number,principal?:DetailPrincipal):Promise<ReconciliationCommandResult> {
  assertReconciliationWritable();assertCommandPrincipal(actorId,principal);
  if(raw&&typeof raw==='object'&&(raw as any).action==='refresh')return refreshReconciliationPresentation(raw,actorId,principal);
  const input=validateReconciliationMutation(raw),db=await database();
  const saved=await db.$transaction(async tx=>{
    assertReconciliationWritable();
    const query=adapter(tx);await assertReader(query,actorId,true);
    if(assertReconciliationRuntime()==='PRODUCTION'){
      // Same fence as native publication. Acquired before the RC source reads,
      // never held while preparing runtime. Other source writers stay closed.
      await query("SELECT pg_advisory_xact_lock(hashtextextended('rentabilidad:production-fast-summary:revision:v1',0))::text AS locked LIMIT 1");
    }
    await query("SELECT pg_advisory_xact_lock(hashtextextended('rentabilidad:reconciliation:v1',0))::text AS locked LIMIT 1");
    // Global requestId lookup prevents cross-provider replays and actor substitution.
    const ledger=await readLedger(query);if(!ledger.available)throw new RentabilidadError('RECONCILIATION_SCHEMA_PENDING',409);
    const replay=reconciliationReplay(ledger.history,input,actorId);
    if(replay)return {ok:true as const,decisionSaved:true as const,idempotent:true,key:replay.key,version:replay.version,hash:replay.hash};
    if(assertReconciliationRuntime()==='PRODUCTION')await assertProductionDerivedBaseCurrent(db,query);
    const history=ledger.history.filter(h=>(h.payload as any).provider===input.provider);
    const q:ReconciliationQuery=input.action==='manual_google'?{provider:input.provider,month:input.invoiceDate.slice(0,7)}:input.action==='rule'?{provider:input.provider,month:input.effectiveFrom}:{provider:input.provider,month:input.month};
    const view=await readSources(query,input.action==='assign'&&input.provider==='ZOOM'?{provider:input.provider,year:input.month.slice(0,4)}:q,history,true,actorId);
    let kind:ReconciliationHistory['kind'],key:string,payload:Record<string,unknown>;
    const targetValid=(target:any,month:string)=>target.kind==='shared'?input.provider!=='ZOOM'&&reconciliationSharedTargetValid(target,view.contracts,month):target.kind!=='contract'||view.contracts.some(c=>c.contractCode===target.contractCode&&c.activeMonths.includes(month)&&!!c.clientCode.trim());
    if(input.action==='assign'){
      kind='assignment';key=input.lineKey;const line=view.lines.find(l=>l.key===key);
      if(!line||!line.assignable||line.amountCents===null)throw new RentabilidadError('RECONCILIATION_SOURCE_NOT_ASSIGNABLE',409);
      if(line.sourceHash!==input.sourceHash||line.sourceVersion!==input.sourceVersion)throw new RentabilidadError('RECONCILIATION_SOURCE_CONFLICT',409);
      let sale=line.sale??null,destination=line.month;
      const requestedSale=input.target.kind==='native_sale'?input.target.saleId:input.saleId;
      if(requestedSale){sale=view.nativeSales?.find(s=>s.id===requestedSale)??null;if(!sale||input.provider!=='ZOOM'||!['contract','native_sale'].includes(input.target.kind))throw new RentabilidadError('RECONCILIATION_NATIVE_SALE_NOT_VALID',409);destination=sale.month;}
      if(input.target.kind==='native_sale'&&(!sale?.clientCode||!sale.clientName||!sale.sourceHash))throw new RentabilidadError('RECONCILIATION_NATIVE_SALE_NOT_VALID',409);
      if(input.provider==='ZOOM'&&input.target.kind==='contract'){
        if(!sale)throw new RentabilidadError('RECONCILIATION_NATIVE_SALE_REQUIRED',409);
        const targetCode=input.target.contractCode,contract=view.contracts.find(c=>c.contractCode===targetCode);if(!contract||!reconciliationSaleMatchesContract(sale,contract))throw new RentabilidadError('RECONCILIATION_NATIVE_SALE_CLIENT_CONFLICT',409);
      }
      if(input.provider==='ZOOM'&&(input.target.kind==='internal'||input.target.kind==='no_sale')){destination=line.originalMonth??line.invoiceDate.slice(0,7);sale=null;}
      if(!targetValid(input.target,destination))throw new RentabilidadError('RECONCILIATION_TARGET_NOT_VALID',409);
      payload={provider:input.provider,lineKey:key,sourceHash:line.sourceHash,sourceVersion:line.sourceVersion,amountCents:line.amountCents,target:input.target,month:destination,state:'REAL',sale:sale?{id:sale.id,number:sale.number,month:sale.month,clientCode:sale.clientCode,clientName:sale.clientName,sourceHash:sale.sourceHash}:null};
    }else if(input.action==='rule'){
      kind='rule';key=input.key;
      if(input.active&&!targetValid(input.target,input.effectiveFrom))throw new RentabilidadError('RECONCILIATION_TARGET_NOT_VALID',409);
      // Existing source signature is mandatory; no arbitrary name/amount/pattern can create matches.
      const yearView=await readSources(query,{provider:input.provider,year:input.effectiveFrom.slice(0,4)},history,true,actorId);
      const matches=yearView.lines.filter(l=>l.assignable&&l.signature&&sourceHash(l.signature)===sourceHash(input.signature));
      if(input.active&&!matches.length)throw new RentabilidadError('RECONCILIATION_RULE_SIGNATURE_NOT_OBSERVED',409);
      if(input.active&&matches.some(l=>matches.filter(m=>(m.originalMonth??m.month)===(l.originalMonth??l.month)).length>1))throw new RentabilidadError('RECONCILIATION_RULE_SIGNATURE_AMBIGUOUS',409);
      let nativeClient;
      if(input.active&&input.target.kind==='shared'&&matches.filter(l=>l.month>=input.effectiveFrom&&(!input.effectiveTo||l.month<=input.effectiveTo)).some(l=>!reconciliationSharedTargetValid(input.target as any,yearView.contracts,l.month)))throw new RentabilidadError('RECONCILIATION_TARGET_NOT_VALID',409);
      if(input.target.kind==='native_sale'){
        const id=input.target.saleId,sale=yearView.nativeSales?.find(s=>s.id===id);
        if(input.active&&(!sale?.clientCode||!sale.clientName||!matches.some(l=>l.sale?.id===id)))throw new RentabilidadError('RECONCILIATION_RULE_NATIVE_SALE_NOT_OBSERVED',409);
        if(sale)nativeClient={clientCode:sale.clientCode,clientName:sale.clientName};
        if(input.active&&matches.some(l=>!l.sale||!nativeClient||l.sale.clientCode!==nativeClient.clientCode||exactReconciliationText(l.sale.clientName)!==exactReconciliationText(nativeClient.clientName)))throw new RentabilidadError('RECONCILIATION_RULE_NATIVE_SALE_CLIENT_CONFLICT',409);
      }
      payload={key,provider:input.provider,signature:input.signature,target:input.target,effectiveFrom:input.effectiveFrom,effectiveTo:input.effectiveTo,active:input.active,...(nativeClient?{nativeClient}:{})};
    }else if(input.action==='resolve'||input.action==='reopen'){
      kind='alert';key=input.alertKey;const alert=view.alerts.find(a=>a.key===key);
      if(!alert)throw new RentabilidadError('RECONCILIATION_ALERT_NOT_CURRENT',409);
      if(input.action==='reopen'&&alert.state!=='resolved')throw new RentabilidadError('RECONCILIATION_ALERT_NOT_RESOLVED',409);
      if(input.action==='resolve'&&alert.state==='resolved')throw new RentabilidadError('RECONCILIATION_ALERT_ALREADY_RESOLVED',409);
      payload={provider:input.provider,alertKey:key,month:input.month,state:input.action==='resolve'?'resolved':'open',type:alert.type};
    }else{
      kind='manual_google';key=reconciliationManualKey(input.invoiceNumber);
      if(view.lines.some(l=>l.invoice.table==='facturas_recibidas'&&reconciliationManualKey(l.invoice.number??'')===key))throw new RentabilidadError('RECONCILIATION_NATIVE_INVOICE_EXISTS',409);
      payload={provider:input.provider,input};
    }
    const head=reconciliationLatest(history,kind,key);assertReconciliationHead(head,input);
    const version=(head?.version??0)+1;
    payload={...payload,schema:RECONCILIATION_SCHEMA,action:input.action,requestId:input.requestId,requestHash:sourceHash(input),previousHash:head?.hash??null};
    const hash=sourceHash(payload);
    if(assertReconciliationRuntime()==='PRODUCTION'){
      assertReconciliationWritable();
      await query(`SELECT set_config('rentabilidad.pr25_actor_id',$1,true),set_config('rentabilidad.pr25_principal_id',$1,true),
        set_config('rentabilidad.pr25_is_impersonating','false',true),set_config('rentabilidad.pr25_global_read_only','false',true),
        set_config('rentabilidad.pr25_finance_deployment_read_only','false',true),set_config('rentabilidad.pr25_io_production_read_only','false',true),
        set_config('rentabilidad.pr25_external_actions_disabled','true',true),set_config('rentabilidad.pr25_write_authorized','yes',true),
        set_config('rentabilidad.pr25_validated_payload_hash',$2,true),set_config('rentabilidad.pr25_validated_request_hash',$3,true),
        set_config('rentabilidad.pr25_validated_request_id',$4,true) LIMIT 1`,[String(actorId),hash,sourceHash(input),input.requestId]);
    }
    await tx.$executeRaw(Prisma.sql`INSERT INTO public.rentabilidad_reconciliation_events (id,kind,provider,stable_key,version,source_hash,payload,actor_id,reason,request_id)
      VALUES (${randomUUID()},${kind},${input.provider},${key},${version},${hash},${JSON.stringify(payload)}::jsonb,${actorId},${input.reason},${input.requestId})`);
    return {ok:true as const,decisionSaved:true as const,idempotent:false,key,version,hash};
  },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,timeout:60000,maxWait:15000});
  // Deliberately outside transaction: the event is confirmed even if refresh/CAS
  // fails. Replay completes this step without duplicating the human decision.
  const presentation=await refreshPresentation(actorId,principal);
  return {...saved,requiresRecalculation:!presentation.complete,presentation} satisfies ReconciliationMutationResult;
}
