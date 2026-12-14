/** Pure normalized NET-of-VAT income. No imports, DB, network, environment or raw ISP aliases.
 * Decimal inputs MUST be decimal text, never JS monetary numbers. In particular,
 * importe_remesar (VAT-inclusive collection amount) is NOT an explicitNet input.
 * AMOUNT is the signed discount for the whole line, not a per-unit discount.
 * Credit signs belong to the normalized inputs: no abs(), implicit quantity=1,
 * sign inference, missing discount=0, or intermediate monetary rounding.
 */
export const BILLED_LINE_INCOME_SCHEMA = 'billed-line-income-20261209-v1' as const;
export type BilledLineDiscountKind = 'NONE' | 'AMOUNT' | 'PERCENT' | 'UNKNOWN';
export type BilledLineIncomeStatus = 'KNOWN' | 'PENDING' | 'CONFLICT';
export type BilledLineNetAuthority = 'ISP_DOCUMENT_NET' | 'ISP_QUANTITY_PRICE_TAX_CORROBORATED';
export type BilledLineMatchConfidence = 'SEGURO' | 'PROBABLE' | 'DUDOSO';
export type BilledLineIncomeReason =
  | 'MISSING_QUANTITY' | 'INVALID_QUANTITY' | 'MISSING_UNIT_PRICE' | 'INVALID_UNIT_PRICE'
  | 'UNKNOWN_DISCOUNT_KIND' | 'MISSING_DISCOUNT_AMOUNT' | 'INVALID_DISCOUNT_AMOUNT'
  | 'MISSING_DISCOUNT_PERCENT' | 'INVALID_DISCOUNT_PERCENT' | 'DISCOUNT_KIND_CONFLICT'
  | 'INVALID_EXPLICIT_NET' | 'EXPLICIT_NET_MISMATCH' | 'DUPLICATE_IDENTITY_CONFLICT';

export interface BilledLineIncomeInput {
  /** Canonical invoice identity and stable source line ID/ordinal; never amount-based. */
  invoiceId: string;
  lineId: string;
  quantity?: string | null;
  unitPrice?: string | null;
  /** NONE must be explicit. Omitted/unrecognized kinds remain UNKNOWN at runtime. */
  discountKind: BilledLineDiscountKind;
  discountAmount?: string | null;
  discountPercent?: string | null;
  /** Accredited exact net excluding VAT. Never copy a generic amount/collection total here. */
  explicitNet?: string | null;
  /** Explicit opt-in: caller validates the source/authority, including tax corroboration.
   * This pure function does not query ISP/DB or certify a provider. A valid authority
   * makes valid explicitNet authoritative even with unknown discount or formula mismatch;
   * formula/reasons remain audit information. Never allocate header discounts here. */
  netAuthority?: BilledLineNetAuthority;
  /** Caller-owned evidence; SAFE_ONLY_V2 requires SEGURO, never upgrades confidence. */
  matchConfidence?: BilledLineMatchConfidence;
  candidateContractCodes?: string[];
  /** Opaque attributable-source references, distinct from invoice-line sourceLocator.
   * Optional so legacy content signatures remain identical. Validated by coverage core. */
  contractReferenceKeys?: readonly string[];
  invoiceDate?: string | null;
  contractCode?: string | null;
  clientId?: string | null;
  productId?: string | null;
  description?: string | null;
  sourceLocator?: string | null;
}

export interface NormalizedBilledLineIncome {
  invoiceId: string;
  lineId: string;
  quantity: string | null;
  unitPrice: string | null;
  discountKind: BilledLineDiscountKind;
  discountAmount: string | null;
  discountPercent: string | null;
  explicitNet: string | null;
  /** Absent on legacy normalized content, preserving its exact contentKey. */
  netAuthority?: BilledLineNetAuthority;
  matchConfidence?: BilledLineMatchConfidence;
  candidateContractCodes?: string[];
  contractReferenceKeys?: readonly string[];
  invoiceDate: string | null;
  contractCode: string | null;
  clientId: string | null;
  productId: string | null;
  description: string | null;
  sourceLocator: string | null;
}

