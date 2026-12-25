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
