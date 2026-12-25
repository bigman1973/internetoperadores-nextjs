import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

/**
 * Ejecutar: node_modules/.bin/tsx scripts/test-area5-nominas-diagnostico-route.ts
 * POST/GET y resolverAccesoPersonal reales: transpileModule + vm, sin importar
 * módulos de aplicación en el host. SQL, sesión, ACL, Graph y sync son dobles
 * cerrados; cualquier import/operación inesperada falla incluso si se captura.
 * No usa red, BD, usuarios, permisos, Production, build ni escrituras de datos.
 * Límite: acredita el wiring de la ruta y la identidad SQL SIMULADA, no la ACL
 * real, los PDF, el motor sync, la ausencia de escrituras internas de ese motor
 * ni la implementación/runtime de Next. VM no se presenta como frontera segura
 * para ejecutar código hostil; solo se ejecutan dos fuentes locales de confianza.
 */
const ROOT = resolve(__dirname, '..');
const ROUTE = resolve(ROOT, 'app/api/admin/nominas/sync/route.ts');
const IDENTITY = resolve(ROOT, 'lib/area5/personal-acceso.ts');
const API_PATH = '/api/admin/nominas/sync';
const ORIGIN = 'https://nominas-fixture.example.invalid';
const VALID_INPUT = { anio: 2026, meses: [8], dryRun: true };

type Row = { id: number; activo: boolean; rol: string; email: string; roles?: string[] };
type Session = { user?: { id: string; userType: string; role?: string; roles?: string[] }; impersonation?: unknown } | null;
type Call = { name: string; args: any[] };
type Options = {
  session?: Session;
  sqlPrincipal?: Row | null;
  guardStatus?: number;
  throwAt?: 'session' | 'identity' | 'guard' | 'discovery' | 'sync';
  syncSuccess?: boolean;
};
const token = (role = 'SUPER_ADMIN'): Session => ({ user: { id: '101', userType: 'admin', role, roles: ['SUPER_ADMIN'] } });
const sqlRow = (rol = 'SUPER_ADMIN'): Row => ({ id: 101, activo: true, rol, email: 'fixture-sql@example.invalid' });
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

class MockNextResponse extends Response {
  static json(body: unknown, init: ResponseInit = {}) {
    return new MockNextResponse(JSON.stringify(body), {
      ...init, headers: { 'content-type': 'application/json', ...Object.fromEntries(new Headers(init.headers)) },
    });
  }
}

const compiled = new Map<string, string>();
for (const filename of [ROUTE, IDENTITY]) {
  const result = ts.transpileModule(readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    reportDiagnostics: true,
  });
  const errors = result.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error) ?? [];
  assert.equal(errors.length, 0, ts.formatDiagnosticsWithColorAndContext(errors, {
    getCanonicalFileName: f => f, getCurrentDirectory: () => ROOT, getNewLine: () => '\n',
  }));
  compiled.set(filename, result.outputText);
}

