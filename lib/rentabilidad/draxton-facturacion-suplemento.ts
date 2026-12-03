import { moneyToCents, sourceHash, RentabilidadError, type RentabilidadInputs } from './types';
import { periodicity as enginePeriodicity, shiftMonth } from './engine';

/** One reviewed staging supplement, not the general ISP book migration or a scheduled importer. */
export const DRAXTON_BILLING_SCHEMA = 'draxton-billing-supplement-20261202-v1';
export const DRAXTON_BILLING_KEY = 'draxton:billing:20261202:noviembre';
const MONTH = '2026-11' as const;
const HEADER_BASIS = 'INVOICE_HEADER_MONTHLY_QUOTA_DECLARED' as const;
const HEADER_CONCEPT = 'Cabecera ISP · cuota mensual declarada por Víctor 02/12 · detalle pendiente';
/** This branch is only for actual, verified ISP lines, never reconstructed header detail. */
type BillingLine = { id: string; contractCode: string; clientCode: string; clientName: string; concept: string; tariff: string; base: string; month: typeof MONTH; periodEvidence: string; mappingEvidence: string };
type HeaderAllocation = Omit<BillingLine, 'id' | 'concept'> & { basis: typeof HEADER_BASIS; detailStatus: 'PENDING' };
type InvoiceHeader = { invoiceNumber: string; invoiceId: string; date: string; clientCode: string; base: string; vat: string; total: string };
type BillingInvoice = InvoiceHeader & ({ lines: BillingLine[]; headerAllocation?: never } | { lines?: never; headerAllocation: HeaderAllocation });
type CostPiece = { key: string; amount: string; sourceInvoice?: string; sourceLine?: string; allocationScope?: string; scopeEvidence: string };
type Project = { invoiceNumber: 'DRAX26/96'; date: '2026-10-15'; title: string; base: string; vat: string; total: string; classificationEvidence: string; lineEvidenceStatus: 'VERIFIED' | 'PENDING'; costPieces: CostPiece[]; costComplete: boolean };
export type DraxtonBillingSupplement = { schema: typeof DRAXTON_BILLING_SCHEMA; key: typeof DRAXTON_BILLING_KEY; source: 'ISP_BOOK_REVIEWED_STAGING'; currency: 'EUR'; invoices: BillingInvoice[]; projects: Project[]; evidenceHash: string; enabled: boolean };
const fail = (): never => { throw new RentabilidadError('DRAXTON_BILLING_SUPPLEMENT_INVALID', 409); };
const overlap = (): never => { throw new RentabilidadError('DRAXTON_BILLING_SOURCE_OVERLAP', 409); };
const cents = (value: unknown): bigint => {
  if (typeof value !== 'string' || !/^-?\d+\.\d{2}$/.test(value)) return fail();
  return BigInt(moneyToCents(value));
};
const record = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : fail();
const text = (value: unknown): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > 4000) return fail();
  return value.trim();
};
// ISP's zero-padded integer client codes have one identity. No names/fuzzy matching.
const clientIdentity = (value: string): string => /^\d+$/.test(value) ? value.replace(/^0+(?=\d)/, '') : value;
const sum = (values: string[]) => values.reduce((total, value) => total + cents(value), BigInt(0));
const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const allocations = (invoice: BillingInvoice): (BillingLine | HeaderAllocation)[] => invoice.headerAllocation ? [invoice.headerAllocation] : invoice.lines!;
const completeLocator = (piece: CostPiece) => !!(piece.sourceInvoice && piece.sourceLine && piece.allocationScope);

