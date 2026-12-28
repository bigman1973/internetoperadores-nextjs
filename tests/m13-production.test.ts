import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { z } from 'zod';
import type { M13Access } from '../lib/m13/access';
import type { GroupCommand, Workspace } from '../lib/m13/types';

type Env = Record<string, string | undefined>;
type Principal = { id: number; activo: boolean; rol: string; roles: string[] };
type Identity = { db: string; usr: string };
type Runtime = typeof import('../lib/m13/runtime');
type Contract = typeof import('../lib/m13/contract');
type Access = typeof import('../lib/m13/access');
type Writer = typeof import('../lib/m13/write');
type Reader = typeof import('../lib/m13/read');

// All rows, sessions, IDs and financial figures below are invented test fixtures.
// The production URL is a configuration string only: no client, connection, login,
// real environment, fetch, SQL execution or application bootstrap is ever loaded.
const production: Env = {
  VERCEL_ENV: 'production',
  DATABASE_URL: 'postgres://postgres@yamanote.proxy.rlwy.net:34880/railway',
};
const staging: Env = {
  VERCEL_ENV: 'preview', FINANCE_STAGING_SANDBOX: '1',
  DATABASE_URL: 'postgresql://io_staging_finanzas@fixture.invalid:5432/io_staging_finanzas',
};
const productionIdentity: Identity = { db: 'railway', usr: 'postgres' };
const sourceCache = new Map<string, string>();
function vmModule<T>(file: string, imports: Record<string, unknown>, env: Env = {}): T {
  let source = sourceCache.get(file);
  if (!source) {
    source = ts.transpileModule(readFileSync(fileURLToPath(new URL(`../lib/${file}.ts`, import.meta.url)), 'utf8'), {
      fileName: `${file}.ts`, compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
      },
    }).outputText;
    sourceCache.set(file, source);
  }
  const module = { exports: {} };
  runInNewContext(source, {
    module, exports: module.exports, URL, Buffer, Date,
    process: Object.freeze({ env }),
    require: (id: string) => {
      assert.ok(Object.hasOwn(imports, id), `Import no autorizado en ${file}: ${id}`);
      return imports[id];
    },
  }, { filename: `${file}.vm.cjs`, timeout: 3000 });
  return module.exports as T;
}
const runtime = vmModule<Runtime>('m13/runtime', {});
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
function contractFor(env: Env) {
  return vmModule<Contract>('m13/contract', { zod: { z }, './runtime': runtime }, env);
}
function ownerPolicy(env: Env) {
  return vmModule<typeof import('../lib/area4/policy')>('area4/policy', {
    '../impuestos/auth-permisos': { permisosFin: () => { throw new Error('Política ajena al test'); } },
    './section-registry': { AREA4_ACTIONS: [], area4CodeIsBaseline: () => false },
  }, env);
}
async function rejectsM13(operation: Promise<unknown>, code: string, status: number) {
  await assert.rejects(operation, (error: any) => {
    assert.equal(error.code, code); assert.equal(error.status, status); return true;
  });
}
const fullAccess: M13Access = { actorId: 3, canManage: true, canConfirm: true, canExport: true, canMargin: true };
const readAccess: M13Access = { actorId: 8, canManage: false, canConfirm: false, canExport: false, canMargin: false };
const actor = (id = 3, rol = 'SUPER_ADMIN', activo = true): Principal => ({ id, rol, activo, roles: [] });
const area = 'admin.finanzas.grupos';
const flags = ['FINANCE_DEPLOYMENT_READ_ONLY', 'IO_PRODUCTION_READ_ONLY'] as const;

test('runtime: producción exacta funciona sin añadir flags y devuelve su identidad', () => {
  const contract = contractFor({ ...production });
  assert.equal(runtime.productionConfigured(production), true);
  assert.equal(runtime.productionConfigured({ ...production, DATABASE_URL: production.DATABASE_URL!.replace('postgres:', 'postgresql:') }), true);
  assert.equal(contract.stagingConfigured(production), false);
  assert.deepEqual(plain(contract.configuredIdentity(production)), productionIdentity);
  assert.deepEqual(plain(contract.assertConfiguration()), productionIdentity);
  assert.equal(runtime.m13ReadOnly(production), false);
});

