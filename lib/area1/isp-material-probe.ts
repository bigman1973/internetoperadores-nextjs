/** Inspector puro del preset RO material-v1 (05/12/2026).
 * No red, BD, sesiones, escritores ni interpretación de costes de personal.
 * La documentación p.106 describe precio_producto SIN IVA y total_linea CON IVA
 * en escritura: es una hipótesis documental a contrastar en el GET, no prueba
 * de su semántica real ni de si precio_costo es unitario o de línea.
 */
export const ISP_MATERIAL_FIELDS = Object.freeze([
  'product_name', 'id_articulo', 'cantidad', 'precio_producto', 'total_linea', 'precio_costo', 'iva',
] as const)
export type IspMaterialField = typeof ISP_MATERIAL_FIELDS[number]
export type MaterialFieldState = 'ABSENT' | 'null' | 'EMPTY' | 'DECLARED_ZERO' | 'value'
export type ParsedMaterialField = Readonly<{
  state: MaterialFieldState; valid: boolean; value?: string | number | null;
}>
const DETAIL_CONTAINERS = Object.freeze(['detalle', 'detalles', 'detalles_pedido', 'lineas', 'items', 'articulos', 'productos', 'servicios'])
const HEADER_FIELDS = Object.freeze([
  'factura', 'fecha', 'fecha_factura', 'serie', 'serie_factura', 'serie_facturacion',
  'numero_documento', 'numero_operacion', 'tipo_documento', 'base', 'base_imponible',
  'base_imponible_operacion', 'iva_operacion', 'total_impuesto', 'total',
  'total_descuento', 'total_retencion', 'moneda_facturacion',
])
const MAX_LINES = 10_000
const ZERO = BigInt(0)
const SCALE = BigInt(1_000_000)
function plain(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
}
function ownValue(row: Readonly<Record<string, unknown>>, field: string): { present: boolean; value?: unknown } {
  const descriptor = Object.getOwnPropertyDescriptor(row, field)
  // No getters ni propiedades heredadas: sólo datos JSON propios.
  return descriptor ? { present: true, value: 'value' in descriptor ? descriptor.value : undefined } : { present: false }
}
/** Decimal estricto, sin separadores de miles ni exponenciales; hasta 6 decimales.
 * El resultado de cálculo es entero de millonésimas, nunca float monetario.
 * Un formato no acreditado no se normaliza por conjetura ni se convierte a cero.
 */
function decimal(value: unknown): bigint | null {
  if (typeof value !== 'number' && typeof value !== 'string' || typeof value === 'number' && !Number.isFinite(value)) return null
  const text = String(value).trim()
  if (!/^-?(?:0|[1-9]\d{0,11})(?:[.,]\d{1,6})?$/.test(text)) return null
  const [integer, fraction = ''] = text.replace(',', '.').replace(/^-/, '').split('.')
  const magnitude = BigInt(integer) * SCALE + BigInt(fraction.padEnd(6, '0'))
  return text.startsWith('-') ? -magnitude : magnitude
}
function amount(value: bigint): string {
  const magnitude = value < ZERO ? -value : value
  const fraction = (magnitude % SCALE).toString().padStart(6, '0').replace(/0+$/, '').padEnd(2, '0')
  return `${value < ZERO ? '-' : ''}${magnitude / SCALE}.${fraction}`
}
/** Cinco estados distintos: ausencia y vacío NO equivalen a coste cero declarado.
 * Nunca devuelve objetos, contenido inválido ni el valor de un getter.
 */
