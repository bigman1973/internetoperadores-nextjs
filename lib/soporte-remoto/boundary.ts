export const SUPPORT_DOWNLOAD_CHECK_PATH = '/api/cron/soporte-remoto-check'
export const SUPPORT_DOWNLOAD_STAGING_ORIGIN = 'https://staging.internetoperadores.com'
export type SupportEnvironment = Record<string, string | undefined>

/** Routing only, never authentication. No URLs, recipients or modes from the caller. */
export function supportDownloadRequestAllowed(request: Request, env: SupportEnvironment = process.env): boolean {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging'
    || env.FINANCE_STAGING_SANDBOX !== '1' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1'
    || request.method !== 'GET') return false
  const url = new URL(request.url)
  if (url.origin !== SUPPORT_DOWNLOAD_STAGING_ORIGIN || url.pathname !== SUPPORT_DOWNLOAD_CHECK_PATH || url.search) return false
  return !['x-io-acting-session', 'x-io-impersonation-context', 'next-action'].some(header => request.headers.has(header))
}
