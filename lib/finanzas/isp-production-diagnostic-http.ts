import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { financeEnvironment } from '@/lib/finanzas/finance-environment'
import { assertFinanceRuntimeReady } from '@/lib/finanzas/finance-runtime-safety'
import { diagnoseProductionIsp, type IspDiagnosticResult } from '@/lib/finanzas/isp-production-diagnostic'

const HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  Vary: 'Cookie',
}
const generic = { estado: 'no conecta', codigoHttp: null } as const
const result = (status: number, value: IspDiagnosticResult | typeof generic = generic) => NextResponse.json(value, { status, headers: HEADERS })
function actingSession(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  return Object.keys(value).some(key => /impersonat|acting|^(original|actorId|targetId)$/i.test(key))
}

/** Closed diagnostic dispatched only by the existing canonical GET.
 * Original proxy, request policy and exact physical registry remain unchanged. */
export async function handleIspProductionDiagnostic(req: NextRequest) {
  try {
    // Explicit HEAD handler below also prevents Next's implicit GET-on-HEAD.
    if (req.method !== 'GET') return result(405)
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.userType !== 'admin') return result(401)
    if (actingSession(session) || actingSession(session.user)) return result(403)
    for (const key of req.headers.keys()) {
      // The proxy overwrites this presentation hint on every request. It is
      // never identity or authority; all live-admin and no-acting gates remain.
      if (key.toLowerCase() === 'x-io-admin-render-surface') continue
      if (/impersonat|acting|^x-io-(actor|target|admin|effective|user)(-|$)|^next-action$/i.test(key)) return result(403)
    }
    const id = Number(session.user.id)
    if (!Number.isSafeInteger(id) || id <= 0) return result(401)
    // Trusted server configuration only. No env files or request overrides.
    if (financeEnvironment({
      stagingSandbox: process.env.FINANCE_STAGING_SANDBOX,
      vercelEnvironment: process.env.VERCEL_ENV,
      productionEnabled: process.env.FINANCE_MODEL_PRODUCTION_ENABLED,
      automaticLinksDisabled: process.env.FINANCE_AUTOMATIC_LINKS_DISABLED,
      databaseUrl: process.env.DATABASE_URL,
    }) !== 'production') return result(403)
    const allowed = await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
      await assertFinanceRuntimeReady(tx)
      const admin = await tx.usuarioAdmin.findUnique({ where: { id }, select: { id: true, activo: true, rol: true } })
      return admin?.id === id && admin.activo === true && admin.rol === 'SUPER_ADMIN'
    }, { isolationLevel: 'ReadCommitted', maxWait: 5_000, timeout: 5_000 })
    if (!allowed) return result(403)
    // Parameters are checked only after authentication and live authorization.
    const url = new URL(req.url)
    if (url.pathname !== '/api/admin/finanzas/facturas-emitidas' || [...url.searchParams.keys()].length !== 1 || url.searchParams.get('diagnostico') !== 'isp' || url.hash || req.body !== null) return result(403)
    if (req.headers.get('sec-purpose')?.toLowerCase().includes('prefetch') || req.headers.has('next-router-prefetch') || req.headers.get('purpose')?.toLowerCase() === 'prefetch') return result(403)
    return result(200, await diagnoseProductionIsp())
  } catch {
    // Includes finance guard, runtime identity and DB failures. No live SUPER_ADMIN
    // proof survives a failed transaction; never disclose technical details here.
    return result(403)
  }
}

export async function HEAD() { return new NextResponse(null, { status: 405, headers: { ...HEADERS, Allow: 'GET' } }) }
