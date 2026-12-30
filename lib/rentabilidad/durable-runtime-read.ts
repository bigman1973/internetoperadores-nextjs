import type { FastSummary } from './fast-summary';
import type { DerivedPublicationStatus } from './derived-publication-status';
import { derivedPublicationStatus } from './derived-publication-status';

export type DurableRuntimeEnvironment = 'STAGING' | 'PRODUCTION';
export type DurableRuntimeQuery = (sql: string, args?: unknown[]) => Promise<any[]>;
export type DurableRuntimePublication = { id: string; version: number; hash: string };
export type DurableRuntimeHead = {
  period: string; id: string; version: number; hash: string;
  detailHash: string; summaryHash: string; runtimeSummaryHash: string; runtimeReportHash: string;
};
export type DurableRuntimePackageMetadata = {
  environment: DurableRuntimeEnvironment; schema: string; scope: string;
  revision: string; servedRevision: string; currentRevision: string; sourceHash: string;
  currentSourceHash?: string; publication?: DurableRuntimePublication;
  sourcePin: string; heads: DurableRuntimeHead[]; publicationStatus: DerivedPublicationStatus;
};

const TABLE = 'public.rentabilidad_runtime_presentations';
const PERIODS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
// Exact released Production constants. Staging intentionally does not yet export
// Production PR25 DTO types; never load its copied writer to invent that support.
const PRODUCTION_SCHEMA = 'PR25_RUNTIME_PRESENTATION_PRODUCTION_V1';
const PRODUCTION_SCOPE = '9eba035e51ce8b85a6eeec409b2d1eeec58b1df775b1641168ac50c70ac37d66';
const PRODUCTION_SUMMARY_SCHEMA = 'io-production-fast-summary-pr25-v1';
const PRODUCTION_SUMMARY_SCOPE = 'e2e8e6aa7bbc00c61f52e1d988ea4a7b0196c08bd8eeb075103de94b1eb920b2';
const SHA = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const REVISION = /^[1-9]\d*$/;
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;

