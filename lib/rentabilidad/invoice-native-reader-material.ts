import { validateNativeHumanMaterial, projectNativeHumanFinancialMaterial } from './invoice-native-financial-hook';
type Row = Record<string, any>;
type Query = (sql: string, args?: unknown[]) => Promise<any[]>;
type Pages = (query: Query, sql: string, args?: unknown[]) => Promise<any[]>;
/** Caller has already proved native DB/user/RO identity. No client, transaction,
 * Stage namespace, receipt/job, filesystem locator or network is introduced. */
export async function readNativeHumanRows(query: Query, pages: Pages): Promise<Row[]> {
  return pages(query, `SELECT id,proveedor AS provider,num_factura AS number,fecha::date::text AS date,base::text AS base,
    estado::text AS state,calidad::text AS quality,naturaleza_documento::text AS nature,
    copia_de_id AS "copyOfId",conflicto_identidad AS "identityConflict",duplicado_externo AS "externalDuplicate",
    updated_at::text AS "sourceVersion",
    (nullif(archivo_url,'') IS NOT NULL AND nullif(onedrive_item_id,'') IS NOT NULL AND nullif(onedrive_drive_id,'') IS NOT NULL) AS "hasPdf",
    (coalesce(carpeta_origen,'') ILIKE '%3. Confirming Draxton 2026%' OR coalesce(archivo_onedrive,'') ILIKE '%3. Confirming Draxton 2026%'
      OR coalesce(onedrive_ruta_actual,'') ILIKE '%3. Confirming Draxton 2026%' OR EXISTS(SELECT 1 FROM historial_ubicaciones_facturas_recibidas h
        WHERE h.factura_id=facturas_recibidas.id AND (h.anterior::text ILIKE '%3. Confirming Draxton 2026%' OR h.actual::text ILIKE '%3. Confirming Draxton 2026%'))) AS "confirmingSupport",
    lineas_detalle AS "lineasDetalle",datos_ocr_raw AS "datosOcrRaw"
    FROM facturas_recibidas WHERE datos_ocr_raw LIKE '%HUMAN_PANEL_METADATA_NOT_OCR%'
    ORDER BY id`);
}
const fail = (): never => { throw Error('INVOICE_NATIVE_ANNUAL_BINDING_UNPROVEN'); };
const cents = (v: unknown): bigint => {
  if (!/^-?\d+(\.\d{1,2})?$/.test(String(v))) return fail();
  const s = String(v), negative = s.startsWith('-'), [a,b=''] = s.replace(/^-/,'').split('.');
  const n = BigInt(a)*BigInt(100)+BigInt(b.padEnd(2,'0')); return negative ? -n : n;
};
const money = (p: Row, k: string) => cents(p[`raw${k[0].toUpperCase()}${k.slice(1)}`] ?? p[k] ?? 0);
const evidence = (p: Row) => JSON.stringify((p.sources ?? []).filter((s: Row) => s.status === 'REAL').map((s: Row) =>
  `${String(s.sourceId)}:${cents(s.amount)}`).sort());
const names: Record<string,string> = { GOOGLE_WORKSPACE:'Google Workspace', CLOUD_101:'Cloud 101', ACENS:'Acens' };
/** Public carrier intentionally drops estimate identities. Rehydrate ONLY from
 * the same accepted native report/publication with exact month/product, all three
 * budgets AND documentary evidence. Never treat its aggregate estimate as generic.
 * Missing provenance aborts preparation; it cannot publish a doubled budget. */
