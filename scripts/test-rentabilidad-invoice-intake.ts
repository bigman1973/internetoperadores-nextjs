import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { INVOICE_PROVIDER_KEYS, INVOICE_MAX_PDF_BYTES, INVOICE_SCHEMA } from '../lib/rentabilidad/invoice-types';
import { parseInvoiceForm, invoiceFieldsSchema, exactInvoiceCents, invoiceStoragePath, invoiceHumanCoverageValid, buildInvoiceMatrixCell, InvoiceIntakeError, type ValidatedInvoice } from '../lib/rentabilidad/invoice-helpers';
import { runInvoiceSaga, invoiceProviderKey, nativeInvoiceServiceMonth, type InvoiceSagaStore } from '../lib/rentabilidad/invoice-store';
import { assertInvoiceRuntime, assertInvoiceRequest, assertInvoiceProviderAuthority } from '../lib/rentabilidad/invoice-permissions';
import { invoiceGraphUrl, invoiceAuthenticatedUrl } from '../lib/rentabilidad/invoice-graph';
import { loadInvoiceStore } from './test-rentabilidad-invoice-matrix';

type Row = Record<string, any>;
const clone = <T>(value: T): T => structuredClone(value);
const pdfFor = (providerKey: string, invoiceNumber: string, serviceMonth: string) => Buffer.from(`%PDF-1.7\nfixture ${providerKey}|${invoiceNumber}|${serviceMonth}\n%%EOF`);
const pdf = pdfFor('GOOGLE_WORKSPACE', 'INV/10', '2026-10');
const baseFields = { providerKey: 'GOOGLE_WORKSPACE' as const, serviceMonth: '2026-10', invoiceNumber: 'INV/10', invoiceDate: '2026-11-02', netAmount: '100.25', reason: 'Factura sintética revisada por humano', requestId: randomUUID(), expectedVersion: 0, sourceCurrency: 'EUR' as const, extraction: { humanVerified: true as const, currency: 'EUR' as const, total: '100.25', lines: [{ description: 'Servicio', netAmount: '100.25', domain: 'example.test', reference: 'svc-1' }] } };
export const inputFor = (patch: Row = {}): ValidatedInvoice => { const identity = { ...baseFields, ...patch }; const bytes = patch.bytes ?? pdfFor(identity.providerKey, identity.invoiceNumber, identity.serviceMonth); return { ...identity, requestId: randomUUID(), bytes, fileHash: patch.fileHash ?? createHash('sha256').update(bytes).digest('hex') }; };

