import { NextRequest } from 'next/server';
import { requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { readPrivateDraxtonCommission } from '@/lib/rentabilidad/production-private-readers';
import { assertPrivateReadEnvironment, assertPrivateRequestHeaders } from '@/lib/rentabilidad/private-read';
import { RentabilidadError, monthSchema } from '@/lib/rentabilidad/types';
import { failure, reply } from '../_shared';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=120;
export async function GET(req:NextRequest) {
  try {
    assertPrivateReadEnvironment();assertPrivateRequestHeaders(req.headers);
    const auth=await requireRentabilidadAdmin();if ('error' in auth)return auth.error;
    const q=req.nextUrl.searchParams;
    if ([...q.keys()].some(k=>k!=='month') || q.getAll('month').length!==1)throw new RentabilidadError('INVALID_QUERY',400);
    return reply(await readPrivateDraxtonCommission(monthSchema.parse(q.get('month')),auth.userId));
  } catch(error){return failure(error);}
}
