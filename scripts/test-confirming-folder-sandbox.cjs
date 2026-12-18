'use strict';

// Run from any cwd; never loads .env, handlers, a real database or a network client.
// NODE_PATH=/home/ubuntu/rentabilidad-20261124/validation-phase1-stage-native-20261217/node_modules \
// CONFIRMING_QA_SOURCE_ROOT=/absolute/source/root node --test scripts/test-confirming-folder-sandbox.cjs
// Default source root is this script's repository root. Session/DB/policy modules
// are synthetic; the sandbox, bounded JSON reader and middleware control flow
// are taken verbatim from that root's proxy.js, not reimplemented below.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { test, beforeEach, after } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
const { NextRequest, NextResponse } = require('next/server');

const SOURCE_ROOT = path.resolve(process.env.CONFIRMING_QA_SOURCE_ROOT || path.join(__dirname, '..'));
const SOURCE_FILE = path.join(SOURCE_ROOT, 'proxy.js');
const source = readFileSync(SOURCE_FILE, 'utf8');
const ast = ts.createSourceFile(SOURCE_FILE, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
const proxyNode = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'proxy');
const readerNode = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'area4JsonCommand');
assert.ok(proxyNode?.body && readerNode, 'proxy y area4JsonCommand reales deben existir');
const sandboxNode = proxyNode.body.statements.find(node => ts.isIfStatement(node)
  && node.expression.getText(ast).includes("process.env.FINANCE_STAGING_SANDBOX === '1'")
  && node.expression.getText(ast).includes("request.nextUrl.pathname.startsWith('/api/')"));
assert.ok(sandboxNode, 'no se encontró el if sandbox de APIs real');
const sandboxText = sandboxNode.getText(ast);
const readerText = readerNode.getText(ast);
const TARGET = '/api/admin/clientes/ggcc/draxton/finanzas';
const ACTION = 'leer_liquidaciones_onedrive';
const ORIGIN = 'https://confirming.example.test';
const EXACT = JSON.stringify({ action: ACTION });
const CONTINUE = 'REAL_SANDBOX_FELL_THROUGH';
const STAGE = {
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0',
  FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', FINANCE_BACKGROUND_SYNC_ENABLED: '0',
  FINANCE_ONEDRIVE_SYNC_ENABLED: '0', FINANCE_ISP_SYNC_ENABLED: '0',
  FINANCE_MODEL_PRODUCTION_ENABLED: '0', AREA4_OWNER_USER_ID: '3',
};
const env = {};
const state = {};
let checks = 0;
let originalBodiesChecked = 0;

// Deliberately narrow stubs: any unlisted dependency throws, never imports I/O.
const database = {
  usuarioAdmin: { findUnique: async ({ where }) => {
    state.projections++;
    return state.principal && where.id === state.principal.id ? { ...state.principal } : null;
  } },
};
const registry = {
  area4RegisteredSurfaceArea: () => 'admin.finanzas.ggcc_draxton',
  area4RegisteredSurface: () => ({ baseline: true, surface: {} }),
  area4SectionByKey: () => null,
};
const policy = {
  isArea4Owner: () => false,
  isArea4OwnerOnlyArea: () => false,
  area4FinanceModuleAllows: () => true,
  isArea4MissingAdoptionColumn: () => false,
  evaluateArea4Capability: input => {
    state.matrixChecks.push(input);
    return state.matrixAllowed;
  },
};
const requestPolicy = {
  area4CanReadOwnPermissionSnapshot: () => false,
  area4CommandBodyLimit: () => 256,
  area4RequestCapabilities: () => ['lectura'],
};
const m365 = {
  isM365LegacyLocalActivity: () => false,
  m365LegacyLocalSandboxEnabled: () => false,
  m365LegacyMailRouteFromPath: () => null,
  m365LegacyPendingBody: () => ({ code: 'SYNTHETIC_M365_PENDING' }),
};
function stubRequire(name) {
  state.imports.add(name);
  if (name === 'next/server') return { NextRequest, NextResponse };
  if (name === './lib/admin-render-surface') return {
    ADMIN_RENDER_SURFACE_HEADER: 'x-qa-admin-render-surface', adminRenderSurface: () => 'synthetic',
  };
  if (name === './lib/finanzas/conciliar-runtime') return { conciliarRuntimeConfigured: () => null };
  if (name === './lib/high-risk-api-policy') return { highRiskApiRequirement: () => null };
  if (name === './lib/altas/contrato-access') return { hasAltaContractCapability: () => false };
  if (name === './lib/m365-legacy-policy') return m365;
  if (name === 'next-auth/jwt') return { getToken: async () => { state.tokenChecks++; return state.token; } };
  if (name === '@/lib/prisma') return { default: database };
  if (name === '@/lib/area4/section-registry') return registry;
  if (name === '@/lib/area4/policy') return policy;
  if (name === '@/lib/area4/request-policy') return requestPolicy;
  if (name === '@/lib/area4/payroll-access') return { area4PayrollSurface: () => false };
  if (name === '@/lib/area4/crm-staging-import') return {
    area4CrmStagingImportEnabled: () => false, area4CrmStagingImportContract: () => null,
  };
  if (name === '@/lib/finanzas/easy-access-profile') return { isEasyOnlyFinanceUser: async () => false };
  if (name === '@/lib/finanzas/easy-access-core') return {
    easyOnlyRequestAllowed: () => false, EASY_ONLY_HOME: '/admin/finanzas/modo-facil',
  };
  if (name === '@/lib/impersonation-policy') return { IMPERSONATION_UUID: /^[0-9a-f-]{36}$/i };
  if (name === '@/lib/impersonation') return {
    nextAuthSessionCookieName: () => 'next-auth.session-token',
    readImpersonationClaims: token => token?.impersonation || null,
  };
  if (name === '@/lib/impersonation-context') return {};
  throw new Error(`Unexpected dependency in confirming-only VM: ${name}`);
}
function compile(text) {
  return ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}
