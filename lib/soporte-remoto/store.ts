import {
  parseSupportDownloadCheck, requireSupportDownloadConfig, runSupportDownloadCheck, supportValidCheckId,
  type SupportClock, type SupportDownloadCheck, type SupportDownloadFetcher, type SupportEnvironment,
} from './check'
import { withReadDeadline } from '../estado-panel/read-deadline'

export const SUPPORT_DOWNLOAD_SOURCE = 'm18-soporte-remoto'
export type SupportMailState = 'SENT' | 'FAILED' | 'UNCERTAIN'
export type SupportMailStatus = SupportMailState | 'DEDUPLICATED' | 'NOT_NEEDED'
export type SupportMailReceipt = {
  schemaVersion: 1
  environment: 'production'
  kind: 'mail'
  day: string
  checkId: string
  state: SupportMailState
  acceptedHttpStatus: 200 | 202 | null
  at: string
}
type LogData = {
  id?: string; fuente: string; tipo: 'check' | 'mail'; registros: number
  estado: string; mensaje: string; ejecutadoAt: Date
}
export type SupportWriteClient = {
  $queryRawUnsafe: (sql: string) => Promise<unknown>
  syncLog: {
    create: (args: { data: LogData; select: { id: true } }) => Promise<{ id: string }>
    update: (args: { where: { id: string }; data: { estado: string; mensaje: string }; select: { id: true } }) => Promise<{ id: string }>
  }
}
export type SupportMonitorDb = SupportWriteClient & {
  $transaction: <T>(work: (tx: SupportWriteClient) => Promise<T>, options: { maxWait: number; timeout: number }) => Promise<T>
}
export type SupportDownloadEmail = { to: string; from: string; subject: string; text: string; html: string }
export type SupportEmailResult = { success: boolean; status: number | null; uncertain?: boolean }
export type SupportMonitorDependencies = {
  /** Seams de pruebas: nunca se leen URLs ni destinatarios de request/env. */
  env?: SupportEnvironment
  loadDb?: () => Promise<SupportMonitorDb>
  fetcher?: SupportDownloadFetcher
  now?: SupportClock
  sendEmail?: (message: SupportDownloadEmail) => Promise<SupportEmailResult>
}
export type SupportMonitorExecution = {
  /** Resultado HTTP de las seis descargas, sólo después de persistir el check. Correo separado. */
  ok: boolean
  checkId: string | null
  day: string | null
  mailStatus: SupportMailStatus
  errorCode?: 'CONFIG_BLOCKED' | 'DB_UNAVAILABLE' | 'PERSISTENCE_FAILED' | 'MAIL_PERSISTENCE_FAILED'
}

export async function assertSupportDownloadDatabaseIdentity(db: Pick<SupportWriteClient, '$queryRawUnsafe'>): Promise<void> {
  const rows = await db.$queryRawUnsafe('SELECT current_database() AS db, current_user AS usuario LIMIT 1')
  if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.db !== 'railway' || rows[0]?.usuario !== 'postgres') {
    throw new Error('M18_DB_IDENTITY_BLOCKED')
  }
}

