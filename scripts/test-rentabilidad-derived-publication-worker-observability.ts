import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadVM, root, principal, env } from './test-rentabilidad-derived-publication-jobs';

// Synthetic offline integration: no DB/session/provider, no real worker invocation.
const SECRET = 'SYNTHETIC_PRIVATE_PAYLOAD';
const periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
function harness(options: { idle?: boolean; claimError?: unknown; publishError?: unknown; throwingSink?: boolean; latePreparation?: boolean } = {}) {
  const records: Record<string, unknown>[] = [], calls: string[] = [], failures: unknown[] = [];
  let now = 1, publishes = 0;
  const lease = { environment: 'STAGING', phase: 'DETAIL', revision: '40', checkpoint: {}, id: SECRET, token: SECRET };
  const detail = { environment: 'STAGING', revision: '40', sourcePin: 'b'.repeat(64),
    rows: periods.map(period => ({ period, reportHash: 'c'.repeat(64), report: { body: SECRET } })) };
  const worker = loadVM('lib/rentabilidad/derived-publication-worker.ts', {
    './derived-publication-jobs': {
      claimDerivedPublication: async () => { calls.push('claim'); now += 4;
        if ('claimError' in options) throw options.claimError;
        return options.idle ? null : lease; },
      guardDerivedPublication: async () => { calls.push('fence'); },
      sanitizedDerivedError: () => 'DERIVED_FAILED',
      failDerivedPublication: async (_principal: unknown, actual: unknown, error: unknown) => {
        assert.equal(actual, lease); failures.push(error); calls.push('fail'); },
    },
    './detail-cache-store': {
      prepareDetailCacheYear: async () => { calls.push('prepare'); now += 10; return detail; },
      publishDetailCacheYear: async (actual: unknown, p: unknown, fence: (tx: object) => Promise<void>, chunk: { offset: number }) => {
        assert.equal(actual, detail); assert.equal(p, principal); assert.equal(chunk.offset, 0);
        calls.push('publish'); publishes++; await fence({}); now += 6;
        if ('publishError' in options) throw options.publishError;
      },
    },
  }, env, {
    Date: class extends Date { static now() { return options.latePreparation && calls.includes('prepare') ? 135_001 : 1; } },
    performance: { now: () => now },
    process: { env, memoryUsage: () => ({ rss: 1024, heapUsed: 256, heapTotal: 512, private: SECRET }) },
    console: { info: (text: string) => { records.push(JSON.parse(text)); if (options.throwingSink) throw Error(SECRET); } },
  });
  return { records, calls, failures, run: () => worker.runDerivedPublicationWorker(principal), publishes: () => publishes };
}
function privateRecords(records: Record<string, unknown>[]) {
  const keys = ['event', 'correlationId', 'stage', 'phase', 'durationMs', 'rssBytes', 'heapUsedBytes', 'heapTotalBytes', 'result', 'errorClass', 'errorCode'].sort();
  for (const row of records) { assert.deepEqual(Object.keys(row).sort(), keys); assert.equal(row.rssBytes, 1024); }
  assert.equal(JSON.stringify(records).includes(SECRET), false);
  assert.equal(new Set(records.map(r => r.correlationId)).size, 1);
  assert.match(String(records[0].correlationId), /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
}

test('actual worker: four spans, exact call/guard order, opaque scalar logs and original status', async () => {
  const h = harness(), result = await h.run();
  assert.deepEqual({ ...result }, { status: 'PENDING', pending: true, revision: '40', phase: 'DETAIL' });
  assert.deepEqual(h.calls, ['claim', 'prepare', 'publish', 'fence']);
  assert.deepEqual(h.records.map(r => [r.stage, r.result]), [
    ['RESULT', 'started'], ['CLAIM', 'started'], ['CLAIM', 'ok'], ['PREPARATION', 'started'],
    ['PREPARATION', 'ok'], ['PUBLICATION', 'started'], ['PUBLICATION', 'ok'], ['RESULT', 'ok'],
  ]);
  assert.deepEqual(h.records.filter(r => r.result === 'ok').map(r => r.durationMs), [4, 10, 6, 20]);
  privateRecords(h.records);
});
test('actual worker: IDLE never starts preparation/publication, even when the log sink throws', async () => {
  const h = harness({ idle: true, throwingSink: true });
  assert.deepEqual({ ...await h.run() }, { status: 'IDLE', pending: false });
  assert.deepEqual(h.calls, ['claim']); assert.equal(h.records.length, 4); privateRecords(h.records);
});
test('actual worker: claim failure rethrows the original exception and never enters failure CAS', async () => {
  const error = Object.assign(Error(SECRET), { code: 'P1001' }), h = harness({ claimError: error, throwingSink: true });
  await assert.rejects(h.run, e => e === error);
  assert.deepEqual(h.calls, ['claim']); assert.deepEqual(h.failures, []);
  assert.equal(h.records[2].errorClass, 'Error'); assert.equal(h.records[2].errorCode, 'P1001'); privateRecords(h.records);
});
test('actual worker: publication failure retains the error object for original failure CAS and marks phase failed', async () => {
  const error = Object.assign(Error(SECRET), { code: 'P2028', meta: { sql: SECRET } }), h = harness({ publishError: error, throwingSink: true });
  assert.equal((await h.run()).status, 'ERROR'); assert.equal(h.failures[0], error);
  assert.deepEqual(h.records.slice(-2).map(r => [r.stage, r.result, r.errorCode]), [['PUBLICATION', 'failed', 'P2028'], ['RESULT', 'failed', 'P2028']]);
  privateRecords(h.records);
});
test('actual worker: unchanged preparation threshold rejects before publication and records PREPARATION failure', async () => {
  const h = harness({ latePreparation: true }); assert.equal((await h.run()).status, 'ERROR');
  assert.equal(h.publishes(), 0); assert.equal(h.records.some(r => r.stage === 'PUBLICATION'), false);
  assert.equal(h.records.find(r => r.stage === 'PREPARATION' && r.result === 'failed')?.errorClass, 'Error');
  privateRecords(h.records);
});
test('critical budget/fence/timer text remains byte-identical to staging 92007e5f', () => {
  const file = 'lib/rentabilidad/derived-publication-worker.ts';
  const old = execFileSync('git', ['show', `92007e5fcb05f14bf3546719a8b1ec27e96fff0e:${file}`], { cwd: root, encoding: 'utf8' });
  const current = fs.readFileSync(path.join(root, file), 'utf8');
  const take = (text: string, start: string, end: string) => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)));
  for (const [start, end] of [
    ['const BUDGET_MS', '/** Only durable'],
    ['  const publicationReserve', '  const phase = async'],
    ['      timer = setTimeout', '\n    })]);'],
  ]) assert.equal(take(current, start, end), take(old, start, end));
  const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const baseConfig = JSON.parse(execFileSync('git', ['show', '92007e5f:vercel.json'], { cwd: root, encoding: 'utf8' }));
  assert.deepEqual(config.crons, baseConfig.crons);
  assert.deepEqual(config.git.deploymentEnabled, {
    'feat/pr25-clasificacion-memoria-20261215': false,
    'feat/pr25-clasificaciones-20261216': false,
  });
});
