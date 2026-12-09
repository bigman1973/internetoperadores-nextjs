import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { sourceHash, RentabilidadError } from '../lib/rentabilidad/types';
import * as red from '../lib/rentabilidad/red-componentes';
import { PR23_RED_STAGE_SOURCE as pin, acceptedProductionRedRecordSourceStageVersion as recordStage, acceptedProductionRedSourceStageVersion as monthStage } from '../lib/rentabilidad/red-componentes-production-source';

// SYNTHETIC ONLY. Never loads private payloads, environment files, Prisma, sessions,
// network or a database. The positive Production2/Stage4 proof requires the real
// old v1 payload and is deliberately reserved for the parent's private rehearsal.
const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
const plain = (v: any) => JSON.parse(JSON.stringify(v));
const config = (effectiveFrom = '2026-01') => red.canonicalRedComponentesConfig({ ...red.defaultRedComponentesConfig(effectiveFrom), rows: red.defaultRedComponentesConfig(effectiveFrom).rows.map(r => r.tariff === 'WIFI4EU' ? { ...r, review: false, mb: 0, ips: 0, templusWeight: 0, xocCircuits: 0 } : r) });
function append(history: any[], c = config(), origin: any = undefined, execution: any = { method: 'ASSISTED_USER_INSTRUCTION', executor: 'Manus', requestedAt: pin.requestedAt }) {
  const previous = [...history].sort((a, b) => b.version - a.version)[0];
  const payload = { kind: 'network_components_config', config: c, actorId: 3, execution, previousHash: previous?.hash ?? null, ...(origin === undefined ? {} : { provenance: origin }) };
  return { version: (previous?.version ?? 0) + 1, actorId: 3, payload, hash: sourceHash(payload) };
}
const legacy = () => append([], config(), { sourceEnvironment: 'STAGING', sourceVersion: 3 });
function reseal(history: any[]) {
  const ordered = [...history].sort((a, b) => a.version - b.version);
  for (let i = 0; i < ordered.length; i++) { ordered[i].payload.previousHash = ordered[i - 1]?.hash ?? null; ordered[i].hash = sourceHash(ordered[i].payload); }
  return ordered;
}
function projection() {
  const cache = new Map<string, any>();
  function load(relative: string): any {
    if (cache.has(relative)) return cache.get(relative).exports;
    assert(['red-componentes-production-projection', 'red-componentes-production-source', 'red-cost-presentation', 'red-census-reader', 'red-census-decision'].includes(relative), relative);
    const module = { exports: {} as any }; cache.set(relative, module);
    const file = path.join(root, 'lib/rentabilidad', relative + '.ts');
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports, Buffer, Date, require(name: string) {
      if (name === 'node:util') return native(name);
      if (name === './types') return { sourceHash: (v: any) => sourceHash(plain(v)), RentabilidadError };
      if (name === './red-componentes') return red;
      if (name === './detail-cache') return { detailHeadSchema: { parse: (v: any) => v }, projectPublicDetailReport: (v: any) => v };
      if (name === './red-componentes-production') return { readProductionRedComponentesVersions: async () => { throw Error('FORBIDDEN_SQL'); }, readProductionRedComponentesBasis: async () => { throw Error('FORBIDDEN_SQL'); } };
      if (name.startsWith('./')) return load(name.slice(2));
      throw Error('FORBIDDEN_MODULE ' + name);
    } }, { filename: file });
    return module.exports;
  }
  return load('red-componentes-production-projection');
}
function base(amount = -10) {
  const source = { source: 'synthetic', sourceId: 'cost', provider: 'TEMPLUS', amount, status: 'REAL' };
  const rows = ['PERDIU1', 'TRENCALOS12', 'WIFI4EU'].map((tariff, i) => ({ contractCode: String(i + 1), clientCode: String(i + 1), product: 'Red propia', tariff, active: true, income: 100, rawIncome: 100, cost: i === 0 ? amount : 0, rawCost: i === 0 ? amount : 0, estimatedCost: 0, rawEstimatedCost: 0, costSources: i === 0 ? [source] : [] }));
  const products = [{ product: 'Red propia', income: 300, rawIncome: 300, cost: amount, rawCost: amount, estimatedCost: 0, rawEstimatedCost: 0, sources: [source] }, { product: 'Dominios', income: -1.23, cost: null, pending: true }, { product: 'Draxton telecomunicaciones', income: 5, cost: 2 }];
  return { period: '2026-11', mode: 'real', products, clients: rows.map(r => ({ clientCode: r.clientCode, contracts: [r] })), monthly: [{ month: '2026-11', products }], summary: { income: 303.77, cost: null }, businessBlocks: { certified: true }, consolidated: { certified: true }, imputaciones: { unchanged: true }, businessBlockMonthlyCosts: [], draxtonProjects: [], draxtonBillingSource: { unchanged: true }, controls: {} };
}
const context = (b: any) => ({ head: { revision: '18', id: '00000000-0000-4000-8000-000000000001', version: 2, hash: 'a'.repeat(64) }, sourcePin: 'b'.repeat(64), reportHash: sourceHash(b), mode: 'real', period: b.period });
const pending = (e: any) => e instanceof RentabilidadError && e.code === 'RED_COMPONENTES_PRODUCTION_PENDING';

