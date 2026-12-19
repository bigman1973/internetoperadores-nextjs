import 'server-only'
import { inspect } from 'node:util'
import { financeEnvironment } from '../finanzas/finance-environment'
import { isIspObservedBookTerminal } from './isp-book-terminal-evidence'

/** Transport only. No legacy client, writer, database connection, sync or pagination loop.
 * Authority: instruction 30/11/2026 supersedes the delivery's obsolete proxy hostname.
 * All env/options are trusted SERVER configuration, never request/session input.
 */
export const ISP_ADVANCED_BASE_URL = 'https://isp.internetpanel.net/api'
export const ISP_ADVANCED_LIMITS = Object.freeze({ timeoutMs: 45_000, responseBytes: 10 * 1024 * 1024,
  concurrency: 2, retries: 2, sampleRecords: 5, queuedRequests: 16 })

const operations = {
  clientes: { path: '/clientes', query: ['mostrar', 'pagina', 'orden'], paged: true },
  tarifas: { path: '/tarifas', query: ['mostrar_todas', 'campos_adicionales', 'id', 'activo', 'comprobarFechas', 'promociones_tarifas'] },
  contratos_cliente: { path: '/contratos/p/', query: [], client: true },
  contratos_todos: { path: '/contratos_todos', query: ['mostrar', 'pagina', 'orden'], paged: true },
  servicios_contrato: { path: '/servicios_contrato', query: ['contrato'], required: 'contrato' },
  facturas_cliente: { path: '/facturas/p/', query: ['fecha_inicio', 'fecha_fin', 'tipo_documento', 'mostrar', 'pagina', 'orden'], client: true, paged: true },
  grupo_facturacion_cliente: { path: '/grupo_facturacion/p/', query: [], client: true },
  formas_pago: { path: '/formas_pago', query: [] },
  efectos: { path: '/efectos', query: ['tipo', 'id', 'situacion', 'fecha_inicio', 'fecha_fin', 'remesado', 'efectos_exportado_api', 'mostrar', 'pagina', 'order'], paged: true },
  situacion_efectos: { path: '/situacion_efectos', query: ['id'], required: 'id' },
  facturas_avanzadas: { path: '/facturas_avanzadas/', query: ['cliente', 'fecha_inicio', 'fecha_fin', 'facturas_exportadas_api', 'mostrar', 'pagina', 'orden'], paged: true },
  facturacion: { path: '/facturacion', query: ['fecha_inicio', 'fecha_din', 'mostrar', 'pagina'], paged: true },
} as const
export type IspAdvancedOperation = keyof typeof operations
export const ISP_ADVANCED_OPERATIONS: readonly IspAdvancedOperation[] = Object.freeze(Object.keys(operations) as IspAdvancedOperation[])

// Autorización 30/11 21:35: contraste completo, SOLO lectura en staging.
// Método separado: no amplía read(), opciones ni URL/query aceptadas del diagnóstico anterior.
export const ISP_COMPARISON_OPERATIONS = ['clientes', 'contratos_todos', 'facturas_avanzadas', 'facturacion', 'efectos'] as const
export type IspComparisonOperation = typeof ISP_COMPARISON_OPERATIONS[number]
export type IspComparisonPage = Readonly<{ pagina: number; periodo?: '2026-10' | '2026-11' }>
export type IspBookPreset = 'detalle-v1' | 'material-v1' | 'billed-lines-v1' | 'billed-match-v2'
export type IspBookPage = Readonly<{ pagina: number; periodo?: string; campos?: IspBookPreset; mostrar?: 1 | 10 | 20 | 25 }>
// 05/12: proyecciones cerradas. Nunca campos/filtros/IDs de factura del caller.
// material-v1 conserva la cabecera anterior (sin campos_cabecera explícito).
const bookDetailPresets: Readonly<Record<IspBookPreset, string>> = Object.freeze({
  'detalle-v1': 'id,id_factura,id_linea,contrato,id_contrato,conm_id,concepto,concepto_facturacion,descripcion,fecha_inicio,fecha_fin,periodo,unidades,cantidad,precio,precio_unitario,base_imponible,base,iva,total,total_linea,descuento',
  'material-v1': 'product_name,id_articulo,cantidad,precio_producto,total_linea,precio_costo,iva',
  'billed-lines-v1': 'precio_costo',
  'billed-match-v2': 'precio_costo',
})

 export const ISP_MATERIAL_TARGET_VARIANTS = ['pagina-original', 'numero-minimo', 'numero-cabecera',
   'pagina-minima', 'pagina-json', 'pagina-array', 'pagina-solo-costo'] as const
 export const ISP_MATERIAL_HEADER_FIELDS = Object.freeze(['factura', 'fecha', 'base_imponible', 'base_imponible_operacion'])
 export function isIspMaterialPageVariant(variant: string): boolean { return variant.startsWith('pagina-') }
 export type IspMaterialTargetRequest = Readonly<{ objetivo: number; variante: typeof ISP_MATERIAL_TARGET_VARIANTS[number]; pagina?: 0 | 1 }>
 // Manifiesto SERVER cerrado. Fuente: selección privada 05/12 + match exacto
 // previo 15/15; digest interno de [número,fecha ISO,base en millonésimas].
// No clientes, fechas/importes en claro, env nuevo ni IDs upstream conjeturados.
const materialTargets = Object.freeze([
  ['INST26/105','2026-08',3,'c66283ac22ea12cb83ebb45e222262fdec82b256bef6f587d10eaed2d7fb1afb'],
  ['INST26/40','2026-03',3,'eb03af69cb40d3c0af259500890bc5a81ca073ec500817d27bab81b4f8249d70'],
  ['INST26/25','2026-02',3,'bcf050a167296c6b28c2eeda1739fe097e42de35adff6f922dd3119c22331193'],
  ['INST26/114','2026-09',3,'bafdbe51e42ed55af2d4b9ea3d4a078ad7ab640665da3d3cc8988ec5915f5660'],
  ['INST26/94','2026-07',3,'d99d34448df1b3bc476ae214933a075648b76c8b1235a2edc1c7209d749d57e9'],
  ['INST26/128','2026-10',3,'bda39e1f19a362eb8a162e0944789b383049179ca162a48ff398ed2a871db407'],
  ['INST26/43','2026-03',3,'d40b6f4bbb831f52f041dc026b5f65d008d4d5a2fe5689b3b0106fc436af5581'],
  ['INST26/127','2026-10',3,'bb026d19f87de5eacfbd0268634b2bf4687cfeb6933bce4f4a6bdc2bee8548e8'],
  ['INST26/53','2026-04',3,'44a37dce369df2c7ecebb3d6c959353d706bd3085e886307fd5f199da0f18dd6'],
  ['INST26/126','2026-10',3,'978295229e1c1a43dad976e163c4883b26ed132b355bffa0f75d8b4d70f87304'],
  ['INST26/123','2026-09',3,'72a530a95e93339bcb136912222580d052fb2e0196c34527dc2f3440586fcc20'],
  ['INST26/129','2026-10',3,'5c8167cf1ffc609ec04bdd5f86cd090717fdbc7ea009ca42542613ebb279c8f9'],
  ['INST26/41','2026-03',3,'07f32ae65287810423dc476394cf47ea8a537fff6352e550bcd4e02cfaa2b95e'],
  ['INST26/1','2026-01',0,'a4beefa0237a56b8957fc8ee00f28eacf1cce7560f79014656ea361406cc6157'],
  ['INST26/62','2026-05',3,'93535e51185f3014dd715bec8052f960b48925f4fdd5cc4ed44b5aa584c04ad9'],
] as const)

