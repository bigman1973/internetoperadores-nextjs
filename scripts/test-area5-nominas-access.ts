import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as zod from 'zod';

/**
 * Harness offline: pnpm exec tsx scripts/test-area5-nominas-access.ts
 * Ejecuta handlers, personal-acceso, payroll-live, payroll-access, policy,
 * section-registry y core REALES mediante transpileModule + VM.
 * Solo requireLiveArea4Admin/requireArea4Capability son dobles de wiring ACL:
 * no acredita las consultas internas/consentimientos de live-admin.
 * SQL, sesión, Graph, parser y transacciones son dobles cerrados. No expone
 * red, process real ni timers. Cada operación imprevista falla y se registra
 * incluso cuando el handler la captura. Los ids de empleado son strings reales.
 */
const ROOT = resolve(__dirname, '..');
const ORIGIN = 'https://nominas.example.invalid';
export const FILE_ID = 'fixture_payroll_2026_08';
export const LIVE_EMAIL = 'empleado-vivo@example.invalid';
export const OLD_EMAIL = 'empleado-jwt-antiguo@example.invalid';
const DAVID_EMAIL = 'david.perez@internetoperadores.com';
const EMPLOYEE_ID = 'employee-fixture';
const OWNER_ID = 3;

export const ROUTES = {
  debug: { file: 'app/api/admin/nominas/debug/route.ts', path: '/api/admin/nominas/debug', method: 'GET' },
  sync: { file: 'app/api/admin/nominas/sync/route.ts', path: '/api/admin/nominas/sync', method: 'POST' },
  upload: { file: 'app/api/admin/nominas/upload/route.ts', path: '/api/admin/nominas/upload', method: 'POST' },
  download: { file: 'app/api/admin/nominas/download/[fileId]/route.ts', path: `/api/admin/nominas/download/${FILE_ID}`, method: 'GET' },
} as const;
export type RouteName = keyof typeof ROUTES;
type Handler = (req: Request, ctx: { params: Promise<{ fileId: string }> }) => Promise<Response>;
type Query = Record<string, any>;
export type SessionFixture = {
  user: { id: string; email?: string; userType: string; role?: string; roles?: string[] };
  impersonation?: unknown;
} | null;
type LiveUserFixture = { id: number; activo: boolean; rol: string; roles?: string[]; email: string };
type SqlOperation = 'usuarioAdmin.findUnique' | 'empleado.findFirst' | 'empleado.findMany'
  | 'nominaDocumento.findUnique' | 'nomina.findFirst' | 'nomina.findMany' | 'nomina.groupBy' | 'nomina.upsert';
export type HarnessOptions = {
  session?: SessionFixture;
  liveUser?: LiveUserFixture | null;
  employee?: { id: string; email: string } | null;
  documentEmployeeId?: string | null;
  legacyEmployeeId?: string | null;
  allowDownload?: boolean;
  downloadCostesFile?: (...args: unknown[]) => unknown;
  sql?: Partial<Record<SqlOperation, (query: Query) => unknown | Promise<unknown>>>;
  acl?: Record<string, boolean>;
  liveDenial?: number;
  capabilityDenial?: number;
  allowTransaction?: boolean;
  formData?: FormData;
  classifyPayrollFile?: (name: string) => unknown;
  parseCostesIOPdf?: (...args: unknown[]) => unknown | Promise<unknown>;
  findCostesFiles?: (...args: unknown[]) => unknown | Promise<unknown>;
  syncPayrollMonth?: (...args: unknown[]) => unknown | Promise<unknown>;
  requiresDavidSeparatePayslip?: (...args: unknown[]) => boolean;
};

class OfflineNextResponse extends Response {
  static json(body: unknown, init: ResponseInit = {}) {
    const headers = new Headers(init.headers);
    headers.set('content-type', 'application/json');
    return new OfflineNextResponse(JSON.stringify(body), { ...init, headers });
  }
}
const compiledFiles = new Map<string, string>();
function compile(filename: string) {
  if (!compiledFiles.has(filename)) {
    const result = ts.transpileModule(readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      reportDiagnostics: true,
    });
    assert.equal(result.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length ?? 0, 0);
    compiledFiles.set(filename, result.outputText);
  }
  return compiledFiles.get(filename)!;
}
const REAL_FILES = new Set([
  'lib/area5/personal-acceso.ts', 'lib/area5/core.ts', 'lib/area4/payroll-live.ts',
  'lib/area4/payroll-access.ts', 'lib/area4/policy.ts', 'lib/area4/section-registry.ts',
  'lib/impuestos/auth-permisos.ts', ...Object.values(ROUTES).map(spec => spec.file),
].map(file => resolve(ROOT, file)));
const aclKey = (route: RouteName, capability: string) => `${ROUTES[route].path}:${capability}`;
const live = (rol = 'VISOR', email = LIVE_EMAIL, id = 101): LiveUserFixture => ({ id, activo: true, rol, roles: [], email });
const token = (id = '101', email: string | undefined = LIVE_EMAIL, role = 'VISOR'): SessionFixture => ({
  user: { id, email, userType: 'admin', role, roles: [] },
});