async function fail(code = 'RUNTIME_PRESENTATION_MISSING', status = 503): Promise<never> {
  const { RentabilidadError } = await import('./types');
  throw new RentabilidadError(code, status);
}
async function contracts(environment: DurableRuntimeEnvironment) {
  const fast = await import('./fast-summary');
  const detail = await import('./detail-cache');
  const { BUSINESS_BLOCKS_ENGINE: engine } = await import('./bloques');
  if (environment === 'PRODUCTION') return { schema: PRODUCTION_SCHEMA, scope: PRODUCTION_SCOPE,
    graph: fast.PRODUCTION_GET_GRAPH, fastScope: fast.FAST_PRODUCTION_SCOPE, fastSchema: fast.FAST_PRODUCTION_SCHEMA,
    summarySchema: PRODUCTION_SUMMARY_SCHEMA, summaryScope: PRODUCTION_SUMMARY_SCOPE, engine, detail };
  const runtime = await import('./runtime-presentation');
  return { schema: runtime.RUNTIME_PRESENTATION_SCHEMA, scope: runtime.RUNTIME_PRESENTATION_SCOPE,
    graph: fast.GET_GRAPH, fastScope: fast.FAST_SCOPE, fastSchema: fast.FAST_SUMMARY_SCHEMA,
    summarySchema: fast.FAST_SUMMARY_SCHEMA, summaryScope: fast.FAST_SCOPE, engine, detail };
}
async function environmentConfigured(): Promise<DurableRuntimeEnvironment | null> {
  const { detailCacheEnvironment } = await import('./detail-cache-store');
  const environment = detailCacheEnvironment();
  if (environment === 'STAGING') {
    const { runtimePresentationConfigured } = await import('./runtime-presentation-store');
    return runtimePresentationConfigured() ? environment : null;
  }
  if (environment === 'PRODUCTION') {
    const { fastSummaryProductionConfigured } = await import('./fast-summary-production');
    return fastSummaryProductionConfigured() ? environment : null;
  }
  return null;
}
async function identity(q: DurableRuntimeQuery, environment: DurableRuntimeEnvironment) {
  const rows = await q("SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1");
  const db = environment === 'STAGING' ? 'io_staging_finanzas' : 'railway';
  const usr = environment === 'STAGING' ? db : 'postgres';
  if (rows.length !== 1 || rows[0].db !== db || rows[0].usr !== usr || rows[0].ro !== 'on'
    || rows[0].isolation !== 'repeatable read' || rows[0].replication !== 'origin') {
    return fail(environment === 'STAGING' ? 'RENTABILIDAD_STAGING_REQUIRED' : 'RUNTIME_PRESENTATION_PRODUCTION_IDENTITY_REQUIRED', environment === 'STAGING' ? 404 : 403);
  }
  // STAGING must resolve the same configured owner as the live Next/Area4 gate.
  // A sole legacy actor is already canonical there; explicit/ambiguous owners
  // still fail closed. Production keeps its exact explicit-owner contract.
  const ownerConfigured = environment === 'STAGING'
    ? (await import('../area4/policy')).configuredArea4OwnerId(process.env) === 3
    : process.env.AREA4_OWNER_USER_ID === '3';
  if (!ownerConfigured) return fail('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
  const actors = await q("SELECT id FROM usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1");
  if (actors.length !== 1 || actors[0].id !== 3) return fail('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
}
async function installed(q: DurableRuntimeQuery, environment: DurableRuntimeEnvironment) {
  const table = await q(`SELECT to_regclass('${TABLE}') IS NOT NULL AS installed LIMIT 1`);
  if (table.length !== 1 || table[0].installed !== true) return false;
  const immutable = await q(`SELECT count(*)::int AS count FROM pg_trigger WHERE tgenabled='A'
    AND NOT tgisinternal AND tgqual IS NULL AND tgnargs=0 AND (
      (tgrelid=to_regclass('${TABLE}') AND tgfoid=to_regprocedure('public.rentabilidad_runtime_append_only()')
        AND ((tgname='rentabilidad_runtime_immutable' AND tgtype=31) OR (tgname='rentabilidad_runtime_no_truncate' AND tgtype=34)))
      OR (tgrelid=to_regclass('public.rentabilidad_pr25_panel_context') AND tgfoid=to_regprocedure('public.rentabilidad_pr25_panel_context_append_only()')
        AND ((tgname='rentabilidad_pr25_panel_context_no_mutation' AND tgtype=31) OR (tgname='rentabilidad_pr25_panel_context_no_truncate' AND tgtype=34)))
      OR (tgrelid=to_regclass('public.rentabilidad_reconciliation_events') AND tgfoid=to_regprocedure('public.rentabilidad_reconciliation_append_only()')
        AND ((tgname='rentabilidad_reconciliation_no_mutation' AND tgtype=31) OR (tgname='rentabilidad_reconciliation_no_truncate' AND tgtype=34)))
    ) LIMIT 1`);
  const { detailCacheInstalled } = await import('./detail-cache-store');
  // Existing native dependency/installation proof, through this SELECT-only query.
  const tx = { $queryRawUnsafe: (sql: string, ...args: any[]) => q(sql, args),
    $executeRawUnsafe: async () => fail('RENTABILIDAD_READ_ONLY', 403) };
  if (immutable.length !== 1 || immutable[0].count !== 6 || !await detailCacheInstalled(tx, environment)) return fail();
  if (environment === 'PRODUCTION') {
    const { productionFastSummaryInstalled } = await import('./fast-summary-production');
    if (!await productionFastSummaryInstalled(tx)) return fail();
  }
  return true;
}

async function currentSource(q: DurableRuntimeQuery, environment: DurableRuntimeEnvironment, revision: string) {
  if (environment === 'STAGING') {
    const { readRuntimeSource } = await import('./runtime-presentation-store');
    try {
      const source = await readRuntimeSource(async (sql, args = []) => {
        const rows = await q(sql, args);
        if (sql.includes('unnest($1::text[])')) {
          // The existing source reader uses one missing-base code for both a
          // normal gap and bad coverage. Only a proper ordered subset may fall
          // back; duplicate/out-of-year/invalid native metadata is corruption.
          const seen = new Set<string>();
          let previous = '';
          for (const r of rows) {
            if (!PERIODS.includes(r.period) || seen.has(r.period) || r.period <= previous || !UUID.test(r.id)
              || !positive(r.version) || ![r.hash, r.detailHash, r.summaryHash].every(h => typeof h === 'string' && SHA.test(h))) {
              return fail('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
            }
            seen.add(r.period); previous = r.period;
          }
        }
        return rows;
      });
      if (source.revision !== revision || !SHA.test(source.sourceHash)) return fail();
      return source.sourceHash;
    } catch (error) {
      // Only the ordinary DETAIL -> SUMMARY -> runtime gap. Never suppress a bad
      // installation, malformed source, identity failure, SQL failure or corruption.
      if ((error as any)?.code === 'RECONCILIATION_SEALED_BASE_MISSING') return undefined;
      throw error;
    }
  }
  const runtime: any = await import('./runtime-presentation');
  const fast: any = await import('./fast-summary');
  if (runtime.PRODUCTION_RUNTIME_PRESENTATION_SCHEMA !== PRODUCTION_SCHEMA
    || runtime.PRODUCTION_RUNTIME_PRESENTATION_SCOPE !== PRODUCTION_SCOPE
    || typeof runtime.validateProductionRuntimePresentation !== 'function'
    || fast.FAST_PRODUCTION_PR25_SCHEMA !== PRODUCTION_SUMMARY_SCHEMA
    || fast.FAST_PRODUCTION_PR25_SCOPE !== PRODUCTION_SUMMARY_SCOPE) return undefined;
  // Lazy only when this checkout really supports the released PR25 module.
  const { loadProductionRuntimeAdapter } = await import('./production-runtime-adapter');
  const adapter = await loadProductionRuntimeAdapter();
  if (typeof adapter.readProductionRuntimeSource !== 'function') return undefined;
  // Preflight native coverage: the released source reader's generic 503 must not
  // hide corruption or a damaged installation. Only a real coverage gap is pending.
  const { FAST_PRODUCTION_HEAD_SQL } = await import('./fast-summary-production');
  const headRows = await q(FAST_PRODUCTION_HEAD_SQL, [fast.PRODUCTION_GET_GRAPH]);
  if (headRows.length !== 1) return undefined;
  const h = headRows[0];
  if (h.revision !== revision || !UUID.test(h.id) || !positive(h.version) || !SHA.test(h.hash)) return fail();
  const c = await contracts('PRODUCTION');
  const coverage = await q(`SELECT m.period FROM unnest($1::text[]) m(period)
    JOIN public.rentabilidad_public_detail_reports d ON d.environment='PRODUCTION' AND d.mode='real' AND d.period=m.period
      AND d.revision=$2::bigint AND d.head_id=$3::uuid AND d.head_version=$4 AND d.head_hash=$5
      AND d.scope_hash=$6 AND d.engine=$7 AND d.schema_version=$8 AND d.conversion_version=$9
    JOIN public.rentabilidad_production_fast_summaries f ON f.period=m.period AND f.revision=$2::bigint
      AND f.publication_id=$3::uuid AND f.publication_version=$4 AND f.publication_manifest_hash=$5
      AND f.scope_hash=$10 AND f.engine=$7 AND f.schema_version=$11 ORDER BY m.period LIMIT 13`,
  [PERIODS, revision, h.id, h.version, h.hash, c.detail.detailCacheScope('PRODUCTION'), c.engine,
    c.detail.DETAIL_CACHE_SCHEMA, c.detail.DETAIL_CACHE_CONVERSION, c.fastScope, c.fastSchema]);
  if (coverage.length < 12) return undefined;
  if (coverage.length !== 12 || coverage.some((r, i) => r.period !== PERIODS[i])) return fail();
  const source = await adapter.readProductionRuntimeSource(q);
  if (source.revision !== revision || !SHA.test(source.sourceHash)) return fail();
  return source.sourceHash as string;
}

/** Caller MUST authorize its live session before EVERY call. This also proves the
 * environment, exact RR/RO DB identity and active actor3, even in a caller-owned tx.
 * Historical selection never uses the current snapshot/publication to evict an old
 * package. Only native metadata/scalars leave SQL; not twelve financial JSONs.
 * Append-only tables/write receipts are the trust anchor for unread DTO bytes;
 * the selected DTO's canonical hash is additionally checked before serving it. */
export async function readDurableRuntimePackageMetadataFromTransaction(
  query: DurableRuntimeQuery, environment: DurableRuntimeEnvironment,
): Promise<DurableRuntimePackageMetadata | null> {
  if (!['STAGING', 'PRODUCTION'].includes(environment)) return fail('INVALID_MODE', 400);
  if (await environmentConfigured() !== environment) return null;
  const { assertBusinessBlocksSelect } = await import('./bloques-guards');
  const q: DurableRuntimeQuery = (sql, args = []) => { assertBusinessBlocksSelect(sql); return query(sql, args); };
  await identity(q, environment);
  if (!await installed(q, environment)) return null;
  const c = await contracts(environment), production = environment === 'PRODUCTION';
  const revisions = await q(`SELECT v.revision::text AS revision FROM public.${production ? 'rentabilidad_production_fast_revisions' : 'rentabilidad_get_revisions'} v
    WHERE v.graph=$1 ORDER BY v.revision DESC LIMIT 1`, [c.graph]);
  if (revisions.length !== 1 || !REVISION.test(revisions[0].revision)) return fail();
  const currentRevision: string = revisions[0].revision;
  const currentSourceHash = await currentSource(q, environment, currentRevision);
  const publicationColumns = production ? ',publication_id AS "publicationId",publication_version AS "publicationVersion",publication_hash AS "publicationHash"' : '';
  const groupPublication = production ? ',publication_id,publication_version,publication_hash' : '';
  // Paginate packages, not months. A partial newer publication is never a candidate.
  // RepeatableRead makes OFFSET stable; numeric revision then completion time orders
  // same-revision event/context republishes. Never order by the requested month.
  for (let offset = 0; ; offset += 25) {
    const candidates = await q(`SELECT r.revision::text AS revision,source_hash AS "sourceHash"${publicationColumns},max(prepared_at)::text AS "completedAt"
      FROM ${TABLE} r WHERE scope_hash=$1 AND schema_version=$2 AND period=ANY($3::text[]) AND r.revision<=$4::bigint
      GROUP BY r.revision,source_hash${groupPublication}
      HAVING count(*)=12 AND count(DISTINCT period)=12
      ORDER BY r.revision DESC,max(prepared_at) DESC,source_hash DESC${groupPublication} LIMIT 25 OFFSET ${offset}`,
    [c.scope, c.schema, PERIODS, currentRevision]);
    for (const candidate of candidates) {
      if (!REVISION.test(candidate.revision) || !SHA.test(candidate.sourceHash)
        || production && (!UUID.test(candidate.publicationId) || !positive(candidate.publicationVersion) || !SHA.test(candidate.publicationHash))) {
        return fail('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
      }
      const publication = production ? { id: candidate.publicationId as string, version: candidate.publicationVersion as number, hash: candidate.publicationHash as string } : undefined;
      const originalJoins = production ? `
        JOIN public.rentabilidad_production_fast_revisions v ON v.revision=r.revision AND v.graph=$12
        JOIN public.rentabilidad_publicaciones_analiticas p ON p.id=r.publication_id AND p.version=r.publication_version AND p.manifest_hash=r.publication_hash
        JOIN public.rentabilidad_public_detail_reports d ON d.environment='PRODUCTION' AND d.mode='real' AND d.period=r.period AND d.revision=r.revision
          AND d.head_id=r.publication_id AND d.head_version=r.publication_version AND d.head_hash=r.publication_hash
          AND d.scope_hash=$5 AND d.engine=$6 AND d.schema_version=$7 AND d.conversion_version=$8
        JOIN public.rentabilidad_production_fast_summaries f ON f.period=r.period AND f.revision=r.revision
          AND f.publication_id=r.publication_id AND f.publication_version=r.publication_version AND f.publication_manifest_hash=r.publication_hash
          AND f.scope_hash=$9 AND f.engine=$6 AND f.schema_version=$10` : `
        JOIN public.rentabilidad_get_revisions v ON v.revision=r.revision AND v.graph=$12
        JOIN public.rentabilidad_snapshots s ON s.id=r.snapshot_id::text AND s.month=r.period AND s.version=r.snapshot_version AND s.source_hash=r.snapshot_hash
        JOIN public.rentabilidad_public_detail_reports d ON d.environment='STAGING' AND d.mode='real' AND d.period=r.period AND d.revision=r.revision
          AND d.head_id=r.snapshot_id AND d.head_version=r.snapshot_version AND d.head_hash=r.snapshot_hash
          AND d.scope_hash=$5 AND d.engine=$6 AND d.schema_version=$7 AND d.conversion_version=$8
        JOIN public.rentabilidad_public_month_summaries f ON f.period=r.period AND f.revision=r.revision
          AND f.snapshot_id=r.snapshot_id::text AND f.snapshot_version=r.snapshot_version AND f.snapshot_hash=r.snapshot_hash
          AND f.scope_hash=$9 AND f.engine=$6 AND f.schema_version=$10`;
      // Stage extracts top-level metadata together instead of repeatedly opening
      // large toasted documents. Keep nested containers JSONB and leaves TEXT:
      // missing/non-object paths retain the original ->>/#>> NULL semantics.
      const documents = { detail: ['d.payload', 'md'], summary: ['f.payload', 'mf'],
        runtimeSummary: ['r.summary', 'ms'], runtimeReport: ['r.report', 'mr'] } as const;
      const jsonText = (document: keyof typeof documents, ...parts: string[]) => {
        const [native, record] = documents[document];
        if (production) return parts.length === 1 ? `${native}->>'${parts[0]}'` : `${native}#>>'{${parts.join(',')}}'`;
        return `${record}."${parts[0]}"${parts.length === 1 ? '' : `#>>'{${parts.slice(1).join(',')}}'`}`;
      };
      const stageJsonJoins = production ? '' : `
        LEFT JOIN LATERAL jsonb_to_record(CASE WHEN jsonb_typeof(d.payload)='object' THEN d.payload ELSE '{}'::jsonb END)
          AS md("reportHash" text,"parityHash" text,"sourcePin" text,seal text,schema text,conversion text,environment text,scope text,engine text,period text,mode text,head jsonb,report jsonb) ON true
        LEFT JOIN LATERAL jsonb_to_record(CASE WHEN jsonb_typeof(f.payload)='object' THEN f.payload ELSE '{}'::jsonb END)
          AS mf("projectionHash" text,schema text,scope text,engine text,graph text,period text,revision text,snapshot jsonb) ON true
        LEFT JOIN LATERAL jsonb_to_record(CASE WHEN jsonb_typeof(r.summary)='object' THEN r.summary ELSE '{}'::jsonb END)
          AS ms(schema text,scope text,engine text,graph text,period text,revision text,snapshot jsonb) ON true
        LEFT JOIN LATERAL jsonb_to_record(CASE WHEN jsonb_typeof(r.report)='object' THEN r.report ELSE '{}'::jsonb END)
          AS mr(period text,mode text,snapshot jsonb) ON true`;
      const publicationWhere = production ? ' AND r.publication_id=$13::uuid AND r.publication_version=$14 AND r.publication_hash=$15' : '';
      // Native metadata is checked against the ORIGINAL revision/publication, never
      // current MAX(snapshot/version). Runtime hashes differ from native hashes:
      // runtime contains published overlays, so equating them would reject valid DTOs.
      const rows = await q(`SELECT r.period,r.revision::text AS revision,r.source_hash AS "sourceHash",
          r.snapshot_id AS id,r.snapshot_version AS version,r.snapshot_hash AS hash,r.actor_id AS actor,
          r.summary_hash AS "runtimeSummaryHash",r.report_hash AS "runtimeReportHash",
          d.report_hash AS "detailHash",f.projection_hash AS "summaryHash",d.source_pin AS "sourcePin",
          ${jsonText('detail', 'reportHash')} AS "detailPayloadHash",${jsonText('detail', 'parityHash')} AS "detailParityHash",${jsonText('detail', 'sourcePin')} AS "detailSourcePin",
          ${jsonText('detail', 'seal')} AS "detailSeal",${jsonText('summary', 'projectionHash')} AS "summaryProjectionHash",
          (${jsonText('detail', 'schema')}=d.schema_version AND ${jsonText('detail', 'conversion')}=d.conversion_version
            AND ${jsonText('detail', 'environment')}=d.environment AND ${jsonText('detail', 'scope')}=d.scope_hash AND ${jsonText('detail', 'engine')}=d.engine
            AND ${jsonText('detail', 'period')}=d.period AND ${jsonText('detail', 'mode')}=d.mode
            AND ${jsonText('detail', 'head', 'revision')}=d.revision::text AND ${jsonText('detail', 'head', 'id')}=d.head_id::text
            AND ${jsonText('detail', 'head', 'version')}=d.head_version::text AND ${jsonText('detail', 'head', 'hash')}=d.head_hash
            AND ${jsonText('detail', 'report', 'snapshot', 'id')}=r.snapshot_id::text AND ${jsonText('detail', 'report', 'snapshot', 'version')}=r.snapshot_version::text
            AND ${jsonText('detail', 'report', 'snapshot', 'sourceHash')}=r.snapshot_hash) AS "nativeDetailValid",
          (${jsonText('summary', 'schema')}=f.schema_version AND ${jsonText('summary', 'scope')}=f.scope_hash AND ${jsonText('summary', 'engine')}=f.engine
            AND ${jsonText('summary', 'graph')}=$12 AND ${jsonText('summary', 'period')}=r.period AND ${jsonText('summary', 'revision')}=r.revision::text
            AND ${jsonText('summary', 'snapshot', 'id')}=${production ? 'r.publication_id' : 'r.snapshot_id'}::text
            AND ${jsonText('summary', 'snapshot', 'version')}=${production ? 'r.publication_version' : 'r.snapshot_version'}::text
            AND ${jsonText('summary', 'snapshot', 'sourceHash')}=${production ? 'r.publication_hash' : 'r.snapshot_hash'}) AS "nativeSummaryValid",
          (${jsonText('runtimeSummary', 'schema')}=$${production ? 16 : 13} AND ${jsonText('runtimeSummary', 'scope')}=$${production ? 17 : 14} AND ${jsonText('runtimeSummary', 'engine')}=$6 AND ${jsonText('runtimeSummary', 'graph')}=$12
            AND ${jsonText('runtimeSummary', 'period')}=r.period AND ${jsonText('runtimeSummary', 'revision')}=r.revision::text
            AND ${jsonText('runtimeSummary', 'snapshot', 'id')}=r.snapshot_id::text AND ${jsonText('runtimeSummary', 'snapshot', 'version')}=r.snapshot_version::text
            AND ${jsonText('runtimeSummary', 'snapshot', 'sourceHash')}=r.snapshot_hash AND ${jsonText('runtimeReport', 'period')}=r.period AND ${jsonText('runtimeReport', 'mode')}='real'
            AND ${jsonText('runtimeReport', 'snapshot', 'id')}=r.snapshot_id::text AND ${jsonText('runtimeReport', 'snapshot', 'version')}=r.snapshot_version::text
            AND ${jsonText('runtimeReport', 'snapshot', 'sourceHash')}=r.snapshot_hash) AS "runtimeMetadataValid"
        FROM ${TABLE} r ${originalJoins}${stageJsonJoins}
        WHERE r.scope_hash=$1 AND r.schema_version=$2 AND r.revision=$3::bigint AND r.source_hash=$4
          AND r.period=ANY($11::text[])${publicationWhere} ORDER BY r.period LIMIT 13`,
      [c.scope, c.schema, candidate.revision, candidate.sourceHash, c.detail.detailCacheScope(environment), c.engine,
        c.detail.DETAIL_CACHE_SCHEMA, c.detail.DETAIL_CACHE_CONVERSION, c.fastScope, c.fastSchema, PERIODS, c.graph,
        ...(publication ? [publication.id, publication.version, publication.hash] : []), c.summarySchema, c.summaryScope]);
      // A full runtime package with absent native coverage is incomplete: ignore
      // the entire package, never take eleven from it and one from its predecessor.
      if (rows.length < 12) continue;
      if (rows.length !== 12 || rows.some((r, i) => r.period !== PERIODS[i])) return fail('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
      const sourcePin = rows[0].sourcePin;
      for (const r of rows) {
        if (r.revision !== candidate.revision || r.sourceHash !== candidate.sourceHash || r.actor !== 3 || !UUID.test(r.id) || !positive(r.version)
          || ![r.hash, r.detailHash, r.summaryHash, r.runtimeSummaryHash, r.runtimeReportHash, r.sourcePin, r.detailSeal].every(h => typeof h === 'string' && SHA.test(h))
          || r.sourcePin !== sourcePin || r.detailPayloadHash !== r.detailHash || r.detailParityHash !== r.detailHash
          || r.detailSourcePin !== sourcePin || r.summaryProjectionHash !== r.summaryHash
          || r.nativeDetailValid !== true || r.nativeSummaryValid !== true || r.runtimeMetadataValid !== true) return fail('RUNTIME_PRESENTATION_HASH_MISMATCH', 409);
      }
      const servedRevision = candidate.revision as string;
      const publicationStatus = derivedPublicationStatus(servedRevision, currentRevision, candidate.sourceHash, currentSourceHash);
      return { environment, schema: c.schema, scope: c.scope, revision: servedRevision, servedRevision, currentRevision,
        sourceHash: candidate.sourceHash, ...(currentSourceHash === undefined ? {} : { currentSourceHash }),
        ...(publication ? { publication } : {}), sourcePin,
        heads: rows.map(r => ({ period: r.period, id: r.id, version: r.version, hash: r.hash,
          detailHash: r.detailHash, summaryHash: r.summaryHash, runtimeSummaryHash: r.runtimeSummaryHash, runtimeReportHash: r.runtimeReportHash })), publicationStatus };
    }
    if (candidates.length < 25) return fail();
  }
}

async function readPayload(q: DurableRuntimeQuery, p: DurableRuntimePackageMetadata, period: string, kind: 'summary' | 'report') {
  const h = p.heads.find(head => head.period === period)!;
  const productionWhere = p.publication ? ' AND publication_id=$9::uuid AND publication_version=$10 AND publication_hash=$11' : '';
  const rows = await q(`SELECT ${kind}::text AS payload,${kind}_hash AS hash FROM ${TABLE}
    WHERE scope_hash=$1 AND schema_version=$2 AND period=$3 AND revision=$4::bigint AND source_hash=$5
      AND snapshot_id=$6::uuid AND snapshot_version=$7 AND snapshot_hash=$8${productionWhere} LIMIT 2`,
  [p.scope, p.schema, period, p.servedRevision, p.sourceHash, h.id, h.version, h.hash,
    ...(p.publication ? [p.publication.id, p.publication.version, p.publication.hash] : [])]);
  if (rows.length !== 1 || typeof rows[0].payload !== 'string') return fail();
  const expectedHash = kind === 'summary' ? h.runtimeSummaryHash : h.runtimeReportHash;
  const { sourceHash } = await import('./types');
  let payload: any;
  try { payload = JSON.parse(rows[0].payload); } catch { return fail('RUNTIME_PRESENTATION_HASH_MISMATCH', 409); }
  if (rows[0].hash !== expectedHash || sourceHash(payload) !== expectedHash) return fail('RUNTIME_PRESENTATION_HASH_MISMATCH', 409);
  if (payload?.period !== period || payload.snapshot?.id !== h.id || payload.snapshot?.version !== h.version
    || payload.snapshot?.sourceHash !== h.hash) return fail('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
  if (kind === 'summary') {
    if (payload.revision !== p.servedRevision) return fail('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
    const c = await contracts(p.environment);
    if (payload.schema !== c.summarySchema || payload.scope !== c.summaryScope || payload.graph !== c.graph) return fail('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
    const fast: any = await import('./fast-summary');
    try {
      if (p.environment === 'PRODUCTION' && fast.FAST_PRODUCTION_PR25_SCHEMA !== PRODUCTION_SUMMARY_SCHEMA) {
        if (payload.selectedMaterial !== null || payload.ytdMaterial !== null) return fail('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
        const { projectionHash, ...body } = payload;
        if (!SHA.test(projectionHash) || sourceHash(body) !== projectionHash) return fail('RUNTIME_PRESENTATION_HASH_MISMATCH', 409);
        // Validation-only envelope alias for the identical strict transport/period/
        // structure schemas already shipped in Stage. No financial projector, no
        // payload mutation, no substituted identity is returned or persisted.
        const validationBody = { ...body, schema: fast.FAST_SUMMARY_SCHEMA, scope: fast.FAST_SCOPE, graph: fast.GET_GRAPH };
        fast.validateFastSummary({ ...validationBody, projectionHash: sourceHash(validationBody) });
      } else fast.validateFastSummary(payload);
    } catch { return fail('RUNTIME_PRESENTATION_HASH_MISMATCH', 409); }
  } else {
    if (payload.mode !== 'real') return fail('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
    const { assertPublicDetailReport } = await import('./detail-cache');
    assertPublicDetailReport(payload);
    if (p.environment === 'PRODUCTION') {
      const pin = payload.controls?.runtimePresentation;
      if (pin?.schema !== p.schema || pin.environment !== 'PRODUCTION' || pin.outputOnly !== true
        || pin.revision !== p.servedRevision || pin.sourceHash !== p.sourceHash) return fail('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409);
    }
  }
  // Return the exact parsed persisted DTO, not a projector/Zod reconstruction.
  return payload;
}
async function read<T>(fn: (q: DurableRuntimeQuery, p: DurableRuntimePackageMetadata) => Promise<T>): Promise<T | null> {
  const environment = await environmentConfigured();
  if (!environment) return null;
  const { prisma } = await import('../prisma');
  return prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const { assertBusinessBlocksSelect } = await import('./bloques-guards');
    const q: DurableRuntimeQuery = (sql, args = []) => { assertBusinessBlocksSelect(sql); return tx.$queryRawUnsafe(sql, ...args); };
    const p = await readDurableRuntimePackageMetadataFromTransaction(q, environment);
    return p ? fn(q, p) : null;
  }, { isolationLevel: 'RepeatableRead', timeout: 30_000, maxWait: 5_000 });
}

export async function readDurableRuntimePresentation(period: string, kind: 'summary' | 'report'):
Promise<{ payload: any; publicationStatus: DerivedPublicationStatus } | null> {
  if (!PERIODS.includes(period) || !['summary', 'report'].includes(kind)) return fail('INVALID_MODE', 400);
  return read(async (q, p) => ({ payload: await readPayload(q, p, period, kind), publicationStatus: p.publicationStatus }));
}
export async function readDurableRuntimeSummaries(year: string):
Promise<{ summaries: Array<{ payload: any; publicationStatus: DerivedPublicationStatus }>; publicationStatus: DerivedPublicationStatus } | null> {
  if (year !== '2026') return fail('INVALID_MODE', 400);
  return read(async (q, p) => {
    // One package selection, one RR/RO snapshot, twelve exact persisted summaries.
    const summaries: Array<{ payload: any; publicationStatus: DerivedPublicationStatus }> = [];
    for (const period of PERIODS) summaries.push({ payload: await readPayload(q, p, period, 'summary'), publicationStatus: p.publicationStatus });
    return { summaries, publicationStatus: p.publicationStatus };
  });
}
export async function readDurableRuntimeYear(year: string):
Promise<{ summary: FastSummary; reports: any[]; publicationStatus: DerivedPublicationStatus } | null> {
  if (year !== '2026') return fail('INVALID_MODE', 400);
  return read(async (q, p) => {
    const summary = await readPayload(q, p, '2026-12', 'summary') as FastSummary;
    // One selection, one RR snapshot, twelve exact reports from that SAME package.
    // Caller can filter closedMonths like published-period-read; no date guess here.
    const reports: any[] = [];
    for (const period of PERIODS) reports.push(await readPayload(q, p, period, 'report'));
    return { summary, reports, publicationStatus: p.publicationStatus };
  });
}
