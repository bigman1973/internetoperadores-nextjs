import { Prisma } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { configuredArea4OwnerId } from '../area4/policy'
import { sourceHash } from '../rentabilidad/types'
import { assertM10WriteConfiguration, assertM10CronConfiguration, assertM10Identity, requireM10Access, m10Read, M10Error } from './runtime'
import { assertExactCierre, cierrePeriod, dueMonthlyClosePeriod, reviewInput, CIERRE_SCHEMA, type SavedCierre } from './cierre'
import { prepareCierreSnapshot } from './cierre-sources'

type Tx = Prisma.TransactionClient
const iso = (v: Date | string) => v instanceof Date ? v.toISOString() : v
async function installed(tx: Tx): Promise<void> {
  const caps = await tx.$queryRaw<any[]>`SELECT to_regclass('public.m10_cierres_mensuales') IS NOT NULL AND to_regclass('public.m10_cierre_auditoria') IS NOT NULL AS ready LIMIT 1`
  if (caps[0]?.ready !== true) throw new M10Error('M10_CIERRE_MIGRATION_REQUIRED', 503, 'La migración del cierre aún no está instalada en este entorno.')
  const guards = await tx.$queryRaw<any[]>`SELECT count(*)::int AS count FROM pg_trigger WHERE NOT tgisinternal AND tgenabled IN ('O','A') AND ((tgrelid=to_regclass('public.m10_cierres_mensuales') AND tgname IN ('m10_cierre_no_change','m10_cierre_no_truncate','m10_cierre_insert_check')) OR (tgrelid=to_regclass('public.m10_cierre_auditoria') AND tgname IN ('m10_cierre_audit_no_change','m10_cierre_audit_no_truncate','m10_cierre_audit_insert_check'))) LIMIT 1`
  if (guards[0]?.count !== 6) throw new M10Error('M10_CIERRE_IMMUTABILITY_REQUIRED', 503)
}
function saved(row: any): SavedCierre {
  if (!row || row.payload?.schema !== CIERRE_SCHEMA || row.payload.period !== row.period || row.payload.state !== 'BORRADOR' || row.payload.preparedMail?.enabled !== false || sourceHash(row.payload) !== row.snapshot_hash || row.payload.sourceFingerprint !== row.source_fingerprint) throw new M10Error('M10_CIERRE_SNAPSHOT_INVALID', 409)
  return { id: row.id, period: row.period, version: row.version, snapshotHash: row.snapshot_hash, snapshot: row.payload, createdAt: iso(row.created_at), reviewed: row.reviewed_at ? { actorId: row.reviewed_actor, at: iso(row.reviewed_at) } : null }
}
async function selectCierre(tx: Tx, period: string, version?: number): Promise<SavedCierre | null> {
  const rows = await tx.$queryRaw<any[]>(Prisma.sql`SELECT c.id,c.period,c.version,c.snapshot_hash,c.source_fingerprint,c.payload,c.created_at,a.actor_id AS reviewed_actor,a.created_at AS reviewed_at FROM m10_cierres_mensuales c LEFT JOIN m10_cierre_auditoria a ON a.cierre_id=c.id AND a.action='REVISADO' WHERE c.period=${period} ${version === undefined ? Prisma.empty : Prisma.sql`AND c.version=${version}`} ORDER BY c.version DESC LIMIT 1`)
  return rows.length ? saved(rows[0]) : null
}
export async function getMonthlyClose(period: string, version?: number): Promise<SavedCierre | null> {
  await requireM10Access('cierre')
  cierrePeriod.parse(period)
  if (version !== undefined && (!Number.isSafeInteger(version) || version < 1)) throw new M10Error('M10_VERSION_INVALID')
  return m10Read(async tx => { await installed(tx); return selectCierre(tx, period, version) })
}
export async function getMonthlyCloseHistory(period: string, offset = 0) {
  await requireM10Access('cierre'); cierrePeriod.parse(period)
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) throw new M10Error('M10_PAGINATION_INVALID')
  return m10Read(async tx => {
    await installed(tx)
    const rows = await tx.$queryRaw<any[]>`SELECT c.id,c.period,c.version,c.snapshot_hash AS "snapshotHash",c.created_at AS "createdAt",EXISTS(SELECT 1 FROM m10_cierre_auditoria a WHERE a.cierre_id=c.id AND a.action='REVISADO' LIMIT 1) AS reviewed FROM m10_cierres_mensuales c WHERE c.period=${period} ORDER BY c.version DESC LIMIT 25 OFFSET ${offset}`
    return rows.map(row => ({ ...row, createdAt: iso(row.createdAt) }))
  })
}
async function actor(tx: Tx, userId: number, lock = true): Promise<void> {
  assertM10WriteConfiguration()
  if (configuredArea4OwnerId() !== 3 || userId !== 3) throw new M10Error('M10_REVIEW_OWNER_REQUIRED', 403)
  const rows = await tx.$queryRaw<any[]>(Prisma.sql`SELECT id FROM usuarios_admin WHERE id=${userId} AND id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}`)
  if (rows.length !== 1 || rows[0].id !== 3) throw new M10Error('M10_REVIEW_OWNER_REQUIRED', 403)
}
async function write<T>(period: string, userId: number, operation: (tx: Tx) => Promise<T>): Promise<T> {
  cierrePeriod.parse(period); assertM10WriteConfiguration()
  const { prisma } = await import('../prisma')
  return prisma.$transaction(async tx => {
    await assertM10Identity(tx)
    const identity = await tx.$queryRaw<any[]>`SELECT current_setting('transaction_read_only') AS ro,current_setting('session_replication_role') AS replication LIMIT 1`
    if (identity[0]?.ro !== 'off' || identity[0]?.replication !== 'origin') throw new M10Error('M10_WRITE_IDENTITY_REQUIRED', 403)
    await actor(tx, userId); await installed(tx)
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'m10:cierre:' + period},0))::text AS locked LIMIT 1`)
    // RC + period lock: a waiter sees the committed latest version after acquiring
    // the lock. Native financial evidence itself is read in a separate RR/RO tx.
    return operation(tx)
  }, { isolationLevel: 'ReadCommitted', timeout: 120000, maxWait: 15000 })
}
async function audit(tx: Tx, close: SavedCierre, action: 'GENERADO' | 'REVISADO', userId: number): Promise<void> {
  await tx.$executeRaw(Prisma.sql`INSERT INTO m10_cierre_auditoria(id,cierre_id,period,snapshot_version,snapshot_hash,action,actor_id) VALUES(${randomUUID()}::uuid,${close.id}::uuid,${close.period},${close.version},${close.snapshotHash},${action},${userId})`)
}
async function generate(period: string, userId: number, origin: 'MANUAL' | 'CRON', now: Date) {
  if (origin === 'CRON') assertM10CronConfiguration()
  return write(period, userId, async tx => {
    if (origin === 'CRON') assertM10CronConfiguration()
    const current = await selectCierre(tx, period)
    // Cron never supersedes a manual or reviewed snapshot. One durable period outcome.
    if (origin === 'CRON' && current) return { close: current, idempotent: true }
    const snapshot = await m10Read(sourceTx => prepareCierreSnapshot(sourceTx, period, now))
    if (current?.snapshot.sourceFingerprint === snapshot.sourceFingerprint) return { close: current, idempotent: true }
    const id = randomUUID(), version = (current?.version ?? 0) + 1, snapshotHash = sourceHash(snapshot)
    await tx.$executeRaw(Prisma.sql`INSERT INTO m10_cierres_mensuales(id,period,version,snapshot_hash,source_fingerprint,payload,actor_id,origin) VALUES(${id}::uuid,${period},${version},${snapshotHash},${snapshot.sourceFingerprint},${JSON.stringify(snapshot)}::jsonb,${userId},${origin})`)
    const close = await selectCierre(tx, period)
    if (!close || close.id !== id) throw new M10Error('M10_SNAPSHOT_CONFLICT', 409)
    await audit(tx, close, 'GENERADO', userId)
    return { close, idempotent: false }
  })
}
export async function generateMonthlyClose(period: string) {
  const access = await requireM10Access('cierre', 'confirmar')
  return generate(cierrePeriod.parse(period), access.userId, 'MANUAL', new Date())
}
export async function reviewMonthlyClose(input: unknown) {
  const access = await requireM10Access('cierre', 'confirmar'), expected = reviewInput.parse(input)
  return write(expected.period, access.userId, async tx => {
    const current = await selectCierre(tx, expected.period)
    try { assertExactCierre(current, expected) } catch { throw new M10Error('M10_SNAPSHOT_CONFLICT', 409, 'El snapshot mostrado ya no es el actual. Recarga antes de revisar.') }
    if (current!.reviewed) return { close: current!, idempotent: true }
    const sourceNow = await m10Read(sourceTx => prepareCierreSnapshot(sourceTx, expected.period, new Date()))
    if (sourceNow.sourceFingerprint !== current!.snapshot.sourceFingerprint) throw new M10Error('M10_SOURCE_CHANGED', 409, 'Las fuentes han cambiado. Genera y revisa un nuevo borrador; la revisión anterior no se reutiliza.')
    await audit(tx, current!, 'REVISADO', access.userId)
    return { close: (await selectCierre(tx, expected.period))!, idempotent: false }
  })
}
/** Status-only GET support: no lock, snapshot, audit or source generation. */
export async function getDueMonthlyCloseStatus(now = new Date()) {
  assertM10CronConfiguration()
  const configured = process.env.RENTABILIDAD_SYSTEM_ACTOR_ID
  if (configured !== '3') throw new M10Error('M10_SYSTEM_ACTOR_REQUIRED', 503)
  // Prove real stage DB identity and active owner even when no month is due.
  await m10Read(tx => actor(tx, 3, false))
  const period = dueMonthlyClosePeriod(now)
  return { due: period !== null, period, mailEnabled: false as const }
}
/** No external month argument, no session or user creation; the preconfigured system actor MUST be Victor 3. */
export async function runDueMonthlyClose(now = new Date()) {
  const { period } = await getDueMonthlyCloseStatus(now)
  if (!period) return { due: false, period: null, mailEnabled: false as const }
  return { due: true, period, ...await generate(period, 3, 'CRON', now), mailEnabled: false as const }
}
