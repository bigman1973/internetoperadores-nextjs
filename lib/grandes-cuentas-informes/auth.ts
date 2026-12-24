import { NextRequest, NextResponse } from 'next/server'
import { redirect } from 'next/navigation'
import { prisma } from '@/lib/prisma'
import { requireLiveArea4Admin, requireArea4Capability } from '@/lib/area4/live-admin'
import { isArea4Owner } from '@/lib/area4/policy'
import { area4RegisteredSurface } from '@/lib/area4/section-registry'
import { ReportsError, assertReportsStage, reportAccount } from './core'
import { ZodError } from 'zod'

export const reportsHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie' }
export function reportsPrincipalAllowed(principal: {id: number; activo: boolean; rol: string}, impersonation = false) {
  return principal.activo && !impersonation && (principal.rol === 'GERENTE' || isArea4Owner(principal))
}
export async function requireReportsRequest(req: NextRequest): Promise<{id: number}> {
  assertReportsStage()
  // A native role never overrides an effective Actuar como identity or a signed context.
  if (req.headers.has('x-io-acting-session') || req.headers.has('x-io-impersonation-context') || req.headers.has('next-action')) throw new ReportsError('Sal de Actuar como para acceder a los informes.', 403)
  const resolved = await requireLiveArea4Admin(prisma)
  if ('response' in resolved) throw new ReportsError('No autorizado.', resolved.response.status)
  if (!reportsPrincipalAllowed(resolved.principal, Boolean(resolved.session.impersonation))) throw new ReportsError('Sólo Superadmin y Gerente pueden acceder a los informes.', 403)
  const needed = req.method === 'POST' ? 'escritura' : req.nextUrl.searchParams.get('formato') === 'horas' || req.nextUrl.searchParams.has('informeId') || req.nextUrl.searchParams.get('download') === '1' ? 'exportar' : 'lectura'
  const canonical = await requireArea4Capability(prisma, 'admin.clientes.ggcc.draxton.informes', needed, req.nextUrl.pathname)
  if (!canonical.ok || canonical.session.impersonation || canonical.principal.id !== resolved.principal.id) throw new ReportsError('No tienes permiso para esta operación de Informes.', 403)
  if (req.method === 'POST') {
    if (req.nextUrl.protocol !== 'https:' || req.headers.get('origin') !== req.nextUrl.origin || req.headers.get('sec-fetch-site') !== 'same-origin') throw new ReportsError('La subida debe realizarse desde este panel.', 403)
    if (process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1') throw new ReportsError('El archivo está en modo de sólo lectura.', 403)
  }
  return {id: resolved.principal.id}
}
/** The facade's Draxton permission is never authority to read or write another account. */
export async function requireReportsAccount(req: NextRequest, account: string): Promise<{id: number}> {
  const principal = await requireReportsRequest(req), cuenta = reportAccount(account)
  const reportsPage = `/admin/clientes/ggcc/${cuenta}/informes`, rootPage = `/admin/clientes/ggcc/${cuenta}`
  const match = area4RegisteredSurface(reportsPage, 'page') ?? area4RegisteredSurface(rootPage, 'page')
  if (!match || !(match.section.areaCode === `admin.clientes.ggcc.${cuenta}` || match.section.areaCode.startsWith(`admin.clientes.ggcc.${cuenta}.`))) throw new ReportsError('Esta gran cuenta no tiene un apartado autorizado para archivar informes.', 403)
  const needed = req.method === 'POST' ? 'escritura' : req.nextUrl.searchParams.has('informeId') || req.nextUrl.searchParams.get('download') === '1' ? 'exportar' : 'lectura'
  const canonical = await requireArea4Capability(prisma, match.section.areaCode, needed, match.surface.path)
  if (!canonical.ok || canonical.session.impersonation || canonical.principal.id !== principal.id) throw new ReportsError('No tienes permiso para los informes de esta gran cuenta.', 403)
  return principal
}
export async function requireReportsPage(): Promise<void> {
  try {
    assertReportsStage()
    const resolved = await requireLiveArea4Admin(prisma)
    if (!('response' in resolved) && reportsPrincipalAllowed(resolved.principal, Boolean(resolved.session.impersonation))) {
      const canonical = await requireArea4Capability(prisma, 'admin.clientes.ggcc.draxton.informes', 'lectura', '/admin/clientes/ggcc/draxton/informes')
      if (canonical.ok && !canonical.session.impersonation && canonical.principal.id === resolved.principal.id) return
    }
  } catch { /* fail closed; never expose connection or provider messages */ }
  redirect('/admin')
}
export function reportsErrorResponse(error: unknown) {
  if (error instanceof ReportsError) return NextResponse.json({error: error.message}, {status: error.status, headers: reportsHeaders})
  if (error instanceof ZodError) return NextResponse.json({error: 'Revisa el título, la fecha, el tipo y la versión del informe.'}, {status: 400, headers: reportsHeaders})
  return NextResponse.json({error: 'No se pudo completar el informe. Inténtalo de nuevo.'}, {status: 500, headers: reportsHeaders})
}
