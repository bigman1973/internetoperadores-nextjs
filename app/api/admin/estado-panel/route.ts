import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { requireArea4Owner } from '@/lib/area4/live-admin'
import { panelStatusStagingEnabled } from '@/lib/estado-panel/access'
import { readPanelStatus } from '@/lib/estado-panel/server'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET() {
  if (!panelStatusStagingEnabled()) return NextResponse.json({ error: 'No disponible' }, { status: 404 })
  const access = await requireArea4Owner(prisma)
  if (access.ok === false) return access.response
  try {
    return NextResponse.json(await readPanelStatus(), { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
  } catch {
    return NextResponse.json({ error: 'No se ha podido comprobar el estado del panel. Vuelve a cargar la vista.' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } })
  }
}
