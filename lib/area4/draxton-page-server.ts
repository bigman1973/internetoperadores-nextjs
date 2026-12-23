import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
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
export type DraxtonPageDatabase = Pick<PrismaClient, 'usuarioAdmin' | 'permisoUsuario' | 'auditoriaPermisosArea4' | '$queryRaw'>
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

type DraxtonStageScopeUser = Readonly<{
  id: number; activo: boolean; email: string; perfilAsignado: string | null; permisosArea4Vivos: boolean
}>
type DraxtonStageScopeRow = Readonly<{
  lectura: boolean; escritura: boolean; confirmar: boolean; exportar: boolean;
  area: Readonly<{ codigo: string; activo: boolean }>
}>
type DraxtonStageScopeEvidence = Readonly<{
  user: DraxtonStageScopeUser | null; latest: Readonly<{ despues: unknown }> | null; rows: readonly DraxtonStageScopeRow[]
}>
function draxtonStageScopeObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}
function draxtonStageScopeUserShape(v: unknown): v is DraxtonStageScopeUser {
  return draxtonStageScopeObject(v) && typeof v.id === 'number' && Number.isSafeInteger(v.id) && v.id > 0
    && typeof v.activo === 'boolean' && typeof v.email === 'string'
    && (v.perfilAsignado === null || typeof v.perfilAsignado === 'string') && typeof v.permisosArea4Vivos === 'boolean'
}
function draxtonStageScopeRowShape(v: unknown): v is DraxtonStageScopeRow {
  return draxtonStageScopeObject(v) && ['lectura', 'escritura', 'confirmar', 'exportar'].every(k => typeof v[k] === 'boolean')
    && draxtonStageScopeObject(v.area) && typeof v.area.codigo === 'string' && typeof v.area.activo === 'boolean'
}
/** Stage only: original user/latest filtered receipt/ACL projections. No Production pair or full-history engine. */
async function draxtonReadStageScopeEvidence(database: DraxtonPageDatabase, userId: number): Promise<DraxtonStageScopeEvidence> {
  const result = await database.$queryRaw<unknown>(Prisma.sql`
    SELECT
      (SELECT row_to_json(u) FROM
        (SELECT id, activo, email, perfil_asignado AS "perfilAsignado", permisos_area4_vivos AS "permisosArea4Vivos"
           FROM usuarios_admin WHERE id = ${userId}) AS u) AS "user",
      (SELECT row_to_json(r) FROM
        (SELECT despues FROM auditoria_permisos_area4
          WHERE objetivo_usuario_id = ${userId} AND operacion = 'PERMISO_CAMBIO' AND origen = ${DRAXTON_PAGE_AUDIT_ORIGIN}
          ORDER BY created_at DESC LIMIT 1) AS r) AS latest,
      (SELECT coalesce(json_agg(row_to_json(p)), '[]'::json) FROM
        (SELECT p.lectura, p.escritura, p.confirmar, p.exportar,
                jsonb_build_object('codigo', a.codigo, 'activo', a.activo) AS area
           FROM permiso_usuarios AS p LEFT JOIN permiso_areas AS a ON a.id = p.area_id
          WHERE p.usuario_id = ${userId}) AS p) AS rows
  `)
  if (!Array.isArray(result) || result.length !== 1 || !draxtonStageScopeObject(result[0])) throw new Error('DRAXTON_STAGE_SCOPE_EVIDENCE_SHAPE')
  const raw = result[0]
  if (!(raw.user === null || draxtonStageScopeUserShape(raw.user))
    || !(raw.latest === null || draxtonStageScopeObject(raw.latest) && 'despues' in raw.latest)
    || !Array.isArray(raw.rows) || !raw.rows.every(draxtonStageScopeRowShape)) throw new Error('DRAXTON_STAGE_SCOPE_EVIDENCE_SHAPE')
  const user: DraxtonStageScopeUser | null = raw.user
  if (user && user.id !== userId) throw new Error('DRAXTON_STAGE_SCOPE_EVIDENCE_ID')
  const latest = raw.latest as Readonly<{ despues: unknown }> | null
  return { user, latest, rows: raw.rows }
}

/** null is exclusively a non-adopted personal profile; identifiable invalid markers never fall back. */
export async function readDraxtonPageScope(database: DraxtonPageDatabase, userId: number): Promise<DraxtonPageScope | null> {
  if (!isDraxtonPageTarget(userId)) return null
  const { user, latest, rows } = await draxtonReadStageScopeEvidence(database, userId)
  // An immutable application receipt identifies the profile even if its marker
  // is subsequently removed/replaced: never reopen economic legacy readers.
  if (!user) return latest ? { userId, valid: false, email: '', revision: '', grants: [] } : null
  if (!hasDraxtonPageMarker(user.perfilAsignado) && !latest) return null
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
