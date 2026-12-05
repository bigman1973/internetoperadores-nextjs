import { createHash } from 'node:crypto'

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

/** Metadatos exclusivamente de forma, ANTES de safeHeader/selección de detalle.
 * Allowlist exacta y cerrada de NOMBRES, no de nuevos valores ni contenedores.
 * No reutilizar projectBookInspection: sus muestras/hashes de valores no son
 * parte de este diagnóstico. Un nombre desconocido también puede ser PII.
 */
const SHAPE_CLEAR_KEYS = new Set<string>([
  ...HEADER_FIELDS, ...DETAIL_CONTAINERS, ...ISP_MATERIAL_FIELDS,
  'cabecera', 'data', 'datos', 'records', 'resultados', 'results', 'resultado',
  'facturas_avanzadas', 'meta', 'pagination', 'paginacion',
])
const SHAPE_PRIVATE_KEY = /(?:password|passwd|secret|token|credencial|authorization|banco|iban|domicilio|email|correo|telefono|movil|nif|cif|cuenta|cliente|nombrecompleto|nombre_comercial|salario|coste_personal|observaciones|direccion|contacto)/i
export const ISP_MATERIAL_SHAPE_LIMITS = Object.freeze({
  maxDepth: 6, maxNodesPerRow: 2_000, maxKeysPerRow: 512, maxEntriesPerRow: 256,
  // Hasta 100 registros: 600 visitas y 512 claves garantizadas por registro.
  // No se elevan profundidad, catálogo ni límites individuales; nunca millones.
  maxNodesPerPage: 60_000, maxKeysPerPage: 51_200, maxEntriesPerPage: 4_096,
})
export type MaterialShapeType = 'NULL' | 'STRING' | 'NUMBER' | 'BOOLEAN' | 'ARRAY' | 'OBJECT' | 'ACCESSOR' | 'NON_JSON'
export type MaterialOwnShapeType = 'ABSENT' | MaterialShapeType
export type MaterialShapeEntry = Readonly<{ ruta: readonly string[]; tipo: MaterialShapeType }>
type ShapeBudget = { nodes: number; keys: number; entries: number }
type ShapeLimit = 'NODE_BUDGET' | 'KEY_BUDGET' | 'CATALOG_BUDGET' | 'PAGE_NODE_BUDGET' | 'PAGE_KEY_BUDGET'
  | 'PAGE_CATALOG_BUDGET' | 'PAGE_NODE_RESERVATION' | 'PAGE_KEY_RESERVATION' | 'PAGE_CATALOG_RESERVATION'
  | 'DEPTH_LIMIT' | 'SENSITIVE_BRANCH' | 'ACCESSOR' | 'NON_JSON' | 'CYCLE'
