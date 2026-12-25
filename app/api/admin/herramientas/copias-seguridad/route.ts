import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { requireArea4Owner } from '@/lib/area4/live-admin'
import { m15StagingEnabled } from '@/lib/m15/access'
import { readM15BackupStatus } from '@/lib/m15/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' }
  if (!m15StagingEnabled()) return NextResponse.json({ error: 'No disponible' }, { status: 404, headers })
  const access = await requireArea4Owner(prisma)
  if (access.ok === false) { Object.entries(headers).forEach(([key, value]) => access.response.headers.set(key, value)); return access.response }
  if (new URL(request.url).search) return NextResponse.json({ error: 'Esta consulta no admite parámetros.' }, { status: 400, headers })
  return NextResponse.json(await readM15BackupStatus(), { headers })
}
