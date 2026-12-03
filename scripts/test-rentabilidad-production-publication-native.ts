import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import * as crypto from 'node:crypto';
import * as policy from '../lib/area4/policy';
import * as imputaciones from '../lib/rentabilidad/imputaciones';
import * as types from '../lib/rentabilidad/types';
import * as privacy from '../lib/rentabilidad/production-publication-read';
import * as supplement from '../lib/rentabilidad/draxton-facturacion-suplemento';
import * as guards from '../lib/rentabilidad/private-read';
import * as area5 from '../lib/rentabilidad/personal-area5-cost';

// No Prisma client, credentials, prepared private file or database is loaded.
// Native transaction API is injected with strict static-query in-memory doubles.
const root = resolve(import.meta.dirname, '..');
function load(file: string, imports: Record<string, unknown>) {
  const module = { exports: {} as any };
  const output = ts.transpileModule(readFileSync(resolve(root, file), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
  new Function('require', 'module', 'exports', output)((name: string) => { assert(name in imports, `Import fuera de la lista synthetic: ${name}`); return imports[name]; }, module, module.exports);
  return module.exports;
}
const env = { DATABASE_URL: 'postgresql://postgres:synthetic-not-a-secret@yamanote.proxy.rlwy.net:34880/railway', VERCEL_ENV: 'production', RENTABILIDAD_ENABLED: '1', RENTABILIDAD_PRODUCTION_READ_ONLY: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', AREA4_OWNER_USER_ID: '3' };
const principal = { actorId: 3, principalId: 3, isImpersonating: false, globalReadOnly: false };
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const config = imputaciones.canonicalImputacionesConfig({ effectiveFrom: '2026-01', revenueWeight: 50, contractsWeight: 50, scope: { telecomIO: true, internetDraxton: true }, people: Array.from({ length: 10 }, (_, i) => ({ employeeId: `synthetic-${i}`, classification: i < 2 ? 'CLIENTES' : 'ESTRUCTURA', clientsPercentage: i < 2 ? 100 : 0, monthlyCostCents: null })) });
function bundleFixture() {
  const share = (n: number, i: number) => Math.floor(n / 12) + (i < n % 12 ? 1 : 0);
  const eur = (n: number) => (n / 100).toFixed(2);
  const invoices = Array.from({ length: 12 }, (_, i) => {
    const base = share(3152553, i), vat = share(622064, i);
    return { invoiceNumber: `DRAX26/${109 + i}`, invoiceId: `synthetic-invoice-${i}`, date: '2026-11-25', clientCode: String(i + 1), base: eur(base), vat: eur(vat), total: eur(base + vat), headerAllocation: { basis: 'INVOICE_HEADER_MONTHLY_QUOTA_DECLARED', detailStatus: 'PENDING', month: '2026-11', contractCode: String(i + 1), clientCode: String(i + 1), clientName: `Synthetic client ${i}`, tariff: 'Synthetic tariff', base: eur(base), periodEvidence: 'Synthetic declared monthly evidence', mappingEvidence: 'Synthetic verified destination mapping' } };
  });
  return supplement.validateDraxtonBillingSupplement({ schema: supplement.DRAXTON_BILLING_SCHEMA, key: supplement.DRAXTON_BILLING_KEY, source: 'ISP_BOOK_REVIEWED_STAGING', currency: 'EUR', enabled: true, evidenceHash: 'a'.repeat(64), invoices, projects: [{ invoiceNumber: 'DRAX26/96', date: '2026-10-15', title: 'Synthetic project', base: '4227.35', vat: '887.74', total: '5115.09', classificationEvidence: 'Synthetic project evidence', lineEvidenceStatus: 'PENDING', costPieces: [], costComplete: false }] });
}
const bundle = bundleFixture();
const safeChanges = (raw: unknown): string[] => Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && /^(CONFIG_CREATED|effectiveFrom|revenueWeight|contractsWeight|scope\.(telecomIO|internetDraxton)|employee:[a-zA-Z0-9_-]{1,120}:(costChanged|classification|clientsPercentage|removed))$/.test(v)) : [];
function photo(month: '2026-10' | '2026-11', version = 1, amount = 1) {
  const payload = { period: month, mode: 'real', generatedAt: '2026-12-03T10:00:00.000Z', summary: { consolidated: { personalPool: amount, afterPersonal: amount } } };
  const { generatedAt: ignored, ...semantic } = payload;
  return { id: crypto.randomUUID(), month, kind: 'PROYECCION', version, sourceHash: types.sourceHash({ month, kind: 'PROYECCION', semantic }), payload, createdAt: '2026-12-03T10:00:00.000Z' };
}
type Data = { publications: any[]; configs: any[]; snapshots: any[]; heads: any[]; staff: any[]; fiscal: any[]; sources: any; otherTables: any };
function dataFixture(): Data {
  return { publications: [], configs: [], snapshots: [photo('2026-10'), photo('2026-11')], heads: [{ kind: 'contract', key: 'synthetic', version: 1, sourceHash: 'b'.repeat(64) }], staff: config.people.map(p => ({ id: p.employeeId })), fiscal: [...bundle.invoices, ...bundle.projects].map((i: any, index) => ({ id: index, invoiceNumber: i.invoiceNumber, date: `${i.date}T00:00:00.000Z`, base: i.base, vat: i.vat, total: i.total, invoiceId: i.invoiceId ?? null, externalId: null })), sources: { payroll: [{ employeeId: 'synthetic-0', monthlyCostCents: '10001' }], generatedAt: 'volatile-prepare' }, otherTables: { count: 25, unchanged: 'synthetic sentinel' } };
}
function probe(patch: any = {}) {
  let committed = dataFixture();
  const statements: string[] = [], options: any[] = [];
  let begins = 0, rollbacks = 0, commits = 0, insertAttempts = 0;
  function transaction(data: Data, readonly: boolean) {
    return { data, $queryRaw: async (sql: Prisma.Sql) => {
      const text = sql.strings.join('?'); statements.push(text);
      assert(/^SELECT\b/.test(text.trim()) && /\bLIMIT\b/.test(text));
      assert(!/\b(UPDATE|DELETE|TRUNCATE|ALTER|CREATE|COPY)\b/.test(text));
      if (text.includes('current_database()')) return [{ db: patch.db ?? 'railway', usuario: patch.user ?? 'postgres' }];
      if (text.includes('transaction_read_only')) return [{ readonly: patch.readonly ?? (readonly ? 'on' : 'off'), isolation: patch.isolation ?? (readonly ? 'repeatable read' : 'serializable') }];
      if (text.includes('FROM usuarios_admin')) { if (patch.actorDenied || patch.actorLate && insertAttempts >= 0 && statements.filter(s => s.includes('FROM usuarios_admin')).length >= 3) return []; return [{ id: 3, activo: true, rol: patch.role ?? 'SUPER_ADMIN' }]; }
      if (text.includes('pg_advisory_xact_lock')) { assert(!readonly); return [{ locked: '' }]; }
      if (text.includes('to_regclass')) return [{ available: text.includes('AND to_regclass') ? !patch.schemaMissing : text.includes('rentabilidad_publicaciones_analiticas') ? patch.tablesMissing ? false : true : patch.tablesMissing ? false : true }];
      if (text.includes('FROM public.empleados')) return data.staff;
      if (text.includes('FROM public.facturas_emitidas')) return data.fiscal;
      if (text.includes('FROM public.rentabilidad_snapshots')) return data.snapshots.filter(s => s.month === sql.values[0]).slice().sort((a, b) => b.version - a.version).slice(0, 1);
      if (text.includes('FROM public.rentabilidad_versiones_privadas')) return data.configs.filter(r => !text.includes('AND version=') || r.version === sql.values[2]).slice().sort((a, b) => b.version - a.version);
      if (text.includes('FROM rentabilidad_publicaciones_analiticas') || text.includes('FROM public.rentabilidad_publicaciones_analiticas')) {
        const rows = data.publications.filter(r => !text.includes('WHERE manifest_hash=') || r.manifestHash === sql.values[0]).slice().sort((a, b) => b.version - a.version);
        return text.includes('WHERE manifest_hash=') ? rows : rows.slice(0, 1);
      }
      if (text.includes('FROM public.rentabilidad_versiones')) return data.heads;
      throw new Error(`SELECT synthetic no implementado: ${text}`);
    }, $executeRaw: async (sql: Prisma.Sql) => {
      const text = sql.strings.join('?'); statements.push(text);
      if (text === 'SET TRANSACTION READ ONLY') { assert(readonly); return 0; }
      assert(!readonly); insertAttempts++;
      assert(/^INSERT INTO public.rentabilidad_(versiones_privadas|publicaciones_analiticas) /.test(text));
      const v = sql.values;
      if (text.includes('versiones_privadas')) { assert.equal(v[1], 'imputacionesConfigPrivado'); assert.equal(v[2], 'imputaciones:config:v1'); const payload = JSON.parse(v[5] as string); assert.deepEqual(Object.keys(payload).sort(), ['changes', 'config']); assert(payload.config.people.every((p: any) => p.monthlyCostCents === null)); data.configs.push({ id: v[0], version: v[3], sourceHash: v[4], payload, actorId: v[6], createdAt: new Date(Date.now() + data.configs.length).toISOString() }); }
      else { if (patch.failSecond) throw Object.assign(new Error('synthetic SQL error private-secret'), { code: 'XX000' }); data.publications.push({ id: v[0], version: v[1], manifestHash: v[2], payload: JSON.parse(v[3] as string), actorId: v[4], createdAt: new Date().toISOString() }); }
      return 1;
    } };
  }
  const db = { $transaction: async (fn: Function, opts: any) => { begins++; options.push(opts); const staged = copy(committed), tx = transaction(staged, opts.isolationLevel === 'RepeatableRead'); try { const result = await fn(tx); committed = staged; commits++; return result; } catch (error) { rollbacks++; throw error; } } };
  const native = load('lib/rentabilidad/production-publication-native.ts', {
    '@prisma/client': { Prisma }, 'node:crypto': crypto, zod: { z }, '../area4/policy': policy, './imputaciones': imputaciones, './imputaciones-store': { safeChangeFields: safeChanges }, './private-read': guards,
    './production-source-read': { canonicalRentabilidadSources: copy, prepareRentabilidadSourcesFromTransaction: async (tx: any, month: string, override: any) => {
      assert.equal(month, '2026-11'); assert(override); assert.equal(tx.$executeRaw, undefined);
      // Use only the injected SELECT-capability; no unsafe or transaction method.
      const marker = await tx.$queryRaw(Prisma.sql`SELECT id FROM public.empleados ORDER BY id LIMIT 11`);
      const activeData = (db as any).activeData ?? committed;
      const latest = activeData.publications.slice().sort((a: any, b: any) => b.version - a.version)[0];
      return { inputs: { contracts: bundle.invoices.map(i => ({ contractCode: i.headerAllocation!.contractCode, clientCode: i.clientCode })), lines: [], costs: [], rules: [], products: [], decisions: [], runs: [], references: latest?.payload.references ?? [] }, extra: { syntheticSource: copy(activeData.sources), staff: marker, imputacionesByMonth: { '2026-10': { config: override }, '2026-11': { config: override } } } };
    } }, './report': { calculateReport: (input: any, month: string, mode: string, extra: any) => {
      assert.equal(mode, 'real'); const c = extra.imputacionesByMonth[month].config;
      return { period: month, mode, generatedAt: new Date().toISOString(), summary: { consolidated: { personalPool: patch.privateReport ? { employeeId: 'PRIVATE' } : c.revenueWeight, afterPersonal: patch.changedReport ? 99 : 100 } } };
    } }, './production-publication-read': privacy, './draxton-facturacion-suplemento': supplement, './types': types,
  });
  return { db: db as any, native, patch, statements, options, get data() { return committed; }, counters: () => ({ begins, rollbacks, commits, insertAttempts }) };
}
async function prepared(p = probe()) { return p.native.prepareNativeProductionPublication(p.db, principal, config, bundle, env); }
function approval(p: any) { return { scope: 'rentabilidad-20261203', actorId: 3, manifestHash: p.manifestHash }; }
async function apply(p: ReturnType<typeof probe>, value: any, context = principal, environment = env) { return p.native.applyNativeProductionPublication(p.db, value, approval(value), context, environment); }

test('prepare es RepeatableRead READ ONLY, captura ambas fotos exactas y disabled sin tabla privada', async () => {
  const p = probe({ tablesMissing: true }), original = copy(p.data.snapshots), other = copy(p.data.otherTables), value = await prepared(p);
  assert.equal(p.options[0].isolationLevel, 'RepeatableRead'); assert.equal(p.statements[0], 'SET TRANSACTION READ ONLY');
  assert.equal(p.counters().insertAttempts, 0); assert.deepEqual(value.previousPayload.snapshots, original); assert.equal(value.previousPayload.references[0].enabled, false);
  assert.equal(value.configPayload.config.effectiveFrom, '2026-01'); assert.deepEqual(p.data.otherTables, other); assert.equal(value.manifestHash, types.sourceHash(value.manifest));
  privacy.assertPublicAnalyticalPayload(value.manifest); privacy.assertPublicAnalyticalPayload(value.payload);
});
test('apply Serializable inserta exclusivamente config y envelope; replay hace cero INSERT', async () => {
  const p = probe(), value = await prepared(p), before = copy(p.data.otherTables), receipt = await apply(p, value);
  assert.equal(receipt.writes, 2); assert.equal(receipt.replayed, false); assert.equal(p.options[1].isolationLevel, 'Serializable');
  assert(p.statements.some(s => s.includes("hashtext(?)"))); assert(p.statements.some(s => s.includes('hashtextextended')));
  const count = p.counters().insertAttempts, again = await apply(p, value);
  assert.equal(again.writes, 0); assert.equal(again.replayed, true); assert.equal(p.counters().insertAttempts, count); assert.deepEqual(p.data.otherTables, before); assert.equal(p.data.publications.length, 1); assert.equal(p.data.configs.length, 1);
});
test('fallo segundo insert revierte íntegramente el primero y redacta error SQL', async () => {
  const p = probe({ failSecond: true }), value = await prepared(p), before = copy(p.data);
  await assert.rejects(apply(p, value), (e: any) => e.message === 'RENTABILIDAD_NATIVE_PUBLICATION_UNAVAILABLE' && !e.message.includes('secret'));
  assert.deepEqual(p.data, before); assert.equal(p.counters().rollbacks, 1);
});
test('helper tx caller permite rollback de ambos inserts si falla otro componente', async () => {
  const p = probe(), value = await prepared(p), before = copy(p.data);
  await assert.rejects(p.db.$transaction(async (tx: any) => { const r = await p.native.applyNativeProductionPublicationFromTransaction(tx, value, approval(value), principal, env); assert.equal(r.writes, 2); throw Error('synthetic Actuaciones failure'); }, { isolationLevel: 'Serializable' }));
  assert.deepEqual(p.data, before); assert.equal(p.counters().rollbacks, 1);
});
test('identidad exacta DSN/environment/readonly global y owner3 fallan cerrados', async () => {
  const p = probe(), value = await prepared(p);
  for (const change of [{ DATABASE_URL: env.DATABASE_URL.replace('yamanote', 'other') }, { DATABASE_URL: env.DATABASE_URL.replace('34880', '34881') }, { DATABASE_URL: env.DATABASE_URL.replace('/railway', '/other') }, { DATABASE_URL: env.DATABASE_URL.replace('postgres:', 'someone:') }, { VERCEL_ENV: 'preview' }, { RENTABILIDAD_ENABLED: '0' }, { RENTABILIDAD_PRODUCTION_READ_ONLY: '0' }, { FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' }, { FINANCE_STAGING_SANDBOX: '1' }, { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, { IO_PRODUCTION_READ_ONLY: '1' }, { AREA4_OWNER_USER_ID: '4' }]) await assert.rejects(apply(p, value, principal, { ...env, ...change }));
  await assert.rejects(apply(p, value, { ...principal, globalReadOnly: true }));
  assert.equal(p.counters().insertAttempts, 0);
});
test('actor3 principal noacting, vivo y rol primario SA; runtime identity y tx exactas', async () => {
  const p = probe(), value = await prepared(p);
  for (const change of [{ actorId: 4 }, { principalId: 4 }, { isImpersonating: true }]) await assert.rejects(apply(p, value, { ...principal, ...change } as any));
  for (const patch of [{ db: 'isolated-copy' }, { user: 'reader' }, { actorDenied: true }, { role: 'GERENTE' }, { readonly: 'on' }, { isolation: 'read committed' }]) { const q = probe(); const v = await prepared(q); Object.assign(q.patch, patch); await assert.rejects(apply(q, v)); assert.equal(q.counters().insertAttempts, 0); }
  const q = probe(), v = await prepared(q); q.patch.actorLate = true; await assert.rejects(apply(q, v)); assert.equal(q.counters().insertAttempts, 0);
});
test('config mensual manual, censo, headers y mapping cambiados denegados antes INSERT', async () => {
  const p = probe(); await assert.rejects(p.native.prepareNativeProductionPublication(p.db, principal, { ...config, people: config.people.map((v, i) => i ? v : { ...v, monthlyCostCents: '123' }) }, bundle, env));
  for (const mutate of [(d: Data) => d.staff.pop(), (d: Data) => { d.fiscal[0].base = '1.00'; }, (d: Data) => { d.fiscal[0].invoiceId = 'other'; }]) { const q = probe(), value = await prepared(q); mutate(q.data); await assert.rejects(apply(q, value)); assert.equal(q.counters().insertAttempts, 0); }
});
test('head snapshots/config/analytical cambió: rechazo, aunque importes iguales', async () => {
  for (const mutate of [(d: Data) => { d.snapshots[0].version++; }, (d: Data) => { d.heads[0].version++; }, (d: Data) => { const payload = { config, changes: [] }; d.configs.push({ id: crypto.randomUUID(), version: 1, sourceHash: types.sourceHash(payload), payload, actorId: 3, createdAt: new Date().toISOString() }); }]) { const p = probe(), value = await prepared(p); mutate(p.data); await assert.rejects(apply(p, value), /RENTABILIDAD_NATIVE_HEAD_CHANGED/); assert.equal(p.counters().insertAttempts, 0); }
});
test('fuentes privadas cambian con heads iguales: hash cambia; generatedAt no cuenta', async () => {
  const p = probe(), value = await prepared(p); p.data.sources.generatedAt = 'volatile-apply'; await apply(p, value);
  const q = probe(), v = await prepared(q); q.data.sources.payroll[0].monthlyCostCents = '10002'; await assert.rejects(apply(q, v), /RENTABILIDAD_NATIVE_SOURCE_CHANGED/); assert.equal(q.counters().insertAttempts, 0);
  assert.notEqual(q.native.nativeProductionSourceFingerprint({ config }), q.native.nativeProductionSourceFingerprint({ config: { ...config, effectiveFrom: '2026-02' } }));
});
test('manifest stale/hash/config payload público privado y approval diferente rechazados', async () => {
  const p = probe(), value = await prepared(p);
  for (const mutate of [(v: any) => { v.manifest.sourceFingerprint = 'd'.repeat(64); }, (v: any) => { v.payload.snapshots[0].payload.employeeId = 'PRIVATE'; }, (v: any) => { v.configPayload.changes.push('salary:PRIVATE'); }, (v: any) => { v.previousPayload.snapshots.pop(); }, (v: any) => { v.manifest.scope = 'other'; }]) { const invalid = copy(value); mutate(invalid); await assert.rejects(apply(p, invalid)); }
  await assert.rejects(p.native.applyNativeProductionPublication(p.db, value, { ...approval(value), manifestHash: 'f'.repeat(64) }, principal, env));
  assert.equal(p.counters().insertAttempts, 0);
});
test('recalculation distinta o reporte privado denegados sin persistir', async () => {
  for (const flag of ['changedReport', 'privateReport']) { const p = probe(), value = await prepared(p); p.patch[flag] = true; await assert.rejects(apply(p, value)); assert.equal(p.counters().insertAttempts, 0); }
});
test('schema pendiente y replay incompleto no se autocorrigen con escrituras', async () => {
  const p = probe(), value = await prepared(p); p.patch.schemaMissing = true; await assert.rejects(apply(p, value), /ADDITIVE_SCHEMA_PENDING/); assert.equal(p.counters().insertAttempts, 0);
  const q = probe(), v = await prepared(q); await apply(q, v); q.data.configs = []; const count = q.counters().insertAttempts; await assert.rejects(apply(q, v), /REPLAY_CONFLICT/); assert.equal(q.counters().insertAttempts, count);
});
test('rollback append-only restaura fotos exactas/version antigua y overlay disabled latest sin fallback', async () => {
  const p = probe(), original = await prepared(p), before = copy(p.data.snapshots); await apply(p, original);
  const rollback = await p.native.prepareNativeProductionRollback(p.db, original, approval(original), principal, env);
  assert.equal(rollback.manifest.rollbackConfigPolicy, 'NEUTRAL_APPROVED_WHEN_PREVIOUS_NONE'); assert.deepEqual(rollback.payload.snapshots, before); assert.equal(rollback.payload.references[0].enabled, false); assert.deepEqual(rollback.configPayload.config, config);
  const receipt = await apply(p, rollback); assert.equal(receipt.writes, 2); assert.equal(receipt.operation, 'ROLLBACK'); assert.equal(p.data.publications.length, 2); assert.equal(p.data.configs.length, 2);
  const latest = p.data.publications[1]; const read = await privacy.readProductionAnalyticalEnvelope({ $queryRaw: async (sql: Prisma.Sql) => sql.strings.join('?').includes('to_regclass') ? [{ available: true }] : [latest] } as any);
  assert(read); assert.deepEqual(read.snapshots, before); assert.equal(read.references[0].enabled, false);
  const merged = privacy.mergeProductionAnalyticalSnapshots(original.payload.snapshots, read.snapshots); assert.equal(merged.length, 2); assert.equal(merged[0].version, 1);
  const again = await apply(p, rollback); assert.equal(again.writes, 0);
});
test('rollback previo config exacto y lector privado prioriza compensación; heads posteriores bloquean', async () => {
  const p = probe(), oldConfig = { ...copy(config), revenueWeight: 40, contractsWeight: 60 }, payload = { config: oldConfig, changes: ['CONFIG_CREATED'] };
  p.data.configs.push({ id: crypto.randomUUID(), version: 1, sourceHash: types.sourceHash(payload), payload, actorId: 3, createdAt: '2026-12-02T10:00:00.000Z' });
  const original = await prepared(p); await apply(p, original);
  const rollback = await p.native.prepareNativeProductionRollback(p.db, original, approval(original), principal, env); assert.equal(rollback.manifest.rollbackConfigPolicy, 'RESTORE_PREVIOUS'); assert.deepEqual(rollback.configPayload.config, oldConfig); await apply(p, rollback);
  const effective = imputaciones.effectiveImputacionesVersion(p.data.configs.map(r => ({ ...r, config: r.payload.config, changes: r.payload.changes })), '2026-10'); assert.deepEqual(effective!.config, oldConfig);
  await assert.rejects(p.native.prepareNativeProductionRollback(p.db, original, approval(original), principal, env), /HEAD_CHANGED/);
});
test('latest envelope inválido no cae a fotos antiguas; falta foto previa impide prepare', async () => {
  const p = probe(); p.data.snapshots.pop(); await assert.rejects(prepared(p), /PREVIOUS_SNAPSHOTS_REQUIRED/);
  const q = probe(), value = await prepared(q); await apply(q, value); q.data.publications[0].payload.snapshots[0].sourceHash = 'f'.repeat(64); await assert.rejects(prepared(q), /HASH_MISMATCH/); assert.equal(q.data.publications.length, 1);
});

test('override nativo configJan funciona sin tabla; GET sin versión sigue pending', async () => {
  const module = load('lib/rentabilidad/imputaciones-store.ts', { '@prisma/client': { Prisma }, 'node:crypto': crypto, './store': { assertRentabilidadConfiguration: () => { throw Error('writer forbidden'); } }, './types': types, './personal-area5-cost': area5, './imputaciones': imputaciones });
  const queries: string[] = [];
  const tx = { $queryRaw: async (sql: Prisma.Sql) => { const s = sql.strings.join('?'); queries.push(s); if (s.includes('to_regclass')) return [{ available: false }]; if (s.includes('FROM empleados')) return config.people.map(p => ({ id: p.employeeId, label: 'Synthetic employee' })); if (s.includes('FROM nominas') || s.includes('FROM movimientos_bancarios') || s.includes('FROM personal_contratos_draxton')) return []; throw Error('unexpected source'); } };
  const preview = await module.readImputacionesYearFromTransaction(tx, '2026-11', config); assert.equal(Object.keys(preview).length, 12); assert(Object.values(preview).every((v: any) => v.config.effectiveFrom === '2026-01')); assert(!queries.some(q => q.includes('to_regclass')));
  await assert.rejects(module.getImputacionesConfigFromTransaction(tx, '2026-11', true), /IMPUTACIONES_PRODUCTION_CONFIG_PENDING/);
});
test('production source prepare pasa config override a contexto; fuentes propias sólo SELECT', async () => {
  let seen: any;
  const module = load('lib/rentabilidad/production-source-read.ts', { '@prisma/client': { Prisma }, '../finanzas/invoice-economic-filter': { facturaEconomicaSQL: () => Prisma.sql`true` }, './store': { canonicalReferences: (v: any) => v, assertRentabilidadReadIdentity: async () => 'production-read-only' }, './private-read': { withPrivateRentabilidadRead: () => { throw Error('no global client'); } }, './imputaciones-store': { readImputacionesYearFromTransaction: async (_tx: any, _month: string, override: any) => { seen = override; return { '2026-11': { config: override, costs: [] } }; } }, './draxton-coste-mensual': { calculateDraxtonMonthlyCost: () => ({ generatedAt: new Date().toISOString(), privateHash: 'a'.repeat(64) }) }, './production-publication-read': { readProductionAnalyticalEnvelope: async () => null }, './types': types });
  const tx = { $queryRaw: async (sql: Prisma.Sql) => { guards.assertPrivateSelect(sql.strings.join('?')); return []; } };
  const graph = await module.prepareRentabilidadSourcesFromTransaction(tx, '2026-11', config); assert.deepEqual(seen, config); assert.deepEqual(graph.extra.imputacionesByMonth['2026-11'].config, config);
});