export interface BilledLineIncome {
  identityKey: string;
  /** Canonical content signature, not an amount-dependent identity or a cryptographic hash. */
  contentKey: string;
  normalized: NormalizedBilledLineIncome;
  status: BilledLineIncomeStatus;
  reasons: BilledLineIncomeReason[];
  formulaNetDecimalExact: string | null;
  /** Legacy explicit-only net is PENDING; validated netAuthority opts into KNOWN. */
  netDecimalExact: string | null;
  netCents: string | null;
  netSource: 'FORMULA' | 'EXPLICIT_NET' | null;
  /** Strict exact comparison: equal rounded cents alone do not validate an explicit net. */
  explicitNetValidation: 'NOT_SUPPLIED' | 'NOT_CHECKABLE' | 'MATCH' | 'MISMATCH' | 'INVALID';
}

export interface BilledLineIncomeDuplicateConflict {
  identityKey: string;
  invoiceId: string;
  lineId: string;
  contentKeys: string[];
}

export interface DeduplicatedBilledLineIncome {
  /** Deterministic identity order. A conflicting identity has no usable net. */
  lines: BilledLineIncome[];
  /** Only repeats of identical normalized content, not different conflicting variants. */
  duplicateCount: number;
  conflicts: BilledLineIncomeDuplicateConflict[];
}

export interface BilledInvoiceIncomeInput {
  invoiceId: string;
  /** Canonical header NET base, excluding VAT. No fallback to collection/gross totals. */
  baseNet: string | null;
  /** null = missing detail; [] = an explicitly supplied empty detail. */
  lines: readonly BilledLineIncomeInput[] | null;
  /** Explicit complete source census, never inferred from a bounded page or sum alone. */
  detailExhaustive?: boolean;
}

export type BilledInvoiceIncomeReason = 'MISSING_INVOICE_BASE' | 'INVALID_INVOICE_BASE'
  | 'MISSING_DETAIL' | 'DETAIL_NOT_EXHAUSTIVE' | 'LINE_INVOICE_MISMATCH'
  | 'PENDING_LINES' | 'CONFLICTING_LINES' | 'DETAIL_BASE_MISMATCH';

export interface ReconciledBilledInvoiceIncome extends DeduplicatedBilledLineIncome {
  invoiceId: string;
  status: 'COMPLETE' | 'PENDING';
  reasons: BilledInvoiceIncomeReason[];
  baseNetDecimalExact: string | null;
  baseNetCents: string | null;
  /** Sum of usable exact nets, including explicit-only net on a pending line. */
  knownNetDecimalExact: string;
  /** Round the exact sum once, rather than summing individually rounded line cents. */
  knownNetCents: string;
  /** baseNetDecimalExact = knownNetDecimalExact + pendingResidueDecimalExact. */
  pendingResidueDecimalExact: string | null;
  /** Balancing cents = baseNetCents - knownNetCents; preserves the cents invariant too. */
  pendingResidueCents: string | null;
  detailComplete: boolean;
  rejectedLineKeys: string[];
}

export class BilledLineIncomeError extends Error {
  constructor(public readonly code: 'INVALID_INVOICE_ID' | 'INVALID_LINE_ID' | 'INVALID_CENTS') {
    super(code);
    this.name = 'BilledLineIncomeError';
  }
}

type Decimal = { coefficient: bigint; scale: number };
const ZERO = BigInt(0), ONE = BigInt(1), TWO = BigInt(2), TEN = BigInt(10), HUNDRED = BigInt(100);
const MAX_SAFE_CENTS = BigInt('9007199254740991');
const zeroDecimal = (): Decimal => ({ coefficient: ZERO, scale: 0 });
const power = (scale: number): bigint => TEN ** BigInt(scale);
const missing = (value: unknown): boolean => value === null || value === undefined;

/** Bounds are on source text only; products/sums retain all resulting decimal places. */
function parseDecimal(value: unknown): Decimal | null {
  if (typeof value !== 'string' || !/^-?\d{1,40}(?:\.\d{1,40})?$/.test(value.trim())) return null;
  const text = value.trim(), negative = text.startsWith('-');
  const [whole, fraction = ''] = text.replace(/^-/, '').split('.');
  return { coefficient: BigInt(whole + fraction) * (negative ? -ONE : ONE), scale: fraction.length };
}

