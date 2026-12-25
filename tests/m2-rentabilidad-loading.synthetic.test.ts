import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { businessBlocksStageConfigured, assertBusinessBlocksSelect } from '../lib/rentabilidad/bloques-guards';

// Frozen original declarations from staging dc3c8e17; not an updated baseline.
const originalGuards = `export function businessBlocksStageConfigured(env: Record<string, string | undefined> = process.env): boolean {
  if (env.FINANCE_STAGING_SANDBOX !== '1' || env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.IO_PRODUCTION_READ_ONLY === '1') return false;
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    return ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === 'yamanote.proxy.rlwy.net' && url.port === '34880'
      && url.pathname === '/io_staging_finanzas' && decodeURIComponent(url.username) === 'io_staging_finanzas';
  } catch { return false; }
}
export function assertBusinessBlocksSelect(sql: string): void {
  if (!/^SELECT\\b/i.test(sql.trim()) || !/\\bLIMIT\\s+\\d+/i.test(sql) || /;|\\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY|CALL)\\b/i.test(sql) || /SELECT\\s+\\*/i.test(sql)) throw Error('BUSINESS_BLOCKS_SELECT_ONLY');
}`;
const source = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');
const ast = (file: string) => ts.createSourceFile(file, source(file), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const deferredImports = ['fast-summary-store', 'detail-cache-live', 'reconciliation-report', 'red-cost-presentation-reader', 'annual-services-store'];
class NavigationError extends Error { constructor() { super('NOT_FOUND'); } }
class ReportError extends Error { constructor(public code: string, public status: number) { super(code); } }
function deferred<T>() { let resolve!: (v: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
function harness() {
  const calls: string[] = [], imports: string[] = [];
  const summary = { period: '2026-11', selected: { total: { income: -5, cost: null } } };
  const status = { pending: true, servedRevision: '69', currentRevision: '109' };
  const costReview = { status: 'PROPUESTA_NO_APLICADA' };
  const state = { denied: false, durableHit: true, fastHit: true, cachedHit: true, environment: 'STAGING' as string | null,
    fail: '', userId: 3, globalReadOnly: false, gate: undefined as Promise<unknown> | undefined,
    summary: summary as object, report: { productCatalog: null, syncStatus: null, runs: [], amount: -5 } as Record<string, any> };
  const step = (name: string) => { calls.push(name); if (state.fail === name) throw Error(`SYNTH_${name}`); };
  const client = (name: string) => ({ __esModule: true, default: function ClientIo() { return name; } });
  const mocks: Record<string, any> = {
    react: React, 'react/jsx-runtime': jsx,
    '@/lib/rentabilidad/auth': { async requireRentabilidadPage() { step('auth'); if (state.gate) await state.gate; if (state.denied) throw Error('DENIED'); return { userId: state.userId }; } },
    '@/lib/rentabilidad/report': { checkedMonth: (m?: string) => m ?? '2026-11', async getRentabilidadReport() { step('legacy'); return state.report; } },
    '@/lib/rentabilidad/types': { INITIAL_PRODUCTS: ['ORIGINAL_PRODUCT'], RentabilidadError: ReportError },
    '@/lib/rentabilidad/status': { rentabilidadAutomationStatus() { step('automation'); return { original: true }; } },
    './RentabilidadClient': client('legacy'), './FastSummaryClient': client('fast'), './PublishedPeriodClient': client('published'),
    './published-period-query': { parsePublishedPeriodQuery(q: URLSearchParams) { step('parse'); if (q.getAll('period').length !== 1 || q.get('period') !== '2026') throw new NavigationError(); return '2026'; } },
    'next/navigation': { notFound() { throw new NavigationError(); } },
    '@/lib/rentabilidad/cost-review': { async getStagingCostReview() { step('cost-review'); return costReview; } },
    '@/lib/rentabilidad/detail-cache-store': { detailCacheEnvironment() { return state.environment; }, async readDetailCache() { step('cache'); return state.cachedHit ? { report: state.report } : null; } },
    '@/lib/rentabilidad/durable-runtime-read': { async readDurableRuntimePresentation(period: string, kind: string) { step('durable'); assert.equal(period, '2026-11'); assert.equal(kind, 'summary'); return state.durableHit ? { payload: state.summary, publicationStatus: status } : null; } },
    '@/lib/rentabilidad/published-period-read': { async readPublishedPeriodSummaryWithStatus() { step('published'); return { summary: state.summary, publicationStatus: status }; } },
    '@/lib/rentabilidad/fast-summary-store': { async readFastSummary() { step('fast'); return state.fastHit ? state.summary : null; } },
    '@/lib/rentabilidad/detail-cache-live': { async readDetailLivePresentation() { step('live'); return { readOnly: true }; }, publicDetailLivePresentation: (v: object) => v },
    '@/lib/rentabilidad/reconciliation-report': { async readReconciliationReport(v: object) { step('reconciliation'); return v; } },
    '@/lib/rentabilidad/red-cost-presentation-reader': { async readRedCostPresentation(v: object) { step('red'); return v; } },
    '@/lib/rentabilidad/annual-services-store': { async readAnnualServicesRuntime(v: object) { step('annual'); return v; } },
  };
  const module = { exports: {} as any };
  const env: Record<string, string | undefined> = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' };
  const code = ts.transpileModule(source('app/admin/rentabilidad/page.tsx'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, URLSearchParams, Buffer, Date, process: { env },
    console: { info() {} }, require(name: string) { imports.push(name); assert(name in mocks, `UNEXPECTED_IMPORT:${name}`); return mocks[name]; },
    fetch() { assert.fail('NETWORK_FORBIDDEN'); }, setTimeout() { assert.fail('TIMER_FORBIDDEN'); },
  });
  async function page(params: Record<string, unknown> = { month: '2026-11' }) {
    if (state.globalReadOnly) env.IO_PRODUCTION_READ_ONLY = '1'; else delete env.IO_PRODUCTION_READ_ONLY;
    const result = await module.exports.default({ searchParams: Promise.resolve(params) });
    return result.type === React.Suspense ? result.props.children.type(result.props.children.props) : result;
  }
  return { page, state, calls, imports, env, summary, status, costReview, rawPage: module.exports.default };
}

test('moved guards are literal original declarations; pure module imports nothing and API reexports remain', () => {
  const file = 'lib/rentabilidad/bloques-guards.ts', tree = ast(file);
  const declarations = tree.statements.filter(ts.isFunctionDeclaration).map(n => n.getText(tree)).join('\n');
  assert.equal(declarations, originalGuards);
  assert(!tree.statements.some(ts.isImportDeclaration));
  assert.match(source('lib/rentabilidad/bloques-reader.ts'), /export \{ businessBlocksStageConfigured, assertBusinessBlocksSelect \} from '\.\/bloques-guards'/);
  for (const file of ['detail-cache-store.ts', 'runtime-presentation-store.ts', 'durable-runtime-read.ts']) {
    const staticImports = ast(`lib/rentabilidad/${file}`).statements.filter(ts.isImportDeclaration).map(n => n.moduleSpecifier.getText());
    assert(!staticImports.some(name => name === "'./bloques-reader'" || name === '"./bloques-reader"'));
    assert.match(source(`lib/rentabilidad/${file}`), /['"]\.\/bloques-guards['"]/);
  }
});
test('strict environment and SQL negative contracts survive without reader graph', () => {
  const env = { DATABASE_URL: 'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:34880/io_staging_finanzas', FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' };
  assert.equal(businessBlocksStageConfigured(env), true);
  for (const patch of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { IO_PRODUCTION_READ_ONLY: '1' }, { FINANCE_STAGING_SANDBOX: '0' },
    ...['', 'bad', 'postgresql://other@yamanote.proxy.rlwy.net:34880/io_staging_finanzas', 'postgresql://io_staging_finanzas@localhost:34880/io_staging_finanzas', 'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:5432/io_staging_finanzas', 'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:34880/railway'].map(DATABASE_URL => ({ DATABASE_URL }))]) assert.equal(businessBlocksStageConfigured({ ...env, ...patch }), false);
  assert.doesNotThrow(() => assertBusinessBlocksSelect('SELECT id FROM public.example LIMIT 1'));
  for (const sql of ['SELECT id', 'SELECT * FROM example LIMIT 1', 'SELECT id FROM example LIMIT 1;', ...['INSERT', 'UPDATE', 'DELETE', 'CREATE', 'ALTER', 'DROP', 'TRUNCATE', 'COPY', 'CALL'].map(x => `SELECT ${x} FROM example LIMIT 1`)]) assert.throws(() => assertBusinessBlocksSelect(sql), /BUSINESS_BLOCKS_SELECT_ONLY/);
});
test('five fallback readers are absent from static page evaluation', () => {
  const h = harness();
  for (const path of deferredImports) assert(!h.imports.some(name => name.endsWith(`/${path}`)));
  assert.deepEqual(h.calls, []);
});
test('auth must settle before boundary/data and denied identity never starts readers', async () => {
  const h = harness(), gate = deferred<unknown>(); h.state.gate = gate.promise;
  const result = h.rawPage({ searchParams: Promise.resolve({ month: '2026-11' }) });
  await Promise.resolve(); assert.deepEqual(h.calls, ['auth']); gate.resolve(null); await result;
  const denied = harness(); denied.state.denied = true;
  await assert.rejects(denied.page(), /DENIED/); assert.deepEqual(denied.calls, ['auth']);
});
test('durable HIT preserves DTO identity, pending notice, readonly and skips all five imports', async () => {
  const h = harness(); h.state.globalReadOnly = true;
  const result = await h.page(); assert.strictEqual(result.props.initialSummary, h.summary);
  assert.strictEqual(result.props.publicationStatus, h.status); assert.strictEqual(result.props.costReview, h.costReview);
  assert.equal(result.props.publicationReadOnly, true); assert.deepEqual(h.calls, ['auth', 'cost-review', 'durable']);
  for (const path of deferredImports) assert(!h.imports.some(name => name.endsWith(`/${path}`)));
});
test('durable MISS stays 503, no legacy import, fallback or rebuild', async () => {
  const h = harness(); h.state.durableHit = false;
  await assert.rejects(h.page(), (e: any) => e.code === 'RUNTIME_PRESENTATION_MISSING' && e.status === 503);
  assert.deepEqual(h.calls, ['auth', 'cost-review', 'durable']);
  for (const path of deferredImports) assert(!h.imports.some(name => name.endsWith(`/${path}`)));
});
test('published year and invalid period preserve early navigation and do not import detail', async () => {
  const h = harness(), result = await h.page({ period: '2026' });
  assert.strictEqual(result.props.initialSummary, h.summary); assert.strictEqual(result.props.publicationStatus, h.status);
  assert.deepEqual(h.calls, ['auth', 'parse', 'published']);
  const bad = harness(); await assert.rejects(bad.page({ period: ['2026', '2026'] }), /NOT_FOUND/);
  assert.deepEqual(bad.calls, ['auth', 'parse']);
});
test('2027 fast compatibility loads only fast reader; cached fallback keeps ordered readers', async () => {
  const h = harness(); h.state.environment = null; await h.page({ month: '2027-11' });
  assert.deepEqual(h.calls, ['auth', 'cost-review', 'fast']);
  for (const path of deferredImports.slice(1)) assert(!h.imports.some(name => name.endsWith(`/${path}`)));
  const cached = harness(); cached.state.fastHit = false;
  const result = await cached.page({ month: '2027-11' });
  assert.deepEqual(cached.calls, ['auth', 'cost-review', 'fast', 'cache', 'live', 'reconciliation', 'red', 'annual']);
  assert.equal(result.props.initialReport.amount, -5); assert.equal(result.props.initialReport.readOnly, true);
  const miss = harness(); miss.state.fastHit = false; miss.state.cachedHit = false;
  await assert.rejects(miss.page({ month: '2027-11' }), (e: any) => e.code === 'RECONCILIATION_SEALED_BASE_MISSING' && e.status === 503);
  assert.deepEqual(miss.calls, ['auth', 'cost-review', 'fast', 'cache']);
});
test('contratado and non-durable legacy preserve order and defaults without fast/cache calls', async () => {
  const h = harness(), result = await h.page({ mode: 'contratado' });
  assert.deepEqual(h.calls, ['auth', 'cost-review', 'legacy', 'automation', 'reconciliation', 'red', 'annual']);
  assert.equal(result.props.initialReport.amount, -5);
  assert.deepEqual(Array.from(result.props.initialReport.productCatalog), ['ORIGINAL_PRODUCT']);
});
for (const failed of ['live', 'reconciliation', 'red', 'annual']) test(`detail ${failed} error remains rejection, no zeros or swallowed error`, async () => {
  const h = harness(); h.state.fastHit = false; h.state.fail = failed;
  await assert.rejects(h.page({ month: '2027-11' }), new RegExp(`SYNTH_${failed}`));
  assert.equal(h.calls[h.calls.length - 1], failed);
});
test('each call reauthorizes and reads new durable data, no request cache or authority memo', async () => {
  const h = harness(); const first = await h.page(); h.state.summary = { period: '2026-11', fresh: true };
  const second = await h.page(); assert.notStrictEqual(first.props.initialSummary, second.props.initialSummary);
  assert.equal(h.calls.filter(x => x === 'auth').length, 2); assert.equal(h.calls.filter(x => x === 'durable').length, 2);
  h.state.denied = true; await assert.rejects(h.page(), /DENIED/); assert.equal(h.calls.filter(x => x === 'durable').length, 2);
});
test('outside staging stream remains awaited and returns same DTO; no guard expansion', async () => {
  const h = harness(); h.env.VERCEL_GIT_COMMIT_REF = 'another-preview';
  const result = await h.rawPage({ searchParams: Promise.resolve({ month: '2026-11' }) });
  assert.notEqual(result.type, React.Suspense); assert.strictEqual(result.props.initialSummary, h.summary);
});
