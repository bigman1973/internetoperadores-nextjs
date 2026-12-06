import { meetingInstallation, applyOpenPeriod, OPEN_PERIODS, MEETING_POLICY, type BusinessPeriodState } from './meeting-policy';
import { isWholesalerClient } from '../finanzas/monthly-invoicing-core';
import { mayoristaBaseCents, mayoristaInvoiceFingerprint, type MayoristaOverride } from './mayorista';
import { sourceHash } from './types';
import type { InstallationMaterialPilot, InstallationMaterialRow } from './instalaciones-material-core';
import { installationEstimateCost, type InstallationRuleVersion, type SaleCostCoverage } from './instalaciones-estimacion';
import type { ZoomInvoiceCostsByMonth } from './pr18-zoom';
import { PR18_INVOICE_POLICY, PR18_INVOICE_POLICY_HASH, pr18InvoiceDecisions, isPr18DraxtonITContract, type Pr18InvoiceDecision } from './pr18-invoice-policy';
import { pr18ZoomPendingSaleIncome } from './pr18-zoom-margin';

/** Read-only analytical view. This engine never replaces or persists the legacy report. */
export const BUSINESS_BLOCKS_ENGINE = '2026-12-06.business-blocks-v9-pr18-invoice-classification';
export const BUSINESS_BLOCK_LABELS = {
  IO_TELECOM: 'IO telecom',
  DRAXTON_RECURRENTE: 'Draxton recurrente',
  INSTALACIONES_PROYECTOS: 'Instalaciones y proyectos',
  IT_EXTERNO: 'IT fuera de Draxton',
  MAYORISTA: 'MAYORISTA',
} as const;
export type BusinessBlockId = keyof typeof BUSINESS_BLOCK_LABELS;
export type Classification = BusinessBlockId | 'SIN_CLASIFICAR';
export type BlockStatus = 'REAL' | 'ESTIMADO' | 'PENDIENTE' | 'OBSERVADO_NO_CONSOLIDABLE';
export type BusinessCostStatus = 'ESTIMADO' | 'MANUAL' | 'DOCUMENTAL' | 'PENDIENTE';
export const BUSINESS_INSTALLATION_SUBGROUP_LABELS = {
  INSTALACIONES_DRAXTON: 'Instalaciones Draxton',
  INSTALACIONES_RESTO: 'Instalaciones resto de clientes',
} as const;
export type BusinessInstallationSubgroupId = keyof typeof BUSINESS_INSTALLATION_SUBGROUP_LABELS;
export type BusinessInstallationSubgroup = {
  id: BusinessInstallationSubgroupId; label: string;
  income: number | null; cost: number | null; knownCost: number | null; estimatedCost: number | null;
  margin: number | null; marginPct: number | null; personal: number | null; afterPersonal: number | null;
  /** Signed weight in the entire period, and separately inside installations. */
  weightPct: number | null; weightInBlockPct: number | null;
  marginIncome: number | null; excludedMarginIncome: number | null;
  status: BlockStatus; costStatus?: BusinessCostStatus; costLabel?: string;
  documents: string[]; notes: string[];
};
/** Euros unless explicitly suffixed Cents. Material is NEVER additive to legacy knownCost.
 * Scope is the annual top15; period totals only use documents in the indicated period.
 * A pilot margin is not a block/company margin; the latter remains null while any
 * block document (including projects/non-pilot INST) lacks complete material proof. */
export type BusinessInstallationMaterialSummary = {
  scope: InstallationMaterialPilot['scope']; period: string;
  blockDocumentCount: number; blockIncome: number | null;
  allInstCount: number; allInstRevenue: number; pilotCount: number; pilotRevenue: number;
  outsidePilotCount: number; outsidePilotDocumentCount: number; pilotSaleIds: string[];
  knownMaterial: number; fullMaterialCost: number | null; coverage: number | null;
  marginAfterMaterial: number | null; materialComplete: boolean;
  pendingCount: number; completeCount: number; materialSourceHash: string;
  additiveToKnownCost: false; companyMargin: null; warnings: string[];
};
export type BusinessInstallationMaterial = BusinessInstallationMaterialSummary & {
  pilot: InstallationMaterialPilot; bookDateMax: string | null;
};
export type BusinessDocumentInstallationMaterial = InstallationMaterialRow & {
  knownMaterial: number; fullMaterialCost: number | null; coverage: number | null;
  marginAfterMaterial: number | null; materialSourceHash: string;
  additiveToKnownCost: false; excludedNativePurchaseIds: string[];
};
export type BusinessMetric = {
  id: Classification | 'TOTAL' | 'PUENTE_CONCILIACION'; label: string; income: number | null; cost: number | null;
  knownCost: number | null; estimatedCost: number | null; margin: number | null;
  /** Public-ledger margin basis only; income/weights still include every block, with signed credits. */
  marginIncome: number | null; excludedMarginIncome: number | null;
  excludedMarginBlocks?: { id: Classification; label: string; income: number | null }[];
  personalEstimated?: boolean;
  marginPct: number | null; personal: number | null; afterPersonal: number | null;
  weightPct: number | null; status: BlockStatus; notes: string[]; documents?: string[];
  /** Mutually exclusive analytical basis, not added to observed invoice-date ledger. */
  analyticalIncome?: number | null; observedIncome?: number | null;
  costStatus?: BusinessCostStatus; costLabel?: string;
  installationMaterial?: BusinessInstallationMaterialSummary;
  installationSubgroups?: BusinessInstallationSubgroup[];
  /** Non-additive breakdown of the exact PR18 invoice, inside the existing Draxton block. */
  draxtonTelecomSubgroups?: { id: 'DRAXTON_TELECOM_RECURRENTE' | 'DRAXTON_TELECOM_PUNTUAL'; label: string; income: number; recurring: boolean; contractCode: '5757'; documents: string[] }[];
  provisional?: boolean; incomeCoverageComplete?: boolean; costCoverageComplete?: boolean;
  afterPersonalMarginPct?: number | null;
};
export type BusinessDocument = {
  id: string; number: string; date: string; clientName: string; block: Classification;
  subgroup: string | null; income: number | null; cost: number | null; knownCost: number;
  margin: number | null; status: BlockStatus; sourceHref: string; notes: string[];
  purchaseDocuments: { id: string; number: string | null; sourceHref: string; status: string }[];
  idCliente?: number | null; total?: number | null; marginPct?: number | null;
  costStatus?: BusinessCostStatus; costLabel?: string;
  overrideMode?: MayoristaOverride['mode']; overrideVersion?: number | null; overrideHash?: string | null;
  installationMaterial?: BusinessDocumentInstallationMaterial;
  installationSubgroupId?: BusinessInstallationSubgroupId;
  invoicePolicy?: Pr18InvoiceDecision;
  incomeComponents?: { subgroup: string; income: number; recurring: boolean; contractCode: '5757' }[];
};
export type BusinessPeriod = {
  month?: string; periodState?: BusinessPeriodState; closedThrough?: string; excludedOpenMonths?: string[]; blocks: BusinessMetric[]; unclassified: BusinessMetric; total: BusinessMetric;
  /** Technical signed row, NOT a sixth business. Five blocks + residual + bridge = provisional total.
   * Unknown block costs remain null; available cost subtotals are explicitly incomplete. */
  bridge?: BusinessMetric;
  reconciliation: { baseIncome: number | null; analyticalPartitionIncome: number | null;
    knownBaseIncome: number; incomeIncompleteCount: number;
    analyticalDifference: number | null; observedLedgerIncome: number; excludedLedgerIncome: number;
    productionIoIncludingIT?: number | null; seriesReplacementIncome?: number;
    matchedLedgerIncome?: number; unresolvedLedgerIncome?: number; overlapReserveIncome?: number;
    provisionalBaseIncome?: number | null; provisionalPartitionIncome?: number | null;
    /** Diagnostic ledger subset NOT proven additional to the analytical basis; never deducted from IO. */
    unresolvedSubsetIncome?: number; unresolvedSubsetCost?: number; unrepresentedOneOffIncome?: number;
    displayedBlocksIncome?: number; totalBasis?: 'KNOWN_ANALYTICAL_WITH_UNRESOLVED_SUBSET' | 'INVOICE_LEDGER_PROVISIONAL';
    ledgerBasisIncome?: number | null; analyticalReferenceIncome?: number | null; ledgerToAnalyticalDifference?: number | null;
    bridgeIncome?: number; additiveIncomeDifference?: number;
    additionalLedgerIncome?: number; unresolvedDocumentCount?: number;
    invoicePolicy?: { policy: string; policyHash: string; sourceHeaderCount: number; includedHeaderCount: number; excludedHeaderCount: number; excludedIncome: number; excludedDocuments: string[]; reason: string };
    it5125Repartition?: { excludedExternalIncome: number; ioResidualIncrease: number; draxtonLedgerAddedIncome: 0; totalIncomeChange: 0 };
    analyticalCoverage?: { lineCount: number; identifiedLineCount: number; seriesLineCount: number; verified: boolean };
    fiscalReconciled: false; overlap: 'UNKNOWN' | 'VERIFIED_DISJOINT' };
};
export type BusinessBlocks = {
  engine: string; period: string; generatedAt?: string; months: BusinessPeriod[];
  ytd: BusinessPeriod; selected: BusinessPeriod; documents: BusinessDocument[]; notes: string[];
  installationMaterial?: BusinessInstallationMaterial;
  source: { environment: 'STAGING' | 'PRODUCTION'; database: 'io_staging_finanzas' | 'railway'; readOnly: true;
    bookCount: number; bookDateMax: string | null; relationshipCount: number;
    invalidRelationshipCount: number; sourceHash?: string; snapshots?: { month: string; id: string; version: number }[];
    policy?: 'MAYORISTA_FACTURACION_20261204'; classificationHash?: string;
    overrideVersions?: { saleId: string; version: number; hash: string }[];
    materialSourceHash?: string;
    pr18?: { policy: string; policyHash: string; excludedHeaderCount: number; excludedIncome: number; decisions: { saleId: string; decision: Pr18InvoiceDecision }[] };
    fiscalReconciled: false; overlap299: 'UNKNOWN'; individualEmployeeCostsIncluded: false };
};
export type NativeSale = {
  id: string; ispId?: number | null; nativeId: number | null; issuedId: string | null; number: string; series: string;
  date: string; clientName: string; base: string | number | null; state?: string | null;
  idCliente: number | null; clientCode?: string | null; total: string | number | null;
  projectId?: string | null; projectEvidence?: boolean; projectMixed?: boolean;
  /** Reader-supplied provisional non-recurring classification, not proof of a native project or service period. */
  oneOffEvidence?: { subgroup: string; note: string };
  hasSupplierReference?: boolean; identityConflict?: boolean;
  /** Explicit coverage proof; allocating 100% of a purchase alone does NOT prove a sale's complete cost. */
  documentaryCostComplete?: boolean;
};
export type NativePurchase = {
  id: string; provider: string; number?: string | null; base: string | number | null;
  date?: string; state: string; quality: string; nature: string; copyOfId?: string | null;
  identityConflict?: boolean; externalDuplicate?: boolean;
};
export type NativeLink = { id: string; purchaseId: string; issuedId: string; percentage: string | number };
export type BusinessAnalyticalLine = {
  /** Stable source identity, not a hash of customer/amount. Duplicate identities are rejected. */
  lineId: string; saleId?: string | null; invoiceSeries?: string | null;
  product: string; income: number; oneOff: boolean; contractCode?: string;
};
export type BusinessBlocksInput = {
  zoomInvoiceCostsByMonth?: Record<string, Pick<ZoomInvoiceCostsByMonth[string], 'cost' | 'knownCost' | 'sources' | 'complete'> & Partial<Pick<ZoomInvoiceCostsByMonth[string], 'customerAllocations' | 'policy' | 'alerts'>>>;
  report: any; sales: NativeSale[]; purchases: NativePurchase[]; links: NativeLink[];
  installationRulesByMonth?: Record<string, InstallationRuleVersion | null>;
  installationManualBySale?: Record<string, { valid: boolean; costCents: number; count: number; coverage?: SaleCostCoverage; nativeLinksCovered?: boolean; hash: string; version: number }>;
  /** Explicit publicable mode: emitted book is the sole income universe.
   * 299/devengo is a comparison/reference, NEVER an additional income source. */
  incomeBasis?: 'INVOICE_LEDGER_PROVISIONAL';
  overrides?: MayoristaOverride[];
  /** Correct month's stored selected contracts, never a November contract applied to January. */
  contractsByMonth: Record<string, any[]>;
  draxtonIds: string[]; draxtonMetricsByMonth?: Record<string, any>;
  /** Society census, NOT GGCC contract IDs or cliente_web_id. Names are exact accredited aliases only. */
  draxtonCompanies?: { id: string; idCliente: number | null; name: string }[];
  /** Same-month legacy product projection, used only as an explicitly estimated reference. */
  comparisonProductsByMonth?: Record<string, any[]>;
  comparisonPersonalByMonth?: Record<string, { poolCents?: string; ioTelecomCents?: string; draxtonGroupCents?: string }>;
  /** Public aggregate supplied by the reader, never reconstructed from individual staff here. */
  publicPersonalByMonth?: Record<string, { poolCents: string; ioTelecomCents: string; draxtonGroupCents: string; estimated: true; basis: string }>;
  /** Exact native FK/service-month allocation; no matching by customer name or gross amount. */
  analyticalSalesByMonth?: Record<string, { saleId: string; product: string; income: number; oneOff: boolean; contractCode?: string }[]>;
  /** Alternative full line census. Do NOT also supply those lines through analyticalSalesByMonth.
   * Series-only evidence can prove disjointness only with a complete, reconciled monthly census. */
  analyticalLinesByMonth?: Record<string, BusinessAnalyticalLine[]>;
  analyticalCoverageByMonth?: Record<string, {
    complete: boolean; lineCount: number; identifiedLineCount: number; seriesLineCount: number; income: number;
    /** Service-month absence cannot establish that an invoice-date document is additional. */
    periodBasis?: 'INVOICE_DATE' | 'SERVICE_MONTH';
  }>;
  /** Reader-declared accounting coverage, never inferred from dateMax or an empty result alone. */
  bookCoverageByMonth?: Record<string, { complete: boolean; count: number }>;
  /** Public monthly contracts-module aggregate. Direct staff/supplier/on-call aggregate is preserved;
   * NO payroll/person-level rows in DTO, and NO shared prorated personal pool inside this cost.
   * If Internet is excluded, its same-month product cost is added once. No percentage fallback. */
  draxtonMonthlyCostsByMonth?: Record<string, {
    cost: number | null; knownCost?: number | null; complete: boolean;
    includesInternetDraxton: boolean; includesCommercialCommission: true; includesSharedPersonalPool: false;
  }>;
  /** Supplier-only reference from GGCC. Never payroll, and never added over an aggregate replacement. */
  draxtonSupplierCostsByMonth?: Record<string, { amount: number | null; knownAmount: number }>;
  source: Omit<BusinessBlocks['source'], 'invalidRelationshipCount' | 'fiscalReconciled' | 'overlap299' | 'individualEmployeeCostsIncluded'>;
};
const monthPattern = /^20\d{2}-(0[1-9]|1[0-2])$/;
const own = (o: any, k: string) => Object.prototype.hasOwnProperty.call(o ?? {}, k);
const numeric = (v: unknown): number | null => v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v)) ? Number(v) : null;
const raw = (o: any, k: string) => numeric(own(o, `raw${k[0].toUpperCase()}${k.slice(1)}`) ? o[`raw${k[0].toUpperCase()}${k.slice(1)}`] : o?.[k]);
const money = (v: number) => Math.round((v + Math.sign(v) * Number.EPSILON) * 100) / 100 || 0;
const sum = (v: (number | null)[]) => v.some(x => x === null) ? null : money(v.reduce<number>((s, x) => s + x!, 0));
const partial = (v: (number | null)[]) => money(v.reduce<number>((s, x) => s + (x ?? 0), 0));
const norm = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
/** Broad families are conservative for exclusion: INST and INST26 may intersect.
 * A family mismatch may prove disjointness, but a match NEVER proves inclusion. */
