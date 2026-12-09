import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { monthSchema, sourceHash, RentabilidadError } from './types';
import { canonicalRedComponentesConfig, redComponentesConfigSchema, effectiveRedComponentesConfig } from './red-componentes';
import { DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION, detailCacheScope, detailHeadSchema, validateDetailCacheRow, assertDetailCacheContext } from './detail-cache';
import { FAST_PRODUCTION_HEAD_SQL } from './detail-cache-production';
import { PRODUCTION_GET_GRAPH } from './fast-summary';
import { BUSINESS_BLOCKS_ENGINE } from './bloques';
import { acceptedProductionRedRecordSourceStageVersion, acceptedProductionRedSourceStageVersion } from './red-componentes-production-source';

export type RedComponentesProductionEnv = Record<string,string|undefined>;
export type RedComponentesProductionQuery = (sql:string,args?:unknown[])=>Promise<any[]>;
export type RedComponentesProductionTx = {
  $queryRawUnsafe:(sql:string,...args:any[])=>Promise<any[]>;
  $executeRawUnsafe:(sql:string,...args:any[])=>Promise<number>;
};
const KEY='network-components:config:v1';
const POLICY='RED_COMPONENTES_PR22_V1';
const TABLE='public.rentabilidad_red_componentes_versiones';
const FINANCIAL_LOCK='rentabilidad:production-fast-summary:revision:v1';
const RED_LOCK='rentabilidad:red-componentes:production:v1';
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const date=z.string().datetime({offset:true});
export const redComponentesPromotionSchema=z.object({sourceEnvironment:z.literal('STAGING'),sourceVersion:z.literal(3),sourceConfigHash:sha,sourceRecordHash:sha,requestedAt:z.literal('2026-12-08T19:27:47+01:00')}).strict();
export type RedComponentesPromotion = z.infer<typeof redComponentesPromotionSchema>;
const executionSchema=z.union([
  z.object({method:z.literal('PANEL_SESSION')}).strict(),
  z.object({method:z.literal('ASSISTED_USER_INSTRUCTION'),executor:z.literal('Manus'),requestedAt:date}).strict(),
]);
const cents=z.string().regex(/^-?\d+$/).nullable();
const component=z.enum(['TEMPLUS','XOC','COGENT','RIPE']);
const simulationSchema=z.object({
  tariffs:z.array(z.object({tariff:z.string().min(1).max(160),contracts:z.number().int().nonnegative(),incomeCents:cents,costCents:cents,marginCents:cents,beforeCostCents:cents,deltaCostCents:cents,components:z.object({TEMPLUS:cents,XOC:cents,COGENT:cents,RIPE:cents}).strict()}).strict()).max(10000),
  components:z.array(z.object({component,costCents:cents,allocatedCents:cents,unallocatedCents:cents,realCents:cents,estimatedCents:cents,observed:z.boolean()}).strict()).length(4),
  totals:z.object({incomeCents:cents,costCents:cents,allocatedCents:cents,unallocatedCents:cents,marginCents:cents}).strict(),
  notes:z.array(z.string().max(2000)).max(20),sourceHash:sha,
}).strict().superRefine((s,ctx)=>{if(new Set(s.components.map(c=>c.component)).size!==4)ctx.addIssue({code:z.ZodIssueCode.custom,message:'Duplicate component'});});
const basisSchema=z.object({month:monthSchema,head:detailHeadSchema,sourcePin:sha,reportHash:sha}).strict();
export const redComponentesProductionPayloadSchema=z.object({
  policy:z.literal(POLICY),kind:z.literal('network_components_config'),environment:z.literal('PRODUCTION'),
  config:redComponentesConfigSchema,actorId:z.literal(3),actorName:z.string().min(1).max(300),execution:executionSchema,
  requestHash:sha,simulationToken:sha,simulation:simulationSchema,changes:z.array(z.string().min(1).max(200)).max(401),
  previousHash:sha.nullable(),basis:basisSchema,provenance:redComponentesPromotionSchema.optional(),
}).strict();

