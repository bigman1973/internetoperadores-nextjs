'use strict';
// Synthetic VM tests of the actual route and closed module. NOT live auth/DB/ISP certification.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const repo = '/home/ubuntu/rentabilidad-20261124/repo';
const tree = 'a32fe967cab934b757443626f7e630e04c81c6b4';
const ts = require(path.join(repo, 'node_modules/typescript/lib/typescript.js'));
const routeSource = fs.readFileSync(path.join(root, 'lib/finanzas/isp-production-diagnostic-http.ts'), 'utf8');
const canonicalSource = fs.readFileSync(path.join(root, 'app/api/admin/finanzas/facturas-emitidas/route.ts'), 'utf8');
const coreSource = fs.readFileSync(path.join(root, 'lib/finanzas/isp-production-diagnostic.ts'), 'utf8');
const native = p => execFileSync('git', ['show', `${tree}:${p}`], { cwd: repo, encoding: 'utf8' });
const envSource = native('lib/finanzas/finance-environment.ts');
const runtimeSource = native('lib/finanzas/finance-runtime-safety.ts');
const proxySource = native('proxy.js');
const cases = [];
const test = (name, fn) => cases.push([name, fn]);
const SECRET_KEYS = ['ISPGESTION_ADVANCED_USER', 'ISPGESTION_ADVANCED_PASSWORD', 'ISPGESTION_CF_ACCESS_CLIENT_ID', 'ISPGESTION_CF_ACCESS_CLIENT_SECRET'];
const fixtureEnv = () => ({ VERCEL_ENV: 'production', FINANCE_MODEL_PRODUCTION_ENABLED: '1', FINANCE_AUTOMATIC_LINKS_DISABLED: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', FINANCE_DEPLOYMENT_READ_ONLY: '1', IO_PRODUCTION_READ_ONLY: '1', DATABASE_URL: 'postgresql://postgres:synthetic-only@yamanote.proxy.rlwy.net:34880/railway', ...Object.fromEntries(SECRET_KEYS.map(k => [k, 'synthetic-only'])) });
class NextResponse extends Response {
  static json(value, init = {}) { return new NextResponse(JSON.stringify(value), { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } }); }
}
function load(source, imports, globals = {}) {
  const compiled = ts.transpileModule(source, { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } });
  assert.equal((compiled.diagnostics || []).filter(x => x.category === ts.DiagnosticCategory.Error).length, 0);
  const module = { exports: {} };
  vm.runInNewContext(compiled.outputText, { module, exports: module.exports, require: name => {
    if (!Object.hasOwn(imports, name)) throw new Error('Unreviewed import: ' + name);
    return imports[name];
  }, URL, Headers, Response, Buffer, AbortController, TextDecoder, console: { log() { throw new Error('LOG_FORBIDDEN'); }, error() { throw new Error('LOG_FORBIDDEN'); }, warn() { throw new Error('LOG_FORBIDDEN'); } }, ...globals });
  return module.exports;
}
function harness(o = {}) {
  const events = []; const calls = [];
  const env = { ...fixtureEnv(), ...o.env };
  const session = Object.hasOwn(o, 'session') ? o.session : { user: { id: '3', userType: 'admin', role: 'VISOR' } };
  const tx = {
    $executeRawUnsafe: async sql => { assert.equal(sql, 'SET TRANSACTION READ ONLY'); assert.equal(events.at(-1), 'transaction'); events.push('read-only'); return 0; },
    $queryRaw: async strings => {
      assert.ok(events.includes('read-only'));
      assert.match(strings.join(''), /SELECT current_database\(\) AS db, current_user AS usuario/);
      events.push('native-identity');
      if (o.dbFailure) throw new Error('synthetic-secret-do-not-leak');
      return [{ db: o.database || 'railway', usuario: o.databaseUser || 'postgres' }];
    },
    usuarioAdmin: { findUnique: async query => {
      assert.ok(events.includes('native-identity'));
      assert.equal(JSON.stringify(query), JSON.stringify({ where: { id: Number(session.user.id) }, select: { id: true, activo: true, rol: true } }));
      events.push('live-admin');
      return o.noAdmin ? null : { id: o.liveId || Number(session.user.id), activo: o.active !== false, rol: o.role || 'SUPER_ADMIN' };
    } },
  };
  const prisma = { $transaction: async (callback, options) => {
    assert.equal(JSON.stringify(options), JSON.stringify({ isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 5000 }));
    events.push('transaction'); const value = await callback(tx); events.push('read-only-commit'); return value;
  } };
  const globals = { process: { env }, setTimeout: o.fastTimeout ? (fn) => setTimeout(fn, 2) : setTimeout, clearTimeout,
    fetch: async (url, options) => {
      assert.equal(events.at(-1), 'read-only-commit');
      assert.equal(url, 'https://isp.internetpanel.net/api/clientes?mostrar=1&pagina=1&orden=id');
      assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error'); assert.equal(options.cache, 'no-store'); assert.equal(options.credentials, 'omit');
      assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from('synthetic-only:synthetic-only').toString('base64'));
      assert.equal(options.headers['CF-Access-Client-Id'], 'synthetic-only'); assert.equal(options.headers['CF-Access-Client-Secret'], 'synthetic-only');
      calls.push({ method: options.method, url });
      if (o.http) return o.http(url, options);
      return new Response(o.body === undefined ? '[{}]' : o.body, { status: o.status || 200, headers: { 'Content-Type': o.contentType || 'application/json', ...o.responseHeaders } });
    },
  };
  const environment = load(envSource, {}, globals);
  const runtime = load(runtimeSource, { '@/lib/prisma': { prisma }, '@/lib/finanzas/finance-environment': environment, '@/lib/finanzas/staging-safety': { assertFinanceStagingIsolated() { throw new Error('STAGING_FORBIDDEN'); } } }, globals);
  const core = load(coreSource, { 'server-only': {} }, globals);
  const route = load(routeSource, {
    'next/server': { NextResponse },
    'next-auth': { getServerSession: async () => { events.push('session'); if (o.authThrows) throw new Error('synthetic-secret'); return session; } },
    '@/lib/auth': { authOptions: {} },
    '@/lib/prisma': { __esModule: true, default: prisma },
    '@/lib/finanzas/finance-environment': environment,
    '@/lib/finanzas/finance-runtime-safety': runtime,
    '@/lib/finanzas/isp-production-diagnostic': core,
  }, globals);
  route.GET = route.handleIspProductionDiagnostic;
  const request = (suffix = '?diagnostico=isp', headers = {}, method = 'GET') => new Request('https://production.invalid/api/admin/finanzas/facturas-emitidas' + suffix, { method, headers });
  return { route, request, calls, events };
}
async function check(h, expectedStatus, expectedState = 'no conecta', expectedHttp = null, req = h.request()) {
  const response = await h.route.GET(req);
  assert.equal(response.status, expectedStatus);
  assert.equal(await response.text(), JSON.stringify({ estado: expectedState, codigoHttp: expectedHttp }));
  assert.match(response.headers.get('cache-control'), /no-store/);
  return response;
}
test('GET autorizado, JWT VISOR obsoleto y SUPER_ADMIN vivo: una petición exacta; readonly y external-disabled no habilitan escrituras', async () => {
  const h = harness(); await check(h, 200, 'conecta', 200); assert.equal(h.calls.length, 1);
  assert.equal(h.events.join(','), 'session,transaction,read-only,native-identity,live-admin,read-only-commit');
});
for (const [name, session, status] of [
  ['sin sesión', null, 401], ['cliente', { user: { id: '3', userType: 'cliente', role: 'SUPER_ADMIN' } }, 401],
  ['id inválido', { user: { id: 'abc', userType: 'admin' } }, 401],
  ['sesión actuando', { user: { id: '3', userType: 'admin' }, impersonation: {} }, 403],
  ['sobre original', { user: { id: '3', userType: 'admin' }, original: {} }, 403],
  ['usuario actuando', { user: { id: '3', userType: 'admin', acting: true } }, 403],
]) test(name + ': cero GET', async () => { const h = harness({ session }); await check(h, status, 'no conecta', null, h.request('?secreto=no')); assert.equal(h.calls.length, 0); assert.equal(h.events.join(','), 'session'); });
for (const role of ['GERENTE', 'CONTABILIDAD', 'VISOR', 'ADMIN']) test('JWT SUPER_ADMIN pero rol vivo ' + role + ': denegado', async () => {
  const h = harness({ role, session: { user: { id: '3', userType: 'admin', role: 'SUPER_ADMIN', roles: ['SUPER_ADMIN'] } } }); await check(h, 403); assert.equal(h.calls.length, 0);
});
for (const options of [{ active: false }, { noAdmin: true }, { liveId: 9 }]) test('fila viva no habilitada ' + JSON.stringify(options), async () => { const h = harness(options); await check(h, 403); assert.equal(h.calls.length, 0); });
for (const header of ['x-io-acting-session', 'x-io-impersonation-context', 'x-io-actor-id', 'x-io-target-id', 'x-io-admin-id', 'x-io-effective-role', 'x-io-user-id', 'next-action', 'x-impersonation', 'x-acting-as']) test('cabecera denegada ' + header, async () => {
  const h = harness(); await check(h, 403, 'no conecta', null, h.request('?diagnostico=isp', { [header]: 'synthetic' })); assert.equal(h.calls.length, 0); assert.equal(h.events.join(','), 'session');
});
test('HEAD explícito y HEAD recibido por GET nunca ejecutan ISP', async () => { const h = harness(); const response = await h.route.HEAD(); assert.equal(response.status, 405); assert.equal(await response.text(), ''); await check(h, 405, 'no conecta', null, h.request('?diagnostico=isp', {}, 'HEAD')); assert.equal(h.calls.length, 0); });
for (const query of ['?diagnostico=isp&x=1', '?diagnostico=', '?diagnostico=isp&url=https://evil.invalid', '?diagnostico=isp&ISPGESTION_ADVANCED_USER=synthetic', '?diagnostico=isp&diagnostico=isp', '?diagnostico=ISP', '?', '?diagnostico=isp&FINANCE_MODEL_PRODUCTION_ENABLED=1']) test('parámetros rechazados ' + query, async () => {
  const h = harness(); await check(h, 403, 'no conecta', null, h.request(query)); assert.equal(h.calls.length, 0);
});
for (const headers of [{ 'next-router-prefetch': '1' }, { purpose: 'prefetch' }, { 'sec-purpose': 'prefetch;prerender' }]) test('prefetch cero GET ' + JSON.stringify(headers), async () => { const h = harness(); await check(h, 403, 'no conecta', null, h.request('?diagnostico=isp', headers)); assert.equal(h.calls.length, 0); });
for (const env of [{ VERCEL_ENV: 'preview' }, { FINANCE_STAGING_SANDBOX: '1' }, { FINANCE_MODEL_PRODUCTION_ENABLED: '0' }, { FINANCE_AUTOMATIC_LINKS_DISABLED: '0' }, { DATABASE_URL: 'postgresql://postgres:synthetic@other.invalid/railway' }]) test('entorno no aprobado ' + Object.keys(env), async () => { const h = harness({ env }); await check(h, 200); assert.equal(h.calls.length, 0); assert.equal(h.events.join(','), 'session'); });
for (const key of SECRET_KEYS) for (const value of ['', 'invalid\nvalue']) test('secreto sintético ausente/inválido ' + key + ':' + value.length, async () => { const h = harness({ env: { [key]: value } }); await check(h, 200); assert.equal(h.calls.length, 0); });
for (const options of [{ database: 'other' }, { databaseUser: 'other' }, { dbFailure: true }, { authThrows: true }]) test('fallo nativo no filtra datos ' + JSON.stringify(options), async () => { const h = harness(options); await check(h, 200); assert.equal(h.calls.length, 0); });
for (const status of [401, 403, 302, 500]) test('HTTP ' + status + ' no conecta sin cuerpo externo', async () => { const h = harness({ status, body: 'synthetic-sensitive' }); await check(h, 200, 'no conecta', status); assert.equal(h.calls.length, 1); });
for (const [name, options] of [
  ['JSON malformado', { body: '{bad' }], ['tipo no JSON', { contentType: 'text/html' }], ['dos registros', { body: '[{},{}]' }],
  ['objeto inesperado', { body: '{}' }], ['error remoto', { body: '{"error":"synthetic-sensitive","data":[{}]}' }],
  ['success false', { body: '{"success":false,"data":[{}]}' }], ['ok false', { body: '{"ok":false,"data":[{}]}' }],
  ['100KB excedidos stream', { body: '["' + 'x'.repeat(100001) + '"]' }], ['100KB content-length', { responseHeaders: { 'Content-Length': '100001' } }],
]) test(name + ': no conecta, una petición', async () => { const h = harness(options); await check(h, 200, 'no conecta', 200); assert.equal(h.calls.length, 1); });
for (const body of ['[]', '{"data":[{}]}', '{"datos":[{}]}', '{"clientes":[{}]}', '{"resultados":[{}]}']) test('JSON <=1 registro ' + body, async () => { const h = harness({ body }); await check(h, 200, 'conecta', 200); assert.equal(h.calls.length, 1); });
test('redirect error es fallo de transporte sin seguir destino', async () => { const h = harness({ http: async () => { throw new TypeError('redirect synthetic-secret'); } }); await check(h, 200); assert.equal(h.calls.length, 1); });
test('timeout 15s configurado: fallo minimizado incluso fetch que no respeta abort', async () => { const h = harness({ fastTimeout: true, http: () => new Promise(() => {}) }); await check(h, 200); assert.equal(h.calls.length, 1); });
test('timeout durante lectura del cuerpo conserva HTTP 200', async () => { const h = harness({ fastTimeout: true, http: async () => new Response(new ReadableStream({ start() {} }), { headers: { 'Content-Type': 'application/json' } }) }); await check(h, 200, 'no conecta', 200); assert.equal(h.calls.length, 1); });
test('single-flight sólo local, sin caché posterior; ambos usuarios se autorizan vivos', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const h = harness({ http: async () => { await gate; return new Response('[{}]', { headers: { 'Content-Type': 'application/json' } }); } });
  const one = h.route.GET(h.request()); const two = h.route.GET(h.request());
  await new Promise(resolve => setTimeout(resolve, 10)); assert.equal(h.calls.length, 1); release();
  for (const response of await Promise.all([one, two])) assert.equal(await response.text(), '{"estado":"conecta","codigoHttp":200}');
  assert.equal(h.events.filter(x => x === 'live-admin').length, 2);
  await check(h, 200, 'conecta', 200); assert.equal(h.calls.length, 2);
});
test('canonical query mantiene el GET original, informe y writers sin bypass', () => {
  const original = native('app/api/admin/finanzas/facturas-emitidas/route.ts');
  assert.equal(canonicalSource, "import { handleIspProductionDiagnostic } from '@/lib/finanzas/isp-production-diagnostic-http';\n" + original.replace('export async function GET(req: NextRequest) {\n', "export async function GET(req: NextRequest) {\n  if (new URL(req.url).searchParams.has('diagnostico')) return handleIspProductionDiagnostic(req);\n"));
  assert.match(routeSource, /url\.pathname !== '\/api\/admin\/finanzas\/facturas-emitidas'/);
  assert.match(routeSource, /searchParams\.keys\(\)/);
});
test('sin build GET ni cambios adicionales package', () => {
  const original = native('package.json'); const prepared = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
  assert.equal(prepared, original.replace('node scripts/check-isp-production-connection.cjs --if-production && ', ''));
  assert.equal(JSON.parse(prepared).scripts.build, 'prisma generate && pnpm test:area4:inventory && next build');
});
test('fuentes cerradas: sin logging, importador, DB writer, URL variable ni retry', () => {
  assert.doesNotMatch(coreSource, /console\.|writeFile|prisma|dotenv|readFile|fetch\([^I]|retries?\s*[:=]/);
  assert.equal((coreSource.match(/await fetch\(/g) || []).length, 1);
  assert.match(coreSource, /15_000/); assert.match(coreSource, /100_000/);
  assert.match(routeSource, /getServerSession\(authOptions\)/); assert.match(routeSource, /SET TRANSACTION READ ONLY/);
  assert.doesNotMatch(routeSource, /session\.user\.role|usuarioAdmin\.(create|update|delete)/);
});
function proxyHarness(o = {}) {
  const canonical = 'd55a92ab7c0cb23d63e844b33b74786e472f6e41';
  const original = p => execFileSync('git', ['show', `${canonical}:${p}`], { cwd: repo, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] });
  const env = { ...fixtureEnv(), AREA4_OWNER_USER_ID: '3', ...o.env };
  const token = Object.hasOwn(o, 'token') ? o.token : { id: '3', userType: 'admin', role: 'VISOR' };
  const events = [];
  const principal = { id: Number(token?.id || 3), activo: true, rol: o.role || 'SUPER_ADMIN', roles: [], permisos: [], permisosArea4Vivos: false };
  const prisma = { usuarioAdmin: { findUnique: async q => { events.push('live-admin'); return principal; } }, permisoArea: { findMany: async () => { events.push('finance-areas'); return []; } } };
  class ProxyResponse extends NextResponse {
    static next() { events.push('dispatch'); return new ProxyResponse(null, { headers: { 'x-middleware-next': '1' } }); }
  }
  const mocks = {
    'next/server': { NextResponse: ProxyResponse },
    'next-auth/jwt': { getToken: async () => { events.push('token'); return token; } },
    '@/lib/prisma': { __esModule: true, default: prisma },
    '@/lib/finanzas/easy-access-profile': { isEasyOnlyFinanceUser: async () => { events.push('synthetic-profile'); return false; } },
  };
  let canonicalHelperCalls = 0;
  const helperHarness = harness(o);
  mocks['@/lib/finanzas/isp-production-diagnostic-http'] = { handleIspProductionDiagnostic: async req => { canonicalHelperCalls++; return helperHarness.route.GET(req); } };
  mocks['xlsx'] = {}; mocks['fflate'] = {};
  mocks['next-auth'] = { getServerSession() { throw new Error('CANONICAL_LEGACY_AUTH_FORBIDDEN'); } };
  mocks['@/lib/auth'] = { authOptions: {} };
  mocks['bcryptjs'] = {};
  mocks['next/headers'] = {};
  const cache = new Map();
  function moduleAt(file) {
    if (cache.has(file)) return cache.get(file);
    const source = file === 'app/api/admin/finanzas/facturas-emitidas/route.ts' ? canonicalSource : (() => { try { return original(file); } catch { return native(file); } })();
    const imports = {};
    const compiled = ts.transpileModule(source, { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
    assert.equal((compiled.diagnostics || []).filter(x => x.category === ts.DiagnosticCategory.Error).length, 0);
    const module = { exports: {} }; cache.set(file, module.exports);
    vm.runInNewContext(compiled.outputText, { module, exports: module.exports, require: name => {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (name === 'node:crypto') return require(name);
      if (name === 'server-only') return {};
      if (!(name.startsWith('@/') || name.startsWith('.'))) throw new Error('Unreviewed external import: ' + name);
      const stem = name.startsWith('@/') ? name.slice(2) : path.posix.normalize(path.posix.join(path.posix.dirname(file), name));
      for (const extension of ['.ts', '.js']) {
        const candidate = stem + extension;
        try { original(candidate); } catch { try { native(candidate); } catch { continue; } }
        return moduleAt(candidate);
      }
      throw new Error('Original module unavailable: ' + name);
    }, process: { env }, URL, URLSearchParams, Headers, Response, Request, Buffer, AbortController, TextDecoder, performance,
      console: { error: (...args) => { events.push('proxy-error'); }, log() { throw new Error('LOG_FORBIDDEN'); }, info() { throw new Error('LOG_FORBIDDEN'); } },
      fetch() { throw new Error('REAL_NETWORK_FORBIDDEN'); } });
    cache.set(file, module.exports); return module.exports;
  }
  const proxy = moduleAt('proxy.js');
  const registry = moduleAt('lib/area4/section-registry.ts');
  const policy = moduleAt('lib/area4/policy.ts');
  const requestPolicy = moduleAt('lib/area4/request-policy.ts');
  const request = new Request('https://production.invalid/api/admin/finanzas/facturas-emitidas?diagnostico=isp');
  request.nextUrl = new URL(request.url);
  // Empty synthetic cookie collection exercises the original no-acting-header path.
  // getToken remains a synthetic existing-session fixture, not a live cookie claim.
  request.cookies = { getAll: () => [] };
  return { proxy, registry, policy, requestPolicy, request, events, principal, env, canonical, moduleAt, helperHarness, helperCalls: () => canonicalHelperCalls };
}
test('proxy REAL VM: canonical GET propietario vivo 3 despacha obligatorio', async () => {
  const h = proxyHarness();
  assert.equal(h.policy.isArea4Owner(h.principal), true);
  assert.equal(JSON.stringify(h.requestPolicy.area4RequestCapabilities({ path: new URL(h.request.url).pathname, method: 'GET' })), '["lectura"]');
  const response = await h.proxy.proxy(h.request);
  const body = await response.text();
  assert.equal(response.headers.get('x-middleware-next'), '1', 'Canonical owner GET must dispatch without changing original guard; HTTP ' + response.status + ' ' + body);
});
test('proxy REAL VM: canonical GET sin autenticación 401 y sin dispatch', async () => {
  const h = proxyHarness({ token: null }); const response = await h.proxy.proxy(h.request);
  assert.equal(response.status, 401); assert.equal(h.events.includes('dispatch'), false);
});
test('proxy REAL VM: canonical GET admin no SUPER_ADMIN: handler deniega tras proxy', async () => {
  const h = proxyHarness({ token: { id: '4', userType: 'admin', role: 'SUPER_ADMIN' }, role: 'CONTABILIDAD' });
  const response = await h.proxy.proxy(h.request); assert.equal(response.headers.get('x-middleware-next'), '1');
  const handler = harness({ role: 'CONTABILIDAD', session: { user: { id: '4', userType: 'admin', role: 'SUPER_ADMIN' } } });
  await check(handler, 403); assert.equal(handler.calls.length, 0);
});
test('proxy REAL VM: registry exacta registra canonical y queryAction original conserva lectura', async () => {
  const h = proxyHarness(); const pathname = new URL(h.request.url).pathname;
  assert.ok(h.registry.area4RegisteredSurface(pathname, 'api'));
  assert.equal(JSON.stringify(h.requestPolicy.area4RequestCapabilities({ path: pathname, method: 'GET', queryAction: new URL(h.request.url).searchParams.get('action') })), '["lectura"]');
  const match = proxySource.match(/function financeAreas\(pathname\) \{[\s\S]*?\n\}/); assert.ok(match);
  const areas = vm.runInNewContext(match[0] + '; financeAreas(' + JSON.stringify(pathname) + ')');
  assert.equal(JSON.stringify(areas), '["admin.finanzas.facturas_emitidas"]');
});

test('dispatch REAL VM proxy -> canonical GET -> helper real; sin lector B7/docs', async () => {
  const h = proxyHarness();
  const dispatch = await h.proxy.proxy(h.request);
  assert.equal(dispatch.headers.get('x-middleware-next'), '1');
  const canonical = h.moduleAt('app/api/admin/finanzas/facturas-emitidas/route.ts');
  const response = await canonical.GET(h.request);
  assert.equal(h.helperCalls(), 1);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '{"estado":"conecta","codigoHttp":200}');
  assert.equal(h.helperHarness.calls.length, 1);
  assert.equal(h.helperHarness.events.join(','), 'session,transaction,read-only,native-identity,live-admin,read-only-commit');
});

for (const url of ['https://production.invalid/api/admin/finanzas/facturas-emitidas/isp-diagnostico?diagnostico=isp', 'https://production.invalid/api/admin/finanzas/facturas-emitidas/?diagnostico=isp', 'https://production.invalid/api/admin/finanzas/facturas-emitidas?diagnostico=isp#flag']) test('pathname/hash no canónico denegado ' + url, async () => {
  const h = harness(); await check(h, 403, 'no conecta', null, new Request(url)); assert.equal(h.calls.length, 0);
});

(async () => {
  let failures = 0;
  for (const [name, fn] of cases) {
    try { await fn(); process.stdout.write('OK ' + name + '\n'); }
    catch (error) { failures++; process.stdout.write('FAIL ' + name + ': ' + error.message + '\n'); }
  }
  const result = { tests: cases.length, passed: cases.length - failures, failed: failures, realNetworkCalls: 0, liveAuthCertified: false, liveDatabaseCertified: false, productionChanged: false, proxyBlocksEndpoint: false, ownerCanonicalGetDispatchCertified: failures === 0, endpoint: '/api/admin/finanzas/facturas-emitidas?diagnostico=isp', blocker: null };
  fs.writeFileSync(path.join(root, 'qa-result.json'), JSON.stringify(result, null, 2) + '\n');
  process.stdout.write(JSON.stringify(result) + '\n'); process.exitCode = failures ? 1 : 0;
})();