function harness(options: Options = {}) {
  const calls: Call[] = [];
  const unexpected: string[] = [];
  const session = options.session === undefined ? token() : options.session;
  const principal = options.sqlPrincipal === undefined ? sqlRow() : options.sqlPrincipal;
  const files = Object.freeze([
    Object.freeze({ id: 'fixture-summary', name: 'fixture-costes.pdf', month: 'Agosto', monthNum: 8, tipo: 'costes_io' }),
    Object.freeze({ id: 'fixture-receipt', name: 'fixture-recibo.pdf', month: 'Agosto', monthNum: 8, tipo: 'nomina_individual' }),
    Object.freeze({ id: 'fixture-liquidation', name: 'fixture-liquidacion.pdf', month: 'Agosto', monthNum: 8, tipo: 'liquidacion' }),
  ]);
  const record = (name: string, ...args: any[]) => calls.push({ name, args });
  function forbidden(name: string): never {
    unexpected.push(name);
    throw new Error(`Operación no permitida en prueba offline: ${name}`);
  }
  function closed<T extends object>(name: string, target: T): T {
    return new Proxy(Object.freeze(target), {
      get(object, key, receiver) {
        if (!Object.hasOwn(object, key)) return forbidden(`${name}.${String(key)}`);
        return Reflect.get(object, key, receiver);
      },
    });
  }
  const db = closed('prisma', {
    usuarioAdmin: closed('prisma.usuarioAdmin', {
      async findUnique(query: any) {
        record('sql.identity', query);
        assert.deepEqual(plain(query), { where: { id: 101 }, select: { id: true, activo: true, rol: true, email: true } });
        if (options.throwAt === 'identity') throw new Error('PRIVATE_SQL_FIXTURE');
        return principal ? { ...principal } : null;
      },
    }),
    nomina: closed('prisma.nomina', {
      async groupBy(query: any) {
        record('sql.catalogue', query);
        assert.deepEqual(plain(query), { by: ['mes'], where: { anio: 2026 }, _count: { _all: true } });
        return [{ mes: 8, _count: { _all: 2 } }];
      },
    }),
  });
  const guardResponse = options.guardStatus === undefined ? undefined
    : MockNextResponse.json({ error: 'ACL fixture denegada' }, { status: options.guardStatus });
  const authOptions = Object.freeze({ fixture: true });
  const mockModules: Record<string, unknown> = {
    'next/server': closed('next/server', { NextResponse: MockNextResponse }),
    'next-auth': closed('next-auth', {
      async getServerSession(config: unknown) {
        record('session', config); assert.equal(config, authOptions);
        if (options.throwAt === 'session') throw new Error('PRIVATE_SESSION_FIXTURE');
        return session;
      },
    }),
    '@/lib/auth': closed('auth', { authOptions }),
    '@/lib/prisma': closed('prisma.module', { __esModule: true, default: db }),
    '@/lib/area4/payroll-live': closed('payroll-live', {
      async requireArea4PayrollAccess(database: unknown, input: any) {
        record('guard', input); assert.equal(database, db);
        assert.equal(input.path, API_PATH);
        assert.ok(input.capability === 'lectura' || input.capability === 'escritura');
        if (options.throwAt === 'guard') throw new Error('PRIVATE_GUARD_FIXTURE');
        return guardResponse ? { ok: false, response: guardResponse } : { ok: true };
      },
    }),
    // La ruta no consume puedeVerSalarios. Mantenerlo false evita simular una
    // concesión salarial; el guard separado arriba decide solo el flujo de test.
    '@/lib/area4/payroll-access': closed('payroll-access', {
      area4CanManagePayroll(value: Row, acting: boolean) {
        record('salaryProjection', value.rol, acting);
        return false;
      },
    }),
    '@/lib/microsoft-graph': closed('graph', {
      async findCostesFiles(...args: any[]) {
        record('discovery', ...args);
        if (options.throwAt === 'discovery') throw new Error('PRIVATE_GRAPH_FIXTURE');
        return files;
      },
      downloadCostesFile() { return forbidden('downloadCostesFile'); },
    }),
    '@/lib/nominas-sync': closed('sync.module', {
      async syncPayrollMonth(...args: any[]) {
        record('sync', ...args);
        if (options.throwAt === 'sync') throw new Error('PRIVATE_SYNC_FIXTURE');
        return {
          success: options.syncSuccess !== false, mes: args[1], empleados: 2, documentos: 2,
          liquidacionesEnResumen: 1, sinReciboIndividual: 0, empleadosFueraResumen: 0,
          davidSeparadoVerificado: true, incidencias: [],
          diagnosticoSinImportes: true, diagnostico: 'fixture no debe filtrarse a la respuesta',
        };
      },
    }),
  };
  const modules = new Map<string, { exports: any }>();
  function load(filename: string): any {
    if (!compiled.has(filename)) return forbidden(`source:${filename}`);
    if (modules.has(filename)) return modules.get(filename)!.exports;
    const module = { exports: {} };
    modules.set(filename, module);
    const context = vm.createContext({
      module, exports: module.exports, URL, Error,
      console: Object.freeze({ error(...args: unknown[]) { record('console.error', ...args); } }),
      fetch() { return forbidden('fetch'); },
      require(name: string) {
        if (Object.hasOwn(mockModules, name)) return mockModules[name];
        if (name === '@/lib/area5/personal-acceso') return load(IDENTITY);
        return forbidden(`require:${name}`);
      },
    }, { codeGeneration: { strings: false, wasm: false } });
    new vm.Script(compiled.get(filename)!, { filename }).runInContext(context, { timeout: 5000 });
    return module.exports;
  }
  const handlers = load(ROUTE);
  const named = (name: string) => calls.filter(call => call.name === name);
  async function run(method: 'GET' | 'POST', body: unknown = VALID_INPUT, jsonError = false, query = '?anio=2026') {
    const response = await handlers[method]({
      get nextUrl() { record('request.url'); return new URL(`${ORIGIN}${API_PATH}${query}`); },
      async json() {
        record('body');
        if (jsonError) throw new SyntaxError('JSON fixture inválido');
        return body;
      },
    });
    assert.deepEqual(unexpected, [], 'El handler no puede ocultar operaciones inesperadas al capturarlas');
    assert.ok(response instanceof Response);
    return response as Response;
  }
  return { calls, named, run, files, guardResponse, unexpected };
}

