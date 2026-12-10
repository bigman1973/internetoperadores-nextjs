import { createHash } from 'node:crypto';
import type { BilledDocumentInspection } from './isp-billed-document-probe';
import type { IspBilledInvoiceInspection } from './isp-billed-lines-probe';

export const BILLED_DOCUMENT_READER_LIMITS = Object.freeze({ batch: 25, retries: 2, pauseMs: 1000, knownInvoices: 1000 });
export type BilledDocumentPage = Readonly<{ http: number; records: readonly BilledDocumentInspection[]; received: number; skipped: readonly Readonly<{ index: number; code: string; invoiceHash: string | null }>[]; code?: string }>;
export type BilledReadEvent = { page: number; batch: number; attempt: number; http: number; received: number; code?: string };
export type BilledSkippedDocument = { document: number; invoice: string; code: string };
export type BilledDocumentCheckpoint = { invoices: readonly (IspBilledInvoiceInspection | BilledDocumentInspection)[]; skipped: readonly BilledSkippedDocument[]; events: readonly BilledReadEvent[]; nextDocument: number; manifestComplete: boolean; terminalVerified: false };
export class BilledDocumentReadError extends Error { constructor(public readonly code: string, public readonly http = 0) { super(code); } }
const identity = (r: IspBilledInvoiceInspection) => JSON.stringify([r.cabecera.factura, r.cabecera.fecha, r.cabecera.base_imponible, r.cabecera.base_imponible_operacion]);
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const retryable = (p: BilledDocumentPage) => p.http === 502 || p.code === 'BILLED_FIELD_INVALID';
/** Known manifest closure is distinct from a terminal or atomic ISP snapshot.
 * The caller's sealed manifest makes page order/source changes observable.
 * Invalid fields are retried individually, recorded and skipped, never replaced
 * by a zero-valued invoice or duplicated onto previous income.
 */
