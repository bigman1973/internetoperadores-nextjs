import { createHash } from 'node:crypto'
import { z } from 'zod'

export const MAX_REPORT_BYTES = 8 * 1024 * 1024
export const REPORTS_STAGE_ROOT = 'STAGING_FINANZAS_NO_CONTABILIZAR/InformesGrandesCuentas'
export const REPORT_TYPES = ['horas-actuaciones', 'servicios', 'seguimiento', 'otro'] as const
export class ReportsError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); this.name = 'ReportsError' }
}
export function assertReportsStage(env: Record<string, string | undefined> = process.env) {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging') {
    throw new ReportsError('Los nuevos informes están disponibles únicamente en staging.', 403)
  }
}
export function reportAccount(value: string): string {
  if (!/^[a-z][a-z0-9-]{1,59}$/.test(value) || value.includes('--')) throw new ReportsError('Gran cuenta no válida.')
  return value
}
export function reportDate(value: string): string {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(value)) throw new ReportsError('Fecha no válida.')
  const d = new Date(value + 'T00:00:00Z')
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== value) throw new ReportsError('Fecha no válida.')
  return value
}
const title = z.string().trim().min(1).max(120).refine(v => !/[\u0000-\u001f\u007f]/.test(v), 'Título no válido')
export const uploadFields = z.object({
  titulo: title, fecha: z.string().transform(reportDate), tipo: z.enum(REPORT_TYPES),
  version: z.coerce.number().int().min(1).max(999), requestId: z.string().uuid(),
}).strict()
export type ReportUpload = z.infer<typeof uploadFields>
export type ArchivedReport = {
  id: string; titulo: string; fecha: string; tipo: typeof REPORT_TYPES[number]; version: number;
  nombreArchivo: string; size: number; createdAt: string;
}
export type ReportManifest = ArchivedReport & {
  schema: 1; cuenta: string; sha256: string; itemId: string; actorId: number;
}
export function reportIdentity(cuenta: string, fields: Pick<ReportUpload, 'titulo' | 'fecha' | 'tipo' | 'version'>) {
  reportAccount(cuenta)
  return createHash('sha256').update(JSON.stringify([cuenta, fields.titulo, fields.fecha, fields.tipo, fields.version])).digest('hex').slice(0, 32)
}
export function reportStorageName(cuenta: string, fields: Pick<ReportUpload, 'titulo' | 'fecha' | 'tipo' | 'version'>): string {
  const slug = fields.titulo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 55) || 'informe'
  return `${cuenta}_${fields.fecha}_${fields.tipo}_${slug}_v${fields.version}_${reportIdentity(cuenta, fields)}.pdf`
}
export function hashReport(bytes: Buffer) { return createHash('sha256').update(bytes).digest('hex') }
export function validatePdfHeader(bytes: Buffer, fileName: string, mime: string) {
  if (bytes.length < 8 || bytes.length > MAX_REPORT_BYTES) throw new ReportsError('El PDF debe ocupar entre 8 bytes y 8 MB.', 413)
  if (!/\.pdf$/i.test(fileName) || mime !== 'application/pdf' || !/^%PDF-1\.[0-9]|^%PDF-2\.0/.test(bytes.subarray(0, 8).toString('ascii'))) throw new ReportsError('Selecciona un archivo PDF válido.')
}
export const manifestSchema = z.object({
  schema: z.literal(1), cuenta: z.string(), id: z.string().regex(/^[a-f0-9]{32}$/),
  titulo: title, fecha: z.string().transform(reportDate), tipo: z.enum(REPORT_TYPES),
  version: z.number().int().min(1).max(999), nombreArchivo: z.string(),
  size: z.number().int().min(8).max(MAX_REPORT_BYTES), createdAt: z.string().datetime(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/), itemId: z.string().min(1).max(220), actorId: z.number().int().positive(),
}).strict()
export function checkedManifest(value: unknown, cuenta: string, id?: string): ReportManifest {
  let m: ReportManifest
  try { m = manifestSchema.parse(value) as ReportManifest } catch { throw new ReportsError('Los datos del informe archivado no se pueden verificar.', 502) }
  if (m.cuenta !== cuenta || m.id !== reportIdentity(cuenta, m) || (id && m.id !== id) || m.nombreArchivo !== reportStorageName(cuenta, m)) throw new ReportsError('El informe no pertenece a esta gran cuenta.', 409)
  return m
}
export function publicManifest(m: ReportManifest): ArchivedReport {
  return { id: m.id, titulo: m.titulo, fecha: m.fecha, tipo: m.tipo, version: m.version, nombreArchivo: m.nombreArchivo, size: m.size, createdAt: m.createdAt }
}
export function reportPagination(query: URLSearchParams) {
  if ([...query.keys()].some(k => !['limit', 'offset'].includes(k)) || query.getAll('limit').length > 1 || query.getAll('offset').length > 1) throw new ReportsError('Filtros no válidos.')
  const rawLimit = query.get('limit') ?? '20', rawOffset = query.get('offset') ?? '0'
  if (!/^\d{1,3}$/.test(rawLimit) || !/^\d{1,5}$/.test(rawOffset)) throw new ReportsError('Página no válida.')
  const limit = Number(rawLimit), offset = Number(rawOffset)
  if (limit < 1 || limit > 50 || offset > 5000) throw new ReportsError('Página fuera de límite.')
  return { limit, offset }
}