// Projections and generic filtrar/valor_filtro/simbolo_filtro remain closed pending
// accredited field lists. Only the documented safe subset above is accepted.
export type IspAdvancedRequest = Readonly<{ cliente?: string; query?: Readonly<Record<string, string | number>>; signal?: AbortSignal }>
export type IspAdvancedRecord = Readonly<Record<string, unknown>>
export type IspAdvancedDiagnosticSummary = Readonly<{
  operation: IspAdvancedOperation; receivedRecords: number; returnedRecords: number; truncated: boolean;
  attempts: number; envelope: 'ARRAY' | 'ENVELOPE' | 'EFFECT_STATUS' | 'TERMINAL_MESSAGE'; coverage: 'DIAGNOSTIC_ONLY'; schema: 'UNVERIFIED';
  responseBytes?: number;
}>
/** records may contain PII: internal comparison ONLY. Non-enumerable and excluded
 * from JSON/Node inspection as defense in depth; never send records to logs/UI.
 * No interpretation of IDs, decimals, dates, invoices, quotas or bank state.
 */
export type IspAdvancedDiagnosticResult = IspAdvancedDiagnosticSummary & Readonly<{
  records: readonly IspAdvancedRecord[]; toJSON(): IspAdvancedDiagnosticSummary;
}>
export type IspAdvancedErrorCode = 'ISP_ADVANCED_SERVER_ONLY' | 'ISP_ADVANCED_STAGING_ONLY'
  | 'ISP_ADVANCED_STAGING_ISOLATION_REQUIRED' | 'ISP_ADVANCED_READ_DISABLED' | 'ISP_ADVANCED_BASE_INVALID'
  | 'ISP_ADVANCED_CREDENTIALS_MISSING' | 'ISP_ADVANCED_CREDENTIALS_INVALID' | 'ISP_ADVANCED_OPTIONS_INVALID'
  | 'ISP_ADVANCED_REQUEST_NOT_ALLOWED' | 'ISP_ADVANCED_ACCESS_DENIED' | 'ISP_ADVANCED_REDIRECT'
  | 'ISP_ADVANCED_HTTP_ERROR' | 'ISP_ADVANCED_NETWORK_ERROR' | 'ISP_ADVANCED_TIMEOUT' | 'ISP_ADVANCED_ABORTED'
  | 'ISP_ADVANCED_RESPONSE_TOO_LARGE' | 'ISP_ADVANCED_RESPONSE_INVALID' | 'ISP_ADVANCED_REMOTE_ERROR'
  | 'ISP_ADVANCED_BUSY' | 'ISP_ADVANCED_PRODUCTION_ONLY' | 'ISP_ADVANCED_PRODUCTION_RUNTIME_REQUIRED'
