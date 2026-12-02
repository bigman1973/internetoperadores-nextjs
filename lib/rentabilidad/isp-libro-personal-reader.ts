import { Prisma } from '@prisma/client';
import { assertRentabilidadConfiguration } from './store';
import { RentabilidadError } from './types';
import { summarizeMonthlyPersonalSource, selectPersonalStaffCandidates, type PersonalStaffRow, type PersonalPayrollRow, type PersonalAssignmentRow } from './isp-libro-personal-source';

/** Lectura acotada, sólo staging; nunca nóminas individuales en el DTO de salida. */
export async function readMonthlyPersonalLibro(month: string, actorId: number) {
  assertRentabilidadConfiguration();
  if (process.env.VERCEL_ENV !== 'preview' || process.env.VERCEL_GIT_COMMIT_REF !== 'staging') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
  if (!/^2026-(0[1-9]|1[0-2])$/.test(month)) throw new RentabilidadError('PERSONAL_MONTH_INVALID', 400);
  if (!Number.isSafeInteger(actorId) || actorId <= 0) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
  const { prisma } = await import('../prisma');
  const start = `${month}-01`;
  const end = new Date(Date.UTC(2026, Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    const identity = await tx.$queryRaw<{ db:string; usuario:string; readonly:string }[]>(Prisma.sql`
      SELECT current_database() AS db,current_user AS usuario,current_setting('transaction_read_only') AS readonly LIMIT 1`);
    if (identity.length !== 1 || identity[0].db !== 'io_staging_finanzas' || identity[0].usuario !== 'io_staging_finanzas' || identity[0].readonly !== 'on') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
    const actor = await tx.$queryRaw<{ id:number }[]>(Prisma.sql`
      SELECT id FROM usuarios_admin WHERE id=${actorId} AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1`);
    if (actor.length !== 1) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
    const staffCensus = await tx.$queryRaw<PersonalStaffRow[]>(Prisma.sql`
      SELECT id,nombre_completo AS "nombreCompleto" FROM empleados
      ORDER BY id LIMIT 501`);
    if (staffCensus.length >= 501) throw new RentabilidadError('PERSONAL_STAFF_COVERAGE_PENDING', 409);
    const staff = selectPersonalStaffCandidates(staffCensus);
    if (staff.length >= 21) throw new RentabilidadError('PERSONAL_STAFF_COVERAGE_PENDING', 409);
    const ids = staff.map(row => row.id);
    let payroll: PersonalPayrollRow[] = [], assignments: PersonalAssignmentRow[] = [];
    if (ids.length) {
      payroll = await tx.$queryRaw<PersonalPayrollRow[]>(Prisma.sql`
        SELECT empleado_id AS "empleadoId",coste_total_empresa AS "costeTotalEmpresa" FROM nominas
        WHERE anio=2026 AND mes=${Number(month.slice(5,7))} AND empleado_id IN (${Prisma.join(ids)})
        ORDER BY empleado_id LIMIT 21`);
      assignments = await tx.$queryRaw<PersonalAssignmentRow[]>(Prisma.sql`
        SELECT p.empleado_id AS "empleadoId",p.porcentaje_dedicacion AS "porcentajeDedicacion"
        FROM personal_contratos_draxton p JOIN contratos_draxton c ON c.id=p.contrato_draxton_id
        WHERE p.empleado_id IN (${Prisma.join(ids)}) AND p.activo=true AND c.estado='Activo'
          AND (p.fecha_inicio IS NULL OR p.fecha_inicio<=${end}::date)
          AND (p.fecha_fin IS NULL OR p.fecha_fin>=${start}::date)
          AND (COALESCE(c.fecha_inicio_servicio,c.fecha_inicio) IS NULL OR COALESCE(c.fecha_inicio_servicio,c.fecha_inicio)<=${end}::date)
          AND (c.fecha_fin IS NULL OR c.fecha_fin>=${start}::date)
        ORDER BY p.empleado_id,p.id LIMIT 101`);
    }
    if (payroll.length >= 21) throw new RentabilidadError('PERSONAL_PAYROLL_COVERAGE_PENDING', 409);
    const summary = summarizeMonthlyPersonalSource({month,staff,payroll,assignments,assignmentsComplete:assignments.length<101});
    return { ...summary, assignmentBasis:'CURRENT_ACTIVE_ASSIGNMENTS_WITH_MONTH_OVERLAP' as const,
      businessWrites:0, snapshotWrites:0, individualPayrollsReturned:false };
  }, { isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead, timeout:30_000, maxWait:10_000 });
}