for (const [label, change] of [
  ['mezcla sandbox', { FINANCE_STAGING_SANDBOX: '1' }],
  ['preview', { VERCEL_ENV: 'preview' }], ['development', { VERCEL_ENV: 'development' }],
  ['entorno ausente', { VERCEL_ENV: undefined }], ['entorno con mayúsculas', { VERCEL_ENV: 'Production' }],
  ['entorno con espacios', { VERCEL_ENV: 'production ' }],
  ['URL ausente', { DATABASE_URL: undefined }], ['URL malformada', { DATABASE_URL: 'not-a-url' }],
  ['host distinto', { DATABASE_URL: 'postgres://postgres@fixture.invalid:34880/railway' }],
  ['sufijo del host', { DATABASE_URL: 'postgres://postgres@yamanote.proxy.rlwy.net.fixture.invalid:34880/railway' }],
  ['puerto distinto', { DATABASE_URL: 'postgres://postgres@yamanote.proxy.rlwy.net:34881/railway' }],
  ['puerto ausente', { DATABASE_URL: 'postgres://postgres@yamanote.proxy.rlwy.net/railway' }],
  ['base distinta', { DATABASE_URL: 'postgres://postgres@yamanote.proxy.rlwy.net:34880/fixture' }],
  ['base con sufijo', { DATABASE_URL: 'postgres://postgres@yamanote.proxy.rlwy.net:34880/railway/' }],
  ['usuario distinto', { DATABASE_URL: 'postgres://fixture@yamanote.proxy.rlwy.net:34880/railway' }],
  ['usuario ausente', { DATABASE_URL: 'postgres://yamanote.proxy.rlwy.net:34880/railway' }],
  ['usuario mal codificado', { DATABASE_URL: 'postgres://%ZZ@yamanote.proxy.rlwy.net:34880/railway' }],
  ['protocolo https', { DATABASE_URL: 'https://postgres@yamanote.proxy.rlwy.net:34880/railway' }],
  ['protocolo mysql', { DATABASE_URL: 'mysql://postgres@yamanote.proxy.rlwy.net:34880/railway' }],
  ['base staging en producción', { DATABASE_URL: staging.DATABASE_URL }],
] satisfies [string, Env][]) {
  test(`runtime: rechaza ${label} sin fallback`, () => {
    const env = { ...production, ...change };
    assert.equal(runtime.productionConfigured(env), false);
    const contract = contractFor(env);
    assert.equal(contract.configuredIdentity(env), null);
    assert.throws(() => contract.assertConfiguration(), { code: 'M13_RUNTIME_DISABLED', status: 404 });
  });
}

test('runtime: staging conserva su contrato y no acepta mezclas con producción', () => {
  const contract = contractFor({ ...staging });
  assert.equal(contract.stagingConfigured(staging), true);
  assert.equal(runtime.productionConfigured(staging), false);
  assert.deepEqual(plain(contract.assertConfiguration()), { db: 'io_staging_finanzas', usr: 'io_staging_finanzas' });
  assert.equal(contract.stagingConfigured({ ...staging, FINANCE_DEPLOYMENT_READ_ONLY: '1' }), true);
  for (const change of [{ VERCEL_ENV: 'production' }, { FINANCE_STAGING_SANDBOX: undefined },
    { IO_PRODUCTION_READ_ONLY: '1' }, { DATABASE_URL: production.DATABASE_URL }]) {
    const env = { ...staging, ...change };
    assert.equal(contract.stagingConfigured(env), false);
    assert.equal(contract.configuredIdentity(env), null);
  }
});

for (const flag of flags) {
  test(`runtime: ${flag} bloquea escritura, no configuración production`, () => {
    const env = { ...production, [flag]: '1' };
    assert.equal(runtime.productionConfigured(env), true);
    assert.equal(runtime.m13ReadOnly(env), true);
    assert.deepEqual(plain(contractFor(env).assertConfiguration()), productionIdentity);
    for (const value of [undefined, '0', 'true', 'yes', ' 1']) {
      assert.equal(runtime.m13ReadOnly({ ...production, [flag]: value }), false);
    }
  });
}

test('runtime: identidad viva exige exactamente una fila y coincidencia db/usuario', () => {
  assert.equal(runtime.m13IdentityMatches([productionIdentity], productionIdentity), true);
  for (const rows of [[], [productionIdentity, productionIdentity],
    [{ ...productionIdentity, db: 'fixture' }], [{ ...productionIdentity, usr: 'fixture' }],
    [{ db: 'Railway', usr: 'postgres' }], [{ db: 'railway', usr: 'postgres ' }]]) {
    assert.equal(runtime.m13IdentityMatches(rows, productionIdentity), false);
  }
});

