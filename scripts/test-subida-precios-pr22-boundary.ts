import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { RentabilidadError, monthSchema, sourceHash } from '../lib/rentabilidad/types';
import { defaultRedComponentesConfig, redComponentesConfigSchema } from '../lib/rentabilidad/red-componentes';
import * as redComponents from '../lib/rentabilidad/red-componentes';
import * as calc from '../lib/subida-precios/calc';
import * as coste from '../lib/subida-precios/coste';
import * as redCensusReader from '../lib/rentabilidad/red-census-reader';
import * as redCensusDecision from '../lib/rentabilidad/red-census-decision';

function load(file: string, resolve: (name: string) => any, extra: Record<string, unknown> = {}) {
  const target = { exports: {} as any };
  const code = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, {
    module: target, exports: target.exports, require: resolve, Error, SyntaxError, URL, Buffer,
    console: { error() {} }, ...extra,
  }, { filename: file, timeout: 5000 });
  return target.exports;
}
function forbidden(name: string): never { throw Error('NO_DATABASE_OR_ENGINE_IMPORT: ' + name); }
function imports(file: string) {
  const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const literal: string[] = [], dynamic: ts.Expression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) literal.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      dynamic.push(node.arguments[0]);
      if (ts.isStringLiteral(node.arguments[0])) literal.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return { literal, dynamic };
}

test('route boundary: absent Stage adapter is variable, Production and detail-cache imports remain literal', () => {
  const route = imports('app/api/admin/rentabilidad/red-componentes/route.ts');
  assert(!route.literal.some(name => name.endsWith('/fast-summary-store')));
  assert(route.dynamic.some(arg => ts.isIdentifier(arg) && arg.text === 'stagingReader'));
  assert(route.literal.includes('@/lib/rentabilidad/red-componentes-production'));
  assert(route.literal.includes('@/lib/rentabilidad/detail-cache-store'));
  assert(imports('lib/rentabilidad/published-period-read.ts').literal.includes('./fast-summary-production'));
  assert(!route.literal.some(name => /(?:^|\/)engine(?:[/.]|$)/.test(name)));
});

test('route runtime: missing Stage adapter stays pending after one save; Production never imports it', async () => {
  for (const production of [false, true]) {
    const calls = { saves: 0, reads: 0, stageImports: 0, cacheImports: 0 };
    const route = load('app/api/admin/rentabilidad/red-componentes/route.ts', name => {
      if (name === 'next/server') return { NextRequest };
      if (name === 'zod') return { z };
      if (name === '@/lib/rentabilidad/types') return { RentabilidadError, monthSchema };
      if (name === '@/lib/rentabilidad/auth') return { requireRentabilidadAdmin: async () => ({ userId: 3 }) };
      if (name === '@/lib/rentabilidad/red-componentes') return { redComponentesConfigSchema };
      if (name === '@/lib/rentabilidad/red-componentes-production') return {
        redComponentesProductionConfigured: () => production,
        requireProductionRedComponentesAdmin: async () => ({ userId: 3 }),
      };
      if (name === '@/lib/rentabilidad/red-componentes-store') return {
        assertRedComponentesRuntime() {},
        saveRedComponentes: async () => { calls.saves++; return { saved: true }; },
        getRedComponentesConfig: async () => { calls.reads++; return {}; },
        simulateRedComponentes: () => forbidden('simulate during save'),
      };
      if (name === '@/lib/rentabilidad/fast-summary-store') { calls.stageImports++; throw Error('MODULE_NOT_FOUND'); }
      if (name === '@/lib/rentabilidad/detail-cache-store') { calls.cacheImports++; return forbidden(name); }
      if (name === '../_shared') return {
        reply: (body: unknown) => NextResponse.json(body),
        readJson: async (req: NextRequest) => req.json(),
        failure: () => NextResponse.json({ code: 'INTERNAL' }, { status: 500 }),
      };
      return forbidden(name);
    });
    const url = 'https://synthetic.invalid/api/admin/rentabilidad/red-componentes';
    const response = await route.POST(new NextRequest(url, {
      method: 'POST', headers: { origin: new URL(url).origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'GUARDAR', month: '2026-11', config: defaultRedComponentesConfig(),
        simulationToken: 'a'.repeat(64), confirmation: 'GUARDAR_RED_COMPONENTES' }),
    }));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.saved, true);
    assert.equal(body.pendingRecalculation, !production);
    assert.deepEqual(calls, { saves: 1, reads: Number(production), stageImports: Number(!production), cacheImports: 0 });
  }
});