function decimalText(value: Decimal): string {
  if (value.coefficient === ZERO) return '0';
  const negative = value.coefficient < ZERO;
  const digits = (negative ? -value.coefficient : value.coefficient).toString().padStart(value.scale + 1, '0');
  const whole = value.scale ? digits.slice(0, -value.scale) : digits;
  const fraction = value.scale ? digits.slice(-value.scale).replace(/0+$/, '') : '';
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

function add(a: Decimal, b: Decimal): Decimal {
  const scale = Math.max(a.scale, b.scale);
  return { coefficient: a.coefficient * power(scale - a.scale) + b.coefficient * power(scale - b.scale), scale };
}
function subtract(a: Decimal, b: Decimal): Decimal { return add(a, { coefficient: -b.coefficient, scale: b.scale }); }
function multiply(a: Decimal, b: Decimal): Decimal { return { coefficient: a.coefficient * b.coefficient, scale: a.scale + b.scale }; }
function equal(a: Decimal, b: Decimal): boolean { return subtract(a, b).coefficient === ZERO; }

/** HALF_UP in magnitude (negative ties away from zero), at cents exactly once. */
function roundedCents(value: Decimal): string {
  const negative = value.coefficient < ZERO;
  const numerator = (negative ? -value.coefficient : value.coefficient) * HUNDRED;
  const denominator = power(value.scale);
  const cents = numerator / denominator + (numerator % denominator * TWO >= denominator ? ONE : ZERO);
  return (negative ? -cents : cents).toString();
}

function identityPart(value: unknown, code: 'INVALID_INVOICE_ID' | 'INVALID_LINE_ID'): string {
  if (typeof value !== 'string' || !value.trim()) throw new BilledLineIncomeError(code);
  return value.trim();
}

/** JSON tuple is collision-safe even when IDs contain delimiters; no amount or content. */
export function billedLineIncomeIdentity(invoiceId: string, lineId: string): string {
  return JSON.stringify([identityPart(invoiceId, 'INVALID_INVOICE_ID'), identityPart(lineId, 'INVALID_LINE_ID')]);
}

/** The only JS Number conversion: safe integer cents at a presentation boundary. */
export function billedIncomeCentsToSafeNumber(cents: string | null): number | null {
  if (cents === null) return null;
  if (typeof cents !== 'string' || !/^-?\d+$/.test(cents)) throw new BilledLineIncomeError('INVALID_CENTS');
  const value = BigInt(cents);
  return value > MAX_SAFE_CENTS || value < -MAX_SAFE_CENTS ? null : Number(value);
}

function textOrNull(value: string | null | undefined): string | null { return value ?? null; }
function normalizedDecimal(value: string | null | undefined): string | null {
  if (missing(value)) return null;
  const parsed = parseDecimal(value);
  // Retain invalid source text in the content signature; different invalid content conflicts too.
  return parsed ? decimalText(parsed) : String(value);
}

export function computeBilledLineIncome(input: BilledLineIncomeInput): BilledLineIncome {
  const invoiceId = identityPart(input.invoiceId, 'INVALID_INVOICE_ID');
  const lineId = identityPart(input.lineId, 'INVALID_LINE_ID');
  const discountKind: BilledLineDiscountKind = ['NONE', 'AMOUNT', 'PERCENT', 'UNKNOWN'].includes(input.discountKind)
    ? input.discountKind : 'UNKNOWN';
  const normalized: NormalizedBilledLineIncome = {
    invoiceId, lineId, quantity: normalizedDecimal(input.quantity), unitPrice: normalizedDecimal(input.unitPrice),
    discountKind, discountAmount: normalizedDecimal(input.discountAmount), discountPercent: normalizedDecimal(input.discountPercent),
    explicitNet: normalizedDecimal(input.explicitNet), invoiceDate: textOrNull(input.invoiceDate),
    contractCode: textOrNull(input.contractCode), clientId: textOrNull(input.clientId), productId: textOrNull(input.productId),
    description: textOrNull(input.description), sourceLocator: textOrNull(input.sourceLocator),
  };
  // Do not add absent opt-in fields (not even null) to legacy content signatures.
  if (input.netAuthority !== undefined) normalized.netAuthority = input.netAuthority;
  if (input.matchConfidence !== undefined) normalized.matchConfidence = input.matchConfidence;
  if (input.candidateContractCodes !== undefined) normalized.candidateContractCodes = Array.isArray(input.candidateContractCodes)
    ? [...new Set(input.candidateContractCodes.filter(c => typeof c === 'string').map(c => c.trim()).filter(Boolean))].sort() : [];
  // Retain duplicates/invalid variants for conflict detection; never sanitize bad
  // coverage into good evidence. The projection validates the original key arrays.
  if (input.contractReferenceKeys !== undefined) normalized.contractReferenceKeys = Array.isArray(input.contractReferenceKeys)
    ? [...input.contractReferenceKeys] : input.contractReferenceKeys;
  const reasons: BilledLineIncomeReason[] = [];
  const quantity = parseDecimal(input.quantity), unitPrice = parseDecimal(input.unitPrice);
  if (!quantity) reasons.push(missing(input.quantity) ? 'MISSING_QUANTITY' : 'INVALID_QUANTITY');
  if (!unitPrice) reasons.push(missing(input.unitPrice) ? 'MISSING_UNIT_PRICE' : 'INVALID_UNIT_PRICE');
  let discount: Decimal | null = null;
  let percent: Decimal | null = null;
  if (discountKind === 'NONE') {
    if (!missing(input.discountAmount) || !missing(input.discountPercent)) reasons.push('DISCOUNT_KIND_CONFLICT');
    else discount = zeroDecimal();
  } else if (discountKind === 'AMOUNT') {
    if (!missing(input.discountPercent)) reasons.push('DISCOUNT_KIND_CONFLICT');
    discount = parseDecimal(input.discountAmount);
    if (!discount) reasons.push(missing(input.discountAmount) ? 'MISSING_DISCOUNT_AMOUNT' : 'INVALID_DISCOUNT_AMOUNT');
  } else if (discountKind === 'PERCENT') {
    if (!missing(input.discountAmount)) reasons.push('DISCOUNT_KIND_CONFLICT');
    percent = parseDecimal(input.discountPercent);
    if (!percent) reasons.push(missing(input.discountPercent) ? 'MISSING_DISCOUNT_PERCENT' : 'INVALID_DISCOUNT_PERCENT');
    else if (percent.coefficient < ZERO || subtract(percent, { coefficient: HUNDRED, scale: 0 }).coefficient > ZERO) {
      reasons.push('INVALID_DISCOUNT_PERCENT');
    }
  } else reasons.push('UNKNOWN_DISCOUNT_KIND');

  let formula: Decimal | null = null;
  if (quantity && unitPrice && reasons.length === 0) {
    const grossNetOfVat = multiply(quantity, unitPrice);
    if (percent) {
      const percentProduct = multiply(grossNetOfVat, percent);
      discount = { coefficient: percentProduct.coefficient, scale: percentProduct.scale + 2 };
    }
    formula = subtract(grossNetOfVat, discount!);
  }
  const explicitSupplied = !missing(input.explicitNet), explicitNet = parseDecimal(input.explicitNet);
  if (explicitSupplied && !explicitNet) reasons.push('INVALID_EXPLICIT_NET');
  const explicitNetValidation: BilledLineIncome['explicitNetValidation'] = !explicitSupplied ? 'NOT_SUPPLIED'
    : !explicitNet ? 'INVALID' : !formula ? 'NOT_CHECKABLE' : equal(formula, explicitNet) ? 'MATCH' : 'MISMATCH';
  if (explicitNetValidation === 'MISMATCH') reasons.push('EXPLICIT_NET_MISMATCH');
  const conflict = reasons.includes('DISCOUNT_KIND_CONFLICT') || reasons.includes('EXPLICIT_NET_MISMATCH');
  // Invalid/missing formula inputs keep a valid accredited explicit net known, but PENDING.
  const authoritative = (input.netAuthority === 'ISP_DOCUMENT_NET' || input.netAuthority === 'ISP_QUANTITY_PRICE_TAX_CORROBORATED') && explicitNet !== null;
  const net = authoritative ? explicitNet : conflict || reasons.includes('INVALID_EXPLICIT_NET') ? null : formula ?? explicitNet;
  // Do not let an invalid JS number alias valid decimal text in a first-wins dedupe.
  const invalidDecimalInputs = (['quantity', 'unitPrice', 'discountAmount', 'discountPercent', 'explicitNet'] as const)
    .filter(field => !missing(input[field]) && !parseDecimal(input[field]))
    .map(field => [field, typeof input[field], String(input[field])]);
  const contentKey = JSON.stringify({ normalized, invalidDecimalInputs,
    unsupportedDiscountKind: input.discountKind === discountKind ? null : [typeof input.discountKind, String(input.discountKind)] });
  return {
    identityKey: billedLineIncomeIdentity(invoiceId, lineId), contentKey, normalized,
    status: authoritative ? 'KNOWN' : conflict ? 'CONFLICT' : reasons.length ? 'PENDING' : 'KNOWN', reasons,
    formulaNetDecimalExact: formula ? decimalText(formula) : null,
    netDecimalExact: net ? decimalText(net) : null, netCents: net ? roundedCents(net) : null,
    netSource: net ? authoritative ? 'EXPLICIT_NET' : formula ? 'FORMULA' : 'EXPLICIT_NET' : null, explicitNetValidation,
  };
}

/** No first-wins/source correction: any different content for one identity blocks that identity. */
export function dedupeBilledLineIncome(inputs: readonly BilledLineIncomeInput[]): DeduplicatedBilledLineIncome {
  const groups = new Map<string, Map<string, BilledLineIncome>>();
  let duplicateCount = 0;
  for (const input of inputs) {
    const line = computeBilledLineIncome(input);
    let variants = groups.get(line.identityKey);
    if (!variants) { variants = new Map(); groups.set(line.identityKey, variants); }
    if (variants.has(line.contentKey)) duplicateCount++;
    else variants.set(line.contentKey, line);
  }
  const lines: BilledLineIncome[] = [], conflicts: BilledLineIncomeDuplicateConflict[] = [];
  for (const identityKey of [...groups.keys()].sort()) {
    const variants = groups.get(identityKey)!;
    const contentKeys = [...variants.keys()].sort(), line = variants.get(contentKeys[0])!;
    if (contentKeys.length === 1) lines.push(line);
    else {
      conflicts.push({ identityKey, invoiceId: line.normalized.invoiceId, lineId: line.normalized.lineId, contentKeys });
      lines.push({ ...line, status: 'CONFLICT', reasons: [...line.reasons, 'DUPLICATE_IDENTITY_CONFLICT'],
        netDecimalExact: null, netCents: null, netSource: null });
    }
  }
  return { lines, duplicateCount, conflicts };
}

/** Header is conserved, never added to the detail. Unknown/unlinked lines keep their identity. */
export function reconcileBilledInvoiceIncome(input: BilledInvoiceIncomeInput): ReconciledBilledInvoiceIncome {
  const invoiceId = identityPart(input.invoiceId, 'INVALID_INVOICE_ID');
  const reasons: BilledInvoiceIncomeReason[] = [];
  const base = parseDecimal(input.baseNet);
  if (!base) reasons.push(missing(input.baseNet) ? 'MISSING_INVOICE_BASE' : 'INVALID_INVOICE_BASE');
  if (missing(input.lines)) reasons.push('MISSING_DETAIL');
  if (input.detailExhaustive !== true) reasons.push('DETAIL_NOT_EXHAUSTIVE');
  const deduped = dedupeBilledLineIncome(input.lines ?? []);
  const lines = deduped.lines.filter(line => line.normalized.invoiceId === invoiceId);
  const rejectedLineKeys = deduped.lines.filter(line => line.normalized.invoiceId !== invoiceId).map(line => line.identityKey);
  if (rejectedLineKeys.length) reasons.push('LINE_INVOICE_MISMATCH');
  if (lines.some(line => line.status === 'PENDING')) reasons.push('PENDING_LINES');
  if (lines.some(line => line.status === 'CONFLICT')) reasons.push('CONFLICTING_LINES');
  // Internal computed exact nets can exceed source's 40-place bound: do not re-parse them as source text.
  let known = zeroDecimal();
  for (const line of lines) {
    if (line.netDecimalExact === null) continue;
    const text = line.netDecimalExact, negative = text.startsWith('-');
    const [whole, fraction = ''] = text.replace(/^-/, '').split('.');
    known = add(known, { coefficient: BigInt(whole + fraction) * (negative ? -ONE : ONE), scale: fraction.length });
  }
  if (base && !equal(base, known)) reasons.push('DETAIL_BASE_MISMATCH');
  const knownNetCents = roundedCents(known), baseNetCents = base ? roundedCents(base) : null;
  const detailComplete = reasons.length === 0;
  return {
    invoiceId, status: detailComplete ? 'COMPLETE' : 'PENDING', reasons, lines,
    duplicateCount: deduped.duplicateCount, conflicts: deduped.conflicts, rejectedLineKeys,
    baseNetDecimalExact: base ? decimalText(base) : null, baseNetCents,
    knownNetDecimalExact: decimalText(known), knownNetCents,
    pendingResidueDecimalExact: base ? decimalText(subtract(base, known)) : null,
    pendingResidueCents: baseNetCents === null ? null : (BigInt(baseNetCents) - BigInt(knownNetCents)).toString(),
    detailComplete,
  };
}
