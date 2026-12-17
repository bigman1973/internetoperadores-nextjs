import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import vm from 'node:vm'
import { NextResponse } from 'next/server'

/** Integración local de fuentes, NO prueba autenticada/desplegada.
 * Nunca importa Prisma, authOptions reales, servicios, ni credenciales. Sólo
 * getServerSession y la BD son fixtures; review, registry, policy, live-admin,
 * autenticación ISP, propietario y simulación se ejecutan desde sus fuentes.
 * Los puntos de escritura son trampas, no implementaciones de negocio.
 */
const requireLocal = createRequire(import.meta.url)
const { transformSync } = createRequire(requireLocal.resolve('tsx/package.json'))('esbuild')
const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..')
const LIST = '/api/admin/crm/isp/vinculos'
const BLOCK = `${LIST}/bloque`
const PAGE = '/admin/crm/isp/vinculos-bloque'
const V = 'admin.crm.isp.revision_vinculos'
const compiled = new Map<string, string>()
const source = (path: string) => readFileSync(resolve(ROOT, path), 'utf8')
const plain = (value: any) => JSON.parse(JSON.stringify(value))
let passed = 0
let globalWrites = 0

type Options = {
  owner?: boolean; userId?: number; role?: string; active?: boolean; adopted?: boolean
  grantCode?: string; grantRead?: boolean; grantActive?: boolean; noGrant?: boolean
  session?: any; impersonation?: any; failure?: boolean
  env?: Record<string, string | undefined>; headers?: Record<string, string>
}
type Query = { model: string; operation: string; args: any }
function fixture(opts: Options = {}) {
  const env: Record<string, string | undefined> = {
    VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
    AREA4_OWNER_USER_ID: '101',
    // Identidad válida sólo para comparadores puros; jamás se abre una conexión.
    DATABASE_URL: 'postgresql://io_staging_finanzas@127.0.0.1:9/io_staging_finanzas', ...opts.env,
  }
  const user = {
    id: opts.userId ?? (opts.owner ? 101 : 102), activo: opts.active ?? true,
    rol: opts.role ?? (opts.owner ? 'SUPER_ADMIN' : 'CONTABILIDAD'), roles: [],
    email: 'private-author@example.invalid', nombre: 'Autor sintético',
    permisosArea4Vivos: opts.adopted ?? !opts.owner,
    permisos: opts.noGrant ? [] : [{ lectura: opts.grantRead ?? true, escritura: false,
      area: { codigo: opts.grantCode ?? V, activo: opts.grantActive ?? true } }],
  }
  const session = Object.hasOwn(opts, 'session') ? opts.session : {
    user: { id: String(user.id), userType: 'admin', rol: 'CONTABILIDAD' },
    ...(Object.hasOwn(opts, 'impersonation') ? { impersonation: opts.impersonation } : {}),
  }
  const authQueries: any[] = [], business: Query[] = [], requests: Request[] = []
  const calls = { session: 0, owner: 0, review: 0, command: 0, audit: 0, tx: 0, writes: 0, headers: 0 }
  const denyWrite = (kind: 'audit' | 'tx' | 'writes') => (..._args: any[]) => {
    calls[kind]++; globalWrites++; throw new Error(`MUTATION_FORBIDDEN:${kind}`)
  }
  const forbidCommand = () => { calls.command++; throw new Error('COMMAND_BEFORE_OWNER') }
  const project = (row: any, select: any): any => Object.fromEntries(Object.entries(select)
    .filter(([, spec]) => spec !== false)
    .map(([key, spec]: [string, any]) => [key, spec === true ? row[key] :
      Array.isArray(row[key]) ? row[key].map((item: any) => project(item, spec.select)) : project(row[key], spec.select)]))
  const record = (model: string, operation: string, args: any) => {
    business.push({ model, operation, args })
    if (opts.failure) throw new Error('PRIVATE_SYNTHETIC_ERROR')
  }
  const row = {
    id: 'proposal-fixture', ispClienteRowId: 'isp-fixture', tipo: 'CRM_EMPRESA', motivo: 'NIF',
    confianza: 'ALTA', estado: 'PENDIENTE', destinoId: 'company-fixture',
    revisadoPor: 'private-author@example.invalid', revisadoAt: 'PRIVATE_DATE',
    cliente: { codigo: 'COD-FIXTURE', nombre: 'Empresa de prueba', docNormalizado: 'B12345678',
      email: 'private-client@example.invalid', segmentoCrm: 'EMPRESA', clienteWebId: null,
      crmEmpresaId: null, _count: { contratos: 2 } },
  }
  const company = { id: 'company-fixture', nombre: 'Empresa de prueba', nif: 'B12345678', activo: true, ispClientesArea1: [] }
  const db: any = {
    usuarioAdmin: {
      findUnique: async (q: any) => {
        authQueries.push(q)
        if (q.where.id !== user.id) return null
        const filtered = { ...user, permisos: user.permisos.filter(p => !q.select.permisos?.where?.area ||
          (p.area.codigo === q.select.permisos.where.area.codigo && p.area.activo === q.select.permisos.where.area.activo)) }
        return project(filtered, q.select)
      },
      create: denyWrite('writes'), update: denyWrite('writes'), upsert: denyWrite('writes'),
    },
    permisoArea: { create: denyWrite('writes'), update: denyWrite('writes') },
    permisoUsuario: { create: denyWrite('writes'), update: denyWrite('writes'), upsert: denyWrite('writes') },
    auditoriaPermisosArea4: { create: denyWrite('audit'), findMany: denyWrite('audit') },
    ispVinculoArea1: {
      count: async (q: any) => { record('ispVinculoArea1', 'count', q); return 1 },
      groupBy: async (q: any) => { record('ispVinculoArea1', 'groupBy', q); return q.by.includes('destinoId')
        ? [{ destinoId: row.destinoId, _count: { _all: 1 } }] : [{ tipo: row.tipo, confianza: row.confianza, _count: { _all: 1 } }] },
      findMany: async (q: any) => { record('ispVinculoArea1', 'findMany', q); return [project(row, q.select)] },
      update: denyWrite('writes'), updateMany: denyWrite('writes'), create: denyWrite('writes'),
    },
    crmEmpresa: { findMany: async (q: any) => { record('crmEmpresa', 'findMany', q); return [project(company, q.select)] }, update: denyWrite('writes') },
    crmEmpresaCliente: { count: async (q: any) => { record('crmEmpresaCliente', 'count', q); return 0 }, create: denyWrite('writes') },
    crmRegistroHubspot: { findMany: async (q: any) => { record('crmRegistroHubspot', 'findMany', q); throw new Error('CONTACTO_FORBIDDEN') } },
    clienteWeb: { findMany: async (q: any) => { record('clienteWeb', 'findMany', q); throw new Error('CLIENTE_WEB_FORBIDDEN') } },
    ispClienteArea1: { count: async (q: any) => { record('ispClienteArea1', 'count', q); return 1 } },
    $transaction: denyWrite('tx'), $queryRaw: denyWrite('writes'), $executeRaw: denyWrite('writes'),
  }
  const modules = new Map<string, any>()
  const actual = new Set([
    'lib/area4/section-registry.ts', 'lib/area4/policy.ts', 'lib/area4/live-admin.ts',
    'lib/area4/crm-vinculos-review.ts', 'lib/impuestos/auth-permisos.ts',
    'lib/crm-isp-auth.ts', 'lib/area1-import-recibo.ts', 'lib/area1-isp-bloque.ts',
    'lib/crm-isp-import-core.ts', 'lib/area1-puertas-produccion.ts',
    'lib/finanzas/finance-environment.ts', 'lib/impersonation-policy.ts',
    'lib/area4/crm-staging-import.ts', 'lib/area4/crm-vinculos-production.ts',
    'app/api/admin/crm/isp/vinculos/route.ts', 'app/api/admin/crm/isp/vinculos/bloque/route.ts',
    'app/admin/crm/isp/vinculos-bloque/page.tsx',
  ])
  const deps: Record<string, any> = {
    'next/server': { NextResponse },
    'next-auth': { getServerSession: async () => { calls.session++; return session } },
    '@/lib/auth': { authOptions: Object.freeze({ synthetic: true }) },
    '@/lib/prisma': { __esModule: true, default: db },
    '@/lib/area4/audit': { appendArea4Audit: denyWrite('audit') },
    '@/lib/crm-isp-import': { ErrorVinculo: class extends Error {}, resolverVinculoEnTx: denyWrite('writes') },
    '@/lib/isp-origen-server': { acquireIspOrigenFenceTx: denyWrite('writes') },
    '@/lib/area1-m365': { bloqueoActuacion: (s: any) => s?.impersonation ? 'No disponible durante actuación' : null },
    'next/headers': { headers: async () => { calls.headers++; return new Headers(opts.headers) } },
    'next/navigation': { notFound: () => { throw new Error('FIXTURE_NOT_FOUND') } },
    'next/link': { __esModule: true, default: 'FixtureLink' },
    '@/components/io-ui/kit': { IoShell: 'FixtureShell' },
    '@/components/admin/CrmIspVinculosBloquePanel': { __esModule: true, default: 'FixtureBlockPanel' },
    '@/components/admin/CrmIspRevisionVinculos': { __esModule: true, default: 'FixtureReviewTable' },
  }
  function load(path: string): any {
    if (modules.has(path)) return modules.get(path).exports
    assert.ok(actual.has(path), `Fuente no autorizada: ${path}`)
    if (!compiled.has(path)) compiled.set(path, transformSync(source(path), { loader: path.endsWith('.tsx') ? 'tsx' : 'ts',
      format: 'cjs', platform: 'node', target: 'es2022', jsx: 'automatic' }).code)
    const module = { exports: {} as any }; modules.set(path, module)
    vm.runInNewContext(compiled.get(path)!, {
      module, exports: module.exports, URL, URLSearchParams, Request, Response, Headers, TextDecoder, TextEncoder,
      Uint8Array, Buffer, console, process: { env },
      require: (id: string) => {
        if (Object.hasOwn(deps, id)) return deps[id]
        if (['node:crypto', 'xlsx', 'react/jsx-runtime'].includes(id)) return requireLocal(id)
        const target = id.startsWith('@/') ? id.slice(2) : id.startsWith('.') ? resolve(ROOT, dirname(path), id).slice(ROOT.length + 1) : ''
        assert.ok(target, `Import no permitido: ${id} desde ${path}`)
        return load(`${target}.ts`)
      },
    }, { filename: path })
    return module.exports
  }
  const realLive = load('lib/area4/live-admin.ts')
  // Instrumentación que delega en las funciones reales, nunca autoriza por sí sola.
  const live = { ...realLive, requireArea4Owner: async (...args: any[]) => {
    calls.owner++; return realLive.requireArea4Owner(...args)
  } }
  modules.get('lib/area4/live-admin.ts').exports = live
  const realReview = load('lib/area4/crm-vinculos-review.ts')
  const review = { ...realReview, requireArea4VinculosReview: async (database: any, request: Request) => {
    calls.review++; requests.push(request); return realReview.requireArea4VinculosReview(database, request)
  } }
  modules.get('lib/area4/crm-vinculos-review.ts').exports = review
  // esbuild conserva import() nativo: inyectar la dependencia del propietario
  // mediante su parámetro oficial evita que esa rama importe Prisma real.
  const receipt = load('lib/area1-import-recibo.ts')
  deps['@/lib/area1-import-recibo'] = { ...receipt, propietarioImportacion: () => receipt.propietarioImportacion({
    requireOwner: () => live.requireArea4Owner(db), rechazar: (body: any, status: number) => NextResponse.json(body, { status }),
  }) }
  const staging = load('lib/area4/crm-staging-import.ts')
  deps['@/lib/area4/crm-staging-import'] = { ...staging,
    readArea4IspVinculosStagingCommand: forbidCommand, readArea4IspVinculosBloqueStagingCommand: forbidCommand }
  return {
    list: load('app/api/admin/crm/isp/vinculos/route.ts'),
    block: load('app/api/admin/crm/isp/vinculos/bloque/route.ts'),
    page: load('app/admin/crm/isp/vinculos-bloque/page.tsx').default,
    review, live, authQueries, business, requests, calls, env,
  }
}
const request = (path: string, query = '', method = 'GET', headers?: Record<string, string>) =>
  new Request(`https://staging.internetoperadores.com${path}${query ? `?${query}` : ''}`, { method, headers })
