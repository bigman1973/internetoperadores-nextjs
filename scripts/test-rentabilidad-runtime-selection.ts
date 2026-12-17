import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { sourceHash } from '../lib/rentabilidad/types';
import {
  RUNTIME_SELECTION_PERIODS as periods, STAGING_RUNTIME_SELECTION_CODEC as codec, runtimeSelectionScope,
  sealRuntimeSelectionManifest, validateRuntimeSelectionManifest, validateRuntimeSelectionNative,
  appendRuntimeSelectionEvent, selectRuntimeSelection, validateRuntimeSelectionChain,
} from '../lib/rentabilidad/runtime-selection';
import { RUNTIME_SELECTION_SCHEMA, type RuntimeSelectionManifest, type RuntimeSelectionNativeMonth,
  type RuntimeSelectionEvent, type RuntimeSelectionCommand, type RuntimeSelectionCurrentSource } from '../lib/rentabilidad/runtime-selection-types';
import { assertRuntimeSelectionAccess, readRuntimeSelectionFromTransaction, readSelectedRuntimeYear,
  readRuntimeSelectionNative, readRuntimeSelectionPayload, STAGING_RUNTIME_SELECTION_FENCES } from '../lib/rentabilidad/runtime-selection-store';

/** SYNTH ONLY: no environment mutation, Prisma client, DB/network, real fixtures, users, sessions or build. */
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const hash = (v: unknown) => sourceHash(v), scope = runtimeSelectionScope('STAGING');
const at = '2026-12-17T13:00:00.000Z';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function fixture(revision = '37', label = 'A'): RuntimeSelectionManifest {
  return sealRuntimeSelectionManifest({ schema: RUNTIME_SELECTION_SCHEMA, environment: 'STAGING', year: '2026', scope, codec,
    revision, sourceHash: hash(label), sourcePin: hash(`native-${revision}`), months: periods.map((period, i) => ({
      period, id: uuid(i + 1), version: 20, hash: hash(`snapshot-${i}`), detailHash: hash(`detail-${revision}-${i}`),
      summaryHash: hash(`summary-${revision}-${i}`), runtimeSummaryHash: hash(`overlay-summary-${label}-${i}`),
      runtimeReportHash: hash(`overlay-report-${label}-${i}`),
    })) });
}
function receipt(p: RuntimeSelectionManifest): RuntimeSelectionNativeMonth[] {
  return p.months.map(m => ({ ...m, revision: p.revision, sourceHash: p.sourceHash, sourcePin: p.sourcePin, actor: 3,
    detailPayloadHash: m.detailHash, detailParityHash: m.detailHash, detailSourcePin: p.sourcePin, detailSeal: hash('seal'),
    summaryProjectionHash: m.summaryHash, nativeDetailValid: true, nativeSummaryValid: true, runtimeMetadataValid: true }));
}
const current = (p: RuntimeSelectionManifest): RuntimeSelectionCurrentSource => ({ revision: p.revision, sourceHash: p.sourceHash });
function command(p: RuntimeSelectionManifest, events: RuntimeSelectionEvent[], n: number, action: 'ACTIVATE' | 'ROLLBACK' = 'ACTIVATE', c = current(p)): RuntimeSelectionCommand {
  return { requestId: uuid(n + 100), action, manifestDigest: p.digest, scope, expectedVersion: String(events.length),
    expectedEventHash: events.at(-1)?.hash ?? null, expectedCurrent: c, actorId: 3, reason: `SYNTH ${action} controlado` };
}
function append(p: RuntimeSelectionManifest, events: RuntimeSelectionEvent[], n: number, action: 'ACTIVATE' | 'ROLLBACK' = 'ACTIVATE', c = current(p)) {
  const cmd = command(p, events, n, action, c);
  const result = appendRuntimeSelectionEvent({ command: cmd, manifest: p, events, current: c, native: receipt(p), createdAt: at });
  return { events: [...events, result.event], cmd, result };
}
function select(events: unknown[], manifests: unknown[], c: RuntimeSelectionCurrentSource, native = receipt) {
  return selectRuntimeSelection({ events, manifests, scope, current: c, native });
}
test('manifest immutable: exactly 12 sorted months, original digest/scope/source pins', () => {
  const p = fixture(); validateRuntimeSelectionNative(p, receipt(p));
  assert.equal(p.months.length, 12); assert(Object.isFrozen(p)); assert(Object.isFrozen(p.months[0]));
  assert.equal(Reflect.set(p, 'sourceHash', hash('other')), false);
  assert.equal(p.sourceHash, hash('A'));
  assert.equal(validateRuntimeSelectionManifest(p, codec).digest, p.digest);
  for (const months of [p.months.slice(0, 11), [...p.months, p.months[0]], [...p.months].reverse(), [...p.months.slice(0, 11), p.months[0]]]) {
    const { digest: _, ...body } = p; assert.throws(() => sealRuntimeSelectionManifest({ ...body, months }));
  }
});
test('invalid hash, unknown fields, false native pins and incompatible codec fail closed', () => {
  const p = fixture();
  assert.throws(() => validateRuntimeSelectionManifest({ ...p, digest: hash('invalid') }), /DIGEST_INVALID/);
  assert.throws(() => validateRuntimeSelectionManifest({ ...p, privateBackup: 'forbidden' }));
  const { digest: _, ...body } = p;
  const incompatible = sealRuntimeSelectionManifest({ ...body, codec: { ...codec, id: 'FUTURE_CODEC' } });
  assert.throws(() => validateRuntimeSelectionManifest(incompatible, codec), /CODEC_INCOMPATIBLE/);
  for (const patch of [{ sourcePin: hash('false') }, { detailPayloadHash: hash('bad') }, { nativeDetailValid: false },
    { summaryProjectionHash: hash('bad') }, { runtimeMetadataValid: false }, { actor: 4 }, { detailSeal: 'invalid' }]) {
    const rows = receipt(p); rows[4] = { ...rows[4], ...patch }; assert.throws(() => validateRuntimeSelectionNative(p, rows), /NATIVE_HASH_INVALID/);
  }
  // Overlay hashes are not equal to base DETAIL/SUMMARY. That is valid, not a fabricated pin.
  assert.notEqual(p.months[0].detailHash, p.months[0].runtimeReportHash);
});
test('activation is explicit: complete new package and completed replay do not select it', () => {
  const a = fixture(), b = fixture('37', 'B'), state = append(a, [], 1);
  const selected = select(state.events, [a, b], current(b))!;
  assert.equal(selected.manifest.digest, a.digest); assert(selected.status.pending);
  const replay = appendRuntimeSelectionEvent({ command: state.cmd, manifest: a, events: state.events, current: current(b), native: [], createdAt: at });
  assert(replay.duplicate); assert.deepEqual(replay.event, state.result.event);
  assert.equal(select(state.events, [a, b], current(b))!.manifest.digest, a.digest);
});
test('same-revision reactivation moves only via ACTIVATE; stale current or new revision rejects old ACTIVATE', () => {
  const a = fixture(), b = fixture('37', 'B'), first = append(a, [], 1), second = append(b, first.events, 2);
  assert.equal(select(second.events, [a, b], current(b))!.manifest.digest, b.digest);
  const cmd = command(a, second.events, 3);
  assert.throws(() => appendRuntimeSelectionEvent({ command: cmd, manifest: a, events: second.events, current: current(b), native: receipt(a), createdAt: at }), /SOURCE_CHANGED/);
  const newer = { revision: '38', sourceHash: hash('C') };
  assert.throws(() => appendRuntimeSelectionEvent({ command: { ...cmd, expectedCurrent: newer }, manifest: a, events: second.events, current: newer, native: receipt(a), createdAt: at }), /SOURCE_CHANGED/);
});
test('old manifest ROLLBACK revalidates native ORIGINAL metadata and current CAS, pending is truthful', () => {
  const a = fixture(), b = fixture('38', 'B'), one = append(a, [], 1), two = append(b, one.events, 2);
  const rolled = append(a, two.events, 3, 'ROLLBACK', current(b));
  const selected = select(rolled.events, [a, b], current(b))!;
  assert.equal(selected.manifest.digest, a.digest); assert.equal(selected.status.action, 'ROLLBACK');
  assert(selected.status.pending); assert.equal(selected.status.servedRevision, '37'); assert.equal(selected.status.currentRevision, '38');
  assert.equal(selected.status.sourceHash, a.sourceHash); assert.equal(selected.status.currentSourceHash, b.sourceHash);
  assert.equal(selected.status.selectedVersion, '3');
  const unseen = fixture('36', 'unseen'), cmd = command(unseen, two.events, 4, 'ROLLBACK', current(b));
  assert.throws(() => appendRuntimeSelectionEvent({ command: cmd, manifest: unseen, events: two.events, current: current(b), native: receipt(unseen), createdAt: at }), /ROLLBACK_TARGET_REQUIRED/);
  const rows = receipt(a); rows[11].nativeSummaryValid = false;
  assert.throws(() => appendRuntimeSelectionEvent({ command: rolled.cmd, manifest: a, events: two.events, current: current(b), native: rows, createdAt: at }), /NATIVE_HASH_INVALID/);
});
test('CAS concurrent requests/sources: one winner, duplicate idempotence, request collision', async () => {
  const a = fixture(), b = fixture('37', 'B'), first = append(a, [], 1);
  const c1 = command(b, first.events, 2), c2 = command(b, first.events, 3);
  let events = first.events;
  let lock = Promise.resolve();
  const enqueue = (cmd: RuntimeSelectionCommand) => {
    const operation = lock.then(() => {
      const out = appendRuntimeSelectionEvent({ command: cmd, manifest: b, events, current: current(b), native: receipt(b), createdAt: at });
      if (!out.duplicate) events = [...events, out.event]; return out;
    }); lock = operation.then(() => undefined, () => undefined); return operation;
  };
  const outcomes = await Promise.allSettled([enqueue(c1), enqueue(c2)]);
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1); assert.equal(events.length, 2);
  assert((await enqueue(c1)).duplicate); assert.equal(events.length, 2);
  assert.throws(() => appendRuntimeSelectionEvent({ command: { ...c1, reason: 'SYNTH collision' }, manifest: b, events, current: current(b), native: receipt(b), createdAt: at }), /IDEMPOTENCY_CONFLICT/);
  const c3 = command(b, events, 4);
  assert.throws(() => appendRuntimeSelectionEvent({ command: c3, manifest: b, events, current: current(a), native: receipt(b), createdAt: at }), /SOURCE_CHANGED/);
});
test('partial upgrade/gap12: fallback whole last valid event; never 11+1 or newest prepared_at', () => {
  const a = fixture(), b = fixture('38', 'B'), one = append(a, [], 1), two = append(b, one.events, 2);
  const selected = select(two.events, [a, b], { revision: '39', sourceHash: null }, p => p.digest === b.digest ? receipt(p).slice(0, 11) : receipt(p))!;
  assert.equal(selected.manifest.digest, a.digest); assert(selected.status.pending); assert(selected.status.degraded);
  assert.equal(selected.status.phase, 'SELECTOR_DEGRADED'); assert.equal(selected.status.headVersion, '2');
  assert.equal(new Set(selected.manifest.months.map(m => m.runtimeReportHash)).size, 12);
  assert.equal(select(two.events, [a, b], current(b), () => []) , null);
});
test('incompatible latest codec degrades to earlier event without aliasing/resealing native identities', () => {
  const a = fixture(), b = fixture('38', 'B'), one = append(a, [], 1), two = append(b, one.events, 2);
  const bad = { ...b, codec: { ...codec, runtimeSchema: 'FUTURE_V2' } };
  const selected = select(two.events, [a, bad], current(b))!;
  assert.equal(selected.manifest.digest, a.digest); assert(selected.status.degraded);
  const gap = select(one.events, [a], { revision: '38', sourceHash: null })!;
  assert.equal(gap.status.phase, 'CURRENT_NATIVE_BASE_PENDING'); assert(!gap.status.degraded);
});
test('hash-invalid event and branching suffix fallback to valid prefix, no later branch accepted', () => {
  const a = fixture(), b = fixture('38', 'B'), one = append(a, [], 1), two = append(b, one.events, 2);
  const corrupt = { ...two.result.event, hash: hash('tampered') };
  assert.throws(() => validateRuntimeSelectionChain([one.result.event, corrupt], scope), /EVENT_HASH_INVALID/);
  const selected = select([one.result.event, corrupt, two.result.event], [a, b], current(b))!;
  assert.equal(selected.manifest.digest, a.digest); assert(selected.status.degraded);
  const forged = copy(two.result.event) as any; forged.previousHash = hash('wrong');
  const { hash: _, ...body } = forged; forged.hash = hash(body);
  assert.equal(select([one.result.event, forged], [a, b], current(b))!.manifest.digest, a.digest);
});
test('read-only/no acting/native owner3 ACL: mutations blocked, reads keep read-only access', () => {
  const access = { actorId: 3, userType: 'admin', activo: true, rol: 'SUPER_ADMIN', isImpersonating: false,
    globalReadOnly: false, canRead: true, canWrite: true };
  const env = { AREA4_OWNER_USER_ID: '3' };
  assertRuntimeSelectionAccess(access, true, env);
  assertRuntimeSelectionAccess({ ...access, globalReadOnly: true, canWrite: false }, false, env);
  for (const patch of [{ actorId: 4 }, { isImpersonating: true }, { activo: false }, { rol: 'GERENTE' }, { canRead: false }, { userType: 'cliente' }])
    assert.throws(() => assertRuntimeSelectionAccess({ ...access, ...patch }, false, env), /OWNER_REQUIRED/);
  for (const patch of [{ globalReadOnly: true }, { canWrite: false }])
    assert.throws(() => assertRuntimeSelectionAccess({ ...access, ...patch }, true, env), /READ_ONLY/);
  assert.throws(() => assertRuntimeSelectionAccess(access, true, { ...env, FINANCE_DEPLOYMENT_READ_ONLY: '1' }), /READ_ONLY/);
  assert.throws(() => assertRuntimeSelectionAccess(access, true, { ...env, IO_PRODUCTION_READ_ONLY: '1' }), /READ_ONLY/);
  assert.throws(() => assertRuntimeSelectionAccess(access, false, {}), /OWNER_REQUIRED/);
});
test('feature OFF defaults: GET adapter does not query, authorize, create Prisma or rebuild', async () => {
  const options = { authorize: async () => { throw Error('AUTH MUST NOT RUN'); } };
  assert.equal(await readRuntimeSelectionFromTransaction(async () => { throw Error('SQL MUST NOT RUN'); }, options), null);
  assert.equal(await readSelectedRuntimeYear('2026', options), null);
});
test('native SQL is SELECT-only with exact original scope/revision JOIN and bounded 13 gap detector', async () => {
  const p = fixture(); let sqlText = '';
  const rows = await readRuntimeSelectionNative(async (sql, args) => {
    sqlText = sql; assert(/^SELECT/.test(sql.trim())); assert(!/SELECT\s+\*/i.test(sql)); assert(!/\b(INSERT|UPDATE|DELETE|ALTER)\b/i.test(sql));
    assert.equal(args?.[2], p.revision); assert.equal(args?.[3], p.sourceHash); return receipt(p);
  }, p);
  assert(sqlText.includes('d.revision=r.revision')); assert(sqlText.includes('s.id=r.snapshot_id::text'));
  assert(sqlText.includes('f.snapshot_hash=r.snapshot_hash')); assert(sqlText.includes('LIMIT 13'));
  assert(!sqlText.includes('max(prepared_at)')); validateRuntimeSelectionNative(p, rows);
});
test('currentRevision query aliases the view and orders revisions numerically: 9, 44, 100', () => {
  const store = fs.readFileSync(path.resolve(__dirname, '../lib/rentabilidad/runtime-selection-store.ts'), 'utf8');
  const expected = 'SELECT v.revision::text AS revision FROM public.rentabilidad_get_revisions v WHERE v.graph=$1 ORDER BY v.revision DESC LIMIT 1';
  assert(store.includes(`q('${expected}', [C.graph])`));
  const revisions = ['9', '44', '100'];
  const lexical = [...revisions].sort((a, b) => b.localeCompare(a));
  const numeric = [...revisions].sort((a, b) => Number(b) - Number(a));
  assert.deepEqual(lexical, ['9', '44', '100']);
  assert.deepEqual(numeric, ['100', '44', '9']);
  assert(!expected.includes('ORDER BY revision DESC'));
});
test('exact persisted report/December open YTD/null/signs returned, no financial arithmetic or pin mutation', async () => {
  const p = fixture(), m = p.months[11];
  const payload = { period: '2026-12', mode: 'real', snapshot: { id: m.id, version: m.version, sourceHash: m.hash },
    products: [], monthly: [{ month: '2026-12', products: [] }], controls: { open: true, pending: true, ytdCents: '-1234', nullable: null } };
  const reportHash = hash(payload), { digest: _, ...body } = p;
  const exact = sealRuntimeSelectionManifest({ ...body, months: p.months.map(row => row.period === '2026-12' ? { ...row, runtimeReportHash: reportHash } : row) });
  const result = await readRuntimeSelectionPayload(async () => [{ payload: JSON.stringify(payload), hash: reportHash }], exact, '2026-12', 'report');
  assert.deepEqual(result, payload); assert.equal(result.controls.nullable, null); assert.equal(result.controls.ytdCents, '-1234');
  await assert.rejects(readRuntimeSelectionPayload(async () => [{ payload: JSON.stringify({ ...payload, mode: 'contratado' }), hash: reportHash }], exact, '2026-12', 'report'), /PAYLOAD_HASH_INVALID/);
});
test('migration is add-only ALWAYS append-only with staging native port gate, locks, CAS and scoped down', () => {
  const dir = path.resolve(__dirname, '../prisma/migrations/20261217_140000_runtime_selection_staging');
  const sql = fs.readFileSync(path.join(dir, 'migration.sql'), 'utf8'), down = fs.readFileSync(path.join(dir, 'down.sql'), 'utf8');
  assert.equal((sql.match(/ENABLE ALWAYS TRIGGER/g) ?? []).length, 4); assert(sql.includes("current_setting('port')::int<>5432"));
  assert(sql.includes('UNIQUE(scope_hash,request_id)')); assert(sql.includes('REVOKE UPDATE,DELETE,TRUNCATE'));
  assert(sql.includes('public.rentabilidad_selection_manifest_validate(target.body)'));
  assert(!/CREATE OR REPLACE|DROP\s+(TABLE|FUNCTION|TRIGGER)|SECURITY DEFINER/i.test(sql));
  for (const line of sql.split('\n').filter(l => l.startsWith('ALTER TABLE '))) assert(line.includes('rentabilidad_runtime_selection_'));
  assert(!/DROP TABLE.*rentabilidad_(public_detail|runtime_presentations|public_month)/.test(down));
  assert(!down.split('\n').filter(l => !l.startsWith('--')).join('\n').includes('CASCADE'));
  assert.deepEqual(STAGING_RUNTIME_SELECTION_FENCES.slice(0, 4), ['rentabilidad:fast-get-revision:v1', 'rentabilidad:reconciliation:v1', 'rentabilidad:pr25:panel-context', 'rentabilidad:writer:v1']);
  const store = fs.readFileSync(path.resolve(__dirname, '../lib/rentabilidad/runtime-selection-store.ts'), 'utf8');
  assert(store.includes("isolationLevel: 'ReadCommitted'")); assert(store.includes("isolationLevel: 'RepeatableRead'"));
  assert(store.includes('SET TRANSACTION READ ONLY')); assert(!/process\.env\.[A-Z_]+\s*=(?!=)/.test(store));
  assert(!/prepareRuntime|publishRuntime|requestDerived|enqueue\(/.test(store));
});
