import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import * as crypto from 'node:crypto';

/** OFFLINE ONLY: no DB/client, secrets, HTTP, production reads, install or build.
 * Run from any cwd with an existing tsx:
 * pnpm exec tsx --test scripts/test-rentabilidad-production-blocks-publication.ts
 * Every application import is transpiled behind a rejecting require allowlist.
 * Neither lib/prisma nor a PrismaClient is ever imported or constructed.
 */
const root = resolve(import.meta.dirname, '..');
const release = root;
const localRequire = createRequire(resolve(release, 'package.json'));
const ts = localRequire('typescript') as typeof import('typescript');
const { z } = localRequire('zod');
const { Prisma } = localRequire('@prisma/client'); // SQL AST factory only, no client.
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const now = '2026-12-05T12:27:00.000Z';
const sha = (c: string) => c.repeat(64);
const expectedTables = [
  'facturas', 'facturas_emitidas', 'facturas_recibidas', 'vinculaciones_facturas',
  'componentes_venta_servicio', 'proveedores_venta_referencia', 'contratos_draxton',
  'contratos_proveedor_draxton', 'personal_contratos_draxton', 'nominas',
  'guardia_asignaciones', 'guardia_config', 'empresas_grupo_draxton', 'clientes_web',
  'rentabilidad_versiones', 'rentabilidad_lineas', 'rentabilidad_snapshots', 'rentabilidad_versiones_privadas',
];
const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
// Synthetic literal DSN: no value is read from process.env or any .env file.
const syntheticEnv = {
  DATABASE_URL: 'postgresql://postgres:SYNTHETIC-NOT-A-SECRET@yamanote.proxy.rlwy.net:34880/railway',
  VERCEL_ENV: 'production', RENTABILIDAD_ENABLED: '1', RENTABILIDAD_PRODUCTION_READ_ONLY: '1',
  FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0',
};
function load(file: string, imports: Record<string, unknown>, env: Record<string, string | undefined> = {}) {
  const module = { exports: {} as any };
  const code = ts.transpileModule(readFileSync(resolve(release, file), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', 'process', code)((name: string) => {
    assert(Object.hasOwn(imports, name), `Import NO autorizado en suite offline: ${name}`);
    return imports[name];
  }, module, module.exports, { env });
  return module.exports;
}
const types = load('lib/rentabilidad/types.ts', { 'node:crypto': crypto, zod: { z } });
const engine = load('lib/rentabilidad/engine.ts', { 'node:crypto': crypto });
const supplement = load('lib/rentabilidad/draxton-facturacion-suplemento.ts', { './types': types, './engine': engine });
const privacy = load('lib/rentabilidad/production-publication-read.ts', { '@prisma/client': { Prisma }, zod: { z }, './types': types, './draxton-facturacion-suplemento': supplement });
const year = load('lib/rentabilidad/production-blocks-public-year.ts', { zod: { z }, './types': types, './production-publication-read': privacy });
function publication(env: Record<string, string | undefined> = {}, prisma?: any) {
  return load('lib/rentabilidad/production-blocks-publication.ts', {
    'node:crypto': crypto, '@prisma/client': { Prisma }, zod: { z }, './types': types,
    './production-publication-read': privacy, './production-blocks-public-year': year,
    ...(prisma ? { '../prisma': { prisma } } : {}),
  }, env);
}
const pub = publication();
function reference() {
  const share = (n: number, i: number) => Math.floor(n / 12) + (i < n % 12 ? 1 : 0);
  const eur = (n: number) => (n / 100).toFixed(2);
  return supplement.validateDraxtonBillingSupplement({
    schema: supplement.DRAXTON_BILLING_SCHEMA, key: supplement.DRAXTON_BILLING_KEY,
    source: 'ISP_BOOK_REVIEWED_STAGING', currency: 'EUR', enabled: true, evidenceHash: sha('a'),
    invoices: months.map((_, i) => {
      const base = share(3152553, i), vat = share(622064, i);
      return { invoiceNumber: `DRAX26/${109 + i}`, invoiceId: `synthetic-invoice-${i}`, date: '2026-11-25', clientCode: String(i + 1), base: eur(base), vat: eur(vat), total: eur(base + vat),
        headerAllocation: { basis: 'INVOICE_HEADER_MONTHLY_QUOTA_DECLARED', detailStatus: 'PENDING', month: '2026-11', contractCode: String(i + 1), clientCode: String(i + 1), clientName: `Synthetic client ${i}`, tariff: 'Synthetic tariff', base: eur(base), periodEvidence: 'Synthetic monthly evidence', mappingEvidence: 'Synthetic verified mapping' } };
    }),
    projects: [{ invoiceNumber: 'DRAX26/96', date: '2026-10-15', title: 'Synthetic project', base: '4227.35', vat: '887.74', total: '5115.09', classificationEvidence: 'Synthetic evidence', lineEvidenceStatus: 'PENDING', costPieces: [], costComplete: false }],
  });
}
function snapshot(month: string) {
  const payload = { period: month, mode: 'real', generatedAt: now, runs: [{ id: 'volatile' }], snapshots: [], summary: { consolidated: { income: 100, personalPool: 50, afterPersonal: 25 } } };
  // Exactly the current envelope validator: generatedAt/runs/snapshots excluded.
  const { generatedAt: ignored, runs: ignoredRuns, snapshots: ignoredSnapshots, ...semantic } = payload;
  return { id: crypto.randomUUID(), month, kind: 'PROYECCION', version: 7, sourceHash: types.sourceHash({ month, kind: 'PROYECCION', semantic }), payload, createdAt: now };
}
function oldPayload() {
  const payload = { schema: privacy.PRODUCTION_ANALYTICAL_SCHEMA, references: [reference()], snapshots: [snapshot('2026-10'), snapshot('2026-11')],
    batch: { id: 'synthetic-existing-batch', order: 'old-unchanged-order', nested: { keep: ['old', 1, null] }, sourcePrivate: sha('b') } };
  privacy.validateProductionAnalyticalPayload(payload);
  return payload;
}
function reportFixture(): any {
  return {
    monthly: months.map((month, i) => ({ month, products: [{ product: 'Red propia', rawIncome: i === 0 ? null : 100 + i, income: 999999,
      rawCost: 20 + i, cost: 888888, rawEstimatedCost: null, estimatedCost: 777777,
      pending: i === 0, pendingCost: false, costPending: false, status: i === 0 ? 'PENDIENTE' : 'REAL', knownIncome: 100 + i, knownCost: 20 + i, hasCost: true, incomeOneOff: null,
      sources: [{ sourceId: `synthetic-source-${i}`, amount: 100 + i, status: 'REAL', employeeId: 'SYNTHETIC-PRIVATE-OMIT' },
        { sourceId: 'estimated-excluded', amount: 900, status: 'ESTIMADO' }, { sourceId: null, amount: 700, status: 'REAL' }], payroll: 'SYNTHETIC-PRIVATE-OMIT' }] })),
    references: [{ key: 'not-reviewed', schema: 'not-reviewed', projects: [] }, { key: supplement.DRAXTON_BILLING_KEY, schema: supplement.DRAXTON_BILLING_SCHEMA, enabled: true,
      projects: [{ invoiceNumber: 'DRAX26/96', date: '2026-10-15', base: 4227.35, title: 'omitted', employeeId: 'SYNTHETIC-PRIVATE-OMIT' }] }],
    contracts: [{ contractCode: 'synthetic-contract', product: 'Red propia', description: 'Synthetic public scope', tariff: 'Synthetic public tariff', employeeId: 'SYNTHETIC-PRIVATE-OMIT' }],
    employeeId: 'SYNTHETIC-PRIVATE-OMIT', payroll: [{ salary: 123 }],
  };
}
function costsFixture(): any {
  return Object.fromEntries(months.map((month, i) => [month, { cost: i === 1 ? null : 200 + i, knownCost: i === 1 ? 50 : 0,
    complete: i !== 1, includesInternetDraxton: false, includesCommercialCommission: true, includesSharedPersonalPool: false,
    state: i === 1 ? 'PENDIENTE' : 'ESTIMADO', sourceHash: sha('c') }]));
}
function carrier(report = reportFixture(), costs = costsFixture(), source: any = {}) {
  return year.buildProductionBlocksPublicYear(report, costs, { environment: 'PRODUCTION', database: 'railway', snapshotId: '10000000-0000-4000-8000-000000000001', snapshotMonth: '2026-12', snapshotVersion: 8, sourceHash: sha('d'), ...source }, now);
}
function resealCarrier(value: any) {
  const { fingerprint: ignored, ...semantic } = value;
  value.fingerprint = types.sourceHash(semantic);
  return value;
}
function resealPrepared(v: any) {
  v.manifest.payloadHash = types.sourceHash(v.payload);
  v.manifest.previousPayloadHash = types.sourceHash(v.previousPayload);
  v.manifest.expectedHead.payloadHash = v.manifest.previousPayloadHash;
  v.manifestHash = types.sourceHash(v.manifest);
  return v;
}
type State = { publications: any[]; sources: Record<string, { rows: string; fingerprint: string }>; untouched: any };
function sourceState() {
  return Object.fromEntries(expectedTables.map((table, i) => [table, { rows: String(i + 1), fingerprint: crypto.createHash('md5').update(`synthetic:${table}`).digest('hex') }]));
}
function probe(patch: any = {}) {
  let state: State = { publications: [{ id: crypto.randomUUID(), version: 41, manifestHash: sha('e'), payload: oldPayload() }], sources: sourceState(),
    untouched: { configuration: [{ version: 9, marker: 'synthetic-config' }], snapshots: ['synthetic-oct', 'synthetic-nov'], sources: ['synthetic-original'] } };
  const statements: Array<{ text: string; values: unknown[]; write: boolean }> = [];
  const options: any[] = [];
  let writeAttempts = 0, commits = 0, rollbacks = 0, importCalls = 0;
  function transaction(data: State) {
    return {
      $queryRaw: async (sql: any) => {
        // Prisma.raw embeds the quoted table in .text/.sql, not in parameter values.
        const text = String(sql.text ?? sql.sql); statements.push({ text, values: [...sql.values], write: false });
        assert.match(text.trim(), /^SELECT\b/); assert.match(text, /\bLIMIT\b/);
        assert.doesNotMatch(text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|CREATE|DROP|COPY|CALL)\b/);
        if (text.includes('current_database()')) return patch.identityRows ?? [{ db: patch.db ?? 'railway', actor: patch.actor ?? 'postgres', isolation: patch.isolation ?? 'serializable', readonly: patch.readonly ?? 'off' }];
        if (text.includes('FROM usuarios_admin')) {
          assert.deepEqual(sql.values, [3]); assert.match(text, /activo=true/); assert.match(text, /rol::text='SUPER_ADMIN'/);
          return patch.actorRows ?? (patch.actorDenied ? [] : [{ id: 3 }]);
        }
        if (text.includes('FROM rentabilidad_publicaciones_analiticas')) {
          assert.match(text, /ORDER BY version DESC,id DESC LIMIT 1/);
          if (patch.noHead) return [];
          const latest = copy(data.publications.slice().sort((a, b) => b.version - a.version)[0]);
          if (patch.postHeadBad && writeAttempts) latest.version++;
          return [latest];
        }
        const source = /FROM public\."([a-z_]+)" r/.exec(text);
        if (source) {
          const table = source[1]; assert(expectedTables.includes(table), table);
          assert.deepEqual(sql.values, []); assert.match(text, /SELECT count\(\*\)::text AS rows,md5\(/);
          assert.match(text, /row_to_json\(r\)::text/); assert.match(text, /ORDER BY s\.row_text COLLATE "C"/);
          assert.match(text, /LIMIT 1/);
          if (patch.pinBadTable === table) return patch.pinRows;
          const value = copy(data.sources[table]);
          if (patch.postSourceBad === table && writeAttempts) value.fingerprint = 'f'.repeat(32);
          return [value];
        }
        assert.fail(`Consulta fuera del contrato offline: ${text}`);
      },
      $executeRaw: async (sql: any) => {
        const text = String(sql.text ?? sql.sql); statements.push({ text, values: [...sql.values], write: true }); writeAttempts++;
        assert.match(text.trim(), /^INSERT INTO rentabilidad_publicaciones_analiticas\(id,version,manifest_hash,payload,actor_id\)/);
        assert.doesNotMatch(text, /\b(?:UPDATE|DELETE|TRUNCATE|ALTER|CREATE|DROP|COPY)\b/);
        const [id, version, manifestHash, payload, actorId] = sql.values;
        assert.equal(actorId, 3); assert.equal(sql.values.length, 5);
        if (patch.executeError) throw Error('SYNTHETIC_EXECUTE_FAILURE');
        data.publications.push({ id, version, manifestHash, payload: JSON.parse(payload), actorId });
        return patch.executeRows ?? 1;
      },
    };
  }
  const db = { $transaction: async (fn: Function, opts: any) => {
    options.push(opts); const staged = copy(state);
    try { const result = await fn(transaction(staged)); state = staged; commits++; return result; }
    catch (e) { rollbacks++; throw e; }
  } };
  return { patch, statements, options, db,
    get data() { return state; }, tx: () => transaction(state),
    counters: () => ({ writeAttempts, commits, rollbacks, importCalls }),
    apply: (value: any, approvedHash = value.manifestHash) => db.$transaction((tx: any) => pub.applyBlocksPublicationFromTransaction(tx, value, approvedHash), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }),
  };
}
async function prepared(p = probe(), value = carrier()) {
  return pub.prepareBlocksPublication({ previous: await pub.readBlocksPublicationHead(p.tx()), carrier: value,
    sourcePin: await pub.readBlocksSourcePin(p.tx()), candidateSha: 'a'.repeat(40), preparedAt: now });
}
async function denied(p: ReturnType<typeof probe>, value: any, pattern?: RegExp, approvedHash?: string) {
  const before = copy(p.data), attempts = p.counters().writeAttempts;
  await assert.rejects(p.apply(value, approvedHash), pattern);
  assert.equal(p.counters().writeAttempts, attempts, 'Debe rechazar antes de cualquier INSERT'); assert.deepEqual(p.data, before);
}

