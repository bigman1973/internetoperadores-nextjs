import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { area4RegisteredSurface } from '../lib/area4/section-registry'

// Alcance: resolvedor nativo y bloque financiero heredado, NO proxy completo,
// cadena Area4, handler M13, actuación ni ventana global de solo lectura.
// Sólo se sustituye el cableado de los dos imports de IO por módulos sintéticos;
// financeAreas y las decisiones del bloque se ejecutan tal como están en proxy.js.
const proxy = readFileSync(join(process.cwd(), 'proxy.js'), 'utf8')
const route = '/api/admin/finanzas/grupos'
const area = 'admin.finanzas.grupos'
const mapperStart = proxy.indexOf('function financeAreas(pathname) {')
const mapperEnd = proxy.indexOf('\n/**', mapperStart)
assert.ok(mapperStart >= 0 && mapperEnd > mapperStart, 'resolvedor nativo localizado')
const mapperSource = proxy.slice(mapperStart, mapperEnd)
const financeAreas = runInNewContext(`${mapperSource}\nfinanceAreas`) as (path: string) => string[]
const mapping = (path: string) => Array.from(financeAreas(path))
const blockStart = proxy.indexOf('  // Las APIs financieras heredadas se comprueban aquí')
const blockEnd = proxy.indexOf('\n  // Las APIs no financieras conservan su autenticación propia.', blockStart)
assert.ok(blockStart >= 0 && blockEnd > blockStart, 'bloque financiero heredado localizado')
const block = proxy.slice(blockStart, blockEnd)
const imports = [...block.matchAll(/import\('([^']+)'\)/g)].map(match => match[1])
assert.deepEqual(imports, ['next-auth/jwt', '@/lib/prisma'], 'sólo los dos imports de IO conocidos')
const wiredBlock = block.replace(/\bimport\(/g, '__import(')

type Grant = { lectura: boolean; escritura: boolean; area: { codigo: string } }
type User = { activo: boolean; rol: string; roles: string[]; permisos: Grant[] }
type Options = {
  path?: string; method?: string; token?: { userType?: string; id?: unknown } | null
  user?: User | null; inactive?: { codigo: string }[]; dbError?: boolean
}
type Response = { status: number; body: { error?: string; next?: boolean } }
const syntheticId = 900013
const user = (overrides: Partial<User> = {}): User => ({ activo: true, rol: 'VISOR', roles: [], permisos: [], ...overrides })
const grant = (lectura = true, escritura = true): Grant => ({ lectura, escritura, area: { codigo: area } })

async function runBoundary(options: Options = {}) {
  const path = options.path ?? route
  const queries: { kind: string; args: any }[] = []
  const errors: unknown[][] = []
  const trace: string[] = []
  const token = options.token === undefined ? { userType: 'admin', id: syntheticId } : options.token
  const prisma = {
    usuarioAdmin: { findUnique: async (args: any) => {
      queries.push({ kind: 'user', args })
      if (options.dbError) throw new Error('synthetic database unavailable')
      return options.user === undefined ? user({ rol: 'SUPER_ADMIN' }) : options.user
    } },
    permisoArea: { findMany: async (args: any) => {
      queries.push({ kind: 'inactive', args })
      return options.inactive ?? []
    } },
  }
  const execute = runInNewContext(`${mapperSource}\n(async function(request) {\n${wiredBlock}\n})`, {
    __import: async (name: string) => {
      if (name === 'next-auth/jwt') return { getToken: async () => token }
      if (name === '@/lib/prisma') return { default: prisma }
      throw new Error(`Import no permitido: ${name}`)
    },
    NextResponse: { json: (body: Response['body'], init: { status: number }): Response => ({ body, status: init.status }) },
    configuredSessionCookieName: () => 'synthetic-session-cookie',
    process: { env: { NEXTAUTH_SECRET: 'synthetic-not-a-real-secret' } },
    console: { error: (...args: unknown[]) => errors.push(args) },
    traceTiming: (stage: string) => trace.push(stage),
    trustedHeaders: new Headers(),
    continueRequest: (): Response => ({ status: 200, body: { next: true } }),
  }) as (request: { nextUrl: URL; method: string }) => Promise<Response>
  const response = await execute({ nextUrl: new URL(path, 'https://synthetic.invalid'), method: options.method ?? 'GET' })
  return { response, queries, errors, trace }
}

function expectNext(result: Awaited<ReturnType<typeof runBoundary>>) {
  assert.equal(result.response.status, 200,
    `ruta=${route}; mapping=${JSON.stringify(mapping(route))}; status=${result.response.status}; error=${result.response.body.error ?? ''}`)
  assert.equal(result.response.body.next, true, 'continúa el borde; no se ejecuta un handler')
  assert.deepEqual(result.trace, ['financial'])
  assert.equal(result.queries.length, 2, 'actividad y áreas inactivas consultadas mediante IO sintético')
  assert.equal(result.queries[0].args.where.id, syntheticId)
  assert.equal(result.queries[0].args.select.activo, true)
  assert.equal(result.queries[0].args.select.permisos.where.area.activo, true)
  assert.deepEqual(Array.from(result.queries[1].args.where.codigo.in), [area])
  assert.equal(result.queries[1].args.where.activo, false)
}

function expectDenied(result: Awaited<ReturnType<typeof runBoundary>>, status: number, error: string) {
  assert.equal(result.response.status, status)
  assert.equal(result.response.body.error, error)
  assert.deepEqual(result.trace, [], 'no continúa al handler')
}

test('M13: el registro real mantiene página y API en admin.finanzas.grupos', () => {
  for (const [path, kind] of [['/admin/finanzas/grupos', 'page'], [route, 'api']] as const) {
    const match = area4RegisteredSurface(path, kind)
    assert.ok(match, path)
    assert.equal(match.section.areaCode, area)
    assert.equal(match.baseline, false)
  }
})

test('M13: financeAreas nativa reconoce la API exacta con el área del registro real', () => {
  assert.deepEqual(mapping(route), [area], `ruta=${route}; mapping=${JSON.stringify(mapping(route))}; falta alias financiero exacto`)
  assert.equal(mapping(route)[0], area4RegisteredSurface(route, 'api')?.section.areaCode)
})

test('M13: siblings, slash y variantes permanecen sin registro financiero y con 403 antes de IO', async () => {
  for (const path of [route + '/', route + '/extra', route + '2', route + '-otra', '/api/admin/finanzas/Grupos', '/api/admin/finanzas/GRUPOS']) {
    assert.deepEqual(mapping(path), [], path)
    const result = await runBoundary({ path })
    expectDenied(result, 403, 'Área financiera no registrada')
    assert.equal(result.queries.length, 0, path)
  }
})

test('M13: vecinos financieros conservan sus mappings nativos', () => {
  const neighbors: [string, string[]][] = [
    ['dashboard', ['admin.finanzas']], ['tesoreria', ['admin.finanzas.tesoreria']],
    ['conciliar', ['admin.finanzas.conciliacion']], ['confirming-draxton', ['admin.finanzas.conciliacion']],
    ['remesas/b6', ['admin.finanzas.conciliacion']], ['cuentas', ['admin.finanzas.movimientos', 'admin.finanzas.conciliacion']],
    ['facturas', ['admin.finanzas.facturas']], ['movimientos', ['admin.finanzas.movimientos']],
    ['tickets', ['admin.finanzas.tickets']], ['impuestos', ['admin.finanzas.impuestos']],
    ['clientes/ggcc-draxton', ['admin.finanzas.ggcc_draxton']], ['modo-facil/foto', ['admin.finanzas.conciliacion']],
    ['tesoreria/', []], ['remesas/b6/', []], ['no-registrada', []],
  ]
  for (const [suffix, expected] of neighbors) assert.deepEqual(mapping('/api/admin/finanzas/' + suffix), expected, suffix)
})

test('M13: bloque heredado permite SUPER_ADMIN activo sintético (no acredita owner del writer)', async () => {
  expectNext(await runBoundary({ user: user({ rol: 'SUPER_ADMIN' }) }))
})

test('M13: bloque heredado conserva acceso de GERENTE activo sintético', async () => {
  expectNext(await runBoundary({ user: user({ rol: 'GERENTE' }) }))
})

test('M13: bloque heredado permite grant exacto activo con lectura HEAD y escritura POST', async () => {
  for (const method of ['HEAD', 'POST']) expectNext(await runBoundary({ method, user: user({ permisos: [grant()] }) }))
})

test('M13: sin sesión admin o id válido devuelve 401 sin consultar DB', async () => {
  for (const token of [null, { userType: 'empleado', id: syntheticId }, { userType: 'admin', id: 0 }, { userType: 'admin', id: 'invalid' }]) {
    const result = await runBoundary({ token })
    expectDenied(result, 401, 'No autorizado')
    assert.equal(result.queries.length, 0)
  }
})

test('M13: usuario inactivo o ausente devuelve 401 tras comprobar estado vivo', async () => {
  for (const principal of [user({ activo: false, rol: 'SUPER_ADMIN' }), null]) {
    const result = await runBoundary({ user: principal })
    expectDenied(result, 401, 'No autorizado')
    assert.equal(result.queries.length, 2)
  }
})

test('M13: sin permiso, o sólo lectura al escribir, devuelve 403 Sin permiso', async () => {
  for (const options of [{ user: user() }, { method: 'POST', user: user({ permisos: [grant(true, false)] }) }]) {
    const result = await runBoundary(options)
    expectDenied(result, 403, 'Sin permiso')
    assert.equal(result.queries.length, 2)
  }
})

test('M13: área inactiva niega grant exacto con 403 Sin permiso', async () => {
  const result = await runBoundary({ user: user({ permisos: [grant()] }), inactive: [{ codigo: area }] })
  expectDenied(result, 403, 'Sin permiso')
  assert.equal(result.queries.length, 2)
})

test('M13: error sintético de consulta DB falla cerrado con 503', async () => {
  const result = await runBoundary({ dbError: true })
  expectDenied(result, 503, 'No se pudo verificar el acceso')
  assert.equal(result.errors.length, 1)
  assert.equal(result.queries.length, 2)
})

test('M13: ruta financiera no registrada devuelve 403 incluso a SUPER_ADMIN, sin IO DB', async () => {
  const result = await runBoundary({ path: '/api/admin/finanzas/no-registrada' })
  expectDenied(result, 403, 'Área financiera no registrada')
  assert.equal(result.queries.length, 0)
})
