import { area4RegisteredSurface } from '@/lib/area4/section-registry'

type HistoryBoundaryRequest = {
  method: string
  nextUrl: Pick<URL, 'pathname' | 'protocol' | 'origin' | 'searchParams'>
  headers: Pick<Headers, 'get' | 'has'>
}
/** Eligibility only: never authenticates, grants E, parses multipart or calls Graph.
 * The proxy's existing live registered boundary and all handler guards stay mandatory.
 */
export function reportsHistoryStagePostAllowed(request: HistoryBoundaryRequest, env: Record<string, string | undefined> = process.env): boolean {
  if (request.method !== 'POST' || request.nextUrl.pathname !== '/api/admin/clientes/ggcc/draxton/informes'
    || env.FINANCE_STAGING_SANDBOX !== '1' || env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging'
    || env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || env.IO_PRODUCTION_READ_ONLY === '1'
    || request.nextUrl.protocol !== 'https:' || request.nextUrl.origin !== 'https://staging.internetoperadores.com'
    || request.headers.get('origin') !== request.nextUrl.origin || request.headers.get('sec-fetch-site') !== 'same-origin'
    || ['x-io-acting-session', 'x-io-impersonation-context', 'next-action'].some(key => request.headers.has(key))) return false
  try {
    const db = new URL(env.DATABASE_URL || '')
    if (db.username !== 'io_staging_finanzas' || db.pathname !== '/io_staging_finanzas') return false
  } catch { return false }
  const query = request.nextUrl.searchParams
  if ([...query.keys()].length !== 2 || [...query.keys()].some(key => !['modo', 'cuenta'].includes(key))
    || query.getAll('modo').length !== 1 || query.get('modo') !== 'historico' || query.getAll('cuenta').length !== 1) return false
  const cuenta = query.get('cuenta') || ''
  if (!/^[a-z][a-z0-9-]{1,59}$/.test(cuenta) || cuenta.includes('--')) return false
  const match = area4RegisteredSurface(`/admin/clientes/ggcc/${cuenta}/informes`, 'page')
    ?? area4RegisteredSurface(`/admin/clientes/ggcc/${cuenta}`, 'page')
  return Boolean(match && (match.section.areaCode === `admin.clientes.ggcc.${cuenta}` || match.section.areaCode.startsWith(`admin.clientes.ggcc.${cuenta}.`)))
}
