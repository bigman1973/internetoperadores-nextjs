import { sourceHash } from './types';
import { configuredArea4OwnerId } from '../area4/policy';
import { assertBusinessBlocksSelect, businessBlocksStageConfigured } from './bloques-reader';
import { detailCacheInstalled } from './detail-cache-store';
import { validateFastSummary } from './fast-summary';
import { assertPublicDetailReport } from './detail-cache';
import { readRuntimeSource } from './runtime-presentation-store';
import {
  RUNTIME_SELECTION_PERIODS, STAGING_RUNTIME_SELECTION_CODEC, runtimeSelectionScope, selectionFail,
  validateRuntimeSelectionManifest, validateRuntimeSelectionChain,
  appendRuntimeSelectionEvent, selectRuntimeSelection,
} from './runtime-selection';
import {
  runtimeSelectionCommandSchema, type RuntimeSelectionOptions, type RuntimeSelectionAccess, type RuntimeSelectionTx,
  type RuntimeSelectionQuery, type RuntimeSelectionManifest, type RuntimeSelectionNativeMonth,
  type RuntimeSelectionCurrentSource, type RuntimeSelectionCommand, type RuntimeSelectionEvent, type RuntimeSelectionResult,
} from './runtime-selection-types';

export const RUNTIME_SELECTION_MANIFEST_TABLE = 'public.rentabilidad_runtime_selection_manifests';
export const RUNTIME_SELECTION_EVENT_TABLE = 'public.rentabilidad_runtime_selection_events';
/** Same order as native staging publisher. Selector lock LAST. RC only for writes. */
export const STAGING_RUNTIME_SELECTION_FENCES = Object.freeze([
  'rentabilidad:fast-get-revision:v1', 'rentabilidad:reconciliation:v1', 'rentabilidad:pr25:panel-context', 'rentabilidad:writer:v1',
  'rentabilidad:runtime-selection:STAGING:2026:v1',
]);
const C = STAGING_RUNTIME_SELECTION_CODEC;
const SCOPE = runtimeSelectionScope('STAGING');
export function assertRuntimeSelectionAccess(p: RuntimeSelectionAccess, write: boolean,
  env: Record<string, string | undefined> = process.env): void {
  if (!p || p.actorId !== 3 || p.userType !== 'admin' || !p.activo || p.rol !== 'SUPER_ADMIN'
    || p.isImpersonating !== false || !p.canRead || configuredArea4OwnerId(env) !== 3) selectionFail('OWNER_REQUIRED');
  if (write && (!p.canWrite || p.globalReadOnly !== false || env.FINANCE_DEPLOYMENT_READ_ONLY === '1'
    || env.IO_PRODUCTION_READ_ONLY === '1')) selectionFail('READ_ONLY');
}
function configured(options: RuntimeSelectionOptions): boolean {
  return options.enabled === true && businessBlocksStageConfigured() && process.env.RENTABILIDAD_ENABLED === '1';
}
/** No cached session/pins; live ACL callback precedes each operation, then native actor proof in same tx. */
async function identity(q: RuntimeSelectionQuery, write: boolean, options: RuntimeSelectionOptions): Promise<void> {
  assertRuntimeSelectionAccess(await options.authorize(), write);
  const rows = await q(`SELECT current_database() AS db,current_user AS usr,current_setting('port')::int AS port,
    current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,
    current_setting('session_replication_role') AS replication LIMIT 1`);
  if (rows.length !== 1 || rows[0].db !== 'io_staging_finanzas' || rows[0].usr !== 'io_staging_finanzas'
    || rows[0].port !== 5432 || rows[0].ro !== (write ? 'off' : 'on')
    || rows[0].isolation !== (write ? 'read committed' : 'repeatable read') || rows[0].replication !== 'origin') selectionFail('STAGING_IDENTITY_REQUIRED');
  const actor = await q(`SELECT id FROM public.usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1${write ? ' FOR SHARE' : ''}`);
  if (actor.length !== 1 || actor[0].id !== 3) selectionFail('OWNER_REQUIRED');
}
async function installed(q: RuntimeSelectionQuery): Promise<void> {
  const rows = await q(`SELECT count(*)::int AS count FROM pg_trigger WHERE tgenabled='A' AND NOT tgisinternal
    AND tgqual IS NULL AND tgnargs=0 AND (
      (tgrelid=to_regclass('${RUNTIME_SELECTION_MANIFEST_TABLE}') AND tgfoid=to_regprocedure('public.rentabilidad_selection_manifest_guard()')
        AND ((tgname='rentabilidad_selection_manifest_immutable' AND tgtype=31) OR (tgname='rentabilidad_selection_manifest_no_truncate' AND tgtype=34)))
      OR (tgrelid=to_regclass('${RUNTIME_SELECTION_EVENT_TABLE}') AND tgfoid=to_regprocedure('public.rentabilidad_selection_event_guard()')
        AND ((tgname='rentabilidad_selection_event_immutable' AND tgtype=31) OR (tgname='rentabilidad_selection_event_no_truncate' AND tgtype=34)))
      OR (tgrelid=to_regclass('public.rentabilidad_runtime_presentations') AND tgfoid=to_regprocedure('public.rentabilidad_runtime_append_only()')
        AND ((tgname='rentabilidad_runtime_immutable' AND tgtype=31) OR (tgname='rentabilidad_runtime_no_truncate' AND tgtype=34)))
      OR (tgrelid=to_regclass('public.rentabilidad_pr25_panel_context') AND tgfoid=to_regprocedure('public.rentabilidad_pr25_panel_context_append_only()')
        AND ((tgname='rentabilidad_pr25_panel_context_no_mutation' AND tgtype=31) OR (tgname='rentabilidad_pr25_panel_context_no_truncate' AND tgtype=34)))
      OR (tgrelid=to_regclass('public.rentabilidad_reconciliation_events') AND tgfoid=to_regprocedure('public.rentabilidad_reconciliation_append_only()')
        AND ((tgname='rentabilidad_reconciliation_no_mutation' AND tgtype=31) OR (tgname='rentabilidad_reconciliation_no_truncate' AND tgtype=34)))
    ) LIMIT 1`);
  const tx = { $queryRawUnsafe: (sql: string, ...args: any[]) => q(sql, args),
    $executeRawUnsafe: async () => selectionFail('READ_ONLY') };
  if (rows.length !== 1 || rows[0].count !== 10 || !await detailCacheInstalled(tx, 'STAGING')) selectionFail('INSTALLATION_REQUIRED');
}
/** Fetch scalar evidence against manifest ORIGINAL revision/snapshot, not the latest native head. */
export async function readRuntimeSelectionNative(q: RuntimeSelectionQuery, p: RuntimeSelectionManifest): Promise<RuntimeSelectionNativeMonth[]> {
  validateRuntimeSelectionManifest(p, C);
  if (p.environment !== 'STAGING') selectionFail('STAGING_IDENTITY_REQUIRED');
  return q(`SELECT r.period,r.revision::text AS revision,r.source_hash AS "sourceHash",r.snapshot_id AS id,
    r.snapshot_version AS version,r.snapshot_hash AS hash,r.actor_id AS actor,
    r.summary_hash AS "runtimeSummaryHash",r.report_hash AS "runtimeReportHash",d.report_hash AS "detailHash",
    f.projection_hash AS "summaryHash",d.source_pin AS "sourcePin",d.payload->>'reportHash' AS "detailPayloadHash",
    d.payload->>'parityHash' AS "detailParityHash",d.payload->>'sourcePin' AS "detailSourcePin",d.payload->>'seal' AS "detailSeal",
    f.payload->>'projectionHash' AS "summaryProjectionHash",
    (d.payload->>'schema'=d.schema_version AND d.payload->>'conversion'=d.conversion_version
      AND d.payload->>'environment'=d.environment AND d.payload->>'scope'=d.scope_hash AND d.payload->>'engine'=d.engine
      AND d.payload->>'period'=d.period AND d.payload->>'mode'=d.mode AND d.payload#>>'{head,revision}'=d.revision::text
      AND d.payload#>>'{head,id}'=d.head_id::text AND d.payload#>>'{head,version}'=d.head_version::text AND d.payload#>>'{head,hash}'=d.head_hash
      AND d.payload#>>'{report,snapshot,id}'=r.snapshot_id::text AND d.payload#>>'{report,snapshot,version}'=r.snapshot_version::text
      AND d.payload#>>'{report,snapshot,sourceHash}'=r.snapshot_hash) AS "nativeDetailValid",
    (f.payload->>'schema'=f.schema_version AND f.payload->>'scope'=f.scope_hash AND f.payload->>'engine'=f.engine
      AND f.payload->>'graph'=$12 AND f.payload->>'period'=r.period AND f.payload->>'revision'=r.revision::text
      AND f.payload#>>'{snapshot,id}'=r.snapshot_id::text AND f.payload#>>'{snapshot,version}'=r.snapshot_version::text
      AND f.payload#>>'{snapshot,sourceHash}'=r.snapshot_hash) AS "nativeSummaryValid",
    (r.summary->>'schema'=$10 AND r.summary->>'scope'=$9 AND r.summary->>'graph'=$12 AND r.summary->>'engine'=$6
      AND r.summary->>'period'=r.period AND r.summary->>'revision'=r.revision::text
      AND r.summary#>>'{snapshot,id}'=r.snapshot_id::text AND r.summary#>>'{snapshot,version}'=r.snapshot_version::text
      AND r.summary#>>'{snapshot,sourceHash}'=r.snapshot_hash AND r.report->>'period'=r.period AND r.report->>'mode'='real'
      AND r.report#>>'{snapshot,id}'=r.snapshot_id::text AND r.report#>>'{snapshot,version}'=r.snapshot_version::text
      AND r.report#>>'{snapshot,sourceHash}'=r.snapshot_hash) AS "runtimeMetadataValid"
    FROM public.rentabilidad_runtime_presentations r
    JOIN public.rentabilidad_get_revisions v ON v.revision=r.revision AND v.graph=$12
    JOIN public.rentabilidad_snapshots s ON s.id=r.snapshot_id::text AND s.month=r.period AND s.version=r.snapshot_version AND s.source_hash=r.snapshot_hash
    JOIN public.rentabilidad_public_detail_reports d ON d.environment='STAGING' AND d.mode='real' AND d.period=r.period
      AND d.revision=r.revision AND d.head_id=r.snapshot_id AND d.head_version=r.snapshot_version AND d.head_hash=r.snapshot_hash
      AND d.scope_hash=$5 AND d.engine=$6 AND d.schema_version=$7 AND d.conversion_version=$8
    JOIN public.rentabilidad_public_month_summaries f ON f.period=r.period AND f.revision=r.revision
      AND f.snapshot_id=r.snapshot_id::text AND f.snapshot_version=r.snapshot_version AND f.snapshot_hash=r.snapshot_hash
      AND f.scope_hash=$9 AND f.engine=$6 AND f.schema_version=$10
    WHERE r.scope_hash=$1 AND r.schema_version=$2 AND r.revision=$3::bigint AND r.source_hash=$4
      AND r.period=ANY($11::text[]) ORDER BY r.period LIMIT 13`,
  [C.runtimeScope, C.runtimeSchema, p.revision, p.sourceHash, C.detailScope, C.engine, C.detailSchema, C.detailConversion,
    C.summaryScope, C.summarySchema, RUNTIME_SELECTION_PERIODS, C.graph]);
}
async function currentSource(q: RuntimeSelectionQuery): Promise<RuntimeSelectionCurrentSource> {
  const rows = await q('SELECT v.revision::text AS revision FROM public.rentabilidad_get_revisions v WHERE v.graph=$1 ORDER BY v.revision DESC LIMIT 1', [C.graph]);
  if (rows.length !== 1 || !/^[1-9]\d*$/.test(rows[0].revision)) selectionFail('CURRENT_REVISION_REQUIRED');
  try {
    const s = await readRuntimeSource(async (sql, args = []) => {
      const result = await q(sql, args);
      if (sql.includes('unnest($1::text[])')) {
        let previous = '';
        for (const r of result) {
          if (!RUNTIME_SELECTION_PERIODS.includes(r.period) || r.period <= previous || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(r.id)
            || !Number.isSafeInteger(r.version) || r.version < 1
            || ![r.hash, r.detailHash, r.summaryHash].every(h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h))) selectionFail('NATIVE_HASH_INVALID');
          previous = r.period;
        }
      }
      return result;
    });
    if (s.revision !== rows[0].revision || !/^[a-f0-9]{64}$/.test(s.sourceHash)) selectionFail('SOURCE_CHANGED');
    return { revision: s.revision, sourceHash: s.sourceHash };
  } catch (error) {
    if ((error as any)?.code === 'RECONCILIATION_SEALED_BASE_MISSING') return { revision: rows[0].revision, sourceHash: null };
    throw error;
  }
}
async function events(q: RuntimeSelectionQuery): Promise<unknown[]> {
  const all: unknown[] = [];
  for (let offset = 0; offset < 10000; offset += 100) {
    const rows = await q(`SELECT body FROM ${RUNTIME_SELECTION_EVENT_TABLE} WHERE scope_hash=$1 ORDER BY version ASC LIMIT 100 OFFSET ${offset}`, [SCOPE]);
    all.push(...rows.map(r => r.body));
    if (rows.length < 100) return all;
  }
  selectionFail('CHAIN_BUDGET_EXCEEDED');
}
async function manifest(q: RuntimeSelectionQuery, digest: string): Promise<unknown | null> {
  const rows = await q(`SELECT body FROM ${RUNTIME_SELECTION_MANIFEST_TABLE} WHERE scope_hash=$1 AND digest=$2 LIMIT 2`, [SCOPE, digest]);
  if (rows.length > 1) selectionFail('DIGEST_INVALID');
  return rows[0]?.body ?? null;
}
/** Controlled command only. Never called by GET/current publisher/replay/queue. Duplicate request never reactivates. */
export async function appendRuntimeSelectionFromTransaction(tx: RuntimeSelectionTx, raw: RuntimeSelectionCommand,
  rawManifest: RuntimeSelectionManifest, options: RuntimeSelectionOptions): Promise<{ event: RuntimeSelectionEvent; duplicate: boolean }> {
  if (!configured(options)) selectionFail('FEATURE_OFF');
  assertRuntimeSelectionAccess(await options.authorize(), true);
  const q: RuntimeSelectionQuery = (sql, args = []) => tx.$queryRawUnsafe(sql, ...args);
  // No identity/source read before waiting on native fences. RC sees the newly committed head.
  for (const fence of STAGING_RUNTIME_SELECTION_FENCES) await q('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1', [fence]);
  await identity(q, true, options); await installed(q);
  const c = runtimeSelectionCommandSchema.parse(raw), chain = validateRuntimeSelectionChain(await events(q), SCOPE);
  if (c.scope !== SCOPE) selectionFail('SCOPE_INVALID');
  const old = chain.find(e => e.requestId === c.requestId);
  if (old) {
    if (old.requestHash !== sourceHash(c)) selectionFail('IDEMPOTENCY_CONFLICT');
    return { event: old, duplicate: true };
  }
  const p = validateRuntimeSelectionManifest(rawManifest, C), native = await readRuntimeSelectionNative(q, p), current = await currentSource(q);
  const clock = await q('SELECT clock_timestamp() AS now LIMIT 1');
  if (clock.length !== 1 || !(clock[0].now instanceof Date)) selectionFail('CLOCK_INVALID');
  const result = appendRuntimeSelectionEvent({ command: c, manifest: p, events: chain, native, current, createdAt: clock[0].now.toISOString() });
  await identity(q, true, options);
  await tx.$executeRawUnsafe(`INSERT INTO ${RUNTIME_SELECTION_MANIFEST_TABLE}(scope_hash,digest,revision,source_hash,source_pin,body,actor_id)
    VALUES($1,$2,$3::bigint,$4,$5,$6::jsonb,3) ON CONFLICT DO NOTHING`, p.scope, p.digest, p.revision, p.sourceHash, p.sourcePin, JSON.stringify(p));
  const stored = await manifest(q, p.digest);
  if (!stored || sourceHash(stored) !== sourceHash(p)) selectionFail('MANIFEST_CONFLICT');
  const e = result.event;
  await tx.$executeRawUnsafe(`INSERT INTO ${RUNTIME_SELECTION_EVENT_TABLE}(scope_hash,version,previous_hash,request_id,request_hash,action,manifest_digest,
    observed_revision,observed_source_hash,actor_id,reason,created_at,event_hash,body)
    VALUES($1,$2::bigint,$3,$4::uuid,$5,$6,$7,$8::bigint,$9,3,$10,$11::timestamptz,$12,$13::jsonb)`,
  e.scope, e.version, e.previousHash, e.requestId, e.requestHash, e.action, e.manifestDigest, e.observedCurrent.revision,
  e.observedCurrent.sourceHash, e.reason, e.createdAt, e.hash, JSON.stringify(e));
  return result;
}
export async function appendRuntimeSelection(command: RuntimeSelectionCommand, p: RuntimeSelectionManifest, options: RuntimeSelectionOptions) {
  if (!configured(options)) selectionFail('FEATURE_OFF');
  assertRuntimeSelectionAccess(await options.authorize(), true);
  const { prisma } = await import('../prisma');
  return prisma.$transaction(tx => appendRuntimeSelectionFromTransaction(tx, command, p, options),
    { isolationLevel: 'ReadCommitted', timeout: 30000, maxWait: 5000 });
}
/** Standalone GET adapter. Feature OFF: no auth/Prisma/SQL. It does not hook any current reader. */
export async function readRuntimeSelectionFromTransaction(query: RuntimeSelectionQuery, options: RuntimeSelectionOptions): Promise<RuntimeSelectionResult | null> {
  if (!configured(options)) return null;
  const q: RuntimeSelectionQuery = (sql, args = []) => { assertBusinessBlocksSelect(sql); return query(sql, args); };
  await identity(q, false, options); await installed(q);
  const current = await currentSource(q), chain = await events(q), manifests: unknown[] = [], receipts = new Map<string, RuntimeSelectionNativeMonth[]>();
  for (const e of chain) {
    const digest = e && typeof e === 'object' ? (e as any).manifestDigest : undefined;
    if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest) || receipts.has(digest)) continue;
    const raw = await manifest(q, digest);
    if (!raw) continue;
    let p: RuntimeSelectionManifest;
    try { p = validateRuntimeSelectionManifest(raw, C); } catch { manifests.push(raw); continue; }
    // SQL/identity failures are NOT suppressed as a compatibility fallback.
    receipts.set(digest, await readRuntimeSelectionNative(q, p)); manifests.push(p);
  }
  return selectRuntimeSelection({ events: chain, manifests, scope: SCOPE, current, native: p => receipts.get(p.digest) ?? [] });
}
export async function readRuntimeSelectionPayload(q: RuntimeSelectionQuery, p: RuntimeSelectionManifest, period: string, kind: 'summary' | 'report'): Promise<any> {
  validateRuntimeSelectionManifest(p, C);
  if (!RUNTIME_SELECTION_PERIODS.includes(period) || !['summary', 'report'].includes(kind)) selectionFail('PERIOD_INVALID');
  const m = p.months.find(row => row.period === period)!;
  const sql = `SELECT ${kind}::text AS payload,${kind}_hash AS hash FROM public.rentabilidad_runtime_presentations
    WHERE scope_hash=$1 AND schema_version=$2 AND period=$3 AND revision=$4::bigint AND source_hash=$5
      AND snapshot_id=$6::uuid AND snapshot_version=$7 AND snapshot_hash=$8 LIMIT 2`;
  assertBusinessBlocksSelect(sql);
  const rows = await q(sql, [C.runtimeScope, C.runtimeSchema, period, p.revision, p.sourceHash, m.id, m.version, m.hash]);
  if (rows.length !== 1 || typeof rows[0].payload !== 'string') selectionFail('PAYLOAD_MISSING');
  let payload: any;
  try { payload = JSON.parse(rows[0].payload); } catch { selectionFail('PAYLOAD_HASH_INVALID'); }
  const expected = kind === 'summary' ? m.runtimeSummaryHash : m.runtimeReportHash;
  if (rows[0].hash !== expected || sourceHash(payload) !== expected) selectionFail('PAYLOAD_HASH_INVALID');
  if (payload.period !== period || payload.snapshot?.id !== m.id || payload.snapshot?.version !== m.version
    || payload.snapshot?.sourceHash !== m.hash) selectionFail('PAYLOAD_HEAD_INVALID');
  if (kind === 'summary') {
    validateFastSummary(payload);
    if (payload.revision !== p.revision || payload.schema !== C.summarySchema || payload.scope !== C.summaryScope
      || payload.graph !== C.graph) selectionFail('PAYLOAD_HEAD_INVALID');
  } else { assertPublicDetailReport(payload); if (payload.mode !== 'real') selectionFail('PAYLOAD_HEAD_INVALID'); }
  return payload; // EXACT persisted DTO; do not relabel status/rebuild/reseal.
}
export async function readSelectedRuntimePresentation(period: string, kind: 'summary' | 'report', options: RuntimeSelectionOptions) {
  return readSelected(options, async (q, selected) => ({ payload: await readRuntimeSelectionPayload(q, selected.manifest, period, kind), status: selected.status }));
}
export async function readSelectedRuntimeYear(year: string, options: RuntimeSelectionOptions) {
  return readSelected(options, async (q, selected) => {
    if (year !== '2026') selectionFail('PERIOD_INVALID');
    const summary = await readRuntimeSelectionPayload(q, selected.manifest, '2026-12', 'summary');
    const reports: any[] = [];
    for (const period of RUNTIME_SELECTION_PERIODS) reports.push(await readRuntimeSelectionPayload(q, selected.manifest, period, 'report'));
    return { summary, reports, status: selected.status }; // Native December YTD/open state is retained, never summed here.
  });
}
async function readSelected<T>(options: RuntimeSelectionOptions, fn: (q: RuntimeSelectionQuery, p: RuntimeSelectionResult) => Promise<T>): Promise<T | null> {
  if (!configured(options)) return null;
  assertRuntimeSelectionAccess(await options.authorize(), false);
  const { prisma } = await import('../prisma');
  return prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const q: RuntimeSelectionQuery = (sql, args = []) => { assertBusinessBlocksSelect(sql); return tx.$queryRawUnsafe(sql, ...args); };
    const selected = await readRuntimeSelectionFromTransaction(q, options);
    if (!selected) selectionFail('NO_VALID_EVENT');
    return fn(q, selected);
  }, { isolationLevel: 'RepeatableRead', timeout: 30000, maxWait: 5000 });
}
