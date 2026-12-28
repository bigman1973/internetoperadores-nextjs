import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as crypto from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'

/** Real M9 modules, transpiled to CJS in closed VMs. No .env, DB client or native fetch. */
type Modules = Record<string, any>
type File = { id: string; driveId: string; nombre: string; ruta: string; etag: string | null; size: number }
type FetchCall = { url: URL; init: RequestInit }
type Case = { group: string; name: string; run: () => unknown | Promise<unknown> }
const cases: Case[] = []
const effects = { realNetwork: 0, unmockedRequire: 0, forbiddenWrite: 0 }
let assertions = 0
const eq = (actual: unknown, expected: unknown, message?: string) => { assertions++; assert.equal(actual, expected, message) }
const ok = (value: unknown, message?: string) => { assertions++; assert.ok(value, message) }
const same = (actual: unknown, expected: unknown, message?: string) => {
  assertions++; assert.deepEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)), message)
}
function test(group: string, name: string, run: Case['run']) { cases.push({ group, name, run }) }
function noNativeFetch(): never { effects.realNetwork++; throw new Error('Native network forbidden') }
function load(file: string, modules: Modules, globals: Modules = {}): any {
  const filename = resolve(file)
  const module: { exports: any } = { exports: {} }
  const compiled = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: filename, reportDiagnostics: true,
  })
  const errors = compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error) || []
  if (errors.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(errors, {
    getCanonicalFileName: f => f, getCurrentDirectory: () => process.cwd(), getNewLine: () => '\n',
  }))
  vm.runInNewContext(compiled.outputText, {
    module, exports: module.exports,
    require(name: string) {
      if (!Object.prototype.hasOwnProperty.call(modules, name)) {
        effects.unmockedRequire++; throw new Error(`Unmocked import forbidden: ${name}`)
      }
      return modules[name]
    },
    process: { env: {} }, console: { error() {}, warn() {}, log() {} },
    Buffer, Uint8Array, ArrayBuffer, URL, URLSearchParams, Request, Response, Headers,
    ReadableStream, TextEncoder, TextDecoder, AbortSignal, Date, Map, Set,
    fetch: noNativeFetch, ...globals,
  }, { filename, timeout: 10_000 })
  return module.exports
}
async function rejectsStatus(run: () => unknown | Promise<unknown>, status: number, pattern?: RegExp): Promise<any> {
  let thrown: any
  try { await run() } catch (error) { thrown = error }
  ok(thrown, `Expected rejection ${status}, never a partial success`)
  eq(thrown.status, status)
  if (pattern) ok(pattern.test(thrown.message), `Unexpected public error: ${thrown.message}`)
  return thrown
}
const BASE = 'https://graph.microsoft.com/v1.0'
const ORIGIN = 'https://panel.fixture.invalid'
const SITE = 'site-fixture', DRIVE = 'drive-fixture', HASH = 'a'.repeat(64)
const ACCOUNT = '12345678-1234-4234-8234-123456789abc'
const ROOT_IO = '2. Contabilidad y finanzas/2. Facturas recibidas/1. Facturas recibidas- Internet Operadores/2026'
const ROOT_VOLA = '2. Contabilidad y finanzas/2. Facturas recibidas/2. Facturas recibidas- Vola/2026'
const json = (data: unknown, status = 200) => Response.json(data, { status })
const pdf = (id = 'f0', size = 4): File => ({ id, driveId: DRIVE, nombre: `${id}.pdf`, ruta: `${ROOT_IO}/${id}.pdf`, etag: `etag-${id}`, size })
const child = (id = 'f0', overrides: Modules = {}) => ({ id, name: `${id}.pdf`, file: {}, size: 4, eTag: `etag-${id}`, ...overrides })
type GraphOptions = {
  children?: Record<string, any[]>; site?: any; drive?: any; root?: any;
  intercept?: (url: URL, index: number, init: RequestInit) => Response | undefined | Promise<Response | undefined>
}
function graphHarness(options: GraphOptions = {}) {
  const calls: FetchCall[] = []
  const helpers = { token: 0, site: 0, drive: 0 }
  const api = load('lib/finanzas/m9-graph.ts', {
    'node:crypto': crypto,
    './microsoft-graph': {
      getAccessToken: async () => { helpers.token++; return 'fixture-secret-token' },
      findSharePointSite: async () => { helpers.site++; return { siteId: SITE } },
      getSiteDrive: async (siteId: string) => { helpers.drive++; eq(siteId, SITE); return DRIVE },
    },
  }, {
    fetch: async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(String(input)); calls.push({ url, init })
      const intercepted = await options.intercept?.(url, calls.length, init)
      if (intercepted) return intercepted
      if (url.origin !== 'https://graph.microsoft.com') throw new Error(`Undeclared fixture host: ${url.hostname}`)
      const path = decodeURIComponent(url.pathname)
      if (path === `/v1.0/sites/${SITE}`) return json(options.site ?? { id: SITE, webUrl: 'https://tenant.sharepoint.com/sites/vola_finance' })
      if (path === `/v1.0/sites/${SITE}/drives/${DRIVE}`) return json(options.drive ?? { id: DRIVE, parentReference: { siteId: SITE } })
      if (path.startsWith(`/v1.0/drives/${DRIVE}/root:/`)) return json(options.root ?? { id: 'root', folder: {} })
      const match = path.match(/^\/v1\.0\/drives\/drive-fixture\/items\/([^/]+)\/children$/)
      if (match) return json({ value: options.children?.[match[1]] ?? [child()] })
      throw new Error(`Undeclared fixture path: ${path}`)
    },
  })
  function safe() {
    eq(calls.filter(c => c.init.method !== 'GET').length, 0, 'Graph has no mutation transport')
    eq(calls.filter(c => c.url.origin !== 'https://graph.microsoft.com' && new Headers(c.init.headers).has('authorization')).length, 0, 'No bearer outside Graph')
  }
  return { api, calls, helpers, safe }
}
const graphClass = graphHarness().api
const extraction = load('lib/finanzas/m9-extraction.ts', {})
class PrototypeStagingError extends Error { readonly status = 404 }
const PrismaMock = { TransactionIsolationLevel: { RepeatableRead: 'RepeatableRead' } }