const noBusiness = (f: ReturnType<typeof fixture>) => {
  assert.equal(f.business.length, 0, 'La denegación/HEAD/SSR debe preceder al negocio')
  assert.equal(f.calls.command, 0); noWrites(f)
}
const noWrites = (f: ReturnType<typeof fixture>) => {
  assert.equal(f.calls.audit, 0); assert.equal(f.calls.tx, 0); assert.equal(f.calls.writes, 0)
}
async function check(name: string, f: () => unknown) { await f(); passed++; console.log(`PASS ${name}`) }
function descendants(element: any): any[] {
  if (!element || typeof element !== 'object') return []
  const children = element.props?.children
  return [element, ...(Array.isArray(children) ? children : [children]).flatMap(descendants)]
}
async function deniedPage(f: ReturnType<typeof fixture>, query: Record<string, any> = {}) {
  await assert.rejects(() => f.page({ searchParams: Promise.resolve(query) }), /FIXTURE_NOT_FOUND/)
  noBusiness(f)
}

async function main() {
  await check('registro y helper reales: únicamente tres superficies exactas GET/HEAD, nunca POST/vecinos', () => {
    const f = fixture()
    for (const path of [LIST, BLOCK, PAGE]) {
      assert.equal(f.review.area4VinculosReviewSurface(path, 'GET'), true)
      assert.equal(f.review.area4VinculosReviewSurface(path, 'HEAD'), true)
      for (const method of ['POST', 'PUT', 'DELETE']) assert.equal(f.review.area4VinculosReviewSurface(path, method), false)
      assert.equal(f.review.area4VinculosReviewSurface(`${path}/`, 'GET'), false)
    }
    assert.equal(f.review.area4VinculosReviewSurface('/api/admin/crm/isp', 'GET'), false)
    noBusiness(f)
  })
  for (const tipo of ['CRM_EMPRESA', 'CRM_CONTACTO', '', 'INVALIDO']) {
    await check(`reviewer vivo CONTABILIDAD adoptado + V exacto GET tipo=${tipo || '(ausente)'} fuerza empresa y DTO mínimo`, async () => {
      const f = fixture()
      const r = await f.list.GET(request(LIST, `${tipo ? `tipo=${tipo}&` : ''}motivo=NIF&confianza=ALTA&pagina=2`))
      assert.equal(r.status, 200)
      const body = await r.json(); assert.equal(body.total, 1); assert.equal(body.pagina, 2); assert.equal(body.porPagina, 50)
      assert.deepEqual(Object.keys(body.vinculos[0]).sort(), ['cliente', 'confianza', 'destino', 'destinoNif', 'estado', 'id', 'motivo'].sort())
      assert.deepEqual(Object.keys(body.vinculos[0].cliente).sort(), ['codigo', 'docNormalizado', 'nombre'].sort())
      assert.equal(body.vinculos[0].destinoNif, 'B12345678')
      assert.doesNotMatch(JSON.stringify(body), /private-|PRIVATE_DATE|destinoId|revisadoPor|revisadoAt|email/)
      assert.match(r.headers.get('cache-control')!, /private.*no-store/)
      const count = f.business.find(q => q.operation === 'count')!
      const group = f.business.find(q => q.operation === 'groupBy')!
      const rows = f.business.find(q => q.model === 'ispVinculoArea1' && q.operation === 'findMany')!
      assert.deepEqual(plain(count.args.where), { estado: 'PENDIENTE', tipo: 'CRM_EMPRESA', confianza: 'ALTA', motivo: 'NIF' })
      assert.deepEqual(plain(group.args.where), { estado: 'PENDIENTE', tipo: 'CRM_EMPRESA' })
      assert.deepEqual(plain(group.args.by), ['tipo', 'confianza'])
      assert.deepEqual(plain(rows.args.where), plain(count.args.where)); assert.equal(rows.args.skip, 50); assert.equal(rows.args.take, 50)
      assert.deepEqual(plain(rows.args.select), { id: true, tipo: true, motivo: true, confianza: true, estado: true, destinoId: true,
        revisadoPor: false, revisadoAt: false, cliente: { select: { codigo: true, nombre: true, docNormalizado: true } } })
      assert.deepEqual(plain(f.business.find(q => q.model === 'crmEmpresa')!.args.select), { id: true, nombre: true, nif: true })
      assert.equal(f.business.length, 4); assert.equal(f.calls.owner, 1); assert.equal(f.calls.review, 1)
      assert.ok(f.authQueries.some(q => q.select.permisos?.where?.area?.codigo === V && q.select.permisos.where.area.activo === true))
      noWrites(f)
    })
  }
  const denials: Array<{ name: string; opts?: Options; query?: string; headers?: Record<string, string>; status: number }> = [
    { name: 'sandbox no configurado', opts: { env: { FINANCE_STAGING_SANDBOX: undefined } }, status: 403 },
    { name: 'runtime no Preview', opts: { env: { VERCEL_ENV: 'development' } }, status: 403 },
    { name: 'ACL no adoptada', opts: { adopted: false }, status: 403 },
    { name: 'cuenta inactiva viva', opts: { active: false }, status: 401 },
    { name: 'sin sesión', opts: { session: null }, status: 401 },
    { name: 'sesión no administrativa', opts: { session: { user: { id: '102', userType: 'cliente' } } }, status: 401 },
    { name: 'sesión ID inexistente', opts: { session: { user: { id: '999', userType: 'admin', rol: 'CONTABILIDAD' } } }, status: 401 },
    { name: 'rol vivo GERENTE pese a rol de sesión CONTABILIDAD', opts: { role: 'GERENTE' }, status: 403 },
    { name: 'sin grant', opts: { noGrant: true }, status: 403 },
    { name: 'grant padre no equivale a V exacto', opts: { grantCode: 'admin.crm' }, status: 403 },
    { name: 'grant V revocado', opts: { grantRead: false }, status: 403 },
    { name: 'área del grant inactiva', opts: { grantActive: false }, status: 403 },
    { name: 'Actuar como', opts: { impersonation: { targetId: 102 } }, status: 403 },
    ...['as', 'verComo', 'usuarioId'].map(key => ({ name: `selector ${key} incluso vacío y repetido`, query: `${key}=&${key}=102`, status: 403 })),
    { name: 'header next-action incluso vacío', headers: { 'next-action': '' }, status: 403 },
  ]
  for (const test of denials) for (const [label, path, key] of [['lista', LIST, 'list'], ['bloque', BLOCK, 'block']] as const) {
    await check(`GET ${label} deniega ${test.name} antes SQL negocio`, async () => {
      const f = fixture(test.opts); const r = await f[key].GET(request(path, test.query, 'GET', test.headers))
      assert.equal(r.status, test.status); noBusiness(f)
    })
  }
  for (const [label, path, key] of [['lista', LIST, 'list'], ['bloque', BLOCK, 'block']] as const) {
    for (const test of [
      { name: 'reviewer autorizado', opts: {} as Options, status: 200 },
      { name: 'owner vivo', opts: { owner: true }, status: 200 },
      { name: 'reviewer sin V', opts: { noGrant: true }, status: 403 },
      { name: 'sin sesión', opts: { session: null }, status: 401 },
    ]) await check(`HEAD ${label} ${test.name}: ${test.status}, sin body ni negocio`, async () => {
      const f = fixture(test.opts); const r = await f[key].HEAD(request(path, '', 'HEAD'))
      assert.equal(r.status, test.status); assert.equal(r.body, null); assert.equal(await r.text(), '')
      assert.match(r.headers.get('cache-control')!, /private.*no-store/); noBusiness(f)
    })
    await check(`POST ${label} reviewer con V rechaza 403 antes comando/audit/TX`, async () => {
      const f = fixture(); const r = await f[key].POST(request(path, '', 'POST'))
      assert.equal(r.status, 403); assert.equal(f.calls.review, 0); noBusiness(f)
    })
  }
  await check('GET bloque reviewer permitido: simulación real readonly sin audit/TX', async () => {
    const f = fixture(); const r = await f.block.GET(request(BLOCK)); assert.equal(r.status, 200)
    const body = await r.json(); assert.equal(body.vinculos, 1); assert.equal(body.empresas, 1); assert.equal(body.contratos, 2)
    assert.equal(body.fichasNuevas, 0); assert.equal(body.truncado, false); assert.match(body.hash, /^[a-f0-9]{64}$/)
    assert.equal(body.ejemplos[0].nif, 'B****78'); assert.doesNotMatch(JSON.stringify(body), /B12345678|private-|destinoId|revisadoPor/)
    assert.equal(f.business.length, 3); assert.equal(f.calls.owner, 0)
    for (const q of f.business.filter(q => q.model === 'ispVinculoArea1')) assert.equal(q.args.where.tipo, 'CRM_EMPRESA')
    assert.match(r.headers.get('cache-control')!, /no-store/); noWrites(f)
  })
  for (const query of ['tipo=INVALIDO', 'estado=INVALIDO', 'confianza=INVALIDA', 'motivo=INVALIDO']) {
    await check(`OWNER conserva filtro 400 (${query}) antes negocio`, async () => {
      const f = fixture({ owner: true }); const r = await f.list.GET(request(LIST, query))
      assert.equal(r.status, 400); noBusiness(f)
    })
  }
  await check('OWNER no configurado nunca se convierte en reviewer SUPER_ADMIN', async () => {
    const f = fixture({ owner: true, env: { AREA4_OWNER_USER_ID: undefined } })
    assert.equal((await f.list.GET(request(LIST))).status, 403); noBusiness(f)
  })
  await check('fallo lectura GET lista 503 sin total cero ni error privado', async () => {
    const f = fixture({ failure: true }); const r = await f.list.GET(request(LIST, 'tipo=CRM_EMPRESA'))
    assert.equal(r.status, 503); const body = await r.json()
    assert.equal(body.total, undefined); assert.equal(body.vinculos, undefined)
    assert.doesNotMatch(JSON.stringify(body), /PRIVATE_SYNTHETIC_ERROR|private-/); assert.match(r.headers.get('cache-control')!, /no-store/); noWrites(f)
  })
  await check('POST lista Production conserva cierre antes owner/audit/TX', async () => {
    const f = fixture({ env: { VERCEL_ENV: 'production', AREA1_IMPORTACIONES_PRODUCCION: '1' } })
    assert.equal((await f.list.POST(request(LIST, '', 'POST'))).status, 403)
    assert.equal(f.calls.session, 0); assert.equal(f.calls.owner, 0); noBusiness(f)
  })
  await check('SSR reviewer captura Request canónico, todos arrays/duplicados/selectores y headers actuales; confirmar=false', async () => {
    const f = fixture({ headers: { cookie: 'synthetic=only', 'x-fixture': 'actual-header', 'sec-fetch-site': 'same-origin' } })
    const tree = await f.page({ searchParams: Promise.resolve({ tipo: ['CRM_CONTACTO', 'CRM_EMPRESA'], accion: ['ver', 'confirmar'],
      motivo: ['NIF', 'NOMBRE'], extra: 'a b', ausente: undefined }) })
    assert.equal(f.requests.length, 1); const r = f.requests[0]; const url = new URL(r.url)
    assert.equal(url.origin, 'https://staging.internetoperadores.com'); assert.equal(url.pathname, PAGE); assert.equal(r.method, 'GET')
    assert.deepEqual(Array.from(url.searchParams.entries()), [['tipo','CRM_CONTACTO'], ['tipo','CRM_EMPRESA'], ['accion','ver'],
      ['accion','confirmar'], ['motivo','NIF'], ['motivo','NOMBRE'], ['extra','a b']])
    assert.equal(r.headers.get('cookie'), 'synthetic=only'); assert.equal(r.headers.get('x-fixture'), 'actual-header')
    assert.equal(r.headers.get('sec-fetch-site'), 'same-origin'); assert.equal(f.calls.headers, 1)
    const panel = descendants(tree).find(e => e.type === 'FixtureBlockPanel'); assert.ok(panel)
    assert.equal(panel.props.puedeConfirmar, false); assert.equal(panel.props.production, false)
    assert.equal(descendants(tree).filter(e => e.type === 'FixtureReviewTable').length, 1)
    assert.equal(f.calls.review, 1); assert.equal(f.calls.owner, 1); noBusiness(f)
  })
  await check('SSR OWNER vivo puro confirma=true con helper review real', async () => {
    const f = fixture({ owner: true }); const tree = await f.page({ searchParams: Promise.resolve({ pagina: ['1', '2'] }) })
    assert.equal(descendants(tree).find(e => e.type === 'FixtureBlockPanel').props.puedeConfirmar, true)
    assert.equal(f.calls.review, 1); assert.equal(f.calls.owner, 1); noBusiness(f)
  })
  for (const test of denials) await check(`SSR notFound para ${test.name}, sin negocio`, async () => {
    const f = fixture({ ...test.opts, headers: test.headers })
    const query: Record<string, string[]> = {}
    for (const key of new URLSearchParams(test.query).keys()) query[key] = new URLSearchParams(test.query).getAll(key)
    await deniedPage(f, query)
    assert.equal(f.calls.owner, 0)
    if (test.query) assert.equal(new URL(f.requests[0].url).search, `?${test.query}`)
    if (test.headers) assert.equal(f.requests[0].headers.has('next-action'), true)
  })
  await check('SSR OWNER actuando también notFound, sin confirmar', async () => {
    await deniedPage(fixture({ owner: true, impersonation: { targetId: 102 } }))
  })
  await check('UI fuente: una tabla, readonly, detalles cerrados, error no se presenta como total cero', () => {
    const ui = source('components/admin/CrmIspRevisionVinculos.tsx')
    assert.equal((ui.match(/<table>/g) || []).length, 1); assert.equal((ui.match(/<details>/g) || []).length, 1)
    assert.match(ui, /tipo: 'CRM_EMPRESA'/); assert.match(ui, /Comparar NIF/)
    assert.doesNotMatch(ui, /method:\s*['"](?:POST|PUT|PATCH|DELETE)|<details[^>]+open|email:|impersonation|revisadoPor|destinoId/)
    assert.match(ui, /setLista\(null\); setError/); assert.match(ui, /error \? <div/)
    assert.doesNotMatch(ui, /total:\s*0|fetch\([^\n]*vinculos\/bloque/)
  })
  assert.equal(globalWrites, 0)
  console.log(`${passed}/${passed} PASS · wiring real en VM (review/registry/policy/live-admin/auth ISP/owner/simulación), sesiones y BD sintéticas; cero escrituras/audit/TX, BD/red/servicios. NO evidencia autenticada, navegador, despliegue ni auditoría general de Production.`)
}
main().catch(e => { console.error(e); process.exitCode = 1 })
