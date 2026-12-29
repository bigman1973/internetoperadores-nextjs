import { readProcessStatuses } from './processes'
import { readBusinessAlerts } from './alerts'
import type { PanelStatus, ProcessStatus } from './types'

/** Call only after live owner authorization. All adapters are read-only; no cross-request cache. */
export async function readPanelStatus(now = new Date()): Promise<PanelStatus> {
  const [processes, alerts] = await Promise.all([readProcessStatuses(now), readBusinessAlerts(now)])
  let support: ProcessStatus | null = null
  if (process.env.VERCEL_ENV === 'production' && process.env.VERCEL_GIT_COMMIT_REF === 'main'
    && (process.env.VERCEL_TARGET_ENV === undefined || process.env.VERCEL_TARGET_ENV === 'production')
    && process.env.FINANCE_STAGING_SANDBOX !== '1' && process.env.FINANCE_DEPLOYMENT_READ_ONLY !== '1') {
    try {
      const { readSupportDownloadStatus } = await import('@/lib/soporte-remoto/status')
      support = await readSupportDownloadStatus(now)
    } catch {
      // Only M18 is contained; errors from existing readers retain their prior behavior.
      support = {
        id: 'support-downloads', name: 'Descargas de soporte remoto', href: '/soporte',
        evidence: 'M18: consulta no disponible; los lectores anteriores se conservan sin cambios.',
        lastRunAt: null, result: 'No se pudo consultar', processedRows: null, error: null, light: 'amber',
        detail: 'No se pudo consultar el último recibo; disponibilidad sin acreditar.',
      }
    }
  }
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  return { generatedAt: now.toISOString(), day, processes: support ? [...processes, support] : processes, alerts }
}