for (const [company, root] of [['io', ROOT_IO], ['vola', ROOT_VOLA]] as const) {
  test('Graph', `GET-only inventory, fixed ${company}/year root and no caller paths`, async () => {
    const h = graphHarness()
    const result = await h.api.inventoryM9(company, 2026, '../../caller/arbitrary')
    eq(h.api.m9Root(company, 2026), root)
    eq(result.files.length, 1); eq(result.files[0].ruta, `${root}/f0.pdf`)
    ok(/^[a-f0-9]{64}$/.test(result.inventario))
    const urls = h.calls.map(c => decodeURIComponent(c.url.pathname))
    ok(urls.some(p => p.endsWith(`/root:/${root}`)))
    ok(urls.every(p => !p.includes('caller') && !p.includes('arbitrary')))
    eq(h.calls.length, 4); h.safe()
  })
}
test('Graph', 'company/year path injection and invalid roots are rejected', () => {
  const h = graphHarness()
  for (const [company, year] of [['../io', 2026], ['io', 2019], ['io', 2101], ['io', 2026.5], ['vola', '2026']]) {
    let error: any
    try { h.api.m9Root(company, year) } catch (e) { error = e }
    ok(error); eq(error.status, 400)
  }
  eq(h.calls.length, 0); eq(h.helpers.token, 0); h.safe()
})
for (const [name, options] of [
  ['wrong site identity', { site: { id: 'another', webUrl: 'https://tenant.sharepoint.com/sites/vola_finance' } }],
  ['wrong site path', { site: { id: SITE, webUrl: 'https://tenant.sharepoint.com/sites/other' } }],
  ['non-HTTPS site', { site: { id: SITE, webUrl: 'http://tenant.sharepoint.com/sites/vola_finance' } }],
  ['wrong drive identity', { drive: { id: 'another', parentReference: { siteId: SITE } } }],
  ['drive not belonging to site', { drive: { id: DRIVE, parentReference: { siteId: 'another' } } }],
] as const) test('Graph', `${name} fails closed 403`, async () => {
  const h = graphHarness(options); await rejectsStatus(() => h.api.inventoryM9('io', 2026), 403)
  eq(h.calls.filter(c => c.url.pathname.includes('/root:')).length, 0); h.safe()
})
test('Graph', 'same-origin same-path pagination is complete and deterministic', async () => {
  const h = graphHarness({ intercept: url => {
    if (!url.pathname.endsWith('/children')) return
    return json(url.searchParams.has('$skiptoken') ? { value: [child('a')] } : {
      value: [child('z')], '@odata.nextLink': `${url.origin}${url.pathname}?$skiptoken=page2`,
    })
  } })
  const result = await h.api.inventoryM9('io', 2026)
  same(result.files.map((f: File) => f.id), ['a', 'z']); eq(h.calls.length, 5)
  eq(result.inventario, crypto.createHash('sha256').update(JSON.stringify(result.files)).digest('hex')); h.safe()
})
for (const [name, next, status] of [
  ['repeated nextLink', (u: URL) => u.toString(), 429],
  ['offsite nextLink', () => 'https://outside.invalid/v1.0/drives/x/items/y/children', 502],
  ['different Graph collection', () => `${BASE}/users?$skiptoken=x`, 502],
  ['Graph lookalike origin', () => 'https://graph.microsoft.com.outside.invalid/v1.0/items/children', 502],
] as const) test('Graph', `${name} rejected before another request`, async () => {
  const h = graphHarness({ intercept: u => u.pathname.endsWith('/children') ? json({ value: [child()], '@odata.nextLink': next(u) }) : undefined })
  await rejectsStatus(() => h.api.inventoryM9('io', 2026), status)
  eq(h.calls.length, 4); eq(h.calls.filter(c => c.url.hostname === 'outside.invalid').length, 0); h.safe()
})
test('Graph', 'child folder failure rejects entire inventory, never a partial list', async () => {
  const h = graphHarness({ children: { root: [child(), { id: 'folder', name: 'subfolder', folder: {} }] },
    intercept: u => u.pathname.includes('/items/folder/children') ? json({ secret: 'DO_NOT_EXPOSE_CHILD_DATA' }, 503) : undefined })
  const error = await rejectsStatus(() => h.api.inventoryM9('io', 2026), 502)
  ok(!error.message.includes('DO_NOT_EXPOSE')); eq(h.calls.length, 5); h.safe()
})
for (const name of ['../escape.pdf', 'bad\\name.pdf', '.', '..', 'bad\u0000.pdf', '', 'x'.repeat(241), null]) {
  test('Graph', `invalid child name ${JSON.stringify(name)?.slice(0, 35)} rejects complete inventory`, async () => {
    const h = graphHarness({ children: { root: [child('good'), child('bad', { name })] } })
    await rejectsStatus(() => h.api.inventoryM9('io', 2026), 502); eq(h.calls.length, 4); h.safe()
  })
}
for (const [name, children] of [
  ['duplicate child IDs', [child(), child()]], ['root ID reused', [child('root')]],
  ['invalid size', [child('bad', { size: -1 })]], ['fractional size', [child('bad', { size: 1.5 })]],
] as const) test('Graph', `${name} rejects incomplete inventory`, async () => {
  const h = graphHarness({ children: { root: [...children] } }); await rejectsStatus(() => h.api.inventoryM9('io', 2026), 502); h.safe()
})
for (const [name, count, status] of [['collection >5000', 5001, 429], ['PDF limit >2000', 2001, 429]] as const) {
  test('Graph', `${name} never truncates to successful inventory`, async () => {
    const h = graphHarness({ children: { root: Array.from({ length: count }, (_, i) => child(`f${i}`)) } })
    await rejectsStatus(() => h.api.inventoryM9('io', 2026), status); eq(h.calls.length, 4); h.safe()
  })
}
test('Graph', 'folder count bounded at 500', async () => {
  const h = graphHarness({ children: { root: Array.from({ length: 500 }, (_, i) => ({ id: `d${i}`, name: `d${i}`, folder: {} })) } })
  await rejectsStatus(() => h.api.inventoryM9('io', 2026), 429); eq(h.calls.length, 4); h.safe()
})
test('Graph', 'folder depth bounded at 16', async () => {
  const children: Record<string, any[]> = { root: [{ id: 'd1', name: 'd1', folder: {} }] }
  for (let i = 1; i <= 16; i++) children[`d${i}`] = [{ id: `d${i + 1}`, name: `d${i + 1}`, folder: {} }]
  const h = graphHarness({ children }); await rejectsStatus(() => h.api.inventoryM9('io', 2026), 429)
  eq(h.calls.filter(c => c.url.pathname.endsWith('/children')).length, 17); h.safe()
})
test('Graph', 'pagination bounded at 50 pages even with unique nextLinks', async () => {
  const h = graphHarness({ intercept: u => u.pathname.endsWith('/children') ? json({ value: [],
    '@odata.nextLink': `${u.origin}${u.pathname}?page=${Number(u.searchParams.get('page') || 0) + 1}` }) : undefined })
  await rejectsStatus(() => h.api.inventoryM9('io', 2026), 429)
  eq(h.calls.filter(c => c.url.pathname.endsWith('/children')).length, 50); h.safe()
})