export function parseMaterialField(row: Readonly<Record<string, unknown>>, field: IspMaterialField): ParsedMaterialField {
  const source = ownValue(row, field)
  if (!source.present) return { state: 'ABSENT', valid: false }
  if (source.value === null) return { state: 'null', valid: false, value: null }
  const value = source.value
  if (typeof value === 'string' && value.trim() === '') return { state: 'EMPTY', valid: false, value: '' }
  if (typeof value !== 'string' && typeof value !== 'number'
    || typeof value === 'number' && !Number.isFinite(value)
    || typeof value === 'string' && (value.length > (field === 'product_name' ? 500 : 100) || /[<>\x00-\x1f\x7f]/.test(value))) {
    return { state: 'value', valid: false }
  }
  const numeric = decimal(value)
  const textual = field === 'product_name' || field === 'id_articulo'
  // Los textos no numéricos de campos monetarios no salen como datos arbitrarios.
  if (!textual && numeric === null) return { state: 'value', valid: false }
  return { state: numeric === ZERO ? 'DECLARED_ZERO' : 'value', valid: true, value }
}
export function parseMaterialLine(value: unknown, index = 0) {
  const validRow = plain(value)
  const row = validRow ? value : {}
  return { index, validRow, campos: Object.fromEntries(ISP_MATERIAL_FIELDS.map(field => [field, parseMaterialField(row, field)])) as Record<IspMaterialField, ParsedMaterialField> }
}
type ParsedLine = ReturnType<typeof parseMaterialLine>
function sumLines(lines: readonly ParsedLine[], field: 'precio_producto' | 'total_linea'): bigint | null {
  if (lines.length === 0) return null
  let total = ZERO
  for (const line of lines) {
    const value = line.campos[field]
    const parsed = value.valid ? decimal(value.value) : null
    if (!line.validRow || parsed === null) return null
    total += parsed
  }
  return total
}
function headerNumber(row: Readonly<Record<string, unknown>>, fields: readonly string[]) {
  const values = fields.map(field => ({ field, ...ownValue(row, field) })).filter(v => v.present)
  if (values.length === 0) return { state: 'ABSENT' as const, number: null, fields: [] as string[] }
  const numbers = values.map(v => decimal(v.value))
  if (numbers.some(n => n === null)) return { state: 'INVALID' as const, number: null, fields: values.map(v => v.field) }
  if (numbers.some(n => n !== numbers[0])) return { state: 'CONFLICT' as const, number: null, fields: values.map(v => v.field) }
  return { state: 'value' as const, number: numbers[0]!, fields: values.map(v => v.field) }
}
function compare(total: bigint | null, header: ReturnType<typeof headerNumber>) {
  return {
    estado: total === null ? 'INCOMPLETE_LINES' : header.number === null ? `HEADER_${header.state}` : total === header.number ? 'MATCH' : 'MISMATCH',
    sumaLineas: total === null ? null : amount(total),
    cabecera: header.number === null ? null : amount(header.number),
    diferencia: total === null || header.number === null ? null : amount(total - header.number),
    camposCabecera: header.fields,
  }
}
/** No multiplica precio_producto ni precio_costo por cantidad. Mantiene signos,
 * fracciones de céntimo, descuentos/retenciones declarados y diferencias visibles.
 * Un MATCH documental no convierte el coste declarado en coste real acreditado.
 */
export function reconcileMaterialLines(row: Readonly<Record<string, unknown>>, lines: readonly ParsedLine[]) {
  const base = sumLines(lines, 'precio_producto'), total = sumLines(lines, 'total_linea')
  return {
    semantica: 'HIPOTESIS_DOCUMENTAL_P106_PENDIENTE_CONTRASTE_GET',
    base: compare(base, headerNumber(row, ['base_imponible', 'base_imponible_operacion', 'base'])),
    total: compare(total, headerNumber(row, ['total'])),
    ivaImplicito: compare(base === null || total === null ? null : total - base, headerNumber(row, ['iva_operacion', 'total_impuesto'])),
    multiplicadoPorCantidad: false,
    semanticaPrecioCosto: 'NO_ACREDITADA_UNITARIO_O_LINEA',
    costeCeroNoAcreditaCosteReal: true,
    descuentosYRetenciones: 'NO_INFERIDOS_NI_APLICADOS',
  }
}
function safeHeader(row: Readonly<Record<string, unknown>>) {
  const output: Record<string, unknown> = {}
  for (const field of HEADER_FIELDS) {
    const source = ownValue(row, field), value = source.value
    if (source.present && (value === null || typeof value === 'number' && Number.isFinite(value)
      || typeof value === 'string' && value.length <= 100 && !/[<>\x00-\x1f\x7f]/.test(value))) output[field] = value
  }
  return output
}
/** Proyección de página completa, no muestra de cinco líneas. Solamente siete
 * campos de línea y cabeceras de identidad/cuadre: ni contactos, hashes de
 * clientes, bancos, salarios, observaciones ni valores de campos desconocidos.
 * Contenedor desconocido/ambiguo no se acredita como ausencia de líneas.
 */
export function projectMaterialBookInspection(records: readonly Readonly<Record<string, unknown>>[]) {
  if (records.length > 100) throw Error('MATERIAL_PAGE_TOO_LARGE')
  const material = records.map((row, index) => {
    const sources = DETAIL_CONTAINERS.map(field => ({ field, ...ownValue(row, field) })).filter(v => v.present)
    const source = sources.length === 1 ? sources[0] : undefined
    const state = sources.length > 1 ? 'AMBIGUOUS' : !source ? 'ABSENT' : source.value === null ? 'null'
      : !Array.isArray(source.value) ? 'UNSUPPORTED_SHAPE' : source.value.length === 0 ? 'EMPTY' : 'value'
    const values: unknown[] = state === 'value' && Array.isArray(source?.value) ? source.value : []
    if (values.length > MAX_LINES) throw Error('MATERIAL_DETAILS_TOO_LARGE')
    const lines = values.map((value, lineIndex) => parseMaterialLine(value, lineIndex))
    return { index, contenedores: sources.map(s => s.field), estadoDetalle: state, lineasRecibidas: Array.isArray(source?.value) ? source.value.length : null,
      lineasDevueltas: lines.length, truncado: false, lineas: lines, conciliacion: reconcileMaterialLines(row, lines) }
  })
  return {
    registros: records.map(safeHeader),
    campos: [...new Set(records.flatMap(row => [...HEADER_FIELDS, ...DETAIL_CONTAINERS].filter(field => ownValue(row, field).present)))],
    estructuras: material.map(doc => ({ index: doc.index, fields: doc.contenedores.map(campo => ({ campo, estado: doc.estadoDetalle })) })),
    material,
  }
}
