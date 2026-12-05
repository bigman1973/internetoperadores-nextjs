import { createHash } from 'node:crypto'
import { ISP_MATERIAL_FIELDS } from './isp-material-probe'

/** Diagnóstico de forma separado del extractor. Sólo nombres/tipos/conteos;
 * nunca eval, DOM, XML entities, unserialize, valores, hashes de contenido o BD. */
export const ISP_MATERIAL_DISCOVERY_LIMITS = Object.freeze({ maxDepth: 6, maxNodes: 25_000,
  maxFields: 4_096, maxCandidates: 32, maxStringBytes: 256 * 1024,
  maxTotalStringBytes: 1024 * 1024, maxMs: 250, maxOutputBytes: 512 * 1024 })
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/
// Se excluyen NOMBRES sensibles también cuando no se publican sus valores.
// product_name es un campo técnico de línea, no el nombre de una persona.
const PRIVATE = /(?:password|passwd|pwd|secret|token|credential|credencial|authorization|cookie|session|sesion|api_?key|private_?key|access_?key|banc|bank|iban|bic|swift|cuenta|account|domicil|email|e_mail|correo|mail|telef|phone|movil|mobile|fax|nif|cif|dni|nie|vat_?id|tax_?id|cliente|customer|contact|direccion|address|postal|zip|nombre|surname|lastname|firstname|full_?name|razon_?social|persona|salario|salary|observacion|nota|comment|ip_?address|password_app)/i
const MATERIAL = new Set<string>(ISP_MATERIAL_FIELDS)
const NOT_NAMES = new Set(['__proto__', 'constructor', 'prototype'])
const DOMAIN_NAMES = new Set(['productname', 'nombrearticulo', 'nombreproducto', 'nombreservicio', 'notacredito', 'bonificacion'])
export function materialDiscoveryName(key: string): string | null {
  // Evita falsos positivos como boNIFicación o nombre_articulo, sin permitir
  // prefijos arbitrarios ni excepciones para credenciales/PII adjuntas.
  if (IDENTIFIER.test(key) && DOMAIN_NAMES.has(key.replace(/_/g, '').toLowerCase())) return key
  if (PRIVATE.test(key) || NOT_NAMES.has(key) || /^(?:name|user_?name|login|username|nombre|apellidos?)$/i.test(key)) return null
  return IDENTIFIER.test(key) ? key : `key_sha256_${createHash('sha256').update(key).digest('hex')}`
}
function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
}
function kind(value: unknown): string {
  return value === null ? 'NULL' : Array.isArray(value) ? 'ARRAY' : typeof value === 'string' ? 'STRING'
    : typeof value === 'number' && Number.isFinite(value) ? 'NUMBER' : typeof value === 'boolean' ? 'BOOLEAN'
      : plain(value) ? 'OBJECT' : 'NON_JSON'
}
function own(row: unknown, name: string): unknown {
  if (!plain(row)) return undefined
  const d = Object.getOwnPropertyDescriptor(row, name)
  return d && 'value' in d ? d.value : undefined
}
/** No devuelve los componentes ni los transforma en IDs. La igualdad es sólo
 * evidencia de representación; NO acredita el encoding de filtros compuestos. */
export function inspectMaterialFilterBasis(row: unknown) {
  const number = own(row, 'numero_operacion'), series = own(row, 'serie_facturacion'), invoice = own(row, 'factura')
  const scalar = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 80 && !/[<>\x00-\x1f]/.test(v)
    || typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
  const pair = scalar(number) && scalar(series)
  return { numeroOperacionTipo: number === undefined ? 'ABSENT' : kind(number),
    serieFacturacionTipo: series === undefined ? 'ABSENT' : kind(series),
    componentesEscalares: pair, composicionSerieBarraNumeroCoincide: pair && invoice === `${series}/${number}`,
    filtroCompuestoHabilitado: false, motivo: 'PARAMETROS_DOCUMENTADOS_SIN_ENCODING_COMPUESTO_ACREDITADO',
    idClienteNoEsIdFactura: true }
}

type Field = { ruta: readonly string[]; tipo: string; ocurrencias: number }
type Candidate = { ruta: readonly string[]; formato: string; estado: string; bytes: number;
  tipos: Record<string, number>; campos: Field[]; objetosCandidatosLinea: number; tokensMateriales: string[];
  etiquetas?: Record<string, number>; motivos: string[] }
