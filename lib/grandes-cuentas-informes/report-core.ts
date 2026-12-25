import { ReportsError } from './core'

/** Public, read-only report API. No financial or private fields belong to these DTOs. */
export const ESTIMATED_MONTHLY_HOURS = 128.67
export const MAX_REPORT_MONTHS = 24
export interface HoursReportPeriod { desde: string; hasta: string; meses: string[]; inicio: Date; finExclusivo: Date }
export type ReportDate = Date | string | null
export interface ReportContractInput {
  id: string; codigoContrato: string | null; titulo: string; estado: string; modalidadContrato: string | null
  horasContratadas: number | null; nivelContratado: number | null
  fechaInicio: ReportDate; fechaInicioServicio: ReportDate; fechaFin: ReportDate
}
export interface ReportAssignmentInput {
  id: string; contratoDraxtonId: string; porcentajeDedicacion: number; nivelTecnico: number | null
  fechaInicio: ReportDate; fechaFin: ReportDate; activo: boolean
  empleado: { nombreCompleto: string; fechaBaja: ReportDate }
}
export interface ReportUpdateInput {
  id: string; fecha: ReportDate; horasDedicadas: number; nivelTecnico: number; tipo: string
  descripcion: string | null; plantasAfectadas: string | null
}
export interface ReportImputationInput { id: string; ejecucionId: string; contratoId: string; horas: number }
export interface ReportConversionInput { concepto: string; factorConversion: number; fechaDesde: ReportDate; fechaHasta: ReportDate }
export interface ReportGuardInput {
  id: string; fechaHora: ReportDate; duracionMinutos: number | null; resumen: string
  descripcion: string | null; estado: string; planta: string | null
}
export interface ReportActionInput {
  id: string; fecha: ReportDate; minutos: number | null; tipo: string; descripcion: string | null
  estado: string; actualizacionId: string | null; incidenciaId: string | null
}
export interface ReportPlanInput { id: string; titulo: string; descripcion: string | null; estado: string; fechaPropuesta: ReportDate }
export interface ReportTaskInput { id: string; contratoId: string; descripcion: string }
export interface BuildHoursReportInput {
  periodo: HoursReportPeriod; generadoEn: Date
  contratos: ReportContractInput[]; asignaciones: ReportAssignmentInput[]; actualizaciones: ReportUpdateInput[]
  imputaciones: ReportImputationInput[]; conversiones: ReportConversionInput[]; guardias: ReportGuardInput[]
  actuaciones: ReportActionInput[]; planificaciones: ReportPlanInput[]; tareas: ReportTaskInput[]
}
export interface AssignmentCoverageDTO {
  nombre: string; dedicacion: number; nivel: number | null; diasActivos: number | null
  horasEstimadas: number | null; horasEquivalentesEstimadas: number | null
}
export interface ContractMonthDTO {
  mes: string; vigente: boolean; diasLaborables: number; horasComprometidas: number | null
  coberturaEstimada: number | null; coberturaEquivalenteEstimada: number | null
  actualizacionesImputadas: number; actualizacionesEquivalentes: number | null
  saldoMes: number | null; saldoAcumuladoPeriodo: number | null; asignaciones: AssignmentCoverageDTO[]
}
export interface ContractReportDTO {
  id: string; codigo: string | null; titulo: string; estado: string; modalidad: string | null
  inicio: string | null; fin: string | null; horasMensuales: number | null; nivel: number | null
  calculado: boolean; observacionesPublicas: string[]; meses: ContractMonthDTO[]
  totales: { comprometidas: number | null; coberturaEstimada: number | null; equivalentesEstimadas: number | null; actualizacionesImputadas: number; actualizacionesEquivalentes: number | null; saldoPeriodo: number | null }
}
export interface UpdateReportDTO {
  id: string; fecha: string; descripcion: string; plantas: string | null; horasEjecutadas: number
  conceptoConversion: string; factorConversion: number | null; horasEquivalentes: number | null
  imputaciones: { contratoId: string; horas: number; horasEquivalentes: number | null }[]
  horasPendientesImputar: number
}
export interface GuardReportDTO { id: string; fecha: string; resumen: string; estado: string; planta: string | null; duracionMinutos: number | null }
export interface ActionReportDTO { id: string; fecha: string; descripcion: string; tipo: string; estado: string; horas: number | null; actualizacionId: string | null; contabilizadaEnActualizaciones: boolean }
export interface PendingReportDTO { id: string; origen: 'Actualización' | 'Guardia' | 'Actuación' | 'Tarea de contrato'; fecha: string | null; titulo: string; estado: string; contratoId: string | null }
export interface HoursReportDTO {
  version: 1; cliente: 'Draxton'; periodo: { desde: string; hasta: string }; generadoEn: string
  metodologia: string[]; advertencias: string[]; contratos: ContractReportDTO[]
  actualizaciones: UpdateReportDTO[]; guardias: GuardReportDTO[]; actuaciones: ActionReportDTO[]; pendientes: PendingReportDTO[]
  resumen: { contratosPorHoras: number; comprometidas: number | null; coberturaEstimada: number | null; equivalentesEstimadas: number | null; actualizacionesEjecutadas: number; actualizacionesImputadas: number; saldoPeriodo: number | null; guardias: number; actuaciones: number; horasActuacionesNoDuplicadas: number | null; pendientes: number }
}

