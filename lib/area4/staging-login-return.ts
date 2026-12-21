const STAGING_ORIGIN = 'https://staging.internetoperadores.com'
const MICROSOFT_CALLBACK_PATH = '/api/auth/callback/azure-ad'
const DEFAULT_RETURN = '/admin'
const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f-\u009f\\]/
const ENCODED_CONTROL_OR_BACKSLASH = /%(?:25)*(?:0[0-9a-f]|1[0-9a-f]|7f|5c)|%c2%(?:8[0-9a-f]|9[0-9a-f])/i
const AUTH_PATH = /^\/(?:login|api|acceso-staging|auth|signin|signout|oauth|oauth2|callback)(?:\/|$)/i

/** Return only a safe local destination; non-staging Microsoft login stays unchanged. */
export function stagingLoginReturn(value: string | null | undefined, origin: string): string {
  if (origin !== STAGING_ORIGIN || !value || value.length > 2048
    || CONTROL_OR_BACKSLASH.test(value) || ENCODED_CONTROL_OR_BACKSLASH.test(value)
    || /%(?![0-9a-f]{2})/i.test(value) || value.includes('#') || value.startsWith('//')) {
    return DEFAULT_RETURN
  }

  let rawPath: string
  if (value.startsWith('/')) {
    rawPath = value.split('?')[0]
  } else {
    // Inspect the raw authority and path before URL can remove dot segments.
    const absolute = /^https:\/\/([^/?#]+)(\/[^?#]*)?(?:\?[^#]*)?$/i.exec(value)
    if (!absolute || /[@%\s]/.test(absolute[1])) return DEFAULT_RETURN
    rawPath = absolute[2] || '/'
  }

  if (rawPath.includes('%') || rawPath.includes('//') || /\s/.test(rawPath)
    || /(?:^|\/)\.{1,2}(?:\/|$)/.test(rawPath) || rawPath === '/' || AUTH_PATH.test(rawPath)) {
    return DEFAULT_RETURN
  }

  try {
    const parsed = new URL(value, STAGING_ORIGIN)
    if (parsed.origin !== STAGING_ORIGIN || parsed.username || parsed.password || parsed.hash
      || parsed.pathname !== rawPath) return DEFAULT_RETURN
    return `${parsed.pathname}${parsed.search}`
  } catch {
    return DEFAULT_RETURN
  }
}

function configuredSessionCookieName(env: Record<string, string | undefined>): string {
  const secure = env.NEXTAUTH_URL?.startsWith('https://') || env.VERCEL === '1'
  return secure ? '__Secure-next-auth.session-token' : 'next-auth.session-token'
}

function isFreshSecureSessionCookie(cookie: string, configuredName: string, now: number): boolean {
  if (!configuredName.startsWith('__Secure-')) return false
  // Each string is one Set-Cookie header. Never split commas (Expires contains one).
  const [pair, ...attributes] = cookie.split(';')
  const separator = pair.indexOf('=')
  if (separator < 0) return false
  const name = pair.slice(0, separator).trim()
  if (name !== configuredName
    && !(name.startsWith(`${configuredName}.`) && /^\d+$/.test(name.slice(configuredName.length + 1)))) {
    return false
  }
  const value = pair.slice(separator + 1).trim().replace(/^"(.*)"$/, '$1').trim()
  if (!value) return false

  let secure = false
  for (const attribute of attributes) {
    const trimmed = attribute.trim()
    if (/^secure$/i.test(trimmed)) secure = true
    const maxAge = /^max-age\s*=\s*(.*)$/i.exec(trimmed)
    if (maxAge && (!/^-?\d+$/.test(maxAge[1]) || Number(maxAge[1]) <= 0)) return false
    const expires = /^expires\s*=\s*(.*)$/i.exec(trimmed)
    if (expires) {
      const expiry = Date.parse(expires[1])
      if (!Number.isFinite(expiry) || expiry <= now) return false
    }
  }
  return secure
}

function callbackCookieValue(value: string | undefined): string | undefined {
  if (!value || value.length > 2048) return value
  // A parseable URL's query must not be decoded again. Only unwrap one whole-URL
  // cookie encoding; double-encoded prefixes and partial encodings are not rescued.
  if (!/^(?:https?%3a%2f%2f|%2f)/i.test(value) || /[/?#\\]/.test(value)) return value
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

function isPureStagingRoot(location: string): boolean {
  if (location === '/') return true
  if (!/^https:\/\/[^/?#\s\\]+\/?$/i.test(location) || CONTROL_OR_BACKSLASH.test(location)) return false
  try {
    const parsed = new URL(location)
    return parsed.origin === STAGING_ORIGIN && !parsed.username && !parsed.password
      && parsed.pathname === '/' && !parsed.search && !parsed.hash
  } catch {
    return false
  }
}

/** Postprocess only a successful staging Microsoft callback that issued a session. */
export function preserveStagingLoginReturn(
  request: { url: string; method: string; cookies?: { get: (name: string) => { value: string } | undefined } },
  response: Response,
  env: Record<string, string | undefined> = process.env,
): Response {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging'
    || (request.method !== 'GET' && request.method !== 'POST')
    || (response.status !== 302 && response.status !== 303)) return response

  let requestUrl: URL
  try {
    // Require the exact raw callback path as well as the HTTPS staging origin.
    const raw = /^https:\/\/([^/?#]+)(\/[^?#]*)(?:\?[^#]*)?$/.exec(request.url)
    if (!raw || raw[2] !== MICROSOFT_CALLBACK_PATH || /[@%\s]/.test(raw[1])
      || CONTROL_OR_BACKSLASH.test(request.url)) return response
    requestUrl = new URL(request.url)
    if (requestUrl.origin !== STAGING_ORIGIN || requestUrl.pathname !== MICROSOFT_CALLBACK_PATH
      || requestUrl.username || requestUrl.password || requestUrl.searchParams.has('error')) return response
  } catch {
    return response
  }

  const location = response.headers.get('location')
  if (!location || !isPureStagingRoot(location)) return response

  const cookieHeaders = response.headers as Headers & { getSetCookie?: () => string[] }
  // Without separate original headers there is no safe way to inspect or clone cookies.
  const setCookies = cookieHeaders.getSetCookie?.()
  if (!setCookies) return response
  const sessionName = configuredSessionCookieName(env)
  const now = Date.now()
  // Deleting an old token alongside fresh chunks must not mask the new issuance.
  if (!setCookies.some(cookie => isFreshSecureSessionCookie(cookie, sessionName, now))) return response

  const queryDestination = requestUrl.searchParams.get('next') ?? requestUrl.searchParams.get('callbackUrl')
  const candidate = queryDestination ?? callbackCookieValue(
    request.cookies?.get('__Secure-next-auth.callback-url')?.value
      ?? request.cookies?.get('next-auth.callback-url')?.value,
  )
  const destination = stagingLoginReturn(candidate, requestUrl.origin)
  const headers = new Headers(response.headers)
  headers.delete('set-cookie')
  for (const cookie of setCookies) headers.append('set-cookie', cookie)
  headers.set('location', `${STAGING_ORIGIN}${destination}`)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
