import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { installationTransaction } from './instalaciones-runtime';
import { monthSchema, sourceHash, RentabilidadError } from './types';
import { INSTALLATION_ESTIMATE_KEY, installationRuleSchema, effectiveInstallationRule, pendingInstallationMargins, VICTOR_INSTALLATION_PROPOSAL, type InstallationRuleVersion } from './instalaciones-estimacion';
import { installationVersionConflict, type InstallationEnvironment } from './instalaciones-persistencia';

type Query = (sql: string, args?: unknown[]) => Promise<any[]>;
const POLICY = 'installation-estimate-20261205-v1';
export { readInstallationRules } from './instalaciones-estimacion-read';
import { readInstallationRules, INSTALLATION_RULE_POLICY } from './instalaciones-estimacion-read';
const transaction = installationTransaction;
export async function getInstallationRules(month:string,actorId:number) {
  monthSchema.parse(month);
  return transaction(actorId,false,async(_tx,q,mode)=>{
    const history=await readInstallationRules(q,mode),current=effectiveInstallationRule(history,month);
    return {month,currentConfig:current ?? {effectiveFrom:month,installationMargins:pendingInstallationMargins(),provenance:'Sin versión guardada · pendiente'},history,headVersion:Math.max(0,...history.map(v=>v.version)),authorizedProposal:VICTOR_INSTALLATION_PROPOSAL};
  });
}
function token(value:unknown):string {
  const secret=process.env.NEXTAUTH_SECRET;
  if(!secret || secret.length<32) throw new RentabilidadError('IMPUTACIONES_TOKEN_UNAVAILABLE',503);
  return createHmac('sha256',secret).update(sourceHash({policy:POLICY,value})).digest('hex');
}
async function prepare(q:Query,month:string,config:ReturnType<typeof installationRuleSchema.parse>,actorId:number,headVersion:number,expectedReadOnly:'on'|'off'='on',environment:InstallationEnvironment='PRODUCTION') {
  if(config.effectiveFrom>month) throw new RentabilidadError('IMPUTACIONES_EFFECTIVE_AFTER_MONTH',400);
  if(!Number.isSafeInteger(headVersion)||headVersion<0||headVersion>2147483646) throw new RentabilidadError('INSTALLATION_ESTIMATE_VERSION_CONFLICT',409);
  const versions=await readInstallationRules(q,environment);
  if(Math.max(0,...versions.map(v=>v.version))!==headVersion) throw new RentabilidadError('INSTALLATION_ESTIMATE_VERSION_CONFLICT',409);
  const {installationContext}=await import('./instalaciones-context');
  const context=await installationContext(q,month);
  const {report,photo,publicationHead}=context;
  // READ ONLY analytical simulation of the native source with candidate versions. Never persist these blocks.
  const { readBusinessBlocksSource }=await import('./bloques-reader');
  // Version order resolves ties. Fixed simulation marker is not a historical
  // createdAt: the real database assigns created_at only when owner confirms.
  const candidate:InstallationRuleVersion={...config,version:headVersion+1,actorId,createdAt:'SIMULATION_NOT_PERSISTED'};
  const blocks=await readBusinessBlocksSource(q,report,{...context.options,installationRules:[...versions,candidate],expectedReadOnly});
  const previousHash=versions[0]?.hash??null;
  const commitment={actorId,month,config,headVersion,previousHash,publicationHead,photo,classificationHash:blocks.source.classificationHash};
  const selected=blocks.selected,inst=selected.blocks.find(b=>b.id==='INSTALACIONES_PROYECTOS')!;
  return {previousHash,sourceFingerprint:sourceHash(commitment),simulationToken:token(commitment),simulation:{month,installation:inst,consolidated:selected.total,notes:['Simulación derivada de fuentes nativas aceptadas actuales; no modifica ventas, compras, personal, licencias ni mayorista.','Guardar sólo activa la versión con su vigencia; los parciales sin BASE de venta acreditada permanecen pendientes.']}};
}
export async function simulateInstallationRules(month:string,raw:unknown,headVersion:number,actorId:number) {
  monthSchema.parse(month);const config=installationRuleSchema.parse(raw);
  return transaction(actorId,false,(_tx,q,mode)=>prepare(q,month,config,actorId,headVersion,'on',mode));
}
export async function saveInstallationRules(month:string,raw:unknown,headVersion:number,simulationToken:string,confirmation:string,actorId:number) {
  monthSchema.parse(month);const config=installationRuleSchema.parse(raw);
  if(confirmation!=='GUARDAR_ESTIMACION_INSTALACIONES' || !/^[a-f0-9]{64}$/.test(simulationToken)) throw new RentabilidadError('IMPUTACIONES_CONFIRMATION_REQUIRED',400);
  try { return await transaction(actorId,true,async(tx,q,mode)=>{
    // Re-evaluate SELECT-only native projection under the writer lock. Verify
    // actual transaction mode off explicitly; never forge READ ONLY metadata.
    const prepared=await prepare(q,month,config,actorId,headVersion,'off',mode);
    if(!timingSafeEqual(Buffer.from(simulationToken,'hex'),Buffer.from(prepared.simulationToken,'hex'))) throw new RentabilidadError('INSTALLATION_ESTIMATE_PREVIEW_CHANGED',409);
    const payload={policy:POLICY,config,actorId,actorLabel:'Víctor',previousHash:prepared.previousHash,sourceFingerprint:prepared.sourceFingerprint,simulationToken,simulation:prepared.simulation};
    if(mode==='STAGING') {
      await tx.$executeRawUnsafe("INSERT INTO rentabilidad_versiones (id,kind,stable_key,version,source_hash,payload,actor_id) VALUES ($1,'reference',$2,$3,$4,$5::jsonb,$6)",randomUUID(),INSTALLATION_ESTIMATE_KEY,headVersion+1,sourceHash(payload),JSON.stringify(payload),actorId);
    } else {
      await tx.$executeRawUnsafe("INSERT INTO rentabilidad_instalaciones_versiones (id,kind,stable_key,version,source_hash,payload,actor_id) VALUES ($1,'reference',$2,$3,$4,$5::jsonb,$6)",randomUUID(),INSTALLATION_ESTIMATE_KEY,headVersion+1,sourceHash(payload),JSON.stringify(payload),actorId);
    }
    return {saved:true,version:headVersion+1};
  }); } catch(e) {
    if(e instanceof RentabilidadError) throw e;
    if(installationVersionConflict(e)) throw new RentabilidadError('INSTALLATION_ESTIMATE_VERSION_CONFLICT',409);
    throw new RentabilidadError('INSTALLATION_ESTIMATE_SAVE_UNAVAILABLE',503);
  }
}
