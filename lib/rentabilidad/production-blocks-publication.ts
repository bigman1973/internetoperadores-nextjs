import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { sourceHash, RentabilidadError } from './types';
import { assertPublicAnalyticalPayload, validateProductionAnalyticalPayload } from './production-publication-read';
import { validateProductionBlocksPublicYear, type ProductionBlocksPublicYear } from './production-blocks-public-year';

export const BLOCKS_PUBLICATION_ORDER = 'VICTOR_20261205_1327_CINCO_BLOQUES' as const;
const sha = z.string().regex(/^[a-f0-9]{64}$/), gitSha = z.string().regex(/^[a-f0-9]{40}$/);
type ReadTx = Pick<Prisma.TransactionClient, '$queryRaw'>;
type WriteTx = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;
export const BLOCKS_SOURCE_PIN_TABLES = [
  'facturas', 'facturas_emitidas', 'facturas_recibidas', 'vinculaciones_facturas',
  'componentes_venta_servicio', 'proveedores_venta_referencia', 'contratos_draxton',
  'contratos_proveedor_draxton', 'personal_contratos_draxton', 'nominas',
  'guardia_asignaciones', 'guardia_config', 'empresas_grupo_draxton', 'clientes_web',
  'rentabilidad_versiones', 'rentabilidad_lineas', 'rentabilidad_snapshots', 'rentabilidad_versiones_privadas',
] as const;
/** Only aggregate fingerprints leave SQL. Never returns any source/private row or JSON payload. */
export async function readBlocksSourcePin(tx: ReadTx): Promise<string> {
  const pins: Array<{ table: string; rows: number; fingerprint: string }> = [];
  for (const table of BLOCKS_SOURCE_PIN_TABLES) {
    const rows = await tx.$queryRaw<Array<{ rows: string; fingerprint: string }>>(Prisma.sql`
      SELECT count(*)::text AS rows,md5(coalesce(string_agg(s.row_text,'' ORDER BY s.row_text COLLATE "C"),'')) AS fingerprint
      FROM (SELECT row_to_json(r)::text AS row_text FROM ${Prisma.raw('public."' + table + '"')} r) s LIMIT 1`);
    if (rows.length !== 1 || !/^\d+$/.test(rows[0].rows) || !/^[a-f0-9]{32}$/.test(rows[0].fingerprint)) throw new RentabilidadError('RENTABILIDAD_BLOCKS_PIN_INVALID', 409);
    if (!Number.isSafeInteger(Number(rows[0].rows))) throw new RentabilidadError('RENTABILIDAD_BLOCKS_PIN_INVALID', 409);
    pins.push({ table, rows: Number(rows[0].rows), fingerprint: rows[0].fingerprint });
  }
  return sourceHash(pins);
}
const headSchema = z.object({ id: z.string().uuid(), version: z.number().int().positive(), manifestHash: sha, payloadHash: sha }).strict();
export type BlocksPublicationHead = z.infer<typeof headSchema>;
export async function readBlocksPublicationHead(tx: ReadTx) {
  const rows = await tx.$queryRaw<Array<{ id: string; version: number; manifestHash: string; payload: unknown }>>(Prisma.sql`
    SELECT id,version,manifest_hash AS "manifestHash",payload FROM rentabilidad_publicaciones_analiticas ORDER BY version DESC,id DESC LIMIT 1`);
  if (rows.length !== 1) throw new RentabilidadError('RENTABILIDAD_BLOCKS_PREVIOUS_PUBLICATION_REQUIRED', 409);
  const row = rows[0]; validateProductionAnalyticalPayload(row.payload);
  return { head: headSchema.parse({ id: row.id, version: row.version, manifestHash: row.manifestHash, payloadHash: sourceHash(row.payload) }), payload: row.payload as Record<string, any> };
}
const manifestSchema = z.object({ schema: z.literal('io-business-blocks-publication-20261205-v1'), order: z.literal(BLOCKS_PUBLICATION_ORDER),
  action: z.enum(['PUBLISH_PUBLIC_YEAR', 'ROLLBACK_PUBLIC_YEAR']), candidateSha: gitSha, actorId: z.literal(3), id: z.string().uuid(),
  expectedHead: headSchema, sourcePin: sha, previousPayloadHash: sha, payloadHash: sha,
  carrierHash: sha.nullable(), preparedAt: z.string().datetime({ offset: true }),
}).strict();
export type BlocksPublicationPrepared = { manifest: z.infer<typeof manifestSchema>; manifestHash: string; payload: Record<string, any>; previousPayload: Record<string, any> };
const same = (a: unknown, b: unknown) => sourceHash(a) === sourceHash(b);
/** Pure sealing: preserves every previous field except the explicitly versioned public carrier. */
export function prepareBlocksPublication(input: { previous: Awaited<ReturnType<typeof readBlocksPublicationHead>>; carrier: ProductionBlocksPublicYear; sourcePin: string; candidateSha: string; preparedAt: string }): BlocksPublicationPrepared {
  const carrier = validateProductionBlocksPublicYear(input.carrier);
  const previousPayload = JSON.parse(JSON.stringify(input.previous.payload));
  const payload = { ...previousPayload, batch: { ...previousPayload.batch, businessBlocksPublicYear: carrier } };
  const manifest = manifestSchema.parse({ schema: 'io-business-blocks-publication-20261205-v1', order: BLOCKS_PUBLICATION_ORDER,
    action: 'PUBLISH_PUBLIC_YEAR', candidateSha: input.candidateSha, actorId: 3, id: randomUUID(), expectedHead: input.previous.head,
    sourcePin: input.sourcePin, previousPayloadHash: sourceHash(previousPayload), payloadHash: sourceHash(payload), carrierHash: carrier.fingerprint, preparedAt: input.preparedAt });
  return validateBlocksPrepared({ manifest, manifestHash: sourceHash(manifest), payload, previousPayload });
}
export function validateBlocksPrepared(raw: BlocksPublicationPrepared): BlocksPublicationPrepared {
  const manifest = manifestSchema.parse(raw.manifest); sha.parse(raw.manifestHash);
  validateProductionAnalyticalPayload(raw.payload); validateProductionAnalyticalPayload(raw.previousPayload); assertPublicAnalyticalPayload(raw);
  if (sourceHash(manifest) !== raw.manifestHash || sourceHash(raw.payload) !== manifest.payloadHash || sourceHash(raw.previousPayload) !== manifest.previousPayloadHash || manifest.expectedHead.payloadHash !== manifest.previousPayloadHash)
    throw new RentabilidadError('RENTABILIDAD_BLOCKS_SEAL_MISMATCH', 409);
  if (manifest.action === 'PUBLISH_PUBLIC_YEAR') {
    const carrier = validateProductionBlocksPublicYear(raw.payload.batch?.businessBlocksPublicYear);
    const previousBatch = { ...raw.previousPayload.batch }; delete previousBatch.businessBlocksPublicYear;
    const nextBatch = { ...raw.payload.batch }; delete nextBatch.businessBlocksPublicYear;
    if (carrier.fingerprint !== manifest.carrierHash || !same({ ...raw.payload, batch: nextBatch }, { ...raw.previousPayload, batch: previousBatch }))
      throw new RentabilidadError('RENTABILIDAD_BLOCKS_SCOPE_DRIFT', 409);
  } else if (manifest.carrierHash !== null) throw new RentabilidadError('RENTABILIDAD_BLOCKS_ROLLBACK_INVALID', 409);
  return { manifest, manifestHash: raw.manifestHash, payload: raw.payload, previousPayload: raw.previousPayload };
}
/** Rollback re-publishes the exact saved previous envelope; no DELETE/UPDATE or private config writes. */
export function prepareBlocksRollback(applied: BlocksPublicationPrepared, current: Awaited<ReturnType<typeof readBlocksPublicationHead>>, sourcePin: string, preparedAt: string): BlocksPublicationPrepared {
  validateBlocksPrepared(applied);
  if (current.head.manifestHash !== applied.manifestHash || !same(current.payload, applied.payload)) throw new RentabilidadError('RENTABILIDAD_BLOCKS_ROLLBACK_HEAD_CHANGED', 409);
  const manifest = manifestSchema.parse({ ...applied.manifest, action: 'ROLLBACK_PUBLIC_YEAR', id: randomUUID(), expectedHead: current.head,
    sourcePin, previousPayloadHash: sourceHash(current.payload), payloadHash: sourceHash(applied.previousPayload), carrierHash: null, preparedAt });
  return validateBlocksPrepared({ manifest, manifestHash: sourceHash(manifest), previousPayload: current.payload, payload: applied.previousPayload });
}
export function assertBlocksPublicationEnvironment(env: Record<string, string | undefined> = process.env) {
  let exact = false;
  try { const u = new URL(env.DATABASE_URL ?? ''); exact = ['postgres:', 'postgresql:'].includes(u.protocol) && u.hostname === 'yamanote.proxy.rlwy.net' && u.port === '34880' && u.pathname === '/railway' && decodeURIComponent(u.username) === 'postgres'; } catch { /* fail closed */ }
  if (!exact || env.VERCEL_ENV !== 'production' || env.RENTABILIDAD_ENABLED !== '1' || env.RENTABILIDAD_PRODUCTION_READ_ONLY !== '1' || env.FINANCE_STAGING_SANDBOX === '1') throw new RentabilidadError('RENTABILIDAD_BLOCKS_PRODUCTION_REQUIRED', 403);
  if (env.FINANCE_EXTERNAL_ACTIONS_DISABLED !== '1') throw new RentabilidadError('RENTABILIDAD_BLOCKS_EXTERNAL_ACTIONS_MUST_REMAIN_DISABLED', 403);
  if (env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || env.IO_PRODUCTION_READ_ONLY === '1') throw new RentabilidadError('RENTABILIDAD_READ_ONLY', 403);
}
/** Offline-only native transaction boundary; not imported by HTTP/SSR. No automatic retry. */
export async function applyBlocksPublicationFromTransaction(tx: WriteTx, raw: BlocksPublicationPrepared, expectedManifestHash: string) {
  const prepared = validateBlocksPrepared(raw); sha.parse(expectedManifestHash);
  if (expectedManifestHash !== prepared.manifestHash) throw new RentabilidadError('RENTABILIDAD_BLOCKS_APPROVED_HASH_REQUIRED', 403);
  const identity = await tx.$queryRaw<Array<{ db: string; actor: string; isolation: string; readonly: string }>>(Prisma.sql`
    SELECT current_database() AS db,current_user AS actor,current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS readonly LIMIT 1`);
  if (identity.length !== 1 || identity[0].db !== 'railway' || identity[0].actor !== 'postgres' || identity[0].isolation !== 'serializable' || identity[0].readonly !== 'off')
    throw new RentabilidadError('RENTABILIDAD_BLOCKS_WRITE_IDENTITY_REQUIRED', 403);
  const actors = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`SELECT id FROM usuarios_admin WHERE id=${prepared.manifest.actorId} AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1`);
  if (actors.length !== 1 || actors[0].id !== 3) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
  const current = await readBlocksPublicationHead(tx);
  if (current.head.manifestHash === prepared.manifestHash) {
    if (!same(current.payload, prepared.payload)) throw new RentabilidadError('RENTABILIDAD_BLOCKS_REPLAY_HASH_MISMATCH', 409);
    return { idempotent: true, publicationWrites: 0, id: current.head.id, version: current.head.version, manifestHash: prepared.manifestHash };
  }
  if (!same(current.head, prepared.manifest.expectedHead) || !same(current.payload, prepared.previousPayload)) throw new RentabilidadError('RENTABILIDAD_BLOCKS_HEAD_CHANGED', 409);
  if (await readBlocksSourcePin(tx) !== prepared.manifest.sourcePin) throw new RentabilidadError('RENTABILIDAD_BLOCKS_SOURCE_CHANGED', 409);
  const rows = await tx.$executeRaw(Prisma.sql`INSERT INTO rentabilidad_publicaciones_analiticas(id,version,manifest_hash,payload,actor_id)
    VALUES(${prepared.manifest.id}::uuid,${current.head.version + 1},${prepared.manifestHash},${JSON.stringify(prepared.payload)}::jsonb,${prepared.manifest.actorId})`);
  if (rows !== 1) throw new RentabilidadError('RENTABILIDAD_BLOCKS_ONE_PUBLICATION_REQUIRED', 409);
  const after = await readBlocksPublicationHead(tx);
  if (after.head.id !== prepared.manifest.id || after.head.version !== current.head.version + 1 || after.head.manifestHash !== prepared.manifestHash || !same(after.payload, prepared.payload) || await readBlocksSourcePin(tx) !== prepared.manifest.sourcePin)
    throw new RentabilidadError('RENTABILIDAD_BLOCKS_POSTCHECK_FAILED', 409);
  return { idempotent: false, publicationWrites: 1, id: after.head.id, version: after.head.version, manifestHash: prepared.manifestHash };
}
export async function applyBlocksPublication(prepared: BlocksPublicationPrepared, expectedManifestHash: string) {
  assertBlocksPublicationEnvironment();
  const { prisma } = await import('../prisma');
  return prisma.$transaction(tx => applyBlocksPublicationFromTransaction(tx, prepared, expectedManifestHash), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 90000, maxWait: 10000 });
}
