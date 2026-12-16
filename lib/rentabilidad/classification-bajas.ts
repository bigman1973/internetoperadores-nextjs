/**
 * Item 5: Victor's explicit commercial census decision, not native lifecycle data.
 * This module has no I/O, product aliases, prices, allocations or ledger filters.
 */
export type BajasExcludedComponent = "MONTHLY_ACTIVE_CENSUS";

export interface BajasClassificationPolicy {
  readonly id: 5;
  readonly version: "bajas-censo-noviembre-2026-v1";
  readonly authority: "VICTOR_EXPLICIT_COMMERCIAL_DECISION";
  readonly contractCodes: readonly string[];
  readonly authorizedMonth: "2026-11";
  readonly excludedComponentsArray: readonly BajasExcludedComponent[];
  readonly extrapolateToOtherMonths: false;
}

/** Exact ISP commercial contract codes; never internal IDs or customer names. */
export const CLASSIFICATION_BAJAS_POLICY = Object.freeze({
  id: 5,
  version: "bajas-censo-noviembre-2026-v1",
  authority: "VICTOR_EXPLICIT_COMMERCIAL_DECISION",
  contractCodes: Object.freeze(["5398", "5399", "5354", "5457", "5429"] as const),
  authorizedMonth: "2026-11",
  excludedComponentsArray: Object.freeze(["MONTHLY_ACTIVE_CENSUS"] as const),
  extrapolateToOtherMonths: false,
} as const satisfies BajasClassificationPolicy);

/** Optional source-native fields. Unknown states/dates are preserved verbatim. */
export interface BajasNativeState {
  readonly state?: string | null;
  readonly active?: boolean | null;
  readonly startDate?: string | null;
  readonly endDate?: string | null;
  readonly effectiveEndDate?: string | null;
  readonly datesPending?: boolean;
  readonly source?: string | null;
  readonly version?: number | string | null;
}

export interface BajasClassificationInput<
  TNativeState extends BajasNativeState = BajasNativeState,
> {
  readonly contractCode: string;
  /** Strict YYYY-MM. There is no annual window authorized for this item. */
  readonly month: string;
  readonly nativeState?: TNativeState | null;
  /**
   * Actual billed income from source receipts for this exact code and month.
   * Never populate this from forecast, contracted income, costs or a client total.
   * Omission/null means unknown, not zero or proof of absent historical invoices.
   * The guard does not verify provenance and does not certify financial evidence.
   */
  readonly billedIncome?: number | null;
}

export type BajasClassificationReasonCode =
  | "AUTHORIZED_NOVEMBER_CENSUS_EXCLUSION"
  | "CONTRACT_NOT_AUTHORIZED"
  | "MONTH_NOT_AUTHORIZED"
  | "INVALID_MONTH"
  | "INVALID_CONTRACT_CODE"
  | "POSITIVE_BILLED_INCOME"
  | "INVALID_BILLED_INCOME";

export type BajasClassificationDecision =
  | "EXCLUDED_FROM_MONTHLY_CENSUS"
  | "NOT_APPLICABLE"
  | "REJECTED";

export type BajasBilledIncomeStatus =
  | "UNKNOWN"
  | "NON_POSITIVE"
  | "POSITIVE"
  | "INVALID";

export interface BajasClassificationScope {
  readonly kind: "MONTHLY_ACTIVE_CENSUS";
  readonly authorizedMonth: "2026-11";
  readonly requestedMonth: string;
  readonly extrapolateToOtherMonths: false;
  readonly preserveHistoricalRecords: true;
  readonly preserveInvoiceLedger: true;
  readonly preserveNativeState: true;
  readonly preserveFinancialAmounts: true;
}

export interface BajasClassificationResult<
  TNativeState extends BajasNativeState = BajasNativeState,
> {
  readonly contractCode: string;
  readonly excluded: boolean;
  readonly decision: BajasClassificationDecision;
  /** No product reclassification is authorized by the census decision. */
  readonly targetProduct?: never;
  readonly excludedComponentsArray: readonly BajasExcludedComponent[];
  readonly labels: readonly string[];
  readonly reasonCode: BajasClassificationReasonCode;
  readonly reason: string;
  readonly scope: Readonly<BajasClassificationScope>;
  /** Original object reference; no invented dates, state changes or source writes. */
  readonly preservedNativeState: Readonly<TNativeState> | null | undefined;
  readonly billedIncomeStatus: BajasBilledIncomeStatus;
}