type Harness = ReturnType<typeof harness>;
function assertNoPayloadEffects(h: Harness) {
  for (const name of ['body', 'request.url', 'discovery', 'sync', 'sql.catalogue', 'downloadCostesFile']) {
    assert.equal(h.named(name).length, 0, `${name} debe quedar bloqueado antes del payload`);
  }
  assert.deepEqual(h.unexpected, []);
}
function assertGuard(h: Harness, capability: 'lectura' | 'escritura') {
  assert.deepEqual(plain(h.named('guard').map(c => c.args)), [[{ path: API_PATH, capability }]]);
}
async function assertPost(h: Harness, body: any, expectedDryRun: boolean, expectedDiagnostic: boolean, expectedStatus = 200) {
  const response = await h.run('POST', body);
  assert.equal(response.status, expectedStatus);
  assertGuard(h, 'escritura');
  assert.equal(h.named('sql.identity').length, 1, 'El rol viene de la identidad SQL, no del token/body');
  assert.deepEqual(plain(h.named('discovery').map(c => c.args)), [[Number(body.anio), body.meses]]);
  assert.equal(h.named('sync').length, 1);
  const args = h.named('sync')[0].args;
  assert.equal(args.length, 5, 'Conservar los cinco argumentos de syncPayrollMonth');
  assert.equal(args[0], Number(body.anio));
  assert.equal(args[1], body.meses[0]);
  assert.equal(args[2], h.files, 'Pasar exactamente el resultado de discovery');
  assert.equal(args[3], expectedDryRun, 'dryRun es booleano y solo el literal true lo activa');
  assert.equal(typeof args[3], 'boolean');
  assert.deepEqual(plain(args[4]), { diagnosticoSinImportes: expectedDiagnostic });
  assert.equal(typeof args[4].diagnosticoSinImportes, 'boolean');
  const data = await response.json();
  assert.equal(data.dryRun, expectedDryRun);
  assert.equal(data.anio, Number(body.anio));
  assert.equal(data.resultados[0].mes, body.meses[0]);
  assert.doesNotMatch(JSON.stringify(data), /diagnostico/i, 'No exponer la opción ni campos extra del motor');
  const relevantOrder = h.calls.map(c => c.name).filter(n => ['session', 'sql.identity', 'guard', 'body', 'discovery', 'sync'].includes(n));
  assert.deepEqual(relevantOrder, ['session', 'sql.identity', 'guard', 'body', 'discovery', 'sync']);
}

