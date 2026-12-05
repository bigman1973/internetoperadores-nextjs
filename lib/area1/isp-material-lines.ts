/** Adaptador puro del GET acreditado 05/12/2026: sólo lineas_facturas.
 * No selecciona filas ni acredita identidad/autorización: el lector cerrado debe
 * hacerlo ANTES de invocarlo. Sin red, BD, sesiones, sumas ni inferencias fiscales.
 */
export const ISP_MATERIAL_LINES_SCHEMA = 'isp-material-lines-20261205-v1' as const
export const ISP_MATERIAL_LINES_LIMITS = Object.freeze({
  maxLines: 1_000, maxDescriptionLength: 1_000, maxReferenceLength: 120,
  maxNumberLength: 64, maxDecimalLength: 20,
})
export type IspMaterialLinesDetailState = 'ABSENT' | 'NULL' | 'EMPTY' | 'PRESENT'
export type IspMaterialLine = Readonly<{
  description: string | null
  reference: string | null
  quantityText: string | null
  /** Copia de precio; el nombre no acredita su semántica neta/bruta/unitaria. */
  unitPriceText: string | null
  /** Copia literal: NO equivale a base de línea ni se reconcilia/suma. */
  importeRemesarText: string | null
  priceCostText: string | null
  priceCostBasis: 'UNKNOWN'
  source: 'ISP'
}>
export type IspMaterialLinesProjection = Readonly<{
  schema: typeof ISP_MATERIAL_LINES_SCHEMA
  header: Readonly<{ number: string; date: string; baseText: string }>
  detailState: IspMaterialLinesDetailState
  lines: readonly IspMaterialLine[]
  costStatus: 'PENDIENTE'
}>
export type IspMaterialLinesErrorCode = 'MATERIAL_LINES_ROW_INVALID' | 'MATERIAL_LINES_HEADER_INVALID'
  | 'MATERIAL_LINES_DETAIL_INVALID' | 'MATERIAL_LINES_LINE_INVALID' | 'MATERIAL_LINES_LIMIT_EXCEEDED'
export class IspMaterialLinesError extends Error {
  readonly code: IspMaterialLinesErrorCode
  constructor(code: IspMaterialLinesErrorCode) { super(code); this.name = 'IspMaterialLinesError'; this.code = code }
  toJSON() { return { code: this.code } }
}
function fail(code: IspMaterialLinesErrorCode): never { throw new IspMaterialLinesError(code) }
function plain(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
}
function own(row: Readonly<Record<string, unknown>>, field: string, code: IspMaterialLinesErrorCode): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(row, field)
  if (!descriptor) return undefined
  if (!('value' in descriptor)) fail(code)
  return descriptor.value
}
function text(value: unknown, max: number, code: IspMaterialLinesErrorCode): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string' || value.length > max || /[<>\x00-\x1f\x7f]/.test(value)) fail(code)
  return value // Nunca trim, normalización, truncamiento, String() ni Number().
}
function decimal(value: unknown, code: IspMaterialLinesErrorCode): string | null {
  const lexeme = text(value, ISP_MATERIAL_LINES_LIMITS.maxDecimalLength, code)
  if (lexeme !== null && !/^-?(?:0|[1-9]\d{0,11})(?:[.,]\d{1,6})?$/.test(lexeme)) fail(code)
  return lexeme
}
/** Exclusivamente para detectar conflicto de las dos bases de cabecera; no sale
 * normalización ni cálculo alguno de líneas/costes. Gramática ya validada. */
function baseUnits(lexeme: string): bigint {
  const [whole, fraction = ''] = lexeme.replace(/^-/, '').split(/[.,]/)
  const units = BigInt(whole) * BigInt(1_000_000) + BigInt(fraction.padEnd(6, '0'))
  return lexeme.startsWith('-') ? -units : units
}
function header(row: Readonly<Record<string, unknown>>): IspMaterialLinesProjection['header'] {
  const code = 'MATERIAL_LINES_HEADER_INVALID'
  const number = text(own(row, 'factura', code), ISP_MATERIAL_LINES_LIMITS.maxNumberLength, code)
  const date = text(own(row, 'fecha', code), 10, code)
  if (number === null || !/^INST26\/[1-9]\d{0,11}$/.test(number) || date === null || !/^2026-\d{2}-\d{2}$/.test(date)) fail(code)
  const parsedDate = new Date(`${date}T00:00:00Z`)
  if (!Number.isFinite(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 10) !== date) fail(code)
  const base = decimal(own(row, 'base_imponible', code), code)
  const operationBase = decimal(own(row, 'base_imponible_operacion', code), code)
  if (base === null && operationBase === null || base !== null && operationBase !== null && baseUnits(base) !== baseUnits(operationBase)) fail(code)
  return Object.freeze({ number, date, baseText: base ?? operationBase! })
}
function line(value: unknown): IspMaterialLine {
  const code = 'MATERIAL_LINES_LINE_INVALID'
  if (!plain(value)) fail(code)
  return Object.freeze({
    description: text(own(value, 'descripcion', code), ISP_MATERIAL_LINES_LIMITS.maxDescriptionLength, code),
    reference: text(own(value, 'codigo', code), ISP_MATERIAL_LINES_LIMITS.maxReferenceLength, code),
    quantityText: decimal(own(value, 'cantidad', code), code),
    unitPriceText: decimal(own(value, 'precio', code), code),
    importeRemesarText: decimal(own(value, 'importe_remesar', code), code),
    priceCostText: decimal(own(value, 'precio_costo', code), code),
    priceCostBasis: 'UNKNOWN', source: 'ISP',
  })
}
/** Contrato público estable. Sólo una fila, nunca envelopes/arrays de facturas ni
 * heurística de otros contenedores. Fallo atómico sin raw ni resultado parcial.
 * null/ausencia de campo de línea => null; nunca cero. Vacío decimal es inválido.
 * No usa parseMaterialLine/reconcileMaterialLines del inspector previo: aceptan
 * NUMBER/trim y concilian hipótesis de otros campos no acreditados por este GET.
 */
export function projectIspMaterialLines(row: unknown): IspMaterialLinesProjection {
  try {
    if (!plain(row)) fail('MATERIAL_LINES_ROW_INVALID')
    const safeHeader = header(row)
    const details = own(row, 'lineas_facturas', 'MATERIAL_LINES_DETAIL_INVALID')
    const lines: IspMaterialLine[] = []
    let detailState: IspMaterialLinesDetailState
    if (details === undefined) detailState = 'ABSENT'
    else if (details === null) detailState = 'NULL'
    else {
      if (!Array.isArray(details) || ![Array.prototype, null].includes(Object.getPrototypeOf(details))) fail('MATERIAL_LINES_DETAIL_INVALID')
      if (details.length > ISP_MATERIAL_LINES_LIMITS.maxLines) fail('MATERIAL_LINES_LIMIT_EXCEEDED')
      detailState = details.length === 0 ? 'EMPTY' : 'PRESENT'
      for (let index = 0; index < details.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(details, String(index))
        if (!descriptor || !('value' in descriptor)) fail('MATERIAL_LINES_LINE_INVALID')
        lines.push(line(descriptor.value))
      }
    }
    return Object.freeze({ schema: ISP_MATERIAL_LINES_SCHEMA, header: safeHeader,
      detailState, lines: Object.freeze(lines), costStatus: 'PENDIENTE' })
  } catch (error) {
    // Incluso errores de un objeto no JSON/proxy malicioso quedan saneados.
    if (error instanceof IspMaterialLinesError) throw error
    return fail('MATERIAL_LINES_ROW_INVALID')
  }
}
