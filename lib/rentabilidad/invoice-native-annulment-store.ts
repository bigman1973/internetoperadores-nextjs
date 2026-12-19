import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { InvoiceIntakeError, type GraphEvidence } from './invoice-native-helpers';
import { assertInvoiceIdentity, assertInvoiceProviderAuthority, assertInvoiceRuntime, invoiceLiveAccess, type InvoiceQuery } from './invoice-native-permissions';
import { assertInvoiceNativeInstallation, invoiceNativeSourceRevision } from './invoice-native-installation';
import { invoiceNativeDestinationContext } from './invoice-native-context';
import { INVOICE_PROVIDER_KEYS } from './invoice-native-types';
import type { GraphAdapter, GraphMoveDTO } from './invoice-native-annulment-graph';

export type AnnulmentState = 'MOVE_PENDING' | 'MOVED' | 'COMPLETE' | 'REVIEW_REQUIRED';
export interface AnnulInput { receiptId: string; requestId: string; reason: string; expectedVersion?: string }
export interface AnnulmentResponse {
  ok: true; status: 'ANULADA'; requestId: string; receiptId: string; restoredInvoiceId: string | null;
  authenticatedWebUrl: string; pendingPublication: true;
  anulada: true; audit: { annulmentId: string; state: AnnulmentState; actions: string[] }; pendingpublication: true;
}
const rowSchema = z.object({
  id: z.string(), receiptId: z.string(), requestId: z.string(), actorId: z.number().int(), reason: z.string(), requestHash: z.string(),
  state: z.enum(['MOVE_PENDING', 'MOVED', 'COMPLETE', 'REVIEW_REQUIRED']), invoiceId: z.string(), replacementInvoiceId: z.string().nullable(),
  moveAttempted: z.boolean().default(false),
  sourceRevision: z.string(), sourceVersion: z.string(), sourceInvoiceState: z.string(), sourcePeriodVersion: z.number().int(), sourceProviderKey: z.enum(INVOICE_PROVIDER_KEYS),
  sourceServiceMonth: z.string(), sourceContextHash: z.string(), originalDriveId: z.string(), originalItemId: z.string(),
  originalPath: z.string(), annulledPath: z.string(), sourceWebUrl: z.string(), sourceFileHash: z.string(),
  graphMoveId: z.string().nullable(), graphTargetPath: z.string().nullable(), graphTargetName: z.string().nullable(), graphWebUrl: z.string().nullable(),
  substitutedInvoiceId: z.string().nullable(), substitutedPreviousState: z.string().nullable(), substitutedSourceVersion: z.string().nullable(),
});
export type AnnulmentRow = z.infer<typeof rowSchema>;
export interface AnnulmentStore {
  reserve(actorId: number, input: AnnulInput): Promise<{ row: AnnulmentRow; fresh: boolean; move: GraphMoveDTO }>;
  markMoveAttempt(actorId: number, row: AnnulmentRow): Promise<AnnulmentRow>;
  checkpoint(actorId: number, row: AnnulmentRow, evidence: GraphEvidence, review?: boolean): Promise<AnnulmentRow>;
  finalize(actorId: number, row: AnnulmentRow): Promise<AnnulmentResponse>;
}
export interface AnnulmentDependencies {
  transaction<T>(fn: (query: InvoiceQuery) => Promise<T>): Promise<T>;
  runtime(): void;
  authority(operation: 'annul'): Promise<number>;
  access(query: InvoiceQuery, actorId: number): Promise<unknown>;
  identity(query: InvoiceQuery): Promise<void>;
}
const columns = `id::text AS "id",receipt_id::text AS "receiptId",request_id::text AS "requestId",actor_id AS "actorId",reason,
 request_hash AS "requestHash",state,move_attempted AS "moveAttempted",invoice_id AS "invoiceId",replacement_invoice_id AS "replacementInvoiceId",
 source_revision::text AS "sourceRevision",source_version AS "sourceVersion",source_invoice_state AS "sourceInvoiceState",source_period_version AS "sourcePeriodVersion",
 source_provider_key AS "sourceProviderKey",source_service_month AS "sourceServiceMonth",source_context_hash AS "sourceContextHash",
 original_drive_id AS "originalDriveId",original_item_id AS "originalItemId",original_path AS "originalPath",annulled_path AS "annulledPath",
 source_web_url AS "sourceWebUrl",source_file_hash AS "sourceFileHash",graph_move_id AS "graphMoveId",graph_target_path AS "graphTargetPath",
 graph_target_name AS "graphTargetName",graph_web_url AS "graphWebUrl",substituted_invoice_id AS "substitutedInvoiceId",
 substituted_previous_state AS "substitutedPreviousState",substituted_source_version AS "substitutedSourceVersion"`;