/** Explicit allow-list: audit/provider metadata and unrelated PII never become economic input. */
export function validateDraxtonBillingSupplement(raw: unknown): DraxtonBillingSupplement {
  const b = record(raw);
  if (b.schema !== DRAXTON_BILLING_SCHEMA || b.key !== DRAXTON_BILLING_KEY || b.source !== 'ISP_BOOK_REVIEWED_STAGING' || b.currency !== 'EUR' || typeof b.enabled !== 'boolean' || typeof b.evidenceHash !== 'string' || !/^[a-f0-9]{64}$/.test(b.evidenceHash) || !Array.isArray(b.invoices) || b.invoices.length !== 12 || !Array.isArray(b.projects) || b.projects.length > 1) return fail();
  const numbers = new Set<string>(), identities = new Set<string>(), lineKeys = new Set<string>();
  const clients = new Map<string, string>();
  const normalizeAllocation = (rawAllocation: unknown, invoice: InvoiceHeader) => {
    const a = record(rawAllocation);
    const contractCode = text(a.contractCode), clientCode = text(a.clientCode), identity = clientIdentity(clientCode);
    if (!/^\d+$/.test(contractCode) || identity !== clientIdentity(invoice.clientCode) || a.month !== MONTH) return fail();
    if (clients.has(contractCode) && clients.get(contractCode) !== identity) return fail();
    clients.set(contractCode, identity);
    cents(a.base);
    if (typeof a.tariff !== 'string' || a.tariff.length > 4000) return fail();
    return { contractCode, clientCode, clientName: text(a.clientName), tariff: a.tariff.trim(), base: a.base as string, month: MONTH, periodEvidence: text(a.periodEvidence), mappingEvidence: text(a.mappingEvidence) };
  };
  const invoices: BillingInvoice[] = b.invoices.map((rawInvoice: unknown) => {
    const i = record(rawInvoice);
    const invoice: InvoiceHeader = { invoiceNumber: text(i.invoiceNumber), invoiceId: text(i.invoiceId), date: i.date, clientCode: text(i.clientCode), base: i.base, vat: i.vat, total: i.total };
    if (!/^DRAX26\/(?:109|11[0-9]|120)$/.test(invoice.invoiceNumber) || numbers.has(invoice.invoiceNumber) || identities.has(invoice.invoiceId) || invoice.date !== '2026-11-25' || cents(invoice.base) + cents(invoice.vat) !== cents(invoice.total)) return fail();
    numbers.add(invoice.invoiceNumber); identities.add(invoice.invoiceId);
    // Even lines: [] alongside a header is not an exclusive representation.
    if (own(i, 'lines') === own(i, 'headerAllocation')) return fail();
    if (own(i, 'headerAllocation')) {
      const a = record(i.headerAllocation);
      if (a.basis !== HEADER_BASIS || a.detailStatus !== 'PENDING' || cents(a.base) !== cents(invoice.base) || cents(a.base) <= BigInt(0)) return fail();
      return { ...invoice, headerAllocation: { ...normalizeAllocation(a, invoice), basis: HEADER_BASIS, detailStatus: 'PENDING' } };
    }
    if (!Array.isArray(i.lines) || !i.lines.length || i.lines.length > 50) return fail();
    const lines: BillingLine[] = i.lines.map((rawLine: unknown) => {
      const l = record(rawLine), id = text(l.id), identity = JSON.stringify([invoice.invoiceId, id]);
      if (lineKeys.has(identity)) return fail();
      lineKeys.add(identity);
      return { id, ...normalizeAllocation(l, invoice), concept: text(l.concept) };
    });
    if (sum(lines.map(l => l.base)) !== cents(invoice.base)) return fail();
    return { ...invoice, lines };
  });
  if (sum(invoices.map(i => i.total)) !== BigInt(3774617)) return fail();
  const projects: Project[] = b.projects.map((rawProject: unknown) => {
    const p = record(rawProject);
    if (p.invoiceNumber !== 'DRAX26/96' || p.date !== '2026-10-15' || cents(p.base) !== BigInt(422735) || cents(p.vat) !== BigInt(88774) || cents(p.total) !== BigInt(511509) || !['VERIFIED', 'PENDING'].includes(p.lineEvidenceStatus) || typeof p.costComplete !== 'boolean' || !Array.isArray(p.costPieces) || p.costPieces.length > 100) return fail();
    const tuples = new Set<string>(), sourceLines = new Map<string, string>();
    const costPieces: CostPiece[] = p.costPieces.map((rawPiece: unknown) => {
      const c = record(rawPiece);
      if (cents(c.amount) <= BigInt(0)) return fail();
      const piece: CostPiece = { key: text(c.key), amount: c.amount, scopeEvidence: text(c.scopeEvidence),
        ...(c.sourceInvoice != null ? { sourceInvoice: text(c.sourceInvoice) } : {}),
        ...(c.sourceLine != null ? { sourceLine: text(c.sourceLine) } : {}),
        ...(c.allocationScope != null ? { allocationScope: text(c.allocationScope) } : {}) };
      if (completeLocator(piece)) {
        const tuple = JSON.stringify([piece.sourceInvoice, piece.sourceLine, piece.allocationScope]);
        const sourceLine = JSON.stringify([piece.sourceInvoice, piece.sourceLine]);
        // Different free keys do not create new costs. Multiple scopes on one physical
        // line lack proof of disjoint portions: fail closed rather than double allocate.
        if (tuples.has(tuple) || sourceLines.has(sourceLine)) return fail();
        tuples.add(tuple); sourceLines.set(sourceLine, piece.allocationScope!);
      }
      return piece;
    });
    // An empty list or a missing physical/portion locator never proves real/zero cost.
    if (p.costComplete && (!costPieces.length || costPieces.some(c => !completeLocator(c)))) return fail();
    return { invoiceNumber: 'DRAX26/96', date: '2026-10-15', title: text(p.title), base: p.base, vat: p.vat, total: p.total,
      classificationEvidence: text(p.classificationEvidence), lineEvidenceStatus: p.lineEvidenceStatus, costComplete: p.costComplete, costPieces };
  });
  return { schema: DRAXTON_BILLING_SCHEMA, key: DRAXTON_BILLING_KEY, source: 'ISP_BOOK_REVIEWED_STAGING', currency: 'EUR', enabled: b.enabled, evidenceHash: b.evidenceHash, invoices, projects };
}