type Permission = { lectura: boolean; escritura?: boolean; confirmar?: boolean; exportar: boolean };
function accessHarness(overrides: Env = {}) {
  const env: Env = { ...production, AREA4_OWNER_USER_ID: '3', ...overrides };
  const events: string[] = [];
  const state = {
    session: { user: { id: '3', userType: 'admin' } } as any,
    trusted: { status: 'absent' }, actor: actor() as Principal | null,
    identity: [productionIdentity] as Identity[],
    permissions: { [area]: { lectura: true, exportar: true }, 'admin.rentabilidad': { lectura: false, exportar: false } } as Record<string, Permission>,
  };
  const contract = contractFor(env);
  const policy = ownerPolicy(env);
  const module = vmModule<Access>('m13/access', {
    'next-auth': { getServerSession: async () => { events.push('session'); return state.session; } },
    '@/lib/auth': { authOptions: Object.freeze({ fixture: true }) },
    '@/lib/prisma': { prisma: {
      $queryRaw: async (...args: unknown[]) => {
        events.push('identity'); assert.match(statement(args).text, /current_database\(\).*current_user/);
        return state.identity;
      },
      usuarioAdmin: { findUnique: async (query: any) => {
        events.push('actor'); assert.equal(query.where.id, Number(state.session.user.id));
        assert.deepEqual(plain(query.select), { id: true, activo: true, rol: true, roles: true });
        return state.actor;
      } },
    } },
    '@/lib/area4/policy': policy,
    '@/lib/permisos': { verificarPermisoServer: async (id: number, code: string) => {
      events.push(`permission:${code}`); assert.equal(id, Number(state.session.user.id));
      return state.permissions[code] ?? { lectura: false, exportar: false };
    } },
    '@/lib/impersonation-context': { trustedImpersonationContextResolutionFromRequest: async () => {
      events.push('trusted'); return state.trusted;
    } },
    './contract': contract, './runtime': runtime,
  }, env);
  return { env, events, state, module, contract };
}

test('access real: owner 3 con identidad viva puede leer, gestionar, confirmar y ver margen', async () => {
  const h = accessHarness();
  assert.deepEqual(plain(await h.module.requireM13Access(true)), fullAccess);
  assert.deepEqual(h.events, ['session', 'trusted', 'identity', 'actor', `permission:${area}`]);
});

test('access real: configuración inválida se deniega antes de sesión o DB', async () => {
  const h = accessHarness({ VERCEL_ENV: 'preview' });
  await rejectsM13(h.module.requireM13Access(), 'M13_RUNTIME_DISABLED', 404);
  assert.deepEqual(h.events, []);
});

for (const [label, session] of [
  ['sin sesión', null], ['sin usuario', {}], ['usuario cliente', { user: { id: '3', userType: 'cliente' } }],
  ['ID cero', { user: { id: '0', userType: 'admin' } }],
  ['ID negativo', { user: { id: '-3', userType: 'admin' } }],
  ['ID fraccionario', { user: { id: '3.5', userType: 'admin' } }],
  ['ID no numérico', { user: { id: 'fixture', userType: 'admin' } }],
  ['ID inseguro', { user: { id: '9007199254740992', userType: 'admin' } }],
] as const) {
  test(`access real: ${label} no llega a identidad ni permisos`, async () => {
    const h = accessHarness(); h.state.session = session;
    await rejectsM13(h.module.requireM13Access(), 'M13_UNAUTHORIZED', 401);
    assert.deepEqual(h.events, ['session']);
  });
}

for (const [label, sessionActing, trusted] of [
  ['impersonation de sesión', true, 'absent'], ['trusted válido', false, 'valid'],
  ['trusted inválido', false, 'invalid'], ['trusted desconocido', false, 'unverified'],
] as const) {
  test(`access real: ${label} deniega antes de identidad`, async () => {
    const h = accessHarness(); h.state.session.impersonation = sessionActing; h.state.trusted.status = trusted;
    await rejectsM13(h.module.requireM13Access(), 'M13_NO_ACTING', 403);
    assert.ok(!h.events.includes('identity')); assert.ok(!h.events.includes('actor'));
  });
}

for (const [label, rows] of [
  ['cero filas', []], ['dos filas', [productionIdentity, productionIdentity]],
  ['otra base', [{ db: 'fixture', usr: 'postgres' }]],
  ['otro usuario', [{ db: 'railway', usr: 'fixture' }]],
] satisfies [string, Identity[]][]) {
  test(`access real: identidad viva ${label} falla antes del actor`, async () => {
    const h = accessHarness(); h.state.identity = rows;
    await rejectsM13(h.module.requireM13Access(), 'M13_DATABASE_IDENTITY', 404);
    assert.deepEqual(h.events, ['session', 'trusted', 'identity']);
  });
}

for (const liveActor of [null, actor(3, 'SUPER_ADMIN', false)]) {
  test(`access real: actor ${liveActor ? 'inactivo' : 'ausente'} no consulta permisos`, async () => {
    const h = accessHarness(); h.state.actor = liveActor;
    await rejectsM13(h.module.requireM13Access(), 'M13_UNAUTHORIZED', 401);
    assert.deepEqual(h.events, ['session', 'trusted', 'identity', 'actor']);
  });
}

