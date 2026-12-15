import { z } from 'zod';
import { BUSINESS_BLOCKS_ENGINE } from './bloques';
import { sourceHash } from './types';
import { FAST_PRODUCTION_SCHEMA, FAST_PRODUCTION_SCOPE, PRODUCTION_GET_GRAPH, memoizeSnapshotQueries,
  prepareProductionFastSummary, validateFastSummary, type FastSummary } from './fast-summary';

/** Production-only adapter. Native reader applies the versioned meeting policy; no Stage reader, engine fork or material overlay,
 * ISP/client/session/HTTP code, global source cache, or native writer extension. */
export const FAST_PRODUCTION_DEPENDENCIES = [
  'facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas',
  'componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton',
  'contratos_proveedor_draxton','personal_contratos_draxton','nominas',
  'guardia_asignaciones','guardia_config','empresas_grupo_draxton','clientes_web',
  'rentabilidad_versiones','rentabilidad_lineas','rentabilidad_snapshots','rentabilidad_versiones_privadas',
  'rentabilidad_publicaciones_analiticas',
  'rentabilidad_instalaciones_versiones',
] as const;
export const FAST_PRODUCTION_PIN_SCHEMA = 'io-production-fast-source-pin-installations-v1' as const;
const LOCK = 'rentabilidad:production-fast-summary:revision:v1';
type Env = Record<string, string | undefined>;
type Tx = { $queryRawUnsafe: (sql: string, ...args: any[]) => Promise<any[]>; $executeRawUnsafe: (sql: string, ...args: any[]) => Promise<number>; $queryRaw?: any };
const principalSchema = z.object({ actorId: z.literal(3), principalId: z.literal(3), isImpersonating: z.literal(false), globalReadOnly: z.boolean() }).strict();
export type FastProductionPrincipal = z.infer<typeof principalSchema>;
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const headSchema = z.object({ id: z.string().uuid(), version: z.number().int().positive(), manifestHash: hash, payloadHash: hash }).strict();
const packageSchema = z.object({ schema: z.literal('io-production-fast-summary-prepared-installations-v2'),
  revision: z.string().regex(/^[1-9]\d*$/), head: headSchema,
  historicalSourcePin: hash, installationsSourceHash: hash, sourcePin: hash,
  rows: z.array(z.unknown()).length(12), seal: hash }).strict();
export type PreparedProductionFastSummary = Omit<z.infer<typeof packageSchema>, 'rows'> & { rows: FastSummary[] };

export function fastSummaryProductionConfigured(env: Env = process.env): boolean {
  if (env.VERCEL_ENV !== 'production' || env.RENTABILIDAD_ENABLED !== '1' || env.RENTABILIDAD_PRODUCTION_READ_ONLY !== '1'
    || env.FINANCE_STAGING_SANDBOX === '1') return false;
  try { const u = new URL(env.DATABASE_URL ?? ''); return ['postgres:', 'postgresql:'].includes(u.protocol)
    && u.hostname === 'yamanote.proxy.rlwy.net' && u.port === '34880' && u.pathname === '/railway' && decodeURIComponent(u.username) === 'postgres';
  } catch { return false; }
}
export function assertFastSummaryProduction(write = false, env: Env = process.env) {
  if (!fastSummaryProductionConfigured(env)) throw Error('FAST_SUMMARY_PRODUCTION_REQUIRED');
  if (write && (env.FINANCE_EXTERNAL_ACTIONS_DISABLED !== '1' || env.AREA4_OWNER_USER_ID !== '3'
    || env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || env.IO_PRODUCTION_READ_ONLY === '1')) throw Error('FAST_SUMMARY_PRODUCTION_WRITE_FORBIDDEN');
}
async function identity(tx: Tx, readOnly: boolean) {
  const rows = await tx.$queryRawUnsafe(`SELECT current_database() AS db,current_user AS usr,
    current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,
    current_setting('session_replication_role') AS replication LIMIT 1`);
  if (rows.length !== 1 || rows[0].db !== 'railway' || rows[0].usr !== 'postgres' || rows[0].ro !== (readOnly ? 'on' : 'off')
    || rows[0].isolation !== (readOnly ? 'repeatable read' : 'read committed') || rows[0].replication !== 'origin') throw Error('FAST_SUMMARY_IDENTITY_REQUIRED');
}
async function owner(tx: Tx, raw: FastProductionPrincipal, write: boolean) {
  const p = principalSchema.parse(raw);
  assertFastSummaryProduction(write);
  if (process.env.AREA4_OWNER_USER_ID !== '3' || write && p.globalReadOnly) throw Error('FAST_SUMMARY_OWNER_REQUIRED');
  const rows = await tx.$queryRawUnsafe(`SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1${write ? ' FOR SHARE' : ''}`, 3);
  if (rows.length !== 1 || rows[0].id !== 3) throw Error('FAST_SUMMARY_OWNER_REQUIRED');
}
/** Missing/invalid installation is a miss, never permission to assume old rows are current.
 * No memoized installation result: check every read/prepare/publish transaction. */
