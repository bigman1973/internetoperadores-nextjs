/**
 * Item 1: analytical Cacatúa classification by exact ISP contract code.
 * No IO, native assignments, tariff aliases, financial projection or cost allocation.
 * The approved monthly baseline is November 2026, not a historical effective date.
 */
export type CacatuaProduct = 'Aire Networks' | 'Cablemóvil/Xfera';
/** Structural subset of NetworkComponent; no dependency on the matrix/engine. */
export type CacatuaExcludedComponent = 'TEMPLUS' | 'XOC' | 'COGENT' | 'RIPE';
export type CacatuaGroup = 'aire' | 'retained-xfera' | 'pending';
export type CacatuaScope =
  | 'monthly-2026-11'
  | 'explicit-annual-window'
  | 'outside-authorized-window'
  | 'invalid-month'
  | 'invalid-annual-window';
export type CacatuaReason =
  | 'AUTHORIZED_EXACT_CODE_TO_AIRE'
  | 'AUTHORIZED_EXACT_CODE_RETAINED_XFERA'
  | 'AUTHORIZED_EXACT_CODE_REMAINS_PENDING'
  | 'UNLISTED_CONTRACT_CODE'
  | 'OUTSIDE_AUTHORIZED_WINDOW'
  | 'INVALID_MONTH'
  | 'INVALID_ANNUAL_WINDOW';
export type CacatuaCostHandling =
  | 'aire-pbx-invoice-link-required'
  | 'joint-xfera-declaration-only'
  | 'preserve-pending'
  | 'unchanged';

export interface CacatuaPolicy {
  readonly id: 1;
  readonly version: 'cacatua-exact-codes-v1';
  readonly authorization: '20261216-classification-authorized:items:1';
  readonly authorizedMonthlyPeriod: '2026-11';
  readonly moveToAire: readonly string[];
  readonly remainXfera: readonly string[];
  readonly remainPending: readonly string[];
  readonly targetAire: 'Aire Networks';
  readonly targetXfera: 'Cablemóvil/Xfera';
  readonly excludedComponentsForAire: readonly CacatuaExcludedComponent[];
  readonly retainedXferaMonthlyDeclaration: {
    readonly contractCodes: readonly string[];
    readonly totalCents: 3948;
    readonly currency: 'EUR';
    readonly cadence: 'monthly';
    readonly payer: 'Vola';
    readonly basis: 'joint-business-declaration';
    readonly additive: false;
    readonly perContractAmount: null;
    readonly financialEvidence: false;
  };
  readonly airePbxCost: {
    readonly basis: 'supplier-pbx-invoice-required';
    readonly amount: null;
    readonly financialEvidence: false;
  };
  readonly preserveGlobalIncome: true;
  readonly mutateNativeAssignments: false;
}

const MOVE_TO_AIRE = Object.freeze([
  '389', '414', '768', '818', '847', '856', '960', '992', '1052',
  '1502', '1598', '2069', '2196', '2282', '2294', '2295', '2363',
  '2581', '2615', '2646', '2712', '2755', '2799', '2825', '2826',
  '2906', '3006', '3027', '3071', '3199', '3219', '3291', '3423',
  '3433', '3451', '3563',
]);
const REMAIN_XFERA = Object.freeze(['2038', '2815', '3208', '3862']);
const REMAIN_PENDING = Object.freeze(['1025']);
const EXCLUDED_RED_COMPONENTS: readonly CacatuaExcludedComponent[] = Object.freeze([
  'TEMPLUS', 'XOC', 'COGENT', 'RIPE',
]);
const NO_COMPONENTS: readonly CacatuaExcludedComponent[] = Object.freeze([]);
const NO_LABELS: readonly string[] = Object.freeze([]);
const AIRE_LABELS = Object.freeze([
  'CACATUA_AIRE', 'COSTE_PBX_AIRE_PENDIENTE', 'EXCLUIDO_RED_PROPIA',
]);
const XFERA_LABELS = Object.freeze([
  'CACATUA_XFERA_RETENIDA', 'COSTE_CONJUNTO_NO_REPARTIDO',
]);
const PENDING_LABELS = Object.freeze(['CACATUA_CLASIFICACION_PENDIENTE']);

/** The joint declaration occurs once here, never as a per-contract cost. */
export const CACATUA_POLICY: CacatuaPolicy = Object.freeze({
  id: 1,
  version: 'cacatua-exact-codes-v1',
  authorization: '20261216-classification-authorized:items:1',
  authorizedMonthlyPeriod: '2026-11',
  moveToAire: MOVE_TO_AIRE,
  remainXfera: REMAIN_XFERA,
  remainPending: REMAIN_PENDING,
  targetAire: 'Aire Networks',
  targetXfera: 'Cablemóvil/Xfera',
  excludedComponentsForAire: EXCLUDED_RED_COMPONENTS,
  retainedXferaMonthlyDeclaration: Object.freeze({
    contractCodes: REMAIN_XFERA,
    totalCents: 3948,
    currency: 'EUR',
    cadence: 'monthly',
    payer: 'Vola',
    basis: 'joint-business-declaration',
    additive: false,
    perContractAmount: null,
    financialEvidence: false,
  }),
  airePbxCost: Object.freeze({
    basis: 'supplier-pbx-invoice-required',
    amount: null,
    financialEvidence: false,
  }),
  preserveGlobalIncome: true,
  mutateNativeAssignments: false,
});

