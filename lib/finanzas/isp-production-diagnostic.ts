import 'server-only'

type IspDiagnosticReason = 'TIMEOUT' | 'DNS' | 'TLS' | 'CLOUDFLARE_ACCESS' | 'ISP_401' | 'HTTP_401_NO_ATRIBUIDO' | 'HTTP_403_NO_ATRIBUIDO' | 'VARIABLE_AUSENTE' | 'VARIABLE_INVALIDA' | 'REDIRECCION' | 'ERROR_RED' | 'ENTORNO_NO_APROBADO' | 'BD' | 'RESPUESTA_INVALIDA' | 'HTTP' | 'OK'
const ISP_HOST = 'isp.internetpanel.net' as const
const ISP_URL = 'https://isp.internetpanel.net/api/clientes?mostrar=1&pagina=1&orden=id'
const KEYS = ['ISPGESTION_ADVANCED_USER', 'ISPGESTION_ADVANCED_PASSWORD', 'ISPGESTION_CF_ACCESS_CLIENT_ID', 'ISPGESTION_CF_ACCESS_CLIENT_SECRET'] as const
type SafeResponse = Readonly<{
  contentType: string | null
  tituloHtml: string | null
  urlFinalAccess: boolean
  redireccionAccess: boolean
  ruta: '/api/clientes'
  inicioCuerpo: string | null
}>
export type IspDiagnosticResult = Readonly<{
  estado: 'conecta' | 'no conecta'
  codigoHttp: number | null
  motivo: IspDiagnosticReason
  host: typeof ISP_HOST
  variables: Readonly<Record<typeof KEYS[number], boolean>>
  sintaxisValida?: false
  respuesta?: SafeResponse
}>
const SAFE_MIMES = new Set(['text/html', 'application/xhtml+xml', 'application/json', 'application/problem+json', 'text/plain', 'application/octet-stream'])
const SAFE_TITLES = new Set(['Sign in · Cloudflare Access', 'Sign in | Cloudflare Access', 'Sign in ・ Cloudflare Access', 'Login', 'Inicio', 'Inicio de sesión', 'Iniciar sesión', 'ISPGestión', 'Internet Panel', 'Just a moment...', 'Attention Required | Cloudflare', 'Forbidden', 'Unauthorized'])
const SAFE_ERRORS = new Set(['Forbidden', 'Unauthorized', 'Access denied', 'Bad Gateway', 'Service Unavailable', 'Internal Server Error'])
const TIMEOUT_CODES = new Set(['UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ETIMEDOUT'])
const DNS_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN'])
const TLS_CODES = new Set(['CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'CERT_REVOKED', 'CERT_UNTRUSTED', 'CERT_REJECTED', 'CERT_SIGNATURE_FAILURE', 'CERT_CHAIN_TOO_LONG', 'CERT_INVALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_TLS_CERT_SIGNATURE_ALGORITHM_UNSUPPORTED', 'ERR_SSL_WRONG_VERSION_NUMBER', 'ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE'])
let inFlight: Promise<IspDiagnosticResult> | null = null

function responseMetadata(response: Response): SafeResponse {
  let contentType: string | null = null
  let urlFinalAccess = false
  let redireccionAccess = false
  // Only closed MIME constants and literal-presence booleans leave function memory.
  // These flags are hints, not attribution and never affect reason classification.
  try {
    const mime = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase()
    if (SAFE_MIMES.has(mime)) contentType = mime
    urlFinalAccess = /cloudflareaccess|cf-access/i.test(response.url || '')
    redireccionAccess = /cloudflareaccess|cf-access/i.test(response.headers.get('location') || '')
  } catch { /* Nonstandard metadata fails closed; never return raw headers or URLs. */ }
  return { contentType, tituloHtml: null, urlFinalAccess, redireccionAccess, ruta: '/api/clientes', inicioCuerpo: null }
}

function decodedForScreening(text: string): string | null {
  const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', middot: '·', colon: ':', sol: '/', commat: '@', Tab: '\t', NewLine: '\n' }
  try {
    // Bounded decoding of common reflection encodings, never used to open the output grammar.
    for (let pass = 0; pass < 3; pass++) {
      const previous = text
      text = text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (raw, entity: string) => {
        if (entity[0] !== '#') return entities[entity] ?? raw
        const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1))
        return code <= 0x10ffff ? String.fromCodePoint(code) : raw
      })
      text = text.replace(/(?:%[0-9a-f]{2})+/gi, encoded => decodeURIComponent(encoded))
      text = text.replace(/\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, (_, unicode: string, hex: string) => String.fromCharCode(parseInt(unicode || hex, 16)))
      if (text === previous) break
    }
    if (/&(?:#|[a-z]+;)|%[0-9a-f]{2}|\\|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/i.test(text)) return null
    return text
  } catch { return null }
}

function safeCandidate(raw: string, env: NodeJS.ProcessEnv): string | null {
  const decoded = decodedForScreening(raw)
  if (decoded === null) return null
  // Reflection screening is additional defence; acceptance still requires a CLOSED title/prefix.
  const basic = env.ISPGESTION_ADVANCED_USER! + ':' + env.ISPGESTION_ADVANCED_PASSWORD!
  const values = [...KEYS.map(key => env[key]!), basic, 'Basic ' + Buffer.from(basic, 'utf8').toString('base64')]
  for (const value of values) {
    const decodedValue = decodedForScreening(value)
    const encoded = Buffer.from(value, 'utf8').toString('base64')
    const latin = Buffer.from(value, 'latin1').toString('base64')
    const forms = [value, value.trim(), decodedValue, encoded, encoded.replace(/=+$/, ''), encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), latin, latin.replace(/=+$/, '')]
    if (forms.some(form => !!form && (raw.includes(form) || decoded.includes(form) || decoded.replace(/[ \t\r\n]+/g, ' ').trim().includes(form)))) return null
  }
  return decoded
}

