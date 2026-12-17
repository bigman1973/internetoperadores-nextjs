import { NextRequest } from 'next/server';
import { reconciliationWriteAccess, requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { RentabilidadError } from '@/lib/rentabilidad/types';
import { reconciliationQuerySchema } from '@/lib/rentabilidad/reconciliation-types';
import { assertReconciliationRuntime, getReconciliation, mutateReconciliation } from '@/lib/rentabilidad/reconciliation-store';
import { failure, readJson, reply } from '../_shared';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
function gate(req:NextRequest) {
  assertReconciliationRuntime();
  for(const name of ['x-io-acting-session','x-io-impersonation-context','x-io-actor-id','x-io-target-id','x-io-admin-id','x-io-effective-role','x-io-user-id']) {
    if(req.headers.has(name))throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
  }
}
export async function GET(req:NextRequest) {
  try {
    gate(req);const auth=await requireRentabilidadAdmin();if('error' in auth)return auth.error;
    const params=req.nextUrl.searchParams;
    if(Array.from(params.keys()).some(key=>params.getAll(key).length!==1))throw new RentabilidadError('RECONCILIATION_DUPLICATED_PARAMETER');
    const q=reconciliationQuerySchema.parse(Object.fromEntries(params));
    return reply(await getReconciliation(q,auth.userId));
  }catch(error){return failure(error);}
}
export async function POST(req:NextRequest) {
  try {
    gate(req);const auth=await requireRentabilidadAdmin();if('error' in auth)return auth.error;
    const access=reconciliationWriteAccess(auth);
    if(!access.canWrite)return reply({error:access.reason,code:'RECONCILIATION_WRITE_FORBIDDEN'},403);
    if(req.nextUrl.searchParams.size)throw new RentabilidadError('RECONCILIATION_POST_QUERY_NOT_ALLOWED');
    // readJson enforces mandatory same-origin, JSON and streamed 64 KiB maximum.
    return reply(await mutateReconciliation(await readJson(req),auth.userId));
  }catch(error){return failure(error);}
}
