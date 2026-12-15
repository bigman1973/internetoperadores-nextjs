import { randomUUID } from 'node:crypto';
import { detailPrincipalSchema, type DetailEnvironment, type DetailPrincipal } from './detail-cache';
import { assertDetailCacheWrite, detailCacheEnvironment } from './detail-cache-store';
import { GET_GRAPH, PRODUCTION_GET_GRAPH } from './fast-summary';

export type DerivedPhase = 'DETAIL' | 'SUMMARY' | 'RUNTIME' | 'COMPLETED' | 'ERROR';
export type DerivedTx = {
  $queryRawUnsafe: (sql: string, ...args: any[]) => Promise<any[]>;
  $executeRawUnsafe: (sql: string, ...args: any[]) => Promise<number>;
};
export type DerivedPublicationLease = {
  id: string; environment: DetailEnvironment; graph: string; revision: string; generation: string;
  phase: 'DETAIL' | 'SUMMARY' | 'RUNTIME'; token: string; checkpoint: Record<string, any>;
};
export const DERIVED_JOB_TABLE = 'rentabilidad_derived.publication_jobs';
export const DERIVED_LEASE_SECONDS = 245;
export function derivedPublicationConfiguration(principal: DetailPrincipal) {
  detailPrincipalSchema.parse(principal);
  const environment = detailCacheEnvironment();
  if (!environment) throw Error('DERIVED_ENVIRONMENT_REQUIRED');
  assertDetailCacheWrite(environment, principal);
  return { environment, graph: environment === 'STAGING' ? GET_GRAPH : PRODUCTION_GET_GRAPH };
}
export async function derivedDatabase(principal: DetailPrincipal) {
  derivedPublicationConfiguration(principal);
  return (await import('../prisma')).prisma;
}
/** Every queue/claim/checkpoint is live owner-3, exact identity, origin, RW.
 * No caller-controlled environment, connection, actor substitution or port bypass. */
export async function assertDerivedTransaction(tx: DerivedTx, principal: DetailPrincipal, readOnly = false) {
  const config = derivedPublicationConfiguration(principal);
  const rows = await tx.$queryRawUnsafe(`SELECT current_database() AS db,current_user AS usr,
    current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,
    current_setting('session_replication_role') AS replication,current_setting('port')::int AS port LIMIT 1`);
  const db = config.environment === 'STAGING' ? 'io_staging_finanzas' : 'railway';
  const usr = config.environment === 'STAGING' ? db : 'postgres';
  if (rows.length !== 1 || rows[0].db !== db || rows[0].usr !== usr || rows[0].port !== 5432
    || rows[0].ro !== (readOnly ? 'on' : 'off') || rows[0].replication !== 'origin'
    || (readOnly ? rows[0].isolation !== 'repeatable read' : !['read committed', 'repeatable read'].includes(rows[0].isolation))) {
    throw Error('DERIVED_IDENTITY_REQUIRED');
  }
  const owner = await tx.$queryRawUnsafe(`SELECT id FROM public.usuarios_admin WHERE id=3 AND activo=true
    AND rol::text='SUPER_ADMIN' LIMIT 1${readOnly ? '' : ' FOR SHARE'}`);
  if (owner.length !== 1 || owner[0].id !== 3) throw Error('DERIVED_OWNER_REQUIRED');
  const installed = await tx.$queryRawUnsafe(`SELECT to_regclass('${DERIVED_JOB_TABLE}') IS NOT NULL
    AND to_regprocedure('rentabilidad_derived.enqueue(bigint,boolean)') IS NOT NULL AS installed LIMIT 1`);
  if (installed[0]?.installed !== true) throw Error('DERIVED_INSTALLATION_REQUIRED');
  return config;
}
export async function currentDerivedRevision(tx: DerivedTx, environment: DetailEnvironment, graph: string): Promise<string> {
  const table = environment === 'STAGING' ? 'public.rentabilidad_get_revisions' : 'public.rentabilidad_production_fast_revisions';
  const rows = await tx.$queryRawUnsafe(`SELECT v.revision::text AS revision FROM ${table} v WHERE v.graph=$1 ORDER BY v.revision DESC LIMIT 1`, graph);
  if (rows.length !== 1 || !/^[1-9]\d*$/.test(rows[0].revision)) throw Error('DERIVED_REVISION_REQUIRED');
  return rows[0].revision;
}
async function queueLock(tx: DerivedTx, environment: DetailEnvironment) {
  await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1', `rentabilidad:derived-jobs:${environment}`);
}
/** Button contract. No preparation/publication/provider calls or source writes.
 * Pending duplicates and unchanged completed work never increment generation.
 * Completed Production compares the native source pin under the queue lock:
 * source AFTER triggers hold this same lock until their transaction commits.
 * Explicit click resumes ERROR/no live lease (including attempts=4), preserving
 * checkpoint/resume phase and generation, with a new four-attempt window.
 * Pending duplicate clicks cannot erase retries. Neither cron nor source triggers
 * use this manual requeue; original daily/provider work is never replayed. */