function load(text, name) {
  const mod = { exports: {} };
  vm.runInNewContext(compile(text), {
    module: mod, exports: mod.exports, require: stubRequire, process: { env },
    console: { info() {}, warn() {}, error() {} },
    Headers, URL, URLSearchParams, performance, TextDecoder, TextEncoder,
    Request, Response, ReadableStream, Buffer, Uint8Array, ArrayBuffer, JSON, atob,
    recordRead: maximumBytes => state.readerLimits.push(maximumBytes),
  }, { filename: `${SOURCE_FILE}:${name}` });
  return mod.exports;
}
// Instrumentation observes calls but delegates every byte/type/JSON decision to
// the ORIGINAL function. The original sandbox statement is not rewritten.
const instrumentReader = `
const originalQaReader = area4JsonCommand;
area4JsonCommand = async function(request, maximumBytes) {
  recordRead(maximumBytes);
  return originalQaReader(request, maximumBytes);
};
`;
Object.assign(state, { imports: new Set() });
const sandbox = load(`
const { NextResponse } = require('next/server');
const { isM365LegacyLocalActivity, m365LegacyLocalSandboxEnabled,
  m365LegacyMailRouteFromPath, m365LegacyPendingBody } = require('./lib/m365-legacy-policy');
const isAuthorizedP2Path = () => false;
${readerText}
${instrumentReader}
module.exports.run = async function(request) {
${sandboxText}
return ${JSON.stringify(CONTINUE)};
};
`, 'sandbox');
const full = load(`${source}\n${instrumentReader}`, 'full');

beforeEach(() => {
  for (const key of Object.keys(env)) delete env[key];
  Object.assign(env, STAGE);
  Object.assign(state, {
    token: { id: '3', userType: 'admin', role: 'VISOR' },
    principal: { id: 3, activo: true, rol: 'VISOR', roles: [], permisosArea4Vivos: true,
      permisos: [{ lectura: true, escritura: false, confirmar: false, exportar: false,
        area: { codigo: 'admin.finanzas.ggcc_draxton' } }] },
    matrixAllowed: true, matrixChecks: [], projections: 0, tokenChecks: 0,
    readerLimits: [], imports: new Set(),
  });
});
function wire(raw = EXACT, contentType = 'application/json') {
  return { body: Buffer.from(raw), contentType };
}
async function invoke({ route = TARGET, method = 'POST', payload = wire(), headers = {},
  protocol = 'https:', complete = false } = {}) {
  const requestHeaders = new Headers({ origin: `${protocol}//confirming.example.test`,
    ...(payload ? { 'content-type': payload.contentType } : {}), ...headers });
  for (const [key, value] of Object.entries(headers)) if (value === null) requestHeaders.delete(key);
  const request = new NextRequest(`${protocol}//confirming.example.test${route}`, {
    method, headers: requestHeaders, ...(payload ? { body: new Uint8Array(payload.body) } : {}),
  });
  let timer;
  let response;
  try {
    response = await Promise.race([
      complete ? full.proxy(request) : sandbox.run(request),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(
        `UNCONSUMED_CLONE_TIMEOUT ${method} ${route}`)), 3000); }),
    ]);
  } finally { clearTimeout(timer); }
  assert.equal(request.bodyUsed, false, 'el guard no consume el cuerpo destinado al handler');
  if (payload) {
    assert.deepEqual(Buffer.from(await request.arrayBuffer()), payload.body,
      'el cuerpo original queda intacto y legible después del guard');
    originalBodiesChecked++;
  }
  checks++;
  return response;
}
async function blocked(options = {}) {
  const response = await invoke(options);
  assert.notEqual(response, CONTINUE, 'un POST no autorizado no puede caer fuera del sandbox');
  assert.equal(response.status, 403);
  assert.notEqual(response.headers.get('x-middleware-next'), '1');
  assert.deepEqual(await response.json(), {
    error: 'En pruebas este botón no está activo.', codigo: 'FINANCE_EXTERNAL_ACTIONS_DISABLED',
  }, 'contrato global 403 sandbox compatible');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
}
function continues(response) {
  assert.equal(response.headers.get('x-middleware-next'), '1', 'continuación real, no éxito del handler');
}
function denied(response, status) {
  assert.equal(response.status, status);
  assert.notEqual(response.headers.get('x-middleware-next'), '1');
}

