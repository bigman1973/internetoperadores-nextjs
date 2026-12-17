import { createHash } from 'node:crypto';
import type { AnnualServicesDTO } from './annual-services';
import { exactInvoiceCents, invoiceHumanCoverageValid } from './invoice-helpers';

type Row = Record<string, any>;
export const ANNUAL_SERVICES_PROJECTION_VERSION = 'PR25_DACAST_FINANCIAL_V1';
export const DACAST_LEGACY_INVOICE_ID = 'f1f5324b-5624-469c-8b44-bcc6567766a1';
const BANK_ID = '13c60ed8-4044-4dee-bc25-c1b96b541a7d';
const BASE = 'annualServicesProjectionBase';
const CONTROL = 'annualServicesFinancial';
const PREFIX = `factura:${DACAST_LEGACY_INVOICE_ID}:linea:`;
const KEYS = [0, 1, 2, 3].map(n => `${PREFIX}${n}`);
const ZERO = BigInt(0);
const rows = (value: unknown): Row[] => Array.isArray(value) ? value : [];
const numeric = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The runtime caller must obtain these reports from the SAME sealed revision,
 * after other read-only overlays and before this projection. No environment IO is
 * performed here. A Production caller cannot activate the hook via process.env. */
export interface AnnualServicesProjectionSource {
  environment: 'STAGING' | 'PRODUCTION';
  sourceHash: string;
  monthlyReports?: readonly Row[];
  dacastInvoiceEvidence?: DacastInvoiceEvidence;
}
export interface DacastInvoiceEvidence { original: Row; candidates: Row[] }
/** Exact native labels only; never a substring/provider-pool match. */
export function aliasDacast(value: unknown): boolean {
  return typeof value === 'string' && ['DACAST', 'DACAST INC', 'DACAST INC AND LTD'].includes(
    value.trim().toUpperCase().replace(/[,.]/g, '').replace(/\s+/g, ' '));
}
function parsed(value: unknown): any { try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return null; } }
function rejectedDacast(evidence?: DacastInvoiceEvidence): Row | null {
  const old = evidence?.original;
  return old?.id === DACAST_LEGACY_INVOICE_ID && old.number === '231001' && old.date === '2026-10-08' && old.state === 'RECHAZADA'
    ? { id: old.id, number: old.number, date: old.date, state: 'RECHAZADA', imputable: false } : null;
}
/** Native human coverage and PDF locators prove a document, NOT another cost or
 * bank reconciliation. Receipt/period labels alone cannot activate this binding. */
export function validatedDacastInvoiceBinding(evidence?: DacastInvoiceEvidence): Row | null {
  const original = rejectedDacast(evidence);
  if (!original || !Array.isArray(evidence?.candidates) || evidence.candidates.length !== 1) return null;
  const row = evidence.candidates[0], metadata = parsed(row.datosOcrRaw), detail = parsed(row.lineasDetalle);
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(String(row.id ?? '')) || row.id === original.id
    || !aliasDacast(row.provider) || row.number !== '231328' || row.date !== '2026-10-26'
    || !['VALIDADA', 'CONTABILIZADA'].includes(row.state) || row.quality !== 'VALIDA' || row.nature !== 'FACTURA_RECIBIDA'
    || row.copyOfId !== null || row.identityConflict !== false || row.externalDuplicate !== false
    || metadata?.source !== 'HUMAN_PANEL_METADATA_NOT_OCR' || metadata.serviceMonth !== '2026-10'
    || metadata.humanVerified !== true || metadata.netOnly !== true || metadata.currency !== 'EUR'
    || !Array.isArray(detail) || !detail.length || ![row.pdfItemId, row.pdfDriveId].every(v => typeof v === 'string' && v.trim().length > 0)) return null;
  try {
    const url = new URL(row.authenticatedWebUrl);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.sharepoint.com') || url.port || url.search || url.hash || url.username || url.password) return null;
    const net = exactInvoiceCents(String(row.base));
    if (net !== BigInt(178115) && net !== BigInt(183458)) return null;
    if (!invoiceHumanCoverageValid(metadata.extraction, String(row.base)) || detail.length !== metadata.extraction.lines.length
      || detail.some((line: Row, i: number) => {
        const expected = metadata.extraction.lines[i];
        return !line || line.mesServicio !== '2026-10' || line.moneda !== 'EUR' || line.descripcion !== expected.description
          || (line.reference ?? '') !== (expected.reference ?? '') || (line.domain ?? '') !== (expected.domain ?? '')
          || exactInvoiceCents(String(line.importe)) !== exactInvoiceCents(expected.netAmount);
      })) return null;
    // Full-cost documentary evidence must explicitly separate the same service
    // and commission; an arbitrary human total cannot prove this annual plan.
    if (net === BigInt(183458) && (metadata.extraction.lines.length !== 2
      || !metadata.extraction.lines.some((line: Row) => exactInvoiceCents(line.netAmount) === BigInt(178115))
      || !metadata.extraction.lines.some((line: Row) => exactInvoiceCents(line.netAmount) === BigInt(5343)
        && /\b(?:comisi[oó]n|commission)\b/i.test(line.description)))) return null;
  } catch { return null; }
  return { version: 'DACAST_ANNUAL_NATIVE_INVOICE_BINDING_V1', invoiceId: row.id, invoiceNumber: row.number,
    invoiceDate: row.date, serviceMonth: '2026-10', currency: 'EUR', invoiceNetAmount: String(row.base), nativeState: row.state,
    invoiceNetBasis: exactInvoiceCents(String(row.base)) === BigInt(178115) ? 'CONFIRMED_SERVICE_ONLY' : 'CONFIRMED_SERVICE_AND_EXPLICIT_COMMISSION',
    authenticatedWebUrl: row.authenticatedWebUrl, pdfItemId: row.pdfItemId, pdfDriveId: row.pdfDriveId,
    source: 'NATIVE_HUMAN_PANEL_METADATA_NOT_OCR', evidenceHash: hash(evidence), rejectedInvoice: original,
    evidenceOnly: true, confirmedCostUnchanged: true, bankReconciliationUnchanged: true };
}
/** Only the staging reader decorates documentary context; the declaration in USD
 * remains separate and the rejected native original is retained, never deleted. */
