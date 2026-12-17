import { NextResponse } from 'next/server'
import { area4SectionByKey } from './section-registry'
import { isArea4Owner, type Area4Grant, type Area4Principal } from './policy'
import { requireLiveArea4Admin, type Area4Authorization, type Area4Database } from './live-admin'

export const AREA4_VINCULOS_REVIEW_CODE = 'admin.crm.isp.revision_vinculos'
export function area4VinculosReviewSurface(path: string, method: string): boolean {
  return Boolean(area4SectionByKey('crm-revision-vinculos')?.delegatedReads?.some(surface => surface.path === path && surface.methods.some(m => m === method)))
}
export function area4VinculosReviewAllows(input: { principal: Area4Principal; grants: readonly Area4Grant[]; adopted: boolean; isImpersonating?: boolean }): boolean {
  if (!input.principal.activo || input.isImpersonating) return false
  if (isArea4Owner(input.principal)) return true
  return input.principal.rol === 'CONTABILIDAD' && input.adopted
    && input.grants.some(grant => grant.codigo === AREA4_VINCULOS_REVIEW_CODE && grant.lectura)
}
/** Owner writes remain in the original helper; this grants ONLY three GET/HEAD reads. */
export async function requireArea4VinculosReview(db: Area4Database, request: Request): Promise<Area4Authorization> {
  const auth = await requireLiveArea4Admin(db)
  if (!auth.ok) return auth
  const url = new URL(request.url)
  if (process.env.VERCEL_ENV !== 'preview' || process.env.FINANCE_STAGING_SANDBOX !== '1'
    || !area4VinculosReviewSurface(url.pathname, request.method) || request.headers.has('next-action')
    || ['as', 'verComo', 'usuarioId'].some(key => url.searchParams.has(key))) return denied()
  const user = await db.usuarioAdmin.findUnique({ where: { id: auth.principal.id }, select: {
    id: true, activo: true, rol: true, permisosArea4Vivos: true,
    permisos: { where: { area: { codigo: AREA4_VINCULOS_REVIEW_CODE, activo: true } }, select: { lectura: true, escritura: true, area: { select: { codigo: true } } } },
  } })
  const allowed = user && area4VinculosReviewAllows({ principal: user, adopted: user.permisosArea4Vivos,
    grants: user.permisos.map(p => ({ codigo: p.area.codigo, lectura: p.lectura, escritura: p.escritura })), isImpersonating: Boolean(auth.session.impersonation) })
  return allowed ? auth : denied()
}
function denied(): Area4Authorization { return { ok: false, response: NextResponse.json({ error: 'Sin permiso para revisar vínculos' }, { status: 403 }) } }