const sourceSchema = z.object({ receiptId: z.string(), receiptState: z.string(), invoiceId: z.string(), receiptInvoiceId: z.string(),
  replacementInvoiceId: z.string().nullable(), periodVersion: z.number().int(), providerKey: z.enum(INVOICE_PROVIDER_KEYS), serviceMonth: z.string(),
  driveId: z.string(), itemId: z.string(), webUrl: z.string(), storagePath: z.string(), fileHash: z.string(), invoiceState: z.string(), sourceVersion: z.string() });
const sourceSql = `SELECT r.id::text AS "receiptId",r.state AS "receiptState",r.invoice_id AS "receiptInvoiceId",p.invoice_id AS "invoiceId",
 p.replacement_invoice_id AS "replacementInvoiceId",p.version AS "periodVersion",r.provider_key AS "providerKey",r.service_month AS "serviceMonth",
 r.drive_id AS "driveId",r.item_id AS "itemId",r.authenticated_web_url AS "webUrl",r.storage_path AS "storagePath",r.file_hash AS "fileHash",
 f.estado::text AS "invoiceState",f.updated_at::text AS "sourceVersion"
 FROM rentabilidad_intake_native.invoice_receipts r JOIN rentabilidad_intake_native.invoice_periods p ON p.receipt_id=r.id
 JOIN public.facturas_recibidas f ON f.id=p.invoice_id WHERE r.id=$1::uuid LIMIT 1 FOR UPDATE OF r,p,f`;