export async function productionFastSummaryInstalled(tx: Tx): Promise<boolean> {
  const available = await tx.$queryRawUnsafe(`SELECT to_regclass('public.rentabilidad_production_fast_revisions') IS NOT NULL
    AND to_regclass('public.rentabilidad_production_fast_summaries') IS NOT NULL
    AND to_regclass('public.rentabilidad_publicaciones_analiticas') IS NOT NULL
    AND to_regclass('public.rentabilidad_instalaciones_versiones') IS NOT NULL
    AND to_regprocedure('public.rentabilidad_production_fast_bump()') IS NOT NULL AS installed LIMIT 1`);
  if (available.length !== 1 || available[0].installed !== true) return false;
  const coverage = await tx.$queryRawUnsafe(`SELECT count(t.oid)::int AS count FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND t.tgname='rentabilidad_production_fast_revision'
      AND t.tgenabled='A' AND t.tgtype=62 AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs=0
      AND t.tgfoid=to_regprocedure('public.rentabilidad_production_fast_bump()')
      AND c.relname=ANY($1::text[]) LIMIT 1`, [...FAST_PRODUCTION_DEPENDENCIES]);
  return coverage.length === 1 && coverage[0].count === FAST_PRODUCTION_DEPENDENCIES.length;
}
/** Separate cache pin. NEVER extend readBlocksSourcePin's historical pin18 table
 * list: even an empty new table would invalidate analytical manifests/rollbacks.
 * Fingerprint the entire append-only ledger (config + BASE + audit metadata),
 * with canonical row ordering; no source payload/private rows leave SQL. */
export function productionFastSourcePin(historicalSourcePin: string, installationsSourceHash: string): string {
  return sourceHash({ schema: FAST_PRODUCTION_PIN_SCHEMA, engine: BUSINESS_BLOCKS_ENGINE,
    historicalSourcePin: hash.parse(historicalSourcePin), installationsSourceHash: hash.parse(installationsSourceHash) });
}
export async function readProductionFastSourcePin(tx: Tx) {
  const { readBlocksSourcePin } = await import('./production-blocks-publication');
  const historicalSourcePin = await readBlocksSourcePin(tx as any);
  const rows = await tx.$queryRawUnsafe(`SELECT count(*)::text AS rows,
    md5(coalesce(string_agg(s.row_text,'' ORDER BY s.row_text COLLATE "C"),'')) AS fingerprint
    FROM (SELECT row_to_json(r)::text AS row_text FROM (
      SELECT id,stable_key,version,source_hash,payload,actor_id,created_at
      FROM public.rentabilidad_instalaciones_versiones
    ) r) s LIMIT 1`);
  if (rows.length !== 1 || !/^\d+$/.test(rows[0].rows) || !Number.isSafeInteger(Number(rows[0].rows))
    || !/^[a-f0-9]{32}$/.test(rows[0].fingerprint)) throw Error('FAST_SUMMARY_INSTALLATIONS_PIN_INVALID');
  const installationsSourceHash = sourceHash({ table: 'rentabilidad_instalaciones_versiones',
    rows: Number(rows[0].rows), fingerprint: rows[0].fingerprint });
  return { historicalSourcePin, installationsSourceHash,
    sourcePin: productionFastSourcePin(historicalSourcePin, installationsSourceHash) };
}
export const FAST_PRODUCTION_HEAD_SQL = `SELECT r.revision::text AS revision,p.id,p.version,p.manifest_hash AS hash
  FROM rentabilidad_production_fast_revisions r CROSS JOIN LATERAL (
    SELECT id,version,manifest_hash FROM rentabilidad_publicaciones_analiticas ORDER BY version DESC,id DESC LIMIT 1
  ) p WHERE r.graph=$1 ORDER BY r.revision DESC LIMIT 1`;
async function head(tx: Tx) { const rows = await tx.$queryRawUnsafe(FAST_PRODUCTION_HEAD_SQL, PRODUCTION_GET_GRAPH); return rows[0] ?? null; }
async function database() { assertFastSummaryProduction(); return (await import('../prisma')).prisma; }

/** Caller MUST run live requireRentabilidadPage/Admin for EVERY request before this.
 * Publication identity is not a Stage snapshot. No publication/snapshot payload or
 * full pin18 scan on hit. Corruption fails closed; dirty/missing installation falls
 * back to the unchanged Production legacy reader at the caller. */
