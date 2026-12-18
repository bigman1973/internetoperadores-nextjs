import { readDraxtonFinancialCosts, applyDraxtonFinancialCosts } from './draxton-financial-cost-reader';
import { recoverMeetingMirrors, readZoomInvoiceMonthCosts, captureBusinessBlocksInput } from './meeting-reader';
import { buildBusinessBlocks, type BusinessBlocks, type BusinessBlocksInput, type NativeSale, type NativePurchase, type NativeLink } from './bloques';
import { projectEstimatedPublicPersonal, reviewedDraxtonOneOff } from './bloques-public-year';
import { pr18ReviewedCrossMirrorSql } from './pr18-invoice-policy';
import { readNativeSalesCursorPages } from './native-sales-cursor';
import { readInstallationRules } from './instalaciones-estimacion-store';
import { effectiveInstallationRule, type InstallationRuleVersion } from './instalaciones-estimacion';
import { validateMaterialPlan } from './instalaciones-material-core';
import { readHumanInvoiceMaterial, projectHumanInvoiceMaterial } from './invoice-financial-material';
import { sourceHash } from './types';
export type { BusinessBlocks } from './bloques';
export type { BusinessInstallationSubgroup, BusinessInstallationSubgroupId } from './bloques';

/** No connection/client import before this proof. NODE_ENV alone is never sufficient. */
export function businessBlocksStageConfigured(env: Record<string, string | undefined> = process.env): boolean {
  if (env.FINANCE_STAGING_SANDBOX !== '1' || env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.IO_PRODUCTION_READ_ONLY === '1') return false;
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    return ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === 'yamanote.proxy.rlwy.net' && url.port === '34880'
      && url.pathname === '/io_staging_finanzas' && decodeURIComponent(url.username) === 'io_staging_finanzas';
  } catch { return false; }
}
export type BusinessBlocksReadQuery = (sql: string, args?: unknown[]) => Promise<any[]>;
export function assertBusinessBlocksSelect(sql: string): void {
  if (!/^SELECT\b/i.test(sql.trim()) || !/\bLIMIT\s+\d+/i.test(sql) || /;|\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY|CALL)\b/i.test(sql) || /SELECT\s+\*/i.test(sql)) throw Error('BUSINESS_BLOCKS_SELECT_ONLY');
}
async function pages(query: BusinessBlocksReadQuery, sql: string, args: unknown[] = []) {
  const all: any[] = [];
  for (let offset = 0; offset < 100000; offset += 500) {
    const statement = `${sql} LIMIT 500 OFFSET ${offset}`; assertBusinessBlocksSelect(statement);
    const page = await query(statement, args); all.push(...page);
    if (page.length < 500) return all;
  }
  throw Error('BUSINESS_BLOCKS_CENSUS_INCOMPLETE');
}
const nullableDate = (v: unknown): string | null => v === null || v === undefined ? null : String(v).slice(0, 10);
const selectedContracts = (report: any) => report.contracts ?? (report.clients ?? []).flatMap((c: any) => c.contracts ?? []);
const sourceIds = (report: any) => [...new Set<string>((report.monthly ?? []).flatMap((m: any) => (m.products ?? []).flatMap((p: any) => (p.sources ?? []).filter((s: any) => s.status === 'REAL' && s.sourceId).map((s: any) => String(s.sourceId)))))];

// Keep in step with the editor census: document numbers are not native identity.
const identityNif = (field: string) => `regexp_replace(upper(coalesce(${field},'')),'[^A-Z0-9]','','g')`;
const identityName = (field: string) => `btrim(regexp_replace(upper(coalesce(${field},'')),'[[:space:]]+',' ','g'))`;
const sameInvoiceCustomer = (leftNif: string, leftName: string, rightNif: string, rightName: string) => {
  const a = identityNif(leftNif), b = identityNif(rightNif), name = identityName(leftName), otherName = identityName(rightName);
  return `((${a}<>'' AND ${b}<>'' AND ${a}=${b}) OR ((${a}='' OR ${b}='') AND ${name}<>'' AND ${name}=${otherName}))`;
};
const nativeMirrorIdentity = (issued: string) => `(${issued}.id_externo=f.isp_gestion_id::text
  OR (${issued}.num_factura=f.numero_documento AND coalesce(${issued}.serie,'')=f.serie_factura AND ${issued}.fecha::date=f.fecha
    AND ${sameInvoiceCustomer(`${issued}.cif`, `${issued}.cliente`, 'f.nif_cif', 'f.nombre_completo')}))`;
