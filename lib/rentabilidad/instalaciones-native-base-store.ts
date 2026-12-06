import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { monthSchema, sourceHash, RentabilidadError } from './types';
import { mayoristaSaleIdSchema } from './mayorista';
import { saleCostCoverageSchema, validateSaleCostCoverage } from './instalaciones-estimacion';
import { installationTransaction } from './instalaciones-runtime';
import { installationContext } from './instalaciones-context';
import { readBusinessBlocksSource } from './bloques-reader';
import { readNativeInstallationBase, readNativeInstallationBaseHistory, nativeBaseKey, nativeBasePayloadSchema, nativeInstallationCostProof, NATIVE_INSTALLATION_BASE_POLICY, type NativeInstallationSource } from './instalaciones-native-base';
import { installationVersionConflict, type InstallationEnvironment } from './instalaciones-persistencia';

const sha=z.string().regex(/^[a-f0-9]{64}$/);
export const nativeBaseInputSchema=z.object({action:z.enum(['SIMULAR','GUARDAR']),month:monthSchema,saleId:mayoristaSaleIdSchema,
  coverage:saleCostCoverageSchema.nullable(),reason:z.string().trim().min(10).max(2000),expectedVersion:z.number().int().nonnegative().max(2147483646),expectedHash:sha.nullable(),
  simulationToken:sha.optional(),confirmation:z.literal('GUARDAR_BASE_INSTALACIONES').optional()}).strict();
