import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isArea4Owner } from '@/lib/area4/policy';
import { verificarPermisoServer } from '@/lib/permisos';
import { trustedImpersonationContextResolutionFromRequest } from '@/lib/impersonation-context';
import { assertConfiguration, M13_AREA, M13Error } from './contract';
import { m13IdentityMatches, m13ReadOnly } from './runtime';
import type { Prisma } from '@prisma/client';
export type M13Access = { actorId: number; canManage: boolean; canConfirm: boolean; canExport: boolean; canMargin: boolean };
export async function assertIdentity(tx: Pick<Prisma.TransactionClient, '$queryRaw'>) {
  const expected = assertConfiguration();
  const rows = await tx.$queryRaw<{ db: string; usr: string }[]>`SELECT current_database() AS db, current_user AS usr LIMIT 1`;
  if (!m13IdentityMatches(rows, expected)) throw new M13Error(404, 'M13_DATABASE_IDENTITY', 'No se ha verificado la base de datos de este entorno.');
}
export async function requireM13Access(write = false): Promise<M13Access> {
  assertConfiguration(); // Before any session/DB query; no cross-environment fallback.
  const session = await getServerSession(authOptions);
  const actorId = Number(session?.user?.id);
  if (session?.user?.userType !== 'admin' || !Number.isSafeInteger(actorId) || actorId <= 0) throw new M13Error(401, 'M13_UNAUTHORIZED', 'Inicia sesión como administrador.');
  if (session.impersonation || (await trustedImpersonationContextResolutionFromRequest()).status !== 'absent') throw new M13Error(403, 'M13_NO_ACTING', 'Sal de «Actuar como» para entrar en Grupos de empresas.');
  await assertIdentity(prisma);
  const actor = await prisma.usuarioAdmin.findUnique({ where: { id: actorId }, select: { id: true, activo: true, rol: true, roles: true } });
  if (!actor?.activo) throw new M13Error(401, 'M13_UNAUTHORIZED', 'La sesión no está activa.');
  const owner = isArea4Owner(actor);
  const permission = await verificarPermisoServer(actorId, M13_AREA);
  if (!permission.lectura) throw new M13Error(403, 'M13_NO_READ', 'No tienes permiso para ver grupos de empresas.');
  const writable = owner && !m13ReadOnly(process.env);
  const canConfirm = writable && actorId === 3;
  if (write && !writable) throw new M13Error(403, 'M13_OWNER_REQUIRED', 'Solo el Superadmin puede mantener los grupos; en un despliegue de solo lectura no se permiten cambios.');
  const marginPermission = owner || (await verificarPermisoServer(actorId, 'admin.rentabilidad')).lectura;
  return { actorId, canManage: writable, canConfirm, canExport: permission.exportar, canMargin: marginPermission };
}
