import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { panelStatusStagingEnabled } from '../lib/estado-panel/access'

const allowedEnvironments: ReadonlyArray<Record<string, string | undefined>> = [
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', VERCEL_TARGET_ENV: 'custom-stage' },
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' },
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
]
const deniedEnvironments: ReadonlyArray<Record<string, string | undefined>> = [
  {},
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging' },
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'feature', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_ENV: 'development', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
  ...['preview', 'staging', 'development', 'custom-prod', ''].map(VERCEL_TARGET_ENV => ({
    VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV,
  })),
]

/** Execute the real handler, replacing only native IO. No DB, cookies or network. */
function handler(options: { env: Record<string, string | undefined>; authorized?: boolean; fail?: boolean }) {
  const events: string[] = []
  const source = readFileSync('app/api/admin/estado-panel/route.ts', 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
  const exports: Record<string, unknown> = {}
  const json = (body: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({ body, status: init?.status ?? 200, headers: init?.headers ?? {} })
  const require = (path: string) => {
    if (path === 'next/server') return { NextResponse: { json } }
    if (path === '@/lib/prisma') return { default: {} }
    if (path === '@/lib/area4/live-admin') return { requireArea4Owner: async () => {
      events.push('authorize')
      return options.authorized ? { ok: true } : { ok: false, response: json({ error: 'No tienes permiso' }, { status: 403 }) }
    } }
    if (path === '@/lib/estado-panel/access') return { panelStatusStagingEnabled: () => panelStatusStagingEnabled(options.env) }
    if (path === '@/lib/estado-panel/server') return { readPanelStatus: async () => {
      events.push('read')
      if (options.fail) throw new Error('postgres://private-secret:password@private-host/database')
      return { generatedAt: '2026-12-24T16:00:00Z', processes: [], alerts: [] }
    } }
    throw new Error(`Unexpected import: ${path}`)
  }
  vm.runInNewContext(code, { exports, require, Object }, { filename: 'estado-panel-route.cjs' })
  return { GET: exports.GET as () => Promise<{ body: unknown; status: number; headers: Record<string, string> }>, events }
}

test('fuera de staging preview o Production Main autorizada no autoriza ni lee ninguna fuente', async () => {
  for (const env of deniedEnvironments) {
    const real = handler({ env, authorized: true })
    assert.equal((await real.GET()).status, 404, JSON.stringify(env))
    assert.deepEqual(real.events, [])
  }
})
test('denegación viva impide todo acceso a fuentes del monitor en staging y Production', async () => {
  for (const env of allowedEnvironments) {
    const real = handler({ env, authorized: false })
    assert.equal((await real.GET()).status, 403, JSON.stringify(env))
    assert.deepEqual(real.events, ['authorize'])
  }
})
test('propietario autorizado consulta después de guardia y siempre sin caché en staging y Production', async () => {
  for (const env of allowedEnvironments) {
    const real = handler({ env, authorized: true })
    const response = await real.GET()
    assert.equal(response.status, 200, JSON.stringify(env))
    assert.equal(response.headers['Cache-Control'], 'private, no-store, max-age=0')
    assert.deepEqual(real.events, ['authorize', 'read'])
  }
})
test('fallo de una lectura no revela conexión, contraseña ni traza en staging y Production', async () => {
  for (const env of allowedEnvironments) {
    const real = handler({ env, authorized: true, fail: true })
    const response = await real.GET()
    assert.equal(response.status, 503, JSON.stringify(env))
    assert.equal(response.headers['Cache-Control'], 'private, no-store')
    assert.deepEqual(real.events, ['authorize', 'read'])
    assert.match(JSON.stringify(response.body), /No se ha podido comprobar/)
    assert.doesNotMatch(JSON.stringify(response.body), /postgres|private-secret|password|private-host/)
  }
})
