import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import Module from 'node:module'
import ts from 'typescript'

const ROOT = resolve(__dirname, '..')
const authSource = readFileSync(resolve(ROOT, 'lib/draxton-actuaciones-auth.ts'), 'utf8')
const routeSource = readFileSync(resolve(ROOT, 'app/api/admin/clientes/ggcc/draxton/actuaciones-facturables/route.ts'), 'utf8')
const exportRouteSource = readFileSync(resolve(ROOT, 'app/api/admin/clientes/ggcc/draxton/actuaciones-facturables/albaranes/[id]/exportar/route.ts'), 'utf8')

class ResponseDouble {
  status: number
  headers: Headers
  body: any
  constructor(body?: any, init: any = {}) { this.body = body; this.status = init.status || 200; this.headers = new Headers(init.headers || {}) }
  static json(value: unknown, init: any = {}) { return new ResponseDouble(JSON.stringify(value), { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers || {}) } }) }
  async json() { return JSON.parse(String(this.body)) }
  async arrayBuffer() { return Buffer.from(this.body) }
}

const principal = { id: 7 }
const capabilityCalls: any[] = []
let capabilityMode: 'ok' | 'unauthorized' | 'impersonation' | 'changed' = 'ok'
let bodyReads = 0
let mutationCalls = 0
let readCalls = 0
let exportReads = 0
const delivery = { id: 'delivery-1', version: 1, numero: 'BOR-DRAX-2026-00001', fecha: '2026-12-02', estado: 'borrador', lines: [], totalCents: 0, requestId: 'req-1' }
const headers = (entries: Record<string, string> = {}) => new Headers(entries)
function request(method: string, url = 'https://staging.example.invalid/api/admin/clientes/ggcc/draxton/actuaciones-facturables', entries: Record<string, string> = {}, body?: string) {
  const stream = body === undefined ? null : new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode(body)); controller.close() } })
  const req: any = { method, url, headers: headers(entries), body }
  req.nextUrl = new URL(url)
  if (stream) { req.body = stream; const original = stream.getReader.bind(stream); req.body.getReader = () => { bodyReads++; return original() } }
  return req
}

const storeStub = {
  ActuacionesError: class ActuacionesError extends Error { status: number; constructor(message: string, status = 400) { super(message); this.status = status } },
  assertActuacionesEnvironment: () => undefined,
  assertActuacionesWritable: () => undefined,
  readActuaciones: async () => { readCalls++; return { rows: [], rates: [], deliveries: [], permissions: { read: true, write: true, confirm: true, export: true } } },
  mutateActuaciones: async (_actor: number, raw: any) => { mutationCalls++; return { success: true, action: raw.action } },
  readActuacionDelivery: async (_actor: number, id: string) => { exportReads++; assert.equal(id, delivery.id); return structuredClone(delivery) },
}
const exportStub = { buildDeliveryPdf: async () => new Uint8Array(Buffer.from('%PDF-synthetic')), buildDeliveryXlsx: () => new Uint8Array(Buffer.from('PK synthetic xlsx')) }
const liveAdminStub = {
  requireArea4Capability: async (_prisma: unknown, area: string, capability: string, pathname: string) => {
    capabilityCalls.push({ area, capability, pathname })
    if (capabilityMode === 'unauthorized') return { response: { status: 401 } }
    if (capabilityMode === 'impersonation') return { ok: true, principal, session: { impersonation: true } }
    if (capabilityMode === 'changed' && capability !== 'lectura') return { ok: true, principal: { id: 99 }, session: {} }
    return { ok: true, principal, session: {} }
  },
}
const prismaStub = {}

