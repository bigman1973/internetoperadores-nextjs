import manifest from './manifest.json'

export const SUPPORT_HEAD_TIMEOUT_MS = 8_000
const PRODUCTION_DOWNLOADS = 'https://www.internetoperadores.com/descargas/soporte-remoto/'
export const SUPPORT_DOWNLOAD_MANIFEST = Object.freeze(manifest.map(entry => Object.freeze({
  filename: entry.filename, bytes: entry.bytes, sha256: entry.sha256,
})))

export type SupportEnvironment = Readonly<Record<string, string | undefined>>
export type SupportCheckCode = 'OK' | 'HTTP_STATUS' | 'SIZE_MISMATCH' | 'INVALID_SIZE' | 'NETWORK_ERROR' | 'TIMEOUT'
export type SupportDownloadResult = {
  filename: string
  bytes: number
  /** Referencia del manifiesto; HEAD NO calcula ni acredita el hash del contenido. */
  sha256: string
  httpStatus: number | null
  observedBytes: number | null
  code: SupportCheckCode
}
export type SupportDownloadCheck = {
  schemaVersion: 1
  environment: 'production'
  day: string
  startedAt: string
  completedAt: string
  results: SupportDownloadResult[]
  ok: boolean
}
export type SupportDownloadFetcher = (url: string, init: RequestInit) => Promise<Pick<Response, 'status' | 'headers'>>
export type SupportClock = Date | (() => Date)

/** Guardia local antes de importar Prisma o efectuar I/O. No exige nuevas variables. */
export function supportDownloadProductionEnabled(env: SupportEnvironment = process.env): boolean {
  return env.VERCEL_ENV === 'production' && env.VERCEL_GIT_COMMIT_REF === 'main'
    && (env.VERCEL_TARGET_ENV === undefined || env.VERCEL_TARGET_ENV === 'production')
    && env.FINANCE_STAGING_SANDBOX !== '1' && env.FINANCE_DEPLOYMENT_READ_ONLY !== '1'
}

export function requireSupportDownloadConfig(env: SupportEnvironment = process.env): void {
  let productionDatabase = false
  try {
    const url = new URL(env.DATABASE_URL || '')
    productionDatabase = (url.protocol === 'postgresql:' || url.protocol === 'postgres:')
      && url.username === 'postgres' && url.pathname === '/railway' && Boolean(url.hostname)
  } catch { /* fallo cerrado, no mostrar DSN */ }
  if (!supportDownloadProductionEnabled(env) || !productionDatabase) throw new Error('M18_CONFIG_BLOCKED')
}

export function supportValidDay(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00.000Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function supportValidCheckId(value: unknown): value is string {
  return typeof value === 'string' && value.length === 36
    && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
}

export function supportMadridDay(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  const part = (name: string) => parts.find(item => item.type === name)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

function assertManifest(): void {
  if (SUPPORT_DOWNLOAD_MANIFEST.length !== 6 || new Set(SUPPORT_DOWNLOAD_MANIFEST.map(item => item.filename)).size !== 6
    || SUPPORT_DOWNLOAD_MANIFEST.some(item => !/^SAT_IO-[A-Z0-9_-]+\.(apk|deb|dmg|msi|exe)$/.test(item.filename)
      || !Number.isSafeInteger(item.bytes) || item.bytes <= 0 || !/^[a-f0-9]{64}$/.test(item.sha256))) {
    throw new Error('M18_INVALID_MANIFEST')
  }
}

/** Seis HEAD independientes, nunca GET/cuerpo/redirecciones. El tercer argumento es sólo una seam de pruebas.
 * now puede ser Date (reloj fijo) o una función para capturar inicio/fin reales. */
export async function runSupportDownloadCheck(
  fetcher: SupportDownloadFetcher = (url, init) => fetch(url, init),
  now: SupportClock = () => new Date(),
  env: SupportEnvironment = process.env,
): Promise<SupportDownloadCheck> {
  requireSupportDownloadConfig(env)
  assertManifest()
  const clock = () => new Date(typeof now === 'function' ? now().getTime() : now.getTime())
  const startedAt = clock().toISOString()
  const results = await Promise.all(SUPPORT_DOWNLOAD_MANIFEST.map(async entry => {
    const base: SupportDownloadResult = { ...entry, httpStatus: null, observedBytes: null, code: 'NETWORK_ERROR' }
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let expired = false
    try {
      const response = await Promise.race([
        Promise.resolve().then(() => fetcher(`${PRODUCTION_DOWNLOADS}${entry.filename}`, {
          method: 'HEAD', cache: 'no-store', redirect: 'manual', signal: controller.signal,
        })),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            expired = true
            controller.abort()
            reject(new Error('M18_HEAD_TIMEOUT'))
          }, SUPPORT_HEAD_TIMEOUT_MS)
        }),
      ])
      if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) return base
      const result = { ...base, httpStatus: response.status }
      if (response.status !== 200) return { ...result, code: 'HTTP_STATUS' as const }
      // HTML/XHTML nunca es un instalador, incluso si su longitud coincide. Sin leer el cuerpo.
      const mime = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase()
      if (mime === 'text/html' || mime === 'application/xhtml+xml') return { ...result, code: 'INVALID_SIZE' as const }
      const rawSize = response.headers.get('content-length')
      const size = rawSize !== null && /^[0-9]+$/.test(rawSize) ? Number(rawSize) : NaN
      if (!Number.isSafeInteger(size) || size <= 0) return { ...result, code: 'INVALID_SIZE' as const }
      return { ...result, observedBytes: size, code: size === entry.bytes ? 'OK' as const : 'SIZE_MISMATCH' as const }
    } catch (error) {
      const aborted = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
      return { ...base, code: expired || aborted ? 'TIMEOUT' as const : 'NETWORK_ERROR' as const }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }))
  return {
    schemaVersion: 1, environment: 'production', day: supportMadridDay(new Date(startedAt)),
    startedAt, completedAt: clock().toISOString(), results, ok: results.every(item => item.code === 'OK'),
  }
}

