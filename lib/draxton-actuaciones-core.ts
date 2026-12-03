import { createHash, randomUUID } from 'node:crypto'
import type {
  ActuacionDraft,
  ActuacionRate,
  ActuacionRow,
  ActuacionesData,
  ActuacionPrivateCost,
  ActuacionType,
  TravelMode,
} from './draxton-actuaciones-contract'

/** Safe validation messages for the staging API; no persistence or framework dependency. */
export class ActuacionValidationError extends Error {
  readonly status = 400

  constructor(message: string) {
    super(message)
    this.name = 'ActuacionValidationError'
  }
}

/** Limits for manual entries; monetary arithmetic is additionally checked for safe integers. */
export const ACTUACION_LIMITS = Object.freeze({
  maxMinutes: 99 * 60 + 59,
  maxKmHundredths: 100_000_000, // 1,000,000 km, not a money amount.
  maxExpenseCents: 100_000_000_000,
  idLength: 128,
  nameLength: 200,
  descriptionLength: 4_000,
  requestedByLength: 200,
  observationsLength: 4_000,
  rateNotesLength: 2_000,
})

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER)
const ZERO = BigInt(0)
const TWO = BigInt(2)
const HUNDRED = BigInt(100)
const DENOMINATOR = BigInt(300)
export const ACTUALIZACION_HOUR_CENTS = 10_652 // 4 × 26,63 €, tarifa facturable, no coste.
export const PRIVATE_HOUR_CENTS = 1_800
export const PRIVATE_KM_CENTS = 28
const TYPES: readonly ActuacionType[] = ['presencial', 'remoto', 'desplazamiento', 'gasto', 'actualizacion']
const TRAVEL_MODES: readonly TravelMode[] = ['pendiente', 'fijo_km', 'horas_km', 'fijo_horas_km']

function safeInteger(value: unknown, label: string, max = Number.MAX_SAFE_INTEGER): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new ActuacionValidationError(`${label}: debe ser un entero no negativo dentro de los límites permitidos`)
  }
}

function text(value: unknown, label: string, maxLength: number, required = false): string {
  if (typeof value !== 'string' || value.length > maxLength || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) {
    throw new ActuacionValidationError(`${label}: texto inválido o demasiado largo (máximo ${maxLength})`)
  }
  const result = value.trim()
  if (required && !result) throw new ActuacionValidationError(`${label}: obligatorio`)
  return result
}

/** Strict duration, not a clock: 00:00 through 99:59. Unknown is never zero. */
export function parseMinutes(value: string): number | null {
  if (typeof value !== 'string') throw new ActuacionValidationError('Horas: se requiere texto hh:mm')
  if (value === '' || value === 'PENDIENTES') return null
  if (value.length !== 5 || !/^\d{2}:[0-5]\d$/.test(value)) throw new ActuacionValidationError('Horas: formato hh:mm obligatorio (00:00–99:59)')
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))
}

/** Decimal ES/EN without grouping, signs, exponents or implicit empty-string zero. */
export function parseDecimalCents(value: string, label: string): number {
  if (typeof value !== 'string' || value.trim() !== value || !/^\d+(?:[.,]\d{1,2})?$/.test(value)) {
    throw new ActuacionValidationError(`${label}: decimal no negativo con un máximo de dos decimales`)
  }
  // Reject excessive input before constructing BigInts, including huge strings of leading zeroes.
  if (value.length > 32) throw new ActuacionValidationError(`${label}: valor fuera de los límites permitidos`)
  const [integer, fraction = ''] = value.split(/[.,]/)
  const cents = BigInt(integer) * HUNDRED + BigInt(fraction.padEnd(2, '0'))
  if (cents > MAX_SAFE) throw new ActuacionValidationError(`${label}: valor fuera del rango entero seguro`)
  return Number(cents)
}

/** Validate a real Gregorian calendar date without Date/timezone normalization. */
export function validateDate(value: string): string {
  if (typeof value !== 'string' || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ActuacionValidationError('Fecha: formato ISO yyyy-mm-dd obligatorio')
  }
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) {
    throw new ActuacionValidationError('Fecha: día de calendario inválido')
  }
  return value
}

