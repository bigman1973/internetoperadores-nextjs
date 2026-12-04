import { buildBusinessBlocks, type BusinessBlocks, type BusinessBlocksInput, type NativeSale, type NativePurchase, type NativeLink } from './bloques';
export type { BusinessBlocks } from './bloques';

/** No connection/client import before this proof. NODE_ENV alone is never sufficient. */
export function businessBlocksStageConfigured(env: Record<string, string | undefined> = process.env): boolean {
  if (env.FINANCE_STAGING_SANDBOX !== '1' || env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.IO_PRODUCTION_READ_ONLY === '1') return false;
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    return ['postgres:', 'postgresql:'].includes(url.protocol) && url.pathname === '/io_staging_finanzas' && decodeURIComponent(url.username) === 'io_staging_finanzas';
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
export async function readBusinessBlocksSource(query: BusinessBlocksReadQuery, report: any): Promise<BusinessBlocks> {
  const period = String(report?.period ?? '');
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(period) || report?.mode === 'contratado') throw Error('BUSINESS_BLOCKS_REPORT_INVALID');
  const identitySql = "SELECT current_database() AS db,current_user AS usuario,current_setting('transaction_read_only') AS readonly LIMIT 1";
  assertBusinessBlocksSelect(identitySql);
  const identity = await query(identitySql);
  if (identity.length !== 1 || identity[0].db !== 'io_staging_finanzas' || identity[0].usuario !== 'io_staging_finanzas' || identity[0].readonly !== 'on') throw Error('BUSINESS_BLOCKS_STAGING_REQUIRED');
  const start = `${period.slice(0, 4)}-01-01`, end = `${Number(period.slice(0, 4)) + 1}-01-01`;
  const invoices = await pages(query, `SELECT f.id AS native_id,f.isp_gestion_id,f.numero_documento AS number,f.serie_factura AS series,f.fecha::text AS date,f.nombre_completo AS client_name,f.id_cliente AS id_cliente,f.base::text AS base,f.total::text AS total,
    e.id AS issued_id,e.estado::text AS state,e.proyecto_singular_id AS project_id,
    ((e.id IS NOT NULL AND ${nativeMirrorConflict('e')})
      OR EXISTS (SELECT 1 FROM facturas_emitidas m WHERE m.factura_isp_id IS NULL
        AND ${nativeMirrorIdentity('m')} AND ${nativeMirrorConflict('m')})) AS identity_conflict
    FROM facturas f LEFT JOIN facturas_emitidas e ON e.factura_isp_id=f.id
    WHERE f.fecha >= $1::date AND f.fecha < $2::date ORDER BY f.id`, [start, end]);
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
  const ggcc = await pages(query, 'SELECT id FROM contratos_draxton ORDER BY id');
  // Only selected IT contract identities/income and already-public aggregate Draxton metric. No private personal rows.
  const snapshotSql = `SELECT DISTINCT ON (s.month) s.id,s.month,s.version,
    (SELECT jsonb_agg(jsonb_build_object('contractCode',r->'contractCode','ggccId',r->'ggccId','product',r->'product','income',r->'income','rawIncome',coalesce(r->'rawIncome',r->'income')))
      FROM jsonb_array_elements(coalesce(s.payload->'contracts','[]'::jsonb)) r WHERE r->>'product'='Servicios IT') AS contracts,
    (SELECT jsonb_agg(jsonb_build_object('product',p->'product','income',coalesce(p->'rawIncome',p->'income'),'cost',coalesce(p->'rawCost',p->'cost'),
      'sources',(SELECT jsonb_agg(jsonb_build_object('sourceId',c->'sourceId','amount',c->'amount','status',c->'status'))
        FROM jsonb_array_elements(coalesce(p->'sources','[]'::jsonb)) c WHERE c->>'status'='REAL' AND c->>'sourceId' IS NOT NULL)))
      FROM jsonb_array_elements(coalesce(s.payload->'products','[]'::jsonb)) p) AS product_sources,
    jsonb_build_object('income',s.payload#>'{consolidated,draxtonGroup,income}','cost',s.payload#>'{consolidated,draxtonGroup,cost}',
      'knownCost',s.payload#>'{consolidated,draxtonGroup,knownCost}','state',s.payload#>'{consolidated,draxtonGroup,state}') AS draxton
    FROM rentabilidad_snapshots s WHERE s.month >= $1 AND s.month < $2
    ORDER BY s.month,CASE WHEN s.kind='PROYECCION' THEN 0 ELSE 1 END,s.version DESC LIMIT 12`;
  assertBusinessBlocksSelect(snapshotSql);
  const snapshots = await query(snapshotSql, [`${period.slice(0, 4)}-01`, `${Number(period.slice(0, 4)) + 1}-01`]);
  const enrichedReport = { ...report, monthly: (report.monthly ?? []).map((m: any) => ({ ...m, products: (m.products ?? []).map((p: any) => {
    if (Object.prototype.hasOwnProperty.call(p, 'sources')) return p;
    const native = (snapshots.find(s => s.month === m.month)?.product_sources ?? []).find((n: any) => n.product === p.product);
    // A later native snapshot cannot silently substitute costs of the accepted report matrix.
    const rawValue = (o: any, key: string) => Object.prototype.hasOwnProperty.call(o, `raw${key[0].toUpperCase()}${key.slice(1)}`) ? o[`raw${key[0].toUpperCase()}${key.slice(1)}`] : o[key];
    return native && rawValue(p, 'income') === native.income && rawValue(p, 'cost') === native.cost ? { ...p, sources: native.sources ?? [] } : { ...p, pending: true };
  }) })) };
  const neededPurchases = [...new Set([...links.map(l => l.purchaseId), ...sourceIds(enrichedReport)])];
  const purchaseRows = neededPurchases.length ? await pages(query, `SELECT id,proveedor AS provider,num_factura AS number,base::text AS base,estado::text AS state,calidad::text AS quality,naturaleza_documento::text AS nature,
    copia_de_id AS copy_of_id,conflicto_identidad AS identity_conflict,duplicado_externo AS external_duplicate
    FROM facturas_recibidas WHERE id=ANY($1::text[]) ORDER BY id`, [neededPurchases]) : [];
  const purchases: NativePurchase[] = purchaseRows.map(p => ({ id: p.id, provider: p.provider, number: p.number, base: p.base, state: p.state, quality: p.quality, nature: p.nature, copyOfId: p.copy_of_id, identityConflict: p.identity_conflict, externalDuplicate: p.external_duplicate }));
  const contractsByMonth: Record<string, any[]> = Object.fromEntries(snapshots.map(s => [s.month, s.contracts ?? []]));
  const current = selectedContracts(report);
  if (current.length) contractsByMonth[period] = current.filter((c: any) => c.product === 'Servicios IT').map((c: any) => ({ product: c.product, contractCode: c.contractCode, ggccId: c.ggccId, income: c.income, ...(Object.prototype.hasOwnProperty.call(c, 'rawIncome') ? { rawIncome: c.rawIncome } : {}) }));
  const draxtonMetricsByMonth: Record<string, any> = Object.fromEntries(snapshots.map(s => [s.month, s.draxton]));
  if (report.consolidated?.draxtonGroup ?? report.summary?.draxtonGroup) draxtonMetricsByMonth[period] = report.consolidated?.draxtonGroup ?? report.summary?.draxtonGroup;
  // Presence/absence of native invoice FK is a coverage fact, not a proof that a particular header is disjoint.
  const lineCoverageSql = `SELECT count(id)::int AS count,count(factura_isp_id)::int AS invoice_fk_count FROM rentabilidad_lineas WHERE mes_servicio >= $1 AND mes_servicio < $2 LIMIT 1`;
  assertBusinessBlocksSelect(lineCoverageSql); await query(lineCoverageSql, [`${period.slice(0, 4)}-01`, `${Number(period.slice(0, 4)) + 1}-01`]);
  const sales: NativeSale[] = [...invoices, ...issuedOnly].map(s => {
    const cs = components.filter(c => c.issued_id === s.issued_id), project = cs.filter(c => c.type === 'PROYECTO');
    const entireProject = project.length > 0 && cs.every(c => c.type === 'PROYECTO') && Math.round(project.reduce((sum, c) => sum + Number(c.base), 0) * 100) === Math.round(Number(s.base) * 100);
    return { id: s.native_id !== undefined ? `factura:${s.native_id}` : `emitida:${s.issued_id}`, nativeId: s.native_id ?? null, issuedId: s.issued_id ?? null, number: s.number, series: s.series ?? '', date: s.date, clientName: s.client_name,
      idCliente: s.id_cliente ?? null, total: s.total ?? null, base: s.base, state: s.state, projectId: s.project_id, projectEvidence: entireProject, projectMixed: project.length > 0 && !entireProject,
      hasSupplierReference: references.some(r => r.issued_id === s.issued_id), identityConflict: s.identity_conflict };
  });
  // Same supplied READ ONLY transaction. Never create a second Prisma client/transaction for decisions.
  const { readMayoristaOverrides } = await import('./mayorista-store');
  const overrides = await readMayoristaOverrides({ $queryRawUnsafe: async (sql: string, ...args: unknown[]) => {
    assertBusinessBlocksSelect(sql); return query(sql, args);
  } }, sales.map(s => s.id));
  const input: BusinessBlocksInput = { report: enrichedReport, sales, purchases, links, overrides, contractsByMonth, draxtonIds: ggcc.map(c => c.id), draxtonMetricsByMonth,
    source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: invoices.length,
      bookDateMax: nullableDate(sales.map(s => s.date).sort().at(-1)), relationshipCount: links.length,
      sourceHash: report.controls?.sourceHash ?? report.snapshot?.sourceHash,
      snapshots: snapshots.map(s => ({ month: s.month, id: s.id, version: s.version })) } };
  return buildBusinessBlocks(input);
}

/** Public report attachment: outside the isolated staging target returns null without importing Prisma or SQL. */
export async function readStagingBusinessBlocks(report: any): Promise<BusinessBlocks | null> {
  if (!businessBlocksStageConfigured() || report?.mode === 'contratado' || !report?.monthly?.length) return null;
  const { Prisma } = await import('@prisma/client');
  const { prisma } = await import('../prisma');
  return prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    const query: BusinessBlocksReadQuery = async (sql, args = []) => { assertBusinessBlocksSelect(sql); return tx.$queryRawUnsafe(sql, ...args); };
    return readBusinessBlocksSource(query, report);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 60000, maxWait: 10000 });
}