function loadWithStubs<T>(filename: string, source: string): T {
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: filename }).outputText
  const original = (Module as any)._load
  const aliases: Record<string, any> = {
    'next/server': { NextResponse: ResponseDouble },
    '@/lib/draxton-actuaciones-store': storeStub,
    '@/lib/draxton-actuaciones-auth': authExports,
    '@/lib/draxton-actuaciones-export': exportStub,
    './prisma': { prisma: prismaStub },
    './area4/live-admin': liveAdminStub,
    './draxton-actuaciones-contract': { ACTUACIONES_AREA: 'admin.clientes.ggcc.draxton.actuaciones_facturables', ACTUACIONES_API: '/api/admin/clientes/ggcc/draxton/actuaciones-facturables' },
    './draxton-actuaciones-store': storeStub,
    './draxton-actuaciones-core': { ActuacionValidationError: class ActuacionValidationError extends Error {} },
  }
  const mod = new Module(filename, module)
  ;(mod as any).filename = filename; (mod as any).paths = (Module as any)._nodeModulePaths(resolve(filename, '..'))
  try {
    ;(Module as any)._load = function (id: string, parent: any, isMain: boolean) { if (id in aliases) return aliases[id]; return original.call(this, id, parent, isMain) }
    ;(mod as any)._compile(compiled, filename)
    return (mod as any).exports as T
  } finally { (Module as any)._load = original }
}
let authExports: any = {}
const auth = loadWithStubs<any>(resolve(ROOT, 'lib/draxton-actuaciones-auth.ts'), authSource); authExports = auth
const base = loadWithStubs<any>(resolve(ROOT, 'app/api/admin/clientes/ggcc/draxton/actuaciones-facturables/route.ts'), routeSource)
const exportRoute = loadWithStubs<any>(resolve(ROOT, 'app/api/admin/clientes/ggcc/draxton/actuaciones-facturables/albaranes/[id]/exportar/route.ts'), exportRouteSource)

let passed = 0
async function check(name: string, fn: () => unknown | Promise<unknown>) { try { await fn(); passed++; console.log(`PASS ${name}`) } catch (error) { console.error(`FAIL ${name}`); throw error } }
async function status(fn: () => Promise<any>, expected: number, message?: RegExp) { const response = await fn(); assert.equal(response.status, expected); if (message) assert.match(String((await response.json()).error), message); return response }
async function thrown(fn: () => Promise<any>, expected: number, message?: RegExp) {
  await assert.rejects(fn, (error: any) => { assert.equal(error.status, expected); if (message) assert.match(error.message, message); return true })
}
const own = { origin: 'https://staging.example.invalid', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'content-length': '20' }
const path = '/api/admin/clientes/ggcc/draxton/actuaciones-facturables'

