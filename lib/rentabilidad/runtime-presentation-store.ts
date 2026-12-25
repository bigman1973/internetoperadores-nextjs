import { businessBlocksStageConfigured, assertBusinessBlocksSelect } from './bloques-guards';
import { detailCacheInstalled } from './detail-cache-store';
import { GET_GRAPH, FAST_SCOPE, validateFastSummary, type FastSummary } from './fast-summary';
import { RentabilidadError, sourceHash } from './types';
import { RUNTIME_PRESENTATION_SCHEMA, RUNTIME_PRESENTATION_SCOPE, validateRuntimePresentation, type RuntimeSource, type RuntimePresentation } from './runtime-presentation';
import { assertPublicDetailReport } from './detail-cache';
import { BUSINESS_BLOCKS_ENGINE } from './bloques';
import { DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION, detailCacheScope } from './detail-cache';

type Query = (sql: string, args?: unknown[]) => Promise<any[]>;
const TABLE = 'public.rentabilidad_runtime_presentations';
export function runtimePresentationConfigured(env: Record<string, string | undefined> = process.env) {
  return businessBlocksStageConfigured(env) && env.RENTABILIDAD_ENABLED === '1';
}
async function identity(q: Query, ro: boolean) {
  const rows = await q("SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1");
  if (rows.length !== 1 || rows[0].db !== 'io_staging_finanzas' || rows[0].usr !== 'io_staging_finanzas'
    || rows[0].ro !== (ro ? 'on' : 'off') || rows[0].isolation !== 'repeatable read' || rows[0].replication !== 'origin') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
  const actor = await q("SELECT id FROM usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1");
  if (actor.length !== 1) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
}
/** No provider graph or DETAIL JSON here. A source change causes an explicit MISS,
 * not stale acceptance. Actor/session authorization remains the caller's live gate. */
