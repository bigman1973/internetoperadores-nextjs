import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { loadVM, root, principal } from './test-rentabilidad-derived-publication-jobs';
import { buildBusinessBlocks, BUSINESS_BLOCKS_ENGINE } from '../lib/rentabilidad/bloques';
import { assertBusinessBlocksSelect } from '../lib/rentabilidad/bloques-reader';
import * as fast from '../lib/rentabilidad/fast-summary';
import { sourceHash } from '../lib/rentabilidad/types';

const file = 'lib/rentabilidad/runtime-presentation-stage-producer.ts';
const absolute = path.join(root, file);
const currentSource = fs.readFileSync(absolute, 'utf8');
const serialLoop = `  for (const provider of ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE'] as const) {
    responses.push(await getReconciliation({ provider, year: '2026' }, principal.actorId));
  }`;
const concurrentLoop = `  const providers = ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE'] as const;
  for (let i = 0; i < providers.length; i += 2) {
    const settled = await Promise.allSettled(providers.slice(i, i + 2).map(provider =>
      getReconciliation({ provider, year: '2026' }, principal.actorId)));
    for (const response of settled) {
      if (response.status === 'rejected') throw response.reason;
      responses.push(response.value);
    }
  }`;
const serialSource = currentSource.replace(concurrentLoop, serialLoop);
const originalSHA = 'eee67866df24d453a371843d20cc1b46a9bb7746ba5cb185e8a81a2a19c76571';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
// Reverse only the explicit classification/documentary integration hunks for the
// byte-pinned historical oracle. The functional concurrency comparison below
// still executes the CURRENT pipeline in both serial and parallel modes.
const classifiedHunk = `  const classified = bases.map(base => {
    if (!inputs.red.length) return base;
    const native = { ...base, monthly: (base.monthly ?? []).map((m: any) => m.month === base.period ? { ...m, products: base.products } : m) };
    return projectStagingClassifications(native, effectiveRedComponentesConfig(networkReferences(inputs.red), base.period));
  });
  const income = classified.map(base => {`;
