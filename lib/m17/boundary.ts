import { m17Enabled, M17_BRANCH } from './environment'

type M17StageRequest = {
  method: string
  nextUrl: { pathname: string; search: string; protocol: string; origin: string }
  headers: Pick<Headers, 'get' | 'has'>
}
/** Routing eligibility only: never grants a session, scope, consent or DB access. */
export function m17StageWriteAllowed(request: M17StageRequest, env: Record<string, string | undefined>): boolean {
  if (!m17Enabled(env)) return false
  const publicCapture = request.method === 'POST' && request.nextUrl.pathname === '/api/public/diagnosticos'
  const privateReview = request.method === 'PATCH' && request.nextUrl.pathname === '/api/admin/crm/diagnosticos'
  if (!publicCapture && !privateReview) return false
  const allowedOrigins = env.VERCEL_GIT_COMMIT_REF === 'staging'
    ? ['https://staging.internetoperadores.com']
    : env.VERCEL_GIT_COMMIT_REF === M17_BRANCH
      ? [env.VERCEL_URL, env.VERCEL_BRANCH_URL]
        .filter((host): host is string => typeof host === 'string' && /^[a-z0-9-]+\.vercel\.app$/.test(host))
        .map(host => `https://${host}`)
      : []
  if (request.nextUrl.search || request.nextUrl.protocol !== 'https:' || !allowedOrigins.includes(request.nextUrl.origin)
    || request.headers.get('origin') !== request.nextUrl.origin || request.headers.get('sec-fetch-site') !== 'same-origin'
    || request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return false
  if (['x-io-acting-session', 'x-io-impersonation-context', 'next-action'].some(header => request.headers.has(header))) return false
  const advertised = request.headers.get('content-length')
  if (advertised !== null && (!/^\d+$/.test(advertised) || Number(advertised) > (publicCapture ? 49152 : 700000))) return false
  return true
}
