import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { facturaEconomicaSQL } from '@/lib/finanzas/invoice-economic-filter';
import { readInputs, saveSnapshot, listSnapshots, appendRun, listRecentRuns, getRuleHistory, getExternalCostHistory, listResolvedExceptions } from './store';
import { activeInMonth, allocate, canonicalProduct, classifyContract, classifyIncomeLine, hash, imputeInvoices, invoiceRule, money, normalize, periodicity, PRODUCT_LABELS, shiftMonth } from './engine';
import { INITIAL_COST_RULES, STAGING_SERVICE_COST_RULES } from './defaults';
import { devengarOperacionServicio, devengarOperacionesServicios, serviceAccrualInMonth, serviceMoneyToCents, servicePeriodCandidate, STAGING_SERVICES_DEVENGO_POLICY } from './devengo-servicios';
import type { AccruedServiceLeg, AccruedServiceOperation, ApprovedServicePolicy, ServiceLeg, ServicePeriodEvidence, ServiceProduct, ServiceState } from './devengo-servicios';
import { compactReportPresentation } from './presentation';
import { rentabilidadAutomationStatus } from './status';
import { calculateImputaciones, imputacionesLinesFromReport, attachImputacionesAggregates, imputacionesSimulationForReport } from './imputaciones';
import { moneyToCents, RentabilidadError } from './types';
import { buildConsolidatedPersonal, CONSOLIDADO_PERSONAL_ENGINE, hasConsolidatedPersonalContext, isDraxtonMonthlyContract } from './consolidado-personal';
import { withDraxtonBillingSupplement, draxtonProjectsForMonth, supplementFromReferences } from './draxton-facturacion-suplemento';
import { projectBusinessMonthlyCosts, BUSINESS_BLOCK_MONTHLY_COSTS_VERSION } from './bloques-public-costs';
import { allocateRedComponent, effectiveRedComponentesConfig, redComponent, redComponentesTariff, redOperatorLineIdentity, redDirectCandidates, hasRedDirectIdentity, RED_COMPONENT_WEIGHT_BASIS, RED_COMPONENTES_SCHEMA } from './red-componentes';
import { readRentabilidadLineIncome, sumRentabilidadLineIncome } from './line-income-read';