const NO_COMPONENTS: readonly BajasExcludedComponent[] = Object.freeze([]);
const NO_LABELS: readonly string[] = Object.freeze([]);
const EXCLUSION_LABELS: readonly string[] = Object.freeze([
  "BAJA_DECISION_VICTOR",
  "SOLO_CENSO_2026_11",
  "ESTADO_NATIVO_SIN_MODIFICAR",
]);
const REJECTION_LABELS: readonly string[] = Object.freeze([
  "EXCLUSION_RECHAZADA",
  "FACTURAS_E_HISTORICO_CONSERVADOS",
]);

function billedIncomeStatus(value: number | null | undefined): BajasBilledIncomeStatus {
  if (value === undefined || value === null) return "UNKNOWN";
  if (typeof value !== "number" || !Number.isFinite(value)) return "INVALID";
  return value > 0 ? "POSITIVE" : "NON_POSITIVE";
}

/**
 * Resolve only the authorized November active-census classification.
 *
 * Callers must retain contract identity, invoice lines (including credits/zero
 * lines), direct documented costs and historical records independently of this
 * census flag. REJECTED means keep the record and surface the conflict, never
 * drop positive billed income. This function never resolves native lifecycle or
 * calculates forecast, contracted income, financial totals or annual effects.
 *
 * Return wrappers and policy arrays are frozen; caller-owned native state is
 * passed through without cloning, freezing or otherwise mutating the input.
 */
export function resolveBajasClassification<
  TNativeState extends BajasNativeState = BajasNativeState,
>(input: BajasClassificationInput<TNativeState>): BajasClassificationResult<TNativeState> {
  const status = billedIncomeStatus(input.billedIncome);
  const scope: Readonly<BajasClassificationScope> = Object.freeze({
    kind: "MONTHLY_ACTIVE_CENSUS",
    authorizedMonth: CLASSIFICATION_BAJAS_POLICY.authorizedMonth,
    requestedMonth: input.month,
    extrapolateToOtherMonths: false,
    preserveHistoricalRecords: true,
    preserveInvoiceLedger: true,
    preserveNativeState: true,
    preserveFinancialAmounts: true,
  });

  const result = (
    decision: BajasClassificationDecision,
    reasonCode: BajasClassificationReasonCode,
    reason: string,
  ): BajasClassificationResult<TNativeState> => Object.freeze({
    contractCode: input.contractCode,
    excluded: decision === "EXCLUDED_FROM_MONTHLY_CENSUS",
    decision,
    excludedComponentsArray: decision === "EXCLUDED_FROM_MONTHLY_CENSUS"
      ? CLASSIFICATION_BAJAS_POLICY.excludedComponentsArray
      : NO_COMPONENTS,
    labels: decision === "EXCLUDED_FROM_MONTHLY_CENSUS"
      ? EXCLUSION_LABELS
      : decision === "REJECTED" ? REJECTION_LABELS : NO_LABELS,
    reasonCode,
    reason,
    scope,
    preservedNativeState: input.nativeState,
    billedIncomeStatus: status,
  });

  if (typeof input.contractCode !== "string" || input.contractCode.length === 0) {
    return result("REJECTED", "INVALID_CONTRACT_CODE", "Se requiere un código comercial ISP literal no vacío.");
  }
  if (typeof input.month !== "string" || !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(input.month)) {
    return result("REJECTED", "INVALID_MONTH", "Se requiere un mes válido con formato YYYY-MM; no se admite un ámbito anual.");
  }
  if (!CLASSIFICATION_BAJAS_POLICY.contractCodes.some(code => code === input.contractCode)) {
    return result("NOT_APPLICABLE", "CONTRACT_NOT_AUTHORIZED", "El código no pertenece a las cinco bajas autorizadas; sin cambios.");
  }
  if (input.month !== CLASSIFICATION_BAJAS_POLICY.authorizedMonth) {
    return result("NOT_APPLICABLE", "MONTH_NOT_AUTHORIZED", "La decisión de Víctor se limita al censo de 2026-11; no se extrapola a otros meses.");
  }
  if (status === "INVALID") {
    return result("REJECTED", "INVALID_BILLED_INCOME", "Ingreso facturado no válido: conservar el registro y resolver la evidencia antes de excluirlo del censo.");
  }
  if (status === "POSITIVE") {
    return result("REJECTED", "POSITIVE_BILLED_INCOME", "Exclusión rechazada por ingreso facturado positivo en este código y mes; conservar ingreso, facturas e histórico.");
  }
  return result(
    "EXCLUDED_FROM_MONTHLY_CENSUS",
    "AUTHORIZED_NOVEMBER_CENSUS_EXCLUSION",
    "Baja comercial explícita de Víctor: excluir sólo del censo activo de 2026-11, sin inferir fecha efectiva ni modificar estado nativo, histórico o facturas.",
  );
}