function downloadHarness(file = pdf(), options: {
  before?: Modules; after?: Modules; bytes?: Uint8Array; redirect?: string; contentStatus?: number;
  metadataStatus?: number; secondaryStatus?: number; stream?: ReadableStream<Uint8Array>
} = {}) {
  let metadataReads = 0
  const bytes = Buffer.from(options.bytes ?? Buffer.from('%PDF'))
  const h = graphHarness({ intercept: u => {
    if (u.origin !== 'https://graph.microsoft.com') return new Response(bytes, { status: options.secondaryStatus ?? 200 })
    if (u.pathname.endsWith('/content')) {
      if (options.redirect) return new Response(null, { status: 302, headers: { location: options.redirect } })
      return new Response(options.stream ?? bytes, { status: options.contentStatus ?? 200 })
    }
    if (u.pathname === `/v1.0/drives/${DRIVE}/items/${file.id}`) {
      metadataReads++
      return json({ id: file.id, name: file.nombre, size: file.size, eTag: file.etag,
        ...(metadataReads === 1 ? options.before : options.after) }, options.metadataStatus ?? 200)
    }
  } })
  return { ...h, file, metadataReads: () => metadataReads }
}
test('Download', 'GET metadata before/after and bounded bytes, no mutations', async () => {
  const h = downloadHarness(); const bytes = await h.api.downloadM9(h.file)
  eq(bytes.toString(), '%PDF'); eq(h.metadataReads(), 2); eq(h.calls.length, 3)
  same(h.calls.map(c => c.url.searchParams.get('$select')), ['id,name,eTag,size', null, 'id,eTag,size'])
  same(h.calls.map(c => c.init.redirect), ['error', 'manual', 'error']); h.safe()
})
test('Download', 'declared size >8MB rejected without credentials or requests', async () => {
  const h = downloadHarness(pdf('f0', graphClass.M9_MAX_BYTES + 1))
  await rejectsStatus(() => h.api.downloadM9(h.file), 413)
  eq(h.helpers.token, 0); eq(h.calls.length, 0); h.safe()
})
test('Download', 'exactly 8MB actual bytes accepted', async () => {
  const h = downloadHarness(pdf('f0', graphClass.M9_MAX_BYTES), { bytes: Buffer.alloc(graphClass.M9_MAX_BYTES) })
  eq((await h.api.downloadM9(h.file)).length, graphClass.M9_MAX_BYTES); eq(h.metadataReads(), 2); h.safe()
})
test('Download', 'actual stream >8MB cancelled despite small metadata size', async () => {
  let cancelled = 0
  const stream = new ReadableStream<Uint8Array>({ start(c) {
    c.enqueue(Buffer.alloc(graphClass.M9_MAX_BYTES)); c.enqueue(Buffer.alloc(1))
  }, cancel() { cancelled++ } })
  const h = downloadHarness(pdf(), { stream }); await rejectsStatus(() => h.api.downloadM9(h.file), 413)
  eq(cancelled, 1); eq(h.metadataReads(), 1); eq(h.calls.length, 2); h.safe()
})
for (const [name, before] of [['eTag', { eTag: 'new' }], ['ID', { id: 'other' }], ['name', { name: 'other.pdf' }], ['size', { size: 5 }]] as const) {
  test('Download', `before metadata ${name} change 409 prevents content fetch`, async () => {
    const h = downloadHarness(pdf(), { before }); await rejectsStatus(() => h.api.downloadM9(h.file), 409)
    eq(h.calls.length, 1); eq(h.calls.filter(c => c.url.pathname.endsWith('/content')).length, 0); h.safe()
  })
}
for (const [name, after] of [['eTag', { eTag: 'new' }], ['size', { size: 5 }]] as const) {
  test('Download', `after metadata ${name} change 409 never returns bytes`, async () => {
    const h = downloadHarness(pdf(), { after }); await rejectsStatus(() => h.api.downloadM9(h.file), 409)
    eq(h.calls.length, 3); eq(h.metadataReads(), 2); h.safe()
  })
}
for (const host of ['tenant.sharepoint.com', 'tenant.sharepointonline.com', 'files.1drv.com', 'files.onedrive.com']) {
  test('Download', `Microsoft redirect ${host} receives no Authorization`, async () => {
    const h = downloadHarness(pdf(), { redirect: `https://${host}/signed.pdf?sig=fixture` })
    eq((await h.api.downloadM9(h.file)).toString(), '%PDF'); eq(h.calls.length, 4)
    const external = h.calls.find(c => c.url.hostname === host)!
    eq(new Headers(external.init.headers).has('authorization'), false); eq(external.init.redirect, 'error'); h.safe()
  })
}
for (const location of ['https://outside.invalid/secret.pdf', 'https://tenant.sharepoint.com.outside.invalid/file',
  'http://tenant.sharepoint.com/file', 'https://user:password@tenant.sharepoint.com/file',
  'https://tenant.sharepoint.com:8443/file', '/relative/file']) {
  test('Download', `unsafe redirect ${location.slice(0, 45)} rejected 502`, async () => {
    const h = downloadHarness(pdf(), { redirect: location }); await rejectsStatus(() => h.api.downloadM9(h.file), 502)
    eq(h.calls.length, 2); eq(h.calls.filter(c => c.url.origin !== 'https://graph.microsoft.com').length, 0); h.safe()
  })
}
test('Download', '403 metadata exposes neither upstream response nor bearer', async () => {
  const h = downloadHarness(pdf(), { metadataStatus: 403, before: { error: 'PRIVATE_PAYLOAD_fixture-secret-token' } })
  const error = await rejectsStatus(() => h.api.downloadM9(h.file), 502)
  ok(!/PRIVATE_PAYLOAD|fixture-secret-token/.test(error.message)); eq(h.calls.length, 1); h.safe()
})
test('Download', 'failed content never exposes data', async () => {
  const h = downloadHarness(pdf(), { contentStatus: 500, bytes: Buffer.from('PRIVATE_DOCUMENT_DATA') })
  const error = await rejectsStatus(() => h.api.downloadM9(h.file), 502)
  ok(!error.message.includes('PRIVATE_DOCUMENT_DATA')); eq(h.calls.length, 2); h.safe()
})
test('Download', 'second redirect is not followed by transport', async () => {
  const h = downloadHarness(pdf(), { redirect: 'https://tenant.sharepoint.com/file', secondaryStatus: 302 })
  await rejectsStatus(() => h.api.downloadM9(h.file), 502); eq(h.calls.length, 3); h.safe()
})

