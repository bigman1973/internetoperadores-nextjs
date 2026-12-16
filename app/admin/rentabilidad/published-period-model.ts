import type { FastSummary, PublicStructureReport } from '@/lib/rentabilidad/fast-summary';
import type { PublicBlocksSummary } from '@/lib/rentabilidad/fast-summary-projection';
import type { ZoomCustomerAllocation } from '@/lib/rentabilidad/pr18-zoom';
import type { AnnualServicesDTO } from '@/lib/rentabilidad/annual-services';
import type { AnnualYearView } from '@/lib/rentabilidad/classification-anuales';
import { amount, array, isPending, type Report, type Row } from './view-model';
import { contractCostInDraxtonGroup, productCostAttribution, PROPORTIONAL_COST_LABEL, type ProductAttribution } from './product-cost-attribution';
import { productCategory } from './contract-selection';
import { documentaryPresentation, type DocumentaryPresentation } from './documentary-view';

/** Presentation aggregation version, NOT a new engine/report DTO version. */
export const PUBLISHED_PERIOD_VERSION = 'published-period-20261207-v2' as const;
export type PublishedMetrics = {
  income: number | null; costReal: number | null; costEstimated: number | null;
  cost: number | null; margin: number | null; marginIncome: number | null;
  marginPct: number | null; pending: boolean; estimated: boolean;
};
/** Compact financial evidence, not raw monthly contracts. Null remains unknown. */
export type PublishedMonthAmounts = [month: string, income: number | null, costReal: number | null,
  costEstimated: number | null, cost: number | null, margin: number | null,
  marginIncome: number | null, pending: boolean];
/** Public supplier evidence only. No raw source graph, employee or free-text description. */
export type PublishedCostComponent = {
  component: string | null; provider: string | null; amount: number | null;
  status: string; sourceId: string | null;
};
export type PublishedContractDetail = {
  month: string; tariff: string | null; provider: string | null; speedMbps: number | null;
  contractedIncome: number | null; components: PublishedCostComponent[];
};
/** Wire references are zero-based, checked by the public resolvers below. Amounts
 * stay on EVERY assignment; neither the catalog nor a component total allocates cost. */
export type PublishedCostAssignment = [source: number, amount: number | null];
export type PublishedDetailTuple = [terms: number, components: PublishedCostAssignment[]];
export type PublishedProductSourceTuple = [month: number, source: number, amount: number | null];
export type PublishedEvidenceCatalog = {
  sources: Omit<PublishedCostComponent, 'amount'>[];
  terms: Omit<PublishedContractDetail, 'month' | 'components'>[];
};
export type PublishedContract = PublishedMetrics & {
  contractCode: string; product: string; monthly: PublishedMonthAmounts[];
  /** Same order and census as monthly; month is not duplicated on the wire. */
  details: PublishedDetailTuple[];
  accountMonths: number | null; licenseMonths: number | null;
  proportionalCost: boolean; costInDraxtonGroup: boolean;
};
export type PublishedClient = PublishedMetrics & {
  clientCode: string; clientName: string; contractCount: number;
  monthly: PublishedMonthAmounts[]; contracts: PublishedContract[];
};
export type PublishedProductClient = PublishedMetrics & {
  clientCode: string; clientName: string; contractCodes: string[];
};
export type PublishedAttribution = Omit<ProductAttribution, 'direct'> & {
  label: string | null; months: (ProductAttribution & { month: string })[];
};
export type PublishedProduct = PublishedMetrics & {
  product: string; contractCount: number; clientCount: number;
  monthly: PublishedMonthAmounts[]; clients: PublishedProductClient[];
  category: string; componentSources: PublishedProductSourceTuple[];
  attribution: PublishedAttribution | null;
};
type PublicPeriod = FastSummary['ytd'];
type PublicMetric = PublicPeriod['total'];
export type PublishedPeriodModel = {
  version: typeof PUBLISHED_PERIOD_VERSION; year: string; from: string; through: string;
  evidence: PublishedEvidenceCatalog;
  months: string[]; excludedOpenMonths: string[]; summary: PublicPeriod;
  monthly: { month: string; blocks: PublicMetric[]; total: PublicMetric; unclassified: PublicMetric }[];
  products: PublishedProduct[]; clients: PublishedClient[]; zoom: ZoomCustomerAllocation[];
  productAdjustments?: { month: string; tariff: string; fromProduct: string; toProduct: string; income: number | null; rawIncome: number | null }[];
  draxton: { recurring: PublicMetric; projects: PublicMetric | null;
    monthly: { month: string; recurring: PublicMetric; projects: PublicMetric | null }[] };
  structure?: PublicStructureReport;
  annualServices?: AnnualServicesDTO;
  classificationAnnual?: AnnualYearView;
  documentary?: DocumentaryPresentation;
};

