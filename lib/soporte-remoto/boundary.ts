import { supportDownloadProductionEnabled, type SupportEnvironment } from './check'

export const SUPPORT_DOWNLOAD_CHECK_PATH = '/api/cron/soporte-remoto-check'
export const SUPPORT_DOWNLOAD_PRODUCTION_ORIGIN = 'https://www.internetoperadores.com'

/** Routing only, never authentication. No caller-selected URL, recipient or mode. */
export function supportDownloadRequestAllowed(request: Request, env: SupportEnvironment = process.env): boolean {
  if (!supportDownloadProductionEnabled(env) || request.method !== 'GET' || request.body !== null
    || request.headers.has('transfer-encoding')) return false
  const length = request.headers.get('content-length')
  if (length !== null && !/^0+$/.test(length)) return false
  if (request.url !== SUPPORT_DOWNLOAD_PRODUCTION_ORIGIN + SUPPORT_DOWNLOAD_CHECK_PATH) return false
  return !['x-io-acting-session', 'x-io-impersonation-context', 'next-action'].some(header => request.headers.has(header))
}
