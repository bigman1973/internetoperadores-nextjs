import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { monthSchema, RentabilidadError } from '@/lib/rentabilidad/types';
import { redComponentesConfigSchema } from '@/lib/rentabilidad/red-componentes';
import { assertRedComponentesRuntime, getRedComponentesConfig, simulateRedComponentes, saveRedComponentes } from '@/lib/rentabilidad/red-componentes-store';
import { redComponentesProductionConfigured, requireProductionRedComponentesAdmin } from '@/lib/rentabilidad/red-componentes-production';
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
  if(redComponentesProductionConfigured()&&(req.nextUrl.protocol!=='https:'||req.headers.has('next-action')||req.method==='POST'&&(req.headers.get('origin')!==req.nextUrl.origin||req.headers.get('sec-fetch-site')!=='same-origin')))throw new RentabilidadError('ORIGIN_NOT_ALLOWED',403);
}
async function requireRedComponentesAdmin(){return redComponentesProductionConfigured()?requireProductionRedComponentesAdmin():requireRentabilidadAdmin();}
export async function GET(req:NextRequest) {
  try {
    gate(req);const auth=await requireRedComponentesAdmin();if('error'in auth)return auth.error;
    const params=req.nextUrl.searchParams;
    if([...params.keys()].some(k=>k!=='month'||params.getAll(k).length!==1))throw new RentabilidadError('RED_COMPONENTES_INVALID_QUERY',400);
    return reply(await getRedComponentesConfig(monthSchema.parse(params.get('month')),auth.userId));
  }catch(error){return failure(error);}
}
export async function POST(req:NextRequest) {
  try {
    gate(req);const auth=await requireRedComponentesAdmin();if('error'in auth)return auth.error;
    const input=inputSchema.parse(await readJson(req));
    if(input.action==='SIMULAR')return reply(await simulateRedComponentes(input.month,input.config,auth.userId));
    const saved=await saveRedComponentes(input.month,input.config,input.simulationToken,input.confirmation,auth.userId);
    if(redComponentesProductionConfigured()) {
      // Configuration-only commit: reread its projection, never prepare/publish financial caches or rebuild the engine.
      try {await getRedComponentesConfig(input.month,auth.userId);return reply({...saved,pendingRecalculation:false,cacheMessage:'Versión guardada. Lectura del reparto actualizada sobre la base financiera sellada; sin recálculo.'});}
      catch{return reply({...saved,pendingRecalculation:true,cacheMessage:'Versión guardada. La base financiera vigente no está disponible para refrescar la lectura; no se ha recalculado ni repetido el guardado.'});}
    }
    // Only derived cache publication, after the confirmed append-only configuration commit.
    // On failure the rule is still saved and live GET reads the new revision; never undo a valid version or retry silently.
    try {
      if(auth.userId!==3)return reply({...saved,pendingRecalculation:true,cacheMessage:'Versión guardada. La lectura usa la nueva matriz; la preparación rápida requiere al propietario.'});
      const year=input.month.slice(0,4);
      // Stage-only adapter is absent from the Production candidate; do not trace it as a literal import.
      const stagingReader='@/lib/rentabilidad/fast-summary-store';
      const {refreshFastSummaryYear}=await import(stagingReader);
      const {prepareDetailCacheYear,publishDetailCacheYear}=await import('@/lib/rentabilidad/detail-cache-store');
      const principal={actorId:3,principalId:3,isImpersonating:false,globalReadOnly:false} as const;
      await refreshFastSummaryYear(year,auth.userId);
      for(const mode of ['real','contratado'] as const)await publishDetailCacheYear(await prepareDetailCacheYear(year,principal,mode),principal);
      return reply({...saved,pendingRecalculation:false,cacheMessage:'Versión guardada y proyecciones mensuales preparadas con la misma revisión.'});
    }catch{return reply({...saved,pendingRecalculation:true,cacheMessage:'Versión guardada. Las cachés rápidas están pendientes; no se ha repetido la publicación.'});}
  }catch(error){return failure(error);}
}
