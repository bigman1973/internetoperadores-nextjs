/**
 * Batería local de la API REAL de lectura de Outlook de la ficha (sin servidor).
 * Ejecutar únicamente: node_modules/.bin/tsx scripts/test-area1-production-outlook-api.ts
 *
 * esbuild transforma los archivos reales y VM limita TODOS sus imports. Prisma,
 * sesión, permisos, estado y token son dobles en memoria. Los helpers reales de
 * Graph reciben un fetch falso (jamás el fetch de Node), y la ruta sólo recibe
 * su fachada de lectura. No se carga next-auth, Prisma, OAuth ni otro proveedor.
 * No consulta BD/HTTP, no lee .env, no imprime tokens y no escribe actividad.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'

const ROOT = resolve(__dirname, '..')
const TEST_FILE = resolve(ROOT, 'scripts/test-area1-production-outlook-api.ts')
const ROUTE_FILE = resolve(ROOT, 'app/api/admin/crm/empresas/[id]/correos-recibidos/route.ts')
const localRequire = createRequire(resolve(ROOT, 'package.json'))
// esbuild ya está instalado como dependencia de tsx (pnpm no lo expone en raíz).
const { transformSync } = createRequire(localRequire.resolve('tsx/package.json'))('esbuild') as {
  transformSync: (source: string, options: Record<string, unknown>) => { code: string }
}
const compile = (file: string) => transformSync(readFileSync(file, 'utf8'), {
  loader: 'ts', format: 'cjs', target: 'node22', sourcefile: file,
}).code
const CODE = {
  route: compile(ROUTE_FILE),
  m365: compile(resolve(ROOT, 'lib/area1-m365.ts')),
  graph: compile(resolve(ROOT, 'lib/area1-m365-graph.ts')),
  ficha: compile(resolve(ROOT, 'lib/area1-ficha-cliente.ts')),
}
const DAY = 86_400_000
const NOW = Date.parse('2026-12-24T08:00:00.000Z')
const USER_ID = 71
const USER_EMAIL = 'lector@internetoperadores.com'
const COMPANY_ID = 'empresa-lectura-local'
const OTHER_COMPANY_ID = 'empresa-ajena-local'
const FAKE_TOKEN = 'local-only-synthetic-token-not-an-oauth-token'
const PRIVATE_PROVIDER_TEXT = 'DETALLE_PRIVADO_SINTETICO_DEL_PROVEEDOR'
const BASE_URL = `https://www.internetoperadores.com/api/admin/crm/empresas/${COMPANY_ID}/correos-recibidos`
const EXPECTED_ADDRESSES = ['ana@cliente.example', 'bob@cliente.example', 'ventas@cliente.example']
const jsonClone = <T>(value: T): T => JSON.parse(JSON.stringify(value))

class FixedDate extends Date {
  constructor(value?: string | number | Date) { super(value === undefined ? NOW : value as string | number) }
  static now() { return NOW }
}

type Contact = {
  contactoId: string
  activo: boolean
  principal: boolean
  createdAt: string
  contacto: { nombre: string | null; email: string | null }
}
type Company = { email: string | null; contactos: Contact[] }
type Connection = {
  enabled: boolean; connected: boolean; email: string | null; connectedAt: string | null
  lastError: string | null; mail: boolean; m365: boolean; envios: boolean; lectura: boolean
  mailRead: boolean; calendarRead: boolean; mailReadWrite: boolean; calendarReadWrite: boolean
}
type Mail = {
  id: string; subject: string; receivedDateTime?: string
  from?: { emailAddress: { address: string; name: string } }
  bodyPreview?: string; body?: { content: string }; isDraft?: boolean; webLink?: string
}
type Meeting = {
  id?: string; subject?: string; start?: { dateTime: string }; end?: { dateTime: string }
  attendees?: Array<{ emailAddress: { address: string } }>
  organizer?: { emailAddress: { address: string } }
  isCancelled?: boolean; webLink?: string; onlineMeeting?: { joinUrl: string }
}
type Scenario = {
  env: Record<string, string | undefined>
  auth: { status: number; user: { id: string; role: string } | null }
  session: { user?: { id?: string; userType?: string; email?: string }; impersonation?: unknown } | null
  connection: Connection
  contactsV: boolean
  companies: Record<string, Company>
  messages: Mail[]
  meetings: Meeting[]
  graphStatus: number
  mailStatuses: number[]
  tokenError: string | null
  agendaResult: Record<string, unknown> | null
}
type GraphCall = { path: string; method: string; query: Record<string, string>; cache?: RequestCache; prefer: string | null }
type Calls = {
  auth: number; sessions: number; statuses: number[]
  related: Array<{ userId: string; section: string }>; crm: Record<string, any>[]
  projectedContacts: number
  tokens: Array<{ userId: number; email: string; need: string }>
  mail: Array<{ addresses: string[]; since: string; top: number }>
  agenda: Array<{ since: string; until: string }>; graph: GraphCall[]
  imports: string[]; forbidden: string[]; writes: string[]; external: number
}
const contact = (id: string, email: string | null, name: string | null, active = true, principal = false): Contact => ({
  contactoId: id, activo: active, principal, createdAt: `2026-01-${principal ? '01' : '02'}T00:00:00.000Z`,
  contacto: { nombre: name, email },
})
const mail = (id: string, sender: string, extra: Partial<Mail> = {}): Mail => ({
  id, subject: `Correo ${id}`, receivedDateTime: '2026-12-23T09:00:00.000Z',
  from: { emailAddress: { address: sender, name: 'Nombre del remitente' } },
  bodyPreview: `Extracto ${id}`, body: { content: 'CUERPO_COMPLETO_QUE_NO_DEBE_PROYECTARSE' },
  webLink: 'https://outlook.example/message', ...extra,
})
const meeting = (id: string, addresses: string[], extra: Partial<Meeting> = {}): Meeting => ({
  id, subject: `Reunión ${id}`, start: { dateTime: '2026-12-25T09:00:00' },
  end: { dateTime: '2026-12-25T10:00:00' },
  attendees: addresses.map(address => ({ emailAddress: { address } })),
  webLink: 'https://outlook.example/event', onlineMeeting: { joinUrl: 'https://teams.example/private' }, ...extra,
})
function initialScenario(): Scenario {
  return {
    env: { VERCEL_ENV: 'production', AREA1_M365_PRODUCCION: '0', AREA1_M365_SOLO_LECTURA: '1', M365_LEGACY_CRM_EXTERNAL_ENABLED: '0' },
    auth: { status: 200, user: { id: String(USER_ID), role: 'COMERCIAL' } },
    session: { user: { id: String(USER_ID), userType: 'admin', email: `  ${USER_EMAIL.toUpperCase()}  ` } },
    connection: {
      enabled: true, connected: true, email: USER_EMAIL, connectedAt: '2026-12-01T00:00:00.000Z', lastError: null,
      mail: false, m365: false, envios: false, lectura: true, mailRead: true, calendarRead: false,
      mailReadWrite: false, calendarReadWrite: false,
    },
    contactsV: true,
    companies: {
      [COMPANY_ID]: { email: '  Ventas@Cliente.Example  ', contactos: [
        contact('persona-ana', '  ANA@Cliente.Example  ', 'Ana de la ficha', true, true),
        contact('persona-ana', 'ana@cliente.example', 'Ana de la ficha'),
        contact('persona-bob', 'Bob@Cliente.Example', 'Bob de la ficha'),
        contact('persona-inactiva', 'inactiva@cliente.example', 'CONTACTO_INACTIVO_PRIVADO', false),
        contact('persona-interna', 'interno@internetoperadores.com', 'Interno'),
        contact('persona-invalida', "x' or true@cliente.example", 'Inválido'),
      ] },
      [OTHER_COMPANY_ID]: { email: 'ajeno@otra.example', contactos: [contact('persona-ajena', 'persona@otra.example', 'PERSONA_AJENA_PRIVADA')] },
    },
    messages: [mail('correo-ana', 'ANA@cliente.example'), mail('correo-ventas', 'ventas@cliente.example')],
    meetings: [meeting('reunion-ana', ['ANA@cliente.example'])],
    graphStatus: 200, mailStatuses: [], tokenError: null, agendaResult: null,
  }
}

function harness(change: (s: Scenario) => void = () => {}) {
  const state = initialScenario()
  change(state)
  const calls: Calls = {
    auth: 0, sessions: 0, statuses: [], related: [], crm: [], projectedContacts: 0,
    tokens: [], mail: [], agenda: [], graph: [], imports: [], forbidden: [], writes: [], external: 0,
  }
  const deny = (name: string): never => { calls.forbidden.push(name); throw new Error(`Operación no permitida: ${name}`) }
  const writeName = /(?:create|update|upsert|delete|send|enviar|import|registrar|transaction|execute|queryRaw)/i
  // Las funciones/módulos no declarados fallan incluso si la ruta intenta atraparlo.
  const namespace = (name: string, values: Record<string, any>) => new Proxy(Object.freeze(values), {
    get(target, key, receiver) {
      if (typeof key === 'symbol') return Reflect.get(target, key, receiver)
      if (Object.hasOwn(target, key)) return Reflect.get(target, key, receiver)
      if (key === '__esModule') return false
      if (writeName.test(key)) calls.writes.push(`${name}.${key}`)
      return deny(`${name}.${key}`)
    },
  })
  const blocked = (name: string) => (..._args: unknown[]): never => {
    if (writeName.test(name)) calls.writes.push(name)
    return deny(name)
  }
  function evaluate(code: string, label: string, allowed: Record<string, unknown>) {
    const module = { exports: {} as Record<string, any> }
    runInNewContext(code, {
      module, exports: module.exports,
      require: (name: string) => {
        calls.imports.push(`${label}:${name}`)
        return Object.hasOwn(allowed, name) ? allowed[name] : deny(`import:${name}`)
      },
      Request, Response, Headers, URL, URLSearchParams, Date: FixedDate, Intl, Error,
      AbortSignal, TextEncoder, TextDecoder,
      process: Object.freeze({ env: Object.freeze({ ...state.env }) }),
      fetch: blocked('HTTP real'),
      console: namespace('console', { log: blocked('console.log'), error: blocked('console.error'), warn: blocked('console.warn') }),
    }, { filename: label, timeout: 2_000 })
    return module.exports
  }

  const crmEmpresa = namespace('prisma.crmEmpresa', {
    findUnique: async (query: Record<string, any>) => {
      calls.crm.push(jsonClone(query))
      assert.deepEqual(Object.keys(query).sort(), ['select', 'where'])
      assert.deepEqual(Object.keys(query.where), ['id'])
      assert.deepEqual(Object.keys(query.select).sort(), ['contactos', 'email'])
      assert.equal(query.select.email, true)
      const selected = query.select.contactos
      assert.equal(selected.where.activo, true, 'sólo vínculos activos')
      assert.equal(selected.take, state.contactsV ? 50 : 0, 'el permiso V debe controlar los contactos en servidor')
      assert.deepEqual(jsonClone(selected.orderBy), [{ principal: 'desc' }, { createdAt: 'asc' }])
      assert.deepEqual(jsonClone(selected.select), { contactoId: true, contacto: { select: { nombre: true, email: true } } })
      const row = state.companies[query.where.id]
      if (!row) return null
      // Prisma falso aplica where/take/select de verdad; nunca entrega filas ajenas.
      const contactos = selected.take === 0 ? [] : row.contactos.filter(c => c.activo)
        .sort((a, b) => Number(b.principal) - Number(a.principal) || a.createdAt.localeCompare(b.createdAt))
        .slice(0, selected.take)
        .map(c => ({ contactoId: c.contactoId, contacto: { nombre: c.contacto.nombre, email: c.contacto.email } }))
      calls.projectedContacts += contactos.length
      return { email: row.email, contactos }
    },
  })
  const prisma = namespace('prisma', { crmEmpresa })
  const m365 = evaluate(CODE.m365, 'lib/area1-m365.ts', {})
  const graphReal = evaluate(CODE.graph, 'lib/area1-m365-graph.ts', {})
  const forbiddenFichaDependency = (name: string, keys: string[]) => namespace(name,
    Object.fromEntries(keys.map(key => [key, blocked(`${name}.${key}`)])))
  const fichaReal = evaluate(CODE.ficha, 'lib/area1-ficha-cliente.ts', {
    './prisma': { __esModule: true, default: prisma },
    './area1-subida-cliente': forbiddenFichaDependency('subida', ['leerSubidaCliente']),
    './area1-ficha-rentabilidad': forbiddenFichaDependency('rentabilidad', ['leerRentabilidadFicha', 'normalizarCodigoFicha']),
    './area1-isp-identidad': forbiddenFichaDependency('isp', ['leerIdentidadIspEmpresa', 'identidadIspNoVerificable']),
    './area1-ficha-facturacion': forbiddenFichaDependency('facturacion', ['leerFacturacionFichaLibro']),
  })

  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const method = (init?.method || 'GET').toUpperCase()
    if (url.origin !== 'https://graph.microsoft.com' || !['/v1.0/me/messages', '/v1.0/me/calendarView'].includes(url.pathname)) {
      calls.external++
      return deny('otro proveedor o buzón Graph')
    }
    if (method !== 'GET' || init?.body != null) { calls.writes.push(`Graph ${method}`); return deny('Graph no es sólo lectura') }
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('Authorization') === `Bearer ${FAKE_TOKEN}`, true, 'sólo el token simulado del usuario propio')
    assert.equal(init?.cache, 'no-store')
    calls.graph.push({ path: url.pathname, method, query: Object.fromEntries(url.searchParams), cache: init?.cache, prefer: headers.get('Prefer') })
    const status = url.pathname.endsWith('/messages') && state.mailStatuses.length ? state.mailStatuses.shift()! : state.graphStatus
    return Response.json(status === 200
      ? { value: url.pathname.endsWith('/messages') ? state.messages : state.meetings }
      : { error: { message: `${PRIVATE_PROVIDER_TEXT}: ${FAKE_TOKEN}`, code: 'SyntheticFailure' } }, { status })
  }
  const graph = namespace('Graph', {
    direccionesRecibidos: graphReal.direccionesRecibidos,
    leerCorreosRecibidos: async (token: string, addresses: string[], options: { desde: Date; top: number }) => {
      assert.equal(token === FAKE_TOKEN, true)
      assert.equal(calls.tokens.at(-1)?.need, 'correo-lectura')
      calls.mail.push({ addresses: jsonClone(addresses), since: options.desde.toISOString(), top: options.top })
      return graphReal.leerCorreosRecibidos(token, addresses, options, fakeFetch)
    },
    leerAgendaOutlook: async (token: string, since: Date, until: Date) => {
      assert.equal(token === FAKE_TOKEN, true)
      assert.equal(calls.tokens.at(-1)?.need, 'calendario-lectura')
      calls.agenda.push({ since: since.toISOString(), until: until.toISOString() })
      return state.agendaResult ?? graphReal.leerAgendaOutlook(token, since, until, fakeFetch)
    },
  })
  const connection = namespace('Outlook', {
    getOutlookConnectionStatus: async (userId: number) => { calls.statuses.push(userId); return { ...state.connection } },
    getOutlookUserAccessToken: async (userId: number, email: string, need: string) => {
      calls.tokens.push({ userId, email, need })
      assert.equal(userId, USER_ID)
      assert.equal(email, USER_EMAIL)
      assert.ok(['correo-lectura', 'calendario-lectura'].includes(need), 'nunca permisos de escritura/envío')
      if (state.tokenError) throw new Error(state.tokenError)
      return { accessToken: FAKE_TOKEN }
    },
  })
  const route = evaluate(CODE.route, 'correos-recibidos/route.ts', {
    'next/server': namespace('next/server', { NextResponse: { json: Response.json.bind(Response) } }),
    'next-auth': namespace('next-auth', { getServerSession: async () => { calls.sessions++; return state.session } }),
    '@/lib/auth': { authOptions: Object.freeze({}) },
    '@/lib/prisma': { __esModule: true, default: prisma },
    '@/lib/crm-empresas-auth': namespace('CRM auth', {
      authorizeCrmEmpresas: async () => { calls.auth++; return state.auth },
      canAccessCrmRelated: async (user: { id: string }, section: string) => {
        calls.related.push({ userId: user.id, section })
        assert.equal(user.id, String(USER_ID))
        assert.equal(section, 'admin.crm.contactos')
        return state.contactsV
      },
    }),
    '@/lib/area1-m365': namespace('area1-m365', { ...m365 }),
    '@/lib/outlook-user-connection': connection,
    '@/lib/area1-m365-graph': graph,
    '@/lib/area1-ficha-cliente': namespace('ficha', { eventosDeRecibidos: fichaReal.eventosDeRecibidos }),
  })
  const health = () => {
    assert.deepEqual(calls.forbidden, [], 'ningún import, acción u otro proveedor no autorizado')
    assert.deepEqual(calls.writes, [], 'cero escrituras de actividad, importación, envío o creación')
    assert.equal(calls.external, 0)
    assert.ok(calls.imports.every(name => !/source|proxy|registry|openai|hubspot|smtp/i.test(name)), 'sin cargar Source/proxy/registry u otros proveedores')
  }
  const request = async (suffix = '', headers: Record<string, string> = {}, id = COMPANY_ID) => {
    let response: Response
    try {
      response = await route.GET(new Request(`${BASE_URL}${suffix}`, { method: 'GET', headers }), { params: Promise.resolve({ id }) })
    } finally { health() }
    assert.ok(response instanceof Response, 'respuesta real de Node')
    const body = await response.json() as Record<string, any>
    const text = JSON.stringify(body)
    assert.equal(text.includes(FAKE_TOKEN), false, 'el token nunca sale en la respuesta')
    assert.equal(text.includes(PRIVATE_PROVIDER_TEXT), false, 'sin errores privados del proveedor')
    assert.equal(text.includes('CUERPO_COMPLETO_QUE_NO_DEBE_PROYECTARSE'), false)
    for (const event of body.eventos || []) assert.deepEqual(event.acciones, [], 'sin acciones de respuesta/IA/creación')
    if (response.status === 200) assert.equal(response.headers.get('Cache-Control'), 'no-store')
    return { response, body }
  }
  // Se inspeccionan exports del módulo real, no un GET reimplementado.
  assert.equal(typeof route.GET, 'function')
  assert.equal(route.dynamic, 'force-dynamic')
  assert.equal(Object.keys(route).some(key => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(key)), false)
  health()
  return { state, calls, request, health }
}
type Harness = ReturnType<typeof harness>
const noProviders = (h: Harness, allowStatus = false) => {
  if (!allowStatus) assert.deepEqual(h.calls.statuses, [])
  assert.deepEqual(h.calls.related, [])
  assert.deepEqual(h.calls.crm, [])
  assert.equal(h.calls.projectedContacts, 0)
  assert.deepEqual(h.calls.tokens, [])
  assert.deepEqual(h.calls.mail, [])
  assert.deepEqual(h.calls.agenda, [])
  assert.deepEqual(h.calls.graph, [])
}
const ownToken = (h: Harness, need: string) => {
  assert.deepEqual(h.calls.statuses, [USER_ID])
  assert.deepEqual(h.calls.tokens, [{ userId: USER_ID, email: USER_EMAIL, need }])
}
const readCalendar = (s: Scenario) => { s.connection.mailRead = false; s.connection.calendarRead = true }
const exactMailFilter = (h: Harness, addresses = EXPECTED_ADDRESSES) => {
  const graphCall = h.calls.graph[0]
  assert.equal(graphCall.path, '/v1.0/me/messages')
  assert.equal(graphCall.method, 'GET')
  const expectedSince = new Date(NOW - 180 * DAY).toISOString()
  assert.equal(graphCall.query.$filter,
    `receivedDateTime ge ${expectedSince} and (${addresses.map(a => `from/emailAddress/address eq '${a}'`).join(' or ')})`)
  assert.equal(graphCall.query.$top, '25')
  assert.equal(graphCall.query.$orderby, 'receivedDateTime desc')
  assert.equal(graphCall.query.$select, 'id,receivedDateTime,from,subject,bodyPreview,webLink,isDraft')
  assert.deepEqual(h.calls.mail, [{ addresses, since: expectedSince, top: 25 }])
}

const tests: Array<{ name: string; run: () => Promise<void> }> = []
const test = (name: string, run: () => Promise<void>) => tests.push({ name, run })

test('GET sin query: Mail.Read basta, sin Mail.Send/ReadWrite ni envíos; sólo buzón propio', async () => {
  const h = harness()
  const { response, body } = await h.request()
  assert.equal(response.status, 200)
  assert.equal(h.state.connection.mail, false)
  assert.equal(h.state.connection.envios, false)
  assert.equal(h.state.connection.mailReadWrite, false)
  ownToken(h, 'correo-lectura')
  exactMailFilter(h)
  assert.deepEqual(h.calls.related, [{ userId: String(USER_ID), section: 'admin.crm.contactos' }])
  assert.equal(h.calls.crm[0].where.id, COMPANY_ID)
  assert.deepEqual(body.eventos.map((e: any) => e.id), ['outlook-recibido:correo-ana', 'outlook-recibido:correo-ventas'])
  assert.equal(body.eventos[0].quien, 'Ana de la ficha')
  assert.equal(body.eventos[0].contactoId, 'persona-ana')
  assert.equal(body.eventos[0].etiqueta, 'Solo lectura')
  assert.equal(body.tipo, 'correo')
  assert.equal(body.direcciones, EXPECTED_ADDRESSES.length)
  assert.equal(body.dias, 180)
  assert.deepEqual(h.calls.agenda, [])
})
test('tipo=correo explícito y cabeceras de identidad ajena no cambian el usuario', async () => {
  const h = harness()
  const { response } = await h.request('?tipo=correo', { 'x-user-id': '999', 'x-outlook-email': 'ajeno@otra.example' })
  assert.equal(response.status, 200)
  ownToken(h, 'correo-lectura')
  exactMailFilter(h)
})
test('correo: filtro exacto de clientes, no mismo dominio/subcadena, borradores ni contactos inactivos/ajenos', async () => {
  const h = harness(s => {
    s.messages.push(mail('ajeno', 'persona@otra.example'), mail('mismo-dominio', 'otro@cliente.example'),
      mail('subcadena', 'ana@cliente.example.evil'), mail('inactivo', 'inactiva@cliente.example'),
      mail('interno', 'interno@internetoperadores.com'), mail('draft', 'ana@cliente.example', { isDraft: true }),
      mail('sin-fecha', 'ana@cliente.example', { receivedDateTime: undefined }))
  })
  const { response, body } = await h.request()
  assert.equal(response.status, 200)
  exactMailFilter(h)
  assert.deepEqual(body.eventos.map((e: any) => e.id), ['outlook-recibido:correo-ana', 'outlook-recibido:correo-ventas'])
  assert.equal(JSON.stringify(body).includes('ajena'), false)
})
test('correo: cap 25 aun si el proveedor devuelve más; sin acciones', async () => {
  const h = harness(s => { s.messages = Array.from({ length: 40 }, (_, i) => mail(`mail-${i}`, 'ana@cliente.example')) })
  const { response, body } = await h.request()
  assert.equal(response.status, 200)
  assert.equal(body.eventos.length, 25)
  exactMailFilter(h)
})
test('correo: reintento 400 sin ordenación sigue siendo GET propio y sólo lectura', async () => {
  const h = harness(s => { s.mailStatuses = [400, 200] })
  const { response, body } = await h.request()
  assert.equal(response.status, 200)
  assert.equal(body.eventos.length, 2)
  assert.equal(h.calls.graph.length, 2)
  assert.equal(h.calls.graph[1].query.$orderby, undefined)
  assert.equal(h.calls.graph[1].query.$filter, h.calls.graph[0].query.$filter)
  assert.ok(h.calls.graph.every(c => c.method === 'GET' && c.path === '/v1.0/me/messages'))
})
test('reuniones: Calendars.Read basta sin correo/readwrite, mismas direcciones y filtro exacto', async () => {
  const h = harness(s => {
    readCalendar(s)
    s.meetings = [
      meeting('ana', ['  ANA@CLIENTE.EXAMPLE  ']), meeting('bob', ['bob@cliente.example']),
      meeting('empresa', [], { organizer: { emailAddress: { address: ' VENTAS@CLIENTE.EXAMPLE ' } } }),
      meeting('ajena', ['persona@otra.example']), meeting('mismo-dominio', ['otro@cliente.example']),
      meeting('subcadena', ['ana@cliente.example.evil']), meeting('inactiva', ['inactiva@cliente.example']),
      meeting('interna', ['interno@internetoperadores.com']), meeting('cancelada', ['ana@cliente.example'], { isCancelled: true }),
      meeting('sin-fecha', ['ana@cliente.example'], { start: undefined }),
    ]
  })
  const { response, body } = await h.request('?tipo=reuniones')
  assert.equal(response.status, 200)
  ownToken(h, 'calendario-lectura')
  assert.equal(h.state.connection.mailRead, false)
  assert.equal(h.state.connection.mail, false)
  assert.equal(h.state.connection.envios, false)
  assert.equal(h.state.connection.calendarReadWrite, false)
  assert.deepEqual(h.calls.mail, [])
  assert.deepEqual(body.eventos.map((e: any) => e.id), ['outlook-reunion:ana', 'outlook-reunion:bob', 'outlook-reunion:empresa'])
  assert.equal(body.eventos[0].contactoId, 'persona-ana')
  assert.equal(body.eventos[1].contactoId, 'persona-bob')
  assert.equal(body.eventos[2].contactoId, null)
  assert.equal(body.direcciones, EXPECTED_ADDRESSES.length)
  assert.ok(body.eventos.every((e: any) => e.cat === 'meet' && e.fuente === 'Outlook' && e.etiqueta === 'Solo lectura'))
  assert.equal(JSON.stringify(body).includes('https://teams.example/private'), false)
  // El mismo conjunto de CRM que correo: no direcciones elegidas por request.
  const mailHarness = harness()
  await mailHarness.request()
  assert.equal(body.direcciones, mailHarness.calls.mail[0].addresses.length)
  assert.deepEqual(h.calls.crm[0], mailHarness.calls.crm[0])
})
test('reuniones: rango exacto -30/+60 días, helper top 50 y respuesta cap 25', async () => {
  const h = harness(s => { readCalendar(s); s.meetings = Array.from({ length: 60 }, (_, i) => meeting(`reunion-${i}`, ['ana@cliente.example'])) })
  const { response, body } = await h.request('?tipo=reuniones')
  assert.equal(response.status, 200)
  const since = new Date(NOW - 30 * DAY).toISOString()
  const until = new Date(NOW + 60 * DAY).toISOString()
  assert.deepEqual(h.calls.agenda, [{ since, until }])
  assert.equal(body.desde, since)
  assert.equal(body.hasta, until)
  assert.equal(body.tipo, 'reuniones')
  assert.equal(body.limite, 50)
  assert.equal(body.eventos.length, 25)
  assert.deepEqual(body.eventos.map((e: any) => e.id), Array.from({ length: 25 }, (_, i) => `outlook-reunion:reunion-${i}`))
  assert.equal(h.calls.graph.length, 1)
  const c = h.calls.graph[0]
  assert.equal(c.path, '/v1.0/me/calendarView')
  assert.equal(c.method, 'GET')
  assert.equal(c.query.$top, '50')
  assert.equal(c.query.startDateTime, since)
  assert.equal(c.query.endDateTime, until)
  assert.equal(c.query.$orderby, 'start/dateTime')
  assert.equal(c.prefer, 'outlook.timezone="UTC"')
  assert.equal(c.query.$select, 'id,subject,start,end,isAllDay,isCancelled,onlineMeeting,webLink,attendees,organizer')
})
test('reuniones: deduplica IDs después de coincidencia; duplicado ajeno no oculta uno permitido', async () => {
  const h = harness(s => {
    readCalendar(s)
    s.meetings = [meeting('igual', ['ana@cliente.example']), meeting('igual', ['bob@cliente.example']),
      meeting('primero-ajeno', ['persona@otra.example']), meeting('primero-ajeno', ['ana@cliente.example'])]
  })
  const { response, body } = await h.request('?tipo=reuniones')
  assert.equal(response.status, 200)
  assert.deepEqual(body.eventos.map((e: any) => e.id), ['outlook-reunion:igual', 'outlook-reunion:primero-ajeno'])
  assert.equal(body.eventos[0].contactoId, 'persona-ana')
})
test('reuniones: defensa de la ruta ante inicio inválido/nulo del helper falso', async () => {
  const h = harness(s => {
    readCalendar(s)
    s.agendaResult = { ok: true, status: 200, eventos: [
      { id: 'invalida', inicio: 'no-es-fecha', asistentes: ['ana@cliente.example'], organizador: null },
      { id: 'nula', inicio: null, asistentes: ['ana@cliente.example'], organizador: null },
      { id: 'valida', inicio: '2026-12-25T09:00:00.000Z', asistentes: ['ana@cliente.example'], organizador: null, asunto: '' },
    ] }
  })
  const { response, body } = await h.request('?tipo=reuniones')
  assert.equal(response.status, 200)
  assert.deepEqual(body.eventos.map((e: any) => e.id), ['outlook-reunion:valida'])
  assert.equal(body.eventos[0].titulo, '(sin asunto)')
})
for (const tipo of ['correo', 'reuniones']) {
  test(`${tipo}: sin permiso V de contactos no proyecta personas ni sus direcciones`, async () => {
    const h = harness(s => {
      if (tipo === 'reuniones') readCalendar(s)
      s.contactsV = false
      s.messages.push(mail('bob-privado', 'bob@cliente.example'))
      s.meetings.push(meeting('empresa', ['ventas@cliente.example']), meeting('bob-privado', ['bob@cliente.example']))
    })
    const { response, body } = await h.request(`?tipo=${tipo}`)
    assert.equal(response.status, 200)
    assert.equal(h.calls.projectedContacts, 0)
    assert.equal(h.calls.crm[0].select.contactos.take, 0)
    assert.equal(body.direcciones, 1)
    assert.ok(body.eventos.every((e: any) => e.contactoId === null))
    assert.equal(JSON.stringify(body).includes('Ana de la ficha'), false)
    assert.equal(JSON.stringify(body).includes('Bob de la ficha'), false)
    assert.equal(body.eventos.length, 1)
    if (tipo === 'correo') exactMailFilter(h, ['ventas@cliente.example'])
    else assert.deepEqual(body.eventos.map((e: any) => e.id), ['outlook-reunion:empresa'])
  })
  test(`${tipo}: empresa sin direcciones válidas no pide token ni Graph`, async () => {
    const h = harness(s => {
      if (tipo === 'reuniones') readCalendar(s)
      s.companies[COMPANY_ID] = { email: null, contactos: [contact('interna', 'interno@internetoperadores.com', 'Interna'), contact('invalida', 'no-es-correo', 'Inválida')] }
    })
    const { response, body } = await h.request(`?tipo=${tipo}`)
    assert.equal(response.status, 200)
    assert.deepEqual(body.eventos, [])
    assert.equal(body.direcciones, 0)
    assert.equal(body.tipo, tipo)
    assert.equal(body.dias, tipo === 'correo' ? 180 : 90)
    assert.deepEqual(h.calls.tokens, [])
    assert.deepEqual(h.calls.graph, [])
    assert.deepEqual(h.calls.mail, [])
    assert.deepEqual(h.calls.agenda, [])
  })
  test(`${tipo}: V=false y sin email de empresa no revela contactos ni pide token`, async () => {
    const h = harness(s => { if (tipo === 'reuniones') readCalendar(s); s.contactsV = false; s.companies[COMPANY_ID].email = null })
    const { response, body } = await h.request(`?tipo=${tipo}`)
    assert.equal(response.status, 200)
    assert.deepEqual(body.eventos, [])
    assert.equal(body.direcciones, 0)
    assert.equal(h.calls.projectedContacts, 0)
    assert.deepEqual(h.calls.tokens, [])
    assert.deepEqual(h.calls.graph, [])
  })
}
test('deriva sólo CRM autorizado, contactos take 50 y direcciones deduplicadas máximo 20', async () => {
  const h = harness(s => {
    s.companies[COMPANY_ID].contactos = Array.from({ length: 65 }, (_, i) => contact(`persona-${i}`, `persona-${i}@cliente.example`, `Persona ${i}`))
    s.messages = []
  })
  const { response, body } = await h.request()
  assert.equal(response.status, 200)
  assert.equal(h.calls.projectedContacts, 50)
  assert.equal(body.direcciones, 20)
  assert.deepEqual(h.calls.mail[0].addresses, Array.from({ length: 20 }, (_, i) => `persona-${i}@cliente.example`))
})

for (const suffix of ['', '?tipo=reuniones', '?usuarioId=999']) {
  test(`gate=0 antes de auth/sesión/estado/token incluso ${suffix || 'sin query'}`, async () => {
    const h = harness(s => { s.env.AREA1_M365_SOLO_LECTURA = '0'; s.env.AREA1_M365_PRODUCCION = '0' })
    const { response } = await h.request(suffix)
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.equal(h.calls.auth, 0)
    assert.equal(h.calls.sessions, 0)
    noProviders(h)
  })
}
const INVALID_QUERIES = [
  '?desconocido=1', '?tipo=correo&extra=1', '?tipo=correo&tipo=correo', '?tipo=reuniones&tipo=reuniones',
  '?tipo=correo&tipo=reuniones', '?tipo=', '?tipo=agenda', '?tipo=CORREO', '?tipo=Reuniones',
  '?tipo=%20correo', '?tipo=reuniones%20', '?TIPO=correo',
  '?usuarioId=999', '?userId=999', '?usuario=999', '?email=ajeno%40otra.example', '?buzon=ajeno%40otra.example',
  '?accountId=999', '?connectionId=999', '?tipo=reuniones&usuarioId=999', '?direcciones=ajeno%40otra.example',
  '?tipo[]=correo', '#usuario-ajeno',
]
for (const suffix of INVALID_QUERIES) {
  test(`consulta rechazada 400 antes de cualquier proveedor: ${suffix}`, async () => {
    const h = harness()
    const { response } = await h.request(suffix)
    assert.equal(response.status, 400)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.equal(h.calls.auth, 0)
    assert.equal(h.calls.sessions, 0)
    noProviders(h)
  })
}
for (const denied of [
  { name: 'sin autenticación', status: 401, user: null },
  { name: 'sin V de empresas', status: 403, user: { id: String(USER_ID), role: 'COMERCIAL' } },
]) {
  test(`${denied.name}: ${denied.status === 401 ? 401 : 403} sin sesión ni proveedores`, async () => {
    const h = harness(s => { s.auth = { status: denied.status, user: denied.user } })
    const { response } = await h.request()
    assert.equal(response.status, denied.status)
    assert.equal(h.calls.auth, 1)
    assert.equal(h.calls.sessions, 0)
    noProviders(h)
  })
}
for (const tipo of ['correo', 'reuniones']) {
  test(`${tipo}: Actuar como bloquea 403 antes de estado/token/CRM`, async () => {
    const h = harness(s => { if (tipo === 'reuniones') readCalendar(s); s.session!.impersonation = { actorId: '1', targetId: String(USER_ID) } })
    const { response, body } = await h.request(`?tipo=${tipo}`)
    assert.equal(response.status, 403)
    assert.match(body.error, /act[uú]as|Actuar como/i)
    assert.equal(h.calls.auth, 1)
    assert.equal(h.calls.sessions, 1)
    noProviders(h)
  })
}
for (const item of [
  { name: 'identidad de sesión diferente', session: { user: { id: '999', userType: 'admin', email: USER_EMAIL } } },
  { name: 'sesión inexistente', session: null },
  { name: 'sesión sin id', session: { user: { userType: 'admin', email: USER_EMAIL } } },
  { name: 'sesión no admin', session: { user: { id: String(USER_ID), userType: 'cliente', email: USER_EMAIL } } },
]) {
  test(`${item.name}: 403 antes de estado/token/CRM`, async () => {
    const h = harness(s => { s.session = item.session })
    const { response } = await h.request()
    assert.equal(response.status, 403)
    assert.equal(h.calls.sessions, 1)
    noProviders(h)
  })
}
for (const tipo of ['correo', 'reuniones']) {
  for (const condition of ['disabled', 'disconnected', 'missing-scope']) {
    test(`${tipo}: conexión ${condition} devuelve 409 antes de CRM/token/Graph`, async () => {
      const h = harness(s => {
        if (tipo === 'reuniones') readCalendar(s)
        if (condition === 'disabled') s.connection.enabled = false
        if (condition === 'disconnected') s.connection.connected = false
        if (condition === 'missing-scope') {
          if (tipo === 'correo') { s.connection.mailRead = false; s.connection.calendarRead = true }
          else { s.connection.calendarRead = false; s.connection.mailRead = true }
        }
      })
      const { response, body } = await h.request(`?tipo=${tipo}`)
      assert.equal(response.status, 409)
      assert.equal(body.estado, condition === 'disabled' ? 'desactivado' : 'sin_conexion')
      assert.deepEqual(h.calls.statuses, [USER_ID])
      noProviders(h, true)
    })
  }
  test(`${tipo}: empresa inexistente 404 sin token ni Graph`, async () => {
    const h = harness(s => { if (tipo === 'reuniones') readCalendar(s) })
    const { response } = await h.request(`?tipo=${tipo}`, {}, 'empresa-no-existe')
    assert.equal(response.status, 404)
    assert.equal(h.calls.crm.length, 1)
    assert.equal(h.calls.crm[0].where.id, 'empresa-no-existe')
    assert.equal(h.calls.projectedContacts, 0)
    assert.deepEqual(h.calls.tokens, [])
    assert.deepEqual(h.calls.graph, [])
  })
  for (const status of [403, 429, 503]) {
    test(`${tipo}: fallo Graph ${status} devuelve 502 sin datos/errores privados/token`, async () => {
      const h = harness(s => { if (tipo === 'reuniones') readCalendar(s); s.graphStatus = status })
      const { response, body } = await h.request(`?tipo=${tipo}`)
      assert.equal(response.status, 502)
      assert.equal(response.headers.get('Cache-Control'), 'no-store')
      assert.equal(body.codigoGraph, status)
      assert.equal(body.eventos, undefined)
      assert.match(body.error, /Microsoft 365/)
      assert.deepEqual(Object.keys(body).sort(), ['codigoGraph', 'error'])
      ownToken(h, tipo === 'correo' ? 'correo-lectura' : 'calendario-lectura')
      assert.equal(h.calls.graph.length, 1)
    })
  }
  test(`${tipo}: token desconectado no cae a otros proveedores ni consulta Graph`, async () => {
    const h = harness(s => { if (tipo === 'reuniones') readCalendar(s); s.tokenError = 'Vuelve a conectar Outlook.' })
    const { response, body } = await h.request(`?tipo=${tipo}`)
    assert.equal(response.status, 401)
    assert.equal(body.estado, 'sin_conexion')
    assert.deepEqual(h.calls.graph, [])
    assert.deepEqual(h.calls.mail, [])
    assert.deepEqual(h.calls.agenda, [])
  })
}

async function main() {
  const results: Array<{ name: string; ok: boolean; error?: string }> = []
  for (const item of tests) {
    try {
      await item.run()
      results.push({ name: item.name, ok: true })
      console.log(`PASS ${item.name}`)
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).replaceAll(FAKE_TOKEN, '[token simulado oculto]')
      results.push({ name: item.name, ok: false, error: message })
      console.error(`FAIL ${item.name}: ${message}`)
    }
  }
  const passed = results.filter(result => result.ok).length
  const failed = results.length - passed
  console.log(JSON.stringify({ archivo: TEST_FILE, count: results.length, passed, failed,
    isolation: 'VM; imports permitidos; Prisma/estado/auth/sesión/token en memoria; Graph real con fetch falso; cero BD/HTTP/OAuth/escrituras reales',
    results }, null, 2))
  if (failed) process.exitCode = 1
}
main().catch(error => {
  console.error(`No se pudo completar la batería local: ${String(error).replaceAll(FAKE_TOKEN, '[token simulado oculto]')}`)
  process.exitCode = 1
})