const fail = (reason: string): never => { throw Error(`PUBLISHED_PERIOD_${reason}`); };
/** All decoding is local and works after a JSON round trip (no getters/toJSON).
 * Invalid, fractional, negative and non-finite references fail closed, not as zero. */
function catalogEntry<T>(catalog: readonly T[], index: number): T {
  if (!Array.isArray(catalog) || !Number.isSafeInteger(index) || index < 0 || index >= catalog.length
    || catalog[index] === undefined) return fail('EVIDENCE_INDEX_INVALID');
  return catalog[index];
}
function assignmentAmount(value: number | null): number | null {
  return value === null || typeof value === 'number' && Number.isFinite(value) ? value : fail('EVIDENCE_AMOUNT_INVALID');
}
export function resolvePublishedCost(model: PublishedPeriodModel, assignment: PublishedCostAssignment): PublishedCostComponent {
  if (!Array.isArray(assignment) || assignment.length !== 2) return fail('EVIDENCE_TUPLE_INVALID');
  const source = catalogEntry(model.evidence.sources, assignment[0]);
  return { component: source.component, provider: source.provider, status: source.status,
    sourceId: source.sourceId, amount: assignmentAmount(assignment[1]) };
}
export function resolvePublishedContractDetails(model: PublishedPeriodModel, contract: PublishedContract): PublishedContractDetail[] {
  if (!Array.isArray(contract.details) || contract.details.length !== contract.monthly.length) return fail('EVIDENCE_MONTH_CENSUS_INVALID');
  return contract.details.map((detail, i) => {
    if (!Array.isArray(detail) || detail.length !== 2 || !Array.isArray(detail[1])) return fail('EVIDENCE_TUPLE_INVALID');
    const terms = catalogEntry(model.evidence.terms, detail[0]);
    return { month: contract.monthly[i][0], tariff: terms.tariff, provider: terms.provider,
      speedMbps: terms.speedMbps, contractedIncome: terms.contractedIncome,
      components: detail[1].map(assignment => resolvePublishedCost(model, assignment)) };
  });
}
export function resolvePublishedProductSources(model: PublishedPeriodModel, product: PublishedProduct): (PublishedCostComponent & { month: string })[] {
  return product.componentSources.map(source => {
    if (!Array.isArray(source) || source.length !== 3) return fail('EVIDENCE_TUPLE_INVALID');
    return { month: catalogEntry(model.months, source[0]), ...resolvePublishedCost(model, [source[1], source[2]]) };
  });
}

const money = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value)
  ? Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100) : null;
const euros = (cents: number | null): number | null => cents === null ? null : cents / 100;
const sum = (values: unknown[]): number | null => {
  const cents = values.map(money);
  return cents.some(v => v === null) ? null : euros((cents as number[]).reduce((s, v) => s + v, 0));
};
const ratio = (numerator: number | null, denominator: number | null) => numerator === null || denominator === null || denominator === 0
  ? null : Math.round(10000 * numerator / denominator) / 100;
const identity = (v: unknown): string => typeof v === 'string' && v.trim() === v && v.length > 0 ? v : fail('IDENTITY_REQUIRED');
const sameMoney = (a: unknown, b: unknown) => money(a) === money(b);
const block = (p: PublicPeriod, id: string): PublicMetric => p.blocks.find(b => b.id === id) ?? fail('BLOCK_MISSING');
const projects = (p: PublicPeriod): PublicMetric | null => block(p, 'INSTALACIONES_PROYECTOS').installationSubgroups?.find(b => b.id === 'INSTALACIONES_DRAXTON') ?? null;
const quantity = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const addQuantity = (a: number | null, b: number | null): number | null => a === null || b === null ? null : a + b;

