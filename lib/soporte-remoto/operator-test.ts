import { randomUUID } from 'node:crypto'
import {
  requireSupportDownloadConfig, runSupportDownloadCheck,
  type SupportEnvironment, type SupportDownloadCheck,
} from './check'
import {
  assertSupportDownloadDatabaseIdentity, SUPPORT_DOWNLOAD_SOURCE,
  type SupportMonitorDependencies, type SupportMonitorDb, type SupportWriteClient,
  type SupportDownloadEmail, type SupportMailState, type SupportMailStatus, type SupportEmailResult,
} from './store'
import { withReadDeadline } from '../estado-panel/read-deadline'
import {
  SUPPORT_OPERATOR_TEST_CONFIRMATION, SUPPORT_OPERATOR_TEST_FILENAME, SUPPORT_OPERATOR_TEST_SCENARIO,
  parseSupportOperatorTestCheck, parseSupportOperatorTestMailReceipt, validSupportOperatorTestRunId,
  supportOperatorTestCheckId, supportOperatorTestMailReservationId, supportOperatorTestMailResultId,
  type SupportOperatorTestCheck, type SupportOperatorTestMailReceipt,
} from './operator-test-receipt'

export type SupportOperatorTestDependencies = SupportMonitorDependencies & { runId?: string }
export type SupportOperatorTestExecution = {
  mode: 'TEST'
  scenario: typeof SUPPORT_OPERATOR_TEST_SCENARIO
  ok: false
  scenarioPassed: boolean
  checkId: string | null
  day: string | null
  runId: string | null
  mailStatus: SupportMailStatus
  errorCode?: 'CONFIRMATION_REQUIRED' | 'INVALID_RUN_ID' | 'CONFIG_BLOCKED' | 'DB_UNAVAILABLE'
    | 'PERSISTENCE_FAILED' | 'MAIL_PERSISTENCE_FAILED'
}
const CONFIG_KEYS = [
  'VERCEL_ENV', 'VERCEL_GIT_COMMIT_REF', 'FINANCE_STAGING_SANDBOX', 'FINANCE_DEPLOYMENT_READ_ONLY',
  'DATABASE_URL', 'SUPPORT_DOWNLOAD_STAGING_AUTHORIZATION',
] as const

function aggregateTestEmail(check: SupportOperatorTestCheck): SupportDownloadEmail {
  const text = [
    `[STAGING][TEST] Prueba manual ${check.scenario}; fecha Madrid ${check.day}; runId ${check.runId}.`,
    `TEST: fallo simulado en ${check.filename}. No es una comprobación LIVE ni acredita seis HEAD reales.`,
    'Un resultado 404 simulado (sin petición de red) + cinco peticiones HEAD reales, sin cuerpos.',
    ...check.results.map(item => `${item.filename}: ${item.provenance === 'SYNTHETIC_404' ? 'SIMULADO' : 'HEAD REAL'}; ${item.code}; HTTP ${item.httpStatus ?? '-'}; bytes ${item.observedBytes ?? '-'} / ${item.bytes}.`),
    check.scenarioPassed ? 'Escenario TEST completado: los otros cinco HEAD fueron correctos; el monitor permanece en rojo TEST.'
      : 'Escenario TEST NO superado: también hay fallos en los HEAD reales. Revisar todos los resultados; no se acredita éxito del simulacro.',
    'El SHA-256 es referencia del manifiesto, no verificado por HEAD.',
    'La aceptación del correo por el proveedor (200/202) no acredita su entrega. No hay reenvío automático.',
  ].join('\n')
  const escaped = text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
  return { to: 'sat@internetoperadores.com', from: 'sat@internetoperadores.com',
    subject: `[STAGING][TEST] Soporte remoto ${check.day}: ${check.scenarioPassed ? 'fallo simulado' : 'REVISAR HEAD reales'}`,
    text, html: `<pre>${escaped}</pre>` }
}
function testDeliveryState(result: SupportEmailResult): SupportMailState {
  if (result?.uncertain) return 'UNCERTAIN'
  if (result?.success && (result.status === 200 || result.status === 202)) return 'SENT'
  if (result?.success || result?.status === 408 || result?.status >= 500) return 'UNCERTAIN'
  return result?.success === false && (result.uncertain === false || (Number.isInteger(result.status) && result.status! >= 400))
    ? 'FAILED' : 'UNCERTAIN'
}
function duplicate(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'P2002')
}