export function inspectMaterialDiscovery(value: unknown) {
  const limits = ISP_MATERIAL_DISCOVERY_LIMITS, started = Date.now()
  const reasons = new Set<string>(), fields = new Map<string, Field>(), candidates: Candidate[] = []
  const counts = { nodos: 0, propiedades: 0, camposSensiblesExcluidos: 0, nombresArbitrariosHasheados: 0,
    strings: 0, candidatos: 0, bytesStringsAnalizados: 0, objetosCandidatosLinea: 0 }
  const ancestors = new WeakSet<object>()
  function budget(): boolean {
    if (counts.nodos >= limits.maxNodes || Date.now() - started >= limits.maxMs) { reasons.add('WORK_LIMIT'); return false }
    counts.nodos++; return true
  }
  function field(map: Map<string, Field>, ruta: readonly string[], tipo: string): boolean {
    const id = JSON.stringify([ruta, tipo]), existing = map.get(id)
    if (existing) { existing.ocurrencias++; return true }
    if (fields.size + candidates.reduce((n, c) => n + c.campos.length, 0) + (map === fields ? 0 : map.size) >= limits.maxFields) {
      reasons.add('FIELD_LIMIT'); return false
    }
    map.set(id, { ruta, tipo, ocurrencias: 1 }); return true
  }
  function lineCandidate(node: Record<string, unknown>): boolean {
    return ISP_MATERIAL_FIELDS.filter(k => k !== 'iva' && Object.hasOwn(node, k)).length >= 2
  }
  function scan(node: unknown, ruta: readonly string[], depth: number, map: Map<string, Field>, candidate?: Candidate): boolean {
    if (!budget()) return false
    const type = kind(node)
    if (candidate) candidate.tipos[type] = (candidate.tipos[type] || 0) + 1
    if (type === 'NON_JSON') { reasons.add('NON_JSON'); return true }
    if (type !== 'ARRAY' && type !== 'OBJECT') {
      if (!candidate && typeof node === 'string') { counts.strings++; inspectString(node, ruta) }
      return true
    }
    if (depth >= limits.maxDepth) { reasons.add('DEPTH_LIMIT'); return true }
    if (ancestors.has(node as object)) { reasons.add('CYCLE'); return true }
    if (plain(node) && lineCandidate(node)) {
      if (candidate) candidate.objetosCandidatosLinea++
      else counts.objetosCandidatosLinea++
    }
    ancestors.add(node as object)
    try {
      for (const name in node as Record<string, unknown>) {
        if (!budget()) return false
        const d = Object.getOwnPropertyDescriptor(node, name)
        if (!d?.enumerable) continue
        counts.propiedades++
        if (!('value' in d)) { reasons.add('ACCESSOR'); continue }
        const safe = Array.isArray(node) && /^(?:0|[1-9]\d*)$/.test(name) ? '[]' : materialDiscoveryName(name)
        if (safe === null) { counts.camposSensiblesExcluidos++; continue }
        if (safe.startsWith('key_sha256_')) counts.nombresArbitrariosHasheados++
        const next = [...ruta, safe], childType = kind(d.value)
        if (!field(map, next, childType)) return false
        if (candidate && MATERIAL.has(name) && !candidate.tokensMateriales.includes(name)) candidate.tokensMateriales.push(name)
        // Las claves arbitrarias se catalogan hasheadas pero su contenido no se
        // inspecciona: un mapa puede tener nombres/PII como claves y strings.
        if (safe.startsWith('key_sha256_')) continue
        if (!scan(d.value, next, depth + 1, map, candidate)) return false
      }
    } finally { ancestors.delete(node as object) }
    return true
  }
  function inspectString(text: string, ruta: readonly string[]) {
    const trimmed = text.trimStart()
    const format = /^[\[{\"]/.test(trimmed) ? 'JSON'
      : /^<(?:\?xml|[A-Za-z!])/.test(trimmed) ? (/^<\?xml\b/.test(trimmed) ? 'XML' : 'HTML_XML')
        : /^(?:[aOsC]:\d+:|[bidrR]:|N;)/.test(trimmed) ? 'PHP_SERIALIZED' : null
    if (!format) return
    counts.candidatos++
    if (candidates.length >= limits.maxCandidates) { reasons.add('CANDIDATE_LIMIT'); return }
    const bytes = Buffer.byteLength(text, 'utf8')
    const c: Candidate = { ruta, formato: format, estado: 'UNINSPECTED', bytes, tipos: {}, campos: [],
      objetosCandidatosLinea: 0, tokensMateriales: [], motivos: [] }
    candidates.push(c)
    if (bytes > limits.maxStringBytes || counts.bytesStringsAnalizados + bytes > limits.maxTotalStringBytes) {
      c.estado = 'BOUNDED_SKIP'; c.motivos.push('STRING_BYTES_LIMIT'); reasons.add('STRING_BYTES_LIMIT'); return
    }
    counts.bytesStringsAnalizados += bytes
    const map = new Map<string, Field>(), before = new Set(reasons)
    try {
      if (format === 'JSON') {
        let decoded: unknown = JSON.parse(text)
        // Una única capa extra de JSON entrecomillado; nunca código/JSON5/JS.
        if (typeof decoded === 'string' && /^[\[{]/.test(decoded.trimStart())) decoded = JSON.parse(decoded)
        if (typeof decoded === 'string') c.estado = 'JSON_SCALAR'
        else { scan(decoded, [], 0, map, c); c.estado = 'PARSED_TYPES_ONLY' }
      } else if (format === 'PHP_SERIALIZED') {
        scanPhp(text, c, map); c.estado = 'LEXED_TYPES_ONLY'
      } else {
        // No DOM/entidades/atributos/texto; sólo etiquetas fijas y tokens técnicos
        // literales. Etiquetas desconocidas no salen como nombres de usuario.
        const tags = new Set(['html', 'body', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'div', 'span', 'p', 'br', 'ul', 'li', 'script', 'style',
          'detalles_pedido', 'detalle', 'detalles', 'lineas', 'linea', 'items', 'item', ...ISP_MATERIAL_FIELDS])
        c.etiquetas = {}
        // No busca el cierre con [^>]*: evita rescans cuadráticos ante texto
        // hostil con muchas aperturas '<x' sin ningún '>' final.
        for (const m of text.matchAll(/<\s*(\/?)\s*([A-Za-z_][A-Za-z0-9_:.-]*)\b/g)) {
          if (!budget()) break
          if (m[1]) continue
          const tag = m[2].toLowerCase(), safe = tags.has(tag) ? tag : '<other>'
          c.etiquetas[safe] = (c.etiquetas[safe] || 0) + 1
          if (MATERIAL.has(tag) && !c.tokensMateriales.includes(tag)) c.tokensMateriales.push(tag)
        }
        // Sólo presencia de los siete nombres fijos, no texto ni atributos.
        for (const name of ISP_MATERIAL_FIELDS) if (new RegExp(`(?:^|[^A-Za-z0-9_])${name}(?:$|[^A-Za-z0-9_])`).test(text)
          && !c.tokensMateriales.includes(name)) c.tokensMateriales.push(name)
        c.estado = 'TOKENIZED_NOT_PARSED'
      }
    } catch { c.estado = 'INVALID_OR_UNSUPPORTED'; c.motivos.push('INVALID_OR_UNSUPPORTED'); reasons.add('UNSUPPORTED_STRING') }
    c.campos = [...map.values()]
    c.motivos.push(...[...reasons].filter(r => !before.has(r)))
  }
  /** Validador léxico PHP array/scalar. No objetos/clases/referencias, ni eval o
   * conversión a objetos JS. Longitudes de strings PHP son bytes UTF-8. */
  function scanPhp(text: string, c: Candidate, map: Map<string, Field>) {
    const b = Buffer.from(text, 'utf8'); let pos = 0
    function literal(s: string) { if (b.subarray(pos, pos + s.length).toString('ascii') !== s) throw Error(); pos += s.length }
    function digits(): number {
      const start = pos
      while (pos < b.length && b[pos] >= 48 && b[pos] <= 57) pos++
      if (pos === start || pos - start > 9) throw Error()
      const n = Number(b.subarray(start, pos).toString('ascii'))
      if (!Number.isSafeInteger(n)) throw Error()
      return n
    }
    function read(depth: number, ruta: readonly string[], isKey = false): string | undefined {
      if (!budget() || depth > limits.maxDepth) { reasons.add('SERIALIZED_LIMIT'); throw Error() }
      const t = String.fromCharCode(b[pos++]), types: Record<string, string> = { a: 'ARRAY_MAP', s: 'STRING', i: 'NUMBER', d: 'NUMBER', b: 'BOOLEAN', N: 'NULL' }
      if (!types[t]) throw Error()
      c.tipos[types[t]] = (c.tipos[types[t]] || 0) + 1
      if (t === 'N') { literal(';'); return }
      literal(':')
      if (t === 's') {
        const n = digits(); literal(':"')
        if (pos + n > b.length) throw Error()
        // Sólo claves se decodifican para sanear NOMBRES; nunca valores.
        const key = isKey ? b.subarray(pos, pos + n).toString('utf8') : undefined
        pos += n; literal('";'); return key
      }
      if (t === 'a') {
        if (isKey) throw Error()
        const n = digits(); literal(':{')
        let materialKeys = 0
        for (let i = 0; i < n; i++) {
          const key = read(depth + 1, ruta, true), safe = key === undefined ? '[]' : materialDiscoveryName(key)
          const next = safe === null ? [] : [...ruta, safe]
          const valueType = types[String.fromCharCode(b[pos])] || 'UNSUPPORTED'
          if (safe !== null) field(map, next, valueType)
          if (key && MATERIAL.has(key) && safe !== null) {
            if (!c.tokensMateriales.includes(key)) c.tokensMateriales.push(key)
            if (key !== 'iva') materialKeys++
          }
          // Values still validated, but sensitive/arbitrary branches must not
          // add descendant names to the output. Isolated collector discards them.
          if (safe === null || safe.startsWith('key_sha256_')) skip(depth + 1)
          else read(depth + 1, next)
        }
        if (materialKeys >= 2) c.objetosCandidatosLinea++
        literal('}'); return
      }
      const end = b.indexOf(59, pos)
      if (end < 0 || end - pos > 100) throw Error()
      const token = b.subarray(pos, end).toString('ascii')
      if (!(t === 'i' ? /^-?\d+$/.test(token) : t === 'b' ? /^[01]$/.test(token) : /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(token))) throw Error()
      pos = end + 1; return
    }
    function skip(depth: number) {
      // Validación de rama opaca sin emitir nombres/tokens. Mismo presupuesto.
      if (!budget() || depth > limits.maxDepth) throw Error()
      const t = String.fromCharCode(b[pos++])
      if (t === 'N') { literal(';'); return }
      if (!['a', 's', 'i', 'd', 'b'].includes(t)) throw Error()
      literal(':')
      if (t === 'a') { const n = digits(); literal(':{'); for (let i = 0; i < n * 2; i++) skip(depth + 1); literal('}'); return }
      if (t === 's') { const n = digits(); literal(':"'); if (pos + n > b.length) throw Error(); pos += n; literal('";'); return }
      const end = b.indexOf(59, pos); if (end < 0 || end - pos > 100) throw Error()
      const token = b.subarray(pos, end).toString('ascii')
      if (!(t === 'i' ? /^-?\d+$/.test(token) : t === 'b' ? /^[01]$/.test(token) : /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(token))) throw Error()
      pos = end + 1
    }
    read(0, []); if (pos !== b.length) throw Error()
  }
  scan(value, [], 0, fields)
  const output = { version: 'MATERIAL_DISCOVERY_V1', sinValores: true, limites: limits,
    alcance: 'NOMBRES_TECNICOS_NO_SENSIBLES_Y_CANDIDATOS_NO_OPACOS;_NO_VALORES_NI_AUSENCIA_UPSTREAM',
    completo: reasons.size === 0, motivosIncompleto: [...reasons], cobertura: counts,
    campos: [...fields.values()], stringsCandidatos: candidates, filtro: inspectMaterialFilterBasis(value),
    ausenciaDetalleAcreditada: false, parserAdaptado: false, semanticaCosteAcreditada: false }
  if (Buffer.byteLength(JSON.stringify(output), 'utf8') > limits.maxOutputBytes) return { ...output,
    completo: false, motivosIncompleto: [...new Set([...reasons, 'OUTPUT_LIMIT'])], campos: [], stringsCandidatos: [] }
  return output
}