export function attachDacastInvoiceEvidence(dto: AnnualServicesDTO, evidence: DacastInvoiceEvidence): void {
  const original = rejectedDacast(evidence);
  if (!original) return;
  const old = dto.invoices.find(i => i.id === original.id);
  if (old) { old.status = 'REFERENCIA'; old.identityNote = 'Documento nativo RECHAZADA conservado; no imputable.'; Object.assign(old, { nativeState: 'RECHAZADA', imputable: false }); }
  const binding = validatedDacastInvoiceBinding(evidence);
  if (binding) dto.invoices.push({ id: binding.invoiceId, number: binding.invoiceNumber, date: binding.invoiceDate,
    amount: Number(binding.invoiceNetAmount), currency: 'EUR', source: 'NATIVE', status: 'REAL',
    identityNote: 'PDF humano nativo validado del mismo plan anual; evidencia no aditiva, sin alterar coste confirmado.' });
  Object.assign(dto.controls, { dacastInvoiceEvidence: { rejectedInvoice: original, bindingStatus: binding ? 'VALID_NATIVE_HUMAN_PDF' : 'PENDING_NATIVE_COVERAGE', binding } });
}
export class AnnualServicesProjectionError extends Error {
  readonly status = 409;
  constructor(readonly code: string, readonly month: string | null = null) {
    super(`${code}${month ? `:${month}` : ''}`);
    this.name = 'AnnualServicesProjectionError';
  }
}
function fail(code: string, month: string | null = null): never { throw new AnnualServicesProjectionError(`ANNUAL_PROJECTION_${code}`, month); }
function cents(value: unknown): bigint {
  if (!numeric(value)) return fail('AMOUNT_UNKNOWN');
  const rounded = Math.round(Math.abs(value) * 100 + Number.EPSILON * Math.max(1, Math.abs(value) * 100));
  if (!Number.isSafeInteger(rounded)) return fail('AMOUNT_UNSAFE');
  return BigInt(rounded) * (value < 0 ? -BigInt(1) : BigInt(1));
}
function euro(value: bigint): number {
  if (!Number.isSafeInteger(Number(value))) return fail('AMOUNT_UNSAFE');
  return Number(value) / 100;
}
function hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
function set(row: Row, values: Row): void {
  if (!Object.keys(values).length) return;
  row[BASE] ??= { values: {}, absent: [] };
  const base = row[BASE];
  for (const [key, value] of Object.entries(values)) {
    if (!Object.hasOwn(base.values, key) && !base.absent.includes(key)) {
      if (Object.hasOwn(row, key)) base.values[key] = structuredClone(row[key]); else base.absent.push(key);
    }
    row[key] = value;
  }
}
/** Only our inverse patches are restored; reconciliationBase is opaque and intact. */
export function restoreAnnualServicesProjection<T extends Row>(report: T): T {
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
    if (base) {
      if (!base.values || !Array.isArray(base.absent)) return fail('INVERSE_INVALID');
      Object.assign(next, structuredClone(base.values));
      for (const key of base.absent) delete next[key];
    }
    return next;
  }
  return restore(report);
}
function addNumeric(row: Row, changes: Row, keys: string[], delta: bigint): void {
  for (const key of keys) if (numeric(row[key])) changes[key] = euro(cents(row[key]) + delta);
}
function percentages(row: Row, changes: Row): void {
  const income = changes.marginIncome ?? row.marginIncome ?? changes.income ?? row.income;
  for (const [key, margin] of [['marginPct', 'margin'], ['provisionalMarginPct', 'provisionalMargin'], ['afterPersonalMarginPct', 'afterPersonal'], ['afterPersonalProvisionalMarginPct', 'afterPersonalProvisional']] as const) {
    if (!Object.hasOwn(row, key) || row[key] === null) continue;
    const result = Object.hasOwn(changes, margin) ? changes[margin] : row[margin];
    changes[key] = !numeric(income) || income === 0 || !numeric(result) ? null : Math.round(result / income * 10000) / 100;
  }
}
interface Delta { real: bigint; estimated: bigint; income: bigint; recurringIncome: bigint; oneOffIncome: bigint }
const empty = (): Delta => ({ real: ZERO, estimated: ZERO, income: ZERO, recurringIncome: ZERO, oneOffIncome: ZERO });
const sum = (a: Delta, b: Delta): Delta => Object.fromEntries(Object.keys(a).map(key => [key, a[key as keyof Delta] + b[key as keyof Delta]])) as unknown as Delta;