const publicText = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value : null;
const publicLocator = (value: unknown): string | null => publicText(value)
  && /^(factura:|estimacion:|COSTES_XLSX_INITIAL(?:$|:)|AUTO_LAST_KNOWN_EXTERNAL(?:$|:))/.test(value as string) ? value as string : null;
function publicSourceId(source: Row): string | null {
  // Some native Zoom purchase pieces carry only the invoice UUID. Arbitrary
  // fallback identities (GGCC/config/personnel) are not public locators.
  return publicLocator(source.source) ?? publicLocator(source.sourceId)
    ?? (typeof source.sourceId === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(source.sourceId) ? source.sourceId : null);
}
function publicComponents(value: unknown): PublishedCostComponent[] {
  return array(value).filter(source => !/^GGCC:/i.test(String(source.source ?? ''))
    && !/personal|n[oó]mina/i.test(String(source.method ?? ''))).map(source => ({
      component: ['TEMPLUS', 'XOC', 'COGENT', 'RIPE'].includes(source.component) ? source.component : null,
      provider: publicText(source.provider), amount: euros(money(source.amount)),
      status: ['REAL', 'ESTIMADO', 'PENDIENTE', 'REFERENCIA'].includes(source.status) ? source.status : 'PENDIENTE',
      // Prefer the line-level public locator, not the shared invoice id. Never emit GGCC/config identities.
      sourceId: publicSourceId(source),
    }));
}
/** Catalog inputs are constructed only from these public allowlists, never spread
 * from a raw report. Identity includes provider/component/status, not only invoice. */
function evidenceEncoder() {
  const evidence: PublishedEvidenceCatalog = { sources: [], terms: [] };
  const sourceIndices = new Map<string, number>(), termIndices = new Map<string, number>();
  const intern = <T,>(catalog: T[], indices: Map<string, number>, value: T): number => {
    const key = JSON.stringify(value), previous = indices.get(key);
    if (previous !== undefined) return previous;
    const index = catalog.length; indices.set(key, index); catalog.push(value); return index;
  };
  const assignment = (source: PublishedCostComponent): PublishedCostAssignment => [intern(evidence.sources, sourceIndices,
    { component: source.component, provider: source.provider, status: source.status, sourceId: source.sourceId }), source.amount];
  return { evidence, assignment, detail(contract: Row): PublishedDetailTuple {
    const terms = { tariff: publicText(contract.tariff), provider: publicText(contract.provider),
      speedMbps: typeof contract.speedMbps === 'number' && Number.isFinite(contract.speedMbps) ? contract.speedMbps : null,
      contractedIncome: contract.contractedIncomePending === true ? null : euros(money(contract.rawContractedIncome ?? contract.contractedIncome)) };
    return [intern(evidence.terms, termIndices, terms), publicComponents(contract.costSources).map(assignment)];
  } };
}

