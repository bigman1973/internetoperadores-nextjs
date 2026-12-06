import { normalizeDraxtonExact as norm, exactMoney, sumDraxtonMoney, overlapsMonth, selectUniqueStaffToken, summarizeDraxtonCommission, draxtonCommissionPieceKey, draxtonDeclaration, type CommissionSource, type CommissionSupplier } from './draxton-comision';
import { imputeInvoices } from './engine';
import { INITIAL_COST_RULES } from './defaults';

/** Public projection: never spread the private reader result or any nested object. */
export function publicDraxtonCommissionDto(input:DraxtonCommissionPublicSource) {
  const a=input.availability;
  return {month:input.month,declaration:input.declaration,aggregates:{commissionContratada:input.aggregates.commissionContratada,actual:input.aggregates.actual,coverage:input.aggregates.coverage,additionalCost:0 as const},rows:input.rows.map(r=>({contractCode:r.contractCode,companyProvider:r.companyProvider,providerIdentity:r.providerIdentity,commissionContratada:r.commissionContratada,actual:r.actual,coverage:r.coverage,documentedPieces:r.documentedPieces,includedPieces:r.includedPieces,action:'RECLASSIFICATION_ONLY' as const,additionalCost:0 as const})),availability:{
    contractCensus:a.contractCensus,supplierCensus:a.supplierCensus,consultantContracts:a.consultantContracts,allPagesComplete:a.allPagesComplete,
    supplierProviderIdColumn:a.supplierProviderIdColumn,invoiceProviderIdColumn:a.invoiceProviderIdColumn,consultantCifPresent:a.consultantCifPresent,consultantFiscalResolved:a.consultantFiscalResolved,
    josepFiscalCandidates:a.josepFiscalCandidates,josepIdentityRelation:a.josepIdentityRelation,relatedInvoiceCensus:a.relatedInvoiceCensus,relatedMonthlyInvoiceCandidates:a.relatedMonthlyInvoiceCandidates,
    consultantMonthlyInvoiceCandidates:a.consultantMonthlyInvoiceCandidates,josepMonthlyInvoiceCandidates:a.josepMonthlyInvoiceCandidates,linkedReferences:a.linkedReferences,formalCommissionSources:a.formalCommissionSources,
    reportSnapshotPresent:a.reportSnapshotPresent,reportSnapshotVersion:a.reportSnapshotVersion,reportSnapshotKind:a.reportSnapshotKind,reportSnapshotAt:a.reportSnapshotAt,
    reportedConsultantSources:a.reportedConsultantSources,reportedJosepSources:a.reportedJosepSources,reportedProviderPieces:a.reportedProviderPieces,
  }};
}

/** Adapter must execute SELECT only; this function neither connects nor authenticates. IDs and fiscal/payroll details stay in memory. */
export type DraxtonReadQuery = (sql:string,args?:unknown[])=>Promise<any[]>;
async function census(query:DraxtonReadQuery,sql:string,args:unknown[]=[]) {
  const all:any[]=[];for(let offset=0;offset<100000;offset+=500){const page=await query(`${sql} LIMIT 500 OFFSET ${offset}`,args);all.push(...page);if(page.length<500)return all;}throw new Error('DRAXTON_CENSUS_INCOMPLETE');
}
const nullableDate=(v:any)=>v==null?null:String(v).slice(0,10);
const parse=(v:any)=>{try{return typeof v==='string'?JSON.parse(v):v;}catch{return null;}};
const tokens=(v:any)=>norm(v).split(/[^a-z]+/).filter(Boolean);
const moneyRaw=(v:any)=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?null:Number(v);
const providerName=(p:any)=>p.provider||p.proveedor||p.proveedorNombre||p.supplier||'';
const providerKey=(p:any)=>p.providerId||p.proveedorId||p.proveedorEntidadFiscalId||null;
const invoiceKey=(p:any)=>p.facturaRecibidaId||p.invoiceId||p.sourceId||String(p.source||'').match(/^factura:([^:]+)/)?.[1]||null;
const contractKey=(p:any)=>p.contratoDraxtonId||p.contractId||p.directContract||p.contratoCodigo||p.codigoContrato||null;