const pendingCode = 'SUBIDA_RED_PRODUCTION_PENDING';
function sharedModule() {
  return load('app/api/admin/subida-precios/_shared.ts', name => {
    if (name === 'next/server') return { NextResponse };
    if (name === 'zod') return { z };
    if (name === '@prisma/client') return { Prisma };
    if (name === '@/lib/prisma') return { prisma: new Proxy({}, { get: (_, key) => forbidden(String(key)) }) };
    if (name === '@/lib/rentabilidad/types') return { RentabilidadError };
    return forbidden(name);
  });
}

test('public error boundary accepts only the exact typed 503 pending; no message/detail/SQL exposure', async () => {
  const shared = sharedModule();
  const pending = Object.assign(new RentabilidadError(pendingCode, 503), {
    message: 'SELECT private_column FROM private_table', detail: 'private SQL detail', cause: Error('private cause'),
  });
  const response = shared.failure(pending);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await response.json(), { error: pendingCode, code: pendingCode });
  for (const error of [
    new RentabilidadError('PRIVATE_RENTABILIDAD_CODE', 503),
    new RentabilidadError(pendingCode, 400),
    Object.assign(Error('SELECT private_column FROM private_table'), { code: pendingCode, status: 503 }),
    { code: pendingCode, status: 503, detail: 'private SQL detail' },
  ]) {
    const result = shared.failure(error);
    assert.equal(result.status, 500);
    assert.deepEqual(await result.json(), { error: 'No se pudo completar la operación.', code: 'INTERNAL' });
  }
  assert.equal(shared.failure(new shared.ApiError('ORIGIN_NOT_ALLOWED', 403)).status, 403);
});

type AuthCase = { session?: any; role?: string; active?: boolean };
function authModule(options: AuthCase = {}) {
  const calls = { sessions: 0, admins: 0 };
  const module = load('lib/subida-precios/auth.ts', name => {
    if (name === 'next-auth') return { getServerSession: async () => {
      calls.sessions++;
      return options.session === undefined ? { user: { userType: 'admin', id: '3' } } : options.session;
    } };
    if (name === 'next/server') return { NextResponse };
    if (name === 'next/navigation') return { redirect: () => forbidden('redirect') };
    if (name === '@/lib/auth') return { authOptions: {} };
    if (name === '@/lib/prisma') return { prisma: { usuarioAdmin: { findUnique: async () => {
      calls.admins++; return { activo: options.active ?? true, rol: options.role ?? 'SUPER_ADMIN', nombre: 'Synthetic' };
    } } } };
    return forbidden(name);
  });
  return { module, calls };
}

