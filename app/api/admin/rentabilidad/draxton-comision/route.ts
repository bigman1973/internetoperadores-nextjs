import { NextRequest } from 'next/server';
import { requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { publicDraxtonCommissionDto, readDraxtonCommission } from '@/lib/rentabilidad/draxton-comision-reader';
import { RentabilidadError, monthSchema } from '@/lib/rentabilidad/types';
import { failure, reply } from '../_shared';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  try {
    if (process.env.VERCEL_ENV !== 'preview' || process.env.VERCEL_GIT_COMMIT_REF !== 'staging') return reply({ error: 'Consulta disponible únicamente en staging.' }, 404);
    const auth = await requireRentabilidadAdmin();
    if ('error' in auth) return auth.error;
    const params = req.nextUrl.searchParams;
    if (Array.from(params.keys()).some(key => key !== 'month' || params.getAll(key).length !== 1)) throw new RentabilidadError('INVALID_QUERY', 400);
    const month = monthSchema.parse(params.get('month'));
    return reply(publicDraxtonCommissionDto(await readDraxtonCommission(month, auth.userId)));
  } catch (error) { return failure(error); }
}