export type IspAdvancedResponseEvidence = Readonly<{
  http: number; contentType: 'JSON' | 'HTML' | 'TEXT' | 'OTHER'; jsonKind: 'ARRAY' | 'OBJECT' | 'STRING' | 'NUMBER' | 'BOOLEAN' | 'NULL' | 'INVALID';
  characters: number; topLevelKeys: readonly string[]; authenticationError: boolean; jsonRecords: number | null;
  safeTextTokens?: readonly string[];
  safeHtmlTags?: readonly string[];
  errorFlags?: Readonly<{ emptyResult: boolean; sqlError: boolean; unknownColumn: boolean; querySyntax: boolean; projectionMention: boolean }>;
  materialTarget?: Readonly<{ phase: 'CONTENT_TYPE' | 'JSON_PARSE' | 'EXTRACT' | 'ROW_LIMIT' | 'NUMBER_MATCH' | 'IDENTITY_MATCH';
    extractedRows: number | null; rowLimitSatisfied: boolean | null; numberMatches: number | null;
    uniqueNumberMatch: boolean | null; identityChecked: boolean; identityMatch: boolean | null; responseBytes: number }>;
 }>
 export class IspAdvancedError extends Error {
  readonly code: IspAdvancedErrorCode
  readonly responseEvidence?: IspAdvancedResponseEvidence
  constructor(code: IspAdvancedErrorCode, evidence?: IspAdvancedResponseEvidence) { super(code); this.name = 'IspAdvancedError'; this.code = code; this.responseEvidence = evidence }
  toJSON() { return { code: this.code } }
}
function fail(code: IspAdvancedErrorCode): never { throw new IspAdvancedError(code) }
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
}
function exactKeys(value: unknown, allowed: readonly string[]): asserts value is Record<string, unknown> {
  if (!object(value) || Reflect.ownKeys(value).some(k => typeof k !== 'string' || !allowed.includes(k))
    || Object.values(Object.getOwnPropertyDescriptors(value)).some(d => !('value' in d))) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
}
function signalValid(signal: unknown): signal is AbortSignal | undefined {
  return signal === undefined || signal instanceof AbortSignal
}
type Config = { user: string; password: string; accessId: string; accessSecret: string }
function configuration(env: Record<string, string | undefined>): Config {
  if (typeof window !== 'undefined') fail('ISP_ADVANCED_SERVER_ONLY')
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging') fail('ISP_ADVANCED_STAGING_ONLY')
  let isolated = false
  try { isolated = env.FINANCE_STAGING_SANDBOX === '1' && financeEnvironment({ stagingSandbox: env.FINANCE_STAGING_SANDBOX,
    vercelEnvironment: env.VERCEL_ENV, databaseUrl: env.DATABASE_URL }) === 'staging' } catch { /* sanitized */ }
  if (!isolated) fail('ISP_ADVANCED_STAGING_ISOLATION_REQUIRED')
  if (env.ISPGESTION_ADVANCED_STAGING_READ_ENABLED !== '1') fail('ISP_ADVANCED_READ_DISABLED')
  return credentials(env)
}
function productionConfiguration(env: Record<string, string | undefined>): Config {
  if (typeof window !== 'undefined') fail('ISP_ADVANCED_SERVER_ONLY')
  let approved = false
  try { approved = env.FINANCE_STAGING_SANDBOX !== '1' && financeEnvironment({
    stagingSandbox: env.FINANCE_STAGING_SANDBOX, vercelEnvironment: env.VERCEL_ENV,
    productionEnabled: env.FINANCE_MODEL_PRODUCTION_ENABLED,
    automaticLinksDisabled: env.FINANCE_AUTOMATIC_LINKS_DISABLED, databaseUrl: env.DATABASE_URL,
  }) === 'production' } catch { /* sanitized */ }
  if (!approved) fail('ISP_ADVANCED_PRODUCTION_ONLY')
  return credentials(env)
}
function credentials(env: Record<string, string | undefined>): Config {
  // Deliberately no FINANCE_EXTERNAL_ACTIONS_DISABLED bypass or change. This flag
  // authorizes only this closed ISP diagnostic reader, not other external actions.
  const base = env.ISPGESTION_ADVANCED_BASE_URL
  if (base !== undefined && base !== ISP_ADVANCED_BASE_URL) fail('ISP_ADVANCED_BASE_INVALID')
  const values = [env.ISPGESTION_ADVANCED_USER, env.ISPGESTION_ADVANCED_PASSWORD,
    env.ISPGESTION_CF_ACCESS_CLIENT_ID, env.ISPGESTION_CF_ACCESS_CLIENT_SECRET]
  if (values.some(v => typeof v !== 'string' || !v.trim())) fail('ISP_ADVANCED_CREDENTIALS_MISSING')
  if (values.some(v => v!.length > 4096 || /[\x00-\x1f\x7f]/.test(v!)) || values[0]!.includes(':')) fail('ISP_ADVANCED_CREDENTIALS_INVALID')
  return { user: values[0]!, password: values[1]!, accessId: values[2]!, accessSecret: values[3]! }
}
function clientCode(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value)) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
  return value // preserve leading zeroes, never assume code == internal ID
}
function queryValue(key: string, value: unknown, comparison = false): string {
  if (typeof value !== 'string' && typeof value !== 'number') fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
  const text = String(value)
  if (comparison && key === 'mostrar' && text === '100') return text
  if (comparison && key === 'pagina' && /^(0|[1-9]\d{0,2})$/.test(text) && Number(text) <= 200) return text
  if (key === 'mostrar' && /^[1-5]$/.test(text)) return text
  // First diagnostic pages only; zero is allowed to check the undocumented base.
  if (key === 'pagina' && /^[0-2]$/.test(text)) return text
  if (['orden', 'order'].includes(key) && ['ASC', 'DESC'].includes(text)) return text
  if (['id', 'contrato'].includes(key) && /^\d{1,20}$/.test(text) && /[1-9]/.test(text)) return text
  if (key === 'cliente') return clientCode(value)
  if (['mostrar_todas', 'campos_adicionales', 'activo', 'comprobarFechas', 'promociones_tarifas', 'remesado', 'efectos_exportado_api', 'facturas_exportadas_api'].includes(key) && /^[01]$/.test(text)) return text
  if (key === 'tipo' && text === 'Ventas') return text
  if (key === 'situacion' && ['N', 'C'].includes(text)) return text
  if (key === 'tipo_documento' && ['Factura Ventas', 'Factura Rectificativa Ventas', 'Abono', 'Factura Anticipos', 'Ticket Rectificativo'].includes(text)) return text
  if (['fecha_inicio', 'fecha_fin', 'fecha_din'].includes(key) && /^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const date = new Date(`${text}T00:00:00Z`)
    if (Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === text) return text
  }
  fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
}
/** Metadata only: no values, raw errors, HTML, URLs or headers are disclosed.
 * Used when the first real response does not satisfy the accredited parser. */
function responseEvidence(text: string, type: string, http: number): IspAdvancedResponseEvidence {
  let value: unknown, parsed = false
  try { value = JSON.parse(text); parsed = true } catch {}
  const jsonKind: IspAdvancedResponseEvidence['jsonKind'] = !parsed ? 'INVALID' : Array.isArray(value) ? 'ARRAY' : value === null ? 'NULL'
    : typeof value === 'object' ? 'OBJECT' : typeof value === 'string' ? 'STRING' : typeof value === 'number' ? 'NUMBER' : 'BOOLEAN'
  const knownKeys = new Set([...listKeys, ...metadataKeys, ...ISP_ADVANCED_OPERATIONS, 'response', 'respuesta', 'contenido', 'id', 'codigo', 'clienteid'])
  const topLevelKeys = object(value) ? Object.keys(value).slice(0, 20).map(k => /^\d+$/.test(k) ? '<numeric-key>' : knownKeys.has(k.toLowerCase()) ? k : '<unaccredited-key>') : []
  const messageKeys = new Set(['error', 'message', 'mensaje', 'resultado', 'response', 'respuesta'])
  const envelopeError = object(value) ? Object.entries(value).filter(([k, v]) => messageKeys.has(k.toLowerCase()) && typeof v === 'string').map(([, v]) => String(v)).join(' ') : ''
  const errorText = typeof value === 'string' ? value : envelopeError || (jsonKind === 'INVALID' && !text.includes('<') ? text : '')
  const authenticationError = /(?:usuario|user|contrase[nñ]a|password|credencial|unauthori[sz]ed|autorizad|ip.{0,15}(?:no|invalid|denegad))/i.test(errorText)
  const classificationText = (errorText || (jsonKind === 'INVALID' ? text.replace(/<[^>]*>/g, ' ') : ''))
    .normalize('NFKD').replace(/\p{M}/gu, '')
  const errorFlags = Object.freeze({
    emptyResult: /no (?:hay|existen|se han encontrado|se encontraron) (?:datos|resultados|registros)|no ha devuelto (?:ningun )?resultado/i.test(classificationText),
    sqlError: /\b(?:sql|sqlstate|mysqli|pdoexception)\b|error.{0,30}consulta/i.test(classificationText),
    unknownColumn: /unknown column|columna.{0,20}(?:desconocid|no existe)|campo.{0,20}(?:desconocid|no existe)/i.test(classificationText),
    querySyntax: /syntax|sintaxis|malformed query/i.test(classificationText),
    projectionMention: /campos_(?:cabecera|detalle)/i.test(classificationText),
  })
  // Solo vocabulario de ausencia/estructura; cualquier otro token se oculta.
  const safeWords = new Set('no se ha han encontrado encontraron hay existen existe ningun ningunos ninguno resultado resultados dato datos registro registros para con los las el la de del en esta este consulta busqueda parametros parametro criterios criterio especificados especificado indicados indicado realizada realizado devuelto devuelve error pagina vacia vacio fin que mostrar devuelve devuelto sin informacion filtro filtros listado solicitado solicitados seleccionado seleccionados rango periodo actual aplicado'.split(' '))
  const visibleText = text.replace(/<[^>]*>/g, ' ')
  const safeTextTokens = jsonKind === 'INVALID' && text.length <= 500 ? visibleText.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).slice(0, 40).map(word => safeWords.has(word) ? word : '<hidden>') : undefined
  const safeTags = new Set(['br', 'b', 'strong', 'span', 'p', 'h1', 'h2', 'h3', 'html', 'body', 'div', 'font'])
  const safeHtmlTags = jsonKind === 'INVALID' && text.length <= 500 ? [...text.matchAll(/<\/?([a-z][a-z0-9-]*)\b/gi)].map(m => safeTags.has(m[1].toLowerCase()) ? m[1].toLowerCase() : '<hidden>') : undefined
  return Object.freeze({ http, contentType: type.includes('json') ? 'JSON' : type === 'text/html' ? 'HTML' : type === 'text/plain' ? 'TEXT' : 'OTHER',
    jsonKind, characters: text.length, topLevelKeys: Object.freeze(topLevelKeys), authenticationError, errorFlags, jsonRecords: Array.isArray(value) ? value.length : null,
    ...(safeTextTokens ? { safeTextTokens: Object.freeze(safeTextTokens), safeHtmlTags: Object.freeze(safeHtmlTags || []) } : {}) })
}
function target(operation: unknown, request: IspAdvancedRequest, sampleLimit: number, comparison = false): URL {
  if (typeof operation !== 'string' || !Object.prototype.hasOwnProperty.call(operations, operation)) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
  exactKeys(request, ['cliente', 'query', 'signal'])
  if (!signalValid(request.signal)) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
  const spec: { path: string; query: readonly string[]; client?: boolean; paged?: boolean; required?: string } = operations[operation as IspAdvancedOperation]
  if (!spec.client && request.cliente !== undefined) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
  const url = new URL(`${ISP_ADVANCED_BASE_URL}${spec.path}${spec.client ? clientCode(request.cliente) : ''}`)
  const query = request.query === undefined ? {} : request.query
  exactKeys(query, spec.query)
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, queryValue(key, value, comparison))
  if (spec.required && !url.searchParams.has(spec.required)) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
  if (spec.paged) {
    if (!url.searchParams.has('mostrar')) url.searchParams.set('mostrar', String(sampleLimit))
    if (!url.searchParams.has('pagina')) url.searchParams.set('pagina', '1')
  }
  const end = url.searchParams.get('fecha_fin') ?? url.searchParams.get('fecha_din')
  if (end && url.searchParams.get('fecha_inicio') && end < url.searchParams.get('fecha_inicio')!) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
  return url
}