const inverseHunks: Array<[string, string]> = [
  ["import { projectStagingClassifications } from './staging-classification';\n", ''],
  ["import { projectStagingDocumentaryReports } from './staging-documentary';\n", ''],
  [classifiedHunk, '  const income = bases.map(base => {'],
  ['const own = classified.find(r => r.period === m.month);', 'const own = bases.find(r => r.period === m.month);'],
  ['  const documentary = projectStagingDocumentaryReports(income, { carrierLines: true, carrierContractMap: true });\n  const final = documentary.map(report => {', '  const final = income.map(report => {'],
  ['monthlyReports: documentary', 'monthlyReports: income'],
];
let frozenSerialSource = serialSource;
for (const [after, before] of inverseHunks) {
  assert.equal(frozenSerialSource.split(after).length - 1, 1, 'EXACT_INTENTIONAL_INTEGRATION_HUNK');
  frozenSerialSource = frozenSerialSource.replace(after, before);
}
const providers = ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE'] as const;
type Provider = typeof providers[number];
const periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const frozenAt = '2026-12-15T07:00:00.000Z';
const frozenMs = Date.parse(frozenAt);
class FrozenDate extends Date {
  constructor(value?: string | number) { super(value === undefined ? frozenMs : value); }
  static now() { return frozenMs; }
}
const json = (value: any) => JSON.parse(JSON.stringify(value));
const hash = (value: any) => sourceHash(json(value));
const turn = () => new Promise<void>(resolve => setImmediate(resolve));
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: any) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fixtures(revision: string) {
  const snapshot = { id: '00000000-0000-4000-8000-000000000001', version: 1, sourceHash: 'a'.repeat(64) };
  return periods.map(period => {
    const blocks = buildBusinessBlocks({ report: { period, mode: 'real', monthly: periods.map(month => ({ month, products: [] })) },
      incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [], purchases: [], links: [], contractsByMonth: {}, draxtonIds: [],
      source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: 0, bookDateMax: null, relationshipCount: 0 } });
    const report = { period, mode: 'real', snapshot, generatedAt: frozenAt, products: [], clients: [], monthly: [], businessBlocks: blocks };
    return { report, summary: fast.prepareFastSummary(blocks, snapshot, revision, frozenAt) };
  });
}
// loadVM remains the closed loader. The synchronous interception supplies only
// its root source, in memory; no reference file, process env or DB is written.
function loadProducer(mocks: Record<string, any>, serial: boolean) {
  if (!serial) return loadVM(file, mocks, undefined, { Date: FrozenDate });
  assert.equal(sha256(frozenSerialSource), originalSHA, 'Original HEAD97 producer remains byte-identical outside explicit integration');
  const read = fs.readFileSync;
  try {
    fs.readFileSync = ((target: any, ...args: any[]) => {
      if (String(target) === absolute) return serialSource;
      return (read as any)(target, ...args);
    }) as typeof fs.readFileSync;
    return loadVM(file, mocks, undefined, { Date: FrozenDate });
  } finally { fs.readFileSync = read; }
}
function harness(serial = false) {
  const events: string[] = [], transactions: any[] = [], guards: any[] = [], details: any[] = [];
  const responses: any[] = [], seenSources: any[] = [], sealedSources: any[] = [], nativeTransactions: any[] = [];
  const barriers = new Map<Provider, ReturnType<typeof deferred<any>>>();
  const d = { revision: '40', generation: 1, context: { income: { marker: 'context' }, declared: 'STAGING' } as any,
    activeOwner: true, failAt: '', failure: Error('EXACT_PIPELINE_FAILURE'), contextMismatch: false,
    afterChange: '' as '' | 'sourceHash' | 'head', summaryChange: '' as '' | 'length' | 'order' | 'head' | 'hash',
    baseCount: 12, inFlight: 0, maximum: 0, native: false, nativeDenied: '' as '' | Provider, nativeFail: '' as '' | Provider };
  let rows = fixtures(d.revision), snapshotCount = 0, nativeCount = 0;
  const touch = (event: string) => { events.push(event); if (d.failAt === event) throw d.failure; };
  const source = () => ({ revision: d.revision, sourceHash: hash({ generation: d.generation }), heads: rows.map(f => ({
    period: f.report.period, id: f.summary.snapshot.id, version: f.summary.snapshot.version, hash: f.summary.snapshot.sourceHash,
    detailHash: hash(f.report), summaryHash: f.summary.projectionHash,
  })) });
  const response = (provider: Provider) => ({ provider, generation: d.generation, testContextHash: d.contextMismatch && provider === 'ACENS'
    ? 'f'.repeat(64) : d.context ? hash(d.context) : undefined, lines: [], alerts: [], notes: [] });
  const writeACL = (_e: any, p: any) => {
    if (p.actorId !== 3 || p.principalId !== 3 || p.isImpersonating || p.globalReadOnly) throw Error('FORBIDDEN');
  };
  const db = { $transaction: async (callback: any, options: any) => {
    const number = ++snapshotCount, record = { number, options: json(options), readOnly: false, sql: [] as string[] };
    transactions.push(record);
    assert.deepEqual(record.options, { isolationLevel: 'RepeatableRead', timeout: 45_000, maxWait: 5_000 });
    const tx = {
      $executeRawUnsafe: async (sql: string) => {
        touch(`readonly:${number}`); assert.equal(sql, 'SET TRANSACTION READ ONLY'); record.readOnly = true; return 0;
      },
      $queryRawUnsafe: async (sql: string, ...args: any[]) => {
        assert.ok(record.readOnly); record.sql.push(sql);
        if (sql.includes('current_database()')) {
          touch(`identity:${number}`);
          assert.match(sql, /current_setting\('port'\)::int AS port LIMIT 1/);
          return [{ db: 'io_staging_finanzas', usr: 'io_staging_finanzas', ro: 'on', isolation: 'repeatable read', replication: 'origin', port: 5432 }];
        }
        if (sql.includes('usuarios_admin')) { touch(`owner:${number}`); assert.match(sql, /id=3 AND activo=true/); return d.activeOwner ? [{ id: 3 }] : []; }
        if (sql.includes('to_regclass')) { touch(`installed:${number}`); return [{ installed: true }]; }
        if (sql === 'SELECT fixture_source LIMIT 1') {
          touch(`source:${number}`); const value = source();
          if (number % 2 === 0 && d.afterChange === 'sourceHash') value.sourceHash = 'e'.repeat(64);
          if (number % 2 === 0 && d.afterChange === 'head') value.heads[0].detailHash = 'e'.repeat(64);
          seenSources.push(json(value)); return [{ value }];
        }
        if (sql === 'SELECT fixture_context LIMIT 1') { touch('context'); assert.deepEqual(args, ['2026']); return [{ value: json(d.context) }]; }
        if (sql === 'SELECT fixture_annual LIMIT 1') { touch('annual'); assert.deepEqual(args, ['2026-11', '2026-12-15']); return [{ value: { marker: 'annual' } }]; }
        if (sql === 'SELECT fixture_red LIMIT 1') { touch('red'); return []; }
        assert.match(sql, /^SELECT period,payload,projection_hash AS hash FROM public\.rentabilidad_public_month_summaries/);
        assert.match(sql, /ORDER BY period LIMIT 12$/);
        assert.deepEqual(args, [fast.FAST_SCOPE, d.revision, BUSINESS_BLOCKS_ENGINE, fast.FAST_SUMMARY_SCHEMA]); touch('summaries');
        const stored = rows.map(f => ({ period: f.summary.period, payload: json(f.summary), hash: f.summary.projectionHash }));
        if (d.summaryChange === 'length') stored.pop();
        if (d.summaryChange === 'order') stored.reverse();
        if (d.summaryChange === 'head') stored[0].hash = 'e'.repeat(64);
        if (d.summaryChange === 'hash') stored[0].payload.preparedAt = '2026-12-14T07:00:00.000Z';
        return stored;
      },
    };
    return callback(tx);
  } };
  const jobs = loadVM('lib/rentabilidad/derived-publication-jobs.ts', {
    '../prisma': { prisma: db }, './fast-summary': fast,
    './detail-cache-store': { detailCacheEnvironment: () => 'STAGING', assertDetailCacheWrite: writeACL },
  });
  const nativeService = loadVM('lib/rentabilidad/reconciliation-store.ts', {
    '@prisma/client': { Prisma: { sql: (strings: any) => strings.join(''), TransactionIsolationLevel: { RepeatableRead: 'RepeatableRead' } } },
    '../prisma': { prisma: { $transaction: async (callback: any, options: any) => {
      const provider = providers[nativeCount++ % 4], record = { provider, options: json(options), readOnly: false, sql: [] as string[] };
      nativeTransactions.push(record);
      assert.deepEqual(record.options, { isolationLevel: 'RepeatableRead', timeout: 60_000, maxWait: 15_000 });
      const tx = {
        $executeRaw: async (sql: string) => { assert.equal(sql, 'SET TRANSACTION READ ONLY'); record.readOnly = true; return 0; },
        $queryRawUnsafe: async (sql: string, ...args: any[]) => {
          assert.ok(record.readOnly); record.sql.push(sql);
          if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readOnly: 'on' }];
          if (sql.includes('usuarios_admin')) { assert.deepEqual(args, [3]); return d.nativeDenied === provider ? [] : [{ id: 3 }]; }
          assert.ok(record.sql.some(s => s.includes('usuarios_admin')), 'native ACL precedes ledger/source reads');
          if (sql.includes('to_regclass') && sql.includes('reconciliation_events')) return [{ available: true }];
          if (sql.includes('FROM public.rentabilidad_reconciliation_events')) { assert.deepEqual(args, [provider]); return []; }
          if (sql.includes('to_regclass') && sql.includes('publication_jobs')) return [{ derived_installed: false }];
          if (sql.includes('FROM facturas_recibidas') && d.nativeFail === provider) throw d.failure;
          assert.match(sql, /\bSELECT\b/); assert.match(sql, /\bLIMIT\s+\d+/);
          assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\b|;/);
          return [];
        },
      };
      return callback(tx);
    } } },
    './store': { assertRentabilidadConfiguration: () => {} },
    './reconciliation': { reconciliationMonths: () => periods, reconciliationProvider: () => null,
      reconciliationContractCandidates: () => [], buildReconciliationResponse: (query: any) => ({ ...response(query.provider), testContextHash: undefined }),
      reconciliationLatest: () => undefined },
    './reconciliation-zoom': { placeReconciliationZoom: (lines: any) => lines },
    './meeting-reader': { readZoomInvoiceMonthCosts: async () => {} }, './reconciliation-destinations': {},
    './pr25-panel-context': { readPr25PanelContext: async () => json(d.context), mergePr25PanelLines: (lines: any) => lines },
  }, undefined, { Date: FrozenDate });
  const mocks = {
    './bloques-reader': { assertBusinessBlocksSelect }, './bloques': { BUSINESS_BLOCKS_ENGINE }, './fast-summary': fast,
    './derived-publication-jobs': { ...jobs,
      derivedDatabase: async (p: any) => { touch('database'); return jobs.derivedDatabase(p); },
      assertDerivedTransaction: async (tx: any, p: any, ro: boolean) => {
        const number = transactions.length; touch(`guard:${number}`); assert.equal(p, principal); assert.equal(ro, true);
        guards.push({ tx, principal: p, ro }); return jobs.assertDerivedTransaction(tx, p, ro);
      } },
    './runtime-presentation-store': { readRuntimeSource: async (q: any) => (await q('SELECT fixture_source LIMIT 1'))[0].value },
    './pr25-panel-context': { readPr25PanelContext: async (q: any, year: string) => (await q('SELECT fixture_context LIMIT 1', [year]))[0].value },
    './annual-services-store': { readAnnualServiceSource: async (q: any, month: string, date: string) => (await q('SELECT fixture_annual LIMIT 1', [month, date]))[0].value },
    './red-componentes-store': { readRedComponentesVersions: (q: any) => q('SELECT fixture_red LIMIT 1'), networkReferences: () => [] },
    './red-componentes': {}, './red-cost-presentation': {},
    './detail-cache-store': { readPublishedDetailReports: async (requested: any, revision: string) => {
      touch('details'); assert.deepEqual(Array.from(requested), periods); assert.equal(revision, d.revision);
      details.push({ periods: Array.from(requested), revision }); return rows.slice(0, d.baseCount).map(f => json(f.report));
    } },
    './reconciliation-store': { getReconciliation: async (query: any, actor: number) => {
      const provider: Provider = query.provider; assert.deepEqual(json(query), { provider, year: '2026' }); assert.equal(actor, principal.actorId);
      touch(`start:${provider}`); d.inFlight++; d.maximum = Math.max(d.maximum, d.inFlight);
      try {
        const result = d.native ? await nativeService.getReconciliation(query, actor)
          : barriers.has(provider) ? await barriers.get(provider)!.promise : await Promise.resolve(response(provider));
        responses.push(result); return result;
      } finally { d.inFlight--; touch(`settled:${provider}`); }
    } },
    './reconciliation-report': {
      projectReconciliationReport: (report: any, inputs: any[]) => { touch('project:reconciliation');
        assert.equal(d.inFlight, 0); assert.deepEqual(Array.from(inputs, r => r.provider), Array.from(providers));
        return { ...report, responseOrder: Array.from(inputs, r => ({ provider: r.provider, generation: r.generation })) }; },
      projectReconciliationFastSummary: (summary: any, base: any, next: any) => {
        touch('project:fast'); const through = Object.hasOwn(summary.ytd, 'closedThrough') ? summary.ytd.closedThrough : summary.period;
        assert.equal(base.period, through); assert.equal(next.period, through); return summary;
      },
    },
    './billed-income-projection': { projectBilledIncomeReport: (report: any, income: any) => {
      touch('project:billed'); assert.deepEqual(json(income), d.context?.income ?? null); return { ...report, billed: income };
    } },
    './staging-documentary': { projectStagingDocumentaryReports: (reports: any[], options: { carrierLines: true; carrierContractMap: true }) => {
      assert.deepEqual(json(options), { carrierLines: true, carrierContractMap: true });
      touch('project:documentary'); assert.equal(reports.length, 12); return reports;
    } },
    './annual-services': { buildAnnualServices: (annual: any) => { touch('project:annual-build');
      return { selectedMonth: annual.selectedMonth, controls: { sourceHash: hash(annual) }, notes: ['original'] }; },
      readAnnualServiceReport: (report: any, annual: any) => { touch('project:annual-read'); return { ...report, annual }; } },
    './annual-services-projection': { projectAnnualServicesReport: (report: any, _annual: any, options: any) => {
      touch('project:annual'); assert.equal(options.environment, 'STAGING'); assert.equal(options.monthlyReports.length, 12);
      return { ...report, controls: { annualServicesFinancial: { version: 'PR25_DACAST_FINANCIAL_V1' } } };
    } },
    './runtime-presentation': { sealRuntimePresentation: (report: any, summary: any, original: any) => {
      touch('seal'); sealedSources.push(original);
      const body = { period: report.period, revision: original.revision, sourceHash: original.sourceHash, report, summary, preparedAt: new FrozenDate().toISOString() };
      return { ...body, hash: hash(body) };
    } },
  };
  const producer = loadProducer(mocks, serial);
  return { d, events, transactions, guards, details, responses, seenSources, sealedSources, nativeTransactions,
    run: (p: any = principal) => producer.prepareStageRuntimePresentations(p), response,
    hold: () => { for (const provider of providers) barriers.set(provider, deferred<any>()); },
    resolve: (provider: Provider) => barriers.get(provider)!.resolve(response(provider)),
    reject: (provider: Provider, error: any) => barriers.get(provider)!.reject(error),
    next: () => { d.generation++; d.revision = '41'; rows = fixtures(d.revision); },
  };
}
const starts = (h: ReturnType<typeof harness>) => h.events.filter(e => e.startsWith('start:'));