function validateRate(rate: ActuacionRate): void {
  if (!rate || typeof rate !== 'object') throw new ActuacionValidationError('Tarifa: obligatoria')
  text(rate.id, 'Id de tarifa', ACTUACION_LIMITS.idLength, true)
  safeInteger(rate.version, 'Versión de tarifa')
  if (rate.version < 1) throw new ActuacionValidationError('Versión de tarifa: debe ser al menos 1')
  validateDate(rate.from)
  safeInteger(rate.hourCents, 'Tarifa por hora')
  safeInteger(rate.kmCents, 'Tarifa por km')
  safeInteger(rate.fixedCents, 'Importe fijo')
  if (!TRAVEL_MODES.includes(rate.travelMode)) throw new ActuacionValidationError('Modo de desplazamiento inválido')
  text(rate.notes, 'Notas de tarifa', ACTUACION_LIMITS.rateNotesLength)
  if (rate.actorId !== undefined) safeInteger(rate.actorId, 'Actor de tarifa')
}

function snapshotRate(rate: ActuacionRate): ActuacionRate {
  validateRate(rate)
  // Explicit projection: do not carry unrecognized caller fields into a frozen historical snapshot.
  return {
    id: rate.id,
    version: rate.version,
    from: rate.from,
    hourCents: rate.hourCents,
    kmCents: rate.kmCents,
    fixedCents: rate.fixedCents,
    travelMode: rate.travelMode,
    notes: rate.notes,
    ...(rate.actorId !== undefined ? { actorId: rate.actorId } : {}),
    ...(rate.createdAt !== undefined ? { createdAt: rate.createdAt } : {}),
  }
}

export type ActuacionAmountFields = Pick<
  ActuacionRow,
  'tipo' | 'minutos' | 'kmHundredths' | 'gastoCents' | 'rate' | 'hourRateCents'
> & Pick<ActuacionRow, 'expenseReceiptRef'>
export interface ActuacionAmount {
  amountCents: number | null
  pendingReasons: string[]
}

/** Exact billable numerator. Kilometres never contribute, even in legacy travel modes. */
function billingNumerator(row: ActuacionAmountFields): { numerator: bigint | null; pendingReasons: string[] } {
  if (!row || typeof row !== 'object' || !TYPES.includes(row.tipo)) throw new ActuacionValidationError('Tipo de actuación inválido')
  if (row.minutos !== null) safeInteger(row.minutos, 'Minutos', ACTUACION_LIMITS.maxMinutes)
  safeInteger(row.kmHundredths, 'Kilómetros', ACTUACION_LIMITS.maxKmHundredths)
  safeInteger(row.gastoCents, 'Gasto', ACTUACION_LIMITS.maxExpenseCents)
  safeInteger(row.hourRateCents, 'Tarifa por hora aplicada')
  validateRate(row.rate)
  const receipt = row.expenseReceiptRef === undefined || row.expenseReceiptRef === null
    ? '' : text(row.expenseReceiptRef, 'Justificante', ACTUACION_LIMITS.descriptionLength)
  const pendingReasons = (row.tipo === 'gasto' || row.gastoCents > 0) && !receipt ? ['Pendiente de justificante'] : []

  if (row.tipo === 'gasto') {
    if ((row.minutos !== null && row.minutos !== 0) || row.kmHundredths !== 0) {
      throw new ActuacionValidationError('Gasto: no admite horas ni kilómetros; no se pueden ignorar importes ocultos')
    }
    return { numerator: BigInt(row.gastoCents) * DENOMINATOR, pendingReasons }
  }

  let includeHours = row.tipo === 'presencial' || row.tipo === 'remoto' || row.tipo === 'actualizacion'
  let includeFixed = false
  if (row.tipo === 'desplazamiento') {
    if (row.rate.travelMode === 'pendiente') {
      return { numerator: null, pendingReasons: ['Modo de desplazamiento pendiente', ...pendingReasons] }
    }
    includeHours = row.rate.travelMode === 'horas_km' || row.rate.travelMode === 'fijo_horas_km'
    includeFixed = row.rate.travelMode === 'fijo_km' || row.rate.travelMode === 'fijo_horas_km'
  }
  if (includeHours && row.minutos === null) {
    return { numerator: null, pendingReasons: ['Horas pendientes', ...pendingReasons] }
  }

  let numerator = BigInt(row.gastoCents) * DENOMINATOR
  const hourCents = row.tipo === 'actualizacion' ? ACTUALIZACION_HOUR_CENTS : row.hourRateCents
  if (includeHours) numerator += BigInt(row.minutos!) * BigInt(hourCents) * BigInt(5)
  if (includeFixed) numerator += BigInt(row.rate.fixedCents) * DENOMINATOR
  return { numerator, pendingReasons }
}