function safeBodyMetadata(metadata: SafeResponse, raw: string, env: NodeJS.ProcessEnv): SafeResponse {
  if (metadata.contentType === 'text/plain') return SAFE_ERRORS.has(raw) && safeCandidate(raw, env) !== null ? { ...metadata, inicioCuerpo: raw } : metadata
  if (metadata.contentType !== 'text/html' && metadata.contentType !== 'application/xhtml+xml') return metadata
  if (!/^(?:<!doctype html>|<html(?:>|[ \t\r\n]))/i.test(raw)) return metadata
  // Candidates are independent: form/input/script/PII after them is never emitted or used
  // to discard an otherwise closed title or structural prefix. JSON gets neither field.
  const titles = [...raw.matchAll(/<title>([^<>]{1,512})<\/title>/gi)]
  const candidate = titles.length === 1 ? safeCandidate(titles[0][1], env) : null
  const title = candidate?.replace(/[ \t\r\n]+/g, ' ').trim() ?? null
  const tituloHtml = title !== null && SAFE_TITLES.has(title) ? title : null
  // Validate COMPLETE structural tokens covering character 80, not a chopped attribute.
  // Unknown attributes and non-allowlisted lang values cannot enter the preview.
  const token = /(?:<!doctype html>|<html(?:[ \t\r\n]+lang=(?:"(?:en|es|ca|pt|fr|de|it|en-us|en-gb|es-es|pt-br)"|'(?:en|es|ca|pt|fr|de|it|en-us|en-gb|es-es|pt-br)'))?>|<head>|<meta[ \t\r\n]+charset=(?:"utf-8"|'utf-8')[ \t\r\n]*\/?>|[ \t\r\n]+)/iy
  let end = 0
  const length = Math.min(80, raw.length)
  while (end < length) {
    token.lastIndex = end
    const match = token.exec(raw)
    if (!match) break
    end = token.lastIndex
  }
  const inicioCuerpo = end >= length && length > 0 && safeCandidate(raw.slice(0, end), env) !== null ? raw.slice(0, 80) : null
  return { ...metadata, tituloHtml, inicioCuerpo }
}