function shapeType(value: unknown): MaterialShapeType {
  if (value === null) return 'NULL'
  if (Array.isArray(value)) return 'ARRAY'
  if (typeof value === 'string') return 'STRING'
  if (typeof value === 'number' && Number.isFinite(value)) return 'NUMBER'
  if (typeof value === 'boolean') return 'BOOLEAN'
  return plain(value) ? 'OBJECT' : 'NON_JSON'
}
function ownShapeType(row: Readonly<Record<string, unknown>>, field: string): MaterialOwnShapeType {
  const descriptor = Object.getOwnPropertyDescriptor(row, field)
  return !descriptor ? 'ABSENT' : 'value' in descriptor ? shapeType(descriptor.value) : 'ACCESSOR'
}
function shapeKey(key: string): string {
  return SHAPE_CLEAR_KEYS.has(key) ? key : `key_sha256_${createHash('sha256').update(key).digest('hex')}`
}
function privateShapeKey(key: string): boolean {
  // Claves con texto libre/PII o sintaxis no acreditada: sólo hash+tipo, sin hijos.
  // Las claves numéricas de mapas se hashean también, nunca son índices de ruta.
  return !SHAPE_CLEAR_KEYS.has(key) && (SHAPE_PRIVATE_KEY.test(key) || !/^(?:[a-zA-Z_][a-zA-Z0-9_]{0,79}|[0-9]{1,80})$/.test(key))
}
function newShapeBudget(): ShapeBudget { return { nodes: 0, keys: 0, entries: 0 } }
const SHAPE_MATERIAL_KEYS = new Set<string>(ISP_MATERIAL_FIELDS)
const SHAPE_PAGE_BUDGET: Readonly<ShapeBudget> = Object.freeze({
  nodes: ISP_MATERIAL_SHAPE_LIMITS.maxNodesPerPage,
  keys: ISP_MATERIAL_SHAPE_LIMITS.maxKeysPerPage,
  entries: ISP_MATERIAL_SHAPE_LIMITS.maxEntriesPerPage,
})
function catalogMaterialShape(value: unknown, page: ShapeBudget, reserved: Readonly<ShapeBudget> = newShapeBudget()) {
  const used = newShapeBudget(), reasons = new Set<ShapeLimit>()
  const catalog = new Map<string, MaterialShapeEntry>(), ancestors = new WeakSet<object>()
  const limits = ISP_MATERIAL_SHAPE_LIMITS
  const available: ShapeBudget = {
    nodes: SHAPE_PAGE_BUDGET.nodes - page.nodes - reserved.nodes,
    keys: SHAPE_PAGE_BUDGET.keys - page.keys - reserved.keys,
    entries: SHAPE_PAGE_BUDGET.entries - page.entries - reserved.entries,
  }
  const assigned: ShapeBudget = {
    nodes: Math.min(limits.maxNodesPerRow, available.nodes),
    keys: Math.min(limits.maxKeysPerRow, available.keys),
    entries: Math.min(limits.maxEntriesPerRow, available.entries),
  }
  let omittedScalarLeaves = 0
  function take(kind: keyof ShapeBudget, rowLimit: number, rowReason: ShapeLimit,
    pageReason: ShapeLimit, reservationReason: ShapeLimit): boolean {
    if (used[kind] >= rowLimit) { reasons.add(rowReason); return false }
    if (page[kind] >= SHAPE_PAGE_BUDGET[kind]) { reasons.add(pageReason); return false }
    if (used[kind] >= assigned[kind]) { reasons.add(reservationReason); return false }
    used[kind]++; page[kind]++
    return true
  }
  // Cada elemento se visita, aunque su ruta/tipo ya exista. No muestra de cinco
  // elementos: si no se llega al final, el presupuesto deja INCOMPLETE explícito.
  // Omitir una hoja escalar irrelevante del catálogo NO ahorra su visita/clave.
  function visit(node: unknown, ruta: readonly string[], depth: number, hidden = false, accessor = false, materialField = false): boolean {
    if (!take('nodes', limits.maxNodesPerRow, 'NODE_BUDGET', 'PAGE_NODE_BUDGET', 'PAGE_NODE_RESERVATION')) return false
    const tipo = accessor ? 'ACCESSOR' : shapeType(node)
    if (ruta.length === 0 || tipo === 'ARRAY' || tipo === 'OBJECT' || materialField) {
      const identity = JSON.stringify([ruta, tipo]) // Sólo ruta sanitizada+tipo, nunca valores.
      if (!catalog.has(identity)) {
        if (!take('entries', limits.maxEntriesPerRow, 'CATALOG_BUDGET', 'PAGE_CATALOG_BUDGET', 'PAGE_CATALOG_RESERVATION')) return false
        catalog.set(identity, { ruta, tipo })
      }
    } else if (tipo !== 'ACCESSOR' && tipo !== 'NON_JSON') {
      omittedScalarLeaves++ // Exclusión deliberada, no un truncamiento de visita.
    }
    if (tipo === 'ACCESSOR' || tipo === 'NON_JSON') { reasons.add(tipo); return true }
    if (tipo !== 'ARRAY' && tipo !== 'OBJECT') return true
    if (hidden) { reasons.add('SENSITIVE_BRANCH'); return true }
    if (ancestors.has(node as object)) { reasons.add('CYCLE'); return true }
    if (depth >= limits.maxDepth) { reasons.add('DEPTH_LIMIT'); return true }
    ancestors.add(node as object)
    try {
      if (Array.isArray(node)) {
        for (let index = 0; index < node.length; index++) {
          const descriptor = Object.getOwnPropertyDescriptor(node, String(index))
          if (!visit(descriptor && 'value' in descriptor ? descriptor.value : undefined,
            [...ruta, '[]'], depth + 1, false, !!descriptor && !('value' in descriptor))) return false
        }
      } else {
        // Enumera nombres propios, sin Object.entries/Object.values ni getters.
        for (const key in node as Readonly<Record<string, unknown>>) {
          const descriptor = Object.getOwnPropertyDescriptor(node, key)
          if (!descriptor?.enumerable) continue
          if (!take('keys', limits.maxKeysPerRow, 'KEY_BUDGET', 'PAGE_KEY_BUDGET', 'PAGE_KEY_RESERVATION')) return false
          if (!visit('value' in descriptor ? descriptor.value : undefined, [...ruta, shapeKey(key)],
            depth + 1, privateShapeKey(key), !('value' in descriptor), SHAPE_MATERIAL_KEYS.has(key))) return false
        }
      }
    } finally { ancestors.delete(node as object) }
    return true
  }
  visit(value, [], 0)
  return {
    tipoRaiz: shapeType(value), catalogo: [...catalog.values()],
    completo: reasons.size === 0, estado: reasons.size === 0 ? 'COMPLETE_TYPES_ONLY' as const : 'INCOMPLETE' as const,
    cobertura: { presupuestoAsignado: assigned, consumido: used, hojasEscalaresNoMaterialOmitidas: omittedScalarLeaves },
    motivosIncompleto: [...reasons], ausenciaDetalleAcreditada: false as const,
  }
}
/** Helper puro para cualquier raíz sintética. No acepta nuevas raíces HTTP ni
 * parsea strings como JSON; ARRAY/OBJECT describen sólo el valor inspeccionado.
 */