/** Round once, half up, on the exact billable total; never use a stored adjustment as input. */
export function calcAmount(row: ActuacionAmountFields): ActuacionAmount {
  const { numerator, pendingReasons } = billingNumerator(row)
  if (numerator === null) return { amountCents: null, pendingReasons }
  const rounded = (numerator + DENOMINATOR / TWO) / DENOMINATOR
  if (rounded > MAX_SAFE) throw new ActuacionValidationError('Importe: total fuera del rango entero seguro')
  return { amountCents: Number(rounded), pendingReasons }
}

/** Pure private cost: real minutes × 18 €/h + distance × 0,28 €/km, never × 4. */
export function computePrivateCost(row: Pick<ActuacionRow, 'minutos' | 'kmHundredths'>): ActuacionPrivateCost {
  if (row.minutos !== null) safeInteger(row.minutos, 'Minutos', ACTUACION_LIMITS.maxMinutes)
  safeInteger(row.kmHundredths, 'Kilómetros', ACTUACION_LIMITS.maxKmHundredths)
  if (row.minutos === null) return { hourCents: PRIVATE_HOUR_CENTS, kmCents: PRIVATE_KM_CENTS, totalCents: null }
  const numerator = BigInt(row.minutos) * BigInt(PRIVATE_HOUR_CENTS) * BigInt(5)
    + BigInt(row.kmHundredths) * BigInt(PRIVATE_KM_CENTS) * BigInt(3)
  const rounded = (numerator + DENOMINATOR / TWO) / DENOMINATOR
  if (rounded > MAX_SAFE) throw new ActuacionValidationError('Coste: total fuera del rango entero seguro')
  return { hourCents: PRIVATE_HOUR_CENTS, kmCents: PRIVATE_KM_CENTS, totalCents: Number(rounded) }
}
export const calcPrivateCost = computePrivateCost

function billingGroup(row: ActuacionAmountFields): string {
  return JSON.stringify([row.tipo, row.rate.id, row.rate.version,
    row.tipo === 'actualizacion' ? ACTUALIZACION_HOUR_CENTS : row.hourRateCents,
    row.tipo === 'desplazamiento' ? row.rate.travelMode : null,
    row.tipo === 'desplazamiento' ? row.rate.fixedCents : null])
}

function signedAdjustment(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new ActuacionValidationError('Ajuste de redondeo: debe ser un entero firmado seguro')
  }
  return value
}

/** Historical entries are informative, never deliverable. Future years remain allowed. */
export function eligibleForDelivery(row: Pick<ActuacionRow, 'fecha' | 'estado' | 'amountCents' | 'pendingReasons'>): boolean {
  validateDate(row.fecha)
  return row.fecha >= '2026-01-01' && row.estado === 'pendiente'
    && row.amountCents !== null && Number.isSafeInteger(row.amountCents) && row.amountCents >= 0
    && row.pendingReasons.length === 0
}

/**
 * Half-up group target, allocated by largest exact remainder; ties use date then id.
 * amountCents = calcAmount(row).amountCents + signed roundingAdjustmentCents.
 * Recompute from inputs, not stored amounts/adjustments: replay cannot compound cents.
 * Frozen/billed and historical rows are not reconciled. Caller persists changed rows.
 */
