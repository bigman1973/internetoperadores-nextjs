import type { ReportInput } from '@/lib/m11/report-model'
import type { M15Environment } from './access'
import { backupBlockers, formatBackupDate, type BackupScreenModel } from './model'

export type M15PanelReport = Omit<ReportInput, 'printedBy' | 'generatedAt' | 'audience'>

/** Whitelist de metadatos del reader autorizado; nunca el manifiesto ni el archivo. */
export function m15PanelReport(model: BackupScreenModel, environment: M15Environment): M15PanelReport | null {
  if (model.state === 'unavailable') return null
  const label = environment === 'production' ? 'Producción' : 'Staging'
  const blockers = backupBlockers(model.latest, environment, new Date(model.checkedAt))
  return {
    title: 'Copias de seguridad', kind: 'generic', allowClientVersion: false,
    filters: [`Entorno: ${label}`, `Consulta: ${formatBackupDate(model.checkedAt)}`],
    sections: [{ title: 'Estado del registro', sensitivity: 'internal', text: [
      model.latest ? `Referencia: ${model.latest.id}` : 'Todavía no hay una copia registrada.',
      ...blockers,
      'Este informe no ejecuta copias, cambios de despliegue ni restauraciones.',
      'Una tabla vacía no acredita una copia ni exige repetir la copia del pase.',
    ] }],
    tables: [{ title: 'Última copia registrada', columns: [
      { key: 'reference', label: 'Referencia' }, { key: 'environment', label: 'Origen' },
      { key: 'createdAt', label: 'Fecha' }, { key: 'sizeBytes', label: 'Tamaño (bytes)' },
      { key: 'durationSeconds', label: 'Duración (segundos)' },
      { key: 'checksumVerified', label: 'Integridad comprobada' },
      { key: 'restoreVerified', label: 'Restauración aislada probada' },
      { key: 'ready', label: 'Registro acredita publicación' },
    ], rows: model.latest ? [{
      reference: model.latest.id, environment: model.latest.sourceEnvironment,
      createdAt: formatBackupDate(model.latest.createdAt), sizeBytes: model.latest.sizeBytes,
      durationSeconds: model.latest.durationSeconds,
      checksumVerified: model.latest.checksumVerified ? 'Sí' : 'No',
      restoreVerified: model.latest.restoreVerified ? 'Sí' : 'No',
      ready: blockers.length === 0 ? 'Sí' : 'No',
    }] : [] }],
  }
}
