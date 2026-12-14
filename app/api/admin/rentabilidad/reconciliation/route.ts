import { NextRequest } from 'next/server';
import { requireRentabilidadReconciliationAdmin } from '@/lib/rentabilidad/auth';
import { RentabilidadError } from '@/lib/rentabilidad/types';
import { reconciliationQuerySchema } from '@/lib/rentabilidad/reconciliation-types';
import { assertReconciliationRuntime, getReconciliation, mutateReconciliation } from '@/lib/rentabilidad/reconciliation-store';
import { failure, readJson, reply } from '../_shared';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// Refresh is explicit and follows the confirmed decision; keep its bounded
// twelve-month preparation within the route budget measured on the restored copy.
export const maxDuration = 300;
function gate(req: NextRequest) {
  for (const name of ['x-io-acting-session','x-io-impersonation-context','x-io-actor-id','x-io-target-id','x-io-admin-id','x-io-effective-role','x-io-user-id']) {
    if (req.headers.has(name)) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
  }
}
export async function GET(req: NextRequest) {
  try {
    gate(req);
    const auth = await requireRentabilidadReconciliationAdmin(); if ('error' in auth) return auth.error;
    assertReconciliationRuntime();
    const params = req.nextUrl.searchParams;
    if (Array.from(params.keys()).some(key => params.getAll(key).length !== 1)) throw new RentabilidadError('RECONCILIATION_DUPLICATED_PARAMETER');
    return reply(await getReconciliation(reconciliationQuerySchema.parse(Object.fromEntries(params)),auth.userId));
  } catch (error) { return failure(error); }
}
export async function POST(req: NextRequest) {
  try {
    gate(req);
    // Live V/E/C and both global read-only flags before body parsing or store IO.
    const auth = await requireRentabilidadReconciliationAdmin({ write:true }); if ('error' in auth) return auth.error;
    assertReconciliationRuntime();
    if (new URL(req.url).protocol !== 'https:') throw new RentabilidadError('ORIGIN_NOT_ALLOWED',403);
    if (req.nextUrl.searchParams.size) throw new RentabilidadError('RECONCILIATION_POST_QUERY_NOT_ALLOWED');
    // Store persists the decision and refreshes all twelve runtime presentations.
    // action:refresh recovers only presentation, never appends another event.
    return reply(await mutateReconciliation(await readJson(req),auth.userId,auth.reconciliationPrincipal));
  } catch (error) { return failure(error); }
}
