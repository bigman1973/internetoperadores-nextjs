import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { monthSchema, RentabilidadError } from '@/lib/rentabilidad/types';
import { redComponentesConfigSchema } from '@/lib/rentabilidad/red-componentes';
import { assertRedComponentesRuntime, getRedComponentesConfig, simulateRedComponentes, saveRedComponentes } from '@/lib/rentabilidad/red-componentes-store';
import { reply, failure, readJson } from '../_shared';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=300;
const inputSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('SIMULAR'),month:monthSchema,config:redComponentesConfigSchema}).strict(),
  z.object({action:z.literal('GUARDAR'),month:monthSchema,config:redComponentesConfigSchema,simulationToken:z.string().regex(/^[a-f0-9]{64}$/),confirmation:z.literal('GUARDAR_RED_COMPONENTES')}).strict(),
]);
function gate(req:NextRequest) {
  assertRedComponentesRuntime();
  for(const key of ['x-io-acting-session','x-io-impersonation-context','x-io-actor-id','x-io-target-id','x-io-admin-id','x-io-effective-role','x-io-user-id'])if(req.headers.has(key))throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
}
export async function GET(req:NextRequest) {
  try {
    gate(req);const auth=await requireRentabilidadAdmin();if('error'in auth)return auth.error;
    const params=req.nextUrl.searchParams;
    if([...params.keys()].some(k=>k!=='month'||params.getAll(k).length!==1))throw new RentabilidadError('RED_COMPONENTES_INVALID_QUERY',400);
    return reply(await getRedComponentesConfig(monthSchema.parse(params.get('month')),auth.userId));
  }catch(error){return failure(error);}
}
export async function POST(req:NextRequest) {
  try {
    gate(req);const auth=await requireRentabilidadAdmin();if('error'in auth)return auth.error;
    const input=inputSchema.parse(await readJson(req));
    if(input.action==='SIMULAR')return reply(await simulateRedComponentes(input.month,input.config,auth.userId));
    const saved=await saveRedComponentes(input.month,input.config,input.simulationToken,input.confirmation,auth.userId);
    // Only derived cache publication, after the confirmed append-only configuration commit.
    // On failure the rule is still saved and live GET reads the new revision; never undo a valid version or retry silently.
    try {
      if(auth.userId!==3)return reply({...saved,pendingRecalculation:true,cacheMessage:'Versión guardada. La lectura usa la nueva matriz; la preparación rápida requiere al propietario.'});
      const year=input.month.slice(0,4);
      const {refreshFastSummaryYear}=await import('@/lib/rentabilidad/fast-summary-store');
      const {prepareDetailCacheYear,publishDetailCacheYear}=await import('@/lib/rentabilidad/detail-cache-store');
      const principal={actorId:3,principalId:3,isImpersonating:false,globalReadOnly:false} as const;
      await refreshFastSummaryYear(year,auth.userId);
      for(const mode of ['real','contratado'] as const)await publishDetailCacheYear(await prepareDetailCacheYear(year,principal,mode),principal);
      return reply({...saved,pendingRecalculation:false,cacheMessage:'Versión guardada y proyecciones mensuales preparadas con la misma revisión.'});
    }catch{return reply({...saved,pendingRecalculation:true,cacheMessage:'Versión guardada. Las cachés rápidas están pendientes; no se ha repetido la publicación.'});}
  }catch(error){return failure(error);}
}