async function guardedWrite<T>(db: SupportMonitorDb, env: SupportEnvironment, write: (tx: SupportWriteClient) => Promise<T>): Promise<T> {
  requireSupportDownloadConfig(env)
  return db.$transaction(async tx => {
    await assertSupportDownloadDatabaseIdentity(tx)
    return write(tx)
  }, { maxWait: 2_000, timeout: 6_500 })
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

function aggregateEmail(check: SupportDownloadCheck): SupportDownloadEmail {
  // El recibo ha sido validado contra la allowlist del manifiesto; no se incluyen errores raw ni cabeceras.
  const lines = [
    `Comprobación PRODUCCIÓN de soporte remoto: ${check.day}.`,
    ...check.results.map(item => `${item.filename}: ${item.code}; HTTP ${item.httpStatus ?? '-'}; bytes ${item.observedBytes ?? '-'} / ${item.bytes}.`),
    'Se han realizado seis peticiones HEAD, sin descargar cuerpos. El SHA-256 es referencia del manifiesto, no verificado por HEAD.',
    'La aceptación del correo por el proveedor (200/202) no acredita su entrega.',
  ]
  const text = lines.join('\n')
  return {
    to: 'sat@internetoperadores.com', from: 'sat@internetoperadores.com',
    subject: `[PRODUCCIÓN] Soporte remoto ${check.day}: ${check.ok ? 'OK' : 'REVISAR'}`,
    text, html: `<pre>${escapeHtml(text)}</pre>`,
  }
}

function deliveryState(result: SupportEmailResult): SupportMailState {
  if (result?.uncertain) return 'UNCERTAIN'
  if (result?.success && (result.status === 200 || result.status === 202)) return 'SENT'
  if (result?.success || result?.status === 408 || result?.status >= 500) return 'UNCERTAIN'
  // uncertain=false/status=null identifica también fallos previos al envío del transporte compartido.
  return result?.success === false && (result.uncertain === false || (Number.isInteger(result.status) && result.status! >= 400))
    ? 'FAILED' : 'UNCERTAIN'
}

/** Único entrypoint del handler. No se llama desde render.
 * Cada intento persiste un check nuevo. Sólo una reserva PK diaria puede enviar correo;
 * UNCERTAIN inicial sobrevive a un crash. Ningún estado de correo se reenvía ciegamente.
 * Fallos de persistencia devuelven códigos cerrados, jamás mensajes del proveedor/DB.
 */
export async function executeSupportDownloadMonitor(dependencies: SupportMonitorDependencies = {}): Promise<SupportMonitorExecution> {
  const env = dependencies.env ?? process.env
  const now = dependencies.now ?? (() => new Date())
  const clock = () => new Date(typeof now === 'function' ? now().getTime() : now.getTime())
  const outcome: SupportMonitorExecution = { ok: false, checkId: null, day: null, mailStatus: 'NOT_NEEDED' }
  try { requireSupportDownloadConfig(env) } catch { return { ...outcome, errorCode: 'CONFIG_BLOCKED' } }
  let db: SupportMonitorDb
  try {
    db = await withReadDeadline(async () => {
      // Import sólo después de la guardia exacta de producción Main y del DSN autorizado.
      const client = dependencies.loadDb ? await dependencies.loadDb() : (await import('../prisma')).prisma as unknown as SupportMonitorDb
      await assertSupportDownloadDatabaseIdentity(client)
      return client
    })
  } catch { return { ...outcome, errorCode: 'DB_UNAVAILABLE' } }

  let check: SupportDownloadCheck
  try {
    check = await runSupportDownloadCheck(dependencies.fetcher, now, env)
    check = parseSupportDownloadCheck(check)!
    if (!check) throw new Error('M18_INVALID_RECEIPT')
    outcome.day = check.day
    const saved = await guardedWrite(db, env, tx => tx.syncLog.create({
      data: {
        fuente: SUPPORT_DOWNLOAD_SOURCE, tipo: 'check', registros: 6,
        estado: check.ok ? 'OK' : 'FAILED', mensaje: JSON.stringify(check), ejecutadoAt: new Date(check.completedAt),
      }, select: { id: true },
    }))
    if (!supportValidCheckId(saved.id)) throw new Error('M18_INVALID_CHECK_ID')
    outcome.checkId = saved.id
    outcome.ok = check.ok
  } catch { return { ...outcome, ok: false, errorCode: 'PERSISTENCE_FAILED' } }

  // Sólo avisos de fallo. Un éxito nunca consume la reserva diaria: un fallo
  // posterior del mismo día todavía debe poder notificar a SAT.
  if (check.ok) return outcome

  const mailId = `m18-mail-production-${check.day}`
  const receipt: SupportMailReceipt = {
    schemaVersion: 1, environment: 'production', kind: 'mail', day: check.day,
    checkId: outcome.checkId!, state: 'UNCERTAIN', acceptedHttpStatus: null, at: clock().toISOString(),
  }
  try {
    await guardedWrite(db, env, tx => tx.syncLog.create({
      data: {
        id: mailId, fuente: SUPPORT_DOWNLOAD_SOURCE, tipo: 'mail', registros: 0,
        estado: 'UNCERTAIN', mensaje: JSON.stringify(receipt), ejecutadoAt: new Date(receipt.at),
      }, select: { id: true },
    }))
  } catch (error) {
    // Sólo la violación de unicidad Prisma acredita una reserva previa. Cualquier otro fallo impide enviar.
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      return { ...outcome, mailStatus: 'DEDUPLICATED' }
    }
    return { ...outcome, errorCode: 'MAIL_PERSISTENCE_FAILED' }
  }

  let state: SupportMailState = 'UNCERTAIN'
  let acceptedHttpStatus: 200 | 202 | null = null
  try {
    requireSupportDownloadConfig(env)
    const send = dependencies.sendEmail ?? (async (message: SupportDownloadEmail) => {
      const { sendCrmEmail } = await import('../email')
      return sendCrmEmail(message)
    })
    const sent = await send(aggregateEmail(check))
    state = deliveryState(sent)
    if (state === 'SENT') acceptedHttpStatus = sent.status as 200 | 202
  } catch { /* resultado incierto: no registrar texto raw ni reintentar */ }

  try {
    await guardedWrite(db, env, tx => tx.syncLog.update({
      where: { id: mailId },
      data: { estado: state, mensaje: JSON.stringify({ ...receipt, state, acceptedHttpStatus, at: clock().toISOString() }) },
      select: { id: true },
    }))
  } catch {
    // La reserva durable sigue en UNCERTAIN aunque el proveedor hubiera aceptado el envío.
    return { ...outcome, mailStatus: 'UNCERTAIN', errorCode: 'MAIL_PERSISTENCE_FAILED' }
  }
  return { ...outcome, mailStatus: state }
}
