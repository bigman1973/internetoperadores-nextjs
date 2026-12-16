/**
 * Item 6. Classification metadata only; no IO, allocations or financial totals.
 * Business contract codes are exact strings, not personal IDs or name aliases.
 * Only November 2026 is authorized. No annual/retroactive window is implied.
 */
export type FamiliaLabel = 'a cuenta' | 'familia';
export type FamiliaScope = 'STAGING_MONTHLY_2026_11' | 'NONE';
export type FamiliaPolicy = Readonly<{
  id: 6;
  version: 'CLASSIFICATION_FAMILIA_V1';
  month: '2026-11';
  scope: 'STAGING_MONTHLY_2026_11';
  contracts: readonly Readonly<{ contractCode: string; label: FamiliaLabel }>[];
  uncontractedMobileNames: readonly string[];
}>;

export const POLICY_FAMILIA: FamiliaPolicy = Object.freeze({
  id: 6,
  version: 'CLASSIFICATION_FAMILIA_V1',
  month: '2026-11',
  scope: 'STAGING_MONTHLY_2026_11',
  contracts: Object.freeze([
    Object.freeze({ contractCode: '5497', label: 'a cuenta' as const }),
    Object.freeze({ contractCode: '5499', label: 'a cuenta' as const }),
    Object.freeze({ contractCode: '5881', label: 'a cuenta' as const }),
    Object.freeze({ contractCode: '1867', label: 'a cuenta' as const }),
    Object.freeze({ contractCode: '5363', label: 'a cuenta' as const }),
    Object.freeze({ contractCode: '5407', label: 'a cuenta' as const }),
    Object.freeze({ contractCode: '5368', label: 'familia' as const }),
  ]),
  // Eligibility only. These names are never matched against line descriptions.
  uncontractedMobileNames: Object.freeze(['Eugeni', 'Rosa', 'Mar', 'Carla', 'Pere Roselló']),
});

export type FamiliaResolutionReason =
  | 'AUTHORIZED_EXACT_CONTRACT'
  | 'CONTRACT_NOT_AUTHORIZED'
  | 'INVALID_MONTH'
  | 'OUTSIDE_AUTHORIZED_MONTH';
export type FamiliaResolution = Readonly<{
  targetProduct?: string;
  excludedComponents: readonly string[];
  labels: readonly FamiliaLabel[];
  reason: FamiliaResolutionReason;
  scope: FamiliaScope;
  incomePolicy: 'DISPLAY_ZERO_PRESERVE_NATIVE' | 'PRESERVE_NATIVE';
  costPolicy: 'RETAIN_KNOWN_KEEP_UNKNOWN' | 'PRESERVE_NATIVE';
}>;
const EMPTY_COMPONENTS: readonly string[] = Object.freeze([]);
const EMPTY_LABELS: readonly FamiliaLabel[] = Object.freeze([]);
const LABELS_A_CUENTA: readonly FamiliaLabel[] = Object.freeze(['a cuenta']);
const LABELS_FAMILIA: readonly FamiliaLabel[] = Object.freeze(['familia']);

