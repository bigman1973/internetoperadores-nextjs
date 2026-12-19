import { createHash } from 'node:crypto';
import { assessConfirmingLiquidationEvidence, type ConfirmingLiquidationEvidence } from '../finanzas/confirming-liquidation-core';
import type { BusinessBlocks, BusinessMetric, BusinessPeriod } from './bloques';

/** Reader-only analytical expense; no payment decisions, transactions, client, parser or writes. */
export const DRAXTON_FINANCIAL_COST_POLICY = 'DRAXTON_CONFIRMING_REAL_COST_20261218_V1';
export type FinancialCostReadQuery = (sql: string, args?: unknown[]) => Promise<any[]>;
export type FinancialCostRow = {
  id: string; schema: 'C11'|'C10'|'C9'; confirmingId: string; date: string|null;
  invoiceIds: string[]; lineIds: string[]; supportPurchaseIds: string[];
  interestCents: number|null; commissionCents: number|null; commissionVatCents: number|null;
  nominalCents: number|null; bankNetCents: number|null; sourceHash: string|null;
  blockers: string[];
  documentBinaryIdentity?: string; financialDocumentIdentity?: string;
};
export type FinancialCostSource = { rows: FinancialCostRow[]; warnings: string[] };
export type DraxtonFinancialCost = {
  label: 'GASTO FINANCIERO DRAXTON'; policy: string; status: 'DOCUMENTAL'|'PENDIENTE';
  interest: number|null; commission: number|null; commissionVat: number|null;
  costExVat: number|null; knownCostExVat: number|null; supportedOutlayIncludingVat: number|null;
  additiveCostExVat: number|null; vatTreatment: 'SEPARATE_NOT_IN_COMPARABLE_EX_VAT_COST';
  rows: FinancialCostRow[]; warnings: string[]; notes: string[];
};
type FinancialMetric = BusinessMetric & { draxtonFinancialCost?: DraxtonFinancialCost };
type FinancialBlocks = BusinessBlocks & { draxtonFinancialCostPolicy?: string };
function assertSelect(sql: string) {
  if (!/^SELECT\b/i.test(sql.trim()) || !/\bLIMIT\s+\d+/i.test(sql) || /;|\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY|CALL)\b/i.test(sql) || /SELECT\s+\*/i.test(sql)) throw Error('DRAXTON_FINANCIAL_COST_SELECT_ONLY');
}
async function select(query: FinancialCostReadQuery, sql: string, args: unknown[] = []) { assertSelect(sql);return query(sql,args); }
async function pages(query: FinancialCostReadQuery, sql: string, args: unknown[]) {
  const result: any[]=[];
  for(let offset=0;offset<10000;offset+=500){const rows=await select(query,`${sql} LIMIT 500 OFFSET ${offset}`,args);result.push(...rows);if(rows.length<500)return result;}
  throw Error('DRAXTON_FINANCIAL_COST_SOURCE_TRUNCATED');
}
const cents = (v: unknown): number|null => {
  const n=typeof v==='bigint'?Number(v):typeof v==='number'?v:typeof v==='string'&&/^\d+$/.test(v)?Number(v):NaN;
  return Number.isSafeInteger(n)&&n>=0&&n<=2147483647?n:null;
};
function decimalCents(v: unknown): number|null {
  if(typeof v!=='string'||!/^\d+(\.\d{1,2})?$/.test(v))return null;
  const [a,b='']=v.split('.');const n=BigInt(a)*BigInt(100)+BigInt(b.padEnd(2,'0'));
  return n<=BigInt(2147483647)?Number(n):null;
}
const day = (v: unknown): string|null => typeof v==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v?v:null;
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const json = (v: any): any => {if(typeof v!=='string')return v;try{return JSON.parse(v);}catch{return null;}};
function c11Row(raw: any, documents: any[], lines: any[]): FinancialCostRow {
  const snapshot=json(raw.evidence);
  const evidence:ConfirmingLiquidationEvidence|null=snapshot?.resumen ? {id:snapshot.liquidacionKey,confirmingId:snapshot.confirmingId,banco:raw.bank,tipoDocumento:raw.document_type,estadoDocumental:raw.document_state,fechaLiquidacion:snapshot.fechaLiquidacion,cuentaDepositariaId:snapshot.cuentaDepositariaId,documentos:snapshot.documentos,...snapshot.resumen,...(snapshot.detalleFacturasEnPdf===true?{detalleFacturasEnPdf:true as const}:{}),...(snapshot.pruebaCuenta!==undefined?{pruebaCuenta:snapshot.pruebaCuenta}:{}),lineas:snapshot.lineas,sourceHash:snapshot.sourceHash} : null;
  const blockers:string[]=[];
  if(!evidence)blockers.push('C11_EVIDENCE_MISSING');
  if(snapshot?.schema!=='CONFIRMING_LIQUIDATION_DOCUMENTAL_V1')blockers.push('C11_NATIVE_SNAPSHOT_SCHEMA_INVALID');
  else if(evidence) {
    try{blockers.push(...assessConfirmingLiquidationEvidence(evidence).bloqueos);}catch{blockers.push('C11_EVIDENCE_INVALID');}
    if(evidence.sourceHash!==raw.source_hash||evidence.id!==raw.liquidation_key||evidence.confirmingId!==raw.confirming_id||evidence.fechaLiquidacion!==raw.date
      ||evidence.nominalCentimos!==cents(raw.nominal)||evidence.interesesCentimos!==cents(raw.interest)||evidence.comisionCentimos!==cents(raw.commission)
      ||evidence.ivaComisionCentimos!==cents(raw.vat)||evidence.netoBancarioCentimos!==cents(raw.bank_net)
      ||evidence.tipoDocumento!==raw.document_type||evidence.estadoDocumental!==raw.document_state||evidence.cuentaDepositariaId!==raw.account_id
      ||evidence.deduccionTotalCentimos!==(raw.deduction==null?null:cents(raw.deduction)))blockers.push('C11_RELATIONAL_HEADER_CHANGED');
    const ds=documents.filter(d=>d.liquidation_id===raw.id), ls=lines.filter(l=>l.liquidation_id===raw.id);
    if(ds.length!==evidence.documentos.length||!evidence.documentos.every(d=>ds.some(r=>r.purchase_id===d.facturaRecibidaId&&r.role===d.rol&&r.binary_hash===d.hashBinario&&r.provenance===d.procedencia&&r.controlled_id===d.archivoControladoId&&(r.drive_id??null)===(d.oneDriveDriveId??null)&&(r.item_id??null)===(d.oneDriveItemId??null)&&(r.name??null)===(d.nombreOriginal??null))))blockers.push('C11_RELATIONAL_DOCUMENT_CHANGED');
    if(ls.length!==evidence.lineas.length||!evidence.lineas.every(l=>ls.some(r=>r.invoice_id===l.facturaEmitidaId&&(r.legacy_line_id??null)===(l.confirmingLineaId??null)&&r.number===l.numeroFactura&&cents(r.nominal)===l.nominalCentimos&&r.issue_date===l.fechaEmision&&(r.due_date??null)===(l.fechaVencimiento??null)&&(r.interest==null?null:cents(r.interest))===l.interesesExplicitosCentimos&&(r.commission==null?null:cents(r.commission))===l.comisionExplicitaCentimos)))blockers.push('C11_RELATIONAL_LINE_CHANGED');
  }
  return {id:`C11:${raw.id}`,schema:'C11',confirmingId:String(raw.confirming_id),date:day(raw.date),
    invoiceIds:(evidence?.lineas??[]).map(l=>l.facturaEmitidaId),lineIds:(evidence?.lineas??[]).flatMap(l=>l.confirmingLineaId?[l.confirmingLineaId]:[]),
    supportPurchaseIds:[String(raw.confirming_id),...(evidence?.documentos??[]).map(d=>d.facturaRecibidaId)],
    interestCents:cents(raw.interest),commissionCents:cents(raw.commission),commissionVatCents:cents(raw.vat),nominalCents:cents(raw.nominal),bankNetCents:cents(raw.bank_net),sourceHash:raw.source_hash??null,blockers,
    ...(evidence?{
      documentBinaryIdentity:hash({bank:evidence.banco,documents:evidence.documentos.map(d=>[d.rol,d.hashBinario]).sort()}),
      financialDocumentIdentity:hash({bank:evidence.banco,date:evidence.fechaLiquidacion,nominal:evidence.nominalCentimos,interest:evidence.interesesCentimos,commission:evidence.comisionCentimos,vat:evidence.ivaComisionCentimos,net:evidence.netoBancarioCentimos,documents:evidence.documentos.map(d=>[d.rol,d.hashBinario]).sort(),lines:evidence.lineas.map(l=>[l.facturaEmitidaId,l.numeroFactura,l.nominalCentimos,l.fechaEmision,l.fechaVencimiento,l.interesesExplicitosCentimos,l.comisionExplicitaCentimos]).sort()})
    }:{}),};
}
/** Exact native C11 snapshot + relational consistency. C10 only contributes its supported
 * interest lines; C9 defaults and historical gasto_financiero never supply missing IVA. */