test('legacy Stage3 is preserved; synthetic Production2 and claimed Stage4 cannot prove exact publication', () => {
  const old = legacy(), v2 = append([old]);
  assert.equal(recordStage(old, [old]), 3);
  assert.equal(recordStage(v2, [v2, old]), null);
  assert.equal(monthStage([old], '2026-11'), 3);
  for (const provenance of [{ sourceEnvironment: 'STAGING', sourceVersion: 4 }, { sourceEnvironment: 'STAGING', sourceVersion: 99 }]) {
    const fake = append([old], config(), provenance);
    assert.equal(recordStage(fake, [fake, old]), null);
  }
  assert.notEqual(old.hash, pin.previousProductionHash);
  assert.notEqual(sourceHash(v2.payload.config), pin.configSourceHash);
});

test('Stage4 remains closed for versions 1/3/4, wrong actor/execution, provenance, hash gaps and broken links', () => {
  const old = legacy(), v2 = append([old]);
  const mutations: Array<(h: any[]) => void> = [
    h => { h[1].version = 4; }, h => { h[1].version = 3; }, h => { h[1].actorId = 4; },
    h => { h[1].payload.actorId = 4; reseal(h); }, h => { h[1].payload.execution.executor = 'Other'; reseal(h); },
    h => { h[1].payload.execution.method = 'PANEL_SESSION'; reseal(h); }, h => { h[1].payload.execution.requestedAt = '2026-12-09T09:49:55+01:00'; reseal(h); },
    h => { h[1].payload.provenance = null; reseal(h); }, h => { h[1].payload.config.effectiveFrom = '2027-01'; reseal(h); },
    h => { h[1].hash = 'f'.repeat(64); }, h => { h[1].payload.previousHash = 'f'.repeat(64); h[1].hash = sourceHash(h[1].payload); },
    h => { h[0].payload.previousHash = 'f'.repeat(64); h[0].hash = sourceHash(h[0].payload); },
  ];
  for (const mutate of mutations) { const h = plain([old, v2]); mutate(h); assert.notEqual(recordStage(h[1], h), 4); }
  assert.equal(recordStage(v2, [v2]), null);
  assert.equal(recordStage(old, []), null);
  assert.equal(recordStage(null, [old]), null);
  assert.equal(recordStage(v2, [old, v2, v2]), null);
});

test('separate record must bind its payload hash and actor, not just version/hash membership', () => {
  const old = legacy(), actual = append([old]), supplied = plain(actual);
  supplied.payload.provenance = { sourceEnvironment: 'STAGING', sourceVersion: 3 };
  assert.notEqual(sourceHash(supplied.payload), supplied.hash);
  assert.equal(recordStage(actual, [actual, old]), null);
  assert.equal(recordStage(supplied, [actual, old]), null);
  assert.equal(recordStage({ ...old, actorId: 4 }, [old]), null);
  const wrongActor = plain(old); wrongActor.payload.actorId = 4;
  wrongActor.hash = sourceHash(wrongActor.payload);
  assert.equal(recordStage(wrongActor, [wrongActor]), null);
});

test('monthly effectiveFrom dominates ledger head; same month uses version; future append never upgrades old metadata', () => {
  const old = legacy(), future = append([old], config('2027-01'));
  assert.equal(monthStage([future, old], '2026-11'), 3);
  assert.equal(monthStage([old, future], '2027-01'), null);
  assert.equal(monthStage([old], '2025-12'), null);
  const native = append([old]), rollback = append([old, native], config(), { sourceEnvironment: 'STAGING', sourceVersion: 3 });
  assert.equal(rollback.version, 3);
  assert.equal(monthStage([rollback, native, old], '2026-11'), 3);
  const panelRollback = append([old, native], config());
  assert.equal(monthStage([panelRollback, native, old], '2026-11'), null);
  assert.equal(recordStage(old, [rollback, native, old]), 3);
});

