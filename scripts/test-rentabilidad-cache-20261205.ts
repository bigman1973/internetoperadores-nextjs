import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildBusinessBlocks } from '../lib/rentabilidad/bloques';
import { sourceHash } from '../lib/rentabilidad/types';
import { createPublicSummaryReader, sealPublicSummary, projectPublicSummary, validateSummaryEnvelope, validatePublicSummary, PUBLIC_SUMMARY_SCHEMA,
  SUMMARY_NUMERIC_FIELDS, SUMMARY_BOOLEAN_FIELDS, SUMMARY_RECONCILIATION_NUMBERS,
  type SummaryScope, type SummaryHead, type SummaryEnvelope, type SummaryReadTransaction } from '../lib/rentabilidad/public-summary-cache';

const scope: SummaryScope = { environment: 'STAGING', tenantHash: 'a'.repeat(64), audienceHash: 'b'.repeat(64) };
function blocks(period = '2026-11') {
  return buildBusinessBlocks({ report: { period, mode: 'real', monthly: Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, products: [] })) },
    incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [{ id: 'factura:synthetic', nativeId: 1, issuedId: null, number: 'PRIVATE-INVOICE-NUMBER', series: 'INST', date: '2026-11-01', clientName: 'PRIVATE-CLIENT-NAME', base: '-4170.00', idCliente: 1969, total: '-5045.70' }],
    purchases: [], links: [], contractsByMonth: {}, draxtonIds: [],
    source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: 1, bookDateMax: '2026-11-01', relationshipCount: 0 } });
}
function head(dto = blocks()): SummaryHead {
  return { publicationId: '00000000-0000-4000-8000-000000000001', publicationVersion: 1, manifestHash: 'c'.repeat(64), publicationPayloadHash: 'd'.repeat(64),
    sourcePin: 'e'.repeat(64), sourceRevision: '1', reportHash: 'f'.repeat(64), projectionHash: sourceHash(projectPublicSummary(dto)), engine: dto.engine, period: dto.period, mode: 'real', schema: PUBLIC_SUMMARY_SCHEMA, validity: 'TRANSACTIONAL_REVISION_V1' };
}
function compareMetrics(a: any, b: any) {
  for (const key of ['id', 'status', 'costStatus', ...SUMMARY_NUMERIC_FIELDS, ...SUMMARY_BOOLEAN_FIELDS]) if (Object.hasOwn(a, key) && a[key] !== undefined) assert.deepEqual(b[key], a[key], key);
  for (let i = 0; i < (a.installationSubgroups ?? []).length; i++) compareMetrics(a.installationSubgroups[i], b.installationSubgroups[i]);
}
function fixture() {
  let current: SummaryHead | null = head(), row: SummaryEnvelope | null = sealPublicSummary(scope, current, blocks()), activeScope = scope;
  let projectionReads = 0, authorizations = 0, fail = false;
  let gate: Promise<void> = Promise.resolve();
  const deps = { authorize: async () => { authorizations++; if (fail) throw Error('ACL_DENIED'); return activeScope; },
    readOnlySnapshot: async <T>(_scope: SummaryScope, op: (tx: SummaryReadTransaction) => Promise<T>) => {
      const snapshotHead = current;
      return op({ identity: async () => ({ database: 'io_staging_finanzas', user: 'io_staging_finanzas', readOnly: 'on', isolation: 'repeatable read' }), head: async () => snapshotHead,
        projection: async () => { projectionReads++; await gate; return row; } });
    } };
  return { deps, reader: createPublicSummaryReader(deps), reads: () => projectionReads, auths: () => authorizations,
    setHead: (v: SummaryHead | null) => current = v, setRow: (v: any) => row = v, setScope: (v: SummaryScope) => activeScope = v,
    deny: () => fail = true, delay: (v: Promise<void>) => gate = v };
}

test('allowlist preserves every numeric/status field, negatives/nulls, monthly/YTD/subgroups; no monetary math', () => {
  const original = blocks(), dto = projectPublicSummary(original);
  for (const [a, b] of [...original.months.map((p, i) => [p, dto.months[i]]), [original.selected, dto.selected], [original.ytd, dto.ytd]] as any[]) {
    for (let i = 0; i < 5; i++) compareMetrics(a.blocks[i], b.blocks[i]);
    compareMetrics(a.total, b.total); compareMetrics(a.unclassified, b.unclassified); compareMetrics(a.bridge, b.bridge);
    for (const k of SUMMARY_RECONCILIATION_NUMBERS) if (Object.hasOwn(a.reconciliation, k)) assert.deepEqual(b.reconciliation[k], a.reconciliation[k]);
  }
  assert.equal(dto.selected.blocks[4].income, -4170);
  assert.equal(dto.selected.blocks[4].cost, -3836.4);
});

