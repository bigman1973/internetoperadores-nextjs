import { PRODUCTION_CARRIER_RULES, productionCarrierPolicyDigest } from './production-carrier-policy';
import { projectClassifier } from './classification-projection';
import { projectProductionCarrierDocumentaryReports } from './production-carrier-documentary';
import { readProductionRedComponentesVersions } from './red-componentes-production';
import { productionRedConfig } from './red-componentes-production-projection';
import { z } from 'zod';
import { RentabilidadError, sourceHash } from './types';
import { assertBusinessBlocksSelect } from './bloques-reader';
import { BUSINESS_BLOCKS_ENGINE } from './bloques';
import { DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION, detailCacheScope, detailPrincipalSchema, type DetailPrincipal } from './detail-cache';
import { detailCacheInstalled, readPublishedDetailReports } from './detail-cache-store';
import { FAST_PRODUCTION_SCHEMA, FAST_PRODUCTION_SCOPE, PRODUCTION_GET_GRAPH, prepareProductionPr25FastSummary, validateFastSummary, type FastSummary } from './fast-summary';
import { fastSummaryProductionConfigured, productionFastSummaryInstalled, FAST_PRODUCTION_HEAD_SQL } from './fast-summary-production';
import { PRODUCTION_RUNTIME_PRESENTATION_SCHEMA as SCHEMA, PRODUCTION_RUNTIME_PRESENTATION_SCOPE as SCOPE,
  sealProductionRuntimePresentation, validateProductionRuntimePresentation, type ProductionRuntimeSource, type ProductionRuntimePresentation } from './runtime-presentation';
import { readProductionPr25PanelContext } from './pr25-panel-context';

export const PRODUCTION_RUNTIME_TABLE = 'public.rentabilidad_runtime_presentations';
export const PRODUCTION_RUNTIME_FENCES = [
  'rentabilidad:production-fast-summary:revision:v1', 'rentabilidad:reconciliation:v1',
  'rentabilidad:pr25:panel-context', 'rentabilidad:red-componentes:production:v1', 'rentabilidad:writer:v1',
] as const;
export const PRODUCTION_RUNTIME_PERIODS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
export type ProductionRuntimeQuery = (sql: string, args?: unknown[]) => Promise<any[]>;
export type ProductionRuntimeTx = { $queryRawUnsafe: (sql: string, ...args: any[]) => Promise<any[]>; $executeRawUnsafe: (sql: string, ...args: any[]) => Promise<number> };
const missing = () => new RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503);
const changed = () => new RentabilidadError('RUNTIME_PRESENTATION_SOURCE_CHANGED', 409);
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const headSchema = z.object({ revision: z.string().regex(/^[1-9]\d*$/), id: z.string().uuid(), version: z.number().int().positive(), hash: sha }).strict();
const sourceHeadSchema = z.object({ period: z.string(), id: z.string().uuid(), version: z.number().int().positive(), hash: sha, detailHash: sha, summaryHash: sha }).strict();