export type DraxtonCommissionReadContext = {stage?:string;declarationDeclared?:boolean;publicOnly?:boolean};
type DraxtonCommissionSharedSource = Awaited<ReturnType<typeof readDraxtonCommissionSharedSource>>;
type DraxtonCommissionPublicSource = Pick<DraxtonCommissionSharedSource['publicSource'],'month'|'declaration'|'aggregates'|'rows'|'availability'>;
export type PublicDraxtonCommissionDto = ReturnType<typeof publicDraxtonCommissionDto>;
type DraxtonCommissionPrivateSource = DraxtonCommissionSharedSource['publicSource'] & Awaited<ReturnType<typeof readDraxtonCommissionPrivateDetails>>;

/** Explicit opt-in: the default still includes all private diagnostics for existing consumers. */
export function readDraxtonCommissionSource(query:DraxtonReadQuery,month:string,context:DraxtonCommissionReadContext & {publicOnly:true}):Promise<PublicDraxtonCommissionDto>;
export function readDraxtonCommissionSource(query:DraxtonReadQuery,month:string,context?:DraxtonCommissionReadContext & {publicOnly?:false}):Promise<DraxtonCommissionPrivateSource>;
export function readDraxtonCommissionSource(query:DraxtonReadQuery,month:string,context:DraxtonCommissionReadContext):Promise<PublicDraxtonCommissionDto|DraxtonCommissionPrivateSource>;
export async function readDraxtonCommissionSource(query:DraxtonReadQuery,month:string,context:DraxtonCommissionReadContext={}) {
  const shared=await readDraxtonCommissionSharedSource(query,month,context);
  // No employee, assignment, payroll or guard reads/calculations may run on this path.
  if(context.publicOnly)return publicDraxtonCommissionDto(shared.publicSource);
  return {...shared.publicSource,...await readDraxtonCommissionPrivateDetails(query,month,shared)};
}

