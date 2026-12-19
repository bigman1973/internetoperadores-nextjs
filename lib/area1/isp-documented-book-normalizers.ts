import { canonicalDecimal, isoDate } from '../rentabilidad/types';
import { projectBilledLineInspection } from './isp-billed-lines-probe';
import type { CompleteBookNormalizers, CompleteBookNormalization, CompleteBookContract, CompleteBookInvoice } from './isp-complete-book-reader';

type Row = Readonly<Record<string, unknown>>;
/** Pure selective accreditation. No transport/clock/env/DB, no runtime authority.
 * PDF v2026-09 (181 pages), reread 2026-12-18: pp36,52,83,84,96.
 * Actual observed fields: saved 20261218-isp-book-readonly pages, plus
 * 20261218-isp-evidence-findings.json#field_semantics. No real rows exported.
 * References certify ONLY the described subset; blockers remain mandatory.
 */
export const ISP_BOOK_FIELD_SOURCE_CONTRACT = Object.freeze({
  clientIdentity: { state: 'SUBSET', source: 'Observed clientes: id != clienteid != codigo; literal namespaces, leading zeroes preserved.' },
  clientLifecycle: { state: 'MISSING', source: 'No accredited clientes lifecycle; baneado/fecha_fin are not automatically ACTIVE/INACTIVE.' },
  contractIdentity: { state: 'SUBSET', source: 'PDF pp36,52: id and clienteid; observed c4473 lacks numero_contrato. id is never commercial code.' },
  contractLifecycle: { state: 'SUBSET', source: 'PDF pp36,52: fechainicio/fecha_baja. User rule: vigente=sin fecha_baja; observed explicit null or explicit empty only, missing unknown.' },
  invoiceIdentity: { state: 'SUBSET', source: 'PDF pp83,96 + observed documento/serie/factura/fecha composite; documento is opaque code, not a guessed label; advanced id is customer.' },
  invoiceState: { state: 'MISSING', source: 'No universal issued-state mapping. PDF p83 Situacion is payment state, NOT issued state. estado0/anulado0/rectificada0 do not certify ISSUED.' },
  invoiceClient: { state: 'SUBSET', source: 'PDF p83 proveedor=clientes.clienteid; observed oct357/nov346 proveedor==clienteid. codigo is separate literal customer code.' },
  lineContract: { state: 'MISSING', source: 'No accredited line id+commercial contract-code pair; header contrato is not a line attribution.' },
  money: { state: 'SUBSET', source: 'PDF p83 base_imponible=invoice net base; signed exact decimal. Quantity/unit-price/discount semantics not documented for advanced lines; total/importe_remesar not net.' },
  detail: { state: 'MISSING', source: 'PDF p96 fields selector does not certify exhaustive lines. ABSENT/NULL/EMPTY are distinct observations, never exhaustive=true.' },
});
function own(row: Row, key: string): unknown {
  const d = Object.getOwnPropertyDescriptor(row, key);
  if (d && !('value' in d)) throw new Error('BOOK_ACCESSOR_NOT_ALLOWED');
  return d?.value;
}
export function ispBookLiteralIdentity(v: unknown): string | null {
  return typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.\/-]{0,99}$/.test(v) ? v
    : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : null;
}
export function ispBookSignedDecimal(v: unknown): string | null {
  return typeof v === 'string' && /^-?\d{1,40}(?:\.\d{1,40})?$/.test(v) ? canonicalDecimal(v) : null;
}
function sourceDate(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?$/.test(v)) return null;
  const day = v.slice(0, 10);
  try { return isoDate(day) === day ? day : null; } catch { return null; }
}
/** Business census only, NOT an inferred universal state or date-as-of rule.
 * Explicit null is corroborated by the observed 1254 no-discharge contracts.
 * Missing, undefined, zero-date and malformed values stay UNKNOWN.
 */
export function ispBookContractLifecycle(row: Row) {
  const d = Object.getOwnPropertyDescriptor(row, 'fecha_baja');
  if (d && !('value' in d)) throw new Error('BOOK_ACCESSOR_NOT_ALLOWED');
  const raw = d?.value, validFrom = sourceDate(own(row, 'fechainicio'));
  const noDischarge = !!d && (raw === null || raw === '');
  const validThrough = noDischarge ? null : sourceDate(raw);
  return { validFrom, validThrough, openEnd: noDischarge,
    state: noDischarge ? 'ACTIVE' as const : validThrough ? 'INACTIVE' as const : 'UNKNOWN' as const,
    dischargeObservation: !d ? 'ABSENT' as const : raw === null ? 'NULL' as const : raw === '' ? 'EMPTY' as const : validThrough ? 'DATE' as const : 'UNKNOWN' as const,
    blockers: [...(!validFrom ? ['CONTRACT_START_DATE_MISSING'] : []), ...(!noDischarge && !validThrough ? ['CONTRACT_DISCHARGE_UNKNOWN'] : [])] };
}
/** Retains real IDs even where the complete reader DTO cannot accept code=null.
 * This diagnostic is private/in-memory; not a publication contract.
 */
