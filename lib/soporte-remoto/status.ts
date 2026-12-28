import type { ProcessStatus } from '../estado-panel/types'
import { withReadDeadline } from '../estado-panel/read-deadline'
import { requireSupportDownloadConfig, type SupportEnvironment } from './check'
import { assertSupportDownloadDatabaseIdentity, SUPPORT_DOWNLOAD_SOURCE, type SupportMailReceipt } from './store'
import {
  parseSupportDownloadReceipt, parseSupportOperatorTestMailReceipt, supportOperatorTestCheckId,
} from './operator-test-receipt'

export type SupportLogReceipt = {
  id: string
  estado: string
  mensaje: string | null
  ejecutadoAt: Date | string
}
export type SupportReadQuery = {
  where: { fuente: string; tipo: 'check' | 'mail' }
  orderBy: [{ ejecutadoAt: 'desc' }, { id: 'desc' }]
  take: 1
  select: { id: true; estado: true; mensaje: true; ejecutadoAt: true }
}
export type SupportReadDb = {
  $queryRawUnsafe: (sql: string) => Promise<unknown>
  syncLog: { findMany: (query: SupportReadQuery) => Promise<SupportLogReceipt[]> }
}
export type SupportStatusDependencies = {
  env?: SupportEnvironment
  loadDb?: () => Promise<SupportReadDb>
  /** Sólo pruebas. En producción se reutiliza withReadDeadline con sus 8 segundos. */
  timeoutMs?: number
}

function baseStatus(): ProcessStatus {
  return {
    id: 'support-downloads', name: 'Descargas de soporte remoto', href: '/soporte',
    evidence: 'sync_logs: fuente=m18-soporte-remoto, tipo=check; último intento por ejecutado_at DESC, id DESC. Correo: tipo=mail, independiente.',
    lastRunAt: null, result: 'Sin datos', processedRows: null, error: null, light: 'amber',
    detail: 'Sin recibo de comprobación de las seis descargas. No se acredita disponibilidad.',
  }
}

function mailDetail(row: SupportLogReceipt | null, now: Date): string {
  if (!row) return ' Correo: sin recibo; no acredita ningún resultado HTTP.'
  try {
    const value = JSON.parse(row.mensaje || '')
    const test = parseSupportOperatorTestMailReceipt(value, row.id)
    if (test) {
      const at = Date.parse(test.at)
      if (!Number.isFinite(now.getTime()) || at > now.getTime()
        || new Date(row.ejecutadoAt).getTime() !== at || test.state !== row.estado) throw new Error('M18_INVALID_TEST_MAIL')
      const prefix = ` Correo TEST [STAGING][TEST] ${test.day}: ${test.state}`
      if (test.state === 'SENT') return prefix + ' (aceptado por el proveedor; entrega no confirmada). No acredita disponibilidad LIVE.'
      if (test.state === 'FAILED') return prefix + '; no enviado correctamente, sin reenvío automático. No acredita disponibilidad LIVE.'
      return prefix + '; reserva/envío inciertos, sin reenvío ciego. No acredita disponibilidad LIVE.'
    }
    const mail = value as SupportMailReceipt
    const at = Date.parse(mail.at)
    const recordedAt = new Date(row.ejecutadoAt).getTime()
    const liveKeys = ['schemaVersion', 'environment', 'kind', 'day', 'checkId', 'state', 'acceptedHttpStatus', 'at']
    if (Object.keys(mail).length !== liveKeys.length || !liveKeys.every(key => Object.prototype.hasOwnProperty.call(mail, key))
      || mail.schemaVersion !== 1 || mail.environment !== 'staging' || mail.kind !== 'mail'
      || !/^\d{4}-\d{2}-\d{2}$/.test(mail.day) || row.id !== `m18-mail-staging-${mail.day}`
      || !Number.isFinite(at) || !Number.isFinite(recordedAt) || at > now.getTime() || recordedAt > at
      || mail.state !== row.estado) throw new Error('M18_INVALID_MAIL_RECEIPT')
    if (mail.state === 'SENT' && (mail.acceptedHttpStatus === 200 || mail.acceptedHttpStatus === 202)) {
      return ' Correo: SENT (aceptado por el proveedor; entrega no confirmada). Estado separado de los HEAD.'
    }
    if (mail.state === 'FAILED' && mail.acceptedHttpStatus === null) return ' Correo: FAILED; no enviado correctamente, sin reenvío automático. Estado separado de los HEAD.'
    if (mail.state === 'UNCERTAIN' && mail.acceptedHttpStatus === null) return ' Correo: UNCERTAIN; envío/reserva inciertos, sin reenvío ciego. Estado separado de los HEAD.'
  } catch { /* no incluir JSON, ids ni errores raw */ }
  return ' Correo: recibo no válido; revisar por separado, sin atribuirle un resultado HTTP.'
}

