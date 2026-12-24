import { NextResponse } from 'next/server'
import { requireRenovacionesRead } from '@/lib/renovaciones/auth'
import { leerRenovaciones } from '@/lib/renovaciones/store'
export const dynamic = 'force-dynamic'
export async function GET() {
  try {
    const denied = await requireRenovacionesRead()
    if (denied) return denied
    return NextResponse.json(await leerRenovaciones(), { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return NextResponse.json({ error: 'No se han podido comprobar los contratos y las facturas. No se muestra ninguna cifra parcial. Inténtalo de nuevo.' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } })
  }
}
