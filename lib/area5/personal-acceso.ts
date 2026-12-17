import type { PrismaClient } from '@prisma/client';
import type { Session } from 'next-auth';
import { area4CanManagePayroll } from '@/lib/area4/payroll-access';

type PersonalDatabase = Pick<PrismaClient, 'usuarioAdmin'>;
type PrincipalPersonal = Readonly<{ id: number; activo: boolean; rol: string; email: string }>;

/** JWT solo identifica el id; salarios/coste requieren identidad SQL viva, no email/rol del token. */
export async function resolverAccesoPersonal(
  database: PersonalDatabase,
  session: Session,
): Promise<{ principal: PrincipalPersonal | null; puedeVerSalarios: boolean }> {
  const raw = session?.user?.id;
  const id = typeof raw === 'string' && /^[1-9]\d*$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) return { principal: null, puedeVerSalarios: false };
  const principal = await database.usuarioAdmin.findUnique({
    where: { id },
    select: { id: true, activo: true, rol: true, email: true },
  });
  if (!principal?.activo || principal.id !== id) return { principal: null, puedeVerSalarios: false };
  return {
    principal,
    puedeVerSalarios: area4CanManagePayroll(principal, session.impersonation != null),
  };
}
