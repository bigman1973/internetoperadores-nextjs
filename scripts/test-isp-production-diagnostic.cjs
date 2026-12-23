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
const originalCanonicalTree = '9959f20f';
const originalProxyTree = 'd55a92ab7c0cb23d63e844b33b74786e472f6e41';
const canonicalTree = '3ab3db19cf9da44cfcd08000f27f83e8e20d3a09';
const ts = require(path.join(repo, 'node_modules/typescript/lib/typescript.js'));
const routeSource = fs.readFileSync(path.join(root, 'lib/finanzas/isp-production-diagnostic-http.ts'), 'utf8');
// Use the actual main GET/proxy, retaining comparisons to the original trees.
// This synthetic fixture does not certify staging integration or live services.
const canonicalSource = execFileSync('git', ['show', `${canonicalTree}:app/api/admin/finanzas/facturas-emitidas/route.ts`], { cwd: repo, encoding: 'utf8' });
const beforeFixSource = execFileSync('git', ['show', `${canonicalTree}:lib/finanzas/isp-production-diagnostic-http.ts`], { cwd: repo, encoding: 'utf8' });
const coreSource = fs.readFileSync(path.join(root, 'lib/finanzas/isp-production-diagnostic.ts'), 'utf8');
const native = p => execFileSync('git', ['show', `${tree}:${p}`], { cwd: repo, encoding: 'utf8' });
const envSource = native('lib/finanzas/finance-environment.ts');
const runtimeSource = native('lib/finanzas/finance-runtime-safety.ts');
const proxySource = native('proxy.js');
const cases = [];
const test = (name, fn) => cases.push([name, fn]);
const SECRET_KEYS = ['ISPGESTION_ADVANCED_USER', 'ISPGESTION_ADVANCED_PASSWORD', 'ISPGESTION_CF_ACCESS_CLIENT_ID', 'ISPGESTION_CF_ACCESS_CLIENT_SECRET'];
const REASONS = ['TIMEOUT', 'DNS', 'TLS', 'CLOUDFLARE_ACCESS', 'ISP_401', 'HTTP_401_NO_ATRIBUIDO', 'HTTP_403_NO_ATRIBUIDO', 'VARIABLE_AUSENTE', 'VARIABLE_INVALIDA', 'REDIRECCION', 'ERROR_RED', 'ENTORNO_NO_APROBADO', 'BD', 'RESPUESTA_INVALIDA', 'HTTP', 'OK'];
const CANARIES = ['PII_BODY_CANARY_7f92', 'SECRET_HEADER_CANARY_8b23', 'SECRET_MESSAGE_CANARY_9c34', 'SECRET_STACK_CANARY_ad45', 'SECRET_CAUSE_URL_CANARY_be56', 'SECRET_ENV_CANARY_cf67'];
const poisonedError = (code) => Object.assign(new TypeError(CANARIES[2]), { stack: CANARIES[3], cause: { code, url: 'https://private.invalid/' + CANARIES[4], message: CANARIES[2] } });
const fixtureEnv = () => ({ VERCEL_ENV: 'production', FINANCE_MODEL_PRODUCTION_ENABLED: '1', FINANCE_AUTOMATIC_LINKS_DISABLED: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', FINANCE_DEPLOYMENT_READ_ONLY: '1', IO_PRODUCTION_READ_ONLY: '1', DATABASE_URL: 'postgresql://postgres:synthetic-only@yamanote.proxy.rlwy.net:34880/railway', ...Object.fromEntries(SECRET_KEYS.map(k => [k, 'synthetic-only'])) });
function assertClosedDto(value, env, state, http, reason) {
  const variables = Object.fromEntries(SECRET_KEYS.map(key => [key, typeof env[key] === 'string' && !!env[key].trim()]));
  const expected = { estado: state, codigoHttp: http, motivo: reason, host: 'isp.internetpanel.net', variables };
  if (reason === 'VARIABLE_INVALIDA') expected.sintaxisValida = false;
  if (http !== null) {
    const metadata = value.respuesta;
    assert.ok(metadata && typeof metadata === 'object' && !Array.isArray(metadata));
    assert.deepEqual(Object.keys(metadata).sort(), ['contentType', 'urlFinalAccess', 'redireccionAccess', 'ruta', 'longitudCuerpo', 'contieneFormulario', 'contieneLogin', 'contienePassword', 'contieneNoEncontrado'].sort());
    assert.ok([null, 'text/html', 'application/xhtml+xml', 'application/json', 'application/problem+json', 'text/plain', 'application/octet-stream'].includes(metadata.contentType));
    assert.equal(typeof metadata.urlFinalAccess, 'boolean'); assert.equal(typeof metadata.redireccionAccess, 'boolean');
    assert.equal(metadata.ruta, '/api/clientes');
    const flags = ['contieneFormulario', 'contieneLogin', 'contienePassword', 'contieneNoEncontrado'];
    assert.ok(metadata.longitudCuerpo === null || (Number.isInteger(metadata.longitudCuerpo) && metadata.longitudCuerpo >= 0 && metadata.longitudCuerpo <= 100000));
    for (const key of flags) assert.ok(metadata[key] === null || typeof metadata[key] === 'boolean');
    if (metadata.longitudCuerpo === null) for (const key of flags) assert.equal(metadata[key], null);
    else for (const key of flags) assert.equal(typeof metadata[key], 'boolean');
    assert.equal(Object.hasOwn(metadata, 'tituloHtml'), false); assert.equal(Object.hasOwn(metadata, 'inicioCuerpo'), false);
    assert.deepEqual(Object.entries(metadata).filter(([, value]) => typeof value === 'string').map(([key]) => key).sort(), metadata.contentType === null ? ['ruta'] : ['contentType', 'ruta']);
    expected.respuesta = { ...metadata };
  }
  assert.deepEqual(JSON.parse(JSON.stringify(value)), expected);
  assert.ok(REASONS.includes(value.motivo));
  assert.equal(Object.keys(value.variables).length, 4);
  assert.ok(Object.values(value.variables).every(x => typeof x === 'boolean'));
  assertSafeSerialized(JSON.stringify(value), env);
}
function secretForms(env) {
  const values = SECRET_KEYS.map(key => env[key]).filter(value => typeof value === 'string' && value.length > 0);
  if (env.ISPGESTION_ADVANCED_USER && env.ISPGESTION_ADVANCED_PASSWORD) {
    const basic = env.ISPGESTION_ADVANCED_USER + ':' + env.ISPGESTION_ADVANCED_PASSWORD;
    values.push(basic, 'Basic ' + Buffer.from(basic).toString('base64'));
  }
  return values.flatMap(value => {
    const base64 = Buffer.from(value).toString('base64');
    return [value, encodeURIComponent(value), base64, base64.replace(/=+$/, ''), Buffer.from(value).toString('base64url'), Buffer.from(value, 'latin1').toString('base64'), [...value].map(char => '&#' + char.codePointAt(0) + ';').join(''), [...value].map(char => '&#x' + char.codePointAt(0).toString(16) + ';').join('')];
  });
}
function assertSafeSerialized(text, env) {
  for (const canary of [...CANARIES, 'synthetic-only', 'synthetic-sensitive', 'synthetic-secret']) assert.ok(!text.includes(canary), 'Canary or secret escaped closed response');
  if (env) {
    // Closed keys are checked separately: the synthetic password "Login" now
    // coincides with the fixed contieneLogin key, not a reflected string value.
    const strings = [];
    const collect = value => {
      if (typeof value === 'string') strings.push(value);
      else if (value && typeof value === 'object') for (const entry of Object.values(value)) collect(entry);
    };
    collect(JSON.parse(text));
    const values = JSON.stringify(strings);
    for (const form of secretForms(env)) assert.ok(!values.includes(form) && !values.includes(JSON.stringify(form).slice(1, -1)), 'Current secret or encoded secret escaped closed response');
  }
}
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
    $executeRawUnsafe: async sql => { assert.equal(sql, 'SET TRANSACTION READ ONLY'); assert.equal(events.at(-1), 'transaction'); events.push('read-only'); if (o.readOnlyFailure) throw poisonedError(); return 0; },
    $queryRaw: async strings => {
      assert.ok(events.includes('read-only'));
      assert.match(strings.join(''), /SELECT current_database\(\) AS db, current_user AS usuario/);
      events.push('native-identity');
      if (o.dbFailure) throw poisonedError();
      return [{ db: o.database || 'railway', usuario: o.databaseUser || 'postgres' }];
    },
    usuarioAdmin: { findUnique: async query => {
      assert.ok(events.includes('native-identity'));
      assert.equal(JSON.stringify(query), JSON.stringify({ where: { id: Number(session.user.id) }, select: { id: true, activo: true, rol: true } }));
      events.push('live-admin');
      if (o.adminFailure) throw poisonedError();
      return o.noAdmin ? null : { id: o.liveId || Number(session.user.id), activo: o.active !== false, rol: o.role || 'SUPER_ADMIN' };
    } },
  };
  const prisma = { $transaction: async (callback, options) => {
    assert.equal(JSON.stringify(options), JSON.stringify({ isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 5000 }));
    events.push('transaction'); if (o.transactionFailure) throw poisonedError();
    const value = await callback(tx); if (o.commitFailure) throw poisonedError(); events.push('read-only-commit'); return value;
  } };
  const signals = []; const delays = [];
  const globals = { process: { env }, setTimeout: (fn, ms) => { assert.equal(ms, 15000); delays.push(ms); return setTimeout(fn, o.fastTimeout ? 2 : ms); }, clearTimeout,
    fetch: async (url, options) => {
      if (!o.coreOnly) assert.equal(events.at(-1), 'read-only-commit');
      assert.equal(url, 'https://isp.internetpanel.net/api/clientes?mostrar=1&pagina=1&orden=ASC');
      assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'manual'); assert.equal(options.cache, 'no-store'); assert.equal(options.credentials, 'omit');
      assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from(env.ISPGESTION_ADVANCED_USER + ':' + env.ISPGESTION_ADVANCED_PASSWORD).toString('base64'));
      assert.equal(options.headers['CF-Access-Client-Id'], env.ISPGESTION_CF_ACCESS_CLIENT_ID); assert.equal(options.headers['CF-Access-Client-Secret'], env.ISPGESTION_CF_ACCESS_CLIENT_SECRET);
      assert.equal(options.headers.Accept, 'application/json'); assert.equal(options.headers['Cache-Control'], 'no-store'); signals.push(options.signal);
      calls.push({ method: options.method, url });
      if (o.http) return o.http(url, options);
      return new Response(o.body === undefined ? '[{}]' : o.body, { status: o.status || 200, headers: { 'Content-Type': o.contentType || 'application/json', ...o.responseHeaders } });
    },
  };
  const environment = load(envSource, {}, globals);
  const runtime = load(runtimeSource, { '@/lib/prisma': { prisma }, '@/lib/finanzas/finance-environment': environment, '@/lib/finanzas/staging-safety': { assertFinanceStagingIsolated() { throw new Error('STAGING_FORBIDDEN'); } } }, globals);
  const core = load(coreSource, { 'server-only': {} }, globals);
  const route = load(o.wrapperSource || routeSource, {
    'next/server': { NextResponse },
    'next-auth': { getServerSession: async () => { events.push('session'); if (o.authThrows) throw poisonedError(); return session; } },
    '@/lib/auth': { authOptions: {} },
    '@/lib/prisma': { __esModule: true, default: prisma },
    '@/lib/finanzas/finance-environment': o.financeThrows ? { financeEnvironment() { throw poisonedError(); } } : environment,
    '@/lib/finanzas/finance-runtime-safety': o.runtimeThrows ? { assertFinanceRuntimeReady() { throw poisonedError(); } } : runtime,
    '@/lib/finanzas/isp-production-diagnostic': core,
  }, globals);
  route.GET = route.handleIspProductionDiagnostic;
  const request = (suffix = '?diagnostico=isp', headers = {}, method = 'GET') => new Request('https://production.invalid/api/admin/finanzas/facturas-emitidas' + suffix, { method, headers });
  return { route, core, request, calls, events, env, signals, delays };
}
async function check(h, expectedStatus, expectedState = 'no conecta', expectedHttp = null, req = h.request(), expectedReason) {
  const response = await h.route.GET(req);
  assert.equal(response.status, expectedStatus);
  const text = await response.text(); assertSafeSerialized(text);
  if (expectedStatus !== 200) assert.equal(text, JSON.stringify({ estado: expectedState, codigoHttp: expectedHttp }));
  else {
    const reason = expectedReason || (expectedState === 'conecta' ? 'OK' : expectedHttp === 200 ? 'RESPUESTA_INVALIDA' : expectedHttp === 401 ? 'HTTP_401_NO_ATRIBUIDO' : expectedHttp === 403 ? 'HTTP_403_NO_ATRIBUIDO' : expectedHttp === 302 ? 'REDIRECCION' : expectedHttp !== null ? 'HTTP' : 'ERROR_RED');
    assertClosedDto(JSON.parse(text), h.env, expectedState, expectedHttp, reason);
    h.lastResult = JSON.parse(text);
    assert.ok(h.events.includes('live-admin')); assert.equal(h.events.at(-1), 'read-only-commit');
  }
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'");
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer'); assert.equal(response.headers.get('vary'), 'Cookie');
  assertSafeSerialized(JSON.stringify([...response.headers]));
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
for (const env of [{ VERCEL_ENV: 'preview' }, { FINANCE_STAGING_SANDBOX: '1' }, { FINANCE_MODEL_PRODUCTION_ENABLED: '0' }, { FINANCE_AUTOMATIC_LINKS_DISABLED: '0' }, { DATABASE_URL: 'postgresql://postgres:synthetic@other.invalid/railway' }]) test('entorno no aprobado ' + Object.keys(env), async () => { const h = harness({ env }); await check(h, 403); assert.equal(h.calls.length, 0); assert.equal(h.events.join(','), 'session'); });
for (const key of SECRET_KEYS) for (const value of ['', 'invalid\nvalue']) test('secreto sintético ausente/inválido ' + key + ':' + value.length, async () => { const h = harness({ env: { [key]: value } }); await check(h, 200, 'no conecta', null, h.request(), value ? 'VARIABLE_INVALIDA' : 'VARIABLE_AUSENTE'); assert.equal(h.calls.length, 0); });
for (const options of [{ database: 'other' }, { databaseUser: 'other' }, { dbFailure: true }, { authThrows: true }]) test('fallo nativo no filtra datos ' + JSON.stringify(options), async () => { const h = harness(options); await check(h, 403); assert.equal(h.calls.length, 0); });
for (const status of [401, 403, 302, 500]) test('HTTP ' + status + ' no conecta sin cuerpo externo', async () => { const h = harness({ status, body: 'synthetic-sensitive' }); await check(h, 200, 'no conecta', status); assert.equal(h.calls.length, 1); });
for (const [name, options] of [
  ['JSON malformado', { body: '{bad' }], ['tipo no JSON', { contentType: 'text/html' }], ['dos registros', { body: '[{},{}]' }],
  ['objeto inesperado', { body: '{}' }], ['error remoto', { body: '{"error":"synthetic-sensitive","data":[{}]}' }],
  ['success false', { body: '{"success":false,"data":[{}]}' }], ['ok false', { body: '{"ok":false,"data":[{}]}' }],
  ['100KB excedidos stream', { body: '["' + 'x'.repeat(100001) + '"]' }], ['100KB content-length', { responseHeaders: { 'Content-Length': '100001' } }],
]) test(name + ': no conecta, una petición', async () => { const h = harness(options); await check(h, 200, name === 'tipo no JSON' ? 'conecta' : 'no conecta', 200); assert.equal(h.calls.length, 1); });
for (const body of ['[]', '{"data":[{}]}', '{"datos":[{}]}', '{"clientes":[{}]}', '{"resultados":[{}]}']) test('JSON <=1 registro ' + body, async () => { const h = harness({ body }); await check(h, 200, 'conecta', 200); assert.equal(h.calls.length, 1); });
test('redirect error es fallo de transporte sin seguir destino', async () => { const h = harness({ http: async () => { throw new TypeError('redirect synthetic-secret'); } }); await check(h, 200); assert.equal(h.calls.length, 1); });
test('timeout 15s configurado: fallo minimizado incluso fetch que no respeta abort', async () => { const h = harness({ fastTimeout: true, http: () => new Promise(() => {}) }); await check(h, 200, 'no conecta', null, h.request(), 'TIMEOUT'); assert.equal(h.calls.length, 1); assert.deepEqual(h.delays, [15000]); assert.equal(h.signals[0].aborted, true); });
test('timeout durante lectura del cuerpo conserva HTTP 200', async () => { const h = harness({ fastTimeout: true, http: async () => new Response(new ReadableStream({ start() {} }), { headers: { 'Content-Type': 'application/json' } }) }); await check(h, 200, 'no conecta', 200, h.request(), 'TIMEOUT'); assert.equal(h.calls.length, 1); assert.equal(h.signals[0].aborted, true); });
test('single-flight sólo local, sin caché posterior; ambos usuarios se autorizan vivos', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const h = harness({ http: async () => { await gate; return new Response('[{}]', { headers: { 'Content-Type': 'application/json' } }); } });
  const one = h.route.GET(h.request()); const two = h.route.GET(h.request());
  await new Promise(resolve => setTimeout(resolve, 10)); assert.equal(h.calls.length, 1); release();
  for (const response of await Promise.all([one, two])) assertClosedDto(await response.json(), h.env, 'conecta', 200, 'OK');
  assert.equal(h.events.filter(x => x === 'live-admin').length, 2);
  await check(h, 200, 'conecta', 200); assert.equal(h.calls.length, 2);
});
test('canonical query mantiene el GET original, informe y writers sin bypass', () => {
  const original = native('app/api/admin/finanzas/facturas-emitidas/route.ts');
  assert.equal(canonicalSource, "import { handleIspProductionDiagnostic } from '@/lib/finanzas/isp-production-diagnostic-http';\n" + original.replace('export async function GET(req: NextRequest) {\n', "export async function GET(req: NextRequest) {\n  if (new URL(req.url).searchParams.has('diagnostico')) return handleIspProductionDiagnostic(req);\n"));
  assert.equal(canonicalSource, execFileSync('git', ['show', `${originalCanonicalTree}:app/api/admin/finanzas/facturas-emitidas/route.ts`], { cwd: repo, encoding: 'utf8' }));
  assert.match(routeSource, /url\.pathname !== '\/api\/admin\/finanzas\/facturas-emitidas'/);
  assert.match(routeSource, /searchParams\.keys\(\)/);
});
test('sin build GET ni cambios adicionales package', () => {
  const original = native('package.json');
  const prepared = execFileSync('git', ['show', `${canonicalTree}:package.json`], { cwd: repo, encoding: 'utf8' });
  assert.equal(prepared, original.replace('node scripts/check-isp-production-connection.cjs --if-production && ', ''));
  assert.equal(prepared, execFileSync('git', ['show', `${originalCanonicalTree}:package.json`], { cwd: repo, encoding: 'utf8' }));
  assert.equal(JSON.parse(prepared).scripts.build, 'prisma generate && pnpm test:area4:inventory && next build');
  // Other staging scripts legitimately differ; no package edit is in this scope.
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts.build, JSON.parse(prepared).scripts.build);
});
test('fuentes cerradas: sin logging, importador, DB writer, URL variable ni retry', () => {
  assert.doesNotMatch(coreSource, /console\.|writeFile|prisma|dotenv|readFile|fetch\([^I]|retries?\s*[:=]/);
  assert.equal((coreSource.match(/await fetch\(/g) || []).length, 1);
  assert.match(coreSource, /15_000/); assert.match(coreSource, /100_000/);
  assert.match(routeSource, /getServerSession\(authOptions\)/); assert.match(routeSource, /SET TRANSACTION READ ONLY/);
  assert.doesNotMatch(routeSource, /session\.user\.role|usuarioAdmin\.(create|update|delete)/);
});
function proxyHarness(o = {}) {
  const canonical = canonicalTree;
  const original = p => execFileSync('git', ['show', `${canonical}:${p}`], { cwd: repo, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] });
  const env = { ...fixtureEnv(), AREA4_OWNER_USER_ID: '3', ...o.env };
  const token = Object.hasOwn(o, 'token') ? o.token : { id: '3', userType: 'admin', role: 'VISOR' };
  const events = [];
  let dispatchedHeaders = null;
  const principal = { id: Number(token?.id || 3), activo: o.proxyActive !== false, rol: o.proxyRole || o.role || 'SUPER_ADMIN', roles: [], permisos: [], permisosArea4Vivos: false };
  const prisma = { usuarioAdmin: { findUnique: async q => { events.push('live-admin'); return principal; } }, permisoArea: { findMany: async () => { events.push('finance-areas'); return []; } } };
  class ProxyResponse extends NextResponse {
    static next(init) {
      assert.ok(init?.request?.headers instanceof Headers, 'Real proxy must supply request headers');
      assert.equal(dispatchedHeaders, null, 'Only one dispatch per request');
      dispatchedHeaders = new Headers(init.request.headers);
      events.push('dispatch');
      return new ProxyResponse(null, { headers: { 'x-middleware-next': '1' } });
    }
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
      // Observational dependency only; original resolver failures stay intact.
      if (['./lib/area4/draxton-performance-telemetry', './area4/draxton-performance-telemetry', './draxton-performance-telemetry'].includes(name)) return { runDraxtonPerformanceRoot: (_request, _part, callback) => callback(), withDraxtonPerformancePhase: (_phase, callback) => callback(), withDraxtonPerformancePhaseSync: (_phase, callback) => callback(), installDraxtonPerformancePrisma: () => {} };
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
  const request = new Request('https://production.invalid/api/admin/finanzas/facturas-emitidas?diagnostico=isp', { headers: o.requestHeaders });
  request.nextUrl = new URL(request.url);
  // Empty synthetic cookie collection exercises the original no-acting-header path.
  // getToken remains a synthetic existing-session fixture, not a live cookie claim.
  request.cookies = { getAll: () => [] };
  const forwardedHeaders = () => dispatchedHeaders && new Headers(dispatchedHeaders);
  const forwardedRequest = () => {
    assert.ok(dispatchedHeaders, 'Cannot invoke canonical GET without real proxy dispatch');
    return new Request(request, { headers: forwardedHeaders() });
  };
  return { proxy, registry, policy, requestPolicy, request, events, principal, env, canonical, moduleAt, helperHarness, forwardedHeaders, forwardedRequest, helperCalls: () => canonicalHelperCalls };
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
  const h = proxyHarness({ token: { id: '4', userType: 'admin', role: 'SUPER_ADMIN' }, role: 'CONTABILIDAD', session: { user: { id: '4', userType: 'admin', role: 'SUPER_ADMIN' } } });
  const response = await h.proxy.proxy(h.request); assert.equal(response.headers.get('x-middleware-next'), '1');
  await check(h.helperHarness, 403, 'no conecta', null, h.forwardedRequest()); assert.equal(h.helperHarness.calls.length, 0);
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
  assert.equal(h.request.headers.has('x-io-admin-render-surface'), false);
  assert.equal(h.forwardedHeaders().get('x-io-admin-render-surface'), 'default');
  const response = await canonical.GET(h.forwardedRequest());
  assert.equal(h.helperCalls(), 1);
  assert.equal(response.status, 200);
  assertClosedDto(await response.json(), h.helperHarness.env, 'conecta', 200, 'OK');
  assert.equal(h.helperHarness.calls.length, 1);
  assert.equal(h.helperHarness.events.join(','), 'session,transaction,read-only,native-identity,live-admin,read-only-commit');
});

for (const url of ['https://production.invalid/api/admin/finanzas/facturas-emitidas/isp-diagnostico?diagnostico=isp', 'https://production.invalid/api/admin/finanzas/facturas-emitidas/?diagnostico=isp', 'https://production.invalid/api/admin/finanzas/facturas-emitidas?diagnostico=isp#flag']) test('pathname/hash no canónico denegado ' + url, async () => {
  const h = harness(); await check(h, 403, 'no conecta', null, new Request(url)); assert.equal(h.calls.length, 0);
});

const originalCaseCount = cases.length;
assert.equal(originalCaseCount, 86, 'All 86 original regression cases must remain intact');
async function checkCore(options, state, http, reason) {
  const h = harness({ ...options, coreOnly: true });
  const value = await h.core.diagnoseProductionIsp();
  assertClosedDto(value, h.env, state, http, reason);
  assert.deepEqual(h.events, []); // Actual core, without a real or mocked DB call.
  assert.ok(h.calls.length <= 1);
  h.result = value;
  return h;
}
const poisonedEnv = () => Object.fromEntries(SECRET_KEYS.map(key => [key, CANARIES[5]]));
const poisonedHeaders = { 'X-Private-PII': CANARIES[0], 'X-Private-Secret': CANARIES[1], 'Set-Cookie': 'secret=' + CANARIES[1] };

test('core directo OK: DTO allowlist, valores de variables/cuerpo/cabeceras nunca salen', async () => {
  const h = await checkCore({ env: poisonedEnv(), body: JSON.stringify([{ nombre: CANARIES[0], password: CANARIES[1] }]), responseHeaders: poisonedHeaders }, 'conecta', 200, 'OK');
  assert.equal(h.calls.length, 1); assert.deepEqual(h.delays, [15000]); assert.equal(h.signals[0].aborted, true);
});
test('wrapper autorizado: mismo DTO cerrado con canarios de cuerpo/cabeceras/credenciales', async () => {
  const h = harness({ env: poisonedEnv(), body: JSON.stringify({ clientes: [{ email: CANARIES[0], token: CANARIES[1] }] }), responseHeaders: poisonedHeaders });
  await check(h, 200, 'conecta', 200); assert.equal(h.calls.length, 1);
});
for (const [name, options] of [
  ['preview', { env: { VERCEL_ENV: 'preview' } }], ['sandbox', { env: { FINANCE_STAGING_SANDBOX: '1' } }],
]) test('core directo entorno cerrado ' + name, async () => { const h = await checkCore(options, 'no conecta', null, 'ENTORNO_NO_APROBADO'); assert.equal(h.calls.length, 0); assert.deepEqual(h.delays, []); });
for (const key of SECRET_KEYS) {
  for (const value of [undefined, '', '   ']) test('core presence individual false ' + key + ':' + String(value), async () => {
    const h = await checkCore({ env: { ...poisonedEnv(), [key]: value } }, 'no conecta', null, 'VARIABLE_AUSENTE'); assert.equal(h.calls.length, 0); assert.deepEqual(h.delays, []);
  });
  for (const value of [CANARIES[5] + '\n', CANARIES[5] + '\r', CANARIES[5] + '\0', CANARIES[5] + '\t', CANARIES[5] + '\u007f']) test('core syntax invalid sin fragmento ' + key + ':' + value.charCodeAt(value.length - 1), async () => {
    const h = await checkCore({ env: { ...poisonedEnv(), [key]: value } }, 'no conecta', null, 'VARIABLE_INVALIDA'); assert.equal(h.calls.length, 0); assert.deepEqual(h.delays, []);
  });
}
test('core Basic username con colon inválido no ejecuta fetch', async () => { const h = await checkCore({ env: { ISPGESTION_ADVANCED_USER: CANARIES[5] + ':suffix' } }, 'no conecta', null, 'VARIABLE_INVALIDA'); assert.equal(h.calls.length, 0); });
for (const key of SECRET_KEYS.slice(2)) test('core cabecera Access no ByteString inválida ' + key, async () => { const h = await checkCore({ env: { [key]: CANARIES[5] + '\u0100' } }, 'no conecta', null, 'VARIABLE_INVALIDA'); assert.equal(h.calls.length, 0); });

for (const [name, status, headers, reason] of [
  ['302 Access dominio exacto', 302, { Location: 'https://tenant.cloudflareaccess.com/cdn-cgi/access/login?token=' + CANARIES[1] }, 'CLOUDFLARE_ACCESS'],
  ['302 Access raíz', 302, { Location: 'https://cloudflareaccess.com/authchallenge?token=' + CANARIES[1] }, 'CLOUDFLARE_ACCESS'],
  ['302 authchallenge origen fijo', 302, { Location: '/cdn-cgi/access/authchallenge?email=' + CANARIES[0] }, 'CLOUDFLARE_ACCESS'],
  ['403 cabecera Access denial', 403, { 'CF-Access-Denied-Reason': CANARIES[1] }, 'CLOUDFLARE_ACCESS'],
  ['401 cabecera Access error', 401, { 'CF-Access-Error': CANARIES[1], 'WWW-Authenticate': 'Basic realm="' + CANARIES[1] + '"' }, 'CLOUDFLARE_ACCESS'],
  ['302 cabecera Access login', 302, { 'CF-Access-Login-Required': 'true' }, 'CLOUDFLARE_ACCESS'],
  ['302 Location externo', 302, { Location: 'https://evil.invalid/' + CANARIES[1] }, 'REDIRECCION'],
  ['302 subdominio impostor', 302, { Location: 'https://tenant.cloudflareaccess.com.evil.invalid/login?secret=' + CANARIES[1] }, 'REDIRECCION'],
  ['302 Access solo en query', 302, { Location: 'https://evil.invalid/?next=https://tenant.cloudflareaccess.com/authchallenge' }, 'REDIRECCION'],
  ['302 authchallenge origen externo', 302, { Location: 'https://evil.invalid/cdn-cgi/access/authchallenge' }, 'REDIRECCION'],
  ['302 server cloudflare solo', 302, { Server: 'cloudflare' }, 'REDIRECCION'],
  ['403 server cloudflare solo', 403, { Server: 'cloudflare', 'CF-Ray': 'synthetic-ray' }, 'HTTP_403_NO_ATRIBUIDO'],
  ['403 Access JWT positivo no prueba rechazo', 403, { 'CF-Access-Jwt-Assertion': CANARIES[1] }, 'HTTP_403_NO_ATRIBUIDO'],
  ['401 Basic JSON origen', 401, { 'WWW-Authenticate': 'Basic realm="' + CANARIES[1] + '"', Server: 'cloudflare' }, 'ISP_401'],
  ['401 Basic MIME JSON vendor', 401, { 'WWW-Authenticate': 'bAsIc realm="isp"', 'Content-Type': 'application/problem+json; charset=utf-8' }, 'ISP_401'],
  ['401 Bearer JSON', 401, { 'WWW-Authenticate': 'Bearer realm="' + CANARIES[1] + '"' }, 'HTTP_401_NO_ATRIBUIDO'],
  ['401 Basic HTML', 401, { 'WWW-Authenticate': 'Basic realm="isp"', 'Content-Type': 'text/html' }, 'HTTP_401_NO_ATRIBUIDO'],
  ['401 sin auth JSON', 401, {}, 'HTTP_401_NO_ATRIBUIDO'],
  ['401 Basic en realm Bearer no evidencia', 401, { 'WWW-Authenticate': 'Bearer realm="Basic"' }, 'HTTP_401_NO_ATRIBUIDO'],
  ['500 genérico', 500, {}, 'HTTP'],
  ['307 redirección sin evidencia', 307, { Location: 'https://evil.invalid/' + CANARIES[1] }, 'REDIRECCION'],
]) test('core y wrapper clasificación conservadora ' + name, async () => {
  const options = { env: poisonedEnv(), status, body: CANARIES[0], responseHeaders: { ...poisonedHeaders, ...headers } };
  const core = await checkCore(options, 'no conecta', status, reason); assert.equal(core.calls.length, 1);
  const h = harness(options); await check(h, 200, 'no conecta', status, h.request(), reason); assert.equal(h.calls.length, 1);
});
test('302 manual cancela sin leer cuerpo ni seguir Location ni fallback', async () => {
  let reads = 0; let cancels = 0;
  const h = harness({ http: async () => ({ status: 302, redirected: false, headers: new Headers({ Location: 'https://tenant.cloudflareaccess.com/login?secret=' + CANARIES[1] }), body: { locked: false, getReader() { reads++; throw poisonedError(); }, cancel: async () => { cancels++; } } }) });
  await check(h, 200, 'no conecta', 302, h.request(), 'CLOUDFLARE_ACCESS'); assert.equal(h.calls.length, 1); assert.equal(reads, 0); assert.equal(cancels, 1);
});
test('response.redirected defensivo jamás acepta 200 seguido', async () => {
  const h = harness({ http: async () => { const response = new Response('[{}]', { headers: { 'Content-Type': 'application/json' } }); Object.defineProperty(response, 'redirected', { value: true }); return response; } });
  await check(h, 200, 'no conecta', 200, h.request(), 'REDIRECCION'); assert.equal(h.calls.length, 1);
});
for (const [code, reason] of [
  ['ENOTFOUND', 'DNS'], ['EAI_AGAIN', 'DNS'], ['CERT_HAS_EXPIRED', 'TLS'], ['CERT_NOT_YET_VALID', 'TLS'], ['CERT_REVOKED', 'TLS'],
  ['DEPTH_ZERO_SELF_SIGNED_CERT', 'TLS'], ['SELF_SIGNED_CERT_IN_CHAIN', 'TLS'], ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'TLS'],
  ['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'TLS'], ['ERR_TLS_CERT_ALTNAME_INVALID', 'TLS'], ['ECONNRESET', 'ERROR_RED'],
  ['ETIMEDOUT', 'TIMEOUT'], ['UND_ERR_CONNECT_TIMEOUT', 'TIMEOUT'], ['UND_ERR_HEADERS_TIMEOUT', 'TIMEOUT'], ['UND_ERR_BODY_TIMEOUT', 'TIMEOUT'],
  ['CERT_' + CANARIES[1], 'ERROR_RED'], [CANARIES[1], 'ERROR_RED'], [undefined, 'ERROR_RED'],
]) test('core y wrapper error cause.code allowlist ' + String(code), async () => {
  const options = { env: poisonedEnv(), http: async () => { throw poisonedError(code); } };
  const core = await checkCore(options, 'no conecta', null, reason); assert.equal(core.calls.length, 1);
  const h = harness(options); await check(h, 200, 'no conecta', null, h.request(), reason); assert.equal(h.calls.length, 1);
});
for (const code of ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']) test('timeout code directo seguro ' + code, async () => {
  const h = harness({ http: async () => { throw Object.assign(poisonedError(), { code }); } });
  await check(h, 200, 'no conecta', null, h.request(), 'TIMEOUT'); assert.equal(h.calls.length, 1);
});
test('message/stack con DNS TLS Access timeout jamás atribuyen motivo', async () => {
  const h = harness({ http: async () => { const error = poisonedError(); error.message += ' ENOTFOUND CERT_HAS_EXPIRED cloudflareaccess.com timeout'; throw error; } });
  await check(h, 200, 'no conecta', null, h.request(), 'ERROR_RED'); assert.equal(h.calls.length, 1);
});
test('cause getter que arroja secreto conserva DTO ERROR_RED', async () => {
  const error = new TypeError(CANARIES[2]); Object.defineProperty(error, 'cause', { get() { throw poisonedError(); } });
  const core = await checkCore({ http: async () => { throw error; } }, 'no conecta', null, 'ERROR_RED'); assert.equal(core.calls.length, 1);
});
test('timeout con rechazo AbortError sanitizado conserva TIMEOUT', async () => {
  const h = harness({ fastTimeout: true, http: (_, options) => new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(poisonedError('ENOTFOUND')), { once: true })) });
  await check(h, 200, 'no conecta', null, h.request(), 'TIMEOUT'); assert.deepEqual(h.delays, [15000]); assert.equal(h.signals[0].aborted, true);
});
for (const [name, options] of [
  ['cuerpo PII dos registros', { body: JSON.stringify([{ email: CANARIES[0] }, { password: CANARIES[1] }]) }],
  ['error remoto PII', { body: JSON.stringify({ error: CANARIES[0], data: [{ token: CANARIES[1] }] }) }],
  ['JSON malformado con secreto', { body: '{"email":' + CANARIES[0] }],
  ['Content-Length no numérico', { responseHeaders: { 'Content-Length': CANARIES[1] } }],
  ['Content-Length negativo', { responseHeaders: { 'Content-Length': '-1' } }],
  ['UTF8 inválido', { http: async () => new Response(new Uint8Array([0xc3, 0x28]), { headers: { 'Content-Type': 'application/json' } }) }],
  ['cuerpo ausente', { http: async () => new Response(null, { headers: { 'Content-Type': 'application/json' } }) }],
]) test('core respuesta inválida sanitizada ' + name, async () => { const h = await checkCore({ env: poisonedEnv(), ...options }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assert.equal(h.calls.length, 1); });
test('límite exacto 100000 bytes válido, no cambia <=1 registros', async () => {
  const body = '["' + 'x'.repeat(99996) + '"]'; assert.equal(Buffer.byteLength(body), 100000);
  const h = await checkCore({ body, responseHeaders: { 'Content-Length': '100000' } }, 'conecta', 200, 'OK'); assert.equal(h.calls.length, 1);
});
test('fallo stream con cause DNS no filtra mensaje/stack ni pierde HTTP', async () => {
  const h = harness({ http: async () => new Response(new ReadableStream({ start(controller) { controller.error(poisonedError('ENOTFOUND')); } }), { headers: { 'Content-Type': 'application/json' } }) });
  await check(h, 200, 'no conecta', 200, h.request(), 'DNS'); assert.equal(h.calls.length, 1);
});

for (const [name, options, status] of [
  ['sin sesión', { session: null }, 401], ['cliente JWT superadmin', { session: { user: { id: '3', userType: 'cliente', role: 'SUPER_ADMIN' } } }, 401],
  ['no superadmin vivo', { role: 'CONTABILIDAD', session: { user: { id: '3', userType: 'admin', role: 'SUPER_ADMIN' } } }, 403],
  ['acting sesión', { session: { user: { id: '3', userType: 'admin' }, acting: CANARIES[1] } }, 403],
  ['acting usuario', { session: { user: { id: '3', userType: 'admin', impersonation: CANARIES[1] } } }, 403],
  ['finance environment throw', { financeThrows: true }, 403], ['finance runtime throw', { runtimeThrows: true }, 403],
  ['DB identity throw', { dbFailure: true }, 403], ['DB admin throw', { adminFailure: true }, 403],
  ['transaction throw', { transactionFailure: true }, 403], ['read-only throw', { readOnlyFailure: true }, 403],
  ['commit fallido tras superadmin', { commitFailure: true }, 403], ['auth throw', { authThrows: true }, 403],
  ['finance config inválida', { env: { VERCEL_ENV: CANARIES[5] } }, 403],
  ['finance DB URL decoding throw', { env: { DATABASE_URL: 'postgresql://%zz:' + CANARIES[5] + '@yamanote.proxy.rlwy.net:34880/railway' } }, 403],
  ['finance identidad BD ajena', { database: CANARIES[0] }, 403], ['finance identidad user ajeno', { databaseUser: CANARIES[0] }, 403],
]) test('wrapper preautoridad sin host/motivo/variables ni canarios ' + name, async () => {
  const h = harness({ ...options, env: { ...poisonedEnv(), ...options.env }, body: CANARIES[0], responseHeaders: poisonedHeaders, http: async () => { throw poisonedError('ENOTFOUND'); } });
  await check(h, status); assert.equal(h.calls.length, 0); assert.deepEqual(h.delays, []);
});
test('acting headers y método/body rechazados aun con canarios técnicos disponibles', async () => {
  const h = harness({ env: poisonedEnv(), body: CANARIES[0], responseHeaders: poisonedHeaders });
  await check(h, 403, 'no conecta', null, h.request('?diagnostico=isp', { 'x-io-acting-session': CANARIES[1] }));
  await check(h, 405, 'no conecta', null, h.request('?diagnostico=isp', {}, 'POST'));
  await check(h, 403, 'no conecta', null, { method: 'GET', url: h.request().url, headers: new Headers(), body: CANARIES[0] });
  assert.equal(h.calls.length, 0);
});
test('fuentes cerradas ampliadas: manual, sin header/body/error raw DTO ni artefactos', () => {
  assert.match(coreSource, /redirect: 'manual'/); assert.doesNotMatch(coreSource, /redirect: 'follow'|server\s*\)\s*===\s*'cloudflare'/);
  assert.doesNotMatch(coreSource, /error\.(message|stack)|cause\.(message|stack|url)|response\.text\(|headers\.entries\(/);
  assert.equal((coreSource.match(/export function/g) || []).length, 1); // Existing API only.
  assert.equal((routeSource.match(/await diagnoseProductionIsp\(/g) || []).length, 1);
  assert.ok(routeSource.indexOf('if (!allowed)') < routeSource.indexOf('await diagnoseProductionIsp('));
  assert.ok(routeSource.indexOf('SET TRANSACTION READ ONLY') < routeSource.indexOf('await assertFinanceRuntimeReady(tx)'));
  assert.ok(routeSource.indexOf('await assertFinanceRuntimeReady(tx)') < routeSource.indexOf('tx.usuarioAdmin.findUnique'));
});

test('proxy main3ab3 idéntico al original d55: hint nativo sin nueva autoridad', () => {
  const current = execFileSync('git', ['show', `${canonicalTree}:proxy.js`], { cwd: repo, encoding: 'utf8' });
  const original = execFileSync('git', ['show', `${originalProxyTree}:proxy.js`], { cwd: repo, encoding: 'utf8' });
  assert.equal(current, original);
  assert.match(current, /trustedHeaders\.set\(ADMIN_RENDER_SURFACE_HEADER, adminRenderSurface\(/);
  assert.match(current, /NextResponse\.next\(\{ request: \{ headers \} \}\)/);
  const hint = execFileSync('git', ['show', `${canonicalTree}:lib/admin-render-surface.ts`], { cwd: repo, encoding: 'utf8' });
  assert.match(hint, /ADMIN_RENDER_SURFACE_HEADER = 'x-io-admin-render-surface'/);
});
test('causa reproducida: proxy real añade hint y wrapper main anterior devuelve 403 generic antes de ISP', async () => {
  const h = proxyHarness({ wrapperSource: beforeFixSource });
  const dispatch = await h.proxy.proxy(h.request);
  assert.equal(dispatch.headers.get('x-middleware-next'), '1');
  assert.equal(h.request.headers.has('x-io-admin-render-surface'), false);
  assert.equal(h.forwardedHeaders().get('x-io-admin-render-surface'), 'default');
  const canonical = h.moduleAt('app/api/admin/finanzas/facturas-emitidas/route.ts');
  await check({ ...h.helperHarness, route: canonical }, 403, 'no conecta', null, h.forwardedRequest());
  assert.equal(h.helperCalls(), 1); assert.equal(h.helperHarness.calls.length, 0);
  assert.equal(h.helperHarness.events.join(','), 'session');
});
for (const [header, value] of [
  ['x-io-admin-render-surface', 'api'],
  ['X-IO-ADMIN-RENDER-SURFACE', CANARIES[1]],
  ['x-io-admin-render-surface', ''],
]) test('hint exacto no autoritativo permite SA vivo: ' + header + ':' + (value === 'api' ? 'api' : value ? 'canario' : 'vacío'), async () => {
  const h = harness();
  await check(h, 200, 'conecta', 200, h.request('?diagnostico=isp', { [header]: value }));
  assert.equal(h.calls.length, 1);
  assert.equal(h.events.join(','), 'session,transaction,read-only,native-identity,live-admin,read-only-commit');
});
test('proxy real reemplaza api de navegador por hint nativo y accessor no permite fabricar cabeceras', async () => {
  const h = proxyHarness({ requestHeaders: { 'X-IO-ADMIN-RENDER-SURFACE': 'api' } });
  const dispatch = await h.proxy.proxy(h.request); assert.equal(dispatch.headers.get('x-middleware-next'), '1');
  assert.equal(h.request.headers.get('x-io-admin-render-surface'), 'api');
  const copy = h.forwardedHeaders(); assert.equal(copy.get('x-io-admin-render-surface'), 'default');
  copy.set('x-io-admin-render-surface', CANARIES[1]);
  assert.equal(h.forwardedHeaders().get('x-io-admin-render-surface'), 'default');
  const canonical = h.moduleAt('app/api/admin/finanzas/facturas-emitidas/route.ts');
  await check({ ...h.helperHarness, route: canonical }, 200, 'conecta', 200, h.forwardedRequest());
  assert.equal(h.helperCalls(), 1); assert.equal(h.helperHarness.calls.length, 1);
});
for (const [name, options, headers, status, early] of [
  ['JWT SA falso, rol vivo VISOR', { role: 'VISOR', session: { user: { id: '3', userType: 'admin', role: 'SUPER_ADMIN' } } }, {}, 403, false],
  ['SA inactivo en lectura viva del handler', { active: false }, {}, 403, false],
  ['sin sesión del handler', { session: null }, {}, 401, true],
  ['acting en sesión', { session: { user: { id: '3', userType: 'admin' }, acting: CANARIES[1] } }, {}, 403, true],
  ['acting en usuario', { session: { user: { id: '3', userType: 'admin', impersonation: CANARIES[1] } } }, {}, 403, true],
  ['acting header', {}, { 'x-acting-as': CANARIES[1] }, 403, true],
  ['prefetch next-router', {}, { 'next-router-prefetch': '1' }, 403, false],
  ['prefetch purpose', {}, { purpose: 'prefetch' }, 403, false],
  ['prefetch sec-purpose', {}, { 'sec-purpose': 'prefetch;prerender' }, 403, false],
  ['vecina identidad admin', {}, { 'x-io-admin-id': CANARIES[1] }, 403, true],
  ['vecina render-surface-other', {}, { 'x-io-admin-render-surface-other': CANARIES[1] }, 403, true],
]) test('proxy -> GET real: hint no salva ' + name, async () => {
  // The handler independently re-reads session/admin; a proxy snapshot is not authority.
  const h = proxyHarness({ ...options, proxyRole: 'SUPER_ADMIN', requestHeaders: { 'x-io-admin-render-surface': 'api', ...headers } });
  const dispatch = await h.proxy.proxy(h.request); assert.equal(dispatch.headers.get('x-middleware-next'), '1');
  assert.equal(h.forwardedHeaders().get('x-io-admin-render-surface'), 'default');
  for (const [key, value] of Object.entries(headers)) assert.equal(h.forwardedHeaders().get(key), value);
  const canonical = h.moduleAt('app/api/admin/finanzas/facturas-emitidas/route.ts');
  await check({ ...h.helperHarness, route: canonical }, status, 'no conecta', null, h.forwardedRequest());
  assert.equal(h.helperCalls(), 1); assert.equal(h.helperHarness.calls.length, 0); assert.deepEqual(h.helperHarness.delays, []);
  assert.equal(h.helperHarness.events.join(','), early ? 'session' : 'session,transaction,read-only,native-identity,live-admin,read-only-commit');
});
test('hint api tampoco autentica en proxy: sin token, sin dispatch ni GET', async () => {
  const h = proxyHarness({ token: null, requestHeaders: { 'x-io-admin-render-surface': 'api' } });
  const response = await h.proxy.proxy(h.request); assert.equal(response.status, 401);
  assertSafeSerialized(await response.text()); assert.equal(h.forwardedHeaders(), null);
  assert.equal(h.helperCalls(), 0); assert.equal(h.helperHarness.calls.length, 0);
});
test('hint api no salva SA inactivo en proxy: sin dispatch ni GET', async () => {
  const h = proxyHarness({ proxyActive: false, requestHeaders: { 'x-io-admin-render-surface': 'api' } });
  const response = await h.proxy.proxy(h.request); assert.equal(response.status, 401);
  assertSafeSerialized(await response.text()); assert.equal(h.forwardedHeaders(), null);
  assert.equal(h.helperCalls(), 0); assert.equal(h.helperHarness.calls.length, 0);
});
test('proxy -> GET real -> error ISP con secretos: DTO cerrado sin canarios', async () => {
  const h = proxyHarness({ env: poisonedEnv(), requestHeaders: { 'x-io-admin-render-surface': CANARIES[1] }, http: async () => { throw poisonedError('ENOTFOUND'); } });
  const dispatch = await h.proxy.proxy(h.request); assert.equal(dispatch.headers.get('x-middleware-next'), '1');
  assert.equal(h.forwardedHeaders().get('x-io-admin-render-surface'), 'default');
  const canonical = h.moduleAt('app/api/admin/finanzas/facturas-emitidas/route.ts');
  await check({ ...h.helperHarness, route: canonical }, 200, 'no conecta', null, h.forwardedRequest(), 'DNS');
  assert.equal(h.helperCalls(), 1); assert.equal(h.helperHarness.calls.length, 1);
});
test('exclusión exacta de nombre: no lectura del valor, no relajación del filtro ni SA/read-only/no-acting', () => {
  assert.match(routeSource, /if \(key\.toLowerCase\(\) === 'x-io-admin-render-surface'\) continue/);
  assert.doesNotMatch(routeSource, /headers\.(get|has)\(['"]x-io-admin-render-surface/);
  assert.match(routeSource, /\^x-io-\(actor\|target\|admin\|effective\|user\)\(-\|\$\)/);
  assert.match(routeSource, /admin\?\.id === id && admin\.activo === true && admin\.rol === 'SUPER_ADMIN'/);
  assert.match(routeSource, /actingSession\(session\) \|\| actingSession\(session\.user\)/);
  assert.match(routeSource, /SET TRANSACTION READ ONLY/);
});

const priorCaseCount = cases.length;
assert.equal(priorCaseCount, 222, 'All 222 previous cases, including the 21 PR33 header cases, must remain');
const safePrefix = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' + ' '.repeat(24);
assert.ok(safePrefix.length >= 80);
const loginHtml = (title, extra = '') => safePrefix + '<title>' + title + '</title></head><body>' + extra + '</body></html>';
// No textual payload is permitted, including the former title and first80 fields.
const blankTexts = value => {
  assert.equal(Object.hasOwn(value.respuesta, 'tituloHtml'), false);
  assert.equal(Object.hasOwn(value.respuesta, 'inicioCuerpo'), false);
  assert.ok(Object.entries(value.respuesta).every(([key, entry]) => entry === null || typeof entry !== 'string' || key === 'contentType' || key === 'ruta'));
};
const indicators = body => ({
  longitudCuerpo: Buffer.byteLength(body, 'utf8'),
  contieneFormulario: /<form\b/i.test(body),
  contieneLogin: /login/i.test(body),
  contienePassword: /password|contrasena/i.test(body.normalize('NFD').replace(/[\u0300-\u036f]/g, '')),
  contieneNoEncontrado: /404|not\s+found/i.test(body),
});
function assertIndicators(value, body, bytes = Buffer.byteLength(body, 'utf8')) {
  blankTexts(value);
  for (const [key, expected] of Object.entries({ ...indicators(body), longitudCuerpo: bytes })) assert.equal(value.respuesta[key], expected, key);
}
async function checkMetadata(options, expected, reason = 'RESPUESTA_INVALIDA', status = 200) {
  const h = await checkCore(options, 'no conecta', status, reason);
  assert.deepEqual(JSON.parse(JSON.stringify(h.result.respuesta)), expected);
  const wrapper = harness(options);
  await check(wrapper, 200, 'no conecta', status, wrapper.request(), reason);
  assert.deepEqual(wrapper.lastResult.respuesta, expected);
  assert.equal(h.calls.length, 1); assert.equal(wrapper.calls.length, 1);
  return h;
}
const metadata = (overrides = {}) => ({ contentType: 'text/html', urlFinalAccess: false, redireccionAccess: false, ruta: '/api/clientes', longitudCuerpo: null, contieneFormulario: null, contieneLogin: null, contienePassword: null, contieneNoEncontrado: null, ...overrides });
for (const title of ['Sign in · Cloudflare Access', 'Sign in | Cloudflare Access', 'Sign in ・ Cloudflare Access', 'Login', 'Inicio', 'Inicio de sesión', 'Iniciar sesión', 'ISPGestión', 'Internet Panel', 'Just a moment...', 'Attention Required | Cloudflare', 'Forbidden', 'Unauthorized']) test('metadata HTML 200 título cerrado ' + title, async () => {
  await checkMetadata({ contentType: 'text/html', body: loginHtml(title) }, metadata(indicators(loginHtml(title))));
});
test('metadata Cloudflare login 200 con URL final y Location secretos: sólo indicios, no atribuye', async () => {
  await checkMetadata({ http: async () => {
    const response = new Response(loginHtml('Sign in · Cloudflare Access'), { headers: { 'Content-Type': 'text/html', Location: '/cf-access/login?token=' + CANARIES[1] } });
    Object.defineProperty(response, 'url', { value: 'https://tenant.cloudflareaccess.com/login?email=' + CANARIES[0] + '&secret=' + CANARIES[5] });
    return response;
  } }, metadata({ ...indicators(loginHtml('Sign in · Cloudflare Access')), urlFinalAccess: true, redireccionAccess: true }));
});
for (const [mime, normalized] of [['TEXT/HTML; token=' + CANARIES[1], 'text/html'], ['Application/XHTML+XML; password=' + CANARIES[1], 'application/xhtml+xml'], ['application/x-private-' + CANARIES[1], null], ['text/' + CANARIES[1], null]]) test('MIME normalizado cerrado sin parámetro ni raw ' + normalized, async () => {
  const h = await checkCore({ contentType: mime, body: loginHtml('Login'), responseHeaders: poisonedHeaders }, 'no conecta', 200, 'RESPUESTA_INVALIDA');
  assert.equal(h.result.respuesta.contentType, normalized);
  assertIndicators(h.result, loginHtml('Login'));
});
for (const [mime, reason] of [['application/json; token=' + CANARIES[1], 'OK'], ['application/problem+json; secret=' + CANARIES[1], 'OK'], ['application/vendor+json; secret=' + CANARIES[1], 'OK'], ['application/octet-stream', 'RESPUESTA_INVALIDA']]) test('MIME habitual/vendor conserva JSON <=1 sin preview ' + mime.split(';')[0], async () => {
  const h = await checkCore({ contentType: mime, body: '[{}]' }, reason === 'OK' ? 'conecta' : 'no conecta', 200, reason);
  assertIndicators(h.result, '[{}]'); assert.equal(h.result.respuesta.contentType, mime.startsWith('application/vendor') ? null : mime.split(';')[0]);
});
for (const [url, location, finalFlag, redirectFlag] of [
  ['https://origin.invalid/?next=cloudflareaccess&secret=' + CANARIES[1], '/login?cf-access=' + CANARIES[1], true, true],
  ['https://origin.invalid/cf-access?secret=' + CANARIES[1], '/plain?secret=' + CANARIES[1], true, false],
  ['https://origin.invalid/?secret=' + CANARIES[1], '/CLOUDFLAREACCESS?secret=' + CANARIES[1], false, true],
  ['https://user:' + CANARIES[1] + '@origin.invalid/private?email=' + CANARIES[0], '/private?secret=' + CANARIES[1], false, false],
]) test('flags literales no devuelven URL/Location/query/credentials ' + finalFlag + ':' + redirectFlag, async () => {
  await checkMetadata({ http: async () => { const response = new Response('{bad', { headers: { 'Content-Type': 'application/json', Location: location } }); Object.defineProperty(response, 'url', { value: url }); return response; } }, metadata({ ...indicators('{bad'), contentType: 'application/json', urlFinalAccess: finalFlag, redireccionAccess: redirectFlag }));
});
test('redirected true conserva flags finales pero cero lectura y ningún follow', async () => {
  let reads = 0; let cancels = 0;
  const h = await checkMetadata({ http: async () => ({ status: 200, redirected: true, url: 'https://tenant.cloudflareaccess.com/?secret=' + CANARIES[1], headers: new Headers({ 'Content-Type': 'text/html', Location: '/cf-access?token=' + CANARIES[1] }), body: { locked: false, getReader() { reads++; throw poisonedError(); }, cancel: async () => { cancels++; } } }) }, metadata({ urlFinalAccess: true, redireccionAccess: true }), 'REDIRECCION');
  assert.equal(reads, 0); assert.equal(cancels, 2); assert.equal(h.calls.length, 1);
});
test('302 metadata segura: reads0 cancel1 un GET y motivo original Access', async () => {
  let reads = 0; let cancels = 0;
  const h = harness({ http: async () => ({ status: 302, redirected: false, url: 'https://isp.internetpanel.net/api/clientes?secret=' + CANARIES[1], headers: new Headers({ 'Content-Type': 'text/html; token=' + CANARIES[1], Location: 'https://tenant.cloudflareaccess.com/login?token=' + CANARIES[1] }), body: { locked: false, getReader() { reads++; throw poisonedError(); }, cancel: async () => { cancels++; } } }) });
  await check(h, 200, 'no conecta', 302, h.request(), 'CLOUDFLARE_ACCESS');
  assert.deepEqual(h.lastResult.respuesta, metadata({ redireccionAccess: true })); assert.equal(reads, 0); assert.equal(cancels, 1); assert.equal(h.calls.length, 1);
});
for (const body of ['{"email":"' + CANARIES[0] + '"', JSON.stringify({ error: CANARIES[0], data: [] }), '<!DOCTYPE html><title>Login</title>', '[{"email":"' + CANARIES[0] + '"},{"token":"' + CANARIES[1] + '"}]']) test('JSON nunca recibe títulos ni preview aunque parezca HTML ' + body.length, async () => {
  const h = await checkCore({ body }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(h.result, body);
});
for (const title of ['Unknown private title', CANARIES[0], CANARIES[1], 'Login ' + CANARIES[5], 'person@example.invalid', 'https://private.invalid/token', 'Login<script>secret</script>', 'Login\u202e']) test('título desconocido/PII/control no sale ' + title.length, async () => {
  const h = await checkCore({ contentType: 'text/html', body: loginHtml(title) }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(h.result, loginHtml(title));
});
test('title entity habitual se decodifica antes de allowlist y cribado', async () => {
  await checkMetadata({ contentType: 'text/html', body: loginHtml('Sign in &middot; Cloudflare Access') }, metadata(indicators(loginHtml('Sign in &middot; Cloudflare Access'))));
});
test('HTML login real multilineal: first80 exactos, título conocido, form/input/JS y token posteriores no salen', async () => {
  const prefix = '<!DOCTYPE html>\r\n<html lang="en">\n<head>\n\t<meta charset="utf-8">\r\n' + ' '.repeat(20);
  assert.ok(prefix.length > 80);
  const body = prefix + '<title>\n Sign in &middot;\tCloudflare Access \r\n</title>\n</head>\n<body>\n<form><input type="hidden" name="token" value="' + CANARIES[1] + '"></form>\n<script nonce="' + CANARIES[1] + '">const privateValue="' + CANARIES[0] + '";</script>\n</body></html>';
  await checkMetadata({ env: poisonedEnv(), contentType: 'text/html', body }, metadata(indicators(body)));
});
test('token al carácter100 no anula primeros80 estructurales seguros', async () => {
  const prefix = safePrefix + ' '.repeat(100 - safePrefix.length);
  const h = await checkCore({ contentType: 'text/html', body: prefix + '<form><input name="token" value="' + CANARIES[1] + '"></form><title>Login</title>' }, 'no conecta', 200, 'RESPUESTA_INVALIDA');
  assertIndicators(h.result, prefix + '<form><input name="token" value="' + CANARIES[1] + '"></form><title>Login</title>');
});
for (const candidate of [CANARIES[0], 'Login token=' + CANARIES[1], 'person@example.invalid', 'Login\u202e', 'Login\u0001', '&amp;#x01;Login']) test('title candidato PII/token/control null sin anular prefix seguro ' + candidate.length, async () => {
  const h = await checkCore({ contentType: 'text/html', body: loginHtml(candidate) }, 'no conecta', 200, 'RESPUESTA_INVALIDA');
  assertIndicators(h.result, loginHtml(candidate));
});
for (const character of ['\u0001', '\u000b', '\u007f', '\u200b', '\u202e', '\u2066']) test('prefix control Unicode no HTML null sin anular title seguro ' + character.charCodeAt(0), async () => {
  const body = '<!DOCTYPE html>' + character + '<html lang="en"><head><meta charset="utf-8">' + ' '.repeat(50) + '<title>Login</title>';
  const h = await checkCore({ contentType: 'text/html', body }, 'no conecta', 200, 'RESPUESTA_INVALIDA');
  assertIndicators(h.result, body);
});
test('variable actual coincide con prefix estructural: omite todo inicio no máscara parcial', async () => {
  const h = await checkCore({ env: { ISPGESTION_ADVANCED_PASSWORD: 'utf-8' }, contentType: 'text/html', body: loginHtml('Login') }, 'no conecta', 200, 'RESPUESTA_INVALIDA');
  assertIndicators(h.result, loginHtml('Login'));
});
test('variable actual coincide con title normalizado multilineal: omite todo título', async () => {
  const h = await checkCore({ env: { ISPGESTION_ADVANCED_PASSWORD: 'Sign in · Cloudflare Access' }, contentType: 'text/html', body: loginHtml('Sign in \n·\tCloudflare Access') }, 'no conecta', 200, 'RESPUESTA_INVALIDA');
  assertIndicators(h.result, loginHtml('Sign in \n·\tCloudflare Access'));
});
for (const title of ['Login', 'Sign in · Cloudflare Access', 'ISPGestión', 'Internet Panel']) test('título conocido igual variable actual se omite completo ' + title, async () => {
  const h = await checkCore({ env: { ISPGESTION_ADVANCED_PASSWORD: title }, contentType: 'text/html', body: loginHtml(title) }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(h.result, loginHtml(title));
});
const reflectionEnv = { ISPGESTION_ADVANCED_USER: 'alpha.private+@invalid.test', ISPGESTION_ADVANCED_PASSWORD: 's3cr3t/with+chars=', ISPGESTION_CF_ACCESS_CLIENT_ID: 'client.private+id/23', ISPGESTION_CF_ACCESS_CLIENT_SECRET: 'private.access+secret/47' };
const reflectedForms = secretForms(reflectionEnv);
for (const [index, form] of reflectedForms.entries()) test('reflejo actual raw/URL/b64/entity fuera de campos nunca emitido ' + index, async () => {
  const h = await checkCore({ env: reflectionEnv, contentType: 'text/html', body: loginHtml('Login', form) }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(h.result, loginHtml('Login', form));
  const title = await checkCore({ env: reflectionEnv, contentType: 'text/html', body: loginHtml(form) }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(title.result, loginHtml(form));
  const prefix = await checkCore({ env: reflectionEnv, contentType: 'text/html', body: '<!DOCTYPE html><html lang="' + form + '"><head><title>Login</title></head></html>' }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(prefix.result, '<!DOCTYPE html><html lang="' + form + '"><head><title>Login</title></head></html>');
});
for (const form of [CANARIES[5], Buffer.from(CANARIES[5]).toString('base64'), [...CANARIES[5]].map(char => '&#' + char.charCodeAt(0) + ';').join(''), [...CANARIES[5]].map(char => '&#x' + char.charCodeAt(0).toString(16) + ';').join(''), encodeURIComponent(CANARIES[5]), [...CANARIES[5]].map(char => '%' + char.charCodeAt(0).toString(16)).join(''), [...CANARIES[5]].map(char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0')).join('')]) test('secreto reflejado dentro title/prefix nunca parcialmente mascarado ' + form.length, async () => {
  const title = await checkCore({ env: poisonedEnv(), contentType: 'text/html', body: loginHtml(form) }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(title.result, loginHtml(form));
  const prefix = await checkCore({ env: poisonedEnv(), contentType: 'text/html', body: '<!DOCTYPE html><html lang="' + form + '"><head><title>Login</title></head></html>' }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(prefix.result, '<!DOCTYPE html><html lang="' + form + '"><head><title>Login</title></head></html>');
});
for (const extra of ['<script>const privateValue="' + CANARIES[1] + '";</script>', '<form><input value="' + CANARIES[1] + '"></form>', '<meta nonce="' + CANARIES[1] + '">', '<a href="https://private.invalid/?token=' + CANARIES[1] + '">x</a>', '<img src="' + CANARIES[1] + '">', 'token=' + CANARIES[1], 'session=' + CANARIES[1], 'authorization=Basic private', 'person@example.invalid', 'A'.repeat(100), '\u0001', '&amp;#x01;']) test('scripts/form/nonce/atributos/blobs/control posteriores nunca salen ' + extra.length, async () => {
  const h = await checkCore({ contentType: 'text/html', body: loginHtml('Login', extra) }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(h.result, loginHtml('Login', extra));
});
for (const suffix of ['lang="' + CANARIES[5] + '"', 'nonce="' + CANARIES[1] + '"', 'token="' + CANARIES[1] + '"', 'lang="abcdefgh-secret"', 'data-value="' + CANARIES[0] + '"']) test('borde80 no devuelve valor/atributo partido ' + suffix.split('=')[0], async () => {
  const body = '<!DOCTYPE html>' + ' '.repeat(55) + '<html ' + suffix + '><head><title>Login</title></head></html>';
  const h = await checkCore({ env: poisonedEnv(), contentType: 'text/html', body }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(h.result, body);
});
for (const lang of ['xy', 'abc-secret', 'en-abcdef12']) test('lang no habitual cerrado, no se publica valor arbitrario ' + lang.length, async () => {
  const body = '<!DOCTYPE html><html lang="' + lang + '"><head><meta charset="utf-8">' + ' '.repeat(50) + '<title>Login</title></head></html>';
  const h = await checkCore({ contentType: 'text/html', body }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(h.result, body);
});
for (const body of ['Forbidden', 'Unauthorized', 'Access denied', 'Bad Gateway', 'Service Unavailable', 'Internal Server Error']) test('texto error exacto cerrado ' + body, async () => {
  await checkMetadata({ contentType: 'text/plain', body }, metadata({ contentType: 'text/plain', ...indicators(body) }));
});
for (const body of ['Forbidden: ' + CANARIES[0], 'Unauthorized token=' + CANARIES[1], 'Unknown error', 'Login', '[]', '<title>Login</title>']) test('texto arbitrario desconocido null ' + body.length, async () => {
  const h = await checkCore({ contentType: 'text/plain', body }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(h.result, body);
});
test('no JSON 100KB excedido omite texto incluso con prefijo seguro', async () => {
  const h = await checkCore({ contentType: 'text/html', body: loginHtml('Login') + ' '.repeat(100001) }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); blankTexts(h.result); assert.deepEqual(JSON.parse(JSON.stringify(h.result.respuesta)), metadata());
});
test('timeout tras headers conserva sólo metadata segura sin texto', async () => {
  const h = await checkCore({ fastTimeout: true, http: async () => new Response(new ReadableStream({ start() {} }), { headers: { 'Content-Type': 'text/html; token=' + CANARIES[1], Location: '/cf-access?secret=' + CANARIES[1] } }) }, 'no conecta', 200, 'TIMEOUT');
  assert.deepEqual(JSON.parse(JSON.stringify(h.result.respuesta)), metadata({ redireccionAccess: true })); assert.equal(h.signals[0].aborted, true);
});
test('metadata ausente antes de recibir HTTP con variables ausentes/transporte/timeout', async () => {
  for (const [options, reason] of [[{ env: { ISPGESTION_ADVANCED_PASSWORD: '' } }, 'VARIABLE_AUSENTE'], [{ http: async () => { throw poisonedError(); } }, 'ERROR_RED'], [{ fastTimeout: true, http: () => new Promise(() => {}) }, 'TIMEOUT']]) {
    const h = await checkCore(options, 'no conecta', null, reason); assert.equal(Object.hasOwn(h.result, 'respuesta'), false);
  }
});
test('HTTP201 no lee body ni cambia motivo ni acepta login/title', async () => {
  let reads = 0; let cancels = 0;
  const h = await checkCore({ http: async () => ({ status: 201, redirected: false, headers: new Headers({ 'Content-Type': 'text/html' }), body: { locked: false, getReader() { reads++; throw poisonedError(); }, cancel: async () => { cancels++; } } }) }, 'no conecta', 201, 'HTTP');
  blankTexts(h.result); assert.deepEqual(JSON.parse(JSON.stringify(h.result.respuesta)), metadata()); assert.equal(reads, 0); assert.equal(cancels, 1);
});

// Legacy labels are retained for traceability; title/prefix cases now require
// their ABSENCE and exact indicators, not the former textual allowlists.
const pr34CaseCount = cases.length - priorCaseCount;
assert.equal(pr34CaseCount, 152, 'All 152 PR34 cases must remain');
const preservedCaseNames = cases.map(([name]) => name);
assert.equal(preservedCaseNames.length, 374);
test('round5 conserva exactamente los 374 nombres previos y los 222 anteriores', () => {
  const original = execFileSync('git', ['show', 'HEAD:scripts/test-isp-production-diagnostic.cjs'], { cwd: repo, encoding: 'utf8' });
  const registration = original.slice(0, original.lastIndexOf('\n(async () => {'));
  assert.ok(registration.length > 0);
  const baseline = { exports: {} };
  vm.runInNewContext(registration + '\nmodule.exports = cases.map(([name]) => name);', { require, __dirname, module: baseline, Buffer, Response });
  assert.deepEqual(preservedCaseNames, Array.from(baseline.exports));
  assert.equal(priorCaseCount, 222); assert.equal(pr34CaseCount, 152);
});
test('round5 JSON array text/html observado conecta estricto sin textos y con indicadores', async () => {
  const body = JSON.stringify([{ nombre: CANARIES[0], detalle: '<FORM> LOGIN contraseña 404' }]);
  for (const contentType of ['text/html', 'TEXT/HTML; charset=utf-8']) {
    const h = await checkCore({ body, contentType }, 'conecta', 200, 'OK');
    assertIndicators(h.result, body);
    assert.equal(h.result.respuesta.contieneFormulario, true); assert.equal(h.result.respuesta.contieneLogin, true);
    assert.equal(h.result.respuesta.contienePassword, true); assert.equal(h.result.respuesta.contieneNoEncontrado, true);
    const wrapper = harness({ body, contentType }); await check(wrapper, 200, 'conecta', 200); assertIndicators(wrapper.lastResult, body);
  }
});
test('round5 HTML login real inválido indica form login password sin atribuir Access', async () => {
  for (const password of ['PASSWORD', 'CONTRASEÑA', 'contrasena', 'contrasen\u0303a']) {
    const body = loginHtml('LoGiN', '<FoRm action="/private"><input type="' + password + '" value="' + CANARIES[1] + '"></form>');
    const h = await checkMetadata({ contentType: 'text/html', body }, metadata({ ...indicators(body), contieneFormulario: true, contieneLogin: true, contienePassword: true, contieneNoEncontrado: false }));
    assert.equal(h.result.motivo, 'RESPUESTA_INVALIDA');
  }
});
test('round5 HTML404 y not found con whitespace indican presencia sin cambiar motivo', async () => {
  for (const marker of ['404', 'NOT \t\r\n FOUND']) {
    const body = '<html><body>' + marker + '</body></html>';
    await checkMetadata({ contentType: 'text/html', body }, metadata({ ...indicators(body), contieneNoEncontrado: true }));
  }
});
test('round5 HTML real sin indicadores y boundary form no conecta con flags false', async () => {
  for (const body of ['<!DOCTYPE html><html><body>Welcome</body></html>', '<html><formal>Welcome</formal><format>data</format></html>']) {
    await checkMetadata({ contentType: 'text/html', body }, metadata({ ...indicators(body), contieneFormulario: false, contieneLogin: false, contienePassword: false, contieneNoEncontrado: false }));
  }
});
test('round5 vacío completo bytes0 frente a cuerpo no leído null', async () => {
  await checkMetadata({ contentType: 'text/html', body: '' }, metadata({ longitudCuerpo: 0, contieneFormulario: false, contieneLogin: false, contienePassword: false, contieneNoEncontrado: false }));
  const h = await checkCore({ http: async () => new Response(null, { headers: { 'Content-Type': 'text/html' } }) }, 'no conecta', 200, 'RESPUESTA_INVALIDA');
  assert.deepEqual(JSON.parse(JSON.stringify(h.result.respuesta)), metadata());
});
test('round5 longitud exacta UTF8 y chunks cortados dentro de un carácter multibyte', async () => {
  const body = JSON.stringify([{ detalle: 'ñé😀' }]); const bytes = Buffer.from(body, 'utf8');
  assert.ok(bytes.length > body.length);
  for (const prefix of [Buffer.alloc(0), Buffer.from([0xef, 0xbb, 0xbf])]) {
    const data = Buffer.concat([prefix, bytes]);
    const h = await checkCore({ http: async () => new Response(new ReadableStream({ start(controller) { for (const byte of data) controller.enqueue(Uint8Array.of(byte)); controller.close(); } }), { headers: { 'Content-Type': 'text/html' } }) }, 'conecta', 200, 'OK');
    assertIndicators(h.result, body, data.length);
    assert.equal(h.result.respuesta.longitudCuerpo, data.length);
  }
});
test('round5 chunks límite100KB exacto y exceso o lectura incompleta dejan null', async () => {
  const body = '["' + 'x'.repeat(99996) + '"]'; const bytes = Buffer.from(body);
  for (const extra of [false, true]) {
    let reads = 0; let cancels = 0;
    const h = await checkCore({ http: async () => ({ status: 200, redirected: false, headers: new Headers({ 'Content-Type': 'text/html' }), body: { getReader: () => ({ read: async () => {
      reads++; if (reads === 1) return { value: bytes.subarray(0, 50000), done: false };
      if (reads === 2) return { value: bytes.subarray(50000), done: false };
      if (reads === 3 && extra) return { value: Uint8Array.of(32), done: false };
      return { done: true };
    }, cancel: async () => { cancels++; } }) } }) }, extra ? 'no conecta' : 'conecta', 200, extra ? 'RESPUESTA_INVALIDA' : 'OK');
    if (extra) assert.deepEqual(JSON.parse(JSON.stringify(h.result.respuesta)), metadata()); else assertIndicators(h.result, body);
    assert.equal(reads, 3); assert.equal(cancels, 1);
  }
  const incomplete = await checkCore({ http: async () => ({ status: 200, headers: new Headers({ 'Content-Type': 'text/html' }), body: { getReader: () => ({ read: (() => { let reads = 0; return async () => { if (!reads++) return { value: Buffer.from('<form>login'), done: false }; throw poisonedError('ENOTFOUND'); }; })(), cancel: async () => {} }) } }) }, 'no conecta', 200, 'DNS');
  assert.deepEqual(JSON.parse(JSON.stringify(incomplete.result.respuesta)), metadata());
});
test('round5 invalidUTF8 y content-length excesivo o inválido dejan todos indicadores null', async () => {
  for (const options of [
    { http: async () => new Response(new Uint8Array([0xc3, 0x28]), { headers: { 'Content-Type': 'text/html' } }) },
    { contentType: 'text/html', responseHeaders: { 'Content-Length': '100001' } },
    { contentType: 'text/html', responseHeaders: { 'Content-Length': '-1' } },
  ]) {
    const h = await checkCore(options, 'no conecta', 200, 'RESPUESTA_INVALIDA');
    assert.deepEqual(JSON.parse(JSON.stringify(h.result.respuesta)), metadata());
  }
});
test('round5 MIME desconocido XHTML y plain no aceptan JSON estricto', async () => {
  for (const contentType of ['application/x-unknown', 'application/xhtml+xml', 'text/plain', 'application/octet-stream']) {
    const h = await checkCore({ contentType, body: '[{}]' }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(h.result, '[{}]');
  }
});
test('round5 JSON text/html error malformado HTML y más de1 registro siempre invalid', async () => {
  for (const body of ['{bad', '{"error":"private","data":[{}]}', '{"errores":["private"],"data":[{}]}', '{"success":false,"data":[{}]}', '{"ok":false,"data":[{}]}', '[{},{}]', '{}', '<html><body>login</body></html>']) {
    const h = await checkCore({ contentType: 'text/html', body }, 'no conecta', 200, 'RESPUESTA_INVALIDA'); assertIndicators(h.result, body);
  }
});
test('round5 URLASC igual targetStage y AcceptJSON existentes sin nuevos endpoints', async () => {
  const h = await checkCore({}, 'conecta', 200, 'OK');
  assert.equal(h.calls[0].url, 'https://isp.internetpanel.net/api/clientes?mostrar=1&pagina=1&orden=ASC');
  assert.match(coreSource, /Accept: 'application\/json'/);
  assert.doesNotMatch(coreSource, /orden=id|tituloHtml|inicioCuerpo|SAFE_TITLES|SAFE_ERRORS|safeCandidate|decodedForScreening/);
  assert.equal((coreSource.match(/https:\/\/isp\.internetpanel\.net\/api\//g) || []).length, 1);
});
const addedCaseCount = cases.length - preservedCaseNames.length;
assert.equal(addedCaseCount, 12, 'Only 12 directed round5 cases are added');

(async () => {
  let failures = 0;
  for (const [name, fn] of cases) {
    try { await fn(); process.stdout.write('OK ' + name + '\n'); }
    catch (error) { failures++; process.stdout.write('FAIL ' + name + ': ' + error.message + '\n'); }
  }
  // Stdout only, no public JSON, result files or other artifacts.
  process.stdout.write(`TOTAL ${cases.length} | PASS ${cases.length - failures} | FAIL ${failures} | originales ${originalCaseCount} | anteriores ${priorCaseCount} | PR34 ${pr34CaseCount} | nombres preservados ${preservedCaseNames.length} | añadidos ${addedCaseCount} | red real 0 | auth/DB vivos no certificados\n`);
  process.exitCode = failures ? 1 : 0;
})();