async function main() {
  let passed = 0;
  const groups: Record<string, number> = {};
  async function check(group: string, name: string, fn: () => Promise<void>) {
    try {
      await fn(); passed++; groups[group] = (groups[group] ?? 0) + 1;
      console.log(`OK ${passed}: ${name}`);
    } catch (error) {
      throw new Error(`FALLÓ: ${name}`, { cause: error });
    }
  }

  // El guard se concede en estos casos para aislar la decisión diagnóstica.
  // No significa que todos estos roles tengan acceso salarial en la aplicación.
  for (const role of ['SUPER_ADMIN', 'RRHH', 'CONTABILIDAD', 'GERENTE', 'VISOR']) {
    for (const tokenRole of ['SUPER_ADMIN', 'VISOR']) {
      for (const dryRun of [true, false]) {
        await check('rol y quinta opción', `SQL ${role}, token ${tokenRole}, dryRun ${dryRun}, body intenta elevar`, async () => {
          const h = harness({ sqlPrincipal: sqlRow(role), session: token(tokenRole) });
          await assertPost(h, { ...VALID_INPUT, dryRun, diagnosticoSinImportes: true, rol: 'SUPER_ADMIN',
            options: { diagnosticoSinImportes: true } }, dryRun, dryRun && role === 'SUPER_ADMIN');
        });
      }
    }
  }
  await check('rol y quinta opción', 'SUPER_ADMIN SQL con dryRun true no depende del flag false del body', async () => {
    await assertPost(harness({ session: token('VISOR') }), { ...VALID_INPUT, diagnosticoSinImportes: false }, true, true);
  });

  for (const value of [undefined, false, 'true', 'false', 'TRUE', 1, 0, null, [], {}, [true]]) {
    await check('dryRun literal', `dryRun ${JSON.stringify(value)} no equivale a true`, async () => {
      const body: any = { anio: 2026, meses: [8], diagnosticoSinImportes: true };
      if (value !== undefined) body.dryRun = value;
      await assertPost(harness(), body, false, false);
    });
  }

  const denials: { name: string; options: Options; status: number; identity: number; guard: number }[] = [
    { name: 'sesión nula', options: { session: null }, status: 401, identity: 0, guard: 0 },
    { name: 'sesión sin user', options: { session: {} }, status: 401, identity: 0, guard: 0 },
    { name: 'sesión no admin', options: { session: { user: { ...token()!.user!, userType: 'cliente' } } }, status: 401, identity: 0, guard: 0 },
    ...[{}, { actorId: '101' }, false, 0, ''].map(acting => ({
      name: `acting no null ${JSON.stringify(acting)}`, options: { session: { ...token()!, impersonation: acting } }, status: 403, identity: 0, guard: 0,
    })),
    { name: 'principal SQL nulo', options: { sqlPrincipal: null }, status: 403, identity: 1, guard: 0 },
    { name: 'principal SQL inactivo', options: { sqlPrincipal: { ...sqlRow(), activo: false } }, status: 403, identity: 1, guard: 0 },
    { name: 'principal SQL id discordante', options: { sqlPrincipal: { ...sqlRow(), id: 102 } }, status: 403, identity: 1, guard: 0 },
    { name: 'id token inválido', options: { session: { user: { ...token()!.user!, id: '0101' } } }, status: 403, identity: 0, guard: 0 },
    ...[401, 403, 429, 500, 503].map(status => ({
      name: `guard denied ${status}${status === 401 ? ' se normaliza a 403' : ' conserva status'}`,
      options: { guardStatus: status }, status: status === 401 ? 403 : status, identity: 1, guard: 1,
    })),
    { name: 'excepción sesión', options: { throwAt: 'session' }, status: 500, identity: 0, guard: 0 },
    { name: 'excepción identidad SQL', options: { throwAt: 'identity' }, status: 500, identity: 1, guard: 0 },
    { name: 'excepción guard', options: { throwAt: 'guard' }, status: 500, identity: 1, guard: 1 },
  ];
  for (const method of ['POST', 'GET'] as const) for (const denied of denials) {
    await check('bloqueos previos', `${method}: ${denied.name} antes de body/discovery/download/sync`, async () => {
      const h = harness(denied.options);
      // Si la autorización lee el body se lanza además un JSON inválido.
      const response = await h.run(method, { ...VALID_INPUT, diagnosticoSinImportes: true }, true);
      assert.equal(response.status, denied.status);
      assert.equal(h.named('sql.identity').length, denied.identity);
      assert.equal(h.named('guard').length, denied.guard);
      if (denied.guard) assertGuard(h, method === 'POST' ? 'escritura' : 'lectura');
      if (h.guardResponse && denied.options.guardStatus !== 401) assert.equal(response, h.guardResponse);
      if (denied.options.guardStatus === 401) {
        assert.notEqual(response, h.guardResponse);
        assert.deepEqual(await response.json(), { error: 'Sin permisos de nóminas' });
      } else if (denied.options.throwAt) {
        assert.deepEqual(await response.json(), { error: 'No se pudo comprobar el acceso a nóminas' });
      }
      assertNoPayloadEffects(h);
    });
  }
  await check('bloqueos previos', 'impersonation null explícito no se considera acting', async () => {
    await assertPost(harness({ session: { ...token()!, impersonation: null } }), VALID_INPUT, true, true);
  });

  const invalidInputs: [string, unknown][] = [
    ['año inferior', { ...VALID_INPUT, anio: 2023 }],
    ['año superior', { ...VALID_INPUT, anio: 2101 }],
    ['año fraccionario', { ...VALID_INPUT, anio: 2026.5 }],
    ['año no numérico', { ...VALID_INPUT, anio: 'no-es-año' }],
    ['año ausente', { meses: [8], dryRun: true }],
    ['año null', { ...VALID_INPUT, anio: null }],
    ['meses ausentes', { anio: 2026, dryRun: true }],
    ['meses null', { ...VALID_INPUT, meses: null }],
    ['meses no array', { ...VALID_INPUT, meses: '8' }],
    ['meses vacío', { ...VALID_INPUT, meses: [] }],
    ['más de un mes', { ...VALID_INPUT, meses: [8, 9] }],
    ['meses duplicados', { ...VALID_INPUT, meses: [8, 8] }],
    ['mes cero', { ...VALID_INPUT, meses: [0] }],
    ['mes 13', { ...VALID_INPUT, meses: [13] }],
    ['mes fraccionario', { ...VALID_INPUT, meses: [8.5] }],
    ['mes string', { ...VALID_INPUT, meses: ['8'] }],
    ['mes null', { ...VALID_INPUT, meses: [null] }],
    ['body null', null], ['body array', []], ['body vacío', {}],
  ];
  for (const [name, input] of invalidInputs) await check('validación entrada', name, async () => {
    const h = harness();
    const response = await h.run('POST', input);
    assert.equal(response.status, 400); assertGuard(h, 'escritura');
    assert.equal(h.named('body').length, 1);
    assert.equal(h.named('discovery').length, 0);
    assert.equal(h.named('sync').length, 0);
    assert.equal(h.named('sql.catalogue').length, 0);
    assert.deepEqual(h.unexpected, []);
  });
  await check('validación entrada', 'JSON inválido devuelve 400 antes de Graph/sync', async () => {
    const h = harness(); const response = await h.run('POST', undefined, true);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Solicitud de sincronización no válida' });
    assert.equal(h.named('discovery').length, 0); assert.equal(h.named('sync').length, 0);
  });
  for (const [anio, mes] of [[2024, 1], [2100, 12], ['2026', 8]] as const) {
    await check('validación entrada', `límite/coerción vigente: año ${JSON.stringify(anio)}, mes ${mes}`, async () => {
      await assertPost(harness(), { anio, meses: [mes], dryRun: true }, true, true);
    });
  }

  for (const role of ['SUPER_ADMIN', 'RRHH', 'CONTABILIDAD', 'GERENTE', 'VISOR']) {
    await check('GET sin diagnóstico', `GET SQL ${role} ignora inyección diagnóstica en query/body`, async () => {
      const h = harness({ sqlPrincipal: sqlRow(role), session: token('SUPER_ADMIN') });
      const response = await h.run('GET', { diagnosticoSinImportes: true, dryRun: true }, true,
        '?anio=2026&dryRun=true&diagnosticoSinImportes=true&rol=SUPER_ADMIN');
      assert.equal(response.status, 200); assertGuard(h, 'lectura');
      assert.equal(h.named('body').length, 0);
      assert.equal(h.named('sync').length, 0);
      assert.deepEqual(plain(h.named('discovery').map(c => c.args)), [[2026]], 'GET no pasa opciones diagnósticas a Graph');
      assert.equal(h.named('sql.catalogue').length, 1);
      assert.deepEqual(await response.json(), {
        anio: 2026,
        archivosOneDrive: [{ id: 'fixture-summary', name: 'fixture-costes.pdf · 1 nóminas individuales · 1 liquidaciones',
          month: 'Agosto', monthNum: 8, loaded: true, empleadosEnBD: 2, archivosDetectados: 3,
          resumenDisponible: true, individuales: 1, liquidaciones: 1 }],
        mesesCargados: [8], totalMesesDisponibles: 1, totalMesesCargados: 1,
      });
    });
  }
  await check('respuesta sync', 'resultado de negocio fallido conserva 422 y dryRun true', async () => {
    await assertPost(harness({ syncSuccess: false }), VALID_INPUT, true, true, 422);
  });
  for (const throwAt of ['discovery', 'sync'] as const) await check('respuesta sync', `excepción ${throwAt} conserva 503 sin detalle privado`, async () => {
    const h = harness({ throwAt }); const response = await h.run('POST');
    assert.equal(response.status, 503); assert.doesNotMatch(await response.text(), /PRIVATE_/);
    assert.equal(h.named('sync').length, throwAt === 'sync' ? 1 : 0);
    assert.deepEqual(h.unexpected, []);
  });

  console.log(`\nRESULTADO: ${passed}/${passed} casos correctos.`);
  console.log(`Cobertura: ${JSON.stringify(groups)}`);
  console.log('Reales: ruta GET/POST y resolverAccesoPersonal actuales, compilados con transpileModule y ejecutados en vm.');
  console.log('Sin red/SQL reales, descargas, escrituras de datos, usuarios/permisos, Production, build ni commit.');
  console.log('Límites: identidad SQL simulada; guard ACL, proyección salarial auxiliar, Graph, NextResponse y motor sync son dobles. No valida ACL real ni el comportamiento/privacidad/persistencia internos de sync.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
