import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { actorSchema, monthSchema, sourceHash, RentabilidadError, moneyToCents } from './types';
import { businessBlocksStageConfigured } from './bloques-reader';
import { canonicalRedTariff, canonicalRedComponentesConfig, defaultRedComponentesConfig, effectiveRedComponentesConfig, applyRedComponentesToReport, redComponent, redComponentesTariff } from './red-componentes';
import { redComponentesProductionConfigured } from './red-componentes-production';

type Query = (sql:string,args?:unknown[])=>Promise<any[]>;
export const RED_COMPONENTES_KEY='network-components:config:v1';
const POLICY='RED_COMPONENTES_PR22_V1';
export function assertRedComponentesRuntime(env:Record<string,string|undefined>=process.env) {
  if(redComponentesProductionConfigured(env))return;
  if(!businessBlocksStageConfigured(env)||env.RENTABILIDAD_ENABLED!=='1') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED',404);
}
export async function readRedComponentesVersions(q:Query):Promise<any[]> {
  const result:any[]=[];
  for(let offset=0;offset<100000;offset+=100) {
    const rows=await q(`SELECT id,version,source_hash AS hash,payload,actor_id AS "actorId",created_at AS "createdAt" FROM rentabilidad_versiones WHERE kind='reference' AND stable_key=$1 ORDER BY version DESC LIMIT 100 OFFSET ${offset}`,[RED_COMPONENTES_KEY]);
    for(const row of rows) {
      if(row.payload?.policy!==POLICY||sourceHash(row.payload)!==row.hash||row.payload.actorId!==row.actorId)throw new RentabilidadError('RED_COMPONENTES_HISTORY_INVALID',409);
      result.push({...row,payload:{...row.payload,config:canonicalRedComponentesConfig(row.payload.config)}});
    }
    if(rows.length<100)return result;
  }
  throw new RentabilidadError('RED_COMPONENTES_HISTORY_INCOMPLETE',409);
}
export const networkReferences=(versions:any[])=>versions.map(v=>({...v.payload,kind:'network_components_config',key:RED_COMPONENTES_KEY,version:v.version}));
export async function readRedComponentesProjection(q:Query,report:any) {
  if(report?.mode==='contratado')return report;
  const versions=await readRedComponentesVersions(q);
  const config=effectiveRedComponentesConfig(networkReferences(versions),String(report.period));
  return applyRedComponentesToReport(report,config);
}
async function transaction<T>(actorId:number,write:boolean,operation:(q:Query,tx:any)=>Promise<T>):Promise<T> {
  assertRedComponentesRuntime();actorSchema.parse(actorId);
  if(write&&process.env.FINANCE_DEPLOYMENT_READ_ONLY==='1')throw new RentabilidadError('RENTABILIDAD_READ_ONLY',403);
  const {prisma}=await import('../prisma');
  return prisma.$transaction(async tx=>{
    if(!write)await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const q:Query=(sql,args=[])=>tx.$queryRawUnsafe(sql,...args);
    const identity=await q("SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro LIMIT 1");
    if(identity.length!==1||identity[0].db!=='io_staging_finanzas'||identity[0].usr!=='io_staging_finanzas'||identity[0].ro!==(write?'off':'on'))throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED',404);
    const actors=await q(`SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1${write?' FOR SHARE':''}`,[actorId]);
    if(actors.length!==1)throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
    if(write)await q("SELECT pg_advisory_xact_lock(hashtextextended('rentabilidad:writer:v1',0))::text AS locked LIMIT 1");
    return operation(q,tx);
  },{isolationLevel:write?'Serializable':'RepeatableRead',timeout:60000,maxWait:15000});
}
const cents=(value:unknown)=>value===null||value===undefined?null:moneyToCents(value);
const add=(values:(string|null)[])=>values.some(v=>v===null)?null:values.reduce((s,v)=>s+BigInt(v!),BigInt(0)).toString();
/** Closed public aggregate. Contract identities, payroll and raw supplier OCR never enter this DTO. */
export function redComponentesSimulation(report:any,config:any) {
  const projected=applyRedComponentesToReport(report,config);
  const original=(report.contracts??(report.clients??[]).flatMap((c:any)=>c.contracts??[])).filter((c:any)=>c.product==='Red propia');
  const contracts=(projected.contracts??(projected.clients??[]).flatMap((c:any)=>c.contracts??[])).filter((c:any)=>c.product==='Red propia');
  const product=projected.products?.find((p:any)=>p.product==='Red propia');
  const keys=['TEMPLUS','XOC','COGENT','RIPE'];
  const sources=(product?.sources??[]).filter((s:any)=>redComponent(s));
  const tariffKey=(value:unknown)=>redComponentesTariff(config,value)?.tariff??canonicalRedTariff(value??'Sin tarifa');
  const componentRows=keys.map(component=>{
    const relevant=sources.filter((s:any)=>redComponent(s)===component);
    const assigned=(product?.redComponentes?.sourceParts??[]).filter((s:any)=>s.component===component);
    const costCents=add(relevant.map((s:any)=>cents(s.amount)))??'0';
    const allocatedCents=add(assigned.map((s:any)=>cents(s.allocated)))??'0';
    return {component,costCents,allocatedCents,unallocatedCents:(BigInt(costCents)-BigInt(allocatedCents)).toString(),realCents:add(relevant.filter((s:any)=>s.status==='REAL').map((s:any)=>cents(s.amount)))??'0',estimatedCents:add(relevant.filter((s:any)=>s.status!=='REAL').map((s:any)=>cents(s.amount)))??'0',observed:relevant.length>0};
  });
  const tariffs=[...new Set<string>([...config.rows.map((r:any)=>tariffKey(r.tariff)),...contracts.map((c:any)=>tariffKey(c.tariff))])].map(tariff=>{
    const rows=contracts.filter((c:any)=>tariffKey(c.tariff)===tariff);
    const old=original.filter((c:any)=>tariffKey(c.tariff)===tariff);
    const incomeCents=add(rows.map((r:any)=>cents(r.rawIncome??r.income)))??'0';
    const costCents=add(rows.map((r:any)=>{const a=cents(r.rawCost??r.cost),b=cents(r.rawEstimatedCost??r.estimatedCost);return a===null||b===null?null:(BigInt(a)+BigInt(b)).toString();}));
    const beforeCostCents=add(old.map((r:any)=>{const a=cents(r.rawCost??r.cost),b=cents(r.rawEstimatedCost??r.estimatedCost);return a===null||b===null?null:(BigInt(a)+BigInt(b)).toString();}));
    const components=Object.fromEntries(keys.map(k=>[k,add(rows.flatMap((r:any)=>r.costSources??[]).filter((s:any)=>(s.component??redComponent(s))===k).map((s:any)=>cents(s.amount)))??'0']));
    return {tariff,contracts:rows.length,incomeCents,costCents,marginCents:costCents===null?null:(BigInt(incomeCents)-BigInt(costCents)).toString(),beforeCostCents,deltaCostCents:costCents===null||beforeCostCents===null?null:(BigInt(costCents)-BigInt(beforeCostCents)).toString(),components};
  });
  const costCents=add(componentRows.map(r=>r.costCents))!,allocatedCents=add(componentRows.map(r=>r.allocatedCents))!,unallocatedCents=(BigInt(costCents)-BigInt(allocatedCents)).toString();
  const incomeCents=cents(product?.rawIncome??product?.income);
  return {tariffs,components:componentRows,totals:{incomeCents,costCents,allocatedCents,unallocatedCents,marginCents:incomeCents===null?null:(BigInt(incomeCents)-BigInt(costCents)).toString()},notes:['Simulación sobre la foto mensual guardada; ventas y costes de proveedor se conservan.','Repartido incluye todos los contratos con tarifa de la matriz, también los de otra clasificación de producto. La tabla por tarifa solo muestra el ingreso y coste de Red propia. DECT se traslada a Comunicaciones unificadas por decisión de Víctor, con ajuste entre productos y total global intacto.','REAL y ESTIMADO se mantienen separados. Sin factura acreditada, la referencia no se convierte en coste real.','Consumo desconocido o circuito ambiguo queda sin repartir. REVISAR no traslada servicios a Cloud 101.'],sourceHash:sourceHash({period:report.period,products:report.products,contracts:original,config})};
}
async function sourceBasis(q:Query,month:string) {
  const photos=await q("SELECT id,version,source_hash AS hash,jsonb_build_object('period',month,'mode','real','products',payload->'products','contracts',payload->'contracts','clients',payload->'clients') AS report FROM rentabilidad_snapshots WHERE month=$1 AND kind IN ('PROYECCION','CIERRE') ORDER BY (kind='PROYECCION') DESC,version DESC,id DESC LIMIT 1",[month]);
  if(photos.length!==1)throw new RentabilidadError('RED_COMPONENTES_SNAPSHOT_PENDING',409);
  // Pin all native source changes under the same snapshot; the existing trigger covers invoice, contract and cache dependencies.
  const revisions=await q('SELECT DISTINCT ON (r.graph) r.graph,r.revision::text AS revision FROM rentabilidad_get_revisions r ORDER BY r.graph,r.revision DESC LIMIT 100');
  return {photo:photos[0],revisions};
}
export function signRedComponentesToken(commitment:unknown,secret=process.env.NEXTAUTH_SECRET) {
  if(!secret||secret.length<32)throw new RentabilidadError('RED_COMPONENTES_TOKEN_UNAVAILABLE',503);
  return createHmac('sha256',secret).update(sourceHash({policy:POLICY,commitment})).digest('hex');
}
export function redComponentesRequestHash(month:string,config:any,actorId:number) {return sourceHash({month,config:canonicalRedComponentesConfig(config),actorId});}
export function findRedComponentesReplay(versions:any[],simulationToken:string,requestHash:string) {
  const replay=versions.find(v=>v.payload.simulationToken===simulationToken);
  if(replay&&replay.payload.requestHash!==requestHash)throw new RentabilidadError('RED_COMPONENTES_TOKEN_CONFLICT',409);
  return replay??null;
}
async function prepare(q:Query,month:string,config:any,actorId:number,versions:any[]) {
  if(config.effectiveFrom>month)throw new RentabilidadError('RED_COMPONENTES_EFFECTIVE_AFTER_MONTH',400);
  const {photo,revisions}=await sourceBasis(q,month);
  const commitment={month,config,actorId,photo:{id:photo.id,version:photo.version,hash:photo.hash},revisions,heads:versions.map(v=>({version:v.version,hash:v.hash}))};
  return {simulationToken:signRedComponentesToken(commitment),simulation:redComponentesSimulation(photo.report,config)};
}
export async function getRedComponentesConfig(month:string,actorId:number) {
  if(redComponentesProductionConfigured())return (await import('./red-componentes-production')).getProductionRedComponentesConfig(month,actorId);
  monthSchema.parse(month);
  return transaction(actorId,false,async q=>{
    const versions=await readRedComponentesVersions(q),currentConfig=effectiveRedComponentesConfig(networkReferences(versions),month)??defaultRedComponentesConfig('2026-01');
    const {photo}=await sourceBasis(q,month);
    return {month,currentConfig,headVersion:Math.max(0,...versions.map(v=>v.version)),readOnly:process.env.FINANCE_DEPLOYMENT_READ_ONLY==='1',history:versions.slice(0,100).map(v=>({version:v.version,effectiveFrom:v.payload.config.effectiveFrom,actorId:v.actorId,actorName:v.payload.actorName??null,execution:v.payload.execution??null,createdAt:new Date(v.createdAt).toISOString(),changes:v.payload.changes})),simulation:redComponentesSimulation(photo.report,currentConfig)};
  });
}
export async function simulateRedComponentes(month:string,raw:unknown,actorId:number) {
  if(redComponentesProductionConfigured())return (await import('./red-componentes-production')).simulateProductionRedComponentes(month,raw,actorId);
  monthSchema.parse(month);const config=canonicalRedComponentesConfig(raw);
  return transaction(actorId,false,async q=>prepare(q,month,config,actorId,await readRedComponentesVersions(q)));
}
export type RedComponentesAssistedExecution={method:'ASSISTED_USER_INSTRUCTION';executor:'Manus';requestedAt:string};
export type RedComponentesInternalProvenance=import('./red-componentes-production').RedComponentesPromotion;
export async function saveRedComponentes(month:string,raw:unknown,simulationToken:string,confirmation:string,actorId:number,execution?:RedComponentesAssistedExecution,provenance?:RedComponentesInternalProvenance) {
  if(redComponentesProductionConfigured())return (await import('./red-componentes-production')).saveProductionRedComponentes(month,raw,simulationToken,confirmation,actorId,execution,provenance);
  monthSchema.parse(month);const config=canonicalRedComponentesConfig(raw);
  if(execution&&(execution.method!=='ASSISTED_USER_INSTRUCTION'||execution.executor!=='Manus'||!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(execution.requestedAt)))throw new RentabilidadError('RED_COMPONENTES_EXECUTION_INVALID',400);
  if(confirmation!=='GUARDAR_RED_COMPONENTES'||!/^[a-f0-9]{64}$/.test(simulationToken))throw new RentabilidadError('RED_COMPONENTES_CONFIRMATION_REQUIRED',400);
  try{return await transaction(actorId,true,async(q,tx)=>{
    const versions=await readRedComponentesVersions(q),requestHash=redComponentesRequestHash(month,config,actorId),replay=findRedComponentesReplay(versions,simulationToken,requestHash);
    if(replay)return {saved:true,version:replay.version,simulation:replay.payload.simulation,pendingRecalculation:true};
    const prepared=await prepare(q,month,config,actorId,versions);
    if(!timingSafeEqual(Buffer.from(simulationToken,'hex'),Buffer.from(prepared.simulationToken,'hex')))throw new RentabilidadError('RED_COMPONENTES_TOKEN_CONFLICT',409);
    const version=Math.max(0,...versions.map(v=>v.version))+1,previous=versions[0]?.payload.config;
    const changes=['effectiveFrom',...config.rows.filter((r:any)=>JSON.stringify(previous?.rows.find((p:any)=>p.tariff===r.tariff))!==JSON.stringify(r)).map((r:any)=>`tariff:${r.tariff}`),...(previous?.rows??[]).filter((r:any)=>!config.rows.some((n:any)=>n.tariff===r.tariff)).map((r:any)=>`removed:${r.tariff}`)];
    const [actor]=await q('SELECT nombre FROM usuarios_admin WHERE id=$1 LIMIT 1',[actorId]);
    const payload={policy:POLICY,kind:'network_components_config',config,actorId,actorName:actor?.nombre??null,execution:execution??{method:'PANEL_SESSION'},requestHash,simulationToken,simulation:prepared.simulation,changes};
    await tx.$executeRawUnsafe("INSERT INTO rentabilidad_versiones (id,kind,stable_key,version,source_hash,payload,actor_id) VALUES ($1,'reference',$2,$3,$4,$5::jsonb,$6)",randomUUID(),RED_COMPONENTES_KEY,version,sourceHash(payload),JSON.stringify(payload),actorId);
    return {saved:true,version,simulation:prepared.simulation,pendingRecalculation:true};
  });}catch(error){
    if(error instanceof RentabilidadError)throw error;
    if(['P2034','P2002','40001','23505','40P01'].includes((error as any)?.code)||['40001','23505','40P01'].includes((error as any)?.meta?.code))throw new RentabilidadError('RED_COMPONENTES_TOKEN_CONFLICT',409);
    throw new RentabilidadError('RED_COMPONENTES_SAVE_UNAVAILABLE',503);
  }
}
