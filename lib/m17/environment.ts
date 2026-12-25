type Env = Record<string, string | undefined>
export const M17_BRANCH = 'feat/m17-herramientas-ia'
/** No production override exists. Preview uses the same isolated staging profile. */
export function m17Enabled(env: Env = process.env): boolean {
  if (env.VERCEL_ENV !== 'preview' || env.FINANCE_STAGING_SANDBOX !== '1') return false
  if (!['staging', M17_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF || '')) return false
  if ([env.FINANCE_EASY_PRODUCTION_ENABLED, env.FINANCE_MODEL_PRODUCTION_ENABLED].some(value => value !== undefined && value !== '0') || env.IO_PRODUCTION_READ_ONLY === '1') return false
  if (env.M17_ENABLED === '0') return false
  try {
    const url = new URL(env.DATABASE_URL || '')
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && decodeURIComponent(url.username) === 'io_staging_finanzas' && url.pathname === '/io_staging_finanzas'
  } catch { return false }
}
/** Mail plumbing is intentionally disabled, even when an environment flag is supplied. */
export const M17_AUTOMATIC_EMAILS = false
export const M17_ONLINE_PAYMENTS = false