test('access real: owner tampoco evita lectura exacta revocada ni hereda admin.finanzas', async () => {
  const h = accessHarness();
  h.state.permissions = {
    'admin.finanzas': { lectura: true, escritura: true, exportar: true },
    [area]: { lectura: false, escritura: true, confirmar: true, exportar: true },
  };
  await rejectsM13(h.module.requireM13Access(), 'M13_NO_READ', 403);
  assert.equal(h.events.at(-1), `permission:${area}`);
});

for (const role of ['GERENTE', 'ADMIN', 'SUPER_ADMIN']) {
  test(`access real: actor no owner ${role} solo lee aunque su permiso incluya escritura/confirmar`, async () => {
    const h = accessHarness(); h.state.session.user.id = '8'; h.state.actor = actor(8, role);
    h.state.permissions[area] = { lectura: true, escritura: true, confirmar: true, exportar: false };
    assert.deepEqual(plain(await h.module.requireM13Access()), readAccess);
    await rejectsM13(h.module.requireM13Access(true), 'M13_OWNER_REQUIRED', 403);
  });
}

test('access real: Rentabilidad exacta habilita margen, no gestión, confirmación ni exportación', async () => {
  const h = accessHarness(); h.state.session.user.id = '8'; h.state.actor = actor(8, 'GERENTE');
  h.state.permissions[area].exportar = false;
  h.state.permissions['admin.rentabilidad'].lectura = true;
  assert.deepEqual(plain(await h.module.requireM13Access()), { ...readAccess, canMargin: true });
  assert.deepEqual(h.events.slice(-2), [`permission:${area}`, 'permission:admin.rentabilidad']);
});

test('access real: owner 4 puede gestionar pero jamás confirmar aunque sea SUPER_ADMIN', async () => {
  const h = accessHarness({ AREA4_OWNER_USER_ID: '4' });
  h.state.session.user.id = '4'; h.state.actor = actor(4);
  assert.deepEqual(plain(await h.module.requireM13Access(true)), { ...fullAccess, actorId: 4, canConfirm: false });
});

test('access real: actor 3 sin configuración owner no adquiere gestión por su ID', async () => {
  const h = accessHarness({ AREA4_OWNER_USER_ID: undefined });
  assert.deepEqual(plain(await h.module.requireM13Access()), { ...fullAccess, canManage: false, canConfirm: false, canMargin: false });
  await rejectsM13(h.module.requireM13Access(true), 'M13_OWNER_REQUIRED', 403);
});

for (const overrides of [{ [flags[0]]: '1' }, { [flags[1]]: '1' }, { [flags[0]]: '1', [flags[1]]: '1' }]) {
  test(`access real: RO ${Object.keys(overrides).join('+')} permite reads pero deniega writes`, async () => {
    const h = accessHarness(overrides);
    assert.deepEqual(plain(await h.module.requireM13Access(false)), { ...fullAccess, canManage: false, canConfirm: false });
    await rejectsM13(h.module.requireM13Access(true), 'M13_OWNER_REQUIRED', 403);
  });
}

type Statement = { text: string; values: unknown[] };
function statement(args: unknown[]): Statement {
  if (Array.isArray(args[0])) return { text: (args[0] as string[]).join('?'), values: args.slice(1) };
  return args[0] as Statement;
}
const prismaMock = {
  TransactionIsolationLevel: { Serializable: 'Serializable', RepeatableRead: 'RepeatableRead' },
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join('?'), values }),
  join: (values: unknown[]) => ({ text: values.map(() => '?').join(','), values }),
};
const groupId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const auditId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const createCommand: GroupCommand = { action: 'create', name: 'Grupo ficticio', notes: 'Solo fixture', companyIds: [22, 11] };
function writerHarness(overrides: Env = {}) {
  const env: Env = { ...production, AREA4_OWNER_USER_ID: '3', ...overrides };
  const contract = contractFor(env);
  const events: string[] = [], reads: Statement[] = [], writes: Statement[] = [];
  const transactions: unknown[] = [];
  const state = {
    actors: [actor()] as Principal[], identityError: false,
    onIdentity: () => {},
    workspace: { companies: [{ id: 11 }, { id: 22 }], groups: [], proposals: [],
      schemaReady: true, canManage: true, canConfirm: true, canExport: true, warnings: [] } as unknown as Workspace,
  };
  const tx = {
    $queryRaw: async (...args: unknown[]) => {
      const query = statement(args); reads.push(query);
      if (/FROM usuarios_admin/.test(query.text)) { events.push('actor'); return state.actors; }
      if (/pg_advisory_xact_lock/.test(query.text)) { events.push('lock'); return [{ locked: '' }]; }
      throw new Error(`Lectura no prevista: ${query.text}`);
    },
    $executeRaw: async (...args: unknown[]) => { events.push('write'); writes.push(statement(args)); return 1; },
  };
  let uuid = 0;
  const module = vmModule<Writer>('m13/write', {
    'node:crypto': { randomUUID: () => uuid++ === 0 ? groupId : auditId },
    '@prisma/client': { Prisma: prismaMock },
    '@/lib/prisma': { prisma: { $transaction: async (callback: (value: typeof tx) => unknown, options: unknown) => {
      events.push('transaction'); transactions.push(plain(options)); return callback(tx);
    } } },
    '@/lib/area4/policy': ownerPolicy(env),
    './access': { assertIdentity: async (value: unknown) => {
      assert.equal(value, tx); events.push('identity'); state.onIdentity();
      if (state.identityError) throw new contract.M13Error(404, 'M13_DATABASE_IDENTITY', 'Fixture identidad inválida');
    } },
    './contract': contract, './runtime': runtime,
    './read': { readWorkspaceTx: async (value: unknown, access: unknown) => {
      assert.equal(value, tx); assert.ok(access); events.push('workspace'); return state.workspace;
    } },
  }, env);
  return { env, events, reads, writes, transactions, state, module };
}