function pendingDataset(kind: 'unconfigured' | 'december' | 'missing-basis') {
  const calls = { queries: 0, transactions: 0, bases: 0, stage: 0, allocations: 0 };
  const unexpectedImports: string[] = [];
  const prisma = {
    $queryRaw: async (query: any) => {
      calls.queries++;
      const sql = String(query.sql ?? query.text);
      if (sql.includes('SELECT id, month, version')) return [{ id: 'SYNTHETIC', month: '2026-11', version: 1 }];
      if (sql.includes('AS c')) return [{ c: [{ code: '1', client: 'Synthetic', ccode: 'A', cif: null,
        tariff: 'PERDIU 1', product: 'Red propia', active: true, inc: 100, speed: 1, cost: 0, est: 0 }] }];
      if (sql.includes('AS m')) return [{ m: [{ month: '2026-11', product: 'Red propia', inc: 100, cost: 10, est: 0 }] }];
      if (sql.includes('AS rows')) return [{ rows: [] }];
      return forbidden('fallback query');
    },
    $transaction: async (fn: any, options: any) => {
      calls.transactions++;
      assert.equal(options.isolationLevel, 'RepeatableRead');
      return fn({
        $executeRawUnsafe: async (sql: string) => { assert.equal(sql, 'SET TRANSACTION READ ONLY'); return 0; },
        $queryRawUnsafe: async (sql: string) => {
          assert(sql.includes('current_database()'));
          return [{ db: 'railway', usr: 'postgres', ro: 'on', isolation: 'repeatable read', replication: 'origin' }];
        },
      });
    },
  };
  const module = load('lib/subida-precios/data.ts', name => {
    if (name === '@prisma/client') return { Prisma };
    if (name === '@/lib/prisma') return { prisma };
    if (name === './calc') return calc;
    if (name === './coste') return coste;
    if (name === '../rentabilidad/types') return { RentabilidadError, sourceHash };
    if (name === '../rentabilidad/red-componentes') return redComponents;
    if (name === '../rentabilidad/red-census-reader') return redCensusReader;
    if (name === '../rentabilidad/red-census-decision') return redCensusDecision;
    if (name === '../rentabilidad/bloques-reader') return { businessBlocksStageConfigured: () => { calls.stage++; return true; } };
    if (name === './network-allocation') return { asignarRedPropiaPeriodo: () => { calls.allocations++; return forbidden('allocator fallback'); } };
    if (name === '../rentabilidad/red-componentes-production') return {
      redComponentesProductionConfigured: () => kind !== 'unconfigured',
      readProductionRedComponentesVersions: async () => [{ version: 1 }],
      readProductionRedComponentesBasis: async () => { calls.bases++; throw Error('SELECT private_column FROM private_table'); },
    };
    if (name === '../rentabilidad/red-componentes-production-projection') return {
      productionRedConfig: () => defaultRedComponentesConfig(), productionRedReferences: () => [],
    };
    unexpectedImports.push(name);
    return forbidden(name);
  }, { process: { env: { VERCEL_ENV: 'production', RENTABILIDAD_ENABLED: '1' } } });
  return { module, calls, unexpectedImports };
}
function datasetRoute(auth: ReturnType<typeof authModule>, dataset: () => Promise<unknown>, shared: any) {
  return load('app/api/admin/subida-precios/dataset/route.ts', name => {
    if (name === '@/lib/subida-precios/auth') return auth.module;
    if (name === '@/lib/subida-precios/data') return { construirDataset: dataset };
    if (name === '../_shared') return shared;
    return forbidden(name);
  });
}
const datasetRequest = () => new NextRequest('https://synthetic.invalid/api/admin/subida-precios/dataset?desde=2026-11&hasta=2026-11');

test('authorized Production pending is HTTP 503: unconfigured, December and missing basis; no engine/fallback', async () => {
  for (const kind of ['unconfigured', 'december', 'missing-basis'] as const) {
    for (const role of ['SUPER_ADMIN', 'GERENTE']) {
      const h = pendingDataset(kind), auth = authModule({ role }), shared = sharedModule();
      const period = kind === 'december' ? '2026-12' : '2026-11';
      const route = datasetRoute(auth, () => h.module.construirDataset(period, period), shared);
      const response = await route.GET(datasetRequest());
      assert.equal(response.status, 503, `${kind}/${role}`);
      assert.deepEqual(await response.json(), { error: pendingCode, code: pendingCode });
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.deepEqual(auth.calls, { sessions: 1, admins: 1 });
      assert.deepEqual(h.calls, { queries: 4, transactions: Number(kind !== 'unconfigured'), bases: Number(kind === 'missing-basis'), stage: 0, allocations: 0 });
      assert.deepEqual(h.unexpectedImports, []);
    }
  }
});