test('outside explicit integrations only reconciliation concurrency differs from HEAD97; original fences and budgets remain', () => {
  assert.notEqual(serialSource, currentSource); assert.equal(sha256(frozenSerialSource), originalSHA);
  assert.match(currentSource, /Promise\.allSettled/);
  const worker = fs.readFileSync(path.join(root, 'lib/rentabilidad/derived-publication-worker.ts'), 'utf8');
  assert.match(worker, /BUDGET_MS = 215_000/); assert.match(worker, /PUBLICATION_MARGIN_MS = 5_000/);
  assert.match(worker, /RUNTIME: 60_000 \+ 15_000/);
  assert.match(worker, /preparationBudget = BUDGET_MS - publicationReserve - PUBLICATION_MARGIN_MS/);
  assert.equal(215_000 - (60_000 + 15_000) - 5_000, 135_000);
  const jobs = fs.readFileSync(path.join(root, 'lib/rentabilidad/derived-publication-jobs.ts'), 'utf8');
  assert.match(jobs, /DERIVED_LEASE_SECONDS = 245/);
});

test('real preparation holds at most two reads; waits whole batches and preserves provider/result order', async () => {
  const h = harness(); h.hold(); const pending = h.run(); await turn();
  assert.deepEqual(starts(h), ['start:ZOOM', 'start:CLOUD_101']); assert.equal(h.d.inFlight, 2);
  h.resolve('CLOUD_101'); await turn(); assert.equal(h.d.inFlight, 1); assert.equal(starts(h).length, 2);
  h.resolve('ZOOM'); await turn(); assert.deepEqual(starts(h), providers.map(p => `start:${p}`)); assert.equal(h.d.inFlight, 2);
  h.resolve('GOOGLE_WORKSPACE'); await turn(); assert.equal(h.d.inFlight, 1); assert.ok(!h.events.includes('project:reconciliation'));
  h.resolve('ACENS'); const result = await pending;
  assert.equal(h.d.maximum, 2); assert.equal(h.d.inFlight, 0); assert.deepEqual(Array.from(result, (r: any) => r.period), periods);
  for (const row of result) assert.deepEqual(json(row.report.responseOrder).map((r: any) => r.provider), Array.from(providers));
  assert.equal(h.transactions.length, 2); assert.equal(h.guards.length, 2); assert.notEqual(h.guards[0].tx, h.guards[1].tx);
  assert.deepEqual(h.details, [{ periods, revision: '40' }]); assert.equal(h.seenSources.length, 2);
  assert.deepEqual(h.seenSources[0], h.seenSources[1]);
  assert.ok(h.sealedSources.every(s => hash(s) === hash(h.seenSources[0])));
  assert.ok(h.events.indexOf('source:1') < h.events.indexOf('details'));
  assert.ok(h.events.indexOf('details') < h.events.indexOf('start:ZOOM'));
  assert.ok(h.events.lastIndexOf('seal') < h.events.indexOf('source:2'));
});