export function createPayrollHarness(options: HarnessOptions = {}) {
  const calls: { kind: string; args: unknown[] }[] = [];
  const unexpected: string[] = [];
  const effects: string[] = [];
  const session = options.session === undefined ? token() : options.session;
  const liveUser = options.liveUser === undefined ? live() : options.liveUser;
  const employee = options.employee === undefined ? { id: EMPLOYEE_ID, email: LIVE_EMAIL } : options.employee;
  function forbidden(name: string): never {
    unexpected.push(name);
    throw new Error(`Operación no autorizada en harness offline: ${name}`);
  }
  function readDefault(operation: SqlOperation, query: Query) {
    if (operation === 'usuarioAdmin.findUnique') {
      assert.deepEqual(Object.keys(query.where), ['id'], 'La autoridad SQL nunca usa email del JWT');
      assert.equal(typeof query.where.id, 'number');
      assert.ok(Object.keys(query.select).every(key => ['id', 'activo', 'rol', 'roles', 'email'].includes(key)));
      return liveUser && query.where.id === liveUser.id ? { ...liveUser } : null;
    }
    if (operation === 'empleado.findFirst') {
      assert.deepEqual(Object.keys(query.where), ['email'], 'No reconocer propiedad por NIF/nombre');
      assert.deepEqual(Object.keys(query.select), ['id']);
      assert.equal(query.where.email.mode, 'insensitive');
      const value = query.where.email.equals;
      return employee && value?.toLowerCase() === employee.email.toLowerCase() ? { id: employee.id } : null;
    }
    if (operation === 'nominaDocumento.findUnique') {
      assert.equal(query.where.driveItemId, FILE_ID);
      assert.deepEqual(JSON.parse(JSON.stringify(query.select)), { nomina: { select: { empleadoId: true } } });
      return options.documentEmployeeId ? { nomina: { empleadoId: options.documentEmployeeId } } : null;
    }
    if (operation === 'nomina.findFirst') {
      assert.equal(query.where.archivoUrl, ROUTES.download.path, 'Solo URL legacy local exacta');
      assert.deepEqual(Object.keys(query.select), ['empleadoId']);
      return options.legacyEmployeeId ? { empleadoId: options.legacyEmployeeId } : null;
    }
    return forbidden(operation);
  }
  const model = (name: string, methods: readonly string[]) => new Proxy(Object.fromEntries(methods.map(method => [method, async (query: Query) => {
    const operation = `${name}.${method}` as SqlOperation;
    calls.push({ kind: operation, args: [query] });
    if (method === 'upsert') effects.push(operation);
    const override = options.sql?.[operation];
    return override ? override(query) : readDefault(operation, query);
  }])), { get(target, key) {
    if (typeof key === 'string' && !Object.hasOwn(target, key)) return forbidden(`${name}.${key}`);
    return Reflect.get(target, key);
  } });
  const db = {
    usuarioAdmin: model('usuarioAdmin', ['findUnique']),
    empleado: model('empleado', ['findFirst', 'findMany']),
    nominaDocumento: model('nominaDocumento', ['findUnique']),
    nomina: model('nomina', ['findFirst', 'findMany', 'groupBy', 'upsert']),
    async $transaction(callback: (tx: unknown) => unknown, input: unknown) {
      calls.push({ kind: '$transaction', args: [input] }); effects.push('$transaction');
      return options.allowTransaction ? callback(db) : forbidden('$transaction');
    },
  };
  const external = (name: string, hook?: (...args: any[]) => unknown) => async (...args: unknown[]) => {
    calls.push({ kind: name, args }); effects.push(name);
    return hook ? hook(...args) : forbidden(name);
  };
  async function getServerSession() { calls.push({ kind: 'getServerSession', args: [] }); return session; }
  const denied = (status: number) => ({ ok: false, response: OfflineNextResponse.json({ error: 'ACL fixture denegada' }, { status }) });
  async function requireLiveArea4Admin(database: unknown) {
    assert.equal(database, db); calls.push({ kind: 'requireLiveArea4Admin', args: [] });
    if (options.liveDenial) return denied(options.liveDenial);
    const nativeSession = await getServerSession();
    if (!nativeSession?.user || nativeSession.user.userType !== 'admin') return denied(401);
    const id = Number(nativeSession.user.id);
    if (!Number.isSafeInteger(id) || id <= 0) return denied(401);
    const principal = await db.usuarioAdmin.findUnique({ where: { id }, select: { id: true, activo: true, rol: true, roles: true } }) as LiveUserFixture | null;
    return principal?.activo ? { ok: true, principal, session: nativeSession } : denied(401);
  }
  const mocks: Record<string, unknown> = {
    'next/server': { NextRequest: Request, NextResponse: OfflineNextResponse },
    'next-auth': { getServerSession },
    'zod': zod,
    '@/lib/auth': { authOptions: Object.freeze({}) },
    '@/lib/prisma': { __esModule: true, default: db, prisma: db },
    '@/lib/area4/live-admin': {
      requireLiveArea4Admin,
      async requireArea4Capability(database: unknown, code: string, capability: string, path: string) {
        assert.equal(database, db);
        calls.push({ kind: 'requireArea4Capability', args: [code, capability, path] });
        const auth = await requireLiveArea4Admin(database);
        if (!auth.ok) return auth;
        return options.capabilityDenial ? denied(options.capabilityDenial)
          : options.acl?.[`${path}:${capability}`] === true ? auth : denied(403);
      },
    },
    '@/lib/microsoft-graph': {
      findCostesFiles: external('findCostesFiles', options.findCostesFiles),
      downloadCostesFile: external('downloadCostesFile', options.downloadCostesFile ?? (options.allowDownload ? () => Buffer.from('%PDF-1.7\nfixture-only') : undefined)),
      classifyPayrollFile(name: string) {
        calls.push({ kind: 'classifyPayrollFile', args: [name] }); effects.push('classifyPayrollFile');
        return options.classifyPayrollFile ? options.classifyPayrollFile(name) : forbidden('classifyPayrollFile');
      },
    },
    '@/lib/nominas-parser': { parseCostesIOPdf: external('parseCostesIOPdf', options.parseCostesIOPdf) },
    '@/lib/nominas-sync': {
      syncPayrollMonth: external('syncPayrollMonth', options.syncPayrollMonth),
      requiresDavidSeparatePayslip(...args: unknown[]) {
        calls.push({ kind: 'requiresDavidSeparatePayslip', args }); effects.push('requiresDavidSeparatePayslip');
        return options.requiresDavidSeparatePayslip ? options.requiresDavidSeparatePayslip(...args) : forbidden('requiresDavidSeparatePayslip');
      },
    },
  };
  const modules = new Map<string, { exports: any }>();
  function load(filename: string): any {
    if (!REAL_FILES.has(filename)) return forbidden(`module:${filename}`);
    if (modules.has(filename)) return modules.get(filename)!.exports;
    const module = { exports: {} };
    modules.set(filename, module);
    const context = vm.createContext({
      module, exports: module.exports, URL, Request, Response, Headers, Buffer, File, FormData,
      Uint8Array, Error, console: { error() {}, log() {}, warn() {} },
      process: Object.freeze({ env: Object.freeze({ AREA4_OWNER_USER_ID: String(OWNER_ID), AREA5_REVISORES: 'extra@example.invalid' }) }),
      require(name: string) {
        const normalized = name.startsWith('.') ? resolve(dirname(filename), name) : name;
        if (Object.hasOwn(mocks, normalized)) return mocks[normalized];
        if (normalized === resolve(ROOT, 'lib/area4/live-admin')) return mocks['@/lib/area4/live-admin'];
        const path = name.startsWith('@/') ? resolve(ROOT, name.slice(2)) : normalized;
        return load(`${path}.ts`);
      },
    });
    new vm.Script(compile(filename), { filename }).runInContext(context, { timeout: 5000 });
    return module.exports;
  }
  async function run(route: RouteName, request?: Request, fileId = FILE_ID, method = ROUTES[route].method as string) {
    const spec = ROUTES[route];
    const req = request ?? new Request(`${ORIGIN}${spec.path}`, { method });
    Object.defineProperty(req, 'nextUrl', { configurable: true, value: new URL(req.url) });
    for (const name of ['json', 'formData'] as const) {
      const original = req[name].bind(req);
      Object.defineProperty(req, name, { configurable: true, value: async () => {
        calls.push({ kind: `req.${name}`, args: [] }); effects.push(`req.${name}`);
        if (name === 'formData' && options.formData) return options.formData;
        if (!request) return forbidden(`req.${name}`);
        return original();
      } });
    }
    const handler = load(resolve(ROOT, spec.file))[method] as Handler;
    assert.equal(typeof handler, 'function');
    const response = await handler(req, { params: Promise.resolve({ fileId }) });
    assert.deepEqual(unexpected, [], 'Un error de un doble no puede convertirse en una respuesta válida');
    return response;
  }
  return {
    db, calls, effects, unexpected, run,
    assertNoEffects() { assert.deepEqual(effects, [], 'Denegar antes de cuerpo/Graph/parseo/sync/transacción/escrituras'); },
  };
}

