import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { assertMayoristaRuntime } from './mayorista-store';
import { assertMayoristaOwner } from './mayorista';
import { monthSchema, sourceHash, RentabilidadError } from './types';
import { INSTALLATION_ESTIMATE_KEY, installationRuleSchema, effectiveInstallationRule, pendingInstallationMargins, VICTOR_INSTALLATION_PROPOSAL, type InstallationRuleVersion } from './instalaciones-estimacion';

type Query = (sql: string, args?: unknown[]) => Promise<any[]>;
const POLICY = 'installation-estimate-20261205-v1';
/** Same reference ledger as material, already covered by Stage GET revision trigger. No migration. */
export async function readInstallationRules(query: Query): Promise<InstallationRuleVersion[]> {
  const versions: InstallationRuleVersion[] = [];
  for (let offset=0; offset<100000; offset+=500) {
    const rows = await query(`SELECT version,source_hash AS hash,actor_id AS "actorId",created_at AS "createdAt",payload FROM rentabilidad_versiones WHERE kind='reference' AND stable_key=$1 ORDER BY version DESC LIMIT 500 OFFSET ${offset}`, [INSTALLATION_ESTIMATE_KEY]);
    for (const r of rows) {
      const p = r.payload;
      if (!p || p.policy !== POLICY || sourceHash(p)!==r.hash || p.actorId!==r.actorId || !Number.isSafeInteger(r.version) || r.version<1) throw new RentabilidadError('INSTALLATION_ESTIMATE_HISTORY_INVALID',409);
      const config = installationRuleSchema.parse(p.config);
      versions.push({ ...config, version:r.version, actorId:r.actorId, createdAt:new Date(r.createdAt).toISOString() });
    }
    if (rows.length<500) return versions;
  }
  throw new RentabilidadError('INSTALLATION_ESTIMATE_HISTORY_INCOMPLETE',409);
}
async function transaction<T>(actorId:number, write:boolean, operation:(tx:any,query:Query)=>Promise<T>) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId);
  if(write && process.env.FINANCE_DEPLOYMENT_READ_ONLY==='1') throw new RentabilidadError('RENTABILIDAD_READ_ONLY',403);
  const { prisma } = await import('../prisma');
  return prisma.$transaction(async tx=>{
    if(!write) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const query:Query=(sql,args=[])=>tx.$queryRawUnsafe(sql,...args);
    const identities=await query('SELECT current_database() AS db,current_user AS usuario LIMIT 1');
    if(identities.length!==1 || identities[0].db!=='io_staging_finanzas' || identities[0].usuario!=='io_staging_finanzas') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED',404);
    const actors=await query(`SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1${write?' FOR SHARE':''}`,[actorId]);
    if(actors.length!==1 || actors[0].id!==actorId) throw new RentabilidadError('MAYORISTA_OWNER_REQUIRED',403);
    if(write) await query("SELECT pg_advisory_xact_lock(hashtextextended('rentabilidad:writer:v1',0))::text AS locked LIMIT 1");
    return operation(tx,query);
  },{isolationLevel:write?'Serializable':'RepeatableRead',timeout:60000,maxWait:15000});
}
export async function getInstallationRules(month:string,actorId:number) {
  monthSchema.parse(month);
  return transaction(actorId,false,async(_tx,q)=>{
    const history=await readInstallationRules(q),current=effectiveInstallationRule(history,month);
    return {month,currentConfig:current ?? {effectiveFrom:month,installationMargins:pendingInstallationMargins(),provenance:'Sin versión guardada · pendiente'},history,headVersion:Math.max(0,...history.map(v=>v.version)),authorizedProposal:VICTOR_INSTALLATION_PROPOSAL};
  });
}
function token(value:unknown):string {
  const secret=process.env.NEXTAUTH_SECRET;
  if(!secret || secret.length<32) throw new RentabilidadError('IMPUTACIONES_TOKEN_UNAVAILABLE',503);
  return createHmac('sha256',secret).update(sourceHash({policy:POLICY,value})).digest('hex');
}
async function prepare(q:Query,month:string,config:ReturnType<typeof installationRuleSchema.parse>,actorId:number,headVersion:number,expectedReadOnly:'on'|'off'='on') {
  if(config.effectiveFrom>month) throw new RentabilidadError('IMPUTACIONES_EFFECTIVE_AFTER_MONTH',400);
  const versions=await readInstallationRules(q);
  if(Math.max(0,...versions.map(v=>v.version))!==headVersion) throw new RentabilidadError('INSTALLATION_ESTIMATE_VERSION_CONFLICT',409);
  const photos=await q("SELECT id,version,source_hash AS hash,payload FROM rentabilidad_snapshots WHERE month=$1 AND kind IN ('PROYECCION','CIERRE') ORDER BY (kind='PROYECCION') DESC,version DESC LIMIT 1",[month]);
  if(photos.length!==1) throw new RentabilidadError('INSTALLATION_ESTIMATE_SNAPSHOT_PENDING',409);
  const photo=photos[0],report={...photo.payload,period:month,mode:'real'};
  // READ ONLY analytical simulation of the native source with candidate versions. Never persist these blocks.
  const { readBusinessBlocksSource }=await import('./bloques-reader');
  // Version order resolves ties. Fixed simulation marker is not a historical
  // createdAt: the real database assigns created_at only when owner confirms.
  const candidate:InstallationRuleVersion={...config,version:headVersion+1,actorId,createdAt:'SIMULATION_NOT_PERSISTED'};
  const blocks=await readBusinessBlocksSource(q,report,[...versions,candidate],expectedReadOnly);
  const commitment={actorId,month,config,headVersion,photo:{id:photo.id,version:photo.version,hash:photo.hash},classificationHash:blocks.source.classificationHash};
  const selected=blocks.selected,inst=selected.blocks.find(b=>b.id==='INSTALACIONES_PROYECTOS')!;
  return {simulationToken:token(commitment),simulation:{month,installation:inst,consolidated:selected.total,notes:['Simulación derivada de fuentes Stage actuales; no modifica ventas, compras, personal, licencias ni mayorista.','Guardar sólo activa la versión con su vigencia; los parciales sin BASE de venta acreditada permanecen pendientes.']}};
}
export async function simulateInstallationRules(month:string,raw:unknown,headVersion:number,actorId:number) {
  monthSchema.parse(month);const config=installationRuleSchema.parse(raw);
  return transaction(actorId,false,(_tx,q)=>prepare(q,month,config,actorId,headVersion));
}
export async function saveInstallationRules(month:string,raw:unknown,headVersion:number,simulationToken:string,confirmation:string,actorId:number) {
  monthSchema.parse(month);const config=installationRuleSchema.parse(raw);
  if(confirmation!=='GUARDAR_ESTIMACION_INSTALACIONES' || !/^[a-f0-9]{64}$/.test(simulationToken)) throw new RentabilidadError('IMPUTACIONES_CONFIRMATION_REQUIRED',400);
  try { return await transaction(actorId,true,async(tx,q)=>{
    // Re-evaluate SELECT-only native projection under the writer lock. Verify
    // actual transaction mode off explicitly; never forge READ ONLY metadata.
    const prepared=await prepare(q,month,config,actorId,headVersion,'off');
    if(!timingSafeEqual(Buffer.from(simulationToken,'hex'),Buffer.from(prepared.simulationToken,'hex'))) throw new RentabilidadError('INSTALLATION_ESTIMATE_PREVIEW_CHANGED',409);
    const payload={policy:POLICY,config,actorId,actorLabel:'Víctor',simulationToken,simulation:prepared.simulation};
    await tx.$executeRawUnsafe("INSERT INTO rentabilidad_versiones (id,kind,stable_key,version,source_hash,payload,actor_id) VALUES ($1,'reference',$2,$3,$4,$5::jsonb,$6)",randomUUID(),INSTALLATION_ESTIMATE_KEY,headVersion+1,sourceHash(payload),JSON.stringify(payload),actorId);
    return {saved:true,version:headVersion+1};
  }); } catch(e) {
    if(e instanceof RentabilidadError) throw e;
    const code=(e as any)?.code,sqlCode=(e as any)?.meta?.code;
    if(['P2034','P2002','40001','23505','40P01'].includes(code) || ['40001','23505','40P01'].includes(sqlCode)
      || sqlCode==='23514' && String((e as any)?.meta?.message??'').includes('RENTABILIDAD_VERSION_CONFLICT')) throw new RentabilidadError('INSTALLATION_ESTIMATE_VERSION_CONFLICT',409);
    throw new RentabilidadError('INSTALLATION_ESTIMATE_SAVE_UNAVAILABLE',503);
  }
}
