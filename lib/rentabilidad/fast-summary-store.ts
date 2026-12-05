import { businessBlocksStageConfigured, assertBusinessBlocksSelect } from './bloques-reader';
import { FAST_SCOPE, FAST_SUMMARY_SCHEMA, GET_GRAPH, memoizeSnapshotQueries, prepareFastSummary, validateFastSummary, type FastSummary } from './fast-summary';
import { BUSINESS_BLOCKS_ENGINE } from './bloques';
import { RentabilidadError } from './types';

export function assertFastSummaryStage(env: Record<string, string | undefined> = process.env) {
  if (!businessBlocksStageConfigured(env) || env.RENTABILIDAD_ENABLED !== '1') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
}
export const GET_DEPENDENCIES = ['facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas',
  'componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton','empresas_grupo_draxton',
  'clientes_web','contratos_proveedor_draxton','rentabilidad_snapshots','rentabilidad_versiones','rentabilidad_lineas',
  'historial_ubicaciones_facturas_recibidas','soportes_confirming_draxton','imputaciones_coste_cliente',
  'repartos_coste_cliente','documentos_coste_operadora','fuentes_coste_operadora'];
export const FAST_HEAD_SQL = `SELECT r.revision::text AS revision,s.id,s.version,s.source_hash AS hash
  FROM rentabilidad_get_revisions r CROSS JOIN LATERAL (
    SELECT id,version,source_hash FROM rentabilidad_snapshots WHERE month=$1
    ORDER BY CASE WHEN kind='PROYECCION' THEN 0 ELSE 1 END,kind ASC,version DESC LIMIT 1
  ) s WHERE r.graph=$2 ORDER BY r.revision DESC LIMIT 1`;
async function identity(tx: any, ro: boolean) {
  const rows = await tx.$queryRawUnsafe(`SELECT current_database() AS db,current_user AS usr,
    current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,
    current_setting('session_replication_role') AS replication LIMIT 1`);
  if (rows.length !== 1 || rows[0].db !== 'io_staging_finanzas' || rows[0].usr !== 'io_staging_finanzas'
    || rows[0].ro !== (ro ? 'on' : 'off') || rows[0].isolation !== (ro ? 'repeatable read' : 'read committed') || rows[0].replication !== 'origin') throw Error('FAST_SUMMARY_IDENTITY_REQUIRED');
}
async function db() { assertFastSummaryStage(); return (await import('../prisma')).prisma; }
/** Caller MUST invoke live requireRentabilidadPage/Admin before this function, every request.
 * No in-memory financial cache: head and ONE monthly JSON are read in the same snapshot.
 * No source writes, rebuild, pin scan, timers, sessions or deferred invalidation. */
