import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import * as types from '../lib/rentabilidad/types';
import * as core from '../lib/rentabilidad/instalaciones-estimacion';
import * as native from '../lib/rentabilidad/instalaciones-native-base';
import * as areaPolicy from '../lib/area4/policy';
import * as persistence from '../lib/rentabilidad/instalaciones-persistencia';
const require = createRequire(import.meta.url);
const env = { AREA4_OWNER_USER_ID: '3', DATABASE_URL: 'postgresql://postgres:SYNTHETIC@yamanote.proxy.rlwy.net:34880/railway', VERCEL_ENV: 'production', RENTABILIDAD_ENABLED: '1', RENTABILIDAD_PRODUCTION_READ_ONLY: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', NEXTAUTH_SECRET: 'synthetic-not-real-at-least-32-characters' };
function load(file: string, imports: Record<string, any>, environment: any) {
  const module = { exports: {} as any };
  vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText,
    { module, exports: module.exports, require: (name: string) => { if (name in imports) return imports[name]; throw Error('UNEXPECTED_IMPORT ' + name); }, process: { env: environment }, Buffer, URL, URLSearchParams, Date, Headers, TextDecoder, JSON, console: { error() { throw Error('NO_PRIVATE_LOGS'); } } }, { filename: file });
  return module.exports;
}
const coverage = { coveredBaseCents: 4000, evidence: 'Todos los costes de esta parte de venta revisados', scope: 'ALL_COSTS_OF_SALE_SLICE' };
const draft = { action: 'SIMULAR', month: '2026-11', saleId: 'factura:1', coverage, reason: 'Acreditacion sintetica de todos los costes de esta parte', expectedVersion: 0, expectedHash: null };
function probe(patch: any = {}) {
  const environment = { ...env, ...patch.env };
  let services = 0, liveReads = 0, identityReads = 0;
  const db = {
    $queryRaw: async () => { identityReads++; return [{ db: patch.badDb ? 'other' : 'railway', usuario: patch.badUser ? 'reader' : 'postgres' }]; },
    usuarioAdmin: { findUnique: async () => { liveReads++; return patch.missing ? null : { activo: patch.active ?? true, rol: patch.role ?? 'SUPER_ADMIN', roles: patch.roles ?? ['SUPER_ADMIN'] }; } },
  };
  const zod = require('zod');
  const store = load('lib/rentabilidad/store.ts', { '@prisma/client': { Prisma }, 'node:crypto': require('node:crypto'), zod, './types': types }, environment);
  const mayorista = load('lib/rentabilidad/mayorista.ts', { zod, './types': types, '../area4/policy': areaPolicy }, environment);
  const runtime = load('lib/rentabilidad/instalaciones-runtime.ts', { './types': types, './store': store, './mayorista': mayorista }, environment);
  const session = patch.noSession ? null : { user: { id: patch.id ?? '3', userType: patch.userType ?? 'admin' }, ...(patch.acting ? { impersonation: { sessionId: 'synthetic-not-created' } } : {}) };
  const auth = load('lib/rentabilidad/auth.ts', {
    'next-auth': { getServerSession: async () => session }, 'next/server': { NextResponse }, 'next/navigation': { redirect() { throw Error('NO_REDIRECT'); } }, '@/lib/auth': { authOptions: {} }, '@/lib/prisma': { prisma: db }, './store': store,
  }, environment);
  const privateRead = load('lib/rentabilidad/private-read.ts', { '@prisma/client': { Prisma }, './store': store, './types': types }, environment);
  const shared = load('app/api/admin/rentabilidad/_shared.ts', { 'next/server': { NextResponse }, zod, '@/lib/rentabilidad/types': types, '@/lib/rentabilidad/report': { getRentabilidadReport() { throw Error('NO_REPORT'); } }, '@/lib/rentabilidad/status': { rentabilidadAutomationStatus() { throw Error('NO_STATUS'); } } }, environment);
  const nativeStore = load('lib/rentabilidad/instalaciones-native-base-store.ts', {
    'node:crypto': require('node:crypto'), zod, './types': types, './mayorista': mayorista, './instalaciones-estimacion': core, './instalaciones-runtime': runtime, './instalaciones-context': {}, './bloques-reader': {}, './instalaciones-native-base': native,
    './instalaciones-persistencia': persistence,
  }, environment);
  const route = load('app/api/admin/rentabilidad/instalaciones-base/route.ts', {
    'next/server': { NextRequest }, '@/lib/rentabilidad/auth': auth, '@/lib/rentabilidad/instalaciones-runtime': runtime, '@/lib/rentabilidad/private-read': privateRead, '@/lib/rentabilidad/types': types,
    '@/lib/rentabilidad/instalaciones-native-base-store': { nativeBaseInputSchema: nativeStore.nativeBaseInputSchema, ...Object.fromEntries(['getNativeInstallationBase', 'simulateNativeInstallationBase', 'saveNativeInstallationBase'].map(name => [name, async () => { services++; return { ok: true, service: name }; }])) }, '../_shared': shared,
  }, environment);
  function request(body?: any, options: any = {}) {
    const protocol = options.protocol ?? 'https:';
    const url = `${protocol}//synthetic.invalid/api/admin/rentabilidad/instalaciones-base${options.query ?? '?month=2026-11'}`;
    const req = new NextRequest(url, body === undefined ? { headers: options.headers } : { method: 'POST', headers: { origin: `${protocol}//synthetic.invalid`, 'content-type': 'application/json', ...options.headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    return req;
  }
  return { route, request, services: () => services, liveReads: () => liveReads, identityReads: () => identityReads };
}

test('BASE actual route/auth/parser: GET, SIMULAR and explicit GUARDAR require live owner3 primary SUPER_ADMIN', async () => {
  for (const method of ['GET', 'POST'] as const) {
    const p = probe();
    const response = await p.route[method](p.request(method === 'POST' ? draft : undefined));
    assert.equal(response.status, 200);
    assert.equal(p.services(), 1); assert.equal(p.liveReads(), 1); assert.equal(p.identityReads(), 1);
    assert.match(response.headers.get('cache-control')!, /private, no-store/);
  }
  const p = probe();
  const response = await p.route.POST(p.request({ ...draft, action: 'GUARDAR', simulationToken: 'a'.repeat(64), confirmation: 'GUARDAR_BASE_INSTALACIONES' }));
  assert.equal(response.status, 200); assert.equal((await response.json()).service, 'saveNativeInstallationBase');
});

test('BASE actual auth negatives: inactive, demoted even with roles SA, missing, nonowner, acting, anonymous, wrong identity', async () => {
  for (const method of ['GET', 'POST'] as const) {
    for (const [patch, status] of [
      [{ active: false }, 403], [{ role: 'ADMIN', roles: ['SUPER_ADMIN'] }, 403], [{ missing: true }, 403], [{ id: '4' }, 403], [{ acting: true }, 403], [{ noSession: true }, 401], [{ userType: 'empleado' }, 401], [{ id: 'NaN' }, 401], [{ badDb: true }, 404], [{ badUser: true }, 404], [{ env: { AREA4_OWNER_USER_ID: '4' } }, 404], [{ env: { VERCEL_ENV: 'preview' } }, 404],
    ] as const) {
      const p = probe(patch); assert.equal((await p.route[method](p.request(method === 'POST' ? draft : undefined))).status, status, JSON.stringify(patch)); assert.equal(p.services(), 0);
    }
  }
});

test('BASE actual parser: HTTPS same-origin JSON, body bounds and private forwarded headers cannot call a service', async () => {
  for (const [options, status] of [
    [{ protocol: 'http:' }, 403], [{ headers: { origin: 'https://other.invalid' } }, 403], [{ headers: { origin: '' } }, 403], [{ headers: { 'content-type': 'text/plain' } }, 415], [{ headers: { 'content-length': '65537' } }, 413], [{ headers: { 'content-length': 'not-a-number' } }, 413],
    ...['x-io-acting-session', 'x-io-impersonation-context', 'x-io-actor-id', 'x-io-target-id', 'x-io-admin-id', 'x-io-effective-role', 'x-io-user-id'].map(key => [{ headers: { [key]: 'synthetic' } }, 403]),
  ] as any[]) {
    const p = probe(); assert.equal((await p.route.POST(p.request(draft, options))).status, status, JSON.stringify(options)); assert.equal(p.services(), 0);
  }
  const p = probe(); assert.equal((await p.route.POST(p.request(JSON.stringify({ ...draft, reason: 'x'.repeat(66000) })))).status, 413); assert.equal(p.services(), 0);
  for (const name of ['IO_PRODUCTION_READ_ONLY', 'FINANCE_DEPLOYMENT_READ_ONLY']) {
    const p = probe({ env: { [name]: '1' } }); assert.equal((await p.route.POST(p.request(draft))).status, 403); assert.equal(p.services(), 0);
  }
});

test('BASE strict wire DTO rejects extra/prototype keys top-level and nested, invalid scope, negative BASE and repeated query', async () => {
  const raw = JSON.stringify(draft);
  for (const body of [
    { ...draft, actorId: 3 }, { ...draft, allocations: [] }, { ...draft, purchaseId: 'p1' }, { ...draft, coverage: { ...coverage, amountCents: 3000 } },
    { ...draft, coverage: { ...coverage, scope: 'MATERIAL_COMPLETE' } }, { ...draft, coverage: { ...coverage, coveredBaseCents: -1 } },
    ...['__proto__', 'constructor', 'prototype'].flatMap(key => [raw.replace('{', `{"${key}":{},`), raw.replace('"coverage":{', `"coverage":{"${key}":{},`)]),
  ]) {
    const p = probe(); const response = await p.route.POST(p.request(body)); assert.equal(response.status, 400, typeof body === 'string' ? body : JSON.stringify(body)); assert.equal(p.services(), 0);
  }
  for (const query of ['?month=2026-11&month=2026-11', '?month=2026-11&actorId=3', '?month=2026-13', '']) {
    const p = probe(); assert.equal((await p.route.GET(p.request(undefined, { query }))).status, 400); assert.equal(p.services(), 0);
  }
  assert.equal(({} as any).polluted, undefined);
});