// Module-wide semaphore: creating multiple clients cannot exceed two active
// requests in this process. No claim of a cross-instance Vercel/distributed lease.
let active = 0
const queue: { grant: () => void; signal: AbortSignal }[] = []
function abortError(signal: AbortSignal): IspAdvancedError {
  return signal.reason instanceof IspAdvancedError ? signal.reason : new IspAdvancedError('ISP_ADVANCED_ABORTED')
}
function acquire(signal: AbortSignal): Promise<() => void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError(signal)); return }
    let released = false
    const release = () => {
      if (released) return
      released = true; active--
      queue.shift()?.grant()
    }
    const entry = { signal, grant: () => { signal.removeEventListener('abort', cancelled); active++; resolve(release) } }
    const cancelled = () => {
      const index = queue.indexOf(entry)
      if (index >= 0) queue.splice(index, 1)
      reject(abortError(signal))
    }
    if (active < ISP_ADVANCED_LIMITS.concurrency) entry.grant()
    else if (queue.length >= ISP_ADVANCED_LIMITS.queuedRequests) reject(new IspAdvancedError('ISP_ADVANCED_BUSY'))
    else { queue.push(entry); signal.addEventListener('abort', cancelled, { once: true }) }
  })
}
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError(signal)); return }
    const abort = () => reject(abortError(signal))
    signal.addEventListener('abort', abort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}
