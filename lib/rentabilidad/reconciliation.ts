import { exactCents, isoDate, moneyToCents, monthSchema, RentabilidadError, sourceHash } from './types';
import { canonicalProduct, classifyContract } from './engine';
import { RECONCILIATION_SCHEMA, reconciliationMutationSchema, reconciliationQuerySchema } from './reconciliation-types';
import type { ReconciliationAssignment, ReconciliationContract, ReconciliationHistory, ReconciliationLine, ReconciliationMutation, ReconciliationNativeSale, ReconciliationOverlayInput, ReconciliationOverlayResult, ReconciliationProvider, ReconciliationQuery, ReconciliationResponse, ReconciliationRule, ReconciliationSignature, ReconciliationTarget } from './reconciliation-types';
import { canonicalReconciliationTarget, reconciliationLineContractCents, reconciliationLogicalDestinations, reconciliationSharedTargetValid, splitReconciliationTarget } from './reconciliation-destinations';

const norm = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function reconciliationProvider(value: unknown): ReconciliationProvider | null {
  const n = norm(value);
  if (/^(west telco|westelco)( |$)/.test(n) || n === 'zoom') return 'ZOOM';
  if (/^(datos ?101|cloud ?101)( |$)/.test(n)) return 'CLOUD_101';
  if (/^(acens|telefonica soluciones)( |$)/.test(n)) return 'ACENS';
  if (/^google( |$)/.test(n)) return 'GOOGLE_WORKSPACE';
  return null;
}
export function canonicalReconciliationDomain(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  const domain = String(raw).trim().toLowerCase().replace(/\.$/, '');
  if (domain.length > 240 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) throw new RentabilidadError('RECONCILIATION_INVALID_DOMAIN');
  return domain;
}
export function canonicalReconciliationSignature(raw: ReconciliationSignature): ReconciliationSignature {
  const reference = raw.reference == null ? null : String(raw.reference).trim().toLowerCase().replace(/\s+/g, ' ') || null;
  const domain = canonicalReconciliationDomain(raw.domain);
  if (!reference && !domain) throw new RentabilidadError('RECONCILIATION_STABLE_SIGNATURE_REQUIRED');
  return { provider: raw.provider, reference, domain };
}
const sameTarget = (a: ReconciliationTarget, b: ReconciliationTarget) => sourceHash(a) === sourceHash(b);
export const reconciliationRuleKey = (signature: ReconciliationSignature) => `rule:${sourceHash(canonicalReconciliationSignature(signature))}`;
export const reconciliationManualKey = (number: string) => `google:${sourceHash({number:number.trim().toLowerCase().replace(/\s+/g,' ')})}`;
export function validateReconciliationMutation(raw: unknown): ReconciliationMutation {
  const v = reconciliationMutationSchema.parse(raw);
  if ((v.expectedVersion === 0) !== (v.expectedHash === null)) throw new RentabilidadError('RECONCILIATION_EXPECTED_HEAD_REQUIRED');
  if ((v.action === 'assign' || v.action === 'rule') && v.target.kind === 'native_sale' && v.provider !== 'ZOOM') throw new RentabilidadError('RECONCILIATION_NATIVE_SALE_ZOOM_ONLY');
  if (v.action === 'assign' && v.target.kind === 'native_sale' && v.saleId && v.saleId !== v.target.saleId) throw new RentabilidadError('RECONCILIATION_NATIVE_SALE_CONFLICT');
  if (v.action === 'assign' || v.action === 'rule') {
    if (v.target.kind === 'shared' && (v.provider === 'ZOOM' || v.action === 'assign' && v.saleId)) throw new RentabilidadError('RECONCILIATION_SHARED_NATIVE_SALE_UNSUPPORTED');
    v.target = canonicalReconciliationTarget(v.target as ReconciliationTarget);
  }
  if (v.action === 'rule') {
    v.signature = canonicalReconciliationSignature(v.signature as ReconciliationSignature);
    if (v.provider !== v.signature.provider || v.key !== reconciliationRuleKey(v.signature as ReconciliationSignature)) throw new RentabilidadError('RECONCILIATION_RULE_IDENTITY');
    if (v.effectiveTo && v.effectiveTo < v.effectiveFrom) throw new RentabilidadError('RECONCILIATION_INVALID_VALIDITY');
  }
  if (v.action === 'manual_google') {
    if (v.provider !== 'GOOGLE_WORKSPACE') throw new RentabilidadError('RECONCILIATION_GOOGLE_ONLY');
    v.lines = v.lines.map(l => ({...l,domain:canonicalReconciliationDomain(l.domain)}));
    if (v.lines.reduce((s,l)=>s+BigInt(exactCents(l.amount)),BigInt(0)) !== BigInt(exactCents(v.amount))) throw new RentabilidadError('RECONCILIATION_INVOICE_BUDGET');
  }
  return v;
}
export function reconciliationMonths(raw: ReconciliationQuery): string[] {
  const q = reconciliationQuerySchema.parse(raw);
  return q.month ? [q.month] : Array.from({length:12},(_,i)=>`${q.year}-${String(i+1).padStart(2,'0')}`);
}
function parsed(raw: unknown): any { try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; } }
const array = (v: unknown): any[] => { const a=parsed(v); return Array.isArray(a)?a:[]; };
function centsOrNull(v: unknown): string | null { try { return v==null || v==='' ? null : moneyToCents(v); } catch { return null; } }
function labelled(row: any, keys: string[]): string | null {
  const found = Object.entries(row).filter(([k,v])=>keys.includes(norm(k))&&typeof v==='string'&&v.trim()).map(([,v])=>String(v).trim());
  return new Set(found.map(norm)).size === 1 ? found[0] : null;
}
/** Formatting only: no aliases, substrings, legal-suffix removal or fuzzy comparison. */
export const exactReconciliationText = (v: unknown) => String(v ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
export function reconciliationNativeSaleEvidence(s: any): ReconciliationNativeSale {
  return {id:String(s.id),number:String(s.number),month:String(s.date).slice(0,7),clientCode:String(s.clientCode??''),clientName:String(s.clientName??''),sourceHash:sourceHash({id:s.id,nativeId:s.nativeId??null,number:s.number,series:s.series??'ZOOM',date:s.date,base:s.base,total:s.total??null,clientCode:s.clientCode??null,clientName:s.clientName??null,idCliente:s.idCliente??null,issuedId:s.issuedId??null,state:s.state??null,identityConflict:!!s.identityConflict})};
}
export function reconciliationSaleMatchesContract(sale: {clientCode:string;clientName?:string}, contract: ReconciliationContract) {
  return !!sale.clientCode && sale.clientCode === contract.clientCode || !!sale.clientName && exactReconciliationText(sale.clientName) === exactReconciliationText(contract.clientName);
}
export function observedReconciliationDomain(description: string): string | null {
  const found = [...description.matchAll(/(?<![a-z0-9_.-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?![a-z0-9_.-])/gi)].map(m=>m[0].toLowerCase());
  const safe = [...new Set(found)].filter(d=>/\.(?:com|org|net|edu|gov|es|cat|eu|io|co|uk|de|fr|it|pt|ch|be|nl|info|biz|cloud|app|dev)$/.test(d));
  return safe.length === 1 && new Set(found).size === 1 ? canonicalReconciliationDomain(safe[0]) : null;
}
/** Safe projection only: raw OCR and private filesystem locators never enter a DTO. */
export function reconciliationInvoiceLines(invoice: Record<string, any>, provider: ReconciliationProvider): ReconciliationLine[] {
  const native = array(invoice.lineasDetalle), ocr = parsed(invoice.datosOcrRaw), fallback = array(ocr?.lineas);
  const detail = native.length ? native : fallback;
  const origin = native.length ? 'native' : fallback.length ? 'ocr' : 'header';
  const date = isoDate(String(invoice.date).slice(0,10));
  // Only the audited panel intake can declare a distinct service period.
  // The fiscal invoice date is retained; ordinary OCR never overrides it.
  const serviceMonth = ocr?.source === 'HUMAN_PANEL_METADATA_NOT_OCR' && ocr.currency === 'EUR' && ocr.humanVerified === true && ocr.netOnly === true
    && typeof ocr.serviceMonth === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(ocr.serviceMonth)
    ? ocr.serviceMonth : date.slice(0,7);
  const pieces = detail.length ? detail : [{descripcion:invoice.concept,importeNeto:invoice.base}];
  const amounts = pieces.map(l=>centsOrNull(l.importeNeto ?? l.netAmount ?? l.importe ?? l.amount ?? l.base));
  const base = centsOrNull(invoice.base), sum = amounts.every(a=>a!==null)?amounts.reduce((s,a)=>s+BigInt(a!),BigInt(0)).toString():null;
  const documentSafe = !invoice.copyOfId && !invoice.identityConflict && !invoice.externalDuplicate && !invoice.confirmingSupport && invoice.quality!=='COPIA' && invoice.nature==='FACTURA_RECIBIDA' && !['RECHAZADA','ANULADA','BORRADOR'].includes(invoice.state);
  const budget = base!==null && sum===base;
  const real = documentSafe && invoice.quality==='VALIDA' && ['VALIDADA','CONTABILIZADA'].includes(invoice.state);
  const invoiceHash = sourceHash(invoice);
  return pieces.map((l,index)=>{
    const reasons:string[]=[];
    if(!documentSafe)reasons.push('DOCUMENT_IDENTITY_REVIEW');
    if(!budget)reasons.push('DETAIL_BASE_MISMATCH');
    if(!real)reasons.push('DOCUMENT_NOT_VALIDATED');
    const description=String(l.descripcion??l.description??l.concepto??invoice.concept??'').slice(0,4000);
    let reference=labelled(l,['referencia','reference','referencia servicio','service reference','id servicio','service id','cuenta','account']);
    const client=labelled(l,['cliente','client','customer','cliente final','final customer']);
    if(!reference && provider==='CLOUD_101' && client && description.trim()) reference=`cloud101:${sourceHash({client:exactReconciliationText(client),description:exactReconciliationText(description)})}`;
    if(!reference && provider==='ZOOM' && client) reference=`zoom-client:${sourceHash({client:exactReconciliationText(client)})}`;
    let domain:string|null=null; const rawDomain=labelled(l,['dominio','domain']);
    try{domain=canonicalReconciliationDomain(rawDomain) ?? (provider==='GOOGLE_WORKSPACE' ? observedReconciliationDomain(description) : null);}catch{reasons.push('DOMAIN_REVIEW');}
    const signature=reference||domain?canonicalReconciliationSignature({provider,reference,domain}):null;
    const key=`factura:${invoice.id}:${detail.length?`linea:${index}`:'cabecera'}`;
    const sourceVersion=String(invoice.sourceVersion??`${invoice.qualityVersion??1}:${invoice.natureVersion??1}`);
    // Rejected documents retain audit detail but no expense. A human receipt still
    // under review is reference-only: the native estimate remains its sole budget.
    const nonAdditive = invoice.state==='RECHAZADA' || invoice.state==='PENDIENTE_REVISION' && ocr?.source==='HUMAN_PANEL_METADATA_NOT_OCR';
    return {key,provider,amountCents:amounts[index],invoiceDate:date,month:serviceMonth,invoice:{table:'facturas_recibidas',id:String(invoice.id),number:invoice.number??null,detailOrigin:origin,index:detail.length?index:null},description,reference,domain,state:real&&budget?'REAL':'PENDIENTE',nativeState:String(invoice.state),...(nonAdditive?{nonAdditive:true}:{}),reasons,sourceHash:sourceHash({invoiceHash,key,amountCents:amounts[index],sourceVersion}),sourceVersion,assignable:!nonAdditive&&documentSafe&&budget&&amounts[index]!==null,signature,assignment:null};
  });
}
export function manualGoogleLines(entry: ReconciliationHistory): ReconciliationLine[] {
  const p=entry.payload as any, input=validateReconciliationMutation(p.input);
  if(input.action!=='manual_google')throw new RentabilidadError('RECONCILIATION_HISTORY_INVALID',409);
  return input.lines.map((l,index)=>{
    const key=`manual:${entry.key}:linea:${index}`,amountCents=exactCents(l.amount),reference=l.reference,domain=l.domain;
    return {key,provider:'GOOGLE_WORKSPACE',amountCents,invoiceDate:input.invoiceDate,month:input.invoiceDate.slice(0,7),invoice:{table:'manual_google',id:entry.key,number:input.invoiceNumber,detailOrigin:'manual',index},description:l.description,reference,domain,state:'REAL',nativeState:'PANEL_DOCUMENT_CONFIRMED',reasons:['MANUAL_SEPARATE_LEDGER'],sourceHash:sourceHash({key,hash:entry.hash,amountCents}),sourceVersion:String(entry.version),assignable:true,signature:reference||domain?canonicalReconciliationSignature({provider:'GOOGLE_WORKSPACE',reference,domain}):null,assignment:null};
  });
}
export function reconciliationLatest(history: ReconciliationHistory[], kind: ReconciliationHistory['kind'], key: string) {
  return history.filter(v=>v.kind===kind&&v.key===key).sort((a,b)=>b.version-a.version)[0];
}
/** Effective dated history: a December edit never deletes November's version. */
export function effectiveReconciliationRules(history: ReconciliationHistory[], month: string): Array<ReconciliationRule & {version:number;hash:string}> {
  const by=new Map<string,ReconciliationHistory>();
  for(const v of history.filter(v=>v.kind==='rule')) {
    const p=v.payload as any;if(p.effectiveFrom>month)continue;
    const old=by.get(v.key),o=old?.payload as any;
    if(!old||p.effectiveFrom>o.effectiveFrom||p.effectiveFrom===o.effectiveFrom&&v.version>old.version)by.set(v.key,v);
  }
  return [...by.values()].filter(v=>{const p=v.payload as any;return p.active&&(!p.effectiveTo||p.effectiveTo>=month);}).map(v=>({...v.payload as unknown as ReconciliationRule,version:v.version,hash:v.hash}));
}
export function assignReconciliationLines(lines: ReconciliationLine[], history: ReconciliationHistory[], contracts: ReconciliationContract[], nativeSales?: ReconciliationNativeSale[]): ReconciliationLine[] {
  return lines.map(line=>{
    const valid=(target:ReconciliationTarget)=>target.kind==='shared'?line.provider!=='ZOOM'&&reconciliationSharedTargetValid(target,contracts,line.month):target.kind==='contract'?contracts.some(c=>c.contractCode===target.contractCode&&c.activeMonths.includes(line.month)&&!!c.clientCode.trim()):target.kind==='native_sale'?line.provider==='ZOOM'&&!!line.sale?.clientCode.trim():true;
    const direct=reconciliationLatest(history,'assignment',line.key);
    if(direct){
      const a=direct.payload as any,destination=a.month??line.month;
      const current=a.sale ? nativeSales?.find(s=>s.id===a.sale.id) ?? (nativeSales===undefined ? line.sale : null) : null;
      const saleValid=!a.sale||!!current&&!!current.clientCode.trim()&&current.id===a.sale.id&&current.number===a.sale.number&&current.month===a.sale.month&&current.clientCode===a.sale.clientCode&&(!a.sale.sourceHash||current.sourceHash===a.sale.sourceHash)&&destination===current.month;
      const targetValid=a.target.kind==='shared'?line.provider!=='ZOOM'&&!a.sale&&destination===line.month&&reconciliationSharedTargetValid(a.target,contracts,destination):a.target.kind==='contract'?contracts.some(c=>c.contractCode===a.target.contractCode&&c.activeMonths.includes(destination)&&!!c.clientCode.trim()&&(!a.sale||reconciliationSaleMatchesContract(a.sale,c))):a.target.kind==='native_sale'?line.provider==='ZOOM'&&!!a.sale&&a.target.saleId===a.sale.id:true;
      const stale=!line.assignable||a.sourceHash!==line.sourceHash||a.sourceVersion!==line.sourceVersion||a.amountCents!==line.amountCents||!targetValid||!saleValid;
      const structure=a.target.kind==='internal'||a.target.kind==='no_sale';
      return {...line,sale:stale?line.sale:a.sale?current:null,placement:!stale&&a.sale?'MANUAL_NATIVE_SALE':line.placement,state:stale||structure?line.state:'REAL',reasons:stale?line.reasons:[...line.reasons,structure?'MANUAL_STRUCTURE_ASSIGNED':'MANUAL_LINE_REAL_CONFIRMED'],month:stale?line.month:destination,assignment:{...a,lineKey:line.key,version:direct.version,hash:direct.hash,origin:'manual',stale} as ReconciliationAssignment};
    }
    if(!line.signature||!line.assignable)return line;
    // Anonymous duplicates never acquire a repeat assignment based on line ordering.
    if(lines.filter(l=>(l.originalMonth??l.month)===(line.originalMonth??line.month)&&l.signature&&sourceHash(l.signature)===sourceHash(line.signature)).length!==1)return {...line,reasons:[...line.reasons,'RULE_SIGNATURE_AMBIGUOUS']};
    const rules=effectiveReconciliationRules(history,line.month).filter(r=>sourceHash(r.signature)===sourceHash(line.signature)&&valid(r.target));
    if(rules.length!==1)return rules.length>1?{...line,reasons:[...line.reasons,'RULE_SIGNATURE_AMBIGUOUS']}:line;
    const rule=rules[0];
    let target=rule.target;
    if(line.provider==='ZOOM'&&target.kind==='contract'){const code=target.contractCode;if(!line.sale||!contracts.some(c=>c.contractCode===code&&reconciliationSaleMatchesContract(line.sale!,c)))return {...line,reasons:[...line.reasons,'RULE_NATIVE_SALE_REQUIRED']};}
    if(target.kind==='native_sale'){
      const client=rule.nativeClient,sale=line.sale;
      if(!sale||!client||!client.clientCode||client.clientCode!==sale.clientCode||!sale.clientName||exactReconciliationText(client.clientName)!==exactReconciliationText(sale.clientName))return {...line,reasons:[...line.reasons,'RULE_NATIVE_SALE_CLIENT_REQUIRED']};
      target={kind:'native_sale',saleId:sale.id};
    }
    const structure=target.kind==='internal'||target.kind==='no_sale',noNativeSale=line.provider==='ZOOM'&&structure;
    return {...line,sale:noNativeSale?null:line.sale,month:noNativeSale?line.originalMonth??line.invoiceDate.slice(0,7):line.month,state:structure?line.state:'REAL',reasons:[...line.reasons,structure?'RULE_STRUCTURE_ASSIGNED':'RULE_LINE_REAL_CONFIRMED'],assignment:{lineKey:line.key,sourceHash:line.sourceHash,sourceVersion:line.sourceVersion,amountCents:line.amountCents!,target,origin:'rule',ruleKey:rule.key,version:rule.version,hash:rule.hash}};
  });
}
export function reconciliationContractCandidates(versions: any[], sales: any[], months: string[], tariffRules: any[] = []): ReconciliationContract[] {
  const result=new Map<string,ReconciliationContract>();
  let indexedSales:Map<string,Map<any,any[]>>|undefined;
  for(const month of months){
    const last=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10),by=new Map<string,any>();
    for(const v of versions){const p=v.payload??v,code=String(p.contractCode??p.codigoContratoIsp??v.key??'');if(!code)continue;const effective=p.effectiveFrom??p.vigenteDesde??'0000-00';if(String(effective).slice(0,7)>month)continue;const old=by.get(code),op=old?.payload??old;if(!old||effective>(op.effectiveFrom??op.vigenteDesde??'0000-00')||effective===(op.effectiveFrom??op.vigenteDesde??'0000-00')&&Number(v.version??0)>Number(old.version??0))by.set(code,v);}
    for(const [code,v]of by){const p=v.payload??v,start=String(p.startDate??p.fechaAlta??p.fechaInicio??'').slice(0,10)||null,end=String(p.endDate??p.fechaBaja??p.fechaFin??'').slice(0,10)||null,state=norm(p.estadoOriginal??p.estado),active=p.active??p.activo??!['baja','inactivo','inactiva'].includes(state);if(start&&start>last||end&&end<`${month}-01`||!active&&!end)continue;
      const description=String(p.description??p.descripcion??p.descripcionSede??''),tariff=String(p.tariff??p.tarifa??''),provider=p.provider??p.proveedor??null;
      const classification=classifyContract({...p,provider,product:p.product??p.productoId,tariff,clientName:p.clientName??p.nombreCliente,description},tariffRules);
      const c=result.get(code)??{contractCode:code,clientCode:String(p.clientCode??p.codigoCliente??''),clientName:String(p.clientName??p.nombreCliente??'Cliente sin identificar'),provider,product:canonicalProduct(classification.product),tariff,description,startDate:start,endDate:end,activeMonths:[],sales:[]};
      // Build only when a candidate consumes sales; retain raw identities and defer money conversion.
      if(!indexedSales){indexedSales=new Map();sales.forEach(s=>{const code=String(s.contractCode??s.codigoContratoIsp),month=s.month??s.mesServicio??String(s.fechaFuente).slice(0,7);let byMonth=indexedSales!.get(code);if(!byMonth){byMonth=new Map();indexedSales!.set(code,byMonth);}const own=byMonth.get(month);if(own)own.push(s);else byMonth.set(month,[s]);});}
      c.activeMonths.push(month);const own=indexedSales.get(code)?.get(month)??[];if(own.length)c.sales.push({month,amountCents:own.reduce((sum,s)=>sum+BigInt(s.amountCents??s.importeBaseCentimos??moneyToCents(s.importeBaseDecimal??s.baseAmount)),BigInt(0)).toString()});result.set(code,c);
    }
  }
  return [...result.values()].sort((a,b)=>a.contractCode.localeCompare(b.contractCode));
}
/** Allocation is separate from source quality: a label never confirms a real cost. */
export function reconciliationAllocationStatus(line: ReconciliationLine, contracts: ReconciliationContract[], nativeSales?: ReconciliationNativeSale[]): NonNullable<ReconciliationLine['allocationStatus']> {
  const a=line.assignment;
  if(!a||a.stale||!line.assignable||line.amountCents===null||a.sourceHash!==line.sourceHash||a.sourceVersion!==line.sourceVersion||a.amountCents!==line.amountCents)return 'STRUCTURE_PENDING';
  if(a.target.kind==='internal'||a.target.kind==='no_sale')return 'STRUCTURE_ASSIGNED';
  if(a.target.kind==='shared')return line.provider!=='ZOOM'&&!line.sale&&reconciliationSharedTargetValid(a.target,contracts,line.month)?'CLIENT_ASSIGNED':'STRUCTURE_PENDING';
  if(a.target.kind==='contract'){
    const code=a.target.contractCode,c=contracts.find(c=>c.contractCode===code&&c.activeMonths.includes(line.month)&&!!c.clientCode.trim());
    if(!c)return 'STRUCTURE_PENDING';
    if(line.provider!=='ZOOM')return 'CLIENT_ASSIGNED';
    if(!line.sale||!reconciliationSaleMatchesContract(line.sale,c))return 'STRUCTURE_PENDING';
  }
  const sale=line.sale,current=nativeSales===undefined?sale:nativeSales.find(s=>s.id===sale?.id);
  if(line.provider!=='ZOOM'||!sale||!sale.clientCode.trim()||sale.month!==line.month||!current||current.clientCode!==sale.clientCode||current.number!==sale.number||current.month!==sale.month||sale.sourceHash&&current.sourceHash!==sale.sourceHash)return 'STRUCTURE_PENDING';
  return a.target.kind==='contract'||a.target.kind==='native_sale'&&a.target.saleId===sale.id?'CLIENT_ASSIGNED':'STRUCTURE_PENDING';
}
export function buildReconciliationResponse(q: ReconciliationQuery, rawLines: ReconciliationLine[], contracts: ReconciliationContract[], history: ReconciliationHistory[], available: boolean, nativeZoomSales: any[] = []): ReconciliationResponse {
  const months=reconciliationMonths(q),year=q.year??q.month!.slice(0,4),currentSales=nativeZoomSales.filter(s=>!s.identityConflict&&!['ANULADA','BORRADOR','RECHAZADA','CANCELADA'].includes(s.state??'')).map(s=>reconciliationNativeSaleEvidence(s)),lines=assignReconciliationLines(rawLines,history,contracts,q.provider==='ZOOM'?currentSales:undefined).filter(l=>months.includes(l.month)||months.includes(l.originalMonth??l.month)).map(l=>{const allocationStatus=reconciliationAllocationStatus(l,contracts,q.provider==='ZOOM'?currentSales:undefined);return {...l,allocationStatus,...(allocationStatus==='CLIENT_ASSIGNED'&&l.assignment?.target.kind==='shared'?{shares:splitReconciliationTarget(l.assignment.target,l.amountCents!)}:{shares:undefined})};}),alerts:ReconciliationResponse['alerts']=[];
  const add=(a:Omit<ReconciliationResponse['alerts'][number],'state'|'reason'|'version'|'hash'>)=>{const h=reconciliationLatest(history,'alert',a.key),p=h?.payload as any;alerts.push({...a,state:p?.state??'open',reason:h?.reason??null,version:h?.version??0,hash:h?.hash??null});};
  for(const l of lines){const a=l.assignment;let missingSale=false;if(l.allocationStatus==='CLIENT_ASSIGNED'&&a?.target.kind==='contract'&&!l.sale){const code=a.target.contractCode;missingSale=!contracts.some(c=>c.contractCode===code&&c.sales.some(s=>s.month===l.month));}if(l.allocationStatus==='CLIENT_ASSIGNED'&&a?.target.kind==='shared')missingSale=a.target.recipients.some(r=>!contracts.some(c=>c.contractCode===r.contractCode&&c.sales.some(s=>s.month===l.month)));if(l.allocationStatus==='STRUCTURE_PENDING'||missingSale)add({key:`cost:${l.key}`,type:'COST_WITHOUT_SALE',provider:q.provider,month:l.month,lineKey:l.key,amountCents:l.amountCents,message:a?.stale?'Estructura grupo LFGD · pendiente de asignar: la fuente o vigencia cambió; revisar asignación.':missingSale?'Coste asignado a cliente sin venta registrada este mes.':'Estructura grupo LFGD · pendiente de asignar. No se reparte a clientes ni productos.'});if(!l.assignable||l.state!=='REAL'||l.sale&&!l.assignment)add({key:`source:${l.key}`,type:'SOURCE_REVIEW',provider:q.provider,month:l.month,lineKey:l.key,amountCents:l.amountCents,message:l.reasons.join(', ')});}
  const product:Record<ReconciliationProvider,string>={ZOOM:'Zoom',CLOUD_101:'Cloud 101',ACENS:'Acens',GOOGLE_WORKSPACE:'Google Workspace'};
  for(const c of contracts)for(const sale of c.sales){if(!months.includes(sale.month))continue;const own=lines.filter(l=>!l.nonAdditive&&l.allocationStatus==='CLIENT_ASSIGNED'&&l.month===sale.month&&reconciliationLineContractCents(l,c.contractCode)!==null),cost=own.reduce((s,l)=>s+BigInt(reconciliationLineContractCents(l,c.contractCode)!),BigInt(0));if(!own.length&&c.product===product[q.provider])add({key:`sale:${q.provider}:${c.contractCode}:${sale.month}`,type:'SALE_WITHOUT_COST',provider:q.provider,month:sale.month,contractCode:c.contractCode,amountCents:sale.amountCents,message:'Venta registrada sin coste asignado; cobertura desconocida.'});if(own.length&&cost>BigInt(sale.amountCents))add({key:`price:${q.provider}:${c.contractCode}:${sale.month}`,type:'PRICE_BELOW_COST',provider:q.provider,month:sale.month,contractCode:c.contractCode,amountCents:(BigInt(sale.amountCents)-cost).toString(),message:'Venta del mes inferior al coste observado asignado al cliente. Estructura grupo LFGD queda fuera de este cálculo.'});}
  if(q.provider==='ZOOM')for(const s of nativeZoomSales){const month=String(s.date).slice(0,7);if(!months.includes(month)||s.identityConflict||['ANULADA','BORRADOR','RECHAZADA','CANCELADA'].includes(s.state??''))continue;const own=lines.filter(l=>!l.nonAdditive&&l.sale?.id===s.id&&l.allocationStatus==='CLIENT_ASSIGNED'),cost=own.reduce((sum,l)=>sum+BigInt(l.amountCents!),BigInt(0)),income=centsOrNull(s.base);if(!own.length)add({key:`native-sale:ZOOM:${s.id}`,type:'SALE_WITHOUT_COST',provider:'ZOOM',month,amountCents:income,message:`Venta nativa ${s.number}: sin coste conciliado; no duplicar con su espejo emitido.`});else if(income!==null&&cost>BigInt(income))add({key:`native-price:ZOOM:${s.id}`,type:'PRICE_BELOW_COST',provider:'ZOOM',month,amountCents:(BigInt(income)-cost).toString(),message:`Venta nativa ${s.number}: inferior al coste observado asignado al cliente; Estructura grupo LFGD queda fuera de este cálculo.`});}
  const googleCoverage=q.provider==='GOOGLE_WORKSPACE'?months.map(month=>{const own=lines.filter(l=>l.month===month),invoiceIds=[...new Set(own.map(l=>l.invoice.id))];return {month,invoiceIds,state:invoiceIds.length?'observed' as const:'missing' as const,explanation:own.some(l=>l.invoice.table==='test_context')?'Declaración de Víctor para ensayo STAGING; no es factura documental ni acredita cobertura completa.':invoiceIds.length?'Documentos observados en facturas_recibidas o carga manual separada; no acredita cobertura completa.':'No hay factura Google en facturas_recibidas ni carga manual para este mes. facturasGoogle no es una tabla/modelo de esta aplicación; importe desconocido, no cero.'};}):[];
  for(const g of googleCoverage.filter(g=>g.state==='missing'))add({key:`google-gap:${g.month}`,type:'GOOGLE_INVOICE_GAP',provider:'GOOGLE_WORKSPACE',month:g.month,amountCents:null,message:g.explanation});
  const known=lines.filter(l=>!l.nonAdditive&&l.amountCents!==null),sum=(status?:ReconciliationLine['allocationStatus'])=>known.filter(l=>!status||l.allocationStatus===status).reduce((s,l)=>s+BigInt(l.amountCents!),BigInt(0));
  const observed=sum(),assigned=sum('CLIENT_ASSIGNED'),structureAssigned=sum('STRUCTURE_ASSIGNED'),structurePending=sum('STRUCTURE_PENDING'),structure=structureAssigned+structurePending;
  if(observed!==assigned+structure)throw new RentabilidadError('RECONCILIATION_SUM_CONSERVATION');
  const ruleHeads=[...new Set(history.filter(h=>h.kind==='rule').map(h=>h.key))].map(key=>reconciliationLatest(history,'rule',key)!).map(h=>({...h.payload as unknown as ReconciliationRule,version:h.version,hash:h.hash}));
  return {schema:RECONCILIATION_SCHEMA,provider:q.provider,month:q.month??null,year,months,lines,contracts,rules:ruleHeads,alerts,history,googleCoverage,totals:{observedCents:observed.toString(),assignedCents:assigned.toString(),residualCents:structurePending.toString(),structureCents:structure.toString(),structurePendingCents:structurePending.toString(),unknownLines:lines.filter(l=>!l.nonAdditive&&l.amountCents===null).length},persistenceAvailable:available,logicalDestinations:reconciliationLogicalDestinations(lines),notes:['Conciliación separada: instalar o resolver alertas no modifica fuentes ni cifras.','Cada línea se asigna a un cliente o a Estructura grupo LFGD. Lo pendiente de asignar permanece en estructura, sin reparto a clientes ni productos.','Los totales suman sólo importes conocidos; las líneas sin importe siguen pendientes, no equivalen a coste cero.','Importes base, sin IVA. Zoom conserva mes original y casado PR18 en mes de venta, sin /12. La vista mensual incluye documento de origen o destino; no sumar vistas mensuales sin deduplicar key.','Reglas exactas por referencia/dominio, con historial y vigencia; sin coincidencias por importe, nombre difuso o posición.','Red propia incluida en candidatos: proveedor del coste no restringe el producto del contrato.']};
}
export function assertReconciliationHead(head: ReconciliationHistory | undefined, input: Pick<ReconciliationMutation,'expectedVersion'|'expectedHash'>) {
  if((head?.version??0)!==input.expectedVersion||(head?.hash??null)!==input.expectedHash)throw new RentabilidadError('RECONCILIATION_VERSION_CONFLICT',409);
}
export function reconciliationReplay(history: ReconciliationHistory[], input: ReconciliationMutation, actorId: number) {
  const old=history.find(h=>(h.payload as any).requestId===input.requestId);
  if(old&&((old.payload as any).requestHash!==sourceHash(input)||old.actorId!==actorId))throw new RentabilidadError('RECONCILIATION_IDEMPOTENCY_CONFLICT',409);
  return old;
}
/** Original weights identify removals only. All unassigned cost stays in group structure. */
export function applyReconciliationOverlay(input: ReconciliationOverlayInput): ReconciliationOverlayResult {
  const contracts=new Map<string,{contractCode:string;real:bigint;residual:bigint;pending:boolean}>(),pools:ReconciliationOverlayResult['pools']=[],seen=new Set<string>(),poolKeys=new Set<string>();
  const get=(code:string)=>{let c=contracts.get(code);if(!c){c={contractCode:code,real:BigInt(0),residual:BigInt(0),pending:false};contracts.set(code,c);}return c;};
  for(const p of input.pools){if(poolKeys.has(p.key))throw new RentabilidadError('RECONCILIATION_DUPLICATE_POOL');poolKeys.add(p.key);const total=BigInt(exactCents(p.amountCents,true)),original=p.proportional.map(c=>({key:c.contractCode,weight:BigInt(exactCents(c.amountCents,true))}));if(new Set(original.map(c=>c.key)).size!==original.length)throw new RentabilidadError('RECONCILIATION_DUPLICATE_TARGET');const absolute=(v:bigint)=>v<BigInt(0)?-v:v;const originalSum=original.reduce((s,w)=>s+w.weight,BigInt(0));if(absolute(originalSum)>absolute(total)||original.some(w=>w.weight!==BigInt(0)&&(w.weight<BigInt(0))!==(total<BigInt(0))))throw new RentabilidadError('RECONCILIATION_POOL_BUDGET');
    for(const w of original)get(w.key);
    const own=input.assignments.filter(a=>a.poolKey===p.key&&!a.stale&&a.state==='REAL');let covered=BigInt(0),internal=BigInt(0),noSale=BigInt(0);
    for(const a of own){if(a.target.kind==='native_sale')throw new RentabilidadError('RECONCILIATION_NATIVE_SALE_OVERLAY_REQUIRED');if(seen.has(a.lineKey))throw new RentabilidadError('RECONCILIATION_DUPLICATE_LINE');seen.add(a.lineKey);const amount=BigInt(exactCents(a.amountCents,true));if(amount!==BigInt(0)&&total!==BigInt(0)&&(amount<BigInt(0))!==(total<BigInt(0)))throw new RentabilidadError('RECONCILIATION_SIGN_BUDGET');covered+=amount;if(a.target.kind==='shared'){for(const share of splitReconciliationTarget(a.target,a.amountCents))get(share.contractCode).real+=BigInt(share.amountCents);}else if(a.target.kind==='contract')get(a.target.contractCode).real+=amount;else if(a.target.kind==='internal')internal+=amount;else noSale+=amount;}
    if((covered<BigInt(0)?-covered:covered)>(total<BigInt(0)?-total:total))throw new RentabilidadError('RECONCILIATION_POOL_BUDGET');const residue=total-covered;
    pools.push({key:p.key,coveredCents:covered.toString(),residualCents:residue.toString(),internalCents:internal.toString(),noSaleCents:noSale.toString(),unallocatedCents:residue.toString()});
  }
  if(input.assignments.some(a=>!poolKeys.has(a.poolKey)&&!a.stale&&a.state==='REAL'))throw new RentabilidadError('RECONCILIATION_POOL_NOT_FOUND');
  const rows=[...contracts.values()].sort((a,b)=>a.contractCode.localeCompare(b.contractCode)).map(c=>({contractCode:c.contractCode,realCents:c.real.toString(),proportionalResidualCents:c.residual.toString(),costCents:(c.real+c.residual).toString(),pending:c.pending}));
  const total=input.pools.reduce((s,p)=>s+BigInt(p.amountCents),BigInt(0)),structure=pools.reduce((s,p)=>s+BigInt(p.internalCents)+BigInt(p.noSaleCents)+BigInt(p.unallocatedCents),BigInt(0)),output=rows.reduce((s,c)=>s+BigInt(c.costCents),BigInt(0))+structure;if(total!==output)throw new RentabilidadError('RECONCILIATION_SUM_CONSERVATION');
  return {contracts:rows,pools,totalCents:total.toString(),structureCents:structure.toString(),fingerprint:sourceHash({input,rows,pools})};
}
