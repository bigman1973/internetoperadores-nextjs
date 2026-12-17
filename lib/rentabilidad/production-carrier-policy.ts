import { xferaCarrierExecutionPolicy } from './documentary-xfera-lineas';
import { telefonicaCarrierExecutionPolicy } from './documentary-telefonica-lineas';
import { sourceHash } from './types';
import { XFERA_FIBRE_LINES, TELEFONICA_REAL_LINES, YOIGO_REAL_GROUPS } from './documentary-carrier-declarations';
import { CARRIER_CONTRACT_MAP_ATTACHMENT } from './documentary-carrier-contract-map-data';
import { carrierContractDecisions } from './documentary-carrier-contract-map';
import type { ClassificationPolicyEntry } from './classification-projection';
import { CARRIER_CACATUA_MOVED_CODES } from './production-carrier-allocation';
export { CARRIER_CACATUA_MOVED_CODES, allocateByCurrentIncome } from './production-carrier-allocation';
const MONTH = '2026-11';
/** V2 seals all twelve inverses, updates forecast margin, and separates service REAL/EST. */
export const PRODUCTION_CARRIER_POLICY_VERSION = 'VICTOR_CARRIERS_PRODUCTION_20261217_V2';
export const PRODUCTION_CARRIER_RULES: readonly ClassificationPolicyEntry[] = [
  ...CARRIER_CACATUA_MOVED_CODES.map(contractCode => ({ contractCode, targetProduct: 'Aire Networks' as const, excludeComponents: ['TEMPLUS', 'XOC', 'COGENT', 'RIPE'] as const, reason: 'VICTOR_EXACT_CACATUA_CARRIER', version: PRODUCTION_CARRIER_POLICY_VERSION })),
  { contractCode: '5022', expectedClientCode: '2509', targetProduct: 'Telefónica', excludeComponents: ['TEMPLUS', 'XOC', 'COGENT', 'RIPE'], reason: 'VICTOR_EXACT_5022_CARRIER', version: PRODUCTION_CARRIER_POLICY_VERSION },
  ...['5497', '5499', '5881', '5363'].map(contractCode => ({ contractCode, accountLabel: 'a cuenta' as const, reason: 'VICTOR_EXACT_CARRIER_ACCOUNT', version: PRODUCTION_CARRIER_POLICY_VERSION })),
];
export function productionCarrierPolicyDigest() {
  return sourceHash({ carrierExecutionInputs: { xfera: JSON.parse(JSON.stringify(xferaCarrierExecutionPolicy())), telefonica: JSON.parse(JSON.stringify(telefonicaCarrierExecutionPolicy())) }, version: PRODUCTION_CARRIER_POLICY_VERSION, month: MONTH, rules: PRODUCTION_CARRIER_RULES, declarations: { fibres: XFERA_FIBRE_LINES, telefonica: TELEFONICA_REAL_LINES, yoigo: YOIGO_REAL_GROUPS }, attachment: CARRIER_CONTRACT_MAP_ATTACHMENT, decisions: carrierContractDecisions(), plans: ['xfera-lineas', 'telefonica-lineas'], execution: { classifier: 'EXACT_CODE_ALL_FOUR_RED_PRIVATE_ACTIVITY_MASK_RESTORE_V1', mobileAllocation: 'CURRENT_RAW_INCOME_LITERAL_TARIFFS_LARGEST_REMAINDER_V1', fixedAllocation: 'RAW_CONTRACTED_INCOME_EXACT_JOINT_LARGEST_REMAINDER_V1', documentaryProjection: 'EXACT_WHOLE_SOURCE_SIGNED_CENTS_INVERSE_AND_OWN_MONTH_RECOMPOSITION_V1', xferaNativeBudgetCents: 256841, telefonicaNativeBudgetCents: 107359, familyCodes: ['5368', '5407'], jointCodes: ['2038', '2815', '3208', '3862'], xferaReclaims: ['973094024', '973092245', '973098783'], movistarReclaims: ['669811576', '649053436', '693487894'] }, basis: 'NATIVE_MONTHLY_BEFORE_RECONCILIATION_THEN_BILLED_BEFORE_ANNUAL' });
}
