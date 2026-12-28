import type { M12BlockData } from './types'
import { M12AccessError } from './policy'

export type M12MailboxProviders = {
  identity: () => Promise<{ id: number; activo: boolean; email: string } | null>
  status: () => Promise<{ enabled: boolean; connected: boolean; lectura: boolean; mailRead: boolean; email: string | null }>
  addresses: () => Promise<string[]>
  token: (email: string) => Promise<{ accessToken: string; mailbox: string }>
  messages: (accessToken: string, addresses: string[], since: Date) => Promise<{ ok: boolean; correos: Array<{ id: string; recibido: string | null; deNombre: string | null; de: string | null; asunto: string | null; extracto: string | null }> }>
}

/** Sólo proveedores propios /me/messages; token nunca se serializa ni registra. */
export async function readM12Mailbox(userId: number, impersonating: boolean, providers: M12MailboxProviders, today = new Date()): Promise<M12BlockData['correos']> {
  if (impersonating) throw new M12AccessError(403, 'Outlook no está disponible durante Actuar como.')
  const identity = await providers.identity()
  if (!identity?.activo || identity.id !== userId || !identity.email) throw new M12AccessError(403, 'La identidad de Outlook no está vigente.')
  const status = await providers.status()
  if (!status.enabled || !status.connected || !status.lectura || !status.mailRead || status.email?.trim().toLowerCase() !== identity.email.trim().toLowerCase()) return { visible: false, eventos: [] }
  const addresses = await providers.addresses()
  if (!addresses.length) return { visible: true, eventos: [], aviso: 'No hay direcciones persistidas autorizadas para consultar en tu buzón.' }
  try {
    const token = await providers.token(identity.email)
    if (token.mailbox.trim().toLowerCase() !== identity.email.trim().toLowerCase()) throw new M12AccessError(403, 'La conexión no corresponde a tu buzón propio.')
    const since = new Date(today.getTime() - 180 * 86_400_000)
    const result = await providers.messages(token.accessToken, addresses, since)
    if (!result.ok) throw new M12AccessError(503, 'Outlook no pudo devolver el correo propio. Inténtalo más tarde.')
    return { visible: true, eventos: result.correos.filter(m => m.recibido && Number.isFinite(Date.parse(m.recibido))).slice(0, 25).map(m => ({
      id: `outlook:${m.id}`, fecha: m.recibido!, tipo: 'CORREO', titulo: (m.asunto || '(sin asunto)').slice(0, 250), texto: m.extracto?.slice(0, 400) || null, autor: m.deNombre?.slice(0, 250) || m.de?.slice(0, 250) || null, fuente: 'Outlook propio · GET /me/messages',
    })), aviso: 'Últimos 180 días, hasta 25 correos recibidos de direcciones persistidas autorizadas en tu propio buzón. Cobertura parcial; no se marca leído, guarda contenido, envía ni responde.' }
  } catch (error) {
    if (error instanceof M12AccessError) throw error
    throw new M12AccessError(503, 'No se pudo consultar tu Outlook. Revisa tu conexión o inténtalo más tarde.')
  }
}
