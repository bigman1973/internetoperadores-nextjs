import prisma from '@/lib/prisma'
import { requireArea4Capability } from '@/lib/area4/live-admin'
import { trustedImpersonationContextResolutionFromRequest } from '@/lib/impersonation-context'
import { verificarPermisoServer } from '@/lib/permisos'
import { m17Enabled } from './environment'
import { M17Error } from './http'
import { assertM17Database } from './server'
export const M17_AREA = 'admin.crm.diagnosticos'
export const M17_API = '/api/admin/crm/diagnosticos'
export type M17Access = { actorId: number; canWrite: boolean; canReview: boolean }
/** New metadata does not grant David or anyone else additional permissions. */
export async function requireM17Access(write = false, review = false, surface = M17_API): Promise<M17Access> {
  if (!m17Enabled()) throw new M17Error(404, 'No disponible.')
  const access = await requireArea4Capability(prisma, M17_AREA, 'lectura', surface)
  if (access.ok === false) throw new M17Error(access.response.status, access.response.status === 401 ? 'Inicia sesión en el panel.' : 'No tienes permiso para ver Diagnósticos.')
  if (access.session.impersonation || (await trustedImpersonationContextResolutionFromRequest()).status !== 'absent') throw new M17Error(403, 'Sal de «Actuar como» para consultar Diagnósticos.')
  await assertM17Database()
  const actorId = access.principal.id
  const [own, crm, contacts] = await Promise.all([
    verificarPermisoServer(actorId, M17_AREA),
    verificarPermisoServer(actorId, 'admin.crm'),
    verificarPermisoServer(actorId, 'admin.crm.contactos'),
  ])
  if (!own.lectura || !crm.lectura || !contacts.lectura) throw new M17Error(403, 'Se requiere el acceso existente a CRM, Contactos y Diagnósticos.')
  // M17 is the exact isolated local-write exception approved for this module.
  // Recheck new-surface E/C consent, not just the legacy role/grant fallback.
  const [editScope, reviewScope] = await Promise.all([
    requireArea4Capability(prisma, M17_AREA, 'escritura', M17_API),
    requireArea4Capability(prisma, M17_AREA, 'confirmar', M17_API),
  ])
  const canWrite = editScope.ok && own.escritura && crm.escritura && contacts.escritura
  const canReview = canWrite && reviewScope.ok && own.confirmar
  if (write && !canWrite) throw new M17Error(403, 'No tienes permiso de edición para Diagnósticos.')
  if (review && !canReview) throw new M17Error(403, 'No tienes permiso para marcar un diagnóstico como revisado.')
  return { actorId, canWrite, canReview }
}
