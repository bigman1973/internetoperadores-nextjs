import { createHash } from 'node:crypto';

/** Pure PR25 proposal engine. No IO, source IDs, client-name matching, amounts or sign inference.
 * Callers must supply BUSINESS client/contract/article codes and canonical signed decimal unit prices.
 * active=false excludes a contract; omitted/null activity is unknown and can never be SEGURO.
 * contractCode in a result is populated ONLY for SEGURO; candidates are non-additive review evidence.
 */
export const BILLED_CONTRACT_MATCHING_VERSION = 'PR25_BILLED_CONTRACT_MATCHING_V1' as const;
export type BilledContractMatchClassification = 'SEGURO' | 'PROBABLE' | 'DUDOSO';
export interface BilledMatchingLine {
  clientCode: string | null;
  invoiceId: string | null;
  lineId: string | null;
  articleCode?: string | null;
  tariff?: string | null;
  description?: string | null;
  unitPrice?: string | null;
  /** SHA256 of normalized description n-grams. NOT a full-description hash or a customer/NIF hash.
   * The source adapter is responsible for provenance and completeness; only exact tariff/alias hashes count.
   */
  descriptionMatchHashes?: readonly string[] | null;
}
export interface BilledMatchingContract {
  clientCode: string | null;
  contractCode: string | null;
  articleCode?: string | null;
  tariff?: string | null;
  unitPrice?: string | null;
  active?: boolean | null;
}
export type BilledContractMatchEvidence = 'ARTICLE_EXACT' | 'TARIFF_EXACT' | 'TARIFF_ALIAS'
  | 'DESCRIPTION_EXACT' | 'DESCRIPTION_ALIAS' | 'DESCRIPTION_HASH_EXACT' | 'DESCRIPTION_HASH_ALIAS'
  | 'FUZZY_TARIFF' | 'UNIT_PRICE_EXACT';
export type BilledContractMatchReason = 'INVALID_LINE_IDENTITY' | 'MISSING_CLIENT_CODE'
  | 'INVALID_CONTRACTS' | 'NO_CLIENT_CONTRACTS' | 'NO_EVIDENCE' | 'PRICE_ONLY'
  | 'FUZZY_ONLY' | 'MULTIPLE_CANDIDATES' | 'PRICE_NOT_DISAMBIGUATED'
  | 'PRICE_DISAMBIGUATED' | 'UNIT_PRICE_CONFLICT' | 'INVALID_UNIT_PRICE'
  | 'IDENTITY_EVIDENCE_CONFLICT' | 'CONTRACT_CODE_CONFLICT' | 'ACTIVITY_UNKNOWN'
  | 'UNIQUE_EXACT_CANDIDATE';
export interface BilledContractMatchCandidate {
  contractCode: string;
  evidence: BilledContractMatchEvidence[];
  priceComparison: 'EXACT' | 'DIFFERENT' | 'UNKNOWN';
  active: boolean | null;
  blocked: boolean;
}
export interface BilledContractMatch {
  version: typeof BILLED_CONTRACT_MATCHING_VERSION;
  invoiceId: string | null;
  lineId: string | null;
  clientCode: string | null;
  classification: BilledContractMatchClassification;
  /** An applicable business contract code, never an internal ID or a fuzzy proposal. */
  contractCode: string | null;
  candidateContractCodes: string[];
  candidates: BilledContractMatchCandidate[];
  reasons: BilledContractMatchReason[];
}

/** Shared normalization for adapter SHA256 and exact tariff/alias comparison. */
export function normalizeBilledTariff(text: unknown): string {
  return typeof text === 'string' ? text.normalize('NFKD').replace(/\p{M}/gu, '')
    .toUpperCase().replace(/[^A-Z0-9]/g, ' ').trim().replace(/\s+/g, ' ') : '';
}
/** Formatting only: never read clientId/id/name, never coerce numeric native IDs to business codes. */
export function normalizeBilledMatchingClientCode(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  const match = /^(?:ISP)?(\d+)$/i.exec(text);
  return match ? match[1].replace(/^0+(?=\d)/, '') : text;
}

const ALIASES: readonly (readonly string[])[] = [
  ['BUZON GOOGLE WORKSPACE', 'LICENCIA GOOGLE WORKSPACE INDIVIDUAL'],
  ['BUZON MICROSOFT OFFICE 365', 'LICENCIA MICROSOFT OFFICE 365'],
];
const GENERIC = new Set(('BUZON LICENCIA INDIVIDUAL SERVICIO SERVICIOS TARIFA CUOTA MENSUAL MES '
  + 'FACTURACION FACTURADO FACTURA ABONO CONCEPTO ARTICULO PRODUCTO INTERNET TELEFONIA '
  + 'OFICINA OFFICE BASICO PREMIUM ESTANDAR STANDARD TOTAL EMPRESA EMPRESARIAL DE DEL LA EL LOS LAS Y PARA CON').split(' '));