/** Entrada exclusivamente trusted/manual. No se importa ni se selecciona desde route/proxy/request/env flags.
 * La seam existente intercepta sólo el archivo literal; las otras cinco llamadas son HEAD del checker vigente.
 * Checks, reserva UNCERTAIN y resultado de correo son CREATE append-only. LIVE no se refactoriza. */
export async function executeSupportDownloadOperatorTest(
  confirmation: string,
  dependencies: SupportOperatorTestDependencies = {},
): Promise<SupportOperatorTestExecution> {
  const outcome: SupportOperatorTestExecution = { mode: 'TEST', scenario: SUPPORT_OPERATOR_TEST_SCENARIO,
    ok: false, scenarioPassed: false, checkId: null, day: null, runId: null, mailStatus: 'NOT_NEEDED' }
  if (confirmation !== SUPPORT_OPERATOR_TEST_CONFIRMATION) return { ...outcome, errorCode: 'CONFIRMATION_REQUIRED' }
  const currentEnv = dependencies.env ?? process.env
  let env: SupportEnvironment
  try {
    requireSupportDownloadConfig(currentEnv)
    env = Object.freeze(Object.fromEntries(CONFIG_KEYS.map(key => [key, currentEnv[key]])))
    requireSupportDownloadConfig(env)
  } catch { return { ...outcome, errorCode: 'CONFIG_BLOCKED' } }
  const guard = () => {
    requireSupportDownloadConfig(currentEnv)
    if (CONFIG_KEYS.some(key => currentEnv[key] !== env[key])) throw new Error('M18_CONFIG_CHANGED')
    requireSupportDownloadConfig(env)
  }
  const runId = dependencies.runId ?? randomUUID()
  if (!validSupportOperatorTestRunId(runId)) return { ...outcome, errorCode: 'INVALID_RUN_ID' }
  outcome.runId = runId
  const now = dependencies.now ?? (() => new Date())
  const clock = () => new Date(typeof now === 'function' ? now().getTime() : now.getTime())
  let db: SupportMonitorDb
  try {
    db = await withReadDeadline(async () => {
      guard()
      const client = dependencies.loadDb ? await dependencies.loadDb()
        : (await import('../prisma')).prisma as unknown as SupportMonitorDb
      guard()
      await assertSupportDownloadDatabaseIdentity(client)
      guard()
      return client
    })
  } catch { return { ...outcome, errorCode: 'DB_UNAVAILABLE' } }
  const write = async <T>(operation: (tx: SupportWriteClient) => Promise<T>): Promise<T> => {
    guard()
    return db.$transaction(async tx => {
      guard()
      await assertSupportDownloadDatabaseIdentity(tx)
      guard()
      return operation(tx)
    }, { maxWait: 2_000, timeout: 6_500 })
  }

  let check: SupportOperatorTestCheck
  try {
    guard()
    const base: SupportDownloadCheck = await runSupportDownloadCheck((url, init) => {
      guard()
      if (url === `https://staging.internetoperadores.com/descargas/soporte-remoto/${SUPPORT_OPERATOR_TEST_FILENAME}`) {
        return Promise.resolve({ status: 404, headers: new Headers() })
      }
      return (dependencies.fetcher ?? ((target, options) => fetch(target, options)))(url, init)
    }, now, env)
    const parsed = parseSupportOperatorTestCheck({
      ...base, schemaVersion: 2, mode: 'TEST', scenario: SUPPORT_OPERATOR_TEST_SCENARIO,
      filename: SUPPORT_OPERATOR_TEST_FILENAME, runId, realHeadCount: 5, syntheticCount: 1,
      scenarioPassed: base.results.filter(item => item.filename !== SUPPORT_OPERATOR_TEST_FILENAME).every(item => item.code === 'OK'),
      results: base.results.map(item => ({ ...item, provenance: item.filename === SUPPORT_OPERATOR_TEST_FILENAME ? 'SYNTHETIC_404' : 'HEAD' })),
    })
    if (!parsed) throw new Error('M18_INVALID_TEST_RECEIPT')
    check = parsed
    outcome.day = check.day
    const id = supportOperatorTestCheckId(check.day, runId)
    await write(tx => tx.syncLog.create({ data: {
      id, fuente: SUPPORT_DOWNLOAD_SOURCE, tipo: 'check', registros: 5, estado: 'FAILED',
      mensaje: JSON.stringify(check), ejecutadoAt: new Date(check.completedAt),
    }, select: { id: true } }))
    outcome.checkId = id
    outcome.scenarioPassed = check.scenarioPassed
  } catch { return { ...outcome, errorCode: 'PERSISTENCE_FAILED' } }

  const reservationId = supportOperatorTestMailReservationId(check.day)
  const receipt: SupportOperatorTestMailReceipt = {
    schemaVersion: 2, environment: 'staging', mode: 'TEST', kind: 'mail', scenario: SUPPORT_OPERATOR_TEST_SCENARIO,
    filename: SUPPORT_OPERATOR_TEST_FILENAME, day: check.day, runId, checkId: outcome.checkId!, reservationId,
    phase: 'RESERVATION', state: 'UNCERTAIN', acceptedHttpStatus: null, at: clock().toISOString(),
  }
  try {
    if (!parseSupportOperatorTestMailReceipt(receipt, reservationId)) throw new Error('M18_INVALID_TEST_MAIL')
    await write(tx => tx.syncLog.create({ data: {
      id: reservationId, fuente: SUPPORT_DOWNLOAD_SOURCE, tipo: 'mail', registros: 0,
      estado: 'UNCERTAIN', mensaje: JSON.stringify(receipt), ejecutadoAt: new Date(receipt.at),
    }, select: { id: true } }))
  } catch (error) {
    if (duplicate(error)) return { ...outcome, mailStatus: 'DEDUPLICATED' }
    return { ...outcome, errorCode: 'MAIL_PERSISTENCE_FAILED' }
  }

  let state: SupportMailState = 'UNCERTAIN'
  let acceptedHttpStatus: 200 | 202 | null = null
  try {
    // Identidad y configuración actuales de nuevo antes del envío; un cambio deja la reserva durable incierta.
    await withReadDeadline(async () => { guard(); await assertSupportDownloadDatabaseIdentity(db); guard() })
    const send = dependencies.sendEmail ?? (async (message: SupportDownloadEmail) => {
      const { sendCrmEmail } = await import('../email')
      guard()
      // El transporte compartido conserva sus logs históricos para LIVE; TEST no expone errores del proveedor.
      return sendCrmEmail(message, () => {})
    })
    guard()
    const sent = await send(aggregateTestEmail(check))
    state = testDeliveryState(sent)
    if (state === 'SENT') acceptedHttpStatus = sent.status as 200 | 202
  } catch { /* No errores raw ni reintentos. Reserva UNCERTAIN durable. */ }

  try {
    const id = supportOperatorTestMailResultId(check.day, runId)
    const result: SupportOperatorTestMailReceipt = { ...receipt, phase: 'RESULT', state, acceptedHttpStatus, at: clock().toISOString() }
    if (!parseSupportOperatorTestMailReceipt(result, id)) throw new Error('M18_INVALID_TEST_MAIL')
    await write(tx => tx.syncLog.create({ data: {
      id, fuente: SUPPORT_DOWNLOAD_SOURCE, tipo: 'mail', registros: 0,
      estado: state, mensaje: JSON.stringify(result), ejecutadoAt: new Date(result.at),
    }, select: { id: true } }))
  } catch {
    return { ...outcome, mailStatus: 'UNCERTAIN', errorCode: 'MAIL_PERSISTENCE_FAILED' }
  }
  return { ...outcome, mailStatus: state }
}
