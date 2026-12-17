import { recoverNativeMirrorProjects, type MirrorRow } from './meeting-policy';
import type { BusinessBlocksInput, NativePurchase, NativeSale } from './bloques';
import { isValidatedBusinessPurchase } from './bloques';
import { allocateZoomInvoiceMonthCosts, type ZoomPurchaseRow, type ZoomInvoiceCostsByMonth } from './pr18-zoom';
export type MeetingQuery = (sql: string, args?: unknown[]) => Promise<any[]>;
export async function recoverMeetingMirrors(query: MeetingQuery, invoices: any[]): Promise<any[]> {
  const ids = [...new Set(invoices.filter(s => !s.issued_id && ['52371','53140'].includes(String(s.isp_gestion_id))).map(s => String(s.isp_gestion_id)).filter(id => /^[1-9]\d*$/.test(id)))];
  if (!ids.length) return invoices;
  const mirrors: MirrorRow[] = [];
  for (let offset = 0; offset < 100000; offset += 500) {
    const page = await query(`SELECT e.id AS issued_id,e.id_externo AS isp_id,e.num_factura AS number,e.serie AS series,e.fecha::date::text AS date,
      e.base::text AS base,e.total::text AS total,e.cliente AS client_name,e.cif AS nif,e.proyecto_singular_id AS project_id,e.estado::text AS state,e.factura_isp_id AS native_fk
      FROM facturas_emitidas e WHERE e.id_externo=ANY($1::text[]) ORDER BY e.id LIMIT 500 OFFSET ${offset}`, [ids]);
    mirrors.push(...page);
    if (page.length < 500) return recoverNativeMirrorProjects(invoices, mirrors);
  }
  throw Error('MEETING_MIRROR_CENSUS_INCOMPLETE');
}
type LegacyZoomInvoiceCosts = NonNullable<BusinessBlocksInput['zoomInvoiceCostsByMonth']>;
export function zoomInvoiceMonthCosts(rows: readonly any[], year: string): LegacyZoomInvoiceCosts;
export function zoomInvoiceMonthCosts(rows: readonly ZoomPurchaseRow[], year: string, sales: readonly NativeSale[]): ZoomInvoiceCostsByMonth;
export function zoomInvoiceMonthCosts(rows: readonly any[], year: string, sales?: readonly NativeSale[]) {
  if (sales !== undefined) return allocateZoomInvoiceMonthCosts(rows, year, sales);
  // Compatibility path deliberately unchanged. PR18 must be activated only by
  // the STAGING caller passing sales; no implicit change to other loaders.
  const result: LegacyZoomInvoiceCosts = {};
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row.id || ids.has(String(row.id))) throw Error('ZOOM_DUPLICATE_NATIVE_INVOICE');
    ids.add(String(row.id));
  }
  for (let i = 1; i <= 12; i++) {
    const month = `${year}-${String(i).padStart(2, '0')}`;
    const own = rows.filter(r => String(r.date).slice(0, 7) === month);
    const safe = own.filter(r => !r.copy_of_id && !r.identity_conflict && !r.external_duplicate && r.nature === 'FACTURA_RECIBIDA' && r.state !== 'RECHAZADA' && r.base !== null && r.base !== '' && Number.isFinite(Number(r.base)));
    const purchase = (r: any): NativePurchase => ({ id: r.id, provider: r.provider, base: r.base, state: r.state, quality: r.quality, nature: r.nature });
    const sources = safe.map(r => ({ sourceId: String(r.id), amount: Number(r.base), status: isValidatedBusinessPurchase(purchase(r)) ? 'REAL' as const : 'ESTIMADO' as const }));
    const sum = (values: number[]) => Math.round(values.reduce((s, n) => s + n, 0) * 100) / 100;
    // No observed invoice => unknown supplier coverage, NOT an invented recurring cost or a certified zero.
    result[month] = { cost: safe.length ? sum(safe.map(r => Number(r.base))) : null, knownCost: sum(sources.filter(s => s.status === 'REAL').map(s => s.amount)), sources,
      complete: own.length > 0 && safe.length === own.length && sources.every(s => s.status === 'REAL') };
  }
  return result;
}
/** Sales are opt-in for the STAGING integration. Unchanged callers retain purchase-month
 * placement. Query projects only filename/customer identity, never returns raw OCR. */
