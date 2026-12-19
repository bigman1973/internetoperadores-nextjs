import { createHash } from 'node:crypto'

/** PR25, 09/12: inspección pura del GET cerrado billed-lines-v1.
 * No red, BD, escritores, importación, recálculo ni inferencia de ingreso neto.
 * Sólo datos propios JSON; nunca ejecuta getters/toJSON ni publica payloads
 * desconocidos. Todos los registros y líneas se validan, sin muestras/cortes.
 */
export const ISP_BILLED_LINE_FIELDS = Object.freeze([
  'id', 'id_linea', 'id_contrato', 'contrato', 'codigo', 'cantidad', 'precio',
  'precio_producto', 'precio_unitario', 'descuento', 'total_descuento',
  'descuento_total', 'base', 'base_imponible', 'total', 'total_linea',
  'importe_remesar', 'iva', 'precio_costo',
] as const)
export const ISP_BILLED_HEADER_FIELDS = Object.freeze([
  'id', 'factura', 'fecha', 'base', 'base_imponible', 'base_imponible_operacion',
  'clienteid', 'clientcode', 'codigo_cliente', 'cod_cliente',
] as const)
export const ISP_BILLED_PROBE_LIMITS = Object.freeze({
  records: 100, linesPerInvoice: 1_000, fieldsPerObject: 256,
  lineFieldNames: 512, scalarCharacters: 100, descriptionCharacters: 1_000,
  outputBytes: 10 * 1024 * 1024,
})
export type IspBilledLinesErrorCode = 'BILLED_PAGE_INVALID' | 'BILLED_PAGE_TOO_LARGE'
  | 'BILLED_OBJECT_INVALID' | 'BILLED_ACCESSOR_NOT_ALLOWED' | 'BILLED_FIELDS_TOO_LARGE'
  | 'BILLED_LINES_INVALID' | 'BILLED_LINES_TOO_LARGE' | 'BILLED_FIELD_INVALID'
  | 'BILLED_DESCRIPTION_TOO_LARGE' | 'BILLED_OUTPUT_TOO_LARGE'