// Explicit public allowlists: no personnel detail, config identities or arbitrary source graphs.
const metricMoney = ['income','cost','knownCost','estimatedCost','margin','personal','afterPersonal','marginIncome','excludedMarginIncome','analyticalIncome','observedIncome'] as const;
function publicMetric(row: Row): PublicMetric {
  const fields = [...metricMoney, 'id','label','status','costStatus','costLabel','marginPct','afterPersonalMarginPct',
    'weightPct','weightInBlockPct','personalEstimated','provisional','incomeCoverageComplete','costCoverageComplete'];
  const out: Row = Object.fromEntries(fields.filter(k => row[k] !== undefined).map(k => [k, row[k]]));
  if (row.excludedMarginBlocks) out.excludedMarginBlocks = array(row.excludedMarginBlocks).map(b => ({ id: b.id, income: b.income }));
  if (row.installationSubgroups) out.installationSubgroups = array(row.installationSubgroups).map(publicMetric);
  if (row.draxtonTelecomSubgroups) out.draxtonTelecomSubgroups = array(row.draxtonTelecomSubgroups).map(b => ({ id: b.id,
    label: b.label, income: b.income, recurring: b.recurring, contractCode: b.contractCode }));
  return out as PublicMetric;
}
function publicPeriod(p: PublicPeriod): PublicPeriod {
  return { ...(p.month ? { month: p.month } : {}), ...(p.closedThrough ? { closedThrough: p.closedThrough } : {}),
    ...(p.excludedOpenMonths ? { excludedOpenMonths: [...p.excludedOpenMonths] } : {}),
    ...(p.periodState ? { periodState: { state: p.periodState.state, asOf: p.periodState.asOf,
      reasonCode: p.periodState.reasonCode, reason: p.periodState.reason, evidence: p.periodState.evidence } } : {}),
    blocks: p.blocks.map(publicMetric), total: publicMetric(p.total), unclassified: publicMetric(p.unclassified),
    ...(p.bridge ? { bridge: publicMetric(p.bridge) } : {}),
    reconciliation: { fiscalReconciled: false, overlap: p.reconciliation.overlap,
      ledgerToAnalyticalDifference: p.reconciliation.ledgerToAnalyticalDifference } };
}
function metricRows(p: PublicPeriod): PublicMetric[] {
  if (JSON.stringify(p.blocks.map(b => b.id)) !== JSON.stringify(['IO_TELECOM','DRAXTON_RECURRENTE','INSTALACIONES_PROYECTOS','IT_EXTERNO','MAYORISTA'])
    || p.total.id !== 'TOTAL' || p.unclassified.id !== 'SIN_CLASIFICAR') fail('BLOCK_CENSUS_INVALID');
  return [...p.blocks, p.unclassified, p.total, ...(p.bridge ? [p.bridge] : [])]
    .flatMap(b => [b, ...(b.installationSubgroups ?? [])]);
}
function verifyPeriod(a: PublicPeriod, b: PublicPeriod) {
  const ar = metricRows(a), br = metricRows(b);
  if (ar.length !== br.length || new Set(ar.map(r => r.id)).size !== ar.length) fail('BLOCK_CENSUS_INVALID');
  for (const x of ar) {
    const y = br.find(y => y.id === x.id) ?? fail('BLOCK_IDENTITY_MISMATCH');
    for (const key of metricMoney) if (!sameMoney(x[key], y[key])) fail(`MONTH_TOTAL_MISMATCH_${key}`);
  }
}
function monthlyAmounts(row: Row, month: string): PublishedMonthAmounts {
  const native = row.financialProjection === 'NATIVE_INVOICE_LEDGER_ONCE';
  const real = euros(money(native ? row.knownCost ?? row.cost : row.rawCost ?? row.cost));
  const estimated = euros(money(row.rawEstimatedCost ?? row.estimatedCost));
  const cost = native ? euros(money(row.cost)) : sum([real, estimated]);
  const income = euros(money(amount(row, 'income', 'real')));
  const margin = euros(money(amount(row, 'margin', 'real')));
  const denominator = euros(money(row.marginIncome ?? row.rawIncome ?? row.income));
  return [month, income, real, estimated, cost, margin, denominator, isPending(row) || row.costPending === true || row.incomePending === true];
}
function metrics(rows: PublishedMonthAmounts[]): PublishedMetrics {
  const total = (index: number) => sum(rows.map(r => r[index]));
  const income = total(1), costReal = total(2), costEstimated = total(3), cost = total(4), margin = total(5), marginIncome = total(6);
  const pending = rows.some(r => r[7]) || [income, cost, margin].some(v => v === null);
  return { income, costReal, costEstimated, cost, margin, marginIncome,
    marginPct: cost === null ? null : ratio(margin, marginIncome), pending, estimated: rows.some(r => r[3] !== null && r[3] !== 0) };
}
function aggregateMonths(rows: PublishedMonthAmounts[]): PublishedMonthAmounts[] {
  const byMonth = new Map<string, PublishedMonthAmounts[]>();
  for (const row of rows) byMonth.set(row[0], [...(byMonth.get(row[0]) ?? []), row]);
  return [...byMonth].sort(([a], [b]) => a.localeCompare(b)).map(([month, rs]) => {
    const m = metrics(rs); return [month, m.income, m.costReal, m.costEstimated, m.cost, m.margin, m.marginIncome, m.pending];
  });
}
function attribution(reportRows: Report[], product: string): PublishedAttribution | null {
  const months = reportRows.flatMap(r => {
    const value = productCostAttribution(r, product, 'real');
    return value ? [{ ...value, month: r.period }] : [];
  });
  if (!months.length) return null;
  const total = (k: 'providerCost' | 'providerReal' | 'providerEstimated' | 'directCost' | 'residual' | 'unattributedBalance') => sum(months.map(m => m[k]));
  const pendingReason = months.some(m => m.pendingReason !== null)
    ? 'Atribución anual pendiente: consultar la evidencia y el residual de cada mes; el reparto proporcional no acredita coste real del cliente.' : null;
  return { product, providerCost: total('providerCost'), providerReal: total('providerReal'), providerEstimated: total('providerEstimated'),
    proportional: months.some(m => m.proportional), label: months.some(m => m.proportional) ? PROPORTIONAL_COST_LABEL : null,
    directCost: total('directCost')!, residual: pendingReason ? null : total('residual'),
    unattributedBalance: total('unattributedBalance'), pendingReason, months };
}
function zoomRows(reports: Report[]): ZoomCustomerAllocation[] {
  const saleIds = new Set<string>(), sourceIds = new Set<string>();
  return reports.flatMap(report => {
    const product = report.products.find(p => p.product === 'Zoom');
    if (!product) return [];
    if (!Array.isArray(product.customerInvoices)) fail('ZOOM_CENSUS_REQUIRED');
    return product.customerInvoices.map((row: ZoomCustomerAllocation) => {
      if (row.destinationMonth !== report.period || row.sale && row.sale.month !== report.period) fail('ZOOM_MONTH_MISMATCH');
      if (row.sale) {
        if (!row.sale.id || saleIds.has(row.sale.id)) fail('ZOOM_SALE_DUPLICATE');
        saleIds.add(row.sale.id);
      }
      const purchases = row.purchases.map(p => {
        if (!p.sourceId || sourceIds.has(p.sourceId) || p.destinationMonth !== report.period) fail('ZOOM_PURCHASE_IDENTITY');
        sourceIds.add(p.sourceId);
        return { sourceId: p.sourceId, number: p.number, originalMonth: p.originalMonth,
          destinationMonth: p.destinationMonth, cost: p.cost, status: p.status };
      });
      return { customer: row.customer, sale: row.sale ? { id: row.sale.id, number: row.sale.number, month: row.sale.month } : null,
        purchases, originalMonths: [...row.originalMonths], destinationMonth: row.destinationMonth, income: row.income,
        cost: row.cost, margin: row.margin, status: row.status, matchStatus: row.matchStatus, alerts: [...row.alerts] };
    });
  });
}