/** Proyección pura: un recibo inválido/futuro nunca acredita verde; un fallo HEAD válido es rojo inmediato. */
export function supportDownloadStatusFromReceipts(
  row: SupportLogReceipt | null,
  mail: SupportLogReceipt | null = null,
  now: Date = new Date(),
): ProcessStatus {
  const status = baseStatus()
  const suffix = mailDetail(mail, now)
  if (!row) return { ...status, detail: status.detail + suffix }
  const check = parseSupportDownloadReceipt(row.mensaje)
  const executedAt = new Date(row.ejecutadoAt).getTime()
  const completedAt = check ? Date.parse(check.completedAt) : NaN
  if (!check || !Number.isFinite(now.getTime()) || !Number.isFinite(executedAt)
    || executedAt !== completedAt || completedAt > now.getTime() || Date.parse(check.startedAt) > now.getTime()
    || row.estado !== (check.ok ? 'OK' : 'FAILED')) {
    return { ...status, result: 'Revisar', detail: 'Recibo de comprobación inválido o fecha futura; no acredita disponibilidad.' + suffix }
  }
  if ('mode' in check && check.mode === 'TEST') {
    if (row.id !== supportOperatorTestCheckId(check.day, check.runId)) {
      return { ...status, result: 'Revisar', detail: 'Recibo TEST con identidad no válida; no acredita disponibilidad.' + suffix }
    }
    const failedHeads = check.results.filter(item => item.provenance === 'HEAD' && item.code !== 'OK')
    return {
      ...status, lastRunAt: check.completedAt, processedRows: 5, light: 'red', result: 'TEST: fallo simulado',
      error: failedHeads.length ? 'TEST: fallo simulado y fallos adicionales en HEAD reales.' : 'TEST: fallo simulado; no acredita disponibilidad LIVE.',
      detail: `TEST ${check.scenario}: 1 resultado 404 simulado (${check.filename}, sin petición) + 5 HEAD reales. `
        + (check.scenarioPassed ? 'Los cinco HEAD reales fueron correctos; no es una comprobación LIVE.'
          : `Simulacro NO superado: ${failedHeads.length} de 5 HEAD reales con fallo: ${failedHeads.map(item => `${item.filename} (${item.code})`).join(', ')}.`)
        + ' Sólo un nuevo LIVE correcto de seis HEAD reales puede acreditar verde.' + suffix,
    }
  }
  const ageHours = (now.getTime() - completedAt) / 3_600_000
  const failed = check.results.filter(item => item.code !== 'OK')
  const historical = { ...status, lastRunAt: check.completedAt, processedRows: 6 }
  if (!check.ok) {
    return {
      ...historical, light: 'red', result: 'Error', error: 'Una o más descargas no superaron la comprobación HEAD.',
      detail: `${failed.length} de 6 descargas con fallo: ${failed.map(item => `${item.filename} (${item.code})`).join(', ')}.` + suffix,
    }
  }
  if (ageHours >= 30) {
    return {
      ...historical, light: ageHours > 54 ? 'red' : 'amber', result: 'Correcto (antiguo)',
      detail: 'Último resultado correcto antiguo; disponibilidad actual pendiente de una comprobación nueva.' + suffix,
    }
  }
  return {
    ...historical, light: 'green', result: 'Correcto',
    detail: 'Seis HEAD 200 recientes con tamaños exactos del manifiesto vigente; sin descargar cuerpos ni verificar el SHA-256 del contenido.' + suffix,
  }
}

/** Sólo SELECT. No ejecuta HEAD, correo, reservas ni escrituras; no se importa Prisma fuera del staging exacto. */
export async function readSupportDownloadStatus(now: Date = new Date(), dependencies: SupportStatusDependencies = {}): Promise<ProcessStatus> {
  const env = dependencies.env ?? process.env
  try { requireSupportDownloadConfig(env) } catch {
    return { ...baseStatus(), result: 'No habilitado', detail: 'Comprobación disponible únicamente en el staging aislado autorizado.' }
  }
  try {
    const db = Promise.resolve().then(async () => {
      const client = dependencies.loadDb ? await dependencies.loadDb()
        : (await import('../prisma')).prisma as unknown as SupportReadDb
      await assertSupportDownloadDatabaseIdentity(client)
      return client
    })
    const read = (tipo: 'check' | 'mail') => withReadDeadline(async () => (await db).syncLog.findMany({
        where: { fuente: SUPPORT_DOWNLOAD_SOURCE, tipo },
        orderBy: [{ ejecutadoAt: 'desc' }, { id: 'desc' }], take: 1,
        select: { id: true, estado: true, mensaje: true, ejecutadoAt: true },
      }), dependencies.timeoutMs)
    // Ambos deadlines empiezan juntos e incluyen el import. El correo no tapa un check
    // válido aunque falle o se agote su lectura. Ninguna consulta filtra éxitos.
    let mailUnavailable = false
    const [checks, mails] = await Promise.all([read('check'), read('mail').catch(() => {
      mailUnavailable = true
      return []
    })])
    const projected = supportDownloadStatusFromReceipts(checks[0] ?? null, mails[0] ?? null, now)
    if (mailUnavailable) projected.detail += ' No se pudo consultar el recibo de correo; no modifica el resultado HEAD.'
    return projected
  } catch {
    return { ...baseStatus(), result: 'No se pudo consultar', detail: 'No se pudo consultar el último recibo; disponibilidad sin acreditar.' }
  }
}
