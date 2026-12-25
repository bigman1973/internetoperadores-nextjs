import type { PrismaClient } from '@prisma/client'
import prisma from '@/lib/prisma'
import { M17Error, revisionSchema } from './http'
import { assertM17Database } from './server'
import type { M17Access } from './access'
const listSelect = { id: true, contactoId: true, kind: true, status: true, score: true, summary: true, createdAt: true, version: true } as const
const contactSelect = { id: true, nombre: true, email: true, empresa: true, telefono: true } as const
export async function readM17List(offset: number, limit: number, access: M17Access, db: PrismaClient = prisma) {
  await assertM17Database(db)
  const items = await db.m17Diagnostico.findMany({ select: listSelect, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: offset, take: limit + 1 })
  const page = items.slice(0, limit)
  const contacts = page.length ? await db.crmRegistroHubspot.findMany({ where: { id: { in: page.map(row => row.contactoId) } }, select: contactSelect, take: limit }) : []
  const byId = new Map(contacts.map(contact => [contact.id, contact]))
  return {
    items: page.map(({ contactoId, ...row }) => {
      const contact = byId.get(contactoId)
      return { ...row, name: contact?.nombre || 'Sin nombre', email: contact?.email || '', company: contact?.empresa || '' }
    }),
    hasMore: items.length > limit, canWrite: access.canWrite, canReview: access.canReview,
  }
}
export async function readM17Detail(id: string, access: M17Access, db: PrismaClient = prisma) {
  await assertM17Database(db)
  const row = await db.m17Diagnostico.findUnique({ where: { id }, select: { ...listSelect, answers: true, result: true, draft: true, reviewedAt: true, reviewedBy: true } })
  if (!row) throw new M17Error(404, 'Diagnóstico no encontrado.')
  const [contact, audit] = await Promise.all([
    db.crmRegistroHubspot.findUnique({ where: { id: row.contactoId }, select: contactSelect }),
    db.m17Revision.findMany({ where: { diagnosticoId: id }, select: { id: true, actorId: true, action: true, createdAt: true, version: true }, orderBy: { version: 'desc' }, take: 50 }),
  ])
  const { contactoId: _contactoId, ...detail } = row
  return { item: { ...detail, name: contact?.nombre || 'Sin nombre', email: contact?.email || '', company: contact?.empresa || '', phone: contact?.telefono || '' }, audit, canWrite: access.canWrite, canReview: access.canReview }
}
export async function reviseM17(value: unknown, access: M17Access, db: Pick<PrismaClient, '$transaction'> = prisma) {
  const parsed = revisionSchema.safeParse(value)
  if (!parsed.success) throw new M17Error(400, 'Revisa el borrador, la versión y la acción solicitada.')
  const input = parsed.data
  if (!access.canWrite || (input.status === 'REVISADO' && !access.canReview)) throw new M17Error(403, 'No tienes permiso para esta acción.')
  return db.$transaction(async tx => {
    await assertM17Database(tx)
    const before = await tx.m17Diagnostico.findUnique({ where: { id: input.id }, select: { id: true, version: true, draft: true, status: true } })
    if (!before) throw new M17Error(404, 'Diagnóstico no encontrado.')
    if (before.version !== input.version) throw new M17Error(409, 'Otra persona ha cambiado este diagnóstico. Conserva tu borrador y actualiza antes de guardar.')
    if (before.draft === input.draft && before.status === input.status) return { ok: true, version: before.version, status: before.status, unchanged: true }
    // Editing a reviewed text can never silently keep someone else's prior approval.
    if (before.status === 'REVISADO' && input.status === 'REVISADO' && !access.canReview) throw new M17Error(403, 'Una nueva versión revisada exige confirmar de nuevo.')
    const version = before.version + 1
    const result = await tx.m17Diagnostico.updateMany({ where: { id: input.id, version: input.version }, data: {
      draft: input.draft, status: input.status, version,
      reviewedAt: input.status === 'REVISADO' ? new Date() : null,
      reviewedBy: input.status === 'REVISADO' ? access.actorId : null,
    } })
    if (result.count !== 1) throw new M17Error(409, 'Otro cambio se ha guardado a la vez. Tu borrador no se ha sobrescrito.')
    await tx.m17Revision.create({ data: {
      diagnosticoId: input.id, actorId: access.actorId,
      action: input.status === 'REVISADO' ? 'REVISAR' : before.status === 'REVISADO' ? 'REABRIR' : 'EDITAR',
      version, previousDraft: before.draft, nextDraft: input.draft, previousStatus: before.status, nextStatus: input.status,
    } })
    return { ok: true, version, status: input.status }
  }, { timeout: 10000, maxWait: 5000 })
}
