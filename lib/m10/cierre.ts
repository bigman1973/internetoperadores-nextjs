import { z } from 'zod'
import { sourceHash } from '../rentabilidad/types'

export const CIERRE_SCHEMA = 'M10_CIERRE_MENSUAL_V1' as const
export const cierrePeriod = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/)
export type CierreMoney = string | null // integer cents, never floating financial totals
export type CierreIssue = { code: string; detail: string; severity: 'ROJO' | 'AMBAR' }
export type CierreMetric = {
  key: string; label: string; billedBase: CierreMoney; contractedBase: CierreMoney;
  differenceBase: CierreMoney; knownCostBase: CierreMoney; costBase: CierreMoney;
  marginBase: CierreMoney; marginPct: number | null; provisional: true; issues: CierreIssue[];
}
export type CierreCollection = { invoiceId: string; clientCode: string | null; label: string; totalIncludingTax: CierreMoney; status: 'CONFIRMADO' | 'PENDIENTE' | 'DESCONOCIDO'; paymentDate: string | null }
export type CierreProvider = { key: string; status: 'RECIBIDA' | 'FALTANTE' | 'DESCONOCIDO' | 'NO_EXIGIBLE'; documents: number | null; netBase: CierreMoney }
export type CierreSnapshot = {
  schema: typeof CIERRE_SCHEMA; period: string; state: 'BORRADOR'; generatedAt: string;
  sourceFingerprint: string; evidence: { source: string; id: string | null; version: number | null; hash: string | null; observedAt: string | null }[];
  clients: CierreMetric[]; blocks: CierreMetric[]; collections: CierreCollection[];
  collectionSummary: { confirmed: CierreMoney; pending: CierreMoney; unknown: CierreMoney; basis: 'TOTAL_CON_IMPUESTOS_NO_COMPARABLE_CON_BASE' };
  providers: CierreProvider[]; payroll: { loaded: number | null; documented: number | null; complete: null };
  issues: CierreIssue[]; trafficLight: 'ROJO' | 'AMBAR' | 'VERDE'; caveats: string[];
  preparedMail: { enabled: false; subject: string; body: string };
}
export type CierreSources = { report: any | null; evidence: CierreSnapshot['evidence']; collections: CierreCollection[]; providers: CierreProvider[]; payroll: CierreSnapshot['payroll']; issues: CierreIssue[] }
export type SavedCierre = { id: string; period: string; version: number; snapshotHash: string; snapshot: CierreSnapshot; createdAt: string; reviewed: null | { actorId: number; at: string } }
export const reviewInput = z.object({ id: z.string().uuid(), period: cierrePeriod, version: z.number().int().positive(), snapshotHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
export const issue = (code: string, detail: string, severity: CierreIssue['severity'] = 'AMBAR'): CierreIssue => ({ code, detail, severity })
const rows = (v: unknown): any[] => Array.isArray(v) ? v : []
export function cents(value: unknown): CierreMoney {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const text = String(value)
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(text)) return null
  const negative = text.startsWith('-'), [whole, part = ''] = text.replace(/^-/, '').split('.')
  return ((BigInt(whole) * BigInt(100) + BigInt(part.padEnd(2, '0'))) * (negative ? -BigInt(1) : BigInt(1))).toString()
}
/** Native settlement proof remains mandatory; this only vetoes contradictory presentation data. */
export function cierrePaidDataConsistent(total: unknown, sourceTotal: unknown, issued: unknown, paid: unknown): boolean {
  const validDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(new Date(value + 'T00:00:00Z').getTime()) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value
  const amount = cents(total), original = cents(sourceTotal)
  return amount !== null && original !== null && amount === original && validDay(issued) && validDay(paid) && paid >= issued
}
const subtract = (a: CierreMoney, b: CierreMoney): CierreMoney => a === null || b === null ? null : (BigInt(a) - BigInt(b)).toString()
export function sumCents(values: CierreMoney[]): CierreMoney { return !values.length || values.some(v => v === null) ? null : values.reduce((a, v) => a + BigInt(v!), BigInt(0)).toString() }
function metric(row: any, key: string, label: string, nativeBlock = false): CierreMetric {
  const issues: CierreIssue[] = []
  const billedBase = cents(row.income)
  const contractedBase = row.contractedIncomePending === false && row.contractedIncome != null ? cents(row.contractedIncome) : null
  if (contractedBase === null) issues.push(issue('CONTRATADO_PERIODO_NO_ACREDITADO', 'No consta un importe contratado completo y acreditado para este período.'))
  const costCandidate = cents(row.knownCost ?? row.cost)
  const knownCostBase = costCandidate === '0' && row.zeroCostVerified !== true ? null : costCandidate
  // Native aggregate allocations are copied once, never split again across customers.
  const complete = nativeBlock ? row.costCoverageComplete === true : row.pending === false && row.pendingCost !== true && row.estimatedCostUnallocated !== true && row.contracts?.length > 0 && row.contracts.every((r: any) => r.pendingCost === false && (r.hasCost === true || r.noSupplierCostVerified === true))
  const estimated = row.estimatedCost != null && cents(row.estimatedCost) !== '0'
  const costBase = complete && !estimated && knownCostBase !== null ? cents(row.cost) : null
  if (costBase === null) issues.push(issue('COSTE_INCOMPLETO', 'Coste completo desconocido; el coste conocido no acredita cobertura total.'))
  const marginBase = subtract(billedBase, costBase)
  const differenceBase = subtract(billedBase, contractedBase)
  if (differenceBase !== null && differenceBase !== '0') issues.push(issue('DIFERENCIA_FACTURADO_CONTRATADO', 'Diferencia entre bases sin IVA del mismo período; requiere revisión.', 'ROJO'))
  if (marginBase !== null && BigInt(marginBase) < BigInt(0)) issues.push(issue('MARGEN_NEGATIVO', 'Margen negativo con la cobertura documental disponible.', 'ROJO'))
  const ratio = marginBase !== null && billedBase !== null && BigInt(billedBase) !== BigInt(0) ? Number(BigInt(marginBase) * BigInt(10000) / BigInt(billedBase)) / 100 : null
  return { key, label, billedBase, contractedBase, differenceBase, knownCostBase, costBase, marginBase, marginPct: Number.isFinite(ratio) ? ratio : null, provisional: true, issues }
}
export function buildCierre(period: string, sources: CierreSources, now = new Date()): CierreSnapshot {
  cierrePeriod.parse(period)
  const issues = [...sources.issues]
  const report = sources.report
  if (report && (report.period !== period || report.mode !== 'real')) throw Error('M10_SOURCE_PERIOD_MISMATCH')
  const clientIdentity = (row: any): string | null => typeof row.clientCode === 'string' && row.clientCode.trim() !== '' ? row.clientCode : typeof row.clientCode === 'number' && Number.isSafeInteger(row.clientCode) && row.clientCode > 0 ? String(row.clientCode) : null
  const counts = new Map<string, number>()
  for (const row of rows(report?.clients)) { const id = clientIdentity(row); if (id) counts.set(id, (counts.get(id) ?? 0) + 1) }
  const seen = new Set<string>()
  const clients = rows(report?.clients).map((row, index) => {
    const id = clientIdentity(row), identified = id !== null
    const duplicate = identified && counts.get(id) !== 1
    const key = identified && !duplicate ? id : `UNKNOWN:${index}`
    seen.add(key)
    if (!identified || duplicate) {
      issues.push(issue('CLIENTE_IDENTIDAD_DESCONOCIDA', 'No se atribuyen importes de una fila sin identidad inequívoca.', 'ROJO'))
      return metric({}, key, 'Cliente no identificado')
    }
    return metric(row, key, String(row.clientName || `Cliente ${key}`))
  })
  const nativeBlocks = report?.businessBlocks?.selected?.month === period ? report.businessBlocks.selected.blocks : null
  const blocks = rows(nativeBlocks).map((row, index) => metric(row, String(row.id ?? index), String(row.label ?? 'Bloque desconocido'), true))
  if (!nativeBlocks) issues.push(issue('BLOQUES_NO_DISPONIBLES', 'No consta una proyección nativa por bloques para este período; los productos no se reclasifican como bloques.'))
  if (!report) issues.push(issue('RENTABILIDAD_AUSENTE', 'No hay snapshot nativo de rentabilidad para este período. No se ha recalculado ni sustituido por datos actuales.'))
  if (!clients.length) issues.push(issue('CLIENTES_SIN_COBERTURA', 'No consta detalle de clientes del período.'))
  for (const provider of sources.providers) if (provider.status === 'FALTANTE' || provider.status === 'DESCONOCIDO') issues.push(issue(`PROVEEDOR_${provider.status}`, `${provider.key}: ${provider.status === 'FALTANTE' ? 'factura exigible no recibida' : 'cobertura documental desconocida'}.`))
  if (sources.payroll.loaded === null || sources.payroll.loaded === 0 || sources.payroll.documented !== sources.payroll.loaded) issues.push(issue('NOMINAS_INCOMPLETAS', 'Nóminas cargadas o soporte incompletos; la ausencia no equivale a coste cero.'))
  issues.push(issue('COBERTURA_NOMINAS_NO_ACREDITADA', 'El número de nóminas cargadas no prueba que estén todas las esperadas.'))
  const caveats = [
    'BORRADOR provisional: revisar no convierte fuentes incompletas en definitivas ni cierra contabilidad.',
    'Facturado y contratado se comparan como bases sin IVA. Cobros son totales con impuestos y se presentan aparte, nunca como margen.',
    'Los períodos de servicio, vigencias y repartos son los de la fuente nativa del mes; no se aplican tarifas actuales a meses pasados.',
    'Los costes compartidos se conservan en su reparto nativo. Clientes y bloques son vistas alternativas, no importes para sumar entre sí.',
    'Sin coste completo no hay margen ni porcentaje. Los subtotales conocidos no equivalen a coste definitivo; un desconocido no es cero.',
    'No se exponen nombres, identificadores ni salarios individuales de nóminas. No se acredita plantilla esperada.',
    'La revisión corresponde al snapshot exacto. Un nuevo borrador tiene otra versión y no hereda la revisión.',
    ...rows(report?.notices).filter((n): n is string => typeof n === 'string'),
  ]
  const allIssues = [...issues, ...clients.flatMap(c => c.issues), ...blocks.flatMap(b => b.issues)]
  const trafficLight: CierreSnapshot['trafficLight'] = allIssues.some(i => i.severity === 'ROJO') ? 'ROJO' : allIssues.length ? 'AMBAR' : 'VERDE'
  const body = { schema: CIERRE_SCHEMA, period, state: 'BORRADOR' as const, evidence: sources.evidence, clients, blocks, collections: sources.collections,
    collectionSummary: { confirmed: sumCents(sources.collections.filter(c => c.status === 'CONFIRMADO').map(c => c.totalIncludingTax)), pending: sumCents(sources.collections.filter(c => c.status === 'PENDIENTE').map(c => c.totalIncludingTax)), unknown: sumCents(sources.collections.filter(c => c.status === 'DESCONOCIDO').map(c => c.totalIncludingTax)), basis: 'TOTAL_CON_IMPUESTOS_NO_COMPARABLE_CON_BASE' as const },
    providers: sources.providers, payroll: sources.payroll, issues, trafficLight, caveats,
    preparedMail: { enabled: false as const, subject: `BORRADOR · Cierre ${period}`, body: `Cierre ${period}: ${trafficLight}. ${clients.length} clientes; ${sources.providers.length} proveedores. Borrador provisional pendiente de revisión. Envío deshabilitado.` } }
  return { ...body, generatedAt: now.toISOString(), sourceFingerprint: sourceHash(body) }
}
/** Day 5 Europe/Madrid, after the application-native daily job; host TZ/DST independent. */
export function dueMonthlyClosePeriod(now: Date): string | null {
  if (!Number.isFinite(now.getTime())) throw Error('M10_INVALID_CLOCK')
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const get = (key: string) => Number(parts.find(p => p.type === key)?.value)
  if (get('day') !== 5) return null
  const year = get('year'), month = get('month')
  return cierrePeriod.parse(`${month === 1 ? year - 1 : year}-${String(month === 1 ? 12 : month - 1).padStart(2, '0')}`)
}
export function assertExactCierre(current: SavedCierre | null, input: z.infer<typeof reviewInput>): void {
  reviewInput.parse(input)
  if (!current || current.id !== input.id || current.period !== input.period || current.version !== input.version || current.snapshotHash !== input.snapshotHash) throw Error('M10_SNAPSHOT_CONFLICT')
}
export function formatCierreMoney(value: CierreMoney): string {
  if (value === null) return 'Desconocido'
  const n = BigInt(value), absolute = n < BigInt(0) ? -n : n
  return `${n < BigInt(0) ? '-' : ''}${absolute / BigInt(100)},${String(absolute % BigInt(100)).padStart(2, '0')} €`
}
