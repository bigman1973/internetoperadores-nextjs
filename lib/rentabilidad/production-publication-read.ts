import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { RentabilidadError, sourceHash } from './types';
import { validateDraxtonBillingSupplement } from './draxton-facturacion-suplemento';

export const PRODUCTION_ANALYTICAL_SCHEMA='io-rentabilidad-production-release-20261203-v1' as const;
const hash=z.string().regex(/^[a-f0-9]{64}$/),date=z.string().datetime({offset:true});
const snapshotSchema=z.object({id:z.string().uuid(),month:z.enum(['2026-10','2026-11']),kind:z.literal('PROYECCION'),version:z.number().int().positive(),sourceHash:hash,payload:z.record(z.unknown()),createdAt:date}).strict();
export type ProductionAnalyticalSnapshot={id:string;month:'2026-10'|'2026-11';kind:'PROYECCION';version:number;sourceHash:string;payload:Record<string,unknown>;createdAt:string};
const PRIVATE_KEY=/^(employeeId|empleadoId|staffKey|people|payroll|nominas|nóminas|monthlyCostCents|currentConfig|imputacionesByMonth|draxtonCostsByMonth|salary|salario|costeTotalEmpresa|coste_total_empresa|simulationToken|requestHash|password|secret|accessToken|refreshToken|iban|cuentaCargo)$/i;
/** Fail closed for private material. Hash-only sourcePrivate and public personal aggregates are allowed. */
export function assertPublicAnalyticalPayload(value:unknown,depth=0):void {
  if(depth>30)throw new RentabilidadError('RENTABILIDAD_PUBLICATION_INVALID',409);
  if(Array.isArray(value)){if(value.length>100000)throw new RentabilidadError('RENTABILIDAD_PUBLICATION_INVALID',409);for(const v of value)assertPublicAnalyticalPayload(v,depth+1);return;}
  if(value && typeof value==='object')for(const [key,v] of Object.entries(value)) {
    if(PRIVATE_KEY.test(key) || ['__proto__','constructor','prototype'].includes(key))throw new RentabilidadError('RENTABILIDAD_PUBLICATION_PRIVATE_DATA',409);
    assertPublicAnalyticalPayload(v,depth+1);
  }
}
export function validateProductionAnalyticalPayload(raw:unknown) {
  const input=z.object({schema:z.literal(PRODUCTION_ANALYTICAL_SCHEMA),references:z.array(z.unknown()).max(1),snapshots:z.array(snapshotSchema).max(2),batch:z.record(z.unknown())}).strict().parse(raw);
  assertPublicAnalyticalPayload(input);
  const references=input.references.map(validateDraxtonBillingSupplement);
  if(new Set(input.snapshots.map(s=>s.month)).size!==input.snapshots.length)throw new RentabilidadError('RENTABILIDAD_PUBLICATION_INVALID',409);
  const snapshots=input.snapshots.map(s=>{
    if(s.payload.period!==s.month || s.payload.mode!=='real')throw new RentabilidadError('RENTABILIDAD_PUBLICATION_INVALID',409);
    const {generatedAt:ignored,runs:ignoredRuns,snapshots:ignoredSnapshots,...semantic}=s.payload;
    if(sourceHash({month:s.month,kind:s.kind,semantic})!==s.sourceHash)throw new RentabilidadError('RENTABILIDAD_PUBLICATION_HASH_MISMATCH',409);
    return s as ProductionAnalyticalSnapshot;
  });
  return {schema:PRODUCTION_ANALYTICAL_SCHEMA,references,snapshots,batch:input.batch};
}
/** Caller authenticates identity and readonly; deliberately no store dependency/circular import.
 * No table yet means no publication. Invalid latest envelope must not silently fall back to stale data. */
export async function readProductionAnalyticalEnvelope(tx:Pick<Prisma.TransactionClient,'$queryRaw'>) {
  const available=await tx.$queryRaw<Array<{available:boolean}>>(Prisma.sql`SELECT to_regclass('public.rentabilidad_publicaciones_analiticas') IS NOT NULL AS available LIMIT 1`);
  if(!available[0]?.available)return null;
  const rows=await tx.$queryRaw<Array<{id:string;version:number;manifestHash:string;payload:unknown;createdAt:Date|string}>>(Prisma.sql`
    SELECT id,version,manifest_hash AS "manifestHash",payload,created_at AS "createdAt"
    FROM rentabilidad_publicaciones_analiticas ORDER BY version DESC,id DESC LIMIT 1`);
  if(!rows.length)return null;
  const row=rows[0];z.string().uuid().parse(row.id);z.number().int().positive().parse(row.version);hash.parse(row.manifestHash);
  const createdAt=row.createdAt instanceof Date?row.createdAt.toISOString():date.parse(row.createdAt);
  return {id:row.id,version:row.version,manifestHash:row.manifestHash,createdAt,...validateProductionAnalyticalPayload(row.payload)};
}
export function mergeProductionAnalyticalSnapshots(existing:any[],published:ProductionAnalyticalSnapshot[],month?:string) {
  const selected=published.filter(s=>!month||s.month===month),keys=new Set(selected.map(s=>`${s.month}:${s.kind}`));
  return [...selected,...existing.filter(s=>!keys.has(`${s.month}:${s.kind}`))];
}
