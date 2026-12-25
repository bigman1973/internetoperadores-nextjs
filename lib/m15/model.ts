import { z } from 'zod'

export const backupStatusSchema = z.object({
  schema: z.literal('io.m15.backup-status.v1'),
  id: z.string().min(1).max(120).regex(/^[a-zA-Z0-9_-]+$/),
  sourceEnvironment: z.enum(['local', 'staging', 'production']),
  createdAt: z.string().datetime({ offset: true }),
  completedAt: z.string().datetime({ offset: true }),
  sizeBytes: z.number().int().nonnegative().safe(),
  durationSeconds: z.number().finite().nonnegative(),
  checksumVerified: z.boolean(),
  restoreVerified: z.boolean(),
  restoredAt: z.string().datetime({ offset: true }).nullable(),
  withinTenMinutes: z.boolean(),
  releaseReady: z.boolean(),
  filesCount: z.number().int().nonnegative().safe(),
  tableCount: z.number().int().nonnegative().safe(),
  sequenceCount: z.number().int().nonnegative().safe(),
  largeObjectCount: z.number().int().nonnegative().safe(),
  errorCode: z.string().max(80).regex(/^[A-Z0-9_]+$/).nullable(),
}).strict()
export type BackupStatus = z.infer<typeof backupStatusSchema>
export type BackupScreenModel = {
  state: 'available' | 'empty' | 'unavailable'
  latest: BackupStatus | null
  localDrill: BackupStatus | null
  checkedAt: string
}

export function parseBackupStatus(value: unknown): BackupStatus | null {
  const parsed = backupStatusSchema.safeParse(value)
  if (!parsed.success) return null
  const status = parsed.data
  const start = Date.parse(status.createdAt), end = Date.parse(status.completedAt)
  const restored = status.restoredAt ? Date.parse(status.restoredAt) : null
  if (end < start || (restored !== null && (restored < start || restored > end))) return null
  if (Math.abs((end - start) / 1000 - status.durationSeconds) > 0.01) return null
  if (status.checksumVerified && status.sizeBytes === 0) return null
  if (status.restoreVerified && restored === null) return null
  if (status.withinTenMinutes !== (status.durationSeconds < 600)) return null
  if (status.releaseReady && (!status.checksumVerified || !status.restoreVerified || !status.withinTenMinutes || status.errorCode)) return null
  return status
}

/** La interfaz vuelve a calcular la vigencia: una etiqueta guardada no abre la puerta. */
export function backupBlockers(status: BackupStatus | null, target: 'staging' | 'production', now = new Date()): string[] {
  if (!status) return ['Falta una copia registrada.']
  const reasons: string[] = []
  if (status.sourceEnvironment !== target) reasons.push('La copia no corresponde a este entorno.')
  if (!status.checksumVerified) reasons.push('Falta comprobar la integridad de los archivos.')
  if (!status.restoreVerified) reasons.push('Falta probar la restauración en una base aislada.')
  if (!status.withinTenMinutes || status.durationSeconds >= 600) reasons.push('La copia y su prueba no terminaron en menos de 10 minutos.')
  const age = now.getTime() - Date.parse(status.createdAt)
  const last = Math.max(Date.parse(status.completedAt), Date.parse(status.restoredAt || status.completedAt))
  if (!Number.isFinite(age) || age < 0 || age > 3600000 || last > now.getTime()) reasons.push('La copia no es reciente: debe tener menos de una hora y una fecha válida.')
  if (status.errorCode || !status.releaseReady) reasons.push('El procedimiento no ha terminado correctamente.')
  return reasons
}

export function formatBackupSize(bytes: number): string {
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(bytes / (1024 * 1024)) + ' MB'
}
export function formatBackupDate(value: string): string {
  return new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}