/** Ledger/block cost is TOTAL cost; client/product cost is REAL cost. They are
 * intentionally different schemas, never reconciled by forcing income totals. */
function adjustGlobal(row: Row | undefined, delta: Delta): void {
  if (!row || delta.real === ZERO && delta.estimated === ZERO) return;
  const changes: Row = {}, total = delta.real + delta.estimated;
  addNumeric(row, changes, ['cost', 'rawCost'], total);
  addNumeric(row, changes, ['knownCost'], delta.real);
  addNumeric(row, changes, ['estimatedCost', 'rawEstimatedCost'], delta.estimated);
  addNumeric(row, changes, ['margin', 'provisionalMargin', 'afterPersonal', 'afterPersonalProvisional'], -total);
  if (typeof row.afterPersonalCents === 'string' && /^-?\d+$/.test(row.afterPersonalCents)) changes.afterPersonalCents = (BigInt(row.afterPersonalCents) - total).toString();
  percentages(row, changes);
  set(row, changes);
}
function adjustAnalytic(row: Row, delta: Delta, license: boolean, product: boolean): void {
  const changes: Row = {};
  addNumeric(row, changes, ['cost', 'rawCost', 'knownCost'], delta.real);
  addNumeric(row, changes, ['estimatedCost', 'rawEstimatedCost'], delta.estimated);
  addNumeric(row, changes, ['income', 'rawIncome', 'knownIncome'], delta.income);
  addNumeric(row, changes, ['incomeRecurring'], delta.recurringIncome);
  addNumeric(row, changes, ['incomeOneOff'], delta.oneOffIncome);
  if (license) {
    changes.income = changes.rawIncome = euro(cents(row.income) + delta.income);
    changes.incomeRecurring = 0;
    changes.incomeOneOff = euro(delta.oneOffIncome);
  }
  // Explicit unknown cost/income remains unknown, even when a known component is added.
  const income = Object.hasOwn(changes, 'rawIncome') ? changes.rawIncome : Object.hasOwn(row, 'rawIncome') ? row.rawIncome : changes.income ?? row.income;
  const real = Object.hasOwn(changes, 'rawCost') ? changes.rawCost : Object.hasOwn(row, 'rawCost') ? row.rawCost : changes.cost ?? row.cost;
  const estimated = Object.hasOwn(changes, 'rawEstimatedCost') ? changes.rawEstimatedCost : Object.hasOwn(row, 'rawEstimatedCost') ? row.rawEstimatedCost : changes.estimatedCost ?? row.estimatedCost;
  if (Object.hasOwn(row, 'margin')) changes.margin = numeric(income) && numeric(real) && numeric(estimated) ? euro(cents(income) - cents(real) - cents(estimated)) : null;
  addNumeric(row, changes, ['provisionalMargin'], delta.income - delta.real - delta.estimated);
  if (product) {
    addNumeric(row, changes, ['oneOffCost'], delta.real);
    // Existing legacy Dacast cost sources were estimates, not recurring REAL cost.
    if (numeric(row.costRecurring)) changes.costRecurring = row.costRecurring;
    if (Object.hasOwn(row, 'marginRecurring')) {
      const recurring = changes.incomeRecurring ?? row.incomeRecurring;
      changes.marginRecurring = numeric(recurring) && numeric(changes.costRecurring ?? row.costRecurring) && numeric(estimated)
        ? euro(cents(recurring) - cents(changes.costRecurring ?? row.costRecurring) - cents(estimated)) : null;
    }
  }
  addNumeric(row, changes, ['afterPersonal', 'afterPersonalProvisional'], delta.income - delta.real - delta.estimated);
  if (typeof row.afterPersonalCents === 'string' && /^-?\d+$/.test(row.afterPersonalCents)) changes.afterPersonalCents = (BigInt(row.afterPersonalCents) + delta.income - delta.real - delta.estimated).toString();
  percentages(row, changes);
  // Do not claim that replacing one provider has resolved other coverage gaps.
  if (Object.hasOwn(row, 'marginPct') && (row.pending || row.incomePending || row.costPending || row.pendingCost || numeric(estimated) && estimated !== 0)) changes.marginPct = null;
  if (Object.hasOwn(row, 'hasCost')) changes.hasCost = real === null || estimated === null ? row.hasCost : numeric(real) && real !== 0 || numeric(estimated) && estimated !== 0;
  set(row, changes);
}
function isLegacy(source: Row): boolean {
  if (source.source === 'annual-service:dacast:4922:2026-10' || source.sourceId === BANK_ID) return fail('PREVIOUS_PROJECTION_UNRESTORABLE');
  const related = String(source.source ?? '').includes(DACAST_LEGACY_INVOICE_ID) || source.sourceId === DACAST_LEGACY_INVOICE_ID;
  if (related && (!KEYS.includes(source.source) || source.sourceId != null && source.sourceId !== DACAST_LEGACY_INVOICE_ID)) return fail('SOURCE_SEMANTIC_UNKNOWN');
  return related;
}
function legacy(sources: Row[], month: string): Row[] {
  const matched = sources.filter(isLegacy);
  if (new Set(matched.map(s => s.source)).size !== matched.length) return fail('SOURCE_DUPLICATE', month);
  for (const source of matched) {
    if (source.status !== 'ESTIMADO' || !numeric(source.amount) || cents(source.amount) < ZERO || source.source !== KEYS[0] && cents(source.amount) !== ZERO) return fail('SOURCE_SEMANTIC_UNKNOWN', month);
  }
  return matched;
}
function replacement(dto: AnnualServicesDTO, binding: Row | null): Row {
  const charge = dto.charges.find(c => c.id === BANK_ID);
  return { source: `annual-service:dacast:4922:2026-10`, sourceId: charge ? BANK_ID : null,
    provider: 'Dacast', payer: 'IO', amount: 1834.58, status: 'REAL', nonRecurrent: true,
    method: 'confirmación Víctor 09/12/2026 23:22 · licencia y comisión una vez',
    sourceDate: charge?.operationDate ?? null, destinationMonth: '2026-10', invoiceId: binding?.invoiceId ?? null,
    confirmationSource: charge ? 'NATIVE_BANK_MOVEMENT_AND_USER_CONFIRMATION' : 'USER_CONFIRMATION',
    serviceAmount: 1781.15, commissionAmount: 53.43, commissionIncluded: true, replacesSources: [...KEYS],
    ...(binding ? { invoiceNumber: binding.invoiceNumber, invoiceDate: binding.invoiceDate, serviceMonth: binding.serviceMonth,
      authenticatedWebUrl: binding.authenticatedWebUrl, invoiceBinding: binding } : {}) };
}
function validate(dto: AnnualServicesDTO, current: AnnualServicesProjectionSource): void {
  if (dto.version !== 'PR25_DACAST_ANNUAL_SERVICES_V1' || dto.scope !== 'annual_non_additive_context'
    || dto.controls.source !== 'READONLY_STAGING_EVIDENCE' || !dto.controls.noMonthlySpread || !dto.controls.noFxInference
    || !/^[a-f0-9]{64}$/.test(current.sourceHash) || current.sourceHash !== dto.controls.sourceHash) return fail('SOURCE_NOT_CURRENT');
  const c = dto.costConfirmation;
  if (!c || c.currency !== 'EUR' || c.month !== '2026-10' || c.confirmedBy !== 'VICTOR' || c.confirmedAt !== '2026-12-09T23:22:20+01:00'
    || cents(c.amount) !== BigInt(183458) || cents(c.serviceAmount) !== BigInt(178115) || cents(c.commissionAmount) !== BigInt(5343)) return fail('CONFIRMATION_INVALID');
  if (dto.customer.nativeCustomerId !== 681 || dto.customer.businessCode !== '000001') return fail('CUSTOMER_UNPROVEN');
  const license = dto.contracts.filter(k => k.contractCode === '4922'), support = dto.contracts.filter(k => k.contractCode === '4923');
  if (license.length !== 1 || support.length !== 1 || license[0].product !== 'Dacast' || support[0].product !== 'Red propia'
    || license[0].saleMonth !== '2026-10' || cents(license[0].saleAmount) !== BigInt(200000) || license[0].costState !== 'REAL'
    || cents(license[0].costAmount) !== BigInt(183458) || license[0].costCurrency !== 'EUR' || !license[0].noMonthlySpread) return fail('CONTRACT_POLICY_INVALID');
  const sale = dto.lines.filter(l => l.contractCode === '4922');
  if (sale.length !== 1 || sale[0].role !== 'LICENSE' || sale[0].month !== '2026-10' || sale[0].invoiceNumber !== 'CLL26/1740'
    || sale[0].currency !== 'EUR' || cents(sale[0].amount) !== BigInt(200000) || !['DECLARADO', 'REAL'].includes(sale[0].state)) return fail('SALE_UNPROVEN');
  for (const charge of dto.charges) if (charge.id === BANK_ID && (cents(charge.amount) !== BigInt(183458) || charge.currency !== 'EUR' || charge.assignment !== 'REAL')) return fail('CHARGE_MISMATCH');
}
const AMOUNTS = [['income', 'rawIncome'], ['cost', 'rawCost'], ['estimatedCost', 'rawEstimatedCost']] as const;
/** An omitted presentation field is not an unknown amount: selective historical
 * censuses retain raw amounts. Explicit nulls never fall back to another field. */