const nativeMirrorConflict = (issued: string) => `(${issued}.num_factura<>f.numero_documento OR ${issued}.fecha::date<>f.fecha OR ${issued}.base::numeric<>f.base OR round(${issued}.total::numeric,2)<>f.total
  OR (${issued}.serie IS NOT NULL AND ${issued}.serie<>f.serie_factura)
  OR NOT ${sameInvoiceCustomer(`${issued}.cif`, `${issued}.cliente`, 'f.nif_cif', 'f.nombre_completo')})`;

/** Adapter entry for deterministic reader tests/extractors. Requires validated runtime metadata BEFORE any business query.
 * Caller must also validate the connection URL before creating a connection, and start a READ ONLY transaction.
 * No users/sessions, OCR, payrolls, secrets or complete snapshot payloads are read or returned.
 */
export async function readBusinessBlocksSource(query: BusinessBlocksReadQuery, report: any, simulatedRules?: InstallationRuleVersion[], expectedReadOnly: 'on' | 'off' = 'on', captureInput?: (input: BusinessBlocksInput) => void, captureProjection?: (report: any) => void): Promise<BusinessBlocks> {
  const period = String(report?.period ?? '');
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(period) || report?.mode === 'contratado') throw Error('BUSINESS_BLOCKS_REPORT_INVALID');
  const identitySql = "SELECT current_database() AS db,current_user AS usuario,current_setting('transaction_read_only') AS readonly LIMIT 1";
  assertBusinessBlocksSelect(identitySql);
  const identity = await query(identitySql);
  if (identity.length !== 1 || identity[0].db !== 'io_staging_finanzas' || identity[0].usuario !== 'io_staging_finanzas' || identity[0].readonly !== expectedReadOnly) throw Error('BUSINESS_BLOCKS_STAGING_REQUIRED');
  // PR22 is a staging-only attribution over the accepted monthly sales/cost pools.
  // The same RR snapshot and version history feed live reads and cache preparation.
  const { readRedComponentesProjection } = await import('./red-componentes-store');
  report = await readRedComponentesProjection(query, report);
  const start = `${period.slice(0, 4)}-01-01`, end = `${Number(period.slice(0, 4)) + 1}-01-01`;
  // Only this native PK-ordered census uses keyset. Preserve every selected column,
  // mirror identity/conflict predicate and the caller's existing RO transaction.
  let invoices = await readNativeSalesCursorPages(query, `SELECT f.id AS native_id,f.isp_gestion_id,f.numero_documento AS number,f.serie_factura AS series,f.fecha::text AS date,f.nombre_completo AS client_name,f.nif_cif AS nif,f.id_cliente AS id_cliente,f.codigo_cliente AS client_code,f.base::text AS base,f.total::text AS total,
    e.id AS issued_id,e.estado::text AS state,e.proyecto_singular_id AS project_id,
    ((e.id IS NOT NULL AND ${nativeMirrorConflict('e')})
      OR EXISTS (SELECT 1 FROM facturas_emitidas m WHERE m.factura_isp_id IS NULL
        AND ${nativeMirrorIdentity('m')} AND ${nativeMirrorConflict('m')} AND NOT ${pr18ReviewedCrossMirrorSql('f', 'm')})) AS identity_conflict
    FROM facturas f LEFT JOIN facturas_emitidas e ON e.factura_isp_id=f.id
    WHERE f.fecha >= $1::date AND f.fecha < $2::date ORDER BY f.id`, [start, end], assertBusinessBlocksSelect);
  invoices = await recoverMeetingMirrors(query, invoices);
  // Native issued-only sales are allowed; never add a mirror alongside its Factura FK.
  const issuedOnly = await pages(query, `SELECT e.id AS issued_id,e.num_factura AS number,e.serie AS series,e.fecha::date::text AS date,e.cliente AS client_name,NULL::integer AS id_cliente,e.base::text AS base,e.total::text AS total,e.estado::text AS state,e.proyecto_singular_id AS project_id,
    (upper(coalesce(e.origen_sistema,''))='ISPGESTION' OR EXISTS (SELECT 1 FROM facturas_emitidas d WHERE d.id<>e.id AND (
      (nullif(e.id_externo,'') IS NOT NULL AND d.id_externo=e.id_externo)
      OR (d.num_factura=e.num_factura AND coalesce(d.serie,'')=coalesce(e.serie,'') AND d.fecha::date=e.fecha::date
        AND ${sameInvoiceCustomer('d.cif', 'd.cliente', 'e.cif', 'e.cliente')})))) AS identity_conflict
    FROM facturas_emitidas e WHERE e.factura_isp_id IS NULL AND e.fecha >= $1::date AND e.fecha < $2::date
      AND NOT EXISTS (SELECT 1 FROM facturas f WHERE ${nativeMirrorIdentity('e')}) ORDER BY e.id`, [start, end]);
  // Global graph includes outside-year allocations: otherwise the same purchase could exceed 100% invisibly.
  const linkRows = await pages(query, 'SELECT id,factura_recibida_id AS purchase_id,factura_emitida_id AS issued_id,porcentaje::text AS percentage FROM vinculaciones_facturas ORDER BY id');
  const links: NativeLink[] = linkRows.map(l => ({ id: l.id, purchaseId: l.purchase_id, issuedId: l.issued_id, percentage: l.percentage }));
  const components = await pages(query, `SELECT c.id,c.factura_emitida_id AS issued_id,c.tipo AS type,c.base::text AS base FROM componentes_venta_servicio c
    JOIN facturas_emitidas e ON e.id=c.factura_emitida_id WHERE e.fecha >= $1::date AND e.fecha < $2::date ORDER BY c.id`, [start, end]);
  const references = await pages(query, `SELECT r.id,r.factura_emitida_id AS issued_id FROM proveedores_venta_referencia r
    JOIN facturas_emitidas e ON e.id=r.factura_emitida_id WHERE e.fecha >= $1::date AND e.fecha < $2::date ORDER BY r.id`, [start, end]);
  const ggcc = await pages(query, 'SELECT id,tipo AS type,estado AS state,fecha_inicio_servicio::text AS service_start,fecha_inicio::text AS start,fecha_fin::text AS finish FROM contratos_draxton ORDER BY id');
  // Group society IDs are not GGCC contract IDs. cliente_web_id is not the ISP
  // id_cliente on invoices: bridge it through the existing native customer map.
  // Include historical/inactive societies too: this is invoice identity, not an
  // active-contract revenue allocation. Only native names become exact aliases.
  const companies = await pages(query, `SELECT g.id,g.nombre AS name,c.isp_gestion_id AS isp_client_id
    FROM empresas_grupo_draxton g LEFT JOIN clientes_web c ON c.id=g.cliente_web_id ORDER BY g.id`);
  const draxtonCompanies: NonNullable<BusinessBlocksInput['draxtonCompanies']> = companies.map(c => ({
    id: String(c.id), name: typeof c.name === 'string' ? c.name : '',
    idCliente: /^\d+$/.test(String(c.isp_client_id)) && Number.isSafeInteger(Number(c.isp_client_id)) && Number(c.isp_client_id) > 0
      ? Number(c.isp_client_id) : null,
  }));
  // Same supplier reference used by Production's monthly GGCC module, without private staff/payroll reads.
  const suppliers = await pages(query, `SELECT id,contrato_cliente_id AS contract_id,importe_mensual::text AS amount,estado AS state,
    fecha_inicio_servicio::text AS service_start,fecha_inicio::text AS start,fecha_fin::text AS finish
    FROM contratos_proveedor_draxton ORDER BY id`);
  // Only selected IT contract identities/income and already-public aggregate Draxton metric. No private personal rows.
  const snapshotSql = `SELECT DISTINCT ON (s.month) s.id,s.month,s.version,
    (SELECT jsonb_agg(jsonb_build_object('contractCode',r->'contractCode','ggccId',r->'ggccId','product',r->'product','income',r->'income','rawIncome',coalesce(r->'rawIncome',r->'income'),
      'cost',r->'cost','rawCost',r->'rawCost','estimatedCost',r->'estimatedCost','pendingCost',r->'pendingCost','hasCost',r->'hasCost',
      'businessIdentity',CASE WHEN nullif(r->>'clientName','') IS NOT NULL AND r->>'clientName' NOT IN ('Cliente sin identificar','Sin identificar') AND r->>'ggccId' IS NULL THEN 'IT_EXTERNO' ELSE NULL END))
      FROM jsonb_array_elements(coalesce(s.payload->'contracts','[]'::jsonb)) r WHERE r->>'product'='Servicios IT') AS contracts,
    (SELECT jsonb_agg(jsonb_build_object('product',p->'product','income',coalesce(p->'rawIncome',p->'income'),'cost',coalesce(p->'rawCost',p->'cost'),
      'sources',(SELECT jsonb_agg(jsonb_build_object('sourceId',c->'sourceId','amount',c->'amount','status',c->'status'))
        FROM jsonb_array_elements(coalesce(p->'sources','[]'::jsonb)) c WHERE c->>'status'='REAL' AND c->>'sourceId' IS NOT NULL)))
      FROM jsonb_array_elements(coalesce(s.payload->'products','[]'::jsonb)) p) AS product_sources,
    (SELECT jsonb_agg(jsonb_build_object('product',p->'product','rawIncome',coalesce(p->'rawIncome',p->'income'),
      'rawCost',coalesce(p->'rawCost',p->'cost'),'rawEstimatedCost',coalesce(p->'rawEstimatedCost',p->'estimatedCost'),
      'pending',p->'pending','incomeOneOff',p->'incomeOneOff'))
      FROM jsonb_array_elements(coalesce((SELECT c.payload->'products' FROM rentabilidad_snapshots c
        WHERE c.month=s.month AND NOT (c.payload ? 'serviceDevengo') AND coalesce(c.payload->>'mode','real')<>'contratado'
        ORDER BY c.version DESC,c.id LIMIT 1),'[]'::jsonb)) p) AS comparison_products,
    (SELECT jsonb_build_object('poolCents',c.payload#>'{imputaciones,totals,poolCents}',
      'ioTelecomCents',c.payload#>'{imputaciones,blockPools,ioTelecomCents}',
      'draxtonGroupCents',c.payload#>'{imputaciones,blockPools,draxtonGroupCents}')
      FROM rentabilidad_snapshots c WHERE c.month=s.month AND NOT (c.payload ? 'serviceDevengo')
        AND coalesce(c.payload->>'mode','real')<>'contratado' ORDER BY c.version DESC,c.id LIMIT 1) AS comparison_personal,
    (s.payload->'businessBlockMonthlyCosts')->s.month AS monthly_contract_cost,
    jsonb_build_object('income',s.payload#>'{consolidated,draxtonGroup,income}','cost',s.payload#>'{consolidated,draxtonGroup,cost}',
      'knownCost',s.payload#>'{consolidated,draxtonGroup,knownCost}','state',s.payload#>'{consolidated,draxtonGroup,state}') AS draxton
    FROM rentabilidad_snapshots s WHERE s.month >= $1 AND s.month < $2
    ORDER BY s.month,CASE WHEN s.kind='PROYECCION' THEN 0 ELSE 1 END,s.version DESC LIMIT 12`;
  assertBusinessBlocksSelect(snapshotSql);
  const snapshots = await query(snapshotSql, [`${period.slice(0, 4)}-01`, `${Number(period.slice(0, 4)) + 1}-01`]);
  // One public annual matrix for every selected month. Old January/August photos
  // must not discard monthly GGCC costs already projected in a later year photo.
  // Closed JSON projection only: never fetch payroll, employees or private config.
  const yearSql = `SELECT s.id,s.month,s.version,s.source_hash,
    s.payload->'businessBlockMonthlyCosts' AS monthly_costs,
    (SELECT jsonb_agg(jsonb_build_object('month',m->'month','serviceDevengo',jsonb_build_object('products',
      (SELECT jsonb_agg(jsonb_build_object('product',d->'product','knownLegacyIncome',d->'knownLegacyIncome',
        'knownLegacyCost',d->'knownLegacyCost','knownLegacyEstimatedCost',d->'knownLegacyEstimatedCost',
        'knownLegacyExcludedAnalyticIncome',d->'knownLegacyExcludedAnalyticIncome'))
        FROM jsonb_array_elements(coalesce(m#>'{serviceDevengo,products}','[]'::jsonb)) d)), 'products',
      (SELECT jsonb_agg(jsonb_build_object('product',p->'product','rawIncome',coalesce(p->'rawIncome',p->'income'),
        'rawCost',coalesce(p->'rawCost',p->'cost'),'rawEstimatedCost',coalesce(p->'rawEstimatedCost',p->'estimatedCost'),
        'pending',p->'pending','pendingCost',p->'pendingCost','costPending',p->'costPending','status',p->'status',
        'knownIncome',p->'knownIncome','knownCost',p->'knownCost','hasCost',p->'hasCost','incomeOneOff',p->'incomeOneOff',
        'sources',(SELECT jsonb_agg(jsonb_build_object('sourceId',c->'sourceId','amount',c->'amount','status',c->'status'))
          FROM jsonb_array_elements(coalesce(p->'sources','[]'::jsonb)) c)))
        FROM jsonb_array_elements(coalesce(m->'products','[]'::jsonb)) p)))
      FROM jsonb_array_elements(coalesce(s.payload->'monthly','[]'::jsonb)) m) AS annual_monthly,
    (SELECT jsonb_agg(jsonb_build_object('key',r->'key','enabled',r->'enabled','schema',r->'schema','projects',
      (SELECT jsonb_agg(jsonb_build_object('invoiceNumber',p->'invoiceNumber','date',p->'date','base',p->'base'))
        FROM jsonb_array_elements(coalesce(r->'projects','[]'::jsonb)) p)))
      FROM jsonb_array_elements(coalesce(s.payload->'references','[]'::jsonb)) r
      WHERE r->>'key'='draxton:billing:20261202:noviembre' AND r->>'schema'='draxton-billing-supplement-20261202-v1') AS project_references,
    (SELECT jsonb_agg(jsonb_build_object('contractCode',c->'contractCode','product',c->'product',
      'description',c->'description','tariff',c->'tariff'))
      FROM jsonb_array_elements(coalesce(s.payload->'contracts','[]'::jsonb)) c) AS scope_contracts
    FROM rentabilidad_snapshots s WHERE s.month >= $1 AND s.month < $2 AND s.kind='PROYECCION'
      AND jsonb_typeof(s.payload->'businessBlockMonthlyCosts')='object'
    ORDER BY s.created_at DESC,s.version DESC,s.id DESC LIMIT 1`;
  assertBusinessBlocksSelect(yearSql);
  const yearRows = await query(yearSql, [`${period.slice(0, 4)}-01`, `${Number(period.slice(0, 4)) + 1}-01`]);
  const year = yearRows.find(r => Array.isArray(r.annual_monthly) && r.monthly_costs && typeof r.monthly_costs === 'object');
  const annualMonthly = year?.annual_monthly ?? report.monthly ?? [];
  const enrichedReport = { ...report, references: year ? year.project_references ?? [] : report.references,
    monthly: annualMonthly.map((m: any) => ({ ...m, products: (m.products ?? []).map((p: any) => {
    if (Object.prototype.hasOwnProperty.call(p, 'sources')) return p;
    const native = (snapshots.find(s => s.month === m.month)?.product_sources ?? []).find((n: any) => n.product === p.product);
    // A later native snapshot cannot silently substitute costs of the accepted report matrix.
    const rawValue = (o: any, key: string) => Object.prototype.hasOwnProperty.call(o, `raw${key[0].toUpperCase()}${key.slice(1)}`) ? o[`raw${key[0].toUpperCase()}${key.slice(1)}`] : o[key];
    return native && rawValue(p, 'income') === native.income && rawValue(p, 'cost') === native.cost ? { ...p, sources: native.sources ?? [] } : { ...p, pending: true };
  }) })) };
  // New panel documents need not exist in any old snapshot. Read their exact
  // validated native evidence inside this same guarded staging snapshot BEFORE
  // calculating blocks; reconciliation must still consume a sealed native pool.
  const humanInvoices = await readHumanInvoiceMaterial(query, period.slice(0, 4));
  report = projectHumanInvoiceMaterial(report, humanInvoices);
  const materialReport = projectHumanInvoiceMaterial(enrichedReport, humanInvoices);
  const neededPurchases = [...new Set([...links.map(l => l.purchaseId), ...sourceIds(materialReport), ...humanInvoices.map(row => String(row.id))])];
  const purchaseRows = neededPurchases.length ? await pages(query, `SELECT id,proveedor AS provider,num_factura AS number,base::text AS base,estado::text AS state,calidad::text AS quality,naturaleza_documento::text AS nature,
    copia_de_id AS copy_of_id,conflicto_identidad AS identity_conflict,duplicado_externo AS external_duplicate
    FROM facturas_recibidas WHERE id=ANY($1::text[]) ORDER BY id`, [neededPurchases]) : [];
  const purchases: NativePurchase[] = purchaseRows.map(p => ({ id: p.id, provider: p.provider, number: p.number, base: p.base, state: p.state, quality: p.quality, nature: p.nature, copyOfId: p.copy_of_id, identityConflict: p.identity_conflict, externalDuplicate: p.external_duplicate }));
  const contractsByMonth: Record<string, any[]> = Object.fromEntries(snapshots.map(s => [s.month, s.contracts ?? []]));
  const current = selectedContracts(report);
  if (!year && current.length) contractsByMonth[period] = current.filter((c: any) => c.product === 'Servicios IT').map((c: any) => ({ product: c.product, contractCode: c.contractCode, ggccId: c.ggccId, income: c.income,
    cost: c.cost, ...(Object.prototype.hasOwnProperty.call(c, 'rawCost') ? { rawCost: c.rawCost } : {}), estimatedCost: c.estimatedCost, hasCost: c.hasCost, pendingCost: c.pendingCost,
    businessIdentity: !c.ggccId && c.clientName && !['Cliente sin identificar', 'Sin identificar'].includes(c.clientName) ? 'IT_EXTERNO' : undefined,
    ...(Object.prototype.hasOwnProperty.call(c, 'rawIncome') ? { rawIncome: c.rawIncome } : {}) }));
  const draxtonMetricsByMonth: Record<string, any> = Object.fromEntries(snapshots.map(s => [s.month, s.draxton]));
  if (report.consolidated?.draxtonGroup ?? report.summary?.draxtonGroup) draxtonMetricsByMonth[period] = report.consolidated?.draxtonGroup ?? report.summary?.draxtonGroup;
  const draxtonMonthlyCostsByMonth: NonNullable<BusinessBlocksInput['draxtonMonthlyCostsByMonth']> = {};
  const costs = { ...Object.fromEntries(snapshots.map(s => [s.month, s.monthly_contract_cost])), ...(report.businessBlockMonthlyCosts ?? {}), ...(year?.monthly_costs ?? {}) };
  for (const [month, value] of Object.entries(costs)) {
    const row = value as any;
    if (!month.startsWith(`${period.slice(0, 4)}-`) || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !row
      || row.includesInternetDraxton !== false || row.includesCommercialCommission !== true || row.includesSharedPersonalPool !== false
      || typeof row.complete !== 'boolean' || !(row.cost === null || typeof row.cost === 'number' && Number.isFinite(row.cost))) continue;
    draxtonMonthlyCostsByMonth[month] = { cost: row.cost, knownCost: typeof row.knownCost === 'number' && Number.isFinite(row.knownCost) ? row.knownCost : 0,
      complete: row.complete, includesInternetDraxton: false, includesCommercialCommission: true, includesSharedPersonalPool: false };
  }
  const comparisonProductsByMonth = Object.fromEntries(snapshots.map(s => [s.month, s.comparison_products ?? []]));
  const comparisonPersonalByMonth = Object.fromEntries(snapshots.map(s => [s.month, s.comparison_personal ?? {}]));
  const publicContracts = year ? await pages(query, `SELECT v.stable_key,
    coalesce(v.payload->>'contractCode',v.payload->>'codigoContratoIsp') AS "contractCode",
    coalesce(v.payload->>'product',v.payload->>'productoId') AS product,
    coalesce(v.payload->>'description',v.payload->>'descripcion') AS description,
    coalesce(v.payload->>'tariff',v.payload->>'tarifa') AS tariff,
    coalesce(v.payload->>'startDate',v.payload->>'fechaAlta') AS "startDate",
    coalesce(v.payload->>'endDate',v.payload->>'fechaBaja') AS "endDate",
    coalesce(v.payload->'active',v.payload->'activo') AS active FROM rentabilidad_versiones v
    WHERE v.kind='contract' AND NOT EXISTS (SELECT 1 FROM rentabilidad_versiones newer
      WHERE newer.kind=v.kind AND newer.stable_key=v.stable_key AND newer.version>v.version)
    ORDER BY v.stable_key`) : [];
  const publicPersonalByMonth = projectEstimatedPublicPersonal(enrichedReport.monthly, publicContracts, year?.scope_contracts ?? []);
  const active = (r: any, month: string) => {
    const first = `${month}-01`, last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const start = nullableDate(r.service_start ?? r.start), finish = nullableDate(r.finish);
    return String(r.state ?? '').toLowerCase() === 'activo' && (!start || start <= last) && (!finish || finish >= first);
  };
  const draxtonSupplierCostsByMonth = Object.fromEntries((report.monthly ?? []).map((m: any) => {
    const ids = new Set(ggcc.filter(g => active(g, m.month) && !/internet|teleco/i.test(g.type ?? '')).map(g => g.id));
    const rows = suppliers.filter(s => ids.has(s.contract_id) && active(s, m.month));
    const values = rows.map(s => s.amount == null || s.amount === '' || !Number.isFinite(Number(s.amount)) ? null : Number(s.amount));
    const knownAmount = Math.round(values.reduce<number>((sum, v) => sum + (v ?? 0), 0) * 100) / 100;
    return [m.month, { amount: rows.length && values.every(v => v !== null) ? knownAmount : null, knownAmount }];
  }));
  const analyticalRows = await pages(query, `SELECT l.factura_isp_id AS native_id,l.mes_servicio AS month,l.importe_base_decimal AS amount,l.codigo_contrato_isp AS contract_code,
    coalesce(l.payload->>'product',l.payload->>'producto') AS product,
    coalesce(l.payload->>'concept',l.payload->>'concepto','') AS concept
    FROM rentabilidad_lineas l WHERE l.factura_isp_id IS NOT NULL AND l.mes_servicio >= $1 AND l.mes_servicio < $2 ORDER BY l.id`, [`${period.slice(0, 4)}-01`, `${Number(period.slice(0, 4)) + 1}-01`]);
  const analyticalSalesByMonth: NonNullable<BusinessBlocksInput['analyticalSalesByMonth']> = {};
  for (const row of analyticalRows) {
    const amount = row.amount == null || row.amount === '' ? null : Number(row.amount);
    if (!row.product || amount === null || !Number.isFinite(amount)) continue;
    (analyticalSalesByMonth[row.month] ??= []).push({ saleId: `factura:${row.native_id}`, product: row.product, income: amount, contractCode: row.contract_code,
      oneOff: /instalaci[oó]n|puntual|setup|alta [uú]nica/i.test(row.concept) });
  }
  // Presence/absence of native invoice FK is a coverage fact, not a proof that a particular header is disjoint.
  const lineCoverageSql = `SELECT count(id)::int AS count,count(factura_isp_id)::int AS invoice_fk_count FROM rentabilidad_lineas WHERE mes_servicio >= $1 AND mes_servicio < $2 LIMIT 1`;
  assertBusinessBlocksSelect(lineCoverageSql); await query(lineCoverageSql, [`${period.slice(0, 4)}-01`, `${Number(period.slice(0, 4)) + 1}-01`]);
  const sales: NativeSale[] = [...invoices, ...issuedOnly].map(s => {
    const cs = components.filter(c => c.issued_id === s.issued_id), project = cs.filter(c => c.type === 'PROYECTO');
    const entireProject = project.length > 0 && cs.every(c => c.type === 'PROYECTO') && Math.round(project.reduce((sum, c) => sum + Number(c.base), 0) * 100) === Math.round(Number(s.base) * 100);
    return { id: s.native_id !== undefined ? `factura:${s.native_id}` : `emitida:${s.issued_id}`, ispId: s.isp_gestion_id == null ? null : Number(s.isp_gestion_id), nativeId: s.native_id ?? null, issuedId: s.issued_id ?? null, number: s.number, series: s.series ?? '', date: s.date, clientName: s.client_name,
      idCliente: s.id_cliente ?? null, clientCode: s.client_code ?? null, total: s.total ?? null, base: s.base, state: s.state, projectId: s.project_id, projectEvidence: entireProject, projectMixed: project.length > 0 && !entireProject,
      oneOffEvidence: reviewedDraxtonOneOff(s),
      hasSupplierReference: references.some(r => r.issued_id === s.issued_id), identityConflict: s.identity_conflict };
  });
  // Same supplied READ ONLY transaction. Never create a second Prisma client/transaction for decisions.
  const { readMayoristaOverrides } = await import('./mayorista-store');
  const overrides = await readMayoristaOverrides({ $queryRawUnsafe: async (sql: string, ...args: unknown[]) => {
    assertBusinessBlocksSelect(sql); return query(sql, args);
  } }, sales.map(s => s.id));
  const installationRules = simulatedRules ?? await readInstallationRules(query);
  const installationManualBySale: NonNullable<BusinessBlocksInput['installationManualBySale']> = {};
  if (installationRules.length) {
    const { readInstallationMaterialSource } = await import('./instalaciones-material-store');
    const material = await readInstallationMaterialSource(query, expectedReadOnly);
    for (const d of material.decisions) {
      const sale = material.allSales.find(s => s.saleId === d.saleId);
      let valid = false;
      try {
        if (sale) { validateMaterialPlan({ sale, purchases: material.purchases, allocations: d.allocations, materialComplete: d.materialComplete,
          saleCostCoverage: d.saleCostCoverage, reason:d.reason, actorId:d.actorId, decisions:material.decisions, allSales:material.allSales,
          saleFingerprint:d.saleFingerprint, purchaseFingerprints:d.purchaseFingerprints }); valid=true; }
      } catch { /* Stale/ambiguous plans block estimation; never erase their history or promote unknown to zero. */ }
      installationManualBySale[d.saleId] = { valid, costCents:d.allocations.reduce((s,a)=>s+a.amountCents,0), count:d.allocations.length,
        ...(d.saleCostCoverage ? {coverage:d.saleCostCoverage} : {}), hash:d.hash, version:d.version };
    }
  }
  const installationRulesByMonth = Object.fromEntries(Array.from({length:12},(_,i)=>{
    const month=`${period.slice(0,4)}-${String(i+1).padStart(2,'0')}`;
    return [month,effectiveInstallationRule(installationRules,month)];
  }));
  const zoomInvoiceCostsByMonth = await readZoomInvoiceMonthCosts(query, period.slice(0, 4), sales, humanInvoices);
  const input: BusinessBlocksInput = { report: materialReport, sales, purchases, links, overrides, contractsByMonth, draxtonIds: ggcc.map(c => c.id), draxtonMetricsByMonth,
    incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', zoomInvoiceCostsByMonth, draxtonMonthlyCostsByMonth, draxtonCompanies,
    installationRulesByMonth, installationManualBySale,
    comparisonProductsByMonth, comparisonPersonalByMonth, publicPersonalByMonth, draxtonSupplierCostsByMonth, analyticalSalesByMonth,
    source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: invoices.length,
      bookDateMax: nullableDate(sales.map(s => s.date).sort().at(-1)), relationshipCount: links.length,
      sourceHash: humanInvoices.length ? sourceHash({ native: year?.source_hash ?? report.controls?.sourceHash ?? report.snapshot?.sourceHash ?? null,
        invoices: humanInvoices.flatMap(row => row.materialLines.map((line: any) => ({ key: line.key, hash: line.sourceHash, month: line.month }))).sort((a, b) => a.key.localeCompare(b.key)) })
        : year?.source_hash ?? report.controls?.sourceHash ?? report.snapshot?.sourceHash,
      snapshots: snapshots.map(s => ({ month: s.month, id: s.id, version: s.version })) } };
  captureInput?.(captureBusinessBlocksInput(input));
  const financialCosts = await readDraxtonFinancialCosts(query, period.slice(0, 4));
  const blocks = applyDraxtonFinancialCosts(buildBusinessBlocks(input), financialCosts, input.report);
  if (captureProjection) captureProjection((await import('./meeting-report')).projectMeetingReport(report, blocks, input));
  if (year) blocks.notes.push(`Matriz pública anual común ${year.month} v${year.version}: costes de Contratos y referencias del mismo ejercicio para todos los meses. Lectura derivada; no modifica las fotos antiguas. Bolsa 2026 estimada de 8.587,60 €/mes por orden de Víctor 05/12.`);
  return blocks;
}

