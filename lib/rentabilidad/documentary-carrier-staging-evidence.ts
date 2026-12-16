import { CARRIER_DECLARATION_HASH, type CarrierLookupEvidence } from './documentary-carrier-lookup';
import { TELEFONICA_REAL_LINES, XFERA_FIBRE_LINES, YOIGO_REAL_GROUPS } from './documentary-carrier-declarations';

/** Finite GET on 16/12 returned HTTP 200 but the deployed privacy projection does
 * not expose telefono_contrato. This is NOT a completed census and NOT evidence
 * that any particular phone is absent from ISP. No secrets or provider IO here.
 * A reviewed ISP export can replace this unavailable evidence without widening
 * source identities, documentary budgets, permissions or contract eligibility. */
const phones = [...new Set([
  ...TELEFONICA_REAL_LINES.map(line => line.phone),
  ...XFERA_FIBRE_LINES.filter(line => line.declaredCode.includes('?')).map(line => line.phone),
  ...YOIGO_REAL_GROUPS.flatMap(group => [...group.phones]),
])].sort();
export const STAGING_CARRIER_LOOKUP: CarrierLookupEvidence = {
  schema: 'ISP_PHONE_LOOKUP_20261216_V1', month: '2026-11', declarationHash: CARRIER_DECLARATION_HASH,
  readOnly: true, provenance: 'ISP_READONLY', capturedAt: '2026-12-16T17:16:13.452Z', complete: false,
  lookups: phones.map(phone => ({ phone, field: 'telefono_contrato', status: 'UNAVAILABLE', matches: [],
    locator: 'GET_CAPABILITY_ONLY:CONTRACTS_PAGE_0:d9dc4a0b7a5eacc64a5e78ccbdc9921af057aadc7b4dff9598b5472fc0410a22:PHONE_FIELD_NOT_EXPOSED' })),
};