test('real projection decorates after core, retains negative allocation and certified financial evidence with zero SQL', async () => {
  const p = projection(), b = base(), before = plain(b), old = legacy(), future = append([old], config('2027-01'));
  const tx = { $queryRawUnsafe: async () => { throw Error('FORBIDDEN_SQL'); } };
  const one = await p.projectProductionRedComponentesFromTransaction(tx, b, context(b), [old]);
  const two = await p.projectProductionRedComponentesFromTransaction(tx, b, context(b), [future, old]);
  assert.deepEqual(plain(b), before);
  assert.deepEqual(plain(one.report.products), plain(two.report.products));
  assert.deepEqual(plain(one.report.clients), plain(two.report.clients));
  assert.notEqual(one.derivedSourceHash, two.derivedSourceHash);
  assert.equal(one.baseReportHash, context(b).reportHash);
  assert.equal(one.reportHash, sourceHash(plain(one.report)));
  const rows = one.report.clients.flatMap((c: any) => c.contracts);
  assert.deepEqual(plain(rows.map((r: any) => r.cost)), [-5, -5, 0]);
  assert.equal(rows[2].redCostBasis, 'NO_MATRIX');
  assert.equal(rows[0].redCostBasis, 'ALLOCATED');
  for (const key of ['summary', 'businessBlocks', 'consolidated', 'imputaciones', 'businessBlockMonthlyCosts', 'draxtonProjects', 'draxtonBillingSource']) assert.deepEqual(plain(one.report[key]), before[key]);
  for (const product of ['Dominios', 'Draxton telecomunicaciones']) assert.deepEqual(plain(one.report.products.find((r: any) => r.product === product)), before.products.find(r => r.product === product));
});

test('future-only matrix fails closed and protected financial drift is rejected', async () => {
  const p = projection(), b = base(), future = append([], config('2027-01'));
  await assert.rejects(() => p.projectProductionRedComponentesFromTransaction({ $queryRawUnsafe: async () => { throw Error('FORBIDDEN_SQL'); } }, b, context(b), [future]), pending);
  for (const key of ['summary', 'businessBlocks', 'consolidated', 'imputaciones', 'businessBlockMonthlyCosts', 'draxtonProjects', 'draxtonBillingSource']) assert.throws(() => p.assertProductionRedFinancialInvariants(b, { ...b, [key]: { changed: true } }), pending);
  const changed = plain(b); changed.products[2].cost = 999;
  assert.throws(() => p.assertProductionRedFinancialInvariants(b, changed), pending);
});

test('signed delta patches only REAL-caused changes, preserves unrelated signed fields, rejects changed preimage', () => {
  const p = projection();
  const before = { products: [{ product: 'Red propia', income: 200 }], clients: [{ clientCode: '1', contracts: [{ contractCode: '1', income: 100 }] }], monthly: [{ month: '2026-11', products: [{ product: 'Red propia', income: 200 }] }], controls: {} };
  const after = plain(before); after.clients[0].contracts[0].redCostBasis = 'ALLOCATED'; after.controls.redComponentes = { engine: red.RED_COMPONENTES_SCHEMA };
  const signed = { ...plain(before), mode: 'contratado', summary: { sealed: true }, clients: [{ clientCode: '1', contracts: [{ contractCode: '1', income: 500, actualIncome: -7 }] }] };
  const result = p.applyProductionRedSignedDelta(signed, before, after);
  assert.equal(result.clients[0].contracts[0].income, 500);
  assert.equal(result.clients[0].contracts[0].actualIncome, -7);
  assert.equal(result.clients[0].contracts[0].redCostBasis, 'ALLOCATED');
  assert.deepEqual(plain(result.summary), signed.summary);
  const drift = plain(signed); drift.clients[0].contracts[0].redCostBasis = 'PENDING';
  assert.throws(() => p.applyProductionRedSignedDelta(drift, before, after), pending);
  assert.equal(signed.clients[0].contracts[0].redCostBasis, undefined);
});

test('getter, history, SAVE and replay use source metadata without replacing native ledger version; decoration is directly after core', () => {
  const production = fs.readFileSync(path.join(root, 'lib/rentabilidad/red-componentes-production.ts'), 'utf8');
  const projected = fs.readFileSync(path.join(root, 'lib/rentabilidad/red-componentes-production-projection.ts'), 'utf8');
  assert.match(production, /headVersion:versions\[0\]\?\.version\?\?0/);
  // Staging retains declared provenance; the selective Production candidate
  // resolves its accepted source via the pure helper. Both keep native versions.
  assert.match(production, /sourceStageVersion:(?:acceptedProductionRedSourceStageVersion\(versions,month\)|selected\?\.payload\.provenance\?\.sourceVersion\?\?null)/);
  assert.match(production, /version:v\.version[\s\S]*sourceStageVersion:(?:acceptedProductionRedRecordSourceStageVersion\(v,versions\)|v\.payload\.provenance\?\.sourceVersion\?\?null)/);
  assert.match(production, /version:replay\.version[\s\S]*sourceStageVersion:(?:acceptedProductionRedRecordSourceStageVersion\(replay,versions\)|replay\.payload\.provenance\?\.sourceVersion\?\?null)/);
  assert.match(production, /const version=\(versions\[0\]\?\.version\?\?0\)\+1/);
  assert.match(production, /sourceStageVersion:(?:acceptedProductionRedRecordSourceStageVersion\(savedRecord,\[savedRecord,\.\.\.versions\]\)|m\.provenance\?\.sourceVersion\?\?null)/);
  assert.match(projected, /const allocated = applyRedComponentesToReport\([\s\S]*?const sourceStageVersion = acceptedProductionRedSourceStageVersion\(versions, context\.period\);\s*const projected = decorateRedCostPresentation\(allocated, config, sourceStageVersion \?\? 0\);/);
});