async function run() {
  await check('static contract covers HTTPS/origin/sec-fetch/JSON/64KiB stream cancellation and no-store', () => {
    for (const fragment of ["url.protocol!=='https:'", "req.headers.get('origin')!==url.origin", "sec-fetch-site", 'application/json', '64*1024', 'reader.cancel()', "'Cache-Control': 'private, no-store'"]) assert.ok(authSource.includes(fragment), fragment)
    assert.ok(authSource.includes('requireArea4Capability(prisma,ACTUACIONES_AREA,\'lectura\',req.nextUrl.pathname)'))
  })
  await check('production/environment and writable guards happen before auth/body', async () => {
    const before = capabilityCalls.length; const bodyBefore = bodyReads
    const response = await base.POST(request('POST', 'https://staging.example.invalid' + path, { ...own, 'x-io-acting-session': 'deny' }, '{"action":"guardar"}'))
    assert.equal(response.status, 403); assert.equal(capabilityCalls.length, before); assert.equal(bodyReads, bodyBefore)
    assert.ok(routeSource.indexOf('requireActuacionesRequest(req)') < routeSource.indexOf('boundedActuacionesJson(req)'))
  })
  await check('auth rejects acting headers and impersonation, and propagates unauthorized', async () => {
    await thrown(() => auth.requireActuacionesRequest(request('GET', 'https://staging.example.invalid' + path, { 'x-io-acting-session': 'x' })), 403)
    capabilityMode = 'impersonation'; await thrown(() => auth.requireActuacionesRequest(request('GET', 'https://staging.example.invalid' + path)), 403); capabilityMode = 'ok'
    capabilityMode = 'unauthorized'; await thrown(() => auth.requireActuacionesRequest(request('GET', 'https://staging.example.invalid' + path)), 401); capabilityMode = 'ok'
  })
  await check('POST enforces HTTPS, exact origin, same-origin and JSON before capability use', async () => {
    const before = capabilityCalls.length
    for (const patch of [{ url: 'http://staging.example.invalid' + path }, { headers: { ...own, origin: 'https://evil.invalid' } }, { headers: { ...own, 'sec-fetch-site': 'cross-site' } }, { headers: { ...own, 'content-type': 'text/plain' } }]) {
      const req = request('POST', patch.url || 'https://staging.example.invalid' + path, patch.headers || own, '{}'); await thrown(() => auth.requireActuacionesRequest(req), 403)
    }
    assert.equal(capabilityCalls.length, before)
  })
  await check('bounded JSON enforces declared and streamed 64KiB limits', async () => {
    await thrown(() => auth.boundedActuacionesJson(request('POST', 'https://staging.example.invalid' + path, { 'content-length': String(64 * 1024 + 1) }, '{}') as any), 413)
    const oversized = 'x'.repeat(64 * 1024); const response = await auth.boundedActuacionesJson(request('POST', 'https://staging.example.invalid' + path, {}, JSON.stringify(oversized)) as any).catch((e: any) => e)
    assert.equal(response.status, 413)
  })
  await check('POST rejects ambiguous action/query and rechecks C/X with concrete pathname', async () => {
    const before = mutationCalls
    await status(() => base.POST(request('POST', 'https://staging.example.invalid' + path + '?action=guardar', own, '{"action":"guardar"}')), 400, /ambiguo/)
    await status(() => base.POST(request('POST', 'https://staging.example.invalid' + path, own, '{"accion":"guardar"}')), 400, /ambiguo/)
    await auth.requireActuacionesRequest(request('POST', 'https://staging.example.invalid' + path, own, '{}'), 'albaran')
    capabilityMode = 'changed'; await status(() => base.POST(request('POST', 'https://staging.example.invalid' + path, own, '{"action":"albaran"}')), 403); capabilityMode = 'ok'
    assert.equal(mutationCalls, before); assert.ok(capabilityCalls.some(c => c.capability === 'confirmar' && c.pathname === path)); assert.ok(capabilityCalls.some(c => c.capability === 'exportar' && c.pathname === path))
  })
  await check('GET is read-only and export GET supports PDF/XLSX snapshots without writes', async () => {
    const reads = readCalls, mutations = mutationCalls
    const get = await base.GET(request('GET', 'https://staging.example.invalid' + path)); assert.equal(get.status, 200); assert.equal(readCalls, reads + 1); assert.equal(mutationCalls, mutations)
    for (const formato of ['pdf', 'xlsx']) { const response = await exportRoute.GET(request('GET', `https://staging.example.invalid${path}/albaranes/${delivery.id}/exportar?formato=${formato}`), { params: Promise.resolve({ id: delivery.id }) }); assert.equal(response.status, 200); assert.equal(response.headers.get('Cache-Control'), 'private, no-store'); assert.match(response.headers.get('Content-Disposition')!, new RegExp(`${delivery.numero}\\.${formato}`)); assert.equal(exportReads, formato === 'pdf' ? 1 : 2) }
    await status(() => exportRoute.GET(request('GET', `https://staging.example.invalid${path}/albaranes/${delivery.id}/exportar?formato=csv`), { params: Promise.resolve({ id: delivery.id }) }), 400)
  })
  await check('custom, Zod and unknown errors are sanitized with no internal leakage', async () => {
    const custom = new storeStub.ActuacionesError('safe', 409); assert.equal(auth.actuacionesErrorResponse(custom).status, 409)
    const zod = new (require('zod').ZodError)([]); const zr = auth.actuacionesErrorResponse(zod); assert.equal(zr.status, 400); assert.match(String((await zr.json()).error), /campos/)
    const unknown = auth.actuacionesErrorResponse(new Error('SQL secret personal provider')); assert.equal(unknown.status, 500); assert.equal((await unknown.json()).error, 'No se pudo completar la operación de Actuaciones.')
  })
  console.log(`PASSED ${passed} synthetic Draxton auth/API checks; mutationCalls=${mutationCalls}, bodyReads=${bodyReads}, exportReads=${exportReads}`)
}
run().catch(error => { console.error(error); process.exitCode = 1 })
