import { NextRequest, NextResponse } from 'next/server'
import { headers } from 'next/headers'
import { prisma } from '@/lib/prisma'
import { requireLiveArea4Admin, requireArea4Capability } from '@/lib/area4/live-admin'
import { isArea4Owner } from '@/lib/area4/policy'
import { ReportsError, assertReportsPdfEnvironment } from './core'

export const reportsHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie' }
const reportsArea = 'admin.clientes.ggcc.draxton.informes'
const reportsPage = '/admin/clientes/ggcc/draxton/informes'
const reportsGenerator = '/api/admin/clientes/ggcc/draxton/informes/generar'

export function reportsPrincipalAllowed(principal: {id: number; activo: boolean; rol: string}, impersonation = false) {
  return principal.activo && !impersonation && (principal.rol === 'GERENTE' || isArea4Owner(principal))
}

function rejectActingContext(requestHeaders: Pick<Headers, 'has'>) {
  if (requestHeaders.has('x-io-acting-session') || requestHeaders.has('x-io-impersonation-context') || requestHeaders.has('next-action')) {
    throw new ReportsError('Sal de Actuar como para acceder a los informes.', 403)
  }
}

async function requireReportsPrincipal(capability: 'lectura' | 'exportar', path: string): Promise<{id: number}> {
  const resolved = await requireLiveArea4Admin(prisma)
  if ('response' in resolved) throw new ReportsError('No autorizado.', resolved.response.status)
  if (!reportsPrincipalAllowed(resolved.principal, Boolean(resolved.session.impersonation))) throw new ReportsError('Sólo Superadmin y Gerente pueden acceder a los informes.', 403)
  const canonical = await requireArea4Capability(prisma, reportsArea, capability, path)
  if (!canonical.ok || canonical.session.impersonation || canonical.principal.id !== resolved.principal.id) throw new ReportsError('No tienes permiso para esta operación de Informes.', 403)
  return { id: resolved.principal.id }
}

/** The copied PDF handler calls this both before reading data and before returning bytes. */
export async function requireReportsRequest(req: NextRequest): Promise<{id: number}> {
  assertReportsPdfEnvironment()
  rejectActingContext(req.headers)
  if (req.method !== 'GET' || req.nextUrl.pathname !== reportsGenerator) throw new ReportsError('Operación de informe no habilitada.', 403)
  return requireReportsPrincipal('exportar', reportsGenerator)
}

/** Restrict only the new PDF panel; do not change access or behaviour of the legacy monthly page. */
export async function canViewHoursReport(): Promise<boolean> {
  try {
    assertReportsPdfEnvironment()
    rejectActingContext(await headers())
    await requireReportsPrincipal('lectura', reportsPage)
    return true
  } catch { return false }
}

export function reportsErrorResponse(error: unknown) {
  if (error instanceof ReportsError) return NextResponse.json({error: error.message}, {status: error.status, headers: reportsHeaders})
  return NextResponse.json({error: 'No se pudo completar el informe. Inténtalo de nuevo.'}, {status: 500, headers: reportsHeaders})
}
