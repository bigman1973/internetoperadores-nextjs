/**
 * Item 2: authorized analytical classification, not a tariff alias or a cost source.
 * Pure and browser-safe: no imports, IO, environment access or financial arithmetic.
 * Integrate before product aggregation and before every network candidate denominator.
 */
export type IpAireNetworkComponent = 'TEMPLUS' | 'XOC' | 'COGENT' | 'RIPE';

export interface IpAireClassificationInput {
  readonly contractCode: string;
  readonly month: string;
}

export interface IpAireClassificationScope {
  readonly itemId: 2;
  readonly policyId: 'IP_FIJAS_AIRE_V1';
  readonly kind: 'MONTHLY_ONLY';
  readonly authorizedMonth: '2026-11';
}

/** Effective flags for one authorized contract, never an edit to global IPFIJA. */
export interface IpAireNetworkEligibility {
  readonly inOwnNetwork: false;
  readonly templus: false;
  readonly xoc: false;
  readonly cogent: false;
  readonly ripe: false;
}

/** This directive cannot establish coverage without documentary provider evidence. */
export interface IpAireCostPolicy {
  readonly preserveDocumentedSources: true;
  readonly allowRevenueAllocation: false;
  readonly allowTariffPriceLink: false;
  readonly missingProviderCost: 'PENDING';
  readonly missingProviderCostMargin: null;
}

export type IpAireResolutionReason =
  | 'AUTHORIZED_EXACT_CONTRACT_CODE'
  | 'CONTRACT_NOT_ALLOWLISTED'
  | 'OUTSIDE_AUTHORIZED_MONTH'
  | 'INVALID_MONTH'
  | 'INVALID_INPUT';

export interface IpAireClassificationResolution {
  readonly applies: boolean;
  readonly targetProduct?: 'Aire Networks';
  readonly excludedComponents: readonly IpAireNetworkComponent[];
  readonly labels: readonly string[];
  readonly reason: IpAireResolutionReason;
  readonly scope: IpAireClassificationScope;
  readonly networkEligibility?: IpAireNetworkEligibility;
  readonly costPolicy?: IpAireCostPolicy;
}

export interface IpAireClassificationPolicy {
  readonly scope: IpAireClassificationScope;
  readonly matching: 'EXACT_CONTRACT_CODE';
  readonly contractCodes: readonly string[];
  readonly targetProduct: 'Aire Networks';
  readonly excludedComponents: readonly IpAireNetworkComponent[];
  readonly labels: readonly string[];
  readonly networkEligibility: IpAireNetworkEligibility;
  readonly costPolicy: IpAireCostPolicy;
  readonly globalTariffAlias: false;
}

const SCOPE: IpAireClassificationScope = Object.freeze({
  itemId: 2,
  policyId: 'IP_FIJAS_AIRE_V1',
  kind: 'MONTHLY_ONLY',
  authorizedMonth: '2026-11',
});

const NETWORK_ELIGIBILITY: IpAireNetworkEligibility = Object.freeze({
  inOwnNetwork: false,
  templus: false,
  xoc: false,
  cogent: false,
  ripe: false,
});

const COST_POLICY: IpAireCostPolicy = Object.freeze({
  preserveDocumentedSources: true,
  allowRevenueAllocation: false,
  allowTariffPriceLink: false,
  missingProviderCost: 'PENDING',
  missingProviderCostMargin: null,
});

export const IP_AIRE_CLASSIFICATION_POLICY: IpAireClassificationPolicy = Object.freeze({
  scope: SCOPE,
  matching: 'EXACT_CONTRACT_CODE',
  contractCodes: Object.freeze([
    '2844', '3538', '4591', '4633', '4634', '4900', '4916',
    '2937', '3180', '4078', '4685', '4313', '5251', '5532',
    '4412', '5550', '3926', '4559', '4706', '899',
  ]),
  targetProduct: 'Aire Networks',
  excludedComponents: Object.freeze<IpAireNetworkComponent[]>([
    'TEMPLUS', 'XOC', 'COGENT', 'RIPE',
  ]),
  labels: Object.freeze(['IP fijas Aire', 'Reclasificación analítica autorizada']),
  networkEligibility: NETWORK_ELIGIBILITY,
  costPolicy: COST_POLICY,
  globalTariffAlias: false,
});

const EMPTY_COMPONENTS: readonly IpAireNetworkComponent[] = Object.freeze([]);
const EMPTY_LABELS: readonly string[] = Object.freeze([]);
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;

function unchanged(reason: IpAireResolutionReason): IpAireClassificationResolution {
  return Object.freeze({
    applies: false,
    excludedComponents: EMPTY_COMPONENTS,
    labels: EMPTY_LABELS,
    reason,
    scope: SCOPE,
  });
}

/**
 * Only literal ISP business contract codes match. Names, prices, native provider,
 * product, tariff and internal IDs are neither inputs nor fallback selectors.
 * Other months are no-ops: this item has no authorized historical/annual window.
 * A resolved classification never implies a known, zero or paid supplier cost.
 */
export function resolveIpAireClassification(
  input: IpAireClassificationInput,
): IpAireClassificationResolution {
  if (!input || typeof input !== 'object'
    || typeof input.contractCode !== 'string' || typeof input.month !== 'string') {
    return unchanged('INVALID_INPUT');
  }
  if (!MONTH.test(input.month)) return unchanged('INVALID_MONTH');
  if (input.month !== SCOPE.authorizedMonth) return unchanged('OUTSIDE_AUTHORIZED_MONTH');
  if (!IP_AIRE_CLASSIFICATION_POLICY.contractCodes.includes(input.contractCode)) {
    return unchanged('CONTRACT_NOT_ALLOWLISTED');
  }
  return Object.freeze({
    applies: true,
    targetProduct: IP_AIRE_CLASSIFICATION_POLICY.targetProduct,
    excludedComponents: IP_AIRE_CLASSIFICATION_POLICY.excludedComponents,
    labels: IP_AIRE_CLASSIFICATION_POLICY.labels,
    reason: 'AUTHORIZED_EXACT_CONTRACT_CODE',
    scope: SCOPE,
    networkEligibility: NETWORK_ELIGIBILITY,
    costPolicy: COST_POLICY,
  });
}
