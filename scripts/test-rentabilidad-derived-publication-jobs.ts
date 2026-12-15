import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import * as realTypes from '../lib/rentabilidad/types';
export const root = path.resolve(__dirname, '..');
const native = createRequire(path.join(root, 'package.json'));
export const principal = { actorId: 3, principalId: 3, isImpersonating: false, globalReadOnly: false } as const;
export const env = { DATABASE_URL: 'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:34880/io_staging_finanzas',
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', RENTABILIDAD_ENABLED: '1', AREA4_OWNER_USER_ID: '3' };
export function loadVM(file: string, mocks: Record<string, any>, environment: any = env, globals: Record<string, any> = {}) {
  const cache = new Map<string, any>();
  const load = (f: string): any => {
    const abs = path.resolve(root, f); if (cache.has(abs)) return cache.get(abs).exports;
    const module = { exports: {} as any }; cache.set(abs, module);
    const code = ts.transpileModule(fs.readFileSync(abs, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017, esModuleInterop: true,
    } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports, require(name: string) {
      if (Object.prototype.hasOwnProperty.call(mocks, name)) return mocks[name];
      if (name === './types') return { ...realTypes, sourceHash: (value: any) => realTypes.sourceHash(JSON.parse(JSON.stringify(value))) };
      assert.doesNotMatch(name, /microsoft-graph|ispgestion|providers\/|next-auth/, 'network/session module forbidden');
      assert.notEqual(name, './runtime-presentation-production', 'prior untracked Production module forbidden; mock the bridge exactly');
      assert.doesNotMatch(name, /(?:^|\/)prisma$|^@prisma\//, 'database module requires an exact offline mock');
      if (name.startsWith('.') || name.startsWith('@/')) {
        const target = name.startsWith('@/') ? path.join(root, name.slice(2)) : path.resolve(path.dirname(abs), name);
        return load([target, target + '.ts', target + '.tsx'].find(f => fs.existsSync(f) && fs.statSync(f).isFile())!);
      }
      assert.ok(['zod', 'node:crypto'].includes(name), `UNEXPECTED_EXTERNAL_IMPORT:${name}`);
      return native(name);
    }, Buffer, URL, structuredClone, process: { env: environment }, console, setTimeout, clearTimeout, Date, Error, ...globals });
    return module.exports;
  };
  return load(file);
}
export class JobDouble {
  revision = '40'; now = 0; jobs: any[] = []; statements: string[] = []; active = true; installed = true;
  identity = { db: 'io_staging_finanzas', usr: 'io_staging_finanzas', ro: 'off', isolation: 'read committed', replication: 'origin', port: 5432 };
  graph = 'stage-business-blocks-material-get-v1';
  enqueue(revision: string, invalidated = false) {
    for (const j of this.jobs) if (BigInt(j.revision) < BigInt(revision)) { j.superseded = true; j.token = null; }
    let job = this.jobs.find(j => j.revision === revision);
    if (!job) { job = { id: '00000000-0000-4000-8000-000000000001', environment: 'STAGING', graph: this.graph,
      revision, generation: '1', desired: '1', phase: 'DETAIL', resume: 'DETAIL', attempts: 0, retry: 0,
      checkpoint: {}, token: null, expiry: 0, superseded: false }; this.jobs.push(job); }
    else if (invalidated) { job.desired = String(BigInt(job.desired) + BigInt(1)); job.token = null;
      if (['COMPLETED', 'RUNTIME'].includes(job.phase)) job.phase = 'RUNTIME'; job.attempts = 0; }
    return job;
  }
  async transaction(fn: any) {
    const before = structuredClone({ jobs: this.jobs, revision: this.revision });
    try { return await fn(this.tx); } catch (error) { this.jobs = before.jobs; this.revision = before.revision; throw error; }
  }
  tx = {
    $queryRawUnsafe: async (sql: string, ...a: any[]) => {
      this.statements.push(sql);
      if (sql.includes('current_database()')) {
        assert.match(sql, /current_setting\('port'\)::int AS port/);
        assert.doesNotMatch(sql, /inet_server_port/);
        return [{ ...this.identity }];
      }
      if (sql.includes('usuarios_admin')) return this.active ? [{ id: 3 }] : [];
      if (sql.includes('to_regclass')) return [{ installed: this.installed }];
      if (sql.includes('pg_advisory_xact_lock')) return [{ locked: '' }];
      if (sql.includes('FROM public.rentabilidad_get_revisions')) return [{ revision: this.revision }];
      if (sql.includes('rentabilidad_derived.enqueue')) return [{ id: this.enqueue(a[0]).id }];
      if (sql.startsWith('SELECT phase')) { const j = this.jobs.find(j => j.revision === a[2]); return j ? [{ phase: j.phase, superseded: j.superseded }] : []; }
      if (sql.includes('SET cron_turn=NOT cron_turn')) {
        const j = this.jobs.find(j => j.revision === a[2] && !j.superseded && j.phase !== 'COMPLETED' && j.attempts < 4 && j.retry <= this.now && (!j.token || j.expiry <= this.now));
        if (!j) return []; const old = j.cronTurn ?? true; j.cronTurn = !old; return [{ run: old }];
      }
      if (sql.startsWith('UPDATE') && sql.includes('RETURNING id')) {
        const j = this.jobs.find(j => j.revision === a[2] && !j.superseded && j.phase !== 'COMPLETED'
          && j.attempts < 4 && j.retry <= this.now && (!j.token || j.expiry <= this.now));
        if (!j) return [];
        j.token = a[3]; j.expiry = this.now + 245; j.generation = j.desired; j.attempts++;
        if (j.phase === 'ERROR') j.phase = j.resume;
        return [{ id: j.id, environment: j.environment, graph: j.graph, revision: j.revision, generation: j.generation, phase: j.phase, checkpoint: structuredClone(j.checkpoint) }];
      }
      if (sql.startsWith('SELECT id FROM rentabilidad_derived')) {
        const j = this.jobs.find(j => j.id === a[0] && j.revision === a[3] && j.generation === a[4] && j.desired === a[4]
          && j.token === a[5] && j.expiry > this.now && !j.superseded && j.phase === a[6]);
        return j ? [{ id: j.id }] : [];
      }
      throw Error('UNEXPECTED_SQL');
    },
    $executeRawUnsafe: async (sql: string, ...a: any[]) => {
      this.statements.push(sql);
      if (sql.includes('SET phase=resume_phase')) {
        assert.match(sql, /NOT superseded AND phase='ERROR'/);
        assert.match(sql, /lease_token IS NULL OR lease_expires_at<=clock_timestamp\(\)/);
        assert.doesNotMatch(sql, /desired_generation=|checkpoint=/);
        const j = this.jobs.find(j => j.environment === a[0] && j.graph === a[1] && j.revision === a[2]
          && !j.superseded && j.phase === 'ERROR' && (!j.token || j.expiry <= this.now));
        if (!j) return 0;
        Object.assign(j, { phase: j.resume, attempts: 0, retry: this.now, token: null, expiry: 0, error: null }); return 1;
      }
      if (sql.includes('revision<$3')) { for (const j of this.jobs) if (BigInt(j.revision) < BigInt(a[2])) { j.superseded = true; j.token = null; } return 1; }
      if (sql.includes('SET phase=$2')) { const j = this.jobs.find(j => j.id === a[0]);
        Object.assign(j, { phase: a[1], resume: a[2], checkpoint: JSON.parse(a[3]), attempts: 0, token: null, expiry: 0 }); return 1; }
      if (sql.includes("SET phase='ERROR'")) { const j = this.jobs.find(j => j.id === a[0] && j.token === a[5] && j.desired === a[4]);
        if (!j) return 0; Object.assign(j, { phase: 'ERROR', resume: a[6], superseded: a[7] !== j.revision || a[8] === 'DERIVED_SOURCE_CHANGED', token: null, error: a[8], retry: this.now + 30 * j.attempts }); return 1; }
      if (sql.includes('SET superseded=false')) { const j = this.jobs.find(j => j.revision === a[2] && j.superseded); if (!j) return 0;
        Object.assign(j, { superseded: false, desired: String(BigInt(j.desired) + BigInt(1)), phase: a[3], resume: a[3] }); return 1; }
      throw Error('UNEXPECTED_SQL');
    },
  };
  module() {
    return loadVM('lib/rentabilidad/derived-publication-jobs.ts', {
      '../prisma': { prisma: { $transaction: (fn: any) => this.transaction(fn) } },
      './detail-cache-store': { detailCacheEnvironment: () => 'STAGING', assertDetailCacheWrite: (_e: any, p: any) => {
        if (p.globalReadOnly || p.actorId !== 3 || p.principalId !== 3 || p.isImpersonating) throw Error('FORBIDDEN');
      } },
    });
  }
}
test('button queue only is idempotent for pending and completed current revision', async () => {
  const d = new JobDouble(), m = d.module();
  assert.equal((await m.requestDerivedPublication(3, principal)).phase, 'DETAIL');
  await m.requestDerivedPublication(3, principal); assert.equal(d.jobs.length, 1); assert.equal(d.jobs[0].desired, '1');
  d.jobs[0].phase = 'COMPLETED'; assert.equal((await m.requestDerivedPublication(3, principal)).pending, false);
  assert.equal(d.jobs[0].desired, '1');
  assert.ok(d.statements.every(s => !/facturas|snapshots|providers/.test(s)));
});
test('revision insertion rollback leaves no committed job; latest revision coalesces old work', async () => {
  const d = new JobDouble();
  await assert.rejects(d.transaction(async () => { d.revision = '41'; d.enqueue('41'); throw Error('SOURCE_ROLLBACK'); }));
  assert.equal(d.revision, '40'); assert.equal(d.jobs.length, 0);
  d.enqueue('40'); await d.transaction(async () => { d.revision = '41'; d.enqueue('41'); });
  assert.equal(d.jobs[0].superseded, true); assert.equal(d.jobs[1].phase, 'DETAIL');
  const sql = fs.readFileSync(path.join(root, 'prisma/migrations/20261215_081500_area3_pr25_derived_jobs/migration.sql'), 'utf8');
  assert.match(sql, /AFTER INSERT ON public\.%I FOR EACH ROW/); assert.match(sql, /enqueue\(NEW.revision,false\)/);
  assert.doesNotMatch(sql, /CREATE OR REPLACE|SECURITY DEFINER|DISABLE TRIGGER|DROP |ALTER.*CHECK|UPDATE public\.|DELETE FROM public\./);
});
test('lease expires, resumes, late worker is fenced before checkpoint or derivative INSERT', async () => {
  const d = new JobDouble(), m = d.module(); d.enqueue('40');
  const first = await m.claimDerivedPublication(principal); assert.equal(await m.claimDerivedPublication(principal), null);
  d.now = 246; const second = await m.claimDerivedPublication(principal); assert.notEqual(second.token, first.token);
  let inserts = 0;
  await assert.rejects(d.transaction(async tx => { await m.guardDerivedPublication(tx, principal, first, 'SUMMARY', {}); inserts++; }), /DERIVED_FENCED/);
  assert.equal(inserts, 0);
  await d.transaction(async tx => { await m.guardDerivedPublication(tx, principal, second, 'SUMMARY', { detail: { hashes: Array(12).fill({ hash: 'a'.repeat(64) }) } }); inserts += 12; });
  assert.equal(d.jobs[0].phase, 'SUMMARY'); assert.equal(d.jobs[0].checkpoint.detail.hashes.length, 12); assert.equal(inserts, 12);
});
test('publication rollback also rolls back phase checkpoint; generation CAS rejects changed runtime source', async () => {
  const d = new JobDouble(), m = d.module(); d.enqueue('40'); const lease = await m.claimDerivedPublication(principal);
  await assert.rejects(d.transaction(async tx => { await m.guardDerivedPublication(tx, principal, lease, 'SUMMARY', { detail: 12 }); throw Error('INSERT_INTERRUPTED'); }));
  assert.equal(d.jobs[0].phase, 'DETAIL'); assert.deepEqual(d.jobs[0].checkpoint, {});
  d.enqueue('40', true);
  await assert.rejects(d.transaction((tx: any) => m.guardDerivedPublication(tx, principal, lease, 'SUMMARY', {})), /DERIVED_FENCED/);
  d.revision = '41'; await assert.rejects(d.transaction((tx: any) => m.guardDerivedPublication(tx, principal, lease, 'SUMMARY', {})), /DERIVED_SOURCE_CHANGED/);
});
test('authorization is live, no acting/global readonly, errors sanitized and retries bounded', async () => {
  const d = new JobDouble(), m = d.module();
  for (const p of [{ ...principal, globalReadOnly: true }, { ...principal, actorId: 4 }, { ...principal, isImpersonating: true }]) await assert.rejects(() => m.requestDerivedPublication(3, p));
  d.active = false; await assert.rejects(() => m.requestDerivedPublication(3, principal), /OWNER/); d.active = true;
  d.enqueue('40'); const lease = await m.claimDerivedPublication(principal);
  await m.failDerivedPublication(principal, lease, Error('postgresql://secret@host/private SQL OCR'));
  assert.equal(d.jobs[0].error, 'DERIVED_FAILED'); assert.doesNotMatch(JSON.stringify(d.jobs), /secret|OCR|postgresql/);
  assert.equal(await m.claimDerivedPublication(principal), null);
  d.now = 31; assert.ok(await m.claimDerivedPublication(principal)); d.jobs[0].attempts = 4; d.now = 1000;
  assert.equal(await m.claimDerivedPublication(principal), null);
});
test('native callbacks after source fences/CAS and BEFORE first INSERT, same publisher transaction', () => {
  const sourceFunction = (file: string, name: string) => {
    const full = fs.readFileSync(path.join(root, 'lib/rentabilidad', file), 'utf8');
    const source = ts.createSourceFile(file, full, ts.ScriptTarget.ES2017, true);
    const functions = source.statements.filter(ts.isFunctionDeclaration).filter(fn => fn.name?.text === name);
    assert.equal(functions.length, 1, `${file}:${name} must exist exactly once`);
    assert.ok(functions[0].body, `${file}:${name} must have a body`);
    return { source, declaration: functions[0], text: functions[0].getText(source) };
  };
  const ordered = (text: string, markers: string[], label: string) => {
    let previous = -1;
    for (const marker of markers) {
      const index = text.indexOf(marker);
      assert.ok(index >= 0, `${label}: missing ${marker}`);
      assert.ok(index > previous, `${label}: ${marker} must follow the previous fence`);
      previous = index;
    }
  };
  // The Production worker no longer imports the removed Stage SUMMARY/RUNTIME
  // stores. Keep the same native callback contract for its DETAIL and SUMMARY.
  for (const [file, name] of [['detail-cache-store.ts', 'publishDetailCacheYear'],
    ['fast-summary-production.ts', 'publishProductionFastSummaryYear']]) {
    const pub = sourceFunction(file, name).text;
    ordered(pub, ['pg_advisory_xact_lock', 'SOURCE_CHANGED', 'await beforeInsert(tx)', 'INSERT INTO'], `${file}:${name}`);
    assert.match(pub, /if \(beforeInsert\) await beforeInsert\(tx\)/);
    assert.match(pub, /\$transaction\(async tx/);
  }
  // RUNTIME's native publisher accepts an existing transaction, not a Stage
  // beforeInsert hook. The worker supplies that hook inside its own SAME tx.
  const worker = sourceFunction('derived-publication-worker.ts', 'runDerivedPublicationWorker');
  assert.match(worker.text, /if \(lease\.environment !== 'PRODUCTION'\) throw Error\('DERIVED_ENVIRONMENT_REQUIRED'\)/);
  assert.match(worker.text, /await import\('\.\/fast-summary-production'\)/);
  assert.match(worker.text, /await loadProductionRuntimeAdapter\(\)/);
  assert.doesNotMatch(worker.text, /fast-summary-store|runtime-presentation-store/);
  const transactions: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'db'
      && node.expression.name.text === '$transaction') transactions.push(node);
    ts.forEachChild(node, visit);
  };
  visit(worker.declaration);
  assert.equal(transactions.length, 1, 'RUNTIME must own exactly one publication transaction');
  const callback = transactions[0].arguments[0];
  assert.ok(callback && ts.isArrowFunction(callback), 'RUNTIME transaction must use its native async tx callback');
  assert.match(callback.getText(worker.source), /^async tx =>/);
  ordered(callback.getText(worker.source), ['pg_advisory_xact_lock', 'await native.readProductionRuntimeSource',
    'RUNTIME_PRESENTATION_SOURCE_CHANGED', "await fence('COMPLETED'",
    'await native.publishProductionRuntimePresentationsFromTransaction(tx, prepared, principal)'], 'Production RUNTIME transaction');
  assert.match(callback.getText(worker.source), /await fence\('COMPLETED',[\s\S]*\}\)\(tx\);/);
  const pub = sourceFunction('runtime-presentation-production.ts', 'publishProductionRuntimePresentationsFromTransaction').text;
  ordered(pub, ['pg_advisory_xact_lock', 'await assertProductionRuntimeIdentity', 'await readProductionRuntimeSource',
    'throw changed()', 'INSERT INTO'], 'native Production RUNTIME publisher');
  assert.doesNotMatch(pub, /\$transaction\(/, 'native RUNTIME publisher must not detach the worker transaction');
});