test('synthetic frozen-clock JSON and hashes equal byte-pinned HEAD97 SERIAL under the same doubles', async () => {
  for (const withContext of [true, false]) {
    const parallel = harness(), serial = harness(true);
    if (!withContext) { parallel.d.context = null; serial.d.context = null; }
    const actual = await parallel.run(), reference = await serial.run();
    assert.equal(JSON.stringify(actual), JSON.stringify(reference)); assert.equal(hash(actual), hash(reference));
    assert.deepEqual(Array.from(actual, (r: any) => r.hash), Array.from(reference, (r: any) => r.hash));
    assert.deepEqual(parallel.seenSources, serial.seenSources);
    assert.equal(parallel.d.maximum, 2); assert.equal(serial.d.maximum, 1);
  }
});

test('ordered rejection waits every read in the failing batch and starts no later batch or pipeline', async () => {
  for (const failures of [[0, 1], [1], [2, 3], [3]]) {
    const h = harness(); h.hold(); let finished = false;
    const observed = h.run().then(() => { finished = true; return null; }, (error: any) => { finished = true; return error; });
    await turn(); const offset = failures[0] >= 2 ? 2 : 0;
    if (offset) { h.resolve('CLOUD_101'); h.resolve('ZOOM'); await turn(); }
    const left = providers[offset], right = providers[offset + 1];
    const leftError = Error(`${left}_ORIGINAL_ERROR`), rightError = Error(`${right}_ORIGINAL_ERROR`);
    h.reject(right, rightError); await turn();
    assert.equal(finished, false); assert.equal(h.d.inFlight, 1); assert.equal(starts(h).length, offset + 2);
    if (failures.includes(offset)) h.reject(left, leftError); else h.resolve(left);
    assert.equal(await observed, failures.includes(offset) ? leftError : rightError);
    assert.equal(h.d.inFlight, 0); assert.equal(h.d.maximum, 2); assert.equal(starts(h).length, offset + 2);
    assert.equal(h.transactions.length, 1); assert.ok(!h.events.includes('project:reconciliation')); assert.ok(!h.events.includes('source:2'));
  }
  const h = harness(); h.hold(); let finished = false; const original = Error('ZOOM_FAILS_FIRST');
  const observed = h.run().catch((e: any) => { finished = true; return e; }); await turn();
  h.reject('ZOOM', original); await turn(); assert.equal(finished, false); assert.equal(h.d.inFlight, 1);
  h.resolve('CLOUD_101'); assert.equal(await observed, original); assert.equal(starts(h).length, 2);
});