export function bindNativeHumanMatrix(enriched: Row, rows: Row[], report: Row, published: readonly Row[]): any {
  const docs = validateNativeHumanMaterial(rows).filter(d => d.serviceMonth.startsWith(`${String(report.period).slice(0,4)}-`));
  if (!docs.length) return enriched;
  const result = structuredClone(enriched), monthly: Row[] = result.monthly ?? [];
  for (const doc of docs) for (const m of monthly) if (m.month !== doc.serviceMonth
    && (m.products ?? []).some((p: Row) => (p.sources ?? []).some((s: Row) => String(s.sourceId ?? '') === doc.id))) return fail();
  const affected = new Set(docs.map(d => `${d.serviceMonth}:${names[d.provider]}`));
  for (const key of affected) {
    const month = key.slice(0,7), name = key.slice(8), m = monthly.filter(m => m.month === month);
    if (m.length !== 1) return fail();
    const legacyMonth = (report.monthly ?? []).find((v: Row) => v.month === month);
    if (legacyMonth?.clients && !m[0].clients) m[0].clients = structuredClone(legacyMonth.clients);
    if (legacyMonth?.contracts && !m[0].contracts) m[0].contracts = structuredClone(legacyMonth.contracts);
    const products: Row[] = m[0].products ??= [], selected = products.filter(p => p.product === name);
    if (selected.length > 1) return fail();
    const p = selected[0];
    if (!p) continue; // Missing supplier census remains pending, never a free contract.
    const candidates = [p, ...(report.monthly ?? []).filter((m: Row) => m.month === month).flatMap((m: Row) => m.products ?? []),
      ...(report.period === month ? report.products ?? [] : []),
      ...published.flatMap(s => (s.payload?.monthly ?? []).filter((m: Row) => m.month === month).flatMap((m: Row) => m.products ?? []))]
      .filter((c: Row) => c.product === name && ['income','cost','estimatedCost'].every(k => money(c,k) === money(p,k)) && evidence(c) === evidence(p));
    const eligible = candidates.filter((c: Row) => {
      const sources: Row[] = c.sources ?? [], estimates = sources.filter(s => s.status === 'ESTIMADO');
      return estimates.reduce((n,s) => n+cents(s.amount),BigInt(0)) === money(p,'estimatedCost')
        && sources.every(s => typeof s.source === 'string' && !!s.source && typeof s.provider === 'string');
    });
    if (!eligible.length) return fail();
    // Different source ledgers with the same aggregate budget are not interchangeable.
    const signatures = new Set(eligible.map(c => JSON.stringify((c.sources ?? []).map((s: Row) =>
      [s.source,s.sourceId ?? null,s.provider,s.payer ?? null,s.component ?? null,s.status,String(s.amount)]).sort())));
    if (signatures.size !== 1) return fail();
    p.sources = structuredClone(eligible[0].sources ?? []);
  }
  // Selected table and annual engine consume identical supplier rows, not two
  // separately hydrated estimates. Preserve unrelated products and dimensions.
  result.products = structuredClone(result.products ?? []);
  const own = monthly.find(m => m.month === report.period);
  for (const p of own?.products ?? []) if (affected.has(`${report.period}:${p.product}`)) {
    const i = result.products.findIndex((v: Row) => v.product === p.product);
    if (i < 0) result.products.push(structuredClone(p)); else result.products[i] = { ...result.products[i], ...structuredClone(p) };
  }
  const validIds = new Set(docs.map(d => d.id));
  return projectNativeHumanFinancialMaterial(result, rows.filter(r => validIds.has(r.id)));
}

/** Preserve all legacy annual presentation for unaffected months/products. Only
 * changed native supplier rows and their exact contract-estimate removals cross
 * into the preseal report. Blocks already consumed the same projected matrix. */
export function nativeHumanPresentation(report: Row, projected: Row): Row {
  const result = structuredClone(report);
  result.products = projected.products;
  result.clients = projected.clients;
  if (projected.contracts) result.contracts = projected.contracts;
  result.monthly = (report.monthly ?? []).map((m: Row) => {
    const next = (projected.monthly ?? []).find((n: Row) => n.month === m.month);
    if (!next) return m;
    const changed = (next.products ?? []).filter((p: Row) => (p.sources ?? []).some((s: Row) => s.method === 'documento humano nativo · neto EUR'));
    if (!changed.length) return m;
    const products = structuredClone(m.products ?? []);
    for (const p of changed) {
      const at = products.findIndex((old: Row) => old.product === p.product);
      if (at < 0) products.push(p); else products[at] = { ...products[at], ...p };
    }
    return { ...m, products, ...(next.clients ? { clients:next.clients } : {}), ...(next.contracts ? { contracts:next.contracts } : {}) };
  });
  return result;
}