export async function readProductionFastSummary(period: string): Promise<FastSummary | null> {
  if (!/^2026-(0[1-9]|1[0-2])$/.test(period)) return null;
  if (!fastSummaryProductionConfigured()) return null;
  const db = await database();
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY'); await identity(tx, true);
    if (!await productionFastSummaryInstalled(tx)) return null;
    const h = await head(tx); if (!h) return null;
    const rows = await tx.$queryRawUnsafe<any[]>(`SELECT payload,projection_hash AS hash FROM rentabilidad_production_fast_summaries
      WHERE scope_hash=$1 AND revision=$2::bigint AND period=$3 AND publication_id=$4::uuid
        AND publication_version=$5 AND publication_manifest_hash=$6 AND engine=$7 AND schema_version=$8 LIMIT 1`,
      FAST_PRODUCTION_SCOPE,h.revision,period,h.id,h.version,h.hash,BUSINESS_BLOCKS_ENGINE,FAST_PRODUCTION_SCHEMA);
    if (!rows.length) return null;
    const dto = validateFastSummary(rows[0].payload);
    if (dto.scope !== FAST_PRODUCTION_SCOPE || dto.period !== period || dto.revision !== h.revision || dto.snapshot.id !== h.id
      || dto.snapshot.version !== h.version || dto.snapshot.sourceHash !== h.hash || dto.projectionHash !== rows[0].hash) throw Error('FAST_SUMMARY_HEAD_MISMATCH');
    return dto;
  }, { isolationLevel: 'RepeatableRead', timeout: 15_000, maxWait: 10_000 });
}
export function validatePreparedProductionFastSummary(raw: unknown): PreparedProductionFastSummary {
  const p = packageSchema.parse(JSON.parse(JSON.stringify(raw))), rows = p.rows.map(validateFastSummary);
  const { seal, ...body } = p;
  if (sourceHash(body) !== seal || p.sourcePin !== productionFastSourcePin(p.historicalSourcePin,p.installationsSourceHash)
    || rows.some((r,i) => r.schema !== FAST_PRODUCTION_SCHEMA || r.scope !== FAST_PRODUCTION_SCOPE
    || r.revision !== p.revision || r.period !== `2026-${String(i+1).padStart(2,'0')}` || r.snapshot.id !== p.head.id
    || r.snapshot.version !== p.head.version || r.snapshot.sourceHash !== p.head.manifestHash)) throw Error('FAST_SUMMARY_SEAL_MISMATCH');
  return { ...p, rows };
}
/** RR/RO annual preparation from the exact accepted Production reader and carrier.
 * Separate pin18 + installations fingerprints: no private graph read into this code.
 * No rebuild, simulation token, native publication, material or source writes. */
export async function prepareProductionFastSummaryYear(year: string, principal: FastProductionPrincipal): Promise<PreparedProductionFastSummary> {
  if (year !== '2026') throw Error('FAST_SUMMARY_YEAR_INVALID');
  const db = await database();
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY'); await identity(tx,true); await owner(tx,principal,false);
    if (!await productionFastSummaryInstalled(tx)) throw Error('FAST_SUMMARY_INSTALLATION_REQUIRED');
    const { readBlocksPublicationHead } = await import('./production-blocks-publication');
    const { validateProductionBlocksPublicYear } = await import('./production-blocks-public-year');
    // This staging checkout keeps the native Production contract in a separate file.
    // A future selective release must retain its own native './bloques-reader' binding.
    const { readBusinessBlocksSource, assertBusinessBlocksSelect } = await import('./production-bloques-reader');
    const { compactReportPresentation } = await import('./presentation');
    const { applyReportMode } = await import('./report');
    const publication = await readBlocksPublicationHead(tx);
    const carrier = validateProductionBlocksPublicYear(publication.payload.batch?.businessBlocksPublicYear);
    const pins = await readProductionFastSourcePin(tx), current = await head(tx);
    if (!current || current.id !== publication.head.id || current.version !== publication.head.version || current.hash !== publication.head.manifestHash) throw Error('FAST_SUMMARY_SOURCE_CHANGED');
    const query = memoizeSnapshotQueries(async (sql, args=[]) => { assertBusinessBlocksSelect(sql); return tx.$queryRawUnsafe(sql,...args); });
    const now = new Date().toISOString(), rows: FastSummary[] = [];
    for (let i=1;i<=12;i++) {
      const period = `2026-${String(i).padStart(2,'0')}`;
      // Mirror listSnapshots precedence: published PROYECCION overrides native.
      const published = publication.payload.snapshots.find((s:any) => s.month === period);
      const native = published ? [] : await query(`SELECT id,month,kind,version,source_hash AS "sourceHash",payload FROM rentabilidad_snapshots
        WHERE month=$1 ORDER BY CASE WHEN kind='PROYECCION' THEN 0 ELSE 1 END,kind ASC,version DESC LIMIT 1`, [period]);
      const snapshot = published ?? native[0];
      if (!snapshot?.payload?.monthly?.length) throw Error('FAST_SUMMARY_YEAR_PHOTO_MISSING');
      const report = compactReportPresentation(applyReportMode({ ...snapshot.payload, period },'real'));
      const blocks = await readBusinessBlocksSource(query,report,{ environment:'PRODUCTION',publicYear:carrier,publishedSnapshots:publication.payload.snapshots });
      rows.push(prepareProductionFastSummary(blocks,{id:publication.head.id,version:publication.head.version,sourceHash:publication.head.manifestHash},current.revision,now));
    }
    const body = { schema:'io-production-fast-summary-prepared-installations-v2' as const,
      revision:current.revision,head:publication.head,...pins,rows };
    return validatePreparedProductionFastSummary({ ...body,seal:sourceHash(body) });
  }, { isolationLevel:'RepeatableRead',timeout:300_000,maxWait:15_000 });
}
/** Cache-only publisher, independent of every native Production writer. Short
 * ReadCommitted publication owns the same advisory fence as ALL 20 source BEFORE
 * triggers. CAS derived(pin18 + installations + engine) + publication + revision
 * precedes the first cache INSERT. Historical manifests are never re-published.
 * No retry, upsert/update/delete, table lock, ISP bypass or guard modification. */
