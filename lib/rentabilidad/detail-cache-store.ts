import { BUSINESS_BLOCKS_ENGINE } from './bloques';
import { businessBlocksStageConfigured, assertBusinessBlocksSelect } from './bloques-reader';
import { GET_DEPENDENCIES, FAST_HEAD_SQL } from './detail-cache-stage';
import { GET_GRAPH, PRODUCTION_GET_GRAPH, memoizeSnapshotQueries } from './fast-summary';
import { RentabilidadError, sourceHash } from './types';
import type { Report } from '../../app/admin/rentabilidad/view-model';
import { DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION, DETAIL_CACHE_PACKAGE, detailCacheScope, detailPrincipalSchema,
  detailHeadSchema, sealDetailReport, validateDetailCacheRow, validatePreparedDetailCacheYear, assertDetailCacheContext,
  type DetailEnvironment, type DetailHead, type DetailMode, type DetailPrincipal, type PreparedDetailCacheYear } from './detail-cache';

type Env = Record<string,string|undefined>;
type Tx = { $queryRawUnsafe: (sql:string,...args:any[])=>Promise<any[]>; $executeRawUnsafe:(sql:string,...args:any[])=>Promise<number>; $queryRaw?: any };
const TABLE = 'public.rentabilidad_public_detail_reports';
const LOCK = { STAGING:'rentabilidad:fast-get-revision:v1', PRODUCTION:'rentabilidad:production-fast-summary:revision:v1' };
const STAGE_PINS = [...GET_DEPENDENCIES];
/** Exact connection/environment proof before Prisma import. No environment override or guard bypass. */
export function detailCacheEnvironment(env:Env=process.env): DetailEnvironment|null {
  if (env.RENTABILIDAD_ENABLED !== '1') return null;
  if (businessBlocksStageConfigured(env)) return 'STAGING';
  try { const u=new URL(env.DATABASE_URL??'');
    if (env.VERCEL_ENV==='production' && env.RENTABILIDAD_PRODUCTION_READ_ONLY==='1' && env.FINANCE_STAGING_SANDBOX!=='1'
      && ['postgres:','postgresql:'].includes(u.protocol) && u.hostname==='yamanote.proxy.rlwy.net' && u.port==='34880'
      && u.pathname==='/railway' && decodeURIComponent(u.username)==='postgres') return 'PRODUCTION';
  } catch { /* redact configuration */ }
  return null;
}
export function assertDetailCacheWrite(environment:DetailEnvironment, principal:DetailPrincipal, env:Env=process.env) {
  const p=detailPrincipalSchema.parse(principal);
  if (detailCacheEnvironment(env)!==environment || p.globalReadOnly || env.FINANCE_DEPLOYMENT_READ_ONLY==='1'
    || env.IO_PRODUCTION_READ_ONLY==='1' || env.AREA4_OWNER_USER_ID!=='3'
    || environment==='PRODUCTION' && env.FINANCE_EXTERNAL_ACTIONS_DISABLED!=='1') throw Error('DETAIL_CACHE_WRITE_FORBIDDEN');
}
async function database() { if(!detailCacheEnvironment())throw Error('DETAIL_CACHE_ENVIRONMENT_REQUIRED');return (await import('../prisma')).prisma; }
async function identity(tx:Tx, environment:DetailEnvironment, readOnly:boolean) {
  const rows=await tx.$queryRawUnsafe(`SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,
    current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1`);
  const db=environment==='PRODUCTION'?'railway':'io_staging_finanzas';
  if(rows.length!==1||rows[0].db!==db||rows[0].usr!==(environment==='PRODUCTION'?'postgres':db)||rows[0].ro!==(readOnly?'on':'off')
    ||rows[0].isolation!==(readOnly?'repeatable read':'read committed')||rows[0].replication!=='origin')throw Error('DETAIL_CACHE_IDENTITY_REQUIRED');
}
async function owner(tx:Tx,principal:DetailPrincipal,write:boolean) {
  const p=detailPrincipalSchema.parse(principal);
  if(process.env.AREA4_OWNER_USER_ID!=='3'||write&&p.globalReadOnly)throw Error('DETAIL_CACHE_OWNER_REQUIRED');
  const rows=await tx.$queryRawUnsafe(`SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1${write?' FOR SHARE':''}`,3);
  if(rows.length!==1||rows[0].id!==3)throw Error('DETAIL_CACHE_OWNER_REQUIRED');
}
async function productionAdapter() { return import('./detail-cache-production'); }
/** Missing/disabled dependency triggers are a MISS, never a proof of freshness.
 * The new ledger has no source triggers: only existing revision ledgers are reused. */