/** Exact accepted Production metadata; no secret/config read or DB at module import. */
export function productionRuntimePresentationConfigured(env: Record<string, string | undefined> = process.env) {
  return fastSummaryProductionConfigured(env);
}
function writeGuard(raw: DetailPrincipal, env: Record<string, string | undefined> = process.env) {
  const p = detailPrincipalSchema.parse(raw);
  if (!productionRuntimePresentationConfigured(env) || p.globalReadOnly || env.AREA4_OWNER_USER_ID !== '3'
    || env.FINANCE_EXTERNAL_ACTIONS_DISABLED !== '1' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1'
    || env.IO_PRODUCTION_READ_ONLY === '1') throw new RentabilidadError('RENTABILIDAD_READ_ONLY', 403);
  return p;
}
export async function assertProductionRuntimeIdentity(q: ProductionRuntimeQuery, readOnly: boolean, principal?: DetailPrincipal) {
  if (principal) detailPrincipalSchema.parse(principal);
  const rows = await q("SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1");
  if (rows.length !== 1 || rows[0].db !== 'railway' || rows[0].usr !== 'postgres' || rows[0].ro !== (readOnly ? 'on' : 'off')
    || rows[0].isolation !== (readOnly ? 'repeatable read' : 'read committed') || rows[0].replication !== 'origin') throw new RentabilidadError('RUNTIME_PRESENTATION_PRODUCTION_IDENTITY_REQUIRED', 403);
  if (process.env.AREA4_OWNER_USER_ID !== '3') throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
  const actors = await q(`SELECT id FROM usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1${readOnly ? '' : ' FOR SHARE'}`);
  if (actors.length !== 1 || actors[0].id !== 3) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
}
export async function productionRuntimeInstalled(tx: ProductionRuntimeTx): Promise<boolean> {
  const q: ProductionRuntimeQuery = (sql, args = []) => tx.$queryRawUnsafe(sql, ...args);
  const table = await q(`SELECT to_regclass('${PRODUCTION_RUNTIME_TABLE}') IS NOT NULL AS installed LIMIT 1`);
  if (table.length !== 1 || table[0].installed !== true) return false;
  const triggers = await q(`SELECT count(*)::int AS count FROM pg_trigger WHERE tgenabled='A' AND NOT tgisinternal AND tgqual IS NULL AND tgnargs=0 AND (
    (tgrelid=to_regclass('${PRODUCTION_RUNTIME_TABLE}') AND tgfoid=to_regprocedure('public.rentabilidad_runtime_append_only()')
      AND ((tgname='rentabilidad_runtime_immutable' AND tgtype=31) OR (tgname='rentabilidad_runtime_no_truncate' AND tgtype=34)))
    OR (tgrelid=to_regclass('public.rentabilidad_pr25_panel_context') AND tgfoid=to_regprocedure('public.rentabilidad_pr25_panel_context_append_only()')
      AND ((tgname='rentabilidad_pr25_panel_context_no_mutation' AND tgtype=31) OR (tgname='rentabilidad_pr25_panel_context_no_truncate' AND tgtype=34)))
    OR (tgrelid=to_regclass('public.rentabilidad_reconciliation_events') AND tgfoid=to_regprocedure('public.rentabilidad_reconciliation_append_only()')
      AND ((tgname='rentabilidad_reconciliation_no_mutation' AND tgtype=31) OR (tgname='rentabilidad_reconciliation_no_truncate' AND tgtype=34)))
  ) LIMIT 1`);
  if (triggers[0]?.count !== 6 || !await detailCacheInstalled(tx, 'PRODUCTION') || !await productionFastSummaryInstalled(tx)) throw missing();
  return true;
}
/** Lightweight pin: 12 native DETAIL/SUMMARY hashes, global publication, effective
 * report snapshots, all events (including alerts), income head, native Red and own
 * annual evidence. No native payload, provider graph or historical pin18 scan on HIT. */
