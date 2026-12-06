import { RentabilidadError } from './types';
import { assertRentabilidadConfiguration } from './store';
import { assertMayoristaOwner, assertMayoristaSession } from './mayorista';

/** This exception belongs only to the two installation endpoints, never general writers. */
export function assertInstallationRuntime(env: Record<string,string|undefined> = process.env): 'STAGING'|'PRODUCTION' {
  if (env.VERCEL_ENV !== 'production') {
    assertRentabilidadConfiguration(env);
    if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.RENTABILIDAD_ENABLED !== '1') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED',404);
    return 'STAGING';
  }
  let exact=false;
  try { const u=new URL(env.DATABASE_URL??''); exact=['postgres:','postgresql:'].includes(u.protocol)&&u.hostname==='yamanote.proxy.rlwy.net'&&u.port==='34880'&&u.pathname==='/railway'&&decodeURIComponent(u.username)==='postgres'; } catch { /* closed */ }
  if (!exact || env.RENTABILIDAD_ENABLED!=='1' || env.RENTABILIDAD_PRODUCTION_READ_ONLY!=='1' || env.FINANCE_EXTERNAL_ACTIONS_DISABLED!=='1' || env.FINANCE_STAGING_SANDBOX==='1' || env.AREA4_OWNER_USER_ID!=='3') throw new RentabilidadError('INSTALLATION_PRODUCTION_REQUIRED',404);
  return 'PRODUCTION';
}
export function assertInstallationOwner(actorId:number) {
  const mode=assertInstallationRuntime(); assertMayoristaOwner(actorId);
  if(mode==='PRODUCTION'&&actorId!==3) throw new RentabilidadError('INSTALLATION_OWNER_REQUIRED',403);
}
export function assertInstallationSession(auth:{userId:number;session:any}) { assertMayoristaSession(auth); assertInstallationOwner(auth.userId); }
export function assertInstallationWrite() {
  assertInstallationRuntime();
  if(process.env.FINANCE_DEPLOYMENT_READ_ONLY==='1'||process.env.IO_PRODUCTION_READ_ONLY==='1') throw new RentabilidadError('RENTABILIDAD_READ_ONLY',403);
}
export async function installationTransaction<T>(actorId:number,write:boolean,op:(tx:any,q:(sql:string,args?:unknown[])=>Promise<any[]>,mode:'STAGING'|'PRODUCTION')=>Promise<T>):Promise<T> {
  const mode=assertInstallationRuntime(); assertInstallationOwner(actorId); if(write)assertInstallationWrite();
  const {prisma}=await import('../prisma');
  return prisma.$transaction(async tx=>{
    if(!write)await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const q=(sql:string,args:unknown[]=[])=>tx.$queryRawUnsafe<any[]>(sql,...args);
    const rows=await q("SELECT current_database() AS db,current_user AS usuario,current_setting('transaction_read_only') AS readonly,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1");
    if(rows.length!==1||rows[0].db!==(mode==='PRODUCTION'?'railway':'io_staging_finanzas')||rows[0].usuario!==(mode==='PRODUCTION'?'postgres':'io_staging_finanzas')||rows[0].readonly!==(write?'off':'on')||rows[0].isolation!==(write?'serializable':'repeatable read')||rows[0].replication!=='origin')throw new RentabilidadError('INSTALLATION_DATABASE_IDENTITY_REQUIRED',403);
    const actors=await q(`SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1${write?' FOR SHARE':''}`,[actorId]);
    if(actors.length!==1||actors[0].id!==actorId)throw new RentabilidadError('INSTALLATION_OWNER_REQUIRED',403);
    if(write)await q("SELECT pg_advisory_xact_lock(hashtextextended('rentabilidad:writer:v1',0))::text AS locked LIMIT 1");
    return op(tx,q,mode);
  },{isolationLevel:write?'Serializable':'RepeatableRead',timeout:60000,maxWait:15000});
}