/** Cache-only inputs. No engine invocation, mutation, network, DB or 2025 comparison.
 * Selected monthly business totals must agree with the same published graph, then
 * their signed cent sums must agree with the accepted FastSummary YTD. */
export function buildPublishedPeriodModel({ year, summary, reports }: {
  year: string; summary: FastSummary; reports: readonly Report[];
}): PublishedPeriodModel {
  if (!/^20\d{2}$/.test(year) || summary.period !== `${year}-12`) fail('YEAR_INVALID');
  const through = summary.ytd.closedThrough;
  if (!through || !through.startsWith(`${year}-`) || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(through)
    || through > summary.period) fail('CLOSED_THROUGH_REQUIRED');
  const months = Array.from({ length: Number(through.slice(5)) }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const excluded = summary.ytd.excludedOpenMonths ?? [];
  const completeYear = through === summary.period;
  if ((!completeYear && !excluded.includes(summary.period))
    || excluded.some(m => !/^20\d{2}-(0[1-9]|1[0-2])$/.test(m) || m <= through)) fail('OPEN_MONTHS_INVALID');
  if (reports.length !== months.length || new Set(reports.map(r => r.period)).size !== months.length
    || reports.some(r => !months.includes(r.period) || r.mode !== 'real')) fail('CLOSED_MONTH_CENSUS_REQUIRED');
  const ordered = months.map(m => reports.find(r => r.period === m)!);
  const publicMonths = ordered.map(r => {
    const b = r.businessBlocks;
    if (!b || b.period !== r.period || b.engine !== summary.engine || b.selected?.month !== r.period
      || b.selected.periodState?.state === 'ABIERTO') fail('REPORT_PERIOD_INVALID');
    const own = array(b.months).filter(m => m.month === r.period);
    if (own.length !== 1) fail('MONTH_TOTAL_REQUIRED');
    verifyPeriod(b.selected, own[0] as PublicPeriod);
    const accepted = array(ordered[ordered.length - 1].businessBlocks?.months).filter(m => m.month === r.period);
    if (accepted.length !== 1) fail('MONTH_TOTAL_REQUIRED');
    verifyPeriod(b.selected, accepted[0] as PublicPeriod);
    return publicPeriod(b.selected);
  });
  for (const annual of metricRows(summary.ytd)) {
    const rs = publicMonths.map(p => metricRows(p).find(r => r.id === annual.id) ?? fail('YTD_BLOCK_CENSUS'));
    for (const key of metricMoney) {
      if (rs.some(r => r[key] !== undefined) || annual[key] !== undefined) {
        if (!sameMoney(sum(rs.map(r => r[key])), annual[key])) fail(`YTD_SUM_MISMATCH_${key}`);
      }
    }
  }
  type ClientAcc = { clientName: string; rows: PublishedMonthAmounts[]; contracts: Map<string, PublishedContract> };
  const clients = new Map<string, ClientAcc>(), productRows = new Map<string, PublishedMonthAmounts[]>();
  const contractOwners = new Map<string, string>();
  const productSources = new Map<string, PublishedProduct['componentSources']>();
  const encoder = evidenceEncoder();
  for (const report of ordered) {
    const seenClients = new Set<string>(), seenContracts = new Set<string>(), seenProducts = new Set<string>();
    const census = new Map<string, number>();
    for (const client of report.clients) {
      const code = identity(client.clientCode), name = identity(client.clientName);
      if (seenClients.has(code)) fail('CLIENT_DUPLICATE');
      seenClients.add(code);
      let acc = clients.get(code);
      if (!acc) { acc = { clientName: name, rows: [], contracts: new Map() }; clients.set(code, acc); }
      if (acc.clientName !== name || !Array.isArray(client.contracts)) fail('CLIENT_IDENTITY_AMBIGUOUS');
      acc.rows.push(monthlyAmounts(client, report.period));
      for (const contract of client.contracts) {
        const contractCode = identity(contract.contractCode), product = identity(contract.product);
        const owner = JSON.stringify([code, product]);
        const previousOwner = contractOwners.get(contractCode);
        const trace = contract.classificationAdjustment;
        const approved = trace?.schema === 'CLASSIFICATION_PROJECTION_STAGING_V1' && previousOwner === JSON.stringify([code, trace.sourceProduct]) && trace.targetProduct === product;
        if (seenContracts.has(contractCode) || previousOwner !== undefined && previousOwner !== owner && !approved
          || contract.clientCode !== code) fail('CONTRACT_IDENTITY_AMBIGUOUS');
        seenContracts.add(contractCode); contractOwners.set(contractCode, owner);
        census.set(product, (census.get(product) ?? 0) + 1);
        const row = monthlyAmounts(contract, report.period);
        const key = JSON.stringify([contractCode, product]);
        const previous = acc.contracts.get(key);
        const monthly = [...(previous?.monthly ?? []), row];
        const proportionalCost = previous?.proportionalCost === true
          || array(contract.costSources).some(s => s.method === 'peso en ingreso del producto');
        // Presentation flag only; do not transport GGCC/config IDs or impute group cost.
        const costInDraxtonGroup = previous?.costInDraxtonGroup === true || contractCostInDraxtonGroup(report, contract, 'real');
        const accountMonths = previous ? addQuantity(previous.accountMonths, quantity(contract.accounts)) : quantity(contract.accounts);
        const licenseMonths = previous ? addQuantity(previous.licenseMonths, quantity(contract.licenses)) : quantity(contract.licenses);
        const details = [...(previous?.details ?? []), encoder.detail(contract)];
        acc.contracts.set(key, { contractCode, product, ...metrics(monthly), monthly, details, accountMonths, licenseMonths, proportionalCost, costInDraxtonGroup });
      }
    }
    for (const product of report.products) {
      const name = identity(product.product);
      if (seenProducts.has(name) || product.contracts !== (census.get(name) ?? 0)) fail('PRODUCT_CENSUS_INVALID');
      seenProducts.add(name);
      productRows.set(name, [...(productRows.get(name) ?? []), monthlyAmounts(product, report.period)]);
      productSources.set(name, [...(productSources.get(name) ?? []),
        ...publicComponents(product.sources).map(source => [months.indexOf(report.period), ...encoder.assignment(source)] as PublishedProductSourceTuple)]);
    }
    if ([...census.keys()].some(p => !seenProducts.has(p))) fail('PRODUCT_CENSUS_INCOMPLETE');
  }
  const clientList: PublishedClient[] = [...clients].map(([clientCode, a]) => ({ clientCode, clientName: a.clientName,
    ...metrics(a.rows), contractCount: new Set([...a.contracts.values()].map(k => k.contractCode)).size, monthly: a.rows, contracts: [...a.contracts.values()] }));
  const productsList: PublishedProduct[] = [...productRows].map(([product, monthly]) => {
    const productClients = clientList.flatMap(c => {
      const contracts = c.contracts.filter(k => k.product === product);
      return contracts.length ? [{ clientCode: c.clientCode, clientName: c.clientName, contractCodes: contracts.map(k => k.contractCode),
        ...metrics(aggregateMonths(contracts.flatMap(k => k.monthly))) }] : [];
    });
    return { product, ...metrics(monthly), monthly, clients: productClients,
      contractCount: productClients.reduce((n, c) => n + c.contractCodes.length, 0), clientCount: productClients.length,
      category: productCategory(product), componentSources: productSources.get(product) ?? [],
      attribution: attribution(ordered, product) };
  });
  const annual = publicPeriod(summary.ytd);
  const documentary = documentaryPresentation(ordered.at(-1)?.controls?.documentaryStructure, ordered.at(-1)?.controls?.documentaryAttribution);
  return { version: PUBLISHED_PERIOD_VERSION, evidence: encoder.evidence, year, from: months[0], through, months, excludedOpenMonths: [...excluded],
    monthly: publicMonths.map(p => ({ month: p.month!, blocks: p.blocks, total: p.total, unclassified: p.unclassified })),
    summary: annual, products: productsList, clients: clientList, zoom: zoomRows(ordered),
    productAdjustments: ordered.flatMap(report => array(report.controls?.productAdjustments).map(a => ({ month: report.period,
      tariff: identity(a.tariff), fromProduct: identity(a.fromProduct), toProduct: identity(a.toProduct),
      income: euros(money(a.income)), rawIncome: typeof a.rawIncome === 'number' && Number.isFinite(a.rawIncome) ? a.rawIncome : null }))),
    draxton: { recurring: block(annual, 'DRAXTON_RECURRENTE'), projects: projects(annual),
      monthly: publicMonths.map(p => ({ month: p.month!, recurring: block(p, 'DRAXTON_RECURRENTE'), projects: projects(p) })) },
    ...(summary.structure ? { structure: summary.structure } : {}),
    ...(ordered.at(-1)?.controls?.annualServices ? { annualServices: ordered.at(-1)!.controls.annualServices } : {}),
    ...(ordered.at(-1)?.controls?.classificationAnnual ? { classificationAnnual: ordered.at(-1)!.controls.classificationAnnual } : {}),
    ...(documentary ? { documentary } : {}) };
}