export async function readBilledDocuments(options: Readonly<{
  initial: readonly IspBilledInvoiceInspection[]; manifest: readonly IspBilledInvoiceInspection[];
  previousSkipped?: readonly BilledSkippedDocument[];
  startDocument: number; read: (page: number, batch: 1 | 25) => Promise<BilledDocumentPage>;
  pause?: (ms: number) => Promise<void>; checkpoint?: (state: BilledDocumentCheckpoint) => Promise<void>;
}>) {
  const { manifest, initial, startDocument } = options;
  const previousSkipped = options.previousSkipped ?? [];
  if (!Array.isArray(manifest) || !manifest.length || manifest.length > BILLED_DOCUMENT_READER_LIMITS.knownInvoices || !Array.isArray(initial) || !Array.isArray(previousSkipped) || !Number.isSafeInteger(startDocument) || startDocument !== initial.length + previousSkipped.length + 1 || startDocument < 1 || startDocument > manifest.length + 1) throw new BilledDocumentReadError('BILLED_CHECKPOINT_INVALID');
  const ids = new Set<string>();
  for (const r of manifest) { if (typeof r.cabecera.factura !== 'string' || ids.has(String(r.cabecera.factura)) || r.truncado !== false) throw new BilledDocumentReadError('BILLED_MANIFEST_INVALID'); ids.add(String(r.cabecera.factura)); }
  const seen = new Set<number>();
  for (const r of initial) { const i = manifest.findIndex(m => identity(m) === identity(r)); if (i < 0 || i >= startDocument - 1 || seen.has(i)) throw new BilledDocumentReadError('BILLED_INITIAL_SOURCE_CHANGED'); seen.add(i); }
  for (const s of previousSkipped) { const i = s.document - 1; if (!Number.isInteger(i) || i < 0 || i >= startDocument - 1 || seen.has(i) || s.invoice !== manifest[i].cabecera.factura) throw new BilledDocumentReadError('BILLED_INITIAL_SKIP_INVALID'); seen.add(i); }
  const invoices: Array<IspBilledInvoiceInspection | BilledDocumentInspection> = [...initial], skipped: BilledSkippedDocument[] = [...previousSkipped], events: BilledReadEvent[] = [];
  const pause = options.pause ?? (ms => new Promise<void>(r => setTimeout(r, ms)));
  let nextDocument = startDocument;
  const save = async () => { await options.checkpoint?.({ invoices, skipped, events, nextDocument, manifestComplete: nextDocument > manifest.length, terminalVerified: false }); };
  async function request(page: number, batch: 1 | 25) {
    let last: BilledDocumentPage = { http: 0, records: [], received: 0, skipped: [], code: 'BILLED_READ_FAILED' };
    for (let attempt = 1; attempt <= 3; attempt++) {
      await pause(1000 * attempt);
      try { last = await options.read(page, batch); } catch (e) { if (!(e instanceof BilledDocumentReadError)) throw e; last = { http: e.http, records: [], received: 0, skipped: [], code: e.code }; }
      events.push({ page, batch, attempt, http: last.http, received: last.received, ...(last.code ? { code: last.code } : {}) });
      const invalidSingle = batch === 1 && last.http === 200 && last.records.length === 0 && last.skipped.length === 1 && last.skipped[0].code === 'BILLED_FIELD_INVALID';
      if (last.http === 200 && !invalidSingle || !retryable(last) && !invalidSingle) break;
    }
    return last;
  }
  function check(row: BilledDocumentInspection, slot: number) {
    if (identity(row) !== identity(manifest[slot]) || row.truncado !== false || row.lineasRecibidas !== manifest[slot].lineasRecibidas || row.lineasDevueltas !== manifest[slot].lineasDevueltas) throw new BilledDocumentReadError('BILLED_SOURCE_CHANGED');
    // Also compare all economic literals; matching hints are new non-financial metadata.
    const economic = (r: IspBilledInvoiceInspection) => JSON.stringify((r.lineas_facturas ?? []).map(l => Object.fromEntries(Object.entries(l).filter(([k]) => !['descripcion','description','descripcion_hash','description_hash'].includes(k)).sort(([a],[b]) => a.localeCompare(b)))));
    if (economic(row) !== economic(manifest[slot])) throw new BilledDocumentReadError('BILLED_ECONOMIC_SOURCE_CHANGED');
  }
  for (let offset = Math.floor((startDocument - 1) / 25) * 25; offset < manifest.length && startDocument <= manifest.length; offset += 25) {
    const p = await request(offset / 25, 25), expected = Math.min(25, manifest.length - offset);
    if (p.http !== 200 && !retryable(p)) throw new BilledDocumentReadError(p.code ?? 'BILLED_HTTP_FAILED', p.http);
    if (p.http === 200 && (p.received !== expected || p.records.length + p.skipped.length !== expected)) throw new BilledDocumentReadError('BILLED_PAGE_CENSUS_CHANGED');
    const valid = new Map<number, BilledDocumentInspection>(), invalid = new Map<number, { code: string; invoiceHash: string | null }>();
    for (const r of p.records) { if (!Number.isInteger(r.index) || r.index < 0 || r.index >= expected || valid.has(r.index)) throw new BilledDocumentReadError('BILLED_PAGE_ORDINAL_INVALID'); valid.set(r.index, r); }
    for (const s of p.skipped) { if (!Number.isInteger(s.index) || s.index < 0 || s.index >= expected || valid.has(s.index) || invalid.has(s.index) || s.code !== 'BILLED_FIELD_INVALID' || s.invoiceHash !== digest(String(manifest[offset + s.index].cabecera.factura))) throw new BilledDocumentReadError('BILLED_SKIP_SOURCE_CHANGED'); invalid.set(s.index, s); }
    for (let j = Math.max(0, startDocument - 1 - offset); j < expected; j++) {
      let r = valid.get(j), failure = invalid.get(j)?.code;
      if (!r) {
        const one = await request(offset + j, 1);
        if (one.http === 200 && one.received === 1 && one.records.length === 1 && one.skipped.length === 0) r = one.records[0];
        else if (one.http === 200 && one.received === 1 && one.skipped.length === 1 && one.skipped[0].code === 'BILLED_FIELD_INVALID' && one.skipped[0].invoiceHash === digest(String(manifest[offset + j].cabecera.factura))) failure = 'BILLED_FIELD_INVALID';
        else if (retryable(one)) failure = one.code ?? 'BILLED_HTTP_502';
        else throw new BilledDocumentReadError(one.code ?? 'BILLED_SINGLE_CENSUS_CHANGED', one.http);
      }
      if (r) { check(r, offset + j); invoices.push(r); }
      else skipped.push({ document: offset + j + 1, invoice: String(manifest[offset + j].cabecera.factura), code: failure ?? 'BILLED_FIELD_INVALID' });
      nextDocument = offset + j + 2;
      await save();
    }
  }
  return { invoices, skipped, events, nextDocument, manifestComplete: nextDocument > manifest.length, terminalVerified: false as const, readInvoices: invoices.length, knownInvoices: manifest.length, addedInvoices: invoices.length - initial.length, retries: events.filter(e => e.attempt > 1).length, sourceWrites: 0, ispWrites: 0 };
}
