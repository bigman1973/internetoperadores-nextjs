import { Prisma } from '@prisma/client'
import { preparationHash } from './conciliar-preparation-core'
import type { Prisma as PrismaTypes } from '@prisma/client'

/** Deliberately over-inclusive: every public ordinary/partitioned source table,
 * including policy, payroll files, historical confirming evidence and receipts.
 * Exclude only this derived read side and nonfinancial Conciliar operation log.
 * No financial contents leave SQL; table digests are NOT action authority. */
export const PREPARATION_EPOCH_EXCLUDED_TABLES = [
  'conciliar_proyecciones', 'estado_proyeccion_conciliar', 'area3_conciliar_projection_changes',
  'operaciones_conciliar', 'patas_operacion_conciliar', '_prisma_migrations',
] as const

type ManualEpochTable = { name: string; oid: string; shape: string }
type ManualEpochDigest = { name: string; count: string; digest: string }

const MANUAL_PREPARATION_EPOCH_PAGE_SIZE = 5

export type ConciliarPreparationEpochFailureDiagnostics = Readonly<{
  pageIndex: number
  pageCount: number
  pageTableCount: number
  pageElapsedMs: number
  previousPageElapsedMs: number | null
}>

const preparationEpochFailureDiagnostics = new WeakMap<object, ConciliarPreparationEpochFailureDiagnostics>()

export function readConciliarPreparationEpochFailureDiagnostics(error: unknown): ConciliarPreparationEpochFailureDiagnostics | null {
  if ((typeof error !== 'object' || error === null) && typeof error !== 'function') return null
  return preparationEpochFailureDiagnostics.get(error) ?? null
}

/** Manual-only reviewed SQL. JSON and the duplicate-preserving sorted array
 * remain inside PostgreSQL; only catalog metadata, counts and opaque digests
 * cross the boundary. Four seeded native hashes are a change detector, not a
 * financial signature or a guarantee against collisions/ABA/future changes.
 * Full scans/sorts are intentional: no source-row sampling or truncation. The
 * caller owns the snapshot and timeout; native array/text size limits still
 * apply and errors must fail closed rather than issue a partial epoch. */