export async function readFastSummary(period: string): Promise<FastSummary | null> {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(period)) throw Error('FAST_SUMMARY_PERIOD_INVALID');
  if (!businessBlocksStageConfigured() || process.env.RENTABILIDAD_ENABLED !== '1') return null;
  const prisma = await db();
  return prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY'); await identity(tx, true);
    const installed: any[] = await tx.$queryRawUnsafe(`SELECT to_regclass('public.rentabilidad_public_month_summaries') IS NOT NULL
      AND to_regclass('public.rentabilidad_get_revisions') IS NOT NULL AS installed LIMIT 1`);
    if (installed[0]?.installed !== true) return null;
    const coverage: any[] = await tx.$queryRawUnsafe(`SELECT count(t.oid)::int AS count FROM pg_trigger t
      JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND t.tgname='rentabilidad_fast_get_revision' AND t.tgenabled='A' AND t.tgtype=62
        AND t.tgfoid='public.rentabilidad_get_revision_bump()'::regprocedure
        AND c.relname=ANY($1::text[]) LIMIT 1`, GET_DEPENDENCIES);
    if (coverage[0]?.count !== GET_DEPENDENCIES.length) return null;
    const heads: any[] = await tx.$queryRawUnsafe(FAST_HEAD_SQL, period, GET_GRAPH);
    if (!heads.length) return null;
    const h = heads[0];
    const rows: any[] = await tx.$queryRawUnsafe(`SELECT payload,projection_hash AS hash FROM rentabilidad_public_month_summaries
      WHERE scope_hash=$1 AND revision=$2::bigint AND period=$3 AND snapshot_id=$4 AND snapshot_version=$5
        AND snapshot_hash=$6 AND engine=$7 AND schema_version=$8 LIMIT 1`,
      FAST_SCOPE,h.revision,period,h.id,h.version,h.hash,BUSINESS_BLOCKS_ENGINE,FAST_SUMMARY_SCHEMA);
    if (!rows.length) return null;
    const dto = validateFastSummary(rows[0].payload);
    if (dto.scope !== FAST_SCOPE || dto.period !== period || dto.revision !== h.revision || dto.snapshot.id !== h.id
      || dto.snapshot.version !== h.version || dto.snapshot.sourceHash !== h.hash || dto.projectionHash !== rows[0].hash) throw Error('FAST_SUMMARY_HEAD_MISMATCH');
    return dto;
  }, { isolationLevel: 'RepeatableRead', timeout: 15_000, maxWait: 10_000 });
}
async function actor(tx: any, actorId: number) {
  if (actorId !== 3) throw Error('FAST_SUMMARY_OWNER_REQUIRED');
  const rows = await tx.$queryRawUnsafe(`SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1`, actorId);
  if (rows.length !== 1 || rows[0].id !== 3) throw Error('FAST_SUMMARY_OWNER_REQUIRED');
}
/** Explicit invocation only (existing recalculate or controlled seed). Does NOT rebuild inputs.
 * 12 exact period engines, memoized source queries, ONE RR/RO snapshot including material.
 * Missing photos abort the entire year; never fabricated zeros or synthetic legacy DTOs. */
