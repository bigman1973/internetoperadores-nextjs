import { z } from 'zod';
import { projectPublicSummary, validatePublicSummaryPeriod, type PublicBlocksSummary } from './public-summary-cache';
import { sourceHash } from './types';
import { BUSINESS_BLOCKS_ENGINE } from './bloques';

export const FAST_SUMMARY_SCHEMA = 'io-stage-fast-summary-20261205-v1' as const;
export const GET_GRAPH = 'stage-business-blocks-material-get-v1' as const;
export const FAST_SCOPE = sourceHash({ environment: 'STAGING', database: 'io_staging_finanzas', tenant: 'internet-operadores', audience: 'rentabilidad-superadmin', graph: GET_GRAPH });
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.number().int().nonnegative();
const number = z.number().finite();
const nullable = number.nullable();
const materialSchema = z.object({
  blockDocumentCount: count, blockIncome: nullable, allInstCount: count, allInstRevenue: number,
  pilotCount: count, pilotRevenue: number, outsidePilotCount: count, outsidePilotDocumentCount: count,
  knownMaterial: number, fullMaterialCost: nullable, coverage: nullable, marginAfterMaterial: nullable,
  materialComplete: z.boolean(), pendingCount: count, completeCount: count, materialSourceHash: sha,
  additiveToKnownCost: z.literal(false), companyMargin: z.null(),
}).strict();
export type FastMaterial = z.infer<typeof materialSchema>;
const snapshotSchema = z.object({ id: z.string().uuid(), version: z.number().int().positive(), sourceHash: sha }).strict();
const period = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const transportSchema = z.object({ schema: z.literal(FAST_SUMMARY_SCHEMA), scope: z.literal(FAST_SCOPE), graph: z.literal(GET_GRAPH),
  engine: z.literal(BUSINESS_BLOCKS_ENGINE), period, revision: z.string().regex(/^\d+$/), snapshot: snapshotSchema,
  preparedAt: z.string().datetime(), projectionHash: sha, selected: z.unknown(), ytd: z.unknown(),
  selectedMaterial: materialSchema.nullable(), ytdMaterial: materialSchema.nullable(),
}).strict();
export type FastSummary = Omit<z.infer<typeof transportSchema>, 'selected' | 'ytd'> & {
  selected: PublicBlocksSummary['selected']; ytd: PublicBlocksSummary['ytd'];
};
function material(blocks: any): FastMaterial | null {
  const row = blocks?.blocks?.find((b: any) => b.id === 'INSTALACIONES_PROYECTOS')?.installationMaterial;
  if (!row) return null;
  return materialSchema.parse(Object.fromEntries(Object.keys(materialSchema.shape).map(k => [k, row[k]])));
}
/** All twelve projections are produced by the existing engine, not by summing rounded DTOs. */
export function prepareFastSummary(blocks: any, snapshot: FastSummary['snapshot'], revision: string, preparedAt: string): FastSummary {
  const dto = projectPublicSummary(blocks);
  const body = { schema: FAST_SUMMARY_SCHEMA, scope: FAST_SCOPE, graph: GET_GRAPH, engine: dto.engine, period: dto.period,
    revision, snapshot, preparedAt, selected: dto.selected, ytd: dto.ytd,
    selectedMaterial: material(blocks.selected), ytdMaterial: material(blocks.ytd) };
  return validateFastSummary({ ...body, projectionHash: sourceHash(body) });
}
/** Reuse the strict existing period schemas and block identities without inventing a legacy DTO. */
export function validateFastSummary(raw: unknown): FastSummary {
  const row = transportSchema.parse(raw);
  const { projectionHash, ...body } = row;
  if (sourceHash(body) !== projectionHash) throw Error('FAST_SUMMARY_HASH_MISMATCH');
  const selected: any = row.selected;
  if (selected?.month !== row.period) throw Error('FAST_SUMMARY_PERIOD_MISMATCH');
  validatePublicSummaryPeriod(selected);
  validatePublicSummaryPeriod(row.ytd);
  return row as FastSummary;
}
/** No process-global/source cache. One reader-owned RepeatableRead transaction only. */
export function memoizeSnapshotQueries(query: (sql: string, args?: unknown[]) => Promise<any[]>) {
  const memo = new Map<string, Promise<string>>();
  return async (sql: string, args: unknown[] = []) => {
    const key = JSON.stringify([sql, args]);
    let hit = memo.get(key);
    if (!hit) { hit = query(sql, args).then(rows => JSON.stringify(rows)); memo.set(key, hit); }
    try { return JSON.parse(await hit); } catch (error) { memo.delete(key); throw error; }
  };
}
