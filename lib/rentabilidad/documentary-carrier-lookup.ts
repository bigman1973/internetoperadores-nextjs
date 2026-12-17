import { createHash } from 'node:crypto';

/** A caller supplies reviewed, read-only evidence. This module never queries ISP.
 * UNAVAILABLE is distinct from an exhaustive NOT_FOUND and is never a match. */
export interface CarrierPhoneMatch {
  contractCode: string;
  telefonoContrato: string;
}
export interface CarrierPhoneLookup {
  phone: string;
  field: 'telefono_contrato';
  status: 'MATCHED' | 'NOT_FOUND' | 'AMBIGUOUS' | 'UNAVAILABLE';
  matches: readonly CarrierPhoneMatch[];
  locator: string;
}
export interface CarrierLookupEvidence {
  schema: 'ISP_PHONE_LOOKUP_20261216_V1';
  month: '2026-11';
  declarationHash: string;
  readOnly: true;
  provenance: 'ISP_READONLY' | 'ISP_EXPORT';
  capturedAt: string;
  complete: boolean;
  lookups: readonly CarrierPhoneLookup[];
}
export interface CarrierUnknownLine {
  phone: string;
  amountCents: number;
  group: string;
  reason: string;
  declaredCode?: string;
  candidates: string[];
  structureLabel: string;
}
export const CARRIER_DECLARATION_HASH = '09483542737cf77058edd12b64358240e8a4abaeb466fb0114d57c3bf1a5c0f9';
export function validateCarrierLookup(evidence: CarrierLookupEvidence): Map<string, CarrierPhoneLookup> {
  if (!evidence || evidence.schema !== 'ISP_PHONE_LOOKUP_20261216_V1' || evidence.month !== '2026-11'
    || evidence.declarationHash !== CARRIER_DECLARATION_HASH || evidence.readOnly !== true
    || !['ISP_READONLY', 'ISP_EXPORT'].includes(evidence.provenance)
    || typeof evidence.complete !== 'boolean' || typeof evidence.capturedAt !== 'string'
    || !Number.isFinite(Date.parse(evidence.capturedAt)) || !Array.isArray(evidence.lookups)) throw Error('CARRIER_LOOKUP_HEADER_INVALID');
  const result = new Map<string, CarrierPhoneLookup>();
  for (const row of evidence.lookups) {
    if (!row || !/^\d{9}$/.test(row.phone) || row.field !== 'telefono_contrato' || result.has(row.phone)
      || !['MATCHED', 'NOT_FOUND', 'AMBIGUOUS', 'UNAVAILABLE'].includes(row.status)
      || typeof row.locator !== 'string' || !row.locator.trim() || !Array.isArray(row.matches)) throw Error('CARRIER_LOOKUP_ROW_INVALID');
    const codes = new Set<string>();
    for (const match of row.matches) {
      if (!/^\d+$/.test(match.contractCode) || match.telefonoContrato !== row.phone || codes.has(match.contractCode)) throw Error('CARRIER_LOOKUP_MATCH_INVALID');
      codes.add(match.contractCode);
    }
    if (row.status === 'MATCHED' && (!evidence.complete || row.matches.length !== 1)
      || row.status === 'NOT_FOUND' && (!evidence.complete || row.matches.length !== 0)
      || row.status === 'AMBIGUOUS' && (!evidence.complete || row.matches.length < 2)
      || row.status === 'UNAVAILABLE' && row.matches.length !== 0) throw Error('CARRIER_LOOKUP_COVERAGE_INVALID');
    result.set(row.phone, row);
  }
  return result;
}
export const carrierLookupHash = (evidence: CarrierLookupEvidence): string => createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