export async function readDraxtonFinancialCosts(query: FinancialCostReadQuery, year: string): Promise<FinancialCostSource> {
  if(!/^20\d{2}$/.test(year))throw Error('DRAXTON_FINANCIAL_COST_YEAR_INVALID');
  const caps=await select(query,"SELECT to_regclass('public.liquidaciones_confirming_documentales')::text AS c11,to_regclass('public.documentos_liquidacion_confirming')::text AS c11_docs,to_regclass('public.lineas_liquidacion_confirming')::text AS c11_lines,to_regclass('public.lotes_soporte_interes_confirming_draxton')::text AS c10,to_regclass('public.lineas_soporte_interes_confirming_draxton')::text AS c10_lines,to_regclass('public.confirming_lineas')::text AS c9 LIMIT 1");
  const cap=caps[0]??{},args=[`${year}-01-01`,`${Number(year)+1}-01-01`];
  const rows:FinancialCostRow[]=[],warnings:string[]=[];
  if(cap.c11&&cap.c11_docs&&cap.c11_lines){
    const heads=await pages(query,`SELECT l.id::text AS id,l.confirming_id,l.liquidacion_key AS liquidation_key,l.fecha_liquidacion::text AS date,l.nominal_centimos AS nominal,l.intereses_centimos AS interest,l.comision_centimos AS commission,l.iva_comision_centimos AS vat,l.neto_bancario_centimos AS bank_net,l.fuente_hash AS source_hash,l.fuente_snapshot AS evidence,l.banco::text AS bank,l.tipo_documento::text AS document_type,l.estado_documental::text AS document_state,l.cuenta_depositaria_id AS account_id,l.deduccion_total_centimos AS deduction FROM liquidaciones_confirming_documentales l WHERE l.fecha_liquidacion >= $1::date AND l.fecha_liquidacion < $2::date AND NOT EXISTS (SELECT 1 FROM liquidaciones_confirming_documentales newer WHERE newer.confirming_id=l.confirming_id AND newer.liquidacion_key=l.liquidacion_key AND newer.version>l.version) ORDER BY l.id`,args);
    const ids=heads.map(h=>h.id);
    const docs=ids.length?await pages(query,`SELECT d.id::text AS id,d.liquidacion_id::text AS liquidation_id,d.factura_recibida_id AS purchase_id,d.rol::text AS role,d.hash_binario AS binary_hash,d.procedencia::text AS provenance,d.archivo_controlado_id AS controlled_id,d.onedrive_drive_id AS drive_id,d.onedrive_item_id AS item_id,d.nombre_original AS name FROM documentos_liquidacion_confirming d WHERE d.liquidacion_id=ANY($1::uuid[]) ORDER BY d.id`,[ids]):[];
    const lines=ids.length?await pages(query,`SELECT x.id::text AS id,x.liquidacion_id::text AS liquidation_id,x.factura_emitida_id AS invoice_id,x.confirming_linea_id AS legacy_line_id,x.numero_factura AS number,x.nominal_centimos AS nominal,x.fecha_emision::text AS issue_date,x.fecha_vencimiento::text AS due_date,x.intereses_explicitos_centimos AS interest,x.comision_explicita_centimos AS commission FROM lineas_liquidacion_confirming x WHERE x.liquidacion_id=ANY($1::uuid[]) ORDER BY x.id`,[ids]):[];
    rows.push(...heads.map(h=>c11Row(h,docs,lines)));
  }else warnings.push('C11_NOT_AVAILABLE_UNKNOWN_NOT_ZERO');
  if(cap.c10&&cap.c10_lines&&cap.c9){
    const supports=await pages(query,`SELECT s.id::text AS id,l.factura_recibida_id AS confirming_id,s.confirming_linea_id AS line_id,s.factura_emitida_id AS invoice_id,s.importe_interes_centimos AS interest,s.fuente_hash AS source_hash,l.factura_interes_id AS interest_purchase_id,c.fecha_pago::date::text AS date FROM lineas_soporte_interes_confirming_draxton s JOIN lotes_soporte_interes_confirming_draxton l ON l.id=s.lote_id JOIN confirming_lineas c ON c.id=s.confirming_linea_id JOIN vinculos_movimiento_documento v ON v.id=l.vinculo_diferencia_id WHERE l.estado::text='CONFIRMADO' AND v.activo=true AND (c.fecha_pago >= $1::date AND c.fecha_pago < $2::date OR c.fecha_pago IS NULL) ORDER BY s.id`,args);
    rows.push(...supports.map(s=>({id:`C10:${s.id}`,schema:'C10' as const,confirmingId:s.confirming_id,date:day(s.date),invoiceIds:[s.invoice_id],lineIds:[s.line_id],supportPurchaseIds:[s.confirming_id,...(s.interest_purchase_id?[s.interest_purchase_id]:[])],interestCents:cents(s.interest),commissionCents:null,commissionVatCents:null,nominalCents:null,bankNetCents:null,sourceHash:s.source_hash,blockers:!day(s.date)?['LIQUIDATION_DATE_UNKNOWN']:[]})));
  }
  if(cap.c9){
    const legacy=await pages(query,`SELECT c.id,c.confirming_id,c.factura_emitida_id AS invoice_id,c.importe::text AS nominal,c.intereses::text AS interest,c.comision::text AS commission,c.gastos_financieros::text AS historical_expense,c.fecha_pago::date::text AS date,f.total::text AS invoice_total,(f.id IS NOT NULL AND btrim(f.num_factura)=btrim(c.num_factura) AND (coalesce(fr.onedrive_item_id,'')<>'' AND coalesce(fr.onedrive_drive_id,'')<>'') AND (coalesce(fr.carpeta_origen,'') ILIKE '%3. Confirming Draxton 2026%' OR coalesce(fr.onedrive_ruta_actual,'') ILIKE '%3. Confirming Draxton 2026%' OR coalesce(fr.archivo_onedrive,'') ILIKE '%3. Confirming Draxton 2026%')) AS supported FROM confirming_lineas c JOIN facturas_recibidas fr ON fr.id=c.confirming_id LEFT JOIN facturas_emitidas f ON f.id=c.factura_emitida_id WHERE (c.fecha_pago >= $1::date AND c.fecha_pago < $2::date OR c.fecha_pago IS NULL) ORDER BY c.id`,args);
    for(const l of legacy){
      const interest=decimalCents(l.interest),commission=decimalCents(l.commission),historical=decimalCents(l.historical_expense),nominal=decimalCents(l.nominal);
      const blockers:string[]=[];
      if(!l.supported||nominal===null||nominal!==decimalCents(l.invoice_total))blockers.push('C9_DOCUMENTAL_IDENTITY_UNPROVEN');
      if(!day(l.date))blockers.push('LIQUIDATION_DATE_UNKNOWN');
      if(interest===0&&commission===0)blockers.push('C9_DEFAULT_ZERO_NOT_EXPLICIT_SUPPORT');
      if(historical!==null&&historical!==0&&(interest===null||commission===null||historical!==interest+commission))blockers.push('C9_UNEXPLAINED_HISTORICAL_EXPENSE');
      rows.push({id:`C9:${l.id}`,schema:'C9',confirmingId:l.confirming_id,date:day(l.date),invoiceIds:l.invoice_id?[l.invoice_id]:[],lineIds:[l.id],supportPurchaseIds:[l.confirming_id],interestCents:interest,commissionCents:commission,commissionVatCents:null,nominalCents:nominal,bankNetCents:null,sourceHash:hash(l),blockers});
    }
  }
  return dedupeDraxtonFinancialCosts({rows,warnings});
}
/** C11 reserves identity even when invalid: a lower schema cannot silently repair it. */
export function dedupeDraxtonFinancialCosts(source: FinancialCostSource): FinancialCostSource {
  const selected:FinancialCostRow[]=[],warnings=[...source.warnings];
  for(const schema of ['C11','C10','C9'] as const){
    const higher=selected.filter(r=>r.schema!==schema),invoiceIds=new Set(higher.flatMap(r=>r.invoiceIds)),lineIds=new Set(higher.flatMap(r=>r.lineIds)),confirmingIds=new Set(higher.filter(r=>r.schema==='C11').map(r=>r.confirmingId));
    const candidates=source.rows.filter(r=>r.schema===schema).sort((a,b)=>a.id.localeCompare(b.id));
    const unique=[...new Map(candidates.map(r=>[r.id,r])).values()];
    for(const row of unique){
      if(confirmingIds.has(row.confirmingId)||row.invoiceIds.some(id=>invoiceIds.has(id))||row.lineIds.some(id=>lineIds.has(id))){warnings.push(`LOWER_SCHEMA_DEDUPED:${row.id}`);continue;}
      const sameDocument=schema==='C11'&&row.documentBinaryIdentity?unique.filter(other=>other.documentBinaryIdentity===row.documentBinaryIdentity):[];
      const conflict=sameDocument.length>1? sameDocument.some(other=>other.financialDocumentIdentity!==row.financialDocumentIdentity||other.blockers.length>0)
        : unique.some(other=>other.id!==row.id&&(schema!=='C11'||!row.documentBinaryIdentity)&&(row.invoiceIds.some(id=>other.invoiceIds.includes(id))||row.lineIds.some(id=>other.lineIds.includes(id))));
      if(schema==='C11'&&row.financialDocumentIdentity&&selected.some(other=>other.schema==='C11'&&other.financialDocumentIdentity===row.financialDocumentIdentity)){
        warnings.push(`SAME_FINANCIAL_DOCUMENT_DEDUPED:${row.id}`);continue;
      }
      selected.push({...row,blockers:[...new Set([...row.blockers,...(conflict?['DUPLICATE_NATIVE_FINANCIAL_IDENTITY']:[])])]});
    }
  }
  return {rows:selected,warnings:[...new Set(warnings)]};
}
const euros=(n:number|null)=>n===null?null:n/100;
const money=(n:number)=>Math.round(n*100)/100;
function strictSum(rows:FinancialCostRow[],key:'interestCents'|'commissionCents'|'commissionVatCents'){
  if(!rows.length||rows.some(r=>r.blockers.length||r[key]===null))return null;
  const n=rows.reduce((s,r)=>s+r[key]!,0);return Number.isSafeInteger(n)?n:null;
}
export function summarizeDraxtonFinancialCosts(source:FinancialCostSource,month?:string,includedPurchases:ReadonlySet<string>=new Set()):DraxtonFinancialCost{
  const rows=source.rows.filter(r=>month?r.date?.startsWith(month):true).map(r=>({...r,blockers:[...r.blockers,...(r.supportPurchaseIds.some(id=>includedPurchases.has(id))?['ALREADY_IN_NATIVE_COST_SOURCE_REVIEW_NO_ADDITION']:[])]}));
  const interest=strictSum(rows,'interestCents'),commission=strictSum(rows,'commissionCents'),vat=strictSum(rows,'commissionVatCents');
  const known=rows.filter(r=>!r.blockers.length).flatMap(r=>[r.interestCents,r.commissionCents]).filter((v):v is number=>v!==null);
  const knownCents=known.length?known.reduce((s,n)=>s+n,0):null;
  const cost=interest===null||commission===null?null:interest+commission;
  return {label:'GASTO FINANCIERO DRAXTON',policy:DRAXTON_FINANCIAL_COST_POLICY,status:cost===null?'PENDIENTE':'DOCUMENTAL',interest:euros(interest),commission:euros(commission),commissionVat:euros(vat),costExVat:euros(cost),knownCostExVat:euros(knownCents),supportedOutlayIncludingVat:cost===null||vat===null?null:euros(cost+vat),additiveCostExVat:euros(cost),vatTreatment:'SEPARATE_NOT_IN_COMPARABLE_EX_VAT_COST',rows,warnings:[...new Set([...source.warnings,...rows.flatMap(r=>r.blockers),...(!rows.length?['NO_DATA_UNKNOWN_NOT_ZERO']:[]),...(source.rows.some(r=>r.date===null)?['UNDATED_NATIVE_EXPENSE_PENDING_NOT_ALLOCATED']:[])])],notes:[
    'Intereses y comisión documentados por separado dentro de Draxton, en fecha de liquidación. Nominal y neto bancario sólo son controles, nunca importe de gasto ni ingreso nuevo.',
    'IVA de comisión: se muestra separado y el desembolso financiero soportado con IVA es informativo por la orden de Víctor; no se mezcla con costes/márgenes comparables sin IVA. Esta lectura no determina deducibilidad fiscal ni presume recuperación del IVA.',
    'No se calcula el 4 %, no se presupone tipo contractual ni se rellena IVA por diferencia nominal-neto. La factura bancaria y los soportes C10/C9 no añaden una segunda copia del gasto C11.'
  ]};
}
function addExpense(metric:FinancialMetric,summary:DraxtonFinancialCost){
  metric.draxtonFinancialCost=summary;
  const delta=summary.additiveCostExVat;
  metric.notes=[...metric.notes,...summary.notes];
  if(delta===null){
    // No evidence is not a financial zero. Keep the accepted native reference, explicitly incomplete.
    metric.costCoverageComplete=false;metric.provisional=true;
    if(summary.rows.length){if(summary.knownCostExVat!==null)metric.knownCost=money((metric.knownCost??0)+summary.knownCostExVat);metric.cost=null;metric.margin=null;metric.marginPct=null;metric.afterPersonal=null;metric.afterPersonalMarginPct=null;metric.costStatus='PENDIENTE';metric.status='PENDIENTE';}
    return;
  }
  if(metric.cost!==null)metric.cost=money(metric.cost+delta);
  metric.knownCost=money((metric.knownCost??0)+delta);
  if(metric.margin!==null)metric.margin=money(metric.margin-delta);
  if(metric.afterPersonal!==null)metric.afterPersonal=money(metric.afterPersonal-delta);
  const basis=metric.marginIncome??metric.income;
  metric.marginPct=metric.margin===null||!basis?null:money(100*metric.margin/basis);
  metric.afterPersonalMarginPct=metric.afterPersonal===null||!basis?null:money(100*metric.afterPersonal/basis);
}
/** One post-build hook before the existing meeting projection. Idempotent and non-mutating.
 * Income, personal allocation, products, purchases, other blocks and open-month exclusion stay native. */