export function inspectMaterialShape(value: unknown) {
  return catalogMaterialShape(value, newShapeBudget())
}
function projectMaterialShapes(records: readonly Readonly<Record<string, unknown>>[]) {
  const page = newShapeBudget()
  const reservePerRow: ShapeBudget = {
    nodes: records.length ? Math.min(ISP_MATERIAL_SHAPE_LIMITS.maxNodesPerRow, Math.floor(SHAPE_PAGE_BUDGET.nodes / records.length)) : 0,
    keys: records.length ? Math.min(ISP_MATERIAL_SHAPE_LIMITS.maxKeysPerRow, Math.floor(SHAPE_PAGE_BUDGET.keys / records.length)) : 0,
    entries: records.length ? Math.min(ISP_MATERIAL_SHAPE_LIMITS.maxEntriesPerRow, Math.floor(SHAPE_PAGE_BUDGET.entries / records.length)) : 0,
  }
  // Una fila temprana no puede consumir la reserva mínima de las posteriores.
  // Se reutiliza sólo el presupuesto que dejaron sin usar filas ya visitadas.
  const filas = records.map((row, index) => ({
    index,
    planos: Object.fromEntries(ISP_MATERIAL_FIELDS.map(field => [field, ownShapeType(row, field)])) as Record<IspMaterialField, MaterialOwnShapeType>,
    contenedores: Object.fromEntries(DETAIL_CONTAINERS.map(field => [field, ownShapeType(row, field)])),
    ...catalogMaterialShape(row, page, {
      nodes: reservePerRow.nodes * (records.length - index - 1),
      keys: reservePerRow.keys * (records.length - index - 1),
      entries: reservePerRow.entries * (records.length - index - 1),
    }),
  }))
  return {
    version: 'MATERIAL_SHAPE_V2', soloDiagnostico: true, sinValores: true,
    criterioCatalogo: 'RAIZ_RUTAS_ARRAY_OBJECT_Y_SIETE_CAMPOS_MATERIAL',
    alcance: 'FILAS_ORIGINALES_ANTES_PROYECCION_NO_ENVELOPE_HTTP',
    raizInspeccionada: 'ARRAY_DE_REGISTROS_EXTRAIDOS', limites: ISP_MATERIAL_SHAPE_LIMITS,
    coberturaPagina: {
      registros: filas.length, registrosCompletos: filas.filter(row => row.completo).length,
      registrosIncompletos: filas.filter(row => !row.completo).length,
      reservaMinimaPorRegistro: reservePerRow, consumido: page,
      motivosIncompleto: [...new Set(filas.flatMap(row => row.motivosIncompleto))],
    },
    completo: filas.every(row => row.completo), ausenciaDetalleAcreditada: false,
    interpretacionABSENT: 'SIN_CONTENEDOR_RECONOCIDO_NO_ACREDITA_AUSENCIA_UPSTREAM', filas,
  }
}

