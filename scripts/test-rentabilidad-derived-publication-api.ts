import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { RentabilidadError, monthSchema, INITIAL_PRODUCTS } from '../lib/rentabilidad/types';
import { detailPrincipalSchema } from '../lib/rentabilidad/detail-cache';

const root = path.resolve(__dirname, '..');
function compile(file: string, imports: Record<string, unknown>, env: NodeJS.ProcessEnv) {
  const exports: Record<string, unknown> = {};
  const script = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017, esModuleInterop: true } }).outputText;
  vm.runInNewContext(script, { exports, require(name: string) { assert(Object.prototype.hasOwnProperty.call(imports, name), `UNEXPECTED_IMPORT:${name}`); return imports[name]; }, Buffer, URL, URLSearchParams, console, process: { env } }, { filename: file });
  return exports;
}
const routeSchema = z.object({
  POST: z.function().args(z.instanceof(NextRequest)).returns(z.promise(z.instanceof(NextResponse))),
}).passthrough();
function harness() {
  const state = { actor: 3, authenticated: true, impersonating: false, capability: true, active: true, role: 'SUPER_ADMIN', queues: 0, calls: new Array<string>(), forbiddenReads: new Array<string>() };
  const env: NodeJS.ProcessEnv = { ...process.env, AREA4_OWNER_USER_ID: '3', FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0' };
  function forbiddenRead(name: string): never {
    state.forbiddenReads.push(name);
    return assert.fail(`POST_MUST_NOT_READ_OR_REBUILD:${name}`);
  }
  const common: Record<string, unknown> = {
    'next/server': { NextRequest, NextResponse }, zod: { z },
    '@/lib/rentabilidad/types': { RentabilidadError, monthSchema, INITIAL_PRODUCTS },
    '@/lib/rentabilidad/report': { checkedMonth: () => forbiddenRead('checkedMonth'), getRentabilidadReport: () => forbiddenRead('getRentabilidadReport') },
    '@/lib/rentabilidad/status': { rentabilidadAutomationStatus: () => forbiddenRead('rentabilidadAutomationStatus') },
    '@/lib/rentabilidad/detail-cache': { projectPublicDetailReport: () => forbiddenRead('projectPublicDetailReport') },
    '@/lib/rentabilidad/detail-cache-store': { detailCacheEnvironment: () => forbiddenRead('detailCacheEnvironment'), readDetailCache: () => forbiddenRead('readDetailCache') },
    '@/lib/rentabilidad/detail-cache-live': { readDetailLivePresentation: () => forbiddenRead('readDetailLivePresentation'), publicDetailLivePresentation: () => forbiddenRead('publicDetailLivePresentation') },
    '@/lib/rentabilidad/red-cost-presentation-reader': { readRedCostPresentation: () => forbiddenRead('readRedCostPresentation') },
    '@/lib/rentabilidad/reconciliation-report': { readReconciliationReport: () => forbiddenRead('readReconciliationReport') },
    '@/lib/rentabilidad/annual-services-store': { readAnnualServicesRuntime: () => forbiddenRead('readAnnualServicesRuntime') },
    // _shared imports the native Production reader statically, even for this POST.
    // The current durable reader returns payload/status separately, but neither it
    // nor a legacy/Stage reader may execute in this queue-only command harness.
    '@/lib/rentabilidad/runtime-presentation-production': {
      readProductionRuntimePresentation: () => forbiddenRead('readProductionRuntimePresentation'),
      productionRuntimePresentationConfigured: () => forbiddenRead('productionRuntimePresentationConfigured'),
    },
    '@/lib/rentabilidad/durable-runtime-read': { readDurableRuntimePresentation: () => forbiddenRead('readDurableRuntimePresentation') },
  };
  const shared = compile('app/api/admin/rentabilidad/_shared.ts', common, env);
  const imports: Record<string, unknown> = {
    'next/server': { NextRequest }, zod: { z },
    '@/lib/rentabilidad/auth': { async requireRentabilidadAdmin() { state.calls.push('auth'); return state.authenticated ? { userId: state.actor, session: { impersonation: state.impersonating } } : { error: NextResponse.json({ error: 'AUTH_REQUIRED' }, { status: 401 }) }; } },
    '@/lib/area4/live-admin': { async requireArea4Capability(_db: unknown, area: string, capability: string, surface: string) { state.calls.push(capability); assert.equal(area, 'admin.rentabilidad'); assert.equal(surface, '/api/admin/rentabilidad/derived-publication'); return state.capability ? { ok: true, principal: { id: state.actor, rol: state.role, activo: state.active }, session: { impersonation: state.impersonating } } : { ok: false, response: NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 }) }; } },
    '@/lib/prisma': { prisma: {} }, '@/lib/rentabilidad/detail-cache': { detailPrincipalSchema }, '@/lib/rentabilidad/types': { RentabilidadError, monthSchema, INITIAL_PRODUCTS },
    '@/lib/rentabilidad/derived-publication-jobs': { async requestDerivedPublication(actor: number, principal: unknown) { state.calls.push('queue'); assert.equal(actor, 3); assert.deepEqual(detailPrincipalSchema.parse(principal), { actorId: 3, principalId: 3, isImpersonating: false, globalReadOnly: false }); state.queues = 1; return { pending: true, revision: '29', phase: 'DETAIL' }; } },
    '../_shared': shared,
  };
  const route = routeSchema.parse(compile('app/api/admin/rentabilidad/derived-publication/route.ts', imports, env));
  return { state, env, route };
}
const origin = 'https://internetoperadores.com';
const endpoint = `${origin}/api/admin/rentabilidad/derived-publication`;
function request(body: unknown = { action: 'request' }, options: { origin?: string; url?: string; headers?: Record<string, string> } = {}) {
  return new NextRequest(options.url ?? endpoint, { method: 'POST', headers: { 'content-type': 'application/json', origin: options.origin ?? origin, ...options.headers }, body: JSON.stringify(body) });
}
test('POST auténtico sólo encola; dos solicitudes no crean dos trabajos ni eventos humanos', async () => {
  const h = harness();
  assert.equal(h.route.GET, undefined);
  for (let i = 0; i < 2; i++) { const response = await h.route.POST(request()); assert.equal(response.status, 202); assert.equal((await response.json()).phase, 'DETAIL'); }
  assert.equal(h.state.queues, 1); assert(h.state.calls.includes('lectura') && h.state.calls.includes('escritura') && h.state.calls.includes('confirmar'));
  assert(!h.state.calls.some(c => /prepare|publish|rebuild|assignment|provider/.test(c)));
  assert.deepEqual(h.state.calls, ['auth', 'lectura', 'escritura', 'confirmar', 'queue', 'auth', 'lectura', 'escritura', 'confirmar', 'queue']);
  assert.deepEqual(h.state.forbiddenReads, []);
});
test('sin sesión, actor distinto, actuación delegada, rol o capability: cero colas', async () => {
  const deniedStates = [{ authenticated: false }, { actor: 4 }, { impersonating: true }, { capability: false }, { active: false }, { role: 'GERENTE' }];
  for (const deniedState of deniedStates) {
    const h = harness(); Object.assign(h.state, deniedState);
    const response = await h.route.POST(request()); assert([401, 403].includes(response.status), Object.keys(deniedState)[0]); assert.equal(h.state.queues, 0);
    assert.deepEqual(h.state.forbiddenReads, []);
  }
});
test('flags globales de solo lectura y cabeceras de actuación se rechazan antes de la cola', async () => {
  for (const flag of ['FINANCE_DEPLOYMENT_READ_ONLY', 'IO_PRODUCTION_READ_ONLY']) { const h = harness(); h.env[flag] = '1'; assert.equal((await h.route.POST(request())).status, 403); assert.deepEqual(h.state.calls, []); assert.deepEqual(h.state.forbiddenReads, []); }
  const h = harness(); assert.equal((await h.route.POST(request(undefined, { headers: { 'x-io-actor-id': '3' } }))).status, 403); assert.deepEqual(h.state.calls, []);
  assert.deepEqual(h.state.forbiddenReads, []);
});
test('origen ajeno, HTTP, query, campos extra o contenido no JSON: cero reconstrucciones y cero colas', async () => {
  const inputs = [request(undefined, { origin: 'https://evil.invalid' }), request(undefined, { url: endpoint.replace('https:', 'http:') }), request(undefined, { url: `${endpoint}?revision=29` }), request({ action: 'request', actorId: 3 }), request(undefined, { headers: { 'content-type': 'text/plain' } })];
  for (const input of inputs) { const h = harness(); const response = await h.route.POST(input); assert(response.status >= 400); assert.equal(h.state.queues, 0); assert.deepEqual(h.state.forbiddenReads, []); }
});
