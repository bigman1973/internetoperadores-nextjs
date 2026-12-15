import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

/** Closed VM for the non-exported production derived-base gate. The source is transpiled
 * with a synthetic export only for this pure harness; every SQL response is synthetic. */
const root = path.resolve(__dirname, '..');
const file = path.join(root, 'lib/rentabilidad/reconciliation-store.ts');
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const revision = '37';
const sourceHash = 'a'.repeat(64);
const publication = { id: '00000000-0000-4000-8000-000000000037', version: 37, hash: 'b'.repeat(64) };

type Patch = { installed?: boolean; identity?: any; revision?: string; job?: any; annualRows?: number; selected?: any; source?: any; error?: any };
function harness(patch: Patch = {}) {
  const state = { installed: true, identity: { ro: 'off', isolation: 'read committed', replication: 'origin' }, revision, job: { phase: 'COMPLETED', superseded: false, generation: '9', desiredGeneration: '9' }, annualRows: 0,
    selected: { publicationStatus: { pending: false }, servedRevision: revision, currentRevision: revision, sourceHash, currentSourceHash: sourceHash, publication, heads: [] }, source: { revision, sourceHash, publication, heads: [] }, ...patch };
  const statements: string[] = []; let transaction = false; let readOnly = false;
  const query = async (sql: string, args: any[] = []) => {
    assert(transaction, 'caller-owned transaction required'); assert.match(sql, /^SELECT\b/); assert.match(sql, /LIMIT \d+/); assert(!/\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY)\b/i.test(sql));
    statements.push(sql);
    if (sql.includes("to_regclass('rentabilidad_derived.publication_jobs')")) return [{ derived_installed: state.installed }];
    if (sql.includes('current_setting')) return [copy(state.identity)];
    if (sql.includes('pg_advisory_xact_lock')) return [{ locked: '' }];
    if (sql.includes('rentabilidad_production_fast_revisions')) return state.revision ? [{ revision: state.revision }] : [];
    if (sql.includes('rentabilidad_derived.publication_jobs')) return state.job ? [copy(state.job)] : [];
    if (sql.includes('movimientos_bancarios')) return Array.from({ length: state.annualRows }, (_, i) => ({ id: String(i + 1) }));
    throw Error(`UNREVIEWED_QUERY:${sql}`);
  };
  const tx = { $queryRawUnsafe: (sql: string, ...args: any[]) => query(sql, args), $executeRaw: async (_sql: any) => { assert(transaction); assert(!readOnly); readOnly = true; return 0; } };
  const db = { $transaction: async (fn: any, options?: any) => {
    if (transaction) {
      assert.equal(options?.isolationLevel, 'RepeatableRead'); assert.equal(options?.timeout, 30000); assert.equal(options?.maxWait, 5000);
      let independentReadOnly = false;
      return fn({ $executeRaw: async (sql: any) => { assert(sql.strings.join('').includes('SET TRANSACTION READ ONLY')); independentReadOnly = true; return 0; },
        $queryRawUnsafe: async () => { assert(independentReadOnly); throw Error('UNREVIEWED_INDEPENDENT_QUERY'); } });
    }
    transaction = true; readOnly = false; try { return await fn(tx); } finally { transaction = false; readOnly = false; }
  } };
  const module = { exports: {} as any };
  let code = fs.readFileSync(file, 'utf8').replace('async function assertProductionDerivedBaseCurrent(', 'export async function assertProductionDerivedBaseCurrent(');
  code = ts.transpileModule(code, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, Buffer, URL, Date, process: { env: { VERCEL_ENV: 'production' } }, console: { log() { throw Error('LOG_FORBIDDEN'); }, warn() { throw Error('LOG_FORBIDDEN'); }, error() { throw Error('LOG_FORBIDDEN'); } }, require(name: string) {
    if (name === '@prisma/client') return { Prisma: { sql: (...values: any[]) => ({ values, strings: values[0] }), TransactionIsolationLevel: { RepeatableRead: 'RepeatableRead' } } };
    if (name === 'node:crypto') return { randomUUID: () => '00000000-0000-4000-8000-000000000001' };
    if (name === './store') return { assertRentabilidadConfiguration: () => {} };
    if (name === './types') return { actorSchema: { parse: (v: any) => v }, moneyToCents: () => '0', RentabilidadError: class RentabilidadError extends Error { code: string; status: number; constructor(code: string, status = 409) { super(code); this.code = code; this.status = status; } }, sourceHash: (v: unknown) => JSON.stringify(v) };
    if (name === './detail-cache') return { detailPrincipalSchema: { parse: (v: any) => v } };
    if (name === './runtime-presentation-production') return { PRODUCTION_RUNTIME_FENCES: ['rentabilidad:production-fast-summary:revision:v1'], readProductionRuntimeSource: async () => copy(state.source) };
    if (name === './fast-summary') return { PRODUCTION_GET_GRAPH: 'production-graph' };
    if (name === './durable-runtime-read') return { readDurableRuntimePackageMetadataFromTransaction: async () => copy(state.selected) };
    return new Proxy({}, { get: () => () => { throw Error(`UNEXPECTED_IMPORT:${name}`); } });
  } }, { filename: file });
  return { state, gate: module.exports.assertProductionDerivedBaseCurrent, db, query, statements };
}
const pending = (error: any) => error?.code === 'RECONCILIATION_DERIVED_BASE_PENDING' && error?.status === 409;

for (const [label, patch] of [
  ['derived namespace absent', { installed: false }],
  ['revision absent', { revision: '' }],
  ['job not completed', { job: { phase: 'RUNNING', superseded: false, generation: '9', desiredGeneration: '9' } }],
  ['generation stale', { job: { phase: 'COMPLETED', superseded: false, generation: '8', desiredGeneration: '9' } }],
  ['too many annual native rows', { annualRows: 1001 }],
  ['selected package pending', { selected: { publicationStatus: { pending: true }, servedRevision: revision, currentRevision: revision, sourceHash, currentSourceHash: sourceHash, publication, heads: [] } }],
  ['source revision mismatch', { source: { revision: '38', sourceHash, publication, heads: [] } }],
  ['source hash mismatch', { source: { revision, sourceHash: 'c'.repeat(64), publication, heads: [] } }],
] as const) test(`write gate rejects ${label} without write`, async () => {
  const h = harness(patch); await assert.rejects(() => h.db.$transaction(() => h.gate(h.db, h.query)), pending); assert.equal(h.statements.some(sql => /\b(?:INSERT|UPDATE|DELETE)\b/i.test(sql)), false);
});

test('write gate rejects wrong RC identity before locks', async () => {
  for (const identity of [{ ro: 'on', isolation: 'read committed', replication: 'origin' }, { ro: 'off', isolation: 'repeatable read', replication: 'origin' }, { ro: 'off', isolation: 'read committed', replication: 'replica' }]) {
    const h = harness({ identity }); await assert.rejects(() => h.db.$transaction(() => h.gate(h.db, h.query)), (error: any) => error?.code === 'RUNTIME_PRESENTATION_PRODUCTION_IDENTITY_REQUIRED' && error.status === 403); assert.equal(h.statements.some(sql => sql.includes('pg_advisory_xact_lock')), false);
  }
});

test('write gate passes only with completed current package, native evidence cap, and matching source', async () => {
  const h = harness(); const result = await h.db.$transaction(() => h.gate(h.db, h.query)); assert.equal(result, undefined);
  assert(h.statements.some(sql => sql.includes('pg_advisory_xact_lock'))); assert(h.statements.some(sql => sql.includes('movimientos_bancarios'))); assert.equal(h.state.annualRows, 0);
});
