import { isDeepStrictEqual } from 'node:util';
import { PRODUCTION_CARRIER_RULES } from './production-carrier-policy';
import { applyProductionCarrierRedEligibility as applyRedComponentesToReport } from './production-carrier-red-eligibility';
import {
  NETWORK_COMPONENTS, canonicalRedComponentesConfig,
  canonicalRedTariff, hasRedDirectIdentity, redComponent, redComponentesTariff,
  redDirectCandidates, redOperatorLineIdentity, type NetworkComponent, type RedComponentesConfig,
} from './red-componentes';

/** Pure, caller-authorised PRODUCTION carrier composition; no module-specific imports or IO. */
export const CLASSIFICATION_PROJECTION_SCHEMA = 'CLASSIFICATION_PROJECTION_PRODUCTION_CARRIERS_V1' as const;
export type RedComponent = NetworkComponent;
export type ClassificationTargetProduct = 'Aire Networks' | 'Telefónica';
export type ClassificationAccountLabel = 'a cuenta' | 'familia';
export interface ClassificationPolicyEntry {
  /** Exact business code, never an internal contract ID, phone number or fuzzy name. */
  contractCode: string;
  targetProduct?: ClassificationTargetProduct;
  excludeComponents?: readonly RedComponent[];
  accountLabel?: ClassificationAccountLabel;
  /** Explicit authorised November census exclusion; not a fabricated lifecycle date. */
  excludeFromMonth?: '2026-11';
  expectedClientCode?: string;
  expectedProduct?: string;
  expectedTariff?: string;
  reason: string;
  version: string | number;
}
export interface ClassificationProjectionOptions {
  enabled: true;
  environment: 'PRODUCTION';
  basis: 'NATIVE_MONTHLY_BEFORE_RECONCILIATION';
}
export interface ClassificationProductAdjustment {
  product: string;
  contractsDelta: number;
  income: number | null; rawIncome: number | null;
  contractedIncome: number | null; rawContractedIncome: number | null;
  forecastIncome: number | null; rawForecastIncome: number | null;
  analyticIncomeOnly: true;
  costsRemainAtOriginalProductAndSource: true;
}
type Row = Record<string, any>;
type Decimal = { units: bigint; scale: number };
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
const CODE = /^\d+$/;
const ROOTS = ['products', 'contracts', 'clients', 'monthly', 'controls'] as const;
const own = (row: Row, key: string) => Object.prototype.hasOwnProperty.call(row, key);
function fail(code: string): never { throw new Error(`CLASSIFICATION_${code}`); }
function known(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) fail('INVALID_NATIVE_NUMBER');
  return value;
}
function decimal(value: number): Decimal {
  known(value);
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  let units = BigInt(whole + fraction), scale = fraction.length - Number(exponent);
  if (scale < 0) { units *= BigInt(10) ** BigInt(-scale); scale = 0; }
  return { units, scale };
}
function add(a: Decimal, b: Decimal): Decimal {
  const scale = Math.max(a.scale, b.scale);
  return { units: a.units * BigInt(10) ** BigInt(scale - a.scale) + b.units * BigInt(10) ** BigInt(scale - b.scale), scale };
}
function asNumber(value: Decimal): number {
  const result = Number(value.units) / 10 ** value.scale;
  if (!Number.isFinite(result)) fail('UNSAFE_AMOUNT');
  return result === 0 ? 0 : result;
}
function total(values: Array<number | null>): number | null {
  return values.some(v => v === null) ? null : asNumber(values.reduce<Decimal>((s, v) => add(s, decimal(v!)), { units: BigInt(0), scale: 0 }));
}
function cents(value: number): number {
  const d = decimal(value), negative = d.units < BigInt(0), abs = negative ? -d.units : d.units;
  const factor = d.scale > 2 ? BigInt(10) ** BigInt(d.scale - 2) : BigInt(1);
  const result = d.scale <= 2 ? abs * BigInt(10) ** BigInt(2 - d.scale) : abs / factor + (abs % factor * BigInt(2) >= factor ? BigInt(1) : BigInt(0));
  const signed = Number(negative ? -result : result);
  if (!Number.isSafeInteger(signed)) fail('UNSAFE_AMOUNT');
  return signed === 0 ? 0 : signed;
}
function amount(row: Row, field: string): number | null {
  const raw = `raw${field[0].toUpperCase()}${field.slice(1)}`;
  return known(own(row, raw) ? row[raw] : row[field]);
}
function observed(row: Row, field: string): number | null {
  if (field === 'income' && row.incomePending || field === 'contractedIncome' && row.contractedIncomePending) return null;
  return amount(row, field);
}
function code(row: Row): string {
  const aliases = [row.contractCode, row.codigoContratoIsp].filter(v => v !== undefined && v !== null);
  if (!aliases.length || aliases.some(v => typeof v !== 'string' || !CODE.test(v)) || new Set(aliases).size !== 1) fail('INVALID_CONTRACT_CODE');
  return aliases[0];
}
function stable(value: any): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${Array.from(value, v => v === undefined ? 'null' : stable(v)).join(',')}]`;
  return `{${Object.keys(value).filter(k => value[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
}
/** Non-security commitment only; source/head cryptographic pins remain the caller's responsibility. */
function fingerprint(value: any): string {
  const text = stable(value); let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `fnv1a32:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
function publicBody(report: Row): Row {
  const { classificationProjectionBase: _internal, ...body } = report;
  return body;
}
function validateRules(rules: readonly ClassificationPolicyEntry[]): ClassificationPolicyEntry[] {
  if (!Array.isArray(rules)) fail('INVALID_POLICY');
  const allowed = new Set(['contractCode', 'targetProduct', 'excludeComponents', 'accountLabel', 'excludeFromMonth', 'expectedClientCode', 'expectedProduct', 'expectedTariff', 'reason', 'version']);
  const seen = new Set<string>();
  return rules.map(rule => {
    if (!rule || Object.keys(rule).some(k => !allowed.has(k)) || typeof rule.contractCode !== 'string' || !CODE.test(rule.contractCode)) fail('INVALID_POLICY');
    if (seen.has(rule.contractCode)) fail('DUPLICATE_POLICY_CONTRACT');
    seen.add(rule.contractCode);
    if (typeof rule.reason !== 'string' || !rule.reason.trim() || rule.reason.length > 500 ||
      !(typeof rule.version === 'string' && rule.version.trim() || typeof rule.version === 'number' && Number.isSafeInteger(rule.version) && rule.version > 0)) fail('INVALID_POLICY_PROVENANCE');
    if (rule.targetProduct !== undefined && !['Aire Networks', 'Telefónica'].includes(rule.targetProduct)) fail('INVALID_TARGET_PRODUCT');
    if (rule.accountLabel !== undefined && !['a cuenta', 'familia'].includes(rule.accountLabel)) fail('INVALID_ACCOUNT_LABEL');
    if (rule.excludeFromMonth !== undefined && rule.excludeFromMonth !== '2026-11') fail('INVALID_EXCLUSION_MONTH');
    for (const field of ['expectedClientCode', 'expectedProduct', 'expectedTariff'] as const)
      if (rule[field] !== undefined && (typeof rule[field] !== 'string' || !rule[field]!.trim())) fail('INVALID_POLICY_IDENTITY');
    const components = rule.excludeComponents ?? [];
    if (!Array.isArray(components) || components.some(c => !NETWORK_COMPONENTS.includes(c)) || new Set(components).size !== components.length) fail('INVALID_COMPONENT_EXCLUSIONS');
    if (rule.excludeFromMonth && (rule.targetProduct || rule.accountLabel)) fail('CONTRADICTORY_POLICY');
    return { ...rule, ...(rule.excludeComponents ? { excludeComponents: NETWORK_COMPONENTS.filter(c => components.includes(c)) } : {}) };
  }).sort((a, b) => a.contractCode.localeCompare(b.contractCode));
}
function assertIdentity(a: Row, b: Row): void {
  const fields = ['product', 'clientCode', 'clientName', 'clientCif', 'provider', 'tariff', 'tarifa', 'description', 'directSite', 'site',
    'active', 'activo', 'startDate', 'endDate', 'fechaAlta', 'fechaBaja', 'fechaInicio', 'fechaFin', 'datesPending',
    'operatorLineId', 'operatorIdentifier', 'identificadorLineaOperador', 'lineId', 'directLineId', 'lineIdentifier', 'numeroLinea', 'telefono', 'serviceId',
    'operatorLineIdConflict', 'incomePending', 'contractedIncomePending'];
  if (fields.some(field => stable(a[field]) !== stable(b[field])) ||
    ['income', 'contractedIncome', 'forecastIncome', 'cost', 'estimatedCost'].some(field => amount(a, field) !== amount(b, field)) ||
    stable(a.costSources ?? []) !== stable(b.costSources ?? []) || stable(a.componentUsage) !== stable(b.componentUsage)) fail('CONTRADICTORY_CONTRACT_LISTS');
}
function indexContracts(report: Row): Map<string, Row> {
  const index = new Map<string, Row>();
  const visit = (rows: Row[], containerClient?: string) => {
    const seen = new Set<string>();
    for (const row of rows) {
      const key = code(row);
      if (seen.has(key)) fail('DUPLICATE_NATIVE_CONTRACT');
      seen.add(key);
      if (typeof row.clientCode !== 'string' || !row.clientCode || containerClient !== undefined && row.clientCode !== containerClient) fail('CLIENT_IDENTITY_MISMATCH');
      if (index.has(key)) assertIdentity(index.get(key)!, row); else index.set(key, row);
    }
  };
  visit(report.contracts ?? []);
  const clients = new Set<string>(), nested = new Set<string>();
  for (const client of report.clients ?? []) {
    if (typeof client.clientCode !== 'string' || clients.has(client.clientCode)) fail('DUPLICATE_NATIVE_CLIENT');
    clients.add(client.clientCode);
    for (const row of client.contracts ?? []) { const key = code(row); if (nested.has(key)) fail('DUPLICATE_NESTED_CONTRACT'); nested.add(key); }
    visit(client.contracts ?? [], client.clientCode);
  }
  return index;
}
function hasOverlays(report: Row): boolean {
  return !!(report.contractedBasis || report.mode === 'contratado' || report.controls?.reconciliation || report.controls?.billedIncome || report.controls?.runtimePresentation || report.classificationProjectionBase ||
    report.controls?.reconciliationReadSeal || report.controls?.annualServices || report.controls?.annualServicesFinancial || report.billedIncomeProjectionBase || report.annualServicesProjectionBase ||
    [...(report.contracts ?? []), ...(report.clients ?? []).flatMap((c: Row) => c.contracts ?? [])].some((r: Row) => r.reconciliationBase || r.reconciliation || r.billedIncomeProjectionBase || r.annualServicesProjectionBase));
}
function pendingProvider(row: Row, sourceProduct: string): Row {
  return { ...row, pending: true, pendingCost: true, costPending: true, providerCostPending: true, status: 'PENDIENTE',
    marginPct: null, classificationCostBasis: { status: 'PENDING_DOCUMENTARY_PROVIDER_MATCH', sourceProduct,
      nativeProvider: row.provider ?? null, analyticIncomeOnly: true, costsRemainAtOriginalProductAndSource: true } };
}
function emptyProduct(product: string): Row {
  return { product, contracts: 0, income: 0, rawIncome: 0, incomeIT: 0, incomeOneOff: 0, incomeRecurring: 0,
    contractedIncome: 0, rawContractedIncome: 0, contractedIncomePending: false, forecastIncome: 0, rawForecastIncome: 0,
    cost: null, rawCost: null, estimatedCost: 0, rawEstimatedCost: 0, contractedCost: null, contractedCostPending: true,
    unallocatedCost: 0, unallocatedEstimatedCost: 0, pending: true, pendingCost: true, costPending: true,
    providerCostPending: true, margin: null, marginRecurring: null, forecastMargin: null, marginPct: null, sources: [], status: 'PENDIENTE' };
}
function deltaField(row: Row, field: string, delta: number | null, displayCents: number | null = delta === null ? null : cents(delta)): void {
  const raw = `raw${field[0].toUpperCase()}${field.slice(1)}`, before = amount(row, field), displayed = known(row[field]);
  row[raw] = before === null || delta === null ? null : total([before, delta]);
  row[field] = displayed === null || displayCents === null ? null : (cents(displayed) + displayCents) / 100;
}

/** Restore BEFORE subsequent overlays, or use the caller's pristine native monthly base.
 * Internal base must be stripped by the parent's compact/public serializer, never used as a DTO input. */
export function restoreClassificationProjection<T extends Row>(report: T): T {
  const patch = report.classificationProjectionBase;
  if (!patch) return report;
  if (patch.schema !== CLASSIFICATION_PROJECTION_SCHEMA || fingerprint(publicBody(report)) !== patch.projectedFingerprint || fingerprint(patch.roots) !== patch.baseFingerprint) fail('PROJECTION_DRIFT');
  const restored: Row = { ...publicBody(report) };
  for (const root of ROOTS) { if (patch.present.includes(root)) restored[root] = patch.roots[root]; else delete restored[root]; }
  return restored as T;
}

/** Entry point for the PRODUCTION carrier parent: one OWN native monthly base per call, before
 * reconciliation/billed/annual overlays and before signed mode. Absent opts is byte-identical.
 * A repeat with the same commitment is a verified no-op; different policy/config MUST
 * first restore (otherwise fail closed). Never infer source availability from another month. */
export function projectClassifier<T extends Row>(
  report: T, rules: readonly ClassificationPolicyEntry[] = [], rawConfig?: RedComponentesConfig,
  opts?: ClassificationProjectionOptions,
): T {
  if (!opts || opts.enabled !== true) return report;
  if (opts.environment !== 'PRODUCTION' || opts.basis !== 'NATIVE_MONTHLY_BEFORE_RECONCILIATION') fail('UNAUTHORISED_BASIS');
  if (rules.length && !isDeepStrictEqual(rules, PRODUCTION_CARRIER_RULES)) fail('CARRIER_ONLY_POLICY');
  const policy = validateRules(rules);
  if (!policy.length) return report;
  const month = String(report.period ?? report.month ?? '');
  if (!MONTH.test(month)) fail('INVALID_MONTH');
  if (policy.length && month !== '2026-11') fail('CARRIER_MONTH_REQUIRED');
  if (report.period !== undefined && report.month !== undefined && report.period !== report.month) fail('CONTRADICTORY_MONTH');
  const config = rawConfig ? canonicalRedComponentesConfig(rawConfig) : undefined;
  if (config && config.effectiveFrom > month) fail('FUTURE_RED_CONFIG');
  const ruleHash = fingerprint({ schema: CLASSIFICATION_PROJECTION_SCHEMA, month, policy, config: config ?? null });
  const prior = report.classificationProjectionBase;
  if (prior) {
    restoreClassificationProjection(report); // validates both preimage and projected result, including JSON roundtrip
    if (prior.ruleHash !== ruleHash) fail('POLICY_CHANGED_RESTORE_NATIVE_BASE');
    return report;
  }
  if (hasOverlays(report)) fail('NATIVE_MONTHLY_BASE_REQUIRED');
  if (!Array.isArray(report.products)) fail('NATIVE_PRODUCTS_REQUIRED');
  const indexed = indexContracts(report);
  const productNames = report.products.map((p: Row) => p.product);
  if (productNames.some((p: unknown) => typeof p !== 'string') || new Set(productNames).size !== productNames.length) fail('DUPLICATE_NATIVE_PRODUCT');
  for (const rule of policy) {
    const row = indexed.get(rule.contractCode); if (!row) continue;
    if (redOperatorLineIdentity(row).conflict) fail('CONFLICTING_NATIVE_OPERATOR_IDENTITY');
    if (rule.expectedClientCode !== undefined && rule.expectedClientCode !== row.clientCode ||
      rule.expectedProduct !== undefined && rule.expectedProduct !== row.product ||
      rule.expectedTariff !== undefined && canonicalRedTariff(rule.expectedTariff) !== canonicalRedTariff(row.tariff ?? row.tarifa)) fail('POLICY_IDENTITY_MISMATCH');
    if (!productNames.includes(row.product)) fail('SOURCE_PRODUCT_MISSING');
  }
  // One clone, then immutable root/row replacements. Internal preimage never shares mutable input.
  let projected: Row = structuredClone(report);
  const roots: Row = {}, present = ROOTS.filter(root => own(projected, root));
  for (const root of present) roots[root] = projected[root];
  const original = indexContracts(projected), updated = new Map(original);
  const excluded = new Set<string>();
  const transfers: Array<{ row: Row; from: string; to?: string; sign: number }> = [];
  const absent: string[] = [], inactiveRules: string[] = [];
  let componentChanges = false;
  for (const rule of policy) {
    const row = original.get(rule.contractCode);
    if (!row) { absent.push(rule.contractCode); continue; }
    if (rule.excludeFromMonth && month !== rule.excludeFromMonth) { inactiveRules.push(rule.contractCode); continue; }
    if (rule.excludeFromMonth) {
      // A zero rounded display is insufficient: preserve every positive/negative raw bill.
      if (observed(row, 'income') !== 0) fail('EXCLUSION_BILLED_NONZERO_OR_UNKNOWN');
      for (const field of ['cost', 'estimatedCost']) if (amount(row, field) !== 0) fail('EXCLUSION_COST_NONZERO_OR_UNKNOWN_NEEDS_PARENT');
      if ((row.costSources ?? []).some((s: Row) => known(s.amount) !== 0)) fail('EXCLUSION_COST_SOURCE_NONZERO_OR_UNKNOWN_NEEDS_PARENT');
      if (own(row, 'contractedCost') && row.contractedCost !== null && known(row.contractedCost) !== 0) fail('EXCLUSION_SIGNED_COST_NEEDS_PARENT');
      excluded.add(rule.contractCode);
      transfers.push({ row, from: row.product, sign: -1 });
      continue;
    }
    let next: Row = { ...row, classificationAdjustment: { schema: CLASSIFICATION_PROJECTION_SCHEMA, version: rule.version,
      reason: rule.reason, sourceProduct: row.product, targetProduct: rule.targetProduct ?? row.product, analyticIncomeOnly: true } };
    if (rule.targetProduct && rule.targetProduct !== row.product) {
      transfers.push({ row, from: row.product, to: rule.targetProduct, sign: 1 });
      // Keep native product until the source allocator has resolved documentary direct identities.
      next = pendingProvider(next, row.product);
    }
    if (rule.accountLabel) {
      next.accountLabel = rule.accountLabel;
      // Declaration is presentation-only: even raw 0.0015 and positive observed bills survive.
      next.accountIncomeDeclaration = { displayIncome: 0, basis: 'DECLARED_NOT_BILLED', observedIncomePreserved: true,
        observedIncome: amount(row, 'income'), presentationDecisionRequired: amount(row, 'income') !== 0 };
      const realSources = (row.costSources ?? []).filter((s: Row) => s.status === 'REAL' && known(s.amount) !== null && s.source);
      next.accountCostBasis = { status: realSources.length ? 'EXISTING_SOURCE_SUBTOTAL_NOT_PROOF_OF_PAYMENT' : 'PENDING_NO_DOCUMENTARY_SOURCE',
        nativeCostPreserved: true, declarationIsNotValidatedZero: true };
      if (!realSources.length) {
        next.pending = true; next.pendingCost = true; next.costPending = true; next.marginPct = null; next.status = 'PENDIENTE';
      }
    }
    if (rule.excludeComponents?.length) {
      if (!config) fail('RED_CONFIG_REQUIRED');
      componentChanges = true;
      next.componentUsage = { ...(row.componentUsage ?? {}) };
      for (const component of rule.excludeComponents) next.componentUsage[component] = false;
    }
    updated.set(rule.contractCode, next);
  }
  const mapRows = (rows: Row[]) => rows.filter(r => !excluded.has(code(r))).map(r => updated.get(code(r)) ?? r);
  const mapClients = (clients: Row[]) => clients.map(c => {
    const children = mapRows(c.contracts ?? []), removed = (c.contracts ?? []).filter((r: Row) => excluded.has(code(r)));
    const next: Row = { ...c, contracts: children };
    if (removed.length) {
      if (known(c.contractsCount) !== null) next.contractsCount = c.contractsCount - removed.length;
      for (const field of ['contractedIncome', 'forecastIncome']) if (own(c, field)) deltaField(next, field, total(removed.map((r: Row) => { const v = observed(r, field); return v === null ? null : -v; })));
      if (next.contractedIncome === null && own(c, 'contractedIncome')) next.contractedIncomePending = true;
    }
    if (children.some((r: Row) => r.providerCostPending || r.accountCostBasis?.status === 'PENDING_NO_DOCUMENTARY_SOURCE')) {
      next.pending = true; next.pendingCost = true; next.providerCostPending = true; next.marginPct = null;
    }
    return next;
  });
  if (Array.isArray(projected.contracts)) projected.contracts = mapRows(projected.contracts);
  if (Array.isArray(projected.clients)) projected.clients = mapClients(projected.clients);
  // Exclusions conflict only with documentary DIRECT targeting, never erase such invoices.
  if (config && (componentChanges || excluded.size)) {
    for (const [key, native] of original) for (const fragment of native.costSources ?? []) {
      const component = redComponent(fragment);
      if (component && (excluded.has(key) || updated.get(key)?.componentUsage?.[component] === false) &&
        (hasRedDirectIdentity(fragment) || /\bdirect[oa]/i.test(String(fragment.method ?? '')))) fail('DIRECT_COMPONENT_EXCLUSION_CONTRADICTION');
    }
    for (const product of projected.products) for (const source of product.sources ?? []) {
      const component = redComponent(source);
      if (product.product !== 'Red propia' || !component || !hasRedDirectIdentity(source)) continue;
      const direct = redDirectCandidates({ ...source, product: 'Red propia' }, [...original.values()]);
      if (direct.some(r => updated.get(code(r))?.componentUsage?.[component] === false || excluded.has(code(r))) ||
        source.directContract != null && (updated.get(String(source.directContract))?.componentUsage?.[component] === false || excluded.has(String(source.directContract)))) fail('DIRECT_COMPONENT_EXCLUSION_CONTRADICTION');
    }
    // Invoke before income product transfers so native documentary identity still matches.
    projected = applyRedComponentesToReport(projected, config);
  }
  const transfersByCode = new Map(transfers.filter(t => t.to).map(t => [code(t.row), t]));
  const moveProduct = (r: Row): Row => {
    const transfer = transfersByCode.get(code(r));
    return transfer ? pendingProvider({ ...r, product: transfer.to }, transfer.from) : r;
  };
  if (Array.isArray(projected.contracts)) projected.contracts = projected.contracts.map(moveProduct);
  if (Array.isArray(projected.clients)) projected.clients = projected.clients.map((c: Row) => ({ ...c, contracts: c.contracts.map(moveProduct) }));
  const adjustments: ClassificationProductAdjustment[] = [];
  const destinations = new Set(transfers.map(t => t.to).filter(Boolean) as string[]);
  const affected = new Set(transfers.flatMap(t => [t.from, ...(t.to ? [t.to] : [])]));
  const productsFor = (products: Row[], recordTrace = false): Row[] => {
    const names = products.map(p => p.product);
    if (new Set(names).size !== names.length || [...affected].some(p => !names.includes(p) && !destinations.has(p))) fail('MONTHLY_SOURCE_PRODUCT_MISSING_OR_DUPLICATE');
    return [...products, ...[...destinations].filter(p => !names.includes(p)).map(emptyProduct)].map(p => {
      if (!affected.has(p.product)) return p;
      const parts = transfers.flatMap(t => t.from === p.product ? [{ row: t.row, sign: -1, pair: JSON.stringify([t.from, t.to ?? null]) }] : t.to === p.product ? [{ row: t.row, sign: 1, pair: JSON.stringify([t.from, t.to]) }] : []);
      const next: Row = { ...p }, deltas: Row = {}, displayDeltas: Row = {};
      for (const field of ['income', 'contractedIncome', 'forecastIncome', 'incomeIT', 'incomeOneOff', 'incomeRecurring']) {
        const values = parts.map(part => {
          // Native optional nature fields are absent-as-zero, explicit null remains unknown.
          let v = !own(part.row, field) && !own(part.row, `raw${field[0].toUpperCase()}${field.slice(1)}`) && ['incomeIT', 'incomeOneOff'].includes(field) ? 0 : observed(part.row, field);
          if (field === 'incomeRecurring' && !own(part.row, field)) {
            const income = observed(part.row, 'income'), it = own(part.row, 'incomeIT') ? amount(part.row, 'incomeIT') : 0, oneOff = own(part.row, 'incomeOneOff') ? amount(part.row, 'incomeOneOff') : 0;
            v = income === null || it === null || oneOff === null ? null : total([income, -it, -oneOff]);
          }
          return v === null ? null : part.sign * v;
        });
        const delta = total(values); deltas[field] = delta;
        // One rounded aggregate per source->destination pair; both sides use identical
        // cents. Rounding a target's combined raw amount could create a stray cent.
        const groups = new Map<string, Array<number | null>>();
        parts.forEach((part, index) => groups.set(part.pair, [...(groups.get(part.pair) ?? []), values[index]]));
        const display = delta === null ? null : [...groups.values()].reduce((sum, values) => sum + cents(total(values)!), 0);
        displayDeltas[field] = display;
        if (['income', 'contractedIncome', 'forecastIncome'].includes(field)) deltaField(next, field, delta, display);
        else if (own(p, field)) next[field] = known(p[field]) === null || display === null ? null : (cents(p[field]) + display) / 100;
      }
      const contractsDelta = parts.reduce((s, part) => s + part.sign, 0);
      if (known(p.contracts) !== null) {
        next.contracts = p.contracts + contractsDelta;
        if (!Number.isSafeInteger(next.contracts) || next.contracts < 0) fail('INVALID_PRODUCT_CENSUS');
      }
      if (next.income === null) { next.incomePending = true; next.pending = true; next.status = 'PENDIENTE'; }
      if (next.contractedIncome === null) next.contractedIncomePending = true;
      for (const [field, delta] of [['margin', displayDeltas.income], ['marginRecurring', displayDeltas.income], ['forecastMargin', displayDeltas.forecastIncome]] as const)
        if (own(p, field)) next[field] = known(p[field]) === null || delta === null ? null : (cents(p[field]) + delta) / 100;
      const trace: ClassificationProductAdjustment = { product: p.product, contractsDelta,
        income: displayDeltas.income === null ? null : displayDeltas.income / 100, rawIncome: deltas.income,
        contractedIncome: displayDeltas.contractedIncome === null ? null : displayDeltas.contractedIncome / 100, rawContractedIncome: deltas.contractedIncome,
        forecastIncome: displayDeltas.forecastIncome === null ? null : displayDeltas.forecastIncome / 100, rawForecastIncome: deltas.forecastIncome,
        analyticIncomeOnly: true, costsRemainAtOriginalProductAndSource: true };
      next.classificationAdjustment = trace;
      if (destinations.has(p.product)) {
        next.pending = true; next.pendingCost = true; next.costPending = true; next.providerCostPending = true;
        next.marginPct = null; next.status = 'PENDIENTE';
      } else if (own(p, 'marginPct')) {
        next.marginPct = p.marginPct === null || next.pending || next.costPending || next.pendingCost || next.incomePending || next.estimatedCost || next.rawIncome === null || next.rawCost === null || next.rawCost === undefined || !next.rawIncome ? null : cents(100 * (next.rawIncome - next.rawCost) / next.rawIncome) / 100;
      }
      if (recordTrace) adjustments.push(trace);
      return next;
    });
  };
  projected.products = productsFor(projected.products, true);
  // Publish effective flags AFTER the native engine: no UI tariff re-computation can win.
  const finalIndex = indexContracts(projected);
  const decorated = new Map<string, Row>();
  for (const [key, row] of finalIndex) {
    if (!row.componentUsage) { decorated.set(key, row); continue; }
    const native = config ? redComponentesTariff(config, row.tariff ?? row.tarifa) : row.networkTariff;
    const networkTariff: Row = { ...(row.networkTariff ?? native ?? {}) };
    for (const component of NETWORK_COMPONENTS) if (row.componentUsage[component] === false) networkTariff[component.toLowerCase()] = false;
    if (NETWORK_COMPONENTS.every(component => row.componentUsage[component] === false)) networkTariff.inOwnNetwork = false;
    decorated.set(key, { ...row, networkTariff });
  }
  const finalRows = (rows: Row[]) => rows.map(r => decorated.get(code(r)) ?? r);
  if (Array.isArray(projected.contracts)) projected.contracts = finalRows(projected.contracts);
  if (Array.isArray(projected.clients)) projected.clients = projected.clients.map((c: Row) => ({ ...c, contracts: finalRows(c.contracts ?? []) }));
  if (Array.isArray(roots.monthly)) projected.monthly = roots.monthly.map((m: Row) => {
    if ((m.month ?? m.period) !== month) return m; // No current census reused across months.
    if (Array.isArray(m.contracts) || Array.isArray(m.clients)) {
      const monthlyIndex = indexContracts(m);
      if (monthlyIndex.size !== original.size || [...monthlyIndex].some(([key, row]) => !original.has(key) || (assertIdentity(original.get(key)!, row), false))) fail('MONTHLY_CENSUS_MISMATCH');
    }
    const ownProducts = new Map<string, Row>((m.products ?? []).map((p: Row) => [p.product, p]));
    if (ownProducts.size !== (m.products ?? []).length || ownProducts.size !== roots.products.length || roots.products.some((p: Row) => {
      const ownProduct = ownProducts.get(p.product);
      return !ownProduct || ['income', 'rawIncome', 'contractedIncome', 'rawContractedIncome', 'forecastIncome', 'rawForecastIncome', 'contracts', 'cost', 'rawCost', 'estimatedCost', 'rawEstimatedCost', 'sources'].some(field => stable(p[field]) !== stable(ownProduct[field]));
    })) fail('MONTHLY_PRODUCT_BASE_MISMATCH');
    const ownContracts = indexContracts(m);
    const ownClients = new Map<string, Row>((m.clients ?? []).map((c: Row) => [c.clientCode, c]));
    const mergedRows = new Map<string, Row>();
    const monthlyRows = (rows: Row[]) => rows.map(r => {
      const key = code(r);
      if (!mergedRows.has(key)) {
        const merged = { ...ownContracts.get(key), ...r };
        mergedRows.set(key, stable(merged) === stable(r) ? r : merged);
      }
      return mergedRows.get(key)!;
    });
    const monthlyClients = (clients: Row[]) => clients.map(c => ({ ...ownClients.get(c.clientCode), ...c, contracts: monthlyRows(c.contracts ?? []) }));
    return { ...m, products: projected.products.map((p: Row) => ({ ...ownProducts.get(p.product), ...p })),
      ...(Array.isArray(m.contracts) ? { contracts: monthlyRows(projected.contracts ?? finalRows(mapRows(m.contracts))) } : {}),
      ...(Array.isArray(m.clients) ? { clients: monthlyClients(projected.clients ?? mapClients(m.clients).map((c: Row) => ({ ...c, contracts: finalRows(c.contracts) }))) } : {}) };
  });
  projected.controls = { ...(projected.controls ?? {}), classificationAdjustment: { schema: CLASSIFICATION_PROJECTION_SCHEMA,
    environment: 'PRODUCTION', basis: opts.basis, month, ruleHash, products: adjustments,
    analyticIncomeOnly: true, costsRemainAtOriginalProductAndSource: true,
    missingInProjectedMonth: absent, inactiveExclusionRules: inactiveRules, excludedZeroIncomeContracts: [...excluded],
    componentExclusions: policy.filter(r => r.excludeComponents?.length).map(r => ({ contractCode: r.contractCode, components: r.excludeComponents })),
    accountLabels: policy.filter(r => r.accountLabel).map(r => ({ contractCode: r.contractCode, label: r.accountLabel, declaredDisplayIncome: 0, observedIncomePreserved: true })) } };
  // Check immutable native ledgers/pools and integer-cent product conservation, not synthetic after totals.
  for (const p of roots.products) {
    const next = projected.products.find((n: Row) => n.product === p.product);
    if (!next || ['cost', 'rawCost', 'estimatedCost', 'rawEstimatedCost', 'sources'].some(field => stable(p[field]) !== stable(next[field]))) fail('SOURCE_POOL_CHANGED');
  }
  for (const field of ['income', 'contractedIncome', 'forecastIncome']) {
    const before = roots.products.map((p: Row) => known(p[field])), after = projected.products.map((p: Row) => known(p[field]));
    if (before.every((v: number | null) => v !== null) && after.every((v: number | null) => v !== null)) {
      const removed = field !== 'income'
        ? [...new Set(transfers.filter(t => !t.to).map(t => t.from))].map(from => total(transfers.filter(t => !t.to && t.from === from).map(t => observed(t.row, field)))) : [];
      if (removed.every(v => v !== null) && before.reduce((s: number, v: number) => s + cents(v), 0) - removed.reduce<number>((s, v) => s + cents(v!), 0) !== after.reduce((s: number, v: number) => s + cents(v), 0)) fail('PRODUCT_TOTAL_NOT_CONSERVED');
    }
  }
  projected.classificationProjectionBase = { schema: CLASSIFICATION_PROJECTION_SCHEMA, ruleHash, roots, present,
    baseFingerprint: fingerprint(roots), projectedFingerprint: fingerprint(publicBody(projected)) };
  return projected as T;
}