/** 05/12 14:45: diagnóstico por objetivo, sin proyección de valores ni hashes de
 * contenido. La clasificación escalar no consume el presupuesto estructural.
 * Transporte previo obligatorio <=10 MiB; estos límites acotan además CPU/salida.
 * No reemplaza V2 ni cambia el parser monetario/proyección de negocio de abajo.
 */
export const ISP_MATERIAL_SCAN_LIMITS = Object.freeze({ maxDepth: 6, maxStructures: 2_000,
  maxEntries: 256, maxClassifications: 1_048_576, maxScanMs: 250, maxOutputBytes: 256 * 1024 })
export function inspectMaterialTargetShape(value: unknown,
  options: Readonly<{ maxClassifications?: number; maxScanMs?: number }> = {}) {
  const limits = ISP_MATERIAL_SCAN_LIMITS
  const maxWork = options.maxClassifications ?? limits.maxClassifications
  const maxMs = options.maxScanMs ?? limits.maxScanMs
  if (!Number.isSafeInteger(maxWork) || maxWork < 1 || maxWork > limits.maxClassifications
    || !Number.isSafeInteger(maxMs) || maxMs < 1 || maxMs > limits.maxScanMs
    || Object.keys(options).some(key => !['maxClassifications', 'maxScanMs'].includes(key))) throw Error('MATERIAL_SCAN_OPTIONS')
  const started = Date.now(), reasons = new Set<string>(), ancestors = new WeakSet<object>()
  const catalog = new Map<string, MaterialShapeEntry>()
  const counts = { clasificaciones: 0, propiedadesClasificadas: 0, elementosClasificados: 0,
    hojasEscalaresClasificadas: 0, hojasEscalaresNoMaterialOmitidas: 0, estructurasExpandidas: 0 }
  let classificationComplete = true, catalogComplete = true
  function cut(reason: string) { reasons.add(reason); classificationComplete = false; catalogComplete = false }
  function visit(node: unknown, ruta: readonly string[], depth: number, key?: string, accessor = false, origin?: 'property' | 'element'): boolean {
    if (counts.clasificaciones >= maxWork || Date.now() - started >= maxMs) { cut('SCAN_LIMIT'); return false }
    counts.clasificaciones++
    if (origin === 'property') counts.propiedadesClasificadas++
    if (origin === 'element') counts.elementosClasificados++
    const type = accessor ? 'ACCESSOR' : shapeType(node)
    const container = type === 'ARRAY' || type === 'OBJECT'
    const material = key !== undefined && SHAPE_MATERIAL_KEYS.has(key)
    if (!container && type !== 'ACCESSOR' && type !== 'NON_JSON') counts.hojasEscalaresClasificadas++
    if (depth === 0 || container || material) {
      const identity = JSON.stringify([ruta, type])
      if (!catalog.has(identity)) {
        if (catalog.size >= limits.maxEntries) { reasons.add('CATALOG_BUDGET'); catalogComplete = false }
        else catalog.set(identity, { ruta, tipo: type })
      }
    } else if (!container && type !== 'ACCESSOR' && type !== 'NON_JSON') counts.hojasEscalaresNoMaterialOmitidas++
    if (type === 'ACCESSOR' || type === 'NON_JSON') { cut(type); return true }
    // STRING siempre hoja: nunca índices UTF-16, JSON.parse, getters ni toJSON.
    if (!container) return true
    if (key !== undefined && privateShapeKey(key)) { cut('SENSITIVE_BRANCH'); return true }
    if (ancestors.has(node as object)) { cut('CYCLE'); return true }
    if (depth >= limits.maxDepth) { cut('DEPTH_LIMIT'); return true }
    if (counts.estructurasExpandidas >= limits.maxStructures) { cut('STRUCTURE_BUDGET'); return true }
    counts.estructurasExpandidas++
    ancestors.add(node as object)
    try {
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          const descriptor = Object.getOwnPropertyDescriptor(node, String(i))
          if (!visit(descriptor && 'value' in descriptor ? descriptor.value : undefined, [...ruta, '[]'], depth + 1,
            undefined, !!descriptor && !('value' in descriptor), 'element')) return false
        }
      } else {
        for (const name in node as Readonly<Record<string, unknown>>) {
          const descriptor = Object.getOwnPropertyDescriptor(node, name)
          if (!descriptor?.enumerable) continue
          const child = 'value' in descriptor ? descriptor.value : undefined
          const childType = 'value' in descriptor ? shapeType(child) : 'ACCESSOR'
          // No crea rutas ni hashes para hojas escalares ajenas al material.
          const needsPath = childType === 'OBJECT' || childType === 'ARRAY' || SHAPE_MATERIAL_KEYS.has(name)
          if (!visit(child, needsPath ? [...ruta, shapeKey(name)] : ruta, depth + 1, name, !('value' in descriptor), 'property')) return false
        }
      }
    } finally { ancestors.delete(node as object) }
    return true
  }
  visit(value, [], 0)
  const row = plain(value) ? value : {}
  const output = { version: 'MATERIAL_TARGET_SHAPE_V1', soloDiagnostico: true, sinValores: true,
    tipoRaiz: shapeType(value), limites: limits,
    planos: Object.fromEntries(ISP_MATERIAL_FIELDS.map(field => [field, ownShapeType(row, field)])),
    contenedores: Object.fromEntries(DETAIL_CONTAINERS.map(field => [field, ownShapeType(row, field)])),
    clasificacionCompleta: classificationComplete, catalogoCompleto: catalogComplete,
    completo: classificationComplete && catalogComplete, motivosIncompleto: [...reasons],
    cobertura: counts, catalogo: [...catalog.values()], ausenciaDetalleAcreditada: false,
    costeCeroInferido: false, parserAdaptado: false }
  if (Buffer.byteLength(JSON.stringify(output), 'utf8') > limits.maxOutputBytes) {
    return { ...output, completo: false, catalogoCompleto: false,
      motivosIncompleto: [...new Set([...reasons, 'OUTPUT_LIMIT'])], catalogo: [] }
  }
  return output
}