for (const overrides of [{ [flags[0]]: '1' }, { [flags[1]]: '1' }, { [flags[0]]: '1', [flags[1]]: '1' }]) {
  test(`writer real: RO ${Object.keys(overrides).join('+')} se revalida dentro de tx aun con canManage true`, async () => {
    const h = writerHarness(overrides);
    await rejectsM13(h.module.executeCommand(createCommand, fullAccess), 'M13_READ_ONLY', 403);
    assert.deepEqual(h.events, ['transaction', 'identity']);
    assert.deepEqual(h.reads, []); assert.deepEqual(h.writes, []);
    assert.deepEqual(h.transactions, [{ isolationLevel: 'Serializable', timeout: 30000, maxWait: 10000 }]);
  });
}

for (const flag of flags) {
  test(`writer real: cambio tardío de ${flag} tras identity tampoco consulta actor/lock/workspace`, async () => {
    const h = writerHarness(); h.state.onIdentity = () => { h.env[flag] = '1'; };
    await rejectsM13(h.module.executeCommand(createCommand, fullAccess), 'M13_READ_ONLY', 403);
    assert.deepEqual(h.events, ['transaction', 'identity']);
    assert.equal(h.reads.length, 0); assert.equal(h.writes.length, 0);
  });
}

test('writer real: no owner se bloquea antes de abrir transacción', async () => {
  const h = writerHarness();
  await rejectsM13(h.module.executeCommand(createCommand, readAccess), 'M13_OWNER_REQUIRED', 403);
  assert.deepEqual(h.events, []);
});

for (const action of ['confirm', 'dismiss'] as const) {
  for (const access of [{ ...fullAccess, actorId: 4 }, { ...fullAccess, canConfirm: false }]) {
    test(`writer real: ${action} actor ${access.actorId} canConfirm=${access.canConfirm} deniega antes de tx`, async () => {
      const h = writerHarness();
      const command: GroupCommand = action === 'confirm'
        ? { action, proposalKey: 'fixture-proposal', name: 'Grupo ficticio', notes: '' }
        : { action, proposalKey: 'fixture-proposal' };
      await rejectsM13(h.module.executeCommand(command, access), 'M13_VICTOR_REQUIRED', 403);
      assert.deepEqual(h.events, []);
    });
  }
}

test('writer real: identidad inválida aborta antes del actor, lock, workspace y writes', async () => {
  const h = writerHarness(); h.state.identityError = true;
  await rejectsM13(h.module.executeCommand(createCommand, fullAccess), 'M13_DATABASE_IDENTITY', 404);
  assert.deepEqual(h.events, ['transaction', 'identity']); assert.equal(h.writes.length, 0);
});

for (const [label, actors] of [
  ['inactivo', [actor(3, 'SUPER_ADMIN', false)]], ['ausente', []],
  ['rol revocado', [actor(3, 'GERENTE')]], ['otro owner', [actor(4)]],
] satisfies [string, Principal[]][]) {
  test(`writer real: actor vivo ${label} aborta antes de lock y writes`, async () => {
    const h = writerHarness(); h.state.actors = actors;
    await rejectsM13(h.module.executeCommand(createCommand, fullAccess), 'M13_OWNER_REQUIRED', 403);
    assert.deepEqual(h.events, ['transaction', 'identity', 'actor']);
    assert.match(h.reads[0].text, /LIMIT 1 FOR SHARE/);
    assert.deepEqual(h.reads[0].values, [3]); assert.equal(h.writes.length, 0);
  });
}

