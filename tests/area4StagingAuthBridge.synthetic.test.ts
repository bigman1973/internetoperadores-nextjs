// PROPUESTA EXTERNA, NO EJECUTADA. Ubicación eventual:
// tests/area4StagingAuthBridge.synthetic.test.ts
// Importa el export REAL; no copia ni sustituye el helper.
// Alcance: presentación y pass-through del nuevo helper, NO autenticación.
// No NextAuth login/session, HTTP, SQL/DML, JWT, scopes, grants ni cambios PKCE.
// Todos los datos son ficticios. Los valores de cookie son centinelas en texto
// plano: su presencia NO demuestra autenticación, state válido ni autorización.
// 22 pruebas top-level; las matrices internas son comprobaciones de esas pruebas.
// La prueba 07 exige null para fetch empty incluso con Accept: text/html.
// Esta negativa se conserva; el helper sólo admite navegación de documento.
// Ausencia del encabezado + Accept HTML puede permitir Safari antiguo.
import test from 'node:test'
import assert from 'node:assert/strict'
import { preserveStagingMicrosoftCallbackBridge } from '../lib/area4/staging-auth-bridge'

const ORIGIN = 'https://staging.internetoperadores.com'
const PATH = '/api/auth/callback/azure-ad'
const CALLBACK = `${ORIGIN}${PATH}`
const MARKER = '__area4_same_site'
const MAX_BODY = 16 * 1024
const PREVIEW: Record<string, string | undefined> = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
}
const DUMMY = { code: 'synthetic-opaque-code', state: 'synthetic-opaque-state' }
const COOKIE_SENTINEL = 'SENTINEL_PLAINTEXT_NO_AUTH_PROOF'
const encode = (fields: Record<string, string>) => new URLSearchParams(fields).toString()
const getURL = (fields: Record<string, string> = DUMMY) => `${CALLBACK}?${encode(fields)}`

type Fixture = {
  url?: string
  method?: string
  headers?: Record<string, string | null>
  body?: BodyInit
}
function nativeRequest({ url = getURL(), method = 'GET', headers = {}, body }: Fixture = {}): Request {
  const h = new Headers({ accept: 'text/html', 'sec-fetch-dest': 'document' })
  for (const [name, value] of Object.entries(headers)) {
    if (value === null) h.delete(name)
    else h.set(name, value)
  }
  const init: RequestInit & { duplex?: 'half' } = { method, headers: h }
  if (body !== undefined) { init.body = body; init.duplex = 'half' }
  return new Request(url, init)
}
function nativePost(body: BodyInit = encode(DUMMY), options: Fixture = {}): Request {
  return nativeRequest({
    ...options,
    url: options.url ?? CALLBACK,
    method: 'POST', body,
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...options.headers },
  })
}
async function bridge(request: Request, env: Record<string, string | undefined> = PREVIEW): Promise<Response> {
  const response = await preserveStagingMicrosoftCallbackBridge(request, env)
  assert.ok(response instanceof Response, 'debe devolver un documento de presentación nativo')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('set-cookie'), null, 'el bridge NO crea una sesión ni cookies')
  return response
}
async function passThrough(request: Request, env: Record<string, string | undefined> = PREVIEW): Promise<void> {
  assert.equal(await preserveStagingMicrosoftCallbackBridge(request, env), null,
    'null deja la solicitud al handler ORIGINAL, sin fabricar una respuesta de auth')
}
// Única trampa de Headers.get: se instala SOBRE Headers nativos y únicamente
// acredita que un early guard no lee encabezados; NO simula cookies válidas.
async function guardedWithoutHeaderReads(
  request: Request, env: Record<string, string | undefined>, expectedBody?: string,
): Promise<void> {
  const headers = request.headers
  let reads = 0
  Object.defineProperty(headers, 'get', {
    configurable: true,
    value: (_name: string) => { reads++; throw new Error('EARLY_GUARD_MUST_NOT_READ_HEADERS') },
  })
  try {
    await passThrough(request, env)
    // Un catch del helper que escondiese la trampa NO hace pasar esta prueba.
    assert.equal(reads, 0)
    assert.equal(request.bodyUsed, false)
  } finally {
    Reflect.deleteProperty(headers, 'get')
  }
  if (expectedBody !== undefined) assert.equal(await request.text(), expectedBody)
}
function unescapeHtml(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39);/g, (_, entity: string) => ({
    amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'",
  })[entity]!)
}
function hiddenFields(html: string): Map<string, string> {
  const fields = new Map<string, string>()
  for (const match of html.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)) {
    const name = unescapeHtml(match[1])
    assert.equal(fields.has(name), false, `input duplicado: ${name}`)
    fields.set(name, unescapeHtml(match[2]))
  }
  return fields
}
function formAction(html: string): string {
  const match = /<form\b[^>]*\baction="([^"]*)"/.exec(html)
  assert.ok(match)
  return unescapeHtml(match[1])
}
function nativeStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
}