/** Closed exception for this ledger only. This never disables the financial RO flag. */
export function redComponentesProductionConfigured(env:RedComponentesProductionEnv=process.env):boolean {
  if(env.VERCEL_ENV!=='production'||env.RENTABILIDAD_ENABLED!=='1'||env.RENTABILIDAD_PRODUCTION_READ_ONLY!=='1'
    ||env.FINANCE_STAGING_SANDBOX==='1'||env.FINANCE_EXTERNAL_ACTIONS_DISABLED!=='1'||env.AREA4_OWNER_USER_ID!=='3')return false;
  try {const u=new URL(env.DATABASE_URL??'');return ['postgres:','postgresql:'].includes(u.protocol)&&u.hostname==='yamanote.proxy.rlwy.net'&&u.port==='34880'&&u.pathname==='/railway'&&decodeURIComponent(u.username)==='postgres';}catch{return false;}
}
function assertRuntime(env:RedComponentesProductionEnv,actorId:number,write:boolean) {
  if(!redComponentesProductionConfigured(env))throw new RentabilidadError('RED_COMPONENTES_PRODUCTION_REQUIRED',404);
  if(actorId!==3)throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
  if(write&&(env.FINANCE_DEPLOYMENT_READ_ONLY==='1'||env.IO_PRODUCTION_READ_ONLY==='1'))throw new RentabilidadError('RENTABILIDAD_READ_ONLY',403);
}
/** The caller owns BEGIN/COMMIT; this exact proof is shared by native rehearsal and Prisma. */
async function context(tx:RedComponentesProductionTx,actorId:number,write:boolean,env:RedComponentesProductionEnv):Promise<RedComponentesProductionQuery> {
  assertRuntime(env,actorId,write);
  const q:RedComponentesProductionQuery=(sql,args=[])=>tx.$queryRawUnsafe(sql,...args);
  if(write) {
    // NEVER wait with a Serializable snapshot predating another source commit.
    // Lock contention is a visible conflict, not a silent retry or old-base save.
    for(const lock of [FINANCIAL_LOCK,RED_LOCK]) {
      const acquired=await q('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked LIMIT 1',[lock]);
      if(acquired.length!==1||acquired[0].locked!==true)throw new RentabilidadError('RED_COMPONENTES_TOKEN_CONFLICT',409);
    }
  }
  const rows=await q("SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1");
  if(rows.length!==1||rows[0].db!=='railway'||rows[0].usr!=='postgres'||rows[0].ro!==(write?'off':'on')||rows[0].isolation!==(write?'serializable':'repeatable read')||rows[0].replication!=='origin')throw new RentabilidadError('RED_COMPONENTES_DATABASE_IDENTITY_REQUIRED',403);
  const actors=await q(`SELECT id,nombre FROM public.usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1${write?' FOR SHARE':''}`,[actorId]);
  if(actors.length!==1||actors[0].id!==3)throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
  return q;
}
function invalidHistory():never {throw new RentabilidadError('RED_COMPONENTES_HISTORY_INVALID',409);}
function parsePayload(raw:any) {
  const parsed=redComponentesProductionPayloadSchema.safeParse(raw);if(!parsed.success)return invalidHistory();
  const p=parsed.data,config=canonicalRedComponentesConfig(p.config);
  // A parser must not repair persisted bytes, aliases, trimming or row order under an old hash.
  if(sourceHash(raw)!==sourceHash(p)||sourceHash(config)!==sourceHash(raw.config)||p.config.effectiveFrom>p.basis.month
    ||p.provenance&&p.provenance.sourceConfigHash!==sourceHash(config)
    ||p.provenance&&(p.execution.method!=='ASSISTED_USER_INSTRUCTION'||p.execution.requestedAt!==p.provenance.requestedAt)
    ||p.requestHash!==requestHash(p.basis.month,config,3,p.execution,p.provenance))return invalidHistory();
  return p;
}
/** Full contiguous, canonical/hash-checked stage-shaped history; no fallback to legacy. */
export async function readProductionRedComponentesVersions(q:RedComponentesProductionQuery):Promise<any[]> {
  const result:any[]=[];
  for(let offset=0;offset<100000;offset+=100) {
    const rows=await q(`SELECT id,version,source_hash AS hash,payload,actor_id AS "actorId",created_at AS "createdAt" FROM ${TABLE} WHERE kind='reference' AND stable_key=$1 ORDER BY version DESC LIMIT 100 OFFSET ${offset}`,[KEY]);
    for(const row of rows) {
      const p=parsePayload(row.payload);
      if(!Number.isSafeInteger(row.version)||row.version<1||row.actorId!==3||sourceHash(row.payload)!==row.hash||!Number.isFinite(new Date(row.createdAt).getTime()))return invalidHistory();
      result.push({...row,payload:p});
    }
    if(rows.length<100) {
      for(let i=0;i<result.length;i++)if(result[i].version!==result.length-i||result[i].payload.previousHash!==(result[i+1]?.hash??null)||result[i].version===1&&!result[i].payload.provenance)return invalidHistory();
      return result;
    }
  }
  throw new RentabilidadError('RED_COMPONENTES_HISTORY_INCOMPLETE',409);
}
/** Only the current sealed REAL cache, all SELECTs on the supplied transaction. No engine, annual rebuild or old revision fallback. */
export async function readProductionRedComponentesBasis(q:RedComponentesProductionQuery,month:string):Promise<{report:any,head:any,sourcePin:string,reportHash:string}> {
  monthSchema.parse(month);if(!month.startsWith('2026-'))throw new RentabilidadError('RED_COMPONENTES_SNAPSHOT_PENDING',409);
  try {
    const {detailCacheInstalled}=await import('./detail-cache-store');
    const tx={ $queryRawUnsafe:(sql:string,...args:any[])=>q(sql,args),$executeRawUnsafe:async()=>{throw Error('RED_COMPONENTES_READ_ONLY');} };
    if(!await detailCacheInstalled(tx,'PRODUCTION'))throw Error('MISS');
    const heads=await q(FAST_PRODUCTION_HEAD_SQL,[PRODUCTION_GET_GRAPH]);
    if(heads.length!==1)throw Error('MISS');const head=detailHeadSchema.parse(heads[0]);
    const rows=await q(`SELECT payload,report_hash AS hash,source_pin AS pin FROM public.rentabilidad_public_detail_reports
      WHERE environment=$1 AND scope_hash=$2 AND revision=$3::bigint AND period=$4 AND mode='real'
        AND head_id=$5::uuid AND head_version=$6 AND head_hash=$7 AND engine=$8 AND schema_version=$9 AND conversion_version=$10 LIMIT 1`,
      ['PRODUCTION',detailCacheScope('PRODUCTION'),head.revision,month,head.id,head.version,head.hash,BUSINESS_BLOCKS_ENGINE,DETAIL_CACHE_SCHEMA,DETAIL_CACHE_CONVERSION]);
    if(rows.length!==1)throw Error('MISS');const row=validateDetailCacheRow(rows[0].payload);
    assertDetailCacheContext(row,{environment:'PRODUCTION',period:month,mode:'real',head});
    if(row.reportHash!==rows[0].hash||row.sourcePin!==rows[0].pin)throw Error('MISS');
    return {report:row.report,head,sourcePin:row.sourcePin,reportHash:row.reportHash};
  }catch{throw new RentabilidadError('RED_COMPONENTES_SNAPSHOT_PENDING',409);}
}
function metadata(execution:unknown,provenance:unknown,config:any) {
  const e=executionSchema.safeParse(execution??{method:'PANEL_SESSION'});
  if(!e.success)throw new RentabilidadError('RED_COMPONENTES_EXECUTION_INVALID',400);
  const p=provenance===undefined?undefined:redComponentesPromotionSchema.safeParse(provenance);
  if(p&&(!p.success||p.data.sourceConfigHash!==sourceHash(config)))throw new RentabilidadError('RED_COMPONENTES_PROVENANCE_INVALID',400);
  const origin=p?.success?p.data:undefined;
  if(origin&&(e.data.method!=='ASSISTED_USER_INSTRUCTION'||e.data.requestedAt!==origin.requestedAt))throw new RentabilidadError('RED_COMPONENTES_PROVENANCE_INVALID',400);
  return {execution:e.data,provenance:origin};
}
function requestHash(month:string,config:any,actorId:number,execution:any,provenance?:RedComponentesPromotion) {
  return sourceHash({environment:'PRODUCTION',month,config,actorId,execution,provenance:provenance??null});
}
function token(commitment:unknown,env:RedComponentesProductionEnv) {
  const secret=env.NEXTAUTH_SECRET;
  if(!secret||secret.length<32)throw new RentabilidadError('RED_COMPONENTES_TOKEN_UNAVAILABLE',503);
  return createHmac('sha256',secret).update(sourceHash({policy:POLICY,environment:'PRODUCTION',commitment})).digest('hex');
}
async function prepare(q:RedComponentesProductionQuery,month:string,config:any,actorId:number,versions:any[],execution:any,provenance:RedComponentesPromotion|undefined,env:RedComponentesProductionEnv) {
  if(config.effectiveFrom>month)throw new RentabilidadError('RED_COMPONENTES_EFFECTIVE_AFTER_MONTH',400);
  if(!versions.length&&!provenance)throw new RentabilidadError('RED_COMPONENTES_NATIVE_PROMOTION_REQUIRED',409);
  const b=await readProductionRedComponentesBasis(q,month),basis={month,head:b.head,sourcePin:b.sourcePin,reportHash:b.reportHash};
  const commitment={requestHash:requestHash(month,config,actorId,execution,provenance),basis,heads:versions.map(v=>({version:v.version,hash:v.hash}))};
  const {redComponentesSimulation}=await import('./red-componentes-store');
  return {simulationToken:token(commitment,env),simulation:simulationSchema.parse(redComponentesSimulation(b.report,config)),basis};
}
/** Native rehearsal API: caller starts RR + RO. Env is metadata/guard input, never a connection override. */
export async function getProductionRedComponentesFromTransaction(tx:RedComponentesProductionTx,month:string,actorId:number,env:RedComponentesProductionEnv=process.env) {
  monthSchema.parse(month);const q=await context(tx,actorId,false,env),versions=await readProductionRedComponentesVersions(q);
  const currentConfig=effectiveRedComponentesConfig(versions,month),basis=await readProductionRedComponentesBasis(q,month);
  const {redComponentesSimulation}=await import('./red-componentes-store');
  return {month,currentConfig,headVersion:versions[0]?.version??0,environment:'PRODUCTION' as const,sourceStageVersion:acceptedProductionRedSourceStageVersion(versions,month),
    readOnly:env.FINANCE_DEPLOYMENT_READ_ONLY==='1'||env.IO_PRODUCTION_READ_ONLY==='1',history:versions.slice(0,100).map(v=>({version:v.version,effectiveFrom:v.payload.config.effectiveFrom,actorId:v.actorId,actorName:v.payload.actorName,execution:v.payload.execution,sourceStageVersion:acceptedProductionRedRecordSourceStageVersion(v,versions),createdAt:new Date(v.createdAt).toISOString(),changes:v.payload.changes})),simulation:redComponentesSimulation(basis.report,currentConfig)};
}
export async function simulateProductionRedComponentesFromTransaction(tx:RedComponentesProductionTx,month:string,raw:unknown,actorId:number,execution?:unknown,provenance?:RedComponentesPromotion,env:RedComponentesProductionEnv=process.env) {
  monthSchema.parse(month);const config=canonicalRedComponentesConfig(raw),m=metadata(execution,provenance,config),q=await context(tx,actorId,false,env);
  const p=await prepare(q,month,config,actorId,await readProductionRedComponentesVersions(q),m.execution,m.provenance,env);
  return {simulationToken:p.simulationToken,simulation:p.simulation};
}
/** Caller starts Serializable + read_only=off. No retries; INSERT is confined to the new ledger. */
export async function saveProductionRedComponentesFromTransaction(tx:RedComponentesProductionTx,month:string,raw:unknown,simulationToken:string,confirmation:string,actorId:number,execution?:unknown,provenance?:RedComponentesPromotion,env:RedComponentesProductionEnv=process.env) {
  monthSchema.parse(month);const config=canonicalRedComponentesConfig(raw),m=metadata(execution,provenance,config);
  if(confirmation!=='GUARDAR_RED_COMPONENTES'||!/^[a-f0-9]{64}$/.test(simulationToken))throw new RentabilidadError('RED_COMPONENTES_CONFIRMATION_REQUIRED',400);
  const q=await context(tx,actorId,true,env),versions=await readProductionRedComponentesVersions(q),hash=requestHash(month,config,actorId,m.execution,m.provenance);
  const replay=versions.find(v=>v.payload.simulationToken===simulationToken);
  if(replay) {
    if(replay.payload.requestHash!==hash)throw new RentabilidadError('RED_COMPONENTES_TOKEN_CONFLICT',409);
    return {saved:true,version:replay.version,simulation:replay.payload.simulation,pendingRecalculation:false,environment:'PRODUCTION' as const,sourceStageVersion:acceptedProductionRedRecordSourceStageVersion(replay,versions)};
  }
  const p=await prepare(q,month,config,actorId,versions,m.execution,m.provenance,env);
  // Advisory locks cannot refresh an already established Serializable snapshot.
  // The identity sequence is non-MVCC: a source append committed while waiting
  // must invalidate this save, even if its revision row is invisible here.
  // A rolled-back sequence gap also fails closed; never guess a newer base.
  const watermark=await q("SELECT pg_sequence_last_value(pg_get_serial_sequence('public.rentabilidad_production_fast_revisions','revision')::regclass)::text AS revision LIMIT 1");
  if(watermark.length!==1||watermark[0].revision!==p.basis.head.revision)throw new RentabilidadError('RED_COMPONENTES_TOKEN_CONFLICT',409);
  if(!timingSafeEqual(Buffer.from(simulationToken,'hex'),Buffer.from(p.simulationToken,'hex')))throw new RentabilidadError('RED_COMPONENTES_TOKEN_CONFLICT',409);
  const version=(versions[0]?.version??0)+1,previous=versions[0]?.payload.config;
  const changes=['effectiveFrom',...config.rows.filter(r=>JSON.stringify(previous?.rows.find((old:any)=>old.tariff===r.tariff))!==JSON.stringify(r)).map(r=>`tariff:${r.tariff}`),...(previous?.rows??[]).filter((r:any)=>!config.rows.some(n=>n.tariff===r.tariff)).map((r:any)=>`removed:${r.tariff}`)];
  const [actor]=await q("SELECT id,nombre FROM public.usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE",[actorId]);
  if(actor?.id!==3)throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
  const payload={policy:POLICY,kind:'network_components_config',environment:'PRODUCTION',config,actorId,actorName:actor.nombre,execution:m.execution,requestHash:hash,simulationToken,simulation:p.simulation,changes,previousHash:versions[0]?.hash??null,basis:p.basis,...(m.provenance?{provenance:m.provenance}:{})};
  parsePayload(payload);assertRuntime(env,actorId,true);
  await tx.$executeRawUnsafe(`INSERT INTO ${TABLE} (id,kind,stable_key,version,source_hash,payload,actor_id) VALUES ($1,'reference',$2,$3,$4,$5::jsonb,$6)`,randomUUID(),KEY,version,sourceHash(payload),JSON.stringify(payload),actorId);
  const savedRecord={version,hash:sourceHash(payload),payload,actorId};
  return {saved:true,version,simulation:p.simulation,pendingRecalculation:false,environment:'PRODUCTION' as const,sourceStageVersion:acceptedProductionRedRecordSourceStageVersion(savedRecord,[savedRecord,...versions])};
}
async function transaction<T>(actorId:number,write:boolean,op:(tx:RedComponentesProductionTx)=>Promise<T>,env:RedComponentesProductionEnv=process.env):Promise<T> {
  assertRuntime(env,actorId,write);const {prisma}=await import('../prisma');
  try{return await prisma.$transaction(async tx=>{if(!write)await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');return op(tx);},{isolationLevel:write?'Serializable':'RepeatableRead',timeout:60000,maxWait:15000});}
  catch(error){if(error instanceof RentabilidadError||error instanceof z.ZodError)throw error;if(['P2034','P2002','40001','23505','40P01'].includes((error as any)?.code)||['40001','23505','40P01'].includes((error as any)?.meta?.code))throw new RentabilidadError('RED_COMPONENTES_TOKEN_CONFLICT',409);throw new RentabilidadError('RED_COMPONENTES_PRODUCTION_UNAVAILABLE',503);}
}
export const getProductionRedComponentesConfig=(month:string,actorId:number)=>transaction(actorId,false,tx=>getProductionRedComponentesFromTransaction(tx,month,actorId));
export const simulateProductionRedComponentes=(month:string,raw:unknown,actorId:number,execution?:unknown,provenance?:RedComponentesPromotion)=>transaction(actorId,false,tx=>simulateProductionRedComponentesFromTransaction(tx,month,raw,actorId,execution,provenance));
export const saveProductionRedComponentes=(month:string,raw:unknown,simulationToken:string,confirmation:string,actorId:number,execution?:unknown,provenance?:RedComponentesPromotion)=>transaction(actorId,true,tx=>saveProductionRedComponentesFromTransaction(tx,month,raw,simulationToken,confirmation,actorId,execution,provenance));

/** API/page-specific native session, not an alternate session or a general writer exception. */
export async function requireProductionRedComponentesAdmin() {
  assertRuntime(process.env,3,false);
  const [{getServerSession},{authOptions},{NextResponse}]=await Promise.all([import('next-auth'),import('../auth'),import('next/server')]);
  const deny=(error:string,status:number)=>({error:NextResponse.json({error},{status,headers:{'Cache-Control':'private, no-store'}})});
  const session=await getServerSession(authOptions);
  if(!session?.user||session.user.userType!=='admin')return deny('Inicia sesión como administrador.',401);
  if(session.impersonation||Number(session.user.id)!==3)return deny('Se requiere el propietario nativo, sin actuación.',403);
  // Re-prove the active SQL owner before any body is parsed; data operations repeat this.
  await transaction(3,false,tx=>context(tx,3,false,process.env));
  return {session,userId:3};
}