export function reconcileBillingGroup(rows: readonly ActuacionRow[]): ActuacionRow[] {
  const result = rows.map(row => ({ ...row, rate: { ...row.rate }, pendingReasons: [...row.pendingReasons],
    ...(row.source ? { source: { ...row.source } } : {}),
    ...(row.privateCost ? { privateCost: { ...row.privateCost } } : {}),
  }))
  const groups = new Map<string, { index: number; numerator: bigint; base: number }[]>()
  const ids = new Set<string>()
  result.forEach((row, index) => {
    if (ids.has(row.id)) throw new ActuacionValidationError('Redondeo: identificador de actuación duplicado')
    ids.add(row.id)
    validateDate(row.fecha)
    if (row.estado !== 'pendiente' || row.fecha < '2026-01-01') return
    const calculated = calcAmount(row)
    const { numerator } = billingNumerator(row)
    row.amountCents = calculated.amountCents
    row.pendingReasons = calculated.pendingReasons
    if (numerator === null) {
      delete row.roundingAdjustmentCents
      delete row.roundingGroup
      return
    }
    row.roundingAdjustmentCents = 0
    row.roundingGroup = billingGroup(row)
    const group = groups.get(row.roundingGroup) ?? []
    group.push({ index, numerator, base: calculated.amountCents! })
    groups.set(row.roundingGroup, group)
  })
  for (const entries of groups.values()) {
    const numerator = entries.reduce((sum, entry) => sum + entry.numerator, ZERO)
    const target = (numerator + DENOMINATOR / TWO) / DENOMINATOR
    if (target > MAX_SAFE) throw new ActuacionValidationError('Total de redondeo fuera del rango entero seguro')
    const floors = entries.reduce((sum, entry) => sum + entry.numerator / DENOMINATOR, ZERO)
    const remainderCents = Number(target - floors)
    const ranked = [...entries].sort((a, b) => {
      const left = a.numerator % DENOMINATOR, right = b.numerator % DENOMINATOR
      return left === right
        ? result[a.index].fecha.localeCompare(result[b.index].fecha) || result[a.index].id.localeCompare(result[b.index].id)
        : left > right ? -1 : 1
    })
    ranked.forEach((entry, rank) => {
      const allocated = Number(entry.numerator / DENOMINATOR) + (rank < remainderCents ? 1 : 0)
      const row = result[entry.index]
      row.amountCents = allocated
      row.roundingAdjustmentCents = allocated - entry.base
    })
    const actual = entries.reduce((sum, entry) => sum + BigInt(result[entry.index].amountCents!), ZERO)
    if (actual !== target) throw new ActuacionValidationError('Redondeo: el reparto no coincide con el total de grupo')
  }
  return result
}

/**
 * A different rate id/version is an explicit selection by the caller. Passing the same
 * identity cannot overwrite the previous frozen snapshot, even if the rate list changed.
 * Blank tarifaHora preserves the old applied hourly rate unless a different rate is chosen.
 * Import-only unresolved technician names must be handled by the importer, not this manual builder.
 * Timestamps and persistence/payroll writes belong to the caller; this function performs no I/O.
 */