/** Comparación interna con identidad previamente acreditada (número/fecha/base).
 * Nunca retorna el digest ni los valores. Usa el mismo decimal estricto existente.
 * No es prueba criptográfica de autorización: el manifiesto cerrado la precede.
 */
export function materialTargetIdentityMatches(row: Readonly<Record<string, unknown>>, numero: string, expectedDigest: string): boolean {
  const number = ownValue(row, 'factura'), date = ownValue(row, 'fecha')
  if (number.value !== numero || typeof date.value !== 'string' || !/^2026-\d{2}-\d{2}$/.test(date.value)) return false
  const parsedDate = new Date(`${date.value}T00:00:00Z`)
  if (!Number.isFinite(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 10) !== date.value) return false
  const base = headerNumber(row, ['base_imponible', 'base_imponible_operacion', 'base'])
  if (base.state !== 'value') return false
  return createHash('sha256').update(JSON.stringify([numero, date.value, String(base.number)])).digest('hex') === expectedDigest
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
 * shapes es diagnóstico independiente SIN valores ni adaptación de formatos.
 */
export function projectMaterialBookInspection(records: readonly Readonly<Record<string, unknown>>[]) {
  if (records.length > 100) throw Error('MATERIAL_PAGE_TOO_LARGE')
  const shapes = projectMaterialShapes(records)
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
    shapes,
  }
}