export async function detailCacheInstalled(tx:Tx,environment:DetailEnvironment):Promise<boolean> {
  const available=await tx.$queryRawUnsafe(`SELECT to_regclass('${TABLE}') IS NOT NULL AS installed LIMIT 1`);
  if(available.length!==1||available[0].installed!==true)return false;
  const immutable=await tx.$queryRawUnsafe(`SELECT count(t.oid)::int AS count FROM pg_trigger t
    WHERE t.tgrelid=to_regclass('${TABLE}') AND t.tgname='rentabilidad_detail_immutable' AND t.tgenabled='A'
      AND t.tgtype=58 AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs=0
      AND t.tgfoid=to_regprocedure('public.rentabilidad_detail_append_only()') LIMIT 1`);
  if(immutable[0]?.count!==1)return false;
  if(environment==='PRODUCTION')return (await productionAdapter()).productionFastSummaryInstalled(tx);
  const ready=await tx.$queryRawUnsafe(`SELECT to_regclass('public.rentabilidad_get_revisions') IS NOT NULL
    AND to_regprocedure('public.rentabilidad_get_revision_bump()') IS NOT NULL AS installed LIMIT 1`);
  if(ready[0]?.installed!==true)return false;
  const coverage=await tx.$queryRawUnsafe(`SELECT count(t.oid)::int AS count FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND t.tgname='rentabilidad_fast_get_revision' AND t.tgenabled='A' AND t.tgtype=62
      AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs=0
      AND t.tgfoid=to_regprocedure('public.rentabilidad_get_revision_bump()') AND c.relname=ANY($1::text[]) LIMIT 1`,GET_DEPENDENCIES);
  return coverage[0]?.count===GET_DEPENDENCIES.length;
}
async function head(tx:Tx,environment:DetailEnvironment,period:string):Promise<DetailHead|null> {
  const rows=environment==='STAGING'?await tx.$queryRawUnsafe(FAST_HEAD_SQL,period,GET_GRAPH)
    :await tx.$queryRawUnsafe((await productionAdapter()).FAST_PRODUCTION_HEAD_SQL,PRODUCTION_GET_GRAPH);
  return rows.length?detailHeadSchema.parse(rows[0]):null;
}
async function publicationHeads(tx:Tx,environment:DetailEnvironment,periods:string[]):Promise<Map<string,DetailHead>> {
  if(environment!=='STAGING') {
    const result=new Map<string,DetailHead>();
    for(const period of periods) { const h=await head(tx,environment,period); if(!h)throw Error('DETAIL_CACHE_SOURCE_CHANGED'); result.set(period,h); }
    return result;
  }
  const graphParam=periods.length+1;
  const sql=periods.map((_,i)=>{
    const native=FAST_HEAD_SQL.replace(/\$(1|2)(?!\d)/g,(_token,n)=>n==='1'?`$${i+1}`:`$${graphParam}`);
    return `(SELECT $${i+1}::text AS period,h.revision,h.id,h.version,h.hash FROM (${native}) h)`;
  }).join('\nUNION ALL\n');
  const rows:any[]=await tx.$queryRawUnsafe(`SELECT period,revision,id,version,hash FROM (${sql}) publication_heads ORDER BY period LIMIT ${periods.length}`,...periods,GET_GRAPH);
  if(rows.length!==periods.length)throw Error('DETAIL_CACHE_SOURCE_CHANGED');
  const result=new Map<string,DetailHead>();
  for(const row of rows) {
    if(typeof row.period!=='string'||!periods.includes(row.period)||result.has(row.period))throw Error('DETAIL_CACHE_SOURCE_CHANGED');
    result.set(row.period,detailHeadSchema.parse({revision:row.revision,id:row.id,version:row.version,hash:row.hash}));
  }
  if(result.size!==periods.length)throw Error('DETAIL_CACHE_SOURCE_CHANGED');
  return result;
}
async function sourcePins(tx:Tx,environment:DetailEnvironment,batchStage=false) {
  if(environment==='PRODUCTION') {
    const p=await (await productionAdapter()).readProductionFastSourcePin(tx);
    // Historical pin is NEVER extended. This is a distinct cache-only derived pin.
    return { historicalSourcePin:p.historicalSourcePin,installationsSourceHash:p.installationsSourceHash,fastSourcePin:p.sourcePin };
  }
  const result:Record<string,string>={};
  if(batchStage) {
    const sql=STAGE_PINS.map((table,index)=>`SELECT ${index}::int AS pin_index,'${table}'::text AS table_name,count(*)::text AS rows,
      md5(coalesce(string_agg(row_to_json(r)::text,'' ORDER BY row_to_json(r)::text COLLATE "C"),'')) AS fingerprint
      FROM public."${table}" r`).join('\nUNION ALL\n');
    const rows=await tx.$queryRawUnsafe(`SELECT pin_index,table_name,rows,fingerprint FROM (${sql}) pins ORDER BY pin_index LIMIT ${STAGE_PINS.length}`);
    if(rows.length!==STAGE_PINS.length)throw Error('DETAIL_CACHE_PIN_INVALID');
    const seen=new Set<string>();
    for(const row of rows) {
      if(!Number.isInteger(row.pin_index)||row.pin_index<0||row.pin_index>=STAGE_PINS.length
        ||row.table_name!==STAGE_PINS[row.pin_index]||seen.has(row.table_name)
        ||!/^\d+$/.test(row.rows)||!Number.isSafeInteger(Number(row.rows))||!/^[a-f0-9]{32}$/.test(row.fingerprint))throw Error('DETAIL_CACHE_PIN_INVALID');
      seen.add(row.table_name);result[row.table_name]=sourceHash({rows:row.rows,fingerprint:row.fingerprint});
    }
    if(seen.size!==STAGE_PINS.length)throw Error('DETAIL_CACHE_PIN_INVALID');
    return result;
  }
  for(const table of STAGE_PINS) {
    const rows=await tx.$queryRawUnsafe(`SELECT count(*)::text AS rows,
      md5(coalesce(string_agg(s.row_text,'' ORDER BY s.row_text COLLATE "C"),'')) AS fingerprint
      FROM (SELECT row_to_json(r)::text AS row_text FROM public."${table}" r) s LIMIT 1`);
    if(rows.length!==1||!/^\d+$/.test(rows[0].rows)||!Number.isSafeInteger(Number(rows[0].rows))||!/^[a-f0-9]{32}$/.test(rows[0].fingerprint))throw Error('DETAIL_CACHE_PIN_INVALID');
    result[table]=sourceHash({rows:rows[0].rows,fingerprint:rows[0].fingerprint});
  }
  return result;
}
function pin(environment:DetailEnvironment,pins:Record<string,string>) {
  return sourceHash({schema:DETAIL_CACHE_SCHEMA,conversion:DETAIL_CACHE_CONVERSION,engine:BUSINESS_BLOCKS_ENGINE,environment,pins});
}
/** Caller MUST run requireRentabilidadAdmin/Page live on EVERY request before this.
 * RR/RO, one JSON at most, no full pin scan, publication payload, source graph or in-memory cache on HIT. */