export async function requestDerivedPublication(actorId: number, principal: DetailPrincipal): Promise<{ pending: boolean; revision: string; phase: string }> {
  if (actorId !== 3 || principal.actorId !== actorId) throw Error('DERIVED_OWNER_REQUIRED');
  const db = await derivedDatabase(principal);
  return db.$transaction(async tx => {
    const { environment, graph } = await assertDerivedTransaction(tx, principal);
    await queueLock(tx, environment);
    const revision = await currentDerivedRevision(tx, environment, graph);
    await tx.$queryRawUnsafe('SELECT rentabilidad_derived.enqueue($1::bigint,false) AS id LIMIT 1', revision);
    if (environment === 'PRODUCTION') {
      const completed = await tx.$queryRawUnsafe<{ sourceHash: string | null }[]>(`SELECT checkpoint#>>'{runtime,sourceHash}' AS "sourceHash"
        FROM ${DERIVED_JOB_TABLE} WHERE environment=$1 AND graph=$2 AND revision=$3::bigint
          AND NOT superseded AND phase='COMPLETED' AND generation=desired_generation
          AND lease_token IS NULL AND lease_expires_at IS NULL LIMIT 1`, environment, graph, revision);
      if (completed.length === 1) {
        const { loadProductionRuntimeAdapter } = await import('./production-runtime-adapter');
        const adapter = await loadProductionRuntimeAdapter();
        const source = await adapter.readProductionRuntimeSource((sql, args = []) => tx.$queryRawUnsafe(sql, ...args));
        if (source.revision !== revision || !/^[a-f0-9]{64}$/.test(source.sourceHash)) throw Error('DERIVED_SOURCE_CHANGED');
        if (completed[0].sourceHash !== source.sourceHash) {
          await tx.$queryRawUnsafe('SELECT rentabilidad_derived.enqueue($1::bigint,true) AS id LIMIT 1', revision);
        }
      }
    }
    // Manual-only CAS: first click changes ERROR to committed resume_phase;
    // duplicate clicks see pending and cannot reset its attempts again.
    await tx.$executeRawUnsafe(`UPDATE ${DERIVED_JOB_TABLE} SET phase=resume_phase,
      attempts=0,retry_at=clock_timestamp(),lease_token=NULL,lease_expires_at=NULL,error_code=NULL,updated_at=clock_timestamp()
      WHERE environment=$1 AND graph=$2 AND revision=$3::bigint AND NOT superseded AND phase='ERROR'
        AND (lease_token IS NULL OR lease_expires_at<=clock_timestamp())`, environment, graph, revision);
    const rows = await tx.$queryRawUnsafe<any[]>(`SELECT phase,superseded FROM ${DERIVED_JOB_TABLE}
      WHERE environment=$1 AND graph=$2 AND revision=$3::bigint LIMIT 1`, environment, graph, revision);
    if (rows.length !== 1 || rows[0].superseded) throw Error('DERIVED_SOURCE_CHANGED');
    return { pending: rows[0].phase !== 'COMPLETED', revision, phase: rows[0].phase };
  }, { isolationLevel: 'ReadCommitted', timeout: 15_000, maxWait: 5_000 });
}
/** Existing cron fairness only, not a scheduler. Alternate durable opportunities
 * while new work is eligible; missed invocations or any cron cadence cannot starve
 * native sync. Touches only its own queue under the short namespace transaction. */