function monthReason(month: string): 'INVALID_MONTH' | 'OUTSIDE_AUTHORIZED_MONTH' | null {
  if (typeof month !== 'string' || month.length !== 7 || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return 'INVALID_MONTH';
  return month === POLICY_FAMILIA.month ? null : 'OUTSIDE_AUTHORIZED_MONTH';
}

/** Resolve only metadata. A matching code does NOT establish contract existence.
 * Call for an existing contract, or use classifyFamiliaExistingContracts below.
 * DISPLAY_ZERO is analytic presentation authorization: never overwrite billed/raw
 * income, matching coverage, historic discounts or invoice lines. Unknown cost
 * remains unknown/null, even if an existing source reports a zero placeholder.
 * No technical product/component, provider, weight or native cost is changed.
 */
export function resolveFamiliaClassification(input: Readonly<{ contractCode: string; month: string }>): FamiliaResolution {
  const invalidMonth = monthReason(input.month);
  const entry = invalidMonth ? undefined : POLICY_FAMILIA.contracts.find(row => row.contractCode === input.contractCode);
  return Object.freeze({
    excludedComponents: EMPTY_COMPONENTS,
    labels: entry ? (entry.label === 'familia' ? LABELS_FAMILIA : LABELS_A_CUENTA) : EMPTY_LABELS,
    reason: invalidMonth ?? (entry ? 'AUTHORIZED_EXACT_CONTRACT' : 'CONTRACT_NOT_AUTHORIZED'),
    scope: entry ? POLICY_FAMILIA.scope : 'NONE',
    incomePolicy: entry ? 'DISPLAY_ZERO_PRESERVE_NATIVE' : 'PRESERVE_NATIVE',
    costPolicy: entry ? 'RETAIN_KNOWN_KEEP_UNKNOWN' : 'PRESERVE_NATIVE',
  });
}

export type FamiliaExistingContractRecord = Readonly<{ contractCode: string; classification: FamiliaResolution }>;
export type FamiliaExistingContractResult = Readonly<{
  scope: FamiliaScope;
  records: readonly FamiliaExistingContractRecord[];
  /** Absence from caller input only; NOT absence in ISP or a native census. */
  missingInSuppliedInput: readonly string[];
  /** Ambiguous authorized codes are diagnosed, not classified twice. */
  duplicateAuthorizedCodes: readonly string[];
}>;

/** Does not construct a contract or change input rows. No costs or person IDs. */
export function classifyFamiliaExistingContracts(input: Readonly<{
  month: string;
  contractCodes: readonly string[];
}>): FamiliaExistingContractResult {
  if (monthReason(input.month)) return Object.freeze({
    scope: 'NONE', records: Object.freeze([]), missingInSuppliedInput: Object.freeze([]), duplicateAuthorizedCodes: Object.freeze([]),
  });
  const records: FamiliaExistingContractRecord[] = [];
  const missing: string[] = [];
  const duplicates: string[] = [];
  for (const entry of POLICY_FAMILIA.contracts) {
    const count = input.contractCodes.filter(code => code === entry.contractCode).length;
    if (count === 0) missing.push(entry.contractCode);
    else if (count > 1) duplicates.push(entry.contractCode);
    else records.push(Object.freeze({ contractCode: entry.contractCode, classification: resolveFamiliaClassification({ contractCode: entry.contractCode, month: input.month }) }));
  }
  return Object.freeze({
    scope: POLICY_FAMILIA.scope,
    records: Object.freeze(records),
    missingInSuppliedInput: Object.freeze(missing),
    duplicateAuthorizedCodes: Object.freeze(duplicates),
  });
}

export type FamiliaCostState = 'REAL' | 'ESTIMADO' | 'PENDIENTE';
/** Caller supplies existing reconciliation lines, never a tariff/theoretical cost.
 * This module cannot attest receipt provenance; validate it upstream. Do not
 * publish this private source-level structure ledger as individual person costs.
 */
export type FamiliaMovistarExistingCostLine = Readonly<{
  lineKey: string;
  month: string;
  provider: string;
  origin: 'existing_reconciliation';
  serviceReference: string | null;
  sourceHash: string;
  sourceVersion: string;
  contractCode: string | null;
  amountCents: string | null;
  state: FamiliaCostState;
  alreadyInStructure: boolean;
}>;
/** Explicit corroborated exact binding, supplied by the parent from source
 * evidence. There are no hardcoded service references in the authorized item.
 * Do not build these bindings from descriptions, prices, names or other clients.
 * beneficiary checks authorized eligibility only and is omitted from results.
 */
export type FamiliaMovistarServiceRef = Readonly<{
  month: string;
  beneficiary: string;
  label: FamiliaLabel;
  serviceReference: string;
  lineKey: string;
  sourceHash: string;
  sourceVersion: string;
}>;
export type FamiliaMovistarStructureFragment = Readonly<{
  lineKey: string;
  month: string;
  provider: 'MOVISTAR';
  serviceReference: string;
  sourceHash: string;
  sourceVersion: string;
  amountCents: string | null;
  state: FamiliaCostState;
  labels: readonly FamiliaLabel[];
  scope: 'STAGING_MONTHLY_2026_11';
  target: 'structure';
  nonAdditive: true;
  alreadyInStructure: boolean;
  /** Known REAL source amount only; never attests payment or full coverage. */
  costKnown: boolean;
}>;
export type FamiliaMovistarRejectionReason =
  | 'INVALID_SOURCE_LINE'
  | 'DUPLICATE_SOURCE_LINE'
  | 'EXISTING_CONTRACT_NOT_ELIGIBLE'
  | 'NO_EXACT_AUTHORIZED_SERVICE_REF'
  | 'AMBIGUOUS_AUTHORIZED_SERVICE_REF';
export type FamiliaMovistarExtraction = Readonly<{
  scope: FamiliaScope;
  fragments: readonly FamiliaMovistarStructureFragment[];
  rejected: readonly Readonly<{ lineKey: string; reason: FamiliaMovistarRejectionReason }>[];
  unresolvedAuthorizations: number;
}>;

function nonblank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
function validAuthorization(ref: FamiliaMovistarServiceRef, month: string): boolean {
  return ref.month === month && POLICY_FAMILIA.uncontractedMobileNames.includes(ref.beneficiary)
    && (ref.label === 'a cuenta' || ref.label === 'familia')
    && nonblank(ref.lineKey) && nonblank(ref.serviceReference) && nonblank(ref.sourceVersion)
    && typeof ref.sourceHash === 'string' && ref.sourceHash.length === 64 && /^[a-f0-9]{64}$/.test(ref.sourceHash);
}
function exactSourceRef(line: FamiliaMovistarExistingCostLine, ref: FamiliaMovistarServiceRef): boolean {
  return ref.month === line.month && ref.lineKey === line.lineKey && ref.serviceReference === line.serviceReference
    && ref.sourceHash === line.sourceHash && ref.sourceVersion === line.sourceVersion;
}

/** Extract non-additive existing source fragments only. No reference = no
 * extraction; a coincidental MULTISIM name or a Telefónica/global alias never
 * qualifies. Contract-linked lines cannot enter this uncontracted-mobile path.
 * Amounts, signs, state and unknowns are preserved, not summed or made REAL.
 * Repeated identities/bindings fail closed. A line already in structure stays a
 * subcategory only. The parent must conserve the original source budget once.
 */
export function extractFamiliaMovistarStructureLines(input: Readonly<{
  month: string;
  lines: readonly FamiliaMovistarExistingCostLine[];
  authorizedServiceRefs: readonly FamiliaMovistarServiceRef[];
}>): FamiliaMovistarExtraction {
  if (monthReason(input.month)) return Object.freeze({
    scope: 'NONE', fragments: Object.freeze([]), rejected: Object.freeze([]), unresolvedAuthorizations: input.authorizedServiceRefs.length,
  });
  const fragments: FamiliaMovistarStructureFragment[] = [];
  const rejected: Array<Readonly<{ lineKey: string; reason: FamiliaMovistarRejectionReason }>> = [];
  const resolvedRefs = new Set<FamiliaMovistarServiceRef>();
  const reject = (lineKey: string, reason: FamiliaMovistarRejectionReason) => rejected.push(Object.freeze({ lineKey, reason }));
  for (const line of input.lines) {
    const valid = line.month === input.month && line.provider === 'MOVISTAR' && line.origin === 'existing_reconciliation'
      && nonblank(line.lineKey) && nonblank(line.serviceReference) && nonblank(line.sourceVersion)
      && typeof line.sourceHash === 'string' && line.sourceHash.length === 64 && /^[a-f0-9]{64}$/.test(line.sourceHash)
      && (line.amountCents === null || (typeof line.amountCents === 'string' && line.amountCents === line.amountCents.trim() && /^-?\d+$/.test(line.amountCents)))
      && (line.state === 'REAL' || line.state === 'ESTIMADO' || line.state === 'PENDIENTE')
      && typeof line.alreadyInStructure === 'boolean';
    if (!valid) { reject(line.lineKey, 'INVALID_SOURCE_LINE'); continue; }
    if (line.contractCode !== null) { reject(line.lineKey, 'EXISTING_CONTRACT_NOT_ELIGIBLE'); continue; }
    if (input.lines.filter(candidate => candidate.provider === line.provider && candidate.month === line.month && candidate.lineKey === line.lineKey).length !== 1) {
      reject(line.lineKey, 'DUPLICATE_SOURCE_LINE'); continue;
    }
    const refs = input.authorizedServiceRefs.filter(ref => validAuthorization(ref, input.month) && exactSourceRef(line, ref));
    if (refs.length === 0) { reject(line.lineKey, 'NO_EXACT_AUTHORIZED_SERVICE_REF'); continue; }
    if (refs.length !== 1) { reject(line.lineKey, 'AMBIGUOUS_AUTHORIZED_SERVICE_REF'); continue; }
    const ref = refs[0];
    resolvedRefs.add(ref);
    fragments.push(Object.freeze({
      lineKey: line.lineKey, month: line.month, provider: 'MOVISTAR', serviceReference: line.serviceReference!,
      sourceHash: line.sourceHash, sourceVersion: line.sourceVersion,
      amountCents: line.amountCents, state: line.state,
      labels: ref.label === 'familia' ? LABELS_FAMILIA : LABELS_A_CUENTA,
      scope: POLICY_FAMILIA.scope, target: 'structure', nonAdditive: true,
      alreadyInStructure: line.alreadyInStructure, costKnown: line.amountCents !== null && line.state === 'REAL',
    }));
  }
  return Object.freeze({
    scope: POLICY_FAMILIA.scope, fragments: Object.freeze(fragments), rejected: Object.freeze(rejected),
    unresolvedAuthorizations: input.authorizedServiceRefs.length - resolvedRefs.size,
  });
}
