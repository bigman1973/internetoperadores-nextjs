import type { NativeSale } from './bloques';

/** STAGING-only analytical policy, explicitly authorized by Víctor on 2026-12-06.
 * Supersedes the account/licence/service-period gates in the earlier local analysis.
 * EUR invoice BASE, whole purchase once in the matched sale's invoice month. No /12,
 * revenue weights, amount matching, date proximity, fuzzy names or remote lookups.
 * Evidence: privado/20261206-costes-zoom-analysis.json (purchases and sales census).
 */
export const PR18_ZOOM_POLICY = 'ZOOM_CUSTOMER_SALE_MONTH_VICTOR_20261206' as const;
export type ZoomPurchaseRow = {
  id: string; provider: string; number?: string | null; date: string; base: string | number | null;
  state: string; quality: string; nature: string; copy_of_id?: string | null;
  identity_conflict?: boolean; external_duplicate?: boolean;
  /** Internal, locally projected identity evidence ONLY. Never copied to output. */
  original_filename?: string | null; customer_hints?: readonly string[] | null;
  /** Optional local structured fixtures/adapters; these are NOT returned or captured. */
  lines?: readonly Record<string, unknown>[];
};
export type ZoomAllocationStatus = 'REAL' | 'ESTIMADO' | 'PENDIENTE';
export type ZoomMatchStatus = 'MATCHED_EXPLICIT' | 'MATCHED_EXACT_CUSTOMER' | 'UNMATCHED_PURCHASE' | 'MISSING_PURCHASE' | 'INVALID_PURCHASE';
export type ZoomCustomerAllocation = {
  customer: string | null;
  /** A sale occurs once, including when two or more purchases fund it. */
  sale: { id: string; number: string; month: string } | null;
  purchases: { sourceId: string; number: string | null; originalMonth: string; destinationMonth: string; cost: number | null; status: ZoomAllocationStatus }[];
  originalMonths: string[]; destinationMonth: string;
  income: number | null; cost: number | null; margin: number | null;
  status: ZoomAllocationStatus; matchStatus: ZoomMatchStatus; alerts: string[];
};
export type ZoomMonthCosts = {
  /** Observed, placed invoice subtotal; NOT proof of full coverage when complete=false. */
  cost: number | null; knownCost: number;
  sources: { sourceId: string; amount: number; status: 'REAL' | 'ESTIMADO' }[];
  complete: boolean; customerAllocations: ZoomCustomerAllocation[];
  policy: typeof PR18_ZOOM_POLICY; alerts: string[];
};
export type ZoomInvoiceCostsByMonth = Record<string, ZoomMonthCosts>;

// Formatting normalization only. All aliases below are explicitly enumerated;
// no substring/prefix similarity or automatic legal-suffix expansion is used.
const norm = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const customers = {
  SERINZA: ['SERINZA SOLUTIONS SL', 'SERINZA', 'SERINZA CEFOL'],
  SUARA: ['SUARA SERVEIS, SCCL', 'SUARA'],
  SUPSA: ['SUPSA SUPERMERCADOS PUJOL, S.L.', 'SUPSA', 'SUPSA SUPERMERCATS', 'INTERNET OPERADORES / SUPSA SUPERMERCATS'],
  PSC: ['PARTIT DELS SOCIALISTES DE CATALUNYA', 'PSC'],
  CRITERIA: ['CRITERIA CAIXA', 'CRITERIA'],
  FCAC: ['FEDERACIÓ DE COOPERATIVES AGRÀRIES DE CATALUNYA', 'FCAC'],
  GESTORS: ['COL·LEGI OFICIAL DE GESTORS ADMINISTRATIUS DE CATALUNYA', 'COL·LEGI OFICIAL DE GESTORS', 'GESTORS', 'INTERNET OPERADORES Col·legi Oficial de Gestors'],
  CONFUCIO: ['INSTITUTO CONFUCIO DE LA UNIVERSIDAD DE ZARAGOZA', 'INST CONFUCIO DE LA UNIV DE ZARAGOZA', 'CONFUCIO'],
  SITGES: ['AJUNTAMENT DE SITGES', 'AJ. DE SITGES', 'SITGES'],
  BME: ['INSTITUTO BME, SLU', 'INSTITUTO BME', 'BME'],
  SEMICONDUCTORES: ['SEMICONDUCTORES Y SISTEMAS, S.A'],
} as const;
type CustomerKey = keyof typeof customers;
const aliases = new Map<string, CustomerKey>();
for (const key of Object.keys(customers) as CustomerKey[]) for (const name of customers[key]) aliases.set(norm(name), key);
const customerKey = (name: string) => aliases.get(norm(name)) ?? `EXACT:${norm(name)}`;
const displayCustomer = (key: string | null) => key && key in customers ? customers[key as CustomerKey][0] : null;
const providers = new Set(['WEST TELCO', 'WESTELCO', 'WEST TELCO EUROPE', 'WEST TELCO EUROPA S L'].map(norm));
export const isWestTelcoZoomProvider = (provider: unknown) => providers.has(norm(provider));

