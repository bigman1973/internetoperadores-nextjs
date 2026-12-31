export const M2_DASHBOARD_NIGHT_PATH = '/api/cron/m2-dashboard-night'
export const M2_DASHBOARD_NIGHT_ORIGIN = 'https://www.internetoperadores.com'
export type M2DashboardNightEnvironment = Record<string, string | undefined>

/** Routing only: the handler must authenticate the Bearer and the native service
 * must authorize its live actor and database. No general cron or browser grant. */
export function m2DashboardNightRequestAllowed(
  request: Request, env: M2DashboardNightEnvironment = process.env,
): boolean {
  if (env.VERCEL_ENV !== 'production' || env.VERCEL_GIT_COMMIT_REF !== 'main'
    || (env.VERCEL_TARGET_ENV !== undefined && env.VERCEL_TARGET_ENV !== 'production')
    || env.FINANCE_STAGING_SANDBOX === '1' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1'
    || env.IO_PRODUCTION_READ_ONLY === '1' || request.method !== 'POST') return false
  if (['cookie', 'x-io-acting-session', 'x-io-impersonation-context', 'next-action', 'transfer-encoding',
    'content-type'].some(header => request.headers.has(header))) return false
  const length = request.headers.get('content-length')
  if (length !== null && !/^0+$/.test(length)) return false
  // Next may preserve a stream for an empty POST; require length zero and then
  // check actual EOF in the handler. Merely trusting Content-Length is insufficient.
  if (request.body !== null && length === null) return false
  try {
    const url = new URL(request.url)
    return url.origin === M2_DASHBOARD_NIGHT_ORIGIN && url.pathname === M2_DASHBOARD_NIGHT_PATH
      && !url.href.includes('?') && !url.hash && !url.username && !url.password
      && request.url === `${M2_DASHBOARD_NIGHT_ORIGIN}${M2_DASHBOARD_NIGHT_PATH}`
  } catch { return false }
}