export async function takeDerivedPublicationCronTurn(principal: DetailPrincipal): Promise<boolean> {
  const db = await derivedDatabase(principal);
  return db.$transaction(async tx => {
    const { environment, graph } = await assertDerivedTransaction(tx, principal);
    await queueLock(tx, environment);
    const revision = await currentDerivedRevision(tx, environment, graph);
    const rows = await tx.$queryRawUnsafe<any[]>(`UPDATE ${DERIVED_JOB_TABLE} SET cron_turn=NOT cron_turn
      WHERE environment=$1 AND graph=$2 AND revision=$3::bigint AND NOT superseded AND phase<>'COMPLETED'
        AND attempts<4 AND retry_at<=clock_timestamp() AND (lease_token IS NULL OR lease_expires_at<=clock_timestamp())
      RETURNING NOT cron_turn AS run`, environment, graph, revision);
    return rows.length === 1 && rows[0].run === true;
  }, { isolationLevel: 'ReadCommitted', timeout: 10_000, maxWait: 5_000 });
}
export async function claimDerivedPublication(principal: DetailPrincipal): Promise<DerivedPublicationLease | null> {
  const db = await derivedDatabase(principal);
  return db.$transaction(async tx => {
    const { environment, graph } = await assertDerivedTransaction(tx, principal);
    await queueLock(tx, environment);
    const revision = await currentDerivedRevision(tx, environment, graph);
    // Claim existing new work only; never enqueue/replay source sync or daily jobs.
    await tx.$executeRawUnsafe(`UPDATE ${DERIVED_JOB_TABLE} SET superseded=true,lease_token=NULL,lease_expires_at=NULL,
      updated_at=clock_timestamp() WHERE environment=$1 AND graph=$2 AND revision<$3::bigint AND NOT superseded`, environment, graph, revision);
    const token = randomUUID();
    const rows = await tx.$queryRawUnsafe<any[]>(`UPDATE ${DERIVED_JOB_TABLE} SET lease_token=$4::uuid,
      lease_expires_at=clock_timestamp()+interval '${DERIVED_LEASE_SECONDS} seconds',generation=desired_generation,
      phase=CASE WHEN phase='ERROR' THEN resume_phase ELSE phase END,attempts=attempts+1,error_code=NULL,updated_at=clock_timestamp()
      WHERE id=(SELECT id FROM ${DERIVED_JOB_TABLE} WHERE environment=$1 AND graph=$2 AND revision=$3::bigint
        AND NOT superseded AND phase<>'COMPLETED' AND attempts<4 AND retry_at<=clock_timestamp()
        AND (lease_token IS NULL OR lease_expires_at<=clock_timestamp()) LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id,environment,graph,revision::text AS revision,generation::text AS generation,phase,checkpoint`, environment, graph, revision, token);
    return rows.length === 1 ? { ...rows[0], token } as DerivedPublicationLease : null;
  }, { isolationLevel: 'ReadCommitted', timeout: 15_000, maxWait: 5_000 });
}
/** Called AFTER native source/advisory fences and BEFORE first INSERT, inside
 * the publisher's SAME TX. Row lock remains held until derivative commit/rollback.
 * Advancing the checkpoint here is safe: every INSERT is in this transaction. */