const MONTH = '(?:ENERO|FEBRERO|MARZO|ABRIL|MAYO|JUNIO|JULIO|AGOSTO|SEPTIEMBRE|SETIEMBRE|OCTUBRE|NOVIEMBRE|DICIEMBRE|JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)';
const MONTH_SUFFIX = new RegExp(`(?: (?:MES (?:DE )?)?(?:${MONTH}(?: (?:DE )?20\\d{2})?|20\\d{2} (?:0?[1-9]|1[0-2])|(?:0?[1-9]|1[0-2]) 20\\d{2}))$`);
const PREFIX = /^(?:CUOTA|FACTURACION|FACTURADO|ABONO)(?: DE)? /;
const cmp = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;
const article = (value: unknown): string => text(value)?.toUpperCase() ?? '';
const hash = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');
const variants = (value: string): readonly string[] => ALIASES.find(group => group.includes(value)) ?? [value];
const exact = (e: BilledContractMatchEvidence): boolean => e !== 'FUZZY_TARIFF' && e !== 'UNIT_PRICE_EXACT';

/** Ignore inherited fields and do not execute getters, even when copying applicable lines. */
function data(row: unknown, key: string): unknown {
  if (!row || typeof row !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(row, key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}
function unsafeFields(row: unknown, fields: readonly string[]): boolean {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return true;
  return fields.some(key => {
    const descriptor = Object.getOwnPropertyDescriptor(row, key);
    return descriptor ? !('value' in descriptor) : key in row;
  });
}
const LINE_FIELDS = ['clientCode', 'invoiceId', 'lineId', 'articleCode', 'tariff', 'description', 'unitPrice', 'descriptionMatchHashes'];
const CONTRACT_FIELDS = ['clientCode', 'contractCode', 'articleCode', 'tariff', 'unitPrice', 'active'];

/** Exact source decimal normalization. No Number conversion, rounding, abs(), exponent or currency parsing. */
function decimal(value: unknown): string | null {
  if (typeof value !== 'string' || !/^-?\d{1,40}(?:\.\d{1,40})?$/.test(value.trim())) return null;
  const source = value.trim(), negative = source.startsWith('-');
  const [whole, fraction = ''] = source.replace(/^-/, '').split('.');
  const normalized = `${whole.replace(/^0+(?=\d)/, '')}${fraction.replace(/0+$/, '') ? '.' + fraction.replace(/0+$/, '') : ''}`;
  return negative && normalized !== '0' ? '-' + normalized : normalized;
}
/** Full phrase specificity, not matching arbitrary shared words such as LICENCIA, INTERNET or MENSUAL. */
function specific(value: string): boolean {
  return value.split(' ').some(token => token.length >= 4 && !GENERIC.has(token) && !/^\d+$/.test(token));
}
function descriptionCore(value: string): string {
  return value.replace(MONTH_SUFFIX, '').replace(PREFIX, '');
}
function fuzzy(a: string, b: string): boolean {
  if (!a || !b || !specific(a) || !specific(b)) return false;
  // A complete phrase inside extra prose is review-only, even with a matching price.
  if (` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `)) return true;
  const wordsA = a.split(' ').filter(w => w.length >= 3 && !GENERIC.has(w));
  const wordsB = b.split(' ').filter(w => w.length >= 3 && !GENERIC.has(w));
  const common = new Set(wordsA.filter(w => wordsB.includes(w))).size;
  return common >= 2 && common / Math.max(new Set(wordsA).size, new Set(wordsB).size) >= 0.8;
}
interface ContractSnapshot {
  clientCode: string; contractCode: string; articleCode: string; tariff: string;
  price: string | null; priceInvalid: boolean; active: boolean | null; unsafe: boolean;
}

/** One invoice line, deterministic result independent of contract order. Repeated identical contract
 * rows are deduplicated by business code; conflicting variants of a code block safe application.
 * Exact article/tariff evidence precedes price. Price alone or fuzzy evidence NEVER becomes SEGURO.
 */
export function matchBilledContract(
  line: BilledMatchingLine | null | undefined,
  contracts: readonly BilledMatchingContract[] | null | undefined,
): BilledContractMatch {
  const clientCode = normalizeBilledMatchingClientCode(data(line, 'clientCode'));
  const invoiceId = text(data(line, 'invoiceId')), lineId = text(data(line, 'lineId'));
  const result: BilledContractMatch = { version: BILLED_CONTRACT_MATCHING_VERSION, invoiceId, lineId,
    clientCode: clientCode || null, classification: 'DUDOSO', contractCode: null,
    candidateContractCodes: [], candidates: [], reasons: [] };
  if (!invoiceId || !lineId || unsafeFields(line, LINE_FIELDS)) result.reasons.push('INVALID_LINE_IDENTITY');
  if (!clientCode) result.reasons.push('MISSING_CLIENT_CODE');
  if (!Array.isArray(contracts)) result.reasons.push('INVALID_CONTRACTS');
  if (result.reasons.length) return result;

  const groups = new Map<string, Map<string, ContractSnapshot>>();
  for (const source of contracts!) {
    const client = normalizeBilledMatchingClientCode(data(source, 'clientCode'));
    const code = text(data(source, 'contractCode'));
    if (!code || client !== clientCode) continue;
    const rawPrice = data(source, 'unitPrice'), rawActive = data(source, 'active');
    const row: ContractSnapshot = { clientCode: client, contractCode: code,
      articleCode: article(data(source, 'articleCode')), tariff: normalizeBilledTariff(data(source, 'tariff')),
      price: decimal(rawPrice), priceInvalid: rawPrice != null && decimal(rawPrice) === null,
      active: typeof rawActive === 'boolean' ? rawActive : null, unsafe: unsafeFields(source, CONTRACT_FIELDS) };
    const signature = JSON.stringify(row);
    if (!groups.has(code)) groups.set(code, new Map());
    groups.get(code)!.set(signature, row);
  }
  const lineArticle = article(data(line, 'articleCode')), lineTariff = normalizeBilledTariff(data(line, 'tariff'));
  const description = normalizeBilledTariff(data(line, 'description')), core = descriptionCore(description);
  const priceInput = data(line, 'unitPrice'), price = decimal(priceInput);
  const priceInvalid = priceInput != null && price === null;
  const rawHashes = data(line, 'descriptionMatchHashes');
  const hashes = new Set<string>();
  if (Array.isArray(rawHashes)) for (let i = 0; i < rawHashes.length; i++) {
    const value = data(rawHashes, String(i));
    if (typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value)) hashes.add(value.toLowerCase());
  }
  let eligible = 0;
  const conflicts = new Set<string>(), unknownActivity = new Set<string>(), invalidPrices = new Set<string>();
  for (const code of [...groups.keys()].sort(cmp)) {
    const entries = [...groups.get(code)!.values()].sort((a, b) => cmp(JSON.stringify(a), JSON.stringify(b)));
    if (entries.every(row => row.active === false)) continue;
    eligible++;
    const evidence = new Set<BilledContractMatchEvidence>();
    let identityConflict = false;
    for (const row of entries) {
      if (row.active === false) continue;
      if (lineArticle && row.articleCode && lineArticle === row.articleCode) evidence.add('ARTICLE_EXACT');
      if (lineTariff && row.tariff) {
        if (lineTariff === row.tariff) evidence.add('TARIFF_EXACT');
        else if (variants(row.tariff).includes(lineTariff)) evidence.add('TARIFF_ALIAS');
      }
      if (row.tariff && specific(row.tariff)) for (const variant of variants(row.tariff)) {
        if (core && core === variant) evidence.add(variant === row.tariff ? 'DESCRIPTION_EXACT' : 'DESCRIPTION_ALIAS');
        if (hashes.has(hash(variant))) evidence.add(variant === row.tariff ? 'DESCRIPTION_HASH_EXACT' : 'DESCRIPTION_HASH_ALIAS');
      }
      if ([lineTariff, description].some(value => fuzzy(value, row.tariff))) evidence.add('FUZZY_TARIFF');
      // A supplied contradictory article or explicit tariff is never ignored in favour of another field/price.
      if (lineArticle && row.articleCode && lineArticle !== row.articleCode) identityConflict = true;
      if (lineTariff && row.tariff && !variants(row.tariff).includes(lineTariff)) identityConflict = true;
      if (price !== null && row.price === price) evidence.add('UNIT_PRICE_EXACT');
    }
    if (!evidence.size) continue;
    const row = entries[0], codeConflict = entries.length !== 1 || entries.some(r => r.unsafe);
    if (codeConflict) conflicts.add(code);
    if (entries.some(r => r.active === null)) unknownActivity.add(code);
    if (entries.some(r => r.priceInvalid)) invalidPrices.add(code);
    result.candidates.push({ contractCode: code, evidence: [...evidence].sort(cmp),
      priceComparison: price === null || row.price === null || codeConflict ? 'UNKNOWN' : price === row.price ? 'EXACT' : 'DIFFERENT',
      active: codeConflict ? null : row.active, blocked: codeConflict || identityConflict });
    if (identityConflict) result.reasons.push('IDENTITY_EVIDENCE_CONFLICT');
  }
  result.candidateContractCodes = result.candidates.map(row => row.contractCode);
  const exactCandidates = result.candidates.filter(row => row.evidence.some(exact));
  const review = exactCandidates.length ? exactCandidates : result.candidates;
  if (!review.length) { result.reasons.push(eligible ? 'NO_EVIDENCE' : 'NO_CLIENT_CONTRACTS'); return result; }
  const addReason = (reason: BilledContractMatchReason): void => { if (!result.reasons.includes(reason)) result.reasons.push(reason); };
  if (priceInvalid) addReason('INVALID_UNIT_PRICE');
  if (review.some(row => conflicts.has(row.contractCode))) addReason('CONTRACT_CODE_CONFLICT');
  if (review.some(row => unknownActivity.has(row.contractCode))) addReason('ACTIVITY_UNKNOWN');
  if (review.some(row => invalidPrices.has(row.contractCode))) addReason('INVALID_UNIT_PRICE');
  if (!exactCandidates.length) {
    addReason(review.some(row => row.evidence.includes('FUZZY_TARIFF')) ? 'FUZZY_ONLY' : 'PRICE_ONLY');
    result.classification = review.length === 1 && !review[0].blocked ? 'PROBABLE' : 'DUDOSO';
  } else {
    let chosen = exactCandidates.length === 1 ? exactCandidates[0] : undefined;
    if (exactCandidates.length > 1) {
      addReason('MULTIPLE_CANDIDATES');
      const priced = exactCandidates.filter(row => row.priceComparison === 'EXACT');
      // Unknown prices cannot be excluded by price, nor conflicting/unknown-activity exact rows.
      if (priced.length === 1 && exactCandidates.every(row => row.priceComparison !== 'UNKNOWN' && !row.blocked && row.active === true)) {
        chosen = priced[0]; addReason('PRICE_DISAMBIGUATED');
      } else addReason('PRICE_NOT_DISAMBIGUATED');
    }
    if (chosen) {
      if (chosen.priceComparison === 'DIFFERENT') addReason('UNIT_PRICE_CONFLICT');
      const safe = !chosen.blocked && chosen.active === true && !priceInvalid
        && !invalidPrices.has(chosen.contractCode) && chosen.priceComparison !== 'DIFFERENT';
      if (safe) { result.classification = 'SEGURO'; result.contractCode = chosen.contractCode; addReason('UNIQUE_EXACT_CANDIDATE'); }
      else result.classification = chosen.blocked ? 'DUDOSO' : 'PROBABLE';
    }
  }
  result.reasons = [...new Set(result.reasons)].sort(cmp);
  return result;
}

