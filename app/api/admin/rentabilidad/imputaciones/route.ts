import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { RentabilidadError, monthSchema } from '@/lib/rentabilidad/types';
import { imputacionesConfigSchema } from '@/lib/rentabilidad/imputaciones';
import { assertImputacionesRuntime, simulateImputaciones, saveImputaciones } from '@/lib/rentabilidad/imputaciones-store';
import { readPrivateImputacionesConfig } from '@/lib/rentabilidad/production-private-readers';
import { assertPrivateReadEnvironment, assertPrivateRequestHeaders } from '@/lib/rentabilidad/private-read';
import { reply, failure, readJson } from '../_shared';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const requestSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('SIMULAR'),month:monthSchema,config:imputacionesConfigSchema}).strict(),
  z.object({action:z.literal('GUARDAR'),month:monthSchema,config:imputacionesConfigSchema,simulationToken:z.string().regex(/^[a-f0-9]{64}$/),confirmation:z.literal('GUARDAR_IMPUTACIONES')}).strict(),
]);
export async function GET(req:NextRequest) {
  try {
    assertPrivateReadEnvironment();assertPrivateRequestHeaders(req.headers);
    const auth=await requireRentabilidadAdmin();if ('error' in auth)return auth.error;
    const q=req.nextUrl.searchParams;
    if ([...q.keys()].some(k=>k!=='month') || q.getAll('month').length!==1)throw new RentabilidadError('IMPUTACIONES_INVALID_QUERY',400);
    return reply(await readPrivateImputacionesConfig(monthSchema.parse(q.get('month')),auth.userId));
  } catch(error){return failure(error);}
}
export async function POST(req:NextRequest) {
  try {
    const auth=await requireRentabilidadAdmin({write:true});if ('error' in auth)return auth.error;
    assertImputacionesRuntime();assertPrivateRequestHeaders(req.headers);
    const input=requestSchema.parse(await readJson(req));
    return reply(input.action==='SIMULAR'?await simulateImputaciones(input.month,input.config,auth.userId):await saveImputaciones(input.month,input.config,input.simulationToken,input.confirmation,auth.userId));
  } catch(error){return failure(error);}
}