const seriesFamily = (v: string) => v.trim().toUpperCase().replace(/^(INST|DRAX|CLL|HTSP)(?:\d{2})?(?:\/.*)?$/, '$1');
/** Exact declared supplier aliases ONLY, applied to the linked purchase supplier, never the sales customer. */
const wholesalers = new Set([
  'ips norte', 'ingenieria, productividad y sistemas norte, s.l.', 'ingenieria, productividad y sistemas norte, sl',
  'arrow', 'arrow ecs s.a.u.', 'arrow ecs, s.a.u.',
  'v-valley', 'v-valley advanced solutions españa, s.a.u.', 'v-valley advanced solutions espana, s.a.u.',
].map(norm));
export const isWholesalePurchaseSupplier = (provider: string) => wholesalers.has(norm(provider));
export function isValidatedBusinessPurchase(p: NativePurchase): boolean {
  return ['VALIDADA', 'CONTABILIZADA'].includes(p.state) && p.quality === 'VALIDA' && p.nature === 'FACTURA_RECIBIDA'
    && !p.copyOfId && !p.identityConflict && !p.externalDuplicate && numeric(p.base) !== null;
}
const decimal = (v: unknown): { n: bigint; scale: bigint } | null => {
  if (!/^-?\d+(\.\d+)?$/.test(String(v))) return null;
  const [a, b = ''] = String(v).split('.'); if (b.length > 12) return null;
  return { n: BigInt(`${a}${b}`), scale: BigInt(10) ** BigInt(b.length) };
};
const roundRatio = (n: bigint, d: bigint) => n < BigInt(0) ? -roundRatio(-n, d) : (n + d / BigInt(2)) / d;
const safeCents = (n: bigint): bigint | null => n > BigInt(Number.MAX_SAFE_INTEGER) || n < -BigInt(Number.MAX_SAFE_INTEGER) ? null : n;
const cents = (v: unknown): bigint | null => { const x = decimal(v); return x ? safeCents(roundRatio(x.n * BigInt(100), x.scale)) : null; };
const euros = (n: bigint | null): number | null => {
  if (n === null) return null;
  const value = Number(n) / 100;
  return cents(value) === n ? value : null;
};
const ledgerSum = (values: (number | null)[]): number | null => {
  let result = BigInt(0);
  for (const value of values) { const n = cents(value); if (n === null) return null; result += n; }
  return euros(safeCents(result));
};
const costLabels: Record<BusinessCostStatus, string> = {
  ESTIMADO: 'ESTIMADO (margen 8 %)', MANUAL: 'MANUAL (Víctor)', DOCUMENTAL: 'DOCUMENTAL', PENDIENTE: 'PENDIENTE',
};
function manualInvoiceMatches(override: MayoristaOverride | undefined, sale: NativeSale): boolean {
  return !!override?.invoiceFingerprint && override.invoiceFingerprint === mayoristaInvoiceFingerprint({
    saleId: sale.id, number: sale.number, series: sale.series, date: sale.date,
    baseCents: mayoristaBaseCents(String(sale.base)), idCliente: sale.idCliente, nativeId: sale.nativeId, issuedId: sale.issuedId,
    clientName: sale.clientName, identityConflict: !!sale.identityConflict, editable: !sale.identityConflict,
    quarantineReason: null, automaticMayorista: isWholesalerClient(sale.idCliente),
  });
}
function validManualCost(override: MayoristaOverride | undefined, sale: NativeSale): number | null {
  const m = override?.manualCost;
  if (!m || !manualInvoiceMatches(override, sale) || override?.actorLabel !== 'Víctor' || !['IPS_NORTE', 'ARROW', 'V_VALLEY'].includes(m.supplier)
    || !Number.isSafeInteger(m.amountCents) || !/^20\d{2}-\d{2}-\d{2}$/.test(m.date)
    || !m.evidence?.trim()) return null;
  const date = new Date(`${m.date}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== m.date) return null;
  const recorded = override.recordedAt?.slice(0, 10), base = cents(sale.base);
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(recorded) || m.date > recorded || base === null
    || m.amountCents !== 0 && Math.sign(m.amountCents) !== Math.sign(Number(base))) return null;
  return euros(BigInt(m.amountCents));
}
/** Exactly one full cost per sale. Fragments remain diagnostic, never real + estimate. */
function wholesaleCost(sale: NativeSale, override: MayoristaOverride | undefined, links: NativeLink[],
  invalid: boolean, purchases: Map<string, NativePurchase>, allocated: Map<string, number>) {
  const manual = validManualCost(override, sale);
  if (manual !== null) return { cost: manual, costStatus: 'MANUAL' as BusinessCostStatus };
  const complete = sale.documentaryCostComplete === true && !invalid && links.length > 0
    && links.every(l => isValidatedBusinessPurchase(purchases.get(l.purchaseId)!) && allocated.has(l.id));
  if (complete) {
    const cost = ledgerSum(links.map(l => allocated.get(l.id)!));
    if (cost !== null) return { cost, costStatus: 'DOCUMENTAL' as BusinessCostStatus };
  }
  // Round the signed 92% base per invoice, not a monthly net and never the VAT-inclusive total.
  const base = decimal(sale.base), validBase = cents(sale.base);
  const cost = base && validBase !== null ? euros(safeCents(roundRatio(base.n * BigInt(92), base.scale))) : null;
  return { cost, costStatus: (cost === null ? 'PENDIENTE' : 'ESTIMADO') as BusinessCostStatus };
}
function observedMargin(income: number | null, cost: number | null) {
  const i = cents(income), c = cents(cost);
  const margin = i === null || c === null ? null : euros(safeCents(i - c));
  const m = cents(margin);
  const pct = i === null || i === BigInt(0) || m === null ? null
    : euros(safeCents(roundRatio(m * BigInt(10000) * (i < BigInt(0) ? -BigInt(1) : BigInt(1)), i < BigInt(0) ? -i : i)));
  return { margin, marginPct: pct };
}
function applyWholesaleMetricCost(metric: BusinessMetric, rows: { cost: number | null; costStatus?: BusinessCostStatus }[]) {
  metric.cost = rows.length ? ledgerSum(rows.map(r => r.cost)) : null;
  metric.estimatedCost = rows.length ? ledgerSum(rows.filter(r => r.costStatus === 'ESTIMADO').map(r => r.cost)) : null;
  metric.costStatus = !rows.length || metric.cost === null ? 'PENDIENTE' : rows.some(r => r.costStatus === 'ESTIMADO') ? 'ESTIMADO'
    : rows.some(r => r.costStatus === 'MANUAL') ? 'MANUAL' : 'DOCUMENTAL';
  const kinds = [...new Set(rows.map(r => r.costStatus).filter((s): s is BusinessCostStatus => !!s))];
  metric.costLabel = kinds.length > 1 && metric.costStatus !== 'PENDIENTE'
    ? `MIXTO: ${kinds.map(k => costLabels[k]).join(' + ')}` : costLabels[metric.costStatus];
  Object.assign(metric, observedMargin(metric.observedIncome ?? null, metric.cost));
}

/** Validate the entire purchase allocation graph, including sales outside the displayed year. */
export function validateBusinessLinks(links: NativeLink[], purchases: NativePurchase[]) {
  const grouped = new Map<string, NativeLink[]>();
  for (const l of links) grouped.set(l.purchaseId, [...(grouped.get(l.purchaseId) ?? []), l]);
  const known = new Map(purchases.map(p => [p.id, p]));
  const valid: NativeLink[] = [], invalid: NativeLink[] = [], costs = new Map<string, number>();
  const globalIds = new Map<string, number>(); links.forEach(l => globalIds.set(l.id, (globalIds.get(l.id) ?? 0) + 1));
  for (const [purchaseId, rows] of grouped) {
    const keys = new Set<string>(); let total = BigInt(0); const scale = BigInt(10) ** BigInt(12);
    const invalidGroup = !known.has(purchaseId) || rows.some(l => {
      const p = decimal(l.percentage), key = `${l.purchaseId}\u0000${l.issuedId}`;
      const bad = !l.issuedId || !l.id || globalIds.get(l.id) !== 1 || keys.has(key) || !p || p.n <= BigInt(0) || p.n > p.scale * BigInt(100);
      keys.add(key); if (p) total += p.n * (scale / p.scale); return bad;
    }) || total > scale * BigInt(100);
    if (invalidGroup) { invalid.push(...rows); continue; }
    valid.push(...rows);
    const base = cents(known.get(purchaseId)!.base);
    if (base === null) continue;
    // Signed cents: stable largest-remainder allocation; do not multiply a purchase across sales.
    const negative = base < BigInt(0), abs = negative ? -base : base, denominator = scale * BigInt(100);
    const pieces = rows.map(l => { const p = decimal(l.percentage)!; const n = abs * p.n * (scale / p.scale); return { l, value: n / denominator, remainder: n % denominator }; });
    const target = roundRatio(abs * total, denominator);
    let residual = target - pieces.reduce((s, p) => s + p.value, BigInt(0));
    for (const p of pieces.slice().sort((a, b) => a.remainder === b.remainder ? a.l.id.localeCompare(b.l.id) : a.remainder > b.remainder ? -1 : 1)) {
      if (residual <= BigInt(0)) break; p.value++; residual--;
    }
    for (const p of pieces) costs.set(p.l.id, Number(negative ? -p.value : p.value) / 100);
  }
  return { valid, invalid, costs };
}
function empty(id: BusinessMetric['id'], label: string): BusinessMetric {
  return { id, label, income: 0, cost: null, knownCost: 0, estimatedCost: 0, margin: null, marginPct: null,
    marginIncome: null, excludedMarginIncome: null,
    personal: null, afterPersonal: null, weightPct: null, status: 'PENDIENTE', notes: [] };
}
function finalize(m: BusinessMetric, complete: boolean, state: BlockStatus = 'REAL') {
  m.status = complete ? state : 'PENDIENTE';
  if (complete && m.income !== null && m.cost !== null) {
    m.margin = money(m.income - m.cost);
    m.marginPct = m.income ? money(100 * m.margin / m.income) : null;
    m.afterPersonal = m.personal === null ? null : money(m.margin - m.personal);
  }
}
function canonicalCost(products: any[], purchases: Map<string, NativePurchase>) {
  let complete = true; const known: number[] = [], estimated: number[] = [];
  for (const p of products) {
    const c = raw(p, 'cost'), e = own(p, 'estimatedCost') || own(p, 'rawEstimatedCost') ? raw(p, 'estimatedCost') : 0;
    const sources = p.sources ?? [];
    const declaredReal = sources.filter((s: any) => s.status === 'REAL');
    // Receipt status is authoritative: the legacy REAL label does not validate OCR.
    const validated = declaredReal.filter((s: any) => s.sourceId && isValidatedBusinessPurchase(purchases.get(String(s.sourceId)) ?? {} as NativePurchase));
    const actualFragments = partial(validated.map((s: any) => numeric(s.amount)));
    const documentary = declaredReal.length > 0 && validated.length === declaredReal.length && c !== null && money(c) === actualFragments;
    const safe = !p.pending && !p.pendingCost && p.status !== 'PENDIENTE' && documentary && c !== null && e !== null;
    complete &&= safe;
    // Preserve nonzero observed fragments separately; never declare an undocumented zero as a full cost.
    known.push(actualFragments);
    if (e !== null) estimated.push(e);
  }
  const k = partial(known), e = partial(estimated);
  return { known: k, estimated: e, cost: complete ? money(k + e) : null, complete };
}
const noSupplierCost = new Set(['Comisiones Aire', 'Comisiones Xfera', 'Hotspot', 'Servicios IO sin coste de proveedor']);
/** Production's raw real + estimated basis, but only validated fragments retain the real label. */
function provisionalCost(products: any[], purchases: Map<string, NativePurchase>) {
  const validated = canonicalCost(products, purchases);
  const amounts = products.map(p => {
    const c = raw(p, 'cost'), e = own(p, 'estimatedCost') || own(p, 'rawEstimatedCost') ? raw(p, 'estimatedCost') : 0;
    if (c === null || e === null) return null;
    // Empty raw fields do not establish a free supplier/contract. A nonzero same-month
    // reference is a reasonable estimate; an unexplained zero is not one.
    if (c === 0 && e === 0 && p.hasCost === false && !noSupplierCost.has(p.product) && p.costKnown !== true) return null;
    if (c === 0 && e === 0 && (p.pending || p.pendingCost || p.costPending || p.status === 'PENDIENTE') && !noSupplierCost.has(p.product) && p.costKnown !== true) return null;
    return c + e;
  });
  const covered = amounts.every(v => v !== null);
  // A nonzero partial basis can support an explicitly incomplete upper-limit margin, never a closed zero cost.
  const amount = covered ? partial(amounts) : amounts.some(v => v !== null && v !== 0) ? partial(amounts) : null;
  return { cost: amount, known: validated.known, estimated: amount === null ? null : money(amount - validated.known), complete: covered && validated.complete };
}
/** A reference is not a new operation. Never use a different month's contract or overwrite the report. */
function provisionalProducts(monthly: any, input: BusinessBlocksInput) {
  const reference = input.comparisonProductsByMonth?.[monthly.month] ?? [];
  const projected = (monthly.products ?? []).map((p: any) => {
    const zoom = p.product === 'Zoom' ? input.zoomInvoiceCostsByMonth?.[monthly.month] : undefined;
    if (zoom) return { ...p, rawCost: zoom.knownCost, rawEstimatedCost: zoom.cost === null ? 0 : money(zoom.cost-zoom.knownCost), cost: zoom.knownCost, estimatedCost: zoom.cost === null ? 0 : money(zoom.cost-zoom.knownCost),
      knownCost: zoom.knownCost, sources: zoom.sources, pendingCost: !zoom.complete, costPending: !zoom.complete, hasCost: zoom.cost !== null, provisionalReference: true };
    const old = reference.find((r: any) => r.product === p.product);
    const service = (monthly.serviceDevengo?.products ?? []).find((s: any) => s.product === p.product);
    const excluded = p.product === 'Otros' ? numeric((monthly.serviceDevengo?.products ?? []).find((s: any) => s.product === 'Zoom')?.knownLegacyExcludedAnalyticIncome) : null;
    const currentIncome = raw(p, 'income');
    const income = excluded ? (old ? raw(old, 'income') : currentIncome === null ? null : currentIncome + excluded)
      : currentIncome ?? (old ? raw(old, 'income') : null) ?? numeric(service?.knownLegacyIncome) ?? numeric(p.knownIncome);
    const missingCost = raw(p, 'cost') === null || raw(p, 'cost') === 0 && (raw(p, 'estimatedCost') ?? 0) === 0
      && (p.pendingCost || p.costPending || p.hasCost === false || p.pending || p.status === 'PENDIENTE') && !noSupplierCost.has(p.product);
    const referenceCost = missingCost && old && ((raw(old, 'cost') ?? 0) !== 0 || (raw(old, 'estimatedCost') ?? 0) !== 0);
    const cost = referenceCost ? raw(old, 'cost') : raw(p, 'cost') ?? (old ? raw(old, 'cost') : null) ?? numeric(service?.knownLegacyCost) ?? numeric(p.knownCost);
    const estimated = referenceCost || raw(p, 'cost') === null && old ? raw(old, 'estimatedCost') : raw(p, 'estimatedCost');
    return { ...p, rawIncome: income, rawCost: cost, rawEstimatedCost: estimated ?? numeric(service?.knownLegacyEstimatedCost) ?? 0,
      provisionalReference: raw(p, 'income') === null || missingCost || !!excluded,
      // Preserve source provenance only when using that exact reference cost, not current OCR labels.
      ...(missingCost && old ? { sources: old.sources ?? [] } : {}) };
  });
  const zoom = input.zoomInvoiceCostsByMonth?.[monthly.month];
  if (zoom && !projected.some((p: any) => p.product === 'Zoom')) projected.push({ product: 'Zoom', rawIncome: null, rawCost: zoom.cost === null ? null : zoom.knownCost, rawEstimatedCost: zoom.cost === null ? 0 : money(zoom.cost-zoom.knownCost), knownCost: zoom.knownCost, sources: zoom.sources, pendingCost: !zoom.complete, costPending: !zoom.complete, hasCost: zoom.cost !== null });
  return projected;
}
function provisionalMetric(metric: BusinessMetric, incomeComplete: boolean, costComplete: boolean) {
  metric.incomeCoverageComplete = incomeComplete; metric.costCoverageComplete = costComplete;
  metric.provisional = !incomeComplete || !costComplete || (metric.estimatedCost ?? 0) !== 0 || metric.costStatus === 'ESTIMADO';
  if (metric.id !== 'MAYORISTA') {
    metric.costStatus = metric.cost === null ? 'PENDIENTE' : metric.provisional ? 'ESTIMADO' : 'DOCUMENTAL';
    metric.costLabel = metric.cost === null ? 'PENDIENTE · coste completo desconocido; conocido/parcial separado'
      : metric.provisional ? 'ESTIMADO/provisional · cobertura incompleta; no coste real cerrado' : 'DOCUMENTAL';
  }
  finalize(metric, metric.income !== null && metric.cost !== null, metric.provisional ? 'ESTIMADO' : 'REAL');
}
/** Public income and weights keep the full ledger. Margin is a separate signed
 * subtotal of blocks with a numeric full/estimated cost, never known fragments
 * from excluded rows. Invoke only after the monthly public partition is final. */
function consolidatePublicMargin(period: BusinessPeriod, wholesaleKnown: number, preserveMarginIds: readonly string[] = []) {
  const rows = [...period.blocks, period.unclassified], total = period.total;
  const included = rows.filter(r => r.income !== null && r.cost !== null && r.margin !== null);
  const excluded = rows.filter(r => !included.includes(r));
  for (const row of rows) {
    const participates = included.includes(row);
    if (row.id === 'INSTALACIONES_PROYECTOS' && row.notes.includes('INSTALLATION_ESTIMATE_ACTIVE')) continue;
    if (participates && preserveMarginIds.includes(row.id)) continue;
    row.marginIncome = participates ? row.income : row.income === null ? null : 0;
    row.excludedMarginIncome = participates ? 0 : row.income;
    if (!participates) row.notes.push('Excluido del margen consolidado: coste completo o ingreso pendiente. El ingreso conserva su peso; los costes conocidos/parciales permanecen sólo en esta fila.');
  }
  total.excludedMarginBlocks = rows.filter(r => (r.excludedMarginIncome ?? 0) !== 0 || excluded.includes(r)).map(r => ({ id: r.id as Classification, label: r.label, income: r.excludedMarginIncome }));
  const hasUniverse = total.income !== null;
  total.marginIncome = hasUniverse ? ledgerSum(included.map(r => r.marginIncome)) : null;
  total.excludedMarginIncome = hasUniverse ? ledgerSum(rows.map(r => r.excludedMarginIncome ?? 0)) : null;
  total.cost = hasUniverse ? ledgerSum(included.map(r => r.cost)) : null;
  total.knownCost = hasUniverse ? ledgerSum(included.map(r => r.id === 'MAYORISTA' ? wholesaleKnown : r.knownCost)) : null;
  total.estimatedCost = total.cost === null || total.knownCost === null ? null : money(total.cost - total.knownCost);
  total.margin = hasUniverse ? ledgerSum(included.map(r => r.margin)) : null;
  total.marginPct = total.margin === null || !total.marginIncome ? null : money(100 * total.margin / total.marginIncome);
  total.provisional = true; total.status = hasUniverse ? 'ESTIMADO' : 'PENDIENTE';
  total.costStatus = hasUniverse ? 'ESTIMADO' : 'PENDIENTE';
  total.costLabel = 'Subtotal de costes de bloques incluidos en margen · conocido/estimado';
  total.notes.push('Margen consolidado = suma de márgenes de bloques con coste numérico conocido/estimado. Base del porcentaje: marginIncome, NO el ingreso total. Los ingresos con coste pendiente (también abonos) y sus costes parciales quedan excluidos del margen, pero siguen en ingreso total y pesos. Bolsa de personal descontada una sola vez sobre este margen.');
  if (period.bridge) { period.bridge.marginIncome = 0; period.bridge.excludedMarginIncome = 0; }
}
function allocatePersonal(period: BusinessPeriod, monthly: any, publicLedger = false) {
  const pool = centsValue(monthly.imputaciones?.totals?.poolCents);
  const io = centsValue(monthly.imputaciones?.blockPools?.ioTelecomCents);
  const draxton = centsValue(monthly.imputaciones?.blockPools?.draxtonGroupCents);
  const rows = [...period.blocks, period.unclassified];
  if (pool !== null && io !== null && draxton !== null && io + draxton === pool) {
    rows.forEach(r => r.personal = 0);
    period.blocks.find(b => b.id === 'IO_TELECOM')!.personal = io / 100;
    period.blocks.find(b => b.id === 'DRAXTON_RECURRENTE')!.personal = draxton / 100;
    period.total.personal = pool / 100;
  } else {
    // The shared pool's scope is IO/Internet Draxton only. An unknown split does
    // not create an unknown charge to businesses explicitly outside that scope.
    rows.forEach(r => r.personal = publicLedger && !['IO_TELECOM', 'DRAXTON_RECURRENTE'].includes(r.id) ? 0 : null);
    period.total.personal = pool === null ? null : pool / 100;
    period.total.notes.push('Bolsa agregada conservada; reparto no conciliado, no se inventan horas ni una segunda bolsa.');
  }
  rows.forEach(r => { r.afterPersonal = r.status === 'OBSERVADO_NO_CONSOLIDABLE' || r.margin === null || r.personal === null ? null : money(r.margin - r.personal); });
  period.total.afterPersonal = period.total.margin === null || period.total.personal === null ? null : money(period.total.margin - period.total.personal);
  [...rows, period.total].forEach(r => {
    const basis = publicLedger ? r.marginIncome : r.income;
    r.afterPersonalMarginPct = r.afterPersonal === null || !basis ? null : money(100 * r.afterPersonal / basis);
  });
}
const centsValue = (v: unknown): number | null => /^-?\d+$/.test(String(v)) && Number.isSafeInteger(Number(v)) ? Number(v) : null;

/** Exact normalized legal names only. This alias is accredited by the reviewed
 * DRAX26/71 tuple; all other names must come from the native society census.
 * A DRAX series/project alone NEVER identifies the invoice customer. */
function installationSubgroup(sale: NativeSale, companies: BusinessBlocksInput['draxtonCompanies'], declaredAtxondo: boolean): BusinessInstallationSubgroupId {
  const nativeIdentity = sale.idCliente !== null && companies?.some(c => c.idCliente === sale.idCliente);
  const accreditedName = ['DRAXTON POWERTRAIN & CHASSIS, S.L.', ...(companies ?? []).map(c => c.name)]
    .some(name => !!norm(name) && norm(name) === norm(sale.clientName));
  // The existing versioned Atxondo declaration identifies this exact project,
  // not every other document with the same series, number fragment or amount.
  return nativeIdentity || accreditedName || declaredAtxondo || !!meetingInstallation(sale) ? 'INSTALACIONES_DRAXTON' : 'INSTALACIONES_RESTO';
}

/** Public-ledger-only projection: no new cost rule, material overlay or margin
 * universe. Nonempty INST documents still have unknown full cost in this engine.
 * Empty counterpart has zero OBSERVED income only when the parent is observed;
 * a wholly unobserved month stays null. Cost/margin inherit the parent's pending
 * gate even for an empty counterpart: otherwise alternating empty subgroups
 * would manufacture a numeric YTD cost while the parent's cost is all-null.
 * knownCost remains the separate signed documentary fragment subtotal. */
function attachInstallationSubgroups(period: BusinessPeriod, documents: BusinessDocument[]) {
  const block = period.blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!;
  const docs = documents.filter(d => d.block === block.id && d.date.slice(0, 7) === period.month);
  block.installationSubgroups = (Object.keys(BUSINESS_INSTALLATION_SUBGROUP_LABELS) as BusinessInstallationSubgroupId[]).map(id => {
    const rows = docs.filter(d => d.installationSubgroupId === id);
    if (block.notes.includes('INSTALLATION_ESTIMATE_ACTIVE')) {
      const eligible=rows.filter(d=>d.income!==null && d.cost!==null), pending=rows.filter(d=>!eligible.includes(d));
      const income=block.income===null ? null : rows.length ? ledgerSum(rows.map(d=>d.income)) : 0;
      const cost=eligible.length ? ledgerSum(eligible.map(d=>d.cost)) : rows.length ? null : income===null ? null : 0;
      const known=eligible.length ? ledgerSum(eligible.map(d=>d.knownCost)) : 0;
      const margin=eligible.length ? ledgerSum(eligible.map(d=>d.margin)) : rows.length ? null : cost===null ? null : 0;
      const marginIncome=income===null ? null : ledgerSum(eligible.map(d=>d.income)) ?? 0;
      const status:BlockStatus=cost===null ? 'PENDIENTE' : eligible.some(d=>d.costStatus==='ESTIMADO') ? 'ESTIMADO' : 'REAL';
      return {id,label:BUSINESS_INSTALLATION_SUBGROUP_LABELS[id],income,cost,knownCost:known,estimatedCost:cost===null ? null : money(cost-known),margin,
        marginPct:margin===null || !marginIncome ? null : money(100*margin/marginIncome),personal:0,afterPersonal:margin,
        weightPct:!period.total.income || income===null ? null : money(100*income/period.total.income),weightInBlockPct:!block.income || income===null ? null : money(100*income/block.income),
        marginIncome,excludedMarginIncome:income===null ? null : ledgerSum(pending.map(d=>d.income)) ?? 0,status,
        costStatus:cost===null ? 'PENDIENTE' as const : eligible.some(d=>d.costStatus==='ESTIMADO') ? 'ESTIMADO' as const : 'MANUAL' as const,
        costLabel:([...new Set(eligible.map(d=>d.costLabel))].join(' · ') || 'PENDIENTE · sin estimación elegible')+(pending.length ? ' · subtotal; ventas pendientes excluidas' : ''),
        documents:rows.map(d=>d.id),notes:['Estimación sólo sobre BASE de venta no cubierta acreditada. Coste manual reemplaza, no se añade a la estimación de su parte.',...(pending.length ? ['Hay ventas excluidas: cobertura de venta/coste pendiente; no acredita 100 %.'] : [])]};
    }
    // A null monthly parent is omitted by its existing YTD SQL-SUM. Do not add
    // one child's amount from that month back into the accumulated partition.
    const income = block.income === null ? null : rows.length ? ledgerSum(rows.map(d => d.income)) : 0;
    const cost = block.cost === null ? null : rows.length ? ledgerSum(rows.map(d => d.cost)) : income === null ? null : 0;
    const pending = income === null || cost === null;
    const marginIncome = pending ? income === null ? null : 0 : income;
    const { margin } = observedMargin(income, cost);
    return { id, label: BUSINESS_INSTALLATION_SUBGROUP_LABELS[id], income, cost,
      knownCost: ledgerSum(rows.map(d => d.knownCost)), estimatedCost: cost === null ? null : 0,
      margin, marginPct: margin === null || !marginIncome ? null : money(100 * margin / marginIncome),
      personal: 0, afterPersonal: margin,
      weightPct: !period.total.income || income === null ? null : money(100 * income / period.total.income),
      weightInBlockPct: !block.income || income === null ? null : money(100 * income / block.income),
      marginIncome, excludedMarginIncome: pending ? income : 0,
      status: pending ? 'PENDIENTE' : block.status,
      costStatus: pending ? 'PENDIENTE' : block.costStatus,
      costLabel: pending ? 'PENDIENTE · coste completo desconocido; conocido/parcial separado' : block.costLabel,
      documents: rows.map(d => d.id), notes: [
        'Partición del bloque Instalaciones y proyectos por identidad estable de sociedad o alias exacto acreditado; MAYORISTA se clasifica antes. El subgroup de detalle no se sustituye.',
        'Sin segunda bolsa de personal ni coste material añadido. knownCost conserva fragmentos firmados; no acredita coste completo ni beneficio.',
        'Ingreso/coste/margen sujetos a la cobertura y prudencia mensual del bloque, también en la contraparte sin documentos; importes de documento siguen en detalle. No se promueve un cero parcial a coste acumulado completo.',
        pending ? 'Excluido del margen: coste completo o ingreso pendiente; conserva ingreso y pesos.'
          : 'Cero observado en este subgrupo sin documentos; no acredita ausencia definitiva de negocio ni cierre del censo.',
      ] };
  });
}

/** Same SQL-SUM semantics as the existing PUBLIC_LEDGER YTD: missing months are
 * ignored, all-missing remains null. A numeric subtotal (including zero) does
 * NOT close pending months: preserve PENDIENTE status/label explicitly. Never
 * recompute margin as YTD income minus a partial cost. */
function mergeInstallationSubgroups(period: BusinessPeriod, months: BusinessPeriod[]) {
  const block = period.blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!;
  const monthlySum = (values: (number | null)[]) => values.some(v => v !== null)
    ? ledgerSum(values.filter((v): v is number => v !== null)) : null;
  block.installationSubgroups = (Object.keys(BUSINESS_INSTALLATION_SUBGROUP_LABELS) as BusinessInstallationSubgroupId[]).map(id => {
    const rows = months.map(m => m.blocks.find(b => b.id === block.id)!.installationSubgroups!.find(r => r.id === id)!);
    const fields = ['income', 'cost', 'knownCost', 'estimatedCost', 'margin', 'personal', 'afterPersonal', 'marginIncome', 'excludedMarginIncome'] as const;
    const amounts = Object.fromEntries(fields.map(field => [field, monthlySum(rows.map(r => r[field]))])) as Pick<BusinessInstallationSubgroup, typeof fields[number]>;
    const pending = rows.some(r => r.status === 'PENDIENTE');
    return { ...amounts, id, label: BUSINESS_INSTALLATION_SUBGROUP_LABELS[id],
      marginPct: amounts.margin === null || !amounts.marginIncome ? null : money(100 * amounts.margin / amounts.marginIncome),
      weightPct: !period.total.income || amounts.income === null ? null : money(100 * amounts.income / period.total.income),
      weightInBlockPct: !block.income || amounts.income === null ? null : money(100 * amounts.income / block.income),
      status: pending ? 'PENDIENTE' : rows.some(r=>r.status==='ESTIMADO') ? 'ESTIMADO' : block.status,
      costStatus: pending ? 'PENDIENTE' : rows.some(r=>r.costStatus==='ESTIMADO') ? 'ESTIMADO' : rows.some(r=>r.costStatus==='MANUAL') ? 'MANUAL' : block.costStatus,
      costLabel: rows.some(r=>r.notes.some(n=>n.startsWith('Estimación sólo sobre BASE')))
        ? ([...new Set(rows.filter(r=>r.documents.length).map(r=>r.costLabel).filter(Boolean))].join(' · ').slice(0,900) || block.costLabel)+(pending ? ' · suma mensual parcial; pendientes excluidos' : ' · suma mensual por vigencia')
        : pending ? 'PENDIENTE · suma mensual parcial; no coste completo acumulado' : block.costLabel,
      documents: rows.flatMap(r => r.documents),
      notes: [...new Set(rows.flatMap(r => r.notes)),
        'Acumulado = suma de meses firmados con semántica SQL-SUM del bloque: ignora null, todo no observado permanece null. Un subtotal numérico/0 con meses pendientes no es coste completo ni margen cerrado; marginIncome/excludedMarginIncome conservan la base mensual.'],
    };
  });
}

/** Source identity/coverage is independent of the financial labels shown by a legacy snapshot. */
function analyticalMonth(input: BusinessBlocksInput, month: string, products: any[]) {
  const lines = input.analyticalLinesByMonth?.[month];
  const declared = input.analyticalCoverageByMonth?.[month];
  if (!lines) return { evidence: input.analyticalSalesByMonth?.[month] ?? [], lines: [], verified: false };
  if (input.analyticalSalesByMonth?.[month]?.length) throw Error('BUSINESS_BLOCKS_DUPLICATE_ANALYTICAL_SOURCE');
  const ids = new Set<string>();
  for (const line of lines) {
    if (!line.lineId || ids.has(line.lineId) || !line.product || numeric(line.income) === null) throw Error('BUSINESS_BLOCKS_ANALYTICAL_LINE_INVALID');
    ids.add(line.lineId);
  }
  const identifiedLineCount = lines.filter(l => !!l.saleId).length;
  const seriesLineCount = lines.filter(l => !!l.invoiceSeries?.trim()).length;
  // A source may cover the full analytical basis or only a subset. Only the former can
  // prove disjointness. The sum is compared in cents, never by customer/amount matching.
  const amount = ledgerSum(lines.map(l => l.income));
  const basis = ledgerSum(products.map(p => raw(p, 'income')));
  const countsMatch = declared && Number.isSafeInteger(declared.lineCount) && declared.lineCount === lines.length
    && declared.identifiedLineCount === identifiedLineCount && declared.seriesLineCount === seriesLineCount;
  const verified = !!declared?.complete && !!countsMatch && amount !== null && basis !== null
    && amount === money(declared.income) && amount === basis;
  return { lines, verified, evidence: lines.filter((l): l is BusinessAnalyticalLine & { saleId: string } => !!l.saleId) };
}

export function buildBusinessBlocks(input: BusinessBlocksInput): BusinessBlocks {
  const { report } = input; const period = String(report?.period ?? '');
  if (!monthPattern.test(period) || report?.mode === 'contratado') throw Error('BUSINESS_BLOCKS_REPORT_INVALID');
  const purchases = new Map(input.purchases.map(p => [p.id, p]));
  const graph = validateBusinessLinks(input.links, input.purchases);
  const invalidSales = new Set(graph.invalid.map(l => l.issuedId));
  const projects = (report.references ?? []).filter((r: any) => r.key === 'draxton:billing:20261202:noviembre' && r.enabled === true && r.schema === 'draxton-billing-supplement-20261202-v1').flatMap((r: any) => r.projects ?? []);
  const overrides = new Map<string, MayoristaOverride>();
  for (const override of input.overrides ?? []) {
    if (overrides.has(override.saleId)) throw Error('BUSINESS_BLOCKS_DUPLICATE_OVERRIDE');
    overrides.set(override.saleId, override);
  }
  const documents: BusinessDocument[] = []; const identities = new Set<string>();
  const canonical = new Map<string, NativeSale>();
  for (const sale of input.sales) {
    if (identities.has(sale.id)) throw Error('BUSINESS_BLOCKS_DUPLICATE_SALE_ID'); identities.add(sale.id);
    const key = sale.issuedId ? `issued:${sale.issuedId}` : sale.id, prior = canonical.get(key);
    if (!prior) { canonical.set(key, sale); continue; }
    if (prior.nativeId !== null && sale.nativeId !== null || prior.nativeId === null && sale.nativeId === null) throw Error('BUSINESS_BLOCKS_DUPLICATE_ISSUED_ID');
    const native = prior.nativeId !== null ? prior : sale, mirror = prior.nativeId === null ? prior : sale;
    const conflict = native.number !== mirror.number || native.date !== mirror.date || cents(native.base) !== cents(mirror.base)
      || !!native.series && !!mirror.series && native.series !== mirror.series
      || native.total !== null && mirror.total !== null && cents(native.total) !== cents(mirror.total);
    canonical.set(key, { ...native, identityConflict: native.identityConflict || mirror.identityConflict || conflict });
  }
  const pr18 = input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL' ? pr18InvoiceDecisions([...canonical.values()]) : new Map<string, Pr18InvoiceDecision>();
  for (const sale of canonical.values()) {
    if (['ANULADA', 'BORRADOR'].includes(sale.state ?? '')) continue;
    const invoicePolicy = pr18.get(sale.id);
    if (invoicePolicy) {
      const excluded = invoicePolicy.role === 'EXCLUDED_NOT_IN_ISP';
      documents.push({ id: sale.id, number: sale.number, date: sale.date, clientName: sale.clientName, block: 'DRAXTON_RECURRENTE',
        subgroup: excluded ? 'Excluido de ingreso · no existe en ISP' : 'Draxton telecom · recurrente + puntual',
        income: invoicePolicy.includedIncome, cost: null, knownCost: 0, margin: null, status: 'PENDIENTE',
        idCliente: sale.idCliente, total: euros(cents(sale.total)), invoicePolicy,
        incomeComponents: excluded ? [] : [
          { subgroup: 'Draxton telecom recurrente', income: invoicePolicy.recurringIncome, recurring: true, contractCode: '5757' },
          { subgroup: 'Draxton telecom puntual', income: invoicePolicy.oneOffIncome, recurring: false, contractCode: '5757' },
        ],
        sourceHref: `/admin/finanzas/analitica-costes?facturaIspId=${sale.nativeId}`,
        notes: [`${PR18_INVOICE_POLICY}: ${invoicePolicy.reason}`, excluded
          ? `Ingreso excluido ${invoicePolicy.excludedIncome.toFixed(2)} €; BASE y total de fuente conservados en invoicePolicy/source. No se borra la cabecera ni se suma su espejo.`
          : 'Una cabecera ISP 52325: 3027.07 € telecom recurrente contrato 5757 + 137.00 € telecom puntual. No Instalaciones, no segundo ingreso ni cuota recurrente de 3164.07 €. Coste completo desconocido; no se inventa coste del alta.',
          ...(sale.identityConflict ? ['Conflicto de identidad fuente conservado; excluir ingreso inexistente no levanta su cuarentena.'] : [])],
        purchaseDocuments: [], costStatus: 'PENDIENTE', costLabel: 'PENDIENTE · política de ingreso no acredita coste',
      });
      continue;
    }
    const links = graph.valid.filter(l => l.issuedId === sale.issuedId);
    const override = overrides.get(sale.id), mode = override?.mode ?? 'AUTO';
    const selectedWholesale = mode === 'ON' || mode !== 'OFF' && isWholesalerClient(sale.idCliente);
    // Only preserve the previous observed universe; a supplier link never activates MAYORISTA now.
    const legacyWholesaleScope = links.some(l => isWholesalePurchaseSupplier(purchases.get(l.purchaseId)!.provider));
    const declaredAtxondo = projects.some((p: any) => p.invoiceNumber === sale.number && p.date === sale.date && cents(p.base) === cents(sale.base));
    const reviewedInstallation = meetingInstallation(sale);
    const publicOneOff = reviewedInstallation ?? (input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL' ? sale.oneOffEvidence : undefined);
    const project = sale.projectEvidence || !!sale.projectId || declaredAtxondo || !!publicOneOff;
    const inst = /^INST(?:\d{2})?$/.test(sale.series) || /^INST\d{2}\//.test(sale.number);
    if (!selectedWholesale && mode !== 'OFF' && !inst && !project && !legacyWholesaleScope && !sale.hasSupplierReference
      && !invalidSales.has(sale.issuedId ?? '') && !sale.identityConflict) continue;
    let block: Classification = selectedWholesale ? 'MAYORISTA' : project || inst ? 'INSTALACIONES_PROYECTOS' : 'SIN_CLASIFICAR';
    const notes = [input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL'
      ? 'Libro nativo por fecha de factura: universo único de ingreso provisional; LISTADO299/devengo es referencia no aditiva.'
      : 'Libro nativo por fecha de factura; no sumado a LISTADO299 sin prueba de no solapamiento.'];
    if (sale.identityConflict) {
      block = 'SIN_CLASIFICAR'; notes.push('Cuarentena: conflicto real de identidad de la factura; ningún override lo levanta.');
    } else if (!selectedWholesale && mode !== 'OFF' && (invalidSales.has(sale.issuedId ?? '') || sale.projectMixed || sale.hasSupplierReference && !project)) {
      block = 'SIN_CLASIFICAR'; notes.push('Clasificación pendiente de evidencia nativa del resto; no se fuerza IO telecom ni se deduce MAYORISTA por proveedor.');
    }
    if (inst && block === 'INSTALACIONES_PROYECTOS' && !project) notes.push('Resto INST en instalaciones como ámbito observado; coste completo y periodo de servicio/hito pendientes.');
    if (block === 'MAYORISTA') notes.push(mode === 'ON' ? 'MAYORISTA por override ON explícito; cualquier serie, sin obligación de compra vinculada.'
      : 'MAYORISTA por idCliente exacto: 1969 V-Valley, 1851 Arrow, 1967 IPS Norte; cualquier serie, sin obligación de compra vinculada.');
    if (mode === 'OFF') notes.push('Override OFF: se excluye MAYORISTA; se conserva INST/proyecto o Sin clasificar según evidencia.');
    if (override?.manualCost && !manualInvoiceMatches(override, sale)) notes.push('Coste manual pendiente de reconfirmar: ha cambiado la factura de origen.');
    if (invalidSales.has(sale.issuedId ?? '')) notes.push('Relación de compra inválida: no se utiliza como coste documental; no anula el selector de cliente ni un override explícito.');
    if (publicOneOff) notes.push(publicOneOff.note);
    if (declaredAtxondo) notes.push('DRAX26/96 · Proyectos Draxton Atxondo: declaración versionada; ya fuera de recurrentes. No se añade DRAX26/70 ni ofertas/OCR como coste.');
    if (sale.projectId && !declaredAtxondo) notes.push('Documento con vínculo nativo a proyecto: sólo ledger observado, sin consolidar ni inferir nuevos hitos o duplicar el ingreso del proyecto almacenado. DRAX26/70, si aparece, no se añade al segundo50 declarado de DRAX26/96.');
    const fragments = ledgerSum(links.filter(l => isValidatedBusinessPurchase(purchases.get(l.purchaseId)!)).map(l => graph.costs.get(l.id) ?? null));
    const chosen = block === 'MAYORISTA' ? wholesaleCost(sale, override, links, invalidSales.has(sale.issuedId ?? ''), purchases, graph.costs) : null;
    const subgroupId = block === 'INSTALACIONES_PROYECTOS' ? installationSubgroup(sale,input.draxtonCompanies,declaredAtxondo) : null;
    const rule = input.installationRulesByMonth?.[sale.date.slice(0,7)];
    const marginPct = reviewedInstallation ? 8 : subgroupId && rule ? rule.installationMargins[subgroupId] : null;
    const manual = input.installationManualBySale?.[sale.id];
    const saleCents=cents(sale.base);
    const estimate = input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL' && subgroupId && (rule || reviewedInstallation)
      ? installationEstimateCost({baseCents:saleCents===null ? null : Number(saleCents),marginPct,
        manualCostCents:manual?.costCents,manualAllocationCount:manual?.count,coverage:manual?.coverage,
        blocked:!!manual && !manual.valid || links.length>0 && !manual?.nativeLinksCovered || invalidSales.has(sale.issuedId ?? '') }) : null;
    const income = euros(cents(sale.base)), cost = estimate ? estimate.costCents===null ? null : euros(BigInt(estimate.costCents)) : chosen?.cost ?? null;
    const knownCost = estimate ? cost === null ? manual?.valid && !links.length ? manual.costCents/100 : fragments ?? 0 : estimate.manualCostCents/100 : chosen?.costStatus === 'MANUAL' || chosen?.costStatus === 'DOCUMENTAL' ? cost! : fragments ?? 0;
    if (estimate) notes.push(estimate.label,'La BASE cubierta de venta sustituye estimación; el coste de compra no determina cobertura. Material completo no equivale a coste completo del trabajo.');
    if (chosen) notes.push('Ingreso y margen sobre base imponible sin IVA; total con IVA sólo diagnóstico. Coste único: manual confirmado > documental completo validado > estimación 92 % de base (margen 8 %), redondeo HALF_UP firmado por factura. Los fragmentos no se suman a la estimación. Margen antes de personal; conciliación global pendiente.');
    else notes.push('Coste completo y periodo de servicio/hito pendientes; margen definitivo desconocido.');
    documents.push({ id: sale.id, number: sale.number, date: sale.date, clientName: sale.clientName, block,
      subgroup: publicOneOff?.subgroup ?? (declaredAtxondo ? 'Proyectos Draxton Atxondo' : project ? 'Proyectos' : null),
      ...(input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL' && block === 'INSTALACIONES_PROYECTOS'
        ? { installationSubgroupId: installationSubgroup(sale, input.draxtonCompanies, declaredAtxondo) } : {}),
      idCliente: sale.idCliente, total: euros(cents(sale.total)), income, cost, knownCost,
      ...observedMargin(income, cost), status: input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL' ? cost === null ? 'PENDIENTE' : estimate?.costStatus==='MANUAL' ? 'REAL' : 'ESTIMADO' : 'OBSERVADO_NO_CONSOLIDABLE',
      ...(chosen ? { costStatus: chosen.costStatus, costLabel: costLabels[chosen.costStatus] } : {}),
      ...(estimate ? { costStatus: estimate.costStatus, costLabel: estimate.label } : {}),
      overrideMode: mode, overrideVersion: override?.version ?? null, overrideHash: override?.hash ?? null,
      sourceHref: sale.nativeId !== null ? `/admin/finanzas/analitica-costes?facturaIspId=${sale.nativeId}` : `/admin/finanzas/analitica-costes?ventaId=${encodeURIComponent(sale.issuedId ?? sale.id)}`,
      notes,
      purchaseDocuments: links.map(l => { const p = purchases.get(l.purchaseId)!; return { id: p.id, number: p.number ?? null, sourceHref: `/admin/finanzas/facturas/${encodeURIComponent(p.id)}`, status: p.state }; }),
    });
  }
  documents.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const months: BusinessPeriod[] = (report.monthly ?? []).filter((m: any) => monthPattern.test(m.month) && m.month.slice(0, 4) === period.slice(0, 4)).slice().sort((a: any, b: any) => a.month.localeCompare(b.month)).map((monthly: any) => {
    const blocks = (Object.keys(BUSINESS_BLOCK_LABELS) as BusinessBlockId[]).map(id => empty(id, BUSINESS_BLOCK_LABELS[id]));
    const by = (id: BusinessBlockId) => blocks.find(b => b.id === id)!;
    const unclassified = empty('SIN_CLASIFICAR', 'Sin clasificar · residual visible');
    const total = empty('TOTAL', 'Total económico · ESTIMADO/provisional');
    const products = provisionalProducts(monthly, input), ioProducts = products.filter((p: any) => !['Servicios IT', 'Draxton telecomunicaciones'].includes(p.product));
    const io = by('IO_TELECOM'), draxton = by('DRAXTON_RECURRENTE'), it = by('IT_EXTERNO'), inst = by('INSTALACIONES_PROYECTOS');
    const docs = documents.filter(d => d.date.slice(0, 7) === monthly.month);
    const oneOff = partial(ioProducts.map((p: any) => numeric(p.incomeOneOff) ?? 0));
    const incomeComplete = (monthly.products ?? []).every((p: any) => raw(p, 'income') !== null && !p.incomePending);
    const originalProvisionalBase = partial(products.map((p: any) => raw(p, 'income')));
    const analytical = analyticalMonth(input, monthly.month, products);
    const evidence: NonNullable<BusinessBlocksInput['analyticalSalesByMonth']>[string] = [...analytical.evidence];
    for (const entry of evidence) if (!entry.saleId || !entry.product || numeric(entry.income) === null) throw Error('BUSINESS_BLOCKS_ANALYTICAL_LINE_INVALID');
    const bookCoverage = input.bookCoverageByMonth?.[monthly.month];
    const monthSales = [...canonical.values()].filter(s => s.date.slice(0, 7) === monthly.month && !['ANULADA', 'BORRADOR'].includes(s.state ?? ''));
    const bookComplete = bookCoverage?.complete === true && Number.isSafeInteger(bookCoverage.count) && bookCoverage.count === monthSales.length;
    // Production gives these invoice-date series one canonical product representation.
    // Replace a product total, never append it to a product which already contains the series.
    let seriesReplacementIncome = 0;
    for (const [product, accepts] of [
      ['Comisiones Aire', (s: NativeSale) => /^AF\//i.test(s.series)],
      ['Comisiones Xfera', (s: NativeSale) => /^F26/i.test(s.series)],
      ['Hotspot', (s: NativeSale) => s.series === 'HTSP'],
    ] as [string, (s: NativeSale) => boolean][]) {
      const series = monthSales.filter(s => accepts(s) && !s.identityConflict);
      const amount = series.length ? ledgerSum(series.map(s => euros(cents(s.base)))) : null;
      if (amount === null) continue;
      const current = ioProducts.find((p: any) => p.product === product);
      seriesReplacementIncome += amount - (current ? raw(current, 'income') ?? 0 : 0);
      if (current) Object.assign(current, { rawIncome: amount, provisionalReference: true });
      else ioProducts.push({ product, rawIncome: amount, rawCost: 0, rawEstimatedCost: 0, costKnown: true, provisionalReference: true });
      // This replacement itself establishes exact document identity for the series.
      // Replace earlier evidence of that product rather than adding a second copy of it.
      for (let i = evidence.length - 1; i >= 0; i--) if (evidence[i].product === product) evidence.splice(i, 1);
      evidence.push(...series.filter(s => docs.some(d => d.id === s.id)).map(s => ({ saleId: s.id, product, income: euros(cents(s.base))!, oneOff: false })));
    }
    const ioBeforeLedger = money(partial(ioProducts.map((p: any) => raw(p, 'income'))) - oneOff);
    io.income = ioBeforeLedger;
    const costs = provisionalCost(ioProducts, purchases); io.knownCost = costs.known; io.estimatedCost = costs.estimated; io.cost = costs.cost;
    io.notes.push('ESTIMADO/provisional: base analítica suministrada y referencia STAGING del mismo mes, no lectura de Production. Coste raw + estimado; fragmentos sin validación pasan a estimación, nunca a coste real. Puntual separado; F26/AF/HTSP sustituyen su producto una vez.');
    const representedInFull = (d: BusinessDocument) => evidence.some(e => e.saleId === d.id)
      && ledgerSum(evidence.filter(e => e.saleId === d.id).map(e => e.income)) === d.income;
    const seriesOf = (d: BusinessDocument) => [...canonical.values()].find(s => s.id === d.id)?.series;
    const disjoint = (d: BusinessDocument) => {
      if (!analytical.verified || input.analyticalCoverageByMonth?.[monthly.month]?.periodBasis !== 'INVOICE_DATE'
        || d.block === 'SIN_CLASIFICAR' || evidence.some(e => e.saleId === d.id)) return false;
      if (analytical.lines.every(l => !!l.saleId)) return true;
      const series = seriesOf(d);
      return !!series && analytical.lines.every(l => !!l.invoiceSeries?.trim()) && analytical.lines.every(l => seriesFamily(l.invoiceSeries!) !== seriesFamily(series));
    };
    // Remove ONLY a documentary portion already present in these products, once per purchase.
    // The ledger's complete/estimated cost then replaces it; no fragment + 92% double cost.
    const canonicalPurchaseIds = new Set<string>(ioProducts.flatMap((p: any) => (p.sources ?? []).filter((s: any) => s.status === 'REAL' && s.sourceId).map((s: any) => String(s.sourceId))));
    for (const purchaseId of canonicalPurchaseIds) {
        const portion = partial(graph.valid.filter(l => l.purchaseId === purchaseId && docs.some(d => (representedInFull(d) || input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL') && d.purchaseDocuments.some(v => v.id === purchaseId) && input.sales.some(s => s.id === d.id && s.issuedId === l.issuedId))).map(l => graph.costs.get(l.id) ?? null));
        const canonicalAmount = partial(ioProducts.flatMap((p: any) => (p.sources ?? []).filter((s: any) => s.status === 'REAL' && String(s.sourceId) === purchaseId).map((s: any) => numeric(s.amount))));
        const safePortion = canonicalAmount >= 0 && portion >= 0 && portion <= canonicalAmount || canonicalAmount < 0 && portion < 0 && portion >= canonicalAmount;
        if (!safePortion || portion === 0) continue;
        if (io.cost !== null) io.cost = money(io.cost - portion);
        if (isValidatedBusinessPurchase(purchases.get(purchaseId) ?? {} as NativePurchase)) io.knownCost = money((io.knownCost ?? 0) - portion);
        else if (io.estimatedCost !== null) io.estimatedCost = money(io.estimatedCost - portion);
        io.notes.push('Compra nativa presente en producto y ledger: porción acreditada retirada de IO antes del coste único del documento.');
    }
    const itProducts = products.filter((p: any) => p.product === 'Servicios IT');
    const rows = (input.contractsByMonth[monthly.month] ?? []).filter(c => c.product === 'Servicios IT');
    const draxtonRows = rows.filter(c => isPr18DraxtonITContract(c) || c.ggccId && input.draxtonIds.includes(String(c.ggccId)));
    // Identity comes from the same-month contract census, not fuzzy customer-name matching.
    const outside = rows.filter(c => !isPr18DraxtonITContract(c) && !draxtonRows.includes(c) && (String(c.contractCode) === '2585' || c.businessIdentity === 'IT_EXTERNO'));
    const dIncome = sum(draxtonRows.map(c => raw(c, 'income'))), oIncome = sum(outside.map(c => raw(c, 'income')));
    const allIT = partial(itProducts.map((p: any) => raw(p, 'income')));
    const claimed = dIncome === null || oIncome === null ? null : money(dIncome + oIncome);
    const rowsIncome = sum(rows.map(c => raw(c, 'income')));
    const uniqueContracts = new Set(rows.map(c => String(c.contractCode))).size === rows.length;
    const validPartition = uniqueContracts && allIT !== null && claimed !== null && (rowsIncome === allIT || (allIT >= 0 ? claimed >= 0 && claimed <= allIT + 0.005 : claimed === allIT));
    const internet = partial(products.filter((p: any) => p.product === 'Draxton telecomunicaciones').map((p: any) => raw(p, 'income')));
    draxton.income = validPartition && internet !== null && dIncome !== null ? money(internet + dIncome) : internet;
    it.income = validPartition && outside.length > 0 ? oIncome : null;
    unclassified.income = money(allIT - (validPartition ? claimed! : 0));
    if (unclassified.income !== 0) unclassified.notes.push('Residuo Servicios IT sin identidad reconciliada; no se atribuye a Draxton.');
    const itCost = provisionalCost(outside, purchases); it.cost = outside.length ? itCost.cost : null;
    it.knownCost = itCost.known; it.estimatedCost = itCost.estimated;
    it.notes.push('IT fuera de Draxton separado del antiguo IO de Production. Coste completo y horas pendientes donde no existe evidencia; sin segunda bolsa de personal.');
    const dMetric = input.draxtonMetricsByMonth?.[monthly.month];
    const dMonthlyCost = input.draxtonMonthlyCostsByMonth?.[monthly.month];
    const internetCost = provisionalCost(products.filter((p: any) => p.product === 'Draxton telecomunicaciones'), purchases);
    if (dMonthlyCost && dMonthlyCost.includesSharedPersonalPool === false && dMonthlyCost.includesCommercialCommission === true && numeric(dMonthlyCost.cost) !== null
      && (dMonthlyCost.cost !== 0 || dMonthlyCost.complete)
      && (dMonthlyCost.includesInternetDraxton || internetCost.cost !== null)) {
      draxton.cost = money(dMonthlyCost.cost! + (dMonthlyCost.includesInternetDraxton ? 0 : internetCost.cost!));
      draxton.knownCost = numeric(dMonthlyCost.knownCost) ?? 0;
      if (!dMonthlyCost.includesInternetDraxton) draxton.knownCost = money(draxton.knownCost + internetCost.known);
      draxton.estimatedCost = money(draxton.cost - draxton.knownCost);
      draxton.notes.push('Coste agregado del módulo mensual de Contratos: conserva costes directos ya agregados de personal, proveedores y guardias; no incluye la bolsa compartida. Sin filas/costes individuales. Internet Draxton y comisión comercial incluidos exactamente una vez.');
    } else if (dMetric && numeric(dMetric.income) === draxton.income && (numeric(dMetric.cost) ?? numeric(dMetric.knownCost)) !== null && (numeric(dMetric.cost) ?? numeric(dMetric.knownCost))! !== 0) {
      draxton.knownCost = internetCost.known;
      draxton.cost = numeric(dMetric.cost) ?? numeric(dMetric.knownCost);
      draxton.estimatedCost = money(draxton.cost! - internetCost.known);
    } else {
      const supplier = input.draxtonSupplierCostsByMonth?.[monthly.month];
      draxton.cost = supplier && (supplier.amount !== null || supplier.knownAmount !== 0) && internetCost.cost !== null ? money(internetCost.cost + (supplier.amount ?? supplier.knownAmount)) : null;
      draxton.knownCost = internetCost.known;
      draxton.estimatedCost = draxton.cost === null ? null : money(draxton.cost - internetCost.known);
      draxton.notes.push('Sin agregado externo completo del mismo mes: referencia parcial de proveedores GGCC vigentes, no coste cero ni reconstrucción de personal.');
    }
    draxton.notes.push('ESTIMADO/provisional: contratos GGCC del mes + Internet Draxton una vez. El agregado externo sustituye todo coste IT legado; comisión contractual incluida una vez, no se añade otra vez.');
    inst.analyticalIncome = oneOff;
    for (const id of ['INSTALACIONES_PROYECTOS', 'MAYORISTA'] as BusinessBlockId[]) {
      const b = by(id), ds = docs.filter(d => d.block === id);
      b.observedIncome = ds.length ? ledgerSum(ds.map(d => d.income)) : bookComplete ? 0 : null; b.income = b.observedIncome;
      b.knownCost = partial(ds.map(d => d.knownCost)); b.documents = ds.map(d => d.id);
      b.notes.push('ESTIMADO/provisional: partición por identidad de factura; reemplazo de representación analítica, no segunda suma del ledger. Cobertura del libro limitada; conciliación fiscal pendiente.');
      if (!ds.length) b.notes.push(bookComplete ? 'Sin documentos en el censo mensual confirmado completo: cero observado, no extrapolado a otro periodo.'
        : 'Sin documentos observados y censo no confirmado completo: importe pendiente, no ausencia de negocio ni cero económico real.');
      if (id === 'MAYORISTA') {
        applyWholesaleMetricCost(b, ds);
        b.notes.push('Selector Facturación: idCliente 1969 V-Valley / 1851 Arrow / 1967 IPS Norte, cualquier serie; ON/OFF explícitos prevalecen sobre AUTO. Compra no obligatoria. Coste único por factura, margen antes de personal sobre base observada sin IVA; el total con IVA es sólo diagnóstico.');
      } else {
        const matchedOneOff = partial(evidence.filter(e => e.oneOff && ds.some(d => d.id === e.saleId)).map(e => e.income));
        b.income = ds.length || oneOff !== 0 ? money((b.income ?? 0) + oneOff - matchedOneOff) : bookComplete ? 0 : null;
        if (oneOff !== matchedOneOff && ds.length) {
          b.income = b.observedIncome;
          b.notes.push(`Puntual canónico ${oneOff} € y libro INST con intersección pendiente: se conserva la base canónica en total, sin presumir sustitución ni sumar ambos.`);
        }
        b.cost = null; b.estimatedCost = null;
        b.notes.push('Material/coste completo PENDIENTE: conocido/parcial no acredita coste real cero. Piloto 15 independiente; no se añade encima de compras nativas.');
      }
      const confirmedEmpty = !ds.length && bookComplete && (id === 'MAYORISTA' || oneOff === 0);
      if (confirmedEmpty) { b.cost = 0; b.knownCost = 0; b.estimatedCost = 0; b.costStatus = 'DOCUMENTAL'; b.costLabel = 'Sin documentos · censo completo'; }
      provisionalMetric(b, bookComplete, confirmedEmpty || id === 'MAYORISTA' && ds.length > 0 && ds.every(d => d.cost !== null));
    }
    const pendingDocs = docs.filter(d => d.block === 'SIN_CLASIFICAR');
    unclassified.observedIncome = sum(pendingDocs.map(d => d.income)); unclassified.documents = pendingDocs.map(d => d.id);
    unclassified.knownCost = partial(pendingDocs.map(d => d.knownCost));
    let matchedLedgerIncome = 0, unresolvedLedgerIncome = 0, unresolvedSubsetCost = 0, additionalLedgerIncome = 0, unresolvedDocumentCount = 0;
    const overlapReserveIncome = 0;
    const matchedInstOneOff = partial(evidence.filter(e => e.oneOff && docs.some(d => d.id === e.saleId && d.block === 'INSTALACIONES_PROYECTOS')).map(e => e.income));
    const unrepresentedOneOffIncome = docs.some(d => d.block === 'INSTALACIONES_PROYECTOS') ? money(oneOff - matchedInstOneOff) : 0;
    for (const d of docs) {
      const hits = evidence.filter(e => e.saleId === d.id);
      const exact = ledgerSum(hits.map(e => e.income));
      if (hits.length && (d.income === null || exact === null || Math.sign(exact) !== Math.sign(d.income) && exact !== 0
        || Math.abs(exact) > Math.abs(d.income))) throw Error('BUSINESS_BLOCKS_ANALYTICAL_INTERSECTION_INVALID');
      // oneOff has already been removed from IO and replaced by the INST ledger.
      const ioHits = hits.filter(e => !e.oneOff && !['Servicios IT', 'Draxton telecomunicaciones'].includes(e.product));
      if (hits.length) {
        const removed = partial(ioHits.map(e => e.income)); io.income = money(io.income! - removed); matchedLedgerIncome += partial(hits.map(e => e.income));
        const internetHits = partial(hits.filter(e => e.product === 'Draxton telecomunicaciones').map(e => e.income));
        draxton.income = money((draxton.income ?? 0) - internetHits);
        const itHits = partial(hits.filter(e => e.product === 'Servicios IT').map(e => e.income));
        if (itHits !== 0) {
          const codes = new Set(hits.filter(e => e.product === 'Servicios IT').map(e => e.contractCode).filter(Boolean));
          const contract = codes.size === 1 ? rows.find(c => codes.has(String(c.contractCode))) : null;
          if (contract && draxtonRows.includes(contract)) draxton.income = money((draxton.income ?? 0) - itHits);
          else if (contract && outside.includes(contract)) it.income = it.income === null ? null : money(it.income - itHits);
          else {
            // Exact sale/month evidence can reclassify only the still-unattributed IT residual.
            // Do not subtract a contract already allocated to another business by guessing its identity.
            const residual = unclassified.income ?? 0;
            if (Math.sign(residual) === Math.sign(itHits) && Math.abs(itHits) <= Math.abs(residual)) unclassified.income = money(residual - itHits);
            else throw Error('BUSINESS_BLOCKS_IT_INTERSECTION_UNRESOLVED');
          }
        }
      }
      // Missing FK proves neither inclusion, disjointness nor a service period. Preserve
      // the known telecom basis. Even an Atxondo invoice-date header is not a new milestone.
      const represented = partial(hits.map(e => e.income));
      const unresolved = d.income === null ? null : money(d.income - represented);
      if (unresolved !== null && unresolved !== 0) {
        if (disjoint(d)) { additionalLedgerIncome = money(additionalLedgerIncome + unresolved); continue; }
        unresolvedDocumentCount++;
        unresolvedLedgerIncome = money(unresolvedLedgerIncome + unresolved);
        // A partial income link cannot certify which complete invoice cost is additional.
        unresolvedSubsetCost = money(unresolvedSubsetCost + (d.cost ?? d.knownCost));
        const block = d.block === 'SIN_CLASIFICAR' ? unclassified : by(d.block);
        block.notes.push('Subconjunto del libro sin intersección ni periodo acreditados: visible, pero no ingreso adicional demostrado. No se descuenta de IO; el total conserva base analítica y muestra ajuste explícito de subconjunto pendiente.');
      }
    }
    if (pendingDocs.length) unclassified.income = money(unclassified.income! + partial(pendingDocs.map(d => d.income)));
    const productionIoIncludingIT = money(ioBeforeLedger + (it.income ?? 0) + (unclassified.income ?? 0) - partial(pendingDocs.map(d => d.income)));
    io.analyticalIncome = io.income; draxton.analyticalIncome = draxton.income; it.analyticalIncome = it.income; unclassified.analyticalIncome = unclassified.income;
    provisionalMetric(io, incomeComplete, costs.complete);
    provisionalMetric(draxton, validPartition && incomeComplete, !!dMonthlyCost?.complete && draxton.cost !== null);
    provisionalMetric(it, validPartition, itCost.complete && outside.length > 0);
    if (unclassified.income === 0 && !pendingDocs.length) { unclassified.cost = 0; unclassified.estimatedCost = 0; provisionalMetric(unclassified, true, true); }
    else provisionalMetric(unclassified, false, false);
    const baseIncome = sum((monthly.products ?? []).map((p: any) => raw(p, 'income')));
    const knownBaseIncome = partial((monthly.products ?? []).map((p: any) => raw(p, 'income') ?? numeric(p.knownIncome)));
    const incomeIncompleteCount = (monthly.products ?? []).filter((p: any) => raw(p, 'income') === null).length;
    const provisionalBaseIncome = money(originalProvisionalBase + seriesReplacementIncome);
    // Null blocks do NOT poison every global cell: total is the known/provisional basis,
    // and its margin is explicitly an incomplete upper limit where material is pending.
    const all = [...blocks, unclassified];
    const displayedBlocksIncome = partial(all.map(b => b.income));
    total.income = money(displayedBlocksIncome - unresolvedLedgerIncome + unrepresentedOneOffIncome);
    const costBasis = all.map(b => b.cost ?? (b.knownCost !== 0 ? b.knownCost : null));
    const wholesaleKnown = partial(docs.filter(d => d.block === 'MAYORISTA' && ['MANUAL', 'DOCUMENTAL'].includes(d.costStatus ?? '')).map(d => d.cost));
    total.knownCost = partial(all.filter(b => b.id !== 'MAYORISTA').map(b => b.knownCost)) + wholesaleKnown;
    total.knownCost = money(total.knownCost); total.estimatedCost = partial(all.map(b => b.estimatedCost));
    const availableBaseCost = money(partial(costBasis) - unresolvedSubsetCost);
    // A cost that exists ONLY in the unresolved subset does not establish even a zero base cost.
    total.cost = availableBaseCost !== 0 || all.every(b => b.cost !== null) ? availableBaseCost : null;
    // Keep cost components on the same prudent analytical basis as total.cost.
    const unresolvedKnownCost = partial(docs.filter(d => !representedInFull(d) && !disjoint(d) && d.income !== 0).map(d => ['MANUAL', 'DOCUMENTAL'].includes(d.costStatus ?? '') || d.block !== 'MAYORISTA' ? d.cost ?? d.knownCost : 0));
    total.knownCost = money(total.knownCost - unresolvedKnownCost);
    total.estimatedCost = total.cost === null ? null : money(total.cost - total.knownCost);
    provisionalMetric(total, all.every(b => b.incomeCoverageComplete === true), all.every(b => b.costCoverageComplete === true));
    const bridge = empty('PUENTE_CONCILIACION', 'Puente de conciliación provisional · no negocio');
    bridge.income = money(-unresolvedLedgerIncome + unrepresentedOneOffIncome);
    bridge.cost = money(-unresolvedSubsetCost); bridge.knownCost = money(-unresolvedKnownCost);
    bridge.estimatedCost = money(bridge.cost - bridge.knownCost); bridge.personal = 0;
    provisionalMetric(bridge, unresolvedDocumentCount === 0, unresolvedDocumentCount === 0);
    bridge.provisional = true; bridge.status = 'ESTIMADO'; bridge.marginPct = null;
    bridge.notes.push('Fila técnica firmada, NO un sexto negocio ni reserva de IO. Cinco bloques + residual + este puente = subtotal provisional. Elimina sólo la segunda representación no demostrada del libro y conserva el puntual analítico no representado. No afirma inclusión ni separación real.');
    bridge.notes.push('Coste firmado del puente: ajuste de representación, no gasto negativo nuevo. Costes null de INST/IT siguen desconocidos; sumar costes disponibles no cierra la cobertura. Personal cero: la bolsa se descuenta una sola vez en IO/Draxton.');
    total.notes.push('ESTIMADO/provisional · subtotal conocido/estimado: cinco bloques + residual + puente técnico firmado. IO permanece intacto sin intersección acreditada. MAYORISTA aparece una vez con su coste único; la intersección no demostrada se identifica en el puente, no se oculta ni se afirma ingreso adicional. Material, Ubunet/Microsoft y Binefar desconocidos no son cero. Margen sobre costes disponibles: límite superior incompleto cuando faltan costes, no beneficio definitivo ni margen cerrado.');
    const partition = money(ioBeforeLedger + (draxton.analyticalIncome ?? 0) + (it.analyticalIncome ?? 0) + oneOff + (unclassified.analyticalIncome ?? 0) - partial(pendingDocs.map(d => d.income)));
    const result: BusinessPeriod = { month: monthly.month, blocks, unclassified, bridge, total, reconciliation: {
      baseIncome, knownBaseIncome, incomeIncompleteCount, analyticalPartitionIncome: partition, analyticalDifference: money(provisionalBaseIncome - partition),
      provisionalBaseIncome, provisionalPartitionIncome: total.income, productionIoIncludingIT, seriesReplacementIncome: money(seriesReplacementIncome),
      matchedLedgerIncome: money(matchedLedgerIncome), unresolvedLedgerIncome: money(unresolvedLedgerIncome), overlapReserveIncome: money(overlapReserveIncome),
      unresolvedSubsetIncome: money(unresolvedLedgerIncome), unresolvedSubsetCost: money(unresolvedSubsetCost), unrepresentedOneOffIncome,
      bridgeIncome: bridge.income, additiveIncomeDifference: money(total.income! - displayedBlocksIncome - bridge.income),
      additionalLedgerIncome, unresolvedDocumentCount,
      analyticalCoverage: { lineCount: analytical.lines.length, identifiedLineCount: analytical.lines.filter(l => !!l.saleId).length,
        seriesLineCount: analytical.lines.filter(l => !!l.invoiceSeries?.trim()).length, verified: analytical.verified },
      displayedBlocksIncome, totalBasis: 'KNOWN_ANALYTICAL_WITH_UNRESOLVED_SUBSET',
      observedLedgerIncome: partial(docs.map(d => d.income)), excludedLedgerIncome: partial(docs.map(d => d.income)), fiscalReconciled: false, overlap: 'UNKNOWN',
    } };
    if (input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL') {
      // Alternative universe, not a claim that two sources are disjoint. Every
      // canonical header contributes ONCE; contract references only split this total.
      const excludedSales = monthSales.filter(s => pr18.get(s.id)?.role === 'EXCLUDED_NOT_IN_ISP');
      const includedSales = monthSales.filter(s => !excludedSales.includes(s));
      const policyDocs = docs.filter(d => d.invoicePolicy);
      const includedPolicyDocs = policyDocs.filter(d => d.invoicePolicy?.role === 'INCLUDED_SPLIT');
      const excludedIncome = partial(excludedSales.map(s => euros(cents(s.base))));
      const sourceLedgerKnown = partial(monthSales.map(s => euros(cents(s.base))));
      const ledgerIncome = ledgerSum(includedSales.map(s => euros(cents(s.base))));
      const ledgerKnown = partial(includedSales.map(s => euros(cents(s.base))));
      const ledgerPending = includedSales.filter(s => cents(s.base) === null).length;
      const draxtonSales = monthSales.filter(s => !docs.some(d => d.id === s.id) && !s.identityConflict && seriesFamily(s.series) === 'DRAX');
      const draxtonLedger = draxtonSales.length || includedPolicyDocs.length ? ledgerSum([
        ...draxtonSales.map(s => euros(cents(s.base))), ...includedPolicyDocs.map(d => d.income),
      ]) : null;
      draxton.income = draxtonLedger ?? money(internet + (validPartition ? dIncome ?? 0 : 0));
      draxton.notes.push(draxtonLedger !== null ? 'Ingreso del universo único de emisiones: serie DRAX nativa, excluidos proyectos y MAYORISTA ya clasificados.'
        : 'Ingreso ESTIMADO contractual del mismo mes, asignado DENTRO del total del libro, no añadido; falta identidad de la emisión.');
      if (draxtonLedger === null) draxton.notes.push('Mes abierto sin emisiones DRAX recurrentes observadas: el coste es la estimación del MES COMPLETO del módulo de Contratos. La diferencia provisional con lo emitido hasta el corte no es pérdida cerrada ni coste incurrido acreditado a esa fecha. No se inventa una factura para compensarla.');
      it.income = validPartition && outside.length ? oIncome : null;
      it.notes.push('Cuota IT externa ESTIMADA del mismo mes DENTRO del universo de emisiones, no ingreso adicional a 299/libro ni coste porcentual nuevo.');
      const identified5125 = rows.filter(isPr18DraxtonITContract);
      if (identified5125.length) {
        const repartition = validPartition ? partial(identified5125.filter(c => !(c.ggccId && input.draxtonIds.includes(String(c.ggccId))) && c.businessIdentity === 'IT_EXTERNO').map(c => raw(c, 'income'))) : 0;
        it.notes.push(`${PR18_INVOICE_POLICY}: contrato 5125 · recurso IT Barcelona · PCB24-04755 pertenece a Draxton aunque falte GGCC; nunca IT externo. 2585/3061 conservan sólo su componente IT y coste pendiente.`);
        draxton.notes.push('PR18 · DRAX26/4 ISP 50775 (enero) y DRAX26/9 ISP 51171 (febrero), BASE 5166.67 € cada una, ya están UNA VEZ en el libro DRAX. Retirar 5125 de IT externo NO vuelve a sumarlo a Draxton.');
        io.notes.push(`PR18 · partición residual: retirar 5125 de IT externo devuelve ${repartition.toFixed(2)} € a IO por la fórmula existente. No es una emisión nueva, no aumenta Draxton y no altera el ingreso total.`);
        result.reconciliation.it5125Repartition = { excludedExternalIncome: repartition, ioResidualIncrease: repartition, draxtonLedgerAddedIncome: 0, totalIncomeChange: 0 };
      }
      if (policyDocs.length) {
        draxton.documents = policyDocs.map(d => d.id);
        draxton.draxtonTelecomSubgroups = [
          { id: 'DRAXTON_TELECOM_RECURRENTE', label: 'Draxton telecom recurrente · contrato 5757', income: partial(includedPolicyDocs.map(d => d.invoicePolicy!.recurringIncome)), recurring: true, contractCode: '5757', documents: includedPolicyDocs.map(d => d.id) },
          { id: 'DRAXTON_TELECOM_PUNTUAL', label: 'Draxton telecom puntual · Cuota de Alta', income: partial(includedPolicyDocs.map(d => d.invoicePolicy!.oneOffIncome)), recurring: false, contractCode: '5757', documents: includedPolicyDocs.map(d => d.id) },
        ];
        draxton.notes.push(`${PR18_INVOICE_POLICY}: DRAX26/24 ISP 52325 se incluye una vez: 3027.07 € telecom recurrente + 137.00 € telecom puntual dentro de Draxton; desglose no aditivo, no Instalaciones, no 3164.07 € recurrentes. PK 6247 / ISP 52321 excluida sin borrar fuentes. El alta no añade coste inferido ni segunda bolsa.`);
      }
      for (const id of ['INSTALACIONES_PROYECTOS', 'MAYORISTA'] as BusinessBlockId[]) {
        const block = by(id), ds = docs.filter(d => d.block === id);
        block.income = block.observedIncome ?? null;
        block.analyticalIncome = id === 'INSTALACIONES_PROYECTOS' ? oneOff : null;
        block.notes = block.notes.filter(n => !/Subconjunto del libro|Puntual canónico|partición por identidad/.test(n));
        block.notes.push('Universo único de emisiones: cabeceras incluidas UNA VEZ. 299/devengo no se añade, ni el puente anula ingreso/coste MAYORISTA.');
        if (!ds.length && monthSales.length > 0 && !bookComplete) {
          // Observed subtotal, not a statement that no other invoices exist.
          block.income = 0; block.observedIncome = 0; block.cost = 0;
          block.knownCost = 0; block.estimatedCost = 0;
          block.notes = block.notes.filter(n => !/importe pendiente, no ausencia|Material\/coste completo PENDIENTE/.test(n));
          block.notes.push('0 observado/provisional: ninguna venta de este bloque en las cabeceras disponibles del mes. No acredita censo completo ni ausencia definitiva de negocio; si aparece una venta, su coste requiere su propia regla/evidencia.');
        }
        if (id === 'MAYORISTA' && ds.length) applyWholesaleMetricCost(block, ds);
        provisionalMetric(block, bookComplete, block.cost !== null && (id === 'MAYORISTA' || !ds.length && bookComplete));
        if (id === 'INSTALACIONES_PROYECTOS' && ds.length && (input.installationRulesByMonth?.[monthly.month] || ds.some(d => d.costStatus))) {
          const eligible=ds.filter(d=>d.income!==null && d.cost!==null);
          const pending=ds.filter(d=>!eligible.includes(d));
          block.cost=eligible.length ? ledgerSum(eligible.map(d=>d.cost)) : null;
          block.knownCost=eligible.length ? ledgerSum(eligible.map(d=>d.knownCost)) : 0;
          block.estimatedCost=block.cost===null ? null : money(block.cost-block.knownCost);
          block.margin=eligible.length ? ledgerSum(eligible.map(d=>d.margin)) : null;
          block.marginIncome=eligible.length ? ledgerSum(eligible.map(d=>d.income)) : 0;
          block.excludedMarginIncome=ledgerSum(pending.map(d=>d.income));
          block.marginPct=block.margin===null || !block.marginIncome ? null : money(100*block.margin/block.marginIncome);
          block.status=block.margin===null ? 'PENDIENTE' : eligible.some(d=>d.costStatus==='ESTIMADO') ? 'ESTIMADO' : 'REAL';
          block.costStatus=block.cost===null ? 'PENDIENTE' : eligible.some(d=>d.costStatus==='ESTIMADO') ? 'ESTIMADO' : 'MANUAL';
          block.costLabel=[...new Set(eligible.map(d=>d.costLabel))].join(' · ') || 'PENDIENTE · evidencia de cobertura de venta requerida';
          if(pending.length) block.costLabel+=' · subtotal elegible; ventas pendientes excluidas';
          block.costCoverageComplete=pending.length===0;
          block.notes.push('INSTALLATION_ESTIMATE_ACTIVE','Sólo ventas con estimación vigente o sustitución manual acreditada entran en margen; parciales sin BASE cubierta quedan pendientes.');
        }
      }
      unclassified.income = pendingDocs.length ? ledgerSum(pendingDocs.map(d => d.income)) : 0;
      unclassified.analyticalIncome = null;
      unclassified.cost = pendingDocs.length ? null : 0; unclassified.estimatedCost = pendingDocs.length ? null : 0;
      provisionalMetric(unclassified, !pendingDocs.length, !pendingDocs.length);
      io.income = money(ledgerKnown - partial([draxton.income, it.income, inst.income, by('MAYORISTA').income, unclassified.income]));
      io.notes.push('ESTIMADO/provisional por diferencia DENTRO del universo único de emisiones tras DRAX/INST/MAYORISTA e IT del mismo mes. No recorta la antigua base IO-299 ni afirma intersección entre fuentes.');
      if (io.income < 0) io.notes.push('Residual negativo: asignaciones contractuales de referencia superiores al libro; revisar cobertura temporal e identidades, no ingreso IO cerrado.');
      provisionalMetric(io, bookComplete && ledgerPending === 0, costs.complete);
      provisionalMetric(draxton, bookComplete && draxtonLedger !== null, !!dMonthlyCost?.complete && draxton.cost !== null);
      provisionalMetric(it, false, itCost.complete && outside.length > 0);
      // Residual IO includes a same-month estimated IT allocation; it is never a
      // documentary closed business margin, even when the emitted book is complete.
      for (const metric of [io, draxton, it]) {
        metric.provisional = true;
        if (metric.cost !== null) { metric.status = 'ESTIMADO'; metric.costStatus = 'ESTIMADO'; metric.costLabel = 'ESTIMADO/provisional · referencia mensual y costes disponibles'; }
      }
      total.income = ledgerIncome ?? ledgerKnown;
      total.incomeCoverageComplete = bookComplete && ledgerPending === 0;
      total.costCoverageComplete = all.every(b => b.costCoverageComplete === true);
      total.notes = ['ESTIMADO/provisional · ingreso del libro canónico UNA VEZ; 299/devengo sólo referencia, no segunda fuente aditiva. Cinco bloques + residual suman el subtotal conocido. MAYORISTA al 92 % base o sustituto manual/documental UNA VEZ, no neutralizado por puente. Sin material o referencia razonable para Ubunet/Microsoft/Binefar no se inventan costes ni ceros. Margen prudente parcial, no beneficio definitivo ni margen cerrado.',
        bookComplete ? 'Censo mensual de emisiones confirmado por el lector; no conciliación fiscal ni cierre de costes.' : 'Censo no confirmado completo: subtotal observado/provisional. Documentos excluidos o pendientes de revisión no se rellenan ni estiman por porcentaje.'];
      if (excludedSales.length) total.notes.push(`${PR18_INVOICE_POLICY}: ingreso fuente observado ${sourceLedgerKnown.toFixed(2)} € menos exclusión auditable ${excludedIncome.toFixed(2)} € de PK6247/ISP52321 inexistente en ISP. No se modifica el censo fuente ni se suma el espejo; subtotal incluido ${ledgerKnown.toFixed(2)} €.`);
      if (draxtonLedger === null) total.notes.push('Mes abierto: se comparan emisiones disponibles al corte con costes estimados del mes completo, incluida la mensualidad Draxton aún sin emisión observada. Un saldo negativo no constituye una pérdida mensual cerrada.');
      bridge.income = 0; bridge.cost = 0; bridge.knownCost = 0; bridge.estimatedCost = 0;
      bridge.margin = 0; bridge.afterPersonal = 0; bridge.personal = 0; bridge.status = 'ESTIMADO'; bridge.provisional = true;
      bridge.notes = ['Sin ajuste económico aditivo: universo único de emisiones. Diferencia frente a 299/devengo sólo comparativa temporal/de fuente; NO suma/resta al total ni cancela MAYORISTA.'];
      result.reconciliation = { ...result.reconciliation, totalBasis: 'INVOICE_LEDGER_PROVISIONAL',
        ledgerBasisIncome: total.income, analyticalReferenceIncome: provisionalBaseIncome,
        ledgerToAnalyticalDifference: money(total.income - provisionalBaseIncome),
        knownBaseIncome: ledgerKnown, incomeIncompleteCount: ledgerPending,
        displayedBlocksIncome: partial(all.map(b => b.income)), provisionalPartitionIncome: total.income,
        bridgeIncome: 0, additiveIncomeDifference: money(total.income - partial(all.map(b => b.income))),
        unresolvedSubsetIncome: 0, unresolvedSubsetCost: 0, unrepresentedOneOffIncome: 0,
        excludedLedgerIncome: excludedIncome, observedLedgerIncome: sourceLedgerKnown,
        ...(policyDocs.length ? { invoicePolicy: { policy: PR18_INVOICE_POLICY, policyHash: PR18_INVOICE_POLICY_HASH,
          sourceHeaderCount: monthSales.length, includedHeaderCount: includedSales.length, excludedHeaderCount: excludedSales.length,
          excludedIncome, excludedDocuments: excludedSales.map(s => s.id), reason: policyDocs[0].invoicePolicy!.reason } } : {}) };
      if (!monthSales.length && !bookComplete) {
        // No universe exists to split. Same-month contractual references are not
        // fictitious emitted invoices and cannot turn an unobserved month into zero.
        for (const metric of [io, draxton, it, total]) {
          metric.income = null; metric.margin = null; metric.marginPct = null;
          metric.afterPersonal = null; metric.incomeCoverageComplete = false;
          metric.provisional = true; metric.status = 'PENDIENTE';
          metric.notes.push('Sin emisiones observadas ni censo completo confirmado: ingreso desconocido; las referencias no crean facturas ni un cero real.');
        }
        result.reconciliation.ledgerBasisIncome = null;
        result.reconciliation.ledgerToAnalyticalDifference = null;
        result.reconciliation.provisionalPartitionIncome = null;
      }
      const pendingZoomIncome = pr18ZoomPendingSaleIncome(input.zoomInvoiceCostsByMonth, monthly.month, monthSales);
      const preserveMarginIds: string[] = [];
      if (pendingZoomIncome !== null && pendingZoomIncome !== 0 && io.income !== null && io.cost !== null) {
        io.marginIncome = money(io.income - pendingZoomIncome);
        io.excludedMarginIncome = pendingZoomIncome;
        io.margin = money(io.marginIncome - io.cost);
        io.marginPct = io.marginIncome ? money(100 * io.margin / io.marginIncome) : null;
        io.costCoverageComplete = false;
        io.notes.push(`Zoom: ${pendingZoomIncome.toFixed(2)} € de ventas sin compra acreditada conservan su ingreso y peso, pero quedan fuera del margen. Coste pendiente, no cero ni beneficio; al vincularse la compra se retira esta exclusión sin crear otra venta.`);
        preserveMarginIds.push('IO_TELECOM');
      }
      consolidatePublicMargin(result, wholesaleKnown, preserveMarginIds);
    }
    const referencePersonal = input.comparisonPersonalByMonth?.[monthly.month];
    const pool = centsValue(monthly.imputaciones?.totals?.poolCents);
    const referenceMatches = pool !== null && referencePersonal && centsValue(referencePersonal.poolCents) === pool;
    const currentIO = centsValue(monthly.imputaciones?.blockPools?.ioTelecomCents), currentDraxton = centsValue(monthly.imputaciones?.blockPools?.draxtonGroupCents);
    let personalMonth = referenceMatches && (currentIO === null || currentDraxton === null) ? { ...monthly, imputaciones: { ...monthly.imputaciones, blockPools: {
      ioTelecomCents: referencePersonal.ioTelecomCents, draxtonGroupCents: referencePersonal.draxtonGroupCents } } } : monthly;
    const publicPersonal = input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL' && monthly.month.startsWith('2026-')
      ? input.publicPersonalByMonth?.[monthly.month] : undefined;
    if (publicPersonal) personalMonth = { ...monthly, imputaciones: { ...monthly.imputaciones,
      totals: { ...monthly.imputaciones?.totals, poolCents: publicPersonal.poolCents },
      blockPools: { ioTelecomCents: publicPersonal.ioTelecomCents, draxtonGroupCents: publicPersonal.draxtonGroupCents } } };
    allocatePersonal(result, personalMonth, input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL');
    bridge.afterPersonal = bridge.margin; bridge.afterPersonalMarginPct = null;
    if (publicPersonal) {
      for (const metric of [io, draxton, total]) {
        metric.personalEstimated = true;
        metric.notes.push(`Personal ESTIMADO: bolsa pública agregada del mismo mes; ${publicPersonal.basis}. Se aplica una sola vez, sin costes individuales.`);
      }
    } else if (personalMonth !== monthly) total.notes.push('Reparto agregado provisional conservado de la referencia del mismo mes; bolsa vigente idéntica al céntimo, sin recalcular personas.');
    all.forEach(b => { b.weightPct = !total.income || b.income === null ? null : money(100 * b.income / total.income); });
    total.weightPct = total.income ? 100 : null;
    if (input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL') attachInstallationSubgroups(result, documents);
    if (input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL') applyOpenPeriod(result);
    return result;
  });
  const selected = months.find(m => m.month === period); if (!selected) throw Error('BUSINESS_BLOCKS_MONTH_UNAVAILABLE');
  const ytdMonths = months.filter(m => m.month! <= period && m.periodState?.state !== 'ABIERTO');
  if (!ytdMonths.length) throw Error('BUSINESS_BLOCKS_NO_CLOSED_MONTHS');
  const merge = (rows: BusinessMetric[]): BusinessMetric => {
    if (input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL') {
      // SQL-SUM semantics for observed amounts: preserve signed months, ignore
      // missing values, but keep an entirely unobserved amount null, never zero.
      const monthlySum = (values: (number | null)[]) => values.some(v => v !== null) ? ledgerSum(values.filter((v): v is number => v !== null)) : null;
      const metric: BusinessMetric = { ...empty(rows[0].id, rows[0].label),
        income: monthlySum(rows.map(r => r.income)), cost: monthlySum(rows.map(r => r.cost)),
        knownCost: monthlySum(rows.map(r => r.knownCost)), estimatedCost: monthlySum(rows.map(r => r.estimatedCost)),
        margin: monthlySum(rows.map(r => r.margin)), marginIncome: monthlySum(rows.map(r => r.marginIncome)),
        excludedMarginIncome: monthlySum(rows.map(r => r.excludedMarginIncome)),
        personal: monthlySum(rows.map(r => r.personal)), afterPersonal: monthlySum(rows.map(r => r.afterPersonal)),
        analyticalIncome: monthlySum(rows.map(r => r.analyticalIncome ?? null)),
        observedIncome: monthlySum(rows.map(r => r.observedIncome ?? null)),
        personalEstimated: rows.some(r => r.personalEstimated === true), provisional: true,
        incomeCoverageComplete: rows.every(r => r.incomeCoverageComplete === true),
        costCoverageComplete: rows.every(r => r.costCoverageComplete === true),
        notes: [...new Set(rows.flatMap(r => r.notes)), 'Acumulado = suma de resultados mensuales con su signo; los importes no observados siguen pendientes. No se recalcula ingreso total menos coste ni se exige crecimiento del saldo.'],
        documents: rows.flatMap(r => r.documents ?? []) };
      metric.marginPct = metric.margin === null || !metric.marginIncome ? null : money(100 * metric.margin / metric.marginIncome);
      metric.afterPersonalMarginPct = metric.afterPersonal === null || !metric.marginIncome ? null : money(100 * metric.afterPersonal / metric.marginIncome);
      metric.status = metric.margin === null ? 'PENDIENTE' : 'ESTIMADO';
      metric.costStatus = metric.cost === null ? 'PENDIENTE' : rows.some(r => r.costStatus === 'ESTIMADO') ? 'ESTIMADO'
        : rows.some(r => r.costStatus === 'MANUAL') ? 'MANUAL' : 'DOCUMENTAL';
      metric.costLabel = metric.cost === null ? 'PENDIENTE · subtotal mensual no observado' : 'Suma de costes mensuales · conocido/estimado';
      if (metric.id === 'INSTALACIONES_PROYECTOS' && rows.some(r=>r.notes.includes('INSTALLATION_ESTIMATE_ACTIVE'))) {
        metric.costLabel=[...new Set(rows.filter(r=>r.documents?.length).map(r=>r.costLabel).filter(Boolean))].join(' · ').slice(0,950) || metric.costLabel;
        metric.costLabel+=' · suma mensual por vigencia';
      }
      const telecomRows = rows.flatMap(r => r.draxtonTelecomSubgroups ?? []);
      if (telecomRows.length) metric.draxtonTelecomSubgroups = [...new Set(telecomRows.map(r => r.id))].map(id => {
        const group = telecomRows.filter(r => r.id === id);
        return { ...group[0], income: partial(group.map(r => r.income)), documents: group.flatMap(r => r.documents) };
      });
      if (rows.some(r => r.excludedMarginBlocks)) {
        const exclusions = rows.flatMap(r => r.excludedMarginBlocks ?? []);
        metric.excludedMarginBlocks = [...new Set(exclusions.map(r => r.id))].map(id => {
          const group = exclusions.filter(r => r.id === id);
          return { id, label: group[0].label, income: monthlySum(group.map(r => r.income)) };
        });
      }
      return metric;
    }
    const metric: BusinessMetric = { ...empty(rows[0].id, rows[0].label), income: rows.some(r => r.income !== null) ? partial(rows.map(r => r.income)) : null, cost: rows.some(r => r.cost !== null) ? partial(rows.map(r => r.cost ?? (r.knownCost !== 0 ? r.knownCost : null))) : null, knownCost: partial(rows.map(r => r.knownCost)), estimatedCost: rows.some(r => r.estimatedCost !== null) ? partial(rows.map(r => r.estimatedCost)) : null, personal: sum(rows.map(r => r.personal)),
      analyticalIncome: sum(rows.map(r => r.analyticalIncome ?? null)), observedIncome: sum(rows.map(r => r.observedIncome ?? null)),
      notes: [...new Set(rows.flatMap(r => r.notes))], documents: rows.flatMap(r => r.documents ?? []) };
    if (metric.id === 'MAYORISTA') {
      const observed = rows.filter(r => r.documents?.length);
      metric.observedIncome = observed.length ? ledgerSum(observed.map(r => r.observedIncome ?? null)) : rows.every(r => r.income === 0 && r.incomeCoverageComplete) ? 0 : null;
      metric.income = metric.observedIncome;
      const ids = new Set(metric.documents ?? []);
      applyWholesaleMetricCost(metric, documents.filter(d => ids.has(d.id)));
      if (!ids.size && metric.income === 0) { metric.cost = 0; metric.knownCost = 0; metric.estimatedCost = 0; metric.costStatus = 'DOCUMENTAL'; metric.costLabel = 'Sin documentos · censo completo'; }
    }
    provisionalMetric(metric, rows.every(r => r.incomeCoverageComplete === true), rows.every(r => r.costCoverageComplete === true));
    metric.afterPersonalMarginPct = metric.afterPersonal === null || !metric.income ? null : money(100 * metric.afterPersonal / metric.income);
    return metric;
  };
  const ytd: BusinessPeriod = { blocks: selected.blocks.map((b, i) => merge(ytdMonths.map(m => m.blocks[i]))), unclassified: merge(ytdMonths.map(m => m.unclassified)), bridge: merge(ytdMonths.map(m => m.bridge!)), total: merge(ytdMonths.map(m => m.total)), reconciliation: {
    baseIncome: sum(ytdMonths.map(m => m.reconciliation.baseIncome)), analyticalPartitionIncome: sum(ytdMonths.map(m => m.reconciliation.analyticalPartitionIncome)), analyticalDifference: sum(ytdMonths.map(m => m.reconciliation.analyticalDifference)),
    knownBaseIncome: partial(ytdMonths.map(m => m.reconciliation.knownBaseIncome)), incomeIncompleteCount: ytdMonths.reduce((n, m) => n + m.reconciliation.incomeIncompleteCount, 0),
    productionIoIncludingIT: partial(ytdMonths.map(m => m.reconciliation.productionIoIncludingIT ?? null)),
    seriesReplacementIncome: partial(ytdMonths.map(m => m.reconciliation.seriesReplacementIncome ?? null)),
    matchedLedgerIncome: partial(ytdMonths.map(m => m.reconciliation.matchedLedgerIncome ?? null)),
    unresolvedLedgerIncome: partial(ytdMonths.map(m => m.reconciliation.unresolvedLedgerIncome ?? null)),
    overlapReserveIncome: partial(ytdMonths.map(m => m.reconciliation.overlapReserveIncome ?? null)),
    unresolvedSubsetIncome: partial(ytdMonths.map(m => m.reconciliation.unresolvedSubsetIncome ?? null)),
    unresolvedSubsetCost: partial(ytdMonths.map(m => m.reconciliation.unresolvedSubsetCost ?? null)),
    unrepresentedOneOffIncome: partial(ytdMonths.map(m => m.reconciliation.unrepresentedOneOffIncome ?? null)),
    displayedBlocksIncome: partial(ytdMonths.map(m => m.reconciliation.displayedBlocksIncome ?? null)),
    bridgeIncome: partial(ytdMonths.map(m => m.bridge!.income)),
    additiveIncomeDifference: partial(ytdMonths.map(m => m.reconciliation.additiveIncomeDifference ?? null)),
    additionalLedgerIncome: partial(ytdMonths.map(m => m.reconciliation.additionalLedgerIncome ?? null)),
    unresolvedDocumentCount: ytdMonths.reduce((n, m) => n + (m.reconciliation.unresolvedDocumentCount ?? 0), 0),
    totalBasis: input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL' ? input.incomeBasis : 'KNOWN_ANALYTICAL_WITH_UNRESOLVED_SUBSET',
    ...(input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL' ? {
      ledgerBasisIncome: partial(ytdMonths.map(m => m.reconciliation.ledgerBasisIncome ?? null)),
      analyticalReferenceIncome: partial(ytdMonths.map(m => m.reconciliation.analyticalReferenceIncome ?? null)),
      ledgerToAnalyticalDifference: partial(ytdMonths.map(m => m.reconciliation.ledgerToAnalyticalDifference ?? null)),
    } : {}),
    provisionalBaseIncome: partial(ytdMonths.map(m => m.reconciliation.provisionalBaseIncome ?? null)),
    provisionalPartitionIncome: partial(ytdMonths.map(m => m.reconciliation.provisionalPartitionIncome ?? null)),
    observedLedgerIncome: partial(ytdMonths.map(m => m.reconciliation.observedLedgerIncome)), excludedLedgerIncome: partial(ytdMonths.map(m => m.reconciliation.excludedLedgerIncome)), fiscalReconciled: false, overlap: 'UNKNOWN',
  } };
  const policyMonths = ytdMonths.flatMap(m => m.reconciliation.invoicePolicy ? [m.reconciliation.invoicePolicy] : []);
  if (policyMonths.length) ytd.reconciliation.invoicePolicy = { ...policyMonths[0],
    sourceHeaderCount: policyMonths.reduce((n, p) => n + p.sourceHeaderCount, 0),
    includedHeaderCount: policyMonths.reduce((n, p) => n + p.includedHeaderCount, 0),
    excludedHeaderCount: policyMonths.reduce((n, p) => n + p.excludedHeaderCount, 0),
    excludedIncome: partial(policyMonths.map(p => p.excludedIncome)), excludedDocuments: policyMonths.flatMap(p => p.excludedDocuments) };
  const it5125Months = ytdMonths.flatMap(m => m.reconciliation.it5125Repartition ? [m.reconciliation.it5125Repartition] : []);
  if (it5125Months.length) ytd.reconciliation.it5125Repartition = {
    excludedExternalIncome: partial(it5125Months.map(p => p.excludedExternalIncome)),
    ioResidualIncrease: partial(it5125Months.map(p => p.ioResidualIncrease)), draxtonLedgerAddedIncome: 0, totalIncomeChange: 0 };
  ytd.closedThrough = ytdMonths.at(-1)?.month;
  ytd.excludedOpenMonths = months.filter(m => m.month! <= period && m.periodState?.state === 'ABIERTO').map(m => m.month!);
  if (ytd.excludedOpenMonths.length) ytd.periodState = { state: 'ACUMULADO_CERRADO', asOf: '2026-12-06', reasonCode: 'OPEN_PERIODS_EXCLUDED', reason: 'Acumulado hasta noviembre; diciembre abierto excluido de todos los importes, costes y personal. No certifica cierre fiscal de los meses incluidos.', evidence: MEETING_POLICY };
  // Sum the actual monthly total basis, NOT the unresolved invoice-date blocks again.
  if (input.incomeBasis !== 'INVOICE_LEDGER_PROVISIONAL') {
    ytd.total.income = ytdMonths.some(m => m.total.income !== null) ? partial(ytdMonths.map(m => m.total.income)) : null;
    ytd.total.cost = ytdMonths.some(m => m.total.cost !== null) ? partial(ytdMonths.map(m => m.total.cost)) : null;
    provisionalMetric(ytd.total, false, false);
  }
  if (ytd.bridge) { ytd.bridge.status = 'ESTIMADO'; ytd.bridge.provisional = true; ytd.bridge.marginPct = null; ytd.bridge.afterPersonalMarginPct = null; }
  const ytdMarginBasis = input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL' ? ytd.total.marginIncome : ytd.total.income;
  ytd.total.afterPersonalMarginPct = ytd.total.afterPersonal === null || !ytdMarginBasis ? null : money(100 * ytd.total.afterPersonal / ytdMarginBasis);
  [...ytd.blocks, ytd.unclassified].forEach(b => { b.weightPct = !ytd.total.income || b.income === null ? null : money(100 * b.income / ytd.total.income); });
  ytd.total.weightPct = ytd.total.income ? 100 : null;
  if (input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL') mergeInstallationSubgroups(ytd, ytdMonths);
  const overrideVersions = [...overrides.values()].filter(o => identities.has(o.saleId)).map(o => ({ saleId: o.saleId, version: o.version, hash: o.hash })).sort((a, b) => a.saleId.localeCompare(b.saleId));
  const pr18Metadata = { policy: PR18_INVOICE_POLICY, policyHash: PR18_INVOICE_POLICY_HASH,
    excludedHeaderCount: [...pr18.values()].filter(p => p.role === 'EXCLUDED_NOT_IN_ISP').length,
    excludedIncome: partial([...pr18.values()].map(p => p.excludedIncome)),
    decisions: [...pr18].map(([saleId, decision]) => ({ saleId, decision })).sort((a, b) => a.saleId.localeCompare(b.saleId)) };
  const classificationHash = sourceHash({ engine: BUSINESS_BLOCKS_ENGINE, policy: 'MAYORISTA_FACTURACION_20261204', pr18: pr18Metadata,
    meetingPolicy: MEETING_POLICY, openPeriods: OPEN_PERIODS, zoomInvoiceCostsByMonth: input.zoomInvoiceCostsByMonth ?? null, installationRules: input.installationRulesByMonth ?? null, installationManual: input.installationManualBySale ?? null,
    partition: months.map(m => ({ month: m.month, blocks: m.blocks.map(b => ({ id: b.id, income: b.income, cost: b.cost, knownCost: b.knownCost,
      estimatedCost: b.estimatedCost, personal: b.personal, incomeComplete: b.incomeCoverageComplete, costComplete: b.costCoverageComplete })), reconciliation: m.reconciliation })),
    ledger: input.sales.map(s => ({ id: s.id, issuedId: s.issuedId, number: s.number, series: s.series, date: s.date,
      nativeId: s.nativeId, ispId: s.ispId ?? null, idCliente: s.idCliente ?? null, clientCode: s.clientCode ?? null, clientName: s.clientName,
      base: s.base === null ? null : String(s.base), total: s.total == null ? null : String(s.total),
      state: s.state ?? null, identityConflict: !!s.identityConflict, documentaryCostComplete: !!s.documentaryCostComplete })).sort((a, b) => a.id.localeCompare(b.id)),
    documents: documents.map(d => ({ id: d.id, block: d.block, income: d.income, cost: d.cost, costStatus: d.costStatus ?? null,
      ...(d.installationSubgroupId ? { installationSubgroupId: d.installationSubgroupId } : {}),
      knownCost: d.knownCost, purchaseDocuments: d.purchaseDocuments.map(p => ({ id: p.id, status: p.status })).sort((a, b) => a.id.localeCompare(b.id)) })).sort((a, b) => a.id.localeCompare(b.id)), overrideVersions });
  return { engine: BUSINESS_BLOCKS_ENGINE, period, generatedAt: report.generatedAt, months, ytd, selected, documents,
    notes: [input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL'
      ? 'Cinco bloques + residual suman el universo único de emisiones ESTIMADO/provisional. 299/devengo es referencia comparativa, no ingreso adicional; MAYORISTA con coste único 92 % o sustituto no se neutraliza. No conciliación fiscal ni cierre de costes desconocidos.'
      : 'Cinco bloques de negocio + residual + puente técnico firmado, sumables al subtotal ESTIMADO/provisional; no reconciliación fiscal ni cierre de costes desconocidos.',
      'Vista derivada de fuentes actuales; no cambia la foto histórica. Política y versiones de overrides identificadas por classificationHash independiente del sourceHash de la foto.',
      `Libro ${input.source.environment}: ${input.source.bookCount} facturas, hasta ${input.source.bookDateMax ?? 'fecha desconocida'}; fecha máxima no determina cierre de periodos. La ausencia de libro no es ingreso económico cero.`,
      'MAYORISTA sustituye el criterio anterior de compra validada: selector exacto Facturación por idCliente, cualquier serie, con overrides ON/OFF antes de AUTO. La falta de vínculo de compra no bloquea el bloque. Base sin IVA para margen; total con IVA sólo diagnóstico.',
      input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL'
        ? 'Cabeceras canónicas del libro como universo único; contratos del mismo mes sólo reparten ese ingreso cuando no hay identidad. No se añaden 299/devengo, ofertas, referencias ni snapshots como operaciones nuevas.'
        : 'Líneas/contratos/facturas nativos y base ya calculada conservada; no se añade el libro completo, referencias, proyectos ofertados ni snapshots como operaciones nuevas.',
      input.incomeBasis === 'INVOICE_LEDGER_PROVISIONAL'
        ? 'ESTIMADO/provisional: pesos y puente cero no acreditan cobertura cerrada. Margen sólo de bloques con coste numérico; porcentaje sobre marginIncome, no ingreso total. Acumulados suman meses firmados, no se recalculan con ingreso-coste global. Bolsa pública agregada del lector si existe; en otro caso bolsa fuente, una sola vez y sin costes individuales.'
        : 'ESTIMADO/provisional: pesos y suma cero del puente no acreditan cobertura cerrada. La bolsa agregada vigente se conserva al céntimo una sola vez, sin costes individuales ni recomputar el reparto vigente 50/50 de sus ejes. Sin material/referencia razonable no hay coste real cero.'],
    source: { ...input.source, policy: 'MAYORISTA_FACTURACION_20261204', classificationHash, overrideVersions, pr18: pr18Metadata,
      invalidRelationshipCount: graph.invalid.length, fiscalReconciled: false, overlap299: 'UNKNOWN', individualEmployeeCostsIncluded: false },
  };
}
