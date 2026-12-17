import { NextResponse } from 'next/server'
import { area4RegisteredSurfaceArea } from './section-registry'
import { area4CanManagePayroll, area4PayrollSurface } from './payroll-access'
import { requireArea4Capability, requireLiveArea4Admin, type Area4Authorization, type Area4Database } from './live-admin'
import type { Area4Capability } from './policy'

/** Reviewer authority is an intersection with the registered route and live ACL. */
export async function requireArea4PayrollAccess(db: Area4Database, input: { path: string; capability: Area4Capability }): Promise<Area4Authorization> {
  const auth = await requireLiveArea4Admin(db)
  if (!auth.ok) return auth
  const codigo = area4RegisteredSurfaceArea(input.path, input.path.startsWith('/api/') ? 'api' : 'page')
  const identity = await db.usuarioAdmin.findUnique({ where: { id: auth.principal.id }, select: { id: true, activo: true, rol: true, email: true } })
  if (!codigo || !area4PayrollSurface(input.path) || !identity || !area4CanManagePayroll(identity, Boolean(auth.session.impersonation))) {
    return { ok: false, response: NextResponse.json({ error: 'Sin acceso a nóminas administrativas' }, { status: 403 }) }
  }
  return requireArea4Capability(db, codigo, input.capability, input.path)
}