export async function publishProductionFastSummaryYear(raw: PreparedProductionFastSummary, principal: FastProductionPrincipal, beforeInsert?: (tx: Tx) => Promise<void>) {
  const p = validatePreparedProductionFastSummary(raw); assertFastSummaryProduction(true);
  const db = await database();
  return db.$transaction(async tx => {
    await identity(tx,false); await owner(tx,principal,true);
    await tx.$queryRawUnsafe(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1`,LOCK);
    if (!await productionFastSummaryInstalled(tx)) throw Error('FAST_SUMMARY_INSTALLATION_REQUIRED');
    const h = await head(tx);
    if (!h || h.revision !== p.revision || h.id !== p.head.id || h.version !== p.head.version || h.hash !== p.head.manifestHash) throw Error('FAST_SUMMARY_SOURCE_CHANGED');
    const { readBlocksPublicationHead } = await import('./production-blocks-publication');
    const pins = await readProductionFastSourcePin(tx);
    if (sourceHash((await readBlocksPublicationHead(tx)).head) !== sourceHash(p.head)
      || pins.historicalSourcePin !== p.historicalSourcePin || pins.installationsSourceHash !== p.installationsSourceHash
      || pins.sourcePin !== p.sourcePin) throw Error('FAST_SUMMARY_SOURCE_CHANGED');
    await owner(tx,principal,true);
    if (beforeInsert) await beforeInsert(tx);
    for (const r of p.rows) {
      await tx.$executeRawUnsafe(`INSERT INTO rentabilidad_production_fast_summaries
        (scope_hash,revision,period,publication_id,publication_version,publication_manifest_hash,publication_payload_hash,source_pin,engine,schema_version,projection_hash,payload,prepared_at)
        VALUES($1,$2::bigint,$3,$4::uuid,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::timestamptz) ON CONFLICT DO NOTHING`,
        FAST_PRODUCTION_SCOPE,r.revision,r.period,p.head.id,p.head.version,p.head.manifestHash,p.head.payloadHash,p.sourcePin,r.engine,r.schema,r.projectionHash,JSON.stringify(r),r.preparedAt);
      const stored = await tx.$queryRawUnsafe<any[]>(`SELECT payload,projection_hash AS hash,source_pin AS pin,publication_payload_hash AS "payloadHash"
        FROM rentabilidad_production_fast_summaries WHERE scope_hash=$1 AND revision=$2::bigint AND period=$3 AND engine=$4 AND schema_version=$5 LIMIT 1`,
        FAST_PRODUCTION_SCOPE,r.revision,r.period,r.engine,r.schema);
      const old = validateFastSummary(stored[0]?.payload);
      const {preparedAt:_oldAt,projectionHash:_oldHash,...oldBody}=old;
      const {preparedAt:_newAt,projectionHash:_newHash,...newBody}=r;
      if (stored[0].hash !== old.projectionHash || stored[0].pin !== p.sourcePin || stored[0].payloadHash !== p.head.payloadHash
        || sourceHash(oldBody) !== sourceHash(newBody)) throw Error('FAST_SUMMARY_PUBLICATION_CONFLICT');
    }
    return {ready:true,revision:p.revision,periods:p.rows.map(r=>r.period)};
  },{isolationLevel:'ReadCommitted',timeout:90_000,maxWait:15_000});
}
export async function refreshProductionFastSummaryYear(year: string, principal: FastProductionPrincipal) {
  return publishProductionFastSummaryYear(await prepareProductionFastSummaryYear(year,principal),principal);
}
