import { readProcessStatuses } from './processes'
import { readBusinessAlerts } from './alerts'
import type { PanelStatus } from './types'

/** Call only after live owner authorization. All adapters are read-only; no cross-request cache. */
export async function readPanelStatus(now = new Date()): Promise<PanelStatus> {
  const [processes, alerts] = await Promise.all([readProcessStatuses(now), readBusinessAlerts(now)])
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  return { generatedAt: now.toISOString(), day, processes, alerts }
}