export class IspBilledLinesError extends Error {
  readonly code: IspBilledLinesErrorCode
  constructor(code: IspBilledLinesErrorCode) { super(code); this.name = 'IspBilledLinesError'; this.code = code }
  toJSON() { return { code: this.code } }
}
function fail(code: IspBilledLinesErrorCode): never { throw new IspBilledLinesError(code) }
function hash(value: string): string { return createHash('sha256').update(value).digest('hex') }
type Scalar = string | number | null
const lineFields = new Set<string>(ISP_BILLED_LINE_FIELDS)
const headerFields = new Set<string>(ISP_BILLED_HEADER_FIELDS)
const textFields = new Set(['description', 'descripcion'])
const idFields = new Set(['id', 'id_linea', 'id_contrato', 'contrato', 'codigo', 'clienteid', 'clientcode', 'codigo_cliente', 'cod_cliente'])
// PII en texto libre: no se devuelve siquiera parcialmente, sólo digest.
const PRIVATE_TEXT = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b[A-Z]{2}\s*\d{2}(?:[\s-]*[A-Z0-9]){11,30}\b|\b\d{8}\s*[-]?\s*[A-Z]\b|\b[XYZ]\s*\d{7}\s*[-]?\s*[A-Z]\b|\b[ABCDEFGHJNPQRSUVW]\s*[-]?\s*\d{7}\s*[-]?\s*[0-9A-J]\b|(?:\+\d{1,3}[\s.-]*)?(?:[6-9]\d{2}[\s.-]*\d{3}[\s.-]*\d{3})\b|\b(?:password|passwd|secret|token|bearer|authorization|credencial|iban|dni|nif|cif|correo|email|domicilio|direccion)\b/i
const PHONE_TEXT = /(?:\+|\b)\d(?:[\s().-]*\d){6,14}\b/
// Allowlist conservadora de vocabulario económico: texto no acreditado (incluidos
// nombres propios) queda hash-only. No intenta reconocer clientes por su nombre.
const ECONOMIC_WORDS = new Set(('internet fibra optica simetrica asimetrica banda ancha adsl ftth wifi wi fi router ont equipo equipos instalacion mantenimiento servicio servicios cuota mensual mensualidad mes periodo contrato tarifa descuento abono factura rectificativa regularizacion prorrata promocion consumo telefonia telefono movil fija fijo llamadas datos minutos gb mb kb mbps gbps television tv paquete bono linea lineas alquiler venta compra producto productos material materiales mano obra desplazamiento conexion reconexion alta baja coste costo precio iva base imponible total importe remesar enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre de del la el los las un una y en con sin por para al a hasta desde euros eur ud uds unidad unidades x plan premium basico standard plus neto bruto licencia licencias usuario usuarios individual buzon workspace google oficinas microsoft office panda acens zoom hosting dominio dominios centralita servidor virtual rds cloud backup streaming dacast'.split(' ')))
function economicText(value: string): boolean {
  const words = value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z]+/g) || []
  return words.length > 0 && words.every(word => ECONOMIC_WORDS.has(word))
}
function ownData(value: unknown): Record<string, PropertyDescriptor> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('BILLED_OBJECT_INVALID')
  const keys = Reflect.ownKeys(value)
  if (keys.length > ISP_BILLED_PROBE_LIMITS.fieldsPerObject) fail('BILLED_FIELDS_TOO_LARGE')
  if (keys.some(key => typeof key !== 'string')) fail('BILLED_OBJECT_INVALID')
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.values(descriptors).some(descriptor => !('value' in descriptor))) fail('BILLED_ACCESSOR_NOT_ALLOWED')
  return descriptors
}
function arrayValues(value: unknown, limit: number, page = false): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) fail(page ? 'BILLED_PAGE_INVALID' : 'BILLED_LINES_INVALID')
  if (value.length > limit) fail(page ? 'BILLED_PAGE_TOO_LARGE' : 'BILLED_LINES_TOO_LARGE')
  // Dense JSON arrays only, no custom own keys/symbols or accessors.
  const keys = Reflect.ownKeys(value)
  if (keys.length !== value.length + 1 || keys.some(key => typeof key !== 'string' || key !== 'length' && !/^(0|[1-9]\d*)$/.test(key))) fail(page ? 'BILLED_PAGE_INVALID' : 'BILLED_LINES_INVALID')
  const values: unknown[] = []
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
    if (!descriptor || !('value' in descriptor)) fail('BILLED_ACCESSOR_NOT_ALLOWED')
    values.push(descriptor.value)
  }
  return values
}
function scalar(field: string, value: unknown): Scalar {
  if (value === null || typeof value === 'number' && Number.isFinite(value)) return value as Scalar
  if (typeof value !== 'string' || value.length > ISP_BILLED_PROBE_LIMITS.scalarCharacters || /[<>\x00-\x1f\x7f]/.test(value)) fail('BILLED_FIELD_INVALID')
  // Preserve empty/zero, signs, decimal separators and leading zeroes literally.
  // Never multiply quantity, apply discounts or assume any price is net/unitary.
  if (value === '') return value
  if (field === 'fecha') {
    if (!/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?$/.test(value)) fail('BILLED_FIELD_INVALID')
  } else if (field === 'factura' || idFields.has(field)) {
    // Facturas reales F2602985964/21 y /22: el patrón telefónico no puede
    // reinterpretar una subcadena de esta gramática documental acreditada.
    const accreditedInvoice = field === 'factura' && /^F\d{6,16}\/\d{1,12}$/.test(value)
    if (!/^[A-Za-z0-9][A-Za-z0-9_.\/-]*$/.test(value)
      || !accreditedInvoice && !/^\d+$/.test(value) && PRIVATE_TEXT.test(value)) fail('BILLED_FIELD_INVALID')
  } else if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(value)) fail('BILLED_FIELD_INVALID')
  return value
}
function description(field: string, value: unknown, output: Record<string, Scalar>) {
  if (value === null) { output[field] = null; return }
  if (typeof value !== 'string') fail('BILLED_FIELD_INVALID')
  // El límite regula sólo el texto publicable. El transporte ya limita el RAW;
  // un texto largo se conserva íntegro como digest, nunca cortado ni expuesto.
  if (value.length > ISP_BILLED_PROBE_LIMITS.descriptionCharacters) { output[`${field}_hash`] = hash(value); return }
  if (value === '' || !PRIVATE_TEXT.test(value) && !PHONE_TEXT.test(value) && !/[<>\x00-\x1f\x7f]/.test(value) && economicText(value)) output[field] = value
  else output[`${field}_hash`] = hash(value)
}
function safeLineFieldName(key: string): string {
  return lineFields.has(key) || textFields.has(key) ? key : `key_sha256_${hash(key)}`
}
export type IspBilledInvoiceInspection = Readonly<{
  index: number; cabecera: Readonly<Record<string, Scalar>>;
  estadoLineasFacturas: 'ABSENT' | 'NULL' | 'EMPTY' | 'VALUE';
  lineasRecibidas: number | null; lineasDevueltas: number; truncado: false;
  lineas_facturas?: readonly Readonly<Record<string, Scalar>>[] | null;
  lineFields: readonly string[];
}>
/** Fallo atómico: una forma/accesor/límite inválido rechaza TODA la página.
 * ABSENT no crea lineas_facturas; NULL conserva null y EMPTY conserva [].
 * lineFields inspecciona todas las líneas y sólo revela nombres acreditados o
 * hashes de nombres desconocidos (incluidas posibles claves de vínculo contrato).
 */