function cancelBody(response: Response): void { void response.body?.cancel().catch(() => undefined) }
async function boundedText(response: Response, signal: AbortSignal, maxBytes: number): Promise<{ text: string; bytes: number }> {
  const length = response.headers.get('content-length')
  if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))) {
    cancelBody(response); fail('ISP_ADVANCED_RESPONSE_INVALID')
  }
  if (length !== null && Number(length) > maxBytes) { cancelBody(response); fail('ISP_ADVANCED_RESPONSE_TOO_LARGE') }
  const reader = response.body?.getReader()
  if (!reader) fail('ISP_ADVANCED_RESPONSE_INVALID')
  const cancel = () => { void reader.cancel().catch(() => undefined) }
  signal.addEventListener('abort', cancel, { once: true })
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0, text = ''
  try {
    for (;;) {
      const part = await abortable(reader.read(), signal)
      if (signal.aborted) throw abortError(signal)
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > maxBytes) { cancel(); fail('ISP_ADVANCED_RESPONSE_TOO_LARGE') }
      text += decoder.decode(part.value, { stream: true })
    }
    return { text: text + decoder.decode(), bytes }
  } catch (error) {
    cancel() // malformed UTF-8/read errors must not leave a response streaming
    throw error
  } finally { signal.removeEventListener('abort', cancel); reader.releaseLock() }
}
const listKeys = ['data', 'datos', 'records', 'resultados', 'items', 'results', 'resultado']
const metadataKeys = ['meta', 'pagination', 'paginacion', 'total', 'total_registros', 'pagina', 'mostrar', 'count', 'success', 'ok', 'status', 'code', 'message', 'mensaje', 'error', 'errors']
function remoteError(value: Record<string, unknown>): boolean {
  return Object.entries(value).some(([key, v]) => {
    const k = key.toLowerCase()
    if (['error', 'errors', 'errores'].includes(k)) return v !== null && v !== false && v !== '' && !(Array.isArray(v) && v.length === 0)
    if (['success', 'ok'].includes(k)) return v === false || v === 0 || v === 'false'
    if (['status', 'estado'].includes(k)) return typeof v === 'string' && /^(error|failed|failure|unauthorized|forbidden)$/i.test(v)
    if (['code', 'codigo_error', 'error_code'].includes(k)) return typeof v === 'number' ? v >= 400 : typeof v === 'string' && /^(?:[45]\d\d|error|unauthorized|forbidden)/i.test(v)
    if (['message', 'mensaje'].includes(k)) return typeof v === 'string' && /error|unauthori[sz]ed|forbidden|denegad|no autorizad|credencial|contrase[nñ]a|licencia.*no|no.*licencia|invalid/i.test(v)
    return false
  })
}
function extract(value: unknown, operation: IspAdvancedOperation): { records: IspAdvancedRecord[]; envelope: IspAdvancedDiagnosticSummary['envelope'] } {
  const envelope = Array.isArray(value) ? 'ARRAY' : 'ENVELOPE'
  if (operation === 'situacion_efectos' && (value === 'N' || value === 'C' || value === 'P')) {
    return { records: [{ situacion: value }], envelope: 'EFFECT_STATUS' }
  }
  if (object(value) && remoteError(value)) fail('ISP_ADVANCED_REMOTE_ERROR')
  if (operation === 'situacion_efectos' && object(value) && ['N', 'C', 'P'].includes(String(value.situacion))
    && Object.keys(value).every(k => ['id', 'situacion'].includes(k))) return { records: [value], envelope: 'EFFECT_STATUS' }
  const candidates: unknown[][] = []
  const visit = (node: unknown, depth: number) => {
    if (Array.isArray(node)) { candidates.push(node); return }
    if (!object(node) || depth > 3) fail('ISP_ADVANCED_RESPONSE_INVALID')
    if (remoteError(node)) fail('ISP_ADVANCED_REMOTE_ERROR')
    const keys = [...listKeys, operation]
    if (Object.keys(node).some(k => !keys.includes(k) && !metadataKeys.includes(k))) fail('ISP_ADVANCED_RESPONSE_INVALID')
    for (const key of keys) if (key in node) visit(node[key], depth + 1)
  }
  visit(value, 0)
  if (candidates.length !== 1 || candidates[0].some(row => !object(row) || Object.keys(row).length === 0)) fail('ISP_ADVANCED_RESPONSE_INVALID')
  for (const row of candidates[0]) if (remoteError(row as Record<string, unknown>)) fail('ISP_ADVANCED_REMOTE_ERROR')
  return { records: candidates[0] as IspAdvancedRecord[], envelope }
}
function result(operation: IspAdvancedOperation, rows: IspAdvancedRecord[], envelope: IspAdvancedDiagnosticSummary['envelope'], attempts: number, sampleLimit: number, responseBytes?: number): IspAdvancedDiagnosticResult {
  const records = Object.freeze(rows.slice(0, sampleLimit).map(row => Object.freeze(row)))
  const summary: IspAdvancedDiagnosticSummary = Object.freeze({ operation, receivedRecords: rows.length, returnedRecords: records.length,
    truncated: rows.length > records.length, attempts, envelope, coverage: 'DIAGNOSTIC_ONLY', schema: 'UNVERIFIED', ...(responseBytes === undefined ? {} : { responseBytes }) })
  return Object.freeze(Object.defineProperties({ ...summary }, {
    records: { value: records, enumerable: false }, toJSON: { value: () => summary, enumerable: false },
    [inspect.custom]: { value: () => summary, enumerable: false },
  })) as IspAdvancedDiagnosticResult
}
export type IspAdvancedClientOptions = Readonly<{
  env?: Record<string, string | undefined>; fetch?: typeof fetch;
  /** Limits may only be reduced for local mocks/stricter diagnostics. */
  timeoutMs?: number; maxResponseBytes?: number; maxRetries?: number; sampleLimit?: 3 | 5; retryDelayMs?: number;
}>
export type IspAdvancedClient = Readonly<{
  read(operation: IspAdvancedOperation, request?: IspAdvancedRequest): Promise<IspAdvancedDiagnosticResult>;
  readComparisonPage(operation: IspComparisonOperation, page: IspComparisonPage): Promise<IspAdvancedDiagnosticResult>;
  /** Decisión Víctor 02/12: libro completo 2026. Una página RO, no sincroniza ni escribe. */
  readBookPage(operation: 'clientes' | 'contratos_todos' | 'facturas_avanzadas', page: IspBookPage): Promise<IspAdvancedDiagnosticResult>;
  /** 05/12 14:45: sólo un objetivo fijo, GET sin retries ni filtros del caller. */
  readMaterialTarget(request: IspMaterialTargetRequest): Promise<IspAdvancedDiagnosticResult>;
  healthz(request?: Readonly<{ signal?: AbortSignal }>): Promise<Readonly<{ operation: 'healthz'; status: 'TRANSPORT_OK'; attempts: number }>>;
}>
/** Inactive by default. Flag=1 + exact Preview/staging + existing isolated DSN
 * fence are mandatory even for healthz. No diagnostic flag/actor bypass exists.
 */
export function createIspAdvancedClient(options: IspAdvancedClientOptions = {}): IspAdvancedClient {
  return createClient(options, 'staging')
}
/** Explicit native Production reader. Trusted process.env only; no request options.
 * No scheduler, writer, sync, external-actions bypass or completeness claim. */
