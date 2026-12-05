import { z } from 'zod';
import { RentabilidadError, sourceHash } from './types';
import { MAYORISTA_SCHEMA, MAYORISTA_MANUAL_LABEL, mayoristaManualCostSchema, mayoristaSaleIdSchema, mayoristaStableKey, type MayoristaOverride } from './mayorista';

const payloadSchema = z.object({
  schema: z.literal(MAYORISTA_SCHEMA), saleId: mayoristaSaleIdSchema, mode: z.enum(['AUTO', 'ON', 'OFF']),
  manualCost: mayoristaManualCostSchema.nullable(), reason: z.string().trim().min(1).max(2000),
  actorId: z.number().int().positive(), actorLabel: z.literal('Víctor'), label: z.literal(MAYORISTA_MANUAL_LABEL),
  recordedAt: z.string().datetime(), invoiceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
type VersionRow = { key: string; version: number; hash: string; actorId: number; recordedAt: Date | string; payload: unknown };
function decodeVersion(row: VersionRow): MayoristaOverride {
  const result = payloadSchema.safeParse(row.payload);
  if (!result.success || !Number.isSafeInteger(row.version) || row.version < 1 || !/^[a-f0-9]{64}$/.test(row.hash) || sourceHash(row.payload) !== row.hash) throw new RentabilidadError('MAYORISTA_HISTORY_QUARANTINED', 409);
  const p = result.data;
  const recorded = new Date(row.recordedAt);
  if (!Number.isFinite(recorded.getTime()) || row.key !== mayoristaStableKey(p.saleId) || p.actorId !== row.actorId || recorded.toISOString() !== p.recordedAt || p.mode === 'OFF' && p.manualCost !== null) throw new RentabilidadError('MAYORISTA_HISTORY_QUARANTINED', 409);
  return { saleId: p.saleId, mode: p.mode, manualCost: p.manualCost as MayoristaOverride['manualCost'], reason: p.reason,
    version: row.version, hash: row.hash, recordedAt: p.recordedAt, actorId: row.actorId, actorLabel: 'Víctor', label: MAYORISTA_MANUAL_LABEL, invoiceFingerprint: p.invoiceFingerprint };
}
/** Supplied transaction only. SELECT-only adapter compatible with readBusinessBlocksSource.
 * No runtime env/session/owner lookup, users, client imports, writes or connection creation.
 * The caller proves the selected environment and READ ONLY; inputs are always bound as SQL parameters. */
export async function readMayoristaOverrides(tx: any, saleIds: string[]): Promise<MayoristaOverride[]> {
  const ids = [...new Set(saleIds.map(id => mayoristaSaleIdSchema.parse(id)))];
  const result: MayoristaOverride[] = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const keys = ids.slice(offset, offset + 100).map(mayoristaStableKey);
    const rows: VersionRow[] = await tx.$queryRawUnsafe(`SELECT DISTINCT ON (stable_key) stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "recordedAt",payload FROM rentabilidad_versiones WHERE kind='reference' AND stable_key=ANY($1::text[]) ORDER BY stable_key,version DESC LIMIT 100`, keys);
    result.push(...rows.map(decodeVersion));
  }
  return result;
}