// SQL doubles are exhaustive and rollback failed transactions. Unknown imports,
// SQL, ORM writes and provider calls are errors, never delegated to a real DB.
export function nativeProbe(patch: Row = {}) {
  let state: Row = { receipts: [], periods: [], invoices: clone(patch.invoices ?? []), audit: [], revision: patch.initialRevision ?? 50 };
  const queries: Row[] = [], writes: Row[] = [], transactions: Row[] = [], graphCalls: Row[] = [], locks: string[] = [];
  let authorityCalls = 0;
  const nativeDuplicate = (number: string) => state.invoices.filter((f: Row) => String(f.numFactura ?? '').trim().toUpperCase() === number).map((f: Row) => ({ id: f.id, proveedor: f.proveedor }));
  const q = async (sql: string, ...args: any[]) => {
    queries.push({ sql, args });
    if (sql === 'SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked') { locks.push(args[0]); return [{ locked: '' }]; }
    if (sql === "SELECT current_database() AS db,current_user AS usr,current_setting('session_replication_role') AS replication LIMIT 1") return [patch.identity ?? { db: 'io_staging_finanzas', usr: 'io_staging_finanzas', replication: 'origin' }];
    if (/^SELECT id,rol::text AS role FROM usuarios_admin WHERE id=\$1 AND activo=true LIMIT 1(?: FOR SHARE)?$/.test(sql)) { assert.equal(args[0], 3); return patch.denied ? [] : [{ id: 3, role: 'SUPER_ADMIN' }]; }
    if (sql === "SELECT id::text,state,payload_hash,invoice_id,item_id,drive_id,authenticated_web_url,payload->>'replacementSourceVersion' AS replacement_source_version FROM rentabilidad_invoice_receipts WHERE actor_id=$1 AND request_id=$2::uuid LIMIT 1 FOR UPDATE") {
      const r = state.receipts.find((r: Row) => r.actor_id === args[0] && r.request_id === args[1]); return r ? [clone(r)] : [];
    }
    if (sql === 'SELECT version,invoice_id FROM rentabilidad_invoice_periods WHERE provider_key=$1 AND service_month=$2 ORDER BY version DESC LIMIT 1') return clone(state.periods.filter((p: Row) => p.provider_key === args[0] && p.service_month === args[1]).sort((a: Row, b: Row) => b.version - a.version).slice(0, 1));
    if (sql === 'SELECT id,proveedor,num_factura,estado::text,updated_at::text FROM facturas_recibidas WHERE id=$1 LIMIT 1 FOR UPDATE') {
      const f = state.invoices.find((f: Row) => f.id === args[0]); return f ? [{ id: f.id, proveedor: f.proveedor, num_factura: f.numFactura, estado: f.estado, updated_at: f.updatedAt }] : [];
    }
    if (sql === "SELECT id,proveedor FROM facturas_recibidas WHERE upper(btrim(num_factura))=$1 LIMIT 100") return patch.duplicateLimit ? Array.from({ length: 100 }, (_, i) => ({ id: String(i), proveedor: 'Other' })) : nativeDuplicate(args[0]).slice(0, 100);
    if (sql === "SELECT id::text,provider_key,file_hash FROM rentabilidad_invoice_receipts WHERE ($1::uuid IS NULL OR id<>$1::uuid) AND (file_hash=$2 OR (provider_key=$3 AND upper(btrim(payload->>'invoiceNumber'))=$4)) LIMIT 1") {
      const hit = state.receipts.find((r: Row) => r.id !== args[0] && (r.file_hash === args[1] || (r.provider_key === args[2] && String(r.payload.invoiceNumber).trim().toUpperCase() === args[3])));
      return hit ? [{ id: hit.id, provider_key: hit.provider_key, file_hash: hit.file_hash }] : [];
    }
    if (sql === "SELECT id FROM facturas_recibidas WHERE datos_ocr_raw::text LIKE $1 OR right(archivo_onedrive,69)=$2 OR right(onedrive_ruta_actual,69)=$2 LIMIT 1") {
      const hash = String(args[1]).replace(/^_/, '').replace(/\.pdf$/, '');
      return state.invoices.filter((f: Row) => String(f.datosOcrRaw ?? '').includes(hash) || String(f.archivoOneDrive ?? '').endsWith(String(args[1])) || String(f.oneDriveRutaActual ?? '').endsWith(String(args[1]))).slice(0, 1).map((f: Row) => ({ id: f.id }));
    }
    if (sql.startsWith('INSERT INTO rentabilidad_invoice_receipts(actor_id,request_id,payload_hash,')) {
      assert.match(sql, /VALUES\(\$1,\$2::uuid,\$3,\$4,\$5,\$6,\$7,\$8::jsonb,'GRAPH_PENDING'\) RETURNING id::text,state,payload_hash,invoice_id,item_id,drive_id,authenticated_web_url$/);
      const payload = JSON.parse(args[7]);
      if (state.receipts.some((r: Row) => r.storage_path === args[4])) throw Object.assign(Error('synthetic UNIQUE storage_path'), { code: '23505' });
      const r = { id: randomUUID(), actor_id: args[0], request_id: args[1], payload_hash: args[2], file_hash: args[3], storage_path: args[4], provider_key: args[5], service_month: args[6], payload, replacement_source_version: payload.replacementSourceVersion, state: 'GRAPH_PENDING', invoice_id: null, item_id: null, drive_id: null, authenticated_web_url: null };
      state.receipts.push(r); writes.push({ kind: 'receipt-reserve', id: r.id }); return [clone(r)];
    }
    if (sql === 'SELECT state,drive_id,item_id,authenticated_web_url FROM rentabilidad_invoice_receipts WHERE id=$1::uuid AND actor_id=$2 LIMIT 1 FOR UPDATE') { const r = state.receipts.find((r: Row) => r.id === args[0] && r.actor_id === args[1]); return r ? [clone(r)] : []; }
    if (sql === 'SELECT version FROM rentabilidad_invoice_periods WHERE receipt_id=$1::uuid LIMIT 1') return clone(state.periods.filter((p: Row) => p.receipt_id === args[0]).map((p: Row) => ({ version: p.version })).slice(0, 1));
    if (sql.startsWith('SELECT count(*)::int AS count FROM pg_trigger WHERE')) {
      assert.match(sql, /tgenabled='A'/); assert(sql.includes("tgname='rentabilidad_fast_get_revision'")); assert(sql.includes("tgname='rentabilidad_derived_revision'")); assert.match(sql, /LIMIT 1$/); return [{ count: patch.chainMissing ? 1 : 2 }];
    }
    if (sql === 'SELECT estado::text AS state FROM facturas_recibidas WHERE id=$1 LIMIT 1 FOR UPDATE') { const f = state.invoices.find((f: Row) => f.id === args[0]); return f ? [{ state: f.estado }] : []; }
    if (sql === "SELECT v.revision::text AS revision FROM rentabilidad_get_revisions v WHERE v.graph='stage-business-blocks-material-get-v1' ORDER BY v.revision DESC LIMIT 1") return patch.noRevision ? [] : [{ revision: String(state.revision) }];
    throw Error(`UNEXPECTED_NATIVE_SQL:${sql}`);
  };
  const execute = async (sql: string, ...args: any[]) => {
    if (sql === 'INSERT INTO rentabilidad_invoice_audit(receipt_id,actor_id,action,detail) VALUES($1::uuid,$2,$3,$4::jsonb)') { state.audit.push({ receiptId: args[0], actorId: args[1], action: args[2], detail: JSON.parse(args[3]) }); return 1; }
    if (sql === 'UPDATE rentabilidad_invoice_receipts SET state=$1,drive_id=$2,item_id=$3,authenticated_web_url=$4,updated_at=clock_timestamp() WHERE id=$5::uuid') {
      const r = state.receipts.find((r: Row) => r.id === args[4]); assert(r); Object.assign(r, { state: args[0], drive_id: args[1], item_id: args[2], authenticated_web_url: args[3] }); writes.push({ kind: 'checkpoint', id: r.id }); return 1;
    }
    if (sql.startsWith('INSERT INTO rentabilidad_invoice_periods(receipt_id,invoice_id,provider_key,')) {
      assert.match(sql, /VALUES\(\$1::uuid,\$2,\$3,\$4,\$5,\$6::bigint,'EUR',\$7,\$8::jsonb,\$9,\$10::bigint,\$11,\$12\)$/);
      assert(!state.periods.some((p: Row) => p.provider_key === args[2] && p.service_month === args[3] && p.version === args[4]), 'Period CAS prevents duplicate versions');
      const p = { receipt_id: args[0], invoice_id: args[1], provider_key: args[2], service_month: args[3], version: args[4], net_cents: args[5], human_verified: args[6], extraction: JSON.parse(args[7]), replacement_invoice_id: args[8], revision: args[9], actor_id: args[10], reason: args[11] };
      state.periods.push(p); writes.push({ kind: 'period', ...p }); return 1;
    }
    if (sql === "UPDATE rentabilidad_invoice_receipts SET state='COMPLETE',invoice_id=$1,revision=$2::bigint,updated_at=clock_timestamp() WHERE id=$3::uuid") { const r = state.receipts.find((r: Row) => r.id === args[2]); assert(r); Object.assign(r, { state: 'COMPLETE', invoice_id: args[0], revision: args[1] }); writes.push({ kind: 'complete', id: r.id }); return 1; }
    throw Error(`UNEXPECTED_NATIVE_EXECUTE:${sql}`);
  };
  let txTail = Promise.resolve();
  const prisma = { $transaction: async (fn: (tx: Row) => any, options: Row) => {
    const run = txTail.then(async () => {
    assert.equal(options.isolationLevel, 'Serializable'); transactions.push(options);
    const before = clone(state), writeCount = writes.length;
    try { return await fn({ $queryRawUnsafe: q, $executeRawUnsafe: execute, facturaRecibida: {
      create: async ({ data }: Row) => { assert(!state.invoices.some((f: Row) => f.id === data.id)); const f = { ...data, updatedAt: `synthetic-v${state.revision + 1}` }; state.invoices.push(f); state.revision++; writes.push({ kind: 'native-create', id: data.id }); return clone(f); },
      update: async ({ where, data }: Row) => { assert.deepEqual(Object.keys(where), ['id']); assert.deepEqual(Object.keys(data), ['estado']); assert.equal(data.estado, 'RECHAZADA'); const f = state.invoices.find((f: Row) => f.id === where.id); assert(f); Object.assign(f, data, { updatedAt: `synthetic-v${state.revision + 1}` }); state.revision++; writes.push({ kind: 'native-reject', id: where.id }); return clone(f); },
    } }); } catch (e) { state = before; writes.splice(writeCount); throw e; }
    });
    txTail = run.catch(() => undefined);
    return run;
  } };
  const evidence = (input: ValidatedInvoice) => ({ driveId: 'synthetic-drive', itemId: `synthetic-item-${input.requestId}`, authenticatedWebUrl: `https://tenant.sharepoint.com/${input.requestId}.pdf` });
  const graph = async (input: ValidatedInvoice, hash: string, recoverOnly: boolean) => { graphCalls.push({ requestId: input.requestId, hash, recoverOnly }); return evidence(input); };
  const service = loadInvoiceStore(prisma, { graph, authority: async () => { authorityCalls++; if (patch.authorityDenied) throw new InvoiceIntakeError('INVOICE_ACCESS_REVOKED', 403); return 3; }, env: patch.env });
  return { service, queries, writes, transactions, graphCalls, locks, graph, evidence, state: () => state, revokeAcl: () => { patch.denied = true; }, authorityCalls: () => authorityCalls };
}

