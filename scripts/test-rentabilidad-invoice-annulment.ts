import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { InvoiceIntakeError, type GraphEvidence } from '../lib/rentabilidad/invoice-helpers';
import { createInvoiceAnnulmentStore, runAnnulmentSaga, validateAnnulInput, type AnnulInput, type AnnulmentDependencies, type AnnulmentRow } from '../lib/rentabilidad/invoice-annulment-store';
import type { GraphAdapter, GraphMoveDTO } from '../lib/rentabilidad/invoice-annulment-graph';
import type { InvoiceQuery } from '../lib/rentabilidad/invoice-permissions';

const receiptId = '11111111-1111-4111-8111-111111111111';
const requestId = '22222222-2222-4222-8222-222222222222';
const base: AnnulInput = { receiptId, requestId, reason: 'Anular recepción documental incorrecta', expectedVersion: 'v1' };
const path = 'STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/DACAST/2026/10/2026-10-01_231328_' + 'b'.repeat(64) + '.pdf';
const target = path.replace(/\/([^/]+)$/, '/_anuladas/$1');
const sourceUrl = 'https://tenant.sharepoint.com/sites/finanzas/Documentos/' + path;
const evidence: GraphEvidence = { driveId: 'drive', itemId: 'item', authenticatedWebUrl: sourceUrl.replace(path, target) };
const source = () => ({ receiptId, receiptState: 'COMPLETE', receiptInvoiceId: 'new', invoiceId: 'new', replacementInvoiceId: 'old', periodVersion: 4,
  providerKey: 'DACAST', serviceMonth: '2026-10', driveId: 'drive', itemId: 'item', webUrl: sourceUrl, storagePath: path, fileHash: 'b'.repeat(64), invoiceState: 'VALIDADA', sourceVersion: 'v1' });