export async function readDetailCache(period:string,mode:DetailMode='real') {
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(period)||!['real','contratado'].includes(mode))throw Error('DETAIL_CACHE_PERIOD_MODE_INVALID');
  const environment=detailCacheEnvironment();if(!environment||environment==='PRODUCTION'&&!period.startsWith('2026-'))return null;
  const db=await database();
  return db.$transaction(async tx=>{
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');await identity(tx,environment,true);
    if(!await detailCacheInstalled(tx,environment))return null;
    const h=await head(tx,environment,period);if(!h)return null;
    const rows=await tx.$queryRawUnsafe<any[]>(`SELECT payload,report_hash AS hash,source_pin AS pin FROM ${TABLE}
      WHERE environment=$1 AND scope_hash=$2 AND revision=$3::bigint AND period=$4 AND mode=$5
        AND head_id=$6::uuid AND head_version=$7 AND head_hash=$8 AND engine=$9 AND schema_version=$10 AND conversion_version=$11 LIMIT 1`,
      environment,detailCacheScope(environment),h.revision,period,mode,h.id,h.version,h.hash,BUSINESS_BLOCKS_ENGINE,DETAIL_CACHE_SCHEMA,DETAIL_CACHE_CONVERSION);
    if(!rows.length)return null;
    const row=validateDetailCacheRow(rows[0].payload);assertDetailCacheContext(row,{environment,period,mode,head:h});
    if(row.reportHash!==rows[0].hash||row.sourcePin!==rows[0].pin)throw Error('DETAIL_CACHE_STORED_HASH_MISMATCH');
    if(environment==='PRODUCTION') {
      const {projectProductionRedComponentesFromTransaction}=await import('./red-componentes-production-projection');
      const projected=await projectProductionRedComponentesFromTransaction(tx,row.report,{head:h,sourcePin:row.sourcePin,reportHash:row.reportHash,mode,period});
      return {...projected,revision:h.revision,period,mode,hit:true as const};
    }
    return {report:row.report,reportHash:row.reportHash,parityHash:row.parityHash,revision:h.revision,period,mode,hit:true as const};
  },{isolationLevel:'RepeatableRead',timeout:15_000,maxWait:10_000});
}
/** Cache-only annual transport. Caller authenticates live, including every HIT.
 * All heads and sealed REAL rows belong to ONE RR/RO snapshot and the exact
 * FastSummary revision. A MISS aborts the whole read; never rebuilds a report. */