export function projectBilledLineInspection(records: readonly Readonly<Record<string, unknown>>[]) {
  const rows = arrayValues(records, ISP_BILLED_PROBE_LIMITS.records, true)
  const allLineFields = new Set<string>()
  const billedInvoices: IspBilledInvoiceInspection[] = rows.map((row, index) => {
    const descriptors = ownData(row), cabecera: Record<string, Scalar> = {}
    for (const [field, descriptor] of Object.entries(descriptors)) {
      if (headerFields.has(field)) cabecera[field] = scalar(field, descriptor.value)
    }
    const source = descriptors.lineas_facturas
    const state = !source ? 'ABSENT' : source.value === null ? 'NULL'
      : Array.isArray(source.value) && source.value.length === 0 ? 'EMPTY' : 'VALUE'
    const names = new Set<string>()
    const lines = source && source.value !== null
      ? arrayValues(source.value, ISP_BILLED_PROBE_LIMITS.linesPerInvoice).map(value => {
        const fields = ownData(value), output: Record<string, Scalar> = {}
        for (const [field, descriptor] of Object.entries(fields)) {
          const safeName = safeLineFieldName(field)
          names.add(safeName); allLineFields.add(safeName)
          if (allLineFields.size > ISP_BILLED_PROBE_LIMITS.lineFieldNames) fail('BILLED_FIELDS_TOO_LARGE')
          if (lineFields.has(field)) output[field] = scalar(field, descriptor.value)
          else if (textFields.has(field)) description(field, descriptor.value, output)
          // Never inspect/serialize/hash unknown field VALUES, including containers.
        }
        return output
      }) : undefined
    return { index, cabecera, estadoLineasFacturas: state, lineasRecibidas: lines ? lines.length : null,
      lineasDevueltas: lines?.length ?? 0, truncado: false,
      ...(!source ? {} : source.value === null ? { lineas_facturas: null } : { lineas_facturas: lines! }),
      lineFields: [...names].sort() }
  })
  const output = { billedInvoices, lineFields: [...allLineFields].sort(), truncado: false as const,
    ausenciaDetalleAcreditada: false as const, semanticaImportes: 'LITERAL_NO_INFERIDA' as const }
  if (Buffer.byteLength(JSON.stringify(output), 'utf8') > ISP_BILLED_PROBE_LIMITS.outputBytes) fail('BILLED_OUTPUT_TOO_LARGE')
  return output
}