const restoredStates = ['VALIDADA', 'PENDIENTE_REVISION', 'RECHAZADA'];
const fail = (code: string, status = 409): never => { throw new InvoiceIntakeError(code, status); };
const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const requestHash = (actorId: number, input: AnnulInput): string => hash({ actorId, receiptId: input.receiptId, requestId: input.requestId, reason: input.reason.trim(), expectedVersion: input.expectedVersion ?? null });
export function validateAnnulInput(input: AnnulInput): void {
  if (!input || typeof input !== 'object') fail('INVOICE_ANNULMENT_INVALID', 400);
  for (const [value, code] of [[input.receiptId, 'INVOICE_RECEIPT_INVALID'], [input.requestId, 'INVOICE_REQUEST_ID_INVALID']]) {
    if (typeof value !== 'string' || !z.string().uuid().safeParse(value).success) fail(code, 400);
  }
  if (typeof input.reason !== 'string' || input.reason.trim().length < 3 || input.reason.trim().length > 1000) fail('INVOICE_ANNULMENT_REASON_INVALID', 400);
  if (input.expectedVersion !== undefined && (typeof input.expectedVersion !== 'string' || !input.expectedVersion.trim() || input.expectedVersion.length > 120)) fail('INVOICE_VERSION_INVALID', 400);
}
function targetPath(path: string, provider: string, month: string): string {
  const d=invoiceNativeDestinationContext(),name=path.split('/').at(-1)!;
  if(d.providerKey!==provider||d.serviceMonth!==month||path!==`${d.folderPath}/${name}`||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||! /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.pdf$/.test(name)||name.includes('..'))fail('INVOICE_ANNULMENT_PATH_INVALID');
  return `${d.annulledFolderPath}/${name}`;
}
function webUrl(value: string): URL {
  let url: URL; try { url = new URL(value); } catch { return fail('INVOICE_ANNULMENT_GRAPH_EVIDENCE_INVALID'); }
  if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.sharepoint\.com$/i.test(url.hostname) || url.port || url.username || url.password || url.search || url.hash ||
      /[\\\x00-\x20\x7f]/.test(value) || /%(2f|5c|25|00)/i.test(value)) fail('INVOICE_ANNULMENT_GRAPH_EVIDENCE_INVALID');
  return url;
}
function checkEvidence(row: AnnulmentRow, evidence: GraphEvidence): void {
  if (evidence.driveId !== row.originalDriveId || evidence.itemId !== row.originalItemId) fail('INVOICE_ANNULMENT_GRAPH_ID_CONFLICT');
  const source = webUrl(row.sourceWebUrl), moved = webUrl(evidence.authenticatedWebUrl);
  let sourcePath: string, movedPath: string;
  try { sourcePath = decodeURIComponent(source.pathname); movedPath = decodeURIComponent(moved.pathname); } catch { return fail('INVOICE_ANNULMENT_GRAPH_EVIDENCE_INVALID'); }
  if (!sourcePath.endsWith(`/${row.originalPath}`) || moved.origin !== source.origin ||
      movedPath !== sourcePath.slice(0, -row.originalPath.length) + row.annulledPath) fail('INVOICE_ANNULMENT_GRAPH_EVIDENCE_INVALID');
}
function moveDto(row: AnnulmentRow): GraphMoveDTO {
  return { driveId: row.originalDriveId, itemId: row.originalItemId, sourcePath: row.originalPath, targetPath: row.annulledPath,
    sourceWebUrl: row.sourceWebUrl, fileHash: row.sourceFileHash, annulmentId: row.id };
}
async function lock(query: InvoiceQuery, key: string): Promise<void> { await query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1', [key]); }
async function audit(query: InvoiceQuery, row: AnnulmentRow, actorId: number, action: string, detail: object): Promise<void> {
  await query('INSERT INTO rentabilidad_intake_native.invoice_annulment_audit(annulment_id,actor_id,action,detail) VALUES($1::uuid,$2,$3,$4::jsonb) RETURNING id::text',
    [row.id, actorId, action, JSON.stringify({ ...detail, reason: row.reason, requestId: row.requestId })]);
}
async function readRow(query: InvoiceQuery, id: string, actorId: number): Promise<AnnulmentRow> {
  const rows = await query(`SELECT ${columns} FROM rentabilidad_intake_native.invoice_annulments WHERE id=$1::uuid AND actor_id=$2 LIMIT 1 FOR UPDATE`, [id, actorId]);
  if (rows.length !== 1) fail('INVOICE_ANNULMENT_REQUIRED');
  return rowSchema.parse(rows[0]);
}
async function latestCheck(query: InvoiceQuery, s: z.infer<typeof sourceSchema>): Promise<void> {
  await lock(query, `rentabilidad:invoice-period:${s.providerKey}:${s.serviceMonth}`);
  const latest = await query('SELECT version,invoice_id AS "invoiceId",receipt_id::text AS "receiptId" FROM rentabilidad_intake_native.invoice_periods WHERE provider_key=$1 AND service_month=$2 ORDER BY version DESC LIMIT 1 FOR UPDATE', [s.providerKey, s.serviceMonth]);
  const p = z.object({ version: z.number(), invoiceId: z.string(), receiptId: z.string() }).parse(latest[0]);
  if (p.version !== s.periodVersion || p.invoiceId !== s.invoiceId || p.receiptId !== s.receiptId || s.receiptInvoiceId !== s.invoiceId) fail('INVOICE_ANNULMENT_POSTERIOR_RECEIPT');
}
function sourceCheck(s: z.infer<typeof sourceSchema>): void {
  if (s.receiptState !== 'COMPLETE') fail('INVOICE_ANNULMENT_RECEIPT_COMPLETE_REQUIRED');
  if (s.invoiceState === 'CONTABILIZADA') fail('INVOICE_ANNULMENT_ACCOUNTED_FORBIDDEN');
  if (!['VALIDADA', 'PENDIENTE_REVISION'].includes(s.invoiceState)) fail('INVOICE_ANNULMENT_SOURCE_STATE_INVALID');
}
function response(row: AnnulmentRow, idempotent: boolean): AnnulmentResponse {
  if (!row.graphWebUrl) fail('INVOICE_ANNULMENT_GRAPH_CHECKPOINT_REQUIRED');
  return { ok: true, status: 'ANULADA', requestId: row.requestId, receiptId: row.receiptId, restoredInvoiceId: row.substitutedInvoiceId,
    authenticatedWebUrl: row.graphWebUrl, pendingPublication: true, anulada: true, pendingpublication: true,
    audit: { annulmentId: row.id, state: row.state, actions: idempotent ? ['IDEMPOTENT'] : ['MOVED', 'FINALIZED'] } };
}
/** Test seam exercises the exact native SQL branches; never bypasses guards in the exported native store. */
export function createInvoiceAnnulmentStore(deps: AnnulmentDependencies): AnnulmentStore {
  async function authority(actorId: number): Promise<void> { deps.runtime(); if (await deps.authority('annul') !== actorId) fail('INVOICE_ACCESS_REVOKED', 403); }
  return {
    async reserve(actorId, input) {
      validateAnnulInput(input); await authority(actorId);
      return deps.transaction(async query => {
        await deps.access(query, actorId); await lock(query, `rentabilidad:invoice-annulment-request:${input.requestId}`);
        const prior = await query(`SELECT ${columns} FROM rentabilidad_intake_native.invoice_annulments WHERE request_id=$1::uuid LIMIT 1 FOR UPDATE`, [input.requestId]);
        if (prior.length) {
          const row = rowSchema.parse(prior[0]);
          if (row.actorId !== actorId || row.receiptId !== input.receiptId || row.reason !== input.reason.trim() || row.requestHash !== requestHash(actorId, input)) fail('INVOICE_REQUEST_ID_REUSED');
          return { row, fresh: false, move: moveDto(row) };
        }
        await lock(query, `rentabilidad:invoice-annulment-receipt:${input.receiptId}`);
        const existing = await query('SELECT id::text FROM rentabilidad_intake_native.invoice_annulments WHERE receipt_id=$1::uuid LIMIT 1 FOR UPDATE', [input.receiptId]);
        if (existing.length) fail('INVOICE_ANNULMENT_ALREADY_RESERVED');
        const sources = await query(sourceSql, [input.receiptId]); if (sources.length !== 1) fail('INVOICE_RECEIPT_REQUIRED', 404);
        const s = sourceSchema.parse(sources[0]); sourceCheck(s); await latestCheck(query, s);
        if (input.expectedVersion !== undefined && input.expectedVersion !== s.sourceVersion) fail('INVOICE_ANNULMENT_VERSION_CONFLICT');
        let oldId: string | null = null, before: string | null = null, oldVersion: string | null = null;
        if (s.replacementInvoiceId) {
          const old = await query('SELECT id,estado::text AS state,updated_at::text AS version FROM public.facturas_recibidas WHERE id=$1 LIMIT 1 FOR UPDATE', [s.replacementInvoiceId]);
          if (old.length !== 1) fail('INVOICE_ANNULMENT_REPLACEMENT_REQUIRED');
          const invoice = z.object({ id: z.string(), state: z.string(), version: z.string() }).parse(old[0]);
          if (invoice.state !== 'RECHAZADA') fail('INVOICE_ANNULMENT_REPLACEMENT_STATE_INVALID');
          const replaced = await query("SELECT detail FROM rentabilidad_intake_native.invoice_audit WHERE receipt_id=$1::uuid AND action='REPLACED' AND detail->>'oldInvoiceId'=$2 AND detail->>'newInvoiceId'=$3 ORDER BY created_at DESC LIMIT 2", [s.receiptId, invoice.id, s.invoiceId]);
          if (replaced.length !== 1) fail('INVOICE_ANNULMENT_REPLACEMENT_AUDIT_REQUIRED');
          const detail = z.object({ detail: z.object({ oldInvoiceId: z.string(), newInvoiceId: z.string(), before: z.string(), after: z.string() }) }).parse(replaced[0]).detail;
          if (detail.oldInvoiceId !== invoice.id || detail.newInvoiceId !== s.invoiceId || detail.after !== 'RECHAZADA' || !restoredStates.includes(detail.before)) fail('INVOICE_ANNULMENT_REPLACEMENT_AUDIT_INVALID');
          oldId = invoice.id; before = detail.before; oldVersion = invoice.version;
        }
        const target = targetPath(s.storagePath, s.providerKey, s.serviceMonth); webUrl(s.webUrl);
        const row: AnnulmentRow = { id: randomUUID(), receiptId: s.receiptId, requestId: input.requestId, actorId, reason: input.reason.trim(), requestHash: requestHash(actorId, input),
          sourceRevision:await invoiceNativeSourceRevision(query),state: 'MOVE_PENDING', moveAttempted: false, invoiceId: s.invoiceId, replacementInvoiceId: s.replacementInvoiceId, sourceVersion: s.sourceVersion, sourceInvoiceState: s.invoiceState,
          sourcePeriodVersion: s.periodVersion, sourceProviderKey: s.providerKey, sourceServiceMonth: s.serviceMonth,
          sourceContextHash: hash({ ...s, substitutedInvoiceId: oldId, substitutedPreviousState: before, substitutedSourceVersion: oldVersion }),
          originalDriveId: s.driveId, originalItemId: s.itemId, originalPath: s.storagePath, annulledPath: target, sourceWebUrl: s.webUrl, sourceFileHash: s.fileHash,
          graphMoveId: null, graphTargetPath: null, graphTargetName: null, graphWebUrl: null,
          substitutedInvoiceId: oldId, substitutedPreviousState: before, substitutedSourceVersion: oldVersion };
        const inserted = await query(`INSERT INTO rentabilidad_intake_native.invoice_annulments(id,receipt_id,request_id,actor_id,reason,request_hash,state,invoice_id,replacement_invoice_id,
          source_version,source_invoice_state,source_period_version,source_provider_key,source_service_month,source_context_hash,original_drive_id,original_item_id,
          original_path,annulled_path,source_web_url,source_file_hash,substituted_invoice_id,substituted_previous_state,substituted_source_version,source_revision)
          VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,'MOVE_PENDING',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24::bigint) RETURNING ${columns}`,
          [row.id, row.receiptId, row.requestId, actorId, row.reason, row.requestHash, row.invoiceId, row.replacementInvoiceId, row.sourceVersion, row.sourceInvoiceState,
            row.sourcePeriodVersion, row.sourceProviderKey, row.sourceServiceMonth, row.sourceContextHash, row.originalDriveId, row.originalItemId, row.originalPath,
            row.annulledPath, row.sourceWebUrl, row.sourceFileHash, oldId, before, oldVersion,row.sourceRevision]);
        const saved = rowSchema.parse(inserted[0]); await audit(query, saved, actorId, 'RESERVED', { sourceVersion: row.sourceVersion, before, oldVersion, target });
        return { row: saved, fresh: true, move: moveDto(saved) };
      });
    },
    async markMoveAttempt(actorId, reserved) {
      await authority(actorId); return deps.transaction(async query => {
        await deps.access(query, actorId); const row = await readRow(query, reserved.id, actorId);
        // A second caller must recover with GET, never obtain permission for another PATCH.
        if (row.state !== 'MOVE_PENDING' || row.moveAttempted) fail('INVOICE_ANNULMENT_MOVE_ATTEMPT_CONFLICT');
        const updated = await query(`UPDATE rentabilidad_intake_native.invoice_annulments SET move_attempted=true
          WHERE id=$1::uuid AND state='MOVE_PENDING' AND move_attempted=false RETURNING ${columns}`, [row.id]);
        if (updated.length !== 1) fail('INVOICE_ANNULMENT_MOVE_ATTEMPT_CONFLICT');
        const saved = rowSchema.parse(updated[0]); await audit(query, saved, actorId, 'MOVE_REQUESTED', {}); return saved;
      });
    },
    async checkpoint(actorId, reserved, evidence, review = false) {
      deps.runtime(); return deps.transaction(async query => {
        // Forensic identity only: a revoked grant must not erase the successful move's immutable ID.
        await deps.identity(query); const row = await readRow(query, reserved.id, actorId); checkEvidence(row, evidence);
        if (row.graphMoveId && (row.graphMoveId !== evidence.itemId || row.graphWebUrl !== evidence.authenticatedWebUrl)) fail('INVOICE_ANNULMENT_GRAPH_EVIDENCE_CONFLICT');
        if (row.state !== 'MOVE_PENDING') return row;
        const updated = await query(`UPDATE rentabilidad_intake_native.invoice_annulments SET state=$1,graph_move_id=$2,graph_target_path=$3,graph_target_name=$4,
          graph_web_url=$5,checkpoint_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$6::uuid AND state='MOVE_PENDING' RETURNING ${columns}`,
          [review ? 'REVIEW_REQUIRED' : 'MOVED', evidence.itemId, row.annulledPath, row.annulledPath.split('/').at(-1), evidence.authenticatedWebUrl, row.id]);
        if (updated.length !== 1) fail('INVOICE_ANNULMENT_CHECKPOINT_CONFLICT');
        const saved = rowSchema.parse(updated[0]); await audit(query, saved, actorId, review ? 'REVIEW_REQUIRED' : 'MOVED', evidence); return saved;
      });
    },
    async finalize(actorId, reserved) {
      await authority(actorId); return deps.transaction(async query => {
        await deps.access(query, actorId); await lock(query, 'rentabilidad:production-fast-summary:revision:v1'); await lock(query, 'rentabilidad:writer:v1');
        const row = await readRow(query, reserved.id, actorId);
        const chain = await query(`SELECT count(*)::int AS count FROM pg_trigger WHERE tgenabled='A' AND
          ((tgrelid=to_regclass('public.facturas_recibidas') AND tgname='rentabilidad_production_fast_revision' AND tgfoid=to_regprocedure('public.rentabilidad_production_fast_bump()') AND (tgtype & 16)=16)
          OR (tgrelid=to_regclass('public.rentabilidad_production_fast_revisions') AND tgname='rentabilidad_derived_revision' AND tgfoid=to_regprocedure('rentabilidad_derived.after_revision_insert()'))) LIMIT 1`);
        if (z.object({ count: z.number() }).parse(chain[0]).count !== 2) fail('INVOICE_PUBLICATION_CHAIN_REQUIRED', 503);
        if (row.state === 'COMPLETE') return response(row, true);
        if (row.state !== 'MOVED' || row.graphMoveId !== row.originalItemId || row.graphTargetPath !== row.annulledPath || !row.graphWebUrl) fail('INVOICE_ANNULMENT_GRAPH_CHECKPOINT_REQUIRED');
        checkEvidence(row, { driveId: row.originalDriveId, itemId: row.graphMoveId, authenticatedWebUrl: row.graphWebUrl });
        const sources = await query(sourceSql, [row.receiptId]); if (sources.length !== 1) fail('INVOICE_ANNULMENT_SOURCE_CHANGED');
        const s = sourceSchema.parse(sources[0]); sourceCheck(s); await latestCheck(query, s);
        if (s.invoiceId !== row.invoiceId || s.replacementInvoiceId !== row.replacementInvoiceId || s.sourceVersion !== row.sourceVersion ||
            s.invoiceState !== row.sourceInvoiceState || s.periodVersion !== row.sourcePeriodVersion) fail('INVOICE_ANNULMENT_SOURCE_CHANGED');
        if (row.substitutedInvoiceId) {
          const originals = await query('SELECT id,estado::text AS state,updated_at::text AS version FROM public.facturas_recibidas WHERE id=$1 LIMIT 1 FOR UPDATE', [row.substitutedInvoiceId]);
          if (originals.length !== 1) fail('INVOICE_ANNULMENT_REPLACEMENT_CHANGED');
          const old = z.object({ id: z.string(), state: z.string(), version: z.string() }).parse(originals[0]);
          if (old.state !== 'RECHAZADA' || old.version !== row.substitutedSourceVersion || !row.substitutedPreviousState || !restoredStates.includes(row.substitutedPreviousState)) fail('INVOICE_ANNULMENT_REPLACEMENT_CHANGED');
        }
        if (hash({ ...s, substitutedInvoiceId: row.substitutedInvoiceId, substitutedPreviousState: row.substitutedPreviousState, substitutedSourceVersion: row.substitutedSourceVersion }) !== row.sourceContextHash) fail('INVOICE_ANNULMENT_CONTEXT_CHANGED');
        const changed = await query(`UPDATE public.facturas_recibidas SET estado='RECHAZADA',archivo_url=$3,onedrive_ruta_actual=$4,updated_at=clock_timestamp()
          WHERE id=$1 AND updated_at::text=$2 AND estado::text=$5 RETURNING id`, [row.invoiceId, row.sourceVersion, row.graphWebUrl, row.annulledPath, row.sourceInvoiceState]);
        if (changed.length !== 1) fail('INVOICE_ANNULMENT_SOURCE_CHANGED');
        // A historically rejected original (notably Dacast 231001) stays rejected and untouched.
        if (row.substitutedInvoiceId && row.substitutedPreviousState !== 'RECHAZADA') {
          const restored = await query(`UPDATE public.facturas_recibidas SET estado=$1::"EstadoFactura",updated_at=clock_timestamp()
            WHERE id=$2 AND estado='RECHAZADA' AND updated_at::text=$3 RETURNING id`, [row.substitutedPreviousState, row.substitutedInvoiceId, row.substitutedSourceVersion]);
          if (restored.length !== 1) fail('INVOICE_ANNULMENT_REPLACEMENT_CHANGED');
        }
        const finalRevision=await invoiceNativeSourceRevision(query);
        if(BigInt(finalRevision)<=BigInt(row.sourceRevision))fail('INVOICE_FINAL_SOURCE_REVISION_REQUIRED');
        const complete = await query(`UPDATE rentabilidad_intake_native.invoice_annulments SET state='COMPLETE',final_revision=$2::bigint,completed_at=clock_timestamp(),updated_at=clock_timestamp()
          WHERE id=$1::uuid AND state='MOVED' RETURNING ${columns}`, [row.id,finalRevision]);
        if (complete.length !== 1) fail('INVOICE_ANNULMENT_FINALIZE_CONFLICT');
        const saved = rowSchema.parse(complete[0]); await audit(query, saved, actorId, 'FINALIZED', { invoiceId: row.invoiceId, restoredInvoiceId: row.substitutedInvoiceId, before: row.substitutedPreviousState });
        return response(saved, false);
      });
    },
  };
}
export const nativeInvoiceAnnulmentStore = createInvoiceAnnulmentStore({
  runtime: () => assertInvoiceRuntime(true), authority: operation => assertInvoiceProviderAuthority(operation),
  access: (query, actorId) => invoiceLiveAccess(query, actorId, true), identity: assertInvoiceIdentity,
  async transaction(fn) {
    const { prisma } = await import('../prisma');
    return prisma.$transaction(async tx => {await assertInvoiceNativeInstallation(tx);return fn((sql, args = []) => tx.$queryRawUnsafe(sql, ...args));}, { isolationLevel: 'Serializable', timeout: 20000 });
  },
});
export async function runAnnulmentSaga(actorId: number, input: AnnulInput, store: AnnulmentStore, graph: GraphAdapter): Promise<AnnulmentResponse> {
  validateAnnulInput(input); const reserved = await store.reserve(actorId, input); let row = reserved.row;
  if (row.state === 'COMPLETE') return store.finalize(actorId, row);
  if (row.state === 'REVIEW_REQUIRED') throw new InvoiceIntakeError('INVOICE_ANNULMENT_REVIEW_REQUIRED', 409, true, row.receiptId);
  if (row.state === 'MOVE_PENDING') {
    let evidence: GraphEvidence;
    try { evidence = await graph(reserved.move, row.moveAttempted, async () => { row = await store.markMoveAttempt(actorId, row); }); }
    catch (error) {
      const ev = error instanceof InvoiceIntakeError ? error.graphEvidence : undefined;
      if (ev) try { await store.checkpoint(actorId, row, ev, true); } catch { /* preserve pending reservation */ }
      throw new InvoiceIntakeError('INVOICE_ANNULMENT_GRAPH_UNCERTAIN', 502, true, row.receiptId, ev);
    }
    try { row = await store.checkpoint(actorId, row, evidence); }
    catch { throw new InvoiceIntakeError('INVOICE_ANNULMENT_CHECKPOINT_RECOVERY_REQUIRED', 503, true, row.receiptId, evidence); }
  }
  try { return await store.finalize(actorId, row); }
  catch (error) { throw new InvoiceIntakeError(error instanceof InvoiceIntakeError ? error.code : 'INVOICE_ANNULMENT_FINALIZE_RETRY_REQUIRED', error instanceof InvoiceIntakeError ? error.status : 503, true, row.receiptId); }
}
export async function createAnnulment(actorId: number, input: AnnulInput, graph: GraphAdapter): Promise<AnnulmentResponse> {
  const {withNativeInvoiceUsecase}=await import('./invoice-native-usecases');
  return withNativeInvoiceUsecase(actorId,null,null,input.receiptId,()=>runAnnulmentSaga(actorId, input, nativeInvoiceAnnulmentStore, graph));
}
