/** Pure eligibility for two local M9 commands; never a user/permission grant or a production opt-in. */
type M9StageRequest = {
  method: string
  nextUrl: { pathname: string; search: string; protocol: string; origin: string }
  headers: Pick<Headers, 'get' | 'has'>
}
export function m9StagePostAllowed(request: M9StageRequest, env: Record<string, string | undefined>): boolean {
  if (env.FINANCE_STAGING_SANDBOX !== '1' || env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging'
    || [env.FINANCE_EASY_PRODUCTION_ENABLED, env.FINANCE_MODEL_PRODUCTION_ENABLED].some(value => value !== undefined && value !== '0')
    || env.IO_PRODUCTION_READ_ONLY === '1') return false
  let database: URL
  let databaseUser: string
  try { database = new URL(env.DATABASE_URL || ''); databaseUser = decodeURIComponent(database.username) } catch { return false }
  if (!['postgres:', 'postgresql:'].includes(database.protocol) || databaseUser !== 'io_staging_finanzas'
    || database.pathname !== '/io_staging_finanzas') return false
  const path = request.nextUrl.pathname
  if (request.method !== 'POST' || !['/api/admin/finanzas/facturas/entrada-auto', '/api/admin/finanzas/facturas/entrada-auto/exportar'].includes(path)
    || request.nextUrl.search || request.nextUrl.protocol !== 'https:' || request.nextUrl.origin !== 'https://staging.internetoperadores.com'
    || request.headers.get('origin') !== request.nextUrl.origin || request.headers.get('sec-fetch-site') !== 'same-origin'
    || request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return false
  if (['x-io-acting-session', 'x-io-impersonation-context', 'next-action'].some(header => request.headers.has(header))) return false
  const advertised = request.headers.get('content-length')
  if (advertised !== null && (!/^\d+$/.test(advertised) || Number(advertised) > 8192)) return false
  return true
}
