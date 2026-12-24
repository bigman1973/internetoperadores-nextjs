/**
 * Área 1 · contrato NUEVO de Conectar/callback Outlook: exclusivamente lectura.
 * Ejecutar: node_modules/.bin/tsx --test scripts/test-area1-outlook-oauth-solo-lectura.ts
 *
 * TypeScript transpila las fuentes REALES actuales y node:vm limita sus imports.
 * NextResponse/sesión/permisos/Prisma/fetch son fixtures sintéticos en memoria;
 * PKCE, state, cifrado, autorización, canje, identidad y rutas usan código real.
 * No carga .env, next-auth/Prisma reales, Azure, OAuth/Graph reales ni servidores.
 * No modifica variables reales, BD, fuentes, pruebas heredadas, Git ni producción.
 * No ejecuta build, comandos externos ni fetch de Node. No muestra tokens/secretos.
 */
import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { after, test as nodeTest } from 'node:test'
import { runInNewContext } from 'node:vm'

const ROOT = resolve(__dirname, '..')
const TEST_FILE = resolve(ROOT, 'scripts/test-area1-outlook-oauth-solo-lectura.ts')
const requireLocal = createRequire(resolve(ROOT, 'package.json'))
const ts = requireLocal('typescript') as typeof import('typescript')
const compile = (file: string) => ts.transpileModule(readFileSync(resolve(ROOT, file), 'utf8'), {
  fileName: file,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText
// Instantánea de los archivos locales al iniciar esta ejecución, sin git show/AST.
const CODE = {
  outlook: compile('lib/outlook-user-connection.ts'),
  m365: compile('lib/area1-m365.ts'),
  policy: compile('lib/m365-legacy-policy.ts'),
  callback: compile('app/api/admin/integraciones/outlook/callback/route.ts'),
  connect: compile('app/api/admin/integraciones/outlook/connect/route.ts'),
}
const ID = 71
const EMAIL = 'lector@internetoperadores.com'
const NOW = Date.parse('2026-12-24T08:00:00.000Z')
const SECRET = 'clave-de-cifrado-solo-fixture-local'
const CLIENT_SECRET = 'secreto-aplicacion-solo-fixture-local'
const ACCESS = 'access-sintetico-sin-validez-oauth'
const REFRESH = 'refresh-sintetico-sin-validez-oauth'
const AUTH_CODE = 'code-sintetico-sin-validez-oauth'
const ORIGIN = 'https://staging.internetoperadores.com'
const CALLBACK_PATH = '/api/admin/integraciones/outlook/callback'
const CONNECT_PATH = '/api/admin/integraciones/outlook/connect'
const RETURN_TO = '/admin/crm/contactos?filtro=activos'
const DEFAULT_RETURN = '/admin/crm/contactos'
const COOKIE_NAME = 'crm_outlook_oauth'
const REQUEST_SCOPES = 'offline_access User.Read Mail.Read Calendars.Read'
const READ_SCOPES = 'User.Read Mail.Read Calendars.Read'
const plain = (value: unknown) => JSON.parse(JSON.stringify(value))
const normalizedScopes = (value: string) => [...new Set(value.split(/\s+/).filter(Boolean)
  .map(scope => scope.replace(/^https:\/\/graph\.microsoft\.com\//i, '').toLowerCase()))].sort()
const key = () => crypto.createHash('sha256').update(`outlook-tokens:v1\0${SECRET}`).digest()
function encryptFixture(value: unknown) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${data.toString('base64url')}`
}
function decryptFixture(value: string) {
  const [version, iv, tag, data] = value.split('.')
  assert.equal(version, 'v1')
  const cipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'))
  cipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([cipher.update(Buffer.from(data, 'base64url')), cipher.final()]).toString('utf8')
}
function redact(value: string) {
  for (const fixture of [ACCESS, REFRESH, SECRET, CLIENT_SECRET, AUTH_CODE]) value = value.replaceAll(fixture, '[fixture oculto]')
  return value
}

type Session = { user: { id?: string; userType?: string; email?: string; role?: string } } | null
type CookieWrite = { name: string; value: string; options: Record<string, unknown> }
function harness(env: Record<string, string | undefined> = {}) {
  const state = {
    now: NOW,
    env: {
      NODE_ENV: 'production', VERCEL_ENV: 'preview', OUTLOOK_USER_CALENDAR_ENABLED: 'true',
      AZURE_AD_TENANT_ID: 'tenant-local', AZURE_AD_CLIENT_ID: 'client-local',
      AZURE_AD_CLIENT_SECRET: CLIENT_SECRET, OUTLOOK_TOKEN_ENCRYPTION_KEY: SECRET,
      ...env,
    } as Record<string, string | undefined>,
    token: { access_token: ACCESS, refresh_token: REFRESH, scope: READ_SCOPES } as Record<string, unknown>,
    tokenStatus: 200,
    tokenJsonError: false,
    fetchError: false,
    allowIdentity: false,
    identity: { id: 'object-local', mail: EMAIL, userPrincipalName: EMAIL } as Record<string, unknown>,
    identityStatus: 200,
    session: { user: { id: String(ID), userType: 'admin', email: EMAIL, role: 'COMERCIAL' } } as Session,
    permission: { lectura: true, escritura: true },
  }
  const calls = {
    token: [] as Array<{ url: string; body: Record<string, string> }>,
    identity: [] as Array<{ url: string; method: string }>,
    identityHelper: [] as string[], saveHelper: [] as any[], upserts: [] as any[],
    auth: 0, permission: [] as any[], cookieWrites: [] as CookieWrite[],
    console: [] as string[], forbidden: [] as string[], events: [] as string[],
  }
  const deny = (name: string): never => { calls.forbidden.push(name); throw new Error(`No permitido: ${name}`) }
  const namespace = (name: string, values: Record<string, any>) => new Proxy(values, {
    get(target, field, receiver) {
      if (typeof field === 'symbol') return Reflect.get(target, field, receiver)
      if (Object.hasOwn(target, field)) return Reflect.get(target, field, receiver)
      if (field === '__esModule') return false
      return deny(`${name}.${field}`)
    },
  })
  class FixedDate extends Date {
    constructor(value?: string | number | Date) { super(value === undefined ? state.now : value as string | number) }
    static now() { return state.now }
  }
  const connection = namespace('prisma.outlookConexion', {
    upsert: async (query: any) => {
      calls.upserts.push(structuredClone(query))
      calls.events.push('save')
      return { ...plain(query.create), conectadoAt: new FixedDate() }
    },
  })
  const prisma = namespace('prisma', { outlookConexion: connection })
  // Éste es el ÚNICO fetch visible en la VM. Nunca delega a fetch global/Node.
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.href === 'https://login.microsoftonline.com/tenant-local/oauth2/v2.0/token') {
      assert.equal(init?.method, 'POST')
      assert.equal(init?.cache, 'no-store')
      assert.equal(new Headers(init?.headers).get('content-type'), 'application/x-www-form-urlencoded')
      assert.ok(init?.signal instanceof AbortSignal)
      assert.equal(init.signal.aborted, false)
      assert.ok(init.body instanceof URLSearchParams)
      const entries = [...init.body.entries()]
      assert.equal(new Set(entries.map(([name]) => name)).size, entries.length, 'sin parámetros duplicados')
      calls.token.push({ url: url.href, body: Object.fromEntries(entries) })
      calls.events.push('token')
      if (state.fetchError) throw new Error('Fallo de transporte sintético')
      if (state.tokenJsonError) return new Response('no-json-sintetico', { status: state.tokenStatus })
      return Response.json(state.token, { status: state.tokenStatus })
    }
    if (state.allowIdentity && url.href === 'https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName') {
      assert.equal(init?.method || 'GET', 'GET')
      assert.equal(init?.body, undefined)
      assert.equal(init?.cache, 'no-store')
      assert.equal(new Headers(init?.headers).get('authorization') === `Bearer ${ACCESS}`, true)
      calls.identity.push({ url: url.href, method: 'GET' })
      calls.events.push('identity')
      return Response.json(state.identity, { status: state.identityStatus })
    }
    return deny(`fetch fuera de fixtures: ${url.origin}${url.pathname}`)
  }
  function evaluate(code: string, label: string, imports: Record<string, unknown>, fetchImpl: typeof fetch = fakeFetch) {
    const module = { exports: {} as Record<string, any> }
    runInNewContext(code, {
      module, exports: module.exports,
      require: (name: string) => Object.hasOwn(imports, name) ? imports[name] : deny(`import:${label}:${name}`),
      Buffer, Date: FixedDate, Error, URL, URLSearchParams, Response, Request, Headers, AbortSignal,
      process: Object.freeze({ env: state.env }), fetch: fetchImpl,
      console: namespace('console', {
        log: () => deny('console.log VM'), warn: () => deny('console.warn VM'),
        error: (...args: unknown[]) => { calls.console.push(redact(args.map(String).join(' '))) },
      }),
    }, { filename: label, timeout: 2_000 })
    return module.exports
  }
  const m365 = evaluate(CODE.m365, 'area1-m365.ts', {})
  const policy = evaluate(CODE.policy, 'm365-legacy-policy.ts', {})
  const api = evaluate(CODE.outlook, 'outlook-user-connection.ts', {
    'node:crypto': crypto, '@/lib/prisma': { __esModule: true, default: prisma },
    '@/lib/area1-m365': m365, '@/lib/m365-legacy-policy': policy,
  })
  class SyntheticNextResponse extends Response {
    readonly cookies = {
      set: (name: string, value: string, options: Record<string, unknown>) => {
        calls.cookieWrites.push({ name, value, options: plain(options) })
      },
    }
    static redirect(url: URL | string) {
      return new SyntheticNextResponse(null, { status: 307, headers: { location: String(url) } })
    }
    static json(body: unknown, init?: ResponseInit) {
      const headers = new Headers(init?.headers)
      headers.set('content-type', 'application/json')
      return new SyntheticNextResponse(JSON.stringify(body), { ...init, headers })
    }
  }
  const common = {
    'next/server': namespace('next/server', { NextResponse: SyntheticNextResponse }),
    'next-auth': namespace('next-auth', { getServerSession: async () => { calls.auth++; return state.session } }),
    '@/lib/auth': { authOptions: Object.freeze({}) },
    '@/lib/permisos': namespace('permisos', {
      verificarPermisoServer: async (...args: any[]) => { calls.permission.push(plain(args)); return { ...state.permission } },
    }),
  }
  // Las fachadas sólo instrumentan; ejecutan SIEMPRE el helper real, no reimplementan seguridad.
  const callbackApi = namespace('callback Outlook', {
    exchangeOutlookAuthorizationCode: api.exchangeOutlookAuthorizationCode,
    getMicrosoftUserIdentity: async (token: string) => {
      calls.identityHelper.push(token)
      return api.getMicrosoftUserIdentity(token)
    },
    getOutlookPublicOrigin: api.getOutlookPublicOrigin,
    getOutlookRedirectUri: api.getOutlookRedirectUri,
    readOutlookAuthorizationCookie: api.readOutlookAuthorizationCookie,
    saveOutlookUserConnection: async (...args: any[]) => {
      calls.saveHelper.push(structuredClone(args))
      return api.saveOutlookUserConnection(...args)
    },
  })
  const callback = evaluate(CODE.callback, 'callback/route.ts', { ...common, '@/lib/outlook-user-connection': callbackApi }, async () => deny('fetch directo de callback'))
  const connect = evaluate(CODE.connect, 'connect/route.ts', {
    ...common, '@/lib/outlook-user-connection': namespace('connect Outlook', {
      createOutlookAuthorization: api.createOutlookAuthorization,
      isAllowedCorporateEmail: api.isAllowedCorporateEmail,
      isOutlookUserIntegrationEnabled: api.isOutlookUserIntegrationEnabled,
    }),
  }, async () => deny('fetch directo de connect'))
  const health = () => assert.deepEqual(calls.forbidden, [], 'sin imports, operaciones ni servicios fuera de fixtures')
  function request(url: string, cookie?: string) {
    const req = new Request(url) as Request & { nextUrl: URL; cookies: { get: (name: string) => unknown } }
    req.nextUrl = new URL(url)
    req.cookies = { get: (name: string) => name === COOKIE_NAME && cookie !== undefined ? { value: cookie } : undefined }
    return req
  }
  const authorization = (origin = ORIGIN, returnTo = RETURN_TO, hint: string | null = EMAIL, userId = ID) =>
    api.createOutlookAuthorization(origin, userId, hint, returnTo)
  const exchange = () => api.exchangeOutlookAuthorizationCode(AUTH_CODE, 'verifier-sintetico-local', `${ORIGIN}${CALLBACK_PATH}`)
  const invokeCallback = async (url: string, cookie?: string) => {
    state.allowIdentity = true
    try { return await callback.GET(request(url, cookie)) as SyntheticNextResponse } finally { health() }
  }
  const invokeConnect = async (url = `${ORIGIN}${CONNECT_PATH}?returnTo=${encodeURIComponent(RETURN_TO)}`) => {
    try { return await connect.GET(request(url)) as SyntheticNextResponse } finally { health() }
  }
  return { state, calls, api, authorization, exchange, invokeCallback, invokeConnect, health }
}
type Harness = ReturnType<typeof harness>
function exactRequest(h: Harness, verifier = 'verifier-sintetico-local') {
  assert.equal(h.calls.token.length, 1)
  const body = h.calls.token[0].body
  assert.deepEqual(Object.keys(body).sort(), ['client_id', 'client_secret', 'code', 'code_verifier', 'grant_type', 'redirect_uri', 'scope'])
  assert.equal(body.client_id, 'client-local')
  assert.equal(body.client_secret === CLIENT_SECRET, true)
  assert.equal(body.code === AUTH_CODE, true)
  assert.equal(body.code_verifier, verifier)
  assert.equal(body.grant_type, 'authorization_code')
  assert.equal(body.redirect_uri, `${ORIGIN}${CALLBACK_PATH}`)
  assert.equal(body.scope, REQUEST_SCOPES, 'scope de petición exacto: cuatro, sin writers ni scopes extra')
}
function noIdentitySave(h: Harness) {
  assert.equal(h.calls.identityHelper.length, 0)
  assert.equal(h.calls.identity.length, 0)
  assert.equal(h.calls.saveHelper.length, 0)
  assert.equal(h.calls.upserts.length, 0)
  h.health()
}
function noToken(h: Harness) { assert.equal(h.calls.token.length, 0); noIdentitySave(h) }
function cleared(h: Harness) {
  assert.deepEqual(h.calls.cookieWrites, [{ name: COOKIE_NAME, value: '', options: {
    httpOnly: true, secure: h.state.env.NODE_ENV === 'production', sameSite: 'lax',
    path: '/api/admin/integraciones/outlook', maxAge: 0,
  } }])
}
function redirectStatus(response: Response, status: string, origin = ORIGIN, returnTo = RETURN_TO) {
  assert.equal(response.status, 307)
  const target = new URL(response.headers.get('location')!)
  const expected = new URL(returnTo, origin)
  expected.searchParams.set('outlook', status)
  assert.equal(target.href, expected.href)
  assert.equal([ACCESS, REFRESH, SECRET, CLIENT_SECRET, AUTH_CODE].some(value => target.href.includes(value)), false)
}
function assertAuthorization(h: Harness, result: any, origin = ORIGIN, returnTo = RETURN_TO, loginHint: string | null = EMAIL) {
  const url = new URL(result.url)
  assert.equal(url.origin, 'https://login.microsoftonline.com')
  assert.equal(url.pathname, '/tenant-local/oauth2/v2.0/authorize')
  assert.equal(url.searchParams.get('scope'), REQUEST_SCOPES)
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('response_mode'), 'query')
  assert.equal(url.searchParams.get('client_id'), 'client-local')
  assert.equal(url.searchParams.get('redirect_uri'), `${origin}${CALLBACK_PATH}`)
  assert.equal(url.searchParams.get('prompt'), 'select_account')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('login_hint'), loginHint)
  assert.deepEqual([...url.searchParams.keys()].sort(), [
    'client_id', 'code_challenge', 'code_challenge_method', ...(loginHint === null ? [] : ['login_hint']),
    'prompt', 'redirect_uri', 'response_mode', 'response_type', 'scope', 'state',
  ].sort())
  const payload = h.api.readOutlookAuthorizationCookie(result.cookie)
  assert.equal(payload.userId, ID)
  assert.equal(payload.returnTo, returnTo)
  assert.equal(payload.state, url.searchParams.get('state'))
  assert.match(payload.state, /^[A-Za-z0-9_-]{43}$/)
  assert.match(payload.verifier, /^[A-Za-z0-9_-]{86}$/)
  assert.equal(url.searchParams.get('code_challenge'), crypto.createHash('sha256').update(payload.verifier).digest('base64url'))
  assert.equal(result.cookie.includes(payload.state) || result.cookie.includes(payload.verifier), false)
  assert.equal(decryptFixture(result.cookie).includes(`"createdAt":${NOW}`), true)
  h.health()
  return payload
}
let count = 0
let passed = 0
let failed = 0
const failures: Array<{ name: string; error: string }> = []
function test(name: string, run: () => void | Promise<void>) {
  count++
  nodeTest(name, { concurrency: false }, async () => {
    try { await run(); passed++ } catch (error) {
      failed++
      const message = redact(error instanceof Error ? error.message : String(error))
      failures.push({ name, error: message })
      // No entregar objetos de assert que contengan fixtures al reporter nativo.
      throw new Error(message)
    }
  })
}
after(() => {
  console.log(JSON.stringify({ archivo: TEST_FILE, count, passed, failed,
    isolation: 'Fuentes reales en VM; imports allowlist; crypto real; NextResponse/auth/permisos/Prisma/fetch sintéticos; cero red/BD/OAuth/Graph reales/build/Git/variables reales',
    failures }, null, 2))
})

// Los tres flags son independientes: ninguna combinación debe elevar los cuatro scopes.
for (const environment of ['preview', 'production', 'development']) {
  for (const production of [undefined, '0', '1']) {
    for (const readOnly of [undefined, '0', '1']) {
      for (const legacy of [undefined, '0', '1']) {
        test(`authorize + exchange: ${environment}; prod=${String(production)} RO=${String(readOnly)} legacy=${String(legacy)}`, async () => {
          const h = harness({ VERCEL_ENV: environment, NODE_ENV: environment === 'development' ? 'development' : 'production',
            AREA1_M365_PRODUCCION: production, AREA1_M365_SOLO_LECTURA: readOnly, M365_LEGACY_CRM_EXTERNAL_ENABLED: legacy })
          assertAuthorization(h, h.authorization())
          const token = await h.exchange()
          assert.equal(token.accessToken === ACCESS, true)
          assert.equal(token.refreshToken === REFRESH, true)
          assert.deepEqual(normalizedScopes(token.scopes), normalizedScopes(READ_SCOPES))
          exactRequest(h)
          noIdentitySave(h)
        })
      }
    }
  }
}
test('PKCE/state nuevos en cada autorización; cookie real ligada al usuario y returnTo', () => {
  const h = harness()
  const first = assertAuthorization(h, h.authorization())
  const second = assertAuthorization(h, h.authorization())
  assert.notEqual(first.state, second.state)
  assert.notEqual(first.verifier, second.verifier)
  noToken(h)
})
for (const domain of ['internetoperadores.com', 'lfgd.es', 'farmsplanet.es', 'elypseadvisory.com']) {
  test(`login_hint corporativo normalizado: ${domain}`, () => {
    const h = harness()
    const email = `persona@${domain}`
    assert.equal(h.api.isAllowedCorporateEmail(`  ${email.toUpperCase()}  `), true)
    assertAuthorization(h, h.authorization(ORIGIN, RETURN_TO, `  ${email.toUpperCase()}  `), ORIGIN, RETURN_TO, email)
    noToken(h)
  })
}
for (const hint of [null, '', 'persona@externo.example', 'persona@internetoperadores.com.evil', 'persona@sub.internetoperadores.com', 'x y@internetoperadores.com', 'persona@@internetoperadores.com']) {
  test(`login_hint no corporativo o inválido omitido (${String(hint)})`, () => {
    const h = harness()
    if (hint !== null) assert.equal(h.api.isAllowedCorporateEmail(hint), false)
    assertAuthorization(h, h.authorization(ORIGIN, RETURN_TO, hint), ORIGIN, RETURN_TO, null)
    noToken(h)
  })
}
for (const [input, expected] of [
  ['/admin/crm/contactos', '/admin/crm/contactos'], ['/admin/crm/empresas/empresa-local?tab=agenda#fragmento', '/admin/crm/empresas/empresa-local?tab=agenda'],
  ['https://externo.example/admin/crm/contactos', DEFAULT_RETURN], ['//externo.example/admin/crm/contactos', DEFAULT_RETURN],
  ['/login', DEFAULT_RETURN], ['/admin', DEFAULT_RETURN], ['/administrador/ruta', DEFAULT_RETURN],
  ['/admin/\\externo', DEFAULT_RETURN], ['javascript:alert(1)', DEFAULT_RETURN], ['x'.repeat(1001), DEFAULT_RETURN],
  [null, DEFAULT_RETURN], [undefined, DEFAULT_RETURN],
] as Array<[unknown, string]>) {
  test(`safeReturnTo conserva contrato (${typeof input === 'string' ? input.slice(0, 70) : String(input)})`, () => {
    const h = harness()
    assertAuthorization(h, h.api.createOutlookAuthorization(ORIGIN, ID, EMAIL, input), ORIGIN, expected)
    noToken(h)
  })
}
for (const origin of [ORIGIN, 'https://www.internetoperadores.com']) {
  test(`HTTPS público permitido: ${origin}`, () => {
    const h = harness()
    assertAuthorization(h, h.authorization(origin), origin)
    noToken(h)
  })
}
for (const origin of ['http://staging.internetoperadores.com', 'https://externo.example', 'https://staging.internetoperadores.com.evil', 'https://internetoperadores.com', 'http://localhost:3000', 'http://127.0.0.1:3000']) {
  test(`origen no autorizado en NODE_ENV production: ${origin}`, () => {
    const h = harness()
    assert.throws(() => h.authorization(origin))
    noToken(h)
  })
}
for (const origin of ['http://localhost:3000', 'http://127.0.0.1:3000']) {
  test(`excepción local development preservada: ${origin}`, () => {
    const h = harness({ NODE_ENV: 'development', VERCEL_ENV: 'development' })
    assertAuthorization(h, h.authorization(origin), origin)
    noToken(h)
  })
}
test('origen público configurado diferente bloquea create antes de token', () => {
  const h = harness({ OUTLOOK_USER_CALENDAR_PUBLIC_ORIGIN: 'https://www.internetoperadores.com' })
  assert.throws(() => h.authorization(ORIGIN), /dominio público/)
  noToken(h)
})
test('origen público configurado con espacios conserva HTTPS y coincidencia', () => {
  const h = harness({ OUTLOOK_USER_CALENDAR_PUBLIC_ORIGIN: `  ${ORIGIN}  ` })
  assertAuthorization(h, h.authorization())
  noToken(h)
})
for (const field of ['state', 'verifier', 'userId', 'createdAt']) {
  test(`cookie real rechaza payload incompleto: ${field}`, () => {
    const h = harness()
    const payload: Record<string, unknown> = { state: 'state-fixture', verifier: 'verifier-fixture', userId: ID, createdAt: NOW, returnTo: RETURN_TO }
    delete payload[field]
    assert.throws(() => h.api.readOutlookAuthorizationCookie(encryptFixture(payload)))
    noToken(h)
  })
}
for (const userId of ['71', null, 71.5]) {
  test(`cookie real rechaza userId no entero (${String(userId)})`, () => {
    const h = harness()
    assert.throws(() => h.api.readOutlookAuthorizationCookie(encryptFixture({ state: 'state-fixture', verifier: 'verifier-fixture', userId, createdAt: NOW })))
    noToken(h)
  })
}
test('cookie real acepta frontera diez minutos y rechaza expiración posterior', () => {
  const h = harness()
  const result = h.authorization()
  h.state.now += 10 * 60 * 1000
  assert.equal(h.api.readOutlookAuthorizationCookie(result.cookie).userId, ID)
  h.state.now++
  assert.throws(() => h.api.readOutlookAuthorizationCookie(result.cookie), /caducado/)
  noToken(h)
})
test('cookie cifrada real detecta manipulación y formato inválido', () => {
  const h = harness()
  const result = h.authorization()
  const parts = result.cookie.split('.')
  parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1)
  for (const value of [parts.join('.'), 'v2.a.b.c', 'v1.a.b', '', 'sin-cifrar']) assert.throws(() => h.api.readOutlookAuthorizationCookie(value))
  noToken(h)
})

const acceptedScopes = [
  READ_SCOPES, REQUEST_SCOPES,
  'user.read MAIL.READ calendars.read',
  '  offline_access\tUSER.READ\nMail.Read  Calendars.Read  ',
  'https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Calendars.Read',
  'HTTPS://GRAPH.MICROSOFT.COM/USER.READ Mail.Read https://graph.microsoft.com/Calendars.Read OFFLINE_ACCESS',
  'Calendars.Read User.Read Mail.Read User.Read',
]
for (const [index, scope] of acceptedScopes.entries()) {
  test(`exchange acepta scope RO efectivo normalizado #${index + 1}, offline_access opcional`, async () => {
    const h = harness()
    h.state.token.scope = scope
    const token = await h.exchange()
    assert.equal(token.accessToken === ACCESS, true)
    assert.equal(token.refreshToken === REFRESH, true)
    assert.deepEqual(normalizedScopes(token.scopes), normalizedScopes(scope))
    exactRequest(h)
    noIdentitySave(h)
  })
}
const rejectedExtras = [
  'Mail.Send', 'Mail.ReadWrite', 'Calendars.ReadWrite', 'User.Read.All', 'User.ReadWrite.All',
  'Mail.Read.All', 'Mail.Read.Shared', 'Mail.ReadWrite.Shared', 'Mail.Send.Shared',
  'Calendars.Read.All', 'Calendars.Read.Shared', 'Calendars.ReadWrite.Shared',
  '.All', '.Shared', '.default', 'Mail.ReadBasic', 'Mail.ReadBasic.All', 'Contacts.Read',
  'openid', 'profile', 'email', 'offline_accessx', 'api://fixture/User.Read', 'Scope.Desconocido',
]
for (const extra of rejectedExtras) {
  for (const representation of [extra, `HTTPS://GRAPH.MICROSOFT.COM/${extra.toUpperCase()}`]) {
    test(`exchange rechaza CUALQUIER scope extra: ${representation}`, async () => {
      const h = harness()
      h.state.token.scope = `${REQUEST_SCOPES} ${representation}`
      await assert.rejects(() => h.exchange())
      exactRequest(h)
      noIdentitySave(h)
    })
  }
}
for (const missing of ['User.Read', 'Mail.Read', 'Calendars.Read']) {
  for (const offline of [false, true]) {
    test(`exchange rechaza scope faltante ${missing}; offline_access=${String(offline)}`, async () => {
      const h = harness()
      h.state.token.scope = `${offline ? 'offline_access ' : ''}${READ_SCOPES.split(' ').filter(scope => scope !== missing).join(' ')}`
      await assert.rejects(() => h.exchange())
      exactRequest(h)
      noIdentitySave(h)
    })
  }
}
for (const [name, scope] of [
  ['ausente', undefined], ['nulo', null], ['vacío', ''], ['blancos', ' \t\n '], ['sólo offline_access', 'offline_access'],
  ['writer de correo en lugar de Read', 'User.Read Mail.ReadWrite Calendars.Read'],
  ['writer de calendario en lugar de Read', 'User.Read Mail.Read Calendars.ReadWrite'],
  ['todos writers antiguos', 'offline_access User.Read Mail.Send Mail.ReadWrite Calendars.ReadWrite'],
  ['scope array', ['User.Read', 'Mail.Read', 'Calendars.Read']], ['scope objeto', {}], ['scope numérico', 42],
] as Array<[string, unknown]>) {
  test(`exchange rechaza ${name}, sin inferir scope de la petición`, async () => {
    const h = harness()
    if (scope === undefined) delete h.state.token.scope
    else h.state.token.scope = scope
    await assert.rejects(() => h.exchange())
    exactRequest(h)
    noIdentitySave(h)
  })
}
for (const status of [400, 401, 403, 429, 500, 503]) {
  test(`exchange rechaza HTTP ${status} incluso con tokens y scope RO presentes`, async () => {
    const h = harness()
    h.state.tokenStatus = status
    h.state.token.error = 'invalid_grant'
    await assert.rejects(() => h.exchange())
    exactRequest(h)
    noIdentitySave(h)
  })
}
for (const tokenName of ['access_token', 'refresh_token']) {
  for (const value of [undefined, '', null]) {
    test(`exchange exige ${tokenName} (${String(value)}) aunque scope efectivo RO válido`, async () => {
      const h = harness()
      if (value === undefined) delete h.state.token[tokenName]
      else h.state.token[tokenName] = value
      await assert.rejects(() => h.exchange())
      exactRequest(h)
      noIdentitySave(h)
    })
  }
}
for (const condition of ['json', 'transport']) {
  test(`exchange rechaza fallo sintético ${condition}, sin efectos secundarios`, async () => {
    const h = harness()
    h.state.tokenJsonError = condition === 'json'
    h.state.fetchError = condition === 'transport'
    await assert.rejects(() => h.exchange())
    exactRequest(h)
    noIdentitySave(h)
  })
}

for (const environment of ['preview', 'production', 'development']) {
  test(`ruta Conectar REAL ${environment}: autorización exact4 + cookie segura, cero token`, async () => {
    const h = harness({ VERCEL_ENV: environment, NODE_ENV: environment === 'development' ? 'development' : 'production',
      AREA1_M365_PRODUCCION: '1', AREA1_M365_SOLO_LECTURA: '0', M365_LEGACY_CRM_EXTERNAL_ENABLED: '1' })
    const response = await h.invokeConnect()
    assert.equal(response.status, 307)
    assert.equal(h.calls.auth, 1)
    assert.deepEqual(h.calls.permission, [[ID, 'admin.crm.contactos', 'COMERCIAL']])
    assert.equal(h.calls.cookieWrites.length, 1)
    const cookie = h.calls.cookieWrites[0]
    assert.equal(cookie.name, COOKIE_NAME)
    assert.deepEqual(cookie.options, { httpOnly: true, secure: environment !== 'development', sameSite: 'lax', path: '/api/admin/integraciones/outlook', maxAge: 600 })
    assertAuthorization(h, { url: response.headers.get('location'), cookie: cookie.value })
    noToken(h)
  })
}
for (const condition of ['sin-session', 'sin-id', 'no-admin', 'sin-permiso', 'disabled', 'correo-externo', 'origen-invalido']) {
  test(`ruta Conectar REAL deniega ${condition} sin token ni guardado`, async () => {
    const h = harness()
    let origin = ORIGIN
    let status = 401
    if (condition === 'sin-session') h.state.session = null
    if (condition === 'sin-id') delete h.state.session!.user.id
    if (condition === 'no-admin') h.state.session!.user.userType = 'cliente'
    if (condition === 'sin-permiso') { h.state.permission.escritura = false; status = 403 }
    if (condition === 'disabled') { h.state.env.OUTLOOK_USER_CALENDAR_ENABLED = 'false'; status = 503 }
    if (condition === 'correo-externo') { h.state.session!.user.email = 'ajeno@externo.example'; status = 422 }
    if (condition === 'origen-invalido') { origin = 'https://externo.example'; status = 500 }
    const response = await h.invokeConnect(`${origin}${CONNECT_PATH}`)
    assert.equal(response.status, status)
    assert.equal(h.calls.cookieWrites.length, 0)
    noToken(h)
  })
}

for (const [index, scope] of acceptedScopes.entries()) {
  test(`callback REAL éxito RO #${index + 1}: canje → identidad propia → save real en memoria`, async () => {
    const h = harness({ AREA1_M365_PRODUCCION: '0', AREA1_M365_SOLO_LECTURA: '0', M365_LEGACY_CRM_EXTERNAL_ENABLED: '0' })
    h.state.token.scope = scope
    const authorization = h.authorization()
    const payload = h.api.readOutlookAuthorizationCookie(authorization.cookie)
    const response = await h.invokeCallback(`${ORIGIN}${CALLBACK_PATH}?state=${payload.state}&code=${AUTH_CODE}`, authorization.cookie)
    redirectStatus(response, 'conectado')
    exactRequest(h, payload.verifier)
    assert.deepEqual(h.calls.events, ['token', 'identity', 'save'])
    assert.equal(h.calls.identityHelper.length, 1)
    assert.equal(h.calls.identityHelper[0] === ACCESS, true)
    assert.equal(h.calls.identity.length, 1)
    assert.deepEqual(h.calls.permission, [[ID, 'admin.crm.contactos', 'COMERCIAL']])
    assert.equal(h.calls.saveHelper.length, 1)
    const args = h.calls.saveHelper[0]
    assert.equal(args[0], ID)
    assert.equal(args[1], EMAIL)
    assert.deepEqual(plain(args[2]), { email: EMAIL, objectId: 'object-local', tenantId: 'tenant-local' })
    assert.equal(args[3] === REFRESH, true)
    assert.deepEqual(normalizedScopes(args[4]), normalizedScopes(scope))
    assert.equal(h.calls.upserts.length, 1)
    const query = h.calls.upserts[0]
    assert.deepEqual(plain(query.where), { usuarioId: ID })
    for (const stored of [query.create, query.update]) {
      assert.equal(stored.email, EMAIL)
      assert.equal(stored.microsoftObjectId, 'object-local')
      assert.equal(stored.tenantId, 'tenant-local')
      assert.deepEqual(normalizedScopes(stored.scopes), normalizedScopes(scope))
      assert.equal(decryptFixture(stored.refreshTokenCifrado) === REFRESH, true)
      assert.equal(stored.refreshTokenCifrado.includes(REFRESH), false)
    }
    cleared(h)
    assert.equal(h.calls.console.length, 0)
    h.health()
  })
}
for (const [name, scope] of [
  ['Mail.Send', `${REQUEST_SCOPES} Mail.Send`], ['Mail.ReadWrite', `${REQUEST_SCOPES} Mail.ReadWrite`],
  ['Calendars.ReadWrite', `${REQUEST_SCOPES} Calendars.ReadWrite`], ['Graph writer prefijado/case', `${REQUEST_SCOPES} HTTPS://GRAPH.MICROSOFT.COM/MAIL.SEND`],
  ['.default', `${REQUEST_SCOPES} https://graph.microsoft.com/.default`], ['.All', `${REQUEST_SCOPES} Mail.Read.All`],
  ['.Shared', `${REQUEST_SCOPES} Calendars.Read.Shared`], ['sin scope', undefined], ['scope vacío', ''],
  ...['User.Read', 'Mail.Read', 'Calendars.Read'].map(missing => [`falta ${missing}`, READ_SCOPES.split(' ').filter(scope => scope !== missing).join(' ')]),
] as Array<[string, unknown]>) {
  test(`callback REAL ${name}: error ANTES de identidad/save, sin fallback de scope`, async () => {
    const h = harness()
    if (scope === undefined) delete h.state.token.scope
    else h.state.token.scope = scope
    const authorization = h.authorization()
    const payload = h.api.readOutlookAuthorizationCookie(authorization.cookie)
    const response = await h.invokeCallback(`${ORIGIN}${CALLBACK_PATH}?state=${payload.state}&code=${AUTH_CODE}`, authorization.cookie)
    redirectStatus(response, 'error')
    exactRequest(h, payload.verifier)
    assert.deepEqual(h.calls.events, ['token'])
    noIdentitySave(h)
    cleared(h)
    assert.equal(h.calls.console.length, 1)
  })
}
for (const condition of ['http-error', 'access-ausente', 'refresh-ausente', 'json-error', 'transport-error']) {
  test(`callback REAL ${condition}: sin identidad/save después del fallo de canje`, async () => {
    const h = harness()
    if (condition === 'http-error') h.state.tokenStatus = 400
    if (condition === 'access-ausente') delete h.state.token.access_token
    if (condition === 'refresh-ausente') delete h.state.token.refresh_token
    if (condition === 'json-error') h.state.tokenJsonError = true
    if (condition === 'transport-error') h.state.fetchError = true
    const authorization = h.authorization()
    const payload = h.api.readOutlookAuthorizationCookie(authorization.cookie)
    const response = await h.invokeCallback(`${ORIGIN}${CALLBACK_PATH}?state=${payload.state}&code=${AUTH_CODE}`, authorization.cookie)
    redirectStatus(response, 'error')
    exactRequest(h, payload.verifier)
    noIdentitySave(h)
    cleared(h)
  })
}
for (const condition of ['state-ausente', 'state-ajeno', 'userId-ajeno', 'cookie-ausente', 'cookie-corrupta', 'cookie-caducada', 'sin-permiso', 'cancelacion', 'code-ausente']) {
  test(`callback REAL deniega ${condition} ANTES del canje`, async () => {
    const h = harness()
    const authorization = h.authorization()
    const payload = h.api.readOutlookAuthorizationCookie(authorization.cookie)
    let cookie: string | undefined = authorization.cookie
    const url = new URL(`${ORIGIN}${CALLBACK_PATH}`)
    url.searchParams.set('state', payload.state)
    url.searchParams.set('code', AUTH_CODE)
    let status = 'estado'
    let returnTo = RETURN_TO
    if (condition === 'state-ausente') url.searchParams.delete('state')
    if (condition === 'state-ajeno') url.searchParams.set('state', 'state-ajeno-local')
    if (condition === 'userId-ajeno') h.state.session!.user.id = '999'
    if (condition === 'cookie-ausente') { cookie = undefined; status = 'caducado'; returnTo = DEFAULT_RETURN }
    if (condition === 'cookie-corrupta') { cookie = 'v1.cookie.corrupta.fixture'; status = 'caducado'; returnTo = DEFAULT_RETURN }
    if (condition === 'cookie-caducada') { h.state.now += 600_001; status = 'caducado'; returnTo = DEFAULT_RETURN }
    if (condition === 'sin-permiso') { h.state.permission.escritura = false; status = 'permiso' }
    if (condition === 'cancelacion') { url.searchParams.set('error', 'access_denied'); status = 'cancelado' }
    if (condition === 'code-ausente') { url.searchParams.delete('code'); status = 'cancelado' }
    const response = await h.invokeCallback(url.href, cookie)
    redirectStatus(response, status, ORIGIN, returnTo)
    noToken(h)
    assert.equal(h.calls.permission.length, condition === 'sin-permiso' ? 1 : 0)
    if (condition === 'cookie-ausente') assert.equal(h.calls.cookieWrites.length, 0)
    else cleared(h)
    assert.equal(h.calls.console.length, 0)
  })
}
for (const condition of ['sin-session', 'no-admin', 'sin-id', 'sin-email']) {
  test(`callback REAL sesión ${condition}: fallback antes de permiso/token`, async () => {
    const h = harness()
    const authorization = h.authorization()
    const payload = h.api.readOutlookAuthorizationCookie(authorization.cookie)
    if (condition === 'sin-session') h.state.session = null
    if (condition === 'no-admin') h.state.session!.user.userType = 'cliente'
    if (condition === 'sin-id') delete h.state.session!.user.id
    if (condition === 'sin-email') delete h.state.session!.user.email
    const response = await h.invokeCallback(`${ORIGIN}${CALLBACK_PATH}?state=${payload.state}&code=${AUTH_CODE}`, authorization.cookie)
    redirectStatus(response, 'sesion', ORIGIN, DEFAULT_RETURN)
    noToken(h)
    assert.equal(h.calls.permission.length, 0)
    assert.equal(h.calls.cookieWrites.length, 0)
  })
}
for (const condition of ['configured-mismatch', 'https-externo', 'http-publico']) {
  test(`callback REAL origen ${condition}: denegación antes de sesión/permiso/token`, async () => {
    const h = harness()
    const authorization = h.authorization()
    let origin = ORIGIN
    let status = 500
    if (condition === 'configured-mismatch') { h.state.env.OUTLOOK_USER_CALENDAR_PUBLIC_ORIGIN = 'https://www.internetoperadores.com'; status = 400 }
    if (condition === 'https-externo') origin = 'https://externo.example'
    if (condition === 'http-publico') origin = 'http://staging.internetoperadores.com'
    const response = await h.invokeCallback(`${origin}${CALLBACK_PATH}?code=${AUTH_CODE}&state=state-local`, authorization.cookie)
    assert.equal(response.status, status)
    assert.equal(h.calls.auth, 0)
    assert.equal(h.calls.permission.length, 0)
    assert.equal(h.calls.cookieWrites.length, 0)
    noToken(h)
  })
}
for (const condition of ['identidad-ajena', 'identidad-externa', 'sin-objectId', 'identity-http-error']) {
  test(`callback REAL conserva identidad ${condition}: canje RO válido pero cero save`, async () => {
    const h = harness()
    const authorization = h.authorization()
    const payload = h.api.readOutlookAuthorizationCookie(authorization.cookie)
    if (condition === 'identidad-ajena') h.state.identity.mail = 'otro@internetoperadores.com'
    if (condition === 'identidad-externa') h.state.identity.mail = 'ajeno@externo.example'
    if (condition === 'sin-objectId') delete h.state.identity.id
    if (condition === 'identity-http-error') h.state.identityStatus = 403
    const response = await h.invokeCallback(`${ORIGIN}${CALLBACK_PATH}?state=${payload.state}&code=${AUTH_CODE}`, authorization.cookie)
    redirectStatus(response, 'error')
    exactRequest(h, payload.verifier)
    assert.equal(h.calls.identityHelper.length, 1)
    assert.equal(h.calls.identity.length, 1)
    assert.equal(h.calls.upserts.length, 0)
    // Identidad corporativa ajena llega al save real, cuya igualdad la rechaza antes de Prisma.
    assert.equal(h.calls.saveHelper.length, condition === 'identidad-ajena' ? 1 : 0)
    cleared(h)
    h.health()
  })
}