const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
export function checkedMonth(value?: string): string {
  const fallback = shiftMonth(new Date().toISOString().slice(0,7), -1);
  const month = value || fallback; if (!MONTH.test(month)) throw new Error('Selecciona un mes válido.'); return month;
}
function monetary(row:any):number { return Number(row.importeBaseDecimal ?? row.importeBaseExacto ?? row.baseAmount ?? row.amount ?? row.importe ?? row.importeBase ?? row.precio ?? (row.importeBaseCentimos != null ? Number(row.importeBaseCentimos)/100 : 0)); }
function contractDTO(row:any):any {
  const state=normalize(row.state ?? row.estado ?? row.estadoOriginal);
  return {...row,contractCode:String(row.contractCode ?? row.codigoContratoIsp ?? row.codigoContrato ?? ''),clientCode:String(row.clientCode ?? row.codigoCliente ?? row.clienteId ?? ''),clientName:row.clientName ?? row.nombreCliente ?? row.clienteNombre ?? row.cliente ?? 'Cliente sin identificar',provider:row.provider ?? row.proveedor ?? null,product:row.product ?? row.producto ?? row.productoId ?? null,tariff:row.tariff ?? row.tarifa ?? '',description:row.description ?? row.descripcion ?? row.descripcionSede ?? '',speedMbps:Number(row.speedMbps ?? row.velocidadBajadaMb ?? 0),startDate:row.startDate ?? row.fechaAlta ?? row.fechaInicio,endDate:row.endDate ?? row.fechaBaja ?? row.fechaFin,active:row.active ?? row.activo ?? !state.includes('baja'),periodicityMonths:periodicity(row.periodicityMonths ?? row.periodMonths ?? row.periodicidadMeses ?? row.periodicidad),price:row.price ?? row.precioPeriodo ?? (row.cuotaPeriodoCentimos != null ? Number(row.cuotaPeriodoCentimos)/100 : null)};
}
function lineDTO(row:any):any { const incomeRead=readRentabilidadLineIncome(row);return {...row,incomeRead,contractCode:String(row.contractCode ?? row.codigoContratoIsp ?? ''),clientCode:String(row.clientCode ?? row.codigoCliente ?? ''),clientName:row.clientName ?? row.nombreCliente ?? 'Cliente sin identificar',tariff:row.tariff ?? row.tarifa ?? '',concept:row.concept ?? row.concepto ?? '',baseAmount:incomeRead.income===null?null:Number(incomeRead.netDecimalExact),date:String(row.date ?? row.fechaFuente ?? row.fecha ?? ''),month:row.month ?? row.mesServicio ?? String(row.date ?? row.fechaFuente ?? '').slice(0,7),periodicityMonths:periodicity(row.periodicityMonths ?? row.periodMonths ?? row.periodicidadMeses ?? row.periodicidad)}; }
function costDTO(row:any):any { return {...row,month:row.month ?? row.mes,amount:monetary(row),product:canonicalProduct(row.product ?? row.producto ?? row.productoId ?? row.provider ?? row.proveedor),provider:row.provider ?? row.proveedor ?? '',status:row.status ?? row.estado ?? 'REFERENCIA',payer:row.payer ?? row.sociedadPagadora ?? 'IO',directClient:row.directClient ?? row.clienteDirecto ?? null,directContract:row.directContract ?? row.contratoDirecto ?? null,source:row.source ?? row.origen,allocation:row.allocation ?? row.tipoReparto}; }
function ruleDTO(row:any):any { return {...row,provider:row.provider ?? row.proveedor ?? row.proveedorNombre,product:row.product ?? row.productoId,cif:row.cif ?? row.proveedorCif,allocation:({DIRECTA:'DIRECT',INGRESO:'REVENUE',MB:'MB'} as any)[row.allocation ?? row.method ?? row.imputacion] ?? row.allocation,period:({MES:'MONTH',BIMESTRAL_VENCIDO:'BIMONTH',ANUAL:'YEAR'} as any)[row.period] ?? row.period}; }
const noSupplierCost=new Set(['Comisiones Aire','Comisiones Xfera','Hotspot','Servicios IO sin coste de proveedor']);
const SERVICE_PRODUCTS: readonly ServiceProduct[] = ['Acens','Cloud 101','Google Workspace'];
export const STAGING_SERVICE_REPORT_VERSION = '2026-12-04.service-report-v1';
/** Pure/offline callers opt in explicitly. Runtime preparation enables this only after its exact staging guard. */
export interface RentabilidadServiceSources {
  stagingServicePolicy?: ApprovedServicePolicy;
  approvedPeriods?: Readonly<Record<string, ServicePeriodEvidence>>;
  validatedSourceKeys?: readonly string[];
  /** Primary native facturas; invoiceDetail is exclusively the facturas_emitidas.lineas reached by its FK. */
  serviceIncomeInvoices?: readonly any[];
}
export interface PublicServiceLeg {
  sourceKey:string;amountCents:string|null;amountInMonthCents:string|null;state:ServiceState;reasons:string[];
  invoiceDate:string|null;collectionDate:string|null;transferDate:string|null;paymentDate:string|null;
  window:{start:string;end:string;endInclusive:boolean|null;cycleMonths:number|null;validated:boolean}|null;
}
export interface PublicServiceProduct {
  product:ServiceProduct;incomeState:ServiceState;costState:ServiceState;incomePending:boolean;costPending:boolean;
  observedIncome:number|null;observedCost:number|null;knownIncome:number|null;knownCost:number|null;
  knownLegacyIncome:number;knownLegacyCost:number;knownLegacyEstimatedCost:number;
  knownLegacyExcludedAnalyticIncome:number;
  knownLegacyCostFragments:Array<{source:string;sourceId:string|number|null;amount:number;status:string}>;
  observedIncomeInInvoiceMonth:number|null;notes:string[];
}
export interface PublicServiceDevengo {
  policyId: ApprovedServicePolicy['id'];
  products: PublicServiceProduct[];
  operations: Array<{operationKey:string;product:ServiceProduct;canonical:boolean;overlap?:string;excludedReason?:string;income:PublicServiceLeg|null;cost:PublicServiceLeg|null}>;
}
function effectiveReportRules(input:any, policy?:ApprovedServicePolicy):any[] {
  const stored=(input.rules||[]).map(ruleDTO),keys=new Set(stored.map((r:any)=>r.key||r.ruleKey));
  const defaults=policy?STAGING_SERVICE_COST_RULES:INITIAL_COST_RULES;
  const rules=[...stored,...defaults.map(ruleDTO).filter((r:any)=>!keys.has(r.key))];
  // Preserve custom identity/priority/allocation. Only Acens billing periodicity is overridden by the approved staging decision.
  return policy?rules.map(r=>canonicalProduct(r.product)==='Acens'?{...r,period:'MONTH',billingMonths:1}:r):rules;
}
function exactServiceAmount(row:any):string|null {
  if(Object.prototype.hasOwnProperty.call(row,'serviceAmountCents'))return row.serviceAmountCents;
  if(row.incomeRead)return row.incomeRead.netCents;
  const cents=row.amountCents??row.importeBaseCentimos;
  if(cents!=null&&/^-?\d+$/.test(String(cents))&&row.importeBaseDecimal==null&&row.importeBaseExacto==null&&row.base==null&&row.baseAmount==null&&row.amount==null)return String(cents);
  const value=row.importeBaseDecimal??row.importeBaseExacto??row.base??row.baseAmount??row.amount??row.importeBase??row.importe??row.precio;
  try{return value==null?null:serviceMoneyToCents(String(value));}catch{return null;}
}
function centsNumber(value:string|null):number|null {
  if(value===null)return null;const n=Number(value);return Number.isSafeInteger(n)?n/100:null;
}
function sumServiceCents(values:Array<string|null>):number|null {
  if(values.some(v=>v===null))return null;
  return centsNumber(values.reduce((s,v)=>s+BigInt(v!),BigInt(0)).toString());
}
function parsedServiceLines(value:any):any[] {try{const v=typeof value==='string'?JSON.parse(value):value;return Array.isArray(v)?v:[];}catch{return [];}}
const serviceLineKey=(line:any)=>`linea:${line.id??line.key??hash(line)}`;
const annualServiceLine=(line:any)=>Number(line.periodicityMonths)>1||Number(line.periodicityMonths)!==1&&/\b(anual|annual|1 year|12 month)\b/.test(normalize(`${line.concept||''} ${line.tariff||''}`));
function serviceIncomeLeg(row:any,sourceKey:string,amountCents:string|null,description:unknown,extra:RentabilidadServiceSources,billingMonths:any):ServiceLeg {
  const candidate=servicePeriodCandidate(description,`${sourceKey}:detalle-nativo`),period=extra.approvedPeriods?.[sourceKey]??row.servicePeriodEvidence??candidate.period;
  const state=normalize(`${row.estado??row.state??row.status??''}`),conflicts:string[]=[];
  if(row.identityConflict||row.conflicto_identidad||row.duplicado_externo||row.copia_de_id||/rechazad|invalida|conflict/.test(state))conflicts.push('IDENTIDAD_DOCUMENTAL_CONFLICTIVA');
  if(candidate.conflict&&!extra.approvedPeriods?.[sourceKey]&&!row.servicePeriodEvidence)conflicts.push('PERIODO_DOCUMENTAL_CONFLICTIVO');
  const credit=amountCents!==null&&BigInt(amountCents)<BigInt(0);
  return {sourceKey,amountCents,amountBasis:row.amountBasis??'TOTAL',documentKind:credit?'CREDIT':/referencia/.test(state)?'REFERENCE':/estimad/.test(state)?'ESTIMATE':'INVOICE',documentState:conflicts.length?'CONFLICT':extra.validatedSourceKeys?.includes(sourceKey)&&!/pendiente|pending/.test(state)?'VALIDATED':'PENDING',period,financialDates:{invoice:row.invoiceDate??row.fecha_factura??row.date??row.fecha??null,collection:row.collectionDate??row.fecha_cobro??null,transfer:row.transferDate??row.fecha_transferencia??null,payment:row.paymentDate??row.fecha_pago??null},billingMonths:[1,3,6,12].includes(Number(billingMonths))?Number(billingMonths) as 1|3|6|12:null,creditOf:row.creditOf??null,conflicts};
}
function publicServiceLeg(leg:AccruedServiceLeg|null,month:string):PublicServiceLeg|null {
  if(!leg)return null;const o=leg.original,p=o.period;
  return {sourceKey:o.sourceKey,amountCents:o.amountCents,amountInMonthCents:serviceAccrualInMonth(leg,month),state:leg.state,reasons:leg.reasons,invoiceDate:o.financialDates.invoice??null,collectionDate:o.financialDates.collection??null,transferDate:o.financialDates.transfer??null,paymentDate:o.financialDates.payment??null,window:p?{start:p.start,end:p.end,endInclusive:p.endInclusive,cycleMonths:p.cycleMonths??null,validated:p.validated}:null};
}
function prepareServiceProjection(lines:any[],byCode:Map<string,any>,extra:any,costOperations:AccruedServiceOperation[],rules:any[]) {
  const policy:ApprovedServicePolicy=extra.stagingServicePolicy;
  const preservedCosts=[...costOperations];
  for(const invoice of extra.invoices||[]){
    const rule=invoiceRule(invoice,rules,{approvedPolicy:policy}),product=canonicalProduct(rule?.product||invoice.provider||invoice.proveedor);
    if(!SERVICE_PRODUCTS.includes(product as ServiceProduct)||rule?.method==='EXCLUIR'||rule?.allocation==='EXCLUDE'||preservedCosts.some(o=>o.original.cost?.sourceKey.startsWith(`factura:${invoice.id}:`)))continue;
    // Detail/amount conflict must not discard the observed invoice base. Preserve a non-additive pending source, never header fallback REAL.
    const sourceKey=`factura:${invoice.id}:cabecera-pendiente`,leg=serviceIncomeLeg(invoice,sourceKey,exactServiceAmount(invoice),'',{...extra,approvedPeriods:{},validatedSourceKeys:[]},product==='Acens'?1:null);
    leg.documentState='CONFLICT';leg.conflicts=[...(leg.conflicts||[]),'FUENTE_SIN_DETALLE_RECONCILIADO'];leg.period=null;
    preservedCosts.push(devengarOperacionServicio({operationKey:sourceKey,product:product as ServiceProduct,income:null,cost:leg},policy));
  }
  const native=(extra.serviceIncomeInvoices||[]).filter((i:any)=>(i.serie??i.series??i.serie_factura)==='ZOOM');
  const heads=native.length?native:(extra.series||[]).filter((s:any)=>s.serie==='ZOOM').map((s:any)=>({id:`serie:${s.month}`,serie:'ZOOM',base:s.amount,date:null,observedMonth:s.month,headerOnly:true}));
  const operations:AccruedServiceOperation[]=[],lineOperations=new Map<any,AccruedServiceOperation>(),lineProducts=new Map<any,ServiceProduct>(),excludedZoom:any[]=[];
  for(const l of lines){
    const product=byCode.get(l.contractCode)?.product;
    const zoomCandidate=false; // Zoom is invoice-month business, excluded from the service-accrual universe.
    if(zoomCandidate){excludedZoom.push(l);lineProducts.set(l,'Zoom');continue;}
    if(!SERVICE_PRODUCTS.includes(product))continue;
    lineProducts.set(l,product);
    const sourceKey=serviceLineKey(l),leg=serviceIncomeLeg(l,sourceKey,exactServiceAmount(l),l.concept,extra,product==='Acens'?1:l.periodicityMonths);
    const op=devengarOperacionServicio({operationKey:sourceKey,product,income:leg,cost:null},policy);
    operations.push(op);lineOperations.set(l,op);
  }
  for(const h of []){
    const prefix=`facturas:${h.id}`,detail=parsedServiceLines(h.invoiceDetail),total=exactServiceAmount(h);
    const amounts=detail.map(l=>exactServiceAmount({base:l.importeNeto??l.netAmount??l.importe??l.amount??l.base}));
    const reconciled=detail.length&&total!==null&&amounts.every(a=>a!==null)&&amounts.reduce((s,a)=>s+BigInt(a!),BigInt(0))===BigInt(total);
    // No header+detail double representation. A non-reconciled detail remains a pending header, never a guessed unit total.
    const pieces=reconciled?detail:[null];
    pieces.forEach((l,index)=>{
      const sourceKey=l?`${prefix}:linea:${index}`:prefix;
      const leg=serviceIncomeLeg({...h,...(l||{}),estado:h.estado??h.state??h.status,identityConflict:h.identityConflict,date:h.invoiceDate??h.date??h.fecha,invoiceDate:h.invoiceDate??h.date??h.fecha,collectionDate:h.collectionDate??h.fecha_cobro??null,transferDate:h.transferDate??h.fecha_transferencia??null,paymentDate:h.paymentDate??h.fecha_pago??null},sourceKey,l?amounts[index]:total,l?(l.descripcion??l.description??l.concepto):'',extra,12);
      if(detail.length&&!reconciled){leg.documentState='CONFLICT';leg.conflicts=[...(leg.conflicts||[]),'DETALLE_NO_CUADRA'];}
      operations.push(devengarOperacionServicio({operationKey:sourceKey,product:'Zoom',income:leg,cost:null},policy));
    });
  }
  // Analytic Zoom rows are candidates only, not additions over the sole native book representation (overlap is UNKNOWN without FK).
  const candidates=excludedZoom.map(l=>{const sourceKey=serviceLineKey(l);return devengarOperacionServicio({operationKey:sourceKey,product:'Zoom',income:serviceIncomeLeg(l,sourceKey,exactServiceAmount(l),l.concept,{...extra,validatedSourceKeys:[]},12),cost:null},policy);});
  devengarOperacionesServicios([...operations,...preservedCosts,...candidates].map(o=>o.original),policy);
  return {operations:[...operations,...preservedCosts],candidates,lineOperations,lineProducts,excludedZoom,heads};
}
function applyServiceMonth(result:any,projection:ReturnType<typeof prepareServiceProjection>,lines:any[],legacyCosts:any[],extra:any) {
  const month=result.month,products:any[]=[],legacyShare=(l:any)=>{const k=Number(l.periodicityMonths)>1?Number(l.periodicityMonths):1;return k===1?(l.month===month?l.baseAmount:0):l.month<=month&&month<shiftMonth(l.month,k)?l.baseAmount/k:0;};
  for(const product of SERVICE_PRODUCTS){
    const ops=projection.operations.filter(o=>o.original.product===product),incomeOps=ops.filter(o=>o.income),costOps=ops.filter(o=>o.cost);
    const analytic=lines.filter(l=>projection.lineProducts.get(l)===product),p=result.products.find((p:any)=>p.product===product);
    if(!p&&!ops.length&&!analytic.length)continue;
    const metric=p||{product,contracts:0,income:0,rawIncome:0,cost:0,rawCost:0,estimatedCost:0,rawEstimatedCost:0,pending:false,sources:[],incomeIT:0,incomeOneOff:0,forecastIncome:0,rawForecastIncome:0,contractedIncome:null,rawContractedIncome:null,contractedIncomePending:true,contractedCost:null,contractedCostPending:true};
    if(!p)result.products.push(metric);
    const monthlyBilling=product==='Acens'?analytic.filter(l=>!annualServiceLine(l)&&Number(l.periodicityMonths)===1&&projection.lineOperations.get(l)?.income?.state==='PENDIENTE'&&projection.lineOperations.get(l)?.income?.original.amountBasis==='TOTAL'&&!projection.lineOperations.get(l)?.income?.monthly):[];
    const unresolvedIncome=incomeOps.some(o=>!o.income?.monthly&&!monthlyBilling.some(l=>projection.lineOperations.get(l)===o));
    const realIncome=sumServiceCents(incomeOps.filter(o=>o.income?.monthly).map(o=>serviceAccrualInMonth(o.income,month)));
    const recordedIncome=sumServiceCents(monthlyBilling.filter(l=>l.month===month).map(exactServiceAmount));
    const incomePending=unresolvedIncome||(product==='Zoom'&&!incomeOps.length)||realIncome===null||recordedIncome===null||monthlyBilling.some(l=>exactServiceAmount(l)===null);
    const knownIncome=product==='Zoom'?realIncome:(realIncome===null||recordedIncome===null?null:realIncome+recordedIncome);
    const knownCost=sumServiceCents(costOps.filter(o=>o.cost?.state==='REAL'&&o.cost.monthly).map(o=>serviceAccrualInMonth(o.cost,month)));
    const costPending=!costOps.length||costOps.some(o=>o.cost?.state!=='REAL'||!o.cost?.monthly)||metric.serviceCostCoveragePending||knownCost===null;
    const observedIncome=sumServiceCents(incomeOps.map(o=>o.income!.original.amountCents));
    const observedCost=sumServiceCents(costOps.map(o=>o.cost!.original.amountCents));
    const knownLegacyIncome=product==='Zoom'?(extra.series||[]).filter((s:any)=>s.serie==='ZOOM'&&s.month===month).reduce((s:number,r:any)=>s+Number(r.amount),0):analytic.reduce((s,l)=>s+legacyShare(l),0);
    const legacy=legacyCosts.filter(c=>c.product===product&&c.month===month),knownLegacyCost=money(legacy.filter(c=>c.status==='REAL').reduce((s,c)=>s+c.amount,0)),knownLegacyEstimatedCost=money(legacy.filter(c=>c.status!=='REAL').reduce((s,c)=>s+c.amount,0));
    const notes:string[]=['Importes originales observados separados del devengo; no acreditan cobertura completa.','Coste de servicio no asignado: nunca se reparte por ingreso del producto.'];
    if(incomePending)notes.push('Periodo de ingreso pendiente: importe devengado desconocido, no cero.');
    if(costPending)notes.push('Coste completo pendiente de periodo y validación documental explícita; estados nativos/OCR no validan por sí solos.');
    if(knownIncome===null||knownCost===null||observedIncome===null||observedCost===null)notes.push('Importe ausente o fuera del adaptador numérico seguro; conservar céntimos exactos de la operación.');
    if(product==='Acens')notes.push('Decisión staging: facturación mensual. Las líneas mensuales sólo aportan en su mes registrado; las etiquetas anuales/importes y vigencia conflictivos permanecen candidatos, sin /12 ni relleno de meses.');
    if(product==='Zoom')notes.push('Libro nativo serie ZOOM canónico; cabecera no acredita inicio de servicio. Línea analítica candidata excluida, solapamiento UNKNOWN sin FK; no se añade por encima del libro ni en Otros.');
    const incomeState:ServiceState=incomeOps.some(o=>o.income?.state==='CONFLICTO')?'CONFLICTO':incomePending||incomeOps.some(o=>o.income?.state==='PENDIENTE')?'PENDIENTE':incomeOps.some(o=>o.income?.state==='ESTIMADO')?'ESTIMADO':'REAL';
    const costState:ServiceState=costPending?(costOps.some(o=>o.cost?.state==='CONFLICTO')?'CONFLICTO':'PENDIENTE'):'REAL';
    Object.assign(metric,{income:incomePending?null:money(knownIncome),rawIncome:incomePending?null:knownIncome,cost:costPending?null:money(knownCost),rawCost:costPending?null:knownCost,knownIncome:knownIncome===null?null:money(knownIncome),knownCost:knownCost===null?null:money(knownCost),observedIncome,observedCost,incomePending,costPending,pendingCost:costPending,pending:metric.pending||incomePending||costPending,status:incomePending||costPending?'PENDIENTE':metric.pending?'PENDIENTE':'REAL'});
    metric.pending ||= incomeState==='PENDIENTE'||incomeState==='CONFLICTO';
    if(metric.pending)metric.status='PENDIENTE';
    if(!incomePending)metric.incomeRecurring=money(Number(knownIncome)-Number(metric.incomeIT||0)-Number(metric.incomeOneOff||0));
    if(!costPending)metric.costRecurring=money(Number(knownCost)-Number(metric.oneOffCost||0));
    if(!incomePending&&!costPending){metric.margin=money(Number(knownIncome)-Number(knownCost));metric.marginRecurring=money(Number(knownIncome)-Number(metric.costRecurring)-Number(metric.estimatedCost||0));metric.marginPct=metric.pending||!knownIncome?null:money(100*(Number(knownIncome)-Number(knownCost))/knownIncome);}
    if(incomePending){metric.incomeRecurring=null;metric.rawForecastIncome=null;metric.forecastIncome=null;metric.forecastMargin=null;}
    if(incomePending||costPending){metric.margin=null;metric.marginPct=null;metric.marginRecurring=null;metric.costRecurring=costPending?null:metric.cost;metric.forecastMargin=null;}
    products.push({product,incomeState,costState,incomePending,costPending,observedIncome,observedCost,knownIncome:knownIncome===null?null:money(knownIncome),knownCost:knownCost===null?null:money(knownCost),knownLegacyIncome:money(knownLegacyIncome),knownLegacyExcludedAnalyticIncome:product==='Zoom'?money(projection.excludedZoom.reduce((s,l)=>s+legacyShare(l),0)):0,knownLegacyCost,knownLegacyEstimatedCost,knownLegacyCostFragments:legacy.map(c=>({source:c.source,sourceId:c.sourceId??null,amount:money(c.amount),status:c.status})),observedIncomeInInvoiceMonth:sumServiceCents(incomeOps.filter(o=>String(o.income!.original.financialDates.invoice||'').slice(0,7)===month).map(o=>o.income!.original.amountCents)),notes});
  }
  // No customer remapping of product-level costs. A missing allocation/period is not a 100% client margin.
  for(const r of result.contracts){
    const own=lines.filter(l=>l.contractCode===r.contractCode),zoomCandidate=own.some(l=>projection.excludedZoom.includes(l));
    const p=result.products.find((p:any)=>p.product===r.product);
    if(!SERVICE_PRODUCTS.includes(r.product)&&!zoomCandidate)continue;
    r.knownIncome=r.income;r.knownCost=r.cost;
    const pendingIncome=zoomCandidate||own.some(l=>{const op=projection.lineOperations.get(l);return op&&!op.income?.monthly&&!(r.product==='Acens'&&!annualServiceLine(l)&&Number(l.periodicityMonths)===1&&op.income?.state==='PENDIENTE'&&op.income?.original.amountBasis==='TOTAL');});
    if(pendingIncome){r.income=null;r.rawIncome=null;r.incomeRecurring=null;r.incomePending=true;}
    if(SERVICE_PRODUCTS.includes(r.product)){r.cost=null;r.rawCost=null;r.pendingCost=true;r.costPending=true;}
    r.pending=true;r.margin=null;r.marginPct=null;
    if(zoomCandidate){r.serviceCandidateProduct='Zoom';r.serviceOverlap='UNKNOWN';r.serviceIncomeExcluded=true;}
    if(p&&zoomCandidate&&p.product==='Otros'){p.knownIncome=p.income;p.pending=true;p.margin=null;p.marginPct=null;}
  }
  for(const c of result.clients){
    if(!c.contracts.some((r:any)=>r.incomePending||r.costPending))continue;
    c.knownIncome=money(c.contracts.reduce((s:number,r:any)=>s+Number(r.knownIncome??r.income??0),0));c.knownCost=money(c.contracts.reduce((s:number,r:any)=>s+Number(r.knownCost??r.cost??0),0));
    if(c.contracts.some((r:any)=>r.incomePending)){c.income=null;c.rawIncome=null;c.incomePending=true;}
    if(c.contracts.some((r:any)=>r.costPending)){c.cost=null;c.rawCost=null;c.costPending=true;c.pendingCost=true;}
    c.pending=true;c.margin=null;c.marginPct=null;
  }
  const operations=[...projection.operations.map(o=>({operationKey:o.original.operationKey,product:o.original.product,canonical:true,income:publicServiceLeg(o.income,month),cost:publicServiceLeg(o.cost,month)})),...projection.candidates.map(o=>({operationKey:o.original.operationKey,product:o.original.product,canonical:false,overlap:'UNKNOWN',excludedReason:'NATIVE_BOOK_SOLE_CANONICAL',income:publicServiceLeg(o.income,month),cost:null}))];
  result.serviceDevengo={policyId:extra.stagingServicePolicy.id,products,operations} satisfies PublicServiceDevengo;
}
const rawField=(row:any,field:string)=>Number(row[`raw${field[0].toUpperCase()}${field.slice(1)}`] ?? row[field] ?? 0);
function totals(items:any[]) {
  const rawIncome=items.reduce((s,p)=>s+rawField(p,'income'),0),rawCost=items.reduce((s,p)=>s+rawField(p,'cost'),0),rawEstimatedCost=items.reduce((s,p)=>s+rawField(p,'estimatedCost'),0);
  const incomeUnknown=items.some(p=>p.income===null||p.rawIncome===null||p.incomePending),costUnknown=items.some(p=>p.cost===null||p.rawCost===null);
  const pending=incomeUnknown||costUnknown||items.some(p=>p.pending || p.pendingCost || rawField(p,'estimatedCost')!==0),income=incomeUnknown?null:money(rawIncome),cost=costUnknown?null:money(rawCost);
  const incomeIT=money(items.reduce((t,p)=>t+Number(p.incomeIT||0),0)),incomeOneOff=money(items.reduce((t,p)=>t+Number(p.incomeOneOff||0),0));
  return {income,incomeIT,incomeOneOff,incomeRecurring:income===null?null:money(income-incomeIT-incomeOneOff),cost,estimatedCost:money(rawEstimatedCost),margin:incomeUnknown||costUnknown||pending&&items.some(p=>p.contractedBasis)?null:money(rawIncome-rawCost),marginPct:pending||!rawIncome?null:money(100*(rawIncome-rawCost)/rawIncome),pending,incomePending:incomeUnknown,rawIncome:incomeUnknown?null:rawIncome,rawCost:costUnknown?null:rawCost,rawEstimatedCost};
}
function payrollCost(g:any,month:string) {
  const assignments=(g.personalAsignado||[]).filter((p:any)=>activeInMonth({startDate:p.fechaInicio,endDate:p.fechaFin,active:p.activo},month));
  const rows=assignments.map((p:any)=>{
    const n=p.empleado?.nominas?.find((n:any)=>`${n.anio}-${String(n.mes).padStart(2,'0')}`===month),company=n?.costeTotalEmpresa;
    const valid=company!==null&&company!==undefined&&company!==''&&Number.isFinite(Number(company));
    return {assignmentId:p.id,employeeId:p.empleadoId,percentage:Number(p.porcentajeDedicacion||0),cost:valid?(Number(company)-Number(n.gastosDesplazamiento||0))*Number(p.porcentajeDedicacion||0)/100:null};
  });
  return {rows,cost:rows.reduce((s:number,p:any)=>s+(p.cost??0),0),pending:!rows.length||rows.some((p:any)=>p.cost==null)};
}
function teleco(g:any){return /internet|teleco/.test(normalize(`${g.titulo} ${g.codigoContrato}`));}
/** Contrato GGCC de telecomunicaciones de Draxton vigente en el mes (firmado = referencia de vigencia). */
function draxtonTelecoInForce(ggcc:any[],month:string){
  const last=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);
  return (ggcc||[]).find((g:any)=>teleco(g)&&/draxton|drx/.test(normalize(`${g.codigoContrato} ${g.titulo}`))&&normalize(g.estado)==='activo'&&(!String(g.fechaInicioServicio||g.fechaInicio||'').slice(0,10)||String(g.fechaInicioServicio||g.fechaInicio).slice(0,10)<=last)&&(!g.fechaFin||String(g.fechaFin).slice(0,10)>=`${month}-01`))||null;
}
function supplierContracts(g:any,month:string){return (g.contratosProveedor||[]).filter((p:any)=>p.estado==='Activo'&&activeInMonth({startDate:p.fechaInicioServicio||p.fechaInicio,endDate:p.fechaFin,active:true},month));}
const costActive=(c:any,m:string)=>activeInMonth({startDate:c.startDate||c.fechaAlta||c.fechaInicio,endDate:c.endDate||c.fechaBaja||c.fechaFin,active:c.active??c.activo},m);
const recurringCost=(c:any)=>c.recurring!==false&&c.recurrent!==false&&c.nonRecurrent!==true&&!/\b(one off|puntual|instalacion|setup|alta unica)\b/.test(normalize(c.description));
/** Estimación de hueco: si el mes trae menos factura REAL que la referencia reciente de su proveedor, estima solo la diferencia (siempre ESTIMADO, nunca real). */
function shortfallEstimates(product:string,month:string,costs:any[],rules:any[],invoices:Map<string,any>,existing:any[]):any[] {
  if(product==='Zoom')return []; // A previous licence purchase is never a recurring monthly expectation.
  const fam=(c:any)=>{const inv=invoices.get(String(c.sourceId)),rule=inv?invoiceRule(inv,rules):null;return rule?{key:normalize(rule.provider),name:String(rule.provider)}:null;};
  const from=shiftMonth(month,-6),by=new Map<string,{name:string;months:Map<string,number>;now:number;est:number}>();
  const bucket=(f:{key:string;name:string})=>{let b=by.get(f.key);if(!b){b={name:f.name,months:new Map(),now:0,est:0};by.set(f.key,b);}return b;};
  for(const c of costs){
    if(c.product!==product||c.status!=='REAL'||!String(c.source||'').startsWith('factura:')||!recurringCost(c)||c.nonRecurrent===true||!['INVOICE_MONTH','DOCUMENT_PERIOD_MONTH'].includes(c.periodBasis))continue;
    const f=fam(c);if(!f)continue;const b=bucket(f);
    if(c.month===month)b.now+=c.amount;else if(c.month<month&&c.month>=from)b.months.set(c.month,(b.months.get(c.month)||0)+c.amount);
  }
  for(const c of existing){if(c.product!==product)continue;const f=fam(c);if(f)bucket(f).est+=c.amount;}
  const out:any[]=[];
  for(const b of by.values()){
    const all=Array.from({length:6},(_,i)=>b.months.get(shiftMonth(month,-6+i))||0),positive=all.filter(v=>v>0);
    if(positive.length<2)continue;
    const max=Math.max(...positive),solid=positive.filter(v=>v>=max*0.1).sort((x,y)=>x-y);
    const stable=solid.length>=3&&solid[solid.length-1]/solid[0]<=4;
    const ref=stable?(solid.length%2?solid[(solid.length-1)/2]:(solid[solid.length/2-1]+solid[solid.length/2])/2):all.reduce((t,v)=>t+v,0)/6;
    const gap=ref-b.now-b.est;
    if(gap>Math.max(1,ref*0.2))out.push({month,product,provider:b.name,status:'ESTIMADO',amount:money(gap),payer:'IO',allocation:'REVENUE',commonCost:product==='Draxton telecomunicaciones'||undefined,source:`estimacion:${month}:${normalize(b.name)}:referencia`,sourceDate:null,periodBasis:stable?'MEDIAN_RECENT_MONTHS':'MEAN_6_MONTHS',description:`Estimación del hueco: referencia ${stable?'(mediana de los meses recientes)':'(media de los últimos 6 meses)'} ${money(ref)} € menos factura real recibida ${money(b.now)} €`});
  }
  return out;
}
/** A rule states a supplier expectation, never documentary coverage or an amount. */
function supplierCoverage(product:string,month:string,costs:any[],rules:any[],invoices:Map<string,any>,hasContracts:boolean,identities:WeakMap<object,any>,policy?:ApprovedServicePolicy) {
  if(product==='Zoom')return {missing:[],estimates:[]};
  const applicable=(r:any)=>canonicalProduct(r.product)===product||product==='Wildix Borges'&&canonicalProduct(r.product)==='Wildix';
  const costRule=(r:any)=>r.kind==='COSTE'||r.type==='cost'||r.type==='costRule';
  const enabled=(r:any)=>r.active!==false&&r.activo!==false&&r.method!=='EXCLUIR'&&r.allocation!=='EXCLUDE'&&r.allocation!=='EXCLUIR';
  const activeRules=rules.filter(r=>costRule(r)&&enabled(r)&&applicable(r)&&costActive(r,month));
  const identity=(c:any)=>{
    const cached=identities.get(c);if(cached)return cached;
    const invoice=invoices.get(String(c.sourceId)),rule=invoice?invoiceRule(invoice,rules,policy?{approvedPolicy:policy}:{}):null;
    const matches=rule?[]:rules.filter(r=>costRule(r)&&normalize(r.provider)&&normalize(c.provider).includes(normalize(r.provider))).sort((a,b)=>normalize(b.provider).length-normalize(a.provider).length);
    const family=normalize(rule?.provider||matches[0]?.provider||c.provider);
    let component=String(c.componentId||c.component||c.componente||c.directLineId||c.lineId||c.directContract||normalize(c.directSite||c.site)||normalize(c.directClient||c.clientIdentity)||'');
    // Annual coverage is a distinct service, not satisfied by a monthly line of that client.
    // Do not use invoice IDs/dates as recurrence identities; they change every document.
    const annual=/\b(1 year|12 month|panda)\b/.test(normalize(c.description))||c.periodBasis==='DOCUMENT_PERIOD'&&(rule?.period==='YEAR'||/20\d{2}/.test(String(c.description)));
    // Draxton: la misma cuota se factura con distinto literal de sede/cliente cada mes; la identidad estable es la descripción sin fechas.
    if(!annual&&c.product==='Draxton telecomunicaciones'&&c.description)component=normalize(c.description).replace(/\b\d{1,2} \d{1,2}( \d{2,4})? a \d{1,2} \d{1,2}( \d{2,4})?\b/g,'').replace(/\b20\d{2}\b/g,'').replace(/\s+/g,' ').trim();
    if(annual)component=`${component}:annual`;
    const recurrent=recurringCost(c)&&(!invoice||recurringCost(invoice))&&(!rule||recurringCost(rule));
    const value={family,component,recurrent,key:JSON.stringify([family,normalize(c.payer||'IO'),component])};identities.set(c,value);return value;
  };
  const family=(c:any)=>identity(c).family,component=(c:any)=>identity(c).component,key=(c:any)=>identity(c).key;
  const recurrent=(c:any)=>identity(c).recurrent;
  const history=costs.filter(c=>c.product===product&&c.month<=month&&recurrent(c));
  const expected=new Map<string,any>();
  for(const c of history){
    // A disabled/excluded family must not be reactivated by a historical invoice.
    const related=rules.filter(r=>costRule(r)&&applicable(r)&&normalize(r.provider)===family(c));
    if(related.length&&!related.some(r=>enabled(r)&&costActive(r,month)))continue;
    const id=key(c),previous=expected.get(id);
    if(!previous||c.month>previous.month)expected.set(id,c);
  }
  for(const [id,c] of expected)if(!costActive(c,month))expected.delete(id);
  // Un componente sin factura REAL en los últimos 3 meses se considera terminado (no se repite una línea de hace medio año); los anuales conservan su ciclo.
  for(const [id,c] of expected)if(!id.includes(':annual')&&c.month<shiftMonth(month,-3))expected.delete(id);
  // Si el proveedor ya facturó un mes más reciente sin ese componente, el componente terminó: no se mezclan líneas de facturas distintas.
  const latestByFamily=new Map<string,string>();
  for(const c of expected.values()){const k=`${family(c)}|${normalize(c.payer||'IO')}`;if(!latestByFamily.has(k)||c.month>latestByFamily.get(k)!)latestByFamily.set(k,c.month);}
  for(const [id,c] of expected)if(!id.includes(':annual')&&!(c.componentId||c.component||c.componente)&&c.month<latestByFamily.get(`${family(c)}|${normalize(c.payer||'IO')}`)!)expected.delete(id);
  if(hasContracts&&!noSupplierCost.has(product))for(const r of activeRules){
    // Pattern variants are required only for an evidenced service, not every invoice number.
    if(r.invoicePattern||r.conceptPattern||r.pattern||r.recurring===false||r.recurrent===false)continue;
    const f=normalize(r.provider);if(!f)continue;
    const families=[...expected.values()].filter(c=>family(c)===f);
    // External families retain their payer. Cogent is explicitly an IO component.
    if(!families.length||f==='cogent'&&!families.some(c=>normalize(c.payer||'IO')==='io')){
      const c={provider:r.provider,product,payer:r.payer||r.sociedadPagadora||'IO'};expected.set(key(c),c);
    }
  }
  const observed=costs.filter(c=>c.product===product&&c.month===month&&costActive(c,month)&&recurrent(c));
  const missing=[...expected.entries()].filter(([id])=>!observed.some(c=>c.status==='REAL'&&key(c)===id));
  // If prior detail had several anonymous pieces and only part is now documented,
  // completeness is unknown. Do not fabricate a component identity or a delta.
  for(const [id,c] of expected){
    if(component(c)||missing.some(([missingId])=>missingId===id))continue;
    const prior=history.filter(v=>key(v)===id&&v.status==='REAL'&&v.month<month).sort((a,b)=>b.month.localeCompare(a.month)),last=prior[0]?.month;
    const previousCount=prior.filter(v=>v.month===last).length,currentCount=observed.filter(v=>key(v)===id&&v.status==='REAL').length;
    if(currentCount&&currentCount<previousCount)missing.push([id,c]);
  }
  const estimates:any[]=[];
  for(const [id,c] of missing){
    // Existing estimates are kept separate; do not add the historical amount over them.
    if(observed.some(v=>key(v)===id))continue;
    const prior=history.filter(v=>v.status==='REAL'&&key(v)===id&&v.month<month&&costActive(v,month)).sort((a,b)=>b.month.localeCompare(a.month)),last=prior[0]?.month;
    if(!last)continue;
    const parts=prior.filter(v=>v.month===last);
    // Multiple undocumented components of one provider cannot be forecast as a full total.
    if(!component(c)&&observed.some(v=>family(v)===family(c)&&normalize(v.payer||'IO')===normalize(c.payer||'IO')))continue;
    for(const part of parts)estimates.push({...part,month,status:'ESTIMADO',source:`estimacion:${month}:${part.source}`,historicalMonth:last,periodBasis:'MISSING_COMPONENT_HISTORY'});
  }
  return {missing:missing.map(([id,c])=>({identity:id,provider:c.provider,payer:c.payer||'IO',component:component(c)})),estimates};
}
function directCandidates(cost:any,rows:any[]):any[] {
  let candidates=rows.filter(r=>r.product===cost.product);
  if(cost.commonCost)return [];
  if(cost.directContract)candidates=candidates.filter(r=>r.contractCode===String(cost.directContract));
  // Every supplied identity constrains the result, even with an explicit contract.
  // An unknown line ID is not permission to fall back to the only client/name.
  if(cost.directLineId||cost.lineId)candidates=candidates.filter(r=>r.operatorLineId!=null&&String(r.operatorLineId)===String(cost.directLineId||cost.lineId));
  if(cost.clientIdentity)candidates=candidates.filter(r=>r.clientCode===String(cost.clientIdentity)||!!r.clientCif&&normalize(r.clientCif)===normalize(cost.clientIdentity));
  const target=normalize(cost.directClient),site=normalize(cost.directSite||cost.site||'');
  const siteMatches=(r:any,value:string)=>[r.directSite,r.site,r.description].some(v=>!!normalize(v)&&normalize(v)===value);
  if(target){
    const isClient=(r:any)=>r.clientCode===String(cost.directClient)||normalize(r.clientName)===target;
    // Legacy invoice lines may put a literal site in `cliente`, but never a fuzzy substring.
    const namedClient=rows.some(isClient);
    candidates=candidates.filter(r=>namedClient?isClient(r):isClient(r)||siteMatches(r,target));
  }
  if(site)candidates=candidates.filter(r=>siteMatches(r,site));
  // A direct line may belong to a client with multiple sites. Never distribute it by income.
  return candidates.length===1?candidates:[];
}
function supplierSiteComparison(suppliers:any[], monthCosts:any[]) {
  const services=suppliers.flatMap((p:any)=>Array.isArray(p.serviciosJson)?p.serviciosJson.map((v:any,i:number)=>({supplier:p,index:i,service:v})):[]);
  const assigned=new Map<string,any[]>();
  for(const cost of monthCosts.filter(c=>c.status==='REAL')){
    const text=normalize(`${cost.directSite||''} ${cost.directClient||''} ${cost.description||''}`);
    const matches=services.filter((entry:any)=>{
      const location=normalize(entry.service.ubicacion||entry.service.location||'');
      const place=location.match(/fonolleres|utrillas|apatamonasterio|sant vicenc|brno|wroclaw|italia|polonia|cex premium/g)||[];
      return place.some((name:string)=>text.includes(name)) || !!cost.directSite&&location.includes(normalize(cost.directSite));
    });
    if(matches.length!==1)continue;
    const entry=matches[0],key=`${entry.supplier.id}:${entry.index}`,bucket=assigned.get(key)||[];bucket.push(cost);assigned.set(key,bucket);
  }
  return suppliers.map((p:any)=>{
    const parts=services.filter((s:any)=>s.supplier.id===p.id).map((entry:any)=>{
      const rows=assigned.get(`${p.id}:${entry.index}`)||[],actual=rows.length?rows.reduce((s:number,c:any)=>s+c.amount,0):null,signed=Number(entry.service.precioMensual??0);
      return {title:entry.service.servicio||entry.service.ubicacion,site:entry.service.ubicacion,contractedCost:signed,actualCost:actual==null?null:money(actual),difference:actual==null?null:money(actual-signed),sources:rows.map((c:any)=>({source:c.source,sourceId:c.sourceId,description:c.description,amount:c.amount})),note:actual==null?'Sin coste documental único para esta sede y mes.':'Coste enlazado por sede literal única en la línea de factura.'};
    });
    const actual=parts.length&&parts.every((v:any)=>v.actualCost!=null)?parts.reduce((s:number,v:any)=>s+v.actualCost,0):null;
    return {id:p.id,title:p.titulo,provider:p.proveedor,contractedCost:Number(p.importeMensual||0),actualCost:actual==null?null:money(actual),difference:actual==null?null:money(actual-Number(p.importeMensual||0)),services:parts,note:actual==null?'Falta una o más sedes o la factura del contrato de proveedor. No se usa la cuota firmada como real.':'Todas las sedes de este contrato tienen coste documental de este mes.'};
  });
}
/** Cambia cuando cambia la lógica de imputación o estimación: un motor nuevo debe producir un snapshot nuevo aunque los datos de entrada sean idénticos. */
export const RENTABILIDAD_ENGINE_VERSION='2026-12-25.cost-real-estimado-v4-quantity-income';
/** Economic identity does not depend on materialising the derived queue or import/run timestamps. */
export function economicSourceHash(input:any,extra:any,month?:string):string {
  const volatile=new Set(['version','sourceHash','createdAt','updatedAt','created_at','updated_at','importedAt','lastSeenAt','generatedAt','_id']);
  const clean=(value:any):any=>Array.isArray(value)?value.map(clean):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().filter(k=>!volatile.has(k)&&value[k]!==undefined).map(k=>[k,clean(value[k])])):value;
  const effective=(input.decisions||[]).filter((d:any)=>d.action || d.estado==='RESUELTA');
  const imputacionesEffectiveHashes=hasConsolidatedPersonalContext(extra)?Object.fromEntries(Object.entries(extra.imputacionesByMonth).map(([m,c]:[string,any])=>[m,c.fingerprint])):undefined;
  const privateStage=hasConsolidatedPersonalContext(extra)?{engine:CONSOLIDADO_PERSONAL_ENGINE,privateVersion:hash(clean(extra.imputacionesByMonth)),draxtonCostsByMonth:Object.fromEntries(Object.entries(extra.draxtonCostsByMonth||{}).map(([m,c]:[string,any])=>[m,{externalCost:c.externalCost,state:c.state,basis:c.basis,documentaryHash:c.sourceHash}]))}:undefined;
  const reviewedDraxtonBilling=supplementFromReferences(input.references||[]);
  const serviceStage=extra.stagingServicePolicy?{engine:STAGING_SERVICE_REPORT_VERSION,policy:extra.stagingServicePolicy,effectiveRules:effectiveReportRules(input,extra.stagingServicePolicy),approvedPeriods:extra.approvedPeriods||{},validatedSourceKeys:[...(extra.validatedSourceKeys||[])].sort(),serviceIncomeInvoices:extra.serviceIncomeInvoices||[]}:undefined;
  const configYear=String(month||extra.redComponentesMonth||input.period||input.month||(input.lines||[])[0]?.month||(input.lines||[])[0]?.date||(input.costs||[])[0]?.month||'2026-01').slice(0,4);
  const networkStage=extra.redComponentesEnabled===true?{engine:RED_COMPONENTES_SCHEMA,effectiveConfigs:Object.fromEntries(Array.from({length:12},(_,i)=>{const m=`${configYear}-${String(i+1).padStart(2,'0')}`;return [m,effectiveRedComponentesConfig(input.references||[],m)];}))}:undefined;
  return hash(clean({...(networkStage?{networkStage}:{}),engine:RENTABILIDAD_ENGINE_VERSION,contracts:input.contracts||[],lines:input.lines||[],costs:input.costs||[],rules:input.rules||[],decisions:effective,invoices:extra.invoices||[],ggcc:extra.ggcc||[],series:extra.series||[],imputacionesEffectiveHashes,...(reviewedDraxtonBilling?{reviewedDraxtonBilling}:{}),...(privateStage?{privateStage}:{}),...(serviceStage?{serviceStage}:{})}));
}
/** Immutable, prepared projections. Reference invoice-date totals never feed actual service-period costs. */
export function calculateReport(input:any,month:string,mode='real',extra:any={}):any {
  if (!MONTH.test(month)) throw new Error('Mes inválido');
  input = withDraxtonBillingSupplement(input);
  const servicePolicy:ApprovedServicePolicy|undefined=extra.stagingServicePolicy;
  if(servicePolicy)devengarOperacionServicio({operationKey:'report-policy-validation',product:'Zoom',income:null,cost:null},servicePolicy);
  // Las reglas por defecto aprobadas rigen aunque aún no estén guardadas; una regla guardada con la misma clave (edición del superadmin) siempre prevalece.
  const rules=effectiveReportRules(input,servicePolicy),lines=(input.lines||[]).map((row:any)=>{const line=lineDTO(row);return servicePolicy?{...line,serviceAmountCents:exactServiceAmount(line)}:line;}),contracts=(input.contracts||[]).map(contractDTO);
  const coverageRules=[...new Map([...(servicePolicy?STAGING_SERVICE_COST_RULES:INITIAL_COST_RULES).map(ruleDTO),...rules].map(r=>[r.key||r.ruleKey||hash(r),r])).values()];
  const byCode=new Map<string,any>(contracts.map((c:any)=>[c.contractCode,c])),lineMap=new Map<string,any[]>();
  for(const l of lines){const bucket=lineMap.get(l.contractCode)||[];bucket.push(l);lineMap.set(l.contractCode,bucket);if(!byCode.has(l.contractCode)){const c={contractCode:l.contractCode,clientCode:l.clientCode,clientName:l.clientName,tariff:l.tariff,provider:null,active:true,source:'ISP_LISTADO299_SIN_LORENA',unknownDates:true};contracts.push(c);byCode.set(c.contractCode,c);}}
  for(const c of contracts){
    // A declared header allocation has no ISP service concept; do not overwrite documentary classification with its display label.
    const lsEarly=(lineMap.get(c.contractCode)||[]).filter((l:any)=>l.allocationBasis!=='INVOICE_HEADER_MONTHLY_QUOTA_DECLARED').slice().sort((a:any,b:any)=>a.date.localeCompare(b.date));c.lastConcept=lsEarly.at(-1)?.concept||'';
    const cl=classifyContract(c,rules);c.product=cl.product;c.provider=cl.provider;c.classification=cl.origin;c.pendingProvider=cl.pending;
    const ls=(lineMap.get(c.contractCode)||[]).sort((a,b)=>a.date.localeCompare(b.date));c.lastLine=ls.at(-1)||null;c.clientCode ||= c.lastLine?.clientCode || c.clientName;
    if(c.clientName==='Cliente sin identificar')c.clientName=c.lastLine?.clientName||c.clientName;
    const numericKnown=(v:any)=>v!==null&&v!==undefined&&v!==''&&typeof v!=='boolean'&&Number.isFinite(Number(v));
    c.signedPriceKnown=numericKnown(c.price);
    c.monthlyContracted=numericKnown(c.contractedMonthlyAmount)?Number(c.contractedMonthlyAmount):c.signedPriceKnown&&c.periodicityMonths?(Number(c.price)+Number(c.discount||0))/c.periodicityMonths:null;
    // Billed frequency is allowed for a labelled forecast, not for signed income evidence.
    c.periodicityMonths ||= c.lastLine?.periodicityMonths;
    c.monthlyForecast=c.monthlyContracted ?? (c.lastLine&&c.lastLine.baseAmount!==null&&c.periodicityMonths?c.lastLine.baseAmount/c.periodicityMonths:null);
    c.ggccId=c.contratoDraxtonId||null;
    const linked=(extra.ggcc||[]).filter((g:any)=>g.codigoContrato&&normalize(c.description).includes(normalize(g.codigoContrato)));
    if(linked.length===1)c.ggccId=linked[0].id;
    if(c.contractCode==='5057'&&/transit|transito/.test(normalize(`${c.tariff} ${c.description}`))){c.speedMbps=1000;c.speedBasis='Encargo 4: tránsito STE 1Gb = 1.000Mb';}
  }
  const bill=imputeInvoices(extra.invoices||[],rules,{...(servicePolicy?{approvedPolicy:servicePolicy,approvedPeriods:extra.approvedPeriods,validatedSourceKeys:extra.validatedSourceKeys}:{}),...(extra.redComponentesEnabled===true?{redComponentesEnabled:true}:{})}),initialCosts=(input.costs||[]).map(costDTO);
  const serviceProjection=servicePolicy?prepareServiceProjection(lines,byCode,extra,bill.serviceOperations||[],rules):null;
  // Separate comparison only: historical REAL labels/estimates must never become canonical service costs or customer allocations.
  const legacyBill=servicePolicy?imputeInvoices(extra.invoices||[],effectiveReportRules(input)):bill;
  const external=initialCosts.filter((c:any)=>c.payer!=='IO'&&c.status!=='REFERENCIA'),explicitCosts=initialCosts.filter((c:any)=>c.payer==='IO'&&c.source!=='COSTES_XLSX_INITIAL'&&c.status!=='REFERENCIA');
  const legacyCosts=[...legacyBill.costs,...external,...explicitCosts];
  const costs=[...bill.costs,...external.filter((c:any)=>!servicePolicy||!SERVICE_PRODUCTS.includes(c.product)),...explicitCosts.filter((c:any)=>!servicePolicy||!SERVICE_PRODUCTS.includes(c.product))],invoiceMap=new Map<string,any>((extra.invoices||[]).map((i:any)=>[String(i.id),i]));
  const coverageIdentities=new WeakMap<object,any>();
  const alerts:any[]=[];
  const billIssues=bill.alerts.map((a:any)=>{const id=String(a.sourceId||String(a.key).split(':')[1]||''),invoice=invoiceMap.get(id),rule=invoice?invoiceRule(invoice,rules,servicePolicy?{approvedPolicy:servicePolicy}:{}):null;return {...a,ruleKey:rule?.key,suggestedProduct:canonicalProduct(rule?.product||rule?.productoId||invoice?.provider||invoice?.proveedor),product:a.product||canonicalProduct(rule?.product||rule?.productoId||invoice?.provider||invoice?.proveedor),invoiceMonth:String(invoice?.date||invoice?.fecha||'').slice(0,7),annual:rule?.period==='YEAR'||a.type==='PERIODO_ANUAL_PENDIENTE'};});
  alerts.push(...billIssues);
  const months=Array.from({length:12},(_,i)=>`${month.slice(0,4)}-${String(i+1).padStart(2,'0')}`);
  const monthResults=months.map(m=>{
    const draxtonGgcc=draxtonTelecoInForce(extra.ggcc||[],m),overridden=new Set<string>();
    const networkConfig=extra.redComponentesEnabled===true?effectiveRedComponentesConfig(input.references||[],m):null;
    const isActive=(c:any,mm:string)=>{const natural=activeInMonth(c,mm);if(natural)return true;if(c.product!=='Draxton telecomunicaciones'||!draxtonGgcc)return false;const start=String(c.startDate||c.fechaAlta||'').slice(0,10),last=new Date(Date.UTC(Number(mm.slice(0,4)),Number(mm.slice(5,7)),0)).toISOString().slice(0,10);if(start&&start>last)return false;overridden.add(c.contractCode);return true;};
    // Cuotas trimestrales/semestrales/anuales: se reparten por meses cubiertos desde el mes de facturación (devengo), para que el margen mensual sea comparable.
    const legacyShare=(l:any)=>{if(/\bzoom\b/.test(normalize(`${l.concept} ${l.tariff}`)))return 0;const k=byCode.get(l.contractCode)?.product==='Zoom'?1:Number(l.periodicityMonths)>1?Number(l.periodicityMonths):1;if(k===1)return l.month===m?l.baseAmount:0;return l.month<=m&&m<shiftMonth(l.month,k)?l.baseAmount/k:0;};
    const coverShare=(l:any)=>{
      if(!serviceProjection?.lineProducts.has(l))return legacyShare(l);
      if(serviceProjection.excludedZoom.includes(l))return 0;
      const op=serviceProjection.lineOperations.get(l),accrual=serviceAccrualInMonth(op?.income||null,m);
      if(accrual!==null)return centsNumber(accrual)??0;
      // Monthly observed billing stays in its recorded month only. Annual tags/contract ratios never manufacture monthly invoices.
      return !annualServiceLine(l)&&Number(l.periodicityMonths)===1&&l.month===m?centsNumber(exactServiceAmount(l))??0:0;
    };
    const rows=contracts.filter((c:any)=>isActive(c,m)||(lineMap.get(c.contractCode)||[]).some((l:any)=>coverShare(l)!==0)||c.ggccId).map((c:any)=>({contractCode:c.contractCode,clientCode:c.clientCode,clientName:c.clientName,product:c.product,provider:c.provider,tariff:c.tariff,description:c.description,directSite:c.directSite||c.sede||null,site:c.site||c.ubicacion||null,operatorLineId:networkConfig?redOperatorLineIdentity(c).value:c.operatorLineId||c.identificadorLinea||null,...(networkConfig?{operatorLineIdConflict:redOperatorLineIdentity(c).conflict,startDate:c.startDate,endDate:c.endDate,networkTariff:redComponentesTariff(networkConfig,c.tariff)}:{}),clientCif:c.cif||c.clienteCif||null,speedMbps:c.speedMbps||0,active:isActive(c,m),income:0,contractedIncome:isActive(c,m)?c.monthlyContracted:0,contractedIncomePending:isActive(c,m)&&c.monthlyContracted==null,forecastIncome:isActive(c,m)?c.monthlyForecast:0,contractedCost:null as number|null,contractedCostPending:true,cost:0,estimatedCost:0,costSources:[] as any[],hasCost:false,pendingCost:false,origin:c.source,ggccId:c.ggccId,pendingProvider:c.pendingProvider,datesPending:!c.startDate,personalCost:0}));
    const map=new Map<string,any>(rows.map((r:any)=>[r.contractCode,r]));
    for(const r of rows){r.incomeIT=0;r.incomeOneOff=0;}
    const exactMonthly=new Map<string,Array<{net:string;nature:string}>>(),mixedPeriod=new Set<string>(),knownIncomeCodes=new Set<string>();
    for(const l of lines){const r=map.get(l.contractCode);if(!r)continue;
      const k=Number(l.periodicityMonths)>1?Number(l.periodicityMonths):1;
      const relevantIncome=l.month===m||k>1&&l.month<=m&&m<shiftMonth(l.month,k);
      if(l.incomeRead.income===null&&relevantIncome){r.incomePending=true;continue;}
      if(relevantIncome&&l.incomeRead.income!==null)knownIncomeCodes.add(r.contractCode);
      const part=coverShare(l);if(part===0||part===null)continue;
      r.income+=part;const nature=classifyIncomeLine(l.concept,l.tariff||r.tariff,r.product);
      if(nature==='SERVICIOS_IT')r.incomeIT+=part;else if(nature==='INSTALACION_PUNTUAL')r.incomeOneOff+=part;
      if(k===1&&!serviceProjection?.lineProducts.has(l)){const entries=exactMonthly.get(r.contractCode)||[];entries.push({net:l.incomeRead.netDecimalExact,nature});exactMonthly.set(r.contractCode,entries);}else mixedPeriod.add(r.contractCode);
    }
    for(const [code,entries] of exactMonthly){if(mixedPeriod.has(code))continue;const r=map.get(code)!,total=sumRentabilidadLineIncome(entries.map(e=>e.net));
      if(total.income===null){r.incomePending=true;continue;}r.income=Number(total.netDecimalExact);
      r.incomeIT=Number(sumRentabilidadLineIncome(entries.filter(e=>e.nature==='SERVICIOS_IT').map(e=>e.net)).netDecimalExact);
      r.incomeOneOff=Number(sumRentabilidadLineIncome(entries.filter(e=>e.nature==='INSTALACION_PUNTUAL').map(e=>e.net)).netDecimalExact);
    }
    // Legacy raw numeric fields remain available for existing consumers. Final
    // monthly income/margin rounding uses decimal nets, not a binary float tie.
    const exactFor=(selected:any[])=>selected.every(r=>!r.incomePending&&!mixedPeriod.has(r.contractCode))?sumRentabilidadLineIncome(selected.flatMap(r=>(exactMonthly.get(r.contractCode)||[]).map(e=>e.net))):null;
    const exactMargin=(net:string,cost:number)=>/^-?\d+(?:\.\d+)?$/.test(String(-cost))?sumRentabilidadLineIncome([net,String(-cost)]).income:money(Number(net)-cost);
    const products:any[]=PRODUCT_LABELS.map(product=>({product,contracts:0,income:0,incomeIT:0,incomeOneOff:0,contractedIncome:0,contractedIncomePending:false,forecastIncome:0,contractedCost:null as number|null,contractedCostPending:true,cost:0,estimatedCost:0,unallocatedCost:0,unallocatedEstimatedCost:0,commission:0,pending:false,sources:[] as any[]}));
    const pm=new Map<string,any>(products.map(p=>[p.product,p]));
    for(const r of rows){const p=pm.get(r.product)!;p.contracts++;p.income+=r.income;p.incomeIT+=r.incomeIT;p.incomeOneOff+=r.incomeOneOff;p.contractedIncomePending ||= r.contractedIncomePending;p.contractedIncome=p.contractedIncomePending?null:p.contractedIncome+r.contractedIncome;p.forecastIncome+=r.forecastIncome||0;}
    const relevant=costs.filter((c:any)=>c.month===m&&costActive(c,m));
    const coverage=new Map(products.map(p=>[p.product,supplierCoverage(p.product,m,costs,coverageRules,invoiceMap,p.contracts>0,coverageIdentities,servicePolicy)]));
    const inferredBase=[...coverage.entries()].filter(([product])=>!servicePolicy||!SERVICE_PRODUCTS.includes(product as ServiceProduct)).flatMap(([,v])=>v.estimates);
    const inferred=[...inferredBase,...products.filter(p=>!servicePolicy||!SERVICE_PRODUCTS.includes(p.product)).flatMap(p=>shortfallEstimates(p.product,m,costs,coverageRules,invoiceMap,inferredBase))];
    for(const cost of [...relevant,...inferred]){
      const p=pm.get(cost.product);if(!p)continue;
      const estimated=cost.status!=='REAL',field=estimated?'estimatedCost':'cost';p[field]+=cost.amount;if(cost.nonRecurrent===true&&!estimated)p.oneOffCost=(p.oneOffCost||0)+cost.amount;p.sources.push({source:cost.source,sourceId:cost.sourceId,sourceDate:cost.sourceDate,description:cost.description,periodBasis:cost.periodBasis,historicalMonth:cost.historicalMonth,amount:cost.amount,provider:cost.provider,status:cost.status,payer:cost.payer,sourceCell:cost.sourceCell,...(networkConfig?{allocation:cost.allocation,directContract:cost.directContract,directLineId:redOperatorLineIdentity(cost).value,operatorLineIdConflict:redOperatorLineIdentity(cost).conflict,clientIdentity:cost.clientIdentity,directClient:cost.directClient,directSite:cost.directSite,site:cost.site,commonCost:cost.commonCost,component:redComponent(cost)}:{})});
      let candidates=cost.allocation==='UNALLOCATED'?[]:rows.filter((r:any)=>r.product===cost.product);
      const component=networkConfig&&cost.product==='Red propia'?redComponent(cost):null;
      const direct=cost.allocation==='DIRECT'||cost.allocation==='DIRECTA'||cost.directClient||cost.directContract||cost.directLineId||cost.lineId||cost.clientIdentity||cost.directSite||cost.site||cost.product==='Draxton telecomunicaciones'||!!component&&hasRedDirectIdentity(cost);
      if(direct&&cost.allocation!=='UNALLOCATED')candidates=component?redDirectCandidates(cost,rows):directCandidates(cost,rows);
      const allocation=component&&cost.commonCost?[]:component&&!direct&&cost.allocation!=='UNALLOCATED'
        ?allocateRedComponent(cost,rows.filter((r:any)=>r.product==='Red propia'||redComponentesTariff(networkConfig!,r.tariff)!==null),networkConfig!)
        :!direct&&cost.product!=='Red propia'&&candidates.some((r:any)=>r.incomePending)?[]
        :allocate(cost.amount,candidates.map((r:any)=>({key:r.contractCode,weight:direct?1:cost.product==='Red propia'?Number(r.speedMbps):Math.max(0,r.income||r.contractedIncome||0)})));
      if(!allocation.length&&(cost.amount||direct&&!cost.commonCost)){if(cost.commonCost)p[estimated?'commonEstimatedCost':'commonCost']=(p[estimated?'commonEstimatedCost':'commonCost']||0)+cost.amount;else {p[estimated?'unallocatedEstimatedCost':'unallocatedCost']+=cost.amount;p.pending=true;if(m===month)alerts.push({key:`asignacion:${m}:${cost.source}`,type:'SEDE_CONTRATO_PENDIENTE',title:`${cost.provider}: no hay un único contrato o sede acreditado para ${cost.description||cost.directClient||'la línea'}`,product:cost.product,sourceId:cost.sourceId,amount:cost.amount});}}
      for(const a of allocation){const r=map.get(a.key)!;r[field]+=a.amount;r.hasCost=true;r.costSources.push({source:cost.source,sourceId:cost.sourceId,description:cost.description,amount:a.amount,status:cost.status,method:direct?'directo documental único':component?`red componentes ${component}`:cost.product==='Red propia'?'Mb contratados':'peso en ingreso del producto',provider:cost.provider,payer:cost.payer,...(component?{component,weightBasis:direct?'documentaryIdentity':RED_COMPONENT_WEIGHT_BASIS[component],networkRule:`${RED_COMPONENTES_SCHEMA}:${component}:${networkConfig!.effectiveFrom}${component==='XOC'&&!direct?':circuitos-analiticos-por-contrato-no-observados':''}`}:{})});}
    }
    for(const g of extra.ggcc||[]){
      const payroll=payrollCost(g,m),linked=rows.filter((r:any)=>r.ggccId===g.id&&r.product==='Servicios IT');
      if(!linked.length)continue;
      const p=pm.get('Servicios IT')!;p.cost+=payroll.cost;p.pending ||= payroll.pending;
      const allocation=allocate(payroll.cost,linked.map((r:any)=>({key:r.contractCode,weight:Math.max(0,r.income||r.contractedIncome||1)})));
      for(const a of allocation){const r=map.get(a.key)!;r.personalCost=a.amount;r.cost+=a.amount;r.hasCost=true;r.personalPending=payroll.pending;r.costSources.push({source:`GGCC:${g.id}:nomina:${m}`,amount:a.amount,status:payroll.pending?'PENDIENTE':'REAL',method:'personal asignado, coste empresa menos desplazamientos',assignmentIds:payroll.rows.map((p:any)=>p.assignmentId)});}
      for(const r of linked){r.personalPending=payroll.pending;const suppliers=supplierContracts(g,m);if(linked.length===1&&suppliers.length){r.contractedCost=suppliers.reduce((s:number,v:any)=>s+Number(v.importeMensual||0),0);r.contractedCostPending=false;}}
      if(payroll.pending&&m===month)alerts.push({key:`personal:${m}:${g.id}`,type:'NOMINA_PENDIENTE',title:`${g.titulo}: falta nómina del mes, coste empresa válido o asignación de personal`,ggccId:g.id,product:'Servicios IT'});
    }
    // Primary issued invoice series are the canonical autofactura source. The received mirror is never added over them or over CSV.
    const csvIncome=new Map(products.map(p=>[p.product,p.income])),seriesProducts=new Set<string>();
    for(const series of (extra.series||[]).filter((s:any)=>s.month===m)){
      const product=/^AF\//i.test(series.serie)?'Comisiones Aire':/^F26/i.test(series.serie)?'Comisiones Xfera':series.serie==='HTSP'?'Hotspot':series.serie==='ZOOM'?'Zoom':null;
      // Zoom series replaces, never adds to, the product's analytic representation in invoice month.
      if(!product)continue;const p=pm.get(product)!;seriesProducts.add(product);
      if(csvIncome.get(product)&&product!=='Zoom'){p.pending=true;if(m===month)alerts.push({key:`serie-solapada:${m}:${series.serie}`,type:'SERIE_REVISAR_SOLAPAMIENTO',title:`${series.serie}: ingreso por contrato y serie; segunda fuente excluida hasta acreditar identidad`,product});continue;}
      if(product==='Zoom')p.income=Number(series.amount);else p.income+=Number(series.amount);if(product.startsWith('Comisiones'))p.commission+=Number(series.amount);
      p.sources.push({source:'ISP_FACTURAS_SERIE',serie:series.serie,amount:Number(series.amount),status:'REAL',rows:Number(series.rows)});
    }
    for(const commission of bill.commissions.filter(c=>c.month===m)){
      const p=pm.get(commission.product)!;
      if(seriesProducts.has(commission.product)||csvIncome.get(commission.product)){if(m===month)alerts.push({key:`autofactura-espejo:${m}:${commission.source}`,type:'AUTOfACTURA_SEGUNDA_FUENTE_EXCLUIDA',title:`${commission.provider}: copia recibida excluida; se usa la serie emitida o CSV, revisar identidad si difiere`,product:commission.product});continue;}
      p.income+=commission.amount;p.commission+=commission.amount;p.sources.push(commission);
    }
    for(const p of products){
      const observed=relevant.filter((c:any)=>c.product===p.product);
      const unresolved=billIssues.some(a=>a.product===p.product&&(a.invoiceMonth===m||a.annual&&a.invoiceMonth&&a.invoiceMonth<=m&&shiftMonth(a.invoiceMonth,11)>=m));
      const linkedRows=rows.filter(r=>r.product===p.product);
      const itMissing=p.product==='Servicios IT'&&linkedRows.some(r=>{const g=(extra.ggcc||[]).find((g:any)=>g.id===r.ggccId);return !g||r.personalPending||supplierContracts(g,m).some((v:any)=>!r.costSources.some((s:any)=>s.status==='REAL'&&normalize(s.provider).includes(normalize(v.proveedor))));});
      p.pending ||= unresolved||itMissing||p.estimatedCost!==0||linkedRows.some(r=>r.pendingProvider);
      const missingProviders=coverage.get(p.product)!.missing;
      p.pending ||= missingProviders.length>0;
      p.incomePending=linkedRows.some(r=>r.incomePending);p.pending ||= p.incomePending;
      if(servicePolicy&&SERVICE_PRODUCTS.includes(p.product))p.serviceCostCoveragePending=missingProviders.length>0||unresolved;
      if(m===month)for(const missing of missingProviders)alerts.push({key:`proveedor:${m}:${p.product}:${missing.identity}`,type:'FACTURA_PROVEEDOR_PENDIENTE',title:`${missing.provider} (${missing.payer})${missing.component?` / ${missing.component}`:''}: falta cobertura REAL completa de ${p.product} en ${m}`,product:p.product,provider:missing.provider,payer:missing.payer,component:missing.component});
      if(p.contracts>0&&!noSupplierCost.has(p.product)&&!observed.some((c:any)=>c.status==='REAL')&&!(p.product==='Servicios IT'&&linkedRows.every(r=>r.ggccId&&!r.personalPending)))p.pending=true;
      if(noSupplierCost.has(p.product)){p.contractedCost=0;p.contractedCostPending=false;}
      else {
        const gs=(extra.ggcc||[]).filter((g:any)=>teleco(g)?p.product==='Draxton telecomunicaciones':p.product==='Servicios IT'&&linkedRows.some(r=>r.ggccId===g.id));
        if(gs.length&&gs.every((g:any)=>supplierContracts(g,m).length)&& (p.product==='Draxton telecomunicaciones'||linkedRows.every(r=>!!r.ggccId))){p.contractedCost=gs.reduce((s:number,g:any)=>s+supplierContracts(g,m).reduce((s:number,v:any)=>s+Number(v.importeMensual||0),0),0);p.contractedCostPending=false;}
      }
      p.rawIncome=p.income;p.rawCost=p.cost;p.rawEstimatedCost=p.estimatedCost;p.rawContractedIncome=p.contractedIncome;p.rawForecastIncome=p.forecastIncome;
      p.margin=money(p.income-p.cost);p.forecastMargin=money(p.forecastIncome-p.cost-p.estimatedCost);p.marginPct=p.pending||p.estimatedCost||!p.income?null:money(100*(p.income-p.cost)/p.income);p.status=p.pending?'PENDIENTE':p.estimatedCost?'ESTIMADO':'REAL';
      p.oneOffCost=money(p.oneOffCost||0);p.costRecurring=money(p.cost-p.oneOffCost);p.marginRecurring=money(p.income-p.costRecurring-p.estimatedCost);p.incomeIT=money(p.incomeIT);p.incomeOneOff=money(p.incomeOneOff);p.incomeRecurring=money(p.income-p.incomeIT-p.incomeOneOff);p.income=money(p.income);p.cost=money(p.cost);p.estimatedCost=money(p.estimatedCost);p.contractedIncome=p.contractedIncome==null?null:money(p.contractedIncome);p.forecastIncome=money(p.forecastIncome);
      const exact=!seriesProducts.has(p.product)&&p.commission===0?exactFor(linkedRows):null;
      if(exact&&exact.income!==null){p.income=exact.income;p.margin=exactMargin(exact.netDecimalExact,p.rawCost);p.incomeRecurring=money(p.income-p.incomeIT-p.incomeOneOff);}
      if(p.incomePending){p.knownIncome=linkedRows.some(r=>knownIncomeCodes.has(r.contractCode))?p.income:null;p.income=null;p.rawIncome=null;p.incomeRecurring=null;p.margin=null;p.marginRecurring=null;p.marginPct=null;}
    }
    for(const r of rows){
      if(noSupplierCost.has(r.product)){r.contractedCost=0;r.contractedCostPending=false;}
      if(pm.get(r.product)?.unallocatedEstimatedCost!==0)r.estimatedCostUnallocated=true;
      r.pendingCost=r.pendingProvider||r.personalPending||(!r.hasCost&&!noSupplierCost.has(r.product))||pm.get(r.product)?.pending;r.pending=r.pendingCost;r.rawIncome=r.income;r.rawCost=r.cost;r.rawEstimatedCost=r.estimatedCost;r.rawContractedIncome=r.contractedIncome;r.margin=money(r.income-r.cost);r.marginPct=r.pendingCost||r.estimatedCost||!r.income?null:money(100*(r.income-r.cost)/r.income);
    }
    const cm=new Map<string,any>();
    for(const r of rows){let c=cm.get(r.clientCode);if(!c){c={clientCode:r.clientCode,clientName:r.clientName,income:0,cost:0,estimatedCost:0,contractedIncome:0,contractedIncomePending:false,contractedCost:0,contractedCostPending:false,pending:false,contracts:[]};cm.set(r.clientCode,c);}c.income+=r.rawIncome;c.cost+=r.rawCost;c.estimatedCost+=r.rawEstimatedCost;c.contractedIncomePending ||= r.contractedIncomePending;c.contractedIncome=c.contractedIncomePending?null:c.contractedIncome+r.contractedIncome;c.contractedCost+=r.contractedCost||0;c.contractedCostPending ||= r.contractedCostPending;c.pending ||= r.pendingCost;c.contracts.push(r);}
    const clients=[...cm.values()];for(const c of clients){c.estimatedCostUnallocated=c.contracts.some((r:any)=>r.estimatedCostUnallocated);c.rawIncome=c.income;c.rawCost=c.cost;c.rawEstimatedCost=c.estimatedCost;c.rawContractedIncome=c.contractedIncome;c.margin=money(c.income-c.cost);c.marginPct=c.pending||c.estimatedCost||!c.income?null:money(100*(c.income-c.cost)/c.income);c.income=money(c.income);c.cost=money(c.cost);c.estimatedCost=money(c.estimatedCost);}
    for(const r of rows){r.income=money(r.income);r.cost=money(r.cost);r.estimatedCost=money(r.estimatedCost);r.incomeIT=money(r.incomeIT);r.incomeOneOff=money(r.incomeOneOff);r.incomeRecurring=money(r.income-r.incomeIT-r.incomeOneOff);}
    for(const r of rows){const exact=exactFor([r]);if(exact&&exact.income!==null){r.income=exact.income;r.margin=exactMargin(exact.netDecimalExact,r.rawCost);r.incomeRecurring=money(r.income-r.incomeIT-r.incomeOneOff);}}
    for(const c of clients){const exact=exactFor(c.contracts);if(exact&&exact.income!==null){c.income=exact.income;c.margin=exactMargin(exact.netDecimalExact,c.rawCost);}}
    for(const r of rows)if(r.incomePending){r.knownIncome=knownIncomeCodes.has(r.contractCode)?r.income:null;r.income=null;r.rawIncome=null;r.incomeRecurring=null;r.margin=null;r.marginPct=null;r.pending=true;}
    for(const c of clients)if(c.contracts.some((r:any)=>r.incomePending)){c.knownIncome=c.contracts.some((r:any)=>knownIncomeCodes.has(r.contractCode))?c.income:null;c.income=null;c.rawIncome=null;c.incomeRecurring=null;c.margin=null;c.marginPct=null;c.incomePending=true;c.pending=true;}
    clients.sort((a,b)=>b.income-a.income||a.clientCode.localeCompare(b.clientCode));
    const monthResult:any={month:m,products:products.filter(p=>p.contracts||p.income||p.cost||p.estimatedCost||p.pending),contracts:rows,clients,vigenciaGgcc:draxtonGgcc?{codigoContrato:draxtonGgcc.codigoContrato,estado:draxtonGgcc.estado,fechaFin:draxtonGgcc.fechaFin?String(draxtonGgcc.fechaFin).slice(0,10):null,contratosForzados:[...overridden].sort()}:null};
    if(serviceProjection)applyServiceMonth(monthResult,serviceProjection,lines,legacyCosts,extra);
    // Zoom is a fiscal invoice-month projection, not part of the service-cycle ledger.
    const zoomHeads=(extra.serviceIncomeInvoices||[]).filter((h:any)=>(h.serie??h.series??h.serie_factura)==='ZOOM'&&String(h.date??h.fecha??'').slice(0,7)===m);
    const zoomSeries=(extra.series||[]).filter((r:any)=>r.serie==='ZOOM'&&r.month===m);
    const zoomCost=relevant.filter((c:any)=>c.product==='Zoom');
    let zoom=monthResult.products.find((p:any)=>p.product==='Zoom');
    if(zoom||zoomHeads.length||zoomSeries.length||zoomCost.length||(extra.serviceIncomeInvoices||[]).some((h:any)=>(h.serie??h.series??h.serie_factura)==='ZOOM')){
      if(!zoom){zoom={product:'Zoom',contracts:0};monthResult.products.push(zoom);}
      const amounts=zoomHeads.map((h:any)=>exactServiceAmount(h));
      const income=zoomHeads.length?sumServiceCents(amounts):zoomSeries.length?money(zoomSeries.reduce((s:number,r:any)=>s+Number(r.amount),0)):null;
      const cost=zoomCost.length?money(zoomCost.reduce((s:number,c:any)=>s+c.amount,0)):null;
      Object.assign(zoom,{income,rawIncome:income,incomeRecurring:0,incomeOneOff:income,cost,rawCost:cost,estimatedCost:0,rawEstimatedCost:0,knownCost:cost,
        incomePending:income===null,costPending:cost===null,pending:income===null||cost===null,status:income===null||cost===null?'PENDIENTE':'ESTIMADO',
        margin:income===null||cost===null?null:money(income-cost),marginPct:income===null||cost===null||!income?null:money(100*(income-cost)/income),
        periodBasis:'INVOICE_MONTH_ZOOM_VICTOR_20261206'});
    }
    const personal=extra.imputacionesByMonth?.[m];
    if(personal){
      // Documentary coverage is independent of income amount: an explicit zero or credit is still a line.
      const expected=rows.some((r:any)=>r.active&&isDraxtonMonthlyContract(r,extra))||(extra.ggcc||[]).some((g:any)=>/draxton|drx/.test(normalize(`${g.codigoContrato} ${g.titulo}`))&&normalize(g.estado)==='activo'&&costActive({startDate:g.fechaInicioServicio||g.fechaInicio,endDate:g.fechaFin,active:true},m));
      const sourceLineCount=lines.filter((l:any)=>{const r=map.get(l.contractCode);return r&&isDraxtonMonthlyContract(r,extra)&&l.month<=m&&m<shiftMonth(l.month,Number(l.periodicityMonths)>1?Number(l.periodicityMonths):1);}).length;
      monthResult.draxtonBilling={expected,sourceLineCount};
      const projection=calculateImputaciones(personal.config,m,personal.costs,imputacionesLinesFromReport(monthResult,personal.config,input.contracts||[]));attachImputacionesAggregates(monthResult,projection);
    }
    return monthResult;
  });
  const selected=monthResults.find(m=>m.month===month)!;
  for(const c of contracts){
    if(c.pendingProvider)alerts.push({key:`contract-provider:${c.contractCode}`,type:'CONTRATO_SIN_PROVEEDOR',title:`Contrato ${c.contractCode} de ${c.clientName}: falta proveedor confirmado`,contractCode:c.contractCode,codigoContratoIsp:c.contractCode,tariff:c.tariff,suggestedProduct:c.product});
    if(!c.periodicityMonths)alerts.push({key:`periodicidad:${c.contractCode}`,type:'PERIODICIDAD_PENDIENTE',title:`Contrato ${c.contractCode}: no consta la periodicidad`,contractCode:c.contractCode});
    if(c.active&&c.endDate&&c.endDate<`${month}-01`)alerts.push({key:`estado:${c.contractCode}`,type:'ESTADO_CONTRADICTORIO',title:`Contrato ${c.contractCode}: estado activo y fecha de baja pasada`,contractCode:c.contractCode});
  }
  for(const r of selected.contracts){const c=byCode.get(r.contractCode)!;
    if(r.active&&!r.income)alerts.push({key:`sin-factura:${month}:${r.contractCode}`,type:'CONTRATO_SIN_FACTURA',title:`Contrato ${r.contractCode}: activo sin factura en ${month}`,contractCode:r.contractCode});
    if(c.endDate&&(lineMap.get(c.contractCode)||[]).some((l:any)=>l.month===month&&l.date>c.endDate))alerts.push({key:`baja:${month}:${r.contractCode}`,type:'BAJA_FACTURADA',title:`Contrato ${r.contractCode}: factura posterior a la baja`,contractCode:r.contractCode});
    if(r.contractedIncome!=null&&Math.abs(r.rawIncome-r.contractedIncome)>1)alerts.push({key:`precio:${month}:${r.contractCode}`,type:'DIFERENCIA_PRECIO',title:`Contrato ${r.contractCode}: contratado ${money(r.contractedIncome)} €, facturado ${r.income} €`,contractCode:r.contractCode,amount:money(r.rawIncome-r.contractedIncome)});
  }
  if(selected.vigenciaGgcc?.contratosForzados?.length)alerts.push({key:`vigencia-draxton:${month}:${selected.vigenciaGgcc.codigoContrato}`,type:'VIGENCIA_CONTRATO_VS_BAJA',title:`Draxton: el contrato ${selected.vigenciaGgcc.codigoContrato} está Activo${selected.vigenciaGgcc.fechaFin?` hasta ${selected.vigenciaGgcc.fechaFin}`:''}, pero ${selected.vigenciaGgcc.contratosForzados.length} líneas ISP (${selected.vigenciaGgcc.contratosForzados.join(', ')}) constan de baja. Se mantienen activas por contrato firmado; confirmar la baja o la vigencia.`,product:'Draxton telecomunicaciones'});
  for(const p of selected.products)if(p.pending&&!noSupplierCost.has(p.product))alerts.push({key:`coste:${month}:${p.product}`,type:'FACTURA_PROVEEDOR_PENDIENTE',title:`${p.product}: faltan facturas, nóminas o un reparto documental completo en ${month}`,product:p.product,estimatedAmount:p.estimatedCost});
  for(const c of selected.clients)if(c.margin<0)alerts.push({key:`negativo:${month}:${c.clientCode}`,type:'MARGEN_NEGATIVO',title:`${c.clientName}: margen conocido negativo (${c.margin} €)`,clientCode:c.clientCode,amount:c.margin});
  const comparison=(extra.ggcc||[]).map((g:any)=>{
    const isTeleco=teleco(g),product=isTeleco?'Draxton telecomunicaciones':'Servicios IT',linked=selected.contracts.filter((r:any)=>isTeleco?r.product===product:r.ggccId===g.id),suppliers=supplierContracts(g,month),provider=suppliers.reduce((s:number,p:any)=>s+Number(p.importeMensual||0),0),payroll=payrollCost(g,month),real=selected.products.find(p=>p.product===product);
    const supplierRows=isTeleco?supplierSiteComparison(suppliers,costs.filter(c=>c.month===month&&c.product===product)):suppliers.map((p:any)=>({id:p.id,title:p.titulo,provider:p.proveedor,contractedCost:Number(p.importeMensual||0),actualCost:null,difference:null,services:[]}));
    const attributed=isTeleco?(supplierRows.length&&supplierRows.every((r:any)=>r.actualCost!=null)?money(supplierRows.reduce((s:number,r:any)=>s+r.actualCost,0)):null):linked.length&&!linked.some(r=>r.pendingCost)?money(linked.reduce((s:number,r:any)=>s+r.rawCost-r.personalCost,0)):null;
    return {contractId:g.id,contractCode:g.codigoContrato,title:g.titulo,product,contractedIncome:Number(g.importeMensual||0),actualIncome:money(linked.reduce((s:number,r:any)=>s+r.rawIncome,0)),contractedCost:money(provider),actualContractCost:attributed,actualProductCost:real?.cost??null,difference:attributed==null?null:money(attributed-provider),personalCost:payroll.pending?null:money(payroll.cost),personalPending:!isTeleco&&payroll.pending,pending:isTeleco?real?.pending??true:!linked.length||payroll.pending,supplierContracts:supplierRows,note:isTeleco?'Firmado: ficha GGCC actual. FTTO ya 258,83 €; 243,83 € solo consta como nota histórica del Excel. No se sobrescribe ni se atribuye un agregado a una sede.':'Enlace por código de orden contractual, no por importe. Nómina real del mes sin desplazamientos; ausencia o coste empresa nulo siguen pendientes.'};
  });
  for(const cost of external.filter((c:any)=>c.month===month&&c.status==='ESTIMADO'&&c.key))alerts.push({key:`external-cost:${cost.key}`,type:'COSTE_EXTERNO_POR_CONFIRMAR',title:`${cost.provider}: ${money(cost.amount)} € de ${cost.payer} en ${month}, propuesta por confirmar`,costKey:cost.key,provider:cost.provider,product:cost.product,amount:cost.amount});
  const decisions=input.decisions||[],open=alerts.filter(a=>!decisions.some((d:any)=>d.exceptionKey===a.key&&d.estado==='RESUELTA'));
  const lorenaRows=(input.contracts||[]).filter((c:any)=>String(c.source||'').includes('LORENA')||String(c.sourceLocator?.file||'').includes('Lorena'));
  const known=new Set(lorenaRows.map((c:any)=>String(c.contractCode??c.codigoContratoIsp??''))),unknown=[...new Set(lines.filter((l:any)=>!known.has(l.contractCode)).map((l:any)=>l.contractCode))];
  const referenceMap=new Map<string,any>();
  for(const [index,r] of (input.references||[]).entries()){
    const l=r.sourceLocator,identity=l?.file&&l?.sheet&&l?.cell?JSON.stringify([r.kind,l.file,l.sheet,l.cell]):`unlocated:${index}`,previous=referenceMap.get(identity);
    if(!previous||String(r.observedAt||r.createdAt||r.created_at||'')>=String(previous.observedAt||previous.createdAt||previous.created_at||''))referenceMap.set(identity,r);
  }
  const references=[...referenceMap.values()],recurrent=references.filter((r:any)=>r.kind==='recurrent_product');
  const referenceSummary={...totals(recurrent.map((r:any)=>({income:Number(r.income),cost:Number(r.cost),estimatedCost:0,pending:false}))),status:'REFERENCIA_RECALCULADA',notice:'Foto aprobada de Excel, no realidad del mes. Incluye agregados de series, estimaciones y siete bajas Draxton; no reactiva contratos.'};
  const december=monthResults.at(-1)!,rawForecastIncome=december.products.reduce((s,p)=>s+(p.rawForecastIncome||0),0),rawForecastCost=december.products.reduce((s,p)=>s+p.rawCost+p.rawEstimatedCost,0),forecastIncome=money(rawForecastIncome),forecastCost=money(rawForecastCost),sourceHash=economicSourceHash(input,extra,month);
  const forecastPending=december.products.some(p=>p.pending),forecastSummary={income:forecastIncome,cost:forecastCost,margin:money(rawForecastIncome-rawForecastCost),marginPct:forecastPending||!rawForecastIncome?null:money(100*(rawForecastIncome-rawForecastCost)/rawForecastIncome),pending:forecastPending,status:'ESTIMADO'};
  if(serviceProjection){if(december.products.some(p=>p.incomePending))Object.assign(forecastSummary,{income:null,margin:null,marginPct:null});if(december.products.some(p=>p.cost===null))Object.assign(forecastSummary,{cost:null,margin:null,marginPct:null});}
  const report={period:month,mode:'real',generatedAt:new Date().toISOString(),summary:{month:totals(selected.products),ytd:totals(monthResults.filter(m=>m.month<=month).flatMap(m=>m.products)),december:forecastSummary,notice:'Margen conocido, provisional si faltan facturas, nóminas o repartos. Las estimaciones no son coste real.'},products:selected.products,monthly:monthResults.map(m=>({month:m.month,products:m.products,imputaciones:m.imputaciones})),clients:selected.clients,contracts:selected.contracts,comparison,alerts:open,rules:input.rules||[],productCatalog:input.products||[],externalCosts:external,runs:[],snapshots:[],controls:{lines:lines.length,billedContracts:new Set(lines.map((l:any)=>l.contractCode)).size,lorenaContracts:lorenaRows.length,activeLorena:lorenaRows.filter((c:any)=>c.active===true).length,inactiveLorena:lorenaRows.filter((c:any)=>c.active===false).length,unknownBilledContracts:unknown.length,unknownRecentContracts:new Set(lines.filter((l:any)=>unknown.includes(l.contractCode)&&['2026-09','2026-10'].includes(l.month)).map((l:any)=>l.contractCode)).size,dateMin:lines.map((l:any)=>l.date).sort()[0],dateMax:lines.map((l:any)=>l.date).sort().at(-1),sourceHash},references,referenceSummary,initialCostByInvoiceMonth:initialCosts.filter((c:any)=>c.source==='COSTES_XLSX_INITIAL'),notices:['La referencia Excel y los costes iniciales por fecha de factura se muestran separados de la realidad por mes de servicio.','Las comisiones usan una fuente canónica: serie emitida, CSV o recibida de respaldo, nunca dos fuentes del mismo producto y mes.','Vola/Sotic son costes exclusivamente analíticos; ESTIMADO nunca es REAL.','La disponibilidad ISP se muestra en Estado; cabeceras de facturas no sustituyen líneas por contrato ni acreditan cobertura de servicio.','Vercel Cron no se ejecuta en previews; la programación externa de staging se acredita en Estado y conserva los fallos de fuente.','Las altas ausentes y los periodos anuales sin cobertura documental limitan la certeza; no se inventan.']};
  if(serviceProjection){(report as any).serviceDevengo=selected.serviceDevengo;for(const m of report.monthly as any[])m.serviceDevengo=monthResults.find(v=>v.month===m.month)?.serviceDevengo;report.notices.push('Devengo servicios STAGING_SERVICES_20261204: periodo/validación explícitos; desconocido permanece null. Originales, facturas y fechas financieras no se reescriben.');}
  let selectedPersonalProjection:any;
  if(selected.imputaciones){
    const personal=extra.imputacionesByMonth[month],projection=calculateImputaciones(personal.config,month,personal.costs,imputacionesLinesFromReport(selected,personal.config,input.contracts||[]));
    selectedPersonalProjection=projection;
    attachImputacionesAggregates(report,projection);
    for(const m of report.monthly as any[]){const source=monthResults.find(v=>v.month===m.month);if(source?.imputaciones)m.imputaciones=source.imputaciones;}
    const ytd=monthResults.filter(m=>m.month<=month),known=ytd.every(m=>m.imputaciones&&m.imputaciones.state!=='PENDIENTE');
    const ytdPool=known?ytd.reduce((s,m)=>s+BigInt(m.imputaciones.totals.poolCents),BigInt(0)):null;
    const ytdMargin=report.summary.ytd.margin,ytdIncome=report.summary.ytd.income,ytdAfter=ytdPool!==null&&ytdMargin!==null&&!report.summary.ytd.pending&&!report.summary.ytd.estimatedCost?BigInt(moneyToCents(String(ytdMargin)))-ytdPool:null;
    Object.assign(report.summary.ytd,{allocatedPersonalCents:ytdPool?.toString()??null,afterPersonalCents:ytdAfter?.toString()??null,afterPersonalMarginPct:ytdAfter===null||!ytdIncome?null:money(Number(ytdAfter)/ytdIncome),personalState:known?(ytd.some(m=>m.imputaciones.state==='ESTIMADO')?'ESTIMADO':'CALCULADO'):'PENDIENTE'});
  }
  const consolidated=mode==='contratado'?undefined:buildConsolidatedPersonal(report,{...extra,consolidadoContractsByMonth:Object.fromEntries(monthResults.map(m=>[m.month,m.contracts])),draxtonBillingByMonth:Object.fromEntries(monthResults.map(m=>[m.month,m.draxtonBilling]))});
  if(consolidated){
    Object.assign(report.summary,{consolidated:consolidated.month,ioTelecom:consolidated.ioTelecom,draxtonGroup:consolidated.draxtonGroup,consolidatedAnnual:consolidated.annual,consolidatedYtd:consolidated.ytd});
    (report as any).consolidated=consolidated;
    if(selectedPersonalProjection)(report as any).imputaciones=imputacionesSimulationForReport(selectedPersonalProjection,report);
  }
  if (extra.stagingServicePolicy === STAGING_SERVICES_DEVENGO_POLICY) {
    // Closed public aggregate; direct GGCC staff costs included, shared pool excluded.
    (report as any).businessBlockMonthlyCostsVersion = BUSINESS_BLOCK_MONTHLY_COSTS_VERSION;
    (report as any).businessBlockMonthlyCosts = projectBusinessMonthlyCosts(extra.draxtonCostsByMonth,
      Object.fromEntries((report.monthly ?? []).map((m: any) => [m.month, m.products ?? []])));
  }
  // Project documents are not quotas and never feed recurring products, personal weights or margins.
  (report as any).draxtonProjects = draxtonProjectsForMonth(input.references || [], month);
  const reviewedBilling = supplementFromReferences(input.references || []);
  if (reviewedBilling) {
    const declaredHeaders = reviewedBilling.invoices.some((invoice: any) => invoice.headerAllocation);
    (report as any).draxtonBillingSource = { month: '2026-11', documents: 12, source: declaredHeaders ? 'Libro ISP · cabeceras verificadas' : 'Libro ISP · complemento documental revisado', generalBookEnabled: false,
      detailStatus: declaredHeaders ? 'PENDING' : 'VERIFIED', periodBasis: declaredHeaders ? 'MONTHLY_QUOTAS_DECLARED_BY_VICTOR' : 'ISP_LINES_VERIFIED',
      notice: declaredHeaders ? 'Cuotas mensuales de noviembre declaradas por Víctor 02/12; cabeceras ISP verificadas. Detalle de líneas y periodo de servicio ISP pendientes.' : 'Líneas y periodo de servicio verificados en el complemento documental revisado.' };
  }
  return applyReportMode(JSON.parse(JSON.stringify(report)),mode);
}
export function applyReportMode(report:any,mode='real'):any {
  if(mode!=='contratado')return {...report,mode:'real'};
  const {consolidated:ignoredConsolidated,...signedReport}=report;report=signedReport;
  if(report.summary){report.summary={...report.summary};for(const key of ['consolidated','ioTelecom','draxtonGroup','consolidatedAnnual','consolidatedYtd'])delete report.summary[key];}
  const map=(r:any)=>{const signed=r.contractedIncomePending?null:r.rawContractedIncome!==undefined?r.rawContractedIncome:r.contractedIncome,known=r.contractedCostPending===false&&r.contractedCost!=null,personalMissing=r.product==='Servicios IT'&&r.contractedPersonalCost==null,pending=!known||signed==null||personalMissing;return {...r,actualIncome:r.income,actualCost:r.cost,actualEstimatedCost:r.estimatedCost,actualPending:r.pending||r.pendingCost||r.estimatedCost!==0,rawIncome:signed==null?null:Number(signed),rawCost:known?Number(r.contractedCost):null,estimatedCost:0,rawEstimatedCost:0,income:signed==null?null:money(signed),incomePending:signed==null,cost:known?money(r.contractedCost):null,margin:pending?null:money(Number(signed)-Number(r.contractedCost)),marginPct:pending||!signed?null:money(100*(signed-r.contractedCost)/signed),pending,pendingCost:pending,contractedBasis:true,status:pending?'PENDIENTE':'CONTRATADO'};};
  const products=(report.products||[]).map(map),monthly=(report.monthly||[]).map((m:any)=>({...m,products:m.products.map(map)}));
  const contracts=(report.contracts||[]).map(map),contractMap=new Map<string,any>(contracts.map((r:any)=>[r.contractCode,r]));
  const clients=(report.clients||[]).map((c:any)=>{
    const children=(c.contracts||[]).map((r:any)=>contractMap.get(r.contractCode)||map(r)),aggregate=totals(children);
    return {...c,...aggregate,actualIncome:c.income,actualCost:c.cost,actualEstimatedCost:c.estimatedCost,actualPending:c.pending||c.estimatedCost!==0,contracts:children,pendingCost:aggregate.pending,contractedBasis:true,status:aggregate.pending?'PENDIENTE':'CONTRATADO'};
  });
  const decemberProducts=monthly.at(-1)?.products||[];
  return {...report,mode:'contratado',products,monthly,clients,contracts,summary:report.summary?{...report.summary,month:totals(products),ytd:totals(monthly.filter((m:any)=>m.month<=report.period).flatMap((m:any)=>m.products)),december:{...totals(decemberProducts),status:decemberProducts.some((p:any)=>p.pending)?'PENDIENTE':'CONTRATADO'},notice:'Ingreso contratado de contratos activos según fechas disponibles y coste firmado de proveedor solo donde existe contrato acreditado. Personal contratado no acreditado, coste desconocido e ingreso desconocido mantienen el margen pendiente; el real se conserva exclusivamente para contraste.'}:null};
}
async function operationalSources(month:string) {
  const invoices:any[]=[],serviceIncomeInvoices:any[]=[],year=Number(month.slice(0,4)),lookback=new Date(`${year-1}-01-01`),startYear=new Date(`${year}-01-01`);
  // Twelve-month lookback includes annual invoices from the previous year overlapping this exercise.
  for(let offset=0;;offset+=500){const page=await prisma.$queryRaw<any[]>(Prisma.sql`SELECT fr.id,fr.proveedor,fr.cif,fr.num_factura AS "numFactura",fr.fecha::text AS fecha,fr.base::text AS base,fr.concepto,fr.lineas_detalle AS "lineasDetalle",fr.datos_ocr_raw AS "datosOcrRaw",fr.estado::text AS estado,fr.calidad::text AS calidad,fr.naturaleza_documento::text AS naturaleza_documento,fr.copia_de_id,fr.conflicto_identidad,fr.duplicado_externo,fr.fecha_provenancia::text AS "invoiceDateSource",NULL::text AS "transferDate",NULL::text AS "collectionDate",NULL::text AS "paymentDate" FROM facturas_recibidas fr WHERE ${facturaEconomicaSQL('fr')} AND fr.estado::text<>'RECHAZADA' AND fr.conflicto_identidad=false AND fr.fecha>=${lookback} ORDER BY fr.fecha,fr.id LIMIT 500 OFFSET ${offset}`);invoices.push(...page);if(page.length<500)break;}
  // Native book is the sole income representation. Detail/collection date only through the actual FK, never matching by name/amount or header service-start inference.
  for(let offset=0;;offset+=500){const page=await prisma.$queryRaw<any[]>(Prisma.sql`SELECT f.id,f.isp_gestion_id AS "ispGestionId",f.numero_documento AS number,f.serie_factura AS serie,f.fecha::text AS date,f.base::text AS base,f.situacion AS "bookState",e.id AS "issuedId",e.fecha::text AS "issuedInvoiceDate",e.fecha_cobro::text AS "collectionDate",e.estado::text AS estado,e.lineas AS "invoiceDetail",NULL::text AS "transferDate",NULL::text AS "paymentDate",CASE WHEN e.id IS NOT NULL AND (e.num_factura<>f.numero_documento OR e.fecha::date<>f.fecha OR round(e.base::numeric,2)<>f.base) THEN true ELSE false END AS "identityConflict" FROM facturas f LEFT JOIN facturas_emitidas e ON e.factura_isp_id=f.id WHERE f.serie_factura='ZOOM' AND f.fecha>=${lookback} ORDER BY f.fecha,f.id LIMIT 500 OFFSET ${offset}`);serviceIncomeInvoices.push(...page);if(page.length<500)break;}
  const ggcc=await prisma.contratoDraxton.findMany({take:500,select:{
    id:true,codigoContrato:true,titulo:true,tipo:true,estado:true,importeMensual:true,
    fechaInicioServicio:true,fechaInicio:true,fechaFin:true,serviciosJson:true,
    contratosProveedor:{select:{id:true,titulo:true,proveedor:true,cifProveedor:true,importeMensual:true,estado:true,fechaInicioServicio:true,fechaInicio:true,fechaFin:true,serviciosJson:true}},
    personalAsignado:{select:{id:true,empleadoId:true,porcentajeDedicacion:true,activo:true,fechaInicio:true,fechaFin:true,
      empleado:{select:{id:true,nominas:{take:36,orderBy:[{anio:'desc'},{mes:'desc'}],select:{mes:true,anio:true,costeTotalEmpresa:true,gastosDesplazamiento:true}}}}
    }}
  }});
  const series=await prisma.$queryRaw<any[]>(Prisma.sql`SELECT to_char(fecha,'YYYY-MM') AS month,serie_factura AS serie,sum(base)::text AS amount,count(*)::int AS rows FROM facturas WHERE fecha>=${startYear} AND (serie_factura LIKE 'AF/%' OR serie_factura LIKE 'F26%' OR serie_factura IN ('HTSP','ZOOM')) GROUP BY to_char(fecha,'YYYY-MM'),serie_factura ORDER BY month,serie LIMIT 1000`);
  return {invoices:JSON.parse(JSON.stringify(invoices)),ggcc:JSON.parse(JSON.stringify(ggcc)),series,serviceIncomeInvoices:JSON.parse(JSON.stringify(serviceIncomeInvoices))};
}
/** The native stage-only graph is shared by read-only preview and versioned rebuild. */
export async function prepareRentabilidadSources(month:string,actorId:number) {
  month=checkedMonth(month);
  const { readImputacionesYear, assertImputacionesRuntime }=await import('./imputaciones-store');
  assertImputacionesRuntime();
  const stagingServicePolicy=STAGING_SERVICES_DEVENGO_POLICY;
  const imputacionesByMonth=await readImputacionesYear(month,actorId),operational=await operationalSources(month);
  const { readDraxtonMonthlyCosts }=await import('./draxton-coste-mensual');
  const draxtonCostsByMonth=await readDraxtonMonthlyCosts(month,actorId,operational.ggcc,imputacionesByMonth);
  // No automatic original/OCR review: callers must supply explicit evidence and validation; native status is not enough.
  return {...operational,imputacionesByMonth,draxtonCostsByMonth,stagingServicePolicy,redComponentesEnabled:true,approvedPeriods:{},validatedSourceKeys:[]};
}
export async function attachRentabilidadBusinessBlocks(report:any):Promise<any> {
  const { readRentabilidadBusinessBlocks }=await import('./production-bloques-reader');
  let projected = report;
  const businessBlocks=await readRentabilidadBusinessBlocks(report, value => { projected = value; });
  if(!businessBlocks)return report;
  return {...projected,businessBlocks,...(!report.serviceDevengo?{notices:[...(projected.notices||[]),'Snapshot legacy: todavía no incluye la política de devengo servicios STAGING_SERVICES_20261204. Recalcular en staging para obtener una nueva versión; GET no modifica la foto.']}: {})};
}
export async function rebuildRentabilidadReport(month:string,actorId:number,kind='PROYECCION') {
  month=checkedMonth(month);
  const input=await readInputs(),extra=await prepareRentabilidadSources(month,actorId),report=calculateReport(input,month,'real',extra);
  const { ensureExceptions }=await import('./store');await ensureExceptions(report.alerts,actorId);
  const snapshot=await saveSnapshot(month,report,actorId,kind);await appendRun({actorId,process:kind==='CIERRE'?'MONTHLY_CLOSE':'RECALCULATE',estado:report.summary.month.pending||report.summary.month.estimatedCost?'PROVISIONAL':'COMPLETADO',month,snapshotId:snapshot.id,version:snapshot.version,idempotent:snapshot.idempotente,sourceHash:report.controls.sourceHash});return attachRentabilidadBusinessBlocks({...report,snapshot});
}
export async function getRentabilidadReport(month?:string,mode='real'):Promise<any> {
  const period=checkedMonth(month);
  const {detailCacheEnvironment,readDetailCache}=await import('./detail-cache-store');
  if(detailCacheEnvironment()==='PRODUCTION') {
    const {requireRentabilidadAdmin}=await import('./auth');
    const auth=await requireRentabilidadAdmin();
    if('error' in auth)throw new RentabilidadError('RENTABILIDAD_ACCESS_REQUIRED',auth.error.status);
    if(mode!=='real'&&mode!=='contratado')throw new RentabilidadError('INVALID_MODE');
    const cached=await readDetailCache(period,mode);
    if(!cached)throw new RentabilidadError('RED_COMPONENTES_PRODUCTION_PENDING',503);
    const {readDetailLivePresentation,publicDetailLivePresentation}=await import('./detail-cache-live');
    return {...cached.report,...publicDetailLivePresentation(await readDetailLivePresentation())};
  }
  const [snapshots,runs,ruleHistory,externalCostHistory,resolved]=await Promise.all([listSnapshots(period),listRecentRuns(50),getRuleHistory(undefined,100),getExternalCostHistory(undefined,100),listResolvedExceptions(100)]);
  const latest=snapshots.find((s:any)=>s.kind==='PROYECCION')||snapshots[0];
  const flatten=(rows:any[])=>rows.map(r=>({...r.payload,key:r.key,version:r.version,kind:r.kind,actorId:r.actorId,createdAt:r.createdAt,sourceHash:r.sourceHash}));
  const live={runs:runs.map(r=>({...r.payload,id:r.id,process:r.process,sourceHash:r.sourceHash,createdAt:r.createdAt})).reverse(),syncStatus:rentabilidadAutomationStatus(runs),ruleHistory:flatten(ruleHistory),externalCostHistory:flatten(externalCostHistory),resolvedExceptions:flatten(resolved),snapshots:snapshots.map((s:any)=>({id:s.id,month:s.month,version:s.version,kind:s.kind,createdAt:s.createdAt,sourceHash:s.sourceHash}))};
  if(!latest)return {period,mode,snapshot:null,summary:null,products:[],monthly:[],clients:[],contracts:[],comparison:[],alerts:[],rules:[],externalCosts:[],controls:{},references:[],notices:['Aún no hay una proyección preparada para este mes. Recalcular solo para el superadmin.'],...live};
  const snapshot={id:latest.id,month:latest.month,version:latest.version,kind:latest.kind,sourceHash:latest.sourceHash,createdAt:latest.createdAt};
  return attachRentabilidadBusinessBlocks(compactReportPresentation(applyReportMode({...latest.payload,period,...live,snapshot},mode)));
}
