import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { Session } from 'next-auth'
import { NextResponse, type NextRequest } from 'next/server'
import type { Area4Grant } from './policy'
import {
  DRAXTON_PAGE_PROFILE, DRAXTON_PAGE_DENIED, DRAXTON_PAGE_SURFACES,
  draxtonStageEnvironment, hasDraxtonPageMarker, isDraxtonPageTarget,
  draxtonExactAcl, draxtonApiCapability, draxtonHasIdentitySelector,
  draxtonActingReadAllows,
} from './draxton-page-contract'

export const DRAXTON_PAGE_AUDIT_ORIGIN = 'area4/staging/draxton-pages/v1'
export type DraxtonPageDatabase = Pick<PrismaClient, 'usuarioAdmin' | 'permisoUsuario' | 'auditoriaPermisosArea4'>
export type DraxtonPageScope = Readonly<{ userId: number; valid: boolean; email: string; revision: string; grants: readonly Area4Grant[] }>

export function draxtonPageRevision(input: { userId: number; activo: boolean; permisosArea4Vivos: boolean; perfilAsignado: string | null; grants: readonly Area4Grant[] }): string {
  const canonical = {
    userId: input.userId, activo: input.activo, permisosArea4Vivos: input.permisosArea4Vivos,
    perfilAsignado: input.perfilAsignado,
    grants: input.grants.map(g => ({ codigo: g.codigo, lectura: g.lectura, escritura: g.escritura, confirmar: g.confirmar, exportar: g.exportar }))
      .sort((a, b) => a.codigo.localeCompare(b.codigo)),
  }
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}

/** Pure predicate; runtime supplies exclusively freshly read server rows. */
export function draxtonPersonalProfileValid(input: {
  userId: number; activo: boolean; permisosArea4Vivos: boolean; perfilAsignado: string | null;
  grants: readonly Area4Grant[]; positiveAreasActive: boolean; revision: string;
  audited: { revision?: unknown; perfilAsignado?: unknown; usuarioId?: unknown } | null;
}, env: Record<string, string | undefined> = process.env): boolean {
  return isDraxtonPageTarget(input.userId) && draxtonStageEnvironment(env) && input.activo && input.permisosArea4Vivos
    && input.perfilAsignado === DRAXTON_PAGE_PROFILE && draxtonExactAcl(input.grants) && input.positiveAreasActive
    && input.audited?.revision === input.revision && input.audited?.perfilAsignado === DRAXTON_PAGE_PROFILE
    && input.audited?.usuarioId === input.userId
}

/** null is exclusively a non-adopted personal profile; identifiable invalid markers never fall back. */
export async function readDraxtonPageScope(database: DraxtonPageDatabase, userId: number): Promise<DraxtonPageScope | null> {
  if (!isDraxtonPageTarget(userId)) return null
  const user = await database.usuarioAdmin.findUnique({ where: { id: userId },
    select: { id: true, activo: true, email: true, perfilAsignado: true, permisosArea4Vivos: true } })
  const latest = await database.auditoriaPermisosArea4.findFirst({
    where: { objetivoUsuarioId: userId, operacion: 'PERMISO_CAMBIO', origen: DRAXTON_PAGE_AUDIT_ORIGIN },
    orderBy: { createdAt: 'desc' }, select: { despues: true },
  })
  // An immutable application receipt identifies the profile even if its marker
  // is subsequently removed/replaced: never reopen economic legacy readers.
  if (!user) return latest ? { userId, valid: false, email: '', revision: '', grants: [] } : null
  if (!hasDraxtonPageMarker(user.perfilAsignado) && !latest) return null
  const rows = await database.permisoUsuario.findMany({ where: { usuarioId: userId },
    select: { lectura: true, escritura: true, confirmar: true, exportar: true, area: { select: { codigo: true, activo: true } } } })
  const grants = rows.map(row => ({ codigo: row.area.codigo, lectura: row.lectura, escritura: row.escritura,
    confirmar: row.confirmar, exportar: row.exportar }))
  const revision = draxtonPageRevision({ userId, activo: user.activo, permisosArea4Vivos: user.permisosArea4Vivos, perfilAsignado: user.perfilAsignado, grants })
  const after = latest?.despues as { revision?: unknown; perfilAsignado?: unknown; usuarioId?: unknown } | null
  const valid = draxtonPersonalProfileValid({ userId, activo: user.activo, permisosArea4Vivos: user.permisosArea4Vivos,
    perfilAsignado: user.perfilAsignado, grants, positiveAreasActive: rows.every(row => !row.lectura || row.area.activo), revision, audited: after })
  return { userId, valid, email: user.email, revision, grants }
}

export function draxtonScopeCapability(scope: DraxtonPageScope, code: string, capability: 'lectura' | 'escritura'): boolean {
  return scope.valid && scope.grants.some(g => g.codigo === code && g.lectura && g[capability])
}

export type DraxtonOperationalAuthorization = null | Readonly<{ ok: false; response: NextResponse }> | Readonly<{ ok: true; scope: DraxtonPageScope; session: Session }>

/** Only the effective server session is consulted; client booleans and actor selectors are never authority. */
export async function authorizeDraxtonOperationalRequest(database: DraxtonPageDatabase, request: NextRequest, capability?: 'lectura' | 'escritura'): Promise<DraxtonOperationalAuthorization> {
  const [{ getServerSession }, { authOptions }] = await Promise.all([import('next-auth'), import('@/lib/auth')])
  const session = await getServerSession(authOptions)
  if (!session?.user || session.user.userType !== 'admin') return null
  const scope = await readDraxtonPageScope(database, Number(session.user.id))
  if (scope === null) return null
  const deny = () => ({ ok: false as const, response: NextResponse.json({ error: DRAXTON_PAGE_DENIED }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } }) })
  if (!scope.valid || draxtonHasIdentitySelector(request.nextUrl.searchParams)) return deny()
  const path = request.nextUrl.pathname
  const match = DRAXTON_PAGE_SURFACES.find(s => s.api === path)
  const needed = draxtonApiCapability(path, request.method)
  if (!match || !needed || request.method === 'GET' && request.nextUrl.searchParams.size !== 0 || (capability && needed.capability !== capability)
    || !draxtonScopeCapability(scope, needed.code, needed.capability)) return deny()
  if (session.impersonation && !draxtonActingReadAllows(path, request.method, request.nextUrl.searchParams)) return deny()
  return { ok: true, scope, session }
}
