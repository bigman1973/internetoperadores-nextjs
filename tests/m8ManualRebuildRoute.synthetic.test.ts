import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { NextRequest } from 'next/server'
import * as guards from '../lib/finanzas/sync-jobs/api-guards'
import * as contract from '../lib/finanzas/conciliar-contract'
import * as rebuild from '../lib/finanzas/conciliar-rebuild-contract'
import { impersonationRouteDecision } from '../lib/impersonation-policy'

const requireHere = createRequire(import.meta.url)
const file = new URL('../app/api/admin/finanzas/conciliar/route.ts', import.meta.url)
const KEY = '11111111-1111-4111-8111-111111111111'
const reply = { action: 'reconstruir_bandeja', operationId: KEY, rows: 14, emitted: 132, rebuiltAt: '2026-12-31T09:00:00.000Z', projectionVersion: '237', confirmed: 0, idempotent: false }
class RuntimeError extends Error { readonly code = 'FINANCE_CONCILIAR_RUNTIME_DISABLED'; readonly status = 404 }
class RecoveryError extends Error { readonly code = 'FIXTURE'; readonly status = 409 }
function fixture(options: { unauthenticated?: boolean; forbidden?: boolean; runtimeOff?: boolean; serviceFails?: boolean } = {}) {
  const events: string[] = []
  const exported = { exports: {} as any }
  const privateJson = (body: unknown, status = 200) => Response.json(body, { status, headers: guards.PRIVATE_NO_STORE })
  const denied = new Proxy({}, { get() { throw new Error('FORBIDDEN_FINANCIAL_DEPENDENCY') } })
  const deps: Record<string, unknown> = {
    'next/server': { NextRequest },
    'next-auth': { getServerSession: async () => { events.push('session'); return options.unauthenticated ? null : { user: { id: '7' } } } },
    '@/lib/auth': { authOptions: {} },
    '@/lib/finanzas/conciliar-runtime': { ConciliarRuntimeError: RuntimeError, assertConciliarRuntime: async () => { events.push('runtime'); if (options.runtimeOff) throw new RuntimeError('Entorno cerrado.') } },
    '@/lib/finanzas/reconciliation-auth': { privateJson, requireB4FinanceAccess: async (mode: string, session: unknown) => { events.push(`access:${mode}`); return !session ? { response: privateJson({ codigo: 'UNAUTHENTICATED' }, 401) } : options.forbidden ? { response: privateJson({ codigo: 'FORBIDDEN' }, 403) } : { actor: { id: 7 } } } },
    '@/lib/finanzas/sync-jobs/api-guards': guards,
    '@/lib/finanzas/conciliar-contract': contract,
    '@/lib/finanzas/conciliar-errors': { conciliarDbErrorResponse: () => ({ status: 500, body: { codigo: 'CONCILIAR_LECTURA_FALLIDA' } }) },
    '@/lib/finanzas/conciliar-projection-read': { readConciliarProjection: async () => { events.push('get-projection'); return { rows: [], updatedAt: '2026-12-31T09:00:00.000Z' } } },
    '@/lib/finanzas/conciliar-cuadre': { guardaCuadreConciliar: () => { throw new Error('REBUILD_MUST_NOT_CONFIRM_OR_REQUIRE_BALANCE') } },
    '@/lib/finanzas/conciliar-stream': denied,
    '@/lib/finanzas/conciliar-rebuild-contract': rebuild,
    '@/lib/finanzas/conciliar-manual-rebuild': { runConciliarManualRebuild: async (actorId: number, raw: unknown) => { events.push('manual-rebuild'); assert.equal(actorId, 7); assert.equal(rebuild.parseConciliarRebuildCommand(raw).idempotencyKey, KEY); if (options.serviceFails) throw new Error('private-service-failure'); return reply }, conciliarManualRebuildErrorResponse: () => ({ status: 503, body: { error: 'No se pudo comprobar la reconstrucción.', codigo: 'CONCILIAR_RESULTADO_INCIERTO' } }) },
    '@/lib/finanzas/conciliar-recovery': { ConciliarRecoveryError: RecoveryError },
    '@/lib/finanzas/conciliar-actions': { conciliarActionErrorResponse: () => ({ status: 500, body: { codigo: 'CONCILIAR_ACCION_FALLIDA' } }) },
  }
  runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    module: exported, exports: exported.exports, Date, Response, console, process: { env: {} },
    require(name: string) { if (name in deps) return deps[name]; if (name.startsWith('node:')) return requireHere(name); throw new Error(`Unexpected import ${name}`) },
  }, { filename: file.pathname })
  return { route: exported.exports, events }
}
function request(body: unknown = { action: 'reconstruir_bandeja', idempotencyKey: KEY }, headers: Record<string, string> = {}) {
  return new NextRequest('https://staging.internetoperadores.com/api/admin/finanzas/conciliar', { method: 'POST', headers: { origin: 'https://staging.internetoperadores.com', 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
}
test('POST manual usa guardas nativas y devuelve recibo privado sin confirmar ni exigir cuadre', async () => {
  const f = fixture(); const response = await f.route.POST(request())
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(rebuild.parseConciliarRebuildResponse(await response.json()).confirmed, 0)
  assert.deepEqual(f.events, ['runtime', 'session', 'access:escritura', 'manual-rebuild'])
})
for (const origin of ['', 'https://otro.invalid']) test(`origen ${origin || 'ausente'} bloquea antes de sesión y servicio`, async () => {
  const f = fixture(); assert.equal((await f.route.POST(request(undefined, { origin }))).status, 403)
  assert.deepEqual(f.events, ['runtime'])
})
for (const [options, status] of [[{ unauthenticated: true }, 401], [{ forbidden: true }, 403], [{ runtimeOff: true }, 404]] as const) test(`guardas reales del handler retienen estado ${status}`, async () => {
  const f = fixture(options); assert.equal((await f.route.POST(request())).status, status); assert(!f.events.includes('manual-rebuild'))
})
for (const extra of [{ actorId: 3 }, { movimientoId: 'synthetic' }, { importe: 100 }, { items: [] }, { fuente: 'ISP' }, { confirmacion: true }, { responseView: {} }]) test(`selector extra ${Object.keys(extra)[0]} rechazado`, async () => {
  const f = fixture(); const response = await f.route.POST(request({ action: 'reconstruir_bandeja', idempotencyKey: KEY, ...extra }))
  assert.equal(response.status, 400); assert(!f.events.includes('manual-rebuild'))
})
for (const [body, headers, status] of [['{', {}, 400], ['x'.repeat(17000), {}, 413], [{ action: 'reconstruir_bandeja', idempotencyKey: KEY }, { 'content-type': 'text/plain' }, 415], [{ action: 'reconstruir_bandeja', idempotencyKey: 'invalid' }, {}, 400]] as const) test(`HTTP inválido conserva ${status}`, async () => {
  const f = fixture(); assert.equal((await f.route.POST(request(body, headers))).status, status); assert(!f.events.includes('manual-rebuild'))
})
test('fallo de servicio no se expone como verde ni revela detalles internos', async () => {
  const f = fixture({ serviceFails: true }); const response = await f.route.POST(request())
  assert.equal(response.status, 503); assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const body = await response.json(); assert.equal(body.codigo, 'CONCILIAR_RESULTADO_INCIERTO'); assert(!JSON.stringify(body).includes('private-service-failure'))
})
test('GET permanece lectura sin reconstrucción', async () => {
  const f = fixture(); const response = await f.route.GET(new NextRequest('https://staging.internetoperadores.com/api/admin/finanzas/conciliar?tab=COBROS&limit=25&offset=0'))
  assert.equal(response.status, 200); assert(!f.events.includes('manual-rebuild'))
})
for (const method of ['PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) test(`${method} sigue 405`, async () => { assert.equal((await fixture().route[method]()).status, 405) })
test('sesión actuada permite sólo nueva acción exacta, conserva B4 escritura y niega subrutas/rebuild/cron', () => {
  const path = '/api/admin/finanzas/conciliar'
  const decision = impersonationRouteDecision(path, 'POST', new URLSearchParams(), 7, 'reconstruir_bandeja')
  assert.equal(decision.allowed, true); assert.equal(decision.permission?.required, 'escritura'); assert.deepEqual(decision.permission?.areas, ['admin.finanzas.conciliacion'])
  for (const [target, action] of [[path, 'rebuild'], [path + '/rebuild', 'reconstruir_bandeja'], [path + '/otra', 'reconstruir_bandeja'], ['/api/cron/finance-sync-worker', 'reconstruir_bandeja']]) assert.equal(impersonationRouteDecision(target, 'POST', new URLSearchParams(), 7, action).allowed, false)
})
