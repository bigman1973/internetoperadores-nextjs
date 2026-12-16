/**
 * Item 4: contractual TEMPLUS exclusion, not a product/provider alias.
 * Opt-in staging classification for the audited month only. The caller must
 * share this decision between allocation and replay on the native pre-snapshot
 * base. A published monthly runtime is output only, never input to that replay.
 *
 * This module does not allocate money, remove legacy amounts, create sources,
 * or change coverage. Existing Cloud 101 principal/provenance stays untouched.
 */

export type Datos101ExcludedComponent = 'TEMPLUS';
export type Datos101ClassificationScope = 'STAGING_MONTHLY' | 'NONE';
export type Datos101ClassificationReason =
  | 'AUTHORIZED_TEMPLUS_EXCLUSION'
  | 'CONTRACT_NOT_AUTHORIZED'
  | 'MONTH_NOT_AUTHORIZED'
  | 'INVALID_CONTRACT_CODE'
  | 'INVALID_MONTH'
  | 'INVALID_INPUT';

export interface Datos101ClassificationPolicy {
  readonly itemId: 4;
  readonly version: 'DATOS101_TEMPLUS_2026_11_V1';
  readonly scope: 'STAGING_MONTHLY';
  readonly months: readonly string[];
  readonly contractCodes: readonly string[];
  readonly excludedComponents: readonly Datos101ExcludedComponent[];
  readonly labels: readonly string[];
  readonly preservedContractProduct: 'Red propia';
  readonly preservedContractProvider: 'IO';
  readonly preservedCostSourceProvider: 'Cloud 101';
}

/** Exact commercial ISP codes; provenance membership is not eligibility. */
export const POLICY_DATOS101: Datos101ClassificationPolicy = Object.freeze({
  itemId: 4,
  version: 'DATOS101_TEMPLUS_2026_11_V1',
  scope: 'STAGING_MONTHLY',
  months: Object.freeze(['2026-11']),
  contractCodes: Object.freeze(['4744', '4501', '4502', '4503', '4504', '4968']),
  excludedComponents: Object.freeze<Datos101ExcludedComponent[]>(['TEMPLUS']),
  labels: Object.freeze(['Datos 101']),
  preservedContractProduct: 'Red propia',
  preservedContractProvider: 'IO',
  preservedCostSourceProvider: 'Cloud 101',
});

export interface Datos101ClassificationInput {
  /** Exact canonical commercial code, not an internal ID or joined provenance. */
  readonly contractCode: string;
  /** Strict YYYY-MM. No current-date fallback or implicit annual window. */
  readonly month: string;
}

export interface Datos101ClassificationResult {
  /** This item never moves a product. The field is deliberately absent. */
  readonly targetProduct?: never;
  readonly excludedComponents: readonly Datos101ExcludedComponent[];
  /** Analytic metadata only; never overwrite a contract or source provider. */
  readonly labels: readonly string[];
  readonly reason: Datos101ClassificationReason;
  readonly scope: Datos101ClassificationScope;
  readonly policyVersion: Datos101ClassificationPolicy['version'];
}

const EMPTY_COMPONENTS: readonly Datos101ExcludedComponent[] = Object.freeze([]);
const EMPTY_LABELS: readonly string[] = Object.freeze([]);
const AUTHORIZED_RESULT: Datos101ClassificationResult = Object.freeze({
  excludedComponents: POLICY_DATOS101.excludedComponents,
  labels: POLICY_DATOS101.labels,
  reason: 'AUTHORIZED_TEMPLUS_EXCLUSION',
  scope: POLICY_DATOS101.scope,
  policyVersion: POLICY_DATOS101.version,
});

function noClassification(
  reason: Datos101ClassificationReason,
): Datos101ClassificationResult {
  return Object.freeze({
    excludedComponents: EMPTY_COMPONENTS,
    labels: EMPTY_LABELS,
    reason,
    scope: 'NONE',
    policyVersion: POLICY_DATOS101.version,
  });
}

/**
 * Pure, immutable decision. Unknown/invalid identities and other months return
 * no override: absence of an exclusion is NOT proof of TEMPLUS use or zero cost.
 * There is no price/name/tariff match, global alias, join, or annual activation.
 */
export function resolveDatos101Classification(
  input: Datos101ClassificationInput,
): Datos101ClassificationResult {
  // Defensive runtime checks also cover an older or untyped DTO boundary.
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return noClassification('INVALID_INPUT');
  }
  const { contractCode, month } = input;
  if (
    typeof contractCode !== 'string' ||
    contractCode !== contractCode.trim() ||
    !/^[1-9][0-9]*$/.test(contractCode)
  ) {
    return noClassification('INVALID_CONTRACT_CODE');
  }
  if (
    typeof month !== 'string' ||
    month.length !== 7 ||
    !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month) ||
    month.slice(0, 4) === '0000'
  ) {
    return noClassification('INVALID_MONTH');
  }
  if (!POLICY_DATOS101.contractCodes.includes(contractCode)) {
    return noClassification('CONTRACT_NOT_AUTHORIZED');
  }
  if (!POLICY_DATOS101.months.includes(month)) {
    return noClassification('MONTH_NOT_AUTHORIZED');
  }
  return AUTHORIZED_RESULT;
}