export async function prepareFastSummaryYear(year: string, actorId: number): Promise<FastSummary[]> {
  if (!/^20\d{2}$/.test(year)) throw Error('FAST_SUMMARY_YEAR_INVALID');
  const prisma = await db();
  return prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY'); await identity(tx, true); await actor(tx, actorId);
    const query = memoizeSnapshotQueries(async (sql, args = []) => { assertBusinessBlocksSelect(sql); return tx.$queryRawUnsafe(sql, ...args); });
    const { readBusinessBlocksSource, readBusinessBlocksMaterialOverlay } = await import('./bloques-reader');
    const { compactReportPresentation } = await import('./presentation');
    const { applyReportMode } = await import('./report');
    const preparedAt = new Date().toISOString(), result: FastSummary[] = [];
    for (let i = 1; i <= 12; i++) {
      const period = `${year}-${String(i).padStart(2, '0')}`;
      const heads = await query(FAST_HEAD_SQL, [period, GET_GRAPH]);
      if (heads.length !== 1) throw Error('FAST_SUMMARY_YEAR_PHOTO_MISSING');
      const h = heads[0];
      const rows = await query('SELECT payload FROM rentabilidad_snapshots WHERE id=$1 LIMIT 1', [h.id]);
      if (rows.length !== 1) throw Error('FAST_SUMMARY_YEAR_PHOTO_MISSING');
      const report = compactReportPresentation(applyReportMode({ ...rows[0].payload, period }, 'real'));
      const blocks = await readBusinessBlocksMaterialOverlay(query, await readBusinessBlocksSource(query, report));
      result.push(prepareFastSummary(blocks, { id: h.id, version: h.version, sourceHash: h.hash }, h.revision, preparedAt));
    }
    if (new Set(result.map(r => r.revision)).size !== 1) throw Error('FAST_SUMMARY_REVISION_MISMATCH');
    return result;
  }, { isolationLevel: 'RepeatableRead', timeout: 300_000, maxWait: 15_000 });
}
export async function publishFastSummaryYear(prepared: FastSummary[], actorId: number) {
  const rows = prepared.map(validateFastSummary);
  if (rows.length !== 12 || new Set(rows.map(r => r.revision)).size !== 1
    || rows.some((r,i) => r.period !== `${rows[0].period.slice(0,4)}-${String(i+1).padStart(2,'0')}`)) throw Error('FAST_SUMMARY_YEAR_COVERAGE_REQUIRED');
  if (process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1') throw Error('FAST_SUMMARY_READ_ONLY');
  const prisma = await db();
  return prisma.$transaction(async tx => {
    await identity(tx, false); await actor(tx, actorId);
    await tx.$queryRawUnsafe(`SELECT pg_advisory_xact_lock(hashtextextended('rentabilidad:fast-get-revision:v1',0))::text AS locked LIMIT 1`);
    // ReadCommitted plus the revision advisory lock observes the latest committed
    // head. Also lock source tables (NOWAIT) before CAS and the short insert.
    // SHARE permits source reads; source writes wait until this short publish ends.
    await tx.$executeRawUnsafe(`LOCK TABLE facturas,facturas_emitidas,facturas_recibidas,vinculaciones_facturas,componentes_venta_servicio,
      proveedores_venta_referencia,contratos_draxton,empresas_grupo_draxton,clientes_web,contratos_proveedor_draxton,
      rentabilidad_snapshots,rentabilidad_versiones,rentabilidad_lineas,historial_ubicaciones_facturas_recibidas,soportes_confirming_draxton,
      imputaciones_coste_cliente,repartos_coste_cliente,documentos_coste_operadora,fuentes_coste_operadora IN SHARE MODE NOWAIT`);
    for (const r of rows) {
      const heads: any[] = await tx.$queryRawUnsafe(FAST_HEAD_SQL,r.period,GET_GRAPH);
      const h = heads[0];
      if (!h || h.revision !== r.revision || h.id !== r.snapshot.id || h.version !== r.snapshot.version || h.hash !== r.snapshot.sourceHash) throw Error('FAST_SUMMARY_SOURCE_CHANGED');
      await tx.$executeRawUnsafe(`INSERT INTO rentabilidad_public_month_summaries
        (scope_hash,revision,period,snapshot_id,snapshot_version,snapshot_hash,engine,schema_version,projection_hash,payload,prepared_at)
        VALUES($1,$2::bigint,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::timestamptz) ON CONFLICT DO NOTHING`,
        FAST_SCOPE,r.revision,r.period,r.snapshot.id,r.snapshot.version,r.snapshot.sourceHash,r.engine,r.schema,r.projectionHash,JSON.stringify(r),r.preparedAt);
      const stored: any[] = await tx.$queryRawUnsafe(`SELECT payload,projection_hash AS hash FROM rentabilidad_public_month_summaries
        WHERE scope_hash=$1 AND revision=$2::bigint AND period=$3 AND engine=$4 AND schema_version=$5 LIMIT 1`,FAST_SCOPE,r.revision,r.period,r.engine,r.schema);
      if (stored[0]?.hash !== r.projectionHash) {
        const old = validateFastSummary(stored[0]?.payload);
        const { preparedAt: _oldAt, projectionHash: _oldHash, ...oldBody } = old;
        const { preparedAt: _newAt, projectionHash: _newHash, ...newBody } = r;
        if (JSON.stringify(oldBody) !== JSON.stringify(newBody)) throw Error('FAST_SUMMARY_PUBLICATION_CONFLICT');
      }
    }
    return { ready: true, revision: rows[0].revision, periods: rows.map(r => r.period) };
  }, { isolationLevel: 'ReadCommitted', timeout: 30_000, maxWait: 15_000 });
}
export async function refreshFastSummaryYear(year: string, actorId: number) {
  return publishFastSummaryYear(await prepareFastSummaryYear(year, actorId), actorId);
}
