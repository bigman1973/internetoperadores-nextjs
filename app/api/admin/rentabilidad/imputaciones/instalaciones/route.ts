import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { assertInstallationRuntime, assertInstallationSession, assertInstallationWrite } from '@/lib/rentabilidad/instalaciones-runtime';
import { monthSchema, RentabilidadError } from '@/lib/rentabilidad/types';
import { installationRuleSchema } from '@/lib/rentabilidad/instalaciones-estimacion';
import { getInstallationRules, simulateInstallationRules, saveInstallationRules } from '@/lib/rentabilidad/instalaciones-estimacion-store';
import { reply, failure, readJson } from '../../_shared';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const bodySchema=z.object({action:z.enum(['SIMULAR','GUARDAR']),month:monthSchema,config:installationRuleSchema,headVersion:z.number().int().nonnegative().max(2147483646),simulationToken:z.string().regex(/^[a-f0-9]{64}$/).optional(),confirmation:z.literal('GUARDAR_ESTIMACION_INSTALACIONES').optional()}).strict();
function gate(req:NextRequest) {
  assertInstallationRuntime();
  for(const name of ['x-io-acting-session','x-io-impersonation-context','x-io-actor-id','x-io-target-id','x-io-admin-id','x-io-effective-role','x-io-user-id']) if(req.headers.has(name)) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
}
export async function GET(req:NextRequest) {
  try {
    gate(req);const auth=await requireRentabilidadAdmin();if('error' in auth)return auth.error;assertInstallationSession(auth);
    const p=req.nextUrl.searchParams;
    if([...p.keys()].some(k=>k!=='month'||p.getAll(k).length!==1)) throw new RentabilidadError('IMPUTACIONES_INVALID_QUERY',400);
    return reply(await getInstallationRules(monthSchema.parse(p.get('month')),auth.userId));
  } catch(e) {return failure(e);}
}
export async function POST(req:NextRequest) {
  try {
    gate(req);const auth=await requireRentabilidadAdmin();if('error' in auth)return auth.error;assertInstallationSession(auth);
    assertInstallationWrite();
    if(new URL(req.url).protocol!=='https:')throw new RentabilidadError('HTTPS_REQUIRED',403);
    const i=bodySchema.parse(await readJson(req));
    return reply(i.action==='SIMULAR' ? await simulateInstallationRules(i.month,i.config,i.headVersion,auth.userId)
      : await saveInstallationRules(i.month,i.config,i.headVersion,i.simulationToken??'',i.confirmation??'',auth.userId));
  } catch(e) {return failure(e);}
}
