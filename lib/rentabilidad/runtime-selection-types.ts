import { z } from 'zod';

export const RUNTIME_SELECTION_SCHEMA = 'PR25_RUNTIME_SELECTION_MANIFEST_V1' as const;
export const RUNTIME_SELECTION_EVENT_SCHEMA = 'PR25_RUNTIME_SELECTION_EVENT_V1' as const;
export const RUNTIME_SELECTION_CODEC = 'PR25_RUNTIME_SELECTION_STAGE_CODEC_V1' as const;
export const RUNTIME_SELECTION_FEATURE_DEFAULT = false as const;
export const selectionSha = z.string().regex(/^[a-f0-9]{64}$/);
export const selectionRevision = z.string().regex(/^[1-9]\d*$/);
export const selectionVersion = z.string().regex(/^(0|[1-9]\d*)$/);
const uuid = z.string().uuid();
export const selectionCodecSchema = z.object({
  id: z.string().min(1).max(100), runtimeSchema: z.string().min(1).max(100), runtimeScope: selectionSha,
  graph: z.string().min(1).max(100), engine: z.string().min(1).max(100),
  detailSchema: z.string().min(1).max(100), detailConversion: z.string().min(1).max(100), detailScope: selectionSha,
  summarySchema: z.string().min(1).max(100), summaryScope: selectionSha,
}).strict();
export const selectionMonthSchema = z.object({
  period: z.string().regex(/^2026-(0[1-9]|1[0-2])$/), id: uuid, version: z.number().int().positive().safe(), hash: selectionSha,
  detailHash: selectionSha, summaryHash: selectionSha, runtimeSummaryHash: selectionSha, runtimeReportHash: selectionSha,
}).strict();
export const runtimeSelectionManifestSchema = z.object({
  schema: z.literal(RUNTIME_SELECTION_SCHEMA), environment: z.enum(['STAGING', 'PRODUCTION']), year: z.literal('2026'),
  scope: selectionSha, codec: selectionCodecSchema, revision: selectionRevision, sourceHash: selectionSha,
  sourcePin: selectionSha, months: z.array(selectionMonthSchema).length(12), digest: selectionSha,
}).strict();
export const selectionCurrentSourceSchema = z.object({ revision: selectionRevision, sourceHash: selectionSha.nullable() }).strict();
export const runtimeSelectionCommandSchema = z.object({
  requestId: uuid, action: z.enum(['ACTIVATE', 'ROLLBACK']), manifestDigest: selectionSha, scope: selectionSha,
  expectedVersion: selectionVersion, expectedEventHash: selectionSha.nullable(), expectedCurrent: selectionCurrentSourceSchema,
  actorId: z.literal(3), reason: z.string().trim().min(3).max(500),
}).strict();
export const runtimeSelectionEventSchema = z.object({
  schema: z.literal(RUNTIME_SELECTION_EVENT_SCHEMA), scope: selectionSha, version: selectionRevision, previousHash: selectionSha.nullable(),
  requestId: uuid, requestHash: selectionSha, action: z.enum(['ACTIVATE', 'ROLLBACK']), manifestDigest: selectionSha,
  observedCurrent: selectionCurrentSourceSchema, actorId: z.literal(3), reason: z.string().trim().min(3).max(500),
  createdAt: z.string().datetime(), hash: selectionSha,
}).strict();
export type RuntimeSelectionCodec = Readonly<z.infer<typeof selectionCodecSchema>>;
export type RuntimeSelectionMonth = Readonly<z.infer<typeof selectionMonthSchema>>;
export type RuntimeSelectionManifest = Readonly<Omit<z.infer<typeof runtimeSelectionManifestSchema>, 'months' | 'codec'>> & {
  readonly codec: RuntimeSelectionCodec; readonly months: readonly RuntimeSelectionMonth[];
};
export type RuntimeSelectionCommand = z.infer<typeof runtimeSelectionCommandSchema>;
export type RuntimeSelectionEvent = Readonly<z.infer<typeof runtimeSelectionEventSchema>>;
export type RuntimeSelectionCurrentSource = z.infer<typeof selectionCurrentSourceSchema>;
/** Scalar native JOIN receipt, never financial/private payload or a fabricated pin. */
export type RuntimeSelectionNativeMonth = RuntimeSelectionMonth & {
  revision: string; sourceHash: string; sourcePin: string; actor: number;
  detailPayloadHash: string; detailParityHash: string; detailSourcePin: string; detailSeal: string;
  summaryProjectionHash: string; nativeDetailValid: boolean; nativeSummaryValid: boolean; runtimeMetadataValid: boolean;
};
export type RuntimeSelectionStatus = {
  servedRevision: string; currentRevision: string; sourceHash: string; currentSourceHash: string | null;
  pending: boolean; degraded: boolean; phase?: 'CURRENT_NATIVE_BASE_PENDING' | 'DERIVED_PUBLICATION_PENDING' | 'SELECTOR_DEGRADED';
  selectedVersion: string; headVersion: string; manifestDigest: string; action: 'ACTIVATE' | 'ROLLBACK';
};
export type RuntimeSelectionResult = { manifest: RuntimeSelectionManifest; event: RuntimeSelectionEvent; status: RuntimeSelectionStatus };
/** Must be resolved by the caller's LIVE existing session/Area4 ACL gate on EVERY call. */
export type RuntimeSelectionAccess = {
  actorId: number; userType: string; activo: boolean; rol: string; isImpersonating: boolean; globalReadOnly: boolean;
  canRead: boolean; canWrite: boolean;
};
export type RuntimeSelectionQuery = (sql: string, args?: unknown[]) => Promise<any[]>;
export type RuntimeSelectionTx = {
  $queryRawUnsafe: (sql: string, ...args: any[]) => Promise<any[]>;
  $executeRawUnsafe: (sql: string, ...args: any[]) => Promise<number>;
};
export type RuntimeSelectionOptions = { enabled?: boolean; authorize: () => Promise<RuntimeSelectionAccess> };
