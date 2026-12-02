import { createHash, randomUUID } from 'node:crypto'
import type {
  ActuacionDraft,
  ActuacionRate,
  ActuacionRow,
  ActuacionesData,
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
const TYPES: readonly ActuacionType[] = ['presencial', 'remoto', 'desplazamiento', 'gasto']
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
>
export interface ActuacionAmount {
  amountCents: number | null
  pendingReasons: string[]
}

/** Round once, half up, on the exact combined total (denominator lcm(60, 100)). */
export function calcAmount(row: ActuacionAmountFields): ActuacionAmount {
  if (!row || typeof row !== 'object' || !TYPES.includes(row.tipo)) throw new ActuacionValidationError('Tipo de actuación inválido')
  if (row.minutos !== null) safeInteger(row.minutos, 'Minutos', ACTUACION_LIMITS.maxMinutes)
  safeInteger(row.kmHundredths, 'Kilómetros', ACTUACION_LIMITS.maxKmHundredths)
  safeInteger(row.gastoCents, 'Gasto', ACTUACION_LIMITS.maxExpenseCents)
  safeInteger(row.hourRateCents, 'Tarifa por hora aplicada')
  validateRate(row.rate)

  if (row.tipo === 'gasto') {
    if ((row.minutos !== null && row.minutos !== 0) || row.kmHundredths !== 0) {
      throw new ActuacionValidationError('Gasto: no admite horas ni kilómetros; no se pueden ignorar importes ocultos')
    }
    return { amountCents: row.gastoCents, pendingReasons: [] }
  }

  let includeHours = row.tipo === 'presencial' || row.tipo === 'remoto'
  let includeFixed = false
  if (row.tipo === 'desplazamiento') {
    if (row.rate.travelMode === 'pendiente') {
      return { amountCents: null, pendingReasons: ['Modo de desplazamiento pendiente'] }
    }
    includeHours = row.rate.travelMode === 'horas_km' || row.rate.travelMode === 'fijo_horas_km'
    includeFixed = row.rate.travelMode === 'fijo_km' || row.rate.travelMode === 'fijo_horas_km'
  }
  if (includeHours && row.minutos === null) {
    return { amountCents: null, pendingReasons: ['Horas pendientes'] }
  }

  let numerator = BigInt(row.gastoCents) * DENOMINATOR
  numerator += BigInt(row.kmHundredths) * BigInt(row.rate.kmCents) * BigInt(3)
  if (includeHours) numerator += BigInt(row.minutos!) * BigInt(row.hourRateCents) * BigInt(5)
  if (includeFixed) numerator += BigInt(row.rate.fixedCents) * DENOMINATOR
  const rounded = (numerator + DENOMINATOR / TWO) / DENOMINATOR
  if (rounded > MAX_SAFE) throw new ActuacionValidationError('Importe: total fuera del rango entero seguro')
  return { amountCents: Number(rounded), pendingReasons: [] }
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

  const fields: ActuacionAmountFields = {
    tipo: draft.tipo,
    minutos: parseMinutes(draft.horas),
    kmHundredths: parseDecimalCents(draft.km, 'Kilómetros'),
    gastoCents: parseDecimalCents(draft.gasto, 'Gasto'),
    hourRateCents,
    rate: frozenRate,
  }
  const amount = calcAmount(fields)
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
    estado: 'pendiente',
    albaranId: previous?.albaranId ?? null,
    albaranNumero: previous?.albaranNumero ?? null,
    facturaNumero: previous?.facturaNumero ?? null,
    observaciones: text(draft.observaciones, 'Observaciones', ACTUACION_LIMITS.observationsLength),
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
    if (row.estado !== 'pendiente') continue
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
