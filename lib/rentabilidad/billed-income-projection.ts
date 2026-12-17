import { reconcileBilledInvoiceIncome, computeBilledLineIncome, billedIncomeCentsToSafeNumber, type BilledInvoiceIncomeInput, type BilledLineIncomeInput, type BilledLineIncome, type ReconciledBilledInvoiceIncome } from './billed-line-income';

/** No IO/annual policy. Caller supplies a sealed, normalized OWN-month census after identity/policy filtering. */
export const BILLED_INCOME_PROJECTION_VERSION = 'PR25_BILLED_INCOME_V1' as const;
type Row = Record<string, any>;
export interface BilledIncomeProjectionCensus {
  month: string; complete: boolean; sourceHash: string;
  /** Optional additive context field: absent keeps the atomic legacy path intact.
   * Caller seals the census/hash and validates authority, source and SEGURO matches.
   * A complete census read does not assert that every document detail is valid. */
  matchingPolicy?: 'SAFE_ONLY_V2';
  /** SAFE_ONLY_V2 opt-in, absent preserves old censuses. When present, every
   * applied contract needs exactly one complete record. Keys are canonical,
   * nonempty opaque source-reference identities in line.contractReferenceKeys
   * (NOT sourceLocator, amounts/descriptions or invoice-line identityKey).
   * References and lines are many-to-many, but every attributable line must be safe.
   * Expected/covered sets must be nonempty, duplicate-free, equal, owned by one contract
   * and exactly corroborated by accepted lines, including identity checks.
   * Caller still certifies expected-reference exhaustiveness against its source;
   * this pure core cannot discover references omitted from both census and metadata. */
  contractCoverage?: readonly {
    contractCode: string; complete: boolean;
    expectedReferenceKeys: readonly string[]; coveredReferenceKeys: readonly string[];
  }[];
  invoices: readonly (BilledInvoiceIncomeInput & { clientCode?: string | null; number?: string | null })[];
}
export interface ContractBilledIncome {
  quantity?: string; lines: BilledLineIncome[]; originalIncomeCents: string;
  netCents: string; deltaCents: string; sourceHash: string;
}
export interface BilledIncomeProjectionReport extends Row {
  mode?: string; period: string; clients: Row[]; products: Row[]; contracts?: Row[]; controls: Row;
}
const BASE = 'billedIncomeProjectionBase', ZERO = BigInt(0), ONE = BigInt(1), TEN = BigInt(10);
const own = (r: Row, k: string) => Object.prototype.hasOwnProperty.call(r, k);
const rows = (v: unknown): Row[] => Array.isArray(v) ? v : [];
const numeric = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const baselineIncome = (row: Row): number | null => numeric(row.rawIncome) ? row.rawIncome : numeric(row.income) ? row.income : numeric(row.knownIncome) ? row.knownIncome : null;
/** Business code formatting ONLY; never map a native numeric customer ID to a business code. */
export function normalizeBilledIncomeClientCode(value: unknown): string {
  const text = String(value ?? '').trim(), match = /^(?:ISP)?(\d+)$/.exec(text);
  return match ? BigInt(match[1]).toString() : text;
}
function sumExact(values: string[]): string {
  const parts = values.map(v => { const [w, f = ''] = v.replace(/^-/, '').split('.'); return { n: BigInt(w + f) * (v.startsWith('-') ? -ONE : ONE), s: f.length }; });
  const scale = parts.reduce((s, p) => Math.max(s, p.s), 0), total = parts.reduce((n, p) => n + p.n * TEN ** BigInt(scale - p.s), ZERO);
  const digits = (total < ZERO ? -total : total).toString().padStart(scale + 1, '0');
  return `${total < ZERO ? '-' : ''}${scale ? digits.slice(0, -scale) + '.' + digits.slice(-scale) : digits}`;
}
function rounded(value: string): bigint {
  const [w, f = ''] = value.replace(/^-/, '').split('.');
  return (BigInt(w) * BigInt(100) + BigInt(f.padEnd(2, '0').slice(0, 2)) + (Number(f[2] ?? 0) >= 5 ? ONE : ZERO)) * (value.startsWith('-') ? -ONE : ONE);
}
function cents(value: unknown): bigint {
  if (!numeric(value)) throw Error('UNKNOWN_REPORT_INCOME');
  const n = Math.round(Math.abs(value) * 100 + Number.EPSILON * Math.max(1, Math.abs(value) * 100));
  if (!Number.isSafeInteger(n)) throw Error('UNSAFE_REPORT_AMOUNT');
  return BigInt(n) * (value < 0 ? -ONE : ONE);
}
function euro(value: bigint): number {
  const n = billedIncomeCentsToSafeNumber(value.toString());
  if (n === null) throw Error('UNSAFE_REPORT_AMOUNT');
  return n / 100;
}
function set(row: Row, changes: Row): void {
  const base = row[BASE] ??= { values: {}, absent: [] as string[] };
  for (const [key, value] of Object.entries(changes)) {
    if (!own(base.values, key) && !base.absent.includes(key)) {
      if (own(row, key)) base.values[key] = restoreBilledIncomeProjection({ value: row[key] }).value; else base.absent.push(key);
    }
    row[key] = value;
  }
}
/** Restore ONLY our inverse patches; other overlays and personal allocations remain opaque. */
export function restoreBilledIncomeProjection<T extends Row>(report: T): T {
  function restore(value: any): any {
    if (Array.isArray(value)) return value.map(restore);
    if (!value || typeof value !== 'object') return value;
    const base = value[BASE], next: Row = {};
    // Snapshot all enumerable values before descending, including symbol getters.
    for (const key of Reflect.ownKeys(value)) {
      if (key === BASE || !Object.prototype.propertyIsEnumerable.call(value, key)) continue;
      const child = value[key];
      if (typeof key !== 'string') continue;
      if (key in Object.prototype) Object.defineProperty(next, key, { value: child, enumerable: true, configurable: true, writable: true });
      else next[key] = child;
    }
    for (const key of Object.keys(next)) next[key] = restore(next[key]);
    if (base) { if (!base.values || !Array.isArray(base.absent)) throw Error('BILLED_INCOME_INVERSE_INVALID'); Object.assign(next, structuredClone(base.values)); for (const k of base.absent) delete next[k]; }
    return next;
  }
  return restore(report);
}
function protectedContract(row: Row): boolean {
  return row.product === 'Zoom' || row.product === 'ZOOM' || row.serviceCandidateProduct === 'Zoom' || row.serviceIncomeExcluded === true;
}
function adjust(row: Row, next: bigint | null, delta: bigint, contract = false, categories?: bigint[]): void {
  const changes: Row = { income: next === null ? null : euro(next), rawIncome: next === null ? null : euro(next) };
  if (own(row, 'knownIncome')) changes.knownIncome = next === null ? numeric(row.knownIncome) ? euro(cents(row.knownIncome) + delta) : null : euro(next);
  if (contract && own(row, 'incomePending')) changes.incomePending = false;
  // Single known nature is preserved; ambiguous mixed contracts are not reclassified from source text.
  const prior = baselineIncome(row);
  const nature = contract && prior !== null && prior !== 0 ? ['incomeIT', 'incomeOneOff'].find(k => numeric(row[k]) && cents(row[k]) === cents(prior)) ?? 'incomeRecurring' : 'incomeRecurring';
  if (own(row, nature)) changes[nature] = next !== null && numeric(row[nature]) ? euro(cents(row[nature]) + delta) : null;
  if (categories) ['incomeRecurring', 'incomeIT', 'incomeOneOff'].forEach((k, i) => { if (own(row, k)) changes[k] = next !== null && numeric(row[k]) ? euro(cents(row[k]) + categories[i]) : null; });
  const pending = (row.pending && (!contract || row.incomePending !== true)) || row.costPending || row.pendingCost || row.personalPending || (!contract && row.incomePending);
  if (contract && own(row, 'pending') && row.incomePending === true) changes.pending = Boolean(pending);
  const cost = own(row, 'rawCost') ? row.rawCost : row.cost, estimate = own(row, 'rawEstimatedCost') ? row.rawEstimatedCost : row.estimatedCost;
  const known = !pending && numeric(cost), estimatedKnown = !own(row, 'estimatedCost') && !own(row, 'rawEstimatedCost') || numeric(estimate);
  const margin = next !== null && known ? next - cents(cost) : null, provisional = margin !== null && estimatedKnown ? margin - (numeric(estimate) ? cents(estimate) : ZERO) : null;
  for (const [k, n] of [['margin', margin], ['provisionalMargin', provisional]] as const) if (own(row, k)) changes[k] = n === null ? null : euro(n);
  const recurring = own(changes, 'incomeRecurring') ? changes.incomeRecurring : row.incomeRecurring;
  if (own(row, 'marginRecurring')) changes.marginRecurring = known && numeric(row.costRecurring) && numeric(recurring) && estimatedKnown ? euro(cents(recurring) - cents(row.costRecurring) - (numeric(estimate) ? cents(estimate) : ZERO)) : null;
  for (const k of ['afterPersonal', 'afterPersonalProvisional']) if (own(row, k)) changes[k] = provisional !== null && numeric(row[k]) ? euro(cents(row[k]) + delta) : null;
  if (own(row, 'afterPersonalCents')) changes.afterPersonalCents = provisional !== null && typeof row.afterPersonalCents === 'string' && /^-?\d+$/.test(row.afterPersonalCents) ? (BigInt(row.afterPersonalCents) + delta).toString() : null;
  for (const [k, m] of [['marginPct', 'margin'], ['provisionalMarginPct', 'provisionalMargin'], ['afterPersonalMarginPct', 'afterPersonal'], ['afterPersonalProvisionalMarginPct', 'afterPersonalProvisional']] as const) {
    if (!own(row, k)) continue;
    const result = own(changes, m) ? changes[m] : row[m];
    const amount = m === 'afterPersonal' && own(changes, 'afterPersonalCents') ? changes.afterPersonalCents === null ? null : euro(BigInt(changes.afterPersonalCents)) : result;
    changes[k] = !pending && estimatedKnown && (!numeric(estimate) || estimate === 0) && next !== null && next !== ZERO && numeric(amount) ? Math.round(amount / euro(next) * 10000) / 100 : null;
  }
  set(row, changes);
}
/** Atomic fail-closed no-op for incomplete/invalid/mismatched sources (including prior projections).
 * Only existing non-Zoom contracts WITH linked evidence become exact own-month line totals.
 * Products/clients retain unscoped reference/native contributions: propagate contract deltas only.
 * Unallocated lines are explicit non-additive controls; NEVER manufacture a contract/residual product.
 * Run before outer annual/licence hooks; this function neither changes nor reapplies their rules. */
