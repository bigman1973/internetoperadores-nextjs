import type { JsonRecord } from './types';

export type AnnualServiceState = 'REAL' | 'ESTIMADO' | 'PENDIENTE' | 'REFERENCIA' | 'DECLARADO';
export type AnnualServiceCurrency = 'EUR' | 'USD' | null;
export interface AnnualServiceInvoice {
  id:string; number:string; date:string; amount:number; currency:AnnualServiceCurrency;
  periodStart?:string|null; periodEnd?:string|null; source:'NATIVE'|'USER_DECLARATION'; status:AnnualServiceState; identityNote?:string;
}
export interface AnnualServiceCharge {
  id:string; operationDate:string; valueDate:string; merchant:string; amount:number; currency:'EUR'; cardLast4:string;
  reconciled:boolean; invoiceId:null; assignment:'REAL'|'ESTIMADO'; commissionMentioned:number|null; commissionAdded:false; source:'NATIVE_BANK_MOVEMENT';
}
export interface AnnualServiceCostConfirmation {
  amount:number; serviceAmount:number; commissionAmount:number; currency:'EUR'; month:'2026-10';
  confirmedBy:'VICTOR'; confirmedAt:'2026-12-09T23:22:20+01:00';
}
export interface AnnualServiceLine {
  contractCode:'4922'|'4923'; invoiceNumber:string; month:string; amount:number; currency:'EUR'; role:'LICENSE'|'SUPPORT';
  source:'NATIVE_ANALYTIC_LINE'|'NATIVE_HEADER_DECLARATION_MAP'; state:AnnualServiceState;
}
export interface AnnualServiceContract {
  contractCode:'4922'|'4923'; product:string; provider:string; tariff:string; periodicity:'ANUAL'|'MENSUAL';
  saleAmount:number; saleCurrency:'EUR'; costAmount:number|null; costCurrency:'EUR'|null; costState:AnnualServiceState;
  saleMonth:string|null; noMonthlySpread:true; marginBeforeOtherCosts:number|null; marginPctBeforeOtherCosts:number|null;
  templus:{amount:number|null; currency:'EUR'; state:'ESTIMADO'|'PENDIENTE'; note:string};
}
export interface AnnualServiceRenewal {
  renewalDate:string; nextCustomerInvoiceMonth:string; daysUntilRenewal:number;
  inventory:{days:60|30; targetDate:string; status:'ROADMAP_PENDING_APPROVAL'}[]; automation:'NONE';
}
export interface AnnualServicesDTO {
  version:'PR25_DACAST_ANNUAL_SERVICES_V1'; scope:'annual_non_additive_context'; selectedMonth:string;
  customer:{businessCode:string; nativeCustomerId:number|null; fichaReference:number|null}; contracts:AnnualServiceContract[];
  invoices:AnnualServiceInvoice[]; charges:AnnualServiceCharge[]; lines:AnnualServiceLine[];
  plan:{license:number; support:number; total:number; currency:'EUR'; actualBilledTotal:null; state:'NOT_CERTIFIED'; marginBeforeOtherCosts:number|null; marginPctBeforeOtherCosts:number|null};
  costConfirmation:AnnualServiceCostConfirmation|null;
  renewal:AnnualServiceRenewal;
  controls:{sourceHash:string; source:'READONLY_STAGING_EVIDENCE'|'READONLY_PRODUCTION_EVIDENCE'; noFinancialMutation:true; noMonthlySpread:true; noFxInference:true; headerCandidatesNotCertified:true; identityDiscrepancyPreserved:true;financialProjectionApplied?:boolean}; notes:string[];
}
export interface AnnualServiceSource {
  sourceHash:string; selectedMonth:string; asOfDate:string; nativeCustomerId?:number; fichaReference?:number|null;
  nativeInvoice:{id:string; number:string; date:string; amount:number; status?:AnnualServiceState}|null;
  declaredInvoice:{number:string; date:string; amount:number; currency:'USD'; periodStart:string; periodEnd:string};
  bankCharge:{id:string; operationDate:string; valueDate:string; amount:number; merchant:string; cardLast4:string; reconciled?:boolean}|null;
  lines:AnnualServiceLine[]; headerCandidates:{invoiceNumber:string; month:string; amount:number}[];
  costConfirmation?:AnnualServiceCostConfirmation;
  templus?:Record<string,number|null>;
}
function checkedDate(value:string):string {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(value) || new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)!==value) throw Error('ANNUAL_SERVICE_DATE_INVALID');
  return value;
}
function daysBetween(from:string,to:string){return Math.ceil((Date.parse(`${checkedDate(to)}T00:00:00Z`)-Date.parse(`${checkedDate(from)}T00:00:00Z`))/86400000);}
function addDays(date:string,days:number){const d=new Date(`${checkedDate(date)}T00:00:00Z`);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
function addMonths(date:string,months:number){const d=new Date(`${checkedDate(date)}T00:00:00Z`);d.setUTCMonth(d.getUTCMonth()+months);return d.toISOString().slice(0,10);}
function moneyCents(value:number):number {
  if (!Number.isFinite(value) || Math.abs(value)>Number.MAX_SAFE_INTEGER/100) throw Error('ANNUAL_SERVICE_AMOUNT_INVALID');
  return Math.sign(value)*Math.round((Math.abs(value)+Number.EPSILON)*100);
}
function templus(source:AnnualServiceSource,code:string):AnnualServiceContract['templus'] {
  const v=source.templus?.[code];
  const amount=typeof v==='number'&&Number.isFinite(v)?moneyCents(v)/100:null;
  return {amount,currency:'EUR',state:amount===null?'PENDIENTE':'ESTIMADO',note:'Participación Templus del mes seleccionado. Matriz en REVISAR: uso de Red propia no acreditado; no se ha reclasificado.'};
}
/** Public non-additive view. Native source facts and declarations remain separate.
 * No FX conversion, inferred invoice relation, annual-to-monthly spread or cost mutation. */
export function buildAnnualServices(source:AnnualServiceSource):AnnualServicesDTO {
  if (!/^[a-f0-9]{64}$/.test(source.sourceHash)||!/^2026-(0[1-9]|1[0-2])$/.test(source.selectedMonth)) throw Error('ANNUAL_SERVICE_SOURCE_INVALID');
  const renewalDate=checkedDate(source.declaredInvoice.periodEnd);
  let cost:number|null=null;
  if (source.bankCharge) {
    const signed=moneyCents(source.bankCharge.amount);
    if(signed>=0)throw Error('ANNUAL_SERVICE_DEBIT_REQUIRED');
    cost=-signed/100;
  }
  const confirmation=source.costConfirmation;
  if(confirmation){
    if(confirmation.currency!=='EUR'||confirmation.month!=='2026-10'||confirmation.confirmedBy!=='VICTOR'||confirmation.confirmedAt!=='2026-12-09T23:22:20+01:00'||moneyCents(confirmation.amount)!==183458||moneyCents(confirmation.serviceAmount)!==178115||moneyCents(confirmation.commissionAmount)!==5343||moneyCents(confirmation.serviceAmount)+moneyCents(confirmation.commissionAmount)!==moneyCents(confirmation.amount))throw Error('ANNUAL_SERVICE_COST_CONFIRMATION_INVALID');
    if(cost!==null&&moneyCents(cost)!==moneyCents(confirmation.amount))throw Error('ANNUAL_SERVICE_COST_CONFIRMATION_MISMATCH');
    cost=moneyCents(confirmation.amount)/100;
  }
  const costState:AnnualServiceState=cost===null?'PENDIENTE':confirmation?'REAL':'ESTIMADO';
  const licenseMargin=cost===null?null:(200000-moneyCents(cost))/100;
  const planMargin=cost===null?null:(320000-moneyCents(cost))/100;
  const contracts:AnnualServiceContract[]=[
    {contractCode:'4922',product:'Dacast',provider:'Dacast',tariff:'PLATAFORMA TV ONLINE',periodicity:'ANUAL',saleAmount:2000,saleCurrency:'EUR',costAmount:cost,costCurrency:cost===null?null:'EUR',costState,saleMonth:'2026-10',noMonthlySpread:true,marginBeforeOtherCosts:licenseMargin,marginPctBeforeOtherCosts:licenseMargin===null?null:Math.round(licenseMargin/2000*10000)/100,templus:templus(source,'4922')},
    {contractCode:'4923',product:'Red propia',provider:'IO',tariff:'PLATAFORMA TV ONLINE',periodicity:'MENSUAL',saleAmount:100,saleCurrency:'EUR',costAmount:null,costCurrency:null,costState:'PENDIENTE',saleMonth:null,noMonthlySpread:true,marginBeforeOtherCosts:null,marginPctBeforeOtherCosts:null,templus:templus(source,'4923')},
  ];
  const invoices:AnnualServiceInvoice[]=[];
  if(source.nativeInvoice)invoices.push({id:source.nativeInvoice.id,number:source.nativeInvoice.number,date:checkedDate(source.nativeInvoice.date),amount:source.nativeInvoice.amount,currency:null,source:'NATIVE',status:source.nativeInvoice.status??'PENDIENTE',identityNote:'Documento nativo conservado. Su moneda y vínculo con el cargo no constan; no se sobrescribe con la declaración.'});
  invoices.push({id:`user-declaration:${source.declaredInvoice.number}`,number:source.declaredInvoice.number,date:checkedDate(source.declaredInvoice.date),amount:source.declaredInvoice.amount,currency:'USD',periodStart:checkedDate(source.declaredInvoice.periodStart),periodEnd:renewalDate,source:'USER_DECLARATION',status:'DECLARADO',identityNote:'Factura, moneda y vigencia declaradas por Víctor el 09/12. Identidad separada del documento guardado.'});
  const charges:AnnualServiceCharge[]=source.bankCharge?[{id:source.bankCharge.id,operationDate:checkedDate(source.bankCharge.operationDate),valueDate:checkedDate(source.bankCharge.valueDate),merchant:'Dacast',amount:cost!,currency:'EUR',cardLast4:source.bankCharge.cardLast4,reconciled:source.bankCharge.reconciled===true,invoiceId:null,assignment:confirmation?'REAL':'ESTIMADO',commissionMentioned:confirmation?.commissionAmount??null,commissionAdded:false,source:'NATIVE_BANK_MOVEMENT'}]:[];
  return {version:'PR25_DACAST_ANNUAL_SERVICES_V1',scope:'annual_non_additive_context',selectedMonth:source.selectedMonth,
    customer:{businessCode:'000001',nativeCustomerId:source.nativeCustomerId??null,fichaReference:source.fichaReference??null},contracts,invoices,charges,
    lines:source.lines.map(l=>({contractCode:l.contractCode,invoiceNumber:l.invoiceNumber,month:l.month,amount:l.amount,currency:'EUR',role:l.role,source:l.source,state:l.state})),
    plan:{license:2000,support:1200,total:3200,currency:'EUR',actualBilledTotal:null,state:'NOT_CERTIFIED',marginBeforeOtherCosts:planMargin,marginPctBeforeOtherCosts:planMargin===null?null:Math.round(planMargin/3200*10000)/100},
    costConfirmation:confirmation?{...confirmation}:null,
    renewal:{renewalDate,nextCustomerInvoiceMonth:renewalDate.slice(0,7),daysUntilRenewal:daysBetween(source.asOfDate,renewalDate),inventory:[60,30].map(days=>({days:days as 60|30,targetDate:addDays(renewalDate,-days),status:'ROADMAP_PENDING_APPROVAL'})),automation:'NONE'},
    controls:{sourceHash:source.sourceHash,source:'READONLY_STAGING_EVIDENCE',noFinancialMutation:true,noMonthlySpread:true,noFxInference:true,headerCandidatesNotCertified:true,identityDiscrepancyPreserved:true},
    notes:['Licencia y coste al mes de venta: octubre, sin mensualizar. Este bloque es una referencia no aditiva, separada de la proyección financiera.', confirmation?'Coste REAL de octubre confirmado por Víctor el 09/12 a las 23:22: servicio 1.781,15 € y comisión 53,43 €, incluidos en el total de 1.834,58 €. La confirmación no concilia el banco ni vincula las dos facturas.':'Cargo bancario real en la convención EUR del panel; asociación a la licencia estimada sin confirmación de coste. No se inventa un desglose ni un vínculo de factura.', 'Los 3.200 € son el plan anual de venta: 2.000 € de licencia y doce cuotas de 100 €. El ciclo octubre 2026–octubre 2027 no está certificado como facturación realizada.', 'Vencimiento registrado para el roadmap de licencias; sin correos, automatización ni alarma ejecutada.'],
  };
}
export function readAnnualServiceReport<T extends JsonRecord>(report:T,annualServices:AnnualServicesDTO,selectedMonth=annualServices.selectedMonth):T {
  if(report.mode!=='real')return report;
  const controls=report.controls&&typeof report.controls==='object'&&!Array.isArray(report.controls)?report.controls:{};
  return {...report,controls:{...controls,annualServices:{...annualServices,selectedMonth}}};
}
export const annualServiceDateHelpers={addMonths};