let realDbScope: any
function httpHarness() {
  realDbScope ??= dbHarness().api.m9Scope
  const state = { staging: true, session: true, active: true, read: true, write: true, export: true,
    listo: true, freshHash: HASH, failRead: false }
  const count = { guard: 0, auth: 0, actor: 0, aclRead: 0, aclWrite: 0, permission: 0,
    view: 0, scan: 0, tx: 0, raw: 0, core: 0, txView: 0, writes: 0, graph: 0 }
  const forwarded: { view: any[]; scan: any[]; txView: any[]; cuentas: any[] } = { view: [], scan: [], txView: [], cuentas: [] }
  const session = { user: { id: '7', userType: 'admin', role: 'CONTABILIDAD' } }
  const prisma = {
    usuarioAdmin: { findUnique: async (args: any) => {
      count.actor++; same(args, { where: { id: 7 }, select: { activo: true } }); return { activo: state.active }
    } },
    $transaction: async (fn: any, options: any) => {
      count.tx++; same(options, { isolationLevel: 'RepeatableRead', timeout: 30_000 })
      return fn({ $executeRaw: async (sql: TemplateStringsArray, ...values: any[]) => {
        count.raw++; eq(sql.join('?'), 'SET TRANSACTION READ ONLY'); eq(values.length, 0)
      } })
    },
  }
  const quality = load('lib/finanzas/invoice-quality-db.ts', {
    'node:crypto': crypto, '@prisma/client': { Prisma: PrismaMock }, 'next/server': { NextResponse },
    'next-auth': { getServerSession: async () => { count.auth++; return state.session ? session : null } },
    '@/lib/auth': { authOptions: {} }, '@/lib/prisma': { prisma },
    '@/lib/api-admin-area-read': {
      checkAdminAreaRead: async (area: string) => { count.aclRead++; eq(area, 'admin.finanzas.facturas'); return state.read ? null : NextResponse.json({ error: 'Denied read' }, { status: 403 }) },
      checkAdminAreaWrite: async (area: string) => { count.aclWrite++; eq(area, 'admin.finanzas.facturas'); return state.read && state.write ? null : NextResponse.json({ error: 'Denied write' }, { status: 403 }) },
    }, './invoice-quality': {}, './invoice-economic-filter': {},
  })
  const api = load('lib/finanzas/m9-http.ts', {
    'next/server': { NextRequest, NextResponse }, '@prisma/client': { Prisma: PrismaMock }, '@/lib/prisma': { prisma },
    '@/lib/permisos': { verificarPermisoServer: async (id: number, area: string, role: string) => {
      count.permission++; eq(id, 7); eq(area, 'admin.finanzas.facturas'); eq(role, 'CONTABILIDAD')
      return { lectura: state.read, escritura: state.write, exportar: state.export }
    } },
    './invoice-quality-db': quality,
    './m9-runtime': { M9RuntimeError: PrototypeStagingError, assertM9Runtime: async () => {
      count.guard++; if (!state.staging) throw new PrototypeStagingError()
    } },
    './m9-graph': { M9Error: graphClass.M9Error },
    './m9-db': {
      m9Scope: realDbScope,
      readM9View: async (...args: any[]) => {
        count.view++; forwarded.view.push(args)
        if (state.failRead) throw new Error('PRIVATE_DB_PASSWORD_DOC_CONTENT')
        return { empresa: args[0], mes: args[1], documentos: [], cuentaSeleccionadaId: args[3] }
      },
      scanM9: async (...args: any[]) => { count.scan++; count.graph++; forwarded.scan.push(args); return { total: 0, inventario: HASH, cursor: null } },
      readM9ViewTx: async (...args: any[]) => { count.txView++; forwarded.txView.push(args.slice(1)); return { marker: 'fresh-view' } },
    },
    './m9-core': { prepareM9Export: (view: any, cuentas: any) => {
      count.core++; eq(view.marker, 'fresh-view'); forwarded.cuentas.push(cuentas)
      return { hash: state.freshHash, listo: state.listo, csv: 'PRIVATE_CSV_FIXTURE', incidencias: [], lineas: [] }
    } },
  })
  function safe() { eq(count.writes, 0); eq(count.graph, count.scan, 'Only accepted LEER reaches Graph stub') }
  return { api, state, count, forwarded, quality, safe }
}
const readBody = { accion: 'LEER', empresa: 'io', mes: '2026-12' }
const exportBody = { accion: 'DESCARGAR', empresa: 'io', mes: '2026-12',
  cuentas: { proveedores: '400000', compras: '600000', iva: '472000' }, confirmacion: true, hash: HASH }