export function projectBilledIncomeReport<T extends Row>(report: T, census: BilledIncomeProjectionCensus | null): T {
  if (!census || census.complete !== true || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(census.month) || census.month !== report.period || report.mode !== 'real' || !/^[a-f0-9]{64}$/.test(census.sourceHash) || !Array.isArray(census.invoices)) return report;
  if (census.matchingPolicy === 'SAFE_ONLY_V2') return projectSafeBilledIncomeReport(report, census);
  try {
    const invoices = new Map<string, { source: BilledIncomeProjectionCensus['invoices'][number]; detail: ReconciledBilledInvoiceIncome; signature: string }>();
    let duplicateInvoiceCount = 0;
    for (const source of [...census.invoices].sort((a, b) => String(a.invoiceId).trim().localeCompare(String(b.invoiceId).trim()))) {
      const detail = reconcileBilledInvoiceIncome(source);
      if (!detail.detailComplete || detail.lines.some(l => l.normalized.invoiceDate !== null && l.normalized.invoiceDate.slice(0, 7) !== census.month)) return report;
      const signature = JSON.stringify([detail.baseNetDecimalExact, normalizeBilledIncomeClientCode(source.clientCode), source.number ?? null, detail.lines.map(l => l.contentKey)]), prior = invoices.get(detail.invoiceId);
      if (prior && prior.signature !== signature) return report;
      if (prior) duplicateInvoiceCount++; else invoices.set(detail.invoiceId, { source, detail, signature });
    }
    const result = restoreBilledIncomeProjection(report), clients = rows(result.clients), products = rows(result.products);
    if (!Array.isArray(result.clients) || !Array.isArray(result.products) || !result.controls || typeof result.controls !== 'object' || Array.isArray(result.controls)) return report;
    const targets = clients.flatMap(client => rows(client.contracts).map(contract => ({ client, contract, code: String(contract.contractCode ?? '').trim(), lines: [] as BilledLineIncome[] })));
    if (targets.some(t => !t.code || normalizeBilledIncomeClientCode(t.contract.clientCode || t.client.clientCode) !== normalizeBilledIncomeClientCode(t.client.clientCode)) || new Set(targets.map(t => t.code)).size !== targets.length) return report;
    const byCode = new Map(targets.map(t => [t.code, t])), unallocated: Row[] = [], policyLines: BilledLineIncome[] = [], blocked = new Set<string>();
    for (const { source, detail } of invoices.values()) for (const line of detail.lines) {
      const t = byCode.get(String(line.normalized.contractCode ?? '').trim()), identities = [source.clientCode, line.normalized.clientId].filter(v => v != null && String(v).trim()).map(normalizeBilledIncomeClientCode);
      const zoom = line.normalized.productId?.toUpperCase() === 'ZOOM' || /^ZOOM\d*\//i.test(source.number ?? '') || t && protectedContract(t.contract);
      if (zoom) { policyLines.push(line); continue; }
      if (!t || identities.some(c => c !== normalizeBilledIncomeClientCode(t.client.clientCode))) { if (t) blocked.add(t.code); unallocated.push({ namespace: 'BILLED_INCOME_UNALLOCATED', reason: !t ? line.normalized.contractCode ? 'UNKNOWN_CONTRACT' : 'NO_CONTRACT' : 'CLIENT_IDENTITY_MISMATCH', clientCode: source.clientCode ?? null, line }); }
      else t.lines.push(line);
    }
    for (const t of targets) if (blocked.has(t.code)) { for (const line of t.lines) unallocated.push({ namespace: 'BILLED_INCOME_UNALLOCATED', reason: 'CONTRACT_IDENTITY_CONFLICT', clientCode: t.client.clientCode, line }); t.lines = []; }
    const productDeltas = new Map<Row, bigint>(), clientDeltas = new Map<Row, bigint>(), categoryDeltas = new Map<Row, bigint[]>(), differences: Row[] = [];
    let linked = ZERO;
    for (const t of targets) {
      if (protectedContract(t.contract) || !t.lines.length) continue;
      const matching = products.filter(p => p.product === t.contract.product);
      if (matching.length !== 1) return report;
      const prior = baselineIncome(t.contract);
      if (prior === null) { for (const line of t.lines) unallocated.push({ namespace: 'BILLED_INCOME_UNALLOCATED', reason: 'PREVIOUS_INCOME_UNKNOWN', clientCode: t.client.clientCode, line }); continue; }
      const original = cents(prior), net = rounded(sumExact(t.lines.map(l => l.netDecimalExact!))), delta = net - original;
      linked += net;
      const evidence: ContractBilledIncome = { ...(t.lines.length === 1 ? { quantity: t.lines[0].normalized.quantity! } : {}), lines: t.lines, originalIncomeCents: original.toString(), netCents: net.toString(), deltaCents: delta.toString(), sourceHash: census.sourceHash };
      // Set evidence first, so an actual zero-valued credit/discount line is not an absent-detail zero.
      set(t.contract, { billedIncome: evidence }); adjust(t.contract, net, delta, true);
      if (Array.isArray(result.contracts)) {
        const roots = rows(result.contracts).filter(k => String(k.contractCode).trim() === t.code);
        if (roots.length !== 1 || baselineIncome(restoreBilledIncomeProjection(roots[0])) === null || cents(baselineIncome(restoreBilledIncomeProjection(roots[0]))) !== original || roots[0].product !== t.contract.product || normalizeBilledIncomeClientCode(roots[0].clientCode) !== normalizeBilledIncomeClientCode(t.client.clientCode)) return report;
        if (roots[0] !== t.contract) { set(roots[0], { billedIncome: evidence }); adjust(roots[0], net, delta, true); }
      }
      productDeltas.set(matching[0], (productDeltas.get(matching[0]) ?? ZERO) + delta); clientDeltas.set(t.client, (clientDeltas.get(t.client) ?? ZERO) + delta);
      const base = restoreBilledIncomeProjection(t.contract), categories = ['incomeRecurring', 'incomeIT', 'incomeOneOff'].map(k => numeric(base[k]) && numeric(t.contract[k]) ? cents(t.contract[k]) - cents(base[k]) : ZERO);
      for (const row of [matching[0], t.client]) categoryDeltas.set(row, categories.map((n, i) => n + (categoryDeltas.get(row)?.[i] ?? ZERO)));
      if (delta > BigInt(500) || delta < -BigInt(500)) differences.push({ contractCode: t.code, clientCode: t.client.clientCode, originalIncomeCents: original.toString(), netCents: net.toString(), deltaCents: delta.toString() });
    }
    for (const [row, delta] of [...productDeltas, ...clientDeltas]) adjust(row, numeric(row.income) ? cents(row.income) + delta : null, delta, false, categoryDeltas.get(row));
    const selectedMonths = rows(result.monthly).filter(m => m.month === census.month);
    if (selectedMonths.length > 1) return report;
    for (const m of selectedMonths) if (Array.isArray(m.products)) {
      for (const [p, delta] of productDeltas) { const matches = rows(m.products).filter(old => old.product === p.product); if (matches.length !== 1) return report; const old = matches[0], a = baselineIncome(restoreBilledIncomeProjection(old)), b = baselineIncome(restoreBilledIncomeProjection(p)); if (a !== null || b !== null) if (a === null || b === null || cents(a) !== cents(b)) return report; if (old !== p) adjust(old, numeric(old.income) && a !== null ? cents(a) + delta : null, delta, false, categoryDeltas.get(p)); }
      if (Array.isArray(m.clients) || Array.isArray(m.contracts)) set(m, { ...(Array.isArray(m.clients) ? { clients: structuredClone(clients) } : {}), ...(Array.isArray(m.contracts) && Array.isArray(result.contracts) ? { contracts: structuredClone(result.contracts) } : {}) });
    }
    const header = [...invoices.values()].reduce((n, i) => n + BigInt(i.detail.baseNetCents!), ZERO), unlinked = rounded(sumExact(unallocated.map(u => u.line.netDecimalExact))), excluded = rounded(sumExact(policyLines.map(l => l.netDecimalExact!)));
    differences.sort((a, b) => { const x = BigInt(a.deltaCents), y = BigInt(b.deltaCents), d = (y < ZERO ? -y : y) - (x < ZERO ? -x : x); return d > ZERO ? 1 : d < ZERO ? -1 : a.contractCode.localeCompare(b.contractCode); });
    const productTotal = products.every(p => numeric(p.income)) ? products.reduce((n, p) => n + cents(p.income), ZERO) : null;
    set(result.controls, { billedIncome: { version: BILLED_INCOME_PROJECTION_VERSION, month: census.month, sourceHash: census.sourceHash, complete: true, applied: true, scope: 'OWN_MONTH_EXISTING_CONTRACT_ANALYTICS_ONLY', censusCount: invoices.size, lineCount: [...invoices.values()].reduce((n, i) => n + i.detail.lines.length, 0), duplicateInvoiceCount, duplicateLineCount: [...invoices.values()].reduce((n, i) => n + i.detail.duplicateCount, 0), linkedNetCents: linked.toString(), unlinkedNetCents: unlinked.toString(), policyExcludedNetCents: excluded.toString(), headerNetCents: header.toString(), roundingResidualCents: (header - linked - unlinked - excluded).toString(), unallocated, policyExcludedLines: policyLines, differences, productNetCents: productTotal?.toString() ?? null, productResidualCents: productTotal === null ? null : (header - productTotal).toString(), residualLabel: 'Ingreso facturado sin contrato', residualProductCreated: false, ledgerIncomeUnchanged: true, personalUnchanged: true, unknownScope: ['Unscoped product references/native policies retained', 'Residual row requires caller identity/policy decision', 'Source hash syntax checked; source freshness and census exhaustiveness are caller responsibilities', 'Income nature retained; no annual/licence/project classification inferred'] } });
    return result;
  } catch { return report; }
}

