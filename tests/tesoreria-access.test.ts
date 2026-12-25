import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { configuredArea4OwnerId, isArea4Owner } from '../lib/area4/policy'

function load(file: string, mocks: Record<string, unknown>) {
  const source = readFileSync(join(process.cwd(), file), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  const module = { exports: {} as any }
  vm.runInNewContext(code, { module, exports: module.exports, Buffer, require: (name: string) => { if (!(name in mocks)) throw new Error(`Import inesperado: ${name}`); return mocks[name] }, process: { env: {} } }, { filename: file })
  return module.exports
}
const json = (body: unknown, opts: any = {}) => ({ body, status: opts.status ?? 200, headers: opts.headers })
function accessHarness(session: unknown, principal: unknown) {
  let reads = 0
  const access = load('lib/tesoreria/access.ts', {
    'next-auth': { getServerSession: async () => session },
    'next/server': { NextResponse: { json } },
    '@/lib/auth': { authOptions: {} },
    '@/lib/prisma': { __esModule: true, default: { usuarioAdmin: { findUnique: async () => { reads++; return principal } } } },
    '@/lib/area4/policy': { isArea4Owner: (row: any) => isArea4Owner(row, { AREA4_OWNER_USER_ID: '7' }) },
  })
  return { access, reads: () => reads }
}
const user = (extra = {}) => ({ user: { id: '7', userType: 'admin', role: 'SUPER_ADMIN' }, ...extra })

test('política nativa falla cerrada sin propietario unívoco y exige Superadmin vivo', () => {
  const principal = { id: 7, activo: true, rol: 'SUPER_ADMIN' }
  for (const env of [{}, { IMPERSONATION_ALLOWED_ACTOR_IDS: '7,8' }, { AREA4_OWNER_USER_ID: 'inválido' }]) {
    assert.equal(configuredArea4OwnerId(env), null)
    assert.equal(isArea4Owner(principal, env), false)
  }
  assert.equal(isArea4Owner(principal, { IMPERSONATION_ALLOWED_ACTOR_IDS: '7' }), true)
  assert.equal(isArea4Owner({ ...principal, activo: false }, { AREA4_OWNER_USER_ID: '7' }), false)
  assert.equal(isArea4Owner({ ...principal, rol: 'CONTABILIDAD' }, { AREA4_OWNER_USER_ID: '7' }), false)
})

test('anónimo, cliente y Actuar como se deniegan antes de leer datos vivos o negocio', async () => {
  for (const session of [null, { user: { id: '7', userType: 'cliente' } }, user({ impersonation: { actorId: 7 } })]) {
    const h = accessHarness(session, { id: 7, activo: true, rol: 'SUPER_ADMIN' })
    assert.equal((await h.access.requireTreasuryAccess()).ok, false)
    assert.equal(h.reads(), 0)
  }
})

test('rol de token obsoleto, inactivo, Contabilidad, Gerente y otro Superadmin no abren Tesorería', async () => {
  for (const principal of [null, { id: 7, activo: false, rol: 'SUPER_ADMIN' }, { id: 7, activo: true, rol: 'CONTABILIDAD' }, { id: 7, activo: true, rol: 'GERENTE' }, { id: 8, activo: true, rol: 'SUPER_ADMIN' }]) {
    const h = accessHarness(user(), principal)
    assert.equal((await h.access.requireTreasuryAccess()).ok, false)
    assert.equal(h.reads(), 1)
  }
  const h = accessHarness(user(), { id: 7, activo: true, rol: 'SUPER_ADMIN' })
  assert.equal((await h.access.requireTreasuryAccess()).ok, true)
})

test('API denegada nunca carga dinero; error de consulta no publica totales vacíos ni SQL', async () => {
  let reads = 0
  const mocks: Record<string, any> = {
    '@/lib/tesoreria/access': { privateTreasuryJson: (body: unknown, status = 200) => json(body, { status, headers: { 'Cache-Control': 'private, no-store' } }), requireTreasuryAccess: async () => ({ ok: false, response: { status: 403 } }) },
    '@/lib/tesoreria/db': { readTreasurySnapshot: async () => { reads++; throw new Error('PRIVATE_SQL_DATABASE_VALUE') } },
  }
  let route = load('app/api/admin/finanzas/tesoreria/route.ts', mocks)
  assert.equal((await route.GET()).status, 403)
  assert.equal(reads, 0)
  mocks['@/lib/tesoreria/access'].requireTreasuryAccess = async () => ({ ok: true })
  route = load('app/api/admin/finanzas/tesoreria/route.ts', mocks)
  const response = await route.GET()
  assert.equal(response.status, 503)
  assert.equal(reads, 1)
  assert.equal(JSON.stringify(response).includes('PRIVATE_SQL_DATABASE_VALUE'), false)
  assert.match(response.body.error, /No se muestran totales incompletos/)
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(route[method], undefined)
})

test('API limita bytes UTF-8 sin recortar ni publicar totales parciales', async () => {
  const mocks = {
    '@/lib/tesoreria/access': { privateTreasuryJson: (body: unknown, status = 200) => json(body, { status, headers: { 'Cache-Control': 'private, no-store' } }), requireTreasuryAccess: async () => ({ ok: true }) },
    '@/lib/tesoreria/db': { readTreasurySnapshot: async () => ({ avisos: ['á'.repeat(3 * 1024 * 1024)] }) },
  }
  const tooLarge = await load('app/api/admin/finanzas/tesoreria/route.ts', mocks).GET()
  assert.equal(tooLarge.status, 503)
  assert.match(tooLarge.body.error, /No se muestran totales incompletos/)
  assert.equal('avisos' in tooLarge.body, false)
  mocks['@/lib/tesoreria/db'].readTreasurySnapshot = async () => ({ avisos: ['Prueba breve'] })
  const complete = await load('app/api/admin/finanzas/tesoreria/route.ts', mocks).GET()
  assert.equal(complete.status, 200)
  assert.equal(complete.body.avisos[0], 'Prueba breve')
  assert.equal(complete.headers['Cache-Control'], 'private, no-store')
})

test('lector es un snapshot READ ONLY y no invoca sincronizadores ni escritores', () => {
  const source = readFileSync('lib/tesoreria/db.ts', 'utf8')
  assert.match(source, /SET TRANSACTION READ ONLY/)
  assert.match(source, /TransactionIsolationLevel.RepeatableRead/)
  assert.match(source, /readBankInvoicingPopulation/)
  assert.match(source, /readPaidInvoiceCollectionEvidence/)
  assert.equal(/\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/.test(source), false)
  assert.equal(/(rebuild|refreshProjection|syncSharePoint|syncIsp)\s*\(/.test(source), false)
})
