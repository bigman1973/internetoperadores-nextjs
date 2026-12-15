import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { requireArea4Capability } from '@/lib/area4/live-admin';
import { prisma } from '@/lib/prisma';
import { detailPrincipalSchema } from '@/lib/rentabilidad/detail-cache';
import { RentabilidadError } from '@/lib/rentabilidad/types';
import { requestDerivedPublication } from '@/lib/rentabilidad/derived-publication-jobs';
import { failure, readJson, reply } from '../_shared';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;
const command = z.object({ action: z.literal('request') }).strict();
const actingHeaders = ['x-io-acting-session', 'x-io-impersonation-context', 'x-io-actor-id', 'x-io-target-id', 'x-io-admin-id', 'x-io-effective-role', 'x-io-user-id'];

/** Explicit command only: queue one durable job, never prepare/publish a financial
 * package here. The live read/write/confirm checks cannot be supplied in JSON. */
export async function POST(req: NextRequest) {
  try {
    if (actingHeaders.some(name => req.headers.has(name))) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
    if (process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1') throw new RentabilidadError('RENTABILIDAD_READ_ONLY', 403);
    const auth = await requireRentabilidadAdmin();
    if ('error' in auth) return auth.error;
    if (auth.userId !== 3 || auth.session.impersonation) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
    for (const capability of ['lectura', 'escritura', 'confirmar'] as const) {
      const access = await requireArea4Capability(prisma, 'admin.rentabilidad', capability, '/api/admin/rentabilidad/derived-publication');
      if ('response' in access) return access.response;
      if (access.session.impersonation || access.principal.id !== auth.userId || access.principal.rol !== 'SUPER_ADMIN' || !access.principal.activo) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
    }
    if (new URL(req.url).protocol !== 'https:' || req.nextUrl.searchParams.size) throw new RentabilidadError('ORIGIN_NOT_ALLOWED', 403);
    command.parse(await readJson(req));
    const principal = detailPrincipalSchema.parse({ actorId: auth.userId, principalId: auth.userId, isImpersonating: false, globalReadOnly: false });
    return reply(await requestDerivedPublication(auth.userId, principal), 202);
  } catch (error) { return failure(error); }
}