test('POST exacto: ejecuta el sandbox REAL y el parser REAL de 256 bytes, conserva el cuerpo', async () => {
  assert.equal(await invoke(), CONTINUE);
  assert.deepEqual(state.readerLimits, [256]);
});
test('mismo objeto único con formato JSON y charset; límite físico de 256 bytes inclusivo', async () => {
  const raw = `${EXACT}${' '.repeat(256 - Buffer.byteLength(EXACT))}`;
  assert.equal(Buffer.byteLength(raw), 256);
  assert.equal(await invoke({ payload: wire(raw, 'application/json; charset=utf-8') }), CONTINUE);
  assert.deepEqual(state.readerLimits, [256]);
});
test('vecinos y slash final no heredan el POST autorizado', async () => {
  for (const route of [`${TARGET}/`, `${TARGET}/vecina`, TARGET.replace('/draxton/', '/otro/'),
    '/api/admin/clientes/ggcc/draxton']) await blocked({ route });
});
test('encodings de path no equivalen a la ruta exacta', async () => {
  for (const route of [TARGET.replace('finanzas', '%66inanzas'),
    TARGET.replace('/draxton/', '%2Fdraxton/'), TARGET.replace('draxton', 'draxt%6fn')]) await blocked({ route });
});
test('PUT/PATCH/DELETE no obtienen la excepción; GET/HEAD/OPTIONS conservan el fast path existente', async () => {
  for (const method of ['PUT', 'PATCH', 'DELETE']) await blocked({ method });
  state.readerLimits.length = 0;
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    assert.equal(await invoke({ method, payload: null }), CONTINUE);
  }
  assert.deepEqual(state.readerLimits, [], 'los métodos seguros no reciben la excepción POST ni parseo');
});
test('query no vacía deniega incluso con action idéntica', async () => {
  for (const route of [`${TARGET}?action=${ACTION}`, `${TARGET}?x=1`]) await blocked({ route });
});
test('otra action o accion en lugar de action no autorizan', async () => {
  for (const body of [{ action: 'importar_liquidaciones' }, { accion: ACTION }, {}]) {
    await blocked({ payload: wire(JSON.stringify(body)) });
  }
});
test('campos extra deniegan aunque el comando principal sea exacto', async () => {
  for (const body of [{ action: ACTION, extra: true }, { action: ACTION, accion: ACTION }]) {
    await blocked({ payload: wire(JSON.stringify(body)) });
  }
});
test('rutas de importación y sync-confirmings legacy siguen cerradas', async () => {
  for (const route of [`${TARGET}/importar`, '/api/admin/finanzas/clientes/ggcc-draxton/sync-confirmings']) {
    await blocked({ route });
  }
});
test('NULL y array nunca son el objeto de comando único', async () => {
  for (const raw of ['null', `[{"action":"${ACTION}"}]`]) await blocked({ payload: wire(raw) });
});
test('multipart no JSON denegado sin consumir el cuerpo', async () => {
  await blocked({ payload: wire('--qa--\r\n', 'multipart/form-data; boundary=qa') });
  assert.deepEqual(state.readerLimits, [256]);
});
test('JSON malformed y cuerpo ausente no autorizan', async () => {
  await blocked({ payload: wire('{"action":') });
  await blocked({ payload: null });
});
test('más de 256 bytes deniega por tamaño real, no por campos extra', async () => {
  await blocked({ payload: wire(`${EXACT}${' '.repeat(257 - Buffer.byteLength(EXACT))}`) });
});
test('Content-Length mentiroso no elude límite real; declarado inválido o excesivo deniega', async () => {
  await blocked({ payload: wire(`${EXACT}${' '.repeat(257)}`), headers: { 'content-length': '1' } });
  for (const value of ['invalid', '257']) await blocked({ headers: { 'content-length': value } });
});
test('sin Origin, Origin null o distinto no autorizan', async () => {
  for (const origin of [null, 'null', 'https://other.example.test']) await blocked({ headers: { origin } });
});
test('HTTP no autoriza aunque Origin sea exacto al propio HTTP', async () => {
  await blocked({ protocol: 'http:' });
});
test('production o ref ajena no autorizan dentro del sandbox activo', async () => {
  env.VERCEL_ENV = 'production';
  await blocked();
  env.VERCEL_ENV = 'preview';
  env.VERCEL_GIT_COMMIT_REF = 'main';
  await blocked();
});
test('correo, sync y cron permanecen bloqueados con el nuevo mensaje y código', async () => {
  for (const route of ['/api/admin/crm/correo', '/api/admin/crm/sync', '/api/cron/finance-sync-worker']) {
    await blocked({ route });
  }
  await blocked({ route: '/api/cron/finance-sync-worker', method: 'GET', payload: null });
  // GET sync/correo no está cerrado por la excepción POST; el fence externo REAL
  // que permanece debajo sigue cerrándolo, sin ejecutar módulos de proveedor.
  for (const route of ['/api/admin/crm/correo', '/api/admin/crm/sync']) {
    const response = await invoke({ route, method: 'GET', payload: null, complete: true });
    denied(response, 403);
    assert.equal((await response.json()).codigo, 'FINANCE_EXTERNAL_ACTIONS_DISABLED');
  }
});
test('middleware completo: POST permitido llega a sesión viva y matriz, sin early return', async () => {
  continues(await invoke({ complete: true }));
  assert.ok(state.tokenChecks > 0, 'se consultó la sesión sintética desde el control REAL');
  assert.ok(state.projections > 0, 'se leyó identidad viva desde el control REAL');
  assert.ok(state.matrixChecks.length > 0, 'se ejecutó el control REAL de matriz con política sintética');
  assert.equal(state.matrixChecks.at(-1).capability, 'lectura');
});
test('sin sesión o identidad inactiva, el POST exacto sigue denegado debajo del sandbox', async () => {
  state.token = null;
  denied(await invoke({ complete: true }), 401);
  state.token = { id: '3', userType: 'admin' };
  state.principal.activo = false;
  denied(await invoke({ complete: true }), 401);
});
test('readonly financiero REAL prevalece sobre el POST exacto, antes de matriz', async () => {
  env.FINANCE_DEPLOYMENT_READ_ONLY = '1';
  const response = await invoke({ complete: true });
  denied(response, 403);
  assert.equal((await response.json()).codigo, 'FINANCE_DEPLOYMENT_READ_ONLY');
  assert.equal(state.projections, 0);
  assert.equal(state.matrixChecks.length, 0);
});
test('rechazo sintético de matriz se respeta por la rama REAL, no hay autorización temprana', async () => {
  state.matrixAllowed = false;
  const response = await invoke({ complete: true });
  denied(response, 403);
  assert.equal((await response.json()).error, 'Sin permiso de lectura');
  assert.ok(state.matrixChecks.length > 0);
});
test('acting REAL conserva rechazo de sesión esperada, antes del sandbox y del parser', async () => {
  const response = await invoke({ complete: true,
    headers: { 'x-io-acting-session': '11111111-1111-4111-8111-111111111111' } });
  denied(response, 403);
  assert.equal((await response.json()).codigo, 'IMPERSONATION_STALE_SESSION_DENIED');
  assert.deepEqual(state.readerLimits, []);
  assert.equal(state.projections, 0);
});

after(() => {
  console.log(JSON.stringify({ sourceFile: SOURCE_FILE,
    sourceSha256: createHash('sha256').update(source).digest('hex'), checks, originalBodiesChecked,
    evidence: 'REAL_SANDBOX_REAL_AREA4_JSON_READER_REAL_FULL_PROXY_SYNTHETIC_IO_AND_POLICIES',
    handlersExecuted: false, networkRequests: false, realDatabaseAccess: false,
    realMatrixPolicyValidated: false, realActingSessionValidated: false,
    scope: 'Control-flow and bounded-body QA only; no HTTP acceptance or OneDrive result claimed',
  }));
});