export function ispBookContractSourceSubset(row: Row) {
  return { id: ispBookLiteralIdentity(own(row, 'id')), clientRemoteId: ispBookLiteralIdentity(own(row, 'clienteid')),
    commercialCode: ispBookLiteralIdentity(own(row, 'numero_contrato')), lifecycle: ispBookContractLifecycle(row) };
}
export function ispBookNormalizeContract(row: Row): CompleteBookNormalization<CompleteBookContract> {
  const s = ispBookContractSourceSubset(row), blockers = [...s.lifecycle.blockers];
  if (!s.id || !s.clientRemoteId) blockers.push('CONTRACT_IDENTITY_MISSING');
  // No evidence that an observed id is the commercial code, even if numeric XLSX matches.
  if (!s.commercialCode) blockers.push('CONTRACT_COMMERCIAL_CODE_MISSING');
  else blockers.push('CONTRACT_COMMERCIAL_CODE_UNACCREDITED');
  return { value: s.id && s.clientRemoteId && s.commercialCode ? {
    id: s.id, code: s.commercialCode, clientRemoteId: s.clientRemoteId,
    state: s.lifecycle.state, validFrom: s.lifecycle.validFrom,
    validThrough: s.lifecycle.validThrough, openEnd: s.lifecycle.openEnd,
  } : null, blockers };
}
export function ispBookNormalizeInvoice(row: Row, period: string): CompleteBookNormalization<CompleteBookInvoice> {
  const number = ispBookLiteralIdentity(own(row, 'factura')), day = sourceDate(own(row, 'fecha'));
  if (!number || !day || day.slice(0, 7) !== period) return { value: null, blockers: ['DOCUMENT_IDENTITY_MISSING_OR_PERIOD_MISMATCH'] };
  const p = projectBilledLineInspection([row]).billedInvoices[0];
  const documentType = ispBookLiteralIdentity(own(row, 'documento'));
  const series = ispBookLiteralIdentity(own(row, 'serie'));
  const remote = ispBookLiteralIdentity(own(row, 'proveedor'));
  const observedRemote = ispBookLiteralIdentity(own(row, 'clienteid'));
  const code = ispBookLiteralIdentity(own(row, 'codigo'));
  const blockers = ['DOCUMENT_STATE_UNACCREDITED', 'LINE_QUANTITY_PRICE_DISCOUNT_UNACCREDITED', 'LINE_CONTRACT_PAIR_UNACCREDITED', 'DETAIL_EXHAUSTIVENESS_UNACCREDITED'];
  if (!documentType || !series) blockers.push('DOCUMENT_SERIES_TYPE_MISSING');
  if (!remote || !code || observedRemote !== null && remote !== observedRemote) blockers.push('DOCUMENT_CLIENT_NAMESPACE_UNRESOLVED');
  const baseNet = ispBookSignedDecimal(p.cabecera.base_imponible);
  if (baseNet === null) blockers.push('DOCUMENT_NET_BASE_MISSING');
  // Opaque source document code and signed base are preserved, never abs/negate by type.
  // UNKNOWN is deliberate: estado numeric values and flags do not prove emission.
  return { value: { number, date: day, documentType, series,
    client: remote && code && (observedRemote === null || remote === observedRemote) ? { namespace: 'REMOTE', id: remote, code } : null,
    state: 'UNKNOWN', baseNet, detailExhaustive: false,
    lines: p.lineas_facturas == null ? null : p.lineas_facturas.map((line, ordinal) => ({
      lineId: ispBookLiteralIdentity(line.id_linea) ?? String(ordinal),
      contractId: ispBookLiteralIdentity(line.id_contrato), contractCode: null,
      // Literal quantity/price/discount values can be inspected by the existing
      // probe. Do not promote field names alone to economic formula semantics.
      quantity: null, unitPrice: null, discountKind: 'UNKNOWN' as const,
      discountAmount: null, discountPercent: null, explicitNet: null,
    })) }, blockers };
}
export const ISP_DOCUMENTED_BOOK_NORMALIZERS: CompleteBookNormalizers = Object.freeze({
  version: 'PDF_OBSERVED_SUBSET_20261218_V1',
  evidence: Object.freeze({
    clientIdentity: 'Observed 20261218-isp-book-readonly clientes: id/clienteid/codigo; distinct literal namespaces.',
    contractLifecycle: 'PDF pp36,52 + explicit user vigente=sin fecha_baja; observed explicit null1254; missing unknown.',
    invoiceIdentity: 'PDF pp83,96 + observed composite documento(opaque)/serie/factura/fecha; advanced id is customer, not invoice.',
    invoiceClient: 'PDF p83 proveedor=clientes.clienteid; observed oct357/nov346; codigo preserved separately.',
    money: 'SUBSET ONLY: PDF p83 invoice base_imponible net signed decimal; no line price/quantity/discount accreditation.',
  }),
  client(row: Row) {
    const id = ispBookLiteralIdentity(own(row, 'id')), remoteId = ispBookLiteralIdentity(own(row, 'clienteid')), code = ispBookLiteralIdentity(own(row, 'codigo'));
    return { value: id && remoteId && code ? { id, remoteId, code, state: 'UNKNOWN' as const } : null,
      blockers: ['CLIENT_LIFECYCLE_UNACCREDITED', ...(!id || !remoteId || !code ? ['CLIENT_IDENTITY_MISSING'] : [])] };
  },
  contract: ispBookNormalizeContract,
  invoice: ispBookNormalizeInvoice,
});
