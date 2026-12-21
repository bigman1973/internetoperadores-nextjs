export const AREA4_PRODUCTION_ORIGIN = 'https://www.internetoperadores.com'
export type ProductionPresentationEnvironment = Readonly<Record<string, string | undefined>>

/** Presentation only: this boolean never supplies identity, availability or grants. */
export function productionPresentationEnabled(
  origin: string,
  env: ProductionPresentationEnvironment = process.env,
): boolean {
  if (env.VERCEL_ENV !== 'production'
    || (env.VERCEL_TARGET_ENV !== undefined && env.VERCEL_TARGET_ENV !== 'production')) return false
  if (!/^https:\/\/www\.internetoperadores\.com(?:\/[^\\\s]*)?$/.test(origin)) return false
  try {
    const url = new URL(origin)
    return url.origin === AREA4_PRODUCTION_ORIGIN && !url.username && !url.password && !url.hash
  } catch { return false }
}

/** Server request headers are a render hint, never an authentication boundary. */
export function productionPresentationOrigin(headers: Pick<Headers, 'get'>): string {
  const host = headers.get('x-forwarded-host') || headers.get('host')
  return host === 'www.internetoperadores.com' && headers.get('x-forwarded-proto') === 'https'
    ? AREA4_PRODUCTION_ORIGIN : ''
}