export async function readRuntimeSource(q: Query): Promise<RuntimeSource> {
  const immutableSources = await q(`SELECT count(*)::int AS count FROM pg_trigger WHERE tgenabled='A'
    AND NOT tgisinternal AND tgqual IS NULL AND tgnargs=0 AND (
      (tgrelid=to_regclass('public.rentabilidad_pr25_panel_context') AND tgfoid=to_regprocedure('public.rentabilidad_pr25_panel_context_append_only()')
        AND ((tgname='rentabilidad_pr25_panel_context_no_mutation' AND tgtype=31) OR (tgname='rentabilidad_pr25_panel_context_no_truncate' AND tgtype=34)))
      OR (tgrelid=to_regclass('public.rentabilidad_reconciliation_events') AND tgfoid=to_regprocedure('public.rentabilidad_reconciliation_append_only()')
        AND ((tgname='rentabilidad_reconciliation_no_mutation' AND tgtype=31) OR (tgname='rentabilidad_reconciliation_no_truncate' AND tgtype=34)))
    ) LIMIT 1`);
  if (immutableSources[0]?.count !== 4) throw new RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503);
  const periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
  const revisions = await q('SELECT r.revision::text AS revision FROM rentabilidad_get_revisions r WHERE r.graph=$1 ORDER BY r.revision DESC LIMIT 1', [GET_GRAPH]);
  if (revisions.length !== 1) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);
  const revision = revisions[0].revision;
  const heads = await q(`SELECT m.period,s.id,s.version,s.source_hash AS hash,d.report_hash AS "detailHash",f.projection_hash AS "summaryHash"
    FROM unnest($1::text[]) AS m(period) CROSS JOIN LATERAL (
      SELECT id,version,source_hash FROM rentabilidad_snapshots WHERE month=m.period
      ORDER BY CASE WHEN kind='PROYECCION' THEN 0 ELSE 1 END,kind ASC,version DESC LIMIT 1
    ) s JOIN rentabilidad_public_detail_reports d ON d.environment='STAGING' AND d.mode='real' AND d.period=m.period
      AND d.revision=$2::bigint AND d.head_id=s.id::uuid AND d.head_version=s.version AND d.head_hash=s.source_hash
      AND d.scope_hash=$4 AND d.engine=$5 AND d.schema_version=$6 AND d.conversion_version=$7
    JOIN rentabilidad_public_month_summaries f ON f.scope_hash=$3 AND f.period=m.period AND f.revision=$2::bigint
      AND f.snapshot_id=s.id AND f.snapshot_version=s.version AND f.snapshot_hash=s.source_hash
    ORDER BY m.period LIMIT 12`, [periods, revision, FAST_SCOPE, detailCacheScope('STAGING'), BUSINESS_BLOCKS_ENGINE, DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION]);
  if (heads.length !== 12 || heads.some((h, i) => h.period !== periods[i])) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);
  const context = await q('SELECT version,source_hash FROM rentabilidad_pr25_panel_context WHERE year=$1 ORDER BY version DESC LIMIT 1', ['2026']);
  const events = await q("SELECT count(*)::text AS count,md5(coalesce(string_agg(id::text||':'||source_hash,',' ORDER BY id),'')) AS hash FROM rentabilidad_reconciliation_events LIMIT 1");
  // Pin the exact extra source rows read by annual-services-store, including the
  // bank evidence not covered by GET_GRAPH. Only digests leave this query.
  const annualInvoice = await q(`SELECT md5(coalesce(string_agg(row_to_json(s)::text,',' ORDER BY s.id),'')) AS hash FROM (
    SELECT id::text,num_factura,fecha::text,base::text,estado FROM facturas_recibidas
    WHERE id::text=$1 AND num_factura=$2 AND fecha::date=$3::date LIMIT 2) s LIMIT 1`,
    ['f1f5324b-5624-469c-8b44-bcc6567766a1','231001','2026-10-08']);
  const annualCharge = await q(`SELECT md5(coalesce(string_agg(row_to_json(s)::text,',' ORDER BY s.id),'')) AS hash FROM (
    SELECT id::text,fecha_operacion::text,fecha_valor::text,importe::text,tercero,conciliado,factura_id::text,duplicado_de_id::text
    FROM movimientos_bancarios WHERE id::text=$1 AND fecha_valor::date=$2::date LIMIT 2) s LIMIT 1`,
    ['13c60ed8-4044-4dee-bc25-c1b96b541a7d','2026-10-27']);
  return { revision, heads, sourceHash: sourceHash({ schema: RUNTIME_PRESENTATION_SCHEMA, scope: RUNTIME_PRESENTATION_SCOPE, revision, heads, context, events, annualInvoice, annualCharge }) };
}
async function database() {
  if (!runtimePresentationConfigured()) throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
  return (await import('../prisma')).prisma;
}
export async function readRuntimePresentation(period: string, kind: 'summary'): Promise<FastSummary | null>;
export async function readRuntimePresentation(period: string, kind: 'report'): Promise<Record<string, any> | null>;
export async function readRuntimePresentation(period: string, kind: 'summary' | 'report') {
  if (!runtimePresentationConfigured()) return null;
  if (!/^2026-(0[1-9]|1[0-2])$/.test(period) || !['summary', 'report'].includes(kind)) throw new RentabilidadError('INVALID_MODE', 400);
  const db = await database();
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const q: Query = (sql, args = []) => { assertBusinessBlocksSelect(sql); return tx.$queryRawUnsafe(sql, ...args); };
    await identity(q, true);
    const table = await q(`SELECT to_regclass('${TABLE}') IS NOT NULL AS installed LIMIT 1`);
    if (!table[0]?.installed) return null;
    const immutable = await q(`SELECT count(*)::int AS count FROM pg_trigger WHERE tgrelid=to_regclass('${TABLE}')
      AND ((tgname='rentabilidad_runtime_immutable' AND tgtype=31) OR (tgname='rentabilidad_runtime_no_truncate' AND tgtype=34))
      AND tgenabled='A' AND NOT tgisinternal AND tgqual IS NULL AND tgnargs=0
      AND tgfoid=to_regprocedure('public.rentabilidad_runtime_append_only()') LIMIT 1`);
    if (immutable[0]?.count !== 2 || !await detailCacheInstalled(tx, 'STAGING')) throw new RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503);
    const source = await readRuntimeSource(q), head = source.heads.find(h => h.period === period)!;
    const rows = await q(`SELECT ${kind}::text AS payload,${kind}_hash AS hash FROM ${TABLE}
      WHERE scope_hash=$1 AND schema_version=$2 AND period=$3 AND revision=$4::bigint AND source_hash=$5
        AND snapshot_id=$6::uuid AND snapshot_version=$7 AND snapshot_hash=$8 LIMIT 1`,
      [RUNTIME_PRESENTATION_SCOPE, RUNTIME_PRESENTATION_SCHEMA, period, source.revision, source.sourceHash, head.id, head.version, head.hash]);
    if (rows.length !== 1) throw new RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503);
    const payload = JSON.parse(rows[0].payload);
    if (sourceHash(payload) !== rows[0].hash) throw new RentabilidadError('RUNTIME_PRESENTATION_HASH_MISMATCH', 409);
    if (kind === 'summary') {
      const summary = validateFastSummary(payload);
      if (summary.period !== period || summary.revision !== source.revision || summary.snapshot.id !== head.id
        || summary.snapshot.version !== head.version || summary.snapshot.sourceHash !== head.hash) throw new RentabilidadError('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
      return summary;
    }
    assertPublicDetailReport(payload);
    if (payload.period !== period || payload.mode !== 'real' || payload.snapshot?.id !== head.id || payload.snapshot?.version !== head.version
      || payload.snapshot?.sourceHash !== head.hash) throw new RentabilidadError('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
    return payload;
  }, { isolationLevel: 'RepeatableRead', timeout: 15_000, maxWait: 5_000 });
}
/** Explicit controlled publisher only. No GET, scheduler or provider mutation calls it. */
export async function publishRuntimePresentations(input: RuntimePresentation[], actorId: number, beforeInsert?: (tx: { $queryRawUnsafe: (sql: string, ...args: any[]) => Promise<any[]>; $executeRawUnsafe: (sql: string, ...args: any[]) => Promise<number> }) => Promise<void>) {
  if (actorId !== 3 || process.env.AREA4_OWNER_USER_ID !== '3' || process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1'
    || process.env.IO_PRODUCTION_READ_ONLY === '1') throw new RentabilidadError('RENTABILIDAD_READ_ONLY', 403);
  const rows = input.map(validateRuntimePresentation);
  if (rows.length !== 12 || rows.some((r, i) => r.period !== `2026-${String(i + 1).padStart(2, '0')}`)
    || new Set(rows.map(r => r.sourceHash)).size !== 1) throw Error('RUNTIME_PRESENTATION_COVERAGE_REQUIRED');
  const db = await database();
  return db.$transaction(async tx => {
    const q: Query = (sql, args = []) => tx.$queryRawUnsafe(sql, ...args);
    await identity(q, false);
    for (const lock of ['rentabilidad:fast-get-revision:v1', 'rentabilidad:reconciliation:v1', 'rentabilidad:pr25:panel-context', 'rentabilidad:writer:v1'])
      await q('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1', [lock]);
    // Same native freshness proof; annual evidence and event/context heads are pinned too.
    const current = await readRuntimeSource(q);
    for (const row of rows) {
      const h = current.heads.find(h => h.period === row.period)!;
      if (row.sourceHash !== current.sourceHash || row.revision !== current.revision || row.snapshot.id !== h.id
        || row.snapshot.version !== h.version || row.snapshot.hash !== h.hash) throw Error('RUNTIME_PRESENTATION_SOURCE_CHANGED');
      if (row === rows[0] && beforeInsert) await beforeInsert(tx);
      await tx.$executeRawUnsafe(`INSERT INTO ${TABLE}(scope_hash,schema_version,period,revision,source_hash,snapshot_id,snapshot_version,snapshot_hash,summary,summary_hash,report,report_hash,actor_id)
        VALUES($1,$2,$3,$4::bigint,$5,$6::uuid,$7,$8,$9::jsonb,$10,$11::jsonb,$12,3) ON CONFLICT DO NOTHING`,
        row.scope,row.schema,row.period,row.revision,row.sourceHash,row.snapshot.id,row.snapshot.version,row.snapshot.hash,
        JSON.stringify(row.summary),sourceHash(row.summary),JSON.stringify(row.report),sourceHash(row.report));
      const stored = await q(`SELECT summary_hash,report_hash FROM ${TABLE} WHERE scope_hash=$1 AND period=$2 AND source_hash=$3 LIMIT 1`, [row.scope,row.period,row.sourceHash]);
      if (stored.length !== 1 || stored[0].summary_hash !== sourceHash(row.summary) || stored[0].report_hash !== sourceHash(row.report)) throw Error('RUNTIME_PRESENTATION_CONFLICT');
    }
    return { complete: true, revision: current.revision, sourceHash: current.sourceHash, periods: rows.map(r => r.period) };
  }, { isolationLevel: 'RepeatableRead', timeout: 60_000, maxWait: 10_000 });
}