/** Public report attachment: outside the isolated staging target returns null without importing Prisma or SQL. */
export async function readStagingBusinessBlocks(report: any, captureProjection?: (report: any) => void): Promise<BusinessBlocks | null> {
  if (!businessBlocksStageConfigured() || report?.mode === 'contratado' || !report?.monthly?.length) return null;
  const { Prisma } = await import('@prisma/client');
  const { prisma } = await import('../prisma');
  return prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    const query: BusinessBlocksReadQuery = async (sql, args = []) => { assertBusinessBlocksSelect(sql); return tx.$queryRawUnsafe(sql, ...args); };
    const blocks = await readBusinessBlocksSource(query, report, undefined, 'on', undefined, captureProjection);
    if (!String(report.period).startsWith('2026-')) return blocks;
    return readBusinessBlocksMaterialOverlay(query, blocks);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 60000, maxWait: 10000 });
}

/** Shared exact GET overlay for controlled annual precalculation, same RR/RO transaction. */
export async function readBusinessBlocksMaterialOverlay(query: BusinessBlocksReadQuery, blocks: BusinessBlocks): Promise<BusinessBlocks> {
  if (!String(blocks.period).startsWith('2026-')) return blocks;
  return (await prepareBusinessBlocksMaterialOverlay(query))(blocks);
}