export async function guardDerivedPublication(tx: DerivedTx, principal: DetailPrincipal, lease: DerivedPublicationLease,
  next: DerivedPhase, checkpoint: Record<string, any>) {
  const { environment, graph } = await assertDerivedTransaction(tx, principal);
  if (environment !== lease.environment || graph !== lease.graph) throw Error('DERIVED_FENCED');
  if (Buffer.byteLength(JSON.stringify(checkpoint)) > 16_384) throw Error('DERIVED_CHECKPOINT_INVALID');
  await queueLock(tx, environment);
  const revision = await currentDerivedRevision(tx, environment, graph);
  if (revision !== lease.revision) throw Error('DERIVED_SOURCE_CHANGED');
  const rows = await tx.$queryRawUnsafe(`SELECT id FROM ${DERIVED_JOB_TABLE} WHERE id=$1::uuid AND environment=$2
    AND graph=$3 AND revision=$4::bigint AND generation=$5::bigint AND desired_generation=$5::bigint
    AND lease_token=$6::uuid AND lease_expires_at>clock_timestamp() AND NOT superseded AND phase=$7 LIMIT 1 FOR UPDATE`,
    lease.id, environment, graph, lease.revision, lease.generation, lease.token, lease.phase);
  if (rows.length !== 1) throw Error('DERIVED_FENCED');
  await tx.$executeRawUnsafe(`UPDATE ${DERIVED_JOB_TABLE} SET phase=$2,resume_phase=$3,checkpoint=$4::jsonb,
    attempts=0,retry_at=clock_timestamp(),lease_token=NULL,lease_expires_at=NULL,error_code=NULL,updated_at=clock_timestamp()
    WHERE id=$1::uuid`, lease.id, next, next === 'COMPLETED' ? 'RUNTIME' : next, JSON.stringify(checkpoint));
}
export function sanitizedDerivedError(error: unknown): 'DERIVED_FAILED' | 'DERIVED_SOURCE_CHANGED' | 'DERIVED_BUDGET_EXCEEDED' {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  const message = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message : '';
  if (code === 'DERIVED_BUDGET_EXCEEDED' || message === 'DERIVED_BUDGET_EXCEEDED') return 'DERIVED_BUDGET_EXCEEDED';
  if (/^(?:[A-Z0-9_]+_SOURCE_CHANGED|DERIVED_FENCED|PUBLISHED_PERIOD_REVISION_MISMATCH)$/.test(code || message)) return 'DERIVED_SOURCE_CHANGED';
  return 'DERIVED_FAILED';
}
export async function failDerivedPublication(principal: DetailPrincipal, lease: DerivedPublicationLease, error: unknown) {
  const safe = sanitizedDerivedError(error), db = await derivedDatabase(principal);
  return db.$transaction(async tx => {
    const { environment, graph } = await assertDerivedTransaction(tx, principal);
    await queueLock(tx, environment);
    const revision = await currentDerivedRevision(tx, environment, graph);
    // A late worker cannot poison its successor's lease, generation or checkpoint.
    await tx.$executeRawUnsafe(`UPDATE ${DERIVED_JOB_TABLE} SET phase='ERROR',resume_phase=$7,
      superseded=($8::bigint<>revision OR $9='DERIVED_SOURCE_CHANGED'),error_code=$9,
      lease_token=NULL,lease_expires_at=NULL,retry_at=clock_timestamp()+interval '30 seconds'*attempts,
      updated_at=clock_timestamp() WHERE id=$1::uuid AND environment=$2 AND graph=$3 AND revision=$4::bigint
      AND generation=$5::bigint AND desired_generation=$5::bigint AND lease_token=$6::uuid AND NOT superseded`,
      lease.id, environment, graph, lease.revision, lease.generation, lease.token, lease.phase, revision, safe);
    if (revision !== lease.revision || safe === 'DERIVED_SOURCE_CHANGED') {
      // Current target only. A source change at the same revision (runtime evidence)
      // requeues runtime, never labels the old package completed.
      await tx.$queryRawUnsafe('SELECT rentabilidad_derived.enqueue($1::bigint,false) AS id LIMIT 1', revision);
      if (revision === lease.revision) await tx.$executeRawUnsafe(`UPDATE ${DERIVED_JOB_TABLE} SET superseded=false,
        desired_generation=desired_generation+1,phase=$4,resume_phase=$4,retry_at=clock_timestamp()+interval '30 seconds'*attempts,
        error_code=NULL WHERE environment=$1 AND graph=$2 AND revision=$3::bigint AND superseded`, environment, graph, revision, lease.phase);
    }
    return safe;
  }, { isolationLevel: 'ReadCommitted', timeout: 15_000, maxWait: 5_000 });
}