function monthIndex(value: string): number {
  if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(value) || Number(value.slice(0, 4)) < 1) throw new ReportsError('El periodo debe tener formato YYYY-MM.', 400)
  return Number(value.slice(0, 4)) * 12 + Number(value.slice(5)) - 1
}
function monthLabel(index: number): string { return `${Math.floor(index / 12).toString().padStart(4, '0')}-${(index % 12 + 1).toString().padStart(2, '0')}` }
function monthDate(index: number): Date { const d = new Date(0); d.setUTCFullYear(Math.floor(index / 12), index % 12, 1); d.setUTCHours(0, 0, 0, 0); return d }
/** GET query contract: only one `desde` and one `hasta`, inclusive YYYY-MM, at most 24 months. */
export function parseHoursReportQuery(query: URLSearchParams): HoursReportPeriod {
  for (const key of query.keys()) if (key !== 'desde' && key !== 'hasta') throw new ReportsError('Parámetros de informe no válidos.', 400)
  if (query.getAll('desde').length !== 1 || query.getAll('hasta').length !== 1) throw new ReportsError('Indica un periodo desde/hasta único.', 400)
  return createHoursReportPeriod(query.get('desde')!, query.get('hasta')!)
}
export function createHoursReportPeriod(desde: string, hasta: string): HoursReportPeriod {
  const first = monthIndex(desde), last = monthIndex(hasta)
  if (last < first || last - first + 1 > MAX_REPORT_MONTHS) throw new ReportsError('El periodo debe estar ordenado y no superar 24 meses.', 400)
  return { desde, hasta, meses: Array.from({ length: last - first + 1 }, (_, i) => monthLabel(first + i)), inicio: monthDate(first), finExclusivo: monthDate(last + 1) }
}