const str = (value: unknown): string => z.string().parse(value);
const nullable = (value: unknown): string | null => z.string().nullable().parse(value);
class SqlFake {
  row: AnnulmentRow | null = null; src = source(); old = { id: 'old', state: 'RECHAZADA', version: 'old-v1', number: '231001' };
  before = 'VALIDADA'; chain = 2; allowed = true; checkpointLoss = false; latestVersion = 4; latestInvoice = 'new'; latestReceipt = receiptId;
  markerLoss = false; markerAuditLoss = false; accessAllowed = true; runtimeAllowed = true; omitMoveAttempted = false;
  audits: string[] = []; accessCalls = 0; runtimeCalls = 0;
  calls: Array<{ sql: string; args: unknown[] }> = []; oldUpdates = 0; sourceReads = 0; authorityCalls: string[] = [];
  private tail: Promise<void> = Promise.resolve();
  readonly deps: AnnulmentDependencies = {
    runtime: () => { this.runtimeCalls++; if (!this.runtimeAllowed) throw new InvoiceIntakeError('INVOICE_STAGING_REQUIRED', 404); },
    authority: async operation => { this.authorityCalls.push(operation); if (!this.allowed) throw new InvoiceIntakeError('INVOICE_ACCESS_REVOKED', 403); return 7; },
    access: async (_query, actor) => { this.accessCalls++; assert.equal(actor, 7); if (!this.allowed || !this.accessAllowed) throw new InvoiceIntakeError('INVOICE_ACCESS_DENIED', 403); },
    identity: async () => undefined,
    transaction: async fn => {
      const predecessor = this.tail; let unlock: () => void = () => undefined;
      this.tail = new Promise<void>(resolve => { unlock = resolve; }); await predecessor;
      const oldRow = this.row ? structuredClone(this.row) : null, oldSrc = structuredClone(this.src), oldOld = structuredClone(this.old), updates = this.oldUpdates;
      const oldAudits = [...this.audits];
      try { return await fn(this.query); }
      catch (error) { this.row = oldRow; this.src = oldSrc; this.old = oldOld; this.oldUpdates = updates; this.audits = oldAudits; throw error; }
      finally { unlock(); }
    },
  };
  readonly query: InvoiceQuery = async (sql, args = []) => {
    assert.ok(Array.isArray(args), 'InvoiceQuery receives one argument array, never variadic values');
    this.calls.push({ sql, args: [...args] });
    const max = Math.max(0, ...[...sql.matchAll(/\$(\d+)/g)].map(match => Number(match[1])));
    assert.equal(args.length, max, 'SQL placeholder count must match argument array');
    if (sql.startsWith('SELECT pg_advisory')) return [{ locked: '' }];
    if (sql.includes('FROM pg_trigger')) return [{ count: this.chain }];
    if (sql.startsWith('SELECT') && sql.includes('FROM public.rentabilidad_invoice_annulments')) {
      if (sql.includes('request_id=$1')) return this.row?.requestId === args[0] ? [this.checkedRowAliases(sql)] : [];
      if (sql.includes('receipt_id=$1')) return this.row?.receiptId === args[0] ? [{ id: this.row.id }] : [];
      return this.row?.id === args[0] && this.row.actorId === args[1] ? [this.checkedRowAliases(sql)] : [];
    }
    if (sql.includes('FROM public.rentabilidad_invoice_receipts')) { this.sourceReads++; return [{ ...this.src }]; }
    if (sql.includes('FROM public.rentabilidad_invoice_periods')) return [{ version: this.latestVersion, invoiceId: this.latestInvoice, receiptId: this.latestReceipt }];
    if (sql.includes('FROM public.rentabilidad_invoice_audit')) return [{ detail: { oldInvoiceId: 'old', newInvoiceId: 'new', before: this.before, after: 'RECHAZADA' } }];
    if (sql.startsWith('SELECT') && sql.includes('FROM public.facturas_recibidas')) return [{ ...this.old }];
    if (sql.startsWith('INSERT INTO public.rentabilidad_invoice_annulments')) {
      assert.ok(sql.includes('RETURNING') && sql.includes('AS "receiptId"'));
      assert.ok(sql.includes('move_attempted AS "moveAttempted"'));
      this.row = { id: str(args[0]), receiptId: str(args[1]), requestId: str(args[2]), actorId: z.number().parse(args[3]), reason: str(args[4]), requestHash: str(args[5]), state: 'MOVE_PENDING', moveAttempted: false,
        invoiceId: str(args[6]), replacementInvoiceId: nullable(args[7]), sourceVersion: str(args[8]), sourceInvoiceState: str(args[9]), sourcePeriodVersion: z.number().parse(args[10]),
        sourceProviderKey: z.enum(['DACAST']).parse(args[11]), sourceServiceMonth: str(args[12]), sourceContextHash: str(args[13]), originalDriveId: str(args[14]), originalItemId: str(args[15]),
        originalPath: str(args[16]), annulledPath: str(args[17]), sourceWebUrl: str(args[18]), sourceFileHash: str(args[19]), substitutedInvoiceId: nullable(args[20]),
        substitutedPreviousState: nullable(args[21]), substitutedSourceVersion: nullable(args[22]), graphMoveId: null, graphTargetPath: null, graphTargetName: null, graphWebUrl: null };
      return [{ ...this.row }];
    }
    if (sql.startsWith('INSERT INTO public.rentabilidad_invoice_annulment_audit')) {
      assert.ok(this.row); const detail = z.object({ reason: z.string(), requestId: z.string() }).parse(JSON.parse(str(args[3])));
      assert.equal(args[0], this.row.id); assert.equal(args[1], this.row.actorId);
      assert.equal(detail.reason, this.row.reason); assert.equal(detail.requestId, this.row.requestId);
      const action = str(args[2]); assert.equal(this.audits.includes(action), false, 'Audit action is unique');
      if (action === 'MOVE_REQUESTED') {
        assert.equal(this.row.state, 'MOVE_PENDING'); assert.equal(this.row.moveAttempted, true);
        if (this.markerAuditLoss) throw new Error('simulated marker audit failure');
      }
      this.audits.push(action); return [{ id: 'audit' }];
    }
    if (sql.startsWith('UPDATE public.rentabilidad_invoice_annulments SET move_attempted=true')) {
      assert.ok(this.row); assert.equal(this.row.id, args[0]); assert.equal(this.row.state, 'MOVE_PENDING'); assert.equal(this.row.moveAttempted, false);
      assert.ok(sql.includes("AND state='MOVE_PENDING' AND move_attempted=false RETURNING"));
      assert.ok(sql.includes('move_attempted AS "moveAttempted"'));
      assert.equal(sql.includes('updated_at='), false, 'Marker is the only mutation');
      if (this.markerLoss) throw new Error('simulated marker failure');
      this.row = { ...this.row, moveAttempted: true }; return [{ ...this.row }];
    }
    if (sql.startsWith('UPDATE public.rentabilidad_invoice_annulments SET state=$1')) {
      if (this.checkpointLoss) throw new Error('simulated checkpoint transport failure');
      assert.ok(this.row); assert.equal(this.row.state, 'MOVE_PENDING');
      this.row = { ...this.row, state: z.enum(['MOVED', 'REVIEW_REQUIRED']).parse(args[0]), graphMoveId: str(args[1]), graphTargetPath: str(args[2]), graphTargetName: str(args[3]), graphWebUrl: str(args[4]) };
      return [{ ...this.row }];
    }
    if (sql.startsWith('UPDATE public.rentabilidad_invoice_annulments SET state=\'COMPLETE\'')) {
      assert.ok(this.row); assert.equal(this.row.state, 'MOVED'); this.row = { ...this.row, state: 'COMPLETE' }; return [{ ...this.row }];
    }
    if (sql.startsWith('UPDATE public.facturas_recibidas SET estado=\'RECHAZADA\'')) {
      assert.equal(args[0], 'new'); assert.equal(args[1], this.src.sourceVersion); assert.equal(args[4], this.src.invoiceState);
      this.src.invoiceState = 'RECHAZADA'; this.src.sourceVersion = 'annulled-v2'; return [{ id: 'new' }];
    }
    if (sql.startsWith('UPDATE public.facturas_recibidas SET estado=$1')) {
      assert.equal(args[1], 'old'); assert.equal(args[2], this.old.version); assert.equal(this.old.state, 'RECHAZADA');
      this.old.state = str(args[0]); this.old.version = 'restored-v2'; this.oldUpdates++; return [{ id: 'old' }];
    }
    throw new Error('Unimplemented native SQL: ' + sql);
  };
  private checkedRowAliases(sql: string) {
    assert.ok(sql.includes('receipt_id::text AS "receiptId"')); assert.ok(sql.includes('request_id::text AS "requestId"'));
    assert.ok(sql.includes('move_attempted AS "moveAttempted"')); assert.ok(sql.includes('LIMIT 1 FOR UPDATE')); assert.ok(this.row);
    if (this.omitMoveAttempted) { const { moveAttempted, ...legacy } = this.row; return legacy; }
    return { ...this.row };
  }
  store() { return createInvoiceAnnulmentStore(this.deps); }
}
const rejects = async (fn: Promise<unknown>, code: string) => assert.rejects(fn, (error: unknown) => error instanceof InvoiceIntakeError && error.code === code);
function graph(log: boolean[] = []): GraphAdapter {
  return async (dto: GraphMoveDTO, recoverOnly: boolean, beforeMove) => {
    assert.deepEqual(Object.keys(dto).sort(), ['annulmentId', 'driveId', 'fileHash', 'itemId', 'sourcePath', 'sourceWebUrl', 'targetPath'].sort());
    assert.equal(dto.sourcePath, path); assert.equal(dto.targetPath, target); assert.equal(dto.itemId, 'item'); log.push(recoverOnly);
    if (!recoverOnly) { assert.ok(beforeMove); await beforeMove(); } return evidence;
  };
}
async function moved(fake: SqlFake) {
  const store = fake.store(); const reservation = await store.reserve(7, base);
  await store.checkpoint(7, reservation.row, evidence); return { store, stale: reservation.row };
}
async function main(): Promise<void> {
  let count = 0;
  validateAnnulInput(base); assert.throws(() => validateAnnulInput({ ...base, reason: 'x' })); count++;
  const happy = new SqlFake(); const log: boolean[] = [];
  const result = await runAnnulmentSaga(7, base, happy.store(), graph(log));
  assert.equal(result.ok, true); assert.equal(result.status, 'ANULADA'); assert.equal(result.authenticatedWebUrl, evidence.authenticatedWebUrl);
  assert.equal(result.restoredInvoiceId, 'old'); assert.equal(happy.old.state, 'VALIDADA'); assert.equal(happy.oldUpdates, 1);
  assert.equal(happy.src.invoiceState, 'RECHAZADA'); assert.deepEqual(log, [false]); assert.equal(happy.row?.moveAttempted, true);
  assert.deepEqual(happy.audits, ['RESERVED', 'MOVE_REQUESTED', 'MOVED', 'FINALIZED']); count++;
  const dacast = new SqlFake(); dacast.before = 'RECHAZADA'; await runAnnulmentSaga(7, base, dacast.store(), graph());
  assert.equal(dacast.old.number, '231001'); assert.equal(dacast.old.state, 'RECHAZADA'); assert.equal(dacast.oldUpdates, 0); assert.equal(dacast.old.version, 'old-v1'); count++;
  const concurrent = new SqlFake(); const store = concurrent.store();
  const [a, b] = await Promise.all([store.reserve(7, base), store.reserve(7, base)]);
  assert.equal(a.row.id, b.row.id); assert.equal(a.fresh, true); assert.equal(b.fresh, false); assert.equal(concurrent.sourceReads, 1); count++;
  await rejects(store.reserve(7, { ...base, reason: 'Otro motivo distinto' }), 'INVOICE_REQUEST_ID_REUSED');
  await rejects(store.reserve(7, { ...base, expectedVersion: 'v2' }), 'INVOICE_REQUEST_ID_REUSED');
  await rejects(store.reserve(8, base), 'INVOICE_ACCESS_REVOKED'); assert.equal(concurrent.sourceReads, 1); count++;
  const stale = new SqlFake(); const staleRun = await moved(stale); const complete = await staleRun.store.finalize(7, staleRun.stale);
  assert.equal(complete.status, 'ANULADA'); const replay = await staleRun.store.finalize(7, staleRun.stale);
  assert.deepEqual(replay.audit.actions, ['IDEMPOTENT']); assert.equal(stale.oldUpdates, 1); count++;
  const skipped = new SqlFake(); await moved(skipped); const skippedLog: boolean[] = [];
  await runAnnulmentSaga(7, base, skipped.store(), graph(skippedLog)); await runAnnulmentSaga(7, base, skipped.store(), graph(skippedLog));
  assert.deepEqual(skippedLog, []); assert.equal(skipped.row?.moveAttempted, false); assert.equal(skipped.audits.includes('MOVE_REQUESTED'), false); count++;
  const changed = new SqlFake(); const changedRun = await moved(changed); changed.src.sourceVersion = 'v2';
  await rejects(changedRun.store.finalize(7, changedRun.stale), 'INVOICE_ANNULMENT_SOURCE_CHANGED'); assert.equal(changed.oldUpdates, 0); count++;
  const oldChanged = new SqlFake(); const oldRun = await moved(oldChanged); oldChanged.old.version = 'old-v2';
  await rejects(oldRun.store.finalize(7, oldRun.stale), 'INVOICE_ANNULMENT_REPLACEMENT_CHANGED'); count++;
  const later = new SqlFake(); const laterRun = await moved(later); later.latestVersion = 5; later.latestInvoice = 'posterior';
  await rejects(laterRun.store.finalize(7, laterRun.stale), 'INVOICE_ANNULMENT_POSTERIOR_RECEIPT'); assert.equal(later.src.invoiceState, 'VALIDADA'); count++;
  const accounted = new SqlFake(); accounted.src.invoiceState = 'CONTABILIZADA';
  await rejects(accounted.store().reserve(7, base), 'INVOICE_ANNULMENT_ACCOUNTED_FORBIDDEN'); count++;
  const unexpected = new SqlFake(); const unexpectedRun = await moved(unexpected); unexpected.src.invoiceState = 'PENDIENTE_REVISION';
  await rejects(unexpectedRun.store.finalize(7, unexpectedRun.stale), 'INVOICE_ANNULMENT_SOURCE_CHANGED'); count++;
  const revoked = new SqlFake(); const revStore = revoked.store(); const reserved = await revStore.reserve(7, base); revoked.allowed = false;
  const checkpoint = await revStore.checkpoint(7, reserved.row, evidence); assert.equal(checkpoint.state, 'MOVED');
  await rejects(revStore.finalize(7, reserved.row), 'INVOICE_ACCESS_REVOKED'); assert.equal(revoked.src.invoiceState, 'VALIDADA'); count++;
  const lost = new SqlFake(); lost.checkpointLoss = true;
  await assert.rejects(runAnnulmentSaga(7, base, lost.store(), graph()), (error: unknown) => error instanceof InvoiceIntakeError && error.recoverable && error.receiptId === receiptId && error.code === 'INVOICE_ANNULMENT_CHECKPOINT_RECOVERY_REQUIRED');
  assert.equal(lost.row?.state, 'MOVE_PENDING'); lost.checkpointLoss = false; const recover: boolean[] = [];
  await runAnnulmentSaga(7, base, lost.store(), graph(recover)); assert.deepEqual(recover, [true]); count++;
  const forensic = new SqlFake(); const throwsGraph: GraphAdapter = async () => { throw new InvoiceIntakeError('GRAPH_UNCERTAIN', 502, true, receiptId, evidence); };
  await rejects(runAnnulmentSaga(7, base, forensic.store(), throwsGraph), 'INVOICE_ANNULMENT_GRAPH_UNCERTAIN'); assert.equal(forensic.row?.state, 'REVIEW_REQUIRED');
  await rejects(runAnnulmentSaga(7, base, forensic.store(), graph()), 'INVOICE_ANNULMENT_REVIEW_REQUIRED'); count++;
  const immutable = new SqlFake(); const immutableRun = await moved(immutable); const original = structuredClone(immutable.row);
  await rejects(immutableRun.store.checkpoint(7, immutableRun.stale, { ...evidence, itemId: 'another-item' }), 'INVOICE_ANNULMENT_GRAPH_ID_CONFLICT');
  await rejects(immutableRun.store.checkpoint(7, immutableRun.stale, { ...evidence, authenticatedWebUrl: evidence.authenticatedWebUrl + '?token=secret' }), 'INVOICE_ANNULMENT_GRAPH_EVIDENCE_INVALID');
  assert.deepEqual(immutable.row, original); count++;
  const broken = new SqlFake(); const brokenRun = await moved(broken); broken.chain = 1;
  await rejects(brokenRun.store.finalize(7, brokenRun.stale), 'INVOICE_PUBLICATION_CHAIN_REQUIRED'); assert.equal(broken.src.invoiceState, 'VALIDADA'); count++;
  happy.chain = 1; assert.ok(happy.row); await rejects(happy.store().finalize(7, happy.row), 'INVOICE_PUBLICATION_CHAIN_REQUIRED'); count++;
  const noOwn = new SqlFake(); // no source actor ownership check: a live authorized actor may annul another actor's active receipt.
  const noOwnResult = await noOwn.store().reserve(7, base); assert.equal(noOwnResult.row.actorId, 7);
  assert.equal(noOwn.calls.some(call => call.sql.includes('r.actor_id')), false); assert.ok(noOwn.authorityCalls.every(op => op === 'annul')); count++;
  const independent = new SqlFake(); independent.src.replacementInvoiceId = null;
  const independentResult = await runAnnulmentSaga(7, base, independent.store(), graph());
  assert.equal(independentResult.restoredInvoiceId, null); assert.equal(independent.oldUpdates, 0); count++;
  const wrongVersion = new SqlFake();
  await rejects(wrongVersion.store().reserve(7, { ...base, expectedVersion: 'v2' }), 'INVOICE_ANNULMENT_VERSION_CONFLICT'); count++;
  const wrongAudit = new SqlFake(); wrongAudit.before = 'CONTABILIZADA';
  await rejects(wrongAudit.store().reserve(7, base), 'INVOICE_ANNULMENT_REPLACEMENT_AUDIT_INVALID'); count++;
  const laterReserve = new SqlFake(); laterReserve.latestVersion = 5;
  await rejects(laterReserve.store().reserve(7, base), 'INVOICE_ANNULMENT_POSTERIOR_RECEIPT'); count++;
  const preflight = new SqlFake(); const preflightLog: boolean[] = []; let preflightCalls = 0, firstPatches = 0;
  const failBeforeMarker: GraphAdapter = async (dto, recoverOnly, beforeMove) => {
    preflightLog.push(recoverOnly); if (++preflightCalls === 1) throw new InvoiceIntakeError('INVOICE_B1_PINS_REQUIRED', 503);
    assert.equal(recoverOnly, false); assert.ok(beforeMove); await beforeMove(); firstPatches++; return evidence;
  };
  await rejects(runAnnulmentSaga(7, base, preflight.store(), failBeforeMarker), 'INVOICE_ANNULMENT_GRAPH_UNCERTAIN');
  assert.equal(preflight.row?.moveAttempted, false); assert.equal(firstPatches, 0);
  await runAnnulmentSaga(7, base, preflight.store(), failBeforeMarker);
  assert.deepEqual(preflightLog, [false, false]); assert.equal(firstPatches, 1); count++;
  const responseLost = new SqlFake(); const lostLog: boolean[] = []; let lostPatches = 0;
  const loseResponse: GraphAdapter = async (_dto, recoverOnly, beforeMove) => {
    lostLog.push(recoverOnly); if (recoverOnly) return evidence;
    assert.ok(beforeMove); await beforeMove(); assert.equal(responseLost.row?.moveAttempted, true); lostPatches++;
    throw new Error('PATCH succeeded; response lost');
  };
  await rejects(runAnnulmentSaga(7, base, responseLost.store(), loseResponse), 'INVOICE_ANNULMENT_GRAPH_UNCERTAIN');
  assert.equal(responseLost.row?.moveAttempted, true); assert.equal(responseLost.row?.state, 'MOVE_PENDING');
  await runAnnulmentSaga(7, base, responseLost.store(), loseResponse);
  assert.deepEqual(lostLog, [false, true]); assert.equal(lostPatches, 1); assert.equal(responseLost.audits.filter(a => a === 'MOVE_REQUESTED').length, 1); count++;
  for (const failure of ['update', 'audit']) {
    const failedMarker = new SqlFake(); failedMarker.markerLoss = failure === 'update'; failedMarker.markerAuditLoss = failure === 'audit'; let patches = 0;
    const markingGraph: GraphAdapter = async (_dto, recoverOnly, beforeMove) => {
      assert.equal(recoverOnly, false); assert.ok(beforeMove); await beforeMove(); patches++; return evidence;
    };
    await rejects(runAnnulmentSaga(7, base, failedMarker.store(), markingGraph), 'INVOICE_ANNULMENT_GRAPH_UNCERTAIN');
    assert.equal(patches, 0); assert.equal(failedMarker.row?.moveAttempted, false); assert.deepEqual(failedMarker.audits, ['RESERVED']);
    failedMarker.markerLoss = false; failedMarker.markerAuditLoss = false;
    await runAnnulmentSaga(7, base, failedMarker.store(), markingGraph); assert.equal(patches, 1); count++;
  }
  const markerRace = new SqlFake(); const raceStore = markerRace.store(); const raceRow = (await raceStore.reserve(7, base)).row;
  const races = await Promise.allSettled([raceStore.markMoveAttempt(7, raceRow), raceStore.markMoveAttempt(7, raceRow)]);
  assert.equal(races.filter(r => r.status === 'fulfilled').length, 1); assert.equal(races.filter(r => r.status === 'rejected').length, 1);
  assert.equal(markerRace.row?.moveAttempted, true); assert.equal(markerRace.audits.filter(a => a === 'MOVE_REQUESTED').length, 1);
  await rejects(raceStore.markMoveAttempt(7, raceRow), 'INVOICE_ANNULMENT_MOVE_ATTEMPT_CONFLICT'); count++;
  const nonPending = new SqlFake(); const nonPendingRun = await moved(nonPending);
  await rejects(nonPendingRun.store.markMoveAttempt(7, nonPendingRun.stale), 'INVOICE_ANNULMENT_MOVE_ATTEMPT_CONFLICT');
  assert.equal(nonPending.row?.moveAttempted, false); count++;
  for (const failure of ['runtime', 'authority', 'access', 'actor']) {
    const deniedMarker = new SqlFake(); const deniedStore = deniedMarker.store(); const deniedRow = (await deniedStore.reserve(7, base)).row;
    const runtimeCalls = deniedMarker.runtimeCalls, accessCalls = deniedMarker.accessCalls;
    deniedMarker.runtimeAllowed = failure !== 'runtime'; deniedMarker.allowed = failure !== 'authority'; deniedMarker.accessAllowed = failure !== 'access';
    await rejects(deniedStore.markMoveAttempt(failure === 'actor' ? 8 : 7, deniedRow), failure === 'runtime' ? 'INVOICE_STAGING_REQUIRED' : failure === 'access' ? 'INVOICE_ACCESS_DENIED' : 'INVOICE_ACCESS_REVOKED');
    assert.equal(deniedMarker.row?.moveAttempted, false); assert.deepEqual(deniedMarker.audits, ['RESERVED']);
    assert.equal(deniedMarker.runtimeCalls, runtimeCalls + 1); assert.ok(deniedMarker.authorityCalls.every(op => op === 'annul'));
    assert.equal(deniedMarker.accessCalls, accessCalls + (failure === 'access' ? 1 : 0)); count++;
  }
  const legacy = new SqlFake(); const legacyStore = legacy.store(); await legacyStore.reserve(7, base); legacy.omitMoveAttempted = true;
  const legacyReservation = await legacyStore.reserve(7, base); assert.equal(legacyReservation.row.moveAttempted, false); count++;
  const alreadyMoved = new SqlFake(); const alreadyMovedGraph: GraphAdapter = async (_dto, recoverOnly, _beforeMove) => {
    assert.equal(recoverOnly, false); return evidence; // Graph independently proves the exact target, so no marker is needed.
  };
  await runAnnulmentSaga(7, base, alreadyMoved.store(), alreadyMovedGraph);
  assert.equal(alreadyMoved.row?.moveAttempted, false); assert.deepEqual(alreadyMoved.audits, ['RESERVED', 'MOVED', 'FINALIZED']); count++;
  const migration = readFileSync(new URL('../prisma/migrations/20261217_220000_invoice_annulment_staging/migration.sql', import.meta.url), 'utf8');
  const rollback = readFileSync(new URL('../prisma/migrations/20261217_220000_invoice_annulment_staging/rollback.sql', import.meta.url), 'utf8');
  for (const token of ['ENABLE ALWAYS TRIGGER invoice_annulment_audit_guard', 'IMMUTABLE_SNAPSHOT', 'STATE_REGRESSION', 'LIVE_ACTOR_REQUIRED', 'substituted_source_version', 'REVOKE ALL', "aud.detail->>'before'", "OLD.state IN ('COMPLETE','REVIEW_REQUIRED')",
    'move_attempted boolean NOT NULL DEFAULT false', 'INVOICE_ANNULMENT_MOVE_ATTEMPT_INVALID', 'OLD.move_attempted AND NOT NEW.move_attempted', "(to_jsonb(NEW)-'move_attempted') IS DISTINCT FROM (to_jsonb(OLD)-'move_attempted')",
    "NEW.action='MOVE_REQUESTED' AND n.state='MOVE_PENDING' AND n.move_attempted", "action_name IN ('RESERVED','MOVE_REQUESTED','FINALIZED')", "r.state='COMPLETE'", 'CREATE UNIQUE INDEX rentabilidad_invoice_receipts_unique_pdf', 'CREATE UNIQUE INDEX rentabilidad_invoice_receipts_unique_identity', 'CLOUD_101']) assert.ok(migration.includes(token), token);
  assert.ok(rollback.includes('ACCESS EXCLUSIVE MODE')); assert.ok(rollback.includes('ROLLBACK_FORBIDDEN_EVIDENCE_EXISTS'));
  assert.equal(/\bDELETE FROM\b|\bTRUNCATE\b/.test(rollback), false); assert.equal(/inet_server_port\s*\(/.test(migration + rollback), false);
  console.log(`PASS ${count} offline tests executing native store SQL branches with strict transactional fake (no database or Graph requests).`);
  console.log('PASS static migration contract checks only; PostgreSQL DDL/triggers were NOT executed or certified.');
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
