import { reconcileBilledInvoiceIncome, billedIncomeCentsToSafeNumber, type BilledInvoiceIncomeInput, type BilledLineIncome, type ReconciledBilledInvoiceIncome } from './billed-line-income';

/** No IO/annual policy. Caller supplies a sealed, normalized OWN-month census after identity/policy filtering. */
export const BILLED_INCOME_PROJECTION_VERSION = 'PR25_BILLED_INCOME_V1' as const;
type Row = Record<string, any>;
export interface BilledIncomeProjectionCensus {
  month: string; complete: boolean; sourceHash: string;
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
    const { [BASE]: base, ...rest } = value;
    const next = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, restore(v)]));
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
