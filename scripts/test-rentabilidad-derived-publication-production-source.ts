import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { randomUUID } from 'node:crypto';
import { detailPrincipalSchema, type DetailPrincipal } from '../lib/rentabilidad/detail-cache';

const root = process.cwd();
const graph = 'production-business-blocks-publication-pin18-v1';
const principal: DetailPrincipal = { actorId: 3, principalId: 3, isImpersonating: false, globalReadOnly: false };
type Jobs = Pick<typeof import('../lib/rentabilidad/derived-publication-jobs'), 'requestDerivedPublication'>;
class ProductionDouble {
  phase = 'COMPLETED'; revision = '31'; desired = 1; generation = 1;
  sourceHash = 'a'.repeat(64); completedHash: string | null = this.sourceHash;
  sourceRevision = this.revision; installed = true; active = true; superseded = false;
  lease: string | null = null; attempts = 0; nativeReads = 0; prepared = 0;
  isolation = 'read committed'; port = 5432; db = 'railway'; user = 'postgres';
  statements: string[] = []; enqueueCalls: boolean[] = [];
  async query(sql: string, ...args: unknown[]) {
    this.statements.push(sql);
    assert.match(sql, /LIMIT\b/);
    if (sql.includes('current_database()')) return [{ db: this.db, usr: this.user, ro: 'off', isolation: this.isolation, replication: 'origin', port: this.port }];
    if (sql.includes('usuarios_admin')) return this.active ? [{ id: 3 }] : [];
    if (sql.includes('to_regclass')) return [{ installed: this.installed }];
    if (sql.includes('pg_advisory_xact_lock')) return [{ locked: '' }];
    if (sql.includes('FROM public.rentabilidad_production_fast_revisions')) {
      assert.match(sql, /ORDER BY v\.revision DESC LIMIT 1/); return [{ revision: this.revision }];
    }
    if (sql.includes('rentabilidad_derived.enqueue')) {
      assert.equal(args[0], this.revision);
      const invalidated = sql.includes('::bigint,true'); this.enqueueCalls.push(invalidated);
      if (invalidated) { this.desired++; this.phase = 'RUNTIME'; this.attempts = 0; this.lease = null; }
      return [{ id: '00000000-0000-4000-8000-000000000031' }];
    }
    if (sql.includes("checkpoint#>>'{runtime,sourceHash}'")) {
      assert.match(sql, /FROM rentabilidad_derived\.publication_jobs/);
      assert.match(sql, /NOT superseded AND phase='COMPLETED' AND generation=desired_generation/);
      assert.match(sql, /lease_token IS NULL AND lease_expires_at IS NULL/);
      return this.phase === 'COMPLETED' && !this.superseded && this.generation === this.desired && !this.lease ? [{ sourceHash: this.completedHash }] : [];
    }
    if (sql.startsWith('SELECT phase')) return [{ phase: this.phase, superseded: this.superseded }];
    throw Error('UNEXPECTED_SQL');
  }
  async execute(sql: string) {
    this.statements.push(sql);
    assert.match(sql, /^UPDATE rentabilidad_derived\.publication_jobs SET phase=resume_phase/);
    if (this.phase === 'ERROR' && !this.lease) { this.phase = 'RUNTIME'; this.attempts = 0; }
    return 0;
  }
  load() {
    const double = this;
    const mocks: Record<string, unknown> = {
      'node:crypto': { randomUUID },
      './detail-cache': { detailPrincipalSchema },
      './fast-summary': { GET_GRAPH: 'stage-business-blocks-material-get-v1', PRODUCTION_GET_GRAPH: graph },
      './detail-cache-store': {
        detailCacheEnvironment: () => 'PRODUCTION',
        assertDetailCacheWrite: (_environment: string, p: DetailPrincipal) => {
          if (p.actorId !== 3 || p.principalId !== 3 || p.globalReadOnly || p.isImpersonating) throw Error('FORBIDDEN');
        },
      },
      '../prisma': { prisma: {
        $transaction: async (fn: (tx: { $queryRawUnsafe: typeof double.query; $executeRawUnsafe: typeof double.execute }) => Promise<unknown>, options: { isolationLevel: string; timeout: number; maxWait: number }) => {
          assert.deepEqual(JSON.parse(JSON.stringify(options)), { isolationLevel: 'ReadCommitted', timeout: 15000, maxWait: 5000 });
          const before = { desired: double.desired, phase: double.phase, attempts: double.attempts, lease: double.lease, enqueueCalls: [...double.enqueueCalls] };
          try { return await fn({ $queryRawUnsafe: double.query.bind(double), $executeRawUnsafe: double.execute.bind(double) }); }
          catch (error) { Object.assign(double, before); throw error; }
        },
      } },
      './production-runtime-adapter': { loadProductionRuntimeAdapter: async () => ({
        readProductionRuntimeSource: async () => { double.nativeReads++; return { revision: double.sourceRevision, sourceHash: double.sourceHash }; },
        prepareProductionRuntimePresentations: async () => { double.prepared++; throw Error('PREPARATION_FORBIDDEN'); },
      }) },
    };
    const box: { exports: Jobs } = { exports: { requestDerivedPublication: async () => { throw Error('MODULE_NOT_LOADED'); } } };
    const code = ts.transpileModule(fs.readFileSync(path.join(root, 'lib/rentabilidad/derived-publication-jobs.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(code, { module: box, exports: box.exports, require(name: string) {
      assert(Object.hasOwn(mocks, name), `CLOSED_IMPORT:${name}`); return mocks[name];
    }, Buffer, Error, console });
    return box.exports;
  }
}
test('COMPLETED Production same source is idempotent and reads only its native pin', async () => {
  const d = new ProductionDouble(), jobs = d.load();
  assert.deepEqual(JSON.parse(JSON.stringify(await jobs.requestDerivedPublication(3, principal))), { pending: false, revision: '31', phase: 'COMPLETED' });
  assert.equal(d.nativeReads, 1); assert.equal(d.prepared, 0); assert.equal(d.desired, 1);
  assert.deepEqual(d.enqueueCalls, [false]);
});
test('COMPLETED same revision changed pin requeues RUNTIME exactly once, duplicates preserve pending generation and attempts', async () => {
  const d = new ProductionDouble(), jobs = d.load(); d.sourceHash = 'b'.repeat(64);
  assert.equal((await jobs.requestDerivedPublication(3, principal)).pending, true);
  assert.equal(d.phase, 'RUNTIME'); assert.equal(d.desired, 2); assert.equal(d.revision, '31');
  d.attempts = 3; d.lease = 'live-worker';
  await jobs.requestDerivedPublication(3, principal);
  assert.equal(d.nativeReads, 1); assert.equal(d.desired, 2); assert.equal(d.attempts, 3); assert.equal(d.lease, 'live-worker');
  assert.deepEqual(d.enqueueCalls, [false, true, false]); assert.equal(d.prepared, 0);
});
test('COMPLETED missing source checkpoint recovers conservatively without fabricating a source hash', async () => {
  const d = new ProductionDouble(); d.completedHash = null;
  assert.equal((await d.load().requestDerivedPublication(3, principal)).phase, 'RUNTIME');
  assert.equal(d.desired, 2); assert.equal(d.completedHash, null); assert.equal(d.prepared, 0);
});
test('pending/detail/summary/runtime/error never prepare, compare sources or reset pending retries on duplicate request', async () => {
  for (const phase of ['DETAIL', 'SUMMARY', 'RUNTIME', 'ERROR']) {
    const d = new ProductionDouble(); d.phase = phase; d.attempts = 3; d.lease = 'live-worker';
    assert.equal((await d.load().requestDerivedPublication(3, principal)).pending, true);
    assert.equal(d.desired, 1); assert.equal(d.attempts, 3); assert.equal(d.lease, 'live-worker');
    assert.equal(d.nativeReads, 0); assert.equal(d.prepared, 0);
  }
});
test('source revision drift and malformed native pin reject and rollback queue writes', async () => {
  for (const failure of ['revision', 'hash']) {
    const d = new ProductionDouble(); if (failure === 'revision') d.sourceRevision = '32'; else d.sourceHash = 'invalid';
    await assert.rejects(d.load().requestDerivedPublication(3, principal), /DERIVED_SOURCE_CHANGED/);
    assert.equal(d.desired, 1); assert.equal(d.phase, 'COMPLETED'); assert.deepEqual(d.enqueueCalls, []);
  }
});
test('native owner, identity, port, isolation and installation guards still fail closed before pin comparison', async () => {
  const mutations = [
    (d: ProductionDouble) => { d.active = false; }, (d: ProductionDouble) => { d.installed = false; },
    (d: ProductionDouble) => { d.port = 34880; }, (d: ProductionDouble) => { d.db = 'io_staging_finanzas'; },
    (d: ProductionDouble) => { d.user = 'other'; }, (d: ProductionDouble) => { d.isolation = 'read uncommitted'; },
  ];
  for (const change of mutations) {
    const d = new ProductionDouble(); change(d); await assert.rejects(d.load().requestDerivedPublication(3, principal));
    assert.equal(d.nativeReads, 0); assert.deepEqual(d.enqueueCalls, []);
  }
  for (const p of [{ ...principal, actorId: 4 }, { ...principal, principalId: 4 }, { ...principal, isImpersonating: true }, { ...principal, globalReadOnly: true }]) {
    const d = new ProductionDouble();
    // Intentionally malformed runtime inputs are not a typed owner-3 principal.
    await assert.rejects(async () => Reflect.apply(d.load().requestDerivedPublication, undefined, [p.actorId, p]));
    assert.equal(d.nativeReads, 0); assert.deepEqual(d.enqueueCalls, []);
  }
});
test('DDL covers exactly the native annual Dacast bank pin and rollback removes its ALWAYS AFTER trigger', () => {
  const sql = fs.readFileSync(path.join(root, 'prisma/migrations/20261215_081500_area3_pr25_derived_jobs/migration.sql'), 'utf8');
  const inverse = fs.readFileSync(path.join(root, 'docs/areas/20261215-pr25-derived-jobs-rollback.sql'), 'utf8');
  assert.match(sql, /AFTER INSERT OR UPDATE OR DELETE ON public\.movimientos_bancarios/);
  assert.match(sql, /ENABLE ALWAYS TRIGGER rentabilidad_derived_dacast_bank/);
  assert.match(sql, /IF env='PRODUCTION' THEN/);
  assert.match(sql, /lower\(OLD\.tercero\) LIKE '%dacast%'/); assert.match(sql, /lower\(NEW\.tercero\) LIKE '%dacast%'/);
  for (const field of ['id', 'fecha_operacion', 'fecha_valor', 'importe', 'tercero', 'conciliado', 'factura_id', 'duplicado_de_id']) {
    assert(sql.includes(`OLD.${field}`)); assert(sql.includes(`NEW.${field}`));
  }
  assert.match(sql, /ORDER BY v\.revision DESC LIMIT 1/);
  assert.match(sql, /enqueue\(rev,true\)/);
  assert.match(inverse, /DROP TRIGGER IF EXISTS rentabilidad_derived_dacast_bank ON public\.movimientos_bancarios/);
  assert.match(inverse, /DROP FUNCTION IF EXISTS rentabilidad_derived\.after_dacast_bank_change\(\)/);
  assert.doesNotMatch(sql, /CREATE OR REPLACE|SECURITY DEFINER|DISABLE TRIGGER|UPDATE public\.|DELETE FROM public\./);
});