async function readManualConciliarPreparationSourceEpochTx(tx: PrismaTypes.TransactionClient): Promise<string> {
  const excluded = [...PREPARATION_EPOCH_EXCLUDED_TABLES, 'recibos_reconstruccion_conciliar', 'impersonation_event_log']
  const tables = await tx.$queryRaw<ManualEpochTable[]>(Prisma.sql`
    SELECT c.relname AS name,c.oid::text AS oid,
      COALESCE((SELECT array_agg(a.attnum::text||':'||a.attname||':'||a.atttypid::text||':'||a.atttypmod::text||':'||a.attnotnull::text ORDER BY a.attnum)::text
        FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),'{}') AS shape
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND c.relname NOT IN (${Prisma.join(excluded)})
    ORDER BY c.relname COLLATE "C" LIMIT 1001
  `)
  if (tables.length > 1000 || tables.some(table => !table || typeof table.name !== 'string'
    || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(table.name) || excluded.includes(table.name)
    || typeof table.oid !== 'string' || !/^[1-9][0-9]{0,9}$/.test(table.oid) || Number(table.oid) > 4294967295
    || typeof table.shape !== 'string')
    || new Set(tables.map(table => table.name)).size !== tables.length
    || new Set(tables.map(table => table.oid)).size !== tables.length) throw new Error('CONCILIAR_PREPARATION_SOURCE_CATALOG_INVALID')
  // Fences prevent inlining from repeating full JSON/xmin rendering and the
  // sorted array's text cast across four seeds. Inputs and digest lanes stay
  // identical; scans/sorts and native limits remain, with possible CTE spill.
  const branches = tables.map(table => Prisma.sql`
    (
      WITH source_rows AS MATERIALIZED (
        SELECT row_to_json(s)::text||':'||s.xmin::text AS row_content FROM ${Prisma.raw(`public."${table.name}"`)} s
      ), source_hashes AS MATERIALIZED (
        SELECT concat_ws(':',hashtextextended(row_content,0)::text,hashtextextended(row_content,1)::text,
          hashtextextended(row_content,2)::text,hashtextextended(row_content,3)::text) AS row_hash
        FROM source_rows
      ), table_hashes AS MATERIALIZED (
        SELECT count(*)::text AS count,COALESCE(array_agg(row_hash ORDER BY row_hash COLLATE "C")::text,'{}') AS row_hashes
        FROM source_hashes
      )
      SELECT ${table.name}::text AS name,count,
        concat_ws(':',hashtextextended(row_hashes,0)::text,hashtextextended(row_hashes,1)::text,
          hashtextextended(row_hashes,2)::text,hashtextextended(row_hashes,3)::text) AS digest
      FROM table_hashes
    )
  `)
  const digestPattern = /^-?(?:0|[1-9][0-9]{0,18})(?::-?(?:0|[1-9][0-9]{0,18})){3}$/
  const rows: ManualEpochDigest[] = []
  // Bound statement complexity only: every page uses the caller's existing
  // snapshot/transaction. Its timeout remains cumulative, and a single table
  // still requires a full scan/sort. LIMIT caps table results, not source rows.
  const pageCount = Math.ceil(branches.length / MANUAL_PREPARATION_EPOCH_PAGE_SIZE)
  let previousPageElapsedMs: number | null = null
  for (let offset = 0; offset < branches.length; offset += MANUAL_PREPARATION_EPOCH_PAGE_SIZE) {
    const pageTables = tables.slice(offset, offset + MANUAL_PREPARATION_EPOCH_PAGE_SIZE)
    const pageStartedAt = performance.now()
    let pageElapsedMs = 0
    let pageRows: ManualEpochDigest[]
    try {
      try {
        pageRows = await tx.$queryRaw<ManualEpochDigest[]>(Prisma.sql`
    SELECT name,count,digest FROM (${Prisma.join(branches.slice(offset, offset + MANUAL_PREPARATION_EPOCH_PAGE_SIZE), ' UNION ALL ')}) hashes ORDER BY name COLLATE "C" LIMIT 1001
  `)
        if (!Array.isArray(pageRows) || pageRows.length !== pageTables.length
          || pageRows.some(row => !row || typeof row.name !== 'string'
            || typeof row.count !== 'string' || !/^(?:0|[1-9][0-9]*)$/.test(row.count)
            || typeof row.digest !== 'string' || !digestPattern.test(row.digest))) throw new Error('CONCILIAR_PREPARATION_SOURCE_EPOCH_INVALID')
        const pageNames = new Set(pageRows.map(row => row.name))
        if (pageNames.size !== pageTables.length || pageTables.some(table => !pageNames.has(table.name))) throw new Error('CONCILIAR_PREPARATION_SOURCE_EPOCH_INVALID')
      } finally {
        pageElapsedMs = Math.max(0, Math.floor(performance.now() - pageStartedAt))
      }
    } catch (error) {
      // Side-channel only: even frozen/foreign errors retain their identity and
      // diagnostics must never replace the original SQL/validation failure.
      try {
        if ((typeof error === 'object' && error !== null) || typeof error === 'function') {
          preparationEpochFailureDiagnostics.set(error, Object.freeze({
            pageIndex: offset / MANUAL_PREPARATION_EPOCH_PAGE_SIZE + 1,
            pageCount,
            pageTableCount: pageTables.length,
            pageElapsedMs,
            previousPageElapsedMs,
          }))
        }
      } catch { /* Preserve the original failure if diagnostic recording fails. */ }
      throw error
    }
    rows.push(...pageRows)
    previousPageElapsedMs = pageElapsedMs
  }
  if (rows.length !== tables.length || rows.some(row => !row || typeof row.name !== 'string'
    || typeof row.count !== 'string' || !/^(?:0|[1-9][0-9]*)$/.test(row.count)
    || typeof row.digest !== 'string' || !digestPattern.test(row.digest))) throw new Error('CONCILIAR_PREPARATION_SOURCE_EPOCH_INVALID')
  const byName = new Map(rows.map(row => [row.name, row]))
  if (byName.size !== tables.length || tables.some(table => !byName.has(table.name))) throw new Error('CONCILIAR_PREPARATION_SOURCE_EPOCH_INVALID')
  const hashes = tables.map(table => ({ name: table.name, oid: table.oid, shape: table.shape,
    count: byName.get(table.name)!.count, digest: byName.get(table.name)!.digest }))
  return preparationHash({ tables: hashes, controlledDrive: process.env.SHAREPOINT_DRIVE_ID ?? null, driveAlias: process.env.DRIVE_ID ?? null })
}