// DTO and pure allowlisted builder.
test('DTO: doce meses exactos, ordenados, mapa completo y fingerprint canónico válido', () => {
  const v = carrier(); assert.equal(v.schema, year.PRODUCTION_BLOCKS_YEAR_SCHEMA); assert.equal(v.year, 2026);
  assert.deepEqual(v.monthly.map((m: any) => m.month), months); assert.deepEqual(Object.keys(v.monthlyCosts).sort(), months);
  const { fingerprint, ...semantic } = v; assert.equal(fingerprint, types.sourceHash(semantic)); assert.deepEqual(year.validateProductionBlocksPublicYear(copy(v)), v);
});
test('builder: no muta report/costs; elimina employee/payroll/arbitrary keys y referencias ajenas', () => {
  const report = reportFixture(), costs = costsFixture(), before = copy({ report, costs }); const v = carrier(report, costs);
  assert.deepEqual({ report, costs }, before); assert.doesNotMatch(JSON.stringify(v), /SYNTHETIC-PRIVATE-OMIT|employeeId|payroll|salary|clientName|title/);
  assert.deepEqual(Object.keys(v).sort(), ['schema', 'year', 'preparedAt', 'source', 'monthly', 'monthlyCosts', 'projectReferences', 'scopeContracts', 'fingerprint'].sort());
  assert.equal(v.projectReferences.length, 1); assert.equal(v.scopeContracts[0].contractCode, 'synthetic-contract');
});
test('builder regresión RO: base decimal string 4227.35 produce number exacto y no muta refs/envelope', async () => {
  const p = probe(), previous = await pub.readBlocksPublicationHead(p.tx()), report = reportFixture();
  report.references = previous.payload.references;
  const before = copy(previous.payload), reportBefore = copy(report), referenceHash = types.sourceHash(report.references);
  assert.equal(report.references[0].projects[0].base, '4227.35');
  const value = carrier(report);
  assert.equal(value.projectReferences[0].projects[0].base, 4227.35);
  assert.equal(typeof value.projectReferences[0].projects[0].base, 'number');
  assert.equal(report.references[0].projects[0].base, '4227.35');
  assert.deepEqual(previous.payload, before); assert.deepEqual(report, reportBefore); assert.equal(types.sourceHash(report.references), referenceHash);
  const sealed = pub.prepareBlocksPublication({ previous, carrier: value, sourcePin: await pub.readBlocksSourcePin(p.tx()), candidateSha: 'a'.repeat(40), preparedAt: now });
  assert.deepEqual(sealed.payload.references, before.references); assert.equal(sealed.payload.references[0].projects[0].base, '4227.35');
  assert.deepEqual(sealed.payload.snapshots, before.snapshots); assert.deepEqual(sealed.previousPayload, before); assert.equal(p.counters().writeAttempts, 0);
});
test('DTO proyecto: base sigue siendo number strict, no coerce string al validar carrier rehasheado', () => {
  const v = copy(carrier()); v.projectReferences[0].projects[0].base = '4227.35'; resealCarrier(v);
  assert.throws(() => year.validateProductionBlocksPublicYear(v));
});
test('builder proyecto: decimal mal formado/no finito y céntimos fuera de safeinteger se rechazan', () => {
  for (const base of ['not-money', '', 'Infinity', '90071992547409.93', null, true]) {
    const r = reportFixture(); r.references[1].projects[0].base = base; const before = copy(r);
    assert.throws(() => carrier(r)); assert.deepEqual(r, before);
  }
});
test('builder: raw null gana a importe legado; flags booleanos exactos y sources sólo REAL identificados', () => {
  const r = reportFixture(); Object.assign(r.monthly[0].products[0], { pending: 'true', pendingCost: 1, costPending: true, hasCost: 'true', knownCost: NaN, incomeOneOff: Infinity });
  const v = carrier(r), p = v.monthly[0].products[0];
  assert.equal(p.rawIncome, null); assert.equal(p.rawEstimatedCost, null); assert.equal(p.rawCost, 20);
  assert.equal(p.pending, false); assert.equal(p.pendingCost, false); assert.equal(p.costPending, true); assert.equal(p.hasCost, false);
  assert.equal(p.knownCost, null); assert.equal(p.incomeOneOff, null);
  assert.deepEqual(p.sources, [{ sourceId: 'synthetic-source-0', amount: 100, status: 'REAL' }]);
  assert.equal(v.monthlyCosts['2026-02'].cost, null); assert.equal(v.monthlyCosts['2026-02'].state, 'PENDIENTE');
});
test('builder: fallback legacy sólo si raw ausente; valores no finitos/texto pasan a null, no a cero', () => {
  const r = reportFixture(), p = r.monthly[0].products[0]; delete p.rawIncome; p.income = 321; p.rawCost = '22'; p.rawEstimatedCost = Infinity;
  const v = carrier(r).monthly[0].products[0]; assert.equal(v.rawIncome, 321); assert.equal(v.rawCost, null); assert.equal(v.rawEstimatedCost, null);
});
for (const [label, locate] of Object.entries({ root: (v: any) => v, source: (v: any) => v.source, month: (v: any) => v.monthly[0], product: (v: any) => v.monthly[0].products[0], sourceRow: (v: any) => v.monthly[0].products[0].sources[0], cost: (v: any) => v.monthlyCosts['2026-01'], projectRef: (v: any) => v.projectReferences[0], project: (v: any) => v.projectReferences[0].projects[0], contract: (v: any) => v.scopeContracts[0] })) {
  test(`DTO strict: rechaza clave arbitraria en ${label} aunque se rehashee`, () => { const v = copy(carrier()); locate(v).unapprovedKey = 'synthetic'; resealCarrier(v); assert.throws(() => year.validateProductionBlocksPublicYear(v)); });
}
for (const key of ['employeeId', 'payroll', 'monthlyCostCents', 'salary', 'nominas', 'password', 'constructor']) {
  test(`DTO privacidad recursiva: rechaza ${key}`, () => { const v = copy(carrier()); (v.monthly[0].products[0] as any)[key] = 'SYNTHETIC'; assert.throws(() => year.validateProductionBlocksPublicYear(v), /PRIVATE_DATA/); });
}
test('DTO: faltante, duplicado, fuera de año, reordenado y mapa extra/incompleto son rechazados', () => {
  const mutations = [(v: any) => v.monthly.pop(), (v: any) => { v.monthly[1].month = '2026-01'; }, (v: any) => { v.monthly[0].month = '2025-12'; }, (v: any) => v.monthly.reverse(), (v: any) => { delete v.monthlyCosts['2026-12']; }, (v: any) => { v.monthlyCosts['2027-01'] = copy(v.monthlyCosts['2026-01']); }];
  for (const mutate of mutations) { const v = copy(carrier()); mutate(v); resealCarrier(v); assert.throws(() => year.validateProductionBlocksPublicYear(v)); }
});
test('DTO: productos y contratos duplicados denegados, source y fingerprint exactos', () => {
  for (const mutate of [(v: any) => v.monthly[0].products.push(copy(v.monthly[0].products[0])), (v: any) => v.scopeContracts.push(copy(v.scopeContracts[0])), (v: any) => { v.source.environment = 'STAGING'; }, (v: any) => { v.source.database = 'other'; }, (v: any) => { v.source.sourceHash = 'h'.repeat(64); }, (v: any) => { v.source.snapshotVersion = 0; }]) {
    const v = copy(carrier()); mutate(v); resealCarrier(v); assert.throws(() => year.validateProductionBlocksPublicYear(v));
  }
  const v = copy(carrier()); v.monthly[0].products[0].rawIncome = 1; assert.throws(() => year.validateProductionBlocksPublicYear(v), /PUBLIC_YEAR_HASH_MISMATCH/);
});
test('DTO: flags y cobertura de costes se validan sin rebajar condiciones', () => {
  for (const change of [{ includesInternetDraxton: true }, { includesCommercialCommission: false }, { includesSharedPersonalPool: true }, { cost: null }, { complete: false }, { state: 'REAL' }, { cost: -1 }, { knownCost: -1 }, { knownCost: 999 }, { cost: Infinity }, { cost: 1e30 }]) {
    const v = copy(carrier()); Object.assign(v.monthlyCosts['2026-01'], change); assert.throws(() => { resealCarrier(v); year.validateProductionBlocksPublicYear(v); });
  }
});
test('envelope real: snapshot válido usa hash semántico; manipulación de octubre no cae a fallback', async () => {
  const p = probe(); await pub.readBlocksPublicationHead(p.tx()); p.data.publications[0].payload.snapshots[0].payload.summary.consolidated.income++;
  await assert.rejects(pub.readBlocksPublicationHead(p.tx()), /PUBLICATION_HASH_MISMATCH/); assert.equal(p.counters().writeAttempts, 0);
});
test('prepare: conserva references, fotos oct/nov y batch anterior exactos; cero writes', async () => {
  const p = probe(), before = copy(p.data), v = await prepared(p);
  assert.deepEqual(v.previousPayload, before.publications[0].payload); assert.deepEqual(v.payload.references, v.previousPayload.references); assert.deepEqual(v.payload.snapshots, v.previousPayload.snapshots);
  const batch = copy(v.payload.batch); delete batch.businessBlocksPublicYear; assert.deepEqual(batch, v.previousPayload.batch);
  assert.equal(v.manifest.order, pub.BLOCKS_PUBLICATION_ORDER); assert.equal(v.manifest.actorId, 3); assert.equal(v.manifest.action, 'PUBLISH_PUBLIC_YEAR');
  assert.equal(v.manifestHash, types.sourceHash(v.manifest)); assert.equal(v.manifest.payloadHash, types.sourceHash(v.payload)); assert.deepEqual(p.data, before); assert.equal(p.counters().writeAttempts, 0);
});
test('prepare: reemplaza sólo carrier previo sin perder otros campos del batch', async () => {
  const p = probe(); p.data.publications[0].payload.batch.businessBlocksPublicYear = carrier();
  const before = copy(p.data.publications[0].payload), r = reportFixture(); r.monthly[5].products[0].rawIncome = 555;
  const v = await prepared(p, carrier(r)); assert.deepEqual(v.previousPayload, before); assert.equal(v.payload.batch.businessBlocksPublicYear.monthly[5].products[0].rawIncome, 555);
  assert.equal(v.payload.batch.id, before.batch.id); assert.deepEqual(v.payload.snapshots, before.snapshots);
});
test('seal: hash manifest/payload/carrier/head/previous y approval distintos rechazan con cero writes', async () => {
  for (const mutate of [(v: any) => { v.manifestHash = sha('f'); }, (v: any) => { v.manifest.sourcePin = sha('f'); }, (v: any) => { v.payload.batch.id = 'tampered'; }, (v: any) => { v.previousPayload.batch.id = 'tampered'; }, (v: any) => { v.manifest.expectedHead.payloadHash = sha('f'); }, (v: any) => { v.payload.batch.businessBlocksPublicYear.source.sourceHash = sha('f'); }]) {
    const p = probe(), v = copy(await prepared(p)); mutate(v); await denied(p, v);
  }
  const p = probe(), v = await prepared(p); await denied(p, v, /APPROVED_HASH_REQUIRED/, sha('f'));
});
test('scope: aunque se recompute seal no permite alterar references/snapshots/batch ajeno', async () => {
  for (const mutate of [(v: any) => { v.payload.references[0].enabled = false; }, (v: any) => { v.payload.snapshots[0].version++; }, (v: any) => { v.payload.batch.id = 'other'; }, (v: any) => { v.payload.batch.extra = true; }]) {
    const p = probe(), v = copy(await prepared(p)); mutate(v); resealPrepared(v); await denied(p, v, /SCOPE_DRIFT/);
  }
});
test('head: ausencia de publicación previa impide preparar con cero writes', async () => {
  const p = probe({ noHead: true }); await assert.rejects(prepared(p), /PREVIOUS_PUBLICATION_REQUIRED/); assert.equal(p.counters().writeAttempts, 0);
});
test('sourcePin: exactamente 18 SELECT agregados y hash sintético independiente', async () => {
  const p = probe(); assert.deepEqual([...pub.BLOCKS_SOURCE_PIN_TABLES], expectedTables);
  const actual = await pub.readBlocksSourcePin(p.tx()); const expected = types.sourceHash(expectedTables.map(table => ({ table, rows: Number(p.data.sources[table].rows), fingerprint: p.data.sources[table].fingerprint })));
  assert.equal(actual, expected); assert.equal(p.statements.length, 18); assert.equal(new Set(p.statements.map(s => /FROM public\."([a-z_]+)"/.exec(s.text)![1])).size, 18); assert.equal(p.counters().writeAttempts, 0);
});
test('sourcePin: forma maliciosa/vacía/múltiple, contador y md5 inválidos fallan cerrados', async () => {
  for (const pinRows of [[], [{ rows: '1', fingerprint: 'h'.repeat(32) }], [{ rows: '-1', fingerprint: 'a'.repeat(32) }], [{ rows: '1', fingerprint: sha('a') }], [{ rows: '1', fingerprint: 'a'.repeat(32) }, { rows: '2', fingerprint: 'b'.repeat(32) }]]) {
    const p = probe({ pinBadTable: expectedTables[0], pinRows }); await assert.rejects(pub.readBlocksSourcePin(p.tx()), /PIN_INVALID/); assert.equal(p.counters().writeAttempts, 0);
  }
});
for (const change of [{ db: 'io_staging_finanzas' }, { db: 'railway_other' }, { actor: 'reader' }, { actor: 'postgres-other' }, { isolation: 'read committed' }, { isolation: 'repeatable read' }, { readonly: 'on' }, { identityRows: [] }, { identityRows: [{ db: 'railway', actor: 'postgres', isolation: 'serializable', readonly: 'off' }, { db: 'railway', actor: 'postgres', isolation: 'serializable', readonly: 'off' }] }]) {
  test(`applyFromTx: identidad/tx inválida ${JSON.stringify(change)} rechaza antes de writes`, async () => { const p = probe(change), v = await prepared(p); await denied(p, v, /WRITE_IDENTITY_REQUIRED/); });
}
test('applyFromTx: actor3 vivo activo SUPER_ADMIN mediante SELECT exacto; ausente u otro ID denegados', async () => {
  for (const change of [{ actorDenied: true }, { actorRows: [{ id: 4 }] }, { actorRows: [{ id: 3 }, { id: 3 }] }]) { const p = probe(change), v = await prepared(p); await denied(p, v, /SUPERADMIN_REQUIRED/); }
  const p = probe(), v = copy(await prepared(p)); v.manifest.actorId = 4; v.manifestHash = types.sourceHash(v.manifest); await denied(p, v);
});
test('CAS: id/version/manifest/payload del head distintos deniegan sin INSERT', async () => {
  for (const mutate of [(r: any) => { r.id = crypto.randomUUID(); }, (r: any) => { r.version++; }, (r: any) => { r.manifestHash = sha('f'); }, (r: any) => { r.payload.batch.id = 'changed'; }]) {
    const p = probe(), v = await prepared(p); mutate(p.data.publications[0]); await denied(p, v, /HEAD_CHANGED/);
  }
});
test('CAS source/config/snapshots: cambiar cualquiera de las 18 tablas deniega sin INSERT', async () => {
  for (const table of expectedTables) {
    const p = probe(), v = await prepared(p); p.data.sources[table].fingerprint = 'f'.repeat(32); await denied(p, v, /SOURCE_CHANGED/);
  }
  const p = probe(), v = await prepared(p); p.data.sources.facturas.rows = '999'; await denied(p, v, /SOURCE_CHANGED/);
});
test('apply: un único INSERT público, version+1, actor3; refs/fotos/config/sources intactos', async () => {
  const p = probe(), v = await prepared(p), before = copy(p.data), receipt = await p.apply(v);
  assert.equal(receipt.idempotent, false); assert.equal(receipt.publicationWrites, 1); assert.equal(receipt.version, 42);
  assert.equal(p.counters().writeAttempts, 1); assert.equal(p.data.publications.length, 2); assert.deepEqual(p.data.publications[0], before.publications[0]);
  assert.deepEqual(p.data.publications[1].payload, v.payload); assert.deepEqual(p.data.publications[1].payload.references, before.publications[0].payload.references); assert.deepEqual(p.data.publications[1].payload.snapshots, before.publications[0].payload.snapshots);
  assert.deepEqual(p.data.sources, before.sources); assert.deepEqual(p.data.untouched, before.untouched);
  assert.equal(p.statements.filter(s => s.write).length, 1); assert.equal(p.statements.filter(s => s.text.includes('row_to_json')).length, 54); // prepare 18, pre/post apply 36.
});
test('replay: mismo head/payload, cero escrituras y cero lecturas de fuente nuevas', async () => {
  const p = probe(), v = await prepared(p); await p.apply(v); const before = copy(p.data), writes = p.counters().writeAttempts, pins = p.statements.filter(s => s.text.includes('row_to_json')).length;
  const receipt = await p.apply(v); assert.equal(receipt.idempotent, true); assert.equal(receipt.publicationWrites, 0); assert.equal(p.counters().writeAttempts, writes); assert.equal(p.statements.filter(s => s.text.includes('row_to_json')).length, pins); assert.deepEqual(p.data, before);
});
test('replay: manifest idéntico con payload diferente se rechaza sin INSERT', async () => {
  const p = probe(), v = await prepared(p); await p.apply(v); p.data.publications[1].payload.batch.id = 'tampered'; await denied(p, v, /REPLAY_HASH_MISMATCH/);
});
test('postcheck/INSERT anómalo: error aborta transacción mock, sin publicación parcial', async () => {
  for (const change of [{ postHeadBad: true }, { postSourceBad: 'nominas' }, { executeRows: 0 }, { executeRows: 2 }, { executeError: true }]) {
    const p = probe(change), v = await prepared(p), before = copy(p.data); await assert.rejects(p.apply(v)); assert.deepEqual(p.data, before); assert.equal(p.counters().rollbacks, 1); assert.equal(p.counters().writeAttempts, 1);
  }
});
test('helper: fallo posterior del caller revierte el único INSERT público', async () => {
  const p = probe(), v = await prepared(p), before = copy(p.data);
  await assert.rejects(p.db.$transaction(async (tx: any) => { const r = await pub.applyBlocksPublicationFromTransaction(tx, v, v.manifestHash); assert.equal(r.publicationWrites, 1); throw Error('SYNTHETIC_OUTER_ABORT'); }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }), /SYNTHETIC_OUTER_ABORT/);
  assert.deepEqual(p.data, before); assert.equal(p.counters().rollbacks, 1);
});
test('environment exacto: DSN/host/puerto/db/user/protocolo y flags fallan cerrados', () => {
  pub.assertBlocksPublicationEnvironment(syntheticEnv);
  for (const change of [{ DATABASE_URL: '' }, { DATABASE_URL: syntheticEnv.DATABASE_URL.replace('yamanote', 'other') }, { DATABASE_URL: syntheticEnv.DATABASE_URL.replace('34880', '34881') }, { DATABASE_URL: syntheticEnv.DATABASE_URL.replace('/railway', '/other') }, { DATABASE_URL: syntheticEnv.DATABASE_URL.replace('postgres:', 'reader:') }, { DATABASE_URL: syntheticEnv.DATABASE_URL.replace('postgresql:', 'https:') }, { VERCEL_ENV: 'preview' }, { RENTABILIDAD_ENABLED: '0' }, { RENTABILIDAD_PRODUCTION_READ_ONLY: '0' }, { FINANCE_STAGING_SANDBOX: '1' }]) {
    assert.throws(() => pub.assertBlocksPublicationEnvironment({ ...syntheticEnv, ...change }), /PRODUCTION_REQUIRED/);
  }
});
test('wrapper: un bloqueo global o acciones externas abiertas impiden publicar', () => {
  for (const change of [{ FINANCE_DEPLOYMENT_READ_ONLY: '1' }, { IO_PRODUCTION_READ_ONLY: '1' }]) {
    assert.throws(() => pub.assertBlocksPublicationEnvironment({ ...syntheticEnv, ...change }), /RENTABILIDAD_READ_ONLY/);
  }
  for (const value of [undefined, '0']) assert.throws(() => pub.assertBlocksPublicationEnvironment({ ...syntheticEnv, FINANCE_EXTERNAL_ACTIONS_DISABLED: value }), /EXTERNAL_ACTIONS_MUST_REMAIN_DISABLED/);
});
test('wrapper main: environment fallido rechaza antes de importar prisma o abrir tx', async () => {
  const p = probe(), v = await prepared(p), module = publication({ ...syntheticEnv, VERCEL_ENV: 'preview' });
  await assert.rejects(module.applyBlocksPublication(v, v.manifestHash), /PRODUCTION_REQUIRED/); assert.equal(p.options.length, 0); assert.equal(p.counters().writeAttempts, 0);
});
test('wrapper main: usa sólo prisma inyectado, Serializable y timeouts explícitos; helper local no exige host', async () => {
  const p = probe(), v = await prepared(p), module = publication(copy(syntheticEnv), p.db);
  const r = await module.applyBlocksPublication(v, v.manifestHash); assert.equal(r.publicationWrites, 1);
  assert.deepEqual(p.options[0], { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 90000, maxWait: 10000 });
  const q = probe(), w = await prepared(q); assert.equal((await q.apply(w)).publicationWrites, 1); // Local rehearsal with no process.env passed to helper.
});
test('rollback: prepare/apply restaura envelope anterior exacto en version siguiente, append-only y replay cero', async () => {
  const p = probe(), v = await prepared(p), original = copy(v.previousPayload), untouched = copy(p.data.untouched); await p.apply(v);
  const current = await pub.readBlocksPublicationHead(p.tx()), pin = await pub.readBlocksSourcePin(p.tx());
  const rollback = pub.prepareBlocksRollback(v, current, pin, now); assert.equal(rollback.manifest.action, 'ROLLBACK_PUBLIC_YEAR'); assert.equal(rollback.manifest.carrierHash, null);
  assert.deepEqual(rollback.payload, original); assert.equal(types.canonicalJson(rollback.payload), types.canonicalJson(original)); assert.deepEqual(rollback.previousPayload, v.payload);
  assert.equal(rollback.manifest.expectedHead.version, 42); assert.notEqual(rollback.manifest.id, v.manifest.id);
  const r = await p.apply(rollback); assert.equal(r.version, 43); assert.equal(r.publicationWrites, 1); assert.equal(p.data.publications.length, 3);
  assert.deepEqual(p.data.publications[2].payload, original); assert.deepEqual(p.data.untouched, untouched);
  const writes = p.counters().writeAttempts; assert.equal((await p.apply(rollback)).publicationWrites, 0); assert.equal(p.counters().writeAttempts, writes);
});
test('rollback: head posterior/tampered, source cambiado y carrierHash indebido se deniegan', async () => {
  const p = probe(), v = await prepared(p); await p.apply(v); const current = await pub.readBlocksPublicationHead(p.tx()), pin = await pub.readBlocksSourcePin(p.tx());
  const changed = copy(current); changed.head.manifestHash = sha('f'); assert.throws(() => pub.prepareBlocksRollback(v, changed, pin, now), /ROLLBACK_HEAD_CHANGED/);
  const rollback = pub.prepareBlocksRollback(v, current, pin, now), invalid = copy(rollback); invalid.manifest.carrierHash = sha('a'); invalid.manifestHash = types.sourceHash(invalid.manifest); await denied(p, invalid, /ROLLBACK_INVALID/);
  p.data.sources.rentabilidad_versiones_privadas.fingerprint = 'f'.repeat(32); await denied(p, rollback, /SOURCE_CHANGED/);
});

