import 'server-only'

export type IspDiagnosticResult = Readonly<{ estado: 'conecta' | 'no conecta'; codigoHttp: number | null }>
const ISP_URL = 'https://isp.internetpanel.net/api/clientes?mostrar=1&pagina=1&orden=id'
const KEYS = ['ISPGESTION_ADVANCED_USER', 'ISPGESTION_ADVANCED_PASSWORD', 'ISPGESTION_CF_ACCESS_CLIENT_ID', 'ISPGESTION_CF_ACCESS_CLIENT_SECRET'] as const
const failed = (codigoHttp: number | null = null): IspDiagnosticResult => ({ estado: 'no conecta', codigoHttp })
let inFlight: Promise<IspDiagnosticResult> | null = null

async function probe(): Promise<IspDiagnosticResult> {
  const env = process.env
  if (env.VERCEL_ENV !== 'production' || env.FINANCE_STAGING_SANDBOX === '1') return failed()
  if (KEYS.some(key => typeof env[key] !== 'string' || !env[key]!.trim() || /[\r\n\0]/.test(env[key]!))) return failed()
  const controller = new AbortController()
  let codigoHttp: number | null = null
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let response: Response | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<IspDiagnosticResult>(resolve => {
    timer = setTimeout(() => { controller.abort(); resolve(failed(codigoHttp)) }, 15_000)
  })
  const operation = (async (): Promise<IspDiagnosticResult> => {
    try {
      response = await fetch(ISP_URL, {
        method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit', signal: controller.signal,
        headers: {
          Authorization: 'Basic ' + Buffer.from(env.ISPGESTION_ADVANCED_USER + ':' + env.ISPGESTION_ADVANCED_PASSWORD, 'utf8').toString('base64'),
          'CF-Access-Client-Id': env.ISPGESTION_CF_ACCESS_CLIENT_ID!,
          'CF-Access-Client-Secret': env.ISPGESTION_CF_ACCESS_CLIENT_SECRET!,
          Accept: 'application/json', 'Cache-Control': 'no-store',
        },
      })
      codigoHttp = response.status
      if (controller.signal.aborted || codigoHttp !== 200 || response.redirected) return failed(codigoHttp)
      if (!/^application\/(?:json|[a-z0-9.+-]+\+json)(?:;|$)/i.test(response.headers.get('content-type') || '')) return failed(codigoHttp)
      const size = response.headers.get('content-length')
      if (size !== null && (!/^\d+$/.test(size) || Number(size) > 100_000)) return failed(codigoHttp)
      reader = response.body?.getReader()
      if (!reader) return failed(codigoHttp)
      const buffers: Uint8Array[] = []
      let bytes = 0
      for (;;) {
        const part = await reader.read()
        if (controller.signal.aborted) return failed(codigoHttp)
        if (part.done) break
        bytes += part.value.byteLength
        if (bytes > 100_000) return failed(codigoHttp)
        buffers.push(part.value)
      }
      // Body exists only in bounded function memory; never returned, logged or persisted.
      const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(buffers)))
      const object = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
      if (object && (object.error || object.errores || object.success === false || object.ok === false)) return failed(codigoHttp)
      const records = Array.isArray(body) ? body : object && [object.data, object.datos, object.clientes, object.resultados].find(Array.isArray)
      if (!records || records.length > 1) return failed(codigoHttp)
      return { estado: 'conecta', codigoHttp }
    } catch { return failed(codigoHttp) }
  })()
  try { return await Promise.race([operation, timeout]) }
  finally {
    if (timer !== undefined) clearTimeout(timer)
    controller.abort()
    if (reader) { void reader.cancel().catch(() => undefined) }
    else if (response?.body && !response.body.locked) { void response.body.cancel().catch(() => undefined) }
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