test('existing cron durable alternation cannot starve sync or derived regardless of cadence', async () => {
  const d = new JobDouble(), m = d.module(); d.enqueue('40');
  assert.equal(await m.takeDerivedPublicationCronTurn(principal), true);
  assert.equal(await m.takeDerivedPublicationCronTurn(principal), false);
  assert.equal(await m.takeDerivedPublicationCronTurn(principal), true);
  d.jobs[0].phase = 'COMPLETED'; assert.equal(await m.takeDerivedPublicationCronTurn(principal), false);
});

test('explicit button resumes exhausted ERROR at checkpoint with a fresh bounded attempt window, not a generation', async () => {
  const d = new JobDouble(), m = d.module(), j = d.enqueue('40');
  const checkpoint = { detail: { sourcePin: 'b'.repeat(64), hashes: [] }, summary: { hashes: [] } };
  Object.assign(j, { phase: 'ERROR', resume: 'RUNTIME', attempts: 4, retry: 1200, error: 'DERIVED_FAILED', checkpoint });
  assert.equal(await m.claimDerivedPublication(principal), null);
  assert.equal(await m.takeDerivedPublicationCronTurn(principal), false);
  assert.equal((await m.requestDerivedPublication(3, principal)).phase, 'RUNTIME');
  assert.equal(j.attempts, 0); assert.equal(j.retry, d.now); assert.equal(j.error, null);
  assert.equal(j.desired, '1'); assert.equal(j.generation, '1'); assert.deepEqual(j.checkpoint, checkpoint);
  const lease = await m.claimDerivedPublication(principal); assert.equal(lease.phase, 'RUNTIME'); assert.equal(j.attempts, 1);
  await m.requestDerivedPublication(3, principal); assert.equal(j.attempts, 1); assert.equal(j.token, lease.token);
  for (let attempt = 1; attempt <= 4; attempt++) {
    await m.failDerivedPublication(principal, attempt === 1 ? lease : await m.claimDerivedPublication(principal), Error('FAILED'));
    d.now = j.retry;
  }
  assert.equal(j.attempts, 4); assert.equal(await m.claimDerivedPublication(principal), null);
  assert.equal(j.desired, '1'); assert.deepEqual(j.checkpoint, checkpoint);
});

