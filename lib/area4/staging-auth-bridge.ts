// PROPUESTA NO IMPLEMENTADA. Ubicación eventual: lib/area4/staging-auth-bridge.ts.
// Main: llamar antes de handler(request, context); si retorna null, conservar
// handler ORIGINAL y preserveStagingLoginReturn(request, response) posteriores.
// No cambiar exports/métodos, cookies, gate, policy, guards ni authOptions.
// Presencia de stateCookie NO prueba autenticación ni validez del state.
// NextAuth debe validar state/PKCE y demás checks después del único reenvío.
// Límite: no crea/recupera cookies ausentes del navegador; WebKit podría exigir
// interacción explícita. Decidir aceptación UX antes de implementar/desplegar.
import { randomBytes } from 'node:crypto'
import { stagingLoginReturn } from './staging-login-return'

const ORIGIN = 'https://staging.internetoperadores.com'
const PATH = '/api/auth/callback/azure-ad'
const MARKER = '__area4_same_site'
const MAX_BODY = 16 * 1024
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/
const LIMITS = new Map<string, number>([
  ['code', 8192], ['state', 4096], ['session_state', 2048], ['iss', 2048],
  ['next', 2048], ['callbackUrl', 2048], [MARKER, 1],
])
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]!))

// Decode de transporte una vez; code/state/iss son opacos, no URLs ni JWT.
function parseFields(raw: string): Map<string, string> | null {
  if (/%(?![0-9a-f]{2})/i.test(raw) || CONTROL.test(raw)) return null
  const fields = new Map<string, string>()
  if (!raw) return fields
  try {
    for (const pair of raw.split('&')) {
      const at = pair.indexOf('=')
      if (at < 1) return null
      const key = decodeURIComponent(pair.slice(0, at).replace(/\+/g, ' '))
      const value = decodeURIComponent(pair.slice(at + 1).replace(/\+/g, ' '))
      const limit = LIMITS.get(key)
      // Unknown/error fields and duplicate names always go to original NextAuth.
      if (limit === undefined || fields.has(key) || value.length > limit
        || CONTROL.test(key) || CONTROL.test(value)) return null
      if ((key === 'session_state' || key === 'iss') && !value) return null
      fields.set(key, value)
    }
    return fields
  } catch { return null }
}

async function boundedFormClone(request: Request): Promise<string | null> {
  const length = request.headers.get('content-length')
  if (length !== null && (!/^\d+$/.test(length)
    || !Number.isSafeInteger(Number(length)) || Number(length) > MAX_BODY)) return null
  if (request.bodyUsed || !request.body) return null
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    reader = request.clone().body!.getReader()
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let size = 0, text = ''
    for (;;) {
      const part = await reader.read()
      if (part.done) return text + decoder.decode()
      size += part.value.byteLength
      if (size > MAX_BODY) return null
      text += decoder.decode(part.value, { stream: true })
    }
  } catch { return null }
  finally {
    // Never await cancellation of the tee: original handler still owns its branch.
    if (reader) { void reader.cancel().catch(() => {}); reader.releaseLock() }
  }
}

export async function preserveStagingMicrosoftCallbackBridge(
  request: Request, env: Record<string, string | undefined> = process.env,
): Promise<Response | null> {
  // Exact raw origin/path and env guards BEFORE any headers/cookies/body access.
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging'
    || (request.method !== 'GET' && request.method !== 'POST')) return null
  const prefix = `${ORIGIN}${PATH}`
  if (request.url.length > 65536 || /[\s\u0000-\u001f\u007f-\u009f\\#]/.test(request.url)
    || (request.url !== prefix && !request.url.startsWith(`${prefix}?`))) return null
  try {
    const url = new URL(request.url)
    if (url.origin !== ORIGIN || url.pathname !== PATH || url.username || url.password) return null
    const query = parseFields(request.url.slice(prefix.length + 1))
    if (!query || query.has(MARKER)) return null // any marker means pass-through
    const html = (request.headers.get('accept') ?? '').split(',').some(part =>
      /^text\/html(?:\s*;|$)/i.test(part.trim())
      && !/;\s*q\s*=\s*0(?:\.0*)?\s*(?:;|$)/i.test(part))
    // Presentation only, never authorization; explicitly non-document fetches pass.
    const dest = request.headers.get('sec-fetch-dest')
    if (dest && dest !== 'document') return null
    if (dest !== 'document' && !html) return null
    const post = request.method === 'POST'
    if (post && !/^application\/x-www-form-urlencoded(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?\s*$/i
      .test(request.headers.get('content-type') ?? '')) return null
    if (post && [...query.keys()].some(key => key !== 'next' && key !== 'callbackUrl')) return null
    if (!post && (!query.get('code') || !query.get('state'))) return null
    // Raw cookie NAMES only: no value reading, decoding, verification or mutation.
    const names = new Set((request.headers.get('cookie') ?? '').split(';').flatMap(pair => {
      const at = pair.indexOf('=')
      return at < 0 ? [] : [pair.slice(0, at).trim()]
    }))
    const stateCookie = names.has('__Secure-next-auth.state')
    const doorCookie = names.has('staging-auth')
    if (stateCookie && doorCookie) return null
    let form = new Map<string, string>()
    if (post) {
      const raw = await boundedFormClone(request) // only after all staging guards
      if (raw === null) return null
      const parsed = parseFields(raw)
      if (!parsed || parsed.has(MARKER) || [...parsed.keys()].some(key => query.has(key))) return null
      form = parsed
      if (!form.get('code') || !form.get('state')) return null
    }
    for (const fields of [query, form]) {
      for (const key of ['next', 'callbackUrl']) {
        if (fields.has(key)) fields.set(key, stagingLoginReturn(fields.get(key), ORIGIN))
      }
    }
    // GET form replaces the query; POST retains query location and form body.
    const inputs = post ? form : query
    const actionQuery = post ? new URLSearchParams([...query]) : new URLSearchParams()
    if (post) actionQuery.set(MARKER, '1')
    else inputs.set(MARKER, '1')
    const action = PATH + (post ? `?${actionQuery.toString()}` : '')
    const nonce = randomBytes(24).toString('base64')
    const hidden = [...inputs].map(([key, value]) =>
      `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}">`).join('')
    const document = `<!doctype html><html lang="es"><head><meta charset="utf-8">`
      + `<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Volviendo al panel</title>`
      + `<style nonce="${escapeHtml(nonce)}">body{margin:0;padding:24px;color:#2D2A26;background:#fff;font:16px Roboto,Arial,sans-serif}button{min-height:44px;padding:12px 20px;border:0;border-radius:8px;background:#FF5300;color:#fff;font:inherit}</style></head>`
      + `<body><p>Volviendo al panel…</p><form id="area4-bridge" method="${post ? 'post' : 'get'}" action="${escapeHtml(action)}" accept-charset="UTF-8">`
      + hidden + `<button type="submit">Continuar al panel</button></form>`
      + `<noscript>Pulsa Continuar al panel para terminar el inicio de sesión.</noscript>`
      + `<script nonce="${escapeHtml(nonce)}">window.addEventListener('load',function(){`
      + `HTMLFormElement.prototype.submit.call(document.getElementById('area4-bridge'))},{once:true});</script></body></html>`
    return new Response(document, { status: 200, headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; form-action 'self'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'`,
    } })
  } catch { return null } // no logging; original request/body are not replaced
}