export async function readProductionRuntimeSource(q: ProductionRuntimeQuery): Promise<ProductionRuntimeSource> {
  const rows = await q(FAST_PRODUCTION_HEAD_SQL, [PRODUCTION_GET_GRAPH]);
  if (rows.length !== 1) throw missing();
  const head = headSchema.parse(rows[0]);
  const native = await q(`SELECT m.period,d.payload#>>'{report,snapshot,id}' AS id,
      (d.payload#>>'{report,snapshot,version}')::int AS version,d.payload#>>'{report,snapshot,sourceHash}' AS hash,
      d.report_hash AS "detailHash",f.projection_hash AS "summaryHash"
    FROM unnest($1::text[]) m(period)
    JOIN public.rentabilidad_public_detail_reports d ON d.environment='PRODUCTION' AND d.mode='real' AND d.period=m.period
      AND d.revision=$2::bigint AND d.head_id=$3::uuid AND d.head_version=$4 AND d.head_hash=$5
      AND d.scope_hash=$6 AND d.engine=$7 AND d.schema_version=$8 AND d.conversion_version=$9
    JOIN public.rentabilidad_production_fast_summaries f ON f.period=m.period AND f.revision=$2::bigint
      AND f.publication_id=$3::uuid AND f.publication_version=$4 AND f.publication_manifest_hash=$5
      AND f.scope_hash=$10 AND f.engine=$7 AND f.schema_version=$11
    ORDER BY m.period LIMIT 12`, [PRODUCTION_RUNTIME_PERIODS, head.revision, head.id, head.version, head.hash,
    detailCacheScope('PRODUCTION'), BUSINESS_BLOCKS_ENGINE, DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION, FAST_PRODUCTION_SCOPE, FAST_PRODUCTION_SCHEMA]);
  if (native.length !== 12 || native.some((h, i) => h.period !== PRODUCTION_RUNTIME_PERIODS[i])) throw missing();
  const heads = native.map(h => sourceHeadSchema.parse(h)) as ProductionRuntimeSource['heads'];
  const context = await q('SELECT version,source_hash AS hash FROM public.rentabilidad_pr25_panel_context WHERE year=$1 ORDER BY version DESC LIMIT 1', ['2026']);
  const events = await q("SELECT count(*)::text AS count,md5(coalesce(string_agg(id::text||':'||source_hash,',' ORDER BY id),'')) AS hash FROM public.rentabilidad_reconciliation_events LIMIT 1");
  const red = await q(`SELECT count(*)::text AS count,md5(coalesce(string_agg(id::text||':'||version::text||':'||source_hash,',' ORDER BY version,id),'')) AS hash FROM public.rentabilidad_red_componentes_versiones WHERE kind='reference' AND stable_key=$1 LIMIT 1`, ['network-components:config:v1']);
  const annualInvoices = await q(`SELECT count(*)::text AS count,md5(coalesce(string_agg(row_to_json(s)::text,',' ORDER BY s.id),'')) AS hash FROM (
    SELECT id::text,num_factura,fecha::text,base::text,estado,proveedor FROM public.facturas_recibidas
    WHERE fecha>=$1::date AND fecha<$2::date AND lower(proveedor) LIKE '%dacast%' ORDER BY id LIMIT 1001) s LIMIT 1`, ['2026-01-01', '2027-01-01']);
  const annualBank = await q(`SELECT count(*)::text AS count,md5(coalesce(string_agg(row_to_json(s)::text,',' ORDER BY s.id),'')) AS hash FROM (
    SELECT id::text,fecha_operacion::text,fecha_valor::text,importe::text,tercero,conciliado,factura_id::text,duplicado_de_id::text
    FROM public.movimientos_bancarios WHERE fecha_valor>=$1::date AND fecha_valor<$2::date AND lower(tercero) LIKE '%dacast%' ORDER BY id LIMIT 1001) s LIMIT 1`, ['2026-01-01', '2027-01-01']);
  for (const digest of [events, red, annualInvoices, annualBank]) if (digest.length !== 1 || !/^\d+$/.test(digest[0].count)
    || !/^[a-f0-9]{32}$/.test(digest[0].hash)) throw missing();
  if (Number(annualInvoices[0].count) > 1000 || Number(annualBank[0].count) > 1000) throw missing();
  if (context.length > 1 || context.some(c => !Number.isSafeInteger(c.version) || c.version < 1 || !sha.safeParse(c.hash).success)) throw missing();
  const { PR25_COMPANY_GROUPS } = await import('./company-groups-pr25');
  const publication = { id: head.id, version: head.version, hash: head.hash };
  return { revision: head.revision, publication, heads,
    sourceHash: sourceHash({ schema: SCHEMA, scope: SCOPE, revision: head.revision, publication, heads, context, events, red, annualInvoices, annualBank, groups: PR25_COMPANY_GROUPS, carrierPolicyDigest: productionCarrierPolicyDigest() }) };
}
async function database() {
  if (!productionRuntimePresentationConfigured()) throw new RentabilidadError('RUNTIME_PRESENTATION_PRODUCTION_REQUIRED', 404);
  return (await import('../prisma')).prisma;
}
export async function readProductionRuntimePresentation(period: string, kind: 'summary'): Promise<FastSummary | null>;
export async function readProductionRuntimePresentation(period: string, kind: 'report'): Promise<Record<string, any> | null>;
export async function readProductionRuntimePresentation(period: string, kind: 'summary' | 'report'): Promise<FastSummary | Record<string, any> | null>;
export async function readProductionRuntimePresentation(period: string, kind: 'summary' | 'report') {
  if (!productionRuntimePresentationConfigured()) return null;
  if (!PRODUCTION_RUNTIME_PERIODS.includes(period) || !['summary', 'report'].includes(kind)) throw new RentabilidadError('INVALID_MODE', 400);
  const db = await database();
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const q: ProductionRuntimeQuery = (sql, args = []) => { assertBusinessBlocksSelect(sql); return tx.$queryRawUnsafe(sql, ...args); };
    await assertProductionRuntimeIdentity(q, true);
    if (!await productionRuntimeInstalled(tx)) return null;
    const source = await readProductionRuntimeSource(q), h = source.heads.find(h => h.period === period)!;
    const rows = await q(`SELECT ${kind}::text AS payload,${kind}_hash AS hash FROM ${PRODUCTION_RUNTIME_TABLE}
      WHERE scope_hash=$1 AND schema_version=$2 AND period=$3 AND revision=$4::bigint AND source_hash=$5
        AND snapshot_id=$6::uuid AND snapshot_version=$7 AND snapshot_hash=$8
        AND publication_id=$9::uuid AND publication_version=$10 AND publication_hash=$11 LIMIT 1`, [SCOPE, SCHEMA, period, source.revision, source.sourceHash, h.id, h.version, h.hash, source.publication.id, source.publication.version, source.publication.hash]);
    if (rows.length !== 1) throw missing();
    const payload = JSON.parse(rows[0].payload);
    if (sourceHash(payload) !== rows[0].hash) throw new RentabilidadError('RUNTIME_PRESENTATION_HASH_MISMATCH', 409);
    if (kind === 'summary') {
      const summary = validateFastSummary(payload);
      if (summary.schema !== 'io-production-fast-summary-pr25-v1' || summary.period !== period || summary.revision !== source.revision
        || summary.snapshot.id !== h.id || summary.snapshot.version !== h.version || summary.snapshot.sourceHash !== h.hash) throw new RentabilidadError('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
      return summary;
    }
    const { assertPublicDetailReport } = await import('./detail-cache');
    assertPublicDetailReport(payload);
    if (payload.period !== period || payload.mode !== 'real' || payload.snapshot?.id !== h.id || payload.snapshot?.version !== h.version
      || payload.snapshot?.sourceHash !== h.hash) throw new RentabilidadError('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
    return payload;
  }, { isolationLevel: 'RepeatableRead', timeout: 15_000, maxWait: 5_000 });
}
export interface PreparedProductionRuntimePresentations {
  schema: 'PR25_PRODUCTION_RUNTIME_PREPARED_V1'; source: ProductionRuntimeSource; rows: ProductionRuntimePresentation[]; seal: string;
}
export function validatePreparedProductionRuntimePresentations(raw: PreparedProductionRuntimePresentations): PreparedProductionRuntimePresentations {
  // Preserve JSON normalization/isolation, but never materialize a 12-report
  // serialization string. Zod still validates every row with the same seal.
  const { rows: rawRows, ...metadata } = raw;
  const p = JSON.parse(JSON.stringify(metadata)) as PreparedProductionRuntimePresentations;
  p.rows = rawRows.map(row => JSON.parse(JSON.stringify(row)));
  const { seal, ...body } = p;
  if (p.schema !== 'PR25_PRODUCTION_RUNTIME_PREPARED_V1' || sourceHash(body) !== seal || p.rows.length !== 12 || p.source.heads.length !== 12) throw Error('RUNTIME_PRESENTATION_COVERAGE_REQUIRED');
  for (let i = 0; i < p.rows.length; i++) {
    const row = validateProductionRuntimePresentation(p.rows[i]);
    p.rows[i] = row;
    const h = p.source.heads[i];
    if (row.period !== PRODUCTION_RUNTIME_PERIODS[i] || h.period !== row.period || row.sourceHash !== p.source.sourceHash
      || row.revision !== p.source.revision || sourceHash(row.publication) !== sourceHash(p.source.publication)
      || row.snapshot.id !== h.id || row.snapshot.version !== h.version || row.snapshot.hash !== h.hash) throw Error('RUNTIME_PRESENTATION_COVERAGE_REQUIRED');
  }
  return p;
}
/** Preparation owns no locks and never writes DETAIL/SUMMARY/native sources. Its
 * accepted batch reader applies native Production Red exactly once. Before and
 * after pins detect source changes across the separate native-batch snapshot. */