function req(method: string, body?: unknown, headers: Record<string, string> = {}, query = 'empresa=io&mes=2026-12') {
  return new NextRequest(`${ORIGIN}/api/admin/finanzas/facturas/entrada-auto?${query}`, {
    method, headers: { origin: ORIGIN, ...(method === 'GET' ? {} : { 'content-type': 'application/json' }), ...headers },
    ...(method === 'GET' ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body ?? {}) }),
  })
}
async function responseStatus(response: Response, expected: number, noCsv = true) {
  eq(response.status, expected)
  eq(response.headers.get('cache-control'), 'private, no-store')
  if (noCsv) {
    ok(!response.headers.get('content-type')?.startsWith('text/csv'))
    eq(response.headers.get('content-disposition'), null)
  }
}
function noHttpWork(h: ReturnType<typeof httpHarness>) {
  eq(h.count.view, 0); eq(h.count.scan, 0); eq(h.count.tx, 0); eq(h.count.core, 0); eq(h.count.graph, 0); h.safe()
}
for (const method of ['m9GET', 'm9POST', 'm9ExportPOST']) {
  test('HTTP', `${method} outside staging 404 before auth/Graph/DB`, async () => {
    const h = httpHarness(); h.state.staging = false
    await responseStatus(await h.api[method](req(method === 'm9GET' ? 'GET' : 'POST', method === 'm9POST' ? readBody : exportBody)), 404)
    eq(h.count.guard, 1); eq(h.count.auth, 0); eq(h.count.actor, 0); noHttpWork(h)
  })
  for (const [name, change, status] of [
    ['no session', { session: false }, 401], ['inactive actor', { active: false }, 401], ['denied ACL', { read: false, write: false }, 403],
  ] as const) test('HTTP', `${method} ${name} denied with no effects`, async () => {
    const h = httpHarness(); Object.assign(h.state, change)
    await responseStatus(await h.api[method](req(method === 'm9GET' ? 'GET' : 'POST', method === 'm9POST' ? readBody : exportBody)), status)
    noHttpWork(h)
  })
}
for (const method of ['m9POST', 'm9ExportPOST']) {
  for (const [name, headers, body, status] of [
    ['wrong Origin', { origin: 'https://outside.invalid' }, readBody, 403],
    ['wrong content type', { 'content-type': 'text/plain' }, readBody, 415],
    ['advertised body cap', { 'content-length': '8193' }, readBody, 413],
    ['actual body cap', {}, 'x'.repeat(8193), 413],
    ['invalid JSON', {}, '{', 400], ['array JSON', {}, [], 400],
  ] as const) test('HTTP', `${method} ${name} denied before work`, async () => {
    const h = httpHarness(); await responseStatus(await h.api[method](req('POST', body, headers)), status); noHttpWork(h)
  })
}
for (const raw of [{ ...readBody, accion: 'CONTABILIZAR' }, { ...readBody, accion: 'ON' },
  { ...readBody, buzon: 'ON' }, { ...readBody, mailbox: 'ON' }, { ...readBody, ruta: '../../outside' },
  { ...readBody, fileUrl: 'https://thirdparty.invalid/pdf' }]) {
  test('HTTP', `POST action/extra payload ${Object.keys(raw).at(-1)} rejected 400`, async () => {
    const h = httpHarness(); await responseStatus(await h.api.m9POST(req('POST', raw)), 400); noHttpWork(h)
  })
}
for (const cursor of [-1, 0.5, 2001, '5']) test('HTTP', `invalid cursor ${cursor}`, async () => {
  const h = httpHarness(); await responseStatus(await h.api.m9POST(req('POST', { ...readBody, cursor })), 400); noHttpWork(h)
})
for (const inventario of ['bad', 'A'.repeat(64), 42, {}]) test('HTTP', `invalid inventory ${typeof inventario}`, async () => {
  const h = httpHarness(); await responseStatus(await h.api.m9POST(req('POST', { ...readBody, inventario })), 400); noHttpWork(h)
})
test('HTTP', 'valid LEER passes only bounded server scope and cursor', async () => {
  const h = httpHarness(); await responseStatus(await h.api.m9POST(req('POST', { ...readBody, cursor: 5, inventario: HASH })), 200)
  same(h.forwarded.scan, [['io', '2026-12', 5, HASH, 7]]); eq(h.count.graph, 1); eq(h.count.tx, 0); h.safe()
})
test('HTTP', 'GET rejects invalid cuenta UUID before view', async () => {
  const h = httpHarness(); await responseStatus(await h.api.m9GET(req('GET', undefined, {}, 'empresa=io&mes=2026-12&cuentaId=not-a-uuid')), 400); noHttpWork(h)
})
for (const cuentaId of [null, ACCOUNT]) test('HTTP', `GET selected account ${cuentaId ? 'explicit UUID' : 'absent'} is only forwarded`, async () => {
  const h = httpHarness(); const query = `empresa=io&mes=2026-12${cuentaId ? `&cuentaId=${cuentaId}` : ''}`
  await responseStatus(await h.api.m9GET(req('GET', undefined, {}, query)), 200)
  same(h.forwarded.view, [['io', '2026-12', 7, cuentaId]]); eq(h.count.tx, 0); eq(h.count.scan, 0); h.safe()
})
for (const accion of ['PREVIEW', 'DESCARGAR']) {
  test('HTTP', `${accion} requires X export permission before snapshot`, async () => {
    const h = httpHarness(); h.state.export = false
    await responseStatus(await h.api.m9ExportPOST(req('POST', { ...exportBody, accion })), 403); eq(h.count.permission, 1); noHttpWork(h)
  })
  test('HTTP', `${accion} also preserves E write ACL`, async () => {
    const h = httpHarness(); h.state.write = false
    await responseStatus(await h.api.m9ExportPOST(req('POST', { ...exportBody, accion })), 403); eq(h.count.permission, 0); noHttpWork(h)
  })
  test('HTTP', `${accion} cannot accept third-party fileUrl payload`, async () => {
    const h = httpHarness()
    await responseStatus(await h.api.m9ExportPOST(req('POST', { ...exportBody, accion, fileUrl: 'https://thirdparty.invalid/pdf' })), 400); noHttpWork(h)
  })
}
for (const [name, raw, change, status] of [
  ['checkbox false', { ...exportBody, confirmacion: false }, {}, 400],
  ['checkbox string', { ...exportBody, confirmacion: 'true' }, {}, 400],
  ['hash missing', { ...exportBody, hash: undefined }, {}, 409],
  ['stale hash', exportBody, { freshHash: 'b'.repeat(64) }, 409],
  ['listo false', exportBody, { listo: false }, 409],
] as const) test('HTTP', `download ${name} never emits CSV`, async () => {
  const h = httpHarness(); Object.assign(h.state, change)
  const response = await h.api.m9ExportPOST(req('POST', raw)); await responseStatus(response, status)
  ok(!(await response.text()).includes('PRIVATE_CSV_FIXTURE'))
  eq(h.count.tx, 1); eq(h.count.raw, 1); eq(h.count.core, 1); eq(h.count.txView, 1)
  same(h.forwarded.txView, [['io', '2026-12', 7, 'exportar']]); eq(h.count.scan, 0); h.safe()
})
test('HTTP', 'valid preview uses fresh readonly snapshot, no CSV attachment', async () => {
  const h = httpHarness(); const response = await h.api.m9ExportPOST(req('POST', { ...exportBody, accion: 'PREVIEW', hash: undefined, confirmacion: undefined }))
  await responseStatus(response, 200); const body = await response.json(); eq(body.hash, HASH); eq(body.listo, true)
  eq(h.count.raw, 1); eq(h.count.core, 1); same(h.forwarded.cuentas, [exportBody.cuentas]); h.safe()
})
test('HTTP', 'only fully valid DESCARGAR returns fresh-hash private CSV', async () => {
  const h = httpHarness(); const response = await h.api.m9ExportPOST(req('POST', exportBody))
  await responseStatus(response, 200, false); eq(response.headers.get('content-type'), 'text/csv; charset=utf-8')
  eq(response.headers.get('x-m9-review-hash'), HASH); ok(response.headers.get('content-disposition')?.includes('M9_A3_BORRADOR_io_2026-12.csv'))
  eq(await response.text(), 'PRIVATE_CSV_FIXTURE'); eq(h.count.raw, 1); eq(h.count.core, 1); eq(h.count.graph, 0); h.safe()
})
for (const cuentas of [undefined, {}, { ...exportBody.cuentas, compras: 'DEFAULT' }, { ...exportBody.cuentas, extra: '123' }]) {
  test('HTTP', 'export rejects incomplete/invalid/extra accounting accounts without snapshot', async () => {
    const h = httpHarness(); await responseStatus(await h.api.m9ExportPOST(req('POST', { ...exportBody, cuentas })), 400); noHttpWork(h)
  })
}
test('HTTP', 'unknown error redacts DB/document data', async () => {
  const h = httpHarness(); h.state.failRead = true; const response = await h.api.m9GET(req('GET'))
  await responseStatus(response, 500); ok(!(await response.text()).includes('PRIVATE_DB_PASSWORD_DOC_CONTENT')); h.safe()
})