/**
 * Optional explicit annual authorization supplied by the integrating caller.
 * Both endpoints must be valid inclusive months of the same year. No dates are
 * inferred from authorization time, product names, or the November snapshot.
 */
export interface CacatuaExplicitAnnualWindow {
  readonly kind: 'explicit-annual-window';
  readonly startMonth: string;
  readonly endMonth: string;
}
export interface CacatuaClassificationInput {
  readonly contractCode: string;
  readonly month: string;
  readonly annualWindow?: CacatuaExplicitAnnualWindow;
}
export interface CacatuaClassificationDecision {
  readonly contractCode: string;
  readonly month: string;
  readonly scope: CacatuaScope;
  /** Membership metadata alone is not permission to apply an inactive decision. */
  readonly authorizedGroup: CacatuaGroup | null;
  readonly applies: boolean;
  readonly targetProduct?: CacatuaProduct;
  readonly excludedComponents: readonly CacatuaExcludedComponent[];
  readonly labels: readonly string[];
  readonly reason: CacatuaReason;
  readonly costHandling: CacatuaCostHandling;
  readonly incomeHandling: 'transfer-between-products-preserve-global' | 'preserve';
  /** A classification/declaration is never native receipt evidence. */
  readonly financialEvidence: false;
}

function validMonth(value: string): boolean {
  return typeof value === 'string'
    && value.length === 7
    && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
    && value.slice(0, 4) !== '0000';
}
function validAnnualWindow(window: CacatuaExplicitAnnualWindow): boolean {
  return window !== null && typeof window === 'object'
    && window.kind === 'explicit-annual-window'
    && validMonth(window.startMonth) && validMonth(window.endMonth)
    && window.startMonth.slice(0, 4) === window.endMonth.slice(0, 4)
    && window.startMonth <= window.endMonth;
}
function authorizedGroup(code: string): CacatuaGroup | null {
  // Intentionally no trimming, number coercion, regex tariff matching or aliases.
  if (MOVE_TO_AIRE.includes(code)) return 'aire';
  if (REMAIN_XFERA.includes(code)) return 'retained-xfera';
  if (REMAIN_PENDING.includes(code)) return 'pending';
  return null;
}

/**
 * Integrate by contractCode before matrix candidate selection, regardless of the
 * legacy product/provider. Apply targetProduct to the analytical sale product;
 * transfer its existing income between products without changing global income.
 * This function returns instructions only: no amounts, invoices or totals.
 * Nonmembers/inactive decisions are no-ops. 1025 has no product override and must
 * stay pending. Retained Xfera contracts have no individual price allocation.
 */
export function resolveCacatuaClassification(
  input: CacatuaClassificationInput,
): CacatuaClassificationDecision {
  const { contractCode, month, annualWindow } = input;
  const group = authorizedGroup(contractCode);
  const base = {
    contractCode,
    month,
    authorizedGroup: group,
    applies: false,
    excludedComponents: NO_COMPONENTS,
    labels: NO_LABELS,
    costHandling: 'unchanged' as const,
    incomeHandling: 'preserve' as const,
    financialEvidence: false as const,
  };
  if (!validMonth(month)) {
    return Object.freeze({ ...base, scope: 'invalid-month', reason: 'INVALID_MONTH' });
  }
  if (annualWindow !== undefined && !validAnnualWindow(annualWindow)) {
    return Object.freeze({ ...base, scope: 'invalid-annual-window', reason: 'INVALID_ANNUAL_WINDOW' });
  }
  const inAnnualWindow = annualWindow !== undefined
    && month >= annualWindow.startMonth && month <= annualWindow.endMonth;
  const scope: CacatuaScope = month === CACATUA_POLICY.authorizedMonthlyPeriod
    ? 'monthly-2026-11'
    : inAnnualWindow ? 'explicit-annual-window' : 'outside-authorized-window';
  if (scope === 'outside-authorized-window') {
    return Object.freeze({ ...base, scope, reason: 'OUTSIDE_AUTHORIZED_WINDOW' });
  }
  if (group === 'aire') {
    return Object.freeze({
      ...base, scope, applies: true, targetProduct: CACATUA_POLICY.targetAire,
      excludedComponents: EXCLUDED_RED_COMPONENTS, labels: AIRE_LABELS,
      reason: 'AUTHORIZED_EXACT_CODE_TO_AIRE',
      costHandling: 'aire-pbx-invoice-link-required',
      incomeHandling: 'transfer-between-products-preserve-global',
    });
  }
  if (group === 'retained-xfera') {
    return Object.freeze({
      ...base, scope, applies: true, targetProduct: CACATUA_POLICY.targetXfera,
      labels: XFERA_LABELS, reason: 'AUTHORIZED_EXACT_CODE_RETAINED_XFERA',
      costHandling: 'joint-xfera-declaration-only',
    });
  }
  if (group === 'pending') {
    return Object.freeze({
      ...base, scope, applies: true, labels: PENDING_LABELS,
      reason: 'AUTHORIZED_EXACT_CODE_REMAINS_PENDING', costHandling: 'preserve-pending',
    });
  }
  return Object.freeze({ ...base, scope, reason: 'UNLISTED_CONTRACT_CODE' });
}