test('original contextHash mismatch rejects after all four reads, before projectors and final snapshot', async () => {
  const h = harness(); h.d.contextMismatch = true;
  await assert.rejects(h.run(), /^Error: RUNTIME_PRESENTATION_SOURCE_CHANGED$/);
  assert.equal(starts(h).length, 4); assert.equal(h.d.inFlight, 0); assert.equal(h.transactions.length, 1);
  assert.ok(!h.events.includes('project:reconciliation')); assert.ok(!h.events.includes('source:2'));
});

test('final before/after fence rejects source hash and same-hash head changes without mutating the pinned source', async () => {
  for (const change of ['sourceHash', 'head'] as const) {
    const h = harness(); h.d.afterChange = change;
    await assert.rejects(h.run(), /^Error: RUNTIME_PRESENTATION_SOURCE_CHANGED$/);
    assert.equal(h.transactions.length, 2); assert.equal(h.sealedSources.length, 12);
    assert.notEqual(hash(h.seenSources[0]), hash(h.seenSources[1]));
    assert.ok(h.sealedSources.every(s => hash(s) === hash(h.seenSources[0])));
    if (change === 'head') assert.equal(h.seenSources[0].sourceHash, h.seenSources[1].sourceHash);
  }
});

test('successive invocations on the same module reread sources, twelve reports/revision and all responses without cache', async () => {
  const h = harness(), first = await h.run(); h.next(); const second = await h.run();
  assert.equal(h.transactions.length, 4); assert.equal(h.guards.length, 4); assert.equal(h.seenSources.length, 4);
  assert.deepEqual(h.details, [{ periods, revision: '40' }, { periods, revision: '41' }]);
  assert.deepEqual(starts(h), [...providers, ...providers].map(p => `start:${p}`)); assert.equal(h.responses.length, 8);
  assert.ok(h.responses.slice(0, 4).every(r => r.generation === 1)); assert.ok(h.responses.slice(4).every(r => r.generation === 2));
  assert.ok(second.every((r: any) => r.revision === '41')); assert.notEqual(hash(first), hash(second));
  assert.notEqual(hash(h.seenSources[0]), hash(h.seenSources[2]));
});

