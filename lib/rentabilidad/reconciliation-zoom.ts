import { allocateZoomInvoiceMonthCosts } from './pr18-zoom';
import type { ZoomPurchaseRow } from './pr18-zoom';
import type { NativeSale } from './bloques';
import type { ReconciliationContract, ReconciliationLine } from './reconciliation-types';
import { canonicalReconciliationSignature, exactReconciliationText, reconciliationNativeSaleEvidence } from './reconciliation';
import { sourceHash } from './types';
import { invoiceHumanCoverageValid } from './invoice-helpers';

/** Reuses the approved 2026 map and exact-customer policy. Does not persist assignments.
 * Header purchase amount is represented once by its reconciled detail, never alongside it. */
export function placeReconciliationZoom(lines: ReconciliationLine[], invoices: Record<string,any>[], sales: NativeSale[], contracts: ReconciliationContract[], year: string): ReconciliationLine[] {
  const purchases: ZoomPurchaseRow[]=invoices.map(i=>{
    let humanMonth:string|null=null;
    try {
      const metadata=typeof i.datosOcrRaw==='string'?JSON.parse(i.datosOcrRaw):i.datosOcrRaw;
      const own=lines.filter(l=>l.invoice.id===String(i.id));
      if(metadata?.source==='HUMAN_PANEL_METADATA_NOT_OCR'&&metadata.humanVerified===true&&metadata.netOnly===true&&metadata.currency==='EUR'
        &&invoiceHumanCoverageValid(metadata.extraction,String(i.base))&&own.length&&own.every(l=>l.state==='REAL'&&l.month===metadata.serviceMonth))humanMonth=metadata.serviceMonth;
    }catch{/* Malformed metadata cannot override native invoice-date placement. */}
    return {id:i.id,provider:humanMonth&&i.provider==='Zoom'?'West Telco':i.provider,number:i.number,date:humanMonth?`${humanMonth}-01`:i.date,base:i.base,state:i.state,quality:i.quality,nature:i.nature,copy_of_id:i.copyOfId,identity_conflict:i.identityConflict,external_duplicate:i.externalDuplicate,original_filename:i.originalFilename,customer_hints:i.customerHints,lines:(()=>{try{const raw=typeof i.lineasDetalle==='string'?JSON.parse(i.lineasDetalle):i.lineasDetalle;return Array.isArray(raw)?raw:[];}catch{return [];}})()};
  });
  const byMonth=allocateZoomInvoiceMonthCosts(purchases,year,sales);
  const placements=new Map<string,{sale:NativeSale;month:string}>();
  for(const m of Object.values(byMonth))for(const a of m.customerAllocations){if(!a.sale)continue;const sale=sales.find(s=>s.id===a.sale!.id);if(!sale)continue;for(const p of a.purchases)placements.set(p.sourceId,{sale,month:a.sale.month});}
  return lines.map(l=>{
    const placement=placements.get(l.invoice.id);if(!placement)return {...l,originalMonth:l.month,placement:'INVOICE_MONTH',sale:null};
    const {sale,month}=placement;
    const target={kind:'native_sale' as const,saleId:sale.id},reference=l.reference??(sale.clientName?`zoom-client:${sourceHash({client:exactReconciliationText(sale.clientName)})}`:null);
    const signature=l.signature??(reference?canonicalReconciliationSignature({provider:'ZOOM',reference,domain:l.domain}):null);
    return {...l,month,originalMonth:l.month,placement:'PR18',sale:reconciliationNativeSaleEvidence(sale),reference,signature,reasons:[...l.reasons,'PR18_MATCHED_NATIVE_SALE_OBSERVED'],assignment:l.assignable&&l.amountCents!==null?{lineKey:l.key,sourceHash:l.sourceHash,sourceVersion:l.sourceVersion,amountCents:l.amountCents,target,origin:'rule',ruleKey:'PR18_ZOOM_POLICY',version:0,hash:null}:null};
  });
}