export function buildActuacion(
  draft: ActuacionDraft,
  rate: ActuacionRate,
  tecnico: { id: string; nombre: string } | null,
  previous?: ActuacionRow,
): ActuacionRow {
  if (!draft || typeof draft !== 'object') throw new ActuacionValidationError('Actuación: datos obligatorios')
  if (previous) {
    if (previous.estado !== 'pendiente') throw new ActuacionValidationError('Solo se pueden editar actuaciones pendientes')
    text(previous.id, 'Id de actuación', ACTUACION_LIMITS.idLength, true)
    safeInteger(previous.version, 'Versión de actuación', Number.MAX_SAFE_INTEGER - 1)
    if (previous.version < 1) throw new ActuacionValidationError('Versión de actuación inválida')
  }
  validateRate(rate)
  const sameRate = !!previous && previous.rate.id === rate.id && previous.rate.version === rate.version
  const frozenRate = snapshotRate(sameRate ? previous!.rate : rate)
  const fecha = validateDate(draft.fecha)
  if (frozenRate.from > fecha) throw new ActuacionValidationError('Tarifa: no vigente en la fecha de la actuación')
  if (!tecnico || typeof tecnico !== 'object') throw new ActuacionValidationError('Técnico: seleccione un técnico válido')
  const tecnicoId = text(tecnico.id, 'Id de técnico', ACTUACION_LIMITS.idLength, true)
  const tecnicoNombre = text(tecnico.nombre, 'Nombre de técnico', ACTUACION_LIMITS.nameLength, true)
  if (typeof draft.tecnicoId !== 'string' || draft.tecnicoId !== tecnicoId) {
    throw new ActuacionValidationError('Técnico: el identificador no coincide con el selector autorizado')
  }
  if (!TYPES.includes(draft.tipo)) throw new ActuacionValidationError('Tipo de actuación inválido')
  if (typeof draft.pagadoNomina !== 'boolean') throw new ActuacionValidationError('Pagado en nómina: debe ser booleano')
  let mesNomina: string | null = null
  if (draft.pagadoNomina) {
    if (typeof draft.mesNomina !== 'string' || draft.mesNomina.length !== 7 || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(draft.mesNomina)) {
      throw new ActuacionValidationError('Mes de nómina: yyyy-mm obligatorio si está pagado')
    }
    validateDate(`${draft.mesNomina}-01`)
    mesNomina = draft.mesNomina
  }
  if (typeof draft.tarifaHora !== 'string') throw new ActuacionValidationError('Tarifa por hora: texto decimal obligatorio')
  const hourRateCents = draft.tarifaHora === ''
    ? (sameRate ? previous!.hourRateCents : frozenRate.hourCents)
    : parseDecimalCents(draft.tarifaHora, 'Tarifa por hora')
  const expenseReceiptRef = draft.expenseReceiptRef === undefined ? previous?.expenseReceiptRef : draft.expenseReceiptRef
  const actualizacionId = draft.actualizacionId === undefined ? previous?.actualizacionId : draft.actualizacionId

  const fields: ActuacionAmountFields = {
    tipo: draft.tipo,
    minutos: parseMinutes(draft.horas),
    kmHundredths: parseDecimalCents(draft.km, 'Kilómetros'),
    gastoCents: parseDecimalCents(draft.gasto, 'Gasto'),
    hourRateCents: draft.tipo === 'actualizacion' ? ACTUALIZACION_HOUR_CENTS : hourRateCents,
    rate: frozenRate,
    ...(expenseReceiptRef !== undefined ? { expenseReceiptRef: expenseReceiptRef === null ? null : text(expenseReceiptRef, 'Justificante', ACTUACION_LIMITS.descriptionLength) } : {}),
  }
  const amount = calcAmount(fields)
  let roundingAdjustmentCents = 0
  if (previous?.roundingGroup !== undefined) {
    text(previous.roundingGroup, 'Grupo de redondeo', ACTUACION_LIMITS.descriptionLength, true)
    const oldAdjustment = signedAdjustment(previous.roundingAdjustmentCents ?? 0)
    const oldBase = calcAmount(previous).amountCents
    if (previous.amountCents !== (oldBase === null ? null : oldBase + oldAdjustment)) {
      throw new ActuacionValidationError('Redondeo: el importe almacenado no coincide con base y ajuste')
    }
    const unchanged = billingGroup(previous) === billingGroup(fields) && previous.minutos === fields.minutos && previous.gastoCents === fields.gastoCents
    if (unchanged && amount.amountCents !== null) {
      roundingAdjustmentCents = oldAdjustment
      const adjusted = amount.amountCents + roundingAdjustmentCents
      safeInteger(adjusted, 'Importe ajustado')
      amount.amountCents = adjusted
    }
  }
  return {
    id: previous ? previous.id : randomUUID(),
    version: previous ? previous.version + 1 : 1,
    tecnicoId,
    tecnicoNombre, // Never use draft.tecnicoNombre, including on edits.
    fecha,
    ...fields,
    ...amount,
    descripcion: text(draft.descripcion, 'Descripción', ACTUACION_LIMITS.descriptionLength),
    solicitadoPor: text(draft.solicitadoPor, 'Solicitado por', ACTUACION_LIMITS.requestedByLength),
    incidenciaId: draft.incidenciaId === null ? null : text(draft.incidenciaId, 'Incidencia', ACTUACION_LIMITS.idLength, true),
    pagadoNomina: draft.pagadoNomina,
    mesNomina,
    estado: fecha < '2026-01-01' ? 'informativo' : 'pendiente',
    albaranId: previous?.albaranId ?? null,
    albaranNumero: previous?.albaranNumero ?? null,
    facturaNumero: previous?.facturaNumero ?? null,
    observaciones: text(draft.observaciones, 'Observaciones', ACTUACION_LIMITS.observationsLength),
    privateCost: previous?.privateCost && previous.minutos === fields.minutos && previous.kmHundredths === fields.kmHundredths
      ? { ...previous.privateCost } : computePrivateCost(fields),
    ...(actualizacionId !== undefined ? { actualizacionId: text(actualizacionId, 'Actualización', ACTUACION_LIMITS.idLength, true) } : {}),
    ...(previous?.declaredBy !== undefined ? { declaredBy: text(previous.declaredBy, 'Declarado por', ACTUACION_LIMITS.nameLength, true) } : {}),
    ...(previous?.roundingGroup !== undefined ? { roundingGroup: previous.roundingGroup, roundingAdjustmentCents } : {}),
    ...(previous?.source ? { source: { ...previous.source } } : {}),
    ...(previous?.createdAt !== undefined ? { createdAt: previous.createdAt } : {}),
    ...(previous?.updatedAt !== undefined ? { updatedAt: previous.updatedAt } : {}),
  }
}