async function readDraxtonCommissionSharedSource(query:DraxtonReadQuery,month:string,context:DraxtonCommissionReadContext) {
  if(!/^2026-(0[1-9]|1[0-2])$/.test(month))throw Error('DRAXTON_MONTH_INVALID');
  const contracts=await census(query,'SELECT id,codigo_contrato AS code,titulo,tipo,estado,importe_mensual::text AS amount,coalesce(fecha_inicio_servicio,fecha_inicio)::text AS inicio,fecha_fin::text AS fin,modalidad_contrato,horas_contratadas,nivel_contratado FROM contratos_draxton ORDER BY id');
  const suppliers=await census(query,'SELECT id,contrato_cliente_id AS contract_id,codigo_contrato AS code,proveedor,cif_proveedor,estado,importe_mensual::text AS amount,coalesce(fecha_inicio_servicio,fecha_inicio)::text AS inicio,fecha_fin::text AS fin FROM contratos_proveedor_draxton ORDER BY id');
  const fiscal=await census(query,"SELECT id,razon_social AS name,nombre_comercial AS commercial,nif_cif AS fiscal FROM entidades_fiscales WHERE tipo::text='PROVEEDOR' ORDER BY id");
  const schema=await census(query,"SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[]) ORDER BY table_name,ordinal_position",[['contratos_proveedor_draxton','facturas_recibidas','entidades_fiscales']]);
  const versions=await census(query,"SELECT kind,stable_key,contrato_draxton_id AS contract_id,contrato_proveedor_draxton_id AS supplier_id,payload FROM (SELECT DISTINCT ON(kind,stable_key) kind,stable_key,contrato_draxton_id,contrato_proveedor_draxton_id,payload FROM rentabilidad_versiones ORDER BY kind,stable_key,version DESC) latest WHERE kind=ANY($1::text[]) ORDER BY kind,stable_key",[['cost','externalCost','reference','costRule']]);
  const consultant=suppliers.filter(p=>norm(p.proveedor)==='empresa consultora');
  const josepFiscal=fiscal.filter(e=>tokens(e.name).includes('josep')&&tokens(e.name).includes('verdura'));
  const resolveFiscal=(p:any)=>{
    const byCif=p.cif_proveedor?fiscal.filter(e=>e.fiscal&&norm(e.fiscal)===norm(p.cif_proveedor)):[];
    const byName=fiscal.filter(e=>norm(e.name)===norm(p.proveedor)||e.commercial&&norm(e.commercial)===norm(p.proveedor));
    const hits=byCif.length?byCif:byName;return hits.length===1?{entity:hits[0],basis:byCif.length?'EXACT_FISCAL':'EXACT_NAME'}:null;
  };
  const providerLabels=new Set(suppliers.map(p=>norm(p.proveedor)));josepFiscal.forEach(e=>{providerLabels.add(norm(e.name));if(e.commercial)providerLabels.add(norm(e.commercial));});
  const invoiceCensus=await census(query,"SELECT id,proveedor,cif,to_char(fecha,'YYYY-MM') AS month FROM facturas_recibidas WHERE fecha >= $1::date ORDER BY id",['2025-01-01']);
  const relatedInvoices=invoiceCensus.filter(i=>providerLabels.has(norm(i.proveedor))||suppliers.some(p=>p.cif_proveedor&&i.cif&&norm(p.cif_proveedor)===norm(i.cif))||josepFiscal.some(e=>e.fiscal&&i.cif&&norm(e.fiscal)===norm(i.cif))||tokens(i.proveedor).includes('josep')&&tokens(i.proveedor).includes('verdura'));
  const invoiceIds=relatedInvoices.map(i=>i.id);
  // Only invoice accounting/contract fields; not OCR payload, contacts, accounts or document locations.
  const invoices=invoiceIds.length?await census(query,"SELECT id,proveedor,cif,num_factura AS \"numFactura\",fecha::text AS fecha,base,concepto,lineas_detalle AS \"lineasDetalle\",estado::text AS estado,calidad::text AS calidad,copia_de_id,naturaleza_documento::text AS naturaleza,conflicto_identidad,CASE WHEN position('3. Confirming Draxton 2026' in coalesce(carpeta_origen,'')||coalesce(archivo_onedrive,'')||coalesce(onedrive_ruta_actual,''))>0 OR EXISTS(SELECT 1 FROM historial_ubicaciones_facturas_recibidas h WHERE h.factura_id=fr.id AND position('3. Confirming Draxton 2026' in coalesce(h.anterior::text,'')||coalesce(h.actual::text,''))>0 LIMIT 1) THEN true ELSE false END AS confirming FROM facturas_recibidas fr WHERE id=ANY($1::text[]) ORDER BY id",[invoiceIds]):[];
  const economic=invoices.filter(i=>i.estado!=='RECHAZADA'&&i.calidad==='VALIDA'&&!i.copia_de_id&&i.naturaleza==='FACTURA_RECIBIDA'&&!i.conflicto_identidad&&!i.confirming);
  const rules=versions.filter(v=>v.kind==='costRule').map(v=>({...v.payload,key:v.stable_key}));const keys=new Set(rules.map(r=>r.key));
  const allRules=[...rules,...INITIAL_COST_RULES.filter((r:any)=>!keys.has(r.key))];
  const bill=imputeInvoices(economic,allRules);
  const contractIdOf=(value:any)=>{if(!value)return null;const hits=contracts.filter(c=>c.id===value||c.code===value);return hits.length===1?hits[0].id:null;};
  const supplierIdOf=(value:any)=>suppliers.some(p=>p.id===value)?value:null;
  const consultantFiscal=new Set(consultant.map(p=>resolveFiscal(p)?.entity.id).filter(Boolean));
  const matchedProvider=(p:any)=>consultantFiscal.has(providerKey(p));
  const sources:CommissionSource[]=[];
  const snaps=await query("SELECT version,created_at,kind,(SELECT jsonb_agg(jsonb_build_object('contractCode',r->'contractCode','ggccId',r->'ggccId','product',r->'product','cost',r->'cost','estimatedCost',r->'estimatedCost','personalPending',r->'personalPending','costSources',r->'costSources')) FROM jsonb_array_elements(coalesce(s.payload->'contracts','[]'::jsonb)) r WHERE r->>'ggccId'=ANY($2::text[])) AS contracts,(SELECT jsonb_agg(jsonb_build_object('product',r->'product','sources',r->'sources','cost',r->'cost','estimatedCost',r->'estimatedCost')) FROM jsonb_array_elements(coalesce(s.payload->'products','[]'::jsonb)) r WHERE r->>'product'=ANY($3::text[])) AS products FROM rentabilidad_snapshots s WHERE month=$1 ORDER BY CASE WHEN kind='PROYECCION' THEN 0 ELSE 1 END,version DESC LIMIT 1",[month,contracts.map(c=>c.id),['Servicios IT','Draxton telecomunicaciones']]);
  const snapshot=snaps[0];const snapSources=(snapshot?.products||[]).flatMap((p:any)=>(p.sources||[]).map((s:any)=>({...s,product:p.product})));
  const effectiveContract=(cid:string|null,sid:string|null)=>cid||suppliers.find(p=>p.id===sid)?.contract_id||null;
  const reportPiece=(s:any,cid:string|null)=>{
    const locators=[s.source,s.key,s.sourceKey].filter((v:any)=>typeof v==='string'&&v.startsWith('factura:'));
    const locator=locators[0];if(locators.some((v:any)=>v!==locator))return null;
    const iid=s.sourceId||s.invoiceId||locator?.match(/^factura:([^:]+):linea:\d+$/)?.[1]||null;
    return s.status==='REAL'?draxtonCommissionPieceKey(iid,locator,month,cid,s.lineIndex):null;
  };
  const includedExactlyOnce=(pieceKey:string|null,cid:string|null)=>{
    if(!snapshot||!pieceKey)return false;
    const productCount=snapSources.filter((s:any)=>reportPiece(s,cid)===pieceKey).length;
    const contractCount=(snapshot.contracts||[]).flatMap((c:any)=>(c.costSources||[]).map((s:any)=>({s,cid:contractIdOf(c.ggccId||c.contractCode)}))).filter(({s,cid:rowCid}:any)=>reportPiece(s,rowCid)===pieceKey).length;
    // Products and contracts are two views of one cost, not two economic pieces.
    return productCount<=1&&contractCount<=1&&(productCount===1||contractCount===1);
  };
  for(const v of versions){if(!['cost','externalCost'].includes(v.kind))continue;const p=v.payload;const m=p.month||p.mes;if(m!==month)continue;
    const iid=invoiceKey(p),validInvoice=iid&&economic.some(i=>i.id===iid);const sid=supplierIdOf(v.supplier_id||p.contratoProveedorDraxtonId||p.supplierContractId);
    const cid=contractIdOf(v.contract_id||contractKey(p)),pieceKey=draxtonCommissionPieceKey(validInvoice?iid:null,p.source,month,effectiveContract(cid,sid),p.lineIndex);
    if(sid||cid)sources.push({sourceKey:typeof p.source==='string'&&p.source.startsWith('factura:')?p.source:`version:${v.kind}:${v.stable_key}`,pieceKey,supplierId:sid,contractId:cid,invoiceId:validInvoice?iid:null,providerId:providerKey(p),providerFiscalVerified:matchedProvider(p),amount:p.amount??p.importe??p.baseAmount,status:p.status||p.estado||'PENDING',month,includedInReport:includedExactlyOnce(pieceKey,effectiveContract(cid,sid))});
  }
  for(const cost of bill.costs.filter(c=>c.month===month)){
    const invoice=economic.find(i=>i.id===cost.sourceId),line=(parse(invoice?.lineasDetalle)||[])[Number(String(cost.source).split(':').at(-1))]||{};
    const sid=supplierIdOf(line.supplierContractId||line.contratoProveedorDraxtonId),cid=contractIdOf(contractKey(line)||cost.directContract);
    const fiscalMatch=consultant.some(p=>p.cif_proveedor&&invoice?.cif&&norm(p.cif_proveedor)===norm(invoice.cif));
    const pieceKey=draxtonCommissionPieceKey(cost.sourceId,cost.source,month,effectiveContract(cid,sid));
    if(sid||cid)sources.push({sourceKey:cost.source,pieceKey,supplierId:sid,contractId:cid,invoiceId:cost.sourceId,providerFiscalVerified:fiscalMatch,amount:cost.amount,status:cost.status,month,includedInReport:includedExactlyOnce(pieceKey,effectiveContract(cid,sid))});
  }
  const prepared:CommissionSupplier[]=suppliers.map(p=>{const c=contracts.find(c=>c.id===p.contract_id),f=resolveFiscal(p);return {id:p.id,contractId:p.contract_id,contractCode:c?.code||null,provider:p.proveedor,fiscalName:f?.entity.name||null,identityVerified:!!f,amount:p.amount,active:p.estado==='Activo',start:nullableDate(p.inicio),end:nullableDate(p.fin),clientActive:c?.estado==='Activo',clientStart:nullableDate(c?.inicio),clientEnd:nullableDate(c?.fin)};});
  const summary=summarizeDraxtonCommission(month,prepared,sources);
  const refs=versions.filter(v=>v.kind==='reference'&&(v.supplier_id||v.contract_id||providerLabels.has(norm(providerName(v.payload)))||josepFiscal.some(e=>norm(e.name)===norm(providerName(v.payload)))));
  const publicSource={...summary,declaration:draxtonDeclaration(context.stage,context.declarationDeclared),availability:{contractCensus:contracts.length,supplierCensus:suppliers.length,consultantContracts:consultant.length,allPagesComplete:true,supplierProviderIdColumn:schema.some(s=>s.table_name==='contratos_proveedor_draxton'&&/^(provider_id|proveedor_id|entidad_fiscal_id)$/.test(s.column_name)),invoiceProviderIdColumn:schema.some(s=>s.table_name==='facturas_recibidas'&&/^(provider_id|proveedor_id|entidad_fiscal_id)$/.test(s.column_name)),consultantCifPresent:consultant.filter(p=>!!p.cif_proveedor).length,consultantFiscalResolved:consultant.filter(p=>resolveFiscal(p)).length,josepFiscalCandidates:josepFiscal.length,josepIdentityRelation:'unknown',relatedInvoiceCensus:relatedInvoices.length,relatedMonthlyInvoiceCandidates:relatedInvoices.filter(i=>i.month===month).length,consultantMonthlyInvoiceCandidates:relatedInvoices.filter(i=>i.month===month&&norm(i.proveedor)==='empresa consultora').length,josepMonthlyInvoiceCandidates:relatedInvoices.filter(i=>i.month===month&&tokens(i.proveedor).includes('josep')&&tokens(i.proveedor).includes('verdura')).length,linkedReferences:refs.length,formalCommissionSources:sources.length,reportSnapshotPresent:!!snapshot,reportSnapshotVersion:snapshot?.version??null,reportSnapshotKind:snapshot?.kind??null,reportSnapshotAt:snapshot?.created_at?new Date(snapshot.created_at).toISOString():null,reportedConsultantSources:snapSources.filter((s:any)=>norm(s.provider)==='empresa consultora').length,reportedJosepSources:snapSources.filter((s:any)=>tokens(s.provider).includes('josep')&&tokens(s.provider).includes('verdura')).length,reportedProviderPieces:snapSources.filter((s:any)=>providerLabels.has(norm(s.provider))).length}};
  return {publicSource,contracts,suppliers,prepared,sources};
}

