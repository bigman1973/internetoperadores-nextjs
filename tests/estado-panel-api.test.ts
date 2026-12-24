import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

/** Execute the real handler, replacing only native IO. No DB, cookies or network. */
function handler(options: { staging?: boolean; authorized?: boolean; fail?: boolean }) {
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
    if (path === '@/lib/estado-panel/access') return { panelStatusStagingEnabled: () => options.staging === true }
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

test('fuera de staging no autoriza ni lee ninguna fuente', async () => {
  const real = handler({ staging: false, authorized: true })
  assert.equal((await real.GET()).status, 404)
  assert.deepEqual(real.events, [])
})
test('denegación viva impide todo acceso a fuentes del monitor', async () => {
  const real = handler({ staging: true, authorized: false })
  assert.equal((await real.GET()).status, 403)
  assert.deepEqual(real.events, ['authorize'])
})
test('propietario autorizado consulta después de guardia y siempre sin caché', async () => {
  const real = handler({ staging: true, authorized: true })
  const response = await real.GET()
  assert.equal(response.status, 200)
  assert.equal(response.headers['Cache-Control'], 'private, no-store, max-age=0')
  assert.deepEqual(real.events, ['authorize', 'read'])
})
test('fallo de una lectura no revela conexión, contraseña ni traza', async () => {
  const real = handler({ staging: true, authorized: true, fail: true })
  const response = await real.GET()
  assert.equal(response.status, 503)
  assert.match(JSON.stringify(response.body), /No se ha podido comprobar/)
  assert.doesNotMatch(JSON.stringify(response.body), /postgres|private-secret|password|private-host/)
})
