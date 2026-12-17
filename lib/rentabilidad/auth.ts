import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { resolveLiveAdminPrincipal } from '@/lib/area4/live-admin';
import { isArea4Owner, type Area4Principal } from '@/lib/area4/policy';
import { assertRentabilidadConfiguration } from './store';

/** This module is deliberately inoperative outside the isolated staging environment. */
export function rentabilidadAvailable() {
  try { assertRentabilidadConfiguration(); return process.env.RENTABILIDAD_ENABLED === '1'; } catch { return false; }
}
export type RentabilidadAdmin = { session: any; userId: number; principal: Area4Principal };
/** Identity/read-only permission only; publication freshness is a separate native gate. */
export function reconciliationWriteAccess(auth: RentabilidadAdmin, env: Record<string, string | undefined> = process.env): { canWrite: boolean; reason: string | null } {
  if (auth.session?.impersonation) return { canWrite: false, reason: 'Sal de «Actuar como» para registrar decisiones de conciliación.' };
  if (auth.userId !== 3 || auth.principal.id !== auth.userId || !isArea4Owner(auth.principal, env)) return { canWrite: false, reason: 'Solo lectura: las decisiones y la carga de Google están reservadas a Víctor, SUPER_ADMIN activo y propietario real configurado (usuario 3).' };
  if (env.FINANCE_DEPLOYMENT_READ_ONLY === '1') return { canWrite: false, reason: 'Solo lectura: este despliegue de staging bloquea la escritura financiera.' };
  return { canWrite: true, reason: null };
}
export async function requireRentabilidadAdmin(): Promise<RentabilidadAdmin | { error: NextResponse }> {
  const response = (error: string, status: number) => ({ error: NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'private, no-store' } }) });
  if (!rentabilidadAvailable()) return response('Rentabilidad no está habilitada en este entorno.', 404);
  const session = await getServerSession(authOptions);
  if (!session?.user || session.user.userType !== 'admin') return response('Inicia sesión como administrador.', 401);
  if (session.impersonation) return response('Sal de «Actuar como» para acceder a Rentabilidad.', 403);
  const userId = Number(session.user.id);
  if (!Number.isSafeInteger(userId) || userId <= 0) return response('No autorizado.', 401);
  const principal = await resolveLiveAdminPrincipal(prisma, userId);
  if (!principal || principal.rol !== 'SUPER_ADMIN') return response('Solo los superadmin pueden acceder a Rentabilidad.', 403);
  return { session, userId, principal };
}
export async function requireRentabilidadPage() {
  const auth = await requireRentabilidadAdmin();
  if ('error' in auth) redirect(auth.error.status === 401 ? '/login' : '/admin');
  return auth;
}
