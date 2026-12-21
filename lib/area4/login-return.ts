import { AREA4_PRODUCTION_ORIGIN, productionPresentationEnabled } from './production-presentation'

const MICROSOFT_CALLBACK_PATH = '/api/auth/callback/azure-ad'
const DEFAULT_RETURN = '/admin'
const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f-\u009f\\]/
const ENCODED_CONTROL_OR_BACKSLASH = /%(?:25)*(?:0[0-9a-f]|1[0-9a-f]|7f|5c)|%c2%(?:8[0-9a-f]|9[0-9a-f])/i
const AUTH_PATH = /^\/(?:login|api|auth|signin|signout|oauth|oauth2|callback)(?:\/|$)/i

/** Safe local Microsoft destination. No absolute external URL or path normalization rescue. */
export function productionLoginReturn(value: string | null | undefined, origin: string): string {
  if (origin !== AREA4_PRODUCTION_ORIGIN || !value || value.length > 2048
    || CONTROL_OR_BACKSLASH.test(value) || ENCODED_CONTROL_OR_BACKSLASH.test(value)
    || /%(?![0-9a-f]{2})/i.test(value) || value.includes('#') || value.startsWith('//')) return DEFAULT_RETURN
  let rawPath: string
  if (value.startsWith('/')) rawPath = value.split('?')[0]
  else {
    const absolute = /^https:\/\/([^/?#]+)(\/[^?#]*)?(?:\?[^#]*)?$/i.exec(value)
    if (!absolute || /[@%\s]/.test(absolute[1])) return DEFAULT_RETURN
    rawPath = absolute[2] || '/'
  }
  if (rawPath.includes('%') || rawPath.includes('//') || /\s/.test(rawPath)
    || /(?:^|\/)\.{1,2}(?:\/|$)/.test(rawPath) || rawPath === '/' || AUTH_PATH.test(rawPath)) return DEFAULT_RETURN
  try {
    const parsed = new URL(value, AREA4_PRODUCTION_ORIGIN)
    if (parsed.origin !== AREA4_PRODUCTION_ORIGIN || parsed.username || parsed.password || parsed.hash
      || parsed.pathname !== rawPath) return DEFAULT_RETURN
    return `${parsed.pathname}${parsed.search}`
  } catch { return DEFAULT_RETURN }
}

/** For client login: local destinations only; the production origin is checked by the callback wrapper. */
export function safeLoginReturn(value: string | null | undefined): string {
  return value?.startsWith('/') ? productionLoginReturn(value, AREA4_PRODUCTION_ORIGIN) : DEFAULT_RETURN
}

function isFreshSecureSessionCookie(cookie: string, now: number): boolean {
  const configuredName = '__Secure-next-auth.session-token'
  // One string is one ORIGINAL Set-Cookie header; Expires commas are never split.
  const [pair, ...attributes] = cookie.split(';')
  const separator = pair.indexOf('=')
  if (separator < 0) return false
  const name = pair.slice(0, separator).trim()
  if (name !== configuredName && !(name.startsWith(`${configuredName}.`)
    && /^\d+$/.test(name.slice(configuredName.length + 1)))) return false
  if (!pair.slice(separator + 1).trim().replace(/^"(.*)"$/, '$1').trim()) return false
  let secure = false
  for (const attribute of attributes) {
    const trimmed = attribute.trim()
    if (/^secure$/i.test(trimmed)) secure = true
    const maxAge = /^max-age\s*=\s*(.*)$/i.exec(trimmed)
    if (maxAge && (!/^-?\d+$/.test(maxAge[1]) || Number(maxAge[1]) <= 0)) return false
    const expires = /^expires\s*=\s*(.*)$/i.exec(trimmed)
    if (expires && (!Number.isFinite(Date.parse(expires[1])) || Date.parse(expires[1]) <= now)) return false
  }
  return secure
}

function callbackCookieValue(value: string | undefined): string | undefined {
  if (!value || value.length > 2048) return value
  if (!/^(?:https?%3a%2f%2f|%2f)/i.test(value) || /[/?#\\]/.test(value)) return value
  try { return decodeURIComponent(value) } catch { return undefined }
}

function isPureProductionRoot(location: string): boolean {
  return location === '/' || location === AREA4_PRODUCTION_ORIGIN || location === `${AREA4_PRODUCTION_ORIGIN}/`
}

/** Runs ONLY AFTER NextAuth. A request cookie, State or CSRF is never session evidence. */
export function preserveProductionLoginReturn(
  request: { url: string; method: string; cookies?: { get: (name: string) => { value: string } | undefined } },
  response: Response,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Response {
  if (!productionPresentationEnabled(AREA4_PRODUCTION_ORIGIN, env)
    || (request.method !== 'GET' && request.method !== 'POST')
    || (response.status !== 302 && response.status !== 303)) return response
  let requestUrl: URL
  try {
    const raw = /^https:\/\/([^/?#]+)(\/[^?#]*)(?:\?[^#]*)?$/.exec(request.url)
    if (!raw || raw[1] !== 'www.internetoperadores.com' || raw[2] !== MICROSOFT_CALLBACK_PATH
      || CONTROL_OR_BACKSLASH.test(request.url)) return response
    requestUrl = new URL(request.url)
    if (requestUrl.origin !== AREA4_PRODUCTION_ORIGIN || requestUrl.pathname !== MICROSOFT_CALLBACK_PATH
      || requestUrl.username || requestUrl.password || requestUrl.searchParams.has('error')) return response
  } catch { return response }
  const location = response.headers.get('location')
  if (!location || !isPureProductionRoot(location)) return response
  const setCookies = (response.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.()
  if (!setCookies || !setCookies.some(cookie => isFreshSecureSessionCookie(cookie, Date.now()))) return response
  const candidate = requestUrl.searchParams.get('next') ?? requestUrl.searchParams.get('callbackUrl')
    ?? callbackCookieValue(request.cookies?.get('__Secure-next-auth.callback-url')?.value
      ?? request.cookies?.get('next-auth.callback-url')?.value)
  const destination = productionLoginReturn(candidate, requestUrl.origin)
  const headers = new Headers(response.headers)
  headers.delete('set-cookie')
  for (const cookie of setCookies) headers.append('set-cookie', cookie)
  headers.set('location', `${AREA4_PRODUCTION_ORIGIN}${destination}`)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
