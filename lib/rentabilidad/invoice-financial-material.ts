import { invoiceHumanCoverageValid } from './invoice-helpers';
import { exactReconciliationText, reconciliationInvoiceLines, reconciliationProvider } from './reconciliation';
import { moneyToCents, RentabilidadError } from './types';
import type { ReconciliationProvider } from './reconciliation-types';

type Row = Record<string, any>;
type Query = (sql: string, args?: unknown[]) => Promise<any[]>;
const products: Record<ReconciliationProvider, string> = { ZOOM: 'Zoom', CLOUD_101: 'Cloud 101', ACENS: 'Acens', GOOGLE_WORKSPACE: 'Google Workspace' };
const parse = (value: unknown): any => { try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return null; } };
const integer = (value: unknown): bigint => BigInt(moneyToCents(value));
const euro = (value: bigint): number => { if (!Number.isSafeInteger(Number(value))) throw new RentabilidadError('INVOICE_MATERIAL_PRECISION', 409); return Number(value) / 100; };
const amount = (row: Row, field: string): bigint => {
  const raw = `raw${field[0].toUpperCase()}${field.slice(1)}`, value = Object.hasOwn(row, raw) ? row[raw] : row[field];
  return typeof value === 'number' && Number.isFinite(value) ? integer(value) : BigInt(0);
};

/** Native document evidence only. No receipt/assignment/test-context label can
 * manufacture a source budget. Private metadata is checked locally, not returned. */
export function validatedHumanMaterialInvoices(rows: Row[]): Row[] {
  const valid: Row[] = [], ids = new Set<string>(), documents = new Set<string>();
  for (const row of rows) {
    const provider = reconciliationProvider(row.provider), metadata = parse(row.datosOcrRaw), detail = parse(row.lineasDetalle);
    if (!provider || metadata?.source !== 'HUMAN_PANEL_METADATA_NOT_OCR' || metadata.currency !== 'EUR'
      || metadata.humanVerified !== true || metadata.netOnly !== true || typeof metadata.serviceMonth !== 'string'
      || row.hasPdf !== true || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(metadata.serviceMonth) || !Array.isArray(detail) || !detail.length) continue;
    let coverage = false;
    try { coverage = invoiceHumanCoverageValid(metadata.extraction, String(row.base)); } catch { /* malformed decimals are not evidence */ }
    if (!coverage || detail.length !== metadata.extraction.lines.length || detail.some((line: any, i: number) => {
      const expected = metadata.extraction.lines[i];
      if (!line || typeof line !== 'object' || line.mesServicio !== metadata.serviceMonth || line.moneda !== 'EUR'
        || line.descripcion !== expected.description || (line.reference ?? '') !== (expected.reference ?? '') || (line.domain ?? '') !== (expected.domain ?? '')) return true;
      try { return integer(line.importe) !== integer(expected.netAmount); } catch { return true; }
    })) continue;
    let lines;
    try { lines = reconciliationInvoiceLines(row, provider); } catch { continue; }
    if (!row.id || !row.number || !lines.every(line => line.state === 'REAL' && line.assignable && line.month === metadata.serviceMonth)) continue;
    const identity = `${provider}:${exactReconciliationText(row.number)}:${row.date}`;
    if (ids.has(String(row.id)) || documents.has(identity)) throw new RentabilidadError('INVOICE_MATERIAL_DUPLICATE_DOCUMENT', 409);
    ids.add(String(row.id)); documents.add(identity);
    valid.push({ ...row, materialProvider: provider, serviceMonth: metadata.serviceMonth, materialLines: lines });
  }
  return valid;
}

/** Invoked only inside the native guarded staging reader's existing RR/RO TX.
 * SQL never casts TEXT JSON: malformed metadata is an ignored, unverified source. */
export async function readHumanInvoiceMaterial(query: Query, year: string): Promise<Row[]> {
  if (!/^20\d{2}$/.test(year)) throw new RentabilidadError('INVOICE_MATERIAL_YEAR_INVALID');
  const rows: Row[] = [];
  for (let offset = 0; offset < 100000; offset += 500) {
    const page = await query(`SELECT id,proveedor AS provider,num_factura AS number,fecha::date::text AS date,base::text AS base,concepto AS concept,
      estado::text AS state,calidad::text AS quality,naturaleza_documento::text AS nature,copia_de_id AS "copyOfId",
      conflicto_identidad AS "identityConflict",duplicado_externo AS "externalDuplicate",updated_at::text AS "sourceVersion",
      (nullif(archivo_url,'') IS NOT NULL AND nullif(onedrive_item_id,'') IS NOT NULL AND nullif(onedrive_drive_id,'') IS NOT NULL) AS "hasPdf",
      lineas_detalle AS "lineasDetalle",datos_ocr_raw AS "datosOcrRaw"
      FROM facturas_recibidas WHERE coalesce(archivo_onedrive,'') LIKE 'STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/%'
      ORDER BY id LIMIT 500 OFFSET ${offset}`);
    rows.push(...page);
    if (page.length < 500) return validatedHumanMaterialInvoices(rows).filter(row => row.serviceMonth.startsWith(`${year}-`));
  }
  throw new RentabilidadError('INVOICE_MATERIAL_CENSUS_INCOMPLETE', 409);
}