function comparableAmount(row: Row, field: string, raw: string): bigint | null {
  const value = Object.hasOwn(row, field) ? row[field] : row[raw];
  if (!numeric(value)) return null;
  if (Object.hasOwn(row, raw) && (!numeric(row[raw]) || cents(row[raw]) !== cents(value))) return null;
  return cents(value);
}
function provenEmptyProduct(product: Row): boolean {
  return Array.isArray(product.sources) && product.sources.length === 0
    && AMOUNTS.every(([field, raw]) => comparableAmount(product, field, raw) === ZERO)
    && ['incomeRecurring', 'incomeOneOff', 'incomeIT'].every(field => !Object.hasOwn(product, field) || numeric(product[field]) && cents(product[field]) === ZERO);
}
function compareMonthProduct(summary: Row | undefined, own: Row | undefined, month: string): void {
  if (!own || !summary && !provenEmptyProduct(own)) return fail('MONTH_BASE_MISMATCH', month);
  if (summary && AMOUNTS.some(([field, raw]) => {
    const a = comparableAmount(summary, field, raw), b = comparableAmount(own, field, raw);
    return a === null || b === null || a !== b;
  })) return fail('MONTH_BASE_MISMATCH', month);
}
interface MonthPlan { month: string; view: Row; product: Row; contract: Row | null; client: Row | null; productSources: Row[]; contractSources: Row[]; delta: Delta }
function planMonth(view: Row, month: string): MonthPlan {
  const products = rows(view.products).filter(p => p.product === 'Dacast');
  if (products.length !== 1 || !Array.isArray(products[0].sources) || !Array.isArray(view.clients)) return fail('MONTH_BASE_MISSING', month);
  const product = products[0], census = rows(view.clients).flatMap(client => rows(client.contracts).map(contract => ({ client, contract })));
  const codes = census.map(k => String(k.contract.contractCode));
  if (new Set(codes).size !== codes.length) return fail('CONTRACT_CENSUS_DUPLICATE', month);
  const targets = census.filter(k => String(k.contract.contractCode) === '4922');
  if (!targets.length && month !== '2026-10' && provenEmptyProduct(product)
    && !census.some(k => k.contract.product === 'Dacast' || rows(k.contract.costSources).some(isLegacy))
    && !rows(view.contracts).some(k => String(k.contractCode) === '4922' || k.product === 'Dacast' || rows(k.costSources).some(isLegacy))
    && !rows(view.products).some(p => rows(p.sources).some(isLegacy))) {
    // Own-month zero evidence is sufficient; never synthesize a customer/contract.
    return { month, view, product, contract: null, client: null, productSources: [], contractSources: [], delta: empty() };
  }
  if (targets.length !== 1) return fail('CONTRACT_CENSUS_MISSING', month);
  const { client, contract } = targets[0];
  if (String(client.clientCode) !== '1' || String(contract.clientCode) !== '1' || contract.clientCif !== 'P2507000D' || contract.product !== 'Dacast'
    || !Array.isArray(contract.costSources) || !numeric(contract.income) || !numeric(product.income) || !numeric(contract.incomeRecurring) || !numeric(contract.incomeOneOff)
    || Object.hasOwn(contract, 'rawIncome') && !numeric(contract.rawIncome)
    || cents(contract.incomeOneOff) !== ZERO || numeric(contract.incomeIT) && cents(contract.incomeIT) !== ZERO) return fail('CONTRACT_SEMANTIC_UNKNOWN', month);
  const productContracts = census.filter(k => k.contract.product === 'Dacast');
  if (productContracts.length !== 1 || cents(product.income) !== cents(contract.income)
    || !numeric(product.incomeRecurring) || cents(product.incomeRecurring) !== cents(contract.incomeRecurring)
    || !numeric(product.incomeOneOff) || cents(product.incomeOneOff) !== ZERO) return fail('PRODUCT_CENSUS_UNPROVEN', month);
  for (const row of [product, contract]) {
    for (const [field, raw] of [['income', 'rawIncome'], ['cost', 'rawCost'], ['estimatedCost', 'rawEstimatedCost']]) {
      if (numeric(row[field]) && numeric(row[raw]) && cents(row[field]) !== cents(row[raw])) return fail('RAW_AMOUNT_MISMATCH', month);
    }
  }
  const support = census.filter(k => String(k.contract.contractCode) === '4923');
  if (support.length !== 1 || support[0].client !== client || support[0].contract.product !== 'Red propia') return fail('SUPPORT_CENSUS_UNPROVEN', month);
  const productSources = legacy(rows(product.sources), month), contractSources = legacy(rows(contract.costSources), month);
  const key = (s: Row) => `${s.source}:${cents(s.amount)}:${s.status}`;
  if (productSources.map(key).sort().join('|') !== contractSources.map(key).sort().join('|')) return fail('SOURCE_ATTRIBUTION_MISMATCH', month);
  for (const item of census) if (item.contract !== contract && rows(item.contract.costSources).some(isLegacy)) return fail('SOURCE_ATTRIBUTION_AMBIGUOUS', month);
  for (const p of rows(view.products)) if (p !== product && rows(p.sources).some(isLegacy)) return fail('SOURCE_PRODUCT_AMBIGUOUS', month);
  const old = productSources.reduce((total, source) => total + cents(source.amount), ZERO);
  if (old !== ZERO && (!numeric(product.estimatedCost) || cents(product.estimatedCost) < old || !numeric(contract.estimatedCost) || cents(contract.estimatedCost) < old)) return fail('SOURCE_BUDGET_MISMATCH', month);
  // A nonzero unsourced provider estimate cannot silently become a zero cost.
  if (!productSources.length && (!numeric(product.cost) || !numeric(product.estimatedCost) || cents(product.cost) !== ZERO || cents(product.estimatedCost) !== ZERO)) return fail('SOURCE_POOL_UNPROVEN', month);
  const october = month === '2026-10', income = october ? BigInt(200000) : ZERO;
  const delta: Delta = { real: october ? BigInt(183458) : ZERO, estimated: -old, income: income - cents(contract.income), recurringIncome: -cents(contract.incomeRecurring), oneOffIncome: income };
  return { month, view, product, contract, client, productSources, contractSources, delta };
}
/** Atomic, reversible post-read projection. Incomplete historical sources throw
 * BEFORE any financial output is returned. The reference DTO is never additive.
 * Call restoreAnnualServicesProjection to withdraw a prior serialized overlay.
 * Missing/unconfirmed DTO withdraws the overlay; malformed confirmed DTO throws. */