/** SAFE_ONLY_V2 is deliberately separate from the legacy atomic path above.
 * complete seals the census READ, not document-detail validity. The caller validates
 * source authority and matching evidence; this function has no IO/provider lookup.
 * A doubtful candidate blocks ONLY that existing contract, never unrelated safe ones.
 * Header minus detail remains a non-additive rounding/unallocated document control. */
function projectSafeBilledIncomeReport<T extends Row>(report: T, census: BilledIncomeProjectionCensus): T {
  try {
    const result = restoreBilledIncomeProjection(report), clients = rows(result.clients), products = rows(result.products);
    if (!Array.isArray(result.clients) || !Array.isArray(result.products) || !result.controls || typeof result.controls !== 'object' || Array.isArray(result.controls)) return report;
    const targets = clients.flatMap(client => rows(client.contracts).map(contract => ({ client, contract, code: String(contract.contractCode ?? '').trim(), lines: [] as BilledLineIncome[] })));
    const byCode = new Map(targets.map(t => [t.code, t])), blocked = new Map<string, Set<string>>();
    const log: Row[] = [], unallocated: Row[] = [], policyLines: BilledLineIncome[] = [];
    const block = (code: string, reason: string): void => {
      if (!code || !byCode.has(code)) return;
      const reasons = blocked.get(code) ?? new Set<string>(); reasons.add(reason); blocked.set(code, reasons);
    };
    for (const t of targets) if (!t.code || targets.filter(other => other.code === t.code).length !== 1
      || !normalizeBilledIncomeClientCode(t.client.clientCode)
      || normalizeBilledIncomeClientCode(t.contract.clientCode || t.client.clientCode) !== normalizeBilledIncomeClientCode(t.client.clientCode)) {
      block(t.code, 'TARGET_IDENTITY_INVALID'); log.push({ reason: 'TARGET_IDENTITY_INVALID', contractCode: t.code });
    }
    type Source = BilledIncomeProjectionCensus['invoices'][number];
    type Invoice = { source: Source; detail: ReconciledBilledInvoiceIncome; signature: string };
    const invoices = new Map<string, Invoice>(), conflictingInvoices = new Set<string>();
    let duplicateInvoiceCount = 0, invalidInvoiceCount = 0;
    const rawCodes = (line: BilledLineIncomeInput): string[] => {
      const value = line as unknown as Row;
      return [value?.contractCode, ...Array.isArray(value?.candidateContractCodes) ? value.candidateContractCodes : []]
        .filter(c => typeof c === 'string').map(c => c.trim()).filter(Boolean);
    };
    const blockSource = (source: Source, reason: string): void => {
      for (const line of Array.isArray(source?.lines) ? source.lines : []) for (const code of rawCodes(line)) block(code, reason);
    };
    for (const source of [...census.invoices].sort((a, b) => String(a?.invoiceId).trim().localeCompare(String(b?.invoiceId).trim()))) {
      try {
        const detail = reconcileBilledInvoiceIncome(source);
        const signature = JSON.stringify([detail.baseNetDecimalExact, normalizeBilledIncomeClientCode(source.clientCode), source.number ?? null,
          source.detailExhaustive === true, source.lines === null, detail.lines.map(l => l.contentKey), detail.conflicts, detail.rejectedLineKeys]);
        const prior = invoices.get(detail.invoiceId);
        if (prior && prior.signature !== signature) {
          conflictingInvoices.add(detail.invoiceId); blockSource(prior.source, 'DUPLICATE_INVOICE_CONFLICT'); blockSource(source, 'DUPLICATE_INVOICE_CONFLICT');
          log.push({ reason: 'DUPLICATE_INVOICE_CONFLICT', invoiceId: detail.invoiceId });
        } else if (prior) duplicateInvoiceCount++;
        else invoices.set(detail.invoiceId, { source, detail, signature });
      } catch {
        invalidInvoiceCount++; blockSource(source, 'INVALID_INVOICE'); log.push({ reason: 'INVALID_INVOICE', invoiceId: source?.invoiceId ?? null });
      }
    }
    // Block every attribution variant of a conflicting identity, not just the
    // deterministic representative returned by the line deduper.
    for (const { source, detail } of invoices.values()) {
      const conflicts = new Set(detail.conflicts.map(c => c.identityKey));
      for (const input of source.lines ?? []) {
        const key = JSON.stringify([String(input.invoiceId).trim(), String(input.lineId).trim()]);
        if (conflicts.has(key)) for (const code of rawCodes(input)) block(code, 'DUPLICATE_IDENTITY_CONFLICT');
        if (detail.rejectedLineKeys.includes(key)) {
          for (const code of rawCodes(input)) block(code, 'LINE_INVOICE_MISMATCH');
          log.push({ reason: 'LINE_INVOICE_MISMATCH', invoiceId: detail.invoiceId, lineKey: key });
        }
      }
      for (const line of detail.lines) {
        const n = line.normalized, code = String(n.contractCode ?? '').trim();
        const candidates = n.candidateContractCodes ?? [];
        // No confidence inference: a probable/doubtful line can be the missing part
        // of a safe contract total, so explicitly listed candidates must be blocked.
        if (n.matchConfidence !== 'SEGURO') for (const candidate of [code, ...candidates]) block(candidate, 'AMBIGUOUS_MATCH_CANDIDATE');
        if (line.status !== 'KNOWN' || line.netDecimalExact === null || line.netSource !== 'EXPLICIT_NET'
          || !['ISP_DOCUMENT_NET', 'ISP_QUANTITY_PRICE_TAX_CORROBORATED'].includes(n.netAuthority ?? '')) block(code, 'NET_AUTHORITY_NOT_KNOWN');
        if (n.invoiceDate !== null && n.invoiceDate.slice(0, 7) !== census.month) {
          for (const candidate of [code, ...candidates]) block(candidate, 'LINE_MONTH_MISMATCH');
        }
      }
    }
    const recordUnallocated = (source: Source, line: BilledLineIncome, reason: string): void => {
      unallocated.push({ namespace: 'BILLED_INCOME_UNALLOCATED', reason, clientCode: source.clientCode ?? null, line });
      log.push({ reason, invoiceId: line.normalized.invoiceId, lineKey: line.identityKey, contractCode: line.normalized.contractCode });
    };
    for (const { source, detail } of invoices.values()) for (const line of detail.lines) {
      const n = line.normalized, t = byCode.get(String(n.contractCode ?? '').trim());
      const identities = [source.clientCode, n.clientId].filter(v => v != null && String(v).trim()).map(normalizeBilledIncomeClientCode);
      const zoom = n.productId?.toUpperCase() === 'ZOOM' || /^ZOOM\d*\//i.test(source.number ?? '') || t && protectedContract(t.contract);
      if (zoom) { policyLines.push(line); continue; }
      let reason: string | null = null;
      if (conflictingInvoices.has(detail.invoiceId)) reason = 'DUPLICATE_INVOICE_CONFLICT';
      else if (n.matchConfidence !== 'SEGURO') reason = 'MATCH_NOT_SAFE';
      else if (n.invoiceDate !== null && n.invoiceDate.slice(0, 7) !== census.month) reason = 'LINE_MONTH_MISMATCH';
      else if (!t) reason = n.contractCode ? 'UNKNOWN_CONTRACT' : 'NO_CONTRACT';
      else if (!identities.length || identities.some(c => c !== normalizeBilledIncomeClientCode(t.client.clientCode))) {
        reason = !identities.length ? 'CLIENT_IDENTITY_MISSING' : 'CLIENT_IDENTITY_MISMATCH'; block(t.code, reason);
      } else if (line.status !== 'KNOWN' || line.netDecimalExact === null || line.netSource !== 'EXPLICIT_NET'
        || !['ISP_DOCUMENT_NET', 'ISP_QUANTITY_PRICE_TAX_CORROBORATED'].includes(n.netAuthority ?? '')) reason = 'NET_AUTHORITY_NOT_KNOWN';
      if (reason) recordUnallocated(source, line, reason);
      else t!.lines.push(line);
    }
    if (census.contractCoverage !== undefined) {
      const reason = 'CONTRACT_COVERAGE_INCOMPLETE';
      const fail = (code: string): void => {
        if (!byCode.has(code) || blocked.get(code)?.has(reason)) return;
        block(code, reason); log.push({ reason, contractCode: code });
      };
      const canonicalKey = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.trim() === v;
      const keySet = (value: unknown): Set<string> | null => Array.isArray(value)
        && value.every(canonicalKey) && new Set(value).size === value.length ? new Set(value) : null;
      const sameSet = (a: Set<string>, b: Set<string>): boolean => a.size === b.size && [...a].every(key => b.has(key));
      type Coverage = { valid: boolean; expected: Set<string> | null; covered: Set<string> | null };
      const coverage = new Map<string, Coverage[]>(), owners = new Map<string, Set<string>>();
      const entries: unknown[] = Array.isArray(census.contractCoverage) ? census.contractCoverage : [];
      if (!Array.isArray(census.contractCoverage)) log.push({ reason, contractCode: null, invalidMetadata: true });
      for (const value of entries) {
        const entry = value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
        const code = typeof entry.contractCode === 'string' ? entry.contractCode.trim() : '';
        const expected = keySet(entry.expectedReferenceKeys), covered = keySet(entry.coveredReferenceKeys);
        const valid = canonicalKey(entry.contractCode) && entry.complete === true && expected !== null && expected.size > 0 && covered !== null && sameSet(expected, covered);
        const records = coverage.get(code) ?? []; records.push({ valid, expected, covered }); coverage.set(code, records);
        // Retain claims even from malformed/unknown records: they may conflict
        // with otherwise valid contracts, but must never veto unrelated ones.
        for (const keys of [entry.expectedReferenceKeys, entry.coveredReferenceKeys]) if (Array.isArray(keys)) for (const key of keys) {
          if (typeof key !== 'string' || !key.trim()) continue;
          const reference = key.trim(), codes = owners.get(reference) ?? new Set<string>(); codes.add(code); owners.set(reference, codes);
        }
        if (!byCode.has(code)) log.push({ reason, contractCode: code || null, unknownContract: true });
      }
      const accepted = new Map(targets.map(t => [t.code, new Map(t.lines.map(line => [line.identityKey, line.contentKey]))]));
      for (const t of targets) {
        const records = coverage.get(t.code), entry = records?.[0];
        // No evidence and no declaration is not a replacement attempt. Raw
        // implicated lines are still checked below, even when none was accepted.
        if (!records && !t.lines.length) continue;
        if (records?.length !== 1 || !entry?.valid || !entry.expected || !entry.covered || blocked.has(t.code)) { fail(t.code); continue; }
        const actual = new Set<string>();
        for (const line of t.lines) {
          const keys = keySet(line.normalized.contractReferenceKeys);
          if (!keys?.size) { fail(t.code); continue; }
          for (const key of keys) actual.add(key);
        }
        if (!sameSet(actual, entry.covered) || [...entry.expected].some(key => owners.get(key)?.size !== 1 || !owners.get(key)?.has(t.code))) fail(t.code);
      }
      // A claimed reference is not covered merely because ONE safe line carries
      // it. Inspect every raw occurrence, including unlinked/no-candidate lines,
      // rejected invoices and conflicting variants discarded by reconciliation.
      for (const source of census.invoices) for (const input of Array.isArray(source?.lines) ? source.lines : []) {
        const rawKeys = input?.contractReferenceKeys, keys = keySet(rawKeys);
        const claimed = Array.isArray(rawKeys) ? rawKeys.filter(key => typeof key === 'string').map(key => key.trim()).filter(Boolean) : [];
        const implicated = new Set([...rawCodes(input), ...claimed.flatMap(key => [...owners.get(key) ?? []])]);
        if (!implicated.size) continue;
        let line: BilledLineIncome | null = null;
        try { line = computeBilledLineIncome(input); } catch { /* Invalid evidence never covers a reference. */ }
        for (const code of implicated) {
          if (!byCode.has(code)) continue;
          const records = coverage.get(code), entry = records?.[0];
          const identities = [source.clientCode, line?.normalized.clientId].filter(v => v != null && String(v).trim()).map(normalizeBilledIncomeClientCode);
          if (records?.length !== 1 || !entry?.valid || !keys?.size
            || [...keys].some(key => !entry.expected?.has(key) || owners.get(key)?.size !== 1 || !owners.get(key)?.has(code))
            || !line || line.normalized.contractCode?.trim() !== code || rawCodes(input).some(candidate => candidate !== code)
            || !identities.length || identities.some(client => client !== normalizeBilledIncomeClientCode(byCode.get(code)!.client.clientCode))
            || typeof source.invoiceId !== 'string' || source.invoiceId.trim() !== line.normalized.invoiceId
            || conflictingInvoices.has(line.normalized.invoiceId) || !invoices.has(line.normalized.invoiceId)
            || accepted.get(code)?.get(line.identityKey) !== line.contentKey) fail(code);
        }
      }
    }
    for (const t of targets) if (blocked.has(t.code)) {
      for (const line of t.lines) recordUnallocated(invoices.get(line.normalized.invoiceId)!.source, line,
        blocked.get(t.code)!.has('CONTRACT_COVERAGE_INCOMPLETE') ? 'CONTRACT_COVERAGE_INCOMPLETE'
          : blocked.get(t.code)!.has('AMBIGUOUS_MATCH_CANDIDATE') ? 'CONTRACT_AMBIGUOUS_CANDIDATE' : 'CONTRACT_IDENTITY_OR_NET_CONFLICT');
      t.lines = [];
    }
    const selectedMonths = rows(result.monthly).filter(m => m.month === census.month);
    if (selectedMonths.length > 1) return report;
    const productDeltas = new Map<Row, bigint>(), clientDeltas = new Map<Row, bigint>(), categoryDeltas = new Map<Row, bigint[]>(), differences: Row[] = [];
    let linked = ZERO, appliedContractCount = 0, appliedLineCount = 0;
    for (const t of targets) {
      if (protectedContract(t.contract) || !t.lines.length) continue;
      const matching = products.filter(p => p.product === t.contract.product), prior = baselineIncome(t.contract);
      const roots = Array.isArray(result.contracts) ? rows(result.contracts).filter(k => String(k.contractCode).trim() === t.code) : [];
      let reason = prior === null ? 'PREVIOUS_INCOME_UNKNOWN' : matching.length !== 1 ? 'PRODUCT_IDENTITY_INVALID' : null;
      if (!reason && Array.isArray(result.contracts) && (roots.length !== 1 || baselineIncome(roots[0]) === null
        || cents(baselineIncome(roots[0])) !== cents(prior) || roots[0].product !== t.contract.product
        || normalizeBilledIncomeClientCode(roots[0].clientCode) !== normalizeBilledIncomeClientCode(t.client.clientCode))) reason = 'ROOT_CONTRACT_MISMATCH';
      if (!reason) for (const m of selectedMonths) if (Array.isArray(m.products)) {
        const mirrors = rows(m.products).filter(p => p.product === matching[0].product);
        if (mirrors.length !== 1) { reason = 'MONTH_PRODUCT_MISMATCH'; break; }
        const a = baselineIncome(mirrors[0]), b = baselineIncome(matching[0]);
        if ((a !== null || b !== null) && (a === null || b === null || cents(a) !== cents(b))) { reason = 'MONTH_PRODUCT_MISMATCH'; break; }
      }
      if (reason) {
        for (const line of t.lines) recordUnallocated(invoices.get(line.normalized.invoiceId)!.source, line, reason);
        t.lines = []; continue;
      }
      const original = cents(prior), net = rounded(sumExact(t.lines.map(l => l.netDecimalExact!))), delta = net - original;
      // Validate the presentation boundary before touching this target or any mirror.
      euro(net); euro(delta);
      const evidence: ContractBilledIncome = { ...(t.lines.length === 1 && t.lines[0].normalized.quantity !== null ? { quantity: t.lines[0].normalized.quantity } : {}),
        lines: t.lines, originalIncomeCents: original.toString(), netCents: net.toString(), deltaCents: delta.toString(), sourceHash: census.sourceHash };
      set(t.contract, { billedIncome: evidence }); adjust(t.contract, net, delta, true);
      if (roots.length && roots[0] !== t.contract) { set(roots[0], { billedIncome: evidence }); adjust(roots[0], net, delta, true); }
      linked += net; appliedContractCount++; appliedLineCount += t.lines.length;
      productDeltas.set(matching[0], (productDeltas.get(matching[0]) ?? ZERO) + delta);
      clientDeltas.set(t.client, (clientDeltas.get(t.client) ?? ZERO) + delta);
      const base = restoreBilledIncomeProjection(t.contract), categories = ['incomeRecurring', 'incomeIT', 'incomeOneOff'].map(k => numeric(base[k]) && numeric(t.contract[k]) ? cents(t.contract[k]) - cents(base[k]) : ZERO);
      for (const row of [matching[0], t.client]) categoryDeltas.set(row, categories.map((n, i) => n + (categoryDeltas.get(row)?.[i] ?? ZERO)));
      if (delta > BigInt(500) || delta < -BigInt(500)) differences.push({ contractCode: t.code, clientCode: t.client.clientCode, originalIncomeCents: original.toString(), netCents: net.toString(), deltaCents: delta.toString() });
    }
    for (const [row, delta] of [...productDeltas, ...clientDeltas]) adjust(row, numeric(row.income) ? cents(row.income) + delta : null, delta, false, categoryDeltas.get(row));
    for (const m of selectedMonths) if (Array.isArray(m.products)) {
      for (const [p, delta] of productDeltas) {
        const old = rows(m.products).find(v => v.product === p.product)!;
        if (old !== p) adjust(old, numeric(old.income) ? cents(old.income) + delta : null, delta, false, categoryDeltas.get(p));
      }
      if (productDeltas.size && (Array.isArray(m.clients) || Array.isArray(m.contracts))) set(m, {
        ...(Array.isArray(m.clients) ? { clients: structuredClone(clients) } : {}),
        ...(Array.isArray(m.contracts) && Array.isArray(result.contracts) ? { contracts: structuredClone(result.contracts) } : {}),
      });
    }
    const docs = [...invoices.values()].filter(i => !conflictingInvoices.has(i.detail.invoiceId));
    const knownDocs = docs.filter(i => i.detail.baseNetCents !== null), headerKnown = invalidInvoiceCount === 0 && conflictingInvoices.size === 0 && knownDocs.length === docs.length;
    const knownHeader = knownDocs.reduce((n, i) => n + BigInt(i.detail.baseNetCents!), ZERO), header = headerKnown ? knownHeader : null;
    const unlinked = rounded(sumExact(unallocated.flatMap(u => u.line.netDecimalExact === null ? [] : [u.line.netDecimalExact])));
    const excluded = rounded(sumExact(policyLines.flatMap(l => l.netDecimalExact === null ? [] : [l.netDecimalExact])));
    const documentResiduals = docs.map(({ detail }) => ({ namespace: 'BILLED_INCOME_DOCUMENT_UNALLOCATED', invoiceId: detail.invoiceId,
      detailValid: detail.detailComplete, reasons: detail.reasons, headerNetCents: detail.baseNetCents, knownLineNetDecimalExact: detail.knownNetDecimalExact,
      knownLineNetCents: detail.knownNetCents, unallocatedDecimalExact: detail.pendingResidueDecimalExact, roundingUnallocatedCents: detail.pendingResidueCents }));
    const detailValid = invalidInvoiceCount === 0 && conflictingInvoices.size === 0 && docs.every(i => i.detail.detailComplete);
    const partial = !detailValid || unallocated.length > 0 || policyLines.length > 0 || log.length > 0;
    differences.sort((a, b) => { const x = BigInt(a.deltaCents), y = BigInt(b.deltaCents), d = (y < ZERO ? -y : y) - (x < ZERO ? -x : x); return d > ZERO ? 1 : d < ZERO ? -1 : a.contractCode.localeCompare(b.contractCode); });
    const productTotal = products.every(p => numeric(p.income)) ? products.reduce((n, p) => n + cents(p.income), ZERO) : null;
    set(result.controls, { billedIncome: {
      version: BILLED_INCOME_PROJECTION_VERSION, matchingPolicy: 'SAFE_ONLY_V2', safeOnly: true, month: census.month, sourceHash: census.sourceHash,
      censusComplete: true, detailValid, complete: !partial, partial, applied: appliedContractCount > 0,
      scope: 'OWN_MONTH_EXISTING_CONTRACT_ANALYTICS_ONLY', censusCount: invoices.size, sourceInvoiceCount: census.invoices.length,
      lineCount: [...invoices.values()].reduce((n, i) => n + i.detail.lines.length, 0), duplicateInvoiceCount,
      duplicateLineCount: [...invoices.values()].reduce((n, i) => n + i.detail.duplicateCount, 0), invalidInvoiceCount,
      conflictingInvoiceCount: conflictingInvoices.size, detailValidInvoiceCount: docs.filter(i => i.detail.detailComplete).length,
      detailInvalidInvoiceCount: docs.filter(i => !i.detail.detailComplete).length, appliedContractCount, appliedLineCount,
      skippedLineCount: unallocated.length, policyExcludedLineCount: policyLines.length, blockedContractCount: blocked.size, logCount: log.length,
      blockedContracts: [...blocked].sort(([a], [b]) => a.localeCompare(b)).map(([contractCode, reasons]) => ({ contractCode, reasons: [...reasons].sort() })),
      linkedNetCents: linked.toString(), unlinkedNetCents: unlinked.toString(), policyExcludedNetCents: excluded.toString(),
      headerNetCents: header?.toString() ?? null, knownHeaderNetCents: knownHeader.toString(),
      roundingResidualCents: header === null ? null : (header - linked - unlinked - excluded).toString(), documentResiduals,
      unallocated, policyExcludedLines: policyLines, differences, log, productNetCents: productTotal?.toString() ?? null,
      productResidualCents: header === null || productTotal === null ? null : (header - productTotal).toString(),
      residualLabel: 'Ingreso facturado sin contrato', residualProductCreated: false, ledgerIncomeUnchanged: true, personalUnchanged: true,
      unknownScope: ['Census read completeness is independent of document detail validity', 'Caller validates authority, source, safe matching and census hash/freshness',
        'Only SEGURO authoritative KNOWN line totals replace numeric prior contract income', 'Header residuals remain unallocated; no header discount distribution',
        'Unscoped references, income nature and outer annual/licence/personal policies remain unchanged'],
    } });
    return result;
  } catch { return report; }
}
