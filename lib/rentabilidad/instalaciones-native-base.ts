import { z } from 'zod';
import { sourceHash, RentabilidadError } from './types';
import { mayoristaBaseCents, mayoristaSaleIdSchema } from './mayorista';
import { validateBusinessLinks, isValidatedBusinessPurchase, type NativeSale, type NativePurchase, type NativeLink, type BusinessBlocksInput } from './bloques';
import { saleCostCoverageSchema, validateSaleCostCoverage } from './instalaciones-estimacion';
import { validateInstallationHistory, installationVersionsTable, type InstallationEnvironment, type InstallationVersionRow, type InstallationQuery } from './instalaciones-persistencia';

export const NATIVE_INSTALLATION_BASE_POLICY='installation-native-base-20261206-v1';
export const nativeBaseKey=(id:string)=>`inst-native-base:${mayoristaSaleIdSchema.parse(id)}`;
const sha=z.string().regex(/^[a-f0-9]{64}$/);
export const nativeBasePayloadSchema=z.object({policy:z.literal(NATIVE_INSTALLATION_BASE_POLICY),saleId:mayoristaSaleIdSchema,
  coverage:saleCostCoverageSchema.nullable(),reason:z.string().trim().min(10).max(2000),sourceFingerprint:sha,
  actorId:z.number().int().positive().max(2147483647),actorLabel:z.literal('Víctor'),simulationToken:sha,previousHash:sha.nullable().optional()}).strict();
export type NativeBaseDecision=z.infer<typeof nativeBasePayloadSchema>&{version:number;hash:string;createdAt:string};
export type NativeInstallationSource={sales:NativeSale[];purchases:NativePurchase[];links:NativeLink[]};
/** Existing native purchase percentages are NOT sale coverage. This proof attests only cost and graph identity. */
export function nativeInstallationCostProof(sale:NativeSale,purchases:NativePurchase[],links:NativeLink[]) {
  const base=mayoristaBaseCents(String(sale.base));
  const own=links.filter(l=>l.issuedId===sale.issuedId && !!sale.issuedId);
  const ids=new Set(own.map(l=>l.purchaseId));
  const competition=links.filter(l=>ids.has(l.purchaseId)).slice().sort((a,b)=>a.id.localeCompare(b.id));
  const sourcePurchases=purchases.filter(p=>ids.has(p.id)).slice().sort((a,b)=>a.id.localeCompare(b.id));
  const graph=validateBusinessLinks(competition,sourcePurchases);
  const values=own.map(l=>graph.costs.get(l.id));
  const valid=base!==null&&base>0&&!sale.identityConflict&&!['ANULADA','BORRADOR'].includes(sale.state??'')&&own.length>0
    &&!graph.invalid.length&&values.every(v=>v!==undefined&&Number.isSafeInteger(Math.round(v*100))&&v>0)
    &&own.every(l=>{const p=sourcePurchases.find(p=>p.id===l.purchaseId);return !!p&&isValidatedBusinessPurchase(p)&&!!p.date&&p.date<=sale.date;});
  const sum=values.reduce<bigint>((s,v)=>s+BigInt(Math.round((v??0)*100)),BigInt(0));
  const costCents=valid&&sum<=BigInt(Number.MAX_SAFE_INTEGER)?Number(sum):null;
  const saleIdentity={id:sale.id,nativeId:sale.nativeId,issuedId:sale.issuedId,number:sale.number,series:sale.series,date:sale.date,base:sale.base,idCliente:sale.idCliente??null,clientName:sale.clientName,state:sale.state??null,identityConflict:!!sale.identityConflict};
  return {baseCents:base,costCents,count:own.length,valid:costCents!==null,
    fingerprint:sourceHash(JSON.parse(JSON.stringify({policy:NATIVE_INSTALLATION_BASE_POLICY,sale:saleIdentity,links:competition,purchases:sourcePurchases}))) };
}
export async function readNativeInstallationBaseHistory(query:InstallationQuery,environment:InstallationEnvironment='PRODUCTION'):Promise<NativeBaseDecision[]> {
  const table=installationVersionsTable(environment);
  const rows:InstallationVersionRow[]=[];
  for(let offset=0;offset<100000;offset+=500){
    const page=await query(`SELECT stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "createdAt",payload FROM ${table} WHERE kind='reference' AND left(stable_key,17)='inst-native-base:' ORDER BY stable_key,version DESC LIMIT 500 OFFSET ${offset}`);
    rows.push(...page);
    if(page.length===500)continue;
    validateInstallationHistory(rows,'INSTALLATION_NATIVE_BASE_HISTORY_INVALID',environment);
    return rows.map(r=>{
      try {
        const p=nativeBasePayloadSchema.parse(r.payload);
        if(r.key!==nativeBaseKey(p.saleId))throw Error('INVALID_KEY');
        return {...p,version:r.version,hash:r.hash,createdAt:new Date(r.createdAt).toISOString()};
      } catch {throw new RentabilidadError('INSTALLATION_NATIVE_BASE_HISTORY_INVALID',409);}
    });
  }
  throw new RentabilidadError('INSTALLATION_NATIVE_BASE_HISTORY_INCOMPLETE',409);
}
export async function readNativeInstallationBase(query:InstallationQuery,environment:InstallationEnvironment='PRODUCTION'):Promise<NativeBaseDecision[]> {
  const history=await readNativeInstallationBaseHistory(query,environment),seen=new Set<string>();
  return history.filter(d=>{if(seen.has(d.saleId))return false;seen.add(d.saleId);return true;});
}
export function nativeInstallationManual(source:NativeInstallationSource,decisions:NativeBaseDecision[]):NonNullable<BusinessBlocksInput['installationManualBySale']> {
  const result:NonNullable<BusinessBlocksInput['installationManualBySale']>={};
  for(const d of decisions){
    const sale=source.sales.find(s=>s.id===d.saleId);
    const proof=sale?nativeInstallationCostProof(sale,source.purchases,source.links):null;
    let valid=!!proof?.valid&&proof.fingerprint===d.sourceFingerprint;
    if(d.coverage){try{validateSaleCostCoverage(d.coverage,proof?.baseCents??0,proof?.count??0);}catch{valid=false;}}
    // Removing coverage restores pending native links; it never removes invoice/link history.
    if(!d.coverage)continue;
    result[d.saleId]={valid,costCents:proof?.costCents??0,count:proof?.count??0,coverage:d.coverage,hash:d.hash,version:d.version,nativeLinksCovered:valid};
  }
  return result;
}