export function projectAnnualServicesReport<T extends Row>(report: T, dto: AnnualServicesDTO | null, current: AnnualServicesProjectionSource): T {
  if (report.mode !== 'real' || !/^2026-(0[1-9]|1[0-2])$/.test(String(report.period)) || current.environment !== 'STAGING') return report;
  if (!dto?.costConfirmation) return report.controls?.[CONTROL] ? restoreAnnualServicesProjection(report) : report;
  validate(dto, current);
  const invoiceBinding = validatedDacastInvoiceBinding(current.dacastInvoiceEvidence);
  const result = restoreAnnualServicesProjection(report) as Row;
  if (!result.controls || typeof result.controls !== 'object' || Array.isArray(result.controls)) return fail('CONTROLS_MISSING');
  const monthly = rows(result.monthly), months = [...new Set([...monthly.map(m => m.month), result.period])].sort();
  if (monthly.some(m => !/^2026-(0[1-9]|1[0-2])$/.test(m.month)) || new Set(monthly.map(m => m.month)).size !== monthly.length) return fail('MONTH_CENSUS_INVALID');
  const supplied = current.monthlyReports ?? [];
  if (new Set(supplied.map(r => r.period)).size !== supplied.length) return fail('MONTH_CENSUS_DUPLICATE');
  const plans: MonthPlan[] = [];
  for (const month of months) {
    const m = monthly.find(m => m.month === month), selected = month === result.period;
    let view: Row = selected ? result : m!;
    if (selected && m) compareMonthProduct(rows(m.products).find(p => p.product === 'Dacast'), rows(result.products).find(p => p.product === 'Dacast'), month);
    if (!selected) {
      const own = supplied.find(r => r.period === month);
      if (own) {
        if (own.mode !== 'real') return fail('MONTH_MODE_INVALID', month);
        const base = restoreAnnualServicesProjection({products:own.products,clients:own.clients,...(Array.isArray(own.contracts)?{contracts:own.contracts}:{})});
        const summaryProduct = rows(m?.products).find(p => p.product === 'Dacast'), ownProduct = rows(base.products).find(p => p.product === 'Dacast');
        compareMonthProduct(summaryProduct, ownProduct, month);
        // Own-month census is transient calculation context, never a new DTO census.
        view = { ...m, products: base.products, clients: base.clients, ...(Array.isArray(base.contracts) ? { contracts: base.contracts } : {}) };
      }
    }
    plans.push(planMonth(view, month));
  }
  const through = Object.hasOwn(result.businessBlocks?.ytd ?? {}, 'closedThrough') ? result.businessBlocks.ytd.closedThrough : result.period;
  if (through !== null && !/^2026-(0[1-9]|1[0-2])$/.test(String(through))) return fail('YTD_CUTOFF_INVALID');
  for (let i = 1; through && i <= Number(through.slice(5)); i++) {
    if (!months.includes(`2026-${String(i).padStart(2, '0')}`)) return fail('YTD_MONTH_MISSING', `2026-${String(i).padStart(2, '0')}`);
  }
  if (!result.businessBlocks?.selected || !result.businessBlocks?.ytd || !result.summary?.month || !result.consolidated?.month) return fail('FINANCIAL_SURFACES_MISSING');
  for (const plan of plans) {
    if (plan.delta.real === ZERO && plan.delta.estimated === ZERO) continue;
    const blocks = rows(result.businessBlocks?.months).filter(m => m.month === plan.month);
    if (blocks.length !== 1 || rows(blocks[0].blocks).filter(b => b.id === 'IO_TELECOM').length !== 1 || !blocks[0].total
      || !monthly.find(m => m.month === plan.month)?.consolidated || !result.consolidated?.byMonth?.[plan.month]) return fail('FINANCIAL_MONTH_SURFACES_MISSING', plan.month);
  }
  const supportEvidence:Row[]=[];
  for (const plan of plans) {
    const { month, view, product, contract, client, productSources, contractSources, delta } = plan;
    const nextSource = month === '2026-10' ? [replacement(dto, invoiceBinding)] : [];
    if (contract && client) {
      adjustAnalytic(product, delta, false, true);
      adjustAnalytic(contract, delta, true, false);
      adjustAnalytic(client, delta, false, false);
      set(product, { sources: [...rows(product.sources).filter(s => !productSources.includes(s)), ...structuredClone(nextSource)] });
      set(contract, { costSources: [...rows(contract.costSources).filter(s => !contractSources.includes(s)), ...structuredClone(nextSource)] });
    }
    if (contract && Array.isArray(view.contracts)) {
      const own = rows(view.contracts).filter(k => String(k.contractCode) === '4922');
      if (own.length !== 1) return fail('ROOT_CONTRACT_CENSUS_INVALID', month);
      if (own[0] !== contract) {
        const baseline = restoreAnnualServicesProjection(contract);
        for (const field of ['income', 'rawIncome', 'cost', 'rawCost', 'estimatedCost', 'rawEstimatedCost', 'costSources']) if (hash(own[0][field] ?? null) !== hash(baseline[field] ?? null)) return fail('ROOT_CONTRACT_BASE_MISMATCH', month);
        const changes = Object.fromEntries(Object.keys(contract[BASE].values).concat(contract[BASE].absent).map(k => [k, structuredClone(contract[k])]));
        set(own[0], changes);
      }
    }
    let supportChanged=false;
    const supportLines=dto.lines.filter(l=>l.contractCode==='4923'&&l.month===month);
    if(supportLines.length){
      const expected:Record<string,string>={'2026-10':'CLL26/1740','2026-11':'CLL26/1934','2026-12':'CLL26/2122'};
      if(supportLines.length!==1||supportLines[0].invoiceNumber!==expected[month]||supportLines[0].role!=='SUPPORT'||supportLines[0].currency!=='EUR'||cents(supportLines[0].amount)!==BigInt(10000)||!['REAL','DECLARADO'].includes(supportLines[0].state))return fail('SUPPORT_SALE_UNPROVEN',month);
      const targets=rows(view.clients).flatMap(c=>rows(c.contracts).filter(k=>String(k.contractCode)==='4923').map(k=>({client:c,contract:k})));
      const products=rows(view.products).filter(p=>p.product==='Red propia');
      if(targets.length!==1||String(targets[0].client.clientCode)!=='1'||targets[0].contract.clientCif!=='P2507000D'||targets[0].contract.product!=='Red propia'||products.length!==1||!numeric(targets[0].contract.income))return fail('SUPPORT_CENSUS_UNPROVEN',month);
      const support=targets[0].contract,change=BigInt(10000)-cents(support.income);
      if(change!==ZERO){
        supportChanged=true;
        const incomeDelta={...empty(),income:change,recurringIncome:change};
        for(const row of [support,targets[0].client,products[0]])adjustAnalytic(row,incomeDelta,false,false);
        if(Array.isArray(view.contracts)){
          const roots=rows(view.contracts).filter(k=>String(k.contractCode)==='4923');
          if(roots.length!==1)return fail('ROOT_CONTRACT_CENSUS_INVALID',month);
          if(roots[0]!==support){const baseline=restoreAnnualServicesProjection(support);for(const key of ['income','rawIncome','cost','rawCost','estimatedCost','rawEstimatedCost'])if(hash(roots[0][key]??null)!==hash(baseline[key]??null))return fail('ROOT_CONTRACT_BASE_MISMATCH',month);set(roots[0],Object.fromEntries(Object.keys(support[BASE].values).concat(support[BASE].absent).map(k=>[k,structuredClone(support[k])])));}
        }
      }
      supportEvidence.push({month,invoiceNumber:supportLines[0].invoiceNumber,contractCode:'4923',incomeCents:'10000',attributionDeltaCents:change.toString()});
    }
    const m = monthly.find(m => m.month === month);
    if (m) {
      if(view!==m){
        const changedProducts=rows(m.products).map(p=>p.product==='Dacast'?structuredClone(product):supportChanged&&p.product==='Red propia'?structuredClone(rows(view.products).find(p=>p.product==='Red propia')):p);
        set(m,{products:changedProducts,...(Array.isArray(m.clients)?{clients:structuredClone(view.clients)}:{}),...(Array.isArray(m.contracts)&&Array.isArray(view.contracts)?{contracts:structuredClone(view.contracts)}:{})});
      }
      adjustGlobal(m.consolidated, delta);
    }
    for (const blockMonth of rows(result.businessBlocks?.months).filter(m => m.month === month)) {
      adjustGlobal(rows(blockMonth.blocks).find(b => b.id === 'IO_TELECOM'), delta);
      adjustGlobal(blockMonth.total, delta);
    }
    adjustGlobal(result.consolidated?.byMonth?.[month], delta);
  }
  const selected = plans.find(p => p.month === result.period)?.delta ?? empty();
  const ytd = plans.filter(p => through && p.month <= through).reduce((total, plan) => sum(total, plan.delta), empty());
  for (const [period, delta] of [[result.businessBlocks?.selected, selected], [result.businessBlocks?.ytd, ytd]] as const) {
    adjustGlobal(rows(period?.blocks).find(b => b.id === 'IO_TELECOM'), delta); adjustGlobal(period?.total, delta);
  }
  for (const key of ['month', 'consolidated', 'ioTelecom']) adjustGlobal(result.summary?.[key], selected);
  for (const key of ['ytd', 'consolidatedYtd', 'consolidatedAnnual']) adjustGlobal(result.summary?.[key], ytd);
  adjustGlobal(result.summary?.december, plans.find(p => p.month === '2026-12')?.delta ?? empty());
  for (const key of ['month', 'ioTelecom']) adjustGlobal(result.consolidated?.[key], selected);
  for (const key of ['ytd', 'annual']) adjustGlobal(result.consolidated?.[key], ytd);
  const evidence = plans.map(p => ({ month: p.month, sources: p.productSources, contractCode: p.contract?.contractCode ?? null,
    state: p.contract ? 'OWN_MONTH_PROJECTED' : 'OWN_MONTH_EMPTY_NO_CONTRACT',
    licenseIncomeCents:p.contract?cents(p.contract.income).toString():'0',
    deltaCents: Object.fromEntries(Object.entries(p.delta).map(([k, v]) => [k, v.toString()])) }));
  set(result.controls, { [CONTROL]: { version: ANNUAL_SERVICES_PROJECTION_VERSION, sourceHash: current.sourceHash,
    fingerprint: hash({ version: ANNUAL_SERVICES_PROJECTION_VERSION, sourceHash: current.sourceHash, evidence, supportEvidence, through, ...(invoiceBinding ? { invoiceBinding } : {}) }),
    environment: 'STAGING', readOnly: true, noMonthlySpread: true, noFxInference: true, ledgerIncomeUnchanged: true,
    monthlyBasis: 'OWN_MONTH_DETAIL_CENTS_WITH_RAW_FALLBACK_WHEN_ABSENT', noFutureNonzeroOmission: true,
    ...(current.dacastInvoiceEvidence ? { dacastInvoiceEvidence: { rejectedInvoice: rejectedDacast(current.dacastInvoiceEvidence),
      bindingStatus: invoiceBinding ? 'VALID_NATIVE_HUMAN_PDF' : 'PENDING_NATIVE_COVERAGE', binding: invoiceBinding } } : {}),
    supportSales:supportEvidence,
    closedThrough: through, months: evidence.map(({ month, state, contractCode, licenseIncomeCents, deltaCents }) => ({ month, state, contractCode, licenseIncomeCents, ...deltaCents })),
    ytdCostDeltaCents: (ytd.real + ytd.estimated).toString() } });
  return result as T;
}
