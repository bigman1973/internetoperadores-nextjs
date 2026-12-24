import { NextResponse } from 'next/server'
import { requireArea4Owner } from '@/lib/area4/live-admin'
import { prisma } from '@/lib/prisma'
import { renovacionesProduccion } from './store'
export async function requireRenovacionesRead(): Promise<NextResponse | null> {
  if (!renovacionesProduccion()) return NextResponse.json({ error: 'Renovaciones no está disponible en este entorno.' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
  const auth = await requireArea4Owner(prisma)
  return auth.ok === true ? null : auth.response
}