async function readDraxtonCommissionPrivateDetails(query:DraxtonReadQuery,month:string,{contracts,suppliers,prepared,sources}:DraxtonCommissionSharedSource) {
  const staff=await census(query,'SELECT id,nombre_completo AS name,categoria,estado::text AS state,coste_hora_actual AS hourly FROM empleados ORDER BY id');
  const assignments=await census(query,'SELECT id,contrato_draxton_id AS contract_id,empleado_id AS employee_id,porcentaje_dedicacion AS percentage,nivel_tecnico AS level,rol,activo,fecha_inicio::text AS inicio,fecha_fin::text AS fin FROM personal_contratos_draxton WHERE contrato_draxton_id=ANY($1::text[]) ORDER BY id',[contracts.map(c=>c.id)]);
  const assignedIds=[...new Set(assignments.map(a=>a.employee_id))];
  const payroll=assignedIds.length?await census(query,'SELECT empleado_id AS employee_id,mes,anio,coste_total_empresa AS company,gastos_desplazamiento AS travel FROM nominas WHERE empleado_id=ANY($1::text[]) AND anio=2026 ORDER BY empleado_id,mes DESC',[assignedIds]):[];
  const moduleCost=(id:string)=>{const n=payroll.filter(n=>n.employee_id===id).slice(0,6);if(n.length)return n.reduce((s,n)=>s+(Number(n.company)||0)-(Number(n.travel)||0),0)/n.length;const e=staff.find(e=>e.id===id);return e?.hourly?Number(e.hourly)*143.33:null;};
  const inputTokens=['alejandro','david','gonzalo','pol'];const resolved=inputTokens.map(token=>({token,...selectUniqueStaffToken(staff,token)}));
  const polContracts=contracts.filter(c=>tokens(c.titulo).includes('pol')),gonzaloContracts=contracts.filter(c=>tokens(c.titulo).includes('gonzalo'));
  const personalByContract=contracts.map(c=>{
    const aa=assignments.filter(a=>a.contract_id===c.id&&a.activo);
    const monthly=aa.filter(a=>overlapsMonth(nullableDate(a.inicio),nullableDate(a.fin),month)!==false);
    const values=aa.map(a=>{const cost=moduleCost(a.employee_id);return cost===null?null:cost*Number(a.percentage)/100;});
    const technical=aa.filter(a=>a.level!==null&&Number(a.percentage)>0);
    const n1=aa.filter(a=>a.level===1||norm(a.rol)==='tecnico nivel 1');
    const monthPayroll=monthly.map(a=>payroll.filter(n=>n.employee_id===a.employee_id&&n.mes===Number(month.slice(5,7))));
    const exactValid=monthly.length>0&&monthPayroll.every(ns=>ns.length===1&&moneyRaw(ns[0].company)!==null&&moneyRaw(ns[0].travel)!==null)&&monthly.every(a=>a.inicio&&a.inicio<=month+'-01'&&(!a.fin||a.fin>=new Date(Date.UTC(2026,Number(month.slice(5,7)),0)).toISOString().slice(0,10)));
    const actual=exactValid?sumDraxtonMoney(monthly.map((a,i)=>(Number(monthPayroll[i][0].company)-Number(monthPayroll[i][0].travel))*Number(a.percentage)/100)):null;
    const moduleTotal=values.some(v=>v===null)?null:values.reduce<number>((s,v)=>s+v!,0);
    return {contractCode:c.code,type:c.tipo,contractedIncome:exactMoney(c.amount),activeAssignments:aa.length,technicalAssignments:technical.length,N1Assignments:n1.length,unknownTechnicalLevel:aa.filter(a=>a.level===null&&Number(a.percentage)>0).length,zeroAssignments:aa.filter(a=>Number(a.percentage)===0).length,assignmentInputs:resolved.map((r,index)=>({input:index+1,identityUnique:!!r.row,assignments:r.row?aa.filter(a=>a.employee_id===r.row!.id).map(a=>({percentage:Number(a.percentage),level:a.level,start:nullableDate(a.inicio),end:nullableDate(a.fin)})):[]})),modulePersonalEstimate:exactMoney(moduleTotal),actualMonthlyPersonal:actual,monthlyPayrollPresent:monthPayroll.filter(ns=>ns.length===1).length,monthlyAssignments:monthly.length,hoursContracted:c.horas_contratadas,hoursBasisInModule:128.67,hoursConsumptionModule:c.horas_contratadas?aa.reduce((s,a)=>s+128.67*Number(a.percentage)/100*((a.level||1)/(c.nivel_contratado||1)),0):null,moduleProviderContracted:sumDraxtonMoney(suppliers.filter(p=>p.contract_id===c.id&&p.estado==='Activo').map(p=>p.amount))};
  });
  const guards=await census(query,"SELECT g.contrato_id AS contract_id,count(a.id)::int AS weeks,count(a.importe_semana)::int AS amounts,sum(a.importe_semana)::text AS stored FROM guardia_config g LEFT JOIN guardia_asignaciones a ON a.config_id=g.id AND a.semana_inicio >= $1::date AND a.semana_inicio <= $2::date GROUP BY g.contrato_id ORDER BY g.contrato_id",['2026-01-01','2026-12-31']);
  const at=new Date(),weeksElapsed=Math.ceil((at.getTime()-new Date(at.getFullYear(),0,1).getTime())/(7*24*60*60*1000));
  const guardEstimate=guards.length?guards.reduce((sum,g)=>sum+((Number(g.stored)||0)+Math.max(0,weeksElapsed-g.weeks)*200)/(at.getMonth()+1),0):null;
  const moduleIncome=sumDraxtonMoney(contracts.filter(c=>c.estado==='Activo').map(c=>c.amount));
  const moduleProviders=sumDraxtonMoney(suppliers.filter(p=>p.estado==='Activo'&&contracts.some(c=>c.id===p.contract_id&&c.estado==='Activo')).map(p=>p.amount));
  const moduleValues=assignments.filter(a=>a.activo).map(a=>{const cost=moduleCost(a.employee_id);return cost===null?null:cost*Number(a.percentage)/100;});
  const modulePersonalRaw=moduleValues.some(v=>v===null)?null:moduleValues.reduce<number>((sum,v)=>sum+v!,0);
  const modulePersonal=exactMoney(modulePersonalRaw);
  const moduleCostTotal=moduleProviders!==null&&modulePersonalRaw!==null&&guardEstimate!==null?exactMoney(moduleProviders+modulePersonalRaw+guardEstimate):null;
  const pol=polContracts.length===1?personalByContract.find(p=>p.contractCode===polContracts[0].code):null;
  const polCost=pol&&pol.moduleProviderContracted!==null&&pol.modulePersonalEstimate!==null?exactMoney(pol.moduleProviderContracted+pol.modulePersonalEstimate):null;
  const n1Rows=gonzaloContracts.length===1?assignments.filter(a=>a.contract_id===gonzaloContracts[0].id&&a.activo&&(a.level===1||norm(a.rol)==='tecnico nivel 1')):[];
  const n1Valid=n1Rows.length>0&&new Set(n1Rows.map(a=>a.employee_id)).size===n1Rows.length&&n1Rows.every(a=>Number(a.percentage)>0&&Number(a.percentage)<=100&&moduleCost(a.employee_id)!==null);
  const n1FullTime=n1Valid?exactMoney(n1Rows.reduce((s,a)=>s+moduleCost(a.employee_id)!*Number(a.percentage),0)/n1Rows.reduce((s,a)=>s+Number(a.percentage),0)):null;
  const proposedPolCost=polCost!==null&&n1FullTime!==null?exactMoney(polCost+n1FullTime):null;
  const proposedGroupMargin=moduleIncome!==null&&moduleCostTotal!==null&&n1FullTime!==null?exactMoney(moduleIncome-moduleCostTotal-n1FullTime):null;
  return {supplierCoverage:prepared.map(p=>({contractCode:p.contractCode,companyProvider:p.fiscalName||p.provider,identity:p.identityVerified?'VERIFIED':'unknown',contracted:exactMoney(p.amount),vigent:overlapsMonth(p.start,p.end,month),formalSources:sources.filter(s=>s.supplierId===p.id).length})),personalByContract,Polcoverage:{contractCode:pol?.contractCode??null,uniqueContract:polContracts.length===1,gonzaloContractCode:gonzaloContracts.length===1?gonzaloContracts[0].code:null,inputs:resolved.map((r,i)=>({input:i+1,candidates:r.candidates,unique:!!r.row})),technicalVacancy:pol?pol.N1Assignments===0:null,vacancyLevel:'N1',N2N3SupportPresent:pol?pol.technicalAssignments>0:null,actualMonthlyPersonal:pol?.actualMonthlyPersonal??null,N1FullTimeCost:n1FullTime,N1CostSource:n1Valid?'ESTIMADO_GONZALO_EXACT_ROLE_TECNICO_NIVEL_1_WEIGHTED_MODULE_RATE_100':'unknown',N1ExplicitNumericLevel:n1Rows.length>0&&n1Rows.every(a=>a.level===1),N1RoleCandidates:n1Rows.length,proposedPolCost,proposedPolMargin:pol?.contractedIncome&&proposedPolCost!==null?exactMoney(pol.contractedIncome-proposedPolCost):null,proposedPolMarginPct:pol?.contractedIncome&&proposedPolCost!==null?100*(pol.contractedIncome-proposedPolCost)/pol.contractedIncome:null,proposedGroupMargin,proposedGroupMarginPct:moduleIncome&&proposedGroupMargin!==null?100*proposedGroupMargin/moduleIncome:null},moduleForecast:{basis:'CURRENT_ACTIVE_ASSIGNMENTS_MEAN_LAST_6_PAYROLLS_2026_LESS_TRAVEL_OR_HOURLY_FALLBACK',guardBasis:'CURRENT_DATE_YEAR_WEEKS_MINUS_ALL_ASSIGNED_WEEKS_PLUS_200_PER_GAP_DIVIDED_ELAPSED_MONTHS',at:at.toISOString(),income:moduleIncome,providersContracted:moduleProviders,personalEstimated:modulePersonal,guardsEstimated:exactMoney(guardEstimate),totalCostEstimated:moduleCostTotal,marginEstimated:moduleIncome!==null&&moduleCostTotal!==null?exactMoney(moduleIncome-moduleCostTotal):null,marginPctEstimated:moduleIncome&&moduleCostTotal!==null?100*(moduleIncome-moduleCostTotal)/moduleIncome:null,polCostEstimated:polCost,polMarginPctEstimated:pol?.contractedIncome&&polCost!==null?100*(pol.contractedIncome-polCost)/pol.contractedIncome:null,guardWeeks:guards.reduce((s,g)=>s+g.weeks,0),guardStoredAggregate:sumDraxtonMoney(guards.map(g=>g.stored)),forecastNotReal:true},businessWrites:0,additionalCost:0,individualPayrollsReturned:false};
}