/** Reader-owned proof and pilot. Never accepts caller-supplied prepared material. */
async function prepareBusinessBlocksMaterialOverlay(query: BusinessBlocksReadQuery) {
  const { readInstallationMaterialSource } = await import('./instalaciones-material-store');
  const { buildInstallationMaterialPilot } = await import('./instalaciones-material-core');
  const { applyInstallationMaterialOverlay } = await import('./instalaciones-material-bloques');
  const source = await readInstallationMaterialSource(query);
  const pilot = buildInstallationMaterialPilot({ sales: source.sales, purchases: source.purchases,
    decisions: source.decisions, allSales: source.allSales, excludedSaleIds: source.excludedSaleIds,
    year: 2026, limit: 15 });
  const { sourceHash: materialSourceHash, bookDateMax } = source;
  return (blocks: BusinessBlocks) => applyInstallationMaterialOverlay(blocks, { pilot,
    materialSourceHash, bookDateMax });
}

/** One explicit annual operation, bound to its caller's guarded RR/RO query.
 * Lazy preparation preserves the first month's head/source/error ordering. The
 * source reader still proves STAGING/RO before any census SQL; each attachment
 * still applies its own native intersections, documents and monthly hash.
 * Keep this closure inside ONE transaction; discard it at operation end.
 * No query-keyed/global cache and no financial reuse between invocations.
 */
export function createBusinessBlocksMaterialAnnualOverlay(query: BusinessBlocksReadQuery): (blocks: BusinessBlocks) => Promise<BusinessBlocks> {
  let prepared: ReturnType<typeof prepareBusinessBlocksMaterialOverlay> | undefined;
  return async blocks => {
    if (!/^2026-(0[1-9]|1[0-2])$/.test(blocks.period) || blocks.source.environment !== 'STAGING'
      || blocks.source.database !== 'io_staging_finanzas' || blocks.source.readOnly !== true) return blocks;
    prepared ??= prepareBusinessBlocksMaterialOverlay(query);
    return (await prepared)(blocks);
  };
}
