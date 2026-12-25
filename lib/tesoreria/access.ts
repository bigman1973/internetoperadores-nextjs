import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { isArea4Owner } from '@/lib/area4/policy'

export const TREASURY_PROPOSED_PERMISSION = 'admin.finanzas.tesoreria'
export function privateTreasuryJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' } })
}
export type TreasuryPrincipal = { id: number; activo: boolean; rol: string }
export function treasuryPrincipalAllowed(principal: TreasuryPrincipal | null, isImpersonating: boolean): boolean {
  return !!principal && !isImpersonating && principal.rol === 'SUPER_ADMIN' && isArea4Owner(principal)
}
/** A separate live guard is intentional. Existing finance grants, inherited
 * permissions and a secondary CONTABILIDAD role do not open this new surface. */
export async function requireTreasuryAccess() {
  const session = await getServerSession(authOptions)
  if (!session?.user || session.user.userType !== 'admin') return { ok: false as const, response: privateTreasuryJson({ error: 'Inicia sesión para consultar Tesorería.' }, 401) }
  if (session.impersonation) return { ok: false as const, response: privateTreasuryJson({ error: 'Sal de «Actuar como» para consultar Tesorería.' }, 403) }
  const id = Number(session.user.id)
  if (!Number.isSafeInteger(id) || id <= 0) return { ok: false as const, response: privateTreasuryJson({ error: 'No autorizado.' }, 401) }
  const principal = await prisma.usuarioAdmin.findUnique({ where: { id }, select: { id: true, activo: true, rol: true } })
  if (!treasuryPrincipalAllowed(principal, false)) return { ok: false as const, response: privateTreasuryJson({ error: 'Tesorería está disponible por ahora solo para Superadmin.' }, 403) }
  return { ok: true as const, userId: id }
}