test('pipeline errors preserve their original object and stop all subsequent stages and reads', async () => {
  for (const event of ['database', 'readonly:1', 'guard:1', 'identity:1', 'owner:1', 'installed:1', 'source:1',
    'context', 'annual', 'red', 'summaries', 'details', 'project:reconciliation', 'project:billed', 'project:annual-build',
    'project:documentary', 'project:annual', 'project:annual-read', 'project:fast', 'seal', 'readonly:2', 'guard:2', 'identity:2', 'owner:2', 'installed:2', 'source:2']) {
    const h = harness(); h.d.failAt = event;
    await assert.rejects(h.run(), (error: any) => error === h.d.failure, event);
    assert.equal(h.events.at(-1), event, `no reads/stages after ${event}`); assert.equal(h.d.inFlight, 0);
  }
});

test('live derived ACL and original summary/head/coverage errors fail closed before later reads', async () => {
  const owner = harness(); owner.d.activeOwner = false;
  await assert.rejects(owner.run(), /^Error: DERIVED_OWNER_REQUIRED$/); assert.equal(owner.events.at(-1), 'owner:1');
  for (const patch of [{ globalReadOnly: true }, { actorId: 4 }, { principalId: 4 }, { isImpersonating: true }]) {
    const h = harness(); await assert.rejects(h.run({ ...principal, ...patch }), (error: any) =>
      'globalReadOnly' in patch ? error.message === 'FORBIDDEN' : error.name === 'ZodError' && error.issues.some((issue: any) =>
        issue.code === 'invalid_literal' && issue.expected === ('isImpersonating' in patch ? false : 3)
        && issue.path[0] === Object.keys(patch)[0]));
    assert.deepEqual(h.events, ['database']); assert.equal(h.transactions.length, 0);
  }
  for (const change of ['length', 'order', 'head', 'hash'] as const) {
    const h = harness(); h.d.summaryChange = change;
    await assert.rejects(h.run(), new RegExp(`^Error: ${change === 'hash' ? 'FAST_SUMMARY_HASH_MISMATCH' : 'RUNTIME_PRESENTATION_SOURCE_CHANGED'}$`));
    assert.equal(h.events.at(-1), 'summaries'); assert.equal(h.details.length, 0); assert.equal(starts(h).length, 0);
  }
  const coverage = harness(); coverage.d.baseCount = 11;
  await assert.rejects(coverage.run(), /^Error: RUNTIME_PRESENTATION_COVERAGE_REQUIRED$/);
  assert.equal(starts(coverage).length, 4); assert.equal(coverage.transactions.length, 1); assert.ok(!coverage.events.includes('project:reconciliation'));
});

