import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { Session } from 'next-auth'
import { NextResponse, type NextRequest } from 'next/server'
import type { Area4Grant } from './policy'
import {
  DRAXTON_PAGE_PROFILE, DRAXTON_PAGE_DENIED, DRAXTON_PAGE_SURFACES,
  draxtonStageEnvironment, hasDraxtonPageMarker, isDraxtonPageTarget,
  draxtonExactAcl, draxtonApiCapability, draxtonHasIdentitySelector,
  draxtonActingReadAllows, draxtonOwnQueryAllowed,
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
  return authorizeDraxtonRequest(database, request, capability)
}

/** Exact Stage alias and configuration, not an arbitrary preview host or Production binding. */
export function draxtonOwnStageRequest(request: NextRequest): boolean {
  return process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'staging'
    && request.nextUrl.origin === 'https://staging.internetoperadores.com'
    && draxtonStageEnvironment(process.env)
}

export async function authorizeDraxtonOwnRequest(database: DraxtonPageDatabase, request: NextRequest, kind: 'gastos' | 'peticiones'): Promise<DraxtonOperationalAuthorization> {
  return authorizeDraxtonRequest(database, request, 'lectura', kind)
}

/** null is reserved to ordinary/no-scope. Any identifiable acting failure stays closed. */
async function authorizeDraxtonRequest(database: DraxtonPageDatabase, request: NextRequest, capability?: 'lectura' | 'escritura', ownKind?: 'gastos' | 'peticiones'): Promise<DraxtonOperationalAuthorization> {
  const deny = () => ({ ok: false as const, response: NextResponse.json({ error: DRAXTON_PAGE_DENIED }, { status: 403, headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' } }) })
  try {
    // MAC comes before getServerSession, missing-session checks and all legacy early-null paths.
    const { resolveSignedImpersonationContext } = await import('@/lib/impersonation-context')
    const context = resolveSignedImpersonationContext(request.headers.get('x-io-impersonation-context'))
    if (context.status === 'invalid' || request.headers.has('x-io-acting-session')) return deny()
    const [{ getToken }, { resolveLiveImpersonation, nextAuthSessionCookieName }] = await Promise.all([
      import('next-auth/jwt'), import('@/lib/impersonation'),
    ])
    const cookieName = nextAuthSessionCookieName()
    const decodedToken = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET, cookieName })
    // getToken returns null for failed decoding too; a presented native credential cannot reopen legacy.
    const nativeCredential = request.cookies.getAll().some(cookie => cookie.name === cookieName || cookie.name.startsWith(`${cookieName}.`))
      || request.headers.get('authorization')?.startsWith('Bearer ')
    if (!decodedToken && nativeCredential) return deny()
    const [{ getServerSession }, { authOptions }] = await Promise.all([import('next-auth'), import('@/lib/auth')])
    const session = await getServerSession(authOptions)
    const identifiableActing = Boolean(decodedToken?.impersonation) || Boolean(session?.impersonation) || context.status !== 'absent'
    if (!session?.user || session.user.userType !== 'admin') return identifiableActing ? deny() : null
    const scope = await readDraxtonPageScope(database, Number(session.user.id))
    if (scope === null) return identifiableActing ? deny() : null
    const path = request.nextUrl.pathname
    const query = request.nextUrl.searchParams
    if (!scope.valid || scope.userId !== Number(session.user.id) || draxtonHasIdentitySelector(query)
      || request.headers.has('next-action')) return deny()
    if (ownKind) {
      const ownPath = ownKind === 'gastos' ? '/api/empleado/gastos' : '/api/peticiones'
      // E0 for adopted ordinary and acting alike, before body or any transaction.
      if (request.method !== 'GET' || path !== ownPath || !draxtonOwnStageRequest(request)
        || !draxtonOwnQueryAllowed(ownKind, request.method, query)
        || !draxtonScopeCapability(scope, ownKind === 'gastos' ? 'empleado.portal' : 'empleado.peticiones', 'lectura')) return deny()
    } else {
      const match = DRAXTON_PAGE_SURFACES.find(s => s.api === path)
      const needed = draxtonApiCapability(path, request.method)
      if (!match || !needed || request.method === 'GET' && query.size !== 0 || (capability && needed.capability !== capability)
        || !draxtonScopeCapability(scope, needed.code, needed.capability)) return deny()
    }
    if (identifiableActing) {
      const { configuredArea4OwnerId } = await import('@/lib/area4/policy')
      if (!session.impersonation || context.status !== 'valid' || !draxtonActingReadAllows(path, request.method, query)
        || context.context.path !== path || context.context.method !== request.method || context.context.action !== null
        || context.context.targetId !== scope.userId || context.context.actorId !== configuredArea4OwnerId()
        || context.context.actorId !== Number(session.impersonation.actorId) || context.context.targetId !== Number(session.impersonation.targetId)
        || context.context.sessionId !== session.impersonation.sessionId) return deny()
      if (!decodedToken) return deny()
      // This native verifier reads the global ledger/fingerprint/current identities, not a tx snapshot.
      const live = await resolveLiveImpersonation(decodedToken)
      if (live.target.id !== scope.userId || live.actor.id !== context.context.actorId
        || live.active.sessionId !== context.context.sessionId) return deny()
    }
    return { ok: true, scope, session }
  } catch { return deny() }
}