export async function readConciliarPreparationSourceEpochTx(tx: PrismaTypes.TransactionClient, manualRebuild = false): Promise<string> {
  if (manualRebuild) return readManualConciliarPreparationSourceEpochTx(tx)
  // A manual rebuild's own receipt/acting log is nonfinancial attribution, not
  // source authority. All financial receipts, live users and sessions remain in
  // the epoch. The existing preparation caller keeps its original exclusions.
  const excluded = manualRebuild
    ? [...PREPARATION_EPOCH_EXCLUDED_TABLES, 'recibos_reconstruccion_conciliar', 'impersonation_event_log']
    : [...PREPARATION_EPOCH_EXCLUDED_TABLES]
  const tables = await tx.$queryRaw<Array<{ name: string; oid: string; shape: string }>>(Prisma.sql`
    SELECT c.relname AS name,c.oid::text AS oid,
      COALESCE((SELECT string_agg(a.attname||':'||a.atttypid::text||':'||a.atttypmod::text||':'||a.attnotnull::text,',' ORDER BY a.attnum)
        FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),'') AS shape
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND c.relname NOT IN (${Prisma.join(excluded)})
    ORDER BY c.relname LIMIT 1001
  `)
  if (tables.length > 1000 || tables.some(t => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(t.name))) throw new Error('CONCILIAR_PREPARATION_SOURCE_CATALOG_INVALID')
  // One source-hash statement instead of N network round trips. Every branch
  // reads its own source without row/advisory locks or JSON/source export.
  // Identifiers come only from this transaction's catalog, never checkpoint/CLI.
  // Sorted row digests preserve duplicates and do not assume a primary key.
  const branches = tables.map(table => Prisma.sql`
      SELECT ${table.name}::text AS name,count(*)::text AS count,md5(COALESCE(string_agg(row_hash,'' ORDER BY row_hash),'')) AS digest
      FROM (SELECT md5(to_jsonb(s)::text||':'||s.xmin::text) AS row_hash FROM ${Prisma.raw(`public."${table.name}"`)} s) source_hashes
  `)
  const rows = branches.length ? await tx.$queryRaw<Array<{ name: string; count: string; digest: string }>>(Prisma.sql`
    SELECT name,count,digest FROM (${Prisma.join(branches, ' UNION ALL ')}) hashes ORDER BY name COLLATE "C" LIMIT 1001
  `) : []
  const byName = new Map(rows.map(row => [row.name, row]))
  if (rows.length !== tables.length || byName.size !== tables.length
    || rows.some(row => !/^\d+$/.test(row.count) || !/^[a-f0-9]{32}$/.test(row.digest))) throw new Error('CONCILIAR_PREPARATION_SOURCE_EPOCH_INVALID')
  const hashes = tables.map(table => ({ ...table, ...byName.get(table.name)! }))
  return preparationHash({ tables: hashes, controlledDrive: process.env.SHAREPOINT_DRIVE_ID ?? null, driveAlias: process.env.DRIVE_ID ?? null })
}
