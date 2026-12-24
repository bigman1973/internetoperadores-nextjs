/**
 * Helper Outlook REAL en VM; Prisma y fetch sólo en memoria, node:crypto real.
 * Ejecutar: node_modules/.bin/tsx scripts/test-area1-outlook-token-lectura.ts
 * No carga Prisma real, .env, OAuth real, BD, servidor ni proveedores. No build.
 * La comparación heredada ejecuta la base 8fe (git show local), no usa AST
 * como prueba de identidad. Todos los tokens/secretos son fixtures sintéticos.
 */
import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'

const ROOT = resolve(__dirname, '..')
const requireLocal = createRequire(resolve(ROOT, 'package.json'))
const ts = requireLocal('typescript') as typeof import('typescript')
const source = (file: string) => readFileSync(resolve(ROOT, file), 'utf8')
const ORIGINAL_REF = '8fe3362e9b928b3d6eb0e76dcfbac9183c4f3f05'
const original = (file: string) => execFileSync('git', ['show', `${ORIGINAL_REF}:${file}`], { cwd: ROOT, encoding: 'utf8' })
const compile = (text: string, file: string) => ts.transpileModule(text, {
  fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText
const CODE = {
  outlook: compile(source('lib/outlook-user-connection.ts'), 'outlook-user-connection.ts'),
  originalOutlook: compile(original('lib/outlook-user-connection.ts'), 'original-outlook-user-connection.ts'),
  m365: compile(source('lib/area1-m365.ts'), 'area1-m365.ts'),
  originalM365: compile(original('lib/area1-m365.ts'), 'original-area1-m365.ts'),
  policy: compile(source('lib/m365-legacy-policy.ts'), 'm365-legacy-policy.ts'),
  graph: compile(source('lib/area1-m365-graph.ts'), 'area1-m365-graph.ts'),
}
const ID = 71
const EMAIL = 'lector@internetoperadores.com'
const NOW = Date.parse('2026-12-24T08:00:00Z')
const SECRET = 'clave-local-sintetica-no-produccion'
const REFRESH = 'refresh-local-sintetico'
const ROTATED = 'refresh-local-rotado'
const ACCESS = 'access-local-sintetico'
const INVENTORY = 'offline_access User.Read Mail.Read Mail.ReadWrite Mail.Send Calendars.Read Calendars.ReadWrite'
type Need = 'correo-lectura' | 'calendario-lectura'
const needs: Need[] = ['correo-lectura', 'calendario-lectura']
const permission = (need: Need) => need === 'correo-lectura' ? 'Mail.Read' : 'Calendars.Read'
const writePermission = (need: Need) => `${permission(need)}Write`
const clone = <T>(value: T): T => structuredClone(value)
const plain = (value: unknown) => JSON.parse(JSON.stringify(value))
class FixedDate extends Date {
  constructor(value?: string | number | Date) { super(value === undefined ? NOW : value as string | number) }
  static now() { return NOW }
}
// Reproduce únicamente el formato local del cifrado; el descifrado del helper es REAL.
const key = () => crypto.createHash('sha256').update(`outlook-tokens:v1\0${SECRET}`).digest()
function encryptFixture(text: string) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${data.toString('base64url')}`
}
function decryptFixture(value: string) {
  const [version, iv, tag, data] = value.split('.')
  assert.equal(version, 'v1')
  const cipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'))
  cipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([cipher.update(Buffer.from(data, 'base64url')), cipher.final()]).toString('utf8')
}
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}
type Row = {
  usuarioId: number; email: string; microsoftObjectId: string; tenantId: string
  refreshTokenCifrado: string; scopes: string; conectadoAt: Date; revocadoAt: Date | null
  ultimoError: string | null; ultimoUsoAt: Date | null
}
function harness(legacy = false) {
  const state = {
    env: {
      NODE_ENV: 'test', VERCEL_ENV: 'production', AREA1_M365_PRODUCCION: '0', AREA1_M365_SOLO_LECTURA: '1',
      M365_LEGACY_CRM_EXTERNAL_ENABLED: '0', OUTLOOK_USER_CALENDAR_ENABLED: 'true',
      AZURE_AD_TENANT_ID: 'tenant-local', AZURE_AD_CLIENT_ID: 'client-local', AZURE_AD_CLIENT_SECRET: 'secret-local',
      OUTLOOK_TOKEN_ENCRYPTION_KEY: SECRET,
    } as Record<string, string | undefined>,
    row: {
      usuarioId: ID, email: EMAIL, microsoftObjectId: 'object-local', tenantId: 'tenant-local',
      refreshTokenCifrado: encryptFixture(REFRESH), scopes: INVENTORY, conectadoAt: new Date(NOW - 1000),
      revocadoAt: null, ultimoError: 'error-anterior', ultimoUsoAt: null,
    } as Row | null,
    user: { id: ID, email: EMAIL, activo: true } as { id: number; email: string; activo: boolean } | null,
    response: { access_token: ACCESS, refresh_token: ROTATED, scope: 'User.Read Mail.Read Calendars.Read' } as Record<string, unknown>,
    status: 200,
    wait: null as ReturnType<typeof deferred> | null,
    beforeUpdate: null as (() => void) | null,
    forcedCount: null as number | null,
  }
  const started = deferred()
  const calls = {
    reads: [] as any[], updates: [] as any[], upserts: [] as any[], refreshes: [] as any[], graph: [] as any[],
    denied: [] as string[], returnedTokens: 0,
  }
  const deny = (name: string): never => { calls.denied.push(name); throw new Error(`No permitido: ${name}`) }
  function matches(where: any) {
    if (!state.row) return false
    for (const [field, value] of Object.entries(where)) {
      if (field === 'usuario') {
        const expected = (value as any).is
        if (!expected || !state.user || Object.entries(expected).some(([key, wanted]) => (state.user as any)[key] !== wanted)) return false
      } else {
        const current = (state.row as any)[field]
        if (value instanceof Date ? !(current instanceof Date && current.getTime() === value.getTime()) : current !== value) return false
      }
    }
    return true
  }
  async function update(query: any, many: boolean) {
    const captured = clone(query)
    state.beforeUpdate?.()
    state.beforeUpdate = null
    const count = state.forcedCount ?? (matches(query.where) ? 1 : 0)
    calls.updates.push({ many, ...captured, count })
    if (count === 1) Object.assign(state.row!, clone(query.data))
    if (!many && count !== 1) throw new Error('Registro no encontrado')
    return many ? { count } : clone(state.row)
  }
  const connection = {
    findUnique: async (query: any) => {
      calls.reads.push(clone(query))
      assert.equal(query.where.usuarioId, ID)
      if (!state.row) return null
      if (query.select) return Object.fromEntries(Object.keys(query.select).map(k => [k, clone((state.row as any)[k])]))
      const row = clone(state.row) as any
      if (query.include) {
        assert.deepEqual(plain(query.include), { usuario: { select: { email: true, activo: true } } })
        row.usuario = state.user ? { email: state.user.email, activo: state.user.activo } : null
      }
      return row
    },
    update: (query: any) => update(query, false),
    updateMany: (query: any) => update(query, true),
    upsert: async (query: any) => {
      calls.upserts.push(clone(query))
      state.row = state.row ? { ...state.row, ...clone(query.update) } : {
        ...clone(query.create), conectadoAt: new Date(NOW), revocadoAt: null, ultimoError: null, ultimoUsoAt: null,
      }
      return clone(state.row)
    },
  }
  const prisma = new Proxy({ outlookConexion: connection }, { get: (target, field) =>
    field === 'outlookConexion' ? target.outlookConexion : deny(`Prisma.${String(field)}`) })
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.href, 'https://login.microsoftonline.com/tenant-local/oauth2/v2.0/token')
    assert.equal(init?.method, 'POST')
    assert.equal(init?.cache, 'no-store')
    assert.equal(new Headers(init?.headers).get('content-type'), 'application/x-www-form-urlencoded')
    const body = Object.fromEntries(new URLSearchParams(init?.body as URLSearchParams))
    calls.refreshes.push({ url: url.href, body })
    started.resolve()
    if (state.wait) await state.wait.promise
    return Response.json(state.response, { status: state.status })
  }
  function evaluate(code: string, label: string, imports: Record<string, unknown>, fetchImpl: typeof fetch = fakeFetch) {
    const module = { exports: {} as Record<string, any> }
    runInNewContext(code, {
      module, exports: module.exports,
      require: (name: string) => Object.hasOwn(imports, name) ? imports[name] : deny(`import:${name}`),
      Buffer, Date: FixedDate, Error, URL, URLSearchParams, Response, Request, Headers, AbortSignal,
      process: { env: state.env }, fetch: fetchImpl,
      console: { log: () => deny('console.log VM'), error: () => deny('console.error VM') },
    }, { filename: label, timeout: 2000 })
    return module.exports
  }
  const m365 = evaluate(legacy ? CODE.originalM365 : CODE.m365, 'area1-m365', {})
  const policy = evaluate(CODE.policy, 'm365-legacy-policy', {})
  const api = evaluate(legacy ? CODE.originalOutlook : CODE.outlook, 'outlook-user-connection', {
    'node:crypto': crypto, '@/lib/prisma': { __esModule: true, default: prisma },
    '@/lib/area1-m365': m365, '@/lib/m365-legacy-policy': policy,
  })
  const graph = evaluate(CODE.graph, 'area1-m365-graph', {}, async () => deny('Graph sin fetch explícito'))
  const graphFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://graph.microsoft.com')
    assert.ok(['/v1.0/me/messages', '/v1.0/me/calendarView'].includes(url.pathname), 'sólo buzón/agenda propios')
    assert.equal(init?.method || 'GET', 'GET')
    assert.equal(init?.body, undefined)
    assert.equal(new Headers(init?.headers).get('authorization') === `Bearer ${ACCESS}`, true)
    assert.equal(init?.cache, 'no-store')
    calls.graph.push({ path: url.pathname, method: init?.method || 'GET' })
    return Response.json({ value: [] })
  }
  async function token(need: Need | 'correo' | 'calendario' | undefined, expected = EMAIL) {
    const result = await api.getOutlookUserAccessToken(ID, expected, need)
    calls.returnedTokens++
    return result
  }
  const health = () => assert.deepEqual(calls.denied, [], 'ninguna dependencia o servicio fuera de los mocks')
  return { state, calls, api, graph, graphFetch, started, token, health }
}
type Harness = ReturnType<typeof harness>
function assertCAS(h: Harness, snapshot: Row, count = 1) {
  assert.equal(h.calls.updates.length, 1)
  const update = h.calls.updates[0]
  assert.equal(update.many, true, 'lectura sólo updateMany condicional')
  assert.equal(update.count, count)
  for (const field of ['usuarioId', 'refreshTokenCifrado', 'conectadoAt', 'scopes', 'email'] as const) {
    assert.deepEqual(plain(update.where[field]), plain(snapshot[field]), `generation.${field}`)
  }
  assert.equal(update.where.revocadoAt, null)
  assert.deepEqual(plain(update.where.usuario), { is: { id: ID, email: EMAIL, activo: true } })
  assert.equal(Object.hasOwn(update.data, 'scopes'), false, 'inventario OMITIDO, nunca reescrito')
  h.health()
}
const noRefresh = (h: Harness) => {
  assert.equal(h.calls.refreshes.length, 0)
  assert.equal(h.calls.updates.length, 0)
  assert.equal(h.calls.returnedTokens, 0)
  assert.equal(h.calls.graph.length, 0)
  h.health()
}
const tests: Array<{ name: string; run: () => Promise<void> }> = []
const test = (name: string, run: () => Promise<void>) => tests.push({ name, run })
for (const need of needs) {
  test(`${need}: concesión Read mínima, token propio y Graph real GET /me`, async () => {
    const h = harness()
    h.state.row!.scopes = `offline_access User.Read ${permission(need)}`
    h.state.response.scope = `User.Read ${permission(need)}`
    const snapshot = clone(h.state.row!)
    const result = await h.token(need)
    assert.equal(result.mailbox, EMAIL)
    assert.equal(result.accessToken === ACCESS, true)
    assert.equal(h.calls.refreshes[0].body.refresh_token === REFRESH, true, 'decrypt real')
    assert.equal(h.calls.refreshes[0].body.scope, `offline_access User.Read ${permission(need)}`)
    assert.equal(/Mail.Send|ReadWrite/.test(h.calls.refreshes[0].body.scope), false)
    if (need === 'correo-lectura') await h.graph.leerCorreosRecibidos(result.accessToken, ['persona@cliente.example'], { desde: new Date(NOW) }, h.graphFetch)
    else await h.graph.leerAgendaOutlook(result.accessToken, new Date(NOW), new Date(NOW + 86400000), h.graphFetch)
    assert.deepEqual(h.calls.graph, [{ path: need === 'correo-lectura' ? '/v1.0/me/messages' : '/v1.0/me/calendarView', method: 'GET' }])
    assertCAS(h, snapshot)
  })
  test(`${need}: concesión existente RW compatible, sin Mail.Send ni scopes vecinos`, async () => {
    const h = harness()
    h.state.row!.scopes = `offline_access User.Read ${writePermission(need)} Mail.Send`
    h.state.response.scope = `User.Read ${writePermission(need)}`
    await h.token(need)
    assert.equal(h.calls.refreshes[0].body.scope, `offline_access User.Read ${writePermission(need)}`)
    assert.equal(h.calls.refreshes[0].body.scope.includes('Mail.Send'), false)
    h.health()
  })
  test(`${need}: prefiere Read existente frente a RW y no sustituye inventario amplio`, async () => {
    const h = harness()
    h.state.response.scope = `User.Read ${permission(need)}`
    const snapshot = clone(h.state.row!)
    await h.token(need)
    assert.equal(h.calls.refreshes[0].body.scope, `offline_access User.Read ${permission(need)}`)
    assert.equal(h.state.row!.scopes, INVENTORY)
    assert.equal(decryptFixture(h.state.row!.refreshTokenCifrado) === ROTATED, true)
    assert.equal(h.state.row!.ultimoError, null)
    assertCAS(h, snapshot)
  })
  test(`${need}: igualdad normalizada de expected, conexión y usuario vivo`, async () => {
    const h = harness()
    h.state.user!.email = `  ${EMAIL.toUpperCase()}  `
    h.state.row!.email = ` ${EMAIL.toUpperCase()} `
    const result = await h.token(need, `  ${EMAIL.toUpperCase()}  `)
    assert.equal(result.mailbox, EMAIL)
    assert.equal(h.calls.updates[0].where.usuario.is.email, h.state.user!.email)
    h.health()
  })
  for (const enabled of [undefined, 'false', 'TRUE', '1']) {
    test(`${need}: OUTLOOK enabled=${String(enabled)} bloquea antes de Prisma`, async () => {
      const h = harness()
      h.state.env.OUTLOOK_USER_CALENDAR_ENABLED = enabled
      await assert.rejects(() => h.token(need), /no está activa/)
      assert.equal(h.calls.reads.length, 0)
      noRefresh(h)
    })
  }
  for (const flags of ['0', undefined]) {
    test(`${need}: propio/Mi Día independiente de flags CRM/prod/RO=${String(flags)}`, async () => {
      const h = harness()
      h.state.env.AREA1_M365_SOLO_LECTURA = flags
      h.state.env.AREA1_M365_PRODUCCION = flags
      h.state.env.M365_LEGACY_CRM_EXTERNAL_ENABLED = flags
      await h.token(need)
      assert.equal(h.calls.returnedTokens, 1)
      h.health()
    })
  }
  for (const condition of ['missing-connection', 'revoked', 'missing-user', 'inactive', 'live-email-changed', 'expected-wrong', 'connection-wrong', 'empty-live-email']) {
    test(`${need}: ${condition} falla previo a refresh/metadata`, async () => {
      const h = harness()
      let expected = EMAIL
      if (condition === 'missing-connection') h.state.row = null
      if (condition === 'revoked') h.state.row!.revocadoAt = new Date(NOW)
      if (condition === 'missing-user') h.state.user = null
      if (condition === 'inactive') h.state.user!.activo = false
      if (condition === 'live-email-changed') h.state.user!.email = 'nuevo@internetoperadores.com'
      if (condition === 'expected-wrong') expected = 'ajeno@internetoperadores.com'
      if (condition === 'connection-wrong') h.state.row!.email = 'ajeno@internetoperadores.com'
      if (condition === 'empty-live-email') { h.state.user!.email = ''; h.state.row!.email = ''; expected = '' }
      const snapshot = clone(h.state.row)
      await assert.rejects(() => h.token(need, expected))
      assert.deepEqual(h.state.row, snapshot)
      noRefresh(h)
    })
  }
  for (const scopes of ['', 'desconocido', 'User.Read Mail.Send', need === 'correo-lectura' ? 'Calendars.Read' : 'Mail.Read']) {
    test(`${need}: inventario sin permiso (${scopes || 'vacío'}) falla con 0 refresh`, async () => {
      const h = harness()
      h.state.row!.scopes = scopes
      await assert.rejects(() => h.token(need), /no tiene concedido/)
      noRefresh(h)
    })
  }
  for (const scopes of [undefined, '', 'desconocido', 'User.Read Mail.Send', need === 'correo-lectura' ? 'User.Read Calendars.Read' : 'User.Read Mail.Read']) {
    test(`${need}: scope efectivo ${String(scopes)} falla con 0 metadata/token/Graph`, async () => {
      const h = harness()
      h.state.response.scope = scopes
      const snapshot = clone(h.state.row)
      await assert.rejects(() => h.token(need), /no ha devuelto el permiso de lectura/)
      assert.equal(h.calls.refreshes.length, 1)
      assert.equal(h.calls.updates.length, 0)
      assert.equal(h.calls.returnedTokens, 0)
      assert.equal(h.calls.graph.length, 0)
      assert.deepEqual(h.state.row, snapshot)
      h.health()
    })
  }
  test(`${need}: refresh sin rotación también exige CAS y omite scopes`, async () => {
    const h = harness()
    delete h.state.response.refresh_token
    const snapshot = clone(h.state.row!)
    await h.token(need)
    assert.equal(h.state.row!.refreshTokenCifrado, snapshot.refreshTokenCifrado)
    assert.equal(Object.hasOwn(h.calls.updates[0].data, 'refreshTokenCifrado'), false)
    assertCAS(h, snapshot)
  })
  for (const count of [0, 2]) {
    test(`${need}: count=${count} jamás entrega accessToken`, async () => {
      const h = harness()
      h.state.forcedCount = count
      const snapshot = clone(h.state.row!)
      await assert.rejects(() => h.token(need), /ha cambiado/)
      assert.equal(h.calls.returnedTokens, 0)
      assert.deepEqual(h.state.row, snapshot)
      assertCAS(h, snapshot, count)
    })
  }
  for (const mutation of ['reconnect', 'disconnect', 'scopes', 'live-email', 'live-inactive', 'live-missing']) {
    test(`${need}: ${mutation} durante refresh diferido => CAS 0, sin token/overwrite`, async () => {
      const h = harness()
      h.state.wait = deferred()
      const snapshot = clone(h.state.row!)
      const pending = h.token(need)
      const rejected = assert.rejects(pending, /ha cambiado/)
      await h.started.promise
      if (mutation === 'reconnect') await h.api.saveOutlookUserConnection(ID, EMAIL, { email: EMAIL, objectId: 'object-nuevo', tenantId: 'tenant-local' }, 'refresh-reconexion-local', INVENTORY)
      if (mutation === 'disconnect') await h.api.disconnectOutlookUser(ID)
      if (mutation === 'scopes') h.state.row!.scopes = 'User.Read Mail.Read'
      if (mutation === 'live-email') h.state.user!.email = 'nuevo@internetoperadores.com'
      if (mutation === 'live-inactive') h.state.user!.activo = false
      if (mutation === 'live-missing') h.state.user = null
      const afterChange = clone(h.state.row)
      // Separa la escritura explícita de disconnect del CAS del refresh pendiente.
      h.calls.updates.length = 0
      h.state.wait.resolve()
      await rejected
      assert.deepEqual(h.state.row, afterChange)
      assert.equal(h.calls.returnedTokens, 0)
      assertCAS(h, snapshot, 0)
    })
  }
  for (const error of ['invalid_grant', 'interaction_required', 'temporarily_unavailable']) {
    test(`${need}: ${error} actual sólo modifica su generación condicionalmente`, async () => {
      const h = harness()
      h.state.status = 400
      h.state.response = { error }
      const snapshot = clone(h.state.row!)
      await assert.rejects(() => h.token(need))
      assertCAS(h, snapshot)
      assert.equal(Boolean(h.state.row!.revocadoAt), error !== 'temporarily_unavailable')
      assert.equal(Boolean(h.state.row!.ultimoError), true)
      assert.equal(h.calls.returnedTokens, 0)
    })
    for (const mutation of ['reconnect', 'disconnect', 'live-email']) {
      test(`${need}: ${error} viejo tras ${mutation} no revoca ni escribe metadata nueva`, async () => {
        const h = harness()
        h.state.status = 400
        h.state.response = { error }
        h.state.wait = deferred()
        const snapshot = clone(h.state.row!)
        const rejected = assert.rejects(h.token(need), /ha cambiado/)
        await h.started.promise
        if (mutation === 'reconnect') await h.api.saveOutlookUserConnection(ID, EMAIL, { email: EMAIL, objectId: 'object-nuevo', tenantId: 'tenant-local' }, 'refresh-reconexion-local', INVENTORY)
        if (mutation === 'disconnect') await h.api.disconnectOutlookUser(ID)
        if (mutation === 'live-email') h.state.user!.email = 'nuevo@internetoperadores.com'
        const afterChange = clone(h.state.row)
        h.calls.updates.length = 0
        h.state.wait.resolve()
        await rejected
        assert.deepEqual(h.state.row, afterChange)
        assert.equal(h.calls.returnedTokens, 0)
        assertCAS(h, snapshot, 0)
      })
    }
  }
  for (const changed of [false, true]) {
    test(`${need}: decrypt real corrupto, revocación CAS ${changed ? 'vieja no cambia nueva' : 'actual'}`, async () => {
      const h = harness()
      h.state.row!.refreshTokenCifrado = 'v1.cifrado-corrupto'
      const snapshot = clone(h.state.row!)
      let afterChange: Row | null = null
      if (changed) h.state.beforeUpdate = () => {
        h.state.row!.refreshTokenCifrado = encryptFixture('refresh-reconexion-local')
        h.state.row!.conectadoAt = new Date(NOW + 1)
        afterChange = clone(h.state.row)
      }
      await assert.rejects(() => h.token(need), changed ? /ha cambiado/ : /debe renovarse/)
      assertCAS(h, snapshot, changed ? 0 : 1)
      assert.equal(h.calls.refreshes.length, 0)
      assert.equal(h.calls.returnedTokens, 0)
      if (changed) assert.deepEqual(h.state.row, afterChange)
      else assert.equal(Boolean(h.state.row!.revocadoAt), true)
    })
  }
}

// Comparación RUNTIME con origin/staging: misma rama heredada, sin AST ni mocks de identidad.
function comparableUpdates(h: Harness) {
  return h.calls.updates.map(update => ({ ...plain(update), data: {
    ...plain(update.data), ...(update.data.refreshTokenCifrado ? { refreshTokenCifrado: decryptFixture(update.data.refreshTokenCifrado) } : {}),
  } }))
}
for (const need of [undefined, 'calendario', 'correo'] as const) {
  for (const flag of ['0', '1']) {
    test(`writer ${need || 'default'} runtime igual origin/staging con flag RO=${flag}`, async () => {
      const current = harness()
      const baseline = harness(true)
      for (const h of [current, baseline]) {
        h.state.env.AREA1_M365_SOLO_LECTURA = flag
        h.state.env.OUTLOOK_USER_CALENDAR_ENABLED = 'false'
        h.state.user!.activo = false // writers no adquieren validación nueva ni CAS.
        h.state.row!.scopes = 'offline_access User.Read Calendars.ReadWrite Mail.Send Mail.ReadWrite'
        h.state.response.scope = h.state.row!.scopes
      }
      assert.deepEqual(plain(await current.token(need)), plain(await baseline.token(need)))
      assert.deepEqual(plain(current.calls.reads), plain(baseline.calls.reads))
      assert.deepEqual(plain(current.calls.refreshes), plain(baseline.calls.refreshes))
      assert.deepEqual(comparableUpdates(current), comparableUpdates(baseline))
      assert.equal(current.calls.updates[0].many, false)
      current.health(); baseline.health()
    })
  }
  for (const scopes of ['User.Read Mail.Read Calendars.Read', 'desconocido']) {
    test(`writer ${need || 'default'} rechaza ${scopes} igual origin/staging incluso flag1`, async () => {
      for (const h of [harness(), harness(true)]) {
        h.state.row!.scopes = scopes
        await assert.rejects(() => h.token(need))
        noRefresh(h)
      }
    })
  }
}
for (const production of ['0', '1']) {
  for (const flag of ['0', '1']) {
    test(`authorize/exchange pide sólo lectura, mantiene PKCE/state y resto del contrato base8fe prod=${production} flagRO=${flag}`, async () => {
      const current = harness()
      const baseline = harness(true)
      const authorizations = [] as any[]
      for (const h of [current, baseline]) {
        h.state.env.AREA1_M365_SOLO_LECTURA = flag
        h.state.env.AREA1_M365_PRODUCCION = production
        h.state.response.scope = h === current ? 'User.Read Mail.Read Calendars.Read' : 'User.Read Calendars.ReadWrite'
        const authorization = h.api.createOutlookAuthorization('https://staging.internetoperadores.com', ID, EMAIL, '/admin/crm/contactos')
        const url = new URL(authorization.url)
        assert.equal(url.searchParams.get('scope'), h === current
          ? 'offline_access User.Read Mail.Read Calendars.Read'
          : production === '1' ? 'offline_access User.Read Calendars.ReadWrite Mail.Send Mail.ReadWrite' : 'offline_access User.Read Calendars.ReadWrite')
        // La única diferencia autorizada es scope; PKCE/state siguen siendo aleatorios.
        for (const key of ['scope', 'state', 'code_challenge']) url.searchParams.delete(key)
        authorizations.push(url.toString())
        const cookie = h.api.readOutlookAuthorizationCookie(authorization.cookie)
        assert.equal(cookie.userId, ID)
        assert.equal(cookie.returnTo, '/admin/crm/contactos')
      }
      assert.equal(authorizations[0], authorizations[1])
      const exchanged = await current.api.exchangeOutlookAuthorizationCode('code-local', 'verifier-local', 'https://staging.internetoperadores.com/api/admin/integraciones/outlook/callback')
      const legacy = await baseline.api.exchangeOutlookAuthorizationCode('code-local', 'verifier-local', 'https://staging.internetoperadores.com/api/admin/integraciones/outlook/callback')
      assert.deepEqual(plain(exchanged), { accessToken: ACCESS, refreshToken: ROTATED, scopes: 'User.Read Mail.Read Calendars.Read' })
      assert.equal(legacy.scopes, 'User.Read Calendars.ReadWrite')
      assert.equal(current.calls.refreshes[0].body.scope, 'offline_access User.Read Mail.Read Calendars.Read')
      assert.deepEqual(plain(current.calls.refreshes).map((call: any) => ({ ...call, body: { ...call.body, scope: '[cambio autorizado]' } })),
        plain(baseline.calls.refreshes).map((call: any) => ({ ...call, body: { ...call.body, scope: '[cambio autorizado]' } })))
      current.health(); baseline.health()
    })
  }
}
for (const scopes of ['User.Read Calendars.ReadWrite', 'User.Read Mail.Send Mail.ReadWrite Calendars.ReadWrite', '', 'desconocido', 'User.Read Mail.Read Calendars.Read Mail.Send']) {
  test(`exchange sólo lectura rechaza consentimiento insuficiente o ampliado (${scopes || 'vacío'}) aunque flag1`, async () => {
    const h = harness()
    h.state.response.scope = scopes
    await assert.rejects(() => h.api.exchangeOutlookAuthorizationCode('code-local', 'verifier-local', 'https://staging.internetoperadores.com/api/admin/integraciones/outlook/callback'), /lectura/)
    assert.equal(h.calls.updates.length, 0)
    h.health()
  })
}
for (const need of ['correo', 'calendario'] as const) {
  for (const error of ['invalid_grant', 'temporarily_unavailable']) {
    test(`writer ${need} error ${error} misma política legacy runtime`, async () => {
      const current = harness()
      const baseline = harness(true)
      for (const h of [current, baseline]) {
        h.state.row!.scopes = 'offline_access User.Read Calendars.ReadWrite Mail.Send Mail.ReadWrite'
        h.state.status = 400; h.state.response = { error }
        await assert.rejects(() => h.token(need))
      }
      assert.deepEqual(comparableUpdates(current).map(u => ({ ...u, data: { ...u.data, ...(u.data.revocadoAt ? { refreshTokenCifrado: '[revocado aleatorio]' } : {}) } })),
        comparableUpdates(baseline).map(u => ({ ...u, data: { ...u.data, ...(u.data.revocadoAt ? { refreshTokenCifrado: '[revocado aleatorio]' } : {}) } })))
      current.health(); baseline.health()
    })
  }
}
test('status conserva lectura/mailRead/calendarRead, sin elevar mail/envios', async () => {
  const h = harness()
  h.state.row!.scopes = 'User.Read Mail.Read Calendars.Read'
  const result = await h.api.getOutlookConnectionStatus(ID)
  assert.equal(result.lectura, true)
  assert.equal(result.mailRead, true)
  assert.equal(result.calendarRead, true)
  assert.equal(result.mail, false)
  assert.equal(result.m365, false)
  assert.equal(result.envios, false)
  noRefresh(h)
})

async function main() {
  let passed = 0
  const failures: Array<{ name: string; error: string }> = []
  for (const item of tests) {
    try { await item.run(); passed++; console.log(`PASS ${item.name}`) }
    catch (error) {
      const message = String(error instanceof Error ? error.stack || error.message : error)
        .replaceAll(ACCESS, '[access fixture]').replaceAll(REFRESH, '[refresh fixture]').replaceAll(ROTATED, '[rotated fixture]').replaceAll(SECRET, '[secret fixture]')
      failures.push({ name: item.name, error: message })
      console.error(`FAIL ${item.name}: ${message}`)
    }
  }
  console.log(JSON.stringify({ count: tests.length, passed, failed: failures.length,
    isolation: 'VM helper y Graph reales; imports allowlist; Prisma/fetch memoria; crypto real; cero BD/red/OAuth/servicios/build', failures }, null, 2))
  if (failures.length) process.exitCode = 1
}
main().catch(error => { console.error(String(error)); process.exitCode = 1 })