type Input=z.infer<typeof nativeBaseInputSchema>;
function fail(code:string):never{throw new RentabilidadError(`INSTALLATION_NATIVE_BASE_${code}`,409);}
function sign(value:unknown){const secret=process.env.NEXTAUTH_SECRET;if(!secret||secret.length<32)throw new RentabilidadError('IMPUTACIONES_TOKEN_UNAVAILABLE',503);return createHmac('sha256',secret).update(sourceHash({policy:NATIVE_INSTALLATION_BASE_POLICY,value})).digest('hex');}
async function prepare(q:(sql:string,args?:unknown[])=>Promise<any[]>,month:string,actorId:number,input?:Input,expectedReadOnly:'on'|'off'='on',environment:InstallationEnvironment='PRODUCTION') {
  const context=await installationContext(q,month),decisions=await readNativeInstallationBase(q,environment);
  let native:NativeInstallationSource|undefined;
  const baseline=await readBusinessBlocksSource(q,context.report,{...context.options,expectedReadOnly,nativeBaseDecisions:decisions,captureNative:s=>{native=s;}});
  if(!native)fail('SOURCE_PENDING');
  const candidates=baseline.documents.filter(d=>d.block==='INSTALACIONES_PROYECTOS'&&d.date.slice(0,7)===month).map(d=>{
    const sale=native!.sales.find(s=>s.id===d.id)!;const proof=nativeInstallationCostProof(sale,native!.purchases,native!.links);
    return {saleId:d.id,number:d.number,income:d.income,costCents:proof.costCents,baseCents:proof.baseCents,eligible:proof.valid,current:decisions.find(x=>x.saleId===d.id)??null};
  });
  if(!input){
    const historyRows=(await readNativeInstallationBaseHistory(q,environment)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.saleId.localeCompare(b.saleId)||b.version-a.version);
    const history=historyRows.slice(0,500);
    return {month,candidates,history,hasMoreHistory:historyRows.length>500,notes:['Sólo acreditación BASE de costes ya vinculados nativamente. No crea compras, vínculos, matcher ni líneas ISP. Sin vínculos válidos: pendiente.']};}
  const current=decisions.find(d=>d.saleId===input.saleId)??null;
  if(input.expectedVersion!==(current?.version??0)||input.expectedHash!==(current?.hash??null))fail('VERSION_CONFLICT');
  const row=candidates.find(c=>c.saleId===input.saleId);if(!row)fail('OUTSIDE_INSTALLATIONS');
  const sale=native.sales.find(s=>s.id===input.saleId)!;const proof=nativeInstallationCostProof(sale,native.purchases,native.links);
  if(input.coverage){if(!proof.valid)fail('NATIVE_COST_PENDING');validateSaleCostCoverage(input.coverage,proof.baseCents!,proof.count);}
  const draft={policy:NATIVE_INSTALLATION_BASE_POLICY,saleId:input.saleId,coverage:input.coverage,reason:input.reason,sourceFingerprint:proof.fingerprint,previousHash:current?.hash??null,actorId,actorLabel:'Víctor' as const};
  const simulationToken=sign({actorId,input:{month,saleId:input.saleId,coverage:input.coverage,reason:input.reason,expectedVersion:input.expectedVersion,expectedHash:input.expectedHash},sourceFingerprint:proof.fingerprint,classificationHash:baseline.source.classificationHash,publicationHead:context.publicationHead,photo:context.photo});
  const payload=nativeBasePayloadSchema.parse({...draft,simulationToken});
  const candidate={...payload,version:(current?.version??0)+1,hash:sourceHash(payload),createdAt:'SIMULATION_NOT_PERSISTED'};
  const blocks=await readBusinessBlocksSource(q,context.report,{...context.options,expectedReadOnly,nativeBaseDecisions:[...decisions.filter(d=>d.saleId!==input.saleId),candidate]});
  const document=blocks.documents.find(d=>d.id===input.saleId)!;
  return {month,payload,simulationToken,simulation:{saleId:input.saleId,income:document.income,cost:document.cost,margin:document.margin,costLabel:document.costLabel??'PENDIENTE',installation:blocks.selected.blocks.find(b=>b.id==='INSTALACIONES_PROYECTOS'),consolidated:blocks.selected.total}};
}
export async function getNativeInstallationBase(month:string,actorId:number){monthSchema.parse(month);return installationTransaction(actorId,false,(_tx,q,mode)=>prepare(q,month,actorId,undefined,'on',mode));}
export async function simulateNativeInstallationBase(raw:unknown,actorId:number){const input=nativeBaseInputSchema.parse(raw);if(input.action!=='SIMULAR')throw new RentabilidadError('INVALID_ACTION',400);return installationTransaction(actorId,false,(_tx,q,mode)=>prepare(q,input.month,actorId,input,'on',mode));}
export async function saveNativeInstallationBase(raw:unknown,actorId:number){
  const input=nativeBaseInputSchema.parse(raw);if(input.action!=='GUARDAR'||input.confirmation!=='GUARDAR_BASE_INSTALACIONES'||!input.simulationToken)throw new RentabilidadError('IMPUTACIONES_CONFIRMATION_REQUIRED',400);
  try{return await installationTransaction(actorId,true,async(tx,q,mode)=>{
    const prepared=await prepare(q,input.month,actorId,input,'off',mode);
    if(!('simulationToken' in prepared)||!timingSafeEqual(Buffer.from(input.simulationToken!,'hex'),Buffer.from(prepared.simulationToken!,'hex')))fail('PREVIEW_CHANGED');
    const payload=prepared.payload!,version=input.expectedVersion+1;
    if(mode==='STAGING') {
      await tx.$executeRawUnsafe("INSERT INTO rentabilidad_versiones(id,kind,stable_key,version,source_hash,payload,actor_id) VALUES($1,'reference',$2,$3,$4,$5::jsonb,$6)",randomUUID(),nativeBaseKey(input.saleId),version,sourceHash(payload),JSON.stringify(payload),actorId);
    } else {
      await tx.$executeRawUnsafe("INSERT INTO rentabilidad_instalaciones_versiones(id,kind,stable_key,version,source_hash,payload,actor_id) VALUES($1,'reference',$2,$3,$4,$5::jsonb,$6)",randomUUID(),nativeBaseKey(input.saleId),version,sourceHash(payload),JSON.stringify(payload),actorId);
    }
    return {saved:true,version};
  });}catch(e){if(e instanceof RentabilidadError)throw e;if(installationVersionConflict(e))fail('VERSION_CONFLICT');throw new RentabilidadError('INSTALLATION_NATIVE_BASE_SAVE_UNAVAILABLE',503);}
}