/** Pure application boundary: recompute the proposal, preserve all original own data (quantity,
 * discounts, signed prices etc.), and never replace an existing link. Non-SEGURO returns the SAME line.
 * Structurally compatible with BilledLineIncomeInput; caller remains responsible for census/policy checks.
 */
export function applySafeBilledContractMatch<T extends BilledMatchingLine & { contractCode?: string | null }>(
  line: T, contracts: readonly BilledMatchingContract[] | null | undefined,
): T & { contractCode?: string | null } {
  const descriptor = Object.getOwnPropertyDescriptor(line, 'contractCode');
  if (descriptor && (!('value' in descriptor) || descriptor.value != null && descriptor.value !== '') || !descriptor && 'contractCode' in line) return line;
  const proposal = matchBilledContract(line, contracts);
  if (proposal.classification !== 'SEGURO' || !proposal.contractCode) return line;
  const descriptors = Object.getOwnPropertyDescriptors(line);
  if (Object.values(descriptors).some(value => !('value' in value))) return line;
  // Define on a new object without copying a potentially readonly source contractCode descriptor.
  const next = Object.create(Object.getPrototypeOf(line), Object.fromEntries(Object.entries(descriptors).filter(([key]) => key !== 'contractCode'))) as T;
  Object.defineProperty(next, 'contractCode', { value: proposal.contractCode, enumerable: true, writable: true, configurable: true });
  return next;
}