test('real ACL denies missing/admin-invalid, impersonated, inactive and other roles before dataset/pending', async () => {
  const cases: [AuthCase, number, number][] = [
    [{ session: null }, 401, 0],
    [{ session: { user: { id: '3', userType: 'client' } } }, 401, 0],
    [{ session: { user: { id: '3', userType: 'admin' }, impersonation: { target: 3 } } }, 403, 0],
    [{ session: { user: { id: 'invalid', userType: 'admin' } } }, 401, 0],
    [{ active: false }, 403, 1], [{ role: 'ADMIN' }, 403, 1], [{ role: 'COMERCIAL' }, 403, 1],
  ];
  for (const [options, status, admins] of cases) {
    const auth = authModule(options);
    let reads = 0;
    const route = datasetRoute(auth, async () => { reads++; throw new RentabilidadError(pendingCode, 503); }, sharedModule());
    const response = await route.GET(datasetRequest());
    assert.equal(response.status, status);
    assert.equal(reads, 0);
    assert.equal(auth.calls.admins, admins);
    assert(!JSON.stringify(await response.json()).includes(pendingCode));
  }
  const manager = authModule({ role: 'GERENTE' });
  assert.equal((await manager.module.requireSubidaAuth({ aprobar: true })).error.status, 403);
});

const estado = { nombre: 'Synthetic', nota: '', ing: {}, cost: {}, pub: 0, capR: 0, inclAnual: false,
  rounding: 0, churnE: 0, churnR: 0, cli: {}, con: {}, aviso: { E: 0, R: 0, P: 0 }, fechaEfecto: '2027-01-01' };
test('approval keeps SUPER_ADMIN ACL; pending 503 never calculates, writes or audits a scenario', async () => {
  for (const role of ['SUPER_ADMIN', 'GERENTE']) {
    const auth = authModule({ role }), shared = sharedModule(), dataset = pendingDataset('missing-basis');
    const calls = { reads: 0, data: 0 };
    const route = load('app/api/admin/subida-precios/escenarios/[id]/aprobar/route.ts', name => {
      if (name === '@prisma/client') return { Prisma };
      if (name === 'zod') return { z };
      if (name === '@/lib/prisma') return { prisma: { $queryRaw: async (query: any) => {
        calls.reads++; assert.match(String(query.sql ?? query.text), /^SELECT estado/);
        return [{ estado, d: '2026-11', h: '2026-11', ea: 'BORRADOR' }];
      } } };
      if (name === '@/lib/subida-precios/auth') return auth.module;
      if (name === '@/lib/subida-precios/data') return { construirDataset: async (d: string, h: string) => {
        calls.data++; return dataset.module.construirDataset(d, h);
      } };
      if (name === '@/lib/subida-precios/calc') return { calcular: () => forbidden('calculate'), kpis: () => forbidden('kpis') };
      if (name === '@/lib/subida-precios/export') return { generarResultado: () => forbidden('export') };
      if (name === '../../../_shared') return shared;
      return forbidden(name);
    });
    const url = 'https://synthetic.invalid/api/admin/subida-precios/escenarios/00000000-0000-4000-8000-000000000001/aprobar';
    const response = await route.POST(new NextRequest(url, { method: 'POST',
      headers: { origin: new URL(url).origin, 'content-type': 'application/json' }, body: JSON.stringify({ confirmo: true }),
    }), { params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }) });
    assert.equal(response.status, role === 'SUPER_ADMIN' ? 503 : 403);
    assert.deepEqual(calls, { reads: Number(role === 'SUPER_ADMIN'), data: Number(role === 'SUPER_ADMIN') });
    assert.deepEqual(dataset.unexpectedImports, []);
    if (role === 'SUPER_ADMIN') assert.deepEqual(await response.json(), { error: pendingCode, code: pendingCode });
  }
});