test('all four native getReconciliation retain their own RR/RO transactions, exact options, ACL and SQL', async () => {
  const h = harness(); h.d.native = true; const result = await h.run();
  assert.equal(result.length, 12); assert.equal(h.nativeTransactions.length, 4); assert.equal(h.transactions.length, 2);
  assert.deepEqual(h.nativeTransactions.map(t => t.provider), Array.from(providers));
  for (const transaction of h.nativeTransactions) {
    assert.equal(transaction.readOnly, true);
    assert.match(transaction.sql[0], /current_database\(\)/); assert.match(transaction.sql[1], /usuarios_admin/);
    assert.ok(transaction.sql.some((s: string) => s.includes('FROM public.rentabilidad_reconciliation_events')));
    assert.ok(transaction.sql.some((s: string) => s.includes('FROM facturas_recibidas')));
  }
});

test('native reconciliation ACL and source SQL errors propagate unchanged; no failing-provider reads or batch2 afterward', async () => {
  const acl = harness(); acl.d.native = true; acl.d.nativeDenied = 'ZOOM';
  await assert.rejects(acl.run(), (error: any) => error.code === 'RENTABILIDAD_SUPERADMIN_REQUIRED');
  assert.deepEqual(starts(acl), ['start:ZOOM', 'start:CLOUD_101']); assert.equal(acl.d.inFlight, 0);
  assert.equal(acl.nativeTransactions[0].sql.length, 2); assert.equal(acl.transactions.length, 1); assert.ok(!acl.events.includes('project:reconciliation'));
  const sql = harness(); sql.d.native = true; sql.d.nativeFail = 'ZOOM';
  await assert.rejects(sql.run(), (error: any) => error === sql.d.failure);
  assert.deepEqual(starts(sql), ['start:ZOOM', 'start:CLOUD_101']); assert.equal(sql.d.inFlight, 0);
  assert.match(sql.nativeTransactions[0].sql.at(-1), /FROM facturas_recibidas/);
  assert.equal(sql.transactions.length, 1); assert.ok(!sql.events.includes('project:reconciliation'));
});