export function readZoomInvoiceMonthCosts(query: MeetingQuery, year: string): Promise<LegacyZoomInvoiceCosts>;
export function readZoomInvoiceMonthCosts(query: MeetingQuery, year: string, sales: readonly NativeSale[], humanInvoices?: readonly Record<string, any>[]): Promise<ZoomInvoiceCostsByMonth>;
export async function readZoomInvoiceMonthCosts(query: MeetingQuery, year: string, sales?: readonly NativeSale[], humanInvoices: readonly Record<string, any>[] = []) {
  if (!/^20\d{2}$/.test(year)) throw Error('ZOOM_YEAR_INVALID');
  const rows: ZoomPurchaseRow[] = [];
  const identityProjection = sales === undefined ? '' : `,
      regexp_replace(replace(coalesce(nullif(archivo_onedrive,''),onedrive_ruta_actual,''),chr(92),'/'),'^.*/','') AS original_filename,
      ARRAY(SELECT DISTINCT field.value #>> '{}' FROM jsonb_array_elements(
        (CASE WHEN lineas_detalle IS JSON ARRAY THEN lineas_detalle::jsonb ELSE '[]'::jsonb END)
        || (CASE WHEN datos_ocr_raw IS JSON OBJECT THEN CASE WHEN jsonb_typeof(datos_ocr_raw::jsonb->'lineas')='array'
          THEN datos_ocr_raw::jsonb->'lineas' ELSE '[]'::jsonb END ELSE '[]'::jsonb END)
      ) AS line(value) CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(line.value)='object' THEN line.value ELSE '{}'::jsonb END) AS field(key,value)
      WHERE lower(regexp_replace(field.key,'[ _-]+','','g')) IN ('cliente','client','customer','clientefinal','referencia','reference')
        AND jsonb_typeof(field.value)='string' AND btrim(field.value #>> '{}')<>'' LIMIT 100) AS customer_hints`;
  for (let offset = 0; offset < 100000; offset += 500) {
    const page = await query(`SELECT id,proveedor AS provider,num_factura AS number,fecha::date::text AS date,base::text AS base,estado::text AS state,
      calidad::text AS quality,naturaleza_documento::text AS nature,copia_de_id AS copy_of_id,conflicto_identidad AS identity_conflict,duplicado_externo AS external_duplicate${identityProjection}
      FROM facturas_recibidas WHERE fecha >= $1::date AND fecha < $2::date
      AND btrim(regexp_replace(lower(proveedor),'[^a-z0-9]+',' ','g')) IN ('west telco','westelco','west telco europe','west telco europa s l')
      ORDER BY id LIMIT 500 OFFSET ${offset}`, [`${year}-01-01`, `${Number(year) + 1}-01-01`]);
    rows.push(...page);
    if (page.length < 500) {
      if (sales === undefined) return zoomInvoiceMonthCosts(rows, year);
      // Reader-owned validated documents only. Replace fiscal-date copies by ID,
      // retaining the approved exact-customer/native-sale placement policy.
      const human = humanInvoices.filter(row => row.materialProvider === 'ZOOM' && row.serviceMonth.startsWith(`${year}-`));
      const ids = new Set(human.map(row => String(row.id)));
      const purchases = [...rows.filter(row => !ids.has(String(row.id))), ...human.map(row => ({ id: String(row.id), provider: row.provider === 'Zoom' ? 'West Telco' : row.provider,
        number: row.number, date: `${row.serviceMonth}-01`, base: row.base, state: row.state, quality: row.quality, nature: row.nature,
        copy_of_id: row.copyOfId, identity_conflict: row.identityConflict, external_duplicate: row.externalDuplicate,
        customer_hints: row.materialLines.map((line: any) => line.reference).filter((value: any) => typeof value === 'string') }))];
      return zoomInvoiceMonthCosts(purchases, year, sales);
    }
  }
  throw Error('ZOOM_INVOICE_CENSUS_INCOMPLETE');
}
/** Safe capture is financial-only. Never return the caller's arbitrary report payload, contracts staff,
 * configuration, OCR or payroll. A detached clone ensures the callback cannot mutate the engine input. */
export function captureBusinessBlocksInput(input: BusinessBlocksInput): BusinessBlocksInput {
  const pick = (row: any, keys: string[]) => Object.fromEntries(keys.filter(k => Object.hasOwn(row ?? {}, k)).map(k => [k, row[k]]));
  const product = (p: any) => ({ ...pick(p, ['product','income','rawIncome','cost','rawCost','estimatedCost','rawEstimatedCost','pending','incomePending','pendingCost','costPending','hasCost','costKnown','status','knownIncome','knownCost','incomeOneOff']), sources: (p.sources ?? []).map((s: any) => pick(s,['sourceId','amount','status'])) });
  const report = { ...pick(input.report, ['period','mode','generatedAt']), references: (input.report.references ?? []).filter((r: any) => r.key === 'draxton:billing:20261202:noviembre').map((r: any) => ({ ...pick(r, ['key','schema','enabled']), projects: (r.projects ?? []).map((p: any) => pick(p, ['invoiceNumber','date','base'])) })),
    monthly: (input.report.monthly ?? []).map((m: any) => ({ month: m.month, ...(m.imputaciones ? { imputaciones: { totals: pick(m.imputaciones.totals, ['poolCents']), blockPools: pick(m.imputaciones.blockPools, ['ioTelecomCents','draxtonGroupCents']) } } : {}), ...(m.serviceDevengo ? { serviceDevengo: { products: (m.serviceDevengo.products ?? []).map((p: any) => pick(p, ['product','knownLegacyIncome','knownLegacyCost','knownLegacyEstimatedCost','knownLegacyExcludedAnalyticIncome'])) } } : {}), products: (m.products ?? []).map(product) })) };
  // All other fields originate in the explicitly projected reader, not in an arbitrary report.
  const result = { ...input, report, contractsByMonth: Object.fromEntries(Object.entries(input.contractsByMonth).map(([month, rows]) => [month, rows.map(r => pick(r, ['product','contractCode','ggccId','income','rawIncome','cost','rawCost','estimatedCost','rawEstimatedCost','hasCost','pendingCost','businessIdentity']))])), draxtonMetricsByMonth: Object.fromEntries(Object.entries(input.draxtonMetricsByMonth ?? {}).map(([month, row]) => [month, pick(row, ['income','cost','knownCost','state'])])) }; 
  return JSON.parse(JSON.stringify(result));
}
