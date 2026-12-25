import type { Prisma } from '@prisma/client'
import { NextResponse } from 'next/server'
import type { Area4Principal } from '@/lib/area4/policy'

export class M10Error extends Error {
  constructor(readonly code: string, readonly status = 400, message?: string) {
    super(message ?? code)
  }
}

/** Isolated stage/local reads or the exact, explicitly read-only M10 preview. Never a routing or write grant. */
export function isM10StageConfigured(env: Record<string, string | undefined> = process.env): boolean {
  try {
    const url = new URL(env.DATABASE_URL ?? '')
    const stageBranch = !env.VERCEL_GIT_COMMIT_REF || env.VERCEL_GIT_COMMIT_REF === 'staging'
    const readOnlyPreview = env.VERCEL_ENV === 'preview'
      && env.VERCEL_GIT_COMMIT_REF === 'feat/m10-cierre-catalogo-20261225'
      && env.FINANCE_DEPLOYMENT_READ_ONLY === '1'
      && env.RENTABILIDAD_STAGING_ONLY === '1'
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && url.pathname === '/io_staging_finanzas'
      && decodeURIComponent(url.username) === 'io_staging_finanzas'
      && env.FINANCE_STAGING_SANDBOX === '1'
      && env.VERCEL_ENV !== 'production'
      && (stageBranch || readOnlyPreview)
      && env.IO_PRODUCTION_READ_ONLY !== '1'
  } catch { return false }
}

export function assertM10StageConfiguration(env: Record<string, string | undefined> = process.env): void {
  if (!isM10StageConfigured(env)) throw new M10Error('M10_STAGING_REQUIRED', 404, 'M10 solo está disponible en staging aislado.')
}

/** Both cron status and execution require the real staging branch, never the catalog preview or local fallback. */
export function assertM10CronConfiguration(env: Record<string, string | undefined> = process.env): void {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging'
    || env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || !isM10StageConfigured(env)) {
    throw new M10Error('M10_STAGING_REQUIRED', 404, 'El cron M10 solo está disponible en la rama staging aislada.')
  }
}

export async function assertM10StageIdentity(tx: Pick<Prisma.TransactionClient, '$queryRaw'>): Promise<void> {
  assertM10StageConfiguration()
  const rows = await tx.$queryRaw<Array<{ db: string; usuario: string }>>`
    SELECT current_database() AS db, current_user AS usuario LIMIT 1
  `
  if (rows.length !== 1 || rows[0].db !== 'io_staging_finanzas' || rows[0].usuario !== 'io_staging_finanzas') {
    throw new M10Error('M10_STAGING_REQUIRED', 404, 'M10 solo está disponible en staging aislado.')
  }
}

/** Financial sources cannot be written, even by an accidental query inside a reader. */
export async function m10Read<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  assertM10StageConfiguration()
  const { prisma } = await import('@/lib/prisma')
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`
    await assertM10StageIdentity(tx)
    return operation(tx)
  }, { isolationLevel: 'RepeatableRead', timeout: 60_000, maxWait: 15_000 })
}

export function m10CanReview(principal: Area4Principal, ownerId: number | null, impersonating = false): boolean {
  return !impersonating && ownerId === 3 && principal.id === 3 && principal.activo && principal.rol === 'SUPER_ADMIN'
}

export async function requireM10Access(
  area: 'tarifas' | 'cierre',
  capability: 'lectura' | 'exportar' | 'confirmar' = 'lectura',
): Promise<{ session: any; userId: number; principal: Area4Principal; canReview: boolean }> {
  // Prove the destination before even loading sessions or their database adapter.
  await m10Read(async () => undefined)
  const [{ prisma }, { requireArea4Capability }, { configuredArea4OwnerId }] = await Promise.all([
    import('@/lib/prisma'), import('@/lib/area4/live-admin'), import('@/lib/area4/policy'),
  ])
  const code = area === 'tarifas' ? 'admin.tarifas.catalogo' : 'admin.finanzas.cierre_mes'
  const surface = area === 'tarifas'
    ? `/api/admin/tarifas/catalogo${capability === 'exportar' ? '/excel' : ''}`
    : `/api/admin/finanzas/cierre-mes${capability === 'exportar' ? '/pdf' : ''}`
  const access = await requireArea4Capability(prisma, code, capability, surface)
  if ('response' in access) throw new M10Error('M10_ACCESS_REQUIRED', access.response.status, access.response.status === 401 ? 'Inicia sesión para acceder.' : 'No tienes permiso para esta acción.')
  if (access.session.impersonation) throw new M10Error('M10_IMPERSONATION_DENIED', 403, 'Sal de «Actuar como» para acceder a M10.')
  const canReview = m10CanReview(access.principal, configuredArea4OwnerId(), false)
  if (capability === 'confirmar' && (!canReview || process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1')) {
    throw new M10Error('M10_REVIEW_OWNER_REQUIRED', 403, 'Solo Víctor puede revisar el cierre en un staging con escritura habilitada.')
  }
  return { session: access.session, userId: access.principal.id, principal: access.principal, canReview: canReview && process.env.FINANCE_DEPLOYMENT_READ_ONLY !== '1' }
}

export const M10_HEADERS = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' }
export function m10Json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: M10_HEADERS })
}
export function m10Failure(error: unknown): NextResponse {
  if (error instanceof M10Error) return m10Json({ error: error.message, code: error.code }, error.status)
  // No SQL, credentials, session, private payroll or source payloads leave this boundary.
  return m10Json({ error: 'No se pudo completar la operación. Reintenta o revisa el estado de las fuentes.', code: 'M10_UNAVAILABLE' }, 503)
}