/** LIVE v1: sólo su contrato exacto. Nunca elimina etiquetas/procedencia TEST para convertirlas en LIVE. */
export function parseSupportDownloadCheck(value: unknown): SupportDownloadCheck | null {
  try {
    const row = (typeof value === 'string' ? JSON.parse(value) : value) as SupportDownloadCheck
    const exactKeys = (item: object, keys: string[]) => Object.keys(item).length === keys.length
      && keys.every(key => Object.prototype.hasOwnProperty.call(item, key))
    if (!row || !exactKeys(row, ['schemaVersion', 'environment', 'day', 'startedAt', 'completedAt', 'results', 'ok'])
      || row.schemaVersion !== 1 || row.environment !== 'production' || typeof row.ok !== 'boolean'
      || typeof row.startedAt !== 'string' || typeof row.completedAt !== 'string'
      || !Number.isFinite(Date.parse(row.startedAt)) || !Number.isFinite(Date.parse(row.completedAt))
      || new Date(row.startedAt).toISOString() !== row.startedAt || new Date(row.completedAt).toISOString() !== row.completedAt
      || Date.parse(row.completedAt) < Date.parse(row.startedAt)
      || row.day !== supportMadridDay(new Date(row.startedAt)) || !Array.isArray(row.results) || row.results.length !== 6) return null
    assertManifest()
    const results: SupportDownloadResult[] = []
    for (const entry of SUPPORT_DOWNLOAD_MANIFEST) {
      const matches = row.results.filter(result => result?.filename === entry.filename)
      if (matches.length !== 1) return null
      const result = matches[0]
      if (!exactKeys(result, ['filename', 'bytes', 'sha256', 'httpStatus', 'observedBytes', 'code'])
        || result.bytes !== entry.bytes || result.sha256 !== entry.sha256) return null
      const validSize = Number.isSafeInteger(result.observedBytes) && result.observedBytes! > 0
      const validStatus = Number.isInteger(result.httpStatus) && result.httpStatus! >= 100 && result.httpStatus! <= 599
      const valid = result.code === 'OK' ? result.httpStatus === 200 && result.observedBytes === entry.bytes
        : result.code === 'SIZE_MISMATCH' ? result.httpStatus === 200 && validSize && result.observedBytes !== entry.bytes
        : result.code === 'INVALID_SIZE' ? result.httpStatus === 200 && result.observedBytes === null
        : result.code === 'HTTP_STATUS' ? validStatus && result.httpStatus !== 200 && result.observedBytes === null
        : result.code === 'NETWORK_ERROR' || result.code === 'TIMEOUT' ? result.httpStatus === null && result.observedBytes === null
        : false
      if (!valid) return null
      results.push({ ...entry, httpStatus: result.httpStatus, observedBytes: result.observedBytes, code: result.code })
    }
    if (row.ok !== results.every(result => result.code === 'OK')) return null
    return { schemaVersion: 1, environment: 'production', day: row.day, startedAt: row.startedAt, completedAt: row.completedAt, results, ok: row.ok }
  } catch { return null }
}