const INVOCATIONS = [
  { route: 'sync', method: 'GET', capability: 'lectura' },
  { route: 'sync', method: 'POST', capability: 'escritura' },
  { route: 'upload', method: 'POST', capability: 'escritura' },
  { route: 'download', method: 'GET', capability: 'lectura' },
] as const;
function jsonRequest(input: unknown) {
  return new Request(`${ORIGIN}${ROUTES.sync.path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
}
function uploadOptions(): HarnessOptions {
  const formData = new FormData();
  formData.set('file', new File(['%PDF-1.7 fixture'], 'COSTES INTERNET OPERADORES 08 2026.pdf', { type: 'application/pdf' }));
  const line = { nif: '12345678Z', mes: 8, anio: 2026, tipo: 'NOMINA', devengadoTotal: 100, netoPercibir: 80,
    irpf: 10, ssTrabajador: 10, ssEmpresa: 20, baseIrpf: 100, costeTotalEmpresa: 120, complementoEspecie: 0 };
  return {
    formData, classifyPayrollFile: () => 'costes_io',
    parseCostesIOPdf: () => ({ formato: 'costes_io', nominas: [line], verificado: true, mes: 8, anio: 2026,
      totalBruto: 100, totalNeto: 80, totalIRPF: 10, totalSSTrabajador: 10, totalSSEmpresa: 20, totalCosteEmpresa: 120 }),
    requiresDavidSeparatePayslip: () => false, allowTransaction: true,
    sql: { 'empleado.findMany': () => [{ id: EMPLOYEE_ID, nif: '12345678Z' }], 'nomina.findMany': () => [], 'nomina.upsert': () => ({ id: 'nomina-fixture' }) },
  };
}
function assertPdf(response: Response) {
  assert.equal(response.status, 200);
  for (const [key, value] of Object.entries({ 'content-type': 'application/pdf', 'content-disposition': 'inline',
    'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' })) assert.equal(response.headers.get(key), value);
}
function assertAcl(h: ReturnType<typeof createPayrollHarness>, path: string, capability: string) {
  const checks = h.calls.filter(call => call.kind === 'requireArea4Capability');
  assert.equal(checks.length, 1, 'Exigir guard ACL, no permisos generales de Personal');
  assert.equal(checks[0].args[1], capability);
  assert.equal(checks[0].args[2], path);
  assert.equal(checks[0].args[0], 'admin.empleados.nominas');
}

async function finalCases() {
  let passed = 0;
  async function check(name: string, fn: () => Promise<void>) {
    try { await fn(); passed++; } catch (error) { throw new Error(`Caso ${name} falló`, { cause: error }); }
  }
  // Debug permanece constante y sin autorización, SQL ni efectos.
  for (const session of [null, token('3', OLD_EMAIL, 'SUPER_ADMIN'), token('101', DAVID_EMAIL, 'GERENTE'),
    { ...token()!, impersonation: { actorId: '3' } }]) await check(`debug ${JSON.stringify(session)}`, async () => {
    const h = createPayrollHarness({ session }); const response = await h.run('debug');
    assert.equal(response.status, 404); assert.deepEqual(await response.json(), { error: 'No disponible' });
    assert.deepEqual(h.calls, []); h.assertNoEffects();
  });
  const failures: { name: string; options: HarnessOptions; status: number }[] = [
    { name: 'sin sesión', options: { session: null }, status: 401 },
    { name: 'sin user', options: { session: {} as SessionFixture }, status: 401 },
    { name: 'no admin', options: { session: { user: { ...token()!.user, userType: 'cliente' } } }, status: 401 },
    ...['', '0', '-1', 'abc', '1.5', '0101', ' 101 ', '1e2', '9007199254740992'].map(id => ({ name: `id inválido ${id}`, options: { session: token(id) }, status: 403 })),
    { name: 'inactivo', options: { liveUser: { ...live(), activo: false } }, status: 403 },
    { name: 'no existe', options: { liveUser: null }, status: 403 },
    { name: 'id distinto', options: { session: token('102') }, status: 403 },
    { name: 'acting owner', options: { session: { ...token('3', OLD_EMAIL, 'SUPER_ADMIN')!, impersonation: { actorId: '3' } }, liveUser: live('SUPER_ADMIN', LIVE_EMAIL, 3), documentEmployeeId: EMPLOYEE_ID }, status: 403 },
    { name: 'acting propio', options: { session: { ...token()!, impersonation: {} }, documentEmployeeId: EMPLOYEE_ID }, status: 403 },
    { name: 'acting false no null', options: { session: { ...token()!, impersonation: false }, documentEmployeeId: EMPLOYEE_ID }, status: 403 },
  ];
  for (const inv of INVOCATIONS) for (const failure of failures) await check(`${inv.route} ${inv.method}: ${failure.name}`, async () => {
    const h = createPayrollHarness(failure.options);
    assert.equal((await h.run(inv.route, undefined, FILE_ID, inv.method)).status, failure.status);
    h.assertNoEffects();
    if (failure.status === 401) assert.ok(!h.calls.some(call => call.kind.includes('.')));
  });
  // Ningún rol amplio/JWT/entorno amplía la base salarial, aunque tenga ACL.
  for (const inv of INVOCATIONS) for (const user of [live('CONTABILIDAD'), live('RRHH'), live('GERENTE'),
    live('SUPER_ADMIN', LIVE_EMAIL, 101), live('VISOR', DAVID_EMAIL), live('GERENTE', 'extra@example.invalid')]) {
    await check(`${inv.route} ${inv.method}: base revocada ${user.rol}/${user.email}`, async () => {
      const h = createPayrollHarness({ liveUser: user, session: token('101', DAVID_EMAIL, 'SUPER_ADMIN'), acl: { [aclKey(inv.route, inv.capability)]: true } });
      assert.equal((await h.run(inv.route, undefined, FILE_ID, inv.method)).status, 403);
      assert.equal(h.calls.filter(call => call.kind === 'requireArea4Capability').length, 0); h.assertNoEffects();
    });
  }
  // David y owner canónico necesitan invocar el guard de ruta/capacidad exactas.
  for (const inv of INVOCATIONS) for (const identity of [live('GERENTE', DAVID_EMAIL), live('SUPER_ADMIN', LIVE_EMAIL, OWNER_ID)]) {
    for (const grant of ['ninguno', 'padre Personal', 'exportar', 'otra capacidad', 'otra ruta']) await check(`${inv.route} ${inv.method}: ACL ${grant}/${identity.id}`, async () => {
      const wrong = grant === 'padre Personal' ? 'admin.personal:lectura' : grant === 'exportar' ? aclKey(inv.route, 'exportar')
        : grant === 'otra capacidad' ? aclKey(inv.route, inv.capability === 'lectura' ? 'escritura' : 'lectura')
          : grant === 'otra ruta' ? '/api/admin/nominas/otra:escritura' : 'sin-grant';
      const h = createPayrollHarness({ liveUser: identity, session: token(String(identity.id), OLD_EMAIL, 'VISOR'),
        documentEmployeeId: 'another-employee', acl: { [wrong]: true } });
      assert.equal((await h.run(inv.route, undefined, FILE_ID, inv.method)).status, 403);
      assertAcl(h, ROUTES[inv.route].path, inv.capability); h.assertNoEffects();
      if (inv.route === 'download') assert.ok(h.calls.some(call => call.kind === 'empleado.findFirst'), 'Propiedad independiente obligatoria');
    });
    await check(`${inv.route} ${inv.method}: éxito SQL email antiguo/ACL exacta/${identity.id}`, async () => {
      const successful = inv.route === 'upload' ? uploadOptions() : {};
      const h = createPayrollHarness({ ...successful, liveUser: identity, session: token(String(identity.id), OLD_EMAIL, 'VISOR'),
        documentEmployeeId: 'another-employee', allowDownload: true, acl: { [aclKey(inv.route, inv.capability)]: true },
        findCostesFiles: () => [], syncPayrollMonth: () => ({ success: true, mes: 8, empleados: 1, documentos: 1 }),
        sql: { ...successful.sql, 'nomina.groupBy': () => [] } });
      const request = inv.route === 'sync' && inv.method === 'POST' ? jsonRequest({ anio: 2026, meses: [8], dryRun: true }) : undefined;
      const response = await h.run(inv.route, request, FILE_ID, inv.method);
      assert.equal(response.status, 200); assertAcl(h, ROUTES[inv.route].path, inv.capability);
      if (inv.route === 'download') { assertPdf(response); assert.deepEqual(h.effects, ['downloadCostesFile']); }
      if (inv.route === 'sync' && inv.method === 'GET') { assert.deepEqual(h.effects, ['findCostesFiles']); assert.equal((await response.json()).anio, 2026); }
      if (inv.route === 'sync' && inv.method === 'POST') assert.deepEqual(h.effects, ['req.json', 'findCostesFiles', 'syncPayrollMonth']);
      if (inv.route === 'upload') { assert.ok(h.effects.includes('$transaction')); assert.ok(h.effects.includes('nomina.upsert'));
        const write = h.calls.find(call => call.kind === 'nomina.upsert')!.args[0] as Query;
        assert.equal(write.create.empleadoId, EMPLOYEE_ID); assert.equal(write.update.netoPercibir, 80); }
      const firstEffect = h.calls.findIndex(call => ['req.json', 'req.formData', 'findCostesFiles', 'downloadCostesFile'].includes(call.kind));
      assert.ok(h.calls.findIndex(call => call.kind === 'requireArea4Capability') < firstEffect);
    });
  }
  for (const inv of INVOCATIONS) for (const email of ['', undefined]) await check(`${inv.route} ${inv.method}: email JWT ${email === '' ? 'vacío' : 'ausente'} con id SQL`, async () => {
    const successful = inv.route === 'upload' ? uploadOptions() : {};
    const h = createPayrollHarness({ ...successful, liveUser: live('GERENTE', DAVID_EMAIL),
      session: { user: { id: '101', email, userType: 'admin', role: 'VISOR' } },
      documentEmployeeId: 'another-employee', allowDownload: true, acl: { [aclKey(inv.route, inv.capability)]: true },
      findCostesFiles: () => [], syncPayrollMonth: () => ({ success: true, mes: 8, empleados: 1, documentos: 1 }),
      sql: { ...successful.sql, 'nomina.groupBy': () => [] } });
    const request = inv.route === 'sync' && inv.method === 'POST' ? jsonRequest({ anio: 2026, meses: [8] }) : undefined;
    assert.equal((await h.run(inv.route, request, FILE_ID, inv.method)).status, 200);
    assertAcl(h, ROUTES[inv.route].path, inv.capability);
  });
  // La excepción own usa únicamente email SQL y relación nativa/legacy, sin ACL.
  for (const relation of ['native', 'legacy'] as const) for (const identity of [live(), live('GERENTE', DAVID_EMAIL)]) {
    await check(`download own ${relation}/${identity.rol}/JWT antiguo`, async () => {
      const h = createPayrollHarness({ liveUser: identity, session: token('101', OLD_EMAIL, 'SUPER_ADMIN'),
        employee: { id: EMPLOYEE_ID, email: identity.email.toUpperCase() }, allowDownload: true,
        ...(relation === 'native' ? { documentEmployeeId: EMPLOYEE_ID } : { legacyEmployeeId: EMPLOYEE_ID }) });
      const response = await h.run('download'); assertPdf(response); assert.match(await response.text(), /^%PDF-/);
      assert.equal(h.calls.filter(call => call.kind === 'requireArea4Capability').length, 0);
      assert.equal((h.calls.find(call => call.kind === 'empleado.findFirst')!.args[0] as Query).where.email.equals, identity.email);
      assert.deepEqual(h.effects, ['downloadCostesFile']);
      assert.equal(h.calls.filter(call => call.kind === 'nomina.findFirst').length, relation === 'native' ? 0 : 1);
    });
  }
  for (const scenario of [
    { name: 'solo JWT es propietario', options: { employee: { id: EMPLOYEE_ID, email: OLD_EMAIL }, documentEmployeeId: EMPLOYEE_ID } },
    { name: 'ajeno', options: { documentEmployeeId: 'another-employee' } },
    { name: 'sin vínculo', options: {} },
    { name: 'nativo ajeno prevalece sobre legacy propio', options: { documentEmployeeId: 'another-employee', legacyEmployeeId: EMPLOYEE_ID } },
    { name: 'sin empleado SQL', options: { employee: null, documentEmployeeId: EMPLOYEE_ID } },
  ]) await check(`download ${scenario.name}`, async () => {
    const h = createPayrollHarness({ session: token('101', OLD_EMAIL, 'SUPER_ADMIN'), ...scenario.options });
    assert.equal((await h.run('download')).status, 403); h.assertNoEffects();
  });
  await check('download administrativo sin vínculo aunque ACL exacta', async () => {
    const h = createPayrollHarness({ liveUser: live('GERENTE', DAVID_EMAIL), acl: { [aclKey('download', 'lectura')]: true } });
    assert.equal((await h.run('download')).status, 403); assertAcl(h, ROUTES.download.path, 'lectura'); h.assertNoEffects();
  });
  await check('download administrativo legacy ajeno con ACL exacta', async () => {
    const h = createPayrollHarness({ liveUser: live('GERENTE', DAVID_EMAIL), legacyEmployeeId: 'another-employee',
      acl: { [aclKey('download', 'lectura')]: true }, allowDownload: true });
    assertPdf(await h.run('download')); assertAcl(h, ROUTES.download.path, 'lectura');
  });
  await check('own sin email JWT', async () => {
    const h = createPayrollHarness({ session: { user: { id: '101', userType: 'admin' } }, documentEmployeeId: EMPLOYEE_ID, allowDownload: true });
    assertPdf(await h.run('download'));
  });
  for (const fileId of ['../not-valid', 'abc', 'a'.repeat(221), 'FILE/OTHER', 'file%2Fother', 'file name']) await check(`fileId inválido ${fileId.slice(0, 24)}`, async () => {
    const h = createPayrollHarness(); assert.equal((await h.run('download', undefined, fileId)).status, 400);
    assert.equal(h.calls.filter(call => call.kind === 'empleado.findFirst').length, 0); h.assertNoEffects();
  });
  // Si el guard observa revocación entre lecturas, una sesión existente sigue siendo 403.
  for (const inv of INVOCATIONS) for (const stage of ['live', 'capability']) await check(`${inv.route} ${inv.method}: revocación ${stage} devuelve 403`, async () => {
    const h = createPayrollHarness({ liveUser: live('GERENTE', DAVID_EMAIL), documentEmployeeId: 'another-employee',
      ...(stage === 'live' ? { liveDenial: 401 } : { capabilityDenial: 401 }) });
    assert.equal((await h.run(inv.route, undefined, FILE_ID, inv.method)).status, 403); h.assertNoEffects();
  });
  for (const inv of INVOCATIONS) {
    await check(`${inv.route} ${inv.method}: respuesta SQL con id discordante`, async () => {
      const h = createPayrollHarness({ sql: { 'usuarioAdmin.findUnique': () => live('SUPER_ADMIN', LIVE_EMAIL, 102) } });
      assert.equal((await h.run(inv.route, undefined, FILE_ID, inv.method)).status, 403); h.assertNoEffects();
    });
    await check(`${inv.route} ${inv.method}: roles secundarios no amplían base`, async () => {
      const h = createPayrollHarness({ liveUser: { ...live(), roles: ['SUPER_ADMIN', 'GERENTE', 'RRHH'] },
        session: { user: { ...token()!.user, role: 'SUPER_ADMIN', roles: ['GERENTE', 'RRHH'] } },
        acl: { [aclKey(inv.route, inv.capability)]: true } });
      assert.equal((await h.run(inv.route, undefined, FILE_ID, inv.method)).status, 403); h.assertNoEffects();
    });
    for (const failingRead of [1, 2, 3, 4]) await check(`${inv.route} ${inv.method}: fallo SQL autorización ${failingRead} genérico`, async () => {
      let reads = 0;
      const h = createPayrollHarness({ liveUser: live('GERENTE', DAVID_EMAIL), documentEmployeeId: 'another-employee',
        acl: { [aclKey(inv.route, inv.capability)]: true }, sql: { 'usuarioAdmin.findUnique': () => {
          if (++reads === failingRead) throw new Error('SQL_PRIVATE_ERROR fixture credentials');
          return live('GERENTE', DAVID_EMAIL);
        } } });
      const response = await h.run(inv.route, undefined, FILE_ID, inv.method);
      assert.equal(response.status, inv.route === 'download' ? 502 : 500);
      assert.doesNotMatch(await response.text(), /SQL_PRIVATE_ERROR|credentials/); h.assertNoEffects();
    });
  }
  for (const operation of ['empleado.findFirst', 'nominaDocumento.findUnique', 'nomina.findFirst'] as const) await check(`download fallo SQL own ${operation} genérico`, async () => {
    const h = createPayrollHarness({ sql: { [operation]: () => { throw new Error('SQL_PRIVATE_ERROR fixture credentials'); } } });
    const response = await h.run('download'); assert.equal(response.status, 502);
    assert.doesNotMatch(await response.text(), /SQL_PRIVATE_ERROR|credentials/); h.assertNoEffects();
  });
  for (const operation of ['nominaDocumento.findUnique', 'nomina.findFirst'] as const) await check(`download fallo SQL vinculación administrativa ${operation} genérico`, async () => {
    const h = createPayrollHarness({ employee: null, liveUser: live('GERENTE', DAVID_EMAIL),
      acl: { [aclKey('download', 'lectura')]: true }, sql: { [operation]: () => { throw new Error('SQL_PRIVATE_ERROR fixture credentials'); } } });
    const response = await h.run('download'); assert.equal(response.status, 502);
    assert.doesNotMatch(await response.text(), /SQL_PRIVATE_ERROR|credentials/); h.assertNoEffects();
  });
  await check('PDF Graph falla => 502 preservado', async () => {
    const h = createPayrollHarness({ documentEmployeeId: EMPLOYEE_ID, downloadCostesFile: () => { throw new Error('fixture failure'); } });
    const response = await h.run('download'); assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'No se ha podido recuperar el PDF' });
  });
  await check('sync GET Graph falla => 502 preservado', async () => {
    const h = createPayrollHarness({ liveUser: live('GERENTE', DAVID_EMAIL), acl: { [aclKey('sync', 'lectura')]: true },
      findCostesFiles: () => { throw new Error('fixture failure'); } });
    assert.equal((await h.run('sync', undefined, FILE_ID, 'GET')).status, 502);
  });
  for (const input of [{ anio: 2026, meses: [8, 9] }, { anio: 2023, meses: [8] }, { anio: 2026, meses: [13] }]) await check(`sync validación ${JSON.stringify(input)}`, async () => {
    const h = createPayrollHarness({ liveUser: live('GERENTE', DAVID_EMAIL), acl: { [aclKey('sync', 'escritura')]: true } });
    assert.equal((await h.run('sync', jsonRequest(input))).status, 400); assert.deepEqual(h.effects, ['req.json']);
  });
  for (const [success, expected] of [[false, 422], [true, 200]] as const) await check(`sync resultado negocio ${success}`, async () => {
    const h = createPayrollHarness({ liveUser: live('GERENTE', DAVID_EMAIL), acl: { [aclKey('sync', 'escritura')]: true },
      findCostesFiles: () => [], syncPayrollMonth: () => ({ success, mes: 8, empleados: 1, documentos: 2 }) });
    const response = await h.run('sync', jsonRequest({ anio: 2026, meses: [8] }));
    assert.equal(response.status, expected); assert.equal((await response.json()).success, success);
  });
  for (const [message, expected] of [['fixture failure', 503], ['El PDF vigente fue sustituido en OneDrive: fixture', 422]] as const) await check(`sync error negocio ${expected}`, async () => {
    const h = createPayrollHarness({ liveUser: live('GERENTE', DAVID_EMAIL), acl: { [aclKey('sync', 'escritura')]: true },
      findCostesFiles: () => [], syncPayrollMonth: () => { throw new Error(message); } });
    assert.equal((await h.run('sync', jsonRequest({ anio: 2026, meses: [8] }))).status, expected);
  });
  await check('upload resumen septiembre requiere recibo David => 422 sin transacción', async () => {
    const h = createPayrollHarness({ ...uploadOptions(), liveUser: live('GERENTE', DAVID_EMAIL),
      acl: { [aclKey('upload', 'escritura')]: true }, requiresDavidSeparatePayslip: () => true });
    assert.equal((await h.run('upload')).status, 422); assert.ok(!h.effects.includes('$transaction'));
  });
  console.log(`${passed} casos finales correctos; cuatro handlers reales (sync GET/POST), helpers de identidad/base/own reales, SQL/auth/Graph cerrados.`);
  console.log('Límite: requireLiveArea4Admin/requireArea4Capability son dobles de wiring exacto; no se prueban ACL/consentimientos/BD/Graph reales.');
}

if (require.main === module) finalCases().catch(error => { console.error(error); process.exitCode = 1; });