/** Deliberately narrow, in-memory Prisma contract. All writes are captured parameterized m9_* SQL. */
function dbHarness(options: { files?: File[]; complete?: boolean; active?: boolean; bankRead?: boolean;
  grant?: Modules; role?: string; granular?: number; inventorySequence?: string[]; stale?: boolean;
  failDownload?: string[]; failExtract?: boolean; afterDownload?: (h: any, file: File) => void;
  initialCache?: any[]; failRuntime?: boolean } = {}) {
  const files = options.files ?? [pdf()]
  const counts = { guard: 0, runtime: 0, actor: 0, permissions: 0, inventory: 0, download: 0, extract: 0,
    tx: 0, rawRead: 0, setReadonly: 0, m9Write: 0, sourceWrite: 0, invoices: 0, contracts: 0, accounts: 0, movements: 0 }
  const events: string[] = [], sqlLog: { sql: string; values: any[] }[] = [], reads: { model: string; args: any }[] = [], views: any[] = []
  const state = { scan: { inventario: HASH, completo: options.complete ?? true, total: files.length, items: files,
    actualizado: new Date(Date.now() - (options.stale ? 2 * 60 * 60 * 1000 : 0)) } as any,
    cache: options.initialCache ?? [], active: options.active ?? true, bankRead: options.bankRead ?? true,
    grant: options.grant ?? { lectura: true, escritura: true, exportar: true }, role: options.role ?? 'VISOR', granular: options.granular ?? 1 }
  function forbidden(name: string): never { counts.sourceWrite++; effects.forbiddenWrite++; throw new Error(`Forbidden source operation: ${name}`) }
  function delegate(model: string, methods: Modules) {
    return new Proxy(methods, { get(target, property: string) {
      if (!Object.prototype.hasOwnProperty.call(target, property)) return () => forbidden(`${model}.${property}`)
      return target[property]
    } })
  }
  const tx: any = {
    usuarioAdmin: delegate('usuarioAdmin', { findUnique: async (args: any) => { counts.actor++; reads.push({ model: 'usuarioAdmin', args }); eq(args.where.id, 7)
      return { activo: state.active, rol: state.role, roles: [] }
    } }),
    permisoUsuario: delegate('permisoUsuario', { count: async (args: any) => { reads.push({ model: 'permisoUsuario', args }); eq(args.where.usuarioId, 7); return state.granular } }),
    facturaRecibida: delegate('facturaRecibida', { findMany: async (args: any) => { counts.invoices++; reads.push({ model: 'facturaRecibida', args }); return [] } }),
    ispContratoArea1: delegate('ispContratoArea1', { findMany: async (args: any) => { counts.contracts++; reads.push({ model: 'ispContratoArea1', args }); return [] } }),
    cuentaBancaria: delegate('cuentaBancaria', { findMany: async (args: any) => { counts.accounts++; reads.push({ model: 'cuentaBancaria', args }); return [{ id: ACCOUNT, banco: 'Fixture bank', alias: null }] } }),
    movimientoBancario: delegate('movimientoBancario', { findMany: async (args: any) => { counts.movements++; reads.push({ model: 'movimientoBancario', args }); return [] } }),
    $queryRaw: async (parts: TemplateStringsArray, ...values: any[]) => {
      counts.rawRead++; const sql = parts.join('?'); sqlLog.push({ sql, values }); events.push(`query:${sql.includes('m9_lecturas_estado') ? 'state' : 'cache'}`)
      ok(/\bSELECT\b/.test(sql)); ok(/\bLIMIT\s+\d+/.test(sql)); ok(!/SELECT\s+\*/.test(sql))
      if (sql.includes('FROM m9_lecturas_estado')) {
        eq(values.length, 2)
        return values[0] === 'io' && values[1] === 2026 && state.scan ? [state.scan] : []
      }
      if (sql.includes('FROM m9_facturas_entrada')) { eq(values[0], 'io'); eq(values[1], `${ROOT_IO}/`); return state.cache }
      return forbidden(sql)
    },
    $executeRaw: async (parts: TemplateStringsArray, ...values: any[]) => {
      const sql = parts.join('?'); sqlLog.push({ sql, values })
      if (sql === 'SET TRANSACTION READ ONLY') { counts.setReadonly++; events.push('readonly'); eq(values.length, 0); return 0 }
      if (!/^(INSERT INTO|UPDATE) m9_(lecturas_estado|facturas_entrada)\b/.test(sql)) return forbidden(sql)
      counts.m9Write++; events.push(sql.startsWith('UPDATE') ? 'complete' : sql.includes('m9_facturas_entrada') ? 'write:cache' : 'write:manifest')
      if (sql.startsWith('INSERT INTO m9_lecturas_estado')) {
        same(values.slice(0, 4), ['io', 2026, values[2], files.length])
        state.scan = { inventario: values[2], total: values[3], items: JSON.parse(values[4]), completo: values[5], actualizado: new Date() }
      } else if (sql.startsWith('INSERT INTO m9_facturas_entrada')) {
        const row = { id: values[0], empresa: values[1], driveId: values[2], itemId: values[3], nombre: values[4], ruta: values[5],
          etag: values[6], hash: values[7], resultado: JSON.parse(values[8]), actualizado: new Date() }
        state.cache = [...state.cache.filter((r: any) => r.driveId !== row.driveId || r.itemId !== row.itemId), row]
      } else { eq(values[1], 'io'); eq(values[2], 2026); eq(values[3], state.scan.inventario); state.scan.completo = values[0] }
      return 1
    },
  }
  const prisma: any = { $transaction: async (fn: any, settings?: any) => {
    counts.tx++; events.push('tx'); const before = structuredClone({ scan: state.scan, cache: state.cache })
    if (settings) same(settings, { isolationLevel: 'RepeatableRead', timeout: 30_000 })
    try { return await fn(tx) } catch (error) { state.scan = before.scan; state.cache = before.cache; throw error }
  } }
  let harness: any
  const api = load('lib/finanzas/m9-db.ts', {
    'node:crypto': crypto, '@prisma/client': { Prisma: PrismaMock }, '@/lib/prisma': { prisma },
    '@/lib/permisos': { verificarPermisoServer: async (id: number, area: string, role: string, passedTx: any) => {
      counts.permissions++; eq(id, 7); eq(role, state.role); eq(passedTx, tx); events.push(`permission:${area}`)
      if (area === 'admin.finanzas.facturas') return state.grant
      eq(area, 'admin.finanzas.movimientos'); return { lectura: state.bankRead, escritura: false, exportar: false }
    } },
    './m9-runtime': { assertM9Runtime: async (passedTx?: any) => { if (passedTx) eq(passedTx, tx); else { counts.guard++; events.push('guard') } } },
    './finance-runtime-safety': { assertFinanceRuntimeReady: async (passedTx: any) => {
      counts.runtime++; eq(passedTx, tx); events.push('runtime')
      if (options.failRuntime) throw new graphClass.M9Error('Runtime denied', 403)
    } },
    './m9-core': { createM9View: (input: any) => { views.push(input); return { ...input, documentos: input.documentos, buzon: { encendido: false } } } },
    './m9-extraction': extraction,
    './m9-pdf': { extractM9Pdf: async () => { counts.extract++; events.push('extract'); if (options.failExtract) throw new Error('PRIVATE_EXTRACTION_DATA')
      return extraction.parseM9InvoiceText('Proveedor: Fixture S.L.\nCIF: B12345678\nFecha: 20/12/2026\nTotal: 121,00 EUR')
    } },
    './m9-graph': { M9Error: graphClass.M9Error, m9Root: graphClass.m9Root,
      inventoryM9: async (company: string, year: number) => { counts.inventory++; eq(company, 'io'); eq(year, 2026); events.push('inventory')
        return { files, inventario: options.inventorySequence?.[counts.inventory - 1] ?? HASH }
      },
      downloadM9: async (file: File) => { counts.download++; events.push(`download:${file.id}`); options.afterDownload?.(harness, file)
        if (options.failDownload?.includes(file.id)) throw new Error('PRIVATE_GRAPH_DOC_DATA')
        return Buffer.from('%PDF')
      },
    },
  })
  function safe() {
    eq(counts.sourceWrite, 0)
    const writes = sqlLog.filter(row => /^(INSERT|UPDATE|DELETE|ALTER|CREATE)\b/.test(row.sql))
    eq(writes.length, counts.m9Write)
    ok(writes.every(row => /^(INSERT INTO|UPDATE) m9_/.test(row.sql)), 'Only m9_* parameterized writes')
    ok(writes.every(row => !/\b(factura_recibida|isp_|usuario_admin|permiso_usuario|movimiento_bancario)\b/i.test(row.sql)), 'No invoice/ISP/roles/bank writes')
  }
  harness = { api, tx, prisma, state, counts, events, sqlLog, reads, views, files, safe }
  return harness
}
function cached(file: File, overrides: Modules = {}) {
  return { id: `cache-${file.id}`, empresa: 'io', driveId: file.driveId, itemId: file.id, nombre: file.nombre,
    ruta: file.ruta, etag: file.etag, hash: HASH, resultado: extraction.parseM9InvoiceText('Proveedor: Fixture\nFecha: 20/12/2026'),
    actualizado: new Date(), ...overrides }
}
function noSources(h: ReturnType<typeof dbHarness>) { eq(h.counts.invoices, 0); eq(h.counts.contracts, 0); eq(h.counts.accounts, 0); eq(h.counts.movements, 0); h.safe() }
test('DB', 'read wrapper sets transaction readonly before real readM9ViewTx and actor checks', async () => {
  const h = dbHarness({ initialCache: [cached(pdf())] }); const view = await h.api.readM9View('io', '2026-12', 7)
  eq(h.counts.guard, 1); eq(h.counts.setReadonly, 1); eq(h.counts.m9Write, 0); eq(h.counts.runtime, 1)
  same(h.events.slice(0, 4), ['guard', 'tx', 'readonly', 'runtime']); eq(view.cuentaSeleccionadaId, null)
  eq(h.counts.movements, 0); eq(h.counts.inventory, 0); h.safe()
})
test('DB', 'readM9ViewTx honors readonly caller contract and checks active actor in same tx', async () => {
  const h = dbHarness()
  await h.prisma.$transaction(async (tx: any) => { await tx.$executeRaw`SET TRANSACTION READ ONLY`; return h.api.readM9ViewTx(tx, 'io', '2026-12', 7) })
  eq(h.counts.setReadonly, 1); eq(h.counts.runtime, 1); eq(h.counts.m9Write, 0)
  ok(h.events.indexOf('readonly') < h.events.indexOf('runtime')); h.safe()
})
for (const [name, options, capability] of [
  ['inactive actor', { active: false }, 'lectura'],
  ['missing read permission', { grant: { lectura: false, escritura: true, exportar: true } }, 'lectura'],
  ['missing X permission', { grant: { lectura: true, escritura: true, exportar: false } }, 'exportar'],
  ['legacy accounting cannot bypass export', { role: 'CONTABILIDAD', granular: 0, grant: { lectura: false, escritura: false, exportar: false } }, 'exportar'],
] as const) test('DB', `${name} blocks all source reads`, async () => {
  const h = dbHarness(options); await rejectsStatus(() => h.api.readM9ViewTx(h.tx, 'io', '2026-12', 7, capability), 403)
  eq(h.counts.rawRead, 0); eq(h.counts.m9Write, 0); noSources(h)
})
test('DB', 'legacy CONTABILIDAD read compatibility only when no granular grants', async () => {
  const h = dbHarness({ role: 'CONTABILIDAD', granular: 0, grant: { lectura: false, escritura: false, exportar: false } })
  await h.api.m9ActorTx(h.tx, 7, 'lectura'); await h.api.m9ActorTx(h.tx, 7, 'escritura')
  eq(h.counts.m9Write, 0); noSources(h)
})
test('DB', 'bank permission separate and no movement read without explicit cuentaId', async () => {
  const h = dbHarness(); await h.api.readM9ViewTx(h.tx, 'io', '2026-12', 7)
  ok(h.events.includes('permission:admin.finanzas.movimientos')); eq(h.counts.accounts, 1); eq(h.counts.movements, 0)
  same(h.reads.find((r: any) => r.model === 'cuentaBancaria').args.where, { activa: true }); eq(h.counts.m9Write, 0); h.safe()
})
test('DB', 'bank denied hides accounts and movements but permits invoice view', async () => {
  const h = dbHarness({ bankRead: false }); const view = await h.api.readM9ViewTx(h.tx, 'io', '2026-12', 7)
  eq(h.counts.accounts, 0); eq(h.counts.movements, 0); same(view.cuentasBanco, []); ok(view.avisos.some((v: string) => v.includes('falta permiso'))); h.safe()
})
test('DB', 'bank account selection denied without separate movement permission', async () => {
  const h = dbHarness({ bankRead: false }); await rejectsStatus(() => h.api.readM9ViewTx(h.tx, 'io', '2026-12', 7, 'lectura', ACCOUNT), 403)
  eq(h.counts.accounts, 0); eq(h.counts.movements, 0); eq(h.counts.m9Write, 0); h.safe()
})
test('DB', 'unknown/inactive account rejected without movement read', async () => {
  const h = dbHarness(); await rejectsStatus(() => h.api.readM9ViewTx(h.tx, 'io', '2026-12', 7, 'lectura', 'inactive-account'), 400)
  eq(h.counts.accounts, 1); eq(h.counts.movements, 0); eq(h.counts.m9Write, 0); h.safe()
})
test('DB', 'only explicit active account passed to bounded movement SELECT, never saved', async () => {
  const h = dbHarness(); const view = await h.api.readM9ViewTx(h.tx, 'io', '2026-12', 7, 'lectura', ACCOUNT)
  eq(h.counts.movements, 1); eq(view.cuentaSeleccionadaId, ACCOUNT)
  const args = h.reads.find((r: any) => r.model === 'movimientoBancario').args
  eq(args.where.cuentaId, ACCOUNT); eq(args.where.duplicadoDeId, null); eq(args.take, 5001)
  ok(args.where.fechaOperacion.gte instanceof Date); ok(args.where.fechaOperacion.lt instanceof Date)
  eq(h.counts.m9Write, 0); h.safe()
})
test('DB', 'cache outside manifest or changed eTag never treated as discovered documents', async () => {
  const h = dbHarness({ initialCache: [cached(pdf(), { etag: 'stale' }), cached(pdf('outside'))] })
  const view = await h.api.readM9ViewTx(h.tx, 'io', '2026-12', 7)
  eq(h.views[0].documentos.length, 0); eq(view.incompleto, true); eq(h.counts.m9Write, 0); h.safe()
})
for (const [name, options] of [
  ['inactive actor', { active: false }],
  ['no write permission', { grant: { lectura: true, escritura: false, exportar: false } }],
  ['runtime not ready', { failRuntime: true }],
] as const) test('DB', `scan preflight ${name} denies before Graph and manifest writes`, async () => {
  const h = dbHarness(options)
  await rejectsStatus(() => h.api.scanM9('io', '2026-12', 0, null, 7), 403)
  eq(h.counts.setReadonly, 1); eq(h.counts.runtime, 1); eq(h.counts.inventory, 0)
  eq(h.counts.download, 0); eq(h.counts.extract, 0); eq(h.counts.m9Write, 0)
  same(h.events.slice(0, 4), ['guard', 'tx', 'readonly', 'runtime']); noSources(h)
})
test('DB', 'scan first discovery persists incomplete manifest before download, final discovery completes', async () => {
  const h = dbHarness({ complete: false }); const result = await h.api.scanM9('io', '2026-12', 0, null, 7)
  eq(h.counts.inventory, 2); eq(h.counts.download, 1); eq(h.counts.extract, 1); eq(h.counts.m9Write, 3)
  ok(h.events.indexOf('write:manifest') < h.events.indexOf('download:f0'))
  ok(h.events.lastIndexOf('inventory') > h.events.indexOf('write:cache'))
  eq(h.state.scan.completo, true); eq(result.cursor, null); eq(result.leidas, 1); eq(result.errores, 0)
  noSources(h)
})
test('DB', 'five-file batch resumes from DB manifest without rediscovery in midbatch', async () => {
  const files = Array.from({ length: 11 }, (_, i) => pdf(`f${i}`)); const h = dbHarness({ files, complete: false })
  const first = await h.api.scanM9('io', '2026-12', 0, null, 7)
  eq(first.cursor, 5); eq(h.counts.inventory, 1); eq(h.counts.download, 5); eq(h.state.scan.completo, false)
  const second = await h.api.scanM9('io', '2026-12', 5, HASH, 7)
  eq(second.cursor, 10); eq(h.counts.inventory, 1); eq(h.counts.download, 10)
  eq(second.incompleto, true); eq(h.counts.setReadonly, 5); noSources(h)
})
test('DB', 'cached stable eTag/hash/path files skip download and extraction', async () => {
  const file = pdf(); const h = dbHarness({ initialCache: [cached(file)] })
  const result = await h.api.scanM9('io', '2026-12', 0, null, 7)
  eq(result.reutilizadas, 1); eq(result.leidas, 0); eq(h.counts.download, 0); eq(h.counts.extract, 0)
  eq(h.counts.inventory, 2); eq(h.counts.m9Write, 2); noSources(h)
})
for (const [name, cacheOverrides] of [['null eTag', { etag: null }], ['missing hash', { hash: null }], ['changed path', { ruta: `${ROOT_IO}/other.pdf` }]] as const) {
  test('DB', `cache ${name} requires actual new local read`, async () => {
    const h = dbHarness({ initialCache: [cached(pdf(), cacheOverrides)] }); const result = await h.api.scanM9('io', '2026-12', 0, null, 7)
    eq(result.reutilizadas, 0); eq(h.counts.download, 1); eq(h.counts.extract, 1); noSources(h)
  })
}
for (const [name, options, cursor, expected] of [
  ['changed expected inventory', {}, 1, 'b'.repeat(64)], ['stale manifest', { stale: true }, 1, HASH],
  ['scope changed to another month/year', {}, 1, HASH], ['cursor beyond manifest', {}, 2, HASH],
] as const) test('DB', `${name} 409 before download/write`, async () => {
  const h = dbHarness(options); const mes = name.startsWith('scope') ? '2027-01' : '2026-12'
  await rejectsStatus(() => h.api.scanM9('io', mes, cursor, expected, 7), 409)
  eq(h.counts.inventory, 0); eq(h.counts.download, 0); eq(h.counts.extract, 0); eq(h.counts.m9Write, 0); noSources(h)
})
test('DB', 'manifest changed by another scan during document read rejects before cache write', async () => {
  const h = dbHarness({ afterDownload: current => { current.state.scan.inventario = 'b'.repeat(64) } })
  await rejectsStatus(() => h.api.scanM9('io', '2026-12', 0, null, 7), 409)
  eq(h.counts.download, 1); eq(h.counts.m9Write, 1); eq(h.state.cache.length, 0); eq(h.state.scan.completo, false); noSources(h)
})
test('DB', 'final discovery inventory change 409 leaves manifest incomplete', async () => {
  const h = dbHarness({ inventorySequence: [HASH, 'b'.repeat(64)] })
  await rejectsStatus(() => h.api.scanM9('io', '2026-12', 0, null, 7), 409)
  eq(h.counts.inventory, 2); eq(h.counts.m9Write, 2); eq(h.state.scan.completo, false)
  eq(h.events.filter((event: string) => event === 'complete').length, 0); noSources(h)
})
test('DB', 'download failure retains null financial fields/hash and forces unknown review', async () => {
  const h = dbHarness({ failDownload: ['f0'] }); const result = await h.api.scanM9('io', '2026-12', 0, null, 7)
  eq(result.errores, 1); eq(result.leidas, 0); eq(h.counts.extract, 0); eq(h.state.cache.length, 1)
  const row = h.state.cache[0]; eq(row.hash, null)
  for (const key of ['proveedor', 'fecha', 'nif', 'numero', 'base', 'iva', 'total', 'moneda']) eq(row.resultado[key], null)
  ok(!JSON.stringify(row.resultado).includes('PRIVATE_GRAPH_DOC_DATA'))
  const view = await h.api.readM9ViewTx(h.tx, 'io', '2026-12', 7)
  eq(view.incompleto, true); eq(h.views[0].documentos[0].estado, 'REVISAR')
  ok(view.avisos.some((notice: string) => notice.includes('sin proveedor o fecha verificables'))); h.safe()
})
test('DB', 'local extraction exception keeps unknowns, redacts data, never invents financial zero', async () => {
  const h = dbHarness({ failExtract: true }); const result = await h.api.scanM9('io', '2026-12', 0, null, 7)
  eq(result.errores, 1); eq(h.counts.extract, 1)
  const raw = h.state.cache[0].resultado
  for (const key of ['proveedor', 'fecha', 'base', 'iva', 'total']) eq(raw[key], null)
  ok(!JSON.stringify(raw).includes('PRIVATE_EXTRACTION_DATA')); noSources(h)
})
test('DB', 'real scope validator rejects caller-supplied companies/months', () => {
  const h = dbHarness(); same(h.api.m9Scope('io', '2026-12'), { empresa: 'io', mes: '2026-12', year: 2026 })
  for (const [company, mes] of [['../vola', '2026-12'], ['io', '2026-13'], ['io', '2101-01'], ['io', '2026-12/../']]) {
    let error: any; try { h.api.m9Scope(company, mes) } catch (e) { error = e }; ok(error); eq(error.status, 400)
  }
  eq(h.counts.tx, 0); eq(h.counts.inventory, 0); noSources(h)
})