export async function readPublishedDetailReports(periods:string[],expectedRevision:string):Promise<Report[]> {
  if(!Array.isArray(periods)||periods.length<1||periods.length>12
    ||Array.from(periods).some((p,i)=>typeof p!=='string'||p.length!==7||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(p)
      ||p.slice(0,4)!==periods[0].slice(0,4)||i>0&&Number(p.slice(5))!==Number(periods[i-1].slice(5))+1)
    ||typeof expectedRevision!=='string'||!/^[1-9]\d*$/.test(expectedRevision)||expectedRevision.trim()!==expectedRevision) {
    throw new RentabilidadError('PUBLISHED_PERIOD_DETAIL_INPUT_INVALID');
  }
  // Snapshot caller-owned arguments before the first asynchronous boundary.
  const requested=[...periods],environment=detailCacheEnvironment();
  if(!environment||environment==='PRODUCTION'&&!requested[0].startsWith('2026-')) {
    throw new RentabilidadError('PUBLISHED_PERIOD_DETAIL_MISS',503);
  }
  try {
    const db=await database();
    return await db.$transaction(async tx=>{
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');await identity(tx,environment,true);
      if(!await detailCacheInstalled(tx,environment))throw new RentabilidadError('PUBLISHED_PERIOD_DETAIL_MISS',503);
      let headRows:any[];
      if(environment==='STAGING') {
        headRows=await tx.$queryRawUnsafe<any[]>(`SELECT requested.period,r.revision::text AS revision,s.id,s.version,s.source_hash AS hash
          FROM unnest($1::text[]) AS requested(period) CROSS JOIN LATERAL (
            SELECT revision FROM rentabilidad_get_revisions WHERE graph=$2 ORDER BY revision DESC LIMIT 1
          ) r CROSS JOIN LATERAL (
            SELECT id,version,source_hash FROM rentabilidad_snapshots WHERE month=requested.period
            ORDER BY CASE WHEN kind='PROYECCION' THEN 0 ELSE 1 END,kind ASC,version DESC LIMIT 1
          ) s ORDER BY requested.period LIMIT 12`,requested,GET_GRAPH);
      } else {
        // Production publishes one global head; the accepted helper has no period SQL argument.
        const h=await head(tx,environment,requested[0]);
        headRows=h?requested.map(period=>({period,...h})):[];
      }
      if(headRows.length!==requested.length)throw new RentabilidadError('PUBLISHED_PERIOD_DETAIL_MISS',503);
      const heads=new Map<string,DetailHead>();
      for(const {period,...rawHead} of headRows) {
        if(!requested.includes(period)||heads.has(period))throw new RentabilidadError('PUBLISHED_PERIOD_DETAIL_MISS',503);
        const h=detailHeadSchema.parse(rawHead);
        if(h.revision!==expectedRevision)throw new RentabilidadError('PUBLISHED_PERIOD_REVISION_MISMATCH',503);
        heads.set(period,h);
      }
      const boundHeads=JSON.stringify(requested.map(period=>{
        const h=heads.get(period)!;return {period,id:h.id,version:h.version,hash:h.hash};
      }));
      const rows=await tx.$queryRawUnsafe<any[]>(`SELECT d.period,d.payload::text AS payload_text,d.report_hash AS hash,d.source_pin AS pin
        FROM ${TABLE} d JOIN jsonb_to_recordset($4::jsonb) AS h(period text,id uuid,version int,hash text)
          ON d.period=h.period AND d.head_id=h.id AND d.head_version=h.version AND d.head_hash=h.hash
        WHERE d.environment=$1 AND d.scope_hash=$2 AND d.revision=$3::bigint AND d.mode='real'
          AND d.engine=$5 AND d.schema_version=$6 AND d.conversion_version=$7 ORDER BY d.period LIMIT 12`,
        environment,detailCacheScope(environment),expectedRevision,boundHeads,BUSINESS_BLOCKS_ENGINE,DETAIL_CACHE_SCHEMA,DETAIL_CACHE_CONVERSION);
      if(rows.length!==requested.length)throw new RentabilidadError('PUBLISHED_PERIOD_DETAIL_MISS',503);
      const reports=new Map<string,Report>();let sourcePin:string|undefined;
      const bases=new Map<string,ReturnType<typeof validateDetailCacheRow>>();
      for(const stored of rows) {
        const period=stored.period,h=heads.get(period);
        if(!h||reports.has(period)||typeof stored.payload_text!=='string')throw new RentabilidadError('PUBLISHED_PERIOD_DETAIL_MISS',503);
        const row=validateDetailCacheRow(JSON.parse(stored.payload_text));assertDetailCacheContext(row,{environment,period,mode:'real',head:h});
        if(row.reportHash!==stored.hash||row.sourcePin!==stored.pin
          ||sourcePin!==undefined&&sourcePin!==row.sourcePin)throw new RentabilidadError('PUBLISHED_PERIOD_DETAIL_MISS',503);
        sourcePin=row.sourcePin;
        reports.set(period,row.report as Report);bases.set(period,row);
      }
      if(environment==='PRODUCTION') {
        const {projectProductionRedComponentesFromTransaction}=await import('./red-componentes-production-projection');
        const versions=await (await import('./red-componentes-production')).readProductionRedComponentesVersions((sql,args=[])=>tx.$queryRawUnsafe(sql,...args));
        for(const period of requested) {
          const row=bases.get(period)!;
          const {report}=await projectProductionRedComponentesFromTransaction(tx,row.report,
            {head:heads.get(period)!,sourcePin:row.sourcePin,reportHash:row.reportHash,mode:'real',period},versions);
          reports.set(period,report as Report);
        }
      }
      return requested.map(period=>reports.get(period)!);
    },{isolationLevel:'RepeatableRead',timeout:30_000,maxWait:10_000});
  } catch(error) {
    if(error instanceof RentabilidadError)throw error;
    // Do not expose database errors or invalid/private payload contents.
    throw new RentabilidadError('PUBLISHED_PERIOD_DETAIL_MISS',503);
  }
}
/** Exported for controlled read-only rehearsals. Same snapshot, exact mode and
 * compact presentation as legacy GET. Only annual SELECT results are memoized,
 * cloned per use, discarded at transaction end. No global financial cache. */