export async function prepareProductionRuntimePresentations(principal: DetailPrincipal): Promise<PreparedProductionRuntimePresentations> {
  detailPrincipalSchema.parse(principal);
  const db = await database();
  const source = await db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const q: ProductionRuntimeQuery = (sql, args = []) => tx.$queryRawUnsafe(sql, ...args);
    await assertProductionRuntimeIdentity(q, true, principal);
    if (!await productionRuntimeInstalled(tx)) throw missing();
    return readProductionRuntimeSource(q);
  }, { isolationLevel: 'RepeatableRead', timeout: 30_000, maxWait: 10_000 });
  const reports: any[] = await readPublishedDetailReports([...PRODUCTION_RUNTIME_PERIODS], source.revision);
  const inputs = await db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const q: ProductionRuntimeQuery = (sql, args = []) => tx.$queryRawUnsafe(sql, ...args);
    await assertProductionRuntimeIdentity(q, true, principal);
    const current = await readProductionRuntimeSource(q);
    if (current.sourceHash !== source.sourceHash) throw changed();
    for (const report of reports) {
      const h = source.heads.find(h => h.period === report.period), red = report.controls?.redComponentesProductionProjection;
      if (!h || report.snapshot?.id !== h.id || report.snapshot?.version !== h.version || report.snapshot?.sourceHash !== h.hash
        || red?.baseReportHash !== h.detailHash || red.financialHead?.revision !== source.revision
        || red.financialHead?.id !== source.publication.id || red.financialHead?.hash !== source.publication.hash) throw changed();
    }
    const context = await readProductionPr25PanelContext(q, '2026');
    // Shared transaction export owned by reconciliation-store; reads all providers,
    // current native candidates and separately validated group metadata, even empty ledger.
    const reconciliation = await import('./reconciliation-store');
    const responses = await reconciliation.readProductionReconciliationResponsesFromTransaction(q, '2026', principal.actorId, reports);
    const { readProductionAnnualServicesEvidence } = await import('./annual-services-store');
    const annual = await readProductionAnnualServicesEvidence(q, reports);
    const redVersions = await readProductionRedComponentesVersions(q);
    return { context, responses, annual, redVersions };
  }, { isolationLevel: 'RepeatableRead', timeout: 60_000, maxWait: 10_000 });
  const { projectReconciliationReport } = await import('./reconciliation-report');
  const { projectBilledIncomeReport } = await import('./billed-income-projection');
  const { projectProductionAnnualServicesReports } = await import('./annual-services-store');
  const classifiedReports = reports.map(base => {
    if (base.period !== '2026-11') return base;
    const ownMonthly = { ...base, monthly: (base.monthly ?? []).map((month: Record<string, unknown>) => month.month === base.period ? { ...month, products: base.products } : month) };
    return projectClassifier(ownMonthly, PRODUCTION_CARRIER_RULES, productionRedConfig(inputs.redVersions, base.period), { enabled: true, environment: 'PRODUCTION', basis: 'NATIVE_MONTHLY_BEFORE_RECONCILIATION' });
  });
  const projectReport = (base: any) => {
    const composed = { ...base, monthly: (base.monthly ?? []).map((m: any) => {
      const own = classifiedReports.find(r => r.period === m.month);
      // Projectors restore/clone before mutations; no redundant input copies.
      return own ? { ...m, products: own.products, clients: own.clients, serviceDevengo: own.serviceDevengo } : m;
    }) };
    const projected: any = projectBilledIncomeReport(projectReconciliationReport(composed, inputs.responses), inputs.context?.income ?? null);
    projected.monthly = (projected.monthly ?? []).map((m: any) => {
      const original = (base.monthly ?? []).find((own: any) => own.month === m.month), next = { ...m };
      for (const key of ['clients', 'contracts']) if (!Object.hasOwn(original ?? {}, key)) delete next[key];
      return next;
    });
    return projected;
  };
  const prepareRow = (report: any, preparedAt: string) => {
    const h = source.heads.find(h => h.period === report.period)!;
    const summary = prepareProductionPr25FastSummary(report.businessBlocks, { id: h.id, version: h.version, sourceHash: h.hash }, source.revision, preparedAt, report.controls?.structure);
    return sealProductionRuntimePresentation(report, summary, source);
  };
  const carrierReports = projectProductionCarrierDocumentaryReports(classifiedReports.map(projectReport));
  let rows: ProductionRuntimePresentation[];
  if (inputs.annual === null) {
    // No cross-month annual capability: release each expanded overlay after
    // compacting/sealing it, rather than retaining twelve expanded reports.
    const preparedAt = new Date().toISOString();
    rows = carrierReports.map(report => prepareRow(report, preparedAt));
  } else {
    // Annual projection needs the entire reconciled census in its original order.
    const reconciled = carrierReports;
    const projected = projectProductionAnnualServicesReports(reconciled, inputs.annual);
    const preparedAt = new Date().toISOString();
    rows = projected.map(report => prepareRow(report, preparedAt));
  }
  const body = { schema: 'PR25_PRODUCTION_RUNTIME_PREPARED_V1' as const, source, rows };
  return validatePreparedProductionRuntimePresentations({ ...body, seal: sourceHash(body) });
}
/** ReadCommitted is intentional: acquire every shared fence BEFORE any source or
 * identity SELECT. A source committed while waiting must be observed after lock.
 * Short cache-only CAS, no retries or old DTO success; replay is semantic/idempotent. */
