import { financeEnvironment } from '../finanzas/finance-environment'

type RequestLike = { method: string; url: string; headers: Pick<Headers, 'get' | 'has'> }

/** Routing eligibility ONLY. Handlers independently prove DB, live owner, CSRF and snapshot version. */
export function m10StageRequestAllowed(request: RequestLike, env: Record<string, string | undefined> = process.env): boolean {
  if (env.FINANCE_STAGING_SANDBOX !== '1' || env.VERCEL_ENV !== 'preview'
    || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1'
    || env.IO_PRODUCTION_READ_ONLY === '1') return false
  if (request.headers.has('x-io-impersonation-context') || request.headers.has('x-io-acting-session') || request.headers.has('next-action')) return false
  const url = new URL(request.url)
  if (url.origin !== 'https://staging.internetoperadores.com' || url.search) return false
  if (url.pathname === '/api/cron/cierre-mes') return request.method === 'GET' || request.method === 'POST'
  return url.pathname === '/api/admin/finanzas/cierre-mes' && request.method === 'POST'
    && request.headers.get('origin') === url.origin
    && request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() === 'application/json'
}

/** Only an exact production manual POST may reach its handler; this is NOT authentication or an ACL grant. */
export function m10ProductionRequestAllowed(request: RequestLike, env: Record<string, string | undefined> = process.env): boolean {
  try {
    if (env.VERCEL_GIT_COMMIT_REF !== 'main' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1'
      || env.IO_PRODUCTION_READ_ONLY === '1' || financeEnvironment({
        stagingSandbox: env.FINANCE_STAGING_SANDBOX,
        vercelEnvironment: env.VERCEL_ENV,
        productionEnabled: env.FINANCE_MODEL_PRODUCTION_ENABLED,
        automaticLinksDisabled: env.FINANCE_AUTOMATIC_LINKS_DISABLED,
        databaseUrl: env.DATABASE_URL,
      }) !== 'production') return false
    if (request.method !== 'POST' || request.headers.has('x-io-impersonation-context')
      || request.headers.has('x-io-acting-session') || request.headers.has('next-action')) return false
    const url = new URL(request.url)
    if (!['https://internetoperadores.com', 'https://www.internetoperadores.com'].includes(url.origin)
      || url.username || url.password || url.hash || url.search || url.pathname !== '/api/admin/finanzas/cierre-mes') return false
    if (request.headers.get('origin') !== url.origin
      || request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') return false
    const site = request.headers.get('sec-fetch-site')
    if (site !== null && site !== 'same-origin') return false
    const declared = request.headers.get('content-length')
    // The handler independently enforces the real streamed bytes and validates the action body.
    return declared === null || (/^\d+$/.test(declared) && Number(declared) <= 4096)
  } catch { return false }
}