async function main() {
  const groups = new Map<string, { pass: number; fail: number }>()
  const failures: string[] = []
  for (const item of cases) {
    const stats = groups.get(item.group) ?? { pass: 0, fail: 0 }; groups.set(item.group, stats)
    try { await item.run(); stats.pass++ } catch (error) {
      stats.fail++; const message = error instanceof Error ? error.message : String(error)
      failures.push(`${item.group}: ${item.name}: ${message.slice(0, 900)}`)
    }
  }
  try {
    eq(effects.realNetwork, 0); eq(effects.unmockedRequire, 0); eq(effects.forbiddenWrite, 0)
    ok(assertions >= 20, 'At least twenty meaningful assertions')
  } catch (error) { failures.push(`Isolation: ${String(error)}`) }
  for (const [group, stats] of groups) console.log(`${group}: ${stats.pass}/${stats.pass + stats.fail} PASS${stats.fail ? ` (${stats.fail} FAIL)` : ''}`)
  for (const failure of failures) console.error(`FAIL ${failure}`)
  console.log(`M9 safety: ${cases.length - [...groups.values()].reduce((n, g) => n + g.fail, 0)}/${cases.length} cases; ${assertions} assertions; realNetwork=${effects.realNetwork}; unmockedRequire=${effects.unmockedRequire}; forbiddenWrite=${effects.forbiddenWrite}`)
  if (failures.length) process.exitCode = 1
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
