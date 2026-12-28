import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { isArea4Owner } from '@/lib/area4/policy';
import { assertIdentity, type M13Access } from './access';
import { M13Error } from './contract';
import { m13ReadOnly } from './runtime';
import { readWorkspaceTx } from './read';
import type { Group, GroupCommand } from './types';
export async function executeCommand(command: GroupCommand, access: M13Access): Promise<{ ok: true }> {
  if (!access.canManage) throw new M13Error(403, 'M13_OWNER_REQUIRED', 'Solo el Superadmin puede mantener los grupos.');
  if ((command.action === 'confirm' || command.action === 'dismiss') && (!access.canConfirm || access.actorId !== 3)) throw new M13Error(403, 'M13_VICTOR_REQUIRED', 'Solo Víctor puede confirmar o descartar propuestas.');
  return prisma.$transaction(async tx => {
    await assertIdentity(tx);
    // FINANCE_DEPLOYMENT_READ_ONLY and IO_PRODUCTION_READ_ONLY are rechecked in tx.
    if (m13ReadOnly(process.env)) throw new M13Error(403, 'M13_READ_ONLY', 'Este despliegue es de solo lectura.');
    const actors = await tx.$queryRaw<{ id: number; activo: boolean; rol: string; roles: string[] }[]>`SELECT id, activo, rol::text, roles FROM usuarios_admin WHERE id=${access.actorId} LIMIT 1 FOR SHARE`;
    if (!actors[0] || !isArea4Owner(actors[0])) throw new M13Error(403, 'M13_OWNER_REQUIRED', 'El Superadmin ya no tiene acceso activo.');
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('m13-grupos'))::text AS locked LIMIT 1`;
    const workspace = await readWorkspaceTx(tx, access);
    if (!workspace.schemaReady) throw new M13Error(503, 'M13_SCHEMA_REQUIRED', 'Falta preparar las tablas de grupos en esta base de datos.');
    const audit = async (groupId: string | null, before: Group | null, after: Group | null, proposalKey: string | null = null) => {
      await tx.$executeRaw`INSERT INTO public.m13_grupos_auditoria (id,grupo_id,actor_id,accion,anterior,actual,propuesta_key) VALUES (${randomUUID()}::uuid,${groupId}::uuid,${access.actorId},${command.action},${before ? JSON.stringify(before) : null}::jsonb,${after ? JSON.stringify(after) : null}::jsonb,${proposalKey})`;
    };
    if (command.action === 'dismiss') {
      if (!workspace.proposals.some(p => p.key === command.proposalKey)) throw new M13Error(409, 'M13_PROPOSAL_CHANGED', 'La propuesta ya no está disponible. Actualiza la pantalla.');
      await tx.$executeRaw`INSERT INTO public.m13_propuestas_descartadas(propuesta_key,actor_id) VALUES (${command.proposalKey},${access.actorId}) ON CONFLICT (propuesta_key) DO NOTHING`;
      await audit(null, null, null, command.proposalKey); return { ok: true as const };
    }
    if (command.action === 'delete') {
      const group = workspace.groups.find(g => g.id === command.id);
      if (!group || group.version !== command.version) throw new M13Error(409, 'M13_VERSION_CONFLICT', 'El grupo ha cambiado. Actualiza antes de continuar.');
      await tx.$executeRaw`DELETE FROM public.m13_grupos WHERE id=${group.id}::uuid AND version=${command.version}`;
      await audit(group.id, group, null); return { ok: true as const };
    }
    let before: Group | null = null; let companyIds: number[]; let groupId: string;
    if (command.action === 'confirm') {
      const proposal = workspace.proposals.find(p => p.key === command.proposalKey);
      if (!proposal) throw new M13Error(409, 'M13_PROPOSAL_CHANGED', 'La propuesta ha cambiado. Actualiza antes de confirmar.');
      before = proposal.existingGroupId ? workspace.groups.find(g => g.id === proposal.existingGroupId) ?? null : null;
      companyIds = [...new Set([...(before?.companyIds ?? []), ...proposal.companyIds])]; groupId = before?.id ?? randomUUID();
    } else if (command.action === 'update') {
      before = workspace.groups.find(g => g.id === command.id) ?? null;
      if (!before || before.version !== command.version) throw new M13Error(409, 'M13_VERSION_CONFLICT', 'El grupo ha cambiado. Actualiza antes de continuar.');
      companyIds = command.companyIds; groupId = before.id;
    } else { companyIds = command.companyIds; groupId = randomUUID(); }
    if (companyIds.length < 2 || companyIds.length > 50) throw new M13Error(400, 'M13_MEMBER_LIMIT', 'Selecciona entre 2 y 50 empresas.');
    const available = new Set(workspace.companies.map(c => c.id));
    if (companyIds.some(id => !available.has(id))) throw new M13Error(409, 'M13_COMPANY_MISSING', 'Una empresa ya no está disponible. Actualiza la pantalla.');
    if (workspace.groups.some(g => g.id !== groupId && g.companyIds.some(id => companyIds.includes(id)))) throw new M13Error(409, 'M13_COMPANY_ALREADY_GROUPED', 'Una empresa ya pertenece a otro grupo. No se han cambiado sus grupos.');
    const after: Group = { id: groupId, name: command.name, notes: command.notes, version: (before?.version ?? 0) + 1, companyIds: companyIds.sort((a, b) => a - b) };
    if (before) await tx.$executeRaw`UPDATE public.m13_grupos SET nombre=${after.name}, notas=${after.notes}, version=${after.version}, updated_at=CURRENT_TIMESTAMP WHERE id=${groupId}::uuid AND version=${before.version}`;
    else await tx.$executeRaw`INSERT INTO public.m13_grupos(id,nombre,notas) VALUES (${groupId}::uuid,${after.name},${after.notes})`;
    await tx.$executeRaw`DELETE FROM public.m13_grupo_empresas WHERE grupo_id=${groupId}::uuid`;
    await tx.$executeRaw(Prisma.sql`INSERT INTO public.m13_grupo_empresas(cliente_id,grupo_id) VALUES ${Prisma.join(after.companyIds.map(id => Prisma.sql`(${id},${groupId}::uuid)`))}`);
    await audit(groupId, before, after, command.action === 'confirm' ? command.proposalKey : null);
    return { ok: true as const };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000, maxWait: 10000 });
}