export function applyDraxtonFinancialCosts(blocks:BusinessBlocks,source:FinancialCostSource,report:any):BusinessBlocks{
  if((blocks as FinancialBlocks).draxtonFinancialCostPolicy===DRAXTON_FINANCIAL_COST_POLICY)return blocks;
  const result=structuredClone(blocks) as FinancialBlocks;
  const sourceByMonth=(month:string)=>new Set<string>([
    ...blocks.documents.filter(d=>d.date.startsWith(month)).flatMap(d=>d.purchaseDocuments.map(p=>p.id)),
    ...(report.monthly??[]).filter((m:any)=>m.month===month).flatMap((m:any)=>(m.products??[]).flatMap((p:any)=>(p.sources??[]).filter((s:any)=>s.status==='REAL'&&s.sourceId).map((s:any)=>String(s.sourceId))))
  ]);
  const attach=(period:BusinessPeriod,summary:DraxtonFinancialCost)=>{
    const draxton=period.blocks.find(b=>b.id==='DRAXTON_RECURRENTE') as FinancialMetric|undefined;
    if(!draxton)return;
    addExpense(draxton,summary);addExpense(period.total as FinancialMetric,summary);
    if(period.periodState?.state==='ABIERTO')for(const m of [draxton,period.total]){m.margin=null;m.marginPct=null;m.afterPersonal=null;m.afterPersonalMarginPct=null;}
  };
  for(const period of result.months)attach(period,summarizeDraxtonFinancialCosts(source,period.month,sourceByMonth(period.month!)));
  result.selected=result.months.find(m=>m.month===result.period)!;
  const included=result.months.filter(m=>m.month!<=result.period&&m.periodState?.state!=='ABIERTO').map(m=>m.month!);
  const annualRows=source.rows.filter(r=>r.date!==null&&included.some(month=>r.date!.startsWith(month)));
  const includedIds=new Set(included.flatMap(month=>[...sourceByMonth(month)]));
  attach(result.ytd,summarizeDraxtonFinancialCosts({...source,rows:annualRows},undefined,includedIds));
  result.draxtonFinancialCostPolicy=DRAXTON_FINANCIAL_COST_POLICY;
  result.source.classificationHash=hash({native:blocks.source.classificationHash,financialCost:source,policy:DRAXTON_FINANCIAL_COST_POLICY});
  result.notes.push('GASTO FINANCIERO DRAXTON: lector documental C11 > C10 > C9, al céntimo, sin pago confirmado ni coste porcentual. IVA separado; sin cambios al ingreso o al personal.');
  return result;
}