async function backendTests(test: (name: string, fn: () => unknown) => Promise<void>) {
  await test('native recepción enlaza revisión numérica posterior, nunca alias texto 9/99/999', async () => {
    for (const initialRevision of [44, 99, 999]) {
      const p = nativeProbe({ initialRevision });
      const result = await p.service.createInvoice(3, inputFor());
      const expected = String(initialRevision + 1);
      assert.equal(p.state().periods[0].revision, expected);
      assert.equal(p.state().receipts[0].revision, expected);
      assert.equal(result.status, 'PENDIENTE_PUBLICACION');
      const sql = p.queries.find(q => q.sql.includes('FROM rentabilidad_get_revisions'))!.sql;
      assert.match(sql, /SELECT v\.revision::text AS revision/);
      assert.match(sql, /ORDER BY v\.revision DESC LIMIT 1$/);
      assert.doesNotMatch(sql, /ORDER BY revision DESC/);
    }
  });
  await test('native backend conserva dos facturas mismo proveedor/mes sin replacement obligatorio', async () => {
    const p = nativeProbe(), first = inputFor({ invoiceNumber: 'MULTI/1' }), second = inputFor({ invoiceNumber: 'MULTI/2', expectedVersion: 1 });
    const a = await p.service.createInvoice(3, first), b = await p.service.createInvoice(3, second);
    assert.equal(a.version, 1); assert.equal(b.version, 2); assert.equal(p.state().invoices.length, 2); assert.equal(p.state().periods.length, 2);
    assert(p.state().invoices.every((f: Row) => f.estado === 'VALIDADA')); assert.equal(p.writes.filter(w => w.kind === 'native-reject').length, 0);
    assert(p.state().periods.every((r: Row) => r.replacement_invoice_id === null)); assert.equal(p.graphCalls.length, 2);
    assert(p.locks.includes('rentabilidad:invoice-period:GOOGLE_WORKSPACE:2026-10')); assert(p.locks.includes('rentabilidad:fast-get-revision:v1')); assert(p.locks.includes('rentabilidad:writer:v1'));
    assert.equal(a.status, 'PENDIENTE_PUBLICACION'); assert.equal(b.status, 'PENDIENTE_PUBLICACION');
  });
  await test('native sustitución sólo invoice especificada, histórico preservado, auditoría exacta', async () => {
    const p = nativeProbe(); const a = await p.service.createInvoice(3, inputFor({ invoiceNumber: 'KEEP/1' })); const b = await p.service.createInvoice(3, inputFor({ invoiceNumber: 'KEEP/2', expectedVersion: 1 }));
    const replacement = inputFor({ invoiceNumber: 'REPLACE/1', expectedVersion: 2, replacementInvoiceId: a.invoiceId }); const c = await p.service.createInvoice(3, replacement);
    assert.equal(c.version, 3); assert.equal(p.state().invoices.length, 3); assert.equal(p.state().invoices.find((f: Row) => f.id === a.invoiceId).estado, 'RECHAZADA'); assert.equal(p.state().invoices.find((f: Row) => f.id === b.invoiceId).estado, 'VALIDADA');
    assert.deepEqual(p.writes.filter(w => w.kind === 'native-reject').map(w => w.id), [a.invoiceId]);
    const event = p.state().audit.filter((a: Row) => a.action === 'REPLACED'); assert.equal(event.length, 1); assert.deepEqual(event[0].detail, { oldInvoiceId: a.invoiceId, newInvoiceId: c.invoiceId, before: 'VALIDADA', after: 'RECHAZADA', reason: replacement.reason });
    const receipt = p.state().receipts.find((r: Row) => r.request_id === replacement.requestId); assert.equal(receipt.payload.replacementSourceVersion, 'synthetic-v51');
  });
  await test('native CAS stale reserva rechazada antes de Graph, INSERT y auditoría', async () => {
    const p = nativeProbe(); await p.service.createInvoice(3, inputFor()); const before = clone(p.state()), puts = p.graphCalls.length;
    await assert.rejects(() => p.service.createInvoice(3, inputFor({ invoiceNumber: 'STALE', expectedVersion: 0 })), (e: any) => e.code === 'INVOICE_VERSION_CONFLICT' && e.status === 409);
    assert.deepEqual(p.state(), before); assert.equal(p.graphCalls.length, puts);
  });
  await test('native CAS independiente por proveedor y mes, identidad exacta por proveedor', async () => {
    const p = nativeProbe(); await p.service.createInvoice(3, inputFor({ invoiceNumber: 'SHARED/1' }));
    await p.service.createInvoice(3, inputFor({ providerKey: 'CLOUD_101', invoiceNumber: 'SHARED/1' }));
    await p.service.createInvoice(3, inputFor({ serviceMonth: '2026-09', invoiceNumber: 'OTHER-MONTH' }));
    assert.equal(p.state().periods.length, 3); assert(p.state().periods.every((r: Row) => r.version === 1)); assert.equal(p.state().invoices.length, 3);
  });
  await test('native dos reservas misma versión: segundo finalize CAS conflict, conserva recibo Graph', async () => {
    const p = nativeProbe(), a = inputFor({ invoiceNumber: 'RACE/1' }), b = inputFor({ invoiceNumber: 'RACE/2' });
    const ha = p.service.nativeInvoiceSagaStore; const { invoicePayloadHash } = await import('../lib/rentabilidad/invoice-helpers');
    const ah = invoicePayloadHash(3, a), bh = invoicePayloadHash(3, b); const ar = await ha.reserve(3, a, ah), br = await ha.reserve(3, b, bh);
    await ha.checkpoint(3, ar.row, p.evidence(a)); await ha.checkpoint(3, br.row, p.evidence(b)); await ha.finalize(3, a, ah, ar.row);
    await assert.rejects(() => ha.finalize(3, b, bh, br.row), (e: any) => e.code === 'INVOICE_VERSION_CONFLICT');
    assert.equal(p.state().invoices.length, 1); assert.equal(p.state().periods.length, 1); assert.equal(p.state().receipts.find((r: Row) => r.id === br.row.id).state, 'GRAPH_STORED');
  });
  await test('native replay mismo requestId idempotente; payload cambiado falla antes de Graph', async () => {
    const p = nativeProbe(), input = inputFor(); const first = await p.service.createInvoice(3, input); const before = clone(p.state());
    const replay = await p.service.createInvoice(3, input); assert.equal(replay.idempotent, true); assert.equal(replay.invoiceId, first.invoiceId); assert.equal(replay.version, 1); assert.deepEqual(p.state(), before); assert.equal(p.graphCalls.length, 1);
    await assert.rejects(() => p.service.createInvoice(3, { ...input, reason: 'Mismo requestId cambia payload' }), (e: any) => e.code === 'INVOICE_REQUEST_ID_REUSED'); assert.equal(p.graphCalls.length, 1);
  });
  await test('native metadata-only no OCR ni REAL ni líneas inventadas; cobertura exacta preservada', async () => {
    const p = nativeProbe(); const result = await p.service.createInvoice(3, inputFor({ extraction: undefined })); const f = p.state().invoices[0];
    assert.equal(result.status, 'PENDIENTE_PUBLICACION'); assert.equal(f.estado, 'PENDIENTE_REVISION'); assert.equal(f.calidad, 'REVISAR_LECTURA'); assert.equal(f.ocrCompletado, false); assert.equal(f.lineasDetalle, null);
    const m = JSON.parse(f.datosOcrRaw); assert.equal(m.source, 'HUMAN_PANEL_METADATA_NOT_OCR'); assert.equal(m.humanVerified, false); assert.equal(m.netOnly, true); assert.equal(m.extraction, null); assert.equal(m.serviceMonth, '2026-10');
    const full = nativeProbe(); await full.service.createInvoice(3, inputFor()); const good = full.state().invoices[0]; assert.equal(good.ocrCompletado, false); assert.equal(JSON.parse(good.datosOcrRaw).humanVerified, true); assert.equal(JSON.parse(good.lineasDetalle)[0].importe, '100.25'); assert.equal(good.fecha.toISOString().slice(0, 10), '2026-11-02');
  });
  await test('native replacement exige cobertura, proveedor correcto y CAS original vigente', async () => {
    const { invoicePayloadHash } = await import('../lib/rentabilidad/invoice-helpers');
    const oldId = randomUUID(), old = { id: oldId, proveedor: 'Google Ireland Limited', numFactura: 'OLD', fecha: new Date('2026-10-01T00:00:00Z'), estado: 'VALIDADA', updatedAt: 'original-v1' };
    for (const [patch, code] of [[{ extraction: undefined }, 'INVOICE_REPLACEMENT_HUMAN_COVERAGE_REQUIRED'], [{ replacementInvoiceId: randomUUID() }, 'INVOICE_REPLACEMENT_INVALID'], [{ providerKey: 'CLOUD_101' }, 'INVOICE_REPLACEMENT_INVALID']] as const) {
      const p = nativeProbe({ invoices: [old] }); await assert.rejects(() => p.service.createInvoice(3, inputFor({ replacementInvoiceId: oldId, ...patch })), (e: any) => e.code === code); assert.equal(p.graphCalls.length, 0); assert.equal(p.state().invoices[0].estado, 'VALIDADA');
    }
    const p = nativeProbe({ invoices: [old] }), input = inputFor({ replacementInvoiceId: oldId }); const hash = invoicePayloadHash(3, input); const r = await p.service.nativeInvoiceSagaStore.reserve(3, input, hash); await p.service.nativeInvoiceSagaStore.checkpoint(3, r.row, p.evidence(input));
    p.state().invoices[0].updatedAt = 'original-v2';
    await assert.rejects(() => p.service.nativeInvoiceSagaStore.finalize(3, input, hash, r.row), (e: any) => e.code === 'INVOICE_ORIGINAL_VERSION_CONFLICT'); assert.equal(p.state().invoices.length, 1); assert.equal(p.state().invoices[0].estado, 'VALIDADA');
  });
  await test('native Dacast231001 sustitución sólo231328 especificada; no rechazo automático', async () => {
    const id = randomUUID(), old = { id, proveedor: 'Dacast', numFactura: '231001', fecha: new Date('2026-10-01T00:00:00Z'), estado: 'VALIDADA', updatedAt: 'dacast-v1' };
    const p = nativeProbe({ invoices: [old] }); await assert.rejects(() => p.service.createInvoice(3, inputFor({ providerKey: 'DACAST', invoiceNumber: 'UNEXPECTED', replacementInvoiceId: id })), (e: any) => e.code === 'INVOICE_DACAST_REPLACEMENT_INVALID'); assert.equal(p.graphCalls.length, 0);
    const valid = await p.service.createInvoice(3, inputFor({ providerKey: 'DACAST', invoiceNumber: '231328', replacementInvoiceId: id })); assert.equal(valid.version, 1); assert.equal(p.state().invoices[0].estado, 'RECHAZADA'); assert.equal(p.state().invoices.length, 2);
  });
  await test('native duplicado documento revisado explícitamente sin sustitución automática', async () => {
    const p = nativeProbe(); const input = inputFor(); await p.service.createInvoice(3, input);
    await assert.rejects(() => p.service.createInvoice(3, { ...input, requestId: randomUUID(), expectedVersion: 1 }), (e: any) => e.code === 'INVOICE_PDF_DUPLICATE'); assert.equal(p.graphCalls.length, 1); assert.equal(p.state().invoices.length, 1);
    const cap = nativeProbe({ duplicateLimit: true }); await assert.rejects(() => cap.service.createInvoice(3, inputFor({ bytes: pdfFor('GOOGLE_WORKSPACE', 'NATIVE-LIMIT', '2026-10'), invoiceNumber: 'NATIVE-LIMIT' })), (e: any) => e.code === 'INVOICE_NATIVE_DUPLICATE_REVIEW'); assert.equal(cap.graphCalls.length, 0);
  });
  await test('native checkpoint conserva evidencia incluso ACL revocada, finalize prohíbe fuente', async () => {
    const { invoicePayloadHash } = await import('../lib/rentabilidad/invoice-helpers');
    const p = nativeProbe(), input = inputFor(), hash = invoicePayloadHash(3, input), store = p.service.nativeInvoiceSagaStore; const r = await store.reserve(3, input, hash); p.revokeAcl(); await store.checkpoint(3, r.row, p.evidence(input));
    await assert.rejects(() => store.checkpoint(3, r.row, { ...p.evidence(input), itemId: 'other' }), (e: any) => e.code === 'INVOICE_GRAPH_EVIDENCE_CONFLICT'); assert.equal(p.state().receipts[0].item_id, p.evidence(input).itemId);
    await assert.rejects(() => store.finalize(3, input, hash, r.row), (e: any) => e.code === 'INVOICE_ACCESS_DENIED'); assert.equal(p.state().invoices.length, 0); assert.equal(p.state().receipts[0].state, 'GRAPH_STORED');
    const denied = nativeProbe({ authorityDenied: true }); await assert.rejects(() => denied.service.createInvoice(3, inputFor()), (e: any) => e.code === 'INVOICE_ACCESS_REVOKED'); assert.equal(denied.state().receipts[0].state, 'GRAPH_STORED'); assert.equal(denied.state().invoices.length, 0);
  });
  await test('native publicación chain/revisión ausente rollback total, Graph durable sin repetición PUT', async () => {
    for (const [patch, code] of [[{ chainMissing: true }, 'INVOICE_PUBLICATION_CHAIN_REQUIRED'], [{ noRevision: true }, 'INVOICE_REVISION_REQUIRED']] as const) {
    const p = nativeProbe(patch), input = inputFor(); await assert.rejects(() => p.service.createInvoice(3, input), (e: any) => e.code === code); assert.equal(p.state().invoices.length, 0); assert.equal(p.state().periods.length, 0); assert.equal(p.state().receipts[0].state, 'GRAPH_STORED');
      await assert.rejects(() => p.service.createInvoice(3, input), (e: any) => e.code === code); assert.equal(p.graphCalls.length, 1); assert(!p.state().audit.some((a: Row) => a.action === 'FINALIZED'));
    }
  });
  await test('native mismo PDF segunda request reserva UNIQUE antes de Graph sin ruta variable', async () => {
    const p = nativeProbe({ chainMissing: true }), input = inputFor(); await assert.rejects(() => p.service.createInvoice(3, input)); assert.equal(p.graphCalls.length, 1);
    await assert.rejects(() => p.service.createInvoice(3, { ...input, requestId: randomUUID() }), (e: any) => e.code === 'INVOICE_PDF_DUPLICATE'); assert.equal(p.graphCalls.length, 1); assert.equal(p.state().receipts.length, 1);
    assert.equal(p.state().receipts[0].storage_path, invoiceStoragePath(input, input.fileHash));
  });
  await test('native runtime/ACL niegan sin fuentes, Graph ni flags nuevos', async () => {
    for (const patch of [{ denied: true }, { env: { VERCEL_ENV: 'production' } }, { env: { FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' } }, { env: { FINANCE_DEPLOYMENT_READ_ONLY: '1' } }, { identity: { db: 'other', usr: 'other', replication: 'origin' } }]) { const p = nativeProbe(patch); await assert.rejects(() => p.service.createInvoice(3, inputFor())); assert.equal(p.graphCalls.length, 0); assert.equal(p.writes.length, 0); }
  });
}

async function main() {
  let checks = 0; const test = async (name: string, fn: () => unknown) => { await fn(); checks++; console.log('OK', name); };
  const fields = baseFields, bytes = pdf, input = inputFor({ requestId: fields.requestId });
  const form = (patch: Row = {}) => { const f = new FormData(); for (const [k, v] of Object.entries({ ...fields, ...patch })) { if (v !== undefined) f.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v)); } f.set('file', new Blob([bytes], { type: 'application/pdf' }), 'invoice.pdf'); return f; };
  await test('proveedores y denominaciones legales no se agrupan', () => {
    assert(INVOICE_PROVIDER_KEYS.includes('CLOUD_101')); assert(INVOICE_PROVIDER_KEYS.includes('GOOGLE_WORKSPACE')); assert(!INVOICE_PROVIDER_KEYS.some(k => String(k) === 'GoogleCloud'));
    for (const [name, provider] of [['Datos 101', 'CLOUD_101'], ['Google Ireland Limited', 'GOOGLE_WORKSPACE'], ['Xfera', 'XFERA'], ['Yoigo', 'YOIGO'], ['Telefónica Soluciones de Informática y Comunicaciones de España, S.A.U.', 'ACENS'], ['Cloud 101, S.L.', 'CLOUD_101'], ['Telefónica Móviles España, S.A.U.', 'MOVISTAR'], ['Xfera Móviles, S.A.U.', 'XFERA']]) assert.equal(invoiceProviderKey(name), provider);
  });
  await test('decimal exacto y no flotante', () => { assert.equal(exactInvoiceCents('100.25'), BigInt(10025)); for (const bad of ['1e2', '01', '1.001']) assert.throws(() => exactInvoiceCents(bad)); });
  await test('multipart periodo independiente emisión y replacement opcional', async () => { const parsed = await parseInvoiceForm(form()); assert.equal(parsed.serviceMonth, '2026-10'); assert.equal(parsed.invoiceDate, '2026-11-02'); assert.equal(parsed.replacementInvoiceId, undefined); });
  await test('linesJson alias conserva dominio sin OCR', async () => { const f = form(); f.delete('extraction'); f.set('linesJson', JSON.stringify(fields.extraction)); assert.equal((await parseInvoiceForm(f)).extraction!.lines[0].domain, 'example.test'); });
  for (const mutation of [{ netAmount: 'NaN' }, { providerKey: 'GoogleCloud' }, { requestId: 'fake' }, { invoiceDate: '2026-02-30' }, { reason: 'x' }, { untrustedActorId: '3' }, { expectedVersion: '-1' }, { extraction: { ...fields.extraction, total: '100.26' } }, { sourceCurrency: 'USD' }]) { await assert.rejects(() => parseInvoiceForm(form(mutation))); checks++; }
  const duplicate = form(); duplicate.append('providerKey', 'CLOUD_101'); await assert.rejects(() => parseInvoiceForm(duplicate)); checks++;
  const badPdf = form(); badPdf.set('file', new Blob(['NOT PDF'], { type: 'application/pdf' }), 'invoice.pdf'); await assert.rejects(() => parseInvoiceForm(badPdf)); checks++;
  const oversized = form(); oversized.set('file', new Blob([new Uint8Array(INVOICE_MAX_PDF_BYTES + 1)], { type: 'application/pdf' }), 'invoice.pdf'); await assert.rejects(() => parseInvoiceForm(oversized)); checks++;
  await test('USD requiere conversión humana exacta', () => { assert(invoiceFieldsSchema.safeParse({ ...fields, sourceCurrency: 'USD', sourceNetAmount: '200.50', exchangeRate: '0.5', conversionReason: 'Cambio confirmado' }).success); assert(!invoiceFieldsSchema.safeParse({ ...fields, sourceCurrency: 'USD', sourceNetAmount: '200.50', exchangeRate: '0.6', conversionReason: 'Cambio confirmado' }).success); });
  await test('Dacast231001 nunca imputable como nueva factura', () => assert(!invoiceFieldsSchema.safeParse({ ...fields, providerKey: 'DACAST', invoiceNumber: '231001' }).success));
  await test('conservación líneas humanas estrictas sin OCR', () => { assert(invoiceHumanCoverageValid(fields.extraction, '100.25')); assert(!invoiceHumanCoverageValid(undefined, '100.25')); assert(!invoiceHumanCoverageValid({ ...fields.extraction, lines: [{ description: 'bad', netAmount: '1.00' }] }, '100.25')); assert(!invoiceHumanCoverageValid({ ...fields.extraction, humanVerified: 'true' }, '100.25')); });
  const cell = { providerKey: 'DACAST' as const, serviceMonth: '2026-10', version: 0, required: true, invoiceId: null, invoiceNumber: null, authenticatedWebUrl: null, estimatedNetAmount: null, estimateSource: null, valid: false, publicationCompleted: false, received: false };
  await test('helper sin importe sigue ESTIMADO; anual fuera vencimiento NO_APLICA', () => { assert.equal(buildInvoiceMatrixCell(cell).status, 'ESTIMADO'); assert.equal(buildInvoiceMatrixCell({ ...cell, required: false }).status, 'NO_APLICA'); });
  await test('helper metadata incompleta no REAL; cobertura y publicación obligatorias', () => { assert.equal(buildInvoiceMatrixCell({ ...cell, received: true, publicationCompleted: true }).status, 'ESTIMADO'); assert.equal(buildInvoiceMatrixCell({ ...cell, received: true, valid: true }).status, 'PENDIENTE_PUBLICACION'); assert.equal(buildInvoiceMatrixCell({ ...cell, received: true, valid: true, publicationCompleted: true }).status, 'REAL'); });
  await test('path cerrado filename safe hash', () => { const path = invoiceStoragePath({ ...fields, invoiceNumber: '../../? 123' }, 'a'.repeat(64)); assert(path.startsWith('STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/GOOGLE_WORKSPACE/2026/10/2026-11-02_')); assert(!path.includes('../')); assert.throws(() => invoiceStoragePath(fields, 'fake')); });
  await test('ruta por contenido idéntica entre requests y actores; payload idempotency no se confunde', async () => {
    const { invoicePayloadHash } = await import('../lib/rentabilidad/invoice-helpers'); const a = inputFor(), b = { ...a, requestId: randomUUID() };
    assert.equal(invoiceStoragePath(a, a.fileHash), invoiceStoragePath(b, b.fileHash)); assert.notEqual(invoicePayloadHash(3, a), invoicePayloadHash(3, b)); assert.notEqual(invoicePayloadHash(3, a), invoicePayloadHash(7, a));
    const source = readFileSync('lib/rentabilidad/invoice-store.ts', 'utf8') + readFileSync('lib/rentabilidad/invoice-graph.ts', 'utf8');
    const calls = [...source.matchAll(/invoiceStoragePath\(input,\s*([^)]*)\)/g)].map(m => m[1]); assert(calls.length >= 5); assert(calls.every(arg => arg === 'input.fileHash'), 'Every real path callsite uses immutable PDF content hash, not request/actor payload hash');
  });
  await test('URLs sin redirects/capabilities', () => { assert.throws(() => invoiceGraphUrl('//evil.test')); assert(invoiceAuthenticatedUrl('https://tenant.sharepoint.com/site/file.pdf', 'tenant.sharepoint.com')); assert(!invoiceAuthenticatedUrl('https://tenant.sharepoint.com/site/file.pdf?token=secret', 'tenant.sharepoint.com')); assert(!invoiceAuthenticatedUrl('https://evil.test/file.pdf', 'tenant.sharepoint.com')); });
  await test('native periodo no usa emisión ni relleno anual', () => { assert.equal(nativeInvoiceServiceMonth({ id: 'other', datos_ocr_raw: null, lineas_detalle: null }), null); assert.equal(nativeInvoiceServiceMonth({ id: 'other', datos_ocr_raw: '{"serviceMonth":"2026-10"}', lineas_detalle: null }), '2026-10'); assert.equal(nativeInvoiceServiceMonth({ id: 'f1f5324b-5624-469c-8b44-bcc6567766a1', datos_ocr_raw: null, lineas_detalle: null }), '2026-10'); });
  const env = { DATABASE_URL: 'postgresql://io_staging_finanzas:fake@offline.invalid/io_staging_finanzas', FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', RENTABILIDAD_ENABLED: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1' };
  await test('guard independiente NO relaja externaldisabled', () => { assertInvoiceRuntime(true, env); assert.throws(() => assertInvoiceRuntime(true, { ...env, FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' })); assert.throws(() => assertInvoiceRuntime(true, { ...env, VERCEL_ENV: 'production' })); assert.throws(() => assertInvoiceRuntime(true, { ...env, DATABASE_URL: 'postgresql://other:fake@offline.invalid/other' })); });
  await assert.rejects(() => assertInvoiceProviderAuthority()); checks++;
  await test('same-origin e impersonation spoof rechazados', () => { assert.throws(() => assertInvoiceRequest(new Request('https://stage.test/api/admin/rentabilidad/invoices', { method: 'POST', headers: { origin: 'https://evil.test' } }), true)); assert.throws(() => assertInvoiceRequest(new Request('https://stage.test', { headers: { 'x-io-actor-id': '3' } }))); });

  // Existing pure saga fault tests retained; real store behavior is tested below.
  let putCount = 0, recoveryCount = 0, finalAttempts = 0, failFinal = true, stored: any = null, row: any = null;
  const store: InvoiceSagaStore = { reserve: async (_a, _i, h) => { if (row) { if (row.payload_hash !== h) throw new InvoiceIntakeError('INVOICE_REQUEST_ID_REUSED', 409); return { row: { ...row }, fresh: false }; } row = { id: randomUUID(), state: 'GRAPH_PENDING', payload_hash: h, invoice_id: null, item_id: null, drive_id: null, authenticated_web_url: null }; return { row: { ...row }, fresh: true }; }, checkpoint: async (_a, _r, e) => { stored = e; row = { ...row, state: 'GRAPH_STORED', drive_id: e.driveId, item_id: e.itemId, authenticated_web_url: e.authenticatedWebUrl }; }, finalize: async () => { finalAttempts++; if (failFinal) throw Error('DB commit failed'); row.state = 'COMPLETE'; row.invoice_id = 'native-id'; return { ok: true, schema: INVOICE_SCHEMA, requestId: input.requestId, receiptId: row.id, invoiceId: row.invoice_id, providerKey: input.providerKey, serviceMonth: input.serviceMonth, version: 1, status: 'PENDIENTE_PUBLICACION', idempotent: false, authenticatedWebUrl: row.authenticated_web_url }; } };
  const fakeGraph = async (_i: ValidatedInvoice, _h: string, recover: boolean) => { if (recover) recoveryCount++; else putCount++; return { driveId: 'fake-drive', itemId: 'fake-item', authenticatedWebUrl: 'https://tenant.sharepoint.com/invoice.pdf' }; };
  await assert.rejects(() => runInvoiceSaga(3, input, store, fakeGraph), (e: unknown) => e instanceof InvoiceIntakeError && e.recoverable && e.code === 'INVOICE_FINALIZE_RETRY_REQUIRED'); assert.equal(stored.itemId, 'fake-item'); assert.equal(putCount, 1); checks++;
  failFinal = false; const result = await runInvoiceSaga(3, input, store, fakeGraph); assert.equal(result.status, 'PENDIENTE_PUBLICACION'); assert.equal(putCount, 1); assert.equal(recoveryCount, 0); checks++;
  assert.equal((await runInvoiceSaga(3, input, store, fakeGraph)).idempotent, true); assert.equal(putCount, 1); checks++;
  await assert.rejects(() => runInvoiceSaga(3, { ...input, netAmount: '100.26' }, store, fakeGraph)); checks++;
  row = null; stored = null; failFinal = false; const brokenCheckpoint = { ...store, checkpoint: async () => { throw Error('ledger write failed'); } };
  await assert.rejects(() => runInvoiceSaga(3, input, brokenCheckpoint, fakeGraph)); assert.equal(row.state, 'GRAPH_PENDING'); const putsBefore = putCount; await runInvoiceSaga(3, input, store, fakeGraph); assert.equal(putCount, putsBefore); assert.equal(recoveryCount, 1); checks++;
  row = null; const uncertainGraph = async () => { putCount++; throw Error('response lost'); }; await assert.rejects(() => runInvoiceSaga(3, input, store, uncertainGraph)); assert.equal(row.state, 'GRAPH_PENDING'); await runInvoiceSaga(3, input, store, fakeGraph); assert.equal(recoveryCount, 2); checks++;
  row = { ...row, state: 'REVIEW_REQUIRED' }; await assert.rejects(() => runInvoiceSaga(3, input, store, fakeGraph)); checks++;

  await backendTests(test);
  const graphSource = readFileSync('lib/rentabilidad/invoice-graph.ts', 'utf8'), route = readFileSync('app/api/admin/rentabilidad/invoices/route.ts', 'utf8'), sql = readFileSync('prisma/migrations/20261217_130000_rentabilidad_invoice_intake_staging/migration.sql', 'utf8');
  await test('provider nunca usa ruta contable ni capacidades', () => { assert(graphSource.includes("redirect:'error'")); assert(graphSource.includes("'if-none-match':'*'")); assert(!graphSource.includes('FACTURAS_BASE_PATH')); assert(!graphSource.includes('downloadUrl')); assert(!graphSource.includes('moveFile')); });
  await test('GET no invoca source writer ni proveedor', () => { const get = route.slice(route.indexOf('export async function GET'), route.indexOf('export async function POST')); assert(!get.includes('createInvoice')); assert(!get.includes('withInvoiceEndpoint')); assert(!get.includes('upload')); });
  await test('DDL sólo objetos nuevos y staging obligatorio', () => { assert(sql.includes("current_database()<>'io_staging_finanzas'")); assert(!/ALTER TABLE public\.facturas_recibidas/.test(sql)); assert(!sql.includes('CREATE TRIGGER rentabilidad_fast_get_revision')); assert(sql.includes('INVOICE_APPEND_ONLY')); });
  console.log(`PASS ${checks} offline assertion groups (14 native backend cases included); real Graph=0; real DB=0; real network=0; fake pure PUT=${putCount}; fake pure finalize=${finalAttempts}`);
}
if (process.argv[1]?.endsWith('test-rentabilidad-invoice-intake.ts')) main().catch(e => { console.error(e); process.exitCode = 1; });