type ApprovedMatch = { purchaseId: string; purchaseNumber: string; customer: CustomerKey; saleNumber: string; saleMonth: string };
/** Full source identity plus exact sale number/customer/month, not a numeric-amount gate. */
export const PR18_ZOOM_2026_MATCHES: readonly ApprovedMatch[] = [
  { purchaseId:'788be11d-7f24-4bd7-84c3-96dbee2c7c19', purchaseNumber:'2026/122', customer:'SERINZA', saleNumber:'ZOOM26/1', saleMonth:'2026-02' },
  { purchaseId:'3451f7fe-2c7b-4e5c-bbd2-19bca28ee5bd', purchaseNumber:'2026/131', customer:'SERINZA', saleNumber:'ZOOM26/1', saleMonth:'2026-02' },
  { purchaseId:'7360f586-2959-4b8c-8cb4-a1e2a6b3e48f', purchaseNumber:'2026/387', customer:'SUARA', saleNumber:'ZOOM26/2', saleMonth:'2026-02' },
  { purchaseId:'c0e1bf05-7480-448b-9d39-71e0fb30da38', purchaseNumber:'2026/169', customer:'SUPSA', saleNumber:'ZOOM26/3', saleMonth:'2026-02' },
  { purchaseId:'4b1a39ba-d248-4237-b5b2-5d6b36f2662f', purchaseNumber:'2026/324', customer:'PSC', saleNumber:'ZOOM26/4', saleMonth:'2026-03' },
  { purchaseId:'f226b6aa-746f-4c85-9388-520dcb964989', purchaseNumber:'2026/353', customer:'CRITERIA', saleNumber:'ZOOM26/6', saleMonth:'2026-04' },
  { purchaseId:'d18e862e-c58f-489d-9a0b-1997d553b4f3', purchaseNumber:'2026/397', customer:'FCAC', saleNumber:'ZOOM26/7', saleMonth:'2026-05' },
  { purchaseId:'1b88b97c-bc82-47be-b7c8-7eab2386bd44', purchaseNumber:'2026/741', customer:'GESTORS', saleNumber:'ZOOM26/8', saleMonth:'2026-09' },
  { purchaseId:'e4f8ed69-1340-4203-9a56-72e5ec2070ef', purchaseNumber:'2026/739', customer:'CONFUCIO', saleNumber:'ZOOM26/10', saleMonth:'2026-10' },
];
const exceptions = [
  { id:'aa60a7bd-4296-4313-b240-fcbfac26f1fb', number:'2026/297', customer:'SITGES' as const, alert:'ZOOM_SITGES_NO_SALE' },
  { id:'09e442ed-e59d-4b2d-bfc8-d4689eccde35', number:'2026/569', customer:'PSC' as const, alert:'ZOOM_ROOMS_EXPANSION_NO_SALE' },
];

