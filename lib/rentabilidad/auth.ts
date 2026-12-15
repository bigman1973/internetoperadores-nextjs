import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { assertRentabilidadConfiguration, assertRentabilidadReadConfiguration, assertRentabilidadReadIdentity } from './store';

/** Staging retains its strict guard; production admits only explicit prepared reads. */
export function rentabilidadAvailable() {
  try { assertRentabilidadReadConfiguration(); return process.env.RENTABILIDAD_ENABLED === '1'; } catch { return false; }
}
export async function requireRentabilidadAdmin(options: { write?: boolean } = {}): Promise<{ session: any; userId: number; readOnly: boolean } | { error: NextResponse }> {
  const response = (error: string, status: number) => ({ error: NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'private, no-store' } }) });
  if (!rentabilidadAvailable()) return response('Rentabilidad no está habilitada en este entorno.', 404);
  // Deny POST before parsing a body, contacting a provider or recording a run.
  if (options.write) {
    try { assertRentabilidadConfiguration(); } catch { return response('Rentabilidad está en modo solo lectura. No se pueden guardar cambios, recalcular ni sincronizar.', 403); }
  }
  const session = await getServerSession(authOptions);
  if (!session?.user || session.user.userType !== 'admin') return response('Inicia sesión como administrador.', 401);
  if (session.impersonation) return response('Sal de «Actuar como» para acceder a Rentabilidad.', 403);
  const userId = Number(session.user.id);
  if (!Number.isSafeInteger(userId) || userId <= 0) return response('No autorizado.', 401);
  let mode: ReturnType<typeof assertRentabilidadReadConfiguration>;
  try { mode = await assertRentabilidadReadIdentity(prisma); } catch { return response('Rentabilidad no está habilitada para esta conexión.', 404); }
  const admin = await prisma.usuarioAdmin.findUnique({ where: { id: userId }, select: { rol: true, roles: true, activo: true } });
  if (!admin?.activo || admin.rol !== 'SUPER_ADMIN') return response('Solo los superadmin pueden acceder a Rentabilidad.', 403);
  if (mode === 'production-read-only') {
    if (process.env.AREA4_OWNER_USER_ID !== '3' || userId !== 3) return response('Solo el propietario real autorizado puede leer Rentabilidad.', 403);
    const { requireArea4Capability } = await import('@/lib/area4/live-admin');
    const access = await requireArea4Capability(prisma, 'admin.rentabilidad', 'lectura', '/admin/rentabilidad');
    if (!access.ok || access.session.impersonation || access.principal.id !== userId || access.principal.rol !== 'SUPER_ADMIN' || !access.principal.activo) {
      return 'response' in access ? { error: access.response } : response('No tienes permiso de lectura para Rentabilidad.', 403);
    }
  }
  return { session, userId, readOnly: mode === 'production-read-only' };
}
export async function requireRentabilidadPage() {
  const auth = await requireRentabilidadAdmin();
  if ('error' in auth) redirect(auth.error.status === 401 ? '/login' : '/admin');
  return auth;
}

/** PR25 is a separate native command. Never relax requireRentabilidadAdmin({write:true})
 * or the staging/source-store writer guard to admit this endpoint. */
export async function requireRentabilidadReconciliationAdmin(options: { write?: boolean } = {}) {
  const denied = (error: string, status = 403) => ({ error: NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'private, no-store' } }) });
  if (options.write && (process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1')) {
    return denied('Conciliación en modo solo lectura. No se guardan decisiones ni se actualizan presentaciones.');
  }
  const auth = await requireRentabilidadAdmin();
  if ('error' in auth) return auth;
  // Identity is necessary, never sufficient: SUPER_ADMIN/active and real session
  // were just checked, and live registered capabilities must also hold.
  if (auth.userId !== 3) return denied('Solo el actor real autorizado puede acceder a conciliación.');
  const { requireArea4Capability } = await import('@/lib/area4/live-admin');
  const capabilities = options.write ? ['lectura', 'escritura', 'confirmar'] as const : ['lectura'] as const;
  for (const capability of capabilities) {
    const access = await requireArea4Capability(prisma, 'admin.rentabilidad', capability, '/api/admin/rentabilidad/reconciliation');
    if (!access.ok || access.session.impersonation || access.principal.id !== auth.userId || access.principal.rol !== 'SUPER_ADMIN' || !access.principal.activo) {
      return 'response' in access ? { error: access.response } : denied('No tienes permiso para esta acción.');
    }
  }
  const reconciliationPrincipal = {
    actorId: 3 as const, principalId: 3 as const, isImpersonating: false as const,
    globalReadOnly: process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1',
  };
  return { ...auth, reconciliationPrincipal };
}