// Confirmed gaps are closed in the implementation, not suppressed in the harness.
test('DTO: source status distinto de REAL se rechaza incluso con fingerprint correcto', () => {
  const v = copy(carrier()); v.monthly[0].products[0].sources[0].status = 'ESTIMADO'; resealCarrier(v); assert.throws(() => year.validateProductionBlocksPublicYear(v));
});
test('DTO: sourceId null, vacío o ausente se rechaza incluso con fingerprint correcto', () => {
  for (const id of [null, '', undefined]) {
    const v = copy(carrier());
    if (id === undefined) delete v.monthly[0].products[0].sources[0].sourceId;
    else v.monthly[0].products[0].sources[0].sourceId = id;
    resealCarrier(v); assert.throws(() => year.validateProductionBlocksPublicYear(v));
  }
});
test('sourcePin: count no representable exactamente se rechaza sin perder precisión', async () => {
  const p = probe({ pinBadTable: expectedTables[0], pinRows: [{ rows: '9007199254740992', fingerprint: 'a'.repeat(32) }] });
  const q = probe({ pinBadTable: expectedTables[0], pinRows: [{ rows: '9007199254740993', fingerprint: 'a'.repeat(32) }] });
  await assert.rejects(pub.readBlocksSourcePin(p.tx()), /PIN_INVALID/);
  await assert.rejects(pub.readBlocksSourcePin(q.tx()), /PIN_INVALID/);
});