function cents(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = String(value);
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.replace(/^-/, '').split('.');
  const result = (Number(whole) * 100 + Number(fraction.padEnd(2, '0'))) * (text.startsWith('-') ? -1 : 1);
  return Number.isSafeInteger(result) ? result : null;
}
const euro = (n: number) => n / 100;
function sumCents(values: readonly number[]): number {
  const total = values.reduce((sum, n) => sum + n, 0);
  if (!Number.isSafeInteger(total)) throw Error('ZOOM_AMOUNT_OVERFLOW');
  return total;
}
const monthOf = (date: unknown) => /^20\d{2}-(?:0[1-9]|1[0-2])-\d{2}(?:$|T| )/.test(String(date)) ? String(date).slice(0, 7) : null;
const validated = (p: ZoomPurchaseRow) => ['VALIDADA','CONTABILIZADA'].includes(p.state) && p.quality === 'VALIDA';
const safePurchase = (p: ZoomPurchaseRow) => isWestTelcoZoomProvider(p.provider) && !p.copy_of_id && !p.identity_conflict && !p.external_duplicate
  && p.nature === 'FACTURA_RECIBIDA' && !['RECHAZADA','ANULADA','BORRADOR'].includes(p.state) && cents(p.base) !== null;

/** Only full values from labelled structured fields, or the complete customer tail
 * after the known supplier/invoice prefix. Raw OCR, descriptions, filenames and
 * unknown hints never appear in allocations/alerts. */
function identityHints(p: ZoomPurchaseRow): string[] {
  const hints: string[] = (p.customer_hints ?? []).filter((v): v is string => typeof v === 'string');
  for (const line of p.lines ?? []) for (const [key, value] of Object.entries(line)) {
    if (['CLIENTE','CLIENT','CUSTOMER','CLIENTE FINAL','REFERENCIA','REFERENCE'].includes(norm(key)) && typeof value === 'string') hints.push(value);
  }
  if (p.original_filename) {
    const basename = p.original_filename.split(/[\\/]/).pop()!.replace(/\.[a-z0-9]{1,6}$/i, '');
    const stem = norm(basename), invoice = norm(p.number);
    // Invoice prefix is anchored. An alias appearing somewhere in prose is NOT an exact match.
    const supplier = '(?:WEST TELCO(?: EUROPA(?: S L)?| EUROPE)?|WESTELCO)';
    const prefix = invoice && new RegExp(`^${supplier}(?: FRA| FACTURA| INVOICE)? ${invoice} (.+)$`).exec(stem);
    hints.push(prefix ? prefix[1] : stem);
  }
  return [...new Set(hints.map(v => v.replace(/^\s*(?:cliente(?:\s+final)?|customer|client|referencia|reference)\s*:\s*/i, '').trim()).filter(Boolean))];
}

type Placed = { purchase: ZoomPurchaseRow; originalMonth: string; month: string; amount: number | null; sale: NativeSale | null;
  customer: string | null; status: ZoomAllocationStatus; matchStatus: ZoomMatchStatus; alerts: string[] };

/** Without sales, retain invoice-month compatibility until the STAGING caller
 * passes its already-read NativeSale census. [] means a known empty sale census;
 * undefined means the caller has not integrated the new matching policy yet. */
