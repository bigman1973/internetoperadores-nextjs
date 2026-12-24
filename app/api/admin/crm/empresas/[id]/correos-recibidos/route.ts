import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { authorizeCrmEmpresas, canAccessCrmRelated } from '@/lib/crm-empresas-auth'
import { bloqueoActuacion, m365LecturaHabilitada, tipoConsultaOutlookFicha } from '@/lib/area1-m365'
import { getOutlookConnectionStatus, getOutlookUserAccessToken } from '@/lib/outlook-user-connection'
import { direccionesRecibidos, leerCorreosRecibidos, leerAgendaOutlook } from '@/lib/area1-m365-graph'
import { eventosDeRecibidos, type EventoFicha } from '@/lib/area1-ficha-cliente'
export const dynamic = 'force-dynamic'
const DIAS = 180
const SIN_CACHE = { 'Cache-Control': 'no-store' }
/**
 * Área 1 · Correos y reuniones de las personas de la ficha en el Outlook de quien la mira.
 * Solo lectura con su permiso delegado (GET /me/messages o /me/calendarView).
 * No guarda contenido/actividad, no marca como leído y no envía ni crea nada.
 * Cada usuario ve únicamente su propio buzón; no disponible durante «Actuar como».
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!m365LecturaHabilitada()) return NextResponse.json({ error: 'No disponible.' }, { status: 404, headers: SIN_CACHE })
  const url = new URL(request.url)
  const tipo = tipoConsultaOutlookFicha(url)
  if (tipo === null) {
    return NextResponse.json({ error: 'Consulta de Outlook no válida.' }, { status: 400, headers: SIN_CACHE })
  }
  const reuniones = tipo === 'reuniones'
  const auth = await authorizeCrmEmpresas()
  if (auth.status !== 200 || !auth.user) return NextResponse.json({ error: auth.status === 401 ? 'No autorizado.' : 'No tienes permiso para ver esta ficha.' }, { status: auth.status })
  const session = await getServerSession(authOptions)
  const actuacion = bloqueoActuacion(session)
  if (actuacion) return NextResponse.json({ error: actuacion }, { status: 403, headers: SIN_CACHE })
  const userId = Number(auth.user.id)
  if (!session?.user?.id || session.user.userType !== 'admin' || Number(session.user.id) !== userId) {
    return NextResponse.json({ error: 'La consulta debe usar el Outlook del usuario conectado.' }, { status: 403, headers: SIN_CACHE })
  }
  const email = String(session.user.email || '').trim().toLowerCase()
  const conexion = await getOutlookConnectionStatus(userId)
  if (!conexion.enabled) return NextResponse.json({ error: 'La conexión con Outlook no está activa en este entorno.', estado: 'desactivado' }, { status: 409, headers: SIN_CACHE })
  const permiso = reuniones ? conexion.calendarRead : conexion.mailRead
  if (!conexion.connected || !permiso) return NextResponse.json({ error: conexion.connected ? `Tu conexión de Outlook aún no incluye ${reuniones ? 'Calendars.Read' : 'Mail.Read'} de lectura.` : 'Conecta tu Outlook para consultar aquí la actividad del cliente.', estado: 'sin_conexion' }, { status: 409, headers: SIN_CACHE })
  const { id } = await context.params
  // Igual que la ficha: las personas solo cuentan si quien mira puede leer contactos.
  const verContactos = await canAccessCrmRelated(auth.user, 'admin.crm.contactos')
  const empresa = await prisma.crmEmpresa.findUnique({
    where: { id },
    select: { email: true, contactos: { where: { activo: true }, take: verContactos ? 50 : 0, orderBy: [{ principal: 'desc' }, { createdAt: 'asc' }], select: { contactoId: true, contacto: { select: { nombre: true, email: true } } } } },
  })
  if (!empresa) return NextResponse.json({ error: 'Empresa no encontrada.' }, { status: 404, headers: SIN_CACHE })
  const personas = empresa.contactos.map((c) => ({ id: c.contactoId, nombre: c.contacto.nombre || c.contacto.email || 'Contacto sin nombre', email: c.contacto.email }))
  const direcciones = direccionesRecibidos([...personas.map((p) => p.email), empresa.email])
  if (!direcciones.length) return NextResponse.json({ eventos: [], direcciones: 0, dias: reuniones ? 90 : DIAS, tipo: reuniones ? 'reuniones' : 'correo' }, { headers: SIN_CACHE })
  let token
  try { token = await getOutlookUserAccessToken(userId, email, reuniones ? 'calendario-lectura' : 'correo-lectura') } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Vuelve a conectar Outlook.', estado: 'sin_conexion' }, { status: 401, headers: SIN_CACHE })
  }
  const ahora = new Date()
  if (reuniones) {
    const desde = new Date(ahora.getTime() - 30 * 86_400_000)
    const hasta = new Date(ahora.getTime() + 60 * 86_400_000)
    const r = await leerAgendaOutlook(token.accessToken, desde, hasta)
    if (!r.ok) return NextResponse.json({ error: 'Microsoft 365 no ha devuelto tus reuniones ahora. Inténtalo más tarde.', codigoGraph: r.status }, { status: 502, headers: SIN_CACHE })
    const permitidas = new Set(direcciones)
    const personasPorEmail = new Map(personas.filter(p => p.email).map(p => [p.email!.trim().toLowerCase(), p]))
    const vistos = new Set<string>()
    const eventos: EventoFicha[] = []
    for (const ev of r.eventos) {
      if (!ev.inicio || Number.isNaN(Date.parse(ev.inicio)) || vistos.has(ev.id)) continue
      const coincidencia = [...ev.asistentes, ...(ev.organizador ? [ev.organizador] : [])].find(e => permitidas.has(e.trim().toLowerCase()))
      if (!coincidencia) continue
      vistos.add(ev.id)
      const persona = personasPorEmail.get(coincidencia.trim().toLowerCase())
      eventos.push({ id: `outlook-reunion:${ev.id}`, cat: 'meet', tipo: 'Reunión en tu Outlook', quien: persona?.nombre || 'Persona de la ficha', titulo: ev.asunto || '(sin asunto)', texto: 'Reunión de tu calendario. No se guarda ni modifica en el CRM.', cuando: new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ev.inicio)), fechaIso: ev.inicio, fuente: 'Outlook', contactoId: persona?.id || null, etiqueta: 'Solo lectura', acciones: [] })
    }
    return NextResponse.json({ eventos: eventos.slice(0, 25), direcciones: direcciones.length, tipo: 'reuniones', desde: desde.toISOString(), hasta: hasta.toISOString(), limite: 50 }, { headers: SIN_CACHE })
  }
  const desde = new Date(ahora.getTime() - DIAS * 86_400_000)
  const r = await leerCorreosRecibidos(token.accessToken, direcciones, { desde, top: 25 })
  if (!r.ok) return NextResponse.json({ error: 'Microsoft 365 no ha devuelto los correos ahora. Inténtalo más tarde.', codigoGraph: r.status }, { status: 502, headers: SIN_CACHE })
  return NextResponse.json({ eventos: eventosDeRecibidos(r.correos, personas, ahora).map(e => ({ ...e, acciones: [] })), direcciones: direcciones.length, dias: DIAS, tipo: 'correo' }, { headers: SIN_CACHE })
}
