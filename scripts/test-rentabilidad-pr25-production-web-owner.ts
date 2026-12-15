import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

/** Synthetic-only auth proof. The session provider and live capability check are closed stubs;
 * no session acquisition, user/session mutation, network or database service is available. */
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'lib/rentabilidad/auth.ts');
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const productionEnv: Record<string, string | undefined> = {
  DATABASE_URL: 'postgresql://postgres@yamanote.proxy.rlwy.net:34880/railway',
  VERCEL_ENV: 'production', RENTABILIDAD_ENABLED: '1',
  RENTABILIDAD_PRODUCTION_READ_ONLY: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1',
  FINANCE_STAGING_SANDBOX: '0', AREA4_OWNER_USER_ID: '3',
};

type State = {
  session: any; admin: any; capability: 'allow' | 'deny' | 'wrong-principal' | 'impersonating';
  calls: string[]; capabilityCalls: any[];
};

function harness(patch: Partial<State> = {}, envPatch: Record<string, string | undefined> = {}) {
  const state: State = {
    session: { user: { id: '3', userType: 'admin' } },
    admin: { id: 3, rol: 'SUPER_ADMIN', roles: [], activo: true },
    capability: 'allow', calls: [], capabilityCalls: [], ...patch,
  };
  const env = { ...productionEnv, ...envPatch };
  const prisma = {
    usuarioAdmin: { findUnique: async (args: any) => {
      state.calls.push('admin'); assert.deepEqual(copy(args.where), { id: Number(state.session?.user?.id ?? 0) });
      return copy(state.admin);
    } },
  };
  const nextResponse = { json(body: any, init: any) { return { body, status: init.status, headers: init.headers }; } };
  const module = { exports: {} as any };
  const code = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
    fileName: source, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, {
    module, exports: module.exports, URL, process: { env }, console: { log() { throw Error('LOG_FORBIDDEN'); }, warn() { throw Error('LOG_FORBIDDEN'); }, error() { throw Error('LOG_FORBIDDEN'); } },
    require(name: string) {
      if (name === 'next-auth') return { getServerSession: async () => { state.calls.push('session'); return copy(state.session); } };
      if (name === 'next/server') return { NextResponse: nextResponse };
      if (name === 'next/navigation') return { redirect: () => { throw Error('REDIRECT_FORBIDDEN'); } };
      if (name === '@/lib/auth') return { authOptions: {} };
      if (name === '@/lib/prisma') return { prisma };
      if (name === './store') return {
        assertRentabilidadReadConfiguration: () => {
          if (env.VERCEL_ENV !== 'production' || env.RENTABILIDAD_ENABLED !== '1') throw Error('CONFIG_DISABLED');
          return 'production-read-only';
        },
        assertRentabilidadConfiguration: () => { throw Error('READ_ONLY'); },
        assertRentabilidadReadIdentity: async () => { state.calls.push('identity'); return 'production-read-only'; },
      };
      if (name === '@/lib/area4/live-admin') return {
        requireArea4Capability: async (_db: any, area: string, capability: string, surface: string) => {
          state.capabilityCalls.push({ area, capability, surface });
          if (state.capability === 'allow') return { ok: true, principal: { id: 3, rol: 'SUPER_ADMIN', activo: true }, session: { user: { id: '3' } } };
          if (state.capability === 'wrong-principal') return { ok: true, principal: { id: 7, rol: 'SUPER_ADMIN', activo: true }, session: { user: { id: '7' } } };
          if (state.capability === 'impersonating') return { ok: true, principal: { id: 3, rol: 'SUPER_ADMIN', activo: true }, session: { user: { id: '3' }, impersonation: { actorId: 7 } } };
          return { ok: false, response: nextResponse.json({ error: 'CAPABILITY_DENIED' }, { status: 403 }) };
        },
      };
      throw Error(`UNEXPECTED_IMPORT:${name}`);
    },
  }, { filename: source });
  return { state, auth: module.exports, calls: state.calls };
}

function status(result: any) { return 'error' in result ? result.error.status : 200; }

test('OWNER real 3 + active SUPER_ADMIN + live lectura admits production read', async () => {
  const h = harness(); const result = await h.auth.requireRentabilidadAdmin();
  assert.equal(status(result), 200); assert.deepEqual(copy(result), { session: h.state.session, userId: 3, readOnly: true });
  assert.deepEqual(h.calls, ['session', 'identity', 'admin']);
  assert.deepEqual(h.state.capabilityCalls, [{ area: 'admin.rentabilidad', capability: 'lectura', surface: '/admin/rentabilidad' }]);
});

test('OWNER ausente no se recupera por IMPERSONATION=3', async () => {
  const h = harness({ session: { user: { id: '7', userType: 'admin' }, impersonation: { actorId: 3 } } });
  assert.equal(status(await h.auth.requireRentabilidadAdmin()), 403); assert.deepEqual(h.calls, ['session']); assert.equal(h.state.capabilityCalls.length, 0);
});

test('actor distinto aunque SUPER_ADMIN activo es rechazado antes de live capability', async () => {
  const h = harness({ session: { user: { id: '7', userType: 'admin' } }, admin: { id: 7, rol: 'SUPER_ADMIN', roles: [], activo: true } });
  assert.equal(status(await h.auth.requireRentabilidadAdmin()), 403); assert.deepEqual(h.calls, ['session', 'identity', 'admin']); assert.equal(h.state.capabilityCalls.length, 0);
});

test('live capability deny and live impersonation deny are fail-closed', async () => {
  for (const capability of ['deny', 'impersonating'] as const) {
    const h = harness({ capability }); const result = await h.auth.requireRentabilidadAdmin();
    assert.equal(status(result), 403); assert.equal(h.state.capabilityCalls.length, 1); assert.deepEqual(h.calls, ['session', 'identity', 'admin']);
  }
});

test('inactive or bad-role live admin is rejected before capability', async () => {
  for (const admin of [{ id: 3, rol: 'SUPER_ADMIN', roles: [], activo: false }, { id: 3, rol: 'GERENTE', roles: ['SUPER_ADMIN'], activo: true }]) {
    const h = harness({ admin }); assert.equal(status(await h.auth.requireRentabilidadAdmin()), 403); assert.equal(h.state.capabilityCalls.length, 0);
  }
});

test('no session is acquired for disabled or non-production configuration', async () => {
  for (const patch of [{ RENTABILIDAD_ENABLED: '0' }, { VERCEL_ENV: 'preview' }]) {
    const h = harness({}, patch);
    assert.equal(status(await h.auth.requireRentabilidadAdmin()), 404); assert.deepEqual(h.calls, []);
  }
});