test('no free text, documents, clients, source graphs, payroll, secrets or surprise nested objects survive projection', () => {
  const original: any = blocks(); original.password = 'PRIVATE-SECRET'; original.nominas = [{ salary: 100 }];
  original.months[0].total.notes.push('PRIVATE-SALARY'); original.months[0].total.employeeId = 18;
  original.months[0].total.label = 'PRIVATE-LABEL'; original.months[0].total.installationMaterial = { secret: 'PRIVATE-MATERIAL' };
  const text = JSON.stringify(projectPublicSummary(original));
  assert.ok(!/PRIVATE|clientName|employeeId|documents|nominas|password|notes|label|sourceHref|installationMaterial/.test(text));
  const dto: any = projectPublicSummary(original); dto.selected.total.salary = 10;
  assert.throws(() => validatePublicSummary(dto));
});

test('cold instance uses durable projection once; warm still checks auth/head; returned values isolated', async () => {
  const f = fixture(), a: any = await f.reader('2026-11'); a.selected.total.income = 999;
  const b: any = await f.reader('2026-11'); assert.notEqual(b.selected.total.income, 999); assert.equal(f.reads(), 1); assert.equal(f.auths(), 2);
  const freshInstance = createPublicSummaryReader(f.deps); assert.deepEqual(await freshInstance('2026-11'), b); assert.equal(f.reads(), 2);
  f.deny(); await assert.rejects(() => f.reader('2026-11'), /ACL_DENIED/);
});

test('every dependency, engine/schema/report hash/publication/ACL scope invalidates; missing/dirty no stale result', async () => {
  const f = fixture(), h = head(); await f.reader('2026-11');
  for (const patch of [{ sourceRevision: '2' }, { sourcePin: '1'.repeat(64) }, { publicationVersion: 2 }, { manifestHash: '2'.repeat(64) }, { publicationPayloadHash: '3'.repeat(64) }, { reportHash: '4'.repeat(64) }]) {
    const next = { ...h, ...patch }; f.setHead(next); f.setRow(sealPublicSummary(scope, next, blocks())); assert.ok(await f.reader('2026-11'));
  }
  assert.equal(f.reads(), 7); f.setHead(null); assert.equal(await f.reader('2026-11'), null);
  f.setHead({ ...h, sourceRevision: '3' }); f.setRow(null); assert.equal(await f.reader('2026-11'), null);
  const other = { ...scope, audienceHash: '9'.repeat(64) }; f.setScope(other); f.setHead(h); f.setRow(sealPublicSummary(other, h, blocks())); assert.ok(await f.reader('2026-11')); assert.equal(f.reads(), 9);
});

test('wrong scope/head/hash and tampering fail closed; no cross-environment or month fallback', async () => {
  const h = head(), original = sealPublicSummary(scope, h, blocks());
  for (const patch of [{ dtoHash: '0'.repeat(64) }, { head: { ...h, projectionHash: '5'.repeat(64) } }, { scope: { ...scope, tenantHash: '0'.repeat(64) } }, { head: { ...h, sourcePin: '0'.repeat(64) } }, { dto: { ...original.dto, documents: [] } }]) assert.throws(() => validateSummaryEnvelope({ ...original, ...patch }, scope, h));
  const f = fixture(); f.setScope({ ...scope, environment: 'PRODUCTION' }); await assert.rejects(() => f.reader('2026-11'), /IDENTITY_REQUIRED/); assert.equal(f.reads(), 0);
  await assert.rejects(() => fixture().reader('2026-10'), /HEAD_MISMATCH/);
});

test('concurrent same head reads deduplicate; all callers authorized; failed load may retry', async () => {
  const f = fixture(); let release!: () => void; f.delay(new Promise<void>(r => release = r));
  const reads = Array.from({ length: 16 }, () => f.reader('2026-11')); await new Promise(r => setImmediate(r));
  assert.equal(f.reads(), 1); assert.equal(f.auths(), 16); release(); const values = await Promise.all(reads); values.forEach(v => assert.deepEqual(v, values[0]));
  const failed = fixture(); failed.setRow({}); await assert.rejects(() => failed.reader('2026-11')); failed.setRow(sealPublicSummary(scope, head(), blocks())); assert.ok(await failed.reader('2026-11'));
});