/** Latest effective date, then highest version; id tie-break keeps unordered lists deterministic. */
export function selectRate(rates: readonly ActuacionRate[], date: string): ActuacionRate {
  validateDate(date)
  if (!Array.isArray(rates)) throw new ActuacionValidationError('Tarifas: lista obligatoria')
  let chosen: ActuacionRate | undefined
  for (const rate of rates) {
    validateRate(rate)
    if (rate.from > date) continue
    if (!chosen || rate.from > chosen.from ||
      (rate.from === chosen.from && (rate.version > chosen.version ||
        (rate.version === chosen.version && rate.id < chosen.id)))) {
      chosen = rate
    }
  }
  if (!chosen) throw new ActuacionValidationError('No existe una tarifa vigente para la fecha indicada')
  return snapshotRate(chosen)
}

/** Stored pending totals: known zero stays known; unknown totals are counted separately. */
export function pendingTotals(rows: readonly ActuacionRow[]): ActuacionesData['totals'] {
  let pendingCount = 0
  let pendingUnknownCount = 0
  let known = ZERO
  for (const row of rows) {
    validateDate(row.fecha)
    if (row.estado !== 'pendiente' || row.fecha < '2026-01-01') continue
    pendingCount += 1
    if (row.amountCents === null) {
      pendingUnknownCount += 1
    } else {
      safeInteger(row.amountCents, 'Importe pendiente')
      known += BigInt(row.amountCents)
      if (known > MAX_SAFE) throw new ActuacionValidationError('Total pendiente fuera del rango entero seguro')
    }
  }
  return { pendingCount, pendingKnownCents: Number(known), pendingUnknownCount }
}

/**
 * SHA-256 of canonical JSON-compatible source content, never of a filename/file hash.
 * Object key order is irrelevant; array order and exact scalar contents are significant.
 * Undefined, sparse arrays, nonfinite numbers, exotic objects and cycles are rejected.
 */
export function sourceFingerprint(source: unknown): string {
  const ancestors = new Set<object>()
  function canonical(value: unknown): string {
    if (value === null) return 'null'
    if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new ActuacionValidationError('Origen: número no finito')
      return JSON.stringify(value)
    }
    if (typeof value !== 'object') throw new ActuacionValidationError('Origen: contenido no compatible con JSON')
    if (ancestors.has(value)) throw new ActuacionValidationError('Origen: contenido circular')
    ancestors.add(value)
    try {
      if (Array.isArray(value)) {
        const entries: string[] = []
        for (let index = 0; index < value.length; index += 1) {
          if (!Object.prototype.hasOwnProperty.call(value, index)) throw new ActuacionValidationError('Origen: array incompleto')
          entries.push(canonical(value[index]))
        }
        return `[${entries.join(',')}]`
      }
      const prototype = Object.getPrototypeOf(value)
      if (prototype !== Object.prototype && prototype !== null) throw new ActuacionValidationError('Origen: se requiere un objeto simple')
      if (Object.getOwnPropertySymbols(value).length) throw new ActuacionValidationError('Origen: claves simbólicas no permitidas')
      const record = value as Record<string, unknown>
      return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`
    } finally {
      ancestors.delete(value)
    }
  }
  return createHash('sha256').update(canonical(source), 'utf8').digest('hex')
}
