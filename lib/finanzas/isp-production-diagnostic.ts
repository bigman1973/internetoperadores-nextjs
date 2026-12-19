import 'server-only'

type IspDiagnosticReason = 'TIMEOUT' | 'DNS' | 'TLS' | 'CLOUDFLARE_ACCESS' | 'ISP_401' | 'HTTP_401_NO_ATRIBUIDO' | 'HTTP_403_NO_ATRIBUIDO' | 'VARIABLE_AUSENTE' | 'VARIABLE_INVALIDA' | 'REDIRECCION' | 'ERROR_RED' | 'ENTORNO_NO_APROBADO' | 'BD' | 'RESPUESTA_INVALIDA' | 'HTTP' | 'OK'
const ISP_HOST = 'isp.internetpanel.net' as const
const ISP_URL = 'https://isp.internetpanel.net/api/clientes?mostrar=1&pagina=1&orden=ASC'
const KEYS = ['ISPGESTION_ADVANCED_USER', 'ISPGESTION_ADVANCED_PASSWORD', 'ISPGESTION_CF_ACCESS_CLIENT_ID', 'ISPGESTION_CF_ACCESS_CLIENT_SECRET'] as const
type SafeResponse = Readonly<{
  contentType: string | null
  urlFinalAccess: boolean
  redireccionAccess: boolean
  ruta: '/api/clientes'
  longitudCuerpo: number | null
  contieneFormulario: boolean | null
  contieneLogin: boolean | null
  contienePassword: boolean | null
  contieneNoEncontrado: boolean | null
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
  return { contentType, urlFinalAccess, redireccionAccess, ruta: '/api/clientes', longitudCuerpo: null, contieneFormulario: null, contieneLogin: null, contienePassword: null, contieneNoEncontrado: null }
}

function bodyIndicators(metadata: SafeResponse, raw: string, bytes: number): SafeResponse {
  // Presence only, never proof of a cause; independent of MIME and environment values.
  // Called solely after bounded COMPLETE reading and strict UTF-8 decoding.
  return {
    ...metadata,
    longitudCuerpo: bytes,
    contieneFormulario: /<form\b/i.test(raw),
    contieneLogin: /login/i.test(raw),
    contienePassword: /password|contrasena/i.test(raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '')),
    contieneNoEncontrado: /404|not\s+found/i.test(raw),
  }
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
        respuesta = bodyIndicators(respuesta, raw, bytes)
        if (!jsonMime && respuesta.contentType !== 'text/html') return failed('RESPUESTA_INVALIDA', codigoHttp)
        // The observed ISP text/html response is accepted only as strict JSON,
        // with the same error checks and <=1-record limit as JSON MIME responses.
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