export async function prepareDetailCacheYear(year:string,principal:DetailPrincipal,mode:DetailMode='real'):Promise<PreparedDetailCacheYear> {
  if(!/^20\d{2}$/.test(year)||!['real','contratado'].includes(mode))throw Error('DETAIL_CACHE_YEAR_MODE_INVALID');
  const environment=detailCacheEnvironment();if(!environment||environment==='PRODUCTION'&&year!=='2026')throw Error('DETAIL_CACHE_ENVIRONMENT_REQUIRED');
  const db=await database();
  return db.$transaction(async tx=>{
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');await identity(tx,environment,true);await owner(tx,principal,false);
    if(!await detailCacheInstalled(tx,environment))throw Error('DETAIL_CACHE_INSTALLATION_REQUIRED');
    const reader=await import('./bloques-reader'),{compactReportPresentation}=await import('./presentation'),{applyReportMode}=await import('./report');
    const query=memoizeSnapshotQueries(async(sql,args=[])=>{assertBusinessBlocksSelect(sql);return tx.$queryRawUnsafe(sql,...args);});
    const pins=await sourcePins(tx,environment),sourcePin=pin(environment,pins),preparedAt=new Date().toISOString(),rows=[];
    // Explicit operation-local preparation: reader owns the guarded source/pilot,
    // while every month still runs its exact native overlay in this same RR/RO TX.
    const materialOverlay=environment==='STAGING'&&year==='2026'&&mode==='real'
      ?reader.createBusinessBlocksMaterialAnnualOverlay(query):null;
    let publication:any=null;
    if(environment==='PRODUCTION')publication=await (await productionAdapter()).readDetailProductionPublication(tx);
    for(let i=1;i<=12;i++) {
      const period=`${year}-${String(i).padStart(2,'0')}`,h=await head(tx,environment,period);
      if(!h)throw Error('DETAIL_CACHE_YEAR_PHOTO_MISSING');
      const native=await query(`SELECT id,month,kind,version,source_hash AS "sourceHash",payload,created_at AS "createdAt"
        FROM (SELECT DISTINCT ON (month,kind) id,month,kind,version,source_hash,payload,created_at
          FROM rentabilidad_snapshots WHERE month=$1 ORDER BY month,kind,version DESC) latest ORDER BY month DESC,kind ASC LIMIT 50`,[period]);
      const published=(publication?.payload.snapshots??[]).filter((s:any)=>s.month===period);
      const keys=new Set(published.map((s:any)=>`${s.month}:${s.kind}`)),photos=[...published,...native.filter((s:any)=>!keys.has(`${s.month}:${s.kind}`))];
      const latest=photos.find((s:any)=>s.kind==='PROYECCION')??photos[0];
      if(!latest?.payload?.monthly?.length)throw Error('DETAIL_CACHE_YEAR_PHOTO_MISSING');
      const {payload:_payload,...snapshot}=latest;
      let report:any=compactReportPresentation(applyReportMode({...latest.payload,period,snapshot,
        snapshots:photos.map(({payload:_p,...s}:any)=>s)},mode));
      if(mode==='real') {
        const sourceReader=environment==='PRODUCTION'?await import('./production-bloques-reader'):reader;
        let projected:any=null;
        const captureProjection=(value:any)=>{projected=value;};
        let blocks=environment==='PRODUCTION'
          ?await (sourceReader.readBusinessBlocksSource as any)(query,report,{environment:'PRODUCTION',publicYear:publication.payload.batch?.businessBlocksPublicYear,publishedSnapshots:publication.payload.snapshots,captureProjection})
          :await (reader.readBusinessBlocksSource as any)(query,report,undefined,'on',undefined,captureProjection);
        // Shared financial reader owns policy/conversions. Never recalculate or
        // copy those formulas into this cache adapter.
        if(projected)report=projected;
        if(materialOverlay)blocks=await materialOverlay(blocks);
        if(environment==='PRODUCTION')report.businessBlocks=(await import('./business-blocks-public-dto')).toBusinessBlocksPublicDTO(blocks);
        else report.businessBlocks=blocks;
        if(environment==='STAGING'&&!report.serviceDevengo)report.notices=[...(report.notices??[]),'Snapshot legacy: todavía no incluye la política de devengo servicios STAGING_SERVICES_20261204. Recalcular en staging para obtener una nueva versión; GET no modifica la foto.'];
      }
      rows.push(sealDetailReport(report,{environment,mode,period,head:h,sourcePin,preparedAt}));
    }
    if(new Set(rows.map(r=>r.head.revision)).size!==1)throw Error('DETAIL_CACHE_REVISION_MISMATCH');
    const body={schema:DETAIL_CACHE_PACKAGE,environment,year,mode,revision:rows[0].head.revision,sourcePin,pins,rows};
    return validatePreparedDetailCacheYear({...body,seal:sourceHash(body)});
  },{isolationLevel:'RepeatableRead',timeout:900_000,maxWait:15_000});
}
/** Native owner-3-only, explicit cache publisher. Append-only, no source writes,
 * no retry and no API endpoint. Shared BEFORE-trigger fence + head/revision/source
 * CAS BEFORE FIRST INSERT. A stale package aborts all 12 rows atomically. */