test('pending duplicates preserve retry/attempts and ERROR with active lease or superseded target cannot be reset', async () => {
  const d = new JobDouble(), m = d.module(), j = d.enqueue('40');
  Object.assign(j, { phase: 'SUMMARY', attempts: 3, retry: 500 });
  await m.requestDerivedPublication(3, principal); assert.equal(j.attempts, 3); assert.equal(j.retry, 500);
  Object.assign(j, { phase: 'ERROR', resume: 'SUMMARY', attempts: 4, token: 'active', expiry: 245 });
  assert.equal((await m.requestDerivedPublication(3, principal)).phase, 'ERROR');
  assert.equal(j.attempts, 4); assert.equal(j.token, 'active'); assert.equal(j.desired, '1');
  j.superseded = true;
  await assert.rejects(() => m.requestDerivedPublication(3, principal), /DERIVED_SOURCE_CHANGED/);
  const current = d.jobs[0]; assert.equal(current.attempts, 4); assert.equal(current.desired, '1');
});

test('server port GUC permits Unix socket 5432 only; exact DB/role/RO/isolation/origin remain mandatory', async () => {
  const d = new JobDouble(), m = d.module();
  await m.assertDerivedTransaction(d.tx, principal);
  for (const patch of [{ port: 5433 }, { port: null }, { db: 'railway' }, { usr: 'postgres' },
    { ro: 'on' }, { isolation: 'serializable' }, { replication: 'replica' }]) {
    const exact = { ...d.identity }; Object.assign(d.identity, patch);
    await assert.rejects(() => m.assertDerivedTransaction(d.tx, principal), /DERIVED_IDENTITY_REQUIRED/);
    d.identity = exact;
  }
  Object.assign(d.identity, { ro: 'on', isolation: 'repeatable read' });
  await m.assertDerivedTransaction(d.tx, principal, true);
  for (const file of ['prisma/migrations/20261215_081500_area3_pr25_derived_jobs/migration.sql',
    'docs/areas/20261215-pr25-derived-jobs-rollback.sql']) {
    const sql = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(sql, /current_setting\('port'\)::int IS DISTINCT FROM 5432/); assert.doesNotMatch(sql, /inet_server_port/);
    assert.match(sql, /current_database\(\)='io_staging_finanzas' AND current_user='io_staging_finanzas'/);
    assert.match(sql, /current_database\(\)='railway' AND current_user='postgres'/);
    assert.match(sql, /current_setting\('transaction_read_only'\)<>'off'/);
    assert.match(sql, /current_setting\('session_replication_role'\)<>'origin'/);
  }
});

test('current derived revision sorts bigint ledger, not text alias: 9->40 and 18->29 in both environments', async () => {
  const m = new JobDouble().module();
  for (const environment of ['STAGING', 'PRODUCTION']) for (const ledger of [['9', '40'], ['18', '29'], ['9', '19']]) {
    const table = environment === 'STAGING' ? 'public.rentabilidad_get_revisions' : 'public.rentabilidad_production_fast_revisions';
    const graph = environment === 'STAGING' ? 'stage-business-blocks-material-get-v1' : 'production-business-blocks-publication-pin18-v1';
    const tx = { $queryRawUnsafe: async (sql: string, ...args: any[]) => {
      assert.equal(sql, `SELECT v.revision::text AS revision FROM ${table} v WHERE v.graph=$1 ORDER BY v.revision DESC LIMIT 1`);
      assert.deepEqual(args, [graph]);
      return [{ revision: [...ledger].sort((a, b) => BigInt(a) > BigInt(b) ? -1 : 1)[0] }];
    } };
    assert.equal(await m.currentDerivedRevision(tx, environment, graph), ledger[1]);
  }
});