const documentSource = (source: Row, row: Row): boolean => reconciliationProvider(source.provider) === row.materialProvider
  && !source.component && (!source.payer || source.payer === 'IO')
  && (!source.sourceId || String(source.sourceId) === String(row.id))
  && (source.source === `factura:${row.id}` || source.source === `factura:${row.id}:cabecera`
    || row.materialLines.some((line: Row) => source.source === line.key) || !source.source && String(source.sourceId) === String(row.id));
const genericEstimate = (source: Row, provider: ReconciliationProvider): boolean => source.source === 'AUTO_LAST_KNOWN_EXTERNAL'
  && reconciliationProvider(source.provider) === provider && source.status === 'ESTIMADO' && !source.sourceId && !source.component && (!source.payer || source.payer === 'IO');

/** Substitutes the exact documentary budget or same-provider/month generic
 * estimate ONCE for the whole observed document set. Never a manual Google pool,
 * never consumes another provider/component, and never changes client weights.
 * The reader calls this before native blocks: TOTAL already includes the cost;
 * reconciliation subsequently allocates that sealed budget, not a second cost. */
export function projectHumanInvoiceMaterial(report: Row, invoices: Row[]): Row {
  if (report.mode !== 'real' || !invoices.length) return report;
  const result = structuredClone(report);
  const project = (rows: Row[], month: string, clients: Row[] = [], contracts: Row[] = []): Row[] => {
    const own = invoices.filter(row => row.serviceMonth === month);
    for (const provider of new Set<ReconciliationProvider>(own.map(row => row.materialProvider))) {
      // Zoom has a separate approved sale-placement/documentary reader. It must
      // not be turned into a generic recurring supplier pool by this adapter.
      if (provider === 'ZOOM') continue;
      const docs = own.filter(row => row.materialProvider === provider), name = products[provider];
      let product = rows.find(row => row.product === name);
      if (!product) { product = { product: name, income: null, rawIncome: null, incomePending: true, cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, knownCost: 0, sources: [] }; rows.push(product); }
      const sources: Row[] = Array.isArray(product.sources) ? product.sources : [];
      const replaced = sources.filter(source => docs.some(row => documentSource(source, row)) || genericEstimate(source, provider));
      for (const row of docs) {
        const existing = sources.filter(source => documentSource(source, row));
        const keys = existing.map(source => source.source ?? `factura:${source.sourceId}`);
        if (new Set(keys).size !== keys.length || existing.length > 1 && existing.some(source => !row.materialLines.some((line: Row) => line.key === source.source))) {
          throw new RentabilidadError('INVOICE_MATERIAL_DOCUMENT_BUDGET', 409);
        }
      }
      const realRemoved = replaced.filter(source => source.status === 'REAL').reduce((sum, source) => sum + integer(source.amount), BigInt(0));
      const estimatedRemoved = replaced.filter(source => source.status !== 'REAL').reduce((sum, source) => sum + integer(source.amount), BigInt(0));
      const native = docs.flatMap(row => row.materialLines.map((line: Row) => ({ source: line.key, sourceId: String(row.id), provider: row.provider,
        payer: 'IO', amount: euro(BigInt(line.amountCents)), status: 'REAL', method: 'documento humano nativo · neto EUR · periodo de servicio', invoiceDate: line.invoiceDate, serviceMonth: line.month })));
      const added = native.reduce((sum, source) => sum + integer(source.amount), BigInt(0));
      const real = amount(product, 'cost') - realRemoved + added, estimate = amount(product, 'estimatedCost') - estimatedRemoved;
      Object.assign(product, { cost: euro(real), rawCost: euro(real), knownCost: euro(real), estimatedCost: euro(estimate), rawEstimatedCost: euro(estimate),
        sources: [...sources.filter(source => !replaced.includes(source)), ...native], hasCost: true,
        // Documents prove their own net amount, never full supplier/month census.
        pending: true, pendingCost: true, costPending: true, status: 'ESTIMADO' });
      // A substituted estimate no longer funds proportional client costs. Only
      // its exact generic/provider/IO identity is removed, never another source.
      for (const contract of [...contracts, ...clients.flatMap(client => client.contracts ?? [])]) {
        const old: Row[] = Array.isArray(contract.costSources) ? contract.costSources : [];
        const removed = old.filter(source => replaced.some(reference => genericEstimate(reference, provider)
          && source.source === reference.source && source.provider === reference.provider && (source.payer ?? null) === (reference.payer ?? null)
          && !source.component && !source.sourceId));
        if (!removed.length) continue;
        const estimated = amount(contract, 'estimatedCost') - removed.reduce((sum, source) => sum + integer(source.amount), BigInt(0));
        Object.assign(contract, { estimatedCost: euro(estimated), rawEstimatedCost: euro(estimated),
          costSources: old.filter(source => !removed.includes(source)), pending: true, pendingCost: true, costPending: true, margin: null, marginPct: null });
      }
      for (const client of clients) if ((client.contracts ?? []).some((contract: Row) => contract.pendingCost)) {
        const estimated = euro((client.contracts ?? []).reduce((sum: bigint, contract: Row) => sum + amount(contract, 'estimatedCost'), BigInt(0)));
        Object.assign(client, { estimatedCost: estimated, rawEstimatedCost: estimated, pending: true, pendingCost: true, costPending: true, margin: null, marginPct: null });
      }
    }
    return rows;
  };
  result.products = project(result.products ?? [], result.period, result.clients ?? [], result.contracts ?? []);
  result.monthly = (result.monthly ?? []).map((month: Row) => ({ ...month, products: project(month.products ?? [], month.month, month.clients ?? [], month.contracts ?? []) }));
  return result;
}
