import { NextRequest } from 'next/server';
import { requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { assertDraxtonPlazasEnvironment, getDraxtonPlazas, handleDraxtonPlaza } from '@/lib/rentabilidad/draxton-plazas-server';
import { monthSchema, RentabilidadError } from '@/lib/rentabilidad/types';
import { failure, readJson, reply } from '../_shared';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(req: NextRequest) {
  try {
    assertDraxtonPlazasEnvironment();
    const auth=await requireRentabilidadAdmin();if ('error' in auth) return auth.error;
    const q=req.nextUrl.searchParams;
    if ([...q.keys()].some(k=>k!=='month') || q.getAll('month').length!==1) throw new RentabilidadError('PLAZAS_MONTH_REQUIRED');
    const month=monthSchema.parse(q.get('month'));
    return reply(await getDraxtonPlazas(month,auth.userId));
  } catch (error) {return failure(error);}
}
export async function POST(req: NextRequest) {
  try {
    assertDraxtonPlazasEnvironment();
    const auth=await requireRentabilidadAdmin();if ('error' in auth) return auth.error;
    return reply(await handleDraxtonPlaza(await readJson(req),auth.userId));
  } catch (error) {return failure(error);}
}