export function supplementFromReferences(references: unknown[]): DraxtonBillingSupplement | null {
  const hits = references.filter((r: any) => r?.schema === DRAXTON_BILLING_SCHEMA);
  if (!hits.length) return null;
  if (hits.length !== 1) return fail();
  const bundle = validateDraxtonBillingSupplement(hits[0]);
  return bundle.enabled ? bundle : null;
}

const aliasValues = (row: Record<string, any>, keys: string[]) => keys.filter(k => row[k] != null).map(k => String(row[k]).trim());
function compatibleContracts(contracts: RentabilidadInputs['contracts'], contractCode: string, clientCode: string) {
  for (const rawContract of contracts) {
    const c = record(rawContract), codes = aliasValues(c, ['contractCode', 'codigoContratoIsp', 'codigoContrato']);
    if (!codes.includes(contractCode)) continue;
    const clients = aliasValues(c, ['clientCode', 'codigoCliente', 'clienteId']);
    if (!codes.length || codes.some(code => code !== contractCode) || !clients.length || clients.some(client => clientIdentity(client) !== clientIdentity(clientCode))) return fail();
  }
}

// Coverage follows the engine's monthly expansion, not just the invoice/start month.
function periodicity(line: Record<string, any>): number {
  return enginePeriodicity(line.periodicityMonths ?? line.periodMonths ?? line.periodicidadMeses ?? line.periodicidad) ?? 1;
}
const lineMonth = (l: Record<string, any>): string => String(l.month ?? l.mesServicio ?? String(l.date ?? l.fechaFuente ?? l.fecha ?? '').slice(0, 7));
const coversMonth = (l: Record<string, any>, month: string) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(lineMonth(l)) && lineMonth(l) <= month && month < shiftMonth(lineMonth(l), periodicity(l));

