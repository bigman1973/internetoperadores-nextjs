import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { z } from 'zod'
import * as registry from '../lib/area4/section-registry'
import * as taxPermissions from '../lib/impuestos/auth-permisos'
import { m17Enabled } from '../lib/m17/environment'
import * as http from '../lib/m17/http'

// Contract/unit coverage only: synthetic identities, consent answers and DB.
// It does not claim deployed/live ACL, real sessions or database QA.
function load(file: string, dependencies: Record<string, unknown>, env: Record<string, string | undefined> = {}) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  const module = { exports: {} as any }
  vm.runInNewContext(code, { module, exports: module.exports, Buffer, URL, console, process: { env }, require: (name: string) => {
    if (!(name in dependencies)) throw new Error(`Dependencia sintética no declarada: ${name}`)
    return dependencies[name]
  } }, { filename: `${file}.synthetic-m17-test` })
  return module.exports
}
const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1', FINANCE_DEPLOYMENT_READ_ONLY: '1', DATABASE_URL: 'postgresql://io_staging_finanzas@synthetic.invalid/io_staging_finanzas', AREA4_OWNER_USER_ID: '9999' }
const area = 'admin.crm.diagnosticos'
const api = '/api/admin/crm/diagnosticos'
const json = (body: unknown, options: { status?: number; headers?: unknown } = {}) => ({ body, status: options.status ?? 200, headers: options.headers })
const principal = { id: 42, activo: true, rol: 'COMERCIAL', roles: [], permisosArea4Vivos: true }
const full = { lectura: true, escritura: true, confirmar: true }
type Options = {
  session?: unknown; active?: boolean; adopted?: boolean; enabled?: boolean; acting?: string; databaseFailure?: boolean
  consent?: string[]; grants?: Partial<Record<string, Partial<typeof full>>>; missingAudit?: boolean
}
function harness(options: Options = {}) {
  const calls: string[] = []
  let writes = 0
  const forbiddenWrite = () => { writes++; throw new Error('Escritura DB inesperada en prueba negativa') }
  const db = {
    usuarioAdmin: { findUnique: async () => { calls.push('synthetic-principal-read'); return { ...principal, activo: options.active !== false } }, create: forbiddenWrite, update: forbiddenWrite },
    permisoArea: { findUnique: async () => { throw new Error('M17 no puede usar fallback de área baseline') } },
    permisoUsuario: { findMany: async () => { throw new Error('M17 no puede usar fallback legacy') } },
    auditoriaPermisosArea4: options.missingAudit ? undefined : {},
    m17Diagnostico: { create: forbiddenWrite, update: forbiddenWrite, updateMany: forbiddenWrite },
    $transaction: forbiddenWrite, $executeRaw: forbiddenWrite,
  }
  const policy = load('lib/area4/policy.ts', { '../impuestos/auth-permisos': taxPermissions, './section-registry': registry }, env)
  const live = load('lib/area4/live-admin.ts', {
    'next/server': { NextResponse: { json } },
    'next-auth': { getServerSession: async () => { calls.push('synthetic-session'); return 'session' in options ? options.session : { user: { id: '42', userType: 'admin' } } } },
    '@/lib/auth': { authOptions: {} }, './policy': policy, './section-registry': registry,
    './surface-access': {
      readArea4SurfaceAccessUser: async () => { calls.push('synthetic-surface-user'); return { ...principal, permisosArea4Vivos: options.adopted !== false, grants: [{ codigo: area, ...full }] } },
      validateArea4NewSurfaceConsent: async (_db: unknown, _user: unknown, match: any, capability: string) => {
        assert.equal(match.section.areaCode, area)
        calls.push(`synthetic-consent:${capability}`)
        return (options.consent ?? ['lectura', 'escritura', 'confirmar']).includes(capability)
      },
    },
  }, env)
  const access = load('lib/m17/access.ts', {
    '@/lib/prisma': { __esModule: true, default: db },
    '@/lib/area4/live-admin': { requireArea4Capability: async (...args: unknown[]) => {
      calls.push(`capability:${args[2]}:${args[3]}`)
      return live.requireArea4Capability(...args)
    } },
    '@/lib/impersonation-context': { trustedImpersonationContextResolutionFromRequest: async () => ({ status: options.acting ?? 'absent' }) },
    '@/lib/permisos': { verificarPermisoServer: async (actorId: number, code: string) => { assert.equal(actorId, 42); calls.push(`existing:${code}`); return { ...full, ...options.grants?.[code] } } },
    './environment': { m17Enabled: () => options.enabled !== false && m17Enabled(env) },
    './http': http,
    './server': { assertM17Database: async () => { calls.push('synthetic-isolation-check'); if (options.databaseFailure) throw new http.M17Error(503, 'Aislamiento sintético no verificado') } },
  }, env)
  const route = load('app/api/admin/crm/diagnosticos/route.ts', {
    'next/server': { NextResponse: { json } }, zod: { z },
    '@/lib/m17/environment': { m17Enabled: () => options.enabled !== false && m17Enabled(env) },
    '@/lib/m17/http': http, '@/lib/m17/access': access,
    '@/lib/m17/workspace': { reviseM17: async () => { calls.push('workspace-write'); return forbiddenWrite() } },
  }, env)
  return { access, route, calls, writes: () => writes }
}
const status = (expected: number) => (error: unknown) => error instanceof http.M17Error && error.status === expected
const revision = { id: '00000000-0000-4000-8000-000000000042', version: 1, draft: 'Borrador íntegro exclusivamente sintético.', status: 'BORRADOR', action: 'editar' }
const patchRequest = (value: unknown = revision) => new Request(`https://staging.internetoperadores.com${api}`, { method: 'PATCH', headers: { 'content-type': 'application/json', origin: 'https://staging.internetoperadores.com', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(value) })

test('guard Area4 real + acceso real: anónimo, cliente, principal inactivo y sin adopción no entran', async () => {
  for (const options of [{ session: null }, { session: { user: { id: '42', userType: 'cliente' } } }, { active: false }, { adopted: false }, { missingAudit: true }, { consent: [] }]) {
    const h = harness(options)
    await assert.rejects(h.access.requireM17Access(true), status('session' in options || 'active' in options ? 401 : 403))
    assert.equal(h.calls.includes('synthetic-isolation-check'), false)
    assert.equal(h.calls.some(call => call.startsWith('existing:')), false)
    assert.equal(h.writes(), 0)
  }
})

test('acceso real: gate apagado, acting y error de aislamiento fallan cerrados antes de permisos existentes', async () => {
  for (const [options, expected] of [
    [{ enabled: false }, 404], [{ session: { user: { id: '42', userType: 'admin' }, impersonation: { synthetic: true } } }, 403],
    [{ acting: 'valid' }, 403], [{ acting: 'invalid' }, 403], [{ databaseFailure: true }, 503],
  ] as const) {
    const h = harness(options)
    await assert.rejects(h.access.requireM17Access(true), status(expected))
    assert.equal(h.calls.some(call => call.startsWith('existing:')), false)
    assert.equal(h.writes(), 0)
  }
})

test('acceso real: V/E/C se repiten por superficie nueva; consentimiento V nunca implica E/C', async () => {
  const h = harness({ consent: ['lectura'] })
  const result = await h.access.requireM17Access()
  assert.equal(result.actorId, 42)
  assert.equal(result.canWrite, false)
  assert.equal(result.canReview, false)
  assert.deepEqual(h.calls.filter(call => call.startsWith('capability:')), [
    `capability:lectura:${api}`, `capability:escritura:${api}`, `capability:confirmar:${api}`,
  ])
  await assert.rejects(h.access.requireM17Access(true), status(403))
  const editOnly = harness({ consent: ['lectura', 'escritura'] })
  assert.equal((await editOnly.access.requireM17Access(true)).canReview, false)
  await assert.rejects(editOnly.access.requireM17Access(true, true), status(403))
  assert.equal(h.writes() + editOnly.writes(), 0)
})

test('acceso real: mantiene lectura/escritura existentes de Diagnósticos, CRM y Contactos', async () => {
  for (const code of [area, 'admin.crm', 'admin.crm.contactos']) {
    const noRead = harness({ grants: { [code]: { lectura: false } } })
    await assert.rejects(noRead.access.requireM17Access(), status(403))
    const noWrite = harness({ grants: { [code]: { escritura: false } } })
    await assert.rejects(noWrite.access.requireM17Access(true), status(403))
    assert.equal(noRead.writes() + noWrite.writes(), 0)
  }
  const noConfirm = harness({ grants: { [area]: { confirmar: false } } })
  await assert.rejects(noConfirm.access.requireM17Access(true, true), status(403))
})

test('contrato sintético: deployment READ_ONLY=1 no quita E/C M17 si todos los gates aislados y consentimientos pasan', async () => {
  const h = harness()
  const result = await h.access.requireM17Access(true, true)
  assert.equal(result.canWrite, true)
  assert.equal(result.canReview, true)
  assert.equal(h.writes(), 0) // Access alone is never a business write.
})

test('PATCH real sin usuario o scope V/E rechaza antes de leer cuerpo y no escribe DB', async () => {
  for (const [options, expected] of [[{ session: null }, 401], [{ consent: [] }, 403], [{ consent: ['lectura'] }, 403], [{ adopted: false }, 403]] as const) {
    const h = harness(options as Options)
    let bodyReads = 0
    const req = { headers: new Headers(), url: `https://staging.internetoperadores.com${api}`, get body() { bodyReads++; throw new Error('No leer cuerpo sin acceso') } }
    const response = await h.route.PATCH(req)
    assert.equal(response.status, expected)
    assert.equal(bodyReads, 0)
    assert.equal(h.calls.includes('workspace-write'), false)
    assert.equal(h.writes(), 0)
  }
})

test('PATCH real revisar sin C, sin permiso CRM y con origen ajeno nunca llama al escritor', async () => {
  for (const [options, req] of [
    [{ consent: ['lectura', 'escritura'] }, patchRequest({ ...revision, action: 'revisar', status: 'REVISADO' })],
    [{ grants: { 'admin.crm': { escritura: false } } }, patchRequest()],
    [{}, new Request(`https://staging.internetoperadores.com${api}`, { method: 'PATCH', headers: { 'content-type': 'application/json', origin: 'https://evil.invalid' }, body: JSON.stringify(revision) })],
  ] as const) {
    const h = harness(options as Options)
    assert.equal((await h.route.PATCH(req)).status, 403)
    assert.equal(h.calls.includes('workspace-write'), false)
    assert.equal(h.writes(), 0)
  }
})