test('writer real: crear con owner vivo conserva Serializable y auditoría sin tocar fuentes de negocio', async () => {
  const h = writerHarness();
  assert.deepEqual(plain(await h.module.executeCommand({ ...createCommand, companyIds: [...createCommand.companyIds] }, fullAccess)), { ok: true });
  assert.deepEqual(h.transactions, [{ isolationLevel: 'Serializable', timeout: 30000, maxWait: 10000 }]);
  assert.deepEqual(h.events.slice(0, 5), ['transaction', 'identity', 'actor', 'lock', 'workspace']);
  assert.equal(h.writes.length, 4);
  assert.match(h.writes[0].text, /^INSERT INTO (?:public\.)?m13_grupos\(/);
  assert.match(h.writes[1].text, /^DELETE FROM (?:public\.)?m13_grupo_empresas/);
  assert.match(h.writes[2].text, /^INSERT INTO (?:public\.)?m13_grupo_empresas/);
  const audit = h.writes[3]; assert.match(audit.text, /^INSERT INTO (?:public\.)?m13_grupos_auditoria/);
  assert.deepEqual(audit.values.slice(0, 5), [auditId, groupId, 3, 'create', null]);
  assert.deepEqual(JSON.parse(audit.values[5] as string), {
    id: groupId, name: createCommand.name, notes: createCommand.notes, version: 1, companyIds: [11, 22],
  });
  assert.equal(audit.values[6], null);
  for (const query of h.writes) assert.doesNotMatch(query.text, /\b(?:CREATE|ALTER|GRANT|UPDATE (?:clientes|facturas|usuarios)|INSERT INTO (?:clientes|facturas|usuarios))\b/i);
});

test('writer real: falta de tablas devuelve error, nunca intenta DDL ni writes', async () => {
  const h = writerHarness(); h.state.workspace.schemaReady = false;
  await rejectsM13(h.module.executeCommand(createCommand, fullAccess), 'M13_SCHEMA_REQUIRED', 503);
  assert.equal(h.writes.length, 0);
});

const core = vmModule<typeof import('../lib/m13/core')>('m13/core', { 'node:crypto': { createHash } });
const alerts = vmModule<typeof import('../lib/m13/alerts')>('m13/alerts', { './core': core });
function readerHarness(overrides: Env = {}) {
  const access = accessHarness(overrides);
  const events: string[] = [], reads: Statement[] = [], transactions: unknown[] = [];
  const state = {
    identity: [productionIdentity] as Identity[], schemaReady: true, lines: false, snapshots: false,
    companies: [
      { id: 11, nombre: 'Empresa ficticia Azur', nif: null, cif: null, email: null, codigo: 'FIX-A', ispGestionId: '9101', clienteIdIsp: 'FIX-CONTRACT-A' },
      { id: 22, nombre: 'Empresa ficticia Ocre', nif: null, cif: null, email: null, codigo: 'FIX-B', ispGestionId: '9202', clienteIdIsp: 'FIX-CONTRACT-B' },
    ],
    invoices: [
      { id: 101, idCliente: 9101, fecha: new Date('2026-03-04T00:00:00Z'), base: '100.00', total: '121.00', totalPendiente: '21.00' },
      { id: 102, idCliente: 9202, fecha: new Date('2026-03-05T00:00:00Z'), base: '50.00', total: '60.50', totalPendiente: '0.00' },
      { id: 103, idCliente: 9101, fecha: new Date('2026-02-04T00:00:00Z'), base: '25.00', total: '30.25', totalPendiente: '10.00' },
    ],
    contracts: [
      { id: 201, ispGestionContratoId: 'FIX-SERVICE-A', clienteId: 'FIX-CONTRACT-A', titulo: 'Licencia ficticia A', tarifa: '', precio: '10.00', fechaInicio: new Date('2026-01-01T00:00:00Z'), fechaBaja: null, activo: true },
      { id: 202, ispGestionContratoId: 'FIX-SERVICE-B', clienteId: 'FIX-CONTRACT-B', titulo: 'Licencia ficticia B', tarifa: '', precio: '20.00', fechaInicio: new Date('2026-01-01T00:00:00Z'), fechaBaja: null, activo: true },
    ],
    lineRows: [] as any[], snapshotRows: [] as any[],
  };
  const paged = (name: string, rows: () => any[]) => ({ findMany: async (query: any) => {
    events.push(name); assert.equal(query.take, 500); assert.equal(query.skip, 0);
    if (name === 'invoices') {
      assert.deepEqual(plain(query.where.idCliente.in), [9101, 9202]);
      assert.equal(query.where.fecha.lt.toISOString(), '2026-04-01T00:00:00.000Z');
    }
    if (name === 'contracts') assert.deepEqual(plain(query.where.clienteId.in), ['FIX-CONTRACT-A', 'FIX-CONTRACT-B']);
    return rows();
  } });
  const tx = {
    $queryRaw: async (...args: unknown[]) => {
      const query = statement(args); reads.push(query);
      if (/current_database\(\)/.test(query.text)) { events.push('identity'); return state.identity; }
      events.push('query');
      if (/AS ready/.test(query.text)) return [{ ready: state.schemaReady }];
      if (/AS lines/.test(query.text)) return [{ lines: state.lines, snapshots: state.snapshots }];
      if (/FROM (?:public\.)?m13_grupos ORDER/.test(query.text)) return [{ id: groupId, name: 'Grupo de fixture', notes: '', version: 1 }];
      if (/FROM (?:public\.)?m13_grupo_empresas/.test(query.text)) return [{ companyId: 11, groupId }, { companyId: 22, groupId }];
      if (/FROM (?:public\.)?m13_propuestas_descartadas/.test(query.text)) return [];
      throw new Error(`Lectura no prevista: ${query.text}`);
    },
    $executeRaw: async () => { events.push('WRITE_FORBIDDEN'); throw new Error('El lector no puede escribir ni preparar tablas'); },
    clienteWeb: paged('companies', () => state.companies),
    factura: paged('invoices', () => state.invoices),
    contratoServicio: paged('contracts', () => state.contracts),
    rentabilidadLinea: paged('lines', () => state.lineRows),
    rentabilidadSnapshot: { findMany: async (query: any) => {
      events.push('snapshots'); assert.equal(query.take, 1);
      assert.deepEqual(plain(query.where), { month: '2026-03', kind: 'PROYECCION' });
      return state.snapshotRows;
    } },
  };
  const module = vmModule<Reader>('m13/read', {
    '@prisma/client': { Prisma: prismaMock },
    '@/lib/prisma': { prisma: { $transaction: async (callback: (value: typeof tx) => unknown, options: unknown) => {
      events.push('transaction'); transactions.push(plain(options)); return callback(tx);
    } } },
    './access': { assertIdentity: access.module.assertIdentity },
    './contract': access.contract, './core': core, './alerts': alerts,
  }, access.env);
  const assertReadOnlyQueries = () => {
    assert.ok(!events.includes('WRITE_FORBIDDEN'));
    for (const query of reads) {
      assert.match(query.text, /^SELECT /);
      assert.doesNotMatch(query.text, /\b(?:CREATE|ALTER|DROP|GRANT|INSERT|UPDATE|DELETE)\b/i);
    }
  };
  return { module, state, events, reads, transactions, assertReadOnlyQueries };
}

for (const overrides of [{}, { [flags[0]]: '1' }, { [flags[1]]: '1' }, { [flags[0]]: '1', [flags[1]]: '1' }]) {
  test(`reader real: workspace y detalle production con RO=${Object.keys(overrides).join('+') || 'ninguno'}`, async () => {
    const h = readerHarness(overrides);
    const workspace = await h.module.readWorkspace(readAccess);
    assert.equal(workspace.schemaReady, true); assert.equal(workspace.canManage, false);
    assert.deepEqual(plain(workspace.groups[0].companyIds), [11, 22]);
    const detail = await h.module.readDetail(groupId, '2026-03', readAccess);
    assert.equal(detail.total.billedNetCents, 10000 + 5000);
    assert.equal(detail.total.billedGrossCents, 12100 + 6050);
    assert.equal(detail.total.collectedCents, (12100 - 2100) + 6050);
    assert.equal(detail.total.debtCents, 2100 + 1000);
    assert.equal(detail.total.activeContracts, 2);
    assert.equal(detail.total.marginCents, null); assert.equal(detail.total.marginPending, true);
    assert.equal(detail.sourceAt, null); assert.deepEqual(plain(detail.alerts), []);
    assert.ok(detail.services.every(service => service.quantity === null));
    assert.ok(detail.warnings.some(warning => /No hay detalle local/.test(warning)));
    assert.ok(detail.warnings.some(warning => /margen está oculto/.test(warning)));
    assert.deepEqual(h.transactions, [
      { isolationLevel: 'RepeatableRead', timeout: 30000 }, { isolationLevel: 'RepeatableRead', timeout: 60000 },
    ]);
    assert.deepEqual(h.events.slice(0, 3), ['transaction', 'identity', 'companies']);
    assert.equal(h.events.filter(event => event === 'identity').length, 2);
    h.assertReadOnlyQueries();
  });
}

test('reader real: importes cambian con las fuentes mock; no hay cifras de negocio hardcodeadas', async () => {
  const h = readerHarness(); h.state.invoices = []; h.state.contracts = [];
  const detail = await h.module.readDetail(groupId, '2026-03', readAccess);
  assert.equal(detail.total.invoiceCount, 0); assert.equal(detail.total.billedNetCents, 0);
  assert.equal(detail.total.billedGrossCents, 0); assert.equal(detail.total.collectedCents, 0);
  assert.equal(detail.total.debtCents, 0); assert.equal(detail.total.activeContracts, 0);
  assert.equal(detail.total.marginCents, null); assert.deepEqual(plain(detail.services), []);
  h.assertReadOnlyQueries();
});

test('reader real: margen procede de snapshots y líneas existentes, nunca de estimaciones inventadas', async () => {
  const h = readerHarness(); h.state.lines = true; h.state.snapshots = true;
  h.state.lineRows = [{ id: 'FIX-LINE-A', mesServicio: '2026-03', facturaISPId: 101,
    importeBaseDecimal: '100.00', payload: { clientCode: 'FIX-A', concept: 'Licencia ficticia A', quantity: '10', unitPrice: '10.00' } }];
  h.state.snapshotRows = [{ createdAt: new Date('2026-03-09T10:00:00Z'), payload: { clients: [
    { clientCode: 'FIX-A', margin: 12.34, pending: false, estimatedCost: 0 },
    { clientCode: 'FIX-B', margin: -2, pending: false, estimatedCost: -1 },
  ] } }];
  const detail = await h.module.readDetail(groupId, '2026-03', { ...readAccess, canMargin: true });
  assert.equal(detail.total.marginCents, 1234 - 200); assert.equal(detail.total.marginPending, true);
  assert.equal(detail.summaries[0].marginCents, 1234); assert.equal(detail.summaries[0].marginPending, false);
  assert.equal(detail.summaries[1].marginCents, -200); assert.equal(detail.summaries[1].marginPending, true);
  assert.equal(detail.sourceAt, '2026-03-09T10:00:00.000Z');
  assert.ok(h.events.includes('lines')); assert.ok(h.events.includes('snapshots'));
  h.assertReadOnlyQueries();
});

test('reader real: sin permiso margen no consulta snapshots aunque existan tablas', async () => {
  const h = readerHarness(); h.state.snapshots = true;
  const detail = await h.module.readDetail(groupId, '2026-03', readAccess);
  assert.equal(detail.total.marginCents, null); assert.equal(detail.sourceAt, null);
  assert.ok(!h.events.includes('snapshots')); h.assertReadOnlyQueries();
});

test('reader real: tablas de rentabilidad ausentes avisan y dejan margen sin datos, no cero', async () => {
  const h = readerHarness();
  const detail = await h.module.readDetail(groupId, '2026-03', { ...readAccess, canMargin: true });
  assert.ok(detail.warnings.some(warning => /No hay datos de margen/.test(warning)));
  assert.equal(detail.total.marginCents, null); assert.equal(detail.total.marginPending, true);
  assert.ok(!h.events.includes('lines')); assert.ok(!h.events.includes('snapshots'));
  h.assertReadOnlyQueries();
});

test('reader real: tablas M13 ausentes producen warning en workspace y 503 en detalle sin DDL', async () => {
  const h = readerHarness(); h.state.schemaReady = false;
  const workspace = await h.module.readWorkspace(fullAccess);
  assert.equal(workspace.schemaReady, false); assert.equal(workspace.companies.length, 2);
  assert.equal(workspace.canManage, false); assert.equal(workspace.canConfirm, false); assert.equal(workspace.canExport, false);
  assert.deepEqual(plain(workspace.groups), []); assert.deepEqual(plain(workspace.proposals), []);
  assert.ok(workspace.warnings.some(warning => /Falta preparar las tablas/.test(warning)));
  await rejectsM13(h.module.readDetail(groupId, '2026-03', fullAccess), 'M13_SCHEMA_REQUIRED', 503);
  assert.ok(!h.events.includes('invoices')); assert.ok(!h.events.includes('contracts'));
  h.assertReadOnlyQueries();
});

for (const method of ['workspace', 'detail'] as const) {
  test(`reader real: ${method} rechaza identidad viva inválida antes de leer empresas`, async () => {
    const h = readerHarness(); h.state.identity = [];
    const result = method === 'workspace' ? h.module.readWorkspace(readAccess) : h.module.readDetail(groupId, '2026-03', readAccess);
    await rejectsM13(result, 'M13_DATABASE_IDENTITY', 404);
    assert.deepEqual(h.events, ['transaction', 'identity']); h.assertReadOnlyQueries();
  });
}
