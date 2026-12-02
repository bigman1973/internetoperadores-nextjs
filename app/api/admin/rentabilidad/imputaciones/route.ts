import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { RentabilidadError, monthSchema } from '@/lib/rentabilidad/types';
import { imputacionesConfigSchema } from '@/lib/rentabilidad/imputaciones';
import { assertImputacionesRuntime, getImputacionesConfig, simulateImputaciones, saveImputaciones } from '@/lib/rentabilidad/imputaciones-store';
import { reply, failure, readJson } from '../_shared';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('SIMULAR'), month: monthSchema, config: imputacionesConfigSchema }).strict(),
  z.object({ action: z.literal('GUARDAR'), month: monthSchema, config: imputacionesConfigSchema, simulationToken: z.string().regex(/^[a-f0-9]{64}$/), confirmation: z.literal('GUARDAR_IMPUTACIONES') }).strict(),
]);
function requestGate(req: NextRequest) {
  assertImputacionesRuntime();
  // Ni permisos ni identidad se aceptan desde cabeceras suministradas al servidor.
  for (const name of ['x-io-acting-session', 'x-io-impersonation-context', 'x-io-actor-id', 'x-io-target-id', 'x-io-admin-id', 'x-io-effective-role', 'x-io-user-id']) {
    if (req.headers.has(name)) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
  }
}
export async function GET(req: NextRequest) {
  try {
    requestGate(req);
    const auth = await requireRentabilidadAdmin(); if ('error' in auth) return auth.error;
    const params = req.nextUrl.searchParams;
    if (Array.from(params.keys()).some(key => key !== 'month' || params.getAll(key).length !== 1)) throw new RentabilidadError('IMPUTACIONES_INVALID_QUERY', 400);
    const month = monthSchema.parse(params.get('month'));
    return reply(await getImputacionesConfig(month, auth.userId));
  } catch (error) { return failure(error); }
}
export async function POST(req: NextRequest) {
  try {
    requestGate(req);
    const auth = await requireRentabilidadAdmin(); if ('error' in auth) return auth.error;
    const input = requestSchema.parse(await readJson(req));
    return reply(input.action === 'SIMULAR'
      ? await simulateImputaciones(input.month, input.config, auth.userId)
      : await saveImputaciones(input.month, input.config, input.simulationToken, input.confirmation, auth.userId));
  } catch (error) { return failure(error); }
}