export function allocateZoomInvoiceMonthCosts(rows: readonly ZoomPurchaseRow[], year: string, sales?: readonly NativeSale[]): ZoomInvoiceCostsByMonth {
  if (!/^20\d{2}$/.test(year)) throw Error('ZOOM_YEAR_INVALID');
  const ids = new Set<string>(), invoices = new Set<string>();
  for (const p of rows) {
    const id = String(p.id ?? '');
    const invoice = p.number ? `${isWestTelcoZoomProvider(p.provider) ? 'WEST_TELCO' : norm(p.provider)}:${norm(p.number)}` : null;
    if (!id || ids.has(id) || invoice && invoices.has(invoice)) throw Error('ZOOM_DUPLICATE_NATIVE_INVOICE');
    ids.add(id); if (invoice) invoices.add(invoice);
  }
  for (const p of rows) {
    if (!monthOf(p.date)?.startsWith(`${year}-`)) throw Error('ZOOM_PURCHASE_MONTH_INVALID');
  }
  const nativeSales = (sales ?? []).filter(s => norm(s.series) === 'ZOOM' && s.nativeId != null && monthOf(s.date)?.startsWith(`${year}-`)
    && !s.identityConflict && !['ANULADA','BORRADOR','RECHAZADA','CANCELADA'].includes(s.state ?? ''));
  const saleIds = new Set<string>(), nativeIds = new Set<number>(), mirrorIds = new Set<string>(), saleNumbers = new Set<string>();
  for (const s of nativeSales) {
    if (!s.id || saleIds.has(s.id) || nativeIds.has(s.nativeId!) || s.issuedId && mirrorIds.has(s.issuedId) || saleNumbers.has(norm(s.number))) throw Error('ZOOM_DUPLICATE_NATIVE_SALE');
    saleIds.add(s.id); nativeIds.add(s.nativeId!); if (s.issuedId) mirrorIds.add(s.issuedId); saleNumbers.add(norm(s.number));
  }
  const byCustomer = new Map<string, NativeSale[]>();
  for (const s of nativeSales) if (norm(s.clientName)) {
    const key = customerKey(s.clientName); byCustomer.set(key, [...(byCustomer.get(key) ?? []), s]);
  }
  // Reserve approved renewal identities independently of purchase presence/order.
  // A missing/invalid /324 must never release ZOOM26/4 to the PSC Rooms expansion.
  const reservedSales = new Set(year === '2026' ? PR18_ZOOM_2026_MATCHES.flatMap(match =>
    (byCustomer.get(match.customer) ?? []).filter(s => s.number === match.saleNumber && monthOf(s.date) === match.saleMonth).map(s => s.id)) : []);
  const placed: Placed[] = rows.map(p => {
    const originalMonth = monthOf(p.date)!;
    const safe = safePurchase(p), amount = safe ? cents(p.base) : null;
    const base: Placed = { purchase:p, originalMonth, month:originalMonth, amount, sale:null, customer:null,
      status: safe && validated(p) ? 'REAL' : safe ? 'ESTIMADO' : 'PENDIENTE', matchStatus:safe ? 'UNMATCHED_PURCHASE' : 'INVALID_PURCHASE', alerts:[] };
    if (!safe) { base.alerts.push('ZOOM_INVALID_PURCHASE'); return base; }
    if (!validated(p)) base.alerts.push('ZOOM_PURCHASE_ACCOUNTING_REVIEW_PENDING');
    if (sales === undefined) { base.alerts.push('ZOOM_SALES_NOT_PROVIDED'); return base; }
    // Historical no-sale cases remain pending unless there is exactly one NEW
    // exact-customer sale, excluding renewals reserved by the approved PR18 map.
    const exception = exceptions.find(e => e.id === p.id || e.number === p.number);
    if (year === '2026' && exception) {
      base.customer = displayCustomer(exception.customer);
      const candidates = (byCustomer.get(exception.customer) ?? []).filter(s => !reservedSales.has(s.id));
      if (candidates.length === 1) return { ...base, sale:candidates[0], customer:candidates[0].clientName,
        month:monthOf(candidates[0].date)!, matchStatus:'MATCHED_EXACT_CUSTOMER' };
      base.alerts.push(exception.alert);
      if (candidates.length > 1) base.alerts.push('ZOOM_AMBIGUOUS_RENEWAL_SALES');
      return base;
    }
    const approved = year === '2026' && PR18_ZOOM_2026_MATCHES.find(m => m.purchaseId === p.id && m.purchaseNumber === p.number);
    if (approved) {
      base.customer = displayCustomer(approved.customer);
      const candidates = (byCustomer.get(approved.customer) ?? []).filter(s => s.number === approved.saleNumber && monthOf(s.date) === approved.saleMonth);
      if (candidates.length === 1) return { ...base, sale:candidates[0], customer:candidates[0].clientName, month:approved.saleMonth, matchStatus:'MATCHED_EXPLICIT' };
      base.alerts.push('ZOOM_APPROVED_SALE_MISSING_OR_CHANGED'); return base;
    }
    const keys = new Set<string>();
    for (const hint of identityHints(p)) {
      const key = customerKey(hint);
      if (aliases.has(norm(hint)) || byCustomer.has(key)) keys.add(key);
    }
    if (keys.size !== 1) {
      base.alerts.push(keys.size > 1 ? 'ZOOM_AMBIGUOUS_CUSTOMER' : 'ZOOM_CUSTOMER_NOT_IDENTIFIED'); return base;
    }
    const key = [...keys][0], candidates = byCustomer.get(key) ?? [];
    base.customer = displayCustomer(key);
    if (candidates.length !== 1) {
      base.alerts.push(candidates.length > 1 ? 'ZOOM_AMBIGUOUS_RENEWAL_SALES' : 'ZOOM_NO_NATIVE_SALE'); return base;
    }
    return { ...base, sale:candidates[0], customer:candidates[0].clientName, month:monthOf(candidates[0].date)!, matchStatus:'MATCHED_EXACT_CUSTOMER' };
  });
  const allocations: ZoomCustomerAllocation[] = [];
  const purchaseProjection = (p: Placed): ZoomCustomerAllocation['purchases'][number] => ({ sourceId:String(p.purchase.id), number:p.purchase.number ?? null,
    originalMonth:p.originalMonth, destinationMonth:p.month, cost:p.amount === null ? null : euro(p.amount), status:p.status });
  for (const s of nativeSales) {
    const own = placed.filter(p => p.sale?.id === s.id), income = cents(s.base), cost = own.length ? sumCents(own.map(p => p.amount!)) : null;
    const alerts = [...new Set(own.flatMap(p => p.alerts))];
    if (!own.length) alerts.push('ZOOM_SALE_COST_PENDING');
    if (income === null) alerts.push('ZOOM_SALE_INCOME_PENDING');
    const status: ZoomAllocationStatus = !own.length || income === null ? 'PENDIENTE' : own.every(p => p.status === 'REAL') ? 'REAL' : 'ESTIMADO';
    allocations.push({ customer:s.clientName, sale:{ id:s.id, number:s.number, month:monthOf(s.date)! }, purchases:own.map(purchaseProjection),
      originalMonths:[...new Set(own.map(p => p.originalMonth))].sort(), destinationMonth:monthOf(s.date)!, income:income === null ? null : euro(income),
      cost:cost === null ? null : euro(cost), margin:income === null || cost === null ? null : euro(sumCents([income,-cost])), status,
      matchStatus:!own.length ? 'MISSING_PURCHASE' : own.every(p => p.matchStatus === 'MATCHED_EXPLICIT') ? 'MATCHED_EXPLICIT' : 'MATCHED_EXACT_CUSTOMER', alerts });
  }
  for (const p of placed.filter(p => !p.sale)) allocations.push({ customer:p.customer, sale:null, purchases:[purchaseProjection(p)],
    originalMonths:[p.originalMonth], destinationMonth:p.month, income:null, cost:p.amount === null ? null : euro(p.amount), margin:null,
    status:'PENDIENTE', matchStatus:p.matchStatus, alerts:p.alerts });
  const result: ZoomInvoiceCostsByMonth = {};
  for (let i = 1; i <= 12; i++) {
    const month = `${year}-${String(i).padStart(2,'0')}`, own = placed.filter(p => p.month === month), safe = own.filter(p => p.amount !== null);
    const sources = safe.map(p => ({ sourceId:String(p.purchase.id), amount:euro(p.amount!), status:p.status as 'REAL'|'ESTIMADO' }));
    const customerAllocations = allocations.filter(a => a.destinationMonth === month);
    const complete = sales === undefined ? own.length > 0 && safe.length === own.length && safe.every(p => p.status === 'REAL')
      : sources.length > 0 && safe.length === own.length && customerAllocations.length > 0 && customerAllocations.every(a => a.status === 'REAL' && a.sale !== null);
    const alerts = [...new Set(customerAllocations.flatMap(a => a.alerts))];
    if (!sources.length) alerts.push('ZOOM_SUPPLIER_COST_COVERAGE_UNKNOWN');
    result[month] = { cost:sources.length ? euro(sumCents(safe.map(p => p.amount!))) : null,
      knownCost:euro(sumCents(safe.filter(p => p.status === 'REAL').map(p => p.amount!))), sources, complete, customerAllocations, policy:PR18_ZOOM_POLICY, alerts };
  }
  // This compares observed safe invoices only, not unknown/missing invoices or invented zeros.
  const sourceTotal = sumCents(placed.filter(p => p.amount !== null).map(p => p.amount!));
  const outputTotal = sumCents(Object.values(result).flatMap(m => m.sources.map(s => cents(s.amount)!)));
  if (sourceTotal !== outputTotal || Object.values(result).reduce((n,m) => n + m.sources.length,0) !== placed.filter(p => p.amount !== null).length) throw Error('ZOOM_SOURCE_CONSERVATION_FAILED');
  return result;
}