function transportReason(error: unknown): IspDiagnosticReason {
  // Never inspect message, stack, arbitrary nested causes, URLs or response text.
  try {
    const directCode = error && typeof error === 'object' && 'code' in error ? error.code : null
    if (typeof directCode === 'string' && TIMEOUT_CODES.has(directCode)) return 'TIMEOUT'
    const cause = error && typeof error === 'object' && 'cause' in error ? error.cause : null
    const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : null
    if (typeof code === 'string' && TIMEOUT_CODES.has(code)) return 'TIMEOUT'
    if (typeof code === 'string' && DNS_CODES.has(code)) return 'DNS'
    if (typeof code === 'string' && TLS_CODES.has(code)) return 'TLS'
  } catch { /* Nonstandard error getters are not evidence and cannot escape. */ }
  return 'ERROR_RED'
}

function accessEvidence(headers: Headers): boolean {
  // A generic server:cloudflare is NOT Access evidence (the ISP also uses it).
  if (['cf-access-denied-reason', 'cf-access-error', 'cf-access-login-required'].some(key => headers.has(key))) return true
  const location = headers.get('location')
  if (!location) return false
  try {
    const url = new URL(location, ISP_URL)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
    return url.hostname === 'cloudflareaccess.com' || url.hostname.endsWith('.cloudflareaccess.com')
      || (url.hostname === ISP_HOST && /^\/cdn-cgi\/access\/(?:login|authchallenge)(?:\/|$)/i.test(url.pathname))
  } catch { return false }
}

