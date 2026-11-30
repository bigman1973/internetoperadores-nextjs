import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { requireArea4Owner } from '@/lib/area4/live-admin'
import { ispMandaStagingEnabled, ispMandaSurface, ispMandaOriginAllowed, readIspMandaCommand } from '@/lib/area4/crm-isp-manda'
import { ErrorReglaIspManda, simularReglaIspManda, confirmarReglaIspManda } from '@/lib/area1-isp-manda'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300
const headers = { 'Cache-Control': 'private, no-store, max-age=0', Pragma: 'no-cache', Vary: 'Cookie' }
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers })
function puerta(request: Request) {
  if (!ispMandaStagingEnabled() || !ispMandaSurface(request)) return reply({ error: 'No disponible.' }, 404)
  if (!ispMandaOriginAllowed(request)) return reply({ error: 'La regla requiere HTTPS y esta misma página.', codigo: 'ORIGIN_NOT_ALLOWED' }, 403)
  return null
}
function failure(error: unknown) {
  if (error instanceof ErrorReglaIspManda) {
    const message = error.codigo === 'HASH_DISTINTO' || error.codigo === 'CONFLICTO_SERIALIZACION'
      ? 'Las propuestas o sus datos han cambiado. No se ha aplicado nada. Vuelve a simular.'
      : error.status === 403 ? 'Solo el propietario real, en staging aislado y sin Actuar como.'
        : 'No se ha aplicado nada. Revisa la simulación antes de confirmar.'
    return reply({ error: message, codigo: error.codigo }, error.status)
  }
  return reply({ error: 'No se ha aplicado nada: cualquier cambio de esta operación se revierte si falla el bloque o su recibo.', codigo: 'REVERTIDO' }, 500)
}
export async function GET(request: Request) {
  const closed = puerta(request)
  if (closed) return closed
  try {
    const plan = await simularReglaIspManda(prisma)
    // Evita mostrar correos incrustados por el CRM histórico en el campo nombre.
    return reply({ plan: { ...plan, acciones: plan.acciones.map(a => ({ ...a, nombreIsp: a.nombreIsp.includes('@') ? 'Nombre con correo oculto' : a.nombreIsp })) } })
  } catch (error) { return failure(error) }
}
export async function POST(request: Request) {
  const closed = puerta(request)
  if (closed) return closed
  try {
    const owner = await requireArea4Owner(prisma)
    if (owner.ok === false) return reply({ error: 'No autorizado.' }, owner.response.status)
    if (owner.session.impersonation != null) return reply({ error: 'No disponible durante Actuar como.' }, 403)
    const command = await readIspMandaCommand(request)
    if (command.errorStatus || !command.body) return reply({ error: 'Simula y confirma con la frase y huella exactas.' }, command.errorStatus ?? 400)
    const actor = owner.session.user.email
    if (!actor) return reply({ error: 'No autorizado.' }, 403)
    const resultado = await confirmarReglaIspManda(prisma, { actorId: owner.principal.id, actor, hashEsperado: command.body.hashEsperado })
    return reply({ resultado })
  } catch (error) { return failure(error) }
}