export async function publishProductionRuntimePresentationsFromTransaction(tx: ProductionRuntimeTx, raw: PreparedProductionRuntimePresentations, principal: DetailPrincipal) {
  const p = validatePreparedProductionRuntimePresentations(raw);
  writeGuard(principal);
  const q: ProductionRuntimeQuery = (sql, args = []) => tx.$queryRawUnsafe(sql, ...args);
  for (const fence of PRODUCTION_RUNTIME_FENCES) await q('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1', [fence]);
  await assertProductionRuntimeIdentity(q, false, principal);
  if (!await productionRuntimeInstalled(tx)) throw missing();
  const current = await readProductionRuntimeSource(q);
  if (current.sourceHash !== p.source.sourceHash || sourceHash(current) !== sourceHash(p.source)) throw changed();
  writeGuard(principal);
  await q(`SELECT set_config('rentabilidad.pr25_actor_id','3',true),set_config('rentabilidad.pr25_principal_id','3',true),
    set_config('rentabilidad.pr25_is_impersonating','false',true),set_config('rentabilidad.pr25_global_read_only','false',true),
    set_config('rentabilidad.pr25_finance_deployment_read_only','false',true),set_config('rentabilidad.pr25_io_production_read_only','false',true),
    set_config('rentabilidad.pr25_external_actions_disabled','true',true),set_config('rentabilidad.pr25_write_authorized','yes',true),
    set_config('rentabilidad.pr25_runtime_coverage_validated','12',true) LIMIT 1`);
  for (const row of p.rows) {
    await q(`SELECT set_config('rentabilidad.pr25_validated_source_hash',$1,true),set_config('rentabilidad.pr25_validated_summary_hash',$2,true),
      set_config('rentabilidad.pr25_validated_report_hash',$3,true) LIMIT 1`, [row.sourceHash, sourceHash(row.summary), sourceHash(row.report)]);
    await tx.$executeRawUnsafe(`INSERT INTO ${PRODUCTION_RUNTIME_TABLE}(scope_hash,schema_version,period,revision,source_hash,snapshot_id,snapshot_version,snapshot_hash,summary,summary_hash,report,report_hash,actor_id,publication_id,publication_version,publication_hash)
      VALUES($1,$2,$3,$4::bigint,$5,$6::uuid,$7,$8,$9::jsonb,$10,$11::jsonb,$12,3,$13::uuid,$14,$15) ON CONFLICT DO NOTHING`,
    SCOPE, SCHEMA, row.period, row.revision, row.sourceHash, row.snapshot.id, row.snapshot.version, row.snapshot.hash,
    JSON.stringify(row.summary), sourceHash(row.summary), JSON.stringify(row.report), sourceHash(row.report), row.publication.id, row.publication.version, row.publication.hash);
    const stored = await q(`SELECT summary,summary_hash AS "summaryHash",report_hash AS "reportHash" FROM ${PRODUCTION_RUNTIME_TABLE}
      WHERE scope_hash=$1 AND schema_version=$2 AND period=$3 AND revision=$4::bigint AND source_hash=$5 LIMIT 1`, [SCOPE, SCHEMA, row.period, row.revision, row.sourceHash]);
    if (stored.length !== 1 || stored[0].reportHash !== sourceHash(row.report)) throw new RentabilidadError('RUNTIME_PRESENTATION_CONFLICT', 409);
    const summary = validateFastSummary(typeof stored[0].summary === 'string' ? JSON.parse(stored[0].summary) : stored[0].summary);
    const { preparedAt: _oldAt, projectionHash: _oldHash, ...oldBody } = summary;
    const { preparedAt: _newAt, projectionHash: _newHash, ...newBody } = row.summary;
    if (stored[0].summaryHash !== sourceHash(summary) || sourceHash(oldBody) !== sourceHash(newBody)) throw new RentabilidadError('RUNTIME_PRESENTATION_CONFLICT', 409);
  }
  return { complete: true as const, revision: current.revision, sourceHash: current.sourceHash, periods: p.rows.map(r => r.period) };
}
export async function publishProductionRuntimePresentations(raw: PreparedProductionRuntimePresentations, principal: DetailPrincipal) {
  const p = validatePreparedProductionRuntimePresentations(raw); writeGuard(principal);
  const db = await database();
  return db.$transaction(tx => publishProductionRuntimePresentationsFromTransaction(tx, p, principal), { isolationLevel: 'ReadCommitted', timeout: 120_000, maxWait: 10_000 });
}
/** Call only AFTER native save/replay and the live no-acting command gate. Missing
 * publication is explicit pending; event remains saved and replay may retry only
 * this step. The caller supplies effective session globalReadOnly, never a flag bypass. */
export async function refreshProductionRuntimePresentations(actorId: number, principal?: DetailPrincipal) {
  if (actorId !== 3 || !principal || principal.actorId !== actorId) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
  writeGuard(principal);
  return publishProductionRuntimePresentations(await prepareProductionRuntimePresentations(principal), principal);
}