export function createIspAdvancedProductionReadClient(): IspAdvancedClient {
  if (arguments.length !== 0) fail('ISP_ADVANCED_OPTIONS_INVALID')
  return createClient({}, 'production')
}
// Mode is private, never a caller option. The existing entry stays staging-only.
function createClient(options: IspAdvancedClientOptions, mode: 'staging' | 'production'): IspAdvancedClient {
  if (typeof window !== 'undefined') fail('ISP_ADVANCED_SERVER_ONLY')
  exactKeys(options, ['env', 'fetch', 'timeoutMs', 'maxResponseBytes', 'maxRetries', 'sampleLimit', 'retryDelayMs'])
  if (options.env === null || options.fetch === null) fail('ISP_ADVANCED_OPTIONS_INVALID')
  const env = options.env ?? process.env
  const http = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? ISP_ADVANCED_LIMITS.timeoutMs
  const maxBytes = options.maxResponseBytes ?? ISP_ADVANCED_LIMITS.responseBytes
  const retries = options.maxRetries ?? ISP_ADVANCED_LIMITS.retries
  const sampleLimit = options.sampleLimit ?? 3
  const delay = options.retryDelayMs ?? 200
  // Node process.env has a special prototype; accept its identity, not arbitrary
  // caller prototypes. No env values are inspected until the guarded request.
  if ((env !== process.env && !object(env)) || typeof http !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > ISP_ADVANCED_LIMITS.timeoutMs
    || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > ISP_ADVANCED_LIMITS.responseBytes
    || !Number.isInteger(retries) || retries < 0 || retries > 2 || ![3, 5].includes(sampleLimit)
    || !Number.isSafeInteger(delay) || delay < 0 || delay > 1000) fail('ISP_ADVANCED_OPTIONS_INVALID')
  async function execute<T>(url: URL, callerSignal: AbortSignal | undefined, decode: (text: string, type: string, attempts: number, httpStatus: number, responseBytes: number) => T, retryLimit = retries, captureHttp = false): Promise<T> {
    const configure = mode === 'production' ? productionConfiguration : configuration
    configure(env) // reject before queue/fetch, rechecked after waiting and EACH retry
    const controller = new AbortController()
    const signal = controller.signal
    const callerAbort = () => controller.abort(new IspAdvancedError('ISP_ADVANCED_ABORTED'))
    callerSignal?.addEventListener('abort', callerAbort, { once: true })
    if (callerSignal?.aborted) callerAbort()
    const timer = setTimeout(() => controller.abort(new IspAdvancedError('ISP_ADVANCED_TIMEOUT')), timeoutMs)
    let release: (() => void) | undefined
    try {
      release = await acquire(signal)
      for (let attempt = 1; ; attempt++) {
        if (signal.aborted) throw abortError(signal)
        let config = configure(env)
        if (mode === 'production') {
          try {
            // Lazy real native guard: importing this transport in staging never opens DB.
            // Recheck live DB/user identity before EVERY attempt, including retries.
            const { assertFinanceRuntimeReady } = require('../finanzas/finance-runtime-safety') as typeof import('../finanzas/finance-runtime-safety')
            await abortable(assertFinanceRuntimeReady(), signal)
          } catch {
            if (signal.aborted) throw abortError(signal)
            fail('ISP_ADVANCED_PRODUCTION_RUNTIME_REQUIRED')
          }
          if (signal.aborted) throw abortError(signal)
          config = configure(env) // reject configuration changes during identity await
        }
        let response: Response | undefined, retryAfter = 0
        try {
          // No caller headers, cookies, method/URL override, body or legacy creds.
          const pending = http(url, { method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit',
            headers: { Authorization: `Basic ${Buffer.from(`${config.user}:${config.password}`, 'utf8').toString('base64')}`,
              'CF-Access-Client-Id': config.accessId, 'CF-Access-Client-Secret': config.accessSecret,
              Accept: 'application/json', 'Cache-Control': 'no-store' }, signal })
          // If a nonconforming injected fetch resolves after abort, discard its body.
          void pending.then(r => { if (signal.aborted) cancelBody(r) }, () => undefined)
          response = await abortable(pending, signal)
        } catch (error) {
          if (signal.aborted) throw abortError(signal)
          const cause = error && typeof error === 'object' ? (error as { cause?: unknown }).cause : undefined
          // Native undici causes are Error instances (not plain JSON objects).
          const details = cause && typeof cause === 'object' ? cause as { code?: unknown; message?: unknown } : undefined
          const code = details?.code
          const redirect = details?.message === 'unexpected redirect'
          if (redirect) fail('ISP_ADVANCED_REDIRECT')
          if (!['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(String(code)) || attempt > retryLimit) fail('ISP_ADVANCED_NETWORK_ERROR')
        }
        if (response) {
          if (response.redirected || response.status >= 300 && response.status < 400) { cancelBody(response); fail('ISP_ADVANCED_REDIRECT') }
          if ([401, 403].includes(response.status)) { cancelBody(response); fail('ISP_ADVANCED_ACCESS_DENIED') }
          if (![429, 502, 503, 504].includes(response.status)) {
            if (!response.ok) {
              cancelBody(response)
              if(captureHttp)throw new IspAdvancedError('ISP_ADVANCED_HTTP_ERROR',responseEvidence('',(response.headers.get('content-type')??'').split(';')[0],response.status))
              fail('ISP_ADVANCED_HTTP_ERROR')
            }
            const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
            try {
              const { text, bytes } = await boundedText(response, signal, maxBytes)
              if (signal.aborted) throw abortError(signal)
              const decoded = decode(text, type, attempt, response.status, bytes)
              if (signal.aborted) throw abortError(signal)
              return decoded
            } catch (error) {
              if (signal.aborted) throw abortError(signal)
              if (error instanceof IspAdvancedError) throw error
              fail('ISP_ADVANCED_RESPONSE_INVALID')
            }
          }
          const after = response.headers.get('retry-after')
          if (after && /^\d+$/.test(after)) retryAfter = Math.min(Number(after) * 1000, 1000)
          else if (after) { const date = Date.parse(after); if (Number.isFinite(date)) retryAfter = Math.max(0, Math.min(date - Date.now(), 1000)) }
          cancelBody(response)
          if (attempt > retryLimit) {
            if(captureHttp)throw new IspAdvancedError('ISP_ADVANCED_HTTP_ERROR',responseEvidence('',(response.headers.get('content-type')??'').split(';')[0],response.status))
            fail('ISP_ADVANCED_HTTP_ERROR')
          }
        }
        await abortable(new Promise<void>(resolve => {
          const wait = setTimeout(resolve, Math.max(retryAfter, Math.min(delay * attempt, 1000)))
          signal.addEventListener('abort', () => { clearTimeout(wait); resolve() }, { once: true })
        }), signal)
      }
    } catch (error) {
      if (error instanceof IspAdvancedError && error.code === 'ISP_ADVANCED_RESPONSE_TOO_LARGE') controller.abort(error)
      if (error instanceof IspAdvancedError) throw error
      return fail('ISP_ADVANCED_NETWORK_ERROR')
    } finally { clearTimeout(timer); callerSignal?.removeEventListener('abort', callerAbort); release?.() }
  }
  return Object.freeze({
    readMaterialTarget(request: IspMaterialTargetRequest) {
      exactKeys(request, ['objetivo', 'variante', 'pagina'])
      if (!Number.isSafeInteger(request.objetivo) || request.objetivo < 1 || request.objetivo > materialTargets.length
        || !(ISP_MATERIAL_TARGET_VARIANTS as readonly unknown[]).includes(request.variante)
        || (isIspMaterialPageVariant(request.variante) ? request.pagina !== undefined : ![0, 1].includes(request.pagina ?? 0))) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
      const [numero, periodo, pageHint, identity] = materialTargets[request.objetivo - 1]
      const filtered = !isIspMaterialPageVariant(request.variante)
      const [year, month] = periodo.split('-').map(Number)
      const url = target('facturas_avanzadas', { query: { mostrar: filtered ? 1 : 100,
        pagina: filtered ? request.pagina ?? 0 : pageHint, orden: 'ASC', fecha_inicio: `${periodo}-01`,
        fecha_fin: `${periodo}-${new Date(Date.UTC(year, month, 0)).getUTCDate()}` } }, 100, true)
      // Tres ensayos explícitos de proyección: mismo mes/página acreditados,
      // sin filtro global ni fallback/retry. PDF p96 acredita strings, NO encoding.
      const detail = bookDetailPresets['material-v1'].split(',')
      if (request.variante === 'pagina-array') {
        for (const field of detail) url.searchParams.append('campos_detalle[]', field)
        for (const field of ISP_MATERIAL_HEADER_FIELDS) url.searchParams.append('campos_cabecera[]', field)
      } else if (request.variante === 'pagina-json') {
        url.searchParams.set('campos_detalle', JSON.stringify(detail))
        url.searchParams.set('campos_cabecera', JSON.stringify(ISP_MATERIAL_HEADER_FIELDS))
      } else {
        url.searchParams.set('campos_detalle', request.variante === 'pagina-solo-costo' ? 'precio_costo' : bookDetailPresets['material-v1'])
        if (request.variante === 'pagina-minima' || request.variante === 'pagina-solo-costo') url.searchParams.set('campos_cabecera', ISP_MATERIAL_HEADER_FIELDS.join(','))
      }
      // PDF local v2026-09 p96 acredita parámetros GET. Nombres de cabecera
      // corroborados en piloto previo. Eficacia del filtro/CSV sigue por medir.
      if (filtered) {
        url.searchParams.set('filtrar', 'factura')
        url.searchParams.set('valor_filtro', numero)
        url.searchParams.set('simbolo_filtro', '=')
        if (request.variante === 'numero-minimo') url.searchParams.set('campos_cabecera', ISP_MATERIAL_HEADER_FIELDS.join(','))
      }
      return execute(url, undefined, (text, type, attempts, httpStatus, bytes) => {
        let phase: NonNullable<IspAdvancedResponseEvidence['materialTarget']>['phase'] = 'CONTENT_TYPE'
        let extractedRows: number | null = null, numberMatches: number | null = null,
          rowLimitSatisfied: boolean | null = null, identityMatch: boolean | null = null, identityChecked = false
        try {
          if (type !== 'application/json' && !/^application\/[a-z0-9.+_-]+\+json$/.test(type) && type !== 'text/html') fail('ISP_ADVANCED_RESPONSE_INVALID')
          phase = 'JSON_PARSE'
          const decoded = JSON.parse(text)
          phase = 'EXTRACT'
          const extracted = extract(decoded, 'facturas_avanzadas')
          extractedRows = extracted.records.length
          const matches = extracted.records.filter(row => Object.getOwnPropertyDescriptor(row, 'factura')?.value === numero)
          numberMatches = matches.length
          rowLimitSatisfied = extractedRows <= (filtered ? 1 : 100)
          phase = 'ROW_LIMIT'
          if (!rowLimitSatisfied) fail('ISP_ADVANCED_RESPONSE_INVALID')
          phase = 'NUMBER_MATCH'
          if (matches.length !== 1) fail('ISP_ADVANCED_RESPONSE_INVALID')
          phase = 'IDENTITY_MATCH'; identityChecked = true
          const { materialTargetIdentityMatches } = require('./isp-material-probe') as typeof import('./isp-material-probe')
          identityMatch = materialTargetIdentityMatches(matches[0], numero, identity)
          if (!identityMatch) fail('ISP_ADVANCED_RESPONSE_INVALID')
          return result('facturas_avanzadas', matches, extracted.envelope, attempts, 1, bytes)
        } catch (error) {
          // Mismo saneador ya usado en libro: ninguna excepción upstream/raw ni
          // factura/fecha/base sale. null distingue no comprobado de mismatch.
          throw new IspAdvancedError(error instanceof IspAdvancedError ? error.code : 'ISP_ADVANCED_RESPONSE_INVALID',
            Object.freeze({ ...responseEvidence(text, type, httpStatus), materialTarget: Object.freeze({ phase,
              extractedRows, rowLimitSatisfied, numberMatches, uniqueNumberMatch: numberMatches === null ? null : numberMatches === 1,
              identityChecked, identityMatch, responseBytes: bytes }) }))
        }
      }, 0)
    },
    readBookPage(operation: 'clientes' | 'contratos_todos' | 'facturas_avanzadas', page: IspBookPage) {
      if (!['clientes','contratos_todos','facturas_avanzadas'].includes(operation)) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
      exactKeys(page,['pagina','periodo','campos','mostrar'])
      if (!Number.isSafeInteger(page.pagina)||page.pagina<0||page.pagina>(page.campos==='billed-match-v2'&&page.mostrar===1?999:200)) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
      if (operation==='facturas_avanzadas' ? !/^2026-(0[1-9]|1[0-2])$/.test(page.periodo||'') : page.periodo!==undefined) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
      if(page.campos!==undefined&&(operation!=='facturas_avanzadas'||typeof page.campos!=='string'||!Object.hasOwn(bookDetailPresets,page.campos)))fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
      if(page.mostrar!==undefined&&(operation!=='facturas_avanzadas'||(page.campos==='billed-match-v2'?![1,10,25].includes(page.mostrar):page.campos!=='billed-lines-v1'||![10,20].includes(page.mostrar))))fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
      if(page.campos==='billed-match-v2'&&page.mostrar===undefined)fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
      const individual=page.campos==='billed-match-v2'&&page.mostrar===1
      const query:Record<string,string|number>={mostrar:100,pagina:individual&&page.pagina>200?0:page.pagina,orden:'ASC'}
      if(operation==='facturas_avanzadas') {
        const [year,month]=page.periodo!.split('-').map(Number)
        query.fecha_inicio=`${page.periodo}-01`
        query.fecha_fin=`${page.periodo}-${new Date(Date.UTC(year,month,0)).getUTCDate()}`
      }
      const url=target(operation,{query},100,true)
      // Qualified 1-document v2 only; generic comparison pagination remains <=200.
      if(individual)url.searchParams.set('pagina',String(page.pagina))
      // PR25 10/12: sólo lotes cerrados del billed autorizado; target() y todos
      // los filtros/campos se validan primero. No mostrar libre ni otros presets.
      if(page.mostrar!==undefined)url.searchParams.set('mostrar',String(page.mostrar))
      // Parámetro GET documentado: preset literal, nunca nombre/campo del caller.
      // El formato CSV aún requiere acreditar el shape real antes del adaptador.
      if(page.campos!==undefined)url.searchParams.set('campos_detalle',bookDetailPresets[page.campos])
      // Ambos presets de cantidades usan la proyección ya acreditada, sin filtros.
      const billed=page.campos==='billed-lines-v1'||page.campos==='billed-match-v2'
      if(billed)url.searchParams.set('campos_cabecera','factura,fecha,base_imponible,base_imponible_operacion')
      return execute(url,undefined,(text,type,attempts,httpStatus)=>{
        try {
          if(type!=='application/json'&&!/^application\/[a-z0-9.+_-]+\+json$/.test(type)&&type!=='text/html') fail('ISP_ADVANCED_RESPONSE_INVALID')
          // Mismo marcador RO acreditado que en contraste. No acredita por sí
          // solo el fin del libro: el consumidor debe corroborar páginas y estabilidad.
          const terminalText=text.replace(/<\/?(?:br|b|strong|p)\s*\/?>/gi,'').trim()
          const empty=terminalText.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
          if (/^(?:no (?:hay|existen|se han encontrado|se encontraron) (?:datos|resultados|registros)(?: (?:que mostrar|para mostrar)| (?:para|con) (?:los |la |el )?(?:parametros|criterios|busqueda|consulta)(?: (?:de busqueda|especificados|indicados|realizada))?| para el (?:filtro|listado|rango|periodo) (?:solicitado|seleccionado|indicado|actual|aplicado))?|la consulta no ha devuelto (?:ningun )?resultado)[.!]?$/.test(empty)) return result(operation,[],'TERMINAL_MESSAGE',attempts,100)
          const extracted=extract(JSON.parse(text),operation)
          if(extracted.records.length>(page.mostrar??100)) fail('ISP_ADVANCED_RESPONSE_INVALID')
          return result(operation,extracted.records,extracted.envelope,attempts,page.mostrar??100)
        } catch(error) {
          const code=error instanceof IspAdvancedError?error.code:'ISP_ADVANCED_RESPONSE_INVALID'
          const evidence=responseEvidence(text,type,httpStatus)
          if(code==='ISP_ADVANCED_RESPONSE_INVALID'&&page.pagina>0&&isIspObservedBookTerminal(operation,page.pagina,evidence)) return result(operation,[],'TERMINAL_MESSAGE',attempts,100)
          throw new IspAdvancedError(code,evidence)
        }
      },billed?0:retries,billed)
    },
    readComparisonPage(operation: IspComparisonOperation, page: IspComparisonPage) {
      if (!(ISP_COMPARISON_OPERATIONS as readonly unknown[]).includes(operation)) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
      exactKeys(page, ['pagina', 'periodo'])
      if (!Number.isSafeInteger(page.pagina) || page.pagina < 0 || page.pagina > 200) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
      const financial = !['clientes', 'contratos_todos'].includes(operation)
      if (financial ? !['2026-10', '2026-11'].includes(page.periodo || '') : page.periodo !== undefined) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
      const query: Record<string, string | number> = { mostrar: 100, pagina: page.pagina }
      if (operation === 'efectos') { query.order = 'ASC'; query.tipo = 'Ventas' }
      else if (operation !== 'facturacion') query.orden = 'ASC'
      if (financial) {
        query.fecha_inicio = `${page.periodo}-01`
        query[operation === 'facturacion' ? 'fecha_din' : 'fecha_fin'] = `${page.periodo}-${page.periodo === '2026-10' ? '31' : '30'}`
      }
      const url = target(operation, { query }, 100, true)
      return execute(url, undefined, (text, type, attempts, httpStatus) => {
        try {
          if (type !== 'application/json' && !/^application\/[a-z0-9.+_-]+\+json$/.test(type) && type !== 'text/html') fail('ISP_ADVANCED_RESPONSE_INVALID')
          // Solo etiquetas de formato sin atributos; jamás una página HTML.
          const terminalText = text.replace(/<\/?(?:br|b|strong|p)\s*\/?>/gi, '').trim()
          const empty = terminalText.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
          // No autoriza arrays vacíos por error genérico/HTML/auth. Un marcador
          // explícito queda distinguido; el extractor debe corroborar fin y estabilidad.
          if (/^(?:no (?:hay|existen|se han encontrado|se encontraron) (?:datos|resultados|registros)(?: (?:que mostrar|para mostrar)| (?:para|con) (?:los |la |el )?(?:parametros|criterios|busqueda|consulta)(?: (?:de busqueda|especificados|indicados|realizada))?| para el (?:filtro|listado|rango|periodo) (?:solicitado|seleccionado|indicado|actual|aplicado))?|la consulta no ha devuelto (?:ningun )?resultado)[.!]?$/.test(empty)) return result(operation, [], 'TERMINAL_MESSAGE', attempts, 100)
          const extracted = extract(JSON.parse(text), operation)
          // Si el servidor ignora mostrar no truncar silenciosamente ni inferir completitud.
          if (extracted.records.length > 100) fail('ISP_ADVANCED_RESPONSE_INVALID')
          return result(operation, extracted.records, extracted.envelope, attempts, 100)
        } catch (error) {
          throw new IspAdvancedError(error instanceof IspAdvancedError ? error.code : 'ISP_ADVANCED_RESPONSE_INVALID', responseEvidence(text, type, httpStatus))
        }
      })
    },
    read(operation: IspAdvancedOperation, request: IspAdvancedRequest = {}) {
      // Keep a single requested page. No completeness inference from a short page.
      const url = target(operation, request, sampleLimit)
      const limit = Math.min(sampleLimit, Number(url.searchParams.get('mostrar') ?? sampleLimit))
      return execute(url, request.signal, (text, type, attempts, httpStatus) => {
        try {
          // Acreditado 30/11 en el host fijo: clientes/facturas devuelven JSON
          // con Content-Type text/html. Solo cambia el encabezado aceptado;
          // JSON.parse + extract siguen rechazando HTML, errores y shapes ajenos.
          if (type !== 'application/json' && !/^application\/[a-z0-9.+_-]+\+json$/.test(type) && type !== 'text/html') fail('ISP_ADVANCED_RESPONSE_INVALID')
          const extracted = extract(JSON.parse(text), operation)
          return result(operation, extracted.records, extracted.envelope, attempts, limit)
        } catch (error) {
          throw new IspAdvancedError(error instanceof IspAdvancedError ? error.code : 'ISP_ADVANCED_RESPONSE_INVALID', responseEvidence(text, type, httpStatus))
        }
      })
    },
    healthz(request: Readonly<{ signal?: AbortSignal }> = {}) {
      exactKeys(request, ['signal'])
      if (!signalValid(request.signal)) fail('ISP_ADVANCED_REQUEST_NOT_ALLOWED')
      return execute(new URL('/healthz', ISP_ADVANCED_BASE_URL), request.signal, (text, type, attempts) => {
        // nginx health may be plain 'ok'; arbitrary text/HTML is never success.
        if (type === 'text/plain' && /^ok\r?\n?$/.test(text)) return Object.freeze({ operation: 'healthz' as const, status: 'TRANSPORT_OK' as const, attempts })
        if (type !== 'application/json') fail('ISP_ADVANCED_RESPONSE_INVALID')
        const value = JSON.parse(text)
        // Exact current nginx fixture: proves the bridge only, NOT ISP access.
        if (object(value) && value.estado === 'PUENTE_LOCAL_OK' && value.isp_verificado === false
          && Object.keys(value).length === 2 && Object.keys(value).every(k => ['estado', 'isp_verificado'].includes(k))) {
          return Object.freeze({ operation: 'healthz' as const, status: 'TRANSPORT_OK' as const, attempts })
        }
        if (!object(value) || remoteError(value) || !['ok', 'healthy'].includes(String(value.status))
          || Object.keys(value).some(k => k !== 'status')) fail('ISP_ADVANCED_RESPONSE_INVALID')
        return Object.freeze({ operation: 'healthz' as const, status: 'TRANSPORT_OK' as const, attempts })
      })
    },
  })
}