export async function publishDetailCacheYear(raw:PreparedDetailCacheYear,principal:DetailPrincipal, beforeInsert?: (tx: Tx) => Promise<void>, stageChunk?: {offset:number}) {
  const p=validatePreparedDetailCacheYear(raw);assertDetailCacheWrite(p.environment,principal);
  if(p.sourcePin!==pin(p.environment,p.pins))throw Error('DETAIL_CACHE_PIN_MISMATCH');
  if(stageChunk!==undefined&&(p.environment!=='STAGING'||!stageChunk||typeof stageChunk!=='object'
    ||Object.keys(stageChunk).length!==1||!Object.hasOwn(stageChunk,'offset')||!Number.isInteger(stageChunk.offset)
    ||stageChunk.offset<0||stageChunk.offset>9||stageChunk.offset%3!==0))throw Error('DETAIL_CACHE_CHUNK_INVALID');
  const publicationRows=stageChunk===undefined?p.rows:p.rows.slice(stageChunk.offset,stageChunk.offset+3);
  // Pure, operation-local work on the detached, fully validated package only.
  // Production keeps its original transport and in-TX comparison unchanged.
  const stageRows=p.environment==='STAGING'?publicationRows.map(r=>{
    const validated=validateDetailCacheRow(r);
    const {preparedAt:_at,seal:_seal,...body}=validated,{report:_report,...metadata}=validated;
    return {payload:JSON.stringify(validated),bodyHash:sourceHash(body),metadataHash:sourceHash(metadata),validated};
  }):null;
  const db=await database();
  return db.$transaction(async tx=>{
    await identity(tx,p.environment,false);await owner(tx,principal,true);
    await tx.$queryRawUnsafe(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1`,LOCK[p.environment]);
    if(!await detailCacheInstalled(tx,p.environment))throw Error('DETAIL_CACHE_INSTALLATION_REQUIRED');
    const publicationHeadsMap=p.environment==='STAGING'?await publicationHeads(tx,p.environment,p.rows.map(r=>r.period)):null;
    for(const r of p.rows) {
      const h=publicationHeadsMap?publicationHeadsMap.get(r.period):await head(tx,p.environment,r.period);
      if(!h||sourceHash(h)!==sourceHash(r.head))throw Error('DETAIL_CACHE_SOURCE_CHANGED');
    }
    const pins=await sourcePins(tx,p.environment,p.environment==='STAGING');
    if(sourceHash(pins)!==sourceHash(p.pins)||pin(p.environment,pins)!==p.sourcePin)throw Error('DETAIL_CACHE_SOURCE_CHANGED');
    await owner(tx,principal,true);assertDetailCacheWrite(p.environment,principal);
    if (beforeInsert) await beforeInsert(tx);
    // A durable worker checkpoint and this bounded slice commit together. All
    // twelve heads/pins above remain fenced; readers never serve a partial year.
    for(const [index,r] of publicationRows.entries()) {
      const prepared=stageRows?.[index];let stored:any[],proven:typeof r|undefined;
      if(prepared) {
        stored=await tx.$queryRawUnsafe<any[]>(`INSERT INTO ${TABLE}
          (environment,scope_hash,revision,period,mode,head_id,head_version,head_hash,source_pin,engine,schema_version,conversion_version,report_hash,payload,prepared_at,actor_id)
          VALUES($1,$2,$3::bigint,$4,$5,$6::uuid,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::timestamptz,3) ON CONFLICT DO NOTHING
          RETURNING (payload - 'preparedAt' - 'seal' = $14::jsonb - 'preparedAt' - 'seal') AS "bodyMatches",
            payload - 'report' AS metadata,report_hash AS hash`,
          r.environment,r.scope,r.head.revision,r.period,r.mode,r.head.id,r.head.version,r.head.hash,r.sourcePin,r.engine,r.schema,r.conversion,r.reportHash,prepared.payload,r.preparedAt);
        if(!stored.length)stored=await tx.$queryRawUnsafe<any[]>(`SELECT
          (payload - 'preparedAt' - 'seal' = $9::jsonb - 'preparedAt' - 'seal') AS "bodyMatches",
          payload - 'report' AS metadata,report_hash AS hash FROM ${TABLE}
          WHERE environment=$1 AND scope_hash=$2 AND revision=$3::bigint AND period=$4 AND mode=$5 AND engine=$6 AND schema_version=$7 AND conversion_version=$8 LIMIT 1`,
          r.environment,r.scope,r.head.revision,r.period,r.mode,r.engine,r.schema,r.conversion,prepared.payload);
        // SQL equality is a sufficient proof, not a replacement replay rule:
        // jsonb numeric precision can differ from JSON.parse. A false/absent
        // result therefore takes the original full-payload validation path.
        if(stored[0]?.bodyMatches===true) {
          // Reuse the SAME validator's detached result only if every stored
          // metadata field (including preparedAt/seal) and hash is identical.
          // Invalid/different metadata retains the original error precedence.
          let exact=false;
          try { exact=stored[0].hash===r.reportHash&&sourceHash(stored[0].metadata)===prepared.metadataHash; } catch { /* original validator below */ }
          if(exact)proven=prepared.validated;
          stored=[{payload:proven??{...stored[0].metadata,report:r.report},hash:stored[0].hash}];
        }
        else stored=await tx.$queryRawUnsafe<any[]>(`SELECT payload,report_hash AS hash FROM ${TABLE}
          WHERE environment=$1 AND scope_hash=$2 AND revision=$3::bigint AND period=$4 AND mode=$5 AND engine=$6 AND schema_version=$7 AND conversion_version=$8 LIMIT 1`,
          r.environment,r.scope,r.head.revision,r.period,r.mode,r.engine,r.schema,r.conversion);
      } else {
        await tx.$executeRawUnsafe(`INSERT INTO ${TABLE}
        (environment,scope_hash,revision,period,mode,head_id,head_version,head_hash,source_pin,engine,schema_version,conversion_version,report_hash,payload,prepared_at,actor_id)
        VALUES($1,$2,$3::bigint,$4,$5,$6::uuid,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::timestamptz,3) ON CONFLICT DO NOTHING`,
          r.environment,r.scope,r.head.revision,r.period,r.mode,r.head.id,r.head.version,r.head.hash,r.sourcePin,r.engine,r.schema,r.conversion,r.reportHash,JSON.stringify(r),r.preparedAt);
        stored=await tx.$queryRawUnsafe<any[]>(`SELECT payload,report_hash AS hash FROM ${TABLE}
        WHERE environment=$1 AND scope_hash=$2 AND revision=$3::bigint AND period=$4 AND mode=$5 AND engine=$6 AND schema_version=$7 AND conversion_version=$8 LIMIT 1`,
          r.environment,r.scope,r.head.revision,r.period,r.mode,r.engine,r.schema,r.conversion);
      }
      const old=proven??validateDetailCacheRow(stored[0]?.payload);
      const {preparedAt:_oldAt,seal:_oldSeal,...oldBody}=old,{preparedAt:_newAt,seal:_newSeal,...newBody}=r;
      if(stored[0].hash!==r.reportHash||(proven?prepared!.bodyHash:sourceHash(oldBody))!==(prepared?prepared.bodyHash:sourceHash(newBody)))throw Error('DETAIL_CACHE_PUBLICATION_CONFLICT');
    }
    return {published:true,revision:p.revision,mode:p.mode,periods:publicationRows.map(r=>r.period),parityHashes:publicationRows.map(r=>({period:r.period,hash:r.parityHash}))};
  },{isolationLevel:'ReadCommitted',timeout:p.environment==='STAGING'?60_000:120_000,maxWait:15_000});
}
