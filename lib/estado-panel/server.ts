import { readProcessStatuses } from './processes'
import { readBusinessAlerts } from './alerts'
import type { PanelStatus, ProcessStatus } from './types'
import { panelStatusStagingEnabled } from './access'

/** Call only after live owner authorization. All adapters are read-only; no cross-request cache. */
export async function readPanelStatus(now = new Date()): Promise<PanelStatus> {
  const [processes, alerts, supportDownloads] = await Promise.all([
    readProcessStatuses(now),
    readBusinessAlerts(now),
    panelStatusStagingEnabled(process.env)
      ? import('@/lib/soporte-remoto/status').then(module => module.readSupportDownloadStatus(now))
        .catch((): ProcessStatus => ({
          id: 'support-downloads', name: 'Descargas de soporte remoto', href: '/soporte',
          lastRunAt: null, result: 'No se pudo consultar', processedRows: null, error: null, light: 'amber',
          detail: 'No se pudo consultar el último recibo; disponibilidad sin acreditar.',
          evidence: 'Adaptador de recibos M18 no disponible; los lectores anteriores se conservan.',
        }))
      : Promise.resolve(null),
  ])
  if (supportDownloads) processes.push(supportDownloads)
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  return { generatedAt: now.toISOString(), day, processes, alerts }
}
