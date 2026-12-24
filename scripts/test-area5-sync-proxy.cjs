'use strict'
// Ejecuta el bloque financiero REAL aislado. Sin red, sesiones, Graph ni SQL.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const sourcePath = process.env.AREA5_PROXY_SOURCE || path.join(__dirname, '..', 'proxy.js')
const source = fs.readFileSync(sourcePath, 'utf8')
const ast = ts.createSourceFile('proxy.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
let block
function visit(node) {
  if (ts.isIfStatement(node) && node.expression.getText(ast).startsWith("process.env.FINANCE_EXTERNAL_ACTIONS_DISABLED === '1'")) block = node.getText(ast)
  ts.forEachChild(node, visit)
}
visit(ast)
assert.ok(block, 'Bloque real FINANCE_EXTERNAL_ACTIONS presente')
function run(route, method = 'GET', overrides = {}) {
  const pathname = route.split('?')[0]
  const env = { FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', ...overrides }
  const runner = `(function(){ ${block}; return { status: 200, codigo: 'CONTINUE_OTHER_GUARDS' }; })()`
  return vm.runInNewContext(runner, {
    process: { env }, path: pathname, request: { method },
    isNextAuthOrLoginPath: p => p.startsWith('/api/auth/'),
    isAuthorizedP2Path: p => p === '/api/fixture/p2/sync',
    isOutboundMailOrCommunicationPath: p => /\/(?:comunicaciones|correo)\//.test(p),
    m365LegacyMailRouteFromPath: p => p === '/api/comunicaciones/sync',
    m365LegacyPendingBody: () => ({ codigo: 'M365_PENDING' }),
    NextResponse: { json: (body, options) => ({ ...body, status: options.status }) },
    blockedBoundary: (_message, codigo) => ({ status: 403, codigo }),
  })
}
let passing = 0
function test(name, fn) { fn(); passing++; console.log(`PASS ${name}`) }
for (const method of ['GET', 'POST']) {
  test(`Solo ruta exacta ${method} continúa hacia guardas de identidad/ACL`, () => {
    assert.equal(run('/api/admin/nominas/sync', method).status, 200)
    assert.equal(run('/api/admin/nominas/sync?anio=2026', method).status, 200)
  })
}
for (const method of ['HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE', 'get']) {
  test(`La excepción no admite ${method}`, () => assert.equal(run('/api/admin/nominas/sync', method).codigo, 'FINANCE_EXTERNAL_ACTIONS_DISABLED'))
}
for (const route of [
  '/api/admin/nominas/sync/', '/api/admin/nominas/sync/documento', '/api/admin/nominas/synchronize',
  '/api/admin/nominas/sync-otro', '/api/admin/NOMINAS/sync', '/api/admin/nominas/SYNC',
  '/api/admin/nominas/sincronizar', '/api/admin/otra/sync', '/api/admin/rentabilidad/sync',
  '/api/cron/nominas', '/api/cron/asistente-informe', '/api/comunicaciones/sync',
]) {
  test(`Sigue bloqueada ${route}`, () => assert.equal(run(route).codigo, 'FINANCE_EXTERNAL_ACTIONS_DISABLED'))
}
test('La respuesta pendiente M365 de POST se conserva', () => assert.equal(run('/api/comunicaciones/sync', 'POST').codigo, 'M365_PENDING'))
test('Una ruta local sin efectos sigue intacta', () => assert.equal(run('/api/admin/empleados').status, 200))
test('Las excepciones P2 existentes siguen intactas', () => assert.equal(run('/api/fixture/p2/sync').status, 200))
test('NextAuth no entra en el bloqueo financiero', () => assert.equal(run('/api/auth/sync').status, 200))
test('Flag externo desactivado conserva comportamiento anterior', () => assert.equal(run('/api/admin/otra/sync', 'POST', { FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' }).status, 200))
test('Cron asistente conserva su excepción exacta productiva', () => assert.equal(run('/api/cron/asistente-informe', 'GET', {
  ASSISTANT_CRON_ENABLED: 'true', ASSISTANT_MODE: 'extractivo', NODE_ENV: 'production', VERCEL_ENV: 'production',
}).status, 200))
test('Rentabilidad conserva su excepción aislada ya existente', () => assert.equal(run('/api/admin/rentabilidad/sync', 'POST', {
  FINANCE_STAGING_SANDBOX: '1', RENTABILIDAD_ENABLED: '1', RENTABILIDAD_STAGING_ONLY: '1', VERCEL_ENV: 'preview',
}).status, 200))
console.log(`${passing}/${passing} PASS; bloque proxy real aislado. No acredita autenticación HTTP ni acceso OneDrive.`)
