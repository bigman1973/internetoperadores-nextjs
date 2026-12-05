import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Module from 'node:module';
import ts from 'typescript';
import * as types from '../lib/rentabilidad/types';
import * as mayorista from '../lib/rentabilidad/mayorista';

// Offline route tests: real GET/POST and native readJson/query/failure helpers.
// Auth and persistence are doubles. No Prisma, network, users or sessions.
const root = resolve(__dirname, '..');
const oldOwner = process.env.AREA4_OWNER_USER_ID;
process.env.AREA4_OWNER_USER_ID = '3';
let enabled = true, authenticated = true, actorId = 3, impersonation = false;
let authCalls = 0, storeLoads = 0, previewCalls = 0, saveCalls = 0;
let conflict = false;
const calls: any[] = [];
class ResponseDouble {
  static json(body: any, init: any = {}) { return { status: init.status ?? 200, headers: init.headers, body }; }
}
class PersonalSourceError extends Error {}
const materialStore = {
  async getInstallationMaterialPilot(year: number, actor: number) { calls.push(['pilot', year, actor]); return { scope: 'PILOT_15', installations: [] }; },
  async getInstallationMaterialDetail(sale: string, actor: number, options: any) { calls.push(['detail', sale, actor, options]); return { saleId: sale }; },
  async previewInstallationMaterial(body: any, actor: number) { previewCalls++; calls.push(['preview', body, actor]); return { previewHash: 'a'.repeat(64), sourceHash: 'b'.repeat(64) }; },
  async saveInstallationMaterial(body: any, actor: number) { saveCalls++; if (conflict) throw new types.RentabilidadError('INSTALLATION_SOURCE_CONFLICT', 409); calls.push(['save', body, actor]); return { ok: true, inserted: 1 }; },
};
const loaded = new Map<string, any>();
function load(path: string): any {
  if (loaded.has(path)) return loaded.get(path).exports;
  assert.ok(['app/api/admin/rentabilidad/route.ts', 'app/api/admin/rentabilidad/rules/route.ts', 'app/api/admin/rentabilidad/_shared.ts'].includes(path), path);
  const filename = resolve(root, path);
  const code = ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: filename }).outputText;
  const mod = new Module(filename, module) as any;
  mod.filename = filename; loaded.set(path, mod);
  mod.require = (spec: string) => {
    if (spec === 'next/server') return { NextResponse: ResponseDouble };
    if (spec === 'zod') return require('zod');
    if (spec === '@/lib/rentabilidad/types') return types;
    if (spec === '@/lib/rentabilidad/mayorista') return mayorista;
    if (spec === '@/lib/rentabilidad/mayorista-store') return {
      assertMayoristaRuntime() { if (!enabled) throw new types.RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404); },
      async getMayoristaCatalog() { return { legacy: true }; },
    };
    if (spec === '@/lib/rentabilidad/auth') return { async requireRentabilidadAdmin() {
      authCalls++;
      return authenticated ? { userId: actorId, session: { user: { id: String(actorId), userType: 'admin' }, ...(impersonation ? { impersonation: {} } : {}) } }
        : { error: ResponseDouble.json({ error: 'Unauthorized' }, { status: 401 }) };
    } };
    if (spec === '@/lib/rentabilidad/instalaciones-material-store') { storeLoads++; return materialStore; }
    if (spec === '@/lib/rentabilidad/isp-libro-personal-source') return { PersonalSourceError };
    if (spec === '@/lib/rentabilidad/report') return { async getRentabilidadReport(month?: string) { return { period: month, products: [] }; } };
    if (spec === '@/lib/rentabilidad/status') return { rentabilidadAutomationStatus() { return {}; } };
    if (spec === './_shared' || spec === '../_shared') return load('app/api/admin/rentabilidad/_shared.ts');
    throw Error(`UNREVIEWED_IMPORT ${spec}`);
  };
  mod._compile(code, filename); return mod.exports;
}
function request(path: string, payload?: any, headers: Record<string, string> = {}) {
  const url = `https://staging.fixture.invalid${path}`;
  const body = payload === undefined ? undefined : JSON.stringify(payload);
  const native = new Request(url, { method: body === undefined ? 'GET' : 'POST', headers: { origin: 'https://staging.fixture.invalid', 'content-type': 'application/json', ...headers }, body });
  return { url, nextUrl: new URL(url), headers: native.headers, body: native.body };
}
let count = 0;
async function check(name: string, run: () => any) { await run(); count++; console.log(`PASS ${name}`); }
async function main() {
  const get = load('app/api/admin/rentabilidad/route.ts').GET;
  const post = load('app/api/admin/rentabilidad/rules/route.ts').POST;
  const path = '/api/admin/rentabilidad?view=instalaciones-material&year=2026';
  const plan = { action: 'INSTALACIONES_MATERIAL_SIMULAR', saleId: 'factura:1', allocations: [], materialComplete: false, reason: 'Prueba', expectedVersion: 0, expectedHash: null };
  await check('runtime closes installation GET before auth or store imports', async () => {
    enabled = false; const a = authCalls, s = storeLoads;
    assert.equal((await get(request(path))).status, 404); assert.equal(authCalls, a); assert.equal(storeLoads, s); enabled = true;
  });
  await check('anonymous cannot read pilot or submit a preview', async () => {
    authenticated = false; const s = storeLoads;
    assert.equal((await get(request(path))).status, 401); assert.equal((await post(request('/api/admin/rentabilidad/rules', plan))).status, 401); assert.equal(storeLoads, s); authenticated = true;
  });
  await check('other owner and impersonation denied before material store', async () => {
    const s = storeLoads; actorId = 4; assert.equal((await get(request(path))).status, 403);
    actorId = 3; impersonation = true; assert.equal((await post(request('/api/admin/rentabilidad/rules', plan))).status, 403); impersonation = false; assert.equal(storeLoads, s);
  });
  await check('year restricted to 2026, parameters strict and duplicate-safe', async () => {
    for (const query of [path.replace('2026', '2025'), path + '&year=2026', path + '&actorId=3', path + '&q=Amazon', path + '&saleId=emitida:not-native', path + '&saleId=factura:0']) assert.equal((await get(request(query))).status, 400, query);
  });
  await check('pilot read and detail dispatch bounded zero-based page with no writes', async () => {
    const p = previewCalls, s = saveCalls;
    assert.equal((await get(request(path))).status, 200);
    assert.deepEqual(calls.at(-1), ['pilot', 2026, 3]);
    assert.equal((await get(request(path + '&saleId=factura:1&q=Amazon&page=2'))).status, 200);
    assert.deepEqual(calls.at(-1), ['detail', 'factura:1', 3, { q: 'Amazon', page: 2 }]);
    assert.equal(previewCalls, p); assert.equal(saveCalls, s);
  });
  await check('native same-origin, JSON type and size guards run before material operations', async () => {
    const p = previewCalls;
    for (const [headers, status] of [[{ origin: 'https://other.invalid' }, 403], [{ 'content-type': 'text/plain' }, 415], [{ 'content-length': '65537' }, 413]] as const) {
      assert.equal((await post(request('/api/admin/rentabilidad/rules', plan, headers))).status, status);
    }
    assert.equal(previewCalls, p);
  });
  await check('preview and save dispatch as distinct explicit actions', async () => {
    assert.equal((await post(request('/api/admin/rentabilidad/rules', plan))).status, 200);
    assert.equal(calls.at(-1)[0], 'preview');
    const saved = { ...plan, action: 'INSTALACIONES_MATERIAL_GUARDAR', expectedSourceHash: 'b'.repeat(64), previewHash: 'a'.repeat(64) };
    assert.equal((await post(request('/api/admin/rentabilidad/rules', saved))).status, 200); assert.deepEqual(calls.at(-1), ['save', saved, 3]);
  });
  await check('source conflict returns controlled 409 with no retry', async () => {
    const before = saveCalls; conflict = true;
    const result = await post(request('/api/admin/rentabilidad/rules', { ...plan, action: 'INSTALACIONES_MATERIAL_GUARDAR' }));
    assert.equal(result.status, 409); assert.equal(saveCalls, before + 1); conflict = false;
  });
  await check('normal report and Mayorista GET remain available', async () => {
    assert.equal((await get(request('/api/admin/rentabilidad?month=2026-11'))).status, 200);
    assert.equal((await get(request('/api/admin/rentabilidad?view=mayorista&year=2026'))).status, 200);
  });
  console.log(`OK ${count} grupos API materiales: rutas y HTTP reales; auth/persistencia sintéticas. Sin DB ni sesiones.`);
}
main().finally(() => { if (oldOwner === undefined) delete process.env.AREA4_OWNER_USER_ID; else process.env.AREA4_OWNER_USER_ID = oldOwner; }).catch(error => { console.error(error); process.exitCode = 1; });