// 01
test('01 preview + ref staging + origen/callback exactos: GET nativo produce HTML', async () => {
  const request = nativeRequest()
  assert.equal(request.url, getURL())
  const response = await bridge(request)
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8')
  assert.equal(request.bodyUsed, false)
  const html = await response.text()
  assert.match(html, /^<!doctype html>/)
  assert.match(html, /<form id="area4-bridge" method="get"/)
  assert.equal(formAction(html), PATH)
})

// 02
test('02 POST de navegación document nativa funciona aunque Accept no anuncie HTML', async () => {
  const body = encode(DUMMY)
  const request = nativePost(body, { headers: { accept: 'application/json' } })
  const html = await (await bridge(request)).text()
  assert.match(html, /<form id="area4-bridge" method="post"/)
  const action = new URL(formAction(html), ORIGIN)
  assert.equal(action.origin, ORIGIN)
  assert.equal(action.pathname, PATH)
  assert.deepEqual([...action.searchParams], [[MARKER, '1']])
  assert.deepEqual([...hiddenFields(html)], Object.entries(DUMMY))
  assert.equal((html.match(/__area4_same_site/g) ?? []).length, 1)
  assert.equal(request.bodyUsed, false)
  assert.equal(await request.text(), body)
})

// 03
test('03 production, otro entorno/ref o configuración incompleta: early guard sin headers/body', async () => {
  const environments: Record<string, string | undefined>[] = [
    {}, { VERCEL_ENV: 'preview' }, { VERCEL_GIT_COMMIT_REF: 'staging' },
    { ...PREVIEW, VERCEL_ENV: 'production' },
    { ...PREVIEW, VERCEL_ENV: 'development' },
    { ...PREVIEW, VERCEL_ENV: 'Preview' },
    { ...PREVIEW, VERCEL_GIT_COMMIT_REF: 'main' },
    { ...PREVIEW, VERCEL_GIT_COMMIT_REF: 'Staging' },
    { ...PREVIEW, VERCEL_GIT_COMMIT_REF: 'staging-other' },
  ]
  for (const env of environments) {
    const body = encode(DUMMY)
    await guardedWithoutHeaderReads(nativePost(body), env, body)
  }
})

// 04
test('04 otro host/origen/path o URL no exacta: early guard sin leer headers ni consumir body', async () => {
  const urls = [
    `https://internetoperadores.com${PATH}`,
    `https://staging.internetoperadores.com.invalid${PATH}`,
    `https://other.staging.internetoperadores.com${PATH}`,
    `http://staging.internetoperadores.com${PATH}`,
    `https://staging.internetoperadores.com:444${PATH}`,
    `${CALLBACK}/`, `${ORIGIN}/api/auth/callback/Azure-ad`,
    `${ORIGIN}/api/auth/callback/%61zure-ad`,
    `${ORIGIN}/api/auth/callback/other`, `${ORIGIN}/api/auth/session`,
    `${CALLBACK}extra`, `${CALLBACK}?${encode(DUMMY)}#synthetic`,
    `${CALLBACK}?padding=${'x'.repeat(65536)}`,
  ]
  for (const url of urls) {
    const body = encode(DUMMY)
    const request = nativePost(body, { url })
    // URL/Request can canonicalizar el transporte; sólo se prueban variantes
    // cuya diferencia permanece en request.url, sin falsificar esa propiedad.
    assert.notEqual(request.url, CALLBACK)
    await guardedWithoutHeaderReads(request, PREVIEW, body)
  }
})

// 05
test('05 métodos diferentes de GET/POST: early guard sin headers/body', async () => {
  for (const method of ['HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE']) {
    const body = method === 'HEAD' ? undefined : encode(DUMMY)
    await guardedWithoutHeaderReads(nativeRequest({ method, body }), PREVIEW, body)
  }
})

