import { createHash } from 'node:crypto';
import { projectBilledLineInspection, IspBilledLinesError, type IspBilledInvoiceInspection } from './isp-billed-lines-probe';

/** Manual STAGING GET only. No transport, DB, sessions or writes.
 * Keep v1 atomic behavior untouched. v2 isolates BILLED_FIELD_INVALID per document;
 * other structural/limit errors stay fatal. Free descriptions never leave as text.
 */
export const ISP_BILLED_DOCUMENT_LIMITS = Object.freeze({ records: 25, words: 768, ngramWords: 12, hashes: 9216, outputBytes: 10 * 1024 * 1024 });
export type BilledMatchHints = Readonly<{ ordinal: number; articleCode: string | null; tariffHashes: readonly string[]; descriptionMatchHashes: readonly string[] }>;
export type BilledDocumentInspection = IspBilledInvoiceInspection & Readonly<{ matchHints: readonly BilledMatchHints[] }>;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export function normalizeIspBilledMatchText(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
function data(row: Record<string, unknown>, key: string): unknown {
  const d = Object.getOwnPropertyDescriptor(row, key);
  if (d && !('value' in d)) throw new IspBilledLinesError('BILLED_ACCESSOR_NOT_ALLOWED');
  return d?.value;
}
function code(v: unknown): string | null {
  return typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.\/-]{0,99}$/.test(v) ? v : typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : null;
}
function hints(line: Record<string, unknown>, ordinal: number): BilledMatchHints {
  const values = ['descripcion', 'description', 'concepto', 'concepto_facturacion', 'product_name'].map(k => data(line, k)).filter((s): s is string => typeof s === 'string');
  const hashes = new Set<string>();
  for (const value of values) {
    const words = normalizeIspBilledMatchText(value).split(' ').filter(Boolean);
    // No truncation: an unbounded text contributes no matching evidence.
    if (words.length > ISP_BILLED_DOCUMENT_LIMITS.words) continue;
    for (let start = 0; start < words.length; start++) for (let size = 1; size <= ISP_BILLED_DOCUMENT_LIMITS.ngramWords && start + size <= words.length; size++) {
      hashes.add(sha(words.slice(start, start + size).join(' ')));
      if (hashes.size > ISP_BILLED_DOCUMENT_LIMITS.hashes) throw new IspBilledLinesError('BILLED_FIELDS_TOO_LARGE');
    }
  }
  const tariffHashes = ['tarifa', 'nombre_tarifa'].map(k => data(line, k)).filter((s): s is string => typeof s === 'string' && s.length <= 240).map(s => sha(normalizeIspBilledMatchText(s)));
  return { ordinal, articleCode: code(data(line, 'id_articulo')) ?? code(data(line, 'id_tarifa')) ?? code(data(line, 'codigo')), tariffHashes: [...new Set(tariffHashes)].sort(), descriptionMatchHashes: [...hashes].sort() };
}
export function projectBilledDocuments(records: readonly Readonly<Record<string, unknown>>[]) {
  if (!Array.isArray(records) || records.length > ISP_BILLED_DOCUMENT_LIMITS.records) throw new IspBilledLinesError('BILLED_PAGE_TOO_LARGE');
  const billedInvoices: BilledDocumentInspection[] = [], skipped: Array<{ index: number; code: 'BILLED_FIELD_INVALID'; invoiceHash: string | null }> = [];
  for (let index = 0; index < records.length; index++) {
    const row = records[index];
    try {
      const p = projectBilledLineInspection([row]).billedInvoices[0];
      const raw = data(row as Record<string, unknown>, 'lineas_facturas');
      const matchHints = Array.isArray(raw) ? raw.map((line, ordinal) => hints(line, ordinal)) : [];
      billedInvoices.push({ ...p, index, matchHints });
    } catch (e) {
      if (!(e instanceof IspBilledLinesError) || e.code !== 'BILLED_FIELD_INVALID') throw e;
      const invoice = data(row as Record<string, unknown>, 'factura');
      skipped.push({ index, code: 'BILLED_FIELD_INVALID', invoiceHash: typeof invoice === 'string' ? sha(invoice) : null });
    }
  }
  const out = { billedInvoices, skipped, truncado: false as const, processedDocuments: records.length, semanticaImportes: 'LITERAL_NO_INFERIDA' as const };
  if (Buffer.byteLength(JSON.stringify(out), 'utf8') > ISP_BILLED_DOCUMENT_LIMITS.outputBytes) throw new IspBilledLinesError('BILLED_OUTPUT_TOO_LARGE');
  return out;
}