/** Private result: API must use publicDraxtonCommissionDto; reader verifies a living SUPER_ADMIN and staging. */
export async function readDraxtonCommission(month:string,actorId:number) {
  const {assertRentabilidadConfiguration}=await import('./store');assertRentabilidadConfiguration();
  if(process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_GIT_COMMIT_REF!=='staging')throw Error('RENTABILIDAD_STAGING_REQUIRED');
  if(!Number.isSafeInteger(actorId)||actorId<=0)throw Error('RENTABILIDAD_SUPERADMIN_REQUIRED');
  const {Prisma}=await import('@prisma/client');const {prisma}=await import('../prisma');
  return prisma.$transaction(async tx=>{
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    const query:DraxtonReadQuery=async(sql,args=[])=>{if(!/^SELECT\b/i.test(sql)||!/\bLIMIT\b/i.test(sql)||/;|\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY|CALL)\b/i.test(sql))throw Error('DRAXTON_SELECT_ONLY');return tx.$queryRawUnsafe(sql,...args);};
    const identity=await query("SELECT current_database() AS db,current_user AS usuario,current_setting('transaction_read_only') AS readonly LIMIT 1");
    if(identity.length!==1||identity[0].db!=='io_staging_finanzas'||identity[0].usuario!=='io_staging_finanzas'||identity[0].readonly!=='on')throw Error('RENTABILIDAD_STAGING_REQUIRED');
    const actor=await query("SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1",[actorId]);
    if(actor.length!==1)throw Error('RENTABILIDAD_SUPERADMIN_REQUIRED');
    return readDraxtonCommissionSource(query,month,{stage:'staging',declarationDeclared:true});
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:90000,maxWait:10000});
}