// 06
test('06 argumento env omitido respeta process.env; defaults no activan staging por accidente', { concurrency: false }, async () => {
  const keys = ['VERCEL_ENV', 'VERCEL_GIT_COMMIT_REF'] as const
  const saved = keys.map(key => [key, process.env[key]] as const)
  try {
    for (const env of [{}, { ...PREVIEW, VERCEL_ENV: 'production' }, { ...PREVIEW, VERCEL_GIT_COMMIT_REF: 'main' }]) {
      for (const key of keys) {
        const value = (env as Record<string, string | undefined>)[key]
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      const request = nativePost()
      let reads = 0
      Object.defineProperty(request.headers, 'get', {
        configurable: true,
        value: (_name: string) => { reads++; throw new Error('DEFAULT_ENV_MUST_NOT_READ_HEADERS') },
      })
      try {
        assert.equal(await preserveStagingMicrosoftCallbackBridge(request), null)
        assert.equal(reads, 0)
        assert.equal(request.bodyUsed, false)
      } finally { Reflect.deleteProperty(request.headers, 'get') }
      assert.equal(await request.text(), encode(DUMMY))
    }
    process.env.VERCEL_ENV = 'preview'
    process.env.VERCEL_GIT_COMMIT_REF = 'staging'
    assert.ok(await preserveStagingMicrosoftCallbackBridge(nativeRequest()) instanceof Response)
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

// 07 — Regresión de la exclusión explícita de fetch/no-document.
test('07 Sec-Fetch-Dest explícito empty NO es documento ni fallback Safari, incluso con Accept HTML', async () => {
  for (const dest of ['empty', 'iframe', 'image', 'script', 'style', 'worker', 'object']) {
    await passThrough(nativeRequest({ headers: { 'sec-fetch-dest': dest, accept: 'text/html' } }))
    const body = encode(DUMMY)
    const request = nativePost(body, { headers: { 'sec-fetch-dest': dest, accept: 'text/html' } })
    await passThrough(request)
    assert.equal(request.bodyUsed, false)
    assert.equal(await request.text(), body)
  }
})

// 08
test('08 sin Sec-Fetch-Dest se admite HTML para Safari antiguo, no JSON ni HTML q=0', async () => {
  for (const accept of ['text/html', 'TEXT/HTML; charset=utf-8', 'application/json, text/html;q=0.5']) {
    await bridge(nativeRequest({ headers: { 'sec-fetch-dest': null, accept } }))
  }
  for (const accept of [null, '*/*', 'application/json', 'text/plain', 'text/html-extra',
    'text/html;q=0', 'text/html; q=0.000', 'application/json, text/html;q=0; charset=utf-8']) {
    await passThrough(nativeRequest({ headers: { 'sec-fetch-dest': null, accept } }))
  }
  await bridge(nativeRequest({ headers: { 'sec-fetch-dest': 'document', accept: null } }))
})

// 09
test('09 GET reenvía campos opacos originales, un solo marker y formulario nativo; NO logging ni auth', async t => {
  const logs = ['log', 'info', 'warn', 'error', 'debug'] as const
  const spies = logs.map(name => t.mock.method(console, name, () => {}))
  const fields = {
    code: 'dummy.literal%2F+ slash/ &= ? fragment#',
    state: 'dummy-state-not-a-token.+/%25',
    session_state: 'dummy-session-state-not-a-session',
    iss: 'opaque-issuer-not-parsed-as-URL',
  }
  const html = await (await bridge(nativeRequest({ url: getURL(fields) }))).text()
  assert.deepEqual([...hiddenFields(html)], [...Object.entries(fields), [MARKER, '1']])
  assert.equal((html.match(/__area4_same_site/g) ?? []).length, 1)
  assert.equal(formAction(html), PATH)
  assert.match(html, /<button type="submit">Continuar al panel<\/button>/)
  assert.match(html, /<noscript>/)
  assert.match(html, /HTMLFormElement\.prototype\.submit\.call/)
  assert.match(html, /\{once:true\}/)
  for (const spy of spies) assert.equal(spy.mock.callCount(), 0)
  // 200 HTML y campos opacos preservados NO afirman autenticación/validación;
  // el único reenvío continúa hacia el callback ORIGINAL de NextAuth.
})

// 10
test('10 nonce criptográfico fresco, CSP restrictiva, no-store/no-referrer y escape HTML', async () => {
  const fields = { code: `dummy<&>"' + / á`, state: `state<&>"'` }
  const first = await bridge(nativeRequest({ url: getURL(fields) }))
  const second = await bridge(nativeRequest({ url: getURL(fields) }))
  const html = await first.text()
  const secondHtml = await second.text()
  assert.equal(first.headers.get('cache-control'), 'private, no-store')
  assert.equal(first.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(first.headers.get('x-content-type-options'), 'nosniff')
  assert.match(html, /<meta name="referrer" content="no-referrer">/)
  assert.match(html, /dummy&lt;&amp;&gt;&quot;&#39;/)
  assert.deepEqual([...hiddenFields(html)], [...Object.entries(fields), [MARKER, '1']])
  const nonces = [...html.matchAll(/\bnonce="([^"]+)"/g)].map(match => match[1])
  assert.equal(nonces.length, 2, 'style y script deben usar el mismo nonce')
  assert.equal(nonces[0], nonces[1])
  assert.match(nonces[0], /^[A-Za-z0-9+/]{32}$/)
  assert.equal(Buffer.from(nonces[0], 'base64').byteLength, 24)
  const otherNonce = /\bnonce="([^"]+)"/.exec(secondHtml)
  assert.ok(otherNonce)
  assert.notEqual(nonces[0], otherNonce[1], 'cada documento usa randomBytes nuevo')
  assert.equal(first.headers.get('content-security-policy'),
    `default-src 'none'; script-src 'nonce-${nonces[0]}'; style-src 'nonce-${nonces[0]}'; form-action 'self'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'`)
})

// 11
test('11 nombres stateCookie + door presentes devuelven null; valores centinela NO son prueba de auth', async () => {
  for (const cookie of [
    `__Secure-next-auth.state=${COOKIE_SENTINEL}; staging-auth=${COOKIE_SENTINEL}`,
    `staging-auth=; __Secure-next-auth.state=`,
    `other=dummy; staging-auth=%not-decoded; __Secure-next-auth.state=not-a-token`,
  ]) {
    await passThrough(nativeRequest({ headers: { cookie } }))
    const body = encode(DUMMY)
    const post = nativePost(body, { headers: { cookie } })
    await passThrough(post)
    assert.equal(post.bodyUsed, false)
    assert.equal(await post.text(), body)
  }
  for (const cookie of [null, `staging-auth=${COOKIE_SENTINEL}`,
    `__Secure-next-auth.state=${COOKIE_SENTINEL}`,
    `next-auth.state=${COOKIE_SENTINEL}; staging-auth=${COOKIE_SENTINEL}`,
    `__Secure-next-auth.state-extra=${COOKIE_SENTINEL}; staging-auth=${COOKIE_SENTINEL}`]) {
    await bridge(nativeRequest({ headers: { cookie } }))
  }
})

// 12
test('12 marker con CUALQUIER valor en query o body devuelve null y evita un segundo bridge', async () => {
  for (const value of ['', '0', '1', 'other']) {
    await guardedWithoutHeaderReads(nativeRequest({ url: getURL({ ...DUMMY, [MARKER]: value }) }), PREVIEW)
    const body = encode(DUMMY)
    await guardedWithoutHeaderReads(nativePost(body, { url: `${CALLBACK}?${encode({ [MARKER]: value })}` }), PREVIEW, body)
    const markedBody = encode({ ...DUMMY, [MARKER]: value })
    const post = nativePost(markedBody)
    await passThrough(post)
    assert.equal(post.bodyUsed, false)
    assert.equal(await post.text(), markedBody)
  }
  await passThrough(nativeRequest({ url: `${getURL()}&%5F%5Farea4_same_site=1` }))
})

// 13
test('13 code/state ausentes o vacíos, error y campos desconocidos permanecen en el handler ORIGINAL', async () => {
  const fields: Record<string, string>[] = [
    {}, { code: DUMMY.code }, { state: DUMMY.state },
    { ...DUMMY, code: '' }, { ...DUMMY, state: '' },
    { ...DUMMY, error: 'synthetic-error' },
    { ...DUMMY, error_description: 'synthetic-description' },
    { ...DUMMY, unknown: 'dummy' },
  ]
  for (const item of fields) {
    await passThrough(nativeRequest({ url: getURL(item) }))
    const body = encode(item)
    const post = nativePost(body)
    await passThrough(post)
    assert.equal(post.bodyUsed, false)
    assert.equal(await post.text(), body)
  }
})

// 14
test('14 campos duplicados, pares malformados y colisiones query/body de POST devuelven null', async () => {
  for (const suffix of ['&code=again', '&state=again', '&%63ode=again', '&next=/admin&next=/admin',
    '&bare', '&=dummy', '&', '&&iss=dummy']) {
    const raw = encode(DUMMY) + suffix
    await passThrough(nativeRequest({ url: `${CALLBACK}?${raw}` }))
    const post = nativePost(raw)
    await passThrough(post)
    assert.equal(await post.text(), raw)
  }
  for (const query of [encode(DUMMY), 'error=synthetic-error', 'unknown=dummy']) {
    const post = nativePost(encode(DUMMY), { url: `${CALLBACK}?${query}` })
    await passThrough(post)
    assert.equal(post.bodyUsed, false)
    assert.equal(await post.text(), encode(DUMMY))
  }
  const collided = encode({ ...DUMMY, next: '/admin' })
  const post = nativePost(collided, { url: `${CALLBACK}?next=%2Fadmin` })
  await passThrough(post)
  assert.equal(await post.text(), collided)
})

// 15
test('15 porcentaje malformado, controles y UTF-8 percent-encoded inválido devuelven null', async () => {
  for (const raw of [
    'code=%&state=dummy', 'code=%0&state=dummy', 'code=%GG&state=dummy',
    'code=%C3%28&state=dummy', 'code=%FF&state=dummy', 'code=%E2%82&state=dummy',
    'code=%00&state=dummy', 'code=dummy&state=%0A', 'code=dummy&state=%7F',
    'code=dummy&state=%C2%80', 'code=dummy&%00state=dummy',
  ]) {
    await passThrough(nativeRequest({ url: `${CALLBACK}?${raw}` }))
    const post = nativePost(raw)
    await passThrough(post)
    assert.equal(await post.text(), raw)
  }
  // Controles crudos se prueban en body real: URL/Request puede normalizarlos.
  for (const control of ['\u0000', '\n', '\t', '\u007f', '\u0080']) {
    const raw = `code=dummy${control}&state=dummy`
    const post = nativePost(raw)
    await passThrough(post)
    assert.equal(await post.text(), raw)
  }
})

// 16
test('16 límites por campo y opcionales vacíos: null; límites exactos admitidos con datos dummy', async () => {
  const limits: [string, number][] = [
    ['code', 8192], ['state', 4096], ['session_state', 2048], ['iss', 2048],
    ['next', 2048], ['callbackUrl', 2048],
  ]
  for (const [name, limit] of limits) {
    const tooLong = { ...DUMMY, [name]: 'd'.repeat(limit + 1) }
    await passThrough(nativeRequest({ url: getURL(tooLong) }))
    const raw = encode(tooLong)
    const post = nativePost(raw)
    await passThrough(post)
    assert.equal(await post.text(), raw)
    if (name !== 'next' && name !== 'callbackUrl') {
      const exact = { ...DUMMY, [name]: 'd'.repeat(limit) }
      const html = await (await bridge(nativeRequest({ url: getURL(exact) }))).text()
      assert.equal(hiddenFields(html).get(name), exact[name as keyof typeof exact])
    }
  }
  for (const name of ['session_state', 'iss']) {
    await passThrough(nativeRequest({ url: getURL({ ...DUMMY, [name]: '' }) }))
    await passThrough(nativePost(encode({ ...DUMMY, [name]: '' })))
  }
})

// 17
test('17 next/callbackUrl pasan por stagingLoginReturn existente y fallback seguro /admin', async () => {
  for (const target of ['/admin', 'https://invalid.example/dummy', '//invalid.example/dummy',
    'javascript:synthetic', '']) {
    const html = await (await bridge(nativeRequest({
      url: getURL({ ...DUMMY, next: target, callbackUrl: target }),
    }))).text()
    assert.equal(hiddenFields(html).get('next'), '/admin')
    assert.equal(hiddenFields(html).get('callbackUrl'), '/admin')
    assert.equal(formAction(html), PATH)
  }
  const body = encode({ ...DUMMY, callbackUrl: 'https://invalid.example/dummy' })
  const request = nativePost(body, { url: `${CALLBACK}?next=${encodeURIComponent('//invalid.example/dummy')}` })
  const html = await (await bridge(request)).text()
  const action = new URL(formAction(html), ORIGIN)
  assert.deepEqual([...action.searchParams], [['next', '/admin'], [MARKER, '1']])
  assert.equal(hiddenFields(html).get('callbackUrl'), '/admin')
  assert.equal(hiddenFields(html).has(MARKER), false)
  assert.equal((html.match(/__area4_same_site/g) ?? []).length, 1)
  assert.equal(await request.text(), body, 'sanitizar el reenvío NO cambia el body original')
})

// 18
test('18 POST sólo acepta form-urlencoded con charset UTF-8 opcional, no otros tipos', async () => {
  for (const contentType of ['application/x-www-form-urlencoded',
    'application/x-www-form-urlencoded; charset=utf-8',
    'APPLICATION/X-WWW-FORM-URLENCODED; CHARSET="UTF-8"']) {
    await bridge(nativePost(encode(DUMMY), { headers: { 'content-type': contentType } }))
  }
  for (const contentType of [null, 'text/plain', 'application/json', 'multipart/form-data',
    'application/x-www-form-urlencoded; charset=iso-8859-1',
    'application/x-www-form-urlencoded; boundary=dummy',
    'application/x-www-form-urlencoded-extra']) {
    const body = encode(DUMMY)
    const request = nativePost(body, { headers: { 'content-type': contentType } })
    await passThrough(request)
    assert.equal(request.bodyUsed, false)
    assert.equal(await request.text(), body)
  }
})

// 19
test('19 POST límite real 16 KiB, Content-Length estricto y tamaño UTF-8 en bytes, no caracteres', async () => {
  const prefix = `code=${'d'.repeat(8192)}&state=${'s'.repeat(4096)}&iss=${'i'.repeat(2048)}&session_state=`
  const exact = prefix + 'x'.repeat(MAX_BODY - Buffer.byteLength(prefix, 'utf8'))
  assert.equal(Buffer.byteLength(exact, 'utf8'), MAX_BODY)
  for (const length of [null, String(MAX_BODY)]) {
    const request = nativePost(exact, { headers: { 'content-length': length } })
    await bridge(request)
    assert.equal(request.bodyUsed, false)
    assert.equal(await request.text(), exact)
  }
  for (const length of [String(MAX_BODY + 1), '-1', '+1', '1.5', 'abc', '1e3', '9007199254740992']) {
    const raw = encode(DUMMY)
    const request = nativePost(raw, { headers: { 'content-length': length } })
    await passThrough(request)
    assert.equal(request.bodyUsed, false)
    assert.equal(await request.text(), raw)
  }
  const tooLargeUtf8 = `code=${'é'.repeat(8192)}&state=dummy`
  assert.ok(tooLargeUtf8.length < MAX_BODY)
  assert.ok(Buffer.byteLength(tooLargeUtf8, 'utf8') > MAX_BODY)
  // Un Content-Length pequeño NO sustituye el límite del stream clonado.
  for (const [raw, length] of [[exact + 'x', null], [tooLargeUtf8, null], [tooLargeUtf8, '1']] as const) {
    const request = nativePost(raw, { headers: { 'content-length': length } })
    await passThrough(request)
    assert.equal(request.bodyUsed, false)
    assert.equal(await request.text(), raw)
  }
})

// 20
test('20 clone POST preserva original legible/idéntico; UTF-8 split válido, bytes inválidos y body usado/ausente', async () => {
  const raw = `code=${'é'.repeat(3000)}&state=synthetic-ñ-state`
  const bytes = new TextEncoder().encode(raw)
  // El primer byte de é queda separado del segundo entre chunks.
  const request = nativePost(nativeStream([bytes.slice(0, 6), bytes.slice(6, 1701), bytes.slice(1701)]))
  const html = await (await bridge(request)).text()
  assert.equal(hiddenFields(html).get('code'), 'é'.repeat(3000))
  assert.equal(hiddenFields(html).get('state'), 'synthetic-ñ-state')
  assert.equal(request.bodyUsed, false)
  assert.deepEqual(new Uint8Array(await request.arrayBuffer()), bytes)
  const invalid = new Uint8Array([...new TextEncoder().encode('code=dummy'), 0xc3, 0x28,
    ...new TextEncoder().encode('&state=dummy')])
  const invalidRequest = nativePost(nativeStream([invalid]))
  await passThrough(invalidRequest)
  assert.equal(invalidRequest.bodyUsed, false)
  assert.deepEqual(new Uint8Array(await invalidRequest.arrayBuffer()), invalid)
  const consumed = nativePost()
  assert.equal(await consumed.text(), encode(DUMMY))
  assert.equal(consumed.bodyUsed, true)
  await passThrough(consumed)
  assert.equal(consumed.bodyUsed, true)
  const absent = nativeRequest({ url: CALLBACK, method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' } })
  assert.equal(absent.body, null)
  await passThrough(absent)
})

// 21
test('21 cancelar el reader del clone NO se await: el helper no bloquea con original de tee sin leer', { timeout: 7000 }, async () => {
  const bytes = new TextEncoder().encode(`code=${'d'.repeat(MAX_BODY + 1)}&state=dummy`)
  const request = nativePost(nativeStream([bytes]))
  const pending = preserveStagingMicrosoftCallbackBridge(request, PREVIEW)
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<{ kind: 'deadline' }>(resolve => {
    timer = setTimeout(() => resolve({ kind: 'deadline' }), 1500)
  })
  const outcome = await Promise.race([
    pending.then(value => ({ kind: 'settled' as const, value })), deadline,
  ]).finally(() => { if (timer !== undefined) clearTimeout(timer) })
  // Aún no hemos leído/cancelado la rama original: el resultado debe existir.
  const originalWasUnread = !request.bodyUsed
  // Limpiar la rama original incluso si una regresión await cancel() venció el
  // deadline; no dejar streams abiertos ni esconder el fallo temporal.
  const originalBytes = new Uint8Array(await request.arrayBuffer())
  await pending
  assert.equal(originalWasUnread, true)
  assert.deepEqual(originalBytes, bytes)
  assert.equal(outcome.kind, 'settled', 'await reader.cancel() bloquearía esperando la rama original')
  if (outcome.kind === 'settled') assert.equal(outcome.value, null)
})

// 22
test('22 contrato del caller: null conserva handler ORIGINAL/request/context; 200 sólo presenta y reenvío único', async () => {
  // Harness de dispatch local, NO handler NextAuth ni simulación de login/auth.
  // Su respuesta es un centinela de routing, no una sesión ni grant.
  const context = Object.freeze({ syntheticRoutingContext: true })
  const visits: { request: Request; context: typeof context }[] = []
  const originalResponse = new Response('SYNTHETIC_ORIGINAL_PATH_ONLY', { status: 202 })
  const originalPath = async (request: Request, ctx: typeof context): Promise<Response> => {
    visits.push({ request, context: ctx })
    return originalResponse
  }
  const dispatch = async (request: Request): Promise<Response> => {
    const presentation = await preserveStagingMicrosoftCallbackBridge(request, PREVIEW)
    return presentation ?? originalPath(request, context)
  }
  const malformed = nativeRequest({ url: `${CALLBACK}?code=%GG&state=dummy` })
  assert.equal(await dispatch(malformed), originalResponse)
  assert.equal(visits.length, 1)
  assert.equal(visits[0].request, malformed)
  assert.equal(visits[0].context, context)
  const firstRequest = nativeRequest()
  const presentation = await dispatch(firstRequest)
  assert.equal(presentation.status, 200)
  assert.equal(visits.length, 1, 'el documento NO ejecuta ni da por realizado callback/auth')
  assert.equal(presentation.headers.get('set-cookie'), null)
  const html = await presentation.text()
  const action = new URL(formAction(html), ORIGIN)
  action.search = new URLSearchParams([...hiddenFields(html)]).toString()
  const forwarded = nativeRequest({ url: action.href })
  assert.equal(await dispatch(forwarded), originalResponse)
  assert.equal(visits.length, 2)
  assert.equal(visits[1].request, forwarded)
  assert.equal(visits[1].context, context)
  assert.equal(action.searchParams.get(MARKER), '1')
  assert.equal(action.searchParams.get('code'), DUMMY.code)
  assert.equal(action.searchParams.get('state'), DUMMY.state)
  // El handler ORIGINAL sigue siendo responsable de state/PKCE/NextAuth y
  // preserveStagingLoginReturn posterior. Este harness NO los sustituye/testea.
})