/** Remove complete sensitive sentences, never replace their contents with made-up facts. */
export function sanitizeReportText(value: string | null | undefined): string {
  if (!value) return ''
  const text = value.replace(/<\s*(script|style)\b[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, '')
    .replace(/<[^>]*>/g, '\n').replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, code: string) => {
      const n = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : parseInt(code, 10)
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ''
    }).replace(/&(nbsp|amp|lt|gt|quot|apos|oacute|aacute|eacute|iacute|uacute|ntilde);/gi, (_, entity: string) => ({ nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", oacute: 'ó', aacute: 'á', eacute: 'é', iacute: 'í', uacute: 'ú', ntilde: 'ñ' }[entity.toLowerCase()] ?? ''))
    .normalize('NFKC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g, '')
  return text.split(/(?:[.!?](?=\s|$)|[;\r\n])+/).map(sentence => sentence.trim()).filter(sentence => {
    const flat = sentence.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    return sentence && !/(cost|margen|margin|comision|commission|sueld|salari|salary|wage|nomina|payroll|descuent|discount|remuner|rentabilidad|privad|private|intern[oa]|tarifa|precio|importe|beneficio|ingres[oa]|facturaci[oó]n|\beur\b|\busd\b|[€$£])/i.test(flat)
  }).join('. ').replace(/\s+/g, ' ').trim()
}
function publicText(value: string | null): string | null { return sanitizeReportText(value) || null }
function round(value: number): number { return Math.round((value + Number.EPSILON) * 100) / 100 }
function finiteHours(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new ReportsError(`Datos de ${label} inconsistentes; no se emite un informe parcial.`, 409)
  return value
}
function date(value: ReportDate): Date | null {
  if (value === null) return null
  const raw = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(raw.getTime()) || (typeof value === 'string' && !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value))) throw new ReportsError('Fecha de origen no válida.', 409)
  const day = raw.toISOString().slice(0, 10)
  if (typeof value === 'string' && value.slice(0, 10) !== day) throw new ReportsError('Fecha de origen no válida.', 409)
  return new Date(`${day}T00:00:00.000Z`)
}
function iso(value: Date | null): string | null { return value ? value.toISOString().slice(0, 10) : null }
function identifier(value: string): string {
  if (typeof value !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(value)) throw new ReportsError('Identificador de origen no válido.', 409)
  return value
}
function unique<T extends { id: string }>(rows: T[]): void {
  const seen = new Set<string>()
  for (const row of rows) { identifier(row.id); if (seen.has(row.id)) throw new ReportsError('Registros de origen duplicados.', 409); seen.add(row.id) }
}
function within(value: Date, period: HoursReportPeriod): boolean { return value >= period.inicio && value < period.finExclusivo }
function weekdays(from: Date, to: Date): number {
  let count = 0
  for (let cursor = from.getTime(); cursor <= to.getTime(); cursor += 86_400_000) { const day = new Date(cursor).getUTCDay(); if (day !== 0 && day !== 6) count++ }
  return count
}
function maxDate(...values: (Date | null)[]): Date | null { const dates = values.filter((v): v is Date => v !== null); return dates.length ? new Date(Math.max(...dates.map(v => v.getTime()))) : null }
function minDate(...values: (Date | null)[]): Date | null { const dates = values.filter((v): v is Date => v !== null); return dates.length ? new Date(Math.min(...dates.map(v => v.getTime()))) : null }
function sumKnown(values: (number | null)[]): number | null { return values.some(v => v === null) ? null : round(values.reduce<number>((sum, v) => sum + v!, 0)) }
function state(value: string, allowed: string[]): string { const normalized = value.toLowerCase(); return allowed.includes(normalized) ? normalized : 'No identificado' }

/** Pure builder; complete input sources are mandatory. Readers must reject truncation before calling. */
export function buildHoursReport(input: BuildHoursReportInput): HoursReportDTO {
  const period = createHoursReportPeriod(input.periodo.desde, input.periodo.hasta)
  if (!Number.isFinite(input.generadoEn.getTime())) throw new ReportsError('Fecha de emisión no válida.', 400)
  for (const rows of [input.contratos, input.asignaciones, input.actualizaciones, input.imputaciones, input.guardias, input.actuaciones, input.planificaciones, input.tareas]) {
    if (!Array.isArray(rows)) throw new ReportsError('Faltan fuentes del informe.', 409)
    unique(rows as { id: string }[])
  }
  if (!Array.isArray(input.conversiones)) throw new ReportsError('Falta el histórico de conversión.', 409)
  const warnings = new Set<string>()
  const conversions = input.conversiones.map(c => {
    const from = date(c.fechaDesde), to = date(c.fechaHasta)
    if (!from || (to && to < from)) throw new ReportsError('Histórico de conversión inconsistente.', 409)
    finiteHours(c.factorConversion, 'conversión')
    if (c.factorConversion === 0) throw new ReportsError('Factor de conversión no válido.', 409)
    return { concepto: c.concepto, factor: c.factorConversion, from, to }
  })
  const allUpdates = new Map(input.actualizaciones.map(row => [row.id, row]))
  for (const imputation of input.imputaciones) {
    identifier(imputation.contratoId); identifier(imputation.ejecucionId); finiteHours(imputation.horas, 'imputación')
    if (!allUpdates.has(imputation.ejecucionId)) throw new ReportsError('Imputación sin ejecución verificable.', 409)
  }
  const updates: UpdateReportDTO[] = input.actualizaciones.flatMap(row => {
    const executionDate = date(row.fecha)
    if (!executionDate) throw new ReportsError('Actualización sin fecha verificable.', 409)
    if (!within(executionDate, period)) return []
    const hours = finiteHours(row.horasDedicadas, 'actualización')
    const concept = `n${row.nivelTecnico}_${row.tipo}`
    const matches = conversions.filter(c => c.concepto === concept && c.from <= executionDate && (!c.to || c.to >= executionDate))
    const factor = matches.length === 1 ? matches[0].factor : null
    if (factor === null) warnings.add(`Conversión histórica no disponible o ambigua para ${iso(executionDate)}; las horas equivalentes afectadas no se calculan.`)
    const imputations = input.imputaciones.filter(i => i.ejecucionId === row.id)
    const imputed = imputations.reduce((s, i) => s + i.horas, 0)
    if (imputed > hours + 0.000001) throw new ReportsError('Imputaciones superiores a las horas ejecutadas.', 409)
    return [{ id: row.id, fecha: iso(executionDate)!, descripcion: sanitizeReportText(row.descripcion), plantas: publicText(row.plantasAfectadas), horasEjecutadas: round(hours), conceptoConversion: /^[n][1-3]_(remoto|presencial)$/.test(concept) ? concept : 'No identificado', factorConversion: factor, horasEquivalentes: factor === null ? null : round(hours * factor), imputaciones: imputations.map(i => ({ contratoId: i.contratoId, horas: round(i.horas), horasEquivalentes: factor === null && i.horas > 0 ? null : round(i.horas * (factor ?? 0)) })), horasPendientesImputar: round(Math.max(0, hours - imputed)) }]
  }).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id.localeCompare(b.id))

  const contracts: ContractReportDTO[] = input.contratos.flatMap(c => {
    const start = maxDate(date(c.fechaInicio), date(c.fechaInicioServicio)), end = date(c.fechaFin)
    if (start && end && end < start) throw new ReportsError('Fechas de contrato inconsistentes.', 409)
    if ((start && start >= period.finExclusivo) || (end && end < period.inicio)) return []
    const byHours = c.modalidadContrato === 'horas'
    const notes: string[] = []
    if (!byHours) notes.push('Modalidad sin balance por horas: no calculado.')
    if (c.horasContratadas === null) notes.push('Horas mensuales no registradas: no calculado.')
    else finiteHours(c.horasContratadas, 'contrato')
    if (c.nivelContratado === null || ![1, 2, 3].includes(c.nivelContratado)) notes.push('Nivel contractual no registrado o no válido: no calculado.')
    if (!start) notes.push('Inicio de vigencia no registrado: no calculado.')
    const knownActive = ['activo', 'renovacion', 'renovación'].includes(c.estado.toLowerCase())
    if (!knownActive && !end) notes.push('Contrato histórico sin fecha de fin verificable: no calculado.')
    const canCalculate = byHours && c.horasContratadas !== null && c.nivelContratado !== null && [1, 2, 3].includes(c.nivelContratado) && !!start && (knownActive || !!end)
    const assignments = input.asignaciones.filter(a => a.contratoDraxtonId === c.id).map(a => {
      finiteHours(a.porcentajeDedicacion, 'dedicación')
      if (a.porcentajeDedicacion > 100) throw new ReportsError('Dedicación fuera de rango.', 409)
      const from = date(a.fechaInicio), to = minDate(date(a.fechaFin), date(a.empleado.fechaBaja))
      if (from && to && to < from) throw new ReportsError('Fechas de asignación inconsistentes.', 409)
      return { row: a, from, to }
    })
    let cumulative: number | null = 0
    const months: ContractMonthDTO[] = period.meses.map(month => {
      const first = monthDate(monthIndex(month)), last = new Date(monthDate(monthIndex(month) + 1).getTime() - 86_400_000)
      const active = (!start || start <= last) && (!end || end >= first)
      const days = weekdays(first, last)
      const imputedUpdates = updates.filter(u => u.fecha.slice(0, 7) === month).flatMap(u => u.imputaciones.filter(i => i.contratoId === c.id))
      const imputedHours = sumKnown(imputedUpdates.map(i => i.horas))!
      const imputedEquivalent = sumKnown(imputedUpdates.map(i => i.horasEquivalentes))
      if (!active && imputedHours > 0) { warnings.add('Hay actualizaciones imputadas fuera de la vigencia contractual; no se calcula el saldo afectado.'); cumulative = null }
      const detail: AssignmentCoverageDTO[] = active ? assignments.flatMap(({ row: a, from, to }) => {
        if ((from && from > last) || (to && to < first) || a.porcentajeDedicacion === 0) return []
        const known = !!from && (a.activo || !!to)
        if (!known) notes.push('Asignación sin fechas históricas suficientes: cobertura no calculada en los meses afectados.')
        const effectiveStart = maxDate(first, start, from)!, effectiveEnd = minDate(last, end, to)!
        const activeDays = known ? weekdays(effectiveStart, effectiveEnd) : null
        const estimated = activeDays === null ? null : ESTIMATED_MONTHLY_HOURS * a.porcentajeDedicacion / 100 * activeDays / days
        const equivalent = estimated === 0 ? 0 : estimated !== null && a.nivelTecnico !== null && [1, 2, 3].includes(a.nivelTecnico) && c.nivelContratado !== null && [1, 2, 3].includes(c.nivelContratado) ? estimated * a.nivelTecnico / c.nivelContratado : null
        return [{ nombre: sanitizeReportText(a.empleado.nombreCompleto), dedicacion: a.porcentajeDedicacion, nivel: a.nivelTecnico !== null && [1, 2, 3].includes(a.nivelTecnico) ? a.nivelTecnico : null, diasActivos: activeDays, horasEstimadas: estimated, horasEquivalentesEstimadas: equivalent }]
      }) : []
      const coverage = active && canCalculate ? sumKnown(detail.map(d => d.horasEstimadas)) : null
      const equivalent = active && canCalculate ? sumKnown(detail.map(d => d.horasEquivalentesEstimadas)) : null
      const committed = active && canCalculate ? c.horasContratadas : null
      const balance = active && committed !== null && equivalent !== null && imputedEquivalent !== null ? round(equivalent - committed - imputedEquivalent) : null
      if (active) cumulative = cumulative === null || balance === null ? null : round(cumulative + balance)
      return { mes: month, vigente: active, diasLaborables: days, horasComprometidas: committed, coberturaEstimada: coverage, coberturaEquivalenteEstimada: equivalent, actualizacionesImputadas: imputedHours, actualizacionesEquivalentes: imputedEquivalent, saldoMes: balance, saldoAcumuladoPeriodo: cumulative, asignaciones: detail.map(d => ({ nombre: d.nombre, dedicacion: d.dedicacion, nivel: d.nivel, diasActivos: d.diasActivos, horasEstimadas: d.horasEstimadas === null ? null : round(d.horasEstimadas), horasEquivalentesEstimadas: d.horasEquivalentesEstimadas === null ? null : round(d.horasEquivalentesEstimadas) })) }
    })
    const activeMonths = months.filter(m => m.vigente)
    const total = { comprometidas: sumKnown(activeMonths.map(m => m.horasComprometidas)), coberturaEstimada: sumKnown(activeMonths.map(m => m.coberturaEstimada)), equivalentesEstimadas: sumKnown(activeMonths.map(m => m.coberturaEquivalenteEstimada)), actualizacionesImputadas: sumKnown(months.map(m => m.actualizacionesImputadas))!, actualizacionesEquivalentes: sumKnown(months.map(m => m.actualizacionesEquivalentes)), saldoPeriodo: canCalculate ? cumulative : null }
    if (byHours && (total.saldoPeriodo === null || notes.length)) warnings.add('Hay contratos por horas con datos insuficientes; los totales afectados se muestran como no calculados.')
    return [{ id: c.id, codigo: publicText(c.codigoContrato), titulo: sanitizeReportText(c.titulo), estado: state(c.estado, ['activo', 'inactivo', 'finalizado', 'cancelado', 'renovacion', 'renovación', 'baja']), modalidad: c.modalidadContrato === 'horas' ? 'horas' : c.modalidadContrato === 'recurso' ? 'recurso' : null, inicio: iso(start), fin: iso(end), horasMensuales: c.horasContratadas, nivel: c.nivelContratado !== null && [1, 2, 3].includes(c.nivelContratado) ? c.nivelContratado : null, calculado: canCalculate && total.saldoPeriodo !== null, observacionesPublicas: Array.from(new Set(notes)), meses: months, totales: total }]
  }).sort((a, b) => a.titulo.localeCompare(b.titulo) || a.id.localeCompare(b.id))

  const guards: GuardReportDTO[] = input.guardias.flatMap(g => {
    const d = date(g.fechaHora)
    if (!d) throw new ReportsError('Guardia sin fecha verificable.', 409)
    if (!within(d, period)) return []
    if (g.duracionMinutos !== null) finiteHours(g.duracionMinutos, 'duración de guardia')
    return [{ id: g.id, fecha: iso(d)!, resumen: sanitizeReportText([g.resumen, g.descripcion].filter(Boolean).join('. ')), estado: state(g.estado, ['abierta', 'en_curso', 'resuelta']), planta: publicText(g.planta), duracionMinutos: g.duracionMinutos }]
  }).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id.localeCompare(b.id))
  const linkedUpdates = new Set(updates.map(u => u.id))
  const actions: ActionReportDTO[] = input.actuaciones.flatMap(a => {
    const d = date(a.fecha)
    if (!d) throw new ReportsError('Actuación sin fecha verificable.', 409)
    if (!within(d, period)) return []
    if (a.minutos !== null) finiteHours(a.minutos, 'duración de actuación')
    if (a.actualizacionId) identifier(a.actualizacionId)
    const duplicate = !!a.actualizacionId && linkedUpdates.has(a.actualizacionId)
    if (a.actualizacionId && !duplicate) warnings.add('Una actuación enlaza una actualización no disponible en el periodo; se excluye del total no duplicado por prudencia.')
    return [{ id: a.id, fecha: iso(d)!, descripcion: sanitizeReportText(a.descripcion), tipo: state(a.tipo, ['presencial', 'remoto', 'desplazamiento', 'gasto', 'actualizacion']), estado: state(a.estado, ['pendiente', 'en_albaran', 'facturado', 'informativo']), horas: a.minutos === null ? null : round(a.minutos / 60), actualizacionId: a.actualizacionId || null, contabilizadaEnActualizaciones: duplicate }]
  }).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id.localeCompare(b.id))
  const pending: PendingReportDTO[] = []
  for (const p of input.planificaciones) {
    const d = date(p.fechaPropuesta)
    if ((!d || within(d, period)) && ['pendiente', 'programada'].includes(p.estado)) pending.push({ id: p.id, origen: 'Actualización', fecha: iso(d), titulo: sanitizeReportText([p.titulo, p.descripcion].filter(Boolean).join('. ')), estado: p.estado, contratoId: null })
  }
  for (const g of guards) if (['abierta', 'en_curso'].includes(g.estado)) pending.push({ id: g.id, origen: 'Guardia', fecha: g.fecha, titulo: g.resumen, estado: g.estado, contratoId: null })
  for (const a of actions) if (a.estado === 'pendiente') pending.push({ id: a.id, origen: 'Actuación', fecha: a.fecha, titulo: a.descripcion, estado: a.estado, contratoId: null })
  const contractIds = new Set(contracts.map(c => c.id))
  for (const t of input.tareas) if (contractIds.has(t.contratoId)) pending.push({ id: t.id, origen: 'Tarea de contrato', fecha: null, titulo: sanitizeReportText(t.descripcion), estado: 'pendiente', contratoId: identifier(t.contratoId) })
  pending.sort((a, b) => (a.fecha ?? '9999').localeCompare(b.fecha ?? '9999') || a.origen.localeCompare(b.origen) || a.id.localeCompare(b.id))
  for (const u of updates) if (u.imputaciones.some(i => !contractIds.has(i.contratoId))) warnings.add('Existen imputaciones a contratos no incluidos en el periodo; no se han agregado al balance mostrado.')
  const hourly = contracts.filter(c => c.modalidad === 'horas')
  return {
    version: 1, cliente: 'Draxton', periodo: { desde: period.desde, hasta: period.hasta }, generadoEn: input.generadoEn.toISOString(),
    metodologia: [
      'Cobertura ESTIMADA, no horas ejecutadas reales: 128,67 h por mes y asignación al 100%, según la base de seguimiento. Se pondera por dedicación y días L–V de asignación dentro de la vigencia contractual; no se descuentan festivos.',
      'Equivalencia de cobertura: horas estimadas × nivel técnico / nivel contratado. Un nivel o una fecha necesarios no registrados producen «No calculado», nunca un valor supuesto.',
      'Compromiso: horas mensuales registradas, completas en cada mes de vigencia. No se aplica un prorrateo contractual no documentado. Para el inicio de servicio se utiliza la más tardía de las fechas de inicio registradas.',
      'Saldo del mes = cobertura equivalente estimada − horas comprometidas − horas equivalentes de actualizaciones explícitamente imputadas. El acumulado empieza en cero al inicio del periodo elegido; no es el saldo histórico previo del contrato.',
      'Actualizaciones: horas ejecutadas registradas y conversión n{nivel}_{tipo} vigente en la fecha de ejecución, con límites de fechas inclusivos. La conversión es de horas, no económica; si falta o es ambigua, no se calcula la equivalencia.',
      'Guardias y actuaciones se muestran separadas y no modifican el saldo: sus fuentes no registran una imputación contractual de horas. Las actuaciones enlazadas a una actualización no se suman de nuevo al total no duplicado.',
      'Pendientes: estado actual registrado de elementos fechados en el periodo, más planificaciones y tareas sin fecha. No se reconstruye un estado histórico de pendientes. Duraciones no registradas se muestran como no disponibles.',
      'Lectura completa y consistente de las fuentes; los textos públicos se depuran eliminando frases sensibles. No se utilizan datos financieros ni notas privadas.'
    ], advertencias: Array.from(warnings), contratos: contracts, actualizaciones: updates, guardias: guards, actuaciones: actions, pendientes: pending,
    resumen: { contratosPorHoras: hourly.length, comprometidas: sumKnown(hourly.map(c => c.totales.comprometidas)), coberturaEstimada: sumKnown(hourly.map(c => c.totales.coberturaEstimada)), equivalentesEstimadas: sumKnown(hourly.map(c => c.totales.equivalentesEstimadas)), actualizacionesEjecutadas: sumKnown(updates.map(u => u.horasEjecutadas))!, actualizacionesImputadas: sumKnown(hourly.map(c => c.totales.actualizacionesImputadas))!, saldoPeriodo: sumKnown(hourly.map(c => c.totales.saldoPeriodo)), guardias: guards.length, actuaciones: actions.length, horasActuacionesNoDuplicadas: sumKnown(actions.filter(a => !a.actualizacionId && ['presencial', 'remoto', 'actualizacion'].includes(a.tipo)).map(a => a.horas)), pendientes: pending.length }
  }
}
