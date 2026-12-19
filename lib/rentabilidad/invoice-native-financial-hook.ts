/** PRIVATE PREPARATION. Not wired to Production. Inputs must be read by the native
 * reader in its existing RR/RO snapshot; receipts/jobs are NEVER native evidence.
 * Run BEFORE native business-block calculation and seals, not as a DTO overlay. */
type Row = Record<string, any>;
const names = { GOOGLE_WORKSPACE: 'Google Workspace', CLOUD_101: 'Cloud 101', ACENS: 'Acens' } as const;
type Provider = keyof typeof names;
const provider = (value: unknown): Provider | null => {
  const text = String(value ?? '').normalize('NFKC').trim().toUpperCase().replace(/\s+/g, ' ');
  return ({ GOOGLE_WORKSPACE: 'GOOGLE_WORKSPACE', 'GOOGLE WORKSPACE': 'GOOGLE_WORKSPACE', CLOUD_101: 'CLOUD_101', 'CLOUD 101': 'CLOUD_101', ACENS: 'ACENS' } as Record<string, Provider>)[text] ?? null;
};
const parse = (v: any): any => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return null; } };
const fail = (code: string): never => { throw new Error(code); };
const cents = (v: any): bigint => {
  const text = String(v);
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) return fail('INVOICE_NATIVE_MONEY_INVALID');
  const negative = text.startsWith('-'), [whole, fraction = ''] = text.replace(/^-/, '').split('.');
  const n = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'));
  return negative ? -n : n;
};
const euro = (n: bigint): number => { if (!Number.isSafeInteger(Number(n))) return fail('INVOICE_NATIVE_PRECISION'); return Number(n) / 100; };
const amount = (r: Row, key: string): bigint => cents(r[`raw${key[0].toUpperCase()}${key.slice(1)}`] ?? r[key] ?? 0);
const identity = (v: any) => String(v ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
export interface NativeHumanMaterial {
  id: string; provider: Provider; serviceMonth: string; date: string;
  sourceVersion: string; netCents: string; lines: { description: string; netCents: string }[];
}
/** Deliberately no Stage helper dependency. Only exact net EUR, complete human
 * extraction, native VALIDADA/CONTABILIZADA and PDF metadata are accepted. */
export function validateNativeHumanMaterial(rows: Row[]): NativeHumanMaterial[] {
  const out: NativeHumanMaterial[] = [], ids = new Set<string>(), documents = new Set<string>();
  for (const row of rows) {
    const p = provider(row.provider), m = parse(row.datosOcrRaw), detail = parse(row.lineasDetalle), e = m?.extraction;
    if (!p || typeof row.id !== 'string' || !row.id.trim() || !row.number || !row.sourceVersion || row.hasPdf !== true
      || !['VALIDADA', 'CONTABILIZADA'].includes(row.state) || row.quality !== 'VALIDA' || row.nature !== 'FACTURA_RECIBIDA'
      || row.copyOfId || row.identityConflict || row.externalDuplicate || row.confirmingSupport
      || m?.source !== 'HUMAN_PANEL_METADATA_NOT_OCR' || m.currency !== 'EUR' || m.humanVerified !== true || m.netOnly !== true
      || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(m.serviceMonth ?? '') || !/^20\d{2}-\d{2}-\d{2}$/.test(row.date ?? '')
      || e?.humanVerified !== true || e.currency !== 'EUR' || !Array.isArray(e.lines) || !e.lines.length
      || !Array.isArray(detail) || detail.length !== e.lines.length) continue;
    try {
      const net = cents(row.base);
      if (net < BigInt(0) || cents(e.total) !== net) continue;
      let sum = BigInt(0);
      const lines: NativeHumanMaterial['lines'] = [];
      for (let i = 0; i < detail.length; i++) {
        const l = detail[i], expected = e.lines[i], n = cents(expected.netAmount);
        if (n < BigInt(0) || !expected.description?.trim() || l.descripcion !== expected.description || cents(l.importe) !== n
          || l.mesServicio !== m.serviceMonth || l.moneda !== 'EUR' || (l.reference ?? '') !== (expected.reference ?? '')
          || (l.domain ?? '') !== (expected.domain ?? '')) throw Error('INVALID_DETAIL');
        sum += n; lines.push({ description: expected.description, netCents: n.toString() });
      }
      if (sum !== net) continue;
      const key = `${p}:${identity(row.number)}:${row.date}`;
      if (ids.has(row.id) || documents.has(key)) return fail('INVOICE_NATIVE_DUPLICATE_DOCUMENT');
      ids.add(row.id); documents.add(key);
      out.push({ id: row.id, provider: p, serviceMonth: m.serviceMonth, date: row.date,
        sourceVersion: String(row.sourceVersion), netCents: net.toString(), lines });
    } catch (error) {
      if (error instanceof Error && error.message === 'INVOICE_NATIVE_DUPLICATE_DOCUMENT') throw error;
      // Invalid/partial money is not evidence, and must never become REAL.
    }
  }
  return out;
}
/** Preserves all existing confirmed costs. A conflicting existing documentary
 * REAL budget aborts; an identical one is retained byte-for-byte (idempotence).
 * Generic same-provider estimates can be replaced once, never manual pools,
 * foreign payer/component costs or annual Dacast. Missing census stays pending. */
export function projectNativeHumanFinancialMaterial(report: Row, nativeRows: Row[]): Row {
  if (report.mode !== 'real') return report;
  const docs = validateNativeHumanMaterial(nativeRows);
  if (!docs.length) return report;
  const result = structuredClone(report);
  const project = (products: Row[], month: string, clients: Row[] = [], contracts: Row[] = []): void => {
    for (const p of Object.keys(names) as Provider[]) {
      const own = docs.filter(d => d.provider === p && d.serviceMonth === month);
      if (!own.length) continue;
      let product = products.find(r => r.product === names[p]);
      if (!product) { product = { product: names[p], cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, sources: [] }; products.push(product); }
      const sources: Row[] = product.sources ?? [];
      const fresh = own.filter(d => {
        const existing = sources.filter(s => String(s.sourceId ?? '') === d.id || s.source === `factura:${d.id}` || s.source === `factura:${d.id}:cabecera` || String(s.source ?? '').startsWith(`factura:${d.id}:linea:`));
        if (!existing.length) return true;
        if (existing.some(s => s.status !== 'REAL' || String(s.sourceId ?? '') !== d.id || provider(s.provider) !== p || s.component || s.payer && s.payer !== 'IO')
          || new Set(existing.map(s => s.source)).size !== existing.length
          || existing.reduce((a, s) => a + cents(s.amount), BigInt(0)) !== BigInt(d.netCents)) return fail('INVOICE_NATIVE_CONFIRMED_BUDGET_CONFLICT');
        return false;
      });
      if (!fresh.length) continue;
      const generic = sources.filter(s => s.source === 'AUTO_LAST_KNOWN_EXTERNAL' && s.status === 'ESTIMADO'
        && provider(s.provider) === p && !s.sourceId && !s.component && (!s.payer || s.payer === 'IO'));
      const removed = generic.reduce((sum, s) => sum + cents(s.amount), BigInt(0));
      const remaining = amount(product, 'estimatedCost') - removed;
      if (remaining < BigInt(0)) return fail('INVOICE_NATIVE_ESTIMATE_BUDGET_CONFLICT');
      const added = fresh.reduce((sum, d) => sum + BigInt(d.netCents), BigInt(0)), real = amount(product, 'cost') + added;
      const native = fresh.flatMap(d => d.lines.map((line, i) => ({ source: `factura:${d.id}:linea:${i}`, sourceId: d.id,
        provider: names[p], payer: 'IO', amount: euro(BigInt(line.netCents)), status: 'REAL', sourceVersion: d.sourceVersion,
        invoiceDate: d.date, serviceMonth: d.serviceMonth, method: 'documento humano nativo · neto EUR' })));
      Object.assign(product, { cost: euro(real), rawCost: euro(real), knownCost: euro(real), estimatedCost: euro(remaining), rawEstimatedCost: euro(remaining),
        sources: [...sources.filter(s => !generic.includes(s)), ...native], hasCost: true,
        pending: true, pendingCost: true, costPending: true, status: 'ESTIMADO' });
      // Remove only the replaced generic estimate from identified contract sources.
      // Never allocate the invoice through legacy weights; REAL assignments survive.
      const seen = new Set<Row>();
      for (const contract of [...contracts, ...clients.flatMap(c => c.contracts ?? [])]) {
        if (seen.has(contract)) continue; seen.add(contract);
        const old: Row[] = contract.costSources ?? [];
        const removedSources = old.filter(s => generic.some(g => s.source === g.source && s.provider === g.provider
          && (s.payer ?? null) === (g.payer ?? null) && s.status === 'ESTIMADO' && !s.sourceId && !s.component));
        if (!removedSources.length) continue;
        const estimate = amount(contract, 'estimatedCost') - removedSources.reduce((n,s) => n+cents(s.amount),BigInt(0));
        if (estimate < BigInt(0)) return fail('INVOICE_NATIVE_CONTRACT_BUDGET_CONFLICT');
        Object.assign(contract, { estimatedCost:euro(estimate),rawEstimatedCost:euro(estimate),
          costSources:old.filter(s => !removedSources.includes(s)),pending:true,pendingCost:true,costPending:true,margin:null,marginPct:null });
      }
      for (const client of clients) if ((client.contracts ?? []).some((c: Row) => seen.has(c) && c.pendingCost)) {
        const estimate = (client.contracts ?? []).reduce((n: bigint,c: Row) => n+amount(c,'estimatedCost'),BigInt(0));
        Object.assign(client, {estimatedCost:euro(estimate),rawEstimatedCost:euro(estimate),pending:true,pendingCost:true,costPending:true,margin:null,marginPct:null});
      }
    }
  };
  result.products ??= []; project(result.products, result.period, result.clients ?? [], result.contracts ?? []);
  for (const month of result.monthly ?? []) { month.products ??= []; project(month.products, month.month, month.clients ?? [], month.contracts ?? []); }
  // Never declares a publication completed, changes client weights or manufactures source pins.
  return result;
}
/** A prepared projection is NEVER proof of current native publication. This
 * helper only checks source consumption, not authenticity/freshness of a caller's
 * report. The native reader must separately verify current 12-month seals/pins. */
export function hasNativeInvoiceSource(report: Row, invoiceId: string): boolean {
  return !!invoiceId && (report.products ?? []).some((p: Row) => (p.sources ?? []).some((s: Row) => s.status === 'REAL'
    && s.sourceId === invoiceId && String(s.source ?? '').startsWith(`factura:${invoiceId}:`)));
}
export const invoiceFinancialPreparationState = () => ({ publicationCompleted: false as const, status: 'PENDIENTE_PUBLICACION' as const });