/** Existing 299 rows remain immutable. Documentary supplement is consumed once per contract/month. */
export function withDraxtonBillingSupplement(input: RentabilidadInputs): RentabilidadInputs {
  const b = supplementFromReferences(input.references ?? []);
  if (!b) return input;
  const additions: Record<string, any>[] = [];
  const grouped = new Map<string, { invoice: BillingInvoice; allocation: BillingLine | HeaderAllocation }[]>();
  for (const invoice of b.invoices) for (const allocation of allocations(invoice)) {
    const group = grouped.get(allocation.contractCode) ?? []; group.push({ invoice, allocation }); grouped.set(allocation.contractCode, group);
  }
  for (const [contractCode, entries] of grouped) {
    compatibleContracts(input.contracts, contractCode, entries[0].allocation.clientCode);
    const old = input.lines.filter((l: any) => aliasValues(l, ['contractCode', 'codigoContratoIsp']).includes(contractCode) && coversMonth(l, MONTH));
    if (old.length) {
      // Even an equal gross base is not equivalent monthly income for multimonth coverage.
      if (old.some((l: any) => periodicity(l) !== 1 || aliasValues(l, ['contractCode', 'codigoContratoIsp']).some(code => code !== contractCode))) return overlap();
      const expected = sum(entries.map(e => e.allocation.base));
      const actual = old.reduce((total: bigint, l: any) => total + BigInt(moneyToCents(l.importeBaseDecimal ?? l.importeBaseExacto ?? l.baseAmount)), BigInt(0));
      if (actual !== expected || old.some((l: any) => {
        const clients = aliasValues(l, ['clientCode', 'codigoCliente', 'clienteId']);
        return !clients.length || clients.some(client => clientIdentity(client) !== clientIdentity(entries[0].allocation.clientCode));
      })) return overlap();
      // Matched monthly 299 coverage takes precedence, never add the book on top.
      continue;
    }
    for (const { invoice, allocation } of entries) {
      const header = 'basis' in allocation;
      additions.push({
        contractCode, clientCode: clientIdentity(allocation.clientCode), clientName: allocation.clientName,
        concept: header ? HEADER_CONCEPT : allocation.concept, tariff: allocation.tariff,
        baseAmount: allocation.base, date: invoice.date, month: allocation.month, periodicityMonths: 1,
        invoiceNumber: invoice.invoiceNumber, invoiceId: invoice.invoiceId, lineId: header ? null : allocation.id,
        allocationBasis: header ? HEADER_BASIS : 'VERIFIED_ISP_LINE', detailStatus: header ? 'PENDING' : 'VERIFIED',
        source: 'ISP_BOOK_DRAXTON_REVIEWED_SUPPLEMENT', sourceHash: sourceHash({ invoice, allocation, evidenceHash: b.evidenceHash }),
        periodEvidence: allocation.periodEvidence, mappingEvidence: allocation.mappingEvidence,
      });
    }
  }
  return { ...input, lines: [...input.lines, ...additions] };
}

export function draxtonProjectsForMonth(references: unknown[], month: string) {
  const b = supplementFromReferences(references);
  const rows = (b?.projects ?? []).filter(p => p.date.slice(0, 7) === month).map(p => {
    const cost = p.costComplete && p.costPieces.length && p.costPieces.every(completeLocator) ? Number(sum(p.costPieces.map(c => c.amount))) / 100 : null;
    const base = Number(cents(p.base)) / 100;
    return { invoiceNumber: p.invoiceNumber, date: p.date, title: p.title, base, vat: Number(cents(p.vat)) / 100, total: Number(cents(p.total)) / 100,
      cost, costState: cost === null ? 'PENDIENTE' as const : 'REAL' as const,
      classificationEvidence: p.classificationEvidence, lineEvidenceStatus: p.lineEvidenceStatus,
      ...(cost !== null ? { costSource: p.costPieces.map(c => c.sourceInvoice).join(' · ') } : {}),
    };
  });
  const income = rows.reduce((s, r) => s + Math.round(r.base * 100), 0) / 100;
  const cost = rows.length && rows.every(r => r.cost !== null) ? rows.reduce((s, r) => s + Math.round(r.cost! * 100), 0) / 100 : rows.length ? null : 0;
  const margin = cost === null ? null : (Math.round(income * 100) - Math.round(cost * 100)) / 100;
  return { month, income, cost, margin, marginPct: margin === null || !income ? null : Math.round(10000 * margin / income) / 100, state: cost === null ? 'PENDIENTE' as const : 'REAL' as const, excludedFromRecurring: true as const, rows };
}