test('publication changes during old load cannot contaminate new key or roll back visible head', async () => {
  const f = fixture(), h = head(); let release!: () => void; f.delay(new Promise<void>(r => release = r));
  const oldRead = f.reader('2026-11'); await new Promise(r => setImmediate(r));
  const next = { ...h, publicationVersion: 2, sourceRevision: '2' }; f.setHead(next); f.setRow(sealPublicSummary(scope, next, blocks())); f.delay(Promise.resolve());
  await f.reader('2026-11'); release(); await assert.rejects(() => oldRead, /SEAL_MISMATCH/);
  assert.ok(await f.reader('2026-11')); assert.equal(f.reads(), 2);
});

test('optional private real aggregate corpus: exact full selected/YTD/monthly numeric equality', { skip: !process.env.RENTABILIDAD_PERF_CORPUS }, () => {
  const original = JSON.parse(readFileSync(process.env.RENTABILIDAD_PERF_CORPUS!, 'utf8')), dto = projectPublicSummary(original);
  for (const [a, b] of [...original.months.map((p: any, i: number) => [p, dto.months[i]]), [original.selected, dto.selected], [original.ytd, dto.ytd]]) {
    a.blocks.forEach((m: any, i: number) => compareMetrics(m, b.blocks[i])); compareMetrics(a.total, b.total); compareMetrics(a.unclassified, b.unclassified); compareMetrics(a.bridge, b.bridge);
  }
  assert.equal(sourceHash(dto), sourceHash(JSON.parse(JSON.stringify(dto))));
});

// Production corpus paths are opt-in and never committed; tests persist no business data.
test('accepted Production corpus Jan/Aug/Oct/Nov/Dec: same annual matrix selected metrics', { skip: !process.env.RENTABILIDAD_PERF_CORPUS || !process.env.RENTABILIDAD_ACCEPTED_CORPUS }, () => {
  const original = JSON.parse(readFileSync(process.env.RENTABILIDAD_PERF_CORPUS!, 'utf8')), dto = projectPublicSummary(original);
  const accepted = JSON.parse(readFileSync(process.env.RENTABILIDAD_ACCEPTED_CORPUS!, 'utf8')); assert.equal(accepted.verified, true);
  for (const report of accepted.reports) {
    const actual = dto.months.find(m => m.month === report.month)!; assert.ok(actual);
    report.selected.blocks.forEach((m: any, i: number) => compareMetrics(m, actual.blocks[i])); compareMetrics(report.selected.total, actual.total);
    assert.equal(actual.unclassified.income, report.selected.unclassifiedIncome); assert.equal(actual.bridge?.income, report.selected.bridgeIncome);
  }
});

test('native keyset: exact full row equality vs complete OFFSET census; SQL predicates preserved', async () => {
  const { readNativeSalesCursorPages } = await import('../lib/rentabilidad/native-sales-cursor');
  const source = Array.from({ length: 1201 }, (_, i) => ({ native_id: i * 2 + 1, base: String(-i), identity_conflict: i % 7 === 0, arbitrary: { n: i } }));
  const base = 'SELECT f.id AS native_id,f.base FROM facturas f WHERE f.fecha >= $1::date AND f.fecha < $2::date ORDER BY f.id';
  let queries = 0;
  const actual = await readNativeSalesCursorPages(async (sql, args) => {
    queries++; assert.equal(sql, queries === 1 ? base + ' LIMIT 500' : base.replace(' ORDER BY f.id', ' AND f.id > $3::integer ORDER BY f.id LIMIT 500'));
    assert.deepEqual(args.slice(0, 2), ['2026-01-01', '2027-01-01']); return source.filter(r => args.length === 2 || r.native_id > Number(args[2])).slice(0, 500);
  }, base, ['2026-01-01', '2027-01-01'], sql => assert.ok(/LIMIT 500$/.test(sql)));
  assert.deepEqual(actual, source); assert.equal(queries, 3);
  for (const bad of [[{ native_id: -2147483649 }], [{ native_id: 2 }, { native_id: 1 }], [{ native_id: 1 }, { native_id: 1 }]]) await assert.rejects(() => readNativeSalesCursorPages(async () => bad, base, ['2026-01-01', '2027-01-01'], () => {}), /IDENTITY_INVALID/);
  await assert.rejects(() => readNativeSalesCursorPages(async () => source, base, ['2026-01-01', '2027-01-01'], () => {}), /CENSUS_INCOMPLETE/);
  await assert.rejects(() => readNativeSalesCursorPages(async () => [], base + ' LIMIT 1', ['2026-01-01', '2027-01-01'], () => {}), /QUERY_INVALID/);
});
