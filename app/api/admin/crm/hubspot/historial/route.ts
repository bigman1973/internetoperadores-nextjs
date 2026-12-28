import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { importacionesCrmCerradas } from '@/lib/area1-puertas-produccion'
import { authOptions } from '@/lib/auth'
import { ejecutarHistorialHubspot } from '@/lib/area1-hubspot-historial'
import { ErrorAuditoriaImportacion, ErrorImportacionNoAuditada, propietarioImportacion, registrarReciboImportacion } from '@/lib/area1-import-recibo'
import { m2DashboardStagingEnabled } from '@/lib/m2/dashboard-summary-access'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * Historial de HubSpot → ficha única. Solo SUPER_ADMIN.
 * GET  → simular: lee HubSpot (solo GET) y devuelve el resumen; no escribe nada en ningún sitio.
 *        Al ser GET, el sandbox de staging lo deja pasar sin abrir ninguna excepción.
 * POST { confirmar: true } → importar: escribe en el panel, idempotente y sin duplicar. Nunca escribe en HubSpot.
 *        En staging (FINANCE_STAGING_SANDBOX=1) el middleware lo sigue bloqueando.
 */
async function ejecutar(modo: 'simular' | 'importar', actorId?: number) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id || session.user.userType !== 'admin') return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  if (session.user.role !== 'SUPER_ADMIN') return NextResponse.json({ error: 'Solo superadministrador.' }, { status: 403 })
  let m2Committed = false
  try {
    const resultado = await ejecutarHistorialHubspot(modo, String(session.user.email || session.user.id), undefined, actorId ? {
      actorId,
      ...(modo === 'importar' && m2DashboardStagingEnabled() ? {
        registrar: async (...args: Parameters<typeof registrarReciboImportacion>) => {
          // The native receipt is built from confirmed batches and an already committed
          // journal. Capture that fact even if recording this receipt subsequently fails.
          if (args[1].despues.journalId) m2Committed = true
          return registrarReciboImportacion(...args)
        },
      } : {}),
    } : undefined)
    if (modo === 'importar') m2Committed = true
    return NextResponse.json(resultado, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (e) {
    if (e instanceof ErrorAuditoriaImportacion) return NextResponse.json({ error: 'La importación ha terminado, pero no se pudo registrar en la auditoría. Avisa al Área 4.', auditoria: 'NO_REGISTRADA' }, { status: 500 })
    if (e instanceof ErrorImportacionNoAuditada) return NextResponse.json({ error: 'La importación ha fallado y no se pudo registrar en la auditoría.', auditoria: 'NO_REGISTRADA' }, { status: 500 })
    const msg = e instanceof Error ? e.message : 'Error'
    const status = /P2002|Unique constraint/.test(msg) ? 409 : 500
    return NextResponse.json({ error: status === 409 ? 'Ya hay una sincronización de HubSpot en curso.' : msg.slice(0, 300) }, { status })
  } finally {
    if (m2Committed && m2DashboardStagingEnabled()) {
      try {
        const { notifyM2DashboardImport } = await import('@/lib/m2/dashboard-summary-import')
        await notifyM2DashboardImport('crm-hubspot-history')
      } catch { console.info('[m2-dashboard-import]', JSON.stringify({ code: 'M2_IMPORT_FAILED' })) }
    }
  }
}

export async function GET() {
  if (importacionesCrmCerradas()) return NextResponse.json({ error: 'No disponible.' }, { status: 404 })
  // TANDA 3c's shared flag authorizes only the ISP file, not HubSpot reads.
  if (process.env.VERCEL_ENV === 'production') return NextResponse.json({ error: 'No disponible.' }, { status: 404 })
  return ejecutar('simular')
}

export async function POST(request: Request) {
  if (importacionesCrmCerradas()) return NextResponse.json({ error: 'No disponible.' }, { status: 404 })
  if (process.env.VERCEL_ENV === 'production') return NextResponse.json({ error: 'No disponible.' }, { status: 404 })
  const body = await request.json().catch(() => ({}))
  if (body?.confirmar !== true) return NextResponse.json({ error: 'Simula primero y confirma la importación.' }, { status: 400 })
  // Propietario canónico vivo y sin «Actuar como» (frontera del Área 4); su id firma el recibo.
  const owner = await propietarioImportacion()
  if (!owner.ok || !owner.actorId) return owner.response!
  return ejecutar('importar', owner.actorId)
}