async function probe(): Promise<IspDiagnosticResult> {
  const env = process.env
  const variables = Object.fromEntries(KEYS.map(key => [key, typeof env[key] === 'string' && !!env[key]!.trim()])) as Record<typeof KEYS[number], boolean>
  let respuesta: SafeResponse | undefined
  const failed = (motivo: IspDiagnosticReason, codigoHttp: number | null = null): IspDiagnosticResult => ({ estado: 'no conecta', codigoHttp, motivo, host: ISP_HOST, variables, ...(respuesta ? { respuesta } : {}) })
  if (env.VERCEL_ENV !== 'production' || env.FINANCE_STAGING_SANDBOX === '1') return failed('ENTORNO_NO_APROBADO')
  if (KEYS.some(key => !variables[key])) return failed('VARIABLE_AUSENTE')
  if (KEYS.some(key => /[\u0000-\u001f\u007f]/.test(env[key]!)) || env.ISPGESTION_ADVANCED_USER!.includes(':')
    || KEYS.slice(2).some(key => /[^\u0020-\u00ff]/.test(env[key]!))) return { ...failed('VARIABLE_INVALIDA'), sintaxisValida: false }
  const controller = new AbortController()
  let codigoHttp: number | null = null
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let response: Response | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<IspDiagnosticResult>(resolve => {
    timer = setTimeout(() => { controller.abort(); resolve(failed('TIMEOUT', codigoHttp)) }, 15_000)
  })
  const operation = (async (): Promise<IspDiagnosticResult> => {
    try {
      response = await fetch(ISP_URL, {
        method: 'GET', redirect: 'manual', cache: 'no-store', credentials: 'omit', signal: controller.signal,
        headers: {
          Authorization: 'Basic ' + Buffer.from(env.ISPGESTION_ADVANCED_USER + ':' + env.ISPGESTION_ADVANCED_PASSWORD, 'utf8').toString('base64'),
          'CF-Access-Client-Id': env.ISPGESTION_CF_ACCESS_CLIENT_ID!,
          'CF-Access-Client-Secret': env.ISPGESTION_CF_ACCESS_CLIENT_SECRET!,
          Accept: 'application/json', 'Cache-Control': 'no-store',
        },
      })
      codigoHttp = response.status
      respuesta = responseMetadata(response)
      if (controller.signal.aborted) return failed('TIMEOUT', codigoHttp)
      if (response.redirected) return failed('REDIRECCION', codigoHttp)
      const jsonMime = /^application\/(?:json|[a-z0-9.+-]+\+json)(?:;|$)/i.test(response.headers.get('content-type') || '')
      if (codigoHttp !== 200) {
        if (accessEvidence(response.headers)) return failed('CLOUDFLARE_ACCESS', codigoHttp)
        if (codigoHttp >= 300 && codigoHttp < 400) return failed('REDIRECCION', codigoHttp)
        if (codigoHttp === 401) return failed(jsonMime && /^Basic(?:[ \t]|$)/i.test(response.headers.get('www-authenticate') || '') ? 'ISP_401' : 'HTTP_401_NO_ATRIBUIDO', codigoHttp)
        if (codigoHttp === 403) return failed('HTTP_403_NO_ATRIBUIDO', codigoHttp)
        return failed('HTTP', codigoHttp)
      }
      const size = response.headers.get('content-length')
      if (size !== null && (!/^\d+$/.test(size) || Number(size) > 100_000)) return failed('RESPUESTA_INVALIDA', codigoHttp)
      reader = response.body?.getReader()
      if (!reader) return failed('RESPUESTA_INVALIDA', codigoHttp)
      const buffers: Uint8Array[] = []
      let bytes = 0
      for (;;) {
        const part = await reader.read()
        if (controller.signal.aborted) return failed('TIMEOUT', codigoHttp)
        if (part.done) break
        bytes += part.value.byteLength
        if (bytes > 100_000) return failed('RESPUESTA_INVALIDA', codigoHttp)
        buffers.push(part.value)
      }
      // Body exists only in bounded function memory; never returned, logged or persisted.
      let body: unknown
      try {
        const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(buffers))
        if (!jsonMime) {
          respuesta = safeBodyMetadata(respuesta, raw, env)
          return failed('RESPUESTA_INVALIDA', codigoHttp)
        }
        body = JSON.parse(raw)
      } catch { return failed('RESPUESTA_INVALIDA', codigoHttp) }
      const object = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
      if (object && (object.error || object.errores || object.success === false || object.ok === false)) return failed('RESPUESTA_INVALIDA', codigoHttp)
      const records = Array.isArray(body) ? body : object && [object.data, object.datos, object.clientes, object.resultados].find(Array.isArray)
      if (!records || records.length > 1) return failed('RESPUESTA_INVALIDA', codigoHttp)
      return { estado: 'conecta', codigoHttp, motivo: 'OK', host: ISP_HOST, variables, respuesta }
    } catch (error) { return failed(controller.signal.aborted ? 'TIMEOUT' : transportReason(error), codigoHttp) }
  })()
  try { return await Promise.race([operation, timeout]) }
  finally {
    if (timer !== undefined) clearTimeout(timer)
    controller.abort()
    try {
      if (reader) { void reader.cancel().catch(() => undefined) }
      else if (response?.body && !response.body.locked) { void response.body.cancel().catch(() => undefined) }
    } catch { /* Cleanup cannot replace the closed DTO with a raw error. */ }
  }
}

/** Called only after the route's real-session/live-admin/read-only runtime checks.
 * Single-flight is instance-local, NOT a serverless-wide or durable one-GET claim.
 * No retained result, retries, imports, DB writes, activation or other endpoints. */
export function diagnoseProductionIsp(): Promise<IspDiagnosticResult> {
  if (inFlight) return inFlight
  const current = probe()
  inFlight = current
  void current.finally(() => { if (inFlight === current) inFlight = null })
  return current
}
