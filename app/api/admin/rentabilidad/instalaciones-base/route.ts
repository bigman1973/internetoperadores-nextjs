import { NextRequest } from 'next/server';
import { requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { assertInstallationRuntime, assertInstallationSession, assertInstallationWrite } from '@/lib/rentabilidad/instalaciones-runtime';
import { assertPrivateRequestHeaders } from '@/lib/rentabilidad/private-read';
import { monthSchema, RentabilidadError } from '@/lib/rentabilidad/types';
import { getNativeInstallationBase, simulateNativeInstallationBase, saveNativeInstallationBase, nativeBaseInputSchema } from '@/lib/rentabilidad/instalaciones-native-base-store';
import { reply, failure, readJson } from '../_shared';
export const dynamic='force-dynamic';
export const runtime='nodejs';
async function gate(req:NextRequest){assertInstallationRuntime();assertPrivateRequestHeaders(req.headers);const auth=await requireRentabilidadAdmin();if('error' in auth)return auth;assertInstallationSession(auth);return auth;}
export async function GET(req:NextRequest){try{
  const auth=await gate(req);if('error' in auth)return auth.error;
  const p=req.nextUrl.searchParams;if([...p.keys()].some(k=>k!=='month')||p.getAll('month').length!==1)throw new RentabilidadError('IMPUTACIONES_INVALID_QUERY',400);
  return reply(await getNativeInstallationBase(monthSchema.parse(p.get('month')),auth.userId));
}catch(e){return failure(e);}}
export async function POST(req:NextRequest){try{
  const auth=await gate(req);if('error' in auth)return auth.error;assertInstallationWrite();
  if(new URL(req.url).protocol!=='https:')throw new RentabilidadError('HTTPS_REQUIRED',403);
  const input=nativeBaseInputSchema.parse(await readJson(req));
  return reply(input.action==='SIMULAR'?await simulateNativeInstallationBase(input,auth.userId):await saveNativeInstallationBase(input,auth.userId));
}catch(e){return failure(e);}}
